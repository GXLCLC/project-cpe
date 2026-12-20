//! 小区锁守护模块
//!
//! UDX710 使用 `AT+SPFORCEFRQ=<rat>,2,<arfcn>,<pci>` 硬锁单个 PCI 小区后，
//! 目标小区若在夜间（常见 04:00–05:00 基站节能/维护）短暂消失，基带不会重新
//! 搜索其他小区，也不会在目标恢复后自动重驻，导致持续无服务。
//!
//! 本模块提供：
//! - 夜间保护窗口：在设定时间（默认 03:30–06:30，北京时间）自动解除小区锁，
//!   窗口结束后按记录的原锁定参数自动重锁；
//! - 掉线自愈看门狗：白天锁定期间持续检测注册状态，异常超过阈值后自动重放锁定
//!   流程（`SFUN=5 → 清锁 → 重设锁定 → SFUN=4`），仍失败则自动解
//!   锁并回退到 4G/5G 自动模式、恢复数据连接；
//! - 事件记录：保留最近 30 条事件，持久化到二进制同级 `cell_lock_guard.json`。

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{OnceLock};
use std::time::{Duration, Instant};

use chrono::{FixedOffset, SecondsFormat, Timelike, Utc};
use serde::{Deserialize, Serialize};
use tokio::sync::RwLock;
use tracing::{info, warn};
use zbus::Connection;

use crate::dbus::{
    ensure_data_active, query_nr_registration, send_at_command_with_timeout, set_radio_mode,
    NrRegistrationState,
};
use crate::models::{
    CellGuardEvent, CellGuardLock, CellGuardSettings, CellGuardSettingsPatch, CellGuardStatusResponse,
    RadioMode,
};

/// 守护状态文件名（与二进制、data.db、config.json 同级）
const STATE_FILE_NAME: &str = "cell_lock_guard.json";
/// 持久化事件上限
const EVENT_LIMIT: usize = 30;
/// 单条 AT 指令超时
const AT_TIMEOUT: Duration = Duration::from_secs(10);
/// SFUN=4 恢复指令超时
const AT_SHORT_TIMEOUT: Duration = Duration::from_secs(8);
/// 服务启动后首次检查的延迟（等待模组就绪）
const INITIAL_DELAY: Duration = Duration::from_secs(12);
/// 重放锁定后等待重新驻网的时长
const RECOVERY_SETTLE: Duration = Duration::from_secs(20);
/// 状态恢复事件的最短异常时长（避免瞬断刷屏）
const RECOVERY_LOG_MIN_ABNORMAL: u64 = 30;

/// 默认夜间窗口开始（03:30）
const DEFAULT_START_MINUTE: u32 = 3 * 60 + 30;
/// 默认夜间窗口结束（06:30）
const DEFAULT_END_MINUTE: u32 = 6 * 60 + 30;

static SERVICE: OnceLock<CellGuardService> = OnceLock::new();

#[derive(Debug, Clone, Serialize, Deserialize)]
struct PersistedState {
    #[serde(default)]
    settings: CellGuardSettings,
    #[serde(default)]
    desired_lock: Option<CellGuardLock>,
    #[serde(default)]
    suspended: bool,
    #[serde(default)]
    events: Vec<CellGuardEvent>,
}

impl Default for PersistedState {
    fn default() -> Self {
        Self {
            settings: CellGuardSettings::default(),
            desired_lock: None,
            suspended: false,
            events: Vec::new(),
        }
    }
}

#[derive(Debug, Clone)]
struct RuntimeState {
    last_check_at: Option<String>,
    last_modem_lock: Option<CellGuardLock>,
    registration: String,
    health: String,
    abnormal_since: Option<String>,
    abnormal_since_instant: Option<Instant>,
    recovery_attempts_used: u32,
}

impl Default for RuntimeState {
    fn default() -> Self {
        Self {
            last_check_at: None,
            last_modem_lock: None,
            registration: "等待首次检测".to_string(),
            health: "unknown".to_string(),
            abnormal_since: None,
            abnormal_since_instant: None,
            recovery_attempts_used: 0,
        }
    }
}

struct CellGuardService {
    state_path: PathBuf,
    state: RwLock<PersistedState>,
    runtime: RwLock<RuntimeState>,
}

// ============ 纯函数：时间窗口 / 设置校验 / 解析 / 事件 ============

fn parse_hhmm(value: &str) -> Option<u32> {
    let trimmed = value.trim();
    let (hh, mm) = trimmed.split_once(':')?;
    if hh.len() != 2 || mm.len() != 2 {
        return None;
    }
    let hour: u32 = hh.parse().ok()?;
    let minute: u32 = mm.parse().ok()?;
    if hour > 23 || minute > 59 {
        return None;
    }
    Some(hour * 60 + minute)
}

fn parse_hhmm_or(value: &str, fallback: u32) -> u32 {
    parse_hhmm(value).unwrap_or(fallback)
}

/// 判断分钟数是否落在 [start, end) 窗口内；支持跨午夜（如 23:00–05:00）
fn is_in_window(minute: u32, start: u32, end: u32) -> bool {
    if start == end {
        return false;
    }
    if start < end {
        minute >= start && minute < end
    } else {
        minute >= start || minute < end
    }
}

