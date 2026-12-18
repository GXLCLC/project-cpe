//! DHCP 客户端信息采集模块
//!
//! 数据来源（按优先级合并）：
//! 1. 常见 DHCP 租约文件（dnsmasq / udhcpd 通用格式）：`expiry mac ip hostname clientid`
//! 2. `/proc/net/arp` 邻居表：补充仍在线但未落在租约文件中的局域网客户端（仅保留 LAN 接口的私有 IPv4）
//!
//! 设备固件（Yocto + ConnMan）的 DHCP 租约保存在内存中、不落盘时，ARP 表仍能给出
//! 分配给客户端的 IP 与 MAC 地址；若存在租约文件，则额外补充主机名与租约剩余时间。

use std::collections::HashMap;
use std::fs;
use std::net::Ipv4Addr;

use chrono::{SecondsFormat, TimeZone, Utc};

use crate::models::{DhcpClient, DhcpClientsResponse};

/// 常见 DHCP 服务端租约文件（任一存在即解析，格式均为 dnsmasq/udhcpd 通用格式）
const LEASE_FILES: &[&str] = &[
    "/tmp/dhcp.leases",
    "/var/lib/misc/dnsmasq.leases",
    "/var/lib/misc/udhcpd.leases",
    "/var/lib/misc/dhcpd.leases",
    "/var/run/udhcpd.leases",
    "/run/udhcpd.leases",
];

/// Linux ARP/邻居表路径
const ARP_TABLE_PATH: &str = "/proc/net/arp";

/// 将 MAC 地址规范化为小写 `xx:xx:xx:xx:xx:xx`，过滤全零/非法格式
pub fn normalize_mac(raw: &str) -> Option<String> {
    let mac = raw.trim().to_ascii_lowercase();
    let parts: Vec<&str> = mac.split(':').collect();
    if parts.len() != 6 {
        return None;
    }
    if parts
        .iter()
        .any(|part| part.len() != 2 || !part.chars().all(|ch| ch.is_ascii_hexdigit()))
    {
        return None;
    }
    if parts.iter().all(|part| *part == "00") {
        return None;
    }
    Some(parts.join(":"))
}

/// 可作为局域网客户端使用的 IPv4（排除回环/未指定/组播/链路本地）
fn is_client_ipv4(ip: Ipv4Addr) -> bool {
    !(ip.is_unspecified()
        || ip.is_loopback()
        || ip.is_multicast()
        || ip.is_link_local()
        || ip.is_broadcast())
}

/// 仅接受局域网接口，排除蜂窝 WAN / 隧道 / 回环等接口
fn is_lan_interface(interface: &str) -> bool {
    let name = interface.trim().to_ascii_lowercase();
    if name.is_empty() || name == "lo" {
        return false;
    }
    const WAN_PREFIXES: &[&str] = &[
        "sipa", "rmnet", "ccmni", "wwan", "ip6tnl", "ip6_vti", "ip_vti", "tun", "ppp",
    ];
    !WAN_PREFIXES.iter().any(|prefix| name.starts_with(prefix))
}

/// 解析 dnsmasq / udhcpd 租约文本
///
/// 每行格式：`<expiry_unix> <mac> <ip> <hostname> <clientid>`
/// - `expiry == 0` 表示永久租约
/// - 已过期租约（`expiry > 0` 且早于当前时间）会被忽略
/// - hostname 为 `*` 或 `-` 时视为未知
pub fn parse_lease_text(content: &str, now_ts: i64) -> Vec<DhcpClient> {
    let mut clients = Vec::new();
    for line in content.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() < 4 {
            continue;
        }
        let Ok(expiry) = parts[0].parse::<i64>() else {
            continue;
        };
        if expiry > 0 && expiry <= now_ts {
            continue;
        }
        let Some(mac) = normalize_mac(parts[1]) else {
            continue;
        };
        let Ok(ip) = parts[2].parse::<Ipv4Addr>() else {
            continue;
        };
        if !is_client_ipv4(ip) {
            continue;
        }
        let hostname = match parts[3] {
            "*" | "-" | "" => None,
            value => Some(value.to_string()),
        };
        let (lease_expires_at, lease_remaining_seconds) = if expiry > 0 {
            let expires_at = Utc
                .timestamp_opt(expiry, 0)
                .single()
                .map(|time| time.to_rfc3339_opts(SecondsFormat::Secs, true));
            (expires_at, Some((expiry - now_ts).max(0)))
        } else {
            (None, None)
        };

        clients.push(DhcpClient {
            ip: ip.to_string(),
            mac,
            hostname,
            interface: None,
            source: "lease".to_string(),
            lease_expires_at,
            lease_remaining_seconds,
        });
    }
    clients
}

