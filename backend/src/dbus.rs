/*
 * @Author: 1orz cloudorzi@gmail.com
 * @Date: 2025-12-10 09:19:05
 * @LastEditors: 1orz cloudorzi@gmail.com
 * @LastEditTime: 2025-12-13 12:46:02
 * @FilePath: /udx710-backend/backend/src/dbus.rs
 * @Description: 
 * 
 * Copyright (c) 2025 by 1orz, All Rights Reserved. 
 */
//! D-Bus 通信模块
//! 
//! 处理与 ofono D-Bus 服务的通信

use std::collections::HashMap;
use tracing::{info, warn};
use zbus::{proxy, zvariant::OwnedValue, Connection, Proxy};

use crate::models::{
    AirplaneModeResponse, ApnContext, DeviceInfoResponse, Force5gResponse, NetworkInfoResponse,
    QosInfoResponse, RadioMode, RadioModeResponse, RadioModeSwitchOutcome, ServingCell,
    SimInfoResponse,
};
use crate::serial::{lock_serial_timeout, with_serial, AT_COMMAND_TIMEOUT, SERIAL_LOCK_TIMEOUT};

/// ofono NetworkMonitor 代理接口
#[proxy(
    interface = "org.ofono.NetworkMonitor",
    default_service = "org.ofono",
    default_path = "/ril_0",
    assume_defaults = true
)]
pub trait NetworkMonitor {
    /// 获取服务小区信息
    fn get_serving_cell_information(
        &self,
    ) -> zbus::Result<HashMap<String, zbus::zvariant::OwnedValue>>;
}

/// ofono ConnectionContext 代理接口
#[proxy(
    interface = "org.ofono.ConnectionContext",
    default_service = "org.ofono",
    default_path = "/ril_0/context2",
    assume_defaults = true
)]
pub trait ConnectionContext {
    /// 获取连接上下文的所有属性
    fn get_properties(&self) -> zbus::Result<HashMap<String, zbus::zvariant::OwnedValue>>;
    
    /// 设置连接上下文的属性
    fn set_property(&self, name: &str, value: zbus::zvariant::Value<'_>) -> zbus::Result<()>;
}

/// ofono SimManager 代理接口
#[proxy(
    interface = "org.ofono.SimManager",
    default_service = "org.ofono",
    default_path = "/ril_0",
    assume_defaults = true
)]
pub trait SimManager {
    /// 获取SIM卡所有属性
    fn get_properties(&self) -> zbus::Result<HashMap<String, zbus::zvariant::OwnedValue>>;
}

/// ofono MessageManager 代理接口
#[proxy(
    interface = "org.ofono.MessageManager",
    default_service = "org.ofono",
    default_path = "/ril_0",
    assume_defaults = true
)]
pub trait MessageManager {
    /// 获取消息管理器所有属性
    fn get_properties(&self) -> zbus::Result<HashMap<String, zbus::zvariant::OwnedValue>>;
}

/// ofono NetworkRegistration 代理接口
#[proxy(
    interface = "org.ofono.NetworkRegistration",
    default_service = "org.ofono",
    default_path = "/ril_0",
    assume_defaults = true
)]
pub trait NetworkRegistration {
    /// 获取网络注册所有属性
    fn get_properties(&self) -> zbus::Result<HashMap<String, zbus::zvariant::OwnedValue>>;
}

/// ofono RadioSettings 代理接口
#[proxy(
    interface = "org.ofono.RadioSettings",
    default_service = "org.ofono",
    default_path = "/ril_0",
    assume_defaults = true
)]
pub trait RadioSettings {
    /// 获取无线设置所有属性
    fn get_properties(&self) -> zbus::Result<HashMap<String, zbus::zvariant::OwnedValue>>;
    
    /// 设置无线设置属性
    fn set_property(&self, name: &str, value: zbus::zvariant::Value<'_>) -> zbus::Result<()>;
}

/// ofono Modem 代理接口
#[proxy(
    interface = "org.ofono.Modem",
    default_service = "org.ofono",
    default_path = "/ril_0",
    assume_defaults = true
)]
pub trait Modem {
    /// 获取调制解调器所有属性
    fn get_properties(&self) -> zbus::Result<HashMap<String, zbus::zvariant::OwnedValue>>;
    
