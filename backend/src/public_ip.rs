//! 公网出口 IP 查询模块
//!
//! 通过服务端请求多个免费第三方接口获取设备当前出口公网 IPv4 与归属地，
//! 归一化为「移动 / 联通 / 电信 / 广电 / 未知」，并缓存到二进制同级目录的 JSON 文件。
//!
//! - 数据源（按顺序回退，任一成功即停止）：
//!   1. `ip.zxinc.org`：中文省市 + 运营商，可指定 IP 查询
//!   2. `myip4.ipip.net`：纯 IPv4 域名，中文省市 + 运营商（地级市可能缺失）
//!   3. `api-ipv4.ip.sb/geoip`：强制 IPv4，英文 region/city/isp（经英文名映射表转中文）
//!   4. `ip9.com.cn`：旧数据源，仅作最后兜底
//! - HTTP 客户端绑定 IPv4 本地地址，避免双栈环境返回 IPv6 结果
//! - 启动后延迟首次查询，之后每 1 小时自动刷新一次
//! - 手动刷新与定时刷新共用一把异步锁，同一时刻只允许一个第三方请求
//! - 刷新失败/超时/限流时保留上一次成功缓存并标记 stale，无缓存则返回明确不可用
//! - 所有回退源均失败时，错误信息只保留「源名: 原因」摘要，不把整串 HTTP 状态码直接抛给前端

use std::fs;
use std::net::Ipv4Addr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;
use std::time::Duration;

