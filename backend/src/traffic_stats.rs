//! 流量统计模块（仅统计 sipa_eth0 接口）
//!
//! 后台每 5 秒读取 `/sys/class/net/sipa_eth0/statistics/{rx_bytes,tx_bytes}`，
//! 把增量累加到持久化计数（二进制同级目录 traffic_stats.json），
//! 因此离线、重启或接口重建后累计值仍会保留。
//!
//! - 计数基线：保存上次读取的原始计数器；若接口重建/设备重启导致计数器归零
//!   （current < previous），则把当前原始值整体视为新增流量。
//! - 额度：用户设定的流量上限（字节），用于计算已用/剩余占比。
//! - 清空：仅重置已用流量与基线，保留额度设置。
//! - 持久化：流量变化时按节流间隔写入（≥15 秒），设置额度/清空时立即写入。
//! - 并发：所有状态修改与文件写入都在 `write_lock` 内完成（锁顺序固定为
//!   write_lock → state），避免采样与设置额度并发时旧快照覆盖新额度。

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use chrono::{SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use tokio::sync::{Mutex, RwLock};
use tracing::{info, warn};

use crate::models::TrafficStatsInfo;

/// 统计的接口（模组侧数据口）
const INTERFACE: &str = "sipa_eth0";
/// 持久化文件名（与二进制同级）
const FILE_NAME: &str = "traffic_stats.json";
/// 文件结构版本
const SCHEMA_VERSION: u32 = 1;
/// 采样间隔
const SAMPLE_INTERVAL: Duration = Duration::from_secs(5);
/// 有流量变化时最短持久化间隔（降低闪存写入频率）
const PERSIST_MIN_INTERVAL: Duration = Duration::from_secs(15);
/// 默认额度：10 GiB
const DEFAULT_QUOTA_BYTES: u64 = 10 * 1024 * 1024 * 1024;
/// 最小额度：1 MiB
const MIN_QUOTA_BYTES: u64 = 1024 * 1024;
/// 最大额度：1 PiB
const MAX_QUOTA_BYTES: u64 = 1 << 50;

static SERVICE: OnceLock<TrafficStatsService> = OnceLock::new();

/// 持久化到 traffic_stats.json 的统计状态
#[derive(Debug, Clone, Serialize, Deserialize)]
struct PersistedState {
    #[serde(default = "default_version")]
    version: u32,
    #[serde(default = "default_interface")]
    interface: String,
    #[serde(default = "default_quota")]
    quota_bytes: u64,
    #[serde(default)]
    used_rx_bytes: u64,
    #[serde(default)]
    used_tx_bytes: u64,
    #[serde(default)]
    last_raw_rx_bytes: u64,
    #[serde(default)]
    last_raw_tx_bytes: u64,
    #[serde(default)]
    started_at: String,
    #[serde(default)]
    updated_at: String,
}

fn default_version() -> u32 {
    SCHEMA_VERSION
}

fn default_interface() -> String {
    INTERFACE.to_string()
}

fn default_quota() -> u64 {
    DEFAULT_QUOTA_BYTES
}

struct TrafficStatsService {
    path: PathBuf,
    state: RwLock<PersistedState>,
    /// 串行化「状态修改 + 文件写入」，同时记录上次落盘时间用于节流
    write_lock: Mutex<Instant>,
}

fn now_rfc3339() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true)
}

fn round2(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}

/// 读取 sipa_eth0 当前原始计数器（rx, tx），接口不存在时返回 None
fn read_raw_counters() -> Option<(u64, u64)> {
    let base = format!("/sys/class/net/{INTERFACE}/statistics");
    let rx = fs::read_to_string(format!("{base}/rx_bytes"))
        .ok()?
        .trim()
        .parse::<u64>()
        .ok()?;
    let tx = fs::read_to_string(format!("{base}/tx_bytes"))
        .ok()?
        .trim()
        .parse::<u64>()
        .ok()?;
    Some((rx, tx))
}