    /// 设置调制解调器属性
    fn set_property(&self, name: &str, value: zbus::zvariant::Value<'_>) -> zbus::Result<()>;
}

/// 通过 D-Bus 发送 AT 指令（带默认超时，防止卡死全局串行锁）
///
/// # Arguments
/// * `conn` - D-Bus 连接
/// * `cmd` - AT 指令字符串
///
/// # Returns
/// AT 指令的响应结果，或超时/通道忙错误信息
pub async fn send_at_command(conn: &Connection, cmd: &str) -> Result<String, String> {
    send_at_command_with_timeout(conn, cmd, AT_COMMAND_TIMEOUT).await
}

/// 通过 D-Bus 发送 AT 指令，并指定最大等待时间
pub async fn send_at_command_with_timeout(
    conn: &Connection,
    cmd: &str,
    timeout: std::time::Duration,
) -> Result<String, String> {
    let fut = async {
        let _guard = lock_serial_timeout(SERIAL_LOCK_TIMEOUT)
            .await
            .ok_or_else(|| "AT/D-Bus 通道繁忙，请稍后重试".to_string())?;
        let proxy = Proxy::new(conn, "org.ofono", "/ril_0", "org.ofono.Modem")
            .await
            .map_err(|e| format!("D-Bus error: {}", e))?;
        let result: String = proxy
            .call("SendAtcmd", &(cmd))
            .await
            .map_err(|e| format!("AT command failed: {}", e))?;
        Ok(result)
    };

    match tokio::time::timeout(timeout, fut).await {
        Ok(result) => result,
        Err(_) => Err(format!(
            "AT command timed out after {}s: {}",
            timeout.as_secs(),
            cmd
        )),
    }
}

/// 获取服务小区信息
///
/// # Arguments
/// * `conn` - D-Bus 连接
///
/// # Returns
/// 服务小区信息结构
pub async fn get_serving_cell_info(conn: &Connection) -> zbus::Result<ServingCell> {
    with_serial(async {
        let proxy = NetworkMonitorProxy::new(conn).await?;
        let cell_info: HashMap<String, OwnedValue> = proxy.get_serving_cell_information().await?;

        let tech = cell_info
            .get("Technology")
            .and_then(|v| String::try_from(v.clone()).ok())
            .unwrap_or_else(|| "unknown".to_string());

        let cell_id = parse_u32_from_keys(&cell_info, &["NCellId", "CellId", "NRCellID"]);
        let tac = parse_u32_from_keys(&cell_info, &["TrackingAreaCode"]);

        Ok(ServingCell { tech, cell_id, tac })
    }).await
}

/// 查找第一个有效的 internet 类型 context 路径
///
/// 遍历所有 context，返回第一个类型为 internet 且配置了 APN 的 context 路径。
/// 如果没有配置 APN 的 context，则返回第一个 internet 类型的 context。
///
/// # Arguments
/// * `conn` - D-Bus 连接
///
/// # Returns
/// context 路径字符串
pub async fn find_internet_context(conn: &Connection) -> zbus::Result<String> {
    let proxy = Proxy::new(conn, "org.ofono", "/ril_0", "org.ofono.ConnectionManager").await?;
    let contexts: Vec<(zbus::zvariant::OwnedObjectPath, HashMap<String, OwnedValue>)> = 
        proxy.call("GetContexts", &()).await?;
    
    let mut first_internet_context: Option<String> = None;
    
    for (path, props) in contexts {
        let context_type = props
            .get("Type")
            .and_then(|v| String::try_from(v.clone()).ok())
            .unwrap_or_default();
        
        if context_type == "internet" {
            let apn = props
                .get("AccessPointName")
                .and_then(|v| String::try_from(v.clone()).ok())
                .unwrap_or_default();
            
            // 如果配置了 APN，优先返回这个 context
            if !apn.is_empty() {
                return Ok(path.to_string());
            }
            
            // 记录第一个 internet 类型的 context
            if first_internet_context.is_none() {
                first_internet_context = Some(path.to_string());
            }
        }
    }
    
    // 返回第一个 internet context，如果没有则返回默认值
    Ok(first_internet_context.unwrap_or_else(|| "/ril_0/context2".to_string()))
}

/// 获取所有 APN Context 列表
///
/// # Arguments
/// * `conn` - D-Bus 连接
///
/// # Returns
/// APN Context 列表
pub async fn get_all_apn_contexts(conn: &Connection) -> zbus::Result<Vec<ApnContext>> {
    let proxy = Proxy::new(conn, "org.ofono", "/ril_0", "org.ofono.ConnectionManager").await?;
    let contexts: Vec<(zbus::zvariant::OwnedObjectPath, HashMap<String, OwnedValue>)> = 
        proxy.call("GetContexts", &()).await?;
    
    let mut result = Vec::new();
    
    for (path, props) in contexts {
        let context_type = props
            .get("Type")
            .and_then(|v| String::try_from(v.clone()).ok())
            .unwrap_or_default();
        
        // 只返回 internet 类型的 context
        if context_type == "internet" {
            let apn_context = ApnContext {
                path: path.to_string(),
                name: props
                    .get("Name")
                    .and_then(|v| String::try_from(v.clone()).ok())
                    .unwrap_or_else(|| "Internet".to_string()),
                active: props
                    .get("Active")
                    .and_then(|v| bool::try_from(v.clone()).ok())
                    .unwrap_or(false),
                apn: props
                    .get("AccessPointName")
                    .and_then(|v| String::try_from(v.clone()).ok())
                    .unwrap_or_default(),
                protocol: props
                    .get("Protocol")
                    .and_then(|v| String::try_from(v.clone()).ok())
                    .unwrap_or_else(|| "ip".to_string()),
                username: props
                    .get("Username")
                    .and_then(|v| String::try_from(v.clone()).ok())
                    .unwrap_or_default(),
                password: props
                    .get("Password")
                    .and_then(|v| String::try_from(v.clone()).ok())
                    .unwrap_or_default(),
                auth_method: props
                    .get("AuthenticationMethod")
                    .and_then(|v| String::try_from(v.clone()).ok())
                    .unwrap_or_else(|| "chap".to_string()),
                context_type,
            };
            result.push(apn_context);
        }
    }
    
    Ok(result)
}

/// 设置 APN 属性
///
/// # Arguments
/// * `conn` - D-Bus 连接
/// * `context_path` - context 的 D-Bus 路径
/// * `property` - 属性名
/// * `value` - 属性值
///
/// # Returns
/// 操作结果
pub async fn set_apn_property(
    conn: &Connection, 
    context_path: &str, 
    property: &str, 
    value: &str
) -> zbus::Result<()> {
    with_serial(async {
        let proxy = ConnectionContextProxy::builder(conn)
            .path(context_path)?
            .build()
            .await?;
        
        proxy.set_property(property, zbus::zvariant::Value::Str(value.into())).await?;
        Ok(())
    }).await
}

/// 批量设置 APN 属性
///
/// # Arguments
/// * `conn` - D-Bus 连接
/// * `context_path` - context 的 D-Bus 路径
/// * `apn` - APN 名称（可选）
/// * `protocol` - 协议（可选）
/// * `username` - 用户名（可选）
/// * `password` - 密码（可选）
/// * `auth_method` - 认证方式（可选）
///
/// # Returns
/// 操作结果
pub async fn set_apn_properties(
    conn: &Connection,
    context_path: &str,
    apn: Option<&str>,
    protocol: Option<&str>,
    username: Option<&str>,
    password: Option<&str>,
    auth_method: Option<&str>,
) -> zbus::Result<()> {
    // 先检查 context 是否激活，如果激活需要先关闭
    let proxy = ConnectionContextProxy::builder(conn)
        .path(context_path)?
        .build()
        .await?;
    
    let props = proxy.get_properties().await?;
    let was_active = props
        .get("Active")
        .and_then(|v| bool::try_from(v.clone()).ok())
        .unwrap_or(false);
    
    // 如果 context 是激活状态，先关闭它
    if was_active {
        with_serial(async {
            let proxy = ConnectionContextProxy::builder(conn)
                .path(context_path)?
                .build()
                .await?;
            proxy.set_property("Active", zbus::zvariant::Value::Bool(false)).await?;
            Ok::<(), zbus::Error>(())
        }).await?;
        
        // 等待一下让状态稳定
        tokio::time::sleep(tokio::time::Duration::from_millis(500)).await;
    }
    
    // 设置各个属性
    if let Some(apn_val) = apn {
        set_apn_property(conn, context_path, "AccessPointName", apn_val).await?;
    }
    
    if let Some(protocol_val) = protocol {
        set_apn_property(conn, context_path, "Protocol", protocol_val).await?;
    }
    
    if let Some(username_val) = username {
        set_apn_property(conn, context_path, "Username", username_val).await?;
    }
    
    if let Some(password_val) = password {
        set_apn_property(conn, context_path, "Password", password_val).await?;
    }
    
    if let Some(auth_method_val) = auth_method {
        set_apn_property(conn, context_path, "AuthenticationMethod", auth_method_val).await?;
    }
    
    // 如果之前是激活状态，重新激活
    if was_active {
        tokio::time::sleep(tokio::time::Duration::from_millis(500)).await;
        with_serial(async {
            let proxy = ConnectionContextProxy::builder(conn)
                .path(context_path)?
                .build()
                .await?;
            proxy.set_property("Active", zbus::zvariant::Value::Bool(true)).await?;
            Ok::<(), zbus::Error>(())
        }).await?;
    }
    
    Ok(())
}

/// 设置数据连接状态
///
/// # Arguments
/// * `conn` - D-Bus 连接
/// * `active` - true 开启数据流量，false 关闭数据流量
///
/// # Returns
/// 操作结果
pub async fn set_data_connection(conn: &Connection, active: bool) -> zbus::Result<()> {
    with_serial(async {
        // 自动查找有效的 internet context
        let context_path = find_internet_context(conn).await?;
        
        let proxy = ConnectionContextProxy::builder(conn)
            .path(context_path)?
            .build()
            .await?;
        proxy.set_property("Active", zbus::zvariant::Value::Bool(active)).await?;
        Ok(())
    }).await
}

/// 获取数据连接状态
///
/// # Arguments
/// * `conn` - D-Bus 连接
///
/// # Returns
/// 数据连接是否激活
pub async fn get_data_connection_status(conn: &Connection) -> zbus::Result<bool> {
    // 自动查找有效的 internet context
    let context_path = find_internet_context(conn).await?;
    
    let proxy = ConnectionContextProxy::builder(conn)
        .path(context_path)?
        .build()
        .await?;
    let properties = proxy.get_properties().await?;
    
    let active = properties
        .get("Active")
        .and_then(|v| bool::try_from(v.clone()).ok())
        .unwrap_or(false);
    
    Ok(active)
}

/// 获取漫游状态
///
/// # Arguments
/// * `conn` - D-Bus 连接
///
/// # Returns
/// (roaming_allowed, is_roaming) 元组
pub async fn get_roaming_status(conn: &Connection) -> zbus::Result<(bool, bool)> {
    // 获取 ConnectionManager 的 RoamingAllowed 属性
    let cm_proxy = Proxy::new(conn, "org.ofono", "/ril_0", "org.ofono.ConnectionManager").await?;
    let cm_props: std::collections::HashMap<String, OwnedValue> = cm_proxy.call("GetProperties", &()).await?;
    
    let roaming_allowed = cm_props
        .get("RoamingAllowed")
        .and_then(|v| bool::try_from(v.clone()).ok())
        .unwrap_or(false);
    
    // 获取 NetworkRegistration 的 Status 属性判断是否漫游
    let net_proxy = NetworkRegistrationProxy::new(conn).await?;
    let net_props = net_proxy.get_properties().await?;
    
    let status = net_props
        .get("Status")
        .and_then(|v| String::try_from(v.clone()).ok())
        .unwrap_or_else(|| "unknown".to_string());
    
    let is_roaming = status == "roaming";
    
    Ok((roaming_allowed, is_roaming))
}

/// 设置漫游开关
///
/// # Arguments
/// * `conn` - D-Bus 连接
/// * `allowed` - true 允许漫游数据，false 禁止漫游数据
///
/// # Returns
/// 操作结果
pub async fn set_roaming_allowed(conn: &Connection, allowed: bool) -> zbus::Result<()> {
    with_serial(async {
        let proxy = Proxy::new(conn, "org.ofono", "/ril_0", "org.ofono.ConnectionManager").await?;
        let value = zbus::zvariant::Value::Bool(allowed);
        proxy.call::<_, _, ()>("SetProperty", &("RoamingAllowed", value)).await?;
        Ok(())
    }).await
}

/// 初始化数据连接（程序启动时调用）
///
/// 检查当前数据连接状态，如果未激活则尝试自动激活。
/// 这个函数会在后台静默执行，不会阻塞服务启动。
///
/// # Arguments
/// * `conn` - D-Bus 连接
///
/// # Returns
/// 初始化结果消息
pub async fn init_data_connection(conn: &Connection) -> String {
    // 1. 先检查网络注册状态
    match NetworkRegistrationProxy::new(conn).await {
        Ok(net_proxy) => {
            if let Ok(props) = net_proxy.get_properties().await {
                let status = props
                    .get("Status")
                    .and_then(|v| String::try_from(v.clone()).ok())
                    .unwrap_or_else(|| "unknown".to_string());
                
                if status != "registered" && status != "roaming" {
                    return format!("Network not registered (status: {}), skipping data connection", status);
                }
            }
        }
        Err(e) => {
            return format!("Failed to check network status: {}", e);
        }
    }
    
    // 2. 自动查找有效的 internet context
    let context_path = match find_internet_context(conn).await {
        Ok(path) => path,
        Err(e) => {
            return format!("Failed to find internet context: {}", e);
        }
    };
    
    // 3. 获取 context 的属性
    let proxy = match ConnectionContextProxy::builder(conn)
        .path(context_path.as_str())
        .and_then(|b| Ok(b))
    {
        Ok(builder) => match builder.build().await {
            Ok(p) => p,
            Err(e) => return format!("Failed to create context proxy: {}", e),
        },
        Err(e) => return format!("Failed to build context path: {}", e),
    };
    
    let props = match proxy.get_properties().await {
        Ok(p) => p,
        Err(e) => return format!("Failed to get context properties: {}", e),
    };
    
    // 4. 检查是否已激活
    let active = props
        .get("Active")
        .and_then(|v| bool::try_from(v.clone()).ok())
        .unwrap_or(false);
    
    if active {
        return format!("Data connection already active ({})", context_path);
    }
    
    // 5. 检查 APN 是否配置
    let apn = props
        .get("AccessPointName")
        .and_then(|v| String::try_from(v.clone()).ok())
        .unwrap_or_default();
    
    if apn.is_empty() {
        return format!("APN not configured on {}, skipping auto-connect", context_path);
    }
    
    // 6. 尝试激活数据连接
    match set_data_connection(conn, true).await {
        Ok(_) => format!("Data connection activated on {} (APN: {})", context_path, apn),
        Err(e) => format!("Failed to activate data connection: {}", e),
    }
}

/// 根据 MCC/MNC 获取推荐的 APN 配置
///
/// # Arguments
/// * `mcc` - 移动国家代码
/// * `mnc` - 移动网络代码
///
/// # Returns
/// (apn, protocol) 元组，如果未找到则返回 None
fn get_recommended_apn(mcc: &str, mnc: &str) -> Option<(&'static str, &'static str)> {
    match (mcc, mnc) {
        // 中国移动 (46000, 46002, 46007, 46008)
        ("460", "00") | ("460", "02") | ("460", "07") | ("460", "08") => Some(("cmnet", "dual")),
        // 中国联通 (46001, 46006, 46009)
        ("460", "01") | ("460", "06") | ("460", "09") => Some(("3gnet", "dual")),
        // 中国电信 (46003, 46005, 46011)
        ("460", "03") | ("460", "05") | ("460", "11") => Some(("ctnet", "dual")),
        // 中国广电 (46015)
        ("460", "15") => Some(("cbnet", "dual")),
        _ => None,
    }
}

/// 自动配置 APN（根据 SIM 卡运营商）
///
/// 根据 SIM 卡的 MCC/MNC 自动查找并设置推荐的 APN 配置
///
/// # Arguments
/// * `conn` - D-Bus 连接
/// * `context_path` - 要配置的 context 路径
///
/// # Returns
/// 配置结果消息
async fn auto_configure_apn(conn: &Connection, context_path: &str) -> Result<String, String> {
    // 1. 获取网络注册信息中的 MCC/MNC
    let net_proxy = NetworkRegistrationProxy::new(conn)
        .await
        .map_err(|e| format!("Failed to create network proxy: {}", e))?;
    
    let props = net_proxy
        .get_properties()
        .await
        .map_err(|e| format!("Failed to get network properties: {}", e))?;
    
    let mcc = props
        .get("MobileCountryCode")
        .and_then(|v| String::try_from(v.clone()).ok())
        .unwrap_or_default();
    
    let mnc = props
        .get("MobileNetworkCode")
        .and_then(|v| String::try_from(v.clone()).ok())
        .unwrap_or_default();
    
    if mcc.is_empty() || mnc.is_empty() {
        return Err("MCC/MNC not available".to_string());
    }
    
    // 2. 查找推荐 APN
    let (apn, protocol) = get_recommended_apn(&mcc, &mnc)
        .ok_or_else(|| format!("No recommended APN for MCC={} MNC={}", mcc, mnc))?;
    
    // 3. 设置 APN 和协议
    set_apn_property(conn, context_path, "AccessPointName", apn)
        .await
        .map_err(|e| format!("Failed to set APN: {}", e))?;
    
    set_apn_property(conn, context_path, "Protocol", protocol)
        .await
        .map_err(|e| format!("Failed to set protocol: {}", e))?;
    
    Ok(format!("Auto-configured APN: {} ({})", apn, protocol))
}

/// 检查并恢复数据连接
///
/// 这个函数被 watchdog 调用，检查数据连接状态并在需要时恢复
///
/// # Arguments
/// * `conn` - D-Bus 连接
///
/// # Returns
/// 当前状态描述字符串
async fn check_and_restore_data_connection(conn: &Connection) -> String {
    // 1. 检查网络注册状态
    let net_status = match NetworkRegistrationProxy::new(conn).await {
        Ok(net_proxy) => {
            match net_proxy.get_properties().await {
                Ok(props) => props
                    .get("Status")
                    .and_then(|v| String::try_from(v.clone()).ok())
                    .unwrap_or_else(|| "unknown".to_string()),
                Err(_) => "unknown".to_string(),
            }
        }
        Err(_) => return "Network proxy unavailable".to_string(),
    };
    
    // 网络未注册时不尝试恢复
    if net_status != "registered" && net_status != "roaming" {
        return format!("Waiting for network (status: {})", net_status);
    }
    
    // 2. 查找 internet context
    let context_path = match find_internet_context(conn).await {
        Ok(path) => path,
        Err(e) => return format!("No internet context: {}", e),
    };
    
    // 3. 获取 context 属性
    let proxy = match ConnectionContextProxy::builder(conn)
        .path(context_path.as_str())
        .and_then(|b| Ok(b))
    {
        Ok(builder) => match builder.build().await {
            Ok(p) => p,
            Err(e) => return format!("Context proxy error: {}", e),
        },
        Err(e) => return format!("Context path error: {}", e),
    };
    
    let props = match proxy.get_properties().await {
        Ok(p) => p,
        Err(e) => return format!("Get properties error: {}", e),
    };
    
    let apn = props
        .get("AccessPointName")
        .and_then(|v| String::try_from(v.clone()).ok())
        .unwrap_or_default();
    
    let active = props
        .get("Active")
        .and_then(|v| bool::try_from(v.clone()).ok())
        .unwrap_or(false);
    
    // 4. 如果 APN 为空，尝试自动配置
    if apn.is_empty() {
        match auto_configure_apn(conn, &context_path).await {
            Ok(msg) => {
                // APN 配置成功后，继续尝试激活
                match set_data_connection(conn, true).await {
                    Ok(_) => return format!("{}, connection activated", msg),
                    Err(e) => return format!("{}, but activation failed: {}", msg, e),
                }
            }
            Err(e) => return format!("APN not configured: {}", e),
        }
    }
    
    // 5. 如果连接未激活，尝试激活
    if !active {
        match set_data_connection(conn, true).await {
            Ok(_) => return format!("Connection restored (APN: {})", apn),
            Err(e) => return format!("Activation failed: {}", e),
        }
    }
    
    // 6. 连接正常
    format!("Connected (APN: {})", apn)
}

/// 数据连接 Watchdog - 后台轮询监控并自动恢复
///
/// 持续监控数据连接状态，在断开时自动尝试恢复。
/// 支持自动识别运营商并配置 APN。
///
/// # Arguments
/// * `conn` - D-Bus 连接
/// * `interval_secs` - 检查间隔（秒）
pub async fn data_connection_watchdog(conn: std::sync::Arc<Connection>, interval_secs: u64) {
    use crate::iptables::{flush_iptables, get_iptables_rule_count};
    
    let mut last_data_log = String::new();
    let mut last_iptables_action = false; // 上次是否清空了 iptables
    
    loop {
        tokio::time::sleep(tokio::time::Duration::from_secs(interval_secs)).await;
        
        // 1. 检查并清空 iptables 规则
        match get_iptables_rule_count().await {
            Ok(count) => {
                if count.has_rules() {
                    // 有规则，执行清空
                    if let Err(e) = flush_iptables().await {
                        warn!(error = %e, "Watchdog: iptables flush failed");
                    } else {
                        if !last_iptables_action {
                            // 只在首次清空时打印日志
                            info!(
                                total = count.total(),
                                ipv4 = count.ipv4_rules,
                                ipv6 = count.ipv6_rules,
                                "Watchdog: iptables flushed"
                            );
                        }
                        last_iptables_action = true;
                    }
                } else {
                    // 无规则，重置标志
                    last_iptables_action = false;
                }
            }
            Err(e) => {
                warn!(error = %e, "Watchdog: iptables check failed");
            }
        }
        
        // 2. 检查并恢复数据连接
        let result = check_and_restore_data_connection(&conn).await;
        
        // 只在状态变化时打印日志，避免刷屏
        if result != last_data_log {
            info!(status = %result, "Watchdog: data connection");
            last_data_log = result;
        }
    }
}

/// 获取 SIM 卡信息（整合所有 SIM 相关信息）
///
/// # Arguments
/// * `conn` - D-Bus 连接
///
/// # Returns
/// SIM 卡信息结构（整合 SimManager + MessageManager）
pub async fn get_sim_info_data(conn: &Connection) -> zbus::Result<SimInfoResponse> {
    let sim_proxy = SimManagerProxy::new(conn).await?;
    let msg_proxy = MessageManagerProxy::new(conn).await?;
    
    let sim_props = sim_proxy.get_properties().await?;
    let msg_props = msg_proxy.get_properties().await?;

    // 基本状态
    let present = sim_props
        .get("Present")
        .and_then(|v| bool::try_from(v.clone()).ok())
        .unwrap_or(false);

    // ICCID
    let iccid = sim_props
        .get("CardIdentifier")
        .and_then(|v| String::try_from(v.clone()).ok())
        .unwrap_or_default();

    // IMSI
    let imsi = sim_props
        .get("SubscriberIdentity")
        .and_then(|v| String::try_from(v.clone()).ok())
        .unwrap_or_default();

    // 手机号码列表
    let phone_numbers: Vec<String> = sim_props
        .get("SubscriberNumbers")
        .and_then(|v| <Vec<String>>::try_from(v.clone()).ok())
        .unwrap_or_default();

    // 短信中心
    let sms_center = msg_props
        .get("ServiceCenterAddress")
        .and_then(|v| String::try_from(v.clone()).ok())
        .unwrap_or_default();

    // MCC/MNC
    let mcc = sim_props
        .get("MobileCountryCode")
        .and_then(|v| String::try_from(v.clone()).ok())
        .unwrap_or_default();

    let mnc = sim_props
        .get("MobileNetworkCode")
        .and_then(|v| String::try_from(v.clone()).ok())
        .unwrap_or_default();

    // PIN 状态
    let pin_required = sim_props
        .get("PinRequired")
        .and_then(|v| String::try_from(v.clone()).ok())
        .unwrap_or_else(|| "none".to_string());

    // 首选语言
    let preferred_languages: Vec<String> = sim_props
        .get("PreferredLanguages")
        .and_then(|v| <Vec<String>>::try_from(v.clone()).ok())
        .unwrap_or_default();

    Ok(SimInfoResponse {
        present,
        iccid,
        imsi,
        phone_numbers,
        sms_center,
        mcc,
        mnc,
        pin_required,
        preferred_languages,
    })
}

/// 获取网络信息
///
/// # Arguments
/// * `conn` - D-Bus 连接
///
/// # Returns
/// 网络信息结构
pub async fn get_network_info_data(conn: &Connection) -> zbus::Result<NetworkInfoResponse> {
    let net_proxy = NetworkRegistrationProxy::new(conn).await?;
    let radio_proxy = RadioSettingsProxy::new(conn).await?;
    
    let net_props = net_proxy.get_properties().await?;
    let radio_props = radio_proxy.get_properties().await?;

    let operator_name = net_props
        .get("Name")
        .and_then(|v| String::try_from(v.clone()).ok())
        .unwrap_or_default();

    let registration_status = net_props
        .get("Status")
        .and_then(|v| String::try_from(v.clone()).ok())
        .unwrap_or_else(|| "unknown".to_string());

    let technology_preference = radio_props
        .get("TechnologyPreference")
        .and_then(|v| String::try_from(v.clone()).ok())
        .unwrap_or_default();

    let signal_strength = net_props
        .get("Strength")
        .and_then(|v| u8::try_from(v.clone()).ok())
        .unwrap_or(0);

    let mcc = net_props
        .get("MobileCountryCode")
        .and_then(|v| String::try_from(v.clone()).ok());

    let mnc = net_props
        .get("MobileNetworkCode")
        .and_then(|v| String::try_from(v.clone()).ok());

    Ok(NetworkInfoResponse {
        operator_name,
        registration_status,
        technology_preference,
        signal_strength,
        mcc,
        mnc,
    })
}

/// 获取设备信息（来自 D-Bus Modem 接口）
///
/// # Arguments
/// * `conn` - D-Bus 连接
///
/// # Returns
/// 设备信息结构
pub async fn get_device_info_data(conn: &Connection) -> zbus::Result<DeviceInfoResponse> {
    let proxy = ModemProxy::new(conn).await?;
    let props = proxy.get_properties().await?;

    let imei = props
        .get("Serial")
        .and_then(|v| String::try_from(v.clone()).ok())
        .unwrap_or_default();

    let manufacturer = props
        .get("Manufacturer")
        .and_then(|v| String::try_from(v.clone()).ok())
        .unwrap_or_default();

    let model = props
        .get("Model")
        .and_then(|v| String::try_from(v.clone()).ok())
        .unwrap_or_default();

    let revision = props
        .get("Revision")
        .and_then(|v| String::try_from(v.clone()).ok());

    let online = props
        .get("Online")
        .and_then(|v| bool::try_from(v.clone()).ok())
        .unwrap_or(false);

    let powered = props
        .get("Powered")
        .and_then(|v| bool::try_from(v.clone()).ok())
        .unwrap_or(false);

    Ok(DeviceInfoResponse {
        imei,
        manufacturer,
        model,
        revision,
        online,
        powered,
    })
}

/// 获取QoS信息
///
/// # Arguments
/// * `conn` - D-Bus 连接
///
/// # Returns
/// QoS信息结构
pub async fn get_qos_info_data(conn: &Connection) -> zbus::Result<QosInfoResponse> {
    let response = match send_at_command(conn, "AT+CGEQOSRDP").await {
        Ok(r) => r,
        Err(e) => {
            // AT 超时/通道忙时不阻塞整个 QoS 接口，返回空值并附带错误信息
            return Ok(QosInfoResponse {
                qci: 0,
                dl_speed: 0,
                ul_speed: 0,
                raw_response: Some(format!("Error: {}", e)),
            });
        }
    };
    
    // 解析 +CGEQOSRDP: <cid>,<QCI>,[<DL_GBR>,<UL_GBR>],[<DL_MBR>,<UL_MBR>],[<DL_AMBR>,<UL_AMBR>]
    let parsed = parse_qos_response(&response);
    
    Ok(parsed)
}

/// 解析QoS响应
///
/// 格式: +CGEQOSRDP: <cid>,<QCI>,[<DL_GBR>,<UL_GBR>],[<DL_MBR>,<UL_MBR>],[<DL_AMBR>,<UL_AMBR>]
/// 示例: +CGEQOSRDP: 11,5,0,0,0,0,30000,30000
fn parse_qos_response(response: &str) -> QosInfoResponse {
    // 查找 +CGEQOSRDP: 开头的行
    for line in response.lines() {
        let line = line.trim();
        if line.starts_with("+CGEQOSRDP:") {
            // 提取冒号后面的部分
            if let Some(data) = line.strip_prefix("+CGEQOSRDP:") {
                let parts: Vec<&str> = data.trim().split(',').collect();
                
                if parts.len() >= 8 {
                    // 解析各个字段
                    let qci = parts.get(1).and_then(|s| s.trim().parse::<u8>().ok()).unwrap_or(0);
                    let dl_gbr = parts.get(2).and_then(|s| s.trim().parse::<u32>().ok()).unwrap_or(0);
                    let ul_gbr = parts.get(3).and_then(|s| s.trim().parse::<u32>().ok()).unwrap_or(0);
                    let dl_mbr = parts.get(4).and_then(|s| s.trim().parse::<u32>().ok()).unwrap_or(0);
                    let ul_mbr = parts.get(5).and_then(|s| s.trim().parse::<u32>().ok()).unwrap_or(0);
                    let dl_ambr = parts.get(6).and_then(|s| s.trim().parse::<u32>().ok()).unwrap_or(0);
                    let ul_ambr = parts.get(7).and_then(|s| s.trim().parse::<u32>().ok()).unwrap_or(0);
                    
                    // 优先使用 GBR，如果为0则使用 MBR，如果还是0则使用 AMBR
                    let dl_speed = if dl_gbr > 0 { dl_gbr } else if dl_mbr > 0 { dl_mbr } else { dl_ambr };
                    let ul_speed = if ul_gbr > 0 { ul_gbr } else if ul_mbr > 0 { ul_mbr } else { ul_ambr };
                    
                    return QosInfoResponse {
                        qci,
                        dl_speed,
                        ul_speed,
                        raw_response: None, // 不返回原始响应，保持简洁
                    };
                }
            }
        }
    }
    
    // 如果解析失败，返回默认值
    QosInfoResponse {
        qci: 0,
        dl_speed: 0,
        ul_speed: 0,
        raw_response: Some(response.to_string()),
    }
}

/// 从多个可能的键中解析 u32 值
///
/// 不同的 udx710 设备可能使用不同的键名和值类型
fn parse_u32_from_keys(cell_info: &HashMap<String, OwnedValue>, keys: &[&str]) -> u32 {
    for key in keys {
        if let Some(value) = cell_info.get(*key) {
            // 尝试直接转换为 u32
            if let Ok(num) = u32::try_from(value) {
                return num;
            }
            // 尝试转换为字符串后再解析
            if let Ok(s) = String::try_from(value.clone()) {
                // 尝试十进制解析
                if let Ok(num) = s.parse::<u32>() {
                    return num;
                }
                // 尝试十六进制解析
                if let Ok(num) = u32::from_str_radix(&s, 16) {
                    return num;
                }
            }
        }
    }
    0
}

/// 设置飞行模式
///
/// # Arguments
/// * `conn` - D-Bus 连接
/// * `enabled` - true 开启飞行模式（关闭射频），false 关闭飞行模式（开启射频）
///
/// # Returns
/// 操作结果
///
/// # 说明
/// 飞行模式通过设置 Modem 的 Online 属性实现：
/// - Online = false: 关闭射频，进入飞行模式（但 Modem 保持上电）
/// - Online = true: 开启射频，退出飞行模式
pub async fn set_airplane_mode(conn: &Connection, enabled: bool) -> zbus::Result<()> {
    with_serial(async {
        let proxy = ModemProxy::new(conn).await?;
        
        // 飞行模式：设置 Online 为相反值
        // enabled=true 表示开启飞行模式，即 Online=false
        proxy
            .set_property("Online", zbus::zvariant::Value::Bool(!enabled))
            .await?;
        
        Ok(())
    }).await
}

/// 获取飞行模式状态
///
/// # Arguments
/// * `conn` - D-Bus 连接
///
/// # Returns
/// 飞行模式响应结构，包含飞行模式状态、Powered 和 Online 属性
///
/// # 说明
/// 飞行模式状态判断：
/// - enabled = !Online (Online=false 表示飞行模式已启用)
pub async fn get_airplane_mode(conn: &Connection) -> zbus::Result<AirplaneModeResponse> {
    let proxy = ModemProxy::new(conn).await?;
    let props = proxy.get_properties().await?;
    
    let powered = props
        .get("Powered")
        .and_then(|v| bool::try_from(v.clone()).ok())
        .unwrap_or(false);
    
    let online = props
        .get("Online")
        .and_then(|v| bool::try_from(v.clone()).ok())
        .unwrap_or(false);
    
    // 飞行模式状态：Online=false 表示飞行模式已启用
    let enabled = !online;
    
    Ok(AirplaneModeResponse {
        enabled,
        powered,
        online,
    })
}

/// 获取射频模式
///
/// # Arguments
/// * `conn` - D-Bus 连接
///
/// # Returns
/// 射频模式响应结构
///
/// # 说明
/// 通过 RadioSettings.GetProperties 获取 TechnologyPreference 属性
pub async fn get_radio_mode(conn: &Connection) -> zbus::Result<RadioModeResponse> {
    with_serial(async {
        let proxy = RadioSettingsProxy::new(conn).await?;
        let props = proxy.get_properties().await?;
        
        let technology_preference = props
            .get("TechnologyPreference")
            .and_then(|v| String::try_from(v.clone()).ok())
            .unwrap_or_else(|| "unknown".to_string());
        
        // 尝试映射为标准模式
        let mode = RadioMode::from_ofono_value(&technology_preference)
            .map(|m| match m {
                RadioMode::Auto => "auto",
                RadioMode::LteOnly => "lte",
                RadioMode::NrOnly => "nr",
            })
            .unwrap_or("unknown")
            .to_string();
        
        Ok(RadioModeResponse {
            mode,
            technology_preference,
        })
    }).await
}

/// 设置射频模式
///
/// # Arguments
/// * `conn` - D-Bus 连接
/// * `mode` - 目标射频模式
///
/// # Returns
/// 操作结果
///
/// # 说明
/// 通过 RadioSettings.SetProperty 设置 TechnologyPreference 属性
pub async fn set_radio_mode(conn: &Connection, mode: RadioMode) -> zbus::Result<()> {
    with_serial(async {
        let proxy = RadioSettingsProxy::new(conn).await?;
        let ofono_value = mode.to_ofono_value();
        
        proxy
            .set_property(
                "TechnologyPreference",
                zbus::zvariant::Value::Str(ofono_value.into()),
            )
            .await?;
        
        Ok(())
    }).await
}

// ============ 5G SA 注册状态检测与强制重注册 ============

/// 5G NR 注册状态
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NrRegistrationState {
    /// 已正常注册 5G
    Registered,
    /// 仅紧急服务/受限（常见于 4G→5G 切换后未重新注册，C5GREG stat=8）
    Limited,
    /// 正在搜网注册
    Searching,
    /// 未注册
    NotRegistered,
    /// 无法判断
    Unknown,
}

fn nr_state_label(state: NrRegistrationState) -> &'static str {
    match state {
        NrRegistrationState::Registered => "已注册 5G",
        NrRegistrationState::Limited => "仅紧急服务(受限)",
        NrRegistrationState::Searching => "搜索注册中",
        NrRegistrationState::NotRegistered => "未注册 5G",
        NrRegistrationState::Unknown => "未知",
    }
}