fn local_now() -> chrono::DateTime<FixedOffset> {
    let offset = FixedOffset::east_opt(8 * 3600).expect("valid +08:00 offset");
    Utc::now().with_timezone(&offset)
}

fn current_minute(dt: &chrono::DateTime<FixedOffset>) -> u32 {
    dt.hour() * 60 + dt.minute()
}

fn now_iso() -> String {
    local_now().to_rfc3339_opts(SecondsFormat::Secs, false)
}

/// 将 patch 合并到现有设置并做完整校验
fn apply_settings_patch(
    mut settings: CellGuardSettings,
    patch: CellGuardSettingsPatch,
) -> Result<CellGuardSettings, String> {
    if let Some(v) = patch.enabled {
        settings.enabled = v;
    }
    if let Some(v) = patch.nightly_unlock_enabled {
        settings.nightly_unlock_enabled = v;
    }
    if let Some(v) = patch.nightly_unlock_start {
        settings.nightly_unlock_start = v.trim().to_string();
    }
    if let Some(v) = patch.nightly_unlock_end {
        settings.nightly_unlock_end = v.trim().to_string();
    }
    if let Some(v) = patch.relock_after_window {
        settings.relock_after_window = v;
    }
    if let Some(v) = patch.failure_threshold_secs {
        settings.failure_threshold_secs = v;
    }
    if let Some(v) = patch.recovery_attempts {
        settings.recovery_attempts = v;
    }
    if let Some(v) = patch.check_interval_secs {
        settings.check_interval_secs = v;
    }
    validate_settings(settings)
}

fn validate_settings(mut settings: CellGuardSettings) -> Result<CellGuardSettings, String> {
    let start = parse_hhmm(&settings.nightly_unlock_start)
        .ok_or_else(|| "夜间解锁开始时间格式无效，应为 HH:MM（如 03:30）".to_string())?;
    let end = parse_hhmm(&settings.nightly_unlock_end)
        .ok_or_else(|| "夜间解锁结束时间格式无效，应为 HH:MM（如 06:30）".to_string())?;
    if start == end {
        return Err("夜间解锁开始与结束时间不能相同".to_string());
    }
    settings.nightly_unlock_start = format!("{:02}:{:02}", start / 60, start % 60);
    settings.nightly_unlock_end = format!("{:02}:{:02}", end / 60, end % 60);

    if !(30..=1800).contains(&settings.failure_threshold_secs) {
        return Err("掉线判定阈值需在 30–1800 秒之间（0.5–30 分钟）".to_string());
    }
    if settings.recovery_attempts > 3 {
        return Err("自动重放次数需在 0–3 之间".to_string());
    }
    if !(10..=300).contains(&settings.check_interval_secs) {
        return Err("检查间隔需在 10–300 秒之间".to_string());
    }
    Ok(settings)
}

fn rat_name(rat: u8) -> &'static str {
    match rat {
        16 => "NR",
        12 => "LTE",
        _ => "未知制式",
    }
}

fn lock_label(lock: &CellGuardLock) -> String {
    format!("{} ARFCN={} PCI={}", rat_name(lock.rat), lock.arfcn, lock.pci)
}

/// 解析 `+SPFORCEFRQ: <rat>,3[,<arfcn>,<pci>]` 回读结果
fn parse_forcefrq_response(response: &str, rat: u8) -> Option<CellGuardLock> {
    let prefix = format!("+SPFORCEFRQ: {},3", rat);
    for line in response.lines() {
        let line = line.trim();
        if let Some(rest) = line.strip_prefix(&prefix) {
            let data = rest.trim_start_matches(',').trim();
            if data.is_empty() {
                continue;
            }
            let parts: Vec<&str> = data.split(',').collect();
            let arfcn = parts.first().and_then(|s| s.trim().parse::<u32>().ok())?;
            let pci = parts.get(1).and_then(|s| s.trim().parse::<u16>().ok())?;
            if arfcn == 0 {
                return None;
            }
            return Some(CellGuardLock { rat, arfcn, pci });
        }
    }
    None
}

/// 解析 `+CEREG: <n>,<stat>,...` 中的 stat
fn parse_reg_stat(response: &str, prefix: &str) -> Option<u8> {
    for line in response.lines() {
        let line = line.trim();
        if let Some(rest) = line.strip_prefix(prefix) {
            let parts: Vec<&str> = rest
                .split(',')
                .map(|p| p.trim().trim_matches('"'))
                .collect();
            if parts.len() >= 2 {
                return parts[1].parse::<u8>().ok();
            }
        }
    }
    None
}

fn push_event_limited(events: &mut Vec<CellGuardEvent>, event: CellGuardEvent) {
    events.push(event);
    if events.len() > EVENT_LIMIT {
        let drain = events.len() - EVENT_LIMIT;
        events.drain(0..drain);
    }
}

fn add_event(state: &mut PersistedState, kind: &str, message: impl Into<String>) {
    push_event_limited(
        &mut state.events,
        CellGuardEvent {
            time: now_iso(),
            kind: kind.to_string(),
            message: message.into(),
        },
    );
}

// ============ 持久化 ============

fn state_file_path() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf))
        .unwrap_or_else(|| PathBuf::from("."))
        .join(STATE_FILE_NAME)
}