/// 计算相邻两次采样之间的增量：
/// 正常情况为差值；若接口重建/设备重启导致计数器回退，则当前值全部视为新增流量。
fn compute_delta(previous: u64, current: u64) -> u64 {
    if current >= previous {
        current - previous
    } else {
        current
    }
}

/// 初始化流量统计服务并启动后台采样任务
pub fn init_and_spawn() {
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(Path::to_path_buf))
        .unwrap_or_else(|| PathBuf::from("."));
    let path = exe_dir.join(FILE_NAME);
    let now = now_rfc3339();

    let state = match read_state_file(&path) {
        Some(mut loaded) => {
            normalize_loaded(&mut loaded, &now);
            info!(path = %path.display(), "Loaded traffic stats");
            loaded
        }
        None => {
            // 首次启动：以当前原始计数器为基线，避免把安装前的历史计数计入
            let (raw_rx, raw_tx) = read_raw_counters().unwrap_or((0, 0));
            let fresh = PersistedState {
                version: SCHEMA_VERSION,
                interface: INTERFACE.to_string(),
                quota_bytes: DEFAULT_QUOTA_BYTES,
                used_rx_bytes: 0,
                used_tx_bytes: 0,
                last_raw_rx_bytes: raw_rx,
                last_raw_tx_bytes: raw_tx,
                started_at: now.clone(),
                updated_at: now,
            };
            if let Err(err) = write_state_file(&path, &fresh) {
                warn!(error = %err, path = %path.display(), "Failed to persist initial traffic stats");
            }
            info!(path = %path.display(), "Initialized traffic stats");
            fresh
        }
    };

    let service = TrafficStatsService {
        path,
        state: RwLock::new(state),
        write_lock: Mutex::new(Instant::now()),
    };

    if SERVICE.set(service).is_err() {
        return;
    }

    tokio::spawn(async {
        loop {
            tokio::time::sleep(SAMPLE_INTERVAL).await;
            sample_once().await;
        }
    });
}

/// 读取当前流量统计快照
pub async fn current_stats() -> Result<TrafficStatsInfo, String> {
    let service = SERVICE
        .get()
        .ok_or_else(|| "流量统计服务尚未初始化".to_string())?;
    let state = service.state.read().await;
    Ok(build_info(&state))
}

/// 设置流量额度（字节），立即持久化
pub async fn set_quota(quota_bytes: u64) -> Result<TrafficStatsInfo, String> {
    if quota_bytes < MIN_QUOTA_BYTES {
        return Err("额度不能小于 1 MB".to_string());
    }
    if quota_bytes > MAX_QUOTA_BYTES {
        return Err("额度不能超过 1024 TB".to_string());
    }
    let service = SERVICE
        .get()
        .ok_or_else(|| "流量统计服务尚未初始化".to_string())?;

    let mut last_persist = service.write_lock.lock().await;
    let snapshot = {
        let mut state = service.state.write().await;
        state.quota_bytes = quota_bytes;
        state.clone()
    };

    write_state_file(&service.path, &snapshot).map_err(|err| format!("保存流量统计失败: {err}"))?;
    *last_persist = Instant::now();
    Ok(build_info(&snapshot))
}

/// 清空累计流量统计（保留额度），并以当前原始计数器作为新基线
pub async fn clear_stats() -> Result<TrafficStatsInfo, String> {
    let service = SERVICE
        .get()
        .ok_or_else(|| "流量统计服务尚未初始化".to_string())?;
    let (raw_rx, raw_tx) = read_raw_counters().unwrap_or((0, 0));
    let now = now_rfc3339();

    let mut last_persist = service.write_lock.lock().await;
    let snapshot = {
        let mut state = service.state.write().await;
        state.used_rx_bytes = 0;
        state.used_tx_bytes = 0;
        state.last_raw_rx_bytes = raw_rx;
        state.last_raw_tx_bytes = raw_tx;
        state.started_at = now.clone();
        state.updated_at = now;
        state.clone()
    };

    write_state_file(&service.path, &snapshot).map_err(|err| format!("保存流量统计失败: {err}"))?;
    *last_persist = Instant::now();
    Ok(build_info(&snapshot))
}