/// 解析 `/proc/net/arp` 文本，返回局域网客户端（IP + MAC + 接口）
pub fn parse_arp_text(content: &str) -> Vec<DhcpClient> {
    let mut clients = Vec::new();
    for line in content.lines().skip(1) {
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() < 6 {
            continue;
        }
        let Ok(ip) = parts[0].parse::<Ipv4Addr>() else {
            continue;
        };
        let flags_text = parts[2].trim_start_matches("0x").trim_start_matches("0X");
        let Ok(flags) = u32::from_str_radix(flags_text, 16) else {
            continue;
        };
        // ATF_COM(0x2)：已完成 MAC 解析的有效邻居
        if flags & 0x2 == 0 {
            continue;
        }
        let Some(mac) = normalize_mac(parts[3]) else {
            continue;
        };
        let interface = parts[5].to_string();
        if !ip.is_private() || !is_client_ipv4(ip) || !is_lan_interface(&interface) {
            continue;
        }
        clients.push(DhcpClient {
            ip: ip.to_string(),
            mac,
            hostname: None,
            interface: Some(interface),
            source: "arp".to_string(),
            lease_expires_at: None,
            lease_remaining_seconds: None,
        });
    }
    clients
}

/// 合并租约与 ARP 客户端：优先保留租约信息（主机名/租期），并用 ARP 补充接口
pub fn merge_clients(leases: Vec<DhcpClient>, arp_clients: Vec<DhcpClient>) -> Vec<DhcpClient> {
    let mut by_mac: HashMap<String, DhcpClient> = HashMap::new();
    let mut order: Vec<String> = Vec::new();

    for client in leases {
        if !by_mac.contains_key(&client.mac) {
            order.push(client.mac.clone());
        }
        by_mac.insert(client.mac.clone(), client);
    }

    for arp_client in arp_clients {
        if let Some(existing) = by_mac.get_mut(&arp_client.mac) {
            if existing.interface.is_none() {
                existing.interface = arp_client.interface;
            }
        } else {
            order.push(arp_client.mac.clone());
            by_mac.insert(arp_client.mac.clone(), arp_client);
        }
    }

    let mut clients: Vec<DhcpClient> = order
        .into_iter()
        .filter_map(|mac| by_mac.remove(&mac))
        .collect();
    clients.sort_by_key(|client| {
        client
            .ip
            .parse::<Ipv4Addr>()
            .map(u32::from)
            .unwrap_or(u32::MAX)
    });
    clients
}