use chrono::{SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use tokio::sync::{Mutex, RwLock};
use tracing::{info, warn};

use crate::models::PublicIpInfo;

/// 缓存文件名（与二进制、data.db、www 同级）
const CACHE_FILE_NAME: &str = "public_ip_cache.json";
/// 缓存文件结构版本
const CACHE_SCHEMA_VERSION: u32 = 1;
/// 单次第三方查询总超时
const PROVIDER_TIMEOUT: Duration = Duration::from_secs(6);
/// 建立连接超时
const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
/// 后端启动后首次查询的延迟（等待网络就绪）
const INITIAL_DELAY: Duration = Duration::from_secs(20);
/// 自动刷新间隔
const REFRESH_INTERVAL: Duration = Duration::from_secs(3600);
/// 缓存超过该时长未成功更新则视为过期（2 小时，避免正常每小时刷新间隙误报 stale）
const STALE_AFTER: Duration = Duration::from_secs(7200);

/// 主数据源：zxinc（强制 IPv4 直连，返回中文省市 + 运营商）
const ZXINC_URL: &str = "https://ip.zxinc.org/api.php?type=json";
/// 备用数据源 1：ipip.net（纯 IPv4 域名，中文省市 + 运营商）
const IPIP_URL: &str = "https://myip4.ipip.net/json";
/// 备用数据源 2：ip.sb（强制 IPv4，英文 region/city/isp）
const IP_SB_URL: &str = "https://api-ipv4.ip.sb/geoip";
/// 旧数据源（最后兜底）：ip9.com.cn
const IP9_URL: &str = "https://ip9.com.cn/get";

/// 单个数据源的短名称（用于 source 字段与日志）
const PROVIDER_ZXINC: &str = "zxinc";
const PROVIDER_IPIP: &str = "ipip";
const PROVIDER_IP_SB: &str = "ipsb";
const PROVIDER_IP9: &str = "ip9";

/// 失败摘要中最多保留的数据源条数（避免错误提示过长）
const MAX_ERROR_DETAILS: usize = 2;

static SERVICE: OnceLock<PublicIpService> = OnceLock::new();

/// 手动/定时刷新的结果
#[derive(Debug)]
pub enum RefreshOutcome {
    /// 刷新成功（或并发请求复用了刚完成的新结果）
    Updated(PublicIpInfo),
    /// 本次刷新失败，但保留了上一次成功缓存（info.stale == true，info.error 有原因）
    Stale(PublicIpInfo),
    /// 没有可用缓存且查询失败
    Unavailable(String),
}

/// 持久化的成功缓存记录
#[derive(Debug, Clone, Serialize, Deserialize)]
struct CachedRecord {
    #[serde(default = "default_cache_version")]
    version: u32,
    ipv4: String,
    province: String,
    city: String,
    region: String,
    carrier: String,
    /// 原始 ISP 文案，仅用于后续重新归一化，不返回给前端
    #[serde(default)]
    carrier_raw: String,
    source: String,
    updated_at: String,
}

fn default_cache_version() -> u32 {
    CACHE_SCHEMA_VERSION
}

struct PublicIpService {
    client: reqwest::Client,
    cache_path: PathBuf,
    state: RwLock<Option<CachedRecord>>,
    last_error: RwLock<Option<String>>,
    /// 手动刷新与定时刷新共用的异步锁
    refresh_lock: Mutex<()>,
    /// 每次刷新尝试（成功或失败）后递增，用于并发等待者复用结果
    generation: AtomicU64,
}

/// zxinc / ipip / ip9 返回中可能缺省的字段统一用 Option 接收
#[derive(Debug, Deserialize)]
struct ZxincResponse {
    #[serde(default)]
    code: Option<i32>,
    #[serde(default)]
    data: Option<ZxincData>,
}

#[derive(Debug, Deserialize)]
struct ZxincData {
    /// 标准结构为对象 `{ query, start, end }`，个别版本为纯文本 IP
    #[serde(default)]
    ip: Option<serde_json::Value>,
    #[serde(default)]
    country: Option<String>,
    #[serde(default)]
    local: Option<String>,
}

#[derive(Debug, Deserialize)]
struct IpIpResponse {
    #[serde(default)]
    ret: Option<String>,
    #[serde(default)]
    data: Option<IpIpData>,
}

#[derive(Debug, Deserialize)]
struct IpIpData {
    #[serde(default)]
    ip: Option<String>,
    #[serde(default)]
    location: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
struct IpSbResponse {
    #[serde(default)]
    ip: Option<String>,
    #[serde(default)]
    region: Option<String>,
    #[serde(default)]
    city: Option<String>,
    #[serde(default)]
    isp: Option<String>,
    #[serde(default)]
    organization: Option<String>,
}

#[derive(Debug, Deserialize)]
struct Ip9Response {
    #[serde(default)]
    ret: Option<i32>,
    #[serde(default)]
    data: Option<Ip9Data>,
}

#[derive(Debug, Deserialize)]
struct Ip9Data {
    #[serde(default)]
    ip: Option<String>,
    #[serde(default)]
    prov: Option<String>,
    #[serde(default)]
    city: Option<String>,
    #[serde(default)]
    isp: Option<String>,
}

/// 初始化公网 IP 服务并启动后台定时刷新任务
pub fn init_and_spawn() {
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(Path::to_path_buf))
        .unwrap_or_else(|| PathBuf::from("."));
    let cache_path = exe_dir.join(CACHE_FILE_NAME);
    let cached = read_cache_file(&cache_path);
    if cached.is_some() {
        info!(path = %cache_path.display(), "Loaded public IP cache");
    }

    // 强制 IPv4 出口：zxinc / ipip 在双栈环境下会优先返回 IPv6 结果，
    // 绑定 0.0.0.0 作为本地地址可让内核只选 IPv4 路径，保证返回的 IPv4 为真实出口
    let client = match reqwest::Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(PROVIDER_TIMEOUT)
        .user_agent(concat!("Project-CPE/", env!("CARGO_PKG_VERSION")))
        .local_address(std::net::IpAddr::V4(Ipv4Addr::UNSPECIFIED))
        .build()
    {
        Ok(client) => client,
        Err(err) => {
            warn!(error = %err, "Failed to build public IP HTTP client");
            return;
        }
    };

    let service = PublicIpService {
        client,
        cache_path,
        state: RwLock::new(cached),
        last_error: RwLock::new(None),
        refresh_lock: Mutex::new(()),
        generation: AtomicU64::new(0),
    };

    if SERVICE.set(service).is_err() {
        return;
    }

    tokio::spawn(async {
        tokio::time::sleep(INITIAL_DELAY).await;
        loop {
            match refresh_public_ip().await {
                RefreshOutcome::Updated(info) => {
                    info!(carrier = %info.carrier, source = %info.source, "Public IP refreshed");
                }
                RefreshOutcome::Stale(info) => {
                    warn!(error = ?info.error, "Public IP refresh failed, keeping stale cache");
                }
                RefreshOutcome::Unavailable(err) => {
                    warn!(error = %err, "Public IP refresh failed, no cache available");
                }
            }
            tokio::time::sleep(REFRESH_INTERVAL).await;
        }
    });
}

/// 读取当前缓存快照（不触发网络请求）
pub async fn current_public_ip() -> Result<PublicIpInfo, String> {
    let service = SERVICE
        .get()
        .ok_or_else(|| "公网出口服务尚未初始化".to_string())?;
    match service.snapshot().await {
        Some(info) => Ok(info),
        None => Err(service.unavailable_reason().await),
    }
}

/// 手动或定时刷新（共享异步锁）
pub async fn refresh_public_ip() -> RefreshOutcome {
    let Some(service) = SERVICE.get() else {
        return RefreshOutcome::Unavailable("公网出口服务尚未初始化".to_string());
    };
    service.refresh().await
}

impl PublicIpService {
    async fn snapshot(&self) -> Option<PublicIpInfo> {
        let record = self.state.read().await.clone()?;
        let last_error = self.last_error.read().await.clone();
        Some(build_info(&record, last_error.as_deref()))
    }

    async fn unavailable_reason(&self) -> String {
        self.last_error
            .read()
            .await
            .clone()
            .unwrap_or_else(|| "尚未成功获取公网出口信息".to_string())
    }

    async fn refresh(&self) -> RefreshOutcome {
        let observed_generation = self.generation.load(Ordering::SeqCst);
        let _guard = self.refresh_lock.lock().await;

        // 等锁期间其他任务已完成一次刷新（成功或失败）：直接复用，不重复请求第三方
        if self.generation.load(Ordering::SeqCst) != observed_generation {
            return self.current_outcome().await;
        }

        match self.fetch_best().await {
            Ok(record) => {
                if let Err(err) = write_cache_file(&self.cache_path, &record) {
                    warn!(error = %err, path = %self.cache_path.display(), "Failed to persist public IP cache");
                }
                *self.state.write().await = Some(record);
                *self.last_error.write().await = None;
                self.generation.fetch_add(1, Ordering::SeqCst);
                self.current_outcome().await
            }
            Err(err) => {
                *self.last_error.write().await = Some(err);
                self.generation.fetch_add(1, Ordering::SeqCst);
                self.current_outcome().await
            }
        }
    }

    async fn current_outcome(&self) -> RefreshOutcome {
        match self.snapshot().await {
            Some(info) if info.stale => RefreshOutcome::Stale(info),
            Some(info) => RefreshOutcome::Updated(info),
            None => RefreshOutcome::Unavailable(self.unavailable_reason().await),
        }
    }

    /// 按回退链依次尝试各数据源；任一成功即返回
    async fn fetch_best(&self) -> Result<CachedRecord, String> {
        let mut failures: Vec<String> = Vec::new();

        match self.fetch_zxinc().await {
            Ok(record) => {
                log_fallback_success(PROVIDER_ZXINC, &failures);
                return Ok(record);
            }
            Err(err) => record_provider_failure(&mut failures, PROVIDER_ZXINC, &err),
        }
        match self.fetch_ipip().await {
            Ok(record) => {
                log_fallback_success(PROVIDER_IPIP, &failures);
                return Ok(record);
            }
            Err(err) => record_provider_failure(&mut failures, PROVIDER_IPIP, &err),
        }
        match self.fetch_ip_sb().await {
            Ok(record) => {
                log_fallback_success(PROVIDER_IP_SB, &failures);
                return Ok(record);
            }
            Err(err) => record_provider_failure(&mut failures, PROVIDER_IP_SB, &err),
        }
        match self.fetch_ip9().await {
            Ok(record) => {
                log_fallback_success(PROVIDER_IP9, &failures);
                return Ok(record);
            }
            Err(err) => record_provider_failure(&mut failures, PROVIDER_IP9, &err),
        }

        let detail = if failures.len() > MAX_ERROR_DETAILS {
            format!(
                "{} 等 {} 个数据源",
                failures[..MAX_ERROR_DETAILS].join("；"),
                failures.len()
            )
        } else {
            failures.join("；")
        };
        Err(format!("归属地查询失败（{detail}）"))
    }

    async fn fetch_zxinc(&self) -> Result<CachedRecord, String> {
        let body = self.get_text(ZXINC_URL).await?;
        parse_zxinc_body(&body)
    }

    async fn fetch_ipip(&self) -> Result<CachedRecord, String> {
        let body = self.get_text(IPIP_URL).await?;
        parse_ipip_body(&body)
    }

    async fn fetch_ip_sb(&self) -> Result<CachedRecord, String> {
        let body = self.get_text(IP_SB_URL).await?;
        parse_ip_sb_body(&body)
    }

    async fn fetch_ip9(&self) -> Result<CachedRecord, String> {
        let body = self.get_text(IP9_URL).await?;
        parse_ip9_body(&body)
    }

    async fn get_text(&self, url: &str) -> Result<String, String> {
        let response = self
            .client
            .get(url)
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|err| describe_reqwest_error(&err))?;
        check_http_status(response.status())?;
        response
            .text()
            .await
            .map_err(|err| describe_reqwest_error(&err))
    }
}