/// 单次采样：累加 sipa_eth0 上下行字节增量，按需节流持久化
async fn sample_once() {
    let Some(service) = SERVICE.get() else {
        return;
    };
    let Some((raw_rx, raw_tx)) = read_raw_counters() else {
        // 接口暂不可用（如切换 USB 模式）：跳过本次采样，保留原基线
        return;
    };

    let mut last_persist = service.write_lock.lock().await;
    let mut state = service.state.write().await;
    let delta_rx = compute_delta(state.last_raw_rx_bytes, raw_rx);
    let delta_tx = compute_delta(state.last_raw_tx_bytes, raw_tx);

    if delta_rx == 0 && delta_tx == 0 {
        // 没有新增流量；若计数器回退后保持不变，仍需更新基线
        state.last_raw_rx_bytes = raw_rx;
        state.last_raw_tx_bytes = raw_tx;
        return;
    }

    state.used_rx_bytes = state.used_rx_bytes.saturating_add(delta_rx);
    state.used_tx_bytes = state.used_tx_bytes.saturating_add(delta_tx);
    state.last_raw_rx_bytes = raw_rx;
    state.last_raw_tx_bytes = raw_tx;
    state.updated_at = now_rfc3339();

    if last_persist.elapsed() >= PERSIST_MIN_INTERVAL {
        if let Err(err) = write_state_file(&service.path, &state) {
            warn!(error = %err, path = %service.path.display(), "Failed to persist traffic stats");
        }
        *last_persist = Instant::now();
    }
}

fn build_info(state: &PersistedState) -> TrafficStatsInfo {
    let used = state.used_rx_bytes.saturating_add(state.used_tx_bytes);
    let quota = state.quota_bytes.max(1);
    let used_ratio = used as f64 / quota as f64;
    let used_percent = (used_ratio * 100.0).clamp(0.0, 100.0);
    let remaining = quota.saturating_sub(used);
    let remaining_percent = (100.0 - used_ratio * 100.0).clamp(0.0, 100.0);
    let over_quota = used > quota;
    let over_bytes = used.saturating_sub(quota);

    TrafficStatsInfo {
        interface: INTERFACE.to_string(),
        quota_bytes: state.quota_bytes,
        used_bytes: used,
        rx_bytes: state.used_rx_bytes,
        tx_bytes: state.used_tx_bytes,
        used_percent: round2(used_percent),
        remaining_bytes: remaining,
        remaining_percent: round2(remaining_percent),
        over_quota,
        over_bytes,
        updated_at: state.updated_at.clone(),
        started_at: state.started_at.clone(),
        sampling_interval_secs: SAMPLE_INTERVAL.as_secs(),
    }
}

fn normalize_loaded(state: &mut PersistedState, now: &str) {
    state.version = SCHEMA_VERSION;
    state.interface = INTERFACE.to_string();
    if state.quota_bytes < MIN_QUOTA_BYTES || state.quota_bytes > MAX_QUOTA_BYTES {
        state.quota_bytes = DEFAULT_QUOTA_BYTES;
    }
    if state.started_at.is_empty() {
        state.started_at = now.to_string();
    }
    if state.updated_at.is_empty() {
        state.updated_at = state.started_at.clone();
    }
}

fn read_state_file(path: &Path) -> Option<PersistedState> {
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str::<PersistedState>(&raw).ok()
}