/// 解析 +C5GREG: / +CEREG: 响应中的 (stat, AcT)
fn parse_reg_info(response: &str, prefix: &str) -> Option<(u8, Option<u8>)> {
    for line in response.lines() {
        let line = line.trim();
        if let Some(rest) = line.strip_prefix(prefix) {
            let parts: Vec<&str> = rest
                .split(',')
                .map(|p| p.trim().trim_matches('"'))
                .collect();
            if parts.len() >= 2 {
                if let Ok(stat) = parts[1].parse::<u8>() {
                    let act = parts.get(4).and_then(|v| v.parse::<u8>().ok());
                    return Some((stat, act));
                }
            }
        }
    }
    None
}

async fn is_ofono_registered(conn: &Connection) -> bool {
    match NetworkRegistrationProxy::new(conn).await {
        Ok(proxy) => match proxy.get_properties().await {
            Ok(props) => props
                .get("Status")
                .and_then(|v| String::try_from(v.clone()).ok())
                .map(|s| s == "registered" || s == "roaming")
                .unwrap_or(false),
            Err(_) => false,
        },
        Err(_) => false,
    }
}

/// 查询当前 5G 注册状态（直接读取模组 C5GREG/CEREG，避免 ofono 缓存偏差）
pub async fn query_nr_registration(conn: &Connection) -> NrRegistrationState {
    let c5 = send_at_command(conn, "AT+C5GREG?").await.unwrap_or_default();
    if let Some((stat, _act)) = parse_reg_info(&c5, "+C5GREG:") {
        match stat {
            1 | 5 => return NrRegistrationState::Registered,
            8 => {
                // 部分固件 stat=8 实际已注册 5G SA，需结合 ofono 状态判断
                return if is_ofono_registered(conn).await {
                    NrRegistrationState::Registered
                } else {
                    NrRegistrationState::Limited
                };
            }
            2 => return NrRegistrationState::Searching,
            0 | 3 => return NrRegistrationState::NotRegistered,
            _ => {}
        }
    }
    let cereg = send_at_command(conn, "AT+CEREG?").await.unwrap_or_default();
    if let Some((stat, act)) = parse_reg_info(&cereg, "+CEREG:") {
        if act == Some(11) {
            match stat {
                1 | 5 => return NrRegistrationState::Registered,
                8 => {
                    return if is_ofono_registered(conn).await {
                        NrRegistrationState::Registered
                    } else {
                        NrRegistrationState::Limited
                    };
                }
                2 => return NrRegistrationState::Searching,
                0 | 3 => return NrRegistrationState::NotRegistered,
                _ => {}
            }
        }
    }
    NrRegistrationState::Unknown
}