fn load_state(path: &Path) -> PersistedState {
    match fs::read_to_string(path) {
        Ok(content) => match serde_json::from_str::<PersistedState>(&content) {
            Ok(mut state) => {
                if let Err(err) = validate_settings(state.settings.clone()) {
                    warn!(error = %err, "Invalid cell guard settings in file, using defaults");
                    state.settings = CellGuardSettings::default();
                }
                state
            }
            Err(err) => {
                warn!(error = %err, path = %path.display(), "Failed to parse cell guard state, using defaults");
                PersistedState::default()
            }
        },
        Err(_) => PersistedState::default(),
    }
}

fn save_state(path: &Path, state: &PersistedState) -> Result<(), String> {
    let content = serde_json::to_string_pretty(state)
        .map_err(|e| format!("序列化小区锁守护状态失败: {}", e))?;
    fs::write(path, content).map_err(|e| format!("写入小区锁守护状态失败: {}", e))
}

// ============ AT 操作 ============

async fn at_cmd(conn: &Connection, cmd: &str, timeout: Duration) -> Result<(), String> {
    send_at_command_with_timeout(conn, cmd, timeout)
        .await
        .map(|_| ())
}

async fn at_query(conn: &Connection, cmd: &str, timeout: Duration) -> Result<String, String> {
    send_at_command_with_timeout(conn, cmd, timeout).await
}

/// 回读模组当前小区锁定；无锁定返回 Ok(None)
async fn read_modem_lock(conn: &Connection) -> Result<Option<CellGuardLock>, String> {
    let mut last_err: Option<String> = None;
    for rat in [16u8, 12u8] {
        let cmd = format!("AT+SPFORCEFRQ={},3", rat);
        match at_query(conn, &cmd, AT_SHORT_TIMEOUT).await {
            Ok(resp) => {
                if let Some(lock) = parse_forcefrq_response(&resp, rat) {
                    return Ok(Some(lock));
                }
            }
            Err(e) => last_err = Some(e),
        }
    }
    match last_err {
        Some(e) => Err(e),
        None => Ok(None),
    }
}

/// 解除 NR + LTE 小区锁定，保证最终恢复 SFUN=4
async fn clear_lock_flow(conn: &Connection) -> Result<(), String> {
    let steps = ["AT+SFUN=5", "AT+SPFORCEFRQ=16,0", "AT+SPFORCEFRQ=12,0"];
    let mut first_err: Option<String> = None;
    for cmd in steps {
        if let Err(e) = at_cmd(conn, cmd, AT_TIMEOUT).await {
            first_err = Some(format!("{} 失败: {}", cmd, e));
            break;
        }
    }
    if let Err(e) = at_cmd(conn, "AT+SFUN=4", AT_SHORT_TIMEOUT).await {
        if first_err.is_none() {
            first_err = Some(format!("AT+SFUN=4 失败: {}", e));
        }
    }
    match first_err {
        Some(e) => Err(e),
        None => Ok(()),
    }
}

/// 应用小区锁定（清空旧锁 → 设置目标锁 → 恢复模式），保证最终恢复 SFUN=4
async fn apply_lock_flow(conn: &Connection, lock: &CellGuardLock) -> Result<(), String> {
    let lock_cmd = format!("AT+SPFORCEFRQ={},2,{},{}", lock.rat, lock.arfcn, lock.pci);
    let steps = [
        "AT+SFUN=5".to_string(),
        "AT+SPFORCEFRQ=16,0".to_string(),
        "AT+SPFORCEFRQ=12,0".to_string(),
        lock_cmd,
    ];
    let mut first_err: Option<String> = None;
    for cmd in &steps {
        if let Err(e) = at_cmd(conn, cmd, AT_TIMEOUT).await {
            first_err = Some(format!("{} 失败: {}", cmd, e));
            break;
        }
    }
    if let Err(e) = at_cmd(conn, "AT+SFUN=4", AT_SHORT_TIMEOUT).await {
        if first_err.is_none() {
            first_err = Some(format!("AT+SFUN=4 失败: {}", e));
        }
    }
    match first_err {
        Some(e) => Err(e),
        None => Ok(()),
    }
}

/// 检查锁定制式对应的注册状态；返回 (是否正常注册, 状态说明)
async fn check_lock_health(conn: &Connection, lock: &CellGuardLock) -> (bool, String) {
    if lock.rat == 16 {
        match query_nr_registration(conn).await {
            NrRegistrationState::Registered => (true, "已注册 5G".to_string()),
            NrRegistrationState::Limited => (false, "仅紧急服务(受限)".to_string()),
            NrRegistrationState::Searching => (false, "5G 搜索注册中".to_string()),
            NrRegistrationState::NotRegistered => (false, "未注册 5G".to_string()),
            NrRegistrationState::Unknown => (false, "5G 注册状态未知".to_string()),
        }
    } else {
        let resp = at_query(conn, "AT+CEREG?", AT_SHORT_TIMEOUT)
            .await
            .unwrap_or_default();
        match parse_reg_stat(&resp, "+CEREG:") {
            Some(1) | Some(5) => (true, "已注册 4G".to_string()),
            Some(2) => (false, "4G 搜索注册中".to_string()),
            Some(0) | Some(3) => (false, "未注册 4G".to_string()),
            Some(stat) => (false, format!("4G 注册异常(stat={})", stat)),
            None => (false, "4G 注册状态未知".to_string()),
        }
    }
}

// ============ 状态更新辅助 ============