fn record_provider_failure(failures: &mut Vec<String>, provider: &str, err: &str) {
    warn!(provider = provider, error = %err, "Public IP provider failed");
    failures.push(format!("{provider}: {err}"));
}

fn log_fallback_success(provider: &str, failures: &[String]) {
    if !failures.is_empty() {
        info!(provider = provider, failed = ?failures, "Public IP fallback provider succeeded");
    }
}

fn check_http_status(status: reqwest::StatusCode) -> Result<(), String> {
    if status.is_success() {
        return Ok(());
    }
    match status.as_u16() {
        429 => Err("HTTP 429（触发限流）".to_string()),
        403 => Err("HTTP 403（拒绝访问）".to_string()),
        code if code >= 500 => Err(format!("HTTP {code}（服务端异常）")),
        code => Err(format!("HTTP {code}")),
    }
}

fn describe_reqwest_error(err: &reqwest::Error) -> String {
    if err.is_timeout() {
        "请求超时".to_string()
    } else if err.is_connect() {
        "连接失败".to_string()
    } else if err.is_decode() {
        "响应解析失败".to_string()
    } else if err.is_status() {
        "HTTP 状态异常".to_string()
    } else {
        "请求失败".to_string()
    }
}

fn parse_zxinc_body(body: &str) -> Result<CachedRecord, String> {
    let payload: ZxincResponse =
        serde_json::from_str(body).map_err(|_| "响应 JSON 解析失败".to_string())?;
    if payload.code != Some(0) {
        let code = payload
            .code
            .map(|value| value.to_string())
            .unwrap_or_else(|| "缺失".to_string());
        return Err(format!("返回码异常（{code}）"));
    }
    let data = payload
        .data
        .ok_or_else(|| "响应缺少 data 字段".to_string())?;
    let ip = extract_zxinc_ip(data.ip.as_ref())?;
    // zxinc 的 country 形如 "中国–广西–南宁" 或 "中国\t广西区\t\t玉林市"，分隔符不统一
    let (province, city) = split_region(&data.country.unwrap_or_default());
    let isp = clean_text(data.local.as_deref(), 120);
    build_record(ip, province, city, &isp, PROVIDER_ZXINC)
}