/// 读取当前 SIM 的 PLMN（MCC+MNC）
pub async fn get_operator_plmn(conn: &Connection) -> Result<String, String> {
    let mut mcc = String::new();
    let mut mnc = String::new();
    if let Ok(proxy) = SimManagerProxy::new(conn).await {
        if let Ok(props) = proxy.get_properties().await {
            mcc = props
                .get("MobileCountryCode")
                .and_then(|v| String::try_from(v.clone()).ok())
                .unwrap_or_default();
            mnc = props
                .get("MobileNetworkCode")
                .and_then(|v| String::try_from(v.clone()).ok())
                .unwrap_or_default();
        }
    }
    if mcc.is_empty() || mnc.is_empty() {
        if let Ok(proxy) = NetworkRegistrationProxy::new(conn).await {
            if let Ok(props) = proxy.get_properties().await {
                if mcc.is_empty() {
                    mcc = props
                        .get("MobileCountryCode")
                        .and_then(|v| String::try_from(v.clone()).ok())
                        .unwrap_or_default();
                }
                if mnc.is_empty() {
                    mnc = props
                        .get("MobileNetworkCode")
                        .and_then(|v| String::try_from(v.clone()).ok())
                        .unwrap_or_default();
                }
            }
        }
    }
    mcc.retain(|c| c.is_ascii_digit());
    mnc.retain(|c| c.is_ascii_digit());
    if mcc.is_empty() || mnc.is_empty() {
        return Err("无法获取当前 SIM 的 MCC/MNC".to_string());
    }
    Ok(format!("{}{}", mcc, mnc))
}