fn write_state_file(path: &Path, state: &PersistedState) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|err| format!("创建目录失败: {err}"))?;
        }
    }
    let data = serde_json::to_vec_pretty(state).map_err(|err| format!("序列化失败: {err}"))?;
    let tmp_path = path.with_extension("json.tmp");
    fs::write(&tmp_path, data).map_err(|err| format!("写入失败: {err}"))?;
    fs::rename(&tmp_path, path).map_err(|err| {
        let _ = fs::remove_file(&tmp_path);
        format!("替换文件失败: {err}")
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_state() -> PersistedState {
        PersistedState {
            version: SCHEMA_VERSION,
            interface: INTERFACE.to_string(),
            quota_bytes: 10 * 1024 * 1024 * 1024,
            used_rx_bytes: 3 * 1024 * 1024 * 1024,
            used_tx_bytes: 1024 * 1024 * 1024,
            last_raw_rx_bytes: 100,
            last_raw_tx_bytes: 50,
            started_at: "2026-12-20T00:00:00Z".to_string(),
            updated_at: "2026-12-20T01:00:00Z".to_string(),
        }
    }

    #[test]
    fn delta_handles_normal_and_counter_reset() {
        assert_eq!(compute_delta(100, 250), 150);
        assert_eq!(compute_delta(100, 100), 0);
        // 计数器归零（重启/接口重建）后当前值整体视为新增
        assert_eq!(compute_delta(1000, 40), 40);
        assert_eq!(compute_delta(1000, 0), 0);
    }

    #[test]
    fn builds_usage_ratio_and_remaining() {
        let info = build_info(&sample_state());
        assert_eq!(info.interface, "sipa_eth0");
        assert_eq!(info.used_bytes, 4 * 1024 * 1024 * 1024);
        assert_eq!(info.remaining_bytes, 6 * 1024 * 1024 * 1024);
        assert!((info.used_percent - 40.0).abs() < 0.001);
        assert!((info.remaining_percent - 60.0).abs() < 0.001);
        assert!(!info.over_quota);
        assert_eq!(info.over_bytes, 0);
        assert_eq!(info.sampling_interval_secs, 5);
    }

    #[test]
    fn reports_over_quota_state() {
        let mut state = sample_state();
        state.quota_bytes = 2 * 1024 * 1024 * 1024;
        let info = build_info(&state);
        assert!(info.over_quota);
        assert_eq!(info.used_percent, 100.0);
        assert_eq!(info.remaining_percent, 0.0);
        assert_eq!(info.remaining_bytes, 0);
        assert_eq!(info.over_bytes, 2 * 1024 * 1024 * 1024);
    }

    #[test]
    fn normalizes_loaded_state() {
        let mut state = sample_state();
        state.interface = "usb0".to_string();
        state.quota_bytes = 0;
        state.started_at.clear();
        state.updated_at.clear();
        normalize_loaded(&mut state, "2026-12-21T00:00:00Z");
        assert_eq!(state.interface, "sipa_eth0");
        assert_eq!(state.quota_bytes, DEFAULT_QUOTA_BYTES);
        assert_eq!(state.started_at, "2026-12-21T00:00:00Z");
        assert_eq!(state.updated_at, "2026-12-21T00:00:00Z");
    }

    #[test]
    fn state_file_roundtrip() {
        let path = std::env::temp_dir().join(format!(
            "udx710-traffic-stats-test-{}.json",
            std::process::id()
        ));
        let _ = fs::remove_file(&path);
        let state = sample_state();
        write_state_file(&path, &state).expect("write should succeed");
        let loaded = read_state_file(&path).expect("read should succeed");
        assert_eq!(loaded.quota_bytes, state.quota_bytes);
        assert_eq!(loaded.used_rx_bytes, state.used_rx_bytes);
        assert_eq!(loaded.used_tx_bytes, state.used_tx_bytes);
        assert_eq!(loaded.last_raw_rx_bytes, state.last_raw_rx_bytes);
        assert_eq!(loaded.started_at, state.started_at);
        let _ = fs::remove_file(&path);
    }
}