fn extract_zxinc_ip(value: Option<&serde_json::Value>) -> Result<Ipv4Addr, String> {
    match value {
        Some(serde_json::Value::String(text)) => clean_ipv4(Some(text.as_str())),
        Some(serde_json::Value::Object(map)) => {
            let query = map.get("query").and_then(|item| item.as_str());
            clean_ipv4(query)
        }
        Some(_) => Err("返回的 IPv4 无效".to_string()),
        None => Err("响应缺少 IP 字段".to_string()),
    }
}

fn parse_ipip_body(body: &str) -> Result<CachedRecord, String> {
    let payload: IpIpResponse =
        serde_json::from_str(body).map_err(|_| "响应 JSON 解析失败".to_string())?;
    if payload.ret.as_deref() != Some("ok") {
        let ret = payload.ret.unwrap_or_else(|| "缺失".to_string());
        return Err(format!("返回码异常（{ret}）"));
    }
    let data = payload
        .data
        .ok_or_else(|| "响应缺少 data 字段".to_string())?;
    let ip = clean_ipv4(data.ip.as_deref())?;
    let parts: Vec<String> = data
        .location
        .unwrap_or_default()
        .into_iter()
        .map(|part| clean_text(Some(part.as_str()), 32))
        .collect();
    // location = [国家, 省份, 城市, 区县, 运营商]
    let country = parts.first().cloned().unwrap_or_default();
    let (province, city, isp) = if is_china(&country) {
        (
            parts.get(1).cloned().unwrap_or_default(),
            parts.get(2).cloned().unwrap_or_default(),
            parts.get(4).cloned().unwrap_or_default(),
        )
    } else {
        // 海外/港澳台归属地：国家作为区域，城市取第三段，运营商取末段
        (
            country,
            parts.get(2).cloned().unwrap_or_default(),
            parts.get(4).cloned().unwrap_or_default(),
        )
    };
    build_record(ip, province, city, &isp, PROVIDER_IPIP)
}

fn parse_ip_sb_body(body: &str) -> Result<CachedRecord, String> {
    let payload: IpSbResponse =
        serde_json::from_str(body).map_err(|_| "响应 JSON 解析失败".to_string())?;
    let ip = clean_ipv4(payload.ip.as_deref())?;
    let province = map_english_region(&clean_text(payload.region.as_deref(), 64))
        .unwrap_or_else(|| clean_text(payload.region.as_deref(), 24));
    let city = map_english_city(&clean_text(payload.city.as_deref(), 64))
        .unwrap_or_else(|| clean_text(payload.city.as_deref(), 24));
    let isp = clean_text(payload.isp.as_deref(), 120);
    let isp = if isp.is_empty() {
        clean_text(payload.organization.as_deref(), 120)
    } else {
        isp
    };
    build_record(ip, province, city, &isp, PROVIDER_IP_SB)
}

fn parse_ip9_body(body: &str) -> Result<CachedRecord, String> {
    let payload: Ip9Response =
        serde_json::from_str(body).map_err(|_| "响应 JSON 解析失败".to_string())?;
    if payload.ret != Some(200) {
        let code = payload
            .ret
            .map(|value| value.to_string())
            .unwrap_or_else(|| "缺失".to_string());
        return Err(format!("返回码异常（{code}）"));
    }
    let data = payload
        .data
        .ok_or_else(|| "响应缺少 data 字段".to_string())?;
    let ip = clean_ipv4(data.ip.as_deref())?;
    let province = clean_text(data.prov.as_deref(), 24);
    let city = clean_text(data.city.as_deref(), 24);
    let isp = clean_text(data.isp.as_deref(), 120);
    build_record(ip, province, city, &isp, PROVIDER_IP9)
}