/// 确保移动数据连接处于激活状态（带重试与超时，避免拖死调用方）
pub async fn ensure_data_active(conn: &Connection) -> bool {
    for attempt in 0..3 {
        if let Ok(true) = get_data_connection_status(conn).await {
            return true;
        }
        if let Ok(Ok(())) =
            tokio::time::timeout(std::time::Duration::from_secs(8), set_data_connection(conn, true)).await
        {
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
            if let Ok(true) = get_data_connection_status(conn).await {
                return true;
            }
        }
        if attempt < 2 {
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        }
    }
    false
}

/// 强制完成一次 5G SA 重新注册
///
/// 背景：UDX710 在联通卡从仅 4G 切回自动/仅 5G 时，基带可能停留在 LTE 或
/// 仅在 NR 小区上进入受限服务（C5GREG stat=8），不会自行重新发起 5GS 注册。
/// 通过手动选网并指定 5G 接入技术（AT+COPS=1,2,"<PLMN>",11）可触发一次
/// 全新的 5G SA 注册，成功后切回自动选网（AT+COPS=0）并保持 5G。
///
/// 注意：ofono 的 SendAtcmd 对该指令常返回 "Operation failed"，但基带实际已执行，
/// 因此不能以命令返回值为准，必须以 C5GREG/CEREG 回读为准。
pub async fn force_5g_sa_registration(conn: &Connection) -> Result<Force5gResponse, String> {
    let plmn = get_operator_plmn(conn).await?;
    let cmd = format!("AT+COPS=1,2,\"{}\",11", plmn);
    let manual_resp =
        send_at_command_with_timeout(conn, &cmd, std::time::Duration::from_secs(12)).await;

    let mut state = NrRegistrationState::Unknown;
    let mut ok = false;
    for _ in 0..12 {
        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        state = query_nr_registration(conn).await;
        if state == NrRegistrationState::Registered {
            ok = true;
            break;
        }
    }

    // 无论成功与否都恢复自动选网，避免残留手动选网状态
    let _ = send_at_command_with_timeout(conn, "AT+COPS=0", std::time::Duration::from_secs(8)).await;
    tokio::time::sleep(std::time::Duration::from_secs(1)).await;

    if ok {
        // COPS=0 后确认仍然注册在 5G（最多再等 4 秒）
        for _ in 0..2 {
            state = query_nr_registration(conn).await;
            if state == NrRegistrationState::Registered {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        }
        ok = state == NrRegistrationState::Registered;
    }

    if !ok {
        let detail = match manual_resp {
            Ok(_) => "命令已执行".to_string(),
            Err(e) => e,
        };
        return Err(format!(
            "强制 5G 注册未成功（当前状态：{}；{}）",
            nr_state_label(state),
            detail
        ));
    }

    let data_active = ensure_data_active(conn).await;
    Ok(Force5gResponse {
        success: true,
        plmn: plmn.clone(),
        registration: nr_state_label(state).to_string(),
        data_active,
        message: format!(
            "已强制完成 5G SA 重新注册（PLMN {}，{}）",
            plmn,
            if data_active { "数据连接正常" } else { "请检查移动数据开关" }
        ),
    })
}

/// 切换射频模式，并在包含 5G 的目标模式下校验/修复 5G SA 注册
///
/// - 目标为 lte：仅设置偏好并确保数据连接
/// - 目标为 auto / nr：先等待基带自行注册 5G；若未注册（含 stat=8 受限），
///   自动执行一次强制 5G SA 重新注册；仍失败则回退到自动模式并恢复 4G 数据，
///   返回明确错误信息。
pub async fn switch_radio_mode_smart(
    conn: &Connection,
    mode: RadioMode,
) -> Result<RadioModeSwitchOutcome, String> {
    let ofono_value = mode.to_ofono_value();
    match tokio::time::timeout(std::time::Duration::from_secs(8), set_radio_mode(conn, mode.clone())).await {
        Ok(Ok(())) => {}
        Ok(Err(e)) => return Err(format!("设置射频模式失败: {}", e)),
        Err(_) => return Err("设置射频模式超时（基带忙，请稍后重试）".to_string()),
    }

    let mode_name = match mode {
        RadioMode::Auto => "auto",
        RadioMode::LteOnly => "lte",
        RadioMode::NrOnly => "nr",
    };

    if mode == RadioMode::LteOnly {
        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        let data_active = ensure_data_active(conn).await;
        return Ok(RadioModeSwitchOutcome {
            mode: mode_name.to_string(),
            technology_preference: ofono_value.to_string(),
            forced_5g: false,
            nr_state: "not_required".to_string(),
            data_active,
            message: "射频模式已切换为仅 4G LTE".to_string(),
        });
    }

    // 等待基带自行注册 5G（最多约 6 秒；正常网络通常很快完成）
    let mut state = NrRegistrationState::Unknown;
    for _ in 0..3 {
        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        state = query_nr_registration(conn).await;
        if state == NrRegistrationState::Registered {
            break;
        }
    }

    let mut forced_5g = false;
    if state != NrRegistrationState::Registered {
        match force_5g_sa_registration(conn).await {
            Ok(_) => {
                forced_5g = true;
                state = NrRegistrationState::Registered;
            }
            Err(e) => {
                // 5G 注册失败：回退到自动模式并保证 4G 数据可用
                let _ = tokio::time::timeout(
                    std::time::Duration::from_secs(8),
                    set_radio_mode(conn, RadioMode::Auto),
                )
                .await;
                tokio::time::sleep(std::time::Duration::from_secs(3)).await;
                let fallback_data = ensure_data_active(conn).await;
                let fallback_msg = if fallback_data {
                    "5G 注册失败，已回退到 4G/5G 自动模式并恢复 4G 数据"
                } else {
                    "5G 注册失败，已回退到 4G/5G 自动模式，请检查移动数据开关"
                };
                return Err(format!("{}（{}）", fallback_msg, e));
            }
        }
    }

    let data_active = ensure_data_active(conn).await;

    let target_label = match mode {
        RadioMode::Auto => "4G/5G 自动",
        RadioMode::NrOnly => "仅 5G NR",
        RadioMode::LteOnly => "仅 4G LTE",
    };
    let message = if forced_5g {
        format!(
            "射频模式已切换为 {}，并自动完成 5G SA 重新注册{}",
            target_label,
            if data_active { "，数据连接正常" } else { "，请检查移动数据开关" }
        )
    } else if state == NrRegistrationState::Registered {
        format!(
            "射频模式已切换为 {}，5G 已正常注册{}",
            target_label,
            if data_active { "，数据连接正常" } else { "，请检查移动数据开关" }
        )
    } else {
        format!("射频模式已切换为 {}", target_label)
    };

    Ok(RadioModeSwitchOutcome {
        mode: mode_name.to_string(),
        technology_preference: ofono_value.to_string(),
        forced_5g,
        nr_state: nr_state_label(state).to_string(),
        data_active,
        message,
    })
}

// ============ 电话相关 D-Bus 接口 ============

use crate::models::CallInfo;

/// ofono VoiceCallManager 代理接口
#[proxy(
    interface = "org.ofono.VoiceCallManager",
    default_service = "org.ofono",
    default_path = "/ril_0",
    assume_defaults = true
)]
pub trait VoiceCallManager {
    /// 获取所有通话
    fn get_calls(&self) -> zbus::Result<Vec<(zbus::zvariant::OwnedObjectPath, HashMap<String, OwnedValue>)>>;
    
