// Prevents additional console window on Windows in release build
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "windows")]
mod pc_control;
#[cfg(target_os = "windows")]
mod youtube;

use serde::{Deserialize, Serialize};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use sysinfo::{CpuRefreshKind, MemoryRefreshKind, RefreshKind, System};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
extern "system" {
    fn keybd_event(b_vk: u8, b_scan: u8, dw_flags: u32, dw_extra_info: usize);
    fn LockWorkStation() -> i32;
    fn MessageBoxW(hwnd: usize, text: *const u16, title: *const u16, kind: u32) -> i32;
}

#[cfg(target_os = "windows")]
#[link(name = "shell32")]
extern "system" {
    fn ShellExecuteW(
        hwnd: isize, operation: *const u16, file: *const u16, parameters: *const u16,
        directory: *const u16, show_command: i32,
    ) -> isize;
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct GpuMetrics {
    gpu_percent: f32,
    vram_used_gb: f32,
    vram_total_gb: f32,
    vram_percent: f32,
    gpu_temp_celsius: f32,
}

impl Default for GpuMetrics {
    fn default() -> Self {
        Self {
            gpu_percent: 0.0,
            vram_used_gb: 0.0,
            vram_total_gb: 0.0,
            vram_percent: 0.0,
            gpu_temp_celsius: 0.0,
        }
    }
}

fn fetch_nvidia_gpu_metrics() -> GpuMetrics {
    let mut cmd = std::process::Command::new("nvidia-smi");
    cmd.args(&[
        "--query-gpu=name,temperature.gpu,utilization.gpu,memory.used,memory.total",
        "--format=csv,noheader,nounits",
    ]);

    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW

    let output = match cmd.output() {
        Ok(o) if o.status.success() => o,
        _ => return GpuMetrics::default(),
    };

    let stdout = String::from_utf8_lossy(&output.stdout);
    let line = match stdout.lines().next() {
        Some(l) => l.trim(),
        None => return GpuMetrics::default(),
    };

    let parts: Vec<&str> = line.split(',').map(|s| s.trim()).collect();
    if parts.len() < 5 {
        return GpuMetrics::default();
    }

    let gpu_temp_celsius = parts[1].parse::<f32>().unwrap_or(0.0);
    let gpu_percent = parts[2].parse::<f32>().unwrap_or(0.0).clamp(0.0, 100.0);
    let vram_used_mb = parts[3].parse::<f32>().unwrap_or(0.0);
    let vram_total_mb = parts[4].parse::<f32>().unwrap_or(0.0);

    let vram_used_gb = vram_used_mb / 1024.0;
    let vram_total_gb = vram_total_mb / 1024.0;

    let vram_percent = if vram_total_mb > 0.0 {
        ((vram_used_mb / vram_total_mb) * 100.0).clamp(0.0, 100.0)
    } else {
        0.0
    };

    GpuMetrics {
        gpu_percent,
        vram_used_gb,
        vram_total_gb,
        vram_percent,
        gpu_temp_celsius,
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct SystemMetrics {
    cpu_percent: f32,
    memory_percent: f32,
    used_ram_gb: f32,
    total_ram_gb: f32,
    uptime_str: String,
    gpu_percent: f32,
    vram_used_gb: f32,
    vram_total_gb: f32,
    vram_percent: f32,
    gpu_temp_celsius: f32,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct InstalledApp {
    name: String,
    version: Option<String>,
    publisher: Option<String>,
    exe_path: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct ActionResult {
    success: bool,
    message: String,
    result: Option<serde_json::Value>,
}

struct AppState {
    sys: Mutex<System>,
}

#[tauri::command]
fn get_setup_gpu_memory() -> Option<f64> {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Graphics::Dxgi::{
            CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_DESC1, DXGI_ADAPTER_FLAG_SOFTWARE,
        };
        let factory = unsafe { CreateDXGIFactory1::<IDXGIFactory1>() }.ok()?;
        let mut largest = 0;
        for index in 0..32 {
            let Ok(adapter) = (unsafe { factory.EnumAdapters1(index) }) else { break };
            let mut description = DXGI_ADAPTER_DESC1::default();
            if unsafe { adapter.GetDesc1(&mut description) }.is_ok()
                && description.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 == 0
            {
                largest = largest.max(description.DedicatedVideoMemory);
            }
        }
        return (largest > 0).then_some(largest as f64 / 1024_f64.powi(3));
    }
    #[cfg(not(target_os = "windows"))]
    None
}

#[tauri::command]
fn get_system_metrics(state: tauri::State<AppState>) -> Result<SystemMetrics, String> {
    let mut sys = state.sys.lock().map_err(|e| e.to_string())?;

    sys.refresh_cpu();
    sys.refresh_memory();

    let cpu_percent = sys.global_cpu_info().cpu_usage();
    let total_ram_bytes = sys.total_memory();
    let used_ram_bytes = sys.used_memory();

    let total_ram_gb = (total_ram_bytes as f32) / (1024.0 * 1024.0 * 1024.0);
    let used_ram_gb = (used_ram_bytes as f32) / (1024.0 * 1024.0 * 1024.0);

    let memory_percent = if total_ram_gb > 0.0 {
        (used_ram_gb / total_ram_gb) * 100.0
    } else {
        0.0
    };

    let uptime_secs = System::uptime();
    let days = uptime_secs / 86400;
    let hours = (uptime_secs % 86400) / 3600;
    let mins = (uptime_secs % 3600) / 60;
    let uptime_str = if days > 0 {
        format!("{}d {}h {}m", days, hours, mins)
    } else if hours > 0 {
        format!("{}h {}m", hours, mins)
    } else {
        format!("{}m", mins)
    };

    let gpu_metrics = fetch_nvidia_gpu_metrics();

    Ok(SystemMetrics {
        cpu_percent,
        memory_percent,
        used_ram_gb,
        total_ram_gb,
        uptime_str,
        gpu_percent: gpu_metrics.gpu_percent,
        vram_used_gb: gpu_metrics.vram_used_gb,
        vram_total_gb: gpu_metrics.vram_total_gb,
        vram_percent: gpu_metrics.vram_percent,
        gpu_temp_celsius: gpu_metrics.gpu_temp_celsius,
    })
}

#[tauri::command]
fn scan_installed_apps() -> Result<Vec<InstalledApp>, String> {
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::*;
        use winreg::RegKey;

        let mut apps = Vec::new();
        let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);

        let paths = [
            "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
            "SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
        ];

        for &path_str in &paths {
            if let Ok(key) = hklm.open_subkey(path_str) {
                for name in key.enum_keys().filter_map(|x| x.ok()) {
                    if let Ok(app_key) = key.open_subkey(&name) {
                        let display_name: Result<String, _> = app_key.get_value("DisplayName");
                        if let Ok(name) = display_name {
                            if !name.trim().is_empty() {
                                let version: Option<String> = app_key.get_value("DisplayVersion").ok();
                                let publisher: Option<String> = app_key.get_value("Publisher").ok();
                                let exe_path: Option<String> = app_key.get_value("DisplayIcon").ok();

                                apps.push(InstalledApp {
                                    name,
                                    version,
                                    publisher,
                                    exe_path,
                                });
                            }
                        }
                    }
                }
            }
        }

        if let Ok(key) = hkcu.open_subkey("SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall") {
            for name in key.enum_keys().filter_map(|x| x.ok()) {
                if let Ok(app_key) = key.open_subkey(&name) {
                    let display_name: Result<String, _> = app_key.get_value("DisplayName");
                    if let Ok(name) = display_name {
                        if !name.trim().is_empty() {
                            let version: Option<String> = app_key.get_value("DisplayVersion").ok();
                            let publisher: Option<String> = app_key.get_value("Publisher").ok();
                            let exe_path: Option<String> = app_key.get_value("DisplayIcon").ok();

                            apps.push(InstalledApp {
                                name,
                                version,
                                publisher,
                                exe_path,
                            });
                        }
                    }
                }
            }
        }

        apps.sort_by(|a, b| a.name.cmp(&b.name));
        apps.dedup_by(|a, b| a.name.eq_ignore_ascii_case(&b.name));

        Ok(apps)
    }

    #[cfg(not(target_os = "windows"))]
    Ok(Vec::new())
}

/// Provides the genuine desktop bootstrap token to the Tauri webview via secure IPC
#[tauri::command]
fn get_desktop_bootstrap_token() -> Result<String, String> {
    if let Ok(env_tok) = std::env::var("SUSI_BOOTSTRAP_SECRET") {
        if !env_tok.is_empty() {
            return Ok(env_tok);
        }
    }

    if let Ok(directory) = desktop_data_dir() {
        if let Ok(token) = std::fs::read_to_string(directory.join("desktop_bootstrap.token")) {
            let token = token.trim();
            if token.len() == 64 && token.bytes().all(|value| value.is_ascii_hexdigit()) {
                return Ok(token.to_string());
            }
        }
    }

    Err("Desktop bootstrap token not found in protected storage".to_string())
}

/// Windows Credential Manager: Secure Storage (Accepts both user and key for complete resilience)
#[tauri::command]
fn save_credential_secure(
    service: String,
    user: Option<String>,
    key: Option<String>,
    secret: String,
) -> Result<bool, String> {
    let target_user = user
        .or(key)
        .ok_or_else(|| "Missing required 'user' or 'key' parameter".to_string())?;
    let entry = keyring::Entry::new(&service, &target_user).map_err(|e| e.to_string())?;
    entry.set_password(&secret).map_err(|e| e.to_string())?;
    Ok(true)
}

/// Windows Credential Manager: Secure Retrieval
#[tauri::command]
fn get_credential_secure(
    service: String,
    user: Option<String>,
    key: Option<String>,
) -> Result<Option<String>, String> {
    let target_user = user
        .or(key)
        .ok_or_else(|| "Missing required 'user' or 'key' parameter".to_string())?;
    let entry = keyring::Entry::new(&service, &target_user).map_err(|e| e.to_string())?;
    match entry.get_password() {
        Ok(p) => Ok(Some(p)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Windows Credential Manager: Secure Deletion
#[tauri::command]
fn delete_credential_secure(
    service: String,
    user: Option<String>,
    key: Option<String>,
) -> Result<bool, String> {
    let target_user = user
        .or(key)
        .ok_or_else(|| "Missing required 'user' or 'key' parameter".to_string())?;
    let entry = keyring::Entry::new(&service, &target_user).map_err(|e| e.to_string())?;
    match entry.delete_password() {
        Ok(_) => Ok(true),
        Err(keyring::Error::NoEntry) => Ok(false),
        Err(e) => Err(e.to_string()),
    }
}

/// Executes a verified native PC action with ZERO shell script dependencies
#[tauri::command]
fn execute_pc_action(
    action_type: String,
    target: Option<String>,
    payload: Option<serde_json::Value>,
) -> Result<ActionResult, String> {
    let act = action_type.to_uppercase();
    let pl = payload.unwrap_or(serde_json::json!({}));

    if cfg!(feature = "custom-protocol") {
        let group = match act.as_str() {
            "OPEN_APP" | "CLOSE_APP" | "OPEN_URL" => "apps",
            "VOLUME_CONTROL" | "MEDIA_CONTROL" => "media",
            "CLIPBOARD_ACTION" => "clipboard",
            "WINDOW_CONTROL" => "screen",
            "LOCK" => "screen",
            "POWER_CONTROL" if pl.get("action").and_then(|value| value.as_str()) == Some("lock") => "screen",
            _ => return Err("This action is unavailable under the current desktop permissions.".into()),
        };
        let file = desktop_data_dir()?.join("desktop-permissions.json");
        let permissions = std::fs::read_to_string(file)
            .ok()
            .and_then(|contents| serde_json::from_str::<serde_json::Value>(&contents).ok());
        let allowed = permissions.as_ref().is_some_and(|settings| {
            settings["enabled"].as_bool() == Some(true) && settings[group].as_bool() == Some(true)
        });
        if !allowed {
            return Err("Enable this PC control category in Desktop Setup.".into());
        }
    }


    match act.as_str() {
        "OPEN_APP" => {
            let app = target
                .or_else(|| pl.get("appName").and_then(|v| v.as_str()).map(String::from))
                .or_else(|| pl.get("target").and_then(|v| v.as_str()).map(String::from))
                .unwrap_or_else(|| "chrome".to_string());

            #[cfg(target_os = "windows")]
            {
                let app_lower = app.to_lowercase();
                let binary: &str = match app_lower.as_str() {
                    "chrome" | "google chrome" => "chrome.exe",
                    "notepad" => "notepad.exe",
                    "calc" | "calculator" => "calc.exe",
                    "code" | "vscode" | "vs code" => "Code.exe",
                    "paint" | "mspaint" => "mspaint.exe",
                    "edge" => "msedge.exe",
                    "settings" => "ms-settings:",
                    "spotify" => "spotify:",
                    "discord" => "discord:",
                    _ => &app,
                };
                if cfg!(feature = "custom-protocol") && !matches!(binary,
                    "chrome.exe" | "notepad.exe" | "calc.exe" | "Code.exe" | "mspaint.exe" |
                    "msedge.exe" | "ms-settings:" | "spotify:" | "discord:") {
                    return Err("Use a supported app name from the Live Console.".into());
                }

                let is_protocol = binary.contains(':') && !binary.contains('\\');
                let child = if is_protocol {
                    // Protocol associations launch via native explorer.exe directly (zero cmd.exe)
                    let mut cmd = std::process::Command::new("explorer.exe");
                    cmd.arg(binary);
                    cmd.spawn().map_err(|e| e.to_string())?
                } else {
                    // Executables spawn directly via native OS CreateProcessW
                    let mut cmd = std::process::Command::new(binary);
                    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
                    cmd.spawn().map_err(|e| e.to_string())?
                };

                let pid = child.id();

                Ok(ActionResult {
                    success: true,
                    message: format!("Successfully launched \"{}\" natively.", app),
                    result: Some(serde_json::json!({ "appName": app, "binary": binary, "pid": pid })),
                })
            }
            #[cfg(not(target_os = "windows"))]
            Ok(ActionResult {
                success: false,
                message: "Unsupported on this OS".to_string(),
                result: None,
            })
        }
        "CLOSE_APP" => {
            let app = target
                .or_else(|| pl.get("appName").and_then(|v| v.as_str()).map(String::from))
                .or_else(|| pl.get("target").and_then(|v| v.as_str()).map(String::from))
                .unwrap_or_default();

            if app.is_empty() {
                return Ok(ActionResult {
                    success: false,
                    message: "appName is required to close application".to_string(),
                    result: None,
                });
            }

            let proc_name = if !app.ends_with(".exe") {
                format!("{}.exe", app)
            } else {
                app.clone()
            };

            // Block critical system processes from being terminated
            let critical = [
                "csrss.exe", "lsass.exe", "explorer.exe", "services.exe",
                "smss.exe", "wininit.exe", "taskmgr.exe", "svchost.exe",
            ];
            if critical.iter().any(|c| c.eq_ignore_ascii_case(&proc_name)) {
                return Ok(ActionResult {
                    success: false,
                    message: format!("Terminating critical process \"{}\" is blocked.", proc_name),
                    result: None,
                });
            }

            #[cfg(target_os = "windows")]
            {
                // Native Win32 Process Termination (Zero taskkill.exe)
                let mut sys = System::new_all();
                sys.refresh_processes();

                let mut terminated_count = 0;
                for (_pid, process) in sys.processes() {
                    if process.name().eq_ignore_ascii_case(&proc_name) {
                        if process.kill() {
                            terminated_count += 1;
                        }
                    }
                }

                if terminated_count > 0 {
                    Ok(ActionResult {
                        success: true,
                        message: format!("Closed application process \"{}\" ({} instance(s) terminated) via native Win32 API.", proc_name, terminated_count),
                        result: Some(serde_json::json!({ "process": proc_name, "terminatedCount": terminated_count })),
                    })
                } else {
                    Ok(ActionResult {
                        success: false,
                        message: format!("Process \"{}\" not found or already closed.", proc_name),
                        result: None,
                    })
                }
            }
            #[cfg(not(target_os = "windows"))]
            Ok(ActionResult {
                success: false,
                message: "Unsupported on this OS".to_string(),
                result: None,
            })
        }
        "CLIPBOARD_ACTION" => {
            let action = pl.get("action").and_then(|v| v.as_str()).unwrap_or("read").to_lowercase();
            // Native Win32 Clipboard via arboard crate (Zero PowerShell)
            match arboard::Clipboard::new() {
                Ok(mut clipboard) => {
                    if action == "write" {
                        let text = pl.get("text").and_then(|v| v.as_str()).unwrap_or_default();
                        clipboard.set_text(text).map_err(|e| e.to_string())?;
                        Ok(ActionResult {
                            success: true,
                            message: "Text safely copied to Windows clipboard natively via Win32 API.".to_string(),
                            result: Some(serde_json::json!({ "copied": true })),
                        })
                    } else {
                        let content = clipboard.get_text().unwrap_or_default();
                        Ok(ActionResult {
                            success: true,
                            message: format!("Clipboard content retrieved natively ({} chars).", content.len()),
                            result: Some(serde_json::json!({ "content": content })),
                        })
                    }
                }
                Err(e) => Ok(ActionResult {
                    success: false,
                    message: format!("Failed to access native clipboard: {}", e),
                    result: None,
                }),
            }
        }
        "OPEN_URL" => {
            let url = pl.get("url").and_then(|v| v.as_str()).unwrap_or_default();
            if !url.starts_with("http://") && !url.starts_with("https://") {
                return Ok(ActionResult {
                    success: false,
                    message: "Only http and https URLs are allowed.".to_string(),
                    result: None,
                });
            }

            #[cfg(target_os = "windows")]
            {
                // Native URL launcher via explorer.exe (Zero cmd.exe)
                let mut cmd = std::process::Command::new("explorer.exe");
                cmd.arg(url);
                cmd.spawn().map_err(|e| e.to_string())?;

                Ok(ActionResult {
                    success: true,
                    message: format!("Opened URL \"{}\" natively.", url),
                    result: Some(serde_json::json!({ "url": url })),
                })
            }
            #[cfg(not(target_os = "windows"))]
            Ok(ActionResult {
                success: false,
                message: "Unsupported on this OS".to_string(),
                result: None,
            })
        }
        "VOLUME_CONTROL" => {
            let action = pl.get("action").and_then(|v| v.as_str()).unwrap_or("mute").to_lowercase();
            #[cfg(target_os = "windows")]
            {
                // Native Win32 Multimedia Keybd Event Emulation (Zero PowerShell)
                unsafe {
                    match action.as_str() {
                        "up" | "increase" => {
                            for _ in 0..4 {
                                keybd_event(0xAF, 0, 0, 0); // VK_VOLUME_UP down
                                keybd_event(0xAF, 0, 2, 0); // VK_VOLUME_UP up
                            }
                        }
                        "down" | "decrease" => {
                            for _ in 0..4 {
                                keybd_event(0xAE, 0, 0, 0); // VK_VOLUME_DOWN down
                                keybd_event(0xAE, 0, 2, 0); // VK_VOLUME_DOWN up
                            }
                        }
                        _ => {
                            keybd_event(0xAD, 0, 0, 0); // VK_VOLUME_MUTE down
                            keybd_event(0xAD, 0, 2, 0); // VK_VOLUME_MUTE up
                        }
                    }
                }

                Ok(ActionResult {
                    success: true,
                    message: format!("Volume action \"{}\" executed natively via Win32 keybd_event.", action),
                    result: Some(serde_json::json!({ "action": action })),
                })
            }
            #[cfg(not(target_os = "windows"))]
            Ok(ActionResult {
                success: false,
                message: "Unsupported on this OS".to_string(),
                result: None,
            })
        }
        "MEDIA_CONTROL" => {
            let action = pl.get("action").and_then(|v| v.as_str()).unwrap_or("play_pause").to_lowercase();
            #[cfg(target_os = "windows")]
            {
                // Native Win32 Media Keybd Event Emulation (Zero PowerShell)
                let vk: u8 = if action.contains("next") {
                    0xB0 // VK_MEDIA_NEXT_TRACK
                } else if action.contains("prev") {
                    0xB1 // VK_MEDIA_PREV_TRACK
                } else {
                    0xB3 // VK_MEDIA_PLAY_PAUSE
                };

                unsafe {
                    keybd_event(vk, 0, 0, 0);
                    keybd_event(vk, 0, 2, 0);
                }

                Ok(ActionResult {
                    success: true,
                    message: format!("Media control \"{}\" executed natively via Win32 keybd_event.", action),
                    result: Some(serde_json::json!({ "action": action })),
                })
            }
            #[cfg(not(target_os = "windows"))]
            Ok(ActionResult {
                success: false,
                message: "Unsupported on this OS".to_string(),
                result: None,
            })
        }
        "WINDOW_CONTROL" => {
            let action = pl.get("action").and_then(|v| v.as_str()).unwrap_or("show_desktop").to_lowercase();
            #[cfg(target_os = "windows")]
            {
                // Native Win32 Desktop Toggle (Win + D) Emulation (Zero PowerShell)
                unsafe {
                    keybd_event(0x5B, 0, 0, 0); // VK_LWIN down
                    keybd_event(0x44, 0, 0, 0); // 'D' down
                    keybd_event(0x44, 0, 2, 0); // 'D' up
                    keybd_event(0x5B, 0, 2, 0); // VK_LWIN up
                }

                Ok(ActionResult {
                    success: true,
                    message: format!("Window control \"{}\" executed natively via Win32 shortcut.", action),
                    result: Some(serde_json::json!({ "action": action })),
                })
            }
            #[cfg(not(target_os = "windows"))]
            Ok(ActionResult {
                success: false,
                message: "Unsupported on this OS".to_string(),
                result: None,
            })
        }
        "LOCK" | "POWER_CONTROL" => {
            let pwr = pl.get("action").and_then(|v| v.as_str()).unwrap_or("lock").to_lowercase();
            #[cfg(target_os = "windows")]
            {
                if pwr == "lock" || act == "LOCK" {
                    // Native Win32 LockWorkStation API (Zero rundll32.exe)
                    unsafe {
                        LockWorkStation();
                    }
                } else {
                    return Ok(ActionResult {
                        success: false,
                        message: format!("Power action \"{}\" is not natively supported for safety.", pwr),
                        result: None,
                    });
                }

                Ok(ActionResult {
                    success: true,
                    message: format!("Power action \"{}\" executed natively via Win32 API.", pwr),
                    result: Some(serde_json::json!({ "action": pwr })),
                })
            }
            #[cfg(not(target_os = "windows"))]
            Ok(ActionResult {
                success: false,
                message: "Unsupported on this OS".to_string(),
                result: None,
            })
        }
        "OPEN_SPECIAL_FOLDER" => {
            let folder = pl.get("folder").and_then(|v| v.as_str()).unwrap_or("downloads").to_lowercase();
            #[cfg(target_os = "windows")]
            {
                let target_shell = match folder.as_str() {
                    "desktop" => "shell:Desktop",
                    "documents" | "doc" => "shell:Personal",
                    "pictures" => "shell:My Pictures",
                    "recycle" | "recycle_bin" => "shell:RecycleBinFolder",
                    _ => "shell:Downloads",
                };

                let mut cmd = std::process::Command::new("explorer.exe");
                cmd.arg(target_shell);
                cmd.spawn().map_err(|e| e.to_string())?;

                Ok(ActionResult {
                    success: true,
                    message: format!("Opened special folder \"{}\" natively.", folder),
                    result: Some(serde_json::json!({ "folder": folder })),
                })
            }
            #[cfg(not(target_os = "windows"))]
            Ok(ActionResult {
                success: false,
                message: "Unsupported on this OS".to_string(),
                result: None,
            })
        }
        _ => Ok(ActionResult {
            success: false,
            message: format!("Action \"{}\" is not natively supported.", action_type),
            result: None,
        }),
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct WorkspaceCheckResult {
    success: bool,
    action: String,
    exit_code: Option<i32>,
    timed_out: bool,
    duration_ms: u128,
    stdout: String,
    stderr: String,
}

/// Runs only fixed project validation commands. No shell, arbitrary executable, or user-supplied arguments.
#[tauri::command]
fn run_workspace_check(workspace_root: String, action: String, user_confirmed: bool) -> Result<WorkspaceCheckResult, String> {
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    if !user_confirmed {
        return Err("Explicit user confirmation is required before running workspace checks.".to_string());
    }
    if workspace_root.trim().is_empty() {
        return Err("Workspace root is required.".to_string());
    }

    let root = std::fs::canonicalize(&workspace_root)
        .map_err(|e| format!("Workspace root cannot be resolved: {}", e))?;
    if !root.is_dir() {
        return Err("Workspace root must be an existing directory.".to_string());
    }

    let root_text = root.to_string_lossy().to_lowercase();
    if root.parent().is_none()
        || std::env::var("WINDIR").ok().map(|p| root_text.starts_with(&p.to_lowercase())).unwrap_or(false)
        || std::env::var("ProgramFiles").ok().map(|p| root_text.starts_with(&p.to_lowercase())).unwrap_or(false)
        || std::env::var("ProgramFiles(x86)").ok().map(|p| root_text.starts_with(&p.to_lowercase())).unwrap_or(false)
    {
        return Err("System and application installation directories are not valid workspaces.".to_string());
    }

    let normalized_action = action.trim().to_lowercase();
    let mut command = match normalized_action.as_str() {
        "build" => {
            if !root.join("package.json").is_file() { return Err("package.json was not found in the workspace.".to_string()); }
            let script = root.join("node_modules").join("next").join("dist").join("bin").join("next");
            if !script.is_file() { return Err("Local Next.js CLI was not found; install project dependencies first.".to_string()); }
            let mut cmd = Command::new("node");
            cmd.arg(script).arg("build");
            cmd
        }
        "test" => {
            if !root.join("package.json").is_file() { return Err("package.json was not found in the workspace.".to_string()); }
            let script = root.join("node_modules").join("vitest").join("vitest.mjs");
            if !script.is_file() { return Err("Local Vitest runner was not found; install project dependencies first.".to_string()); }
            let mut cmd = Command::new("node");
            cmd.arg(script).arg("run");
            cmd
        }
        "lint" => {
            if !root.join("package.json").is_file() { return Err("package.json was not found in the workspace.".to_string()); }
            let script = root.join("node_modules").join("eslint").join("bin").join("eslint.js");
            if !script.is_file() { return Err("Local ESLint runner was not found; install project dependencies first.".to_string()); }
            let mut cmd = Command::new("node");
            cmd.arg(script);
            cmd
        }
        "typecheck" => {
            if !root.join("package.json").is_file() { return Err("package.json was not found in the workspace.".to_string()); }
            let script = root.join("node_modules").join("typescript").join("bin").join("tsc");
            if !script.is_file() { return Err("Local TypeScript compiler was not found; install project dependencies first.".to_string()); }
            let mut cmd = Command::new("node");
            cmd.arg(script).arg("--noEmit");
            cmd
        }
        "cargo_check" => {
            let manifest = if root.join("Cargo.toml").is_file() {
                root.join("Cargo.toml")
            } else if root.join("src-tauri").join("Cargo.toml").is_file() {
                root.join("src-tauri").join("Cargo.toml")
            } else {
                return Err("Cargo.toml was not found in the workspace or src-tauri.".to_string());
            };
            let mut cmd = Command::new("cargo");
            cmd.arg("check").arg("--manifest-path").arg(manifest);
            cmd
        }
        _ => return Err("Unsupported check. Allowed actions: build, test, lint, typecheck, cargo_check.".to_string()),
    };

    command.current_dir(&root).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(target_os = "windows")]
    command.creation_flags(0x08000000); // CREATE_NO_WINDOW

    let started = Instant::now();
    let mut child = command.spawn().map_err(|e| format!("Could not start approved workspace check: {}", e))?;
    let timeout = Duration::from_secs(600);
    let mut timed_out = false;
    loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(_) => break,
            None if started.elapsed() >= timeout => {
                timed_out = true;
                let _ = child.kill();
                break;
            }
            None => std::thread::sleep(Duration::from_millis(100)),
        }
    }

    let output = child.wait_with_output().map_err(|e| format!("Could not collect workspace check output: {}", e))?;
    let success = !timed_out && output.status.success();
    Ok(WorkspaceCheckResult {
        success,
        action: normalized_action,
        exit_code: output.status.code(),
        timed_out,
        duration_ms: started.elapsed().as_millis(),
        stdout: String::from_utf8_lossy(&output.stdout).chars().take(30000).collect(),
        stderr: String::from_utf8_lossy(&output.stderr).chars().take(30000).collect(),
    })
}

// =============================================================================
// NEXT.JS STANDALONE BACKEND SUPERVISOR
// Ensures that when SUSI AI is launched as a standalone desktop binary,
// the Next.js backend server is automatically located, started on port 3000,
// and gracefully terminated when the desktop window is closed.
// =============================================================================

fn is_port_listening(port: u16) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    TcpStream::connect_timeout(&addr, Duration::from_millis(300)).is_ok()
}

#[cfg(target_os = "windows")]
fn local_ollama_app() -> Option<PathBuf> {
    let app = PathBuf::from(std::env::var_os("LOCALAPPDATA")?)
        .join("Programs").join("Ollama").join("ollama app.exe");
    app.is_file().then_some(app)
}

#[tauri::command]
async fn start_setup_ollama() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let app = local_ollama_app().ok_or("Open your installed Ollama app from the Windows Start menu.")?;
        Command::new(app).creation_flags(0x08000000).spawn()
            .map(|_| ()).map_err(|_| "Windows couldn't start Ollama.".into())
    }
    #[cfg(not(target_os = "windows"))]
    Err("Ollama setup is available in the Windows app.".into())
}

#[tauri::command]
fn open_setup_ollama_download() -> Result<(), String> {
    open_default_browser("https://ollama.com/download/windows")
}

const DESKTOP_PORT: u16 = 32149;

#[tauri::command]
fn focus_auth_window(window: tauri::Window) {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

#[tauri::command]
fn open_auth_in_browser(page: &str, flow: Option<String>) -> Result<(), String> {
    let path = match page {
        "signup" => "signup".to_owned(),
        "recovery" => "forgot-password".to_owned(),
        "google" => {
            let id = flow.filter(|id| id.len() == 64 && id.bytes().all(|ch| ch.is_ascii_hexdigit()))
                .ok_or("Google sign-in could not be opened.")?;
            format!("auth/desktop-google/start?flow={id}")
        },
        _ => return Err("Unknown account page.".into()),
    };
    let port = if cfg!(feature = "custom-protocol") { DESKTOP_PORT } else { 3000 };
    let host = if cfg!(feature = "custom-protocol") { "127.0.0.1" } else { "localhost" };
    open_default_browser(&format!("http://{host}:{port}/{path}"))
}

fn open_default_browser(url: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let operation: Vec<u16> = "open".encode_utf16().chain([0]).collect();
        let url: Vec<u16> = url.encode_utf16().chain([0]).collect();
        let result = unsafe {
            ShellExecuteW(0, operation.as_ptr(), url.as_ptr(), std::ptr::null(), std::ptr::null(), 1)
        };
        if result > 32 {
            Ok(())
        } else {
            Err(format!("Windows could not open the default browser (code {result})."))
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = url;
        Err("Browser launch is only available in the Windows desktop app.".into())
    }
}

fn desktop_data_dir() -> Result<PathBuf, String> {
    if let Some(path) = std::env::var_os("SUSI_DESKTOP_DATA_DIR") {
        return Ok(PathBuf::from(path));
    }
    std::env::var_os("LOCALAPPDATA")
        .map(|value| PathBuf::from(value).join(".susi"))
        .ok_or_else(|| "Windows local app data directory is unavailable.".into())
}

#[derive(Default)]
struct ServerSupervisor {
    child: Mutex<Option<Child>>,
    whisper: Mutex<Option<Child>>,
}

impl ServerSupervisor {
    #[cfg(target_os = "windows")]
    fn start_whisper(&self, data_dir: &std::path::Path) -> Option<Child> {
        const PORT: u16 = 8080;
        let root = data_dir.join("whisper");
        let cpu = root.join("Release").join("whisper-server.exe");
        let cuda = root.join("cuda").join("Release").join("whisper-server.exe");
        if is_port_listening(PORT) {
            return None;
        }
        let log = std::fs::File::create(data_dir.join("whisper-startup.log")).ok()?;
        let threads = std::thread::available_parallelism()
            .map_or(4, |count| count.get().min(6))
            .to_string();
        let port = PORT.to_string();
        for (executable, name, accelerated) in [
            (&cuda, "ggml-large-v3-turbo-q5_0.bin", true),
            (&cuda, "ggml-small-q5_1.bin", true),
            (&cpu, "ggml-small-q5_1.bin", false),
            (&cpu, "ggml-base.bin", false),
        ] {
            let model = root.join(name);
            if !model.is_file() || !executable.is_file() {
                continue;
            }
            let mut command = Command::new(executable);
            command.arg("--model").arg(model)
                .args(["--host", "127.0.0.1", "--port", &port, "--threads", &threads]);
            if !accelerated {
                command.arg("--no-gpu");
            }
            let Ok(mut child) = command
                .current_dir(&root)
                .stdout(log.try_clone().ok()?)
                .stderr(log.try_clone().ok()?)
                .creation_flags(0x08000000)
                .spawn() else { continue };

            let deadline = Instant::now() + Duration::from_secs(if accelerated { 15 } else { 8 });
            while Instant::now() < deadline {
                if !matches!(child.try_wait(), Ok(None)) {
                    break;
                }
                if is_port_listening(PORT) {
                    return Some(child);
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            let _ = child.kill();
            let _ = child.wait();
        }
        None
    }

    fn start(&self, resource_dir: PathBuf) -> Result<(), Box<dyn std::error::Error>> {
        if is_port_listening(DESKTOP_PORT) {
            return Err(format!("Port {DESKTOP_PORT} is already in use. Close the other SUSI window and try again.").into());
        }

        let runtime = resource_dir.join("desktop-runtime");

        // Tauri can resolve resources to a Windows verbatim path. Node's entrypoint
        // resolution expects an ordinary drive path for the packaged local folder.
        #[cfg(target_os = "windows")]
        let runtime = runtime.to_str()
            .and_then(|value| value.strip_prefix(r"\\?\"))
            .filter(|value| value.as_bytes().get(1) == Some(&b':'))
            .map(PathBuf::from)
            .unwrap_or(runtime);
        let data_dir = desktop_data_dir()?;
        std::fs::create_dir_all(&data_dir)?;
        let public_config: std::collections::BTreeMap<String, String> =
            serde_json::from_slice(&std::fs::read(runtime.join("public-config.json"))?)?;
        let public_config = public_config.into_iter().filter(|(name, _)| matches!(
            name.as_str(), "NEXT_PUBLIC_SUPABASE_URL" | "NEXT_PUBLIC_SUPABASE_ANON_KEY" | "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"
        ));
        let bootstrap = load_or_create_desktop_bootstrap(&data_dir)?;
        let log = std::fs::File::create(data_dir.join("desktop-startup.log"))?;
        let mut command = Command::new(runtime.join("node.exe"));
        command.arg("server.js")
            .current_dir(&runtime)
            .envs(public_config)
            .env("SUSI_BOOTSTRAP_SECRET", bootstrap)
            .env("PORT", DESKTOP_PORT.to_string())
            .env("HOSTNAME", "127.0.0.1")
            .env("NODE_ENV", "production")
            .env("SUSI_MANAGED_DESKTOP", "1")
            .env("SUSI_DESKTOP_DATA_DIR", &data_dir)
            .stdout(log.try_clone()?)
            .stderr(log);
        #[cfg(target_os = "windows")]
        command.creation_flags(0x08000000);

        let mut child = command.spawn()?;
        let deadline = Instant::now() + Duration::from_secs(30);
        while Instant::now() < deadline {
            if let Some(status) = child.try_wait()? {
                return Err(format!("SUSI backend stopped ({status}). See desktop-startup.log in %LOCALAPPDATA%\\.susi.").into());
            }
            if is_port_listening(DESKTOP_PORT) {
                *self.child.lock().expect("backend lock poisoned") = Some(child);
                #[cfg(target_os = "windows")]
                {
                    *self.whisper.lock().expect("Whisper lock poisoned") = self.start_whisper(&data_dir);
                }
                return Ok(());
            }
            std::thread::sleep(Duration::from_millis(100));
        }

        let _ = child.kill();
        let _ = child.wait();
        Err("SUSI backend did not start. See desktop-startup.log in %LOCALAPPDATA%\\.susi.".into())
    }

    fn stop(&self) {
        if let Some(mut child) = self.child.lock().expect("backend lock poisoned").take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        if let Some(mut child) = self.whisper.lock().expect("Whisper lock poisoned").take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

#[cfg(target_os = "windows")]
fn load_or_create_desktop_bootstrap(data_dir: &std::path::Path) -> Result<String, Box<dyn std::error::Error>> {
    use windows::Win32::Security::Cryptography::{BCryptGenRandom, BCRYPT_ALG_HANDLE, BCRYPT_USE_SYSTEM_PREFERRED_RNG};
    let path = data_dir.join("desktop_bootstrap.token");
    if let Ok(value) = std::fs::read_to_string(&path) {
        let value = value.trim();
        if value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Ok(value.to_owned());
        }
    }
    let mut random = [0u8; 32];
    unsafe { BCryptGenRandom(BCRYPT_ALG_HANDLE::default(), &mut random, BCRYPT_USE_SYSTEM_PREFERRED_RNG).ok()? };
    let value: String = random.iter().map(|byte| format!("{byte:02x}")).collect();
    std::fs::write(path, &value)?;
    Ok(value)
}

fn main() {
    let sys = System::new_with_specifics(
        RefreshKind::new()
            .with_cpu(CpuRefreshKind::everything())
            .with_memory(MemoryRefreshKind::everything()),
    );

    let supervisor = std::sync::Arc::new(ServerSupervisor::default());
    let supervisor_setup = supervisor.clone();
    let supervisor_exit = supervisor.clone();

    tauri::Builder::default()
        .manage(AppState {
            sys: Mutex::new(sys),
        })
        .manage(pc_control::ConsoleCancellation::default())
        .setup(move |app| {
            if cfg!(feature = "custom-protocol") {
                let resource_dir = app.path_resolver().resource_dir().ok_or("SUSI runtime folder could not be located.")?;
                if let Err(error) = supervisor_setup.start(resource_dir) {
                    let title: Vec<u16> = "SUSI AI could not start".encode_utf16().chain([0]).collect();
                    let message: Vec<u16> = error.to_string().encode_utf16().chain([0]).collect();
                    #[cfg(target_os = "windows")]
                    unsafe { MessageBoxW(0, message.as_ptr(), title.as_ptr(), 0x10); }
                    return Err(error);
                }
            }
            tauri::WindowBuilder::new(app, "main", tauri::WindowUrl::App("index.html".into()))
                .title("SUSI AI Assistant")
                .inner_size(1280.0, 840.0)
                .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_system_metrics,
            get_setup_gpu_memory,
            scan_installed_apps,
            get_desktop_bootstrap_token,
            open_auth_in_browser,
            focus_auth_window,
            start_setup_ollama,
            open_setup_ollama_download,
            execute_pc_action,
            pc_control::run_console_pc_action,
            pc_control::cancel_console_pc_action,
            save_credential_secure,
            get_credential_secure,
            delete_credential_secure,
            run_workspace_check
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(move |_app_handle, event| {
            if let tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit = event {
                supervisor_exit.stop();
            }
        });
}