fn is_china(country: &str) -> bool {
    let trimmed = country.trim();
    trimmed == "中国" || trimmed.eq_ignore_ascii_case("china")
}

/// 将 "中国–广西–南宁" / "中国\t广西区\t\t玉林市" / "中国–北京–北京–朝阳区" 拆分为省 + 市
///
/// - 分隔符兼容 `–`（en dash）、`—`、`-`、制表符、空格
/// - 去掉 "省/市/壮族自治区/自治区/回族自治区/维吾尔自治区/特别行政区" 等后缀
/// - 城市取第一个非空且不同于省的层级；直辖市不再下钻到区县
fn split_region(raw: &str) -> (String, String) {
    let parts: Vec<String> = raw
        .split(|ch: char| ch == '–' || ch == '—' || ch == '-' || ch == '\t' || ch.is_whitespace())
        .map(|part| clean_text(Some(part), 32))
        .filter(|part| !part.is_empty())
        .collect();
    // 第一段是 "中国"（部分返回可能省略）
    let mut rest: &[String] = &parts;
    if rest.first().map(|first| is_china(first)).unwrap_or(false) {
        rest = &rest[1..];
    }
    let province = rest.first().map(|part| strip_region_suffix(part)).unwrap_or_default();
    // 直辖市不再取区县级（如 "北京–朝阳"），区域直接显示 "北京"
    let is_municipality = matches!(province.as_str(), "北京" | "上海" | "天津" | "重庆");
    let city = if is_municipality {
        String::new()
    } else {
        rest.iter()
            .skip(1)
            .map(|part| strip_region_suffix(part))
            .find(|part| !part.is_empty() && part != &province)
            .unwrap_or_default()
    };
    (province, city)
}

/// 去掉行政区划后缀：广西壮族自治区 → 广西，南宁市 → 南宁，内蒙古自治区 → 内蒙古
///
/// 区县后缀（如 "朝阳区"）不剥离；仅 "广西区" 这类省级简称额外归一为 "广西"
fn strip_region_suffix(part: &str) -> String {
    let trimmed = part.trim();
    if let Some(stripped) = trimmed.strip_suffix('区') {
        if matches!(stripped, "广西" | "内蒙古" | "宁夏" | "新疆" | "西藏") {
            return stripped.to_string();
        }
    }
    let suffixes = [
        "壮族自治区",
        "回族自治区",
        "维吾尔自治区",
        "特别行政区",
        "自治区",
        "省",
        "市",
    ];
    for suffix in suffixes {
        if let Some(stripped) = trimmed.strip_suffix(suffix) {
            if !stripped.is_empty() {
                return stripped.to_string();
            }
        }
    }
    trimmed.to_string()
}

/// ip.sb 等英文源省名 → 中文简称
fn map_english_region(region: &str) -> Option<String> {
    let key = region.trim().to_lowercase();
    if key.is_empty() {
        return None;
    }
    let mapped = match key.as_str() {
        "beijing" => "北京",
        "tianjin" => "天津",
        "hebei" => "河北",
        "shanxi" => "山西",
        "inner mongolia" | "nei mongol" => "内蒙古",
        "liaoning" => "辽宁",
        "jilin" => "吉林",
        "heilongjiang" => "黑龙江",
        "shanghai" => "上海",
        "jiangsu" => "江苏",
        "zhejiang" => "浙江",
        "anhui" => "安徽",
        "fujian" => "福建",
        "jiangxi" => "江西",
        "shandong" => "山东",
        "henan" => "河南",
        "hubei" => "湖北",
        "hunan" => "湖南",
        "guangdong" => "广东",
        "guangxi" | "guangxi zhuangzu" | "guangxi zhuang" => "广西",
        "hainan" => "海南",
        "chongqing" => "重庆",
        "sichuan" => "四川",
        "guizhou" => "贵州",
        "yunnan" => "云南",
        "tibet" | "xizang" => "西藏",
        "shaanxi" => "陕西",
        "gansu" => "甘肃",
        "qinghai" => "青海",
        "ningxia" | "ningxia hui" => "宁夏",
        "xinjiang" | "xinjiang uygur" => "新疆",
        _ => return None,
    };
    Some(mapped.to_string())
}