/// 采集当前 DHCP/LAN 客户端列表
pub fn collect_dhcp_clients() -> DhcpClientsResponse {
    let now = Utc::now();
    let now_ts = now.timestamp();

    let mut leases = Vec::new();
    for path in LEASE_FILES {
        if let Ok(content) = fs::read_to_string(path) {
            leases.extend(parse_lease_text(&content, now_ts));
        }
    }

    let arp_clients = fs::read_to_string(ARP_TABLE_PATH)
        .map(|content| parse_arp_text(&content))
        .unwrap_or_default();

    let clients = merge_clients(leases, arp_clients);
    let total = clients.len();

    DhcpClientsResponse {
        clients,
        total,
        updated_at: now.to_rfc3339_opts(SecondsFormat::Secs, true),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_and_rejects_invalid_macs() {
        assert_eq!(
            normalize_mac("AA:BB:CC:DD:EE:FF"),
            Some("aa:bb:cc:dd:ee:ff".to_string())
        );
        assert_eq!(normalize_mac("00:00:00:00:00:00"), None);
        assert_eq!(normalize_mac("aa:bb:cc:dd:ee"), None);
        assert_eq!(normalize_mac("zz:bb:cc:dd:ee:ff"), None);
    }

    #[test]
    fn parses_dnsmasq_udhcpd_leases() {
        let now = 1_700_000_000_i64;
        let content = format!(
            "{} aa:bb:cc:dd:ee:01 192.168.66.20 phone 01:aa:bb:cc:dd:ee:01\n\
             {} aa:bb:cc:dd:ee:02 192.168.66.21 * *\n\
             {} aa:bb:cc:dd:ee:03 192.168.66.22 expired *\n\
             invalid line here\n\
             {} aa:bb:cc:dd:ee:04 8.8.8.8 dns *\n",
            now + 3600,
            now + 7200,
            now - 10,
            now + 1800
        );
        let clients = parse_lease_text(&content, now);
        assert_eq!(clients.len(), 3);
        assert_eq!(clients[0].ip, "192.168.66.20");
        assert_eq!(clients[0].hostname.as_deref(), Some("phone"));
        assert_eq!(clients[0].source, "lease");
        assert_eq!(clients[0].lease_remaining_seconds, Some(3600));
        assert!(clients[0].lease_expires_at.is_some());
        assert_eq!(clients[1].hostname, None);
        assert_eq!(clients[2].ip, "8.8.8.8");
    }

    #[test]
    fn parses_arp_table_and_filters_non_lan_entries() {
        let content = "\
IP address       HW type     Flags       HW address            Mask     Device
192.168.66.2     0x1         0x2         02:c9:56:99:bd:e0     *        usb0
192.168.66.3     0x1         0x0         00:00:00:00:00:00     *        usb0
10.236.28.1      0x1         0x2         aa:bb:cc:dd:ee:99     *        sipa_eth0
192.168.66.4     0x1         0x2         12:34:56:78:9a:bc     *        wlan0
8.8.8.8          0x1         0x2         12:34:56:78:9a:bd     *        usb0
";
        let clients = parse_arp_text(content);
        assert_eq!(clients.len(), 2);
        assert_eq!(clients[0].ip, "192.168.66.2");
        assert_eq!(clients[0].mac, "02:c9:56:99:bd:e0");
        assert_eq!(clients[0].interface.as_deref(), Some("usb0"));
        assert_eq!(clients[0].source, "arp");
        assert_eq!(clients[1].ip, "192.168.66.4");
        assert_eq!(clients[1].interface.as_deref(), Some("wlan0"));
    }

    #[test]
    fn merges_lease_and_arp_clients_with_lease_priority() {
        let lease = DhcpClient {
            ip: "192.168.66.20".to_string(),
            mac: "aa:bb:cc:dd:ee:01".to_string(),
            hostname: Some("phone".to_string()),
            interface: None,
            source: "lease".to_string(),
            lease_expires_at: Some("2026-12-18T10:00:00Z".to_string()),
            lease_remaining_seconds: Some(3600),
        };
        let arp_same = DhcpClient {
            ip: "192.168.66.20".to_string(),
            mac: "aa:bb:cc:dd:ee:01".to_string(),
            hostname: None,
            interface: Some("usb0".to_string()),
            source: "arp".to_string(),
            lease_expires_at: None,
            lease_remaining_seconds: None,
        };
        let arp_extra = DhcpClient {
            ip: "192.168.66.2".to_string(),
            mac: "02:c9:56:99:bd:e0".to_string(),
            hostname: None,
            interface: Some("usb0".to_string()),
            source: "arp".to_string(),
            lease_expires_at: None,
            lease_remaining_seconds: None,
        };
        let merged = merge_clients(vec![lease], vec![arp_same, arp_extra]);
        assert_eq!(merged.len(), 2);
        assert_eq!(merged[0].ip, "192.168.66.2");
        assert_eq!(merged[1].ip, "192.168.66.20");
        assert_eq!(merged[1].source, "lease");
        assert_eq!(merged[1].hostname.as_deref(), Some("phone"));
        assert_eq!(merged[1].interface.as_deref(), Some("usb0"));
    }
}