async fn record_event(service: &CellGuardService, kind: &str, message: impl Into<String>) {
    let mut state = service.state.write().await;
    add_event(&mut state, kind, message);
    let _ = save_state(&service.state_path, &state);
}

async fn reset_runtime_abnormal(service: &CellGuardService) {
    let mut rt = service.runtime.write().await;
    rt.abnormal_since = None;
    rt.abnormal_since_instant = None;
    rt.recovery_attempts_used = 0;
}

/// 自动恢复失败：清锁、切回 Auto、恢复数据连接并记录事件
async fn fallback_to_auto(service: &CellGuardService, conn: &Connection, reason: &str) {
    let clear_res = clear_lock_flow(conn).await;
    let mode_res = tokio::time::timeout(
        Duration::from_secs(15),
        set_radio_mode(conn, RadioMode::Auto),
    )
    .await;
    tokio::time::sleep(Duration::from_secs(2)).await;
    let data_active = ensure_data_active(conn).await;

    let mut detail = reason.to_string();
    if let Err(e) = clear_res {
        detail.push_str(&format!("；解锁失败: {}", e));
    }
    match mode_res {
        Ok(Ok(())) => {}
        Ok(Err(e)) => detail.push_str(&format!("；切换 Auto 失败: {}", e)),
        Err(_) => detail.push_str("；切换 Auto 超时"),
    }

    {
        let mut state = service.state.write().await;
        state.desired_lock = None;
        state.suspended = false;
        add_event(
            &mut state,
            "auto_fallback",
            format!(
                "自动恢复失败（{}），已解除小区锁并回退到 4G/5G 自动模式{}",
                detail,
                if data_active {
                    "，数据连接正常"
                } else {
                    "，请检查移动数据开关"
                }
            ),
        );
        let _ = save_state(&service.state_path, &state);
    }

    let mut rt = service.runtime.write().await;
    rt.health = "fallback".to_string();
    rt.registration = "已回退到 4G/5G 自动模式".to_string();
    rt.last_check_at = Some(now_iso());
    rt.last_modem_lock = None;
    rt.abnormal_since = None;
    rt.abnormal_since_instant = None;
    rt.recovery_attempts_used = 0;
}

// ============ 后台守护循环 ============

/// 初始化小区锁守护并启动后台检查任务
pub fn init_and_spawn(conn: std::sync::Arc<Connection>) {
    let path = state_file_path();
    let state = load_state(&path);
    info!(
        path = %path.display(),
        enabled = state.settings.enabled,
        window = %format!("{}-{}", state.settings.nightly_unlock_start, state.settings.nightly_unlock_end),
        "Cell lock guard initialized"
    );

    let service = CellGuardService {
        state_path: path,
        state: RwLock::new(state),
        runtime: RwLock::new(RuntimeState::default()),
    };
    if SERVICE.set(service).is_err() {
        return;
    }

    tokio::spawn(async move {
        tokio::time::sleep(INITIAL_DELAY).await;
        loop {
            run_tick(&conn).await;
            let interval = SERVICE
                .get()
                .map(|s| s.state.try_read().map(|st| st.settings.check_interval_secs).unwrap_or(30))
                .unwrap_or(30)
                .clamp(10, 300);
            tokio::time::sleep(Duration::from_secs(interval)).await;
        }
    });
}

