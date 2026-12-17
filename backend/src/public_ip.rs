//! 公网出口 IP 查询模块
//!
//! 通过服务端请求第三方接口获取设备当前出口公网 IPv4 与归属地，
//! 归一化为「移动 / 联通 / 电信 / 广电 / 未知」，并缓存到二进制同级目录的 JSON 文件。
//!
//! - 多数据源降级：ip9.com.cn（首选）→ ip-api.com（备份）
//! - 启动后延迟首次查询，之后每 1 小时自动刷新一次
//! - 手动刷新与定时刷新共用一把异步锁，同一时刻只允许一个第三方请求
//! - 刷新失败/超时/限流时保留上一次成功缓存并标记 stale，无缓存则返回明确不可用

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

const IP9_URL: &str = "https://ip9.com.cn/get";
const IPAPI_URL: &str =
    "http://ip-api.com/json/?fields=status,message,query,regionName,city,isp&lang=zh-CN";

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

#[derive(Debug, Deserialize)]
struct IpApiResponse {
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    message: Option<String>,
    #[serde(default)]
    query: Option<String>,
    #[serde(default, rename = "regionName")]
    region_name: Option<String>,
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

    let client = match reqwest::Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(PROVIDER_TIMEOUT)
        .user_agent(concat!("Project-CPE/", env!("CARGO_PKG_VERSION")))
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

    async fn fetch_best(&self) -> Result<CachedRecord, String> {
        let mut errors = Vec::new();

        match self.fetch_ip9().await {
            Ok(record) => return Ok(record),
            Err(err) => {
                warn!(provider = "ip9.com.cn", error = %err, "Public IP provider failed");
                errors.push(format!("ip9.com.cn: {err}"));
            }
        }

        match self.fetch_ipapi().await {
            Ok(record) => Ok(record),
            Err(err) => {
                warn!(provider = "ip-api.com", error = %err, "Public IP provider failed");
                errors.push(format!("ip-api.com: {err}"));
                Err(errors.join("；"))
            }
        }
    }

    async fn fetch_ip9(&self) -> Result<CachedRecord, String> {
        let response = self
            .client
            .get(IP9_URL)
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|err| describe_reqwest_error(&err))?;
        check_http_status(response.status())?;
        let body = response
            .text()
            .await
            .map_err(|err| describe_reqwest_error(&err))?;
        parse_ip9_body(&body)
    }

    async fn fetch_ipapi(&self) -> Result<CachedRecord, String> {
        let response = self
            .client
            .get(IPAPI_URL)
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|err| describe_reqwest_error(&err))?;
        check_http_status(response.status())?;
        let body = response
            .text()
            .await
            .map_err(|err| describe_reqwest_error(&err))?;
        parse_ipapi_body(&body)
    }
}

fn check_http_status(status: reqwest::StatusCode) -> Result<(), String> {
    if status.is_success() {
        return Ok(());
    }
    if status.as_u16() == 429 {
        return Err("HTTP 429（触发限流）".to_string());
    }
    Err(format!("HTTP {}", status.as_u16()))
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
    build_record(ip, province, city, &isp, "ip9")
}

fn parse_ipapi_body(body: &str) -> Result<CachedRecord, String> {
    let payload: IpApiResponse =
        serde_json::from_str(body).map_err(|_| "响应 JSON 解析失败".to_string())?;
    if payload.status.as_deref() != Some("success") {
        let reason = clean_text(payload.message.as_deref(), 80);
        return Err(if reason.is_empty() {
            "查询失败".to_string()
        } else {
            reason
        });
    }
    let ip = clean_ipv4(payload.query.as_deref())?;
    let province = clean_text(payload.region_name.as_deref(), 24);
    let city = clean_text(payload.city.as_deref(), 24);
    let isp = clean_text(payload.isp.as_deref(), 120);
    build_record(ip, province, city, &isp, "ip-api")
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

/// 组合展示用区域：省级 + 地级市（如 "广西" + "玉林" → "广西玉林"）
fn compose_region(province: &str, city: &str) -> String {
    let province = province.trim();
    let city = city.trim();
    if province.is_empty() {
        city.to_string()
    } else if city.is_empty() || province == city || city.starts_with(province) {
        province.to_string()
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
    fn parses_ipapi_success_and_failure_payload() {
        let body = r#"{"status":"success","country":"中国","regionName":"广西","city":"柳州","isp":"China Unicom Guangxi Province Network","query":"171.38.2.81"}"#;
        let record = parse_ipapi_body(body).expect("ip-api payload should parse");
        assert_eq!(record.ipv4, "171.38.2.81");
        assert_eq!(record.region, "广西柳州");
        assert_eq!(record.carrier, "联通");
        assert_eq!(record.source, "ip-api");

        let failed = r#"{"status":"fail","message":"reserved range","query":"10.0.0.1"}"#;
        let err = parse_ipapi_body(failed).expect_err("reserved IP should fail");
        assert!(err.contains("reserved range"));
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
        let record = CachedRecord {
            version: CACHE_SCHEMA_VERSION,
            ipv4: "171.38.2.81".to_string(),
            province: "广西".to_string(),
            city: "玉林".to_string(),
            region: "广西玉林".to_string(),
            carrier: "联通".to_string(),
            carrier_raw: "中国联通".to_string(),
            source: "ip9".to_string(),
            updated_at: Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true),
        };
        write_cache_file(&path, &record).expect("cache write should succeed");
        let loaded = read_cache_file(&path).expect("cache read should succeed");
        assert_eq!(loaded.ipv4, record.ipv4);
        assert_eq!(loaded.region, record.region);
        assert_eq!(loaded.carrier, record.carrier);
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn marks_stale_when_last_error_exists() {
        let record = CachedRecord {
            version: CACHE_SCHEMA_VERSION,
            ipv4: "171.38.2.81".to_string(),
            province: "广西".to_string(),
            city: "玉林".to_string(),
            region: "广西玉林".to_string(),
            carrier: "联通".to_string(),
            carrier_raw: "中国联通".to_string(),
            source: "ip9".to_string(),
            updated_at: Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true),
        };
        let fresh = build_info(&record, None);
        assert!(!fresh.stale);
        assert!(fresh.error.is_none());
        let stale = build_info(&record, Some("请求超时"));
        assert!(stale.stale);
        assert_eq!(stale.error.as_deref(), Some("请求超时"));
    }
}