    /// 拨打电话
    fn dial(&self, number: &str, hide_callerid: &str) -> zbus::Result<zbus::zvariant::OwnedObjectPath>;
    
    /// 挂断所有通话
    fn hangup_all(&self) -> zbus::Result<()>;
}

/// ofono VoiceCall 代理接口（单个通话）
#[proxy(
    interface = "org.ofono.VoiceCall",
    default_service = "org.ofono",
    assume_defaults = true
)]
pub trait VoiceCall {
    /// 挂断此通话
    fn hangup(&self) -> zbus::Result<()>;
    
    /// 接听来电
    fn answer(&self) -> zbus::Result<()>;
    
    /// 获取通话属性
    fn get_properties(&self) -> zbus::Result<HashMap<String, OwnedValue>>;
}

/// 获取当前活动的通话列表
pub async fn get_active_calls(conn: &Connection) -> zbus::Result<Vec<CallInfo>> {
    with_serial(async {
        let proxy = VoiceCallManagerProxy::new(conn).await?;
        let calls = proxy.get_calls().await?;
        
        let mut result = Vec::new();
        for (path, props) in calls {
            let phone_number = props
                .get("LineIdentification")
                .and_then(|v| String::try_from(v.clone()).ok())
                .unwrap_or_else(|| "Unknown".to_string());
            
            let state = props
                .get("State")
                .and_then(|v| String::try_from(v.clone()).ok())
                .unwrap_or_else(|| "unknown".to_string());
            
            let start_time = props
                .get("StartTime")
                .and_then(|v| String::try_from(v.clone()).ok());
            
            // 判断方向：incoming 或 outgoing
            let direction = if state == "incoming" {
                "incoming".to_string()
            } else {
                "outgoing".to_string()
            };
            
            result.push(CallInfo {
                path: path.to_string(),
                phone_number,
                state,
                direction,
                start_time,
            });
        }
        
        Ok(result)
    }).await
}

/// 拨打电话
pub async fn dial_call(conn: &Connection, phone_number: &str) -> zbus::Result<CallInfo> {
    with_serial(async {
        let proxy = VoiceCallManagerProxy::new(conn).await?;
        let path = proxy.dial(phone_number, "default").await?;
        
        Ok(CallInfo {
            path: path.to_string(),
            phone_number: phone_number.to_string(),
            state: "dialing".to_string(),
            direction: "outgoing".to_string(),
            start_time: Some(chrono::Utc::now().to_rfc3339()),
        })
    }).await
}