async fn run_tick(conn: &Connection) {
    let Some(service) = SERVICE.get() else {
        return;
    };
    let snapshot = service.state.read().await.clone();
    let settings = snapshot.settings.clone();
    let now = local_now();
    let in_window = is_in_window(
        current_minute(&now),
        parse_hhmm_or(&settings.nightly_unlock_start, DEFAULT_START_MINUTE),
        parse_hhmm_or(&settings.nightly_unlock_end, DEFAULT_END_MINUTE),
    );

    // 1. 守护停用：若处于夜间挂起则恢复原锁定，然后跳过检测
    if !settings.enabled {
        if snapshot.suspended {
            if let Some(lock) = snapshot.desired_lock.clone() {
                match apply_lock_flow(conn, &lock).await {
                    Ok(_) => {
                        let mut state = service.state.write().await;
                        state.suspended = false;
                        add_event(
                            &mut state,
                            "guard_disabled_restore",
                            format!("守护已停用，已恢复原先的小区锁定（{}）", lock_label(&lock)),
                        );
                        let _ = save_state(&service.state_path, &state);
                    }
                    Err(e) => {
                        let mut state = service.state.write().await;
                        state.suspended = false;
                        add_event(
                            &mut state,
                            "guard_disabled_restore_failed",
                            format!("守护停用后恢复锁定失败，保持解锁状态：{}", e),
                        );
                        let _ = save_state(&service.state_path, &state);
                    }
                }
            } else {
                let mut state = service.state.write().await;
                state.suspended = false;
            }
        }
        let mut rt = service.runtime.write().await;
        rt.health = "disabled".to_string();
        rt.registration = "守护未启用".to_string();
        rt.last_check_at = Some(now_iso());
        rt.last_modem_lock = None;
        rt.abnormal_since = None;
        rt.abnormal_since_instant = None;
        rt.recovery_attempts_used = 0;
        return;
    }

    // 2. 夜间保护窗口：自动解除小区锁并挂起，窗口结束再恢复
    if settings.nightly_unlock_enabled && in_window {
        if snapshot.suspended {
            let mut rt = service.runtime.write().await;
            rt.health = "suspended".to_string();
            rt.registration = "夜间保护窗口内，已解锁".to_string();
            rt.last_check_at = Some(now_iso());
            rt.last_modem_lock = None;
            rt.abnormal_since = None;
            rt.abnormal_since_instant = None;
            return;
        }

        let modem_lock = read_modem_lock(conn).await.ok().flatten();
        let mut effective = snapshot.desired_lock.clone();
        if effective.is_none() {
            if let Some(m) = modem_lock.clone() {
                effective = Some(m.clone());
                let mut state = service.state.write().await;
                state.desired_lock = Some(m);
                add_event(
                    &mut state,
                    "adopt_lock",
                    format!("已接管现有小区锁定（{}）", lock_label(effective.as_ref().unwrap())),
                );
                let _ = save_state(&service.state_path, &state);
            }
        }

        if effective.is_none() {
            let mut rt = service.runtime.write().await;
            rt.health = "idle".to_string();
            rt.registration = "未锁定小区".to_string();
            rt.last_check_at = Some(now_iso());
            rt.last_modem_lock = None;
            rt.abnormal_since = None;
            rt.abnormal_since_instant = None;
            rt.recovery_attempts_used = 0;
            return;
        }

        match clear_lock_flow(conn).await {
            Ok(_) => {
                let mut state = service.state.write().await;
                state.suspended = true;
                add_event(
                    &mut state,
                    "nightly_unlock",
                    format!(
                        "夜间保护窗口（{}-{}）已自动解除小区锁，窗口结束后将自动重锁",
                        settings.nightly_unlock_start, settings.nightly_unlock_end
                    ),
                );
                let _ = save_state(&service.state_path, &state);

                let mut rt = service.runtime.write().await;
                rt.health = "suspended".to_string();
                rt.registration = "夜间保护窗口内，已解锁".to_string();
                rt.last_check_at = Some(now_iso());
                rt.last_modem_lock = None;
                rt.abnormal_since = None;
                rt.abnormal_since_instant = None;
                rt.recovery_attempts_used = 0;
            }
            Err(e) => {
                record_event(
                    service,
                    "nightly_unlock_failed",
                    format!("夜间自动解锁失败：{}", e),
                )
                .await;
                let mut rt = service.runtime.write().await;
                rt.health = "unknown".to_string();
                rt.registration = format!("夜间自动解锁失败：{}", e);
                rt.last_check_at = Some(now_iso());
            }
        }
        return;
    }

    // 3. 不在夜间窗口：处理挂起状态
    if snapshot.suspended {
        let desired = snapshot.desired_lock.clone();
        let should_relock = desired.is_some()
            && (!settings.nightly_unlock_enabled || settings.relock_after_window);
        if should_relock {
            let lock = desired.unwrap();
            match apply_lock_flow(conn, &lock).await {
                Ok(_) => {
                    let mut state = service.state.write().await;
                    state.suspended = false;
                    add_event(
                        &mut state,
                        "nightly_relock",
                        format!(
                            "夜间保护窗口（{}）结束，已自动恢复小区锁定（{}）",
                            settings.nightly_unlock_end,
                            lock_label(&lock)
                        ),
                    );
                    let _ = save_state(&service.state_path, &state);

                    let mut rt = service.runtime.write().await;
                    rt.health = "unknown".to_string();
                    rt.registration = "已重新锁定，等待驻网".to_string();
                    rt.last_check_at = Some(now_iso());
                    rt.last_modem_lock = Some(lock);
                    rt.abnormal_since = None;
                    rt.abnormal_since_instant = None;
                    rt.recovery_attempts_used = 0;
                }
                Err(e) => {
                    fallback_to_auto(service, conn, &format!("夜间重锁失败：{}", e)).await;
                }
            }
        } else {
            let mut state = service.state.write().await;
            state.suspended = false;
            state.desired_lock = None;
            add_event(
                &mut state,
                "nightly_window_ended",
                format!(
                    "夜间保护窗口（{}）结束，保持解锁状态",
                    settings.nightly_unlock_end
                ),
            );
            let _ = save_state(&service.state_path, &state);

            let mut rt = service.runtime.write().await;
            rt.health = "idle".to_string();
            rt.registration = "未锁定小区".to_string();
            rt.last_check_at = Some(now_iso());
            rt.last_modem_lock = None;
            rt.abnormal_since = None;
            rt.abnormal_since_instant = None;
            rt.recovery_attempts_used = 0;
        }
        return;
    }

    // 4. 正常工作模式
    let modem_result = read_modem_lock(conn).await;
    let mut current_modem = modem_result.as_ref().ok().cloned().flatten();
    let mut desired = snapshot.desired_lock.clone();

    // 接管现有模组锁定（例如升级前已设置的小区锁）
    if desired.is_none() {
        if let Some(m) = current_modem.clone() {
            desired = Some(m.clone());
            let mut state = service.state.write().await;
            state.desired_lock = Some(m);
            add_event(
                &mut state,
                "adopt_lock",
                format!("已接管现有小区锁定（{}）", lock_label(desired.as_ref().unwrap())),
            );
            let _ = save_state(&service.state_path, &state);
        }
    }

    // 没有小区锁定：守护空闲，不触碰基带
    let Some(lock) = desired.clone() else {
        let mut rt = service.runtime.write().await;
        rt.health = "idle".to_string();
        rt.registration = "未锁定小区".to_string();
        rt.last_check_at = Some(now_iso());
        rt.last_modem_lock = current_modem;
        rt.abnormal_since = None;
        rt.abnormal_since_instant = None;
        rt.recovery_attempts_used = 0;
        return;
    };

    // 模组回读与期望不一致（例如协议栈重置或 NV 被清空）：重放锁定
    if let Ok(ref modem_opt) = modem_result {
        if modem_opt.as_ref() != Some(&lock) {
            match apply_lock_flow(conn, &lock).await {
                Ok(_) => {
                    current_modem = Some(lock.clone());
                    record_event(
                        service,
                        "lock_reconcile",
                        format!(
                            "检测到模组锁定缺失或不一致，已重新应用锁定（{}）",
                            lock_label(&lock)
                        ),
                    )
                    .await;
                    tokio::time::sleep(Duration::from_secs(5)).await;
                }
                Err(e) => {
                    record_event(
                        service,
                        "lock_reconcile_failed",
                        format!("重新应用小区锁定失败：{}", e),
                    )
                    .await;
                }
            }
        }
    }

    // 注册状态检测与自愈
    let (healthy, label) = check_lock_health(conn, &lock).await;

    if healthy {
        let abnormal_secs = {
            let mut rt = service.runtime.write().await;
            rt.last_check_at = Some(now_iso());
            rt.last_modem_lock = current_modem;
            rt.registration = label.clone();
            rt.health = "healthy".to_string();
            let secs = rt
                .abnormal_since_instant
                .take()
                .map(|since| since.elapsed().as_secs());
            rt.abnormal_since = None;
            rt.recovery_attempts_used = 0;
            secs
        };
        if let Some(secs) = abnormal_secs {
            if secs >= RECOVERY_LOG_MIN_ABNORMAL {
                record_event(
                    service,
                    "link_recovered",
                    format!("服务已恢复（此前异常持续约 {} 秒）", secs),
                )
                .await;
            }
        }
        return;
    }

    let elapsed = {
        let mut rt = service.runtime.write().await;
        rt.last_check_at = Some(now_iso());
        rt.last_modem_lock = current_modem;
        rt.registration = label.clone();
        rt.health = "abnormal".to_string();
        if rt.abnormal_since.is_none() {
            rt.abnormal_since = Some(now_iso());
        }
        let since = *rt.abnormal_since_instant.get_or_insert_with(Instant::now);
        since.elapsed().as_secs()
    };

    if elapsed < settings.failure_threshold_secs {
        return;
    }

    let attempts_used = service.runtime.read().await.recovery_attempts_used;
    if attempts_used < settings.recovery_attempts {
        let attempt = attempts_used + 1;
        {
            let mut rt = service.runtime.write().await;
            rt.recovery_attempts_used = attempt;
        }
        record_event(
            service,
            "auto_recover_attempt",
            format!(
                "锁定服务异常持续约 {} 秒（{}），自动重放锁定流程（第 {}/{} 次）",
                elapsed, label, attempt, settings.recovery_attempts
            ),
        )
        .await;

        let apply_res = apply_lock_flow(conn, &lock).await;
        tokio::time::sleep(RECOVERY_SETTLE).await;
        let (healthy2, label2) = check_lock_health(conn, &lock).await;

        {
            let mut rt = service.runtime.write().await;
            rt.last_check_at = Some(now_iso());
            rt.registration = label2.clone();
            rt.last_modem_lock = Some(lock.clone());
        }

        if healthy2 {
            reset_runtime_abnormal(service).await;
            {
                let mut rt = service.runtime.write().await;
                rt.health = "healthy".to_string();
            }
            let recovered_msg = match &apply_res {
                Ok(_) => format!("自动重放锁定成功，服务已恢复（{}）", label2),
                Err(_) => format!("重放命令返回异常，但服务已恢复（{}）", label2),
            };
            record_event(service, "auto_recovered", recovered_msg).await;
        } else if attempt >= settings.recovery_attempts {
            let reason = match apply_res {
                Err(e) => format!("重放命令失败：{}；{}", e, label2),
                Ok(_) => format!("重放后仍未注册（{}）", label2),
            };
            fallback_to_auto(service, conn, &reason).await;
        } else {
            // 还有剩余重放次数：重置异常计时，等下一轮阈值后再次尝试
            let mut rt = service.runtime.write().await;
            rt.abnormal_since = Some(now_iso());
            rt.abnormal_since_instant = Some(Instant::now());
        }
    } else {
        fallback_to_auto(
            service,
            conn,
            &format!("服务异常持续约 {} 秒（{}）", elapsed, label),
        )
        .await;
    }
}

