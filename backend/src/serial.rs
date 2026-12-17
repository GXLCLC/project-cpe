/*
 * @Author: 1orz cloudorzi@gmail.com
 * @Date: 2025-12-07 07:33:11
 * @LastEditors: 1orz cloudorzi@gmail.com
 * @LastEditTime: 2025-12-13 12:46:14
 * @FilePath: /udx710-backend/backend/src/serial.rs
 * @Description: 
 * 
 * Copyright (c) 2025 by 1orz, All Rights Reserved. 
 */
//! DBus/AT Command Serialization Module
//!
//! This module provides a global lock to serialize all DBus and AT command operations
//! to prevent "org.ofono.Error.InProgress: Operation already in progress" errors.
//! A bounded-wait helper is also provided so a busy channel cannot block HTTP
//! handlers forever.

use std::future::Future;
use std::time::Duration;
use tokio::sync::{Mutex, MutexGuard};

/// Global mutex to serialize DBus/AT operations
static DBUS_LOCK: Mutex<()> = Mutex::const_new(());

/// Default timeout for a single AT command round trip
pub const AT_COMMAND_TIMEOUT: Duration = Duration::from_secs(10);

/// Default bounded wait when acquiring the global serial lock
pub const SERIAL_LOCK_TIMEOUT: Duration = Duration::from_secs(6);

/// Execute a future while holding the global DBus lock
///
/// This ensures that only one DBus/AT operation can be in progress at a time,
/// preventing "Operation already in progress" errors from ofono.
///
/// # Example
/// ```rust
/// let result = with_serial(async {
///     send_at_command(&conn, "AT+CGSN").await
/// }).await;
/// ```
pub async fn with_serial<T, F>(f: F) -> T
where
    F: Future<Output = T>,
{
    let _guard = DBUS_LOCK.lock().await;
    f.await
}

/// Acquire the global DBus/AT lock with a bounded wait.
///
/// Returns `None` when the channel has been busy longer than `timeout`.
/// The caller should turn that into a retryable error instead of queuing up
/// more work behind a stuck command.
pub async fn lock_serial_timeout(timeout: Duration) -> Option<MutexGuard<'static, ()>> {
    match tokio::time::timeout(timeout, DBUS_LOCK.lock()).await {
        Ok(guard) => Some(guard),
        Err(_) => None,
    }
}