/// 挂断指定通话
pub async fn hangup_call(conn: &Connection, call_path: &str) -> zbus::Result<()> {
    with_serial(async {
        let proxy = VoiceCallProxy::builder(conn)
            .path(call_path)?
            .build()
            .await?;
        
        proxy.hangup().await
    }).await
}

/// 挂断所有通话
pub async fn hangup_all_calls(conn: &Connection) -> zbus::Result<usize> {
    with_serial(async {
        let proxy = VoiceCallManagerProxy::new(conn).await?;
        let calls = proxy.get_calls().await?;
        let count = calls.len();
        
        if count > 0 {
            proxy.hangup_all().await?;
        }
        
        Ok(count)
    }).await
}

/// 接听来电
pub async fn answer_call(conn: &Connection, call_path: &str) -> zbus::Result<()> {
    with_serial(async {
        let proxy = VoiceCallProxy::builder(conn)
            .path(call_path)?
            .build()
            .await?;
        
        proxy.answer().await
    }).await
}

// ============ 短信相关 D-Bus 接口 ============

/// 发送短信
pub async fn send_sms(conn: &Connection, phone_number: &str, content: &str) -> zbus::Result<String> {
    with_serial(async {
        let proxy = Proxy::new(conn, "org.ofono", "/ril_0", "org.ofono.MessageManager").await?;
        let message_path: zbus::zvariant::OwnedObjectPath = proxy.call("SendMessage", &(phone_number, content)).await?;
        Ok(message_path.to_string())
    }).await
}

// ============ 新增功能接口 ============

use crate::models::{
    ImeisvResponse, SignalStrengthResponse, CallForwardingResponse, CallSettingsResponse,
    OperatorInfo, OperatorListResponse, NitzTimeResponse, ImsStatusResponse,
    CallVolumeResponse, VoicemailStatusResponse,
};

/// 获取 IMEISV（软件版本号）
pub async fn get_imeisv(conn: &Connection) -> zbus::Result<ImeisvResponse> {
    with_serial(async {
        let proxy = Proxy::new(conn, "org.ofono", "/ril_0", "org.ofono.Modem").await?;
        let result: HashMap<String, OwnedValue> = proxy.call("GetImeisv", &()).await?;
        
        let svn = result
            .get("SoftwareVersionNumber")
            .and_then(|v| String::try_from(v.clone()).ok())
            .unwrap_or_else(|| "Unknown".to_string());
        
        Ok(ImeisvResponse {
            software_version_number: svn,
        })
    }).await
}

/// 获取信号强度详细信息
pub async fn get_signal_strength(conn: &Connection) -> zbus::Result<SignalStrengthResponse> {
    with_serial(async {
        let proxy = Proxy::new(conn, "org.ofono", "/ril_0", "org.ofono.NetworkRegistration").await?;
        let result: HashMap<String, OwnedValue> = proxy.call("GetSignalStrength", &()).await?;
        
        let strength = result
            .get("Strength")
            .and_then(|v| i32::try_from(v.clone()).ok())
            .unwrap_or(0);
        
        Ok(SignalStrengthResponse { strength })
    }).await
}

/// 获取 NITZ 网络时间
pub async fn get_nitz_time(conn: &Connection) -> zbus::Result<NitzTimeResponse> {
    with_serial(async {
        let proxy = Proxy::new(conn, "org.ofono", "/ril_0", "org.ofono.Modem").await?;
        
        match proxy.call("GetNITZ", &()).await {
            Ok(time_string) => Ok(NitzTimeResponse {
                time_string,
                available: true,
            }),
            Err(_) => Ok(NitzTimeResponse {
                time_string: String::new(),
                available: false,
            }),
        }
    }).await
}

/// 获取 IMS 状态
pub async fn get_ims_status(conn: &Connection) -> zbus::Result<ImsStatusResponse> {
    with_serial(async {
        let proxy = Proxy::new(conn, "org.ofono", "/ril_0", "org.ofono.IpMultimediaSystem").await?;
        let props: HashMap<String, OwnedValue> = proxy.call("GetProperties", &()).await?;
        
        let registered = props
            .get("Registered")
            .and_then(|v| bool::try_from(v.clone()).ok())
            .unwrap_or(false);
        
        let voice_capable = props
            .get("VoiceCapable")
            .and_then(|v| bool::try_from(v.clone()).ok())
            .unwrap_or(false);
        
        let sms_capable = props
            .get("SmsCapable")
            .and_then(|v| bool::try_from(v.clone()).ok())
            .unwrap_or(false);
        
        Ok(ImsStatusResponse {
            registered,
            voice_capable,
            sms_capable,
        })
    }).await
}

/// 获取通话音量
pub async fn get_call_volume(conn: &Connection) -> zbus::Result<CallVolumeResponse> {
    with_serial(async {
        let proxy = Proxy::new(conn, "org.ofono", "/ril_0", "org.ofono.CallVolume").await?;
        let props: HashMap<String, OwnedValue> = proxy.call("GetProperties", &()).await?;
        
        let speaker_volume = props
            .get("SpeakerVolume")
            .and_then(|v| u8::try_from(v.clone()).ok())
            .unwrap_or(0);
        
        let microphone_volume = props
            .get("MicrophoneVolume")
            .and_then(|v| u8::try_from(v.clone()).ok())
            .unwrap_or(0);
        
        let muted = props
            .get("Muted")
            .and_then(|v| bool::try_from(v.clone()).ok())
            .unwrap_or(false);
        
        Ok(CallVolumeResponse {
            speaker_volume,
            microphone_volume,
            muted,
        })
    }).await
}

/// 设置通话音量
pub async fn set_call_volume(
    conn: &Connection,
    speaker: Option<u8>,
    microphone: Option<u8>,
    muted: Option<bool>,
) -> zbus::Result<()> {
    with_serial(async {
        let proxy = Proxy::new(conn, "org.ofono", "/ril_0", "org.ofono.CallVolume").await?;
        
        if let Some(vol) = speaker {
            let val = zbus::zvariant::Value::new(vol);
            proxy.call::<_, _, ()>("SetProperty", &("SpeakerVolume", val)).await?;
        }
        
        if let Some(vol) = microphone {
            let val = zbus::zvariant::Value::new(vol);
            proxy.call::<_, _, ()>("SetProperty", &("MicrophoneVolume", val)).await?;
        }
        
        if let Some(m) = muted {
            let val = zbus::zvariant::Value::new(m);
            proxy.call::<_, _, ()>("SetProperty", &("Muted", val)).await?;
        }
        
        Ok(())
    }).await
}

/// 获取语音留言状态
pub async fn get_voicemail_status(conn: &Connection) -> zbus::Result<VoicemailStatusResponse> {
    with_serial(async {
        let proxy = Proxy::new(conn, "org.ofono", "/ril_0", "org.ofono.MessageWaiting").await?;
        let props: HashMap<String, OwnedValue> = proxy.call("GetProperties", &()).await?;
        
        let waiting = props
            .get("VoicemailWaiting")
            .and_then(|v| bool::try_from(v.clone()).ok())
            .unwrap_or(false);
        
        let message_count = props
            .get("VoicemailMessageCount")
            .and_then(|v| u8::try_from(v.clone()).ok())
            .unwrap_or(0);
        
        let mailbox_number = props
            .get("VoicemailMailboxNumber")
            .and_then(|v| String::try_from(v.clone()).ok())
            .unwrap_or_else(|| String::new());
        
        Ok(VoicemailStatusResponse {
            waiting,
            message_count,
            mailbox_number,
        })
    }).await
}

/// 获取运营商列表（快速，仅返回当前）
pub async fn get_operators(conn: &Connection) -> zbus::Result<OperatorListResponse> {
    with_serial(async {
        let proxy = Proxy::new(conn, "org.ofono", "/ril_0", "org.ofono.NetworkRegistration").await?;
        let result: Vec<(zbus::zvariant::OwnedObjectPath, HashMap<String, OwnedValue>)> = 
            proxy.call("GetOperators", &()).await?;
        
        let mut operators = Vec::new();
        for (path, props) in result {
            operators.push(parse_operator_info(path.to_string(), props));
        }
        
        Ok(OperatorListResponse { operators })
    }).await
}

/// 扫描运营商（慢，返回所有可用）
pub async fn scan_operators(conn: &Connection) -> zbus::Result<OperatorListResponse> {
    with_serial(async {
        let proxy = Proxy::new(conn, "org.ofono", "/ril_0", "org.ofono.NetworkRegistration").await?;
        let result: Vec<(zbus::zvariant::OwnedObjectPath, HashMap<String, OwnedValue>)> = 
            proxy.call("Scan", &()).await?;
        
        let mut operators = Vec::new();
        for (path, props) in result {
            operators.push(parse_operator_info(path.to_string(), props));
        }
        
        Ok(OperatorListResponse { operators })
    }).await
}