// ============ 对外接口（供 HTTP handler 调用） ============

/// 记录用户新设置的小区锁定（保留供夜间重锁和自愈恢复使用）
pub async fn record_lock_set(lock: CellGuardLock) {
    let Some(service) = SERVICE.get() else {
        return;
    };
    {
        let mut state = service.state.write().await;
        state.desired_lock = Some(lock.clone());
        state.suspended = false;
        add_event(
            &mut state,
            "lock_set",
            format!("已设置小区锁定（{}）", lock_label(&lock)),
        );
        let _ = save_state(&service.state_path, &state);
    }
    let mut rt = service.runtime.write().await;
    rt.health = "unknown".to_string();
    rt.registration = "已设置锁定，等待检测".to_string();
    rt.last_modem_lock = Some(lock);
    rt.abnormal_since = None;
    rt.abnormal_since_instant = None;
    rt.recovery_attempts_used = 0;
}

/// 记录用户手动解除小区锁定
pub async fn record_unlock() {
    let Some(service) = SERVICE.get() else {
        return;
    };
    {
        let mut state = service.state.write().await;
        let had_lock = state.desired_lock.is_some() || state.suspended;
        state.desired_lock = None;
        state.suspended = false;
        if had_lock {
            add_event(&mut state, "manual_unlock", "已手动解除小区锁定");
            let _ = save_state(&service.state_path, &state);
        }
    }
    let mut rt = service.runtime.write().await;
    rt.health = "idle".to_string();
    rt.registration = "未锁定小区".to_string();
    rt.last_modem_lock = None;
    rt.abnormal_since = None;
    rt.abnormal_since_instant = None;
    rt.recovery_attempts_used = 0;
}