/// ip.sb 等英文源城市名 → 中文（仅覆盖常见地级市，未命中时保留英文原值）
fn map_english_city(city: &str) -> Option<String> {
    let key = city.trim().to_lowercase();
    if key.is_empty() {
        return None;
    }
    let mapped = match key.as_str() {
        "beijing" => "北京",
        "shanghai" => "上海",
        "tianjin" => "天津",
        "chongqing" => "重庆",
        "guangzhou" => "广州",
        "shenzhen" => "深圳",
        "nanning" => "南宁",
        "guilin" => "桂林",
        "liuzhou" => "柳州",
        "yulin" => "玉林",
        "hangzhou" => "杭州",
        "nanjing" => "南京",
        "wuhan" => "武汉",
        "chengdu" => "成都",
        "xian" | "xi'an" => "西安",
        "zhengzhou" => "郑州",
        "changsha" => "长沙",
        "fuzhou" => "福州",
        "xiamen" => "厦门",
        "qingdao" => "青岛",
        "jinan" => "济南",
        "hefei" => "合肥",
        "kunming" => "昆明",
        "guiyang" => "贵阳",
        "nanchang" => "南昌",
        "shenyang" => "沈阳",
        "dalian" => "大连",
        "harbin" => "哈尔滨",
        "changchun" => "长春",
        "shijiazhuang" => "石家庄",
        "taiyuan" => "太原",
        "lanzhou" => "兰州",
        "urumqi" => "乌鲁木齐",
        "haikou" => "海口",
        "sanya" => "三亚",
        _ => return None,
    };
    Some(mapped.to_string())
}

fn build_record(
    ip: Ipv4Addr,
    province: String,
    city: String,
    isp: &str,
    source: &str,
) -> Result<CachedRecord, String> {
    let region = compose_region(&province, &city);
    if region.is_empty() {
        return Err("缺少归属地信息".to_string());
    }
    Ok(CachedRecord {
        version: CACHE_SCHEMA_VERSION,
        ipv4: ip.to_string(),
        province,
        city,
        region,
        carrier: normalize_carrier(isp).to_string(),
        carrier_raw: isp.to_string(),
        source: source.to_string(),
        updated_at: Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true),
    })
}

fn clean_ipv4(raw: Option<&str>) -> Result<Ipv4Addr, String> {
    let text = raw.unwrap_or("").trim();
    let ip: Ipv4Addr = text.parse().map_err(|_| "返回的 IPv4 无效".to_string())?;
    let octets = ip.octets();
    // 100.64.0.0/10 运营商级 NAT 共享地址段，不是公网出口 IP
    let is_shared = octets[0] == 100 && (octets[1] & 0xc0) == 64;
    if ip.is_unspecified()
        || ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_broadcast()
        || is_shared
    {
        return Err("返回的不是公网 IPv4".to_string());
    }
    Ok(ip)
}

fn clean_text(raw: Option<&str>, max_chars: usize) -> String {
    let collapsed = raw
        .unwrap_or("")
        .chars()
        .filter(|ch| !ch.is_control())
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    collapsed
        .chars()
        .take(max_chars)
        .collect::<String>()
        .trim()
        .to_string()
}

/// 组合展示用区域：省级 + 地级市（如 "广西" + "玉林" → "广西玉林"；纯英文区域用空格分隔）
fn compose_region(province: &str, city: &str) -> String {
    let province = province.trim();
    let city = city.trim();
    if province.is_empty() {
        city.to_string()
    } else if city.is_empty() || province == city || city.starts_with(province) {
        province.to_string()
    } else if province.is_ascii() && city.is_ascii() {
        format!("{province} {city}")
    } else {
        format!("{province}{city}")
    }
}

/// 归一化运营商名称（仅返回 移动 / 联通 / 电信 / 广电 / 未知）
pub fn normalize_carrier(raw: &str) -> &'static str {
    let lower = raw.trim().to_lowercase();
    if lower.is_empty() {
        return "未知";
    }
    let has_any = |keys: &[&str]| keys.iter().any(|key| lower.contains(key));
    if has_any(&["移动", "mobile", "cmcc"]) {
        "移动"
    } else if has_any(&["联通", "unicom", "cucc"]) {
        "联通"
    } else if has_any(&["电信", "telecom", "ctcc"]) {
        "电信"
    } else if has_any(&["广电", "broadnet", "broadcast", "cbn"]) {
        "广电"
    } else {
        "未知"
    }
}

fn is_cache_expired(updated_at: &str) -> bool {
    chrono::DateTime::parse_from_rfc3339(updated_at)
        .map(|dt| {
            let age = Utc::now().signed_duration_since(dt.with_timezone(&Utc));
            age.num_seconds() > STALE_AFTER.as_secs() as i64
        })
        .unwrap_or(true)
}

fn build_info(record: &CachedRecord, last_error: Option<&str>) -> PublicIpInfo {
    let expired = is_cache_expired(&record.updated_at);
    let stale = last_error.is_some() || expired;
    let error = if stale {
        last_error
            .map(str::to_string)
            .or_else(|| Some("缓存超过 2 小时未更新".to_string()))
    } else {
        None
    };
    PublicIpInfo {
        ipv4: record.ipv4.clone(),
        province: record.province.clone(),
        city: record.city.clone(),
        region: record.region.clone(),
        carrier: record.carrier.clone(),
        updated_at: record.updated_at.clone(),
        stale,
        error,
        source: record.source.clone(),
    }
}