/// 解析运营商信息
fn parse_operator_info(path: String, props: HashMap<String, OwnedValue>) -> OperatorInfo {
    let name = props
        .get("Name")
        .and_then(|v| String::try_from(v.clone()).ok())
        .unwrap_or_else(|| "Unknown".to_string());
    
    let status = props
        .get("Status")
        .and_then(|v| String::try_from(v.clone()).ok())
        .unwrap_or_else(|| "unknown".to_string());
    
    let mcc = props
        .get("MobileCountryCode")
        .and_then(|v| String::try_from(v.clone()).ok())
        .unwrap_or_else(|| "".to_string());
    
    let mnc = props
        .get("MobileNetworkCode")
        .and_then(|v| String::try_from(v.clone()).ok())
        .unwrap_or_else(|| "".to_string());
    
    let technologies: Vec<String> = props
        .get("Technologies")
        .and_then(|v| {
            // 尝试将 Value 转换为数组
            if let Ok(arr) = <Vec<String>>::try_from(v.clone()) {
                Some(arr)
            } else {
                None
            }
        })
        .unwrap_or_else(Vec::new);
    
    OperatorInfo {
        path,
        name,
        status,
        mcc,
        mnc,
        technologies,
    }
}

/// 手动注册到指定运营商
pub async fn register_operator_manual(conn: &Connection, mccmnc: &str) -> zbus::Result<()> {
    with_serial(async {
        let proxy = Proxy::new(conn, "org.ofono", "/ril_0", "org.ofono.NetworkRegistration").await?;
        proxy.call("RegisterManually", &(mccmnc, "")).await
    }).await
}

/// 自动注册运营商
pub async fn register_operator_auto(conn: &Connection) -> zbus::Result<()> {
    with_serial(async {
        let proxy = Proxy::new(conn, "org.ofono", "/ril_0", "org.ofono.NetworkRegistration").await?;
        proxy.call("Register", &()).await
    }).await
}

/// 获取呼叫转移设置
pub async fn get_call_forwarding(conn: &Connection) -> zbus::Result<CallForwardingResponse> {
    with_serial(async {
        let proxy = Proxy::new(conn, "org.ofono", "/ril_0", "org.ofono.CallForwarding").await?;
        let props: HashMap<String, OwnedValue> = proxy.call("GetProperties", &()).await?;
        
        let voice_unconditional = props
            .get("VoiceUnconditional")
            .and_then(|v| String::try_from(v.clone()).ok())
            .unwrap_or_else(|| String::new());
        
        let voice_busy = props
            .get("VoiceBusy")
            .and_then(|v| String::try_from(v.clone()).ok())
            .unwrap_or_else(|| String::new());
        
        let voice_no_reply = props
            .get("VoiceNoReply")
            .and_then(|v| String::try_from(v.clone()).ok())
            .unwrap_or_else(|| String::new());
        
        let voice_no_reply_timeout = props
            .get("VoiceNoReplyTimeout")
            .and_then(|v| u16::try_from(v.clone()).ok())
            .unwrap_or(20);
        
        let voice_not_reachable = props
            .get("VoiceNotReachable")
            .and_then(|v| String::try_from(v.clone()).ok())
            .unwrap_or_else(|| String::new());
        
        let forwarding_flag_on_sim = props
            .get("ForwardingFlagOnSim")
            .and_then(|v| bool::try_from(v.clone()).ok())
            .unwrap_or(false);
        
        Ok(CallForwardingResponse {
            voice_unconditional,
            voice_busy,
            voice_no_reply,
            voice_no_reply_timeout,
            voice_not_reachable,
            forwarding_flag_on_sim,
        })
    }).await
}

/// 设置呼叫转移
pub async fn set_call_forwarding(
    conn: &Connection,
    forward_type: &str,
    number: &str,
    timeout: Option<u16>,
) -> zbus::Result<()> {
    with_serial(async {
        let proxy = Proxy::new(conn, "org.ofono", "/ril_0", "org.ofono.CallForwarding").await?;
        
        let property_name = match forward_type {
            "unconditional" => "VoiceUnconditional",
            "busy" => "VoiceBusy",
            "noreply" => "VoiceNoReply",
            "notreachable" => "VoiceNotReachable",
            _ => return Err(zbus::Error::Failure("Invalid forward type".to_string())),
        };
        
        let number_value = zbus::zvariant::Value::new(number);
        proxy.call::<_, _, ()>("SetProperty", &(property_name, number_value)).await?;
        
        // 如果是 noreply 类型且提供了超时时间
        if forward_type == "noreply" && timeout.is_some() {
            let timeout_value = zbus::zvariant::Value::new(timeout.unwrap());
            proxy.call::<_, _, ()>("SetProperty", &("VoiceNoReplyTimeout", timeout_value)).await?;
        }
        
        Ok(())
    }).await
}

/// 获取通话设置
pub async fn get_call_settings(conn: &Connection) -> zbus::Result<CallSettingsResponse> {
    with_serial(async {
        let proxy = Proxy::new(conn, "org.ofono", "/ril_0", "org.ofono.CallSettings").await?;
        let props: HashMap<String, OwnedValue> = proxy.call("GetProperties", &()).await?;
        
        let calling_line_presentation = props
            .get("CallingLinePresentation")
            .and_then(|v| String::try_from(v.clone()).ok())
            .unwrap_or_else(|| "unknown".to_string());
        
        let calling_name_presentation = props
            .get("CallingNamePresentation")
            .and_then(|v| String::try_from(v.clone()).ok())
            .unwrap_or_else(|| "unknown".to_string());
        
        let connected_line_presentation = props
            .get("ConnectedLinePresentation")
            .and_then(|v| String::try_from(v.clone()).ok())
            .unwrap_or_else(|| "unknown".to_string());
        
        let connected_line_restriction = props
            .get("ConnectedLineRestriction")
            .and_then(|v| String::try_from(v.clone()).ok())
            .unwrap_or_else(|| "unknown".to_string());
        
        let called_line_presentation = props
            .get("CalledLinePresentation")
            .and_then(|v| String::try_from(v.clone()).ok())
            .unwrap_or_else(|| "unknown".to_string());
        
        let calling_line_restriction = props
            .get("CallingLineRestriction")
            .and_then(|v| String::try_from(v.clone()).ok())
            .unwrap_or_else(|| "unknown".to_string());
        
        let hide_caller_id = props
            .get("HideCallerId")
            .and_then(|v| String::try_from(v.clone()).ok())
            .unwrap_or_else(|| "default".to_string());
        
        let voice_call_waiting = props
            .get("VoiceCallWaiting")
            .and_then(|v| String::try_from(v.clone()).ok())
            .unwrap_or_else(|| "unknown".to_string());
        
        Ok(CallSettingsResponse {
            calling_line_presentation,
            calling_name_presentation,
            connected_line_presentation,
            connected_line_restriction,
            called_line_presentation,
            calling_line_restriction,
            hide_caller_id,
            voice_call_waiting,
        })
    }).await
}

/// 设置通话设置
pub async fn set_call_setting(conn: &Connection, property: &str, value: &str) -> zbus::Result<()> {
    with_serial(async {
        let proxy = Proxy::new(conn, "org.ofono", "/ril_0", "org.ofono.CallSettings").await?;
        let value_variant = zbus::zvariant::Value::new(value);
        proxy.call("SetProperty", &(property, value_variant)).await
    }).await
}

// ============ SIM 卡槽功能 ============

use crate::models::SimSlotResponse;

/// 获取 SIM 卡槽信息
pub async fn get_sim_slot(conn: &Connection) -> zbus::Result<SimSlotResponse> {
    with_serial(async {
        let proxy = Proxy::new(conn, "org.ofono", "/ril_0", "org.ofono.Modem").await?;
        let response: String = proxy.call("SendAtcmd", &("AT+SPCONFIGSIMSLOT?")).await?;
        
        // 解析响应：+SPCONFIGSIMSLOT: 66051
        let raw_value = response
            .lines()
            .find(|line| line.contains("+SPCONFIGSIMSLOT:"))
            .and_then(|line| line.split(':').nth(1))
            .map(|s| s.trim().to_string())
            .unwrap_or_else(|| String::new());
        
        // 根据值判断卡槽（这个需要根据实际设备的规则来解析）
        // 66051 可能表示卡槽 1，66306 可能表示卡槽 2
        // 您需要提供切换命令来确认规则
        let active_slot = if raw_value.contains("66051") { 1 } else if raw_value.contains("66306") { 2 } else { 0 };
        
        Ok(SimSlotResponse {
            active_slot,
            raw_value,
        })
    }).await
}

/// 切换 SIM 卡槽
pub async fn switch_sim_slot(conn: &Connection, slot: u8) -> zbus::Result<String> {
    with_serial(async {
        let proxy = Proxy::new(conn, "org.ofono", "/ril_0", "org.ofono.Modem").await?;
        
        // 根据卡槽号生成 AT 命令
        // 注意：这个命令格式需要根据您的设备文档确认
        // 可能是 AT+SPCONFIGSIMSLOT=1 或 AT+SPCONFIGSIMSLOT=66051
        let value = match slot {
            1 => "66051",  // 卡槽 1 的值
            2 => "66306",  // 卡槽 2 的值（猜测，需要您确认）
            _ => return Err(zbus::Error::Failure("Invalid slot number, must be 1 or 2".to_string())),
        };
        
        let cmd = format!("AT+SPCONFIGSIMSLOT={}", value);
        let response: String = proxy.call("SendAtcmd", &(cmd.as_str())).await?;
        
        Ok(response)
    }).await
}