/// 读取小区锁守护状态（不触发 AT 查询）
pub async fn status() -> CellGuardStatusResponse {
    let Some(service) = SERVICE.get() else {
        return CellGuardStatusResponse {
            settings: CellGuardSettings::default(),
            desired_lock: None,
            modem_lock: None,
            suspended: false,
            in_night_window: false,
            health: "unknown".to_string(),
            registration: "守护服务未初始化".to_string(),
            abnormal_since: None,
            recovery_attempts_used: 0,
            last_check_at: None,
            events: Vec::new(),
        };
    };
    let state = service.state.read().await.clone();
    let rt = service.runtime.read().await.clone();
    let now = local_now();
    let in_window = state.settings.nightly_unlock_enabled
        && is_in_window(
            current_minute(&now),
            parse_hhmm_or(&state.settings.nightly_unlock_start, DEFAULT_START_MINUTE),
            parse_hhmm_or(&state.settings.nightly_unlock_end, DEFAULT_END_MINUTE),
        );
    let health = if !state.settings.enabled {
        "disabled".to_string()
    } else if state.suspended {
        "suspended".to_string()
    } else {
        rt.health.clone()
    };
    let registration = if !state.settings.enabled {
        "守护未启用".to_string()
    } else if state.suspended {
        "夜间保护窗口内，已解锁".to_string()
    } else {
        rt.registration
    };
    CellGuardStatusResponse {
        settings: state.settings,
        desired_lock: state.desired_lock,
        modem_lock: rt.last_modem_lock,
        suspended: state.suspended,
        in_night_window: in_window,
        health,
        registration,
        abnormal_since: rt.abnormal_since,
        recovery_attempts_used: rt.recovery_attempts_used,
        last_check_at: rt.last_check_at,
        events: state.events,
    }
}

/// 更新小区锁守护设置
pub async fn update_settings(patch: CellGuardSettingsPatch) -> Result<CellGuardStatusResponse, String> {
    let service = SERVICE
        .get()
        .ok_or_else(|| "小区锁守护服务尚未初始化".to_string())?;
    {
        let mut state = service.state.write().await;
        let validated = apply_settings_patch(state.settings.clone(), patch)?;
        state.settings = validated;
        add_event(&mut state, "settings_updated", "小区锁守护设置已更新");
        save_state(&service.state_path, &state)?;
    }
    Ok(status().await)
}