fn read_cache_file(path: &Path) -> Option<CachedRecord> {
    let raw = fs::read_to_string(path).ok()?;
    let record: CachedRecord = serde_json::from_str(&raw).ok()?;
    if record.ipv4.parse::<Ipv4Addr>().is_err()
        || record.region.is_empty()
        || record.updated_at.is_empty()
    {
        return None;
    }
    Some(record)
}

fn write_cache_file(path: &Path, record: &CachedRecord) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|err| format!("创建缓存目录失败: {err}"))?;
        }
    }
    let data = serde_json::to_vec_pretty(record).map_err(|err| format!("序列化缓存失败: {err}"))?;
    let tmp_path = path.with_extension("json.tmp");
    fs::write(&tmp_path, data).map_err(|err| format!("写入缓存失败: {err}"))?;
    fs::rename(&tmp_path, path).map_err(|err| {
        let _ = fs::remove_file(&tmp_path);
        format!("替换缓存文件失败: {err}")
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_record(source: &str) -> CachedRecord {
        CachedRecord {
            version: CACHE_SCHEMA_VERSION,
            ipv4: "171.38.2.81".to_string(),
            province: "广西".to_string(),
            city: "玉林".to_string(),
            region: "广西玉林".to_string(),
            carrier: "联通".to_string(),
            carrier_raw: "中国联通".to_string(),
            source: source.to_string(),
            updated_at: Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true),
        }
    }

    #[test]
    fn normalizes_known_carriers() {
        assert_eq!(normalize_carrier("中国联通"), "联通");
        assert_eq!(
            normalize_carrier("China Unicom Guangxi Province Network"),
            "联通"
        );
        assert_eq!(normalize_carrier("中国移动通信集团"), "移动");
        assert_eq!(normalize_carrier("China Mobile Communications"), "移动");
        assert_eq!(normalize_carrier("中国电信"), "电信");
        assert_eq!(normalize_carrier("China Telecom"), "电信");
        assert_eq!(normalize_carrier("中国广电"), "广电");
        assert_eq!(normalize_carrier("China Broadnet"), "广电");
        assert_eq!(normalize_carrier("CERNET"), "未知");
        assert_eq!(normalize_carrier("   "), "未知");
    }

    #[test]
    fn composes_city_level_region() {
        assert_eq!(compose_region("广西", "玉林"), "广西玉林");
        assert_eq!(compose_region("", "玉林"), "玉林");
        assert_eq!(compose_region("北京", "北京"), "北京");
        assert_eq!(compose_region("广西", ""), "广西");
        assert_eq!(
            compose_region("广西壮族自治区", "广西壮族自治区"),
            "广西壮族自治区"
        );
    }

    #[test]
    fn parses_zxinc_success_payload() {
        let body = r#"{"code":0,"data":{"myip":"43.250.245.190","ip":{"query":"171.38.2.81","start":"","end":""},"location":"中国–广西–玉林 联通","country":"中国–广西–玉林","local":"联通"}}"#;
        let record = parse_zxinc_body(body).expect("zxinc payload should parse");
        assert_eq!(record.ipv4, "171.38.2.81");
        assert_eq!(record.province, "广西");
        assert_eq!(record.city, "玉林");
        assert_eq!(record.region, "广西玉林");
        assert_eq!(record.carrier, "联通");
        assert_eq!(record.source, "zxinc");
        assert!(!record.updated_at.is_empty());
    }

    #[test]
    fn splits_zxinc_region_variants() {
        assert_eq!(split_region("中国–广西–南宁"), ("广西".to_string(), "南宁".to_string()));
        assert_eq!(split_region("中国\t广西区\t\t玉林市"), ("广西".to_string(), "玉林".to_string()));
        assert_eq!(split_region("中国–北京–北京"), ("北京".to_string(), "".to_string()));
        // 直辖市带区县时不再下钻到区县，区域保持 "北京"
        assert_eq!(split_region("中国–北京–北京–朝阳区"), ("北京".to_string(), "".to_string()));
        assert_eq!(split_region("中国–广西–"), ("广西".to_string(), "".to_string()));
        // 后缀清洗：省/市/自治区（区县后缀不剥离，如 "朝阳区" 保持原样）
        assert_eq!(strip_region_suffix("广西壮族自治区"), "广西");
        assert_eq!(strip_region_suffix("内蒙古自治区"), "内蒙古");
        assert_eq!(strip_region_suffix("南宁市"), "南宁");
        assert_eq!(strip_region_suffix("朝阳区"), "朝阳区");
        assert_eq!(strip_region_suffix("广西区"), "广西");
    }

    #[test]
    fn rejects_zxinc_bad_payloads() {
        assert!(parse_zxinc_body(r#"{"code":500}"#).is_err());
        assert!(parse_zxinc_body(r#"{"code":0,"data":{"ip":{"query":"not-an-ip"},"country":"中国–广西–玉林"}}"#).is_err());
        assert!(parse_zxinc_body("not json").is_err());
        // 海外 IP：国家作为区域保留，运营商归一化为未知
        let overseas = parse_zxinc_body(r#"{"code":0,"data":{"ip":{"query":"1.1.1.1"},"country":"澳大利亚","local":"APNIC/CloudFlare公共DNS服务器"}}"#)
            .expect("overseas payload should parse");
        assert_eq!(overseas.region, "澳大利亚");
        assert_eq!(overseas.carrier, "未知");
    }

    #[test]
    fn parses_ipip_success_payload() {
        let body = r#"{"ret":"ok","data":{"ip":"43.250.245.190","location":["中国","广西","","","联通"]}}"#;
        let record = parse_ipip_body(body).expect("ipip payload should parse");
        assert_eq!(record.ipv4, "43.250.245.190");
        assert_eq!(record.province, "广西");
        assert_eq!(record.city, "");
        assert_eq!(record.region, "广西");
        assert_eq!(record.carrier, "联通");
        assert_eq!(record.source, "ipip");
        assert!(parse_ipip_body(r#"{"ret":"err"}"#).is_err());
        assert!(parse_ipip_body("not json").is_err());
    }

    #[test]
    fn parses_ip_sb_success_payload() {
        let body = r#"{"region":"Guangxi","organization":"China Unicom","region_code":"GX","isp":"China Unicom","city":"Nanning","asn_organization":"CHINA UNICOM China169 Backbone","asn":4837,"ip":"43.250.245.190","country":"China","country_code":"CN"}"#;
        let record = parse_ip_sb_body(body).expect("ip.sb payload should parse");
        assert_eq!(record.ipv4, "43.250.245.190");
        assert_eq!(record.province, "广西");
        assert_eq!(record.city, "南宁");
        assert_eq!(record.region, "广西南宁");
        assert_eq!(record.carrier, "联通");
        assert_eq!(record.source, "ipsb");
        // 海外结果允许保留原始英文区域
        let overseas = r#"{"ip":"8.8.8.8","country_code":"US","region":"California","city":"Mountain View","isp":"Google"}"#;
        let overseas_record = parse_ip_sb_body(overseas).expect("overseas payload should parse");
        assert_eq!(overseas_record.region, "California Mountain View");
        assert_eq!(overseas_record.carrier, "未知");
    }

    #[test]
    fn parses_ip9_success_payload() {
        let body = r#"{"ret":200,"data":{"ip":"171.38.2.81","prov":"广西","city":"玉林","isp":"中国联通","lng":"110.15","lat":"22.63"}}"#;
        let record = parse_ip9_body(body).expect("ip9 payload should parse");
        assert_eq!(record.ipv4, "171.38.2.81");
        assert_eq!(record.region, "广西玉林");
        assert_eq!(record.carrier, "联通");
        assert_eq!(record.source, "ip9");
        assert!(!record.updated_at.is_empty());
    }

    #[test]
    fn rejects_ip9_error_payload() {
        assert!(parse_ip9_body(r#"{"ret":500}"#).is_err());
        assert!(parse_ip9_body(r#"{"ret":200,"data":{"ip":"not-an-ip","city":"玉林"}}"#).is_err());
        assert!(parse_ip9_body("not json").is_err());
    }

    #[test]
    fn rejects_non_public_ipv4() {
        assert!(clean_ipv4(Some("192.168.1.10")).is_err());
        assert!(clean_ipv4(Some("127.0.0.1")).is_err());
        assert!(clean_ipv4(Some("100.64.0.1")).is_err());
        assert!(clean_ipv4(Some("171.38.2.81")).is_ok());
    }

    #[test]
    fn cache_file_roundtrip() {
        let path = std::env::temp_dir().join(format!(
            "udx710-public-ip-cache-test-{}.json",
            std::process::id()
        ));
        let _ = fs::remove_file(&path);
        let record = sample_record("zxinc");
        write_cache_file(&path, &record).expect("cache write should succeed");
        let loaded = read_cache_file(&path).expect("cache read should succeed");
        assert_eq!(loaded.ipv4, record.ipv4);
        assert_eq!(loaded.region, record.region);
        assert_eq!(loaded.carrier, record.carrier);
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn marks_stale_when_last_error_exists() {
        let record = sample_record("zxinc");
        let fresh = build_info(&record, None);
        assert!(!fresh.stale);
        assert!(fresh.error.is_none());
        let stale = build_info(&record, Some("请求超时"));
        assert!(stale.stale);
        assert_eq!(stale.error.as_deref(), Some("请求超时"));
    }
}