// ============ 单元测试 ============

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn default_time() -> chrono::DateTime<FixedOffset> {
        FixedOffset::east_opt(8 * 3600)
            .unwrap()
            .with_ymd_and_hms(2026, 12, 20, 4, 0, 0)
            .unwrap()
    }

    #[test]
    fn parses_hhmm_and_rejects_invalid() {
        assert_eq!(parse_hhmm("03:30"), Some(210));
        assert_eq!(parse_hhmm(" 06:30 "), Some(390));
        assert_eq!(parse_hhmm("00:00"), Some(0));
        assert_eq!(parse_hhmm("23:59"), Some(1439));
        assert_eq!(parse_hhmm("24:00"), None);
        assert_eq!(parse_hhmm("3:30"), None);
        assert_eq!(parse_hhmm("03:60"), None);
        assert_eq!(parse_hhmm("ab:cd"), None);
    }

    #[test]
    fn night_window_boundaries_and_cross_midnight() {
        let start = parse_hhmm("03:30").unwrap();
        let end = parse_hhmm("06:30").unwrap();
        assert!(!is_in_window(parse_hhmm("03:29").unwrap(), start, end));
        assert!(is_in_window(parse_hhmm("03:30").unwrap(), start, end));
        assert!(is_in_window(parse_hhmm("04:00").unwrap(), start, end));
        assert!(is_in_window(parse_hhmm("06:29").unwrap(), start, end));
        assert!(!is_in_window(parse_hhmm("06:30").unwrap(), start, end));

        // 跨午夜窗口 23:00–05:00
        let start = parse_hhmm("23:00").unwrap();
        let end = parse_hhmm("05:00").unwrap();
        assert!(is_in_window(parse_hhmm("23:30").unwrap(), start, end));
        assert!(is_in_window(parse_hhmm("00:00").unwrap(), start, end));
        assert!(is_in_window(parse_hhmm("04:59").unwrap(), start, end));
        assert!(!is_in_window(parse_hhmm("05:00").unwrap(), start, end));
        assert!(!is_in_window(parse_hhmm("12:00").unwrap(), start, end));
        // 起止相同视为空窗口
        assert!(!is_in_window(200, 200, 200));
    }

    #[test]
    fn validates_and_merges_settings_patch() {
        let base = CellGuardSettings::default();
        let patch = CellGuardSettingsPatch {
            enabled: Some(false),
            nightly_unlock_enabled: Some(true),
            nightly_unlock_start: Some("3:5".to_string()),
            ..Default::default()
        };
        assert!(apply_settings_patch(base.clone(), patch).is_err());

        let patch = CellGuardSettingsPatch {
            nightly_unlock_start: Some("4:15".to_string()),
            ..Default::default()
        };
        assert!(apply_settings_patch(base.clone(), patch).is_err());

        let patch = CellGuardSettingsPatch {
            enabled: Some(false),
            nightly_unlock_start: Some(" 04:15 ".to_string()),
            nightly_unlock_end: Some("05:45".to_string()),
            failure_threshold_secs: Some(120),
            recovery_attempts: Some(2),
            check_interval_secs: Some(45),
            relock_after_window: Some(false),
            nightly_unlock_enabled: Some(true),
        };
        let merged = apply_settings_patch(base.clone(), patch).unwrap();
        assert!(!merged.enabled);
        assert_eq!(merged.nightly_unlock_start, "04:15");
        assert_eq!(merged.nightly_unlock_end, "05:45");
        assert_eq!(merged.failure_threshold_secs, 120);
        assert_eq!(merged.recovery_attempts, 2);
        assert_eq!(merged.check_interval_secs, 45);
        assert!(!merged.relock_after_window);

        // 阈值越界
        for bad in [0u64, 29, 1801] {
            let patch = CellGuardSettingsPatch {
                failure_threshold_secs: Some(bad),
                ..Default::default()
            };
            assert!(apply_settings_patch(base.clone(), patch).is_err());
        }
        for bad in [4u32, 100] {
            let patch = CellGuardSettingsPatch {
                recovery_attempts: Some(bad),
                ..Default::default()
            };
            assert!(apply_settings_patch(base.clone(), patch).is_err());
        }
        // 起止相同
        let patch = CellGuardSettingsPatch {
            nightly_unlock_start: Some("03:30".to_string()),
            nightly_unlock_end: Some("03:30".to_string()),
            ..Default::default()
        };
        assert!(apply_settings_patch(base.clone(), patch).is_err());
        // 默认设置本身有效
        assert!(validate_settings(CellGuardSettings::default()).is_ok());
    }

    #[test]
    fn parses_forcefrq_response_variants() {
        let locked = "+SPFORCEFRQ: 16,3,627264,298\r\nOK\r\n";
        assert_eq!(
            parse_forcefrq_response(locked, 16),
            Some(CellGuardLock {
                rat: 16,
                arfcn: 627264,
                pci: 298
            })
        );
        // 未锁定
        assert_eq!(parse_forcefrq_response("+SPFORCEFRQ: 16,3\r\nOK\r\n", 16), None);
        // 其他 RAT 不匹配
        assert_eq!(
            parse_forcefrq_response("+SPFORCEFRQ: 12,3,1850,101\r\nOK\r\n", 16),
            None
        );
        assert_eq!(
            parse_forcefrq_response("+SPFORCEFRQ: 12,3,1850,101\r\nOK\r\n", 12),
            Some(CellGuardLock {
                rat: 12,
                arfcn: 1850,
                pci: 101
            })
        );
        // ARFCN 为 0 视为无锁定
        assert_eq!(
            parse_forcefrq_response("+SPFORCEFRQ: 16,3,0,0\r\nOK\r\n", 16),
            None
        );
        // 错误响应
        assert_eq!(parse_forcefrq_response("ERROR\r\n", 16), None);
    }

    #[test]
    fn parses_cereg_stat() {
        assert_eq!(
            parse_reg_stat("+CEREG: 2,1,\"B4B1\",\"B4B110\",7\r\nOK\r\n", "+CEREG:"),
            Some(1)
        );
        assert_eq!(
            parse_reg_stat("+CEREG: 4\r\nOK\r\n", "+CEREG:"),
            None
        );
        assert_eq!(parse_reg_stat("", "+CEREG:"), None);
    }

    #[test]
    fn event_list_is_trimmed_to_limit() {
        let mut events: Vec<CellGuardEvent> = Vec::new();
        for i in 0..(EVENT_LIMIT + 5) {
            push_event_limited(
                &mut events,
                CellGuardEvent {
                    time: "2026-12-20T04:00:00+08:00".to_string(),
                    kind: "test".to_string(),
                    message: format!("event-{}", i),
                },
            );
        }
        assert_eq!(events.len(), EVENT_LIMIT);
        assert_eq!(events.first().unwrap().message, "event-5");
        assert_eq!(
            events.last().unwrap().message,
            format!("event-{}", EVENT_LIMIT + 4)
        );
    }

    #[test]
    fn timezone_now_uses_utc8() {
        let now = local_now();
        assert_eq!(now.offset().local_minus_utc(), 8 * 3600);
        let _ = default_time();
    }
}
