use serde::Deserialize;
use std::collections::HashMap;
use std::io::Read;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::time::{Duration, Instant};
use windows::core::{ComInterface, BSTR, PCWSTR};
use windows::Foundation::{AsyncStatus, IAsyncOperation};
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSessionManager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus,
};
use windows::Win32::Foundation::{BOOL, HWND, LPARAM};
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::Media::Audio::*;
use windows::Win32::System::Com::*;
use windows::Win32::System::Variant::{VariantClear, VARIANT, VT_BSTR};
use windows::Win32::UI::Accessibility::*;
use windows::Win32::UI::Shell::{
    BHID_EnumItems, IEnumShellItems, IShellItem, SHCreateItemFromParsingName, ShellExecuteW, SIGDN,
    SIGDN_NORMALDISPLAY, SIGDN_PARENTRELATIVEPARSING,
};
use windows::Win32::UI::WindowsAndMessaging::*;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub(super) enum WindowOperation {
    Close,
    Minimize,
    Maximize,
    Show,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub(super) enum ConsoleAction {
    Launch {
        app: String,
    },
    OpenUrl {
        url: String,
        chrome: bool,
    },
    YoutubePlay {
        query: String,
    },
    Seek {
        seconds: i32,
    },
    OpenFolder {
        path: String,
    },
    ListWindows,
    Window {
        window: String,
        operation: WindowOperation,
    },
    InspectWindow {
        window: String,
    },
    Screenshot,
    Click {
        window: String,
        control: String,
    },
    Type {
        window: String,
        control: String,
        text: String,
    },
    Scroll {
        window: Option<String>,
        control: Option<String>,
        down: bool,
        repeat: Option<u8>,
        continuous: Option<bool>,
        #[serde(rename = "intervalMs")]
        interval_ms: Option<u64>,
    },
    ReadFile {
        path: String,
    },
    Media {
        operation: String,
    },
    Volume {
        operation: String,
    },
    ChromeVolume {
        operation: String,
        percent: Option<u8>,
    },
    Clipboard {
        operation: String,
    },
}

impl ConsoleAction {
    fn permissions(&self) -> &'static [&'static str] {
        match self {
            Self::Launch { .. } | Self::OpenUrl { .. } => &["apps"],
            Self::YoutubePlay { .. } => &["apps", "media"],
            Self::Seek { .. } => &["media"],
            Self::OpenFolder { .. } => &["fileAccess"],
            Self::Window {
                operation: WindowOperation::Close,
                ..
            } => &["apps"],
            Self::ListWindows
            | Self::Window { .. }
            | Self::InspectWindow { .. }
            | Self::Screenshot => &["screen"],
            Self::Click { .. } | Self::Type { .. } => &["input", "sensitive"],
            Self::Scroll { .. } => &["input"],
            Self::ReadFile { .. } => &["fileAccess"],
            Self::Media { .. } | Self::Volume { .. } | Self::ChromeVolume { .. } => &["media"],
            Self::Clipboard { .. } => &["clipboard"],
        }
    }
}

#[derive(Default)]
pub(super) struct ConsoleCancellation {
    requests: Mutex<HashMap<String, Arc<AtomicBool>>>,
    last_folder: Arc<Mutex<Option<String>>>,
}

#[tauri::command]
pub(super) fn cancel_console_pc_action(
    request_id: String,
    state: tauri::State<'_, ConsoleCancellation>,
) {
    if let Ok(requests) = state.requests.lock() {
        if let Some(request) = requests.get(&request_id) {
            request.store(true, Ordering::Release);
        }
    }
}

#[tauri::command]
pub(super) async fn run_console_pc_action(
    action: ConsoleAction,
    request_id: String,
    state: tauri::State<'_, ConsoleCancellation>,
) -> Result<String, String> {
    let cancelled = Arc::new(AtomicBool::new(false));
    {
        let mut requests = state
            .requests
            .lock()
            .map_err(|_| "Could not access active actions.")?;
        if !requests.is_empty() {
            return Err("Another PC action is still running.".into());
        }
        requests.insert(request_id.clone(), cancelled.clone());
    }
    let last_folder = state.last_folder.clone();
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        let check_cancel = || match cancelled.load(Ordering::Acquire) {
            true => Err("PC action cancelled."),
            false => Ok(()),
        };
        let dir = super::desktop_data_dir()?;
        let settings = read_permitted(&dir, action.permissions())?;
        check_cancel()?;
        match action {
            ConsoleAction::Launch { app } => {
                let executable = match app.to_ascii_lowercase().as_str() {
                    "chrome" | "google chrome" => Some("chrome.exe"),
                    "edge" | "microsoft edge" => Some("msedge.exe"),
                    "notepad" => Some("notepad.exe"),
                    "calculator" | "calc" => Some("calc.exe"),
                    "paint" | "mspaint" => Some("mspaint.exe"),
                    "file explorer" | "explorer" => Some("explorer.exe"),
                    "settings" => Some("ms-settings:"),
                    _ => None,
                };
                if let Some(executable) = executable {
                    launch_app(executable, None)?;
                    return Ok(format!("Windows accepted the launch request for {app}."));
                }
                let installed = installed_apps()?;
                let found = choose_app(&installed, &app)?;
                check_cancel()?;
                shell_open(&format!(r"shell:AppsFolder\{}", found.id), None)?;
                Ok(format!(
                    "Windows accepted the launch request for {}.",
                    found.name
                ))
            }
            ConsoleAction::Window { window, operation } => {
                change_window(&window, operation, check_cancel)
            }
            ConsoleAction::OpenUrl { url, chrome } => {
                let parsed =
                    tauri::Url::parse(&url).map_err(|_| "Enter a valid HTTP or HTTPS URL.")?;
                if !matches!(parsed.scheme(), "http" | "https")
                    || parsed.host_str().is_none()
                    || !parsed.username().is_empty()
                    || parsed.password().is_some()
                {
                    return Err(
                        "Only HTTP and HTTPS URLs without embedded credentials are allowed.".into(),
                    );
                }
                if chrome {
                    launch_app(
                        "chrome.exe",
                        Some(&format!("\"{}\"", parsed.as_str().replace('"', "%22"))),
                    )?;
                } else {
                    shell_open(parsed.as_str(), None)?;
                }
                Ok(format!(
                    "Windows accepted the browser request for {}.",
                    parsed.host_str().unwrap_or_default()
                ))
            }
            ConsoleAction::Screenshot => screenshot(&dir),
            ConsoleAction::YoutubePlay { query } => youtube_play(&query, check_cancel),
            ConsoleAction::Seek { seconds } => {
                bounded_media_action(cancelled.clone(), move |check_cancel| {
                    retry_media_start(check_cancel, || {
                        seek_chrome_media(seconds, &check_cancel).or_else(|reason| {
                            check_cancel()?;
                            if ![
                                "Start playback",
                                "This Chrome tab",
                                "Chrome did not report",
                                "Chrome refused",
                            ]
                            .into_iter()
                            .any(|prefix| reason.starts_with(prefix))
                            {
                                return Err(reason);
                            }
                            adjust_youtube_slider(
                                "Seek slider",
                                f64::from(seconds),
                                false,
                                &check_cancel,
                            )
                            .map_err(|_| reason)
                        })
                    })
                })
            }
            ConsoleAction::ChromeVolume { operation, percent } => {
                bounded_media_action(cancelled.clone(), move |check_cancel| {
                    if operation == "set" {
                        let percent = percent
                            .filter(|value| *value <= 100)
                            .ok_or("Choose a volume between 0 and 100%.")?;
                        retry_media_start(check_cancel, || {
                            adjust_youtube_slider("Volume", f64::from(percent), true, &check_cancel)
                                .or_else(|_| chrome_volume("set", Some(percent), check_cancel))
                        })
                    } else {
                        retry_media_start(check_cancel, || {
                            chrome_volume(&operation, None, check_cancel)
                        })
                    }
                })
            }
            ConsoleAction::OpenFolder { path } => {
                let folder = workspace_item(&settings, &path)?;
                if !folder.is_dir() {
                    return Err("Choose a folder inside the approved workspace.".into());
                }
                let ordinary = folder
                    .to_str()
                    .ok_or("The folder path could not be displayed.")?;
                // Explorer's shell verb expects an ordinary drive path.
                let network = ordinary
                    .strip_prefix(r"\\?\UNC\")
                    .map(|path| format!(r"\\{path}"));
                let ordinary = network
                    .as_deref()
                    .unwrap_or_else(|| ordinary.strip_prefix(r"\\?\").unwrap_or(ordinary));
                check_cancel()?;
                shell_open(ordinary, None)?;
                *last_folder
                    .lock()
                    .map_err(|_| "Could not remember the folder.")? = folder
                    .file_name()
                    .map(|name| name.to_string_lossy().into_owned());
                Ok(format!("Opened workspace folder {path}."))
            }
            ConsoleAction::ListWindows => Ok(app_windows()?
                .into_iter()
                .map(|(_, title)| title)
                .take(30)
                .collect::<Vec<_>>()
                .join("\n")),
            ConsoleAction::InspectWindow { window } => with_uia(|uia| unsafe {
                let hwnd = find_window(&window)?;
                let root = string_result(uia.ElementFromHandle(hwnd))?;
                let condition = string_result(uia.ControlViewCondition())?;
                let elements = string_result(root.FindAll(TreeScope_Descendants, &condition))?;
                let count = string_result(elements.Length())?;
                let mut names = Vec::new();
                for index in 0..count.min(500) {
                    let element = string_result(elements.GetElement(index))?;
                    if let Ok(name) = element.CurrentName() {
                        let name: String = name.to_string().chars().take(120).collect();
                        if !name.is_empty() && !names.contains(&name) {
                            names.push(name);
                            if names.len() == 25 {
                                break;
                            }
                        }
                    }
                }
                Ok(format!("Controls in {window}: {}", names.join(", ")))
            }),
            ConsoleAction::Click { window, control } => {
                confirm_input(&window, &control, "Click")?;
                read_permitted(&dir, &["input", "sensitive"])?;
                with_control(&window, &control, |element| unsafe {
                    let pattern: IUIAutomationInvokePattern =
                        current_pattern(element, UIA_InvokePatternId)?;
                    check_cancel()?;
                    string_result(pattern.Invoke())?;
                    Ok(
                        "The named control accepted the click. Check the app for the result."
                            .into(),
                    )
                })
            }
            ConsoleAction::Type {
                window,
                control,
                text,
            } => {
                if text.is_empty() || text.len() > 4_000 || text.contains('\0') {
                    return Err("Enter up to 4,000 bytes of text.".into());
                }
                confirm_input(&window, &control, "Replace text in")?;
                read_permitted(&dir, &["input", "sensitive"])?;
                with_control(&window, &control, |element| unsafe {
                    if string_result(element.CurrentIsPassword())?.as_bool() {
                        return Err("Password fields cannot be edited through PC Control.".into());
                    }
                    let pattern: IUIAutomationValuePattern =
                        current_pattern(element, UIA_ValuePatternId)?;
                    if string_result(pattern.CurrentIsReadOnly())?.as_bool() {
                        return Err("The selected control is read-only.".into());
                    }
                    check_cancel()?;
                    string_result(pattern.SetValue(&BSTR::from(&text)))?;
                    if string_result(pattern.CurrentValue())?.to_string() != text {
                        return Err(
                            "The selected control did not retain the requested text.".into()
                        );
                    }
                    Ok("Text updated and verified.".into())
                })
            }
            ConsoleAction::Scroll {
                window,
                control,
                down,
                repeat,
                continuous,
                interval_ms,
            } => {
                let delay = interval_ms.unwrap_or(if continuous.unwrap_or(false) { 900 } else { 200 });
                if !(100..=5000).contains(&delay) {
                    return Err("Scroll interval must be between 100 and 5000 ms.".into());
                }
                let keep_going = continuous.unwrap_or(false);
                if repeat.is_some_and(|count| !(1..=50).contains(&count))
                    || (keep_going && repeat.is_some())
                {
                    return Err("Choose 1 to 50 scroll steps.".into());
                }
                let steps = (!keep_going).then_some(repeat.unwrap_or(1));
                let scroll = |pattern: IUIAutomationScrollPattern| {
                    scroll_pattern(pattern, down, steps, delay, || {
                        check_cancel()?;
                        read_permitted(&dir, &["input"])?;
                        Ok(())
                    })
                };
                if let (Some(window), Some(control)) = (&window, &control) {
                    with_control(window, control, |element| {
                        scroll(current_pattern(element, UIA_ScrollPatternId)?)
                    })
                } else {
                    let target = match window {
                        Some(window) => find_window(&window)?,
                        None => {
                            let foreground = unsafe { GetForegroundWindow() };
                            let mut pid = 0;
                            unsafe { GetWindowThreadProcessId(foreground, Some(&mut pid)); }
                            if foreground.0 != 0 && pid != 0 && pid != std::process::id() {
                                foreground
                            } else {
                            let folder = last_folder
                                .lock()
                                .map_err(|_| "Could not read the last folder.")?
                                .clone()
                                .ok_or("Focus the website you want to scroll, or specify its window title.")?;
                            find_explorer_folder(&folder, check_cancel)?
                            }
                        }
                    };
                    with_uia(|uia| scroll(largest_scroll_area(&uia, target)?))
                }
            }
            ConsoleAction::ReadFile { path } => read_workspace_file(&settings, &path),
            ConsoleAction::Media { operation }
                if ["play_pause", "next", "previous"].contains(&operation.as_str()) =>
            {
                legacy_action("MEDIA_CONTROL", &operation)
            }
            ConsoleAction::Volume { operation }
                if ["up", "down", "mute"].contains(&operation.as_str()) =>
            {
                legacy_action("VOLUME_CONTROL", &operation)
            }
            ConsoleAction::Clipboard { operation } if operation == "read" => {
                legacy_action("CLIPBOARD_ACTION", &operation)
            }
            _ => Err("Unsupported action.".into()),
        }
    })
    .await;
    state
        .requests
        .lock()
        .map_err(|_| "Could not clear the active action.")?
        .remove(&request_id);
    outcome.map_err(|_| "Windows PC Control worker stopped.".to_owned())?
}

fn read_permitted(dir: &std::path::Path, categories: &[&str]) -> Result<serde_json::Value, String> {
    let settings = std::fs::read_to_string(dir.join("desktop-permissions.json"))
        .ok()
        .and_then(|content| serde_json::from_str::<serde_json::Value>(&content).ok())
        .ok_or("Enable PC Control in Desktop Setup.")?;
    if settings["enabled"].as_bool() != Some(true)
        || categories
            .iter()
            .any(|group| settings[*group].as_bool() != Some(true))
    {
        return Err("This action is blocked by Desktop Setup permissions.".into());
    }
    Ok(settings)
}

fn legacy_action(kind: &str, operation: &str) -> Result<String, String> {
    let result = super::execute_pc_action(
        kind.into(),
        None,
        Some(serde_json::json!({ "action": operation })),
    )?;
    if !result.success {
        return Err(result.message);
    }
    if kind == "CLIPBOARD_ACTION" {
        let text = result
            .result
            .as_ref()
            .and_then(|value| value["content"].as_str())
            .unwrap_or_default();
        return Ok(text.chars().take(2_000).collect());
    }
    Ok(format!("Windows received the {operation} input."))
}

fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain([0]).collect()
}

fn launch_app(target: &str, arguments: Option<&str>) -> Result<(), String> {
    let executable = match target {
        "chrome.exe" => return open_chrome(arguments.map(|value| value.trim_matches('"'))),
        "msedge.exe" => browser_executable("Microsoft/Edge/Application/msedge.exe")?,
        "ms-settings:" => return shell_open(target, arguments),
        _ => {
            let root =
                std::env::var_os("SystemRoot").ok_or("Windows system folder is unavailable.")?;
            let root = std::path::PathBuf::from(root);
            if target == "explorer.exe" {
                root.join(target)
            } else {
                root.join("System32").join(target)
            }
        }
    };
    shell_open(&executable.to_string_lossy(), arguments)
}

struct InstalledApp {
    name: String,
    /// What Windows starts it by, below shell:AppsFolder.
    id: String,
}

/// Everything the Start menu can start, desktop programs as well as Store apps.
fn installed_apps() -> Result<Vec<InstalledApp>, String> {
    unsafe {
        string_result(CoInitializeEx(None, COINIT_APARTMENTTHREADED))?;
        let _com = ComScope;
        let folder: IShellItem = string_result(SHCreateItemFromParsingName(
            windows::core::w!("shell:AppsFolder"),
            None,
        ))?;
        let items: IEnumShellItems = string_result(folder.BindToHandler(None, &BHID_EnumItems))?;
        let mut apps = Vec::new();
        loop {
            let mut next = [None];
            let mut fetched = 0;
            if items.Next(&mut next, Some(&mut fetched)).is_err() || fetched == 0 {
                break;
            }
            let Some(item) = next[0].take() else { break };
            if let (Ok(name), Ok(id)) = (
                shell_text(&item, SIGDN_NORMALDISPLAY),
                shell_text(&item, SIGDN_PARENTRELATIVEPARSING),
            ) {
                apps.push(InstalledApp { name, id });
            }
        }
        Ok(apps)
    }
}

unsafe fn shell_text(item: &IShellItem, form: SIGDN) -> Result<String, String> {
    let text = string_result(item.GetDisplayName(form))?;
    let copy = text.to_string().map_err(|error| error.to_string());
    CoTaskMemFree(Some(text.as_ptr().cast()));
    copy
}

fn name_words(name: &str) -> Vec<String> {
    name.to_lowercase()
        .split(|letter: char| !letter.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(str::to_owned)
        .collect()
}

/// Finds the app a person means, who rarely says its full name.
fn choose_app<'a>(apps: &'a [InstalledApp], wanted: &str) -> Result<&'a InstalledApp, String> {
    const NO_APPS: [&str; 8] = [
        "uninstall", "help", "readme", "manual", "documentation", "website", "license", "faqs",
    ];
    let spoken = name_words(wanted);
    if spoken.is_empty() || wanted.len() > 100 {
        return Err("Give the name of an installed app.".into());
    }
    let wanted_words = match spoken.concat().as_str() {
        "vscode" | "code" => name_words("Visual Studio Code"),
        "cmd" => name_words("Command Prompt"),
        "msword" | "microsoftword" => name_words("Word"),
        "msexcel" | "microsoftexcel" => name_words("Excel"),
        "mspowerpoint" | "microsoftpowerpoint" | "ppt" => name_words("PowerPoint"),
        _ => spoken.clone(),
    };
    let wanted_name = wanted_words.concat();
    let mut best: Option<(u8, usize, &InstalledApp)> = None;
    let mut similar: Vec<&str> = Vec::new();
    for app in apps {
        let words = name_words(&app.name);
        if words
            .iter()
            .any(|word| NO_APPS.contains(&word.as_str()) && !spoken.contains(word))
        {
            continue;
        }
        let name = words.concat();
        let rank = if name == wanted_name {
            0
        } else if words.starts_with(&wanted_words) {
            1
        } else if wanted_words.iter().all(|word| words.contains(word)) {
            2
        } else if wanted_name.chars().count() >= 4 && name.contains(&wanted_name) {
            3
        } else {
            if similar.len() < 5
                && wanted_words
                    .iter()
                    .any(|word| word.chars().count() > 2 && words.contains(word))
            {
                similar.push(&app.name);
            }
            continue;
        };
        if best.is_none_or(|(known, length, _)| (rank, name.len()) < (known, length)) {
            best = Some((rank, name.len(), app));
        }
    }
    best.map(|(_, _, app)| app).ok_or_else(|| {
        if similar.is_empty() {
            format!("No app called “{wanted}” is installed on this PC.")
        } else {
            format!(
                "No app called “{wanted}” is installed. Similar ones: {}.",
                similar.join(", ")
            )
        }
    })
}

fn browser_executable(relative: &str) -> Result<std::path::PathBuf, String> {
    ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"]
        .into_iter()
        .filter_map(std::env::var_os)
        .map(|base| std::path::PathBuf::from(base).join(relative))
        .find(|path| path.is_file())
        .ok_or_else(|| {
            "The browser was not found in a standard Windows installation folder.".into()
        })
}

fn open_chrome(url: Option<&str>) -> Result<(), String> {
    let chrome = browser_executable("Google/Chrome/Application/chrome.exe")?;
    let mut command = std::process::Command::new(chrome);
    if let Some(url) = url {
        command.arg(url);
    }
    command
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Chrome could not start: {error}"))
}

fn shell_open(target: &str, arguments: Option<&str>) -> Result<(), String> {
    let target = wide(target);
    let args = arguments.map(wide);
    let handle = unsafe {
        ShellExecuteW(
            HWND(0),
            windows::core::w!("open"),
            PCWSTR(target.as_ptr()),
            args.as_ref()
                .map_or(PCWSTR::null(), |value| PCWSTR(value.as_ptr())),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    if handle.0 > 32 {
        Ok(())
    } else {
        Err(format!(
            "Windows could not open the target (code {}).",
            handle.0
        ))
    }
}

fn confirm_input(window: &str, control: &str, verb: &str) -> Result<(), String> {
    if [window, control]
        .iter()
        .any(|value| value.is_empty() || value.len() > 250 || value.contains('\0'))
    {
        return Err("Give an exact window title and control name.".into());
    }
    let prompt = wide(&format!("{verb} “{control}” in “{window}”?"));
    let result = unsafe {
        MessageBoxW(
            HWND(0),
            PCWSTR(prompt.as_ptr()),
            windows::core::w!("SUSI PC Control"),
            MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2 | MB_SETFOREGROUND,
        )
    };
    if result == IDYES {
        Ok(())
    } else {
        Err("Windows confirmation was declined.".into())
    }
}

fn string_result<T>(result: windows::core::Result<T>) -> Result<T, String> {
    result.map_err(|error| error.to_string())
}

fn find_window(title: &str) -> Result<HWND, String> {
    if title.is_empty() || title.len() > 250 || title.contains('\0') {
        return Err("Give the exact title of an open window.".into());
    }
    let all = open_windows()?;
    let exact = all.iter().any(|(_, name)| name.eq_ignore_ascii_case(title));
    let foreground = unsafe { GetForegroundWindow() };
    let matches = |name: &str| {
        if exact {
            return name.eq_ignore_ascii_case(title);
        }
        let name = name.to_ascii_lowercase();
        match title.to_ascii_lowercase().as_str() {
            "chrome" | "google chrome" => name.ends_with(" - google chrome"),
            "edge" | "microsoft edge" => name.ends_with(" - microsoft edge"),
            "notepad" => name.ends_with(" - notepad") || name == "notepad",
            _ => false,
        }
    };
    if !exact {
        if let Some((handle, _)) = all
            .iter()
            .find(|(handle, name)| *handle == foreground && matches(name))
        {
            return Ok(*handle);
        }
    }
    let mut windows = all.into_iter().filter(|(_, name)| matches(name));
    let (window, _) = windows
        .next()
        .ok_or("The specified window is unavailable. Check its exact title.")?;
    if windows.next().is_some() {
        return Err("More than one visible window has that title.".into());
    }
    Ok(window)
}

fn open_windows() -> Result<Vec<(HWND, String)>, String> {
    unsafe extern "system" fn collect(hwnd: HWND, data: LPARAM) -> BOOL {
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid != 0 && pid != std::process::id() && IsWindowVisible(hwnd).as_bool() {
            let mut title = [0u16; 251];
            let length = GetWindowTextW(hwnd, &mut title);
            if (1..250).contains(&length) {
                let windows = &mut *(data.0 as *mut Vec<(HWND, String)>);
                windows.push((hwnd, String::from_utf16_lossy(&title[..length as usize])));
            }
        }
        BOOL(1)
    }
    let mut windows = Vec::new();
    string_result(unsafe { EnumWindows(Some(collect), LPARAM(&mut windows as *mut _ as isize)) })?;
    Ok(windows)
}

/// The windows a person would call open: no hidden Store apps, no tool windows, not the desktop itself.
fn app_windows() -> Result<Vec<(HWND, String)>, String> {
    let shown = |hwnd: HWND| unsafe {
        let mut cloaked = 0u32;
        let known = DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            (&mut cloaked as *mut u32).cast(),
            std::mem::size_of::<u32>() as u32,
        );
        let mut class = [0u16; 64];
        let length = GetClassNameW(hwnd, &mut class).max(0) as usize;
        let class = String::from_utf16_lossy(&class[..length]);
        (known.is_err() || cloaked == 0)
            && GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW.0 == 0
            && !matches!(class.as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd")
    };
    Ok(open_windows()?
        .into_iter()
        .filter(|(hwnd, _)| shown(*hwnd))
        .collect())
}

/// The windows that a title, a part of it or the name of a program stands for, the topmost first.
fn windows_called<'a>(
    windows: &'a [(HWND, String)],
    title: &str,
) -> Result<Vec<&'a (HWND, String)>, String> {
    let wanted = title.trim().to_lowercase();
    if wanted.is_empty() || title.len() > 250 || title.contains('\0') {
        return Err("Give the title of an open window.".into());
    }
    let program = |name: &str| {
        name.replace(['–', '—'], "-")
            .rsplit(" - ")
            .next()
            .unwrap_or_default()
            .to_owned()
    };
    let tests: [&dyn Fn(&str) -> bool; 3] = [
        &|name| name == wanted,
        &|name| program(name).contains(&wanted),
        &|name| name.contains(&wanted),
    ];
    for test in tests {
        let found: Vec<_> = windows
            .iter()
            .filter(|(_, name)| test(&name.to_lowercase()))
            .collect();
        if !found.is_empty() {
            return Ok(found);
        }
    }
    let names: Vec<_> = windows
        .iter()
        .take(8)
        .map(|(_, name)| name.chars().take(60).collect::<String>())
        .collect();
    Err(format!(
        "No open window is called “{title}”. Open windows: {}.",
        names.join("; ")
    ))
}

fn change_window(
    title: &str,
    operation: WindowOperation,
    check_cancel: impl Fn() -> Result<(), &'static str>,
) -> Result<String, String> {
    let windows = app_windows()?;
    let found = windows_called(&windows, title)?;
    let (hwnd, name) = found[0];
    let hwnd = *hwnd;
    check_cancel()?;
    // The answer says what became of the window, not what was asked of it.
    let becomes = |done: &dyn Fn() -> bool| {
        let deadline = Instant::now() + Duration::from_millis(2_500);
        while !done() {
            if Instant::now() > deadline || check_cancel().is_err() {
                return false;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        true
    };
    let done = unsafe {
        match operation {
            WindowOperation::Close => {
                string_result(PostMessageW(hwnd, WM_CLOSE, None, None))?;
                if !becomes(&|| !IsWindowVisible(hwnd).as_bool()) {
                    return Ok(format!(
                        "“{name}” was asked to close, but it is still open. It may be asking whether something should be saved."
                    ));
                }
                "Closed"
            }
            WindowOperation::Minimize => {
                let _ = ShowWindowAsync(hwnd, SW_MINIMIZE);
                if !becomes(&|| IsIconic(hwnd).as_bool()) {
                    return Err(format!("“{name}” cannot be minimized."));
                }
                "Minimized"
            }
            WindowOperation::Maximize => {
                let _ = ShowWindowAsync(hwnd, SW_MAXIMIZE);
                if !becomes(&|| IsZoomed(hwnd).as_bool()) {
                    return Err(format!("“{name}” cannot be maximized."));
                }
                "Maximized"
            }
            WindowOperation::Show => {
                if IsIconic(hwnd).as_bool() {
                    let _ = ShowWindowAsync(hwnd, SW_RESTORE);
                    becomes(&|| !IsIconic(hwnd).as_bool());
                }
                let _ = SetForegroundWindow(hwnd);
                if !becomes(&|| GetForegroundWindow() == hwnd) {
                    return Ok(format!(
                        "“{name}” is open, but Windows did not bring it to the front. It blinks in the taskbar."
                    ));
                }
                "Now in front:"
            }
        }
    };
    Ok(match found.len() - 1 {
        0 => format!("{done} “{name}”."),
        1 => format!("{done} “{name}”. One more open window matches."),
        more => format!("{done} “{name}”. {more} more open windows match."),
    })
}

fn find_explorer_folder(
    folder: &str,
    check_cancel: impl Fn() -> Result<(), &'static str>,
) -> Result<HWND, String> {
    let explorer_title = format!("{folder} - File Explorer");
    let deadline = Instant::now() + Duration::from_secs(4);
    let processes = sysinfo::System::new_all();
    loop {
        check_cancel()?;
        let windows = open_windows()?;
        let mut matches = windows.into_iter().filter(|(hwnd, title)| {
            if !title.eq_ignore_ascii_case(folder) && !title.eq_ignore_ascii_case(&explorer_title) {
                return false;
            }
            let mut pid = 0;
            unsafe {
                GetWindowThreadProcessId(*hwnd, Some(&mut pid));
            }
            processes
                .process(sysinfo::Pid::from_u32(pid))
                .is_some_and(|process| process.name().eq_ignore_ascii_case("explorer.exe"))
        });
        if let Some((window, _)) = matches.next() {
            if matches.next().is_some() {
                return Err("More than one Explorer window matches the opened folder. Specify the target window.".into());
            }
            return Ok(window);
        }
        if Instant::now() >= deadline {
            return Err(
                "The Explorer folder window was not found. Say its exact window title.".into(),
            );
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}

struct ComScope;
impl Drop for ComScope {
    fn drop(&mut self) {
        unsafe { CoUninitialize() }
    }
}

fn with_uia(
    operation: impl FnOnce(IUIAutomation) -> Result<String, String>,
) -> Result<String, String> {
    unsafe {
        string_result(CoInitializeEx(None, COINIT_MULTITHREADED))?;
        let _com = ComScope;
        let automation: IUIAutomation =
            string_result(CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER))?;
        if let Ok(settings) = automation.cast::<IUIAutomation2>() {
            let _ = settings.SetConnectionTimeout(1200);
            let _ = settings.SetTransactionTimeout(1800);
        }
        operation(automation)
    }
}

fn current_pattern<T: windows::core::ComInterface>(
    element: &IUIAutomationElement,
    id: UIA_PATTERN_ID,
) -> Result<T, String> {
    unsafe {
        string_result(
            element
                .GetCurrentPattern(id)
                .and_then(|pattern| pattern.cast()),
        )
    }
}

fn with_control(
    window: &str,
    name: &str,
    operation: impl FnOnce(&IUIAutomationElement) -> Result<String, String>,
) -> Result<String, String> {
    with_uia(|uia| unsafe {
        let root = string_result(uia.ElementFromHandle(find_window(window)?))?;
        let condition = string_result(uia.ControlViewCondition())?;
        let elements = string_result(root.FindAll(TreeScope_Descendants, &condition))?;
        let count = string_result(elements.Length())?;
        if count > 5_000 {
            return Err("The window has too many controls to choose a safe match.".into());
        }
        let mut matched = None;
        for index in 0..count {
            let element = string_result(elements.GetElement(index))?;
            if element
                .CurrentName()
                .is_ok_and(|title| title.to_string().eq_ignore_ascii_case(name))
                && string_result(element.CurrentIsEnabled())?.as_bool()
                && !string_result(element.CurrentIsOffscreen())?.as_bool()
            {
                if matched.is_some() {
                    return Err("More than one visible control matches that name.".into());
                }
                matched = Some(element);
            }
        }
        operation(&matched.ok_or("No enabled, visible control matches that name.")?)
    })
}

type ChromeSession = windows::Media::Control::GlobalSystemMediaTransportControlsSession;

fn chrome_volume(
    operation: &str,
    percent: Option<u8>,
    check_cancel: impl Fn() -> Result<(), &'static str>,
) -> Result<String, String> {
    let change = match operation {
        "up" => 0.1,
        "down" => -0.1,
        "set" if percent.is_some() => 0.0,
        _ => return Err("Choose Chrome volume up or down.".into()),
    };
    unsafe {
        string_result(CoInitializeEx(None, COINIT_MULTITHREADED))?;
        let _com = ComScope;
        let devices: IMMDeviceEnumerator = string_result(CoCreateInstance(
            &MMDeviceEnumerator,
            None,
            CLSCTX_INPROC_SERVER,
        ))?;
        let speakers = string_result(devices.GetDefaultAudioEndpoint(eRender, eMultimedia))?;
        let manager: IAudioSessionManager2 =
            string_result(speakers.Activate(CLSCTX_INPROC_SERVER, None))?;
        let sessions = string_result(manager.GetSessionEnumerator())?;
        let processes = sysinfo::System::new_all();
        let mut chrome = None;
        for index in 0..string_result(sessions.GetCount())? {
            let session = string_result(sessions.GetSession(index))?;
            if string_result(session.GetState())? != AudioSessionStateActive {
                continue;
            }
            let controller: IAudioSessionControl2 = string_result(session.cast())?;
            let pid = string_result(controller.GetProcessId())?;
            if !processes
                .process(sysinfo::Pid::from_u32(pid))
                .is_some_and(|process| process.name().eq_ignore_ascii_case("chrome.exe"))
            {
                continue;
            }
            if chrome.is_some() {
                return Err(
                    "Multiple Chrome audio sessions are active. Pause the other session first."
                        .into(),
                );
            }
            chrome = Some(string_result(session.cast::<ISimpleAudioVolume>())?);
        }
        let volume = chrome.ok_or("Chrome is not playing audio on the default output device.")?;
        let target = match percent {
            Some(percent) => f32::from(percent) / 100.0,
            None => (string_result(volume.GetMasterVolume())? + change).clamp(0.0, 1.0),
        };
        check_cancel()?;
        string_result(volume.SetMasterVolume(target, std::ptr::null()))?;
        let actual = string_result(volume.GetMasterVolume())?;
        if (actual - target).abs() > 0.02 {
            return Err("Chrome's audio level did not reach the requested setting.".into());
        }
        Ok(format!("Chrome audio volume is {:.0}%.", actual * 100.0))
    }
}

fn bounded_media_action(
    task_cancelled: Arc<AtomicBool>,
    operation: impl FnOnce(&dyn Fn() -> Result<(), &'static str>) -> Result<String, String>
        + Send
        + 'static,
) -> Result<String, String> {
    static ACTIVE: AtomicBool = AtomicBool::new(false);
    if ACTIVE.swap(true, Ordering::AcqRel) {
        return Err("Chrome is still responding to a previous media request.".into());
    }
    let stopped = Arc::new(AtomicBool::new(false));
    let worker_stopped = stopped.clone();
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let check = || {
            if worker_stopped.load(Ordering::Acquire) {
                Err("Chrome media request stopped.")
            } else {
                Ok(())
            }
        };
        let result = operation(&check);
        ACTIVE.store(false, Ordering::Release);
        let _ = sender.send(result);
    });
    let deadline = Instant::now() + Duration::from_secs(6);
    while !task_cancelled.load(Ordering::Acquire) && Instant::now() < deadline {
        match receiver.recv_timeout(Duration::from_millis(100)) {
            Ok(result) => return result,
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
    stopped.store(true, Ordering::Release);
    if task_cancelled.load(Ordering::Acquire) {
        Err("PC action cancelled.".into())
    } else {
        Err("Chrome did not finish the media adjustment in time.".into())
    }
}

fn retry_media_start(
    check_cancel: &dyn Fn() -> Result<(), &'static str>,
    action: impl Fn() -> Result<String, String>,
) -> Result<String, String> {
    let deadline = Instant::now() + Duration::from_secs(4);
    loop {
        check_cancel()?;
        match action() {
            Err(reason)
                if Instant::now() < deadline
                    && ["Chrome is not playing audio", "Start playback in Chrome"]
                        .into_iter()
                        .any(|prefix| reason.starts_with(prefix)) =>
            {
                std::thread::sleep(Duration::from_millis(200));
            }
            result => return result,
        }
    }
}

fn chrome_media_session(
    manager: &GlobalSystemMediaTransportControlsSessionManager,
) -> Result<Option<ChromeSession>, String> {
    let sessions = string_result(manager.GetSessions())?;
    let mut chrome = None;
    for index in 0..string_result(sessions.Size())? {
        let session = string_result(sessions.GetAt(index))?;
        let id = string_result(session.SourceAppUserModelId())?
            .to_string()
            .to_ascii_lowercase();
        if id == "chrome" || id == "chrome.exe" || id.starts_with("chrome.") {
            if chrome.is_some() {
                return Err(
                    "More than one Chrome media session is active. Pause the other tab first."
                        .into(),
                );
            }
            chrome = Some(session);
        }
    }
    Ok(chrome)
}

fn with_chrome_media(
    check_cancel: &impl Fn() -> Result<(), &'static str>,
    operation: impl FnOnce(GlobalSystemMediaTransportControlsSessionManager) -> Result<String, String>,
) -> Result<String, String> {
    unsafe { string_result(CoInitializeEx(None, COINIT_MULTITHREADED))? };
    let _com = ComScope;
    let manager = wait_operation(
        string_result(GlobalSystemMediaTransportControlsSessionManager::RequestAsync())?,
        check_cancel,
    )?;
    operation(manager)
}

fn wait_operation<T: windows::core::RuntimeType + 'static>(
    request: IAsyncOperation<T>,
    check_cancel: &impl Fn() -> Result<(), &'static str>,
) -> Result<T, String> {
    let deadline = Instant::now() + Duration::from_secs(3);
    while string_result(request.Status())? == AsyncStatus::Started {
        if let Err(reason) = check_cancel() {
            let _ = request.Cancel();
            return Err(reason.into());
        }
        if Instant::now() >= deadline {
            let _ = request.Cancel();
            return Err("Windows did not respond to the media request in time.".into());
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    string_result(request.GetResults())
}

fn seek_chrome_media(
    seconds: i32,
    check_cancel: impl Fn() -> Result<(), &'static str>,
) -> Result<String, String> {
    if seconds == 0 || !(-600..=600).contains(&seconds) {
        return Err("Choose between 1 and 600 seconds.".into());
    }
    with_chrome_media(&check_cancel, |manager| {
        let session =
            chrome_media_session(&manager)?.ok_or("Start playback in Chrome before seeking.")?;
        let info = string_result(session.GetPlaybackInfo())?;
        if !string_result(
            info.Controls()
                .and_then(|controls| controls.IsPlaybackPositionEnabled()),
        )? {
            return Err("This Chrome tab does not expose seeking to Windows. Ads and live streams may block it.".into());
        }
        let timeline = string_result(session.GetTimelineProperties())?;
        let low = string_result(timeline.MinSeekTime())?.Duration;
        let high = string_result(timeline.MaxSeekTime())?.Duration;
        if high <= low {
            return Err("Chrome did not report a seekable playback range.".into());
        }
        let mut position = string_result(timeline.Position())?.Duration;
        const TICKS_PER_SECOND: i64 = 10_000_000;
        if string_result(info.PlaybackStatus())?
            == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing
        {
            let updated = string_result(timeline.LastUpdatedTime())?.UniversalTime;
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|time| time.as_nanos() as i64 / 100 + 116_444_736_000_000_000)
                .unwrap_or(updated);
            if updated > 0 {
                let rate = info
                    .PlaybackRate()
                    .and_then(|rate| rate.Value())
                    .unwrap_or(1.0);
                position = position
                    .saturating_add((now.saturating_sub(updated).max(0) as f64 * rate) as i64);
            }
        }
        let target =
            (position.saturating_add(i64::from(seconds) * TICKS_PER_SECOND)).clamp(low, high);
        check_cancel()?;
        if !wait_operation(
            string_result(session.TryChangePlaybackPositionAsync(target))?,
            &check_cancel,
        )? {
            return Err("Chrome refused the seek request.".into());
        }
        Ok(format!(
            "Chrome accepted the seek to {} seconds.",
            target / TICKS_PER_SECOND
        ))
    })
}

fn youtube_video_id(value: &str) -> Option<String> {
    let url = tauri::Url::parse(value).ok()?;
    if url.scheme() != "https"
        || url.host_str() != Some("www.youtube.com")
        || url.path() != "/watch"
    {
        return None;
    }
    url.query_pairs()
        .find(|(key, _)| key == "v")
        .and_then(|(_, id)| super::youtube::valid_video_id(&id).then(|| id.into_owned()))
}

fn uia_name_condition(
    uia: &IUIAutomation,
    property: UIA_PROPERTY_ID,
    name: &str,
) -> Result<IUIAutomationCondition, String> {
    unsafe {
        let mut value = VARIANT::default();
        let inner = &mut *value.Anonymous.Anonymous;
        inner.vt = VT_BSTR;
        inner.Anonymous.bstrVal = std::mem::ManuallyDrop::new(BSTR::from(name));
        let result = uia.CreatePropertyCondition(property, value.clone());
        let _ = VariantClear(&mut value);
        string_result(result)
    }
}

fn with_youtube_player(
    expected: Option<&str>,
    operation: impl FnOnce(&IUIAutomation, &IUIAutomationElement) -> Result<String, String>,
) -> Result<String, String> {
    with_uia(|uia| unsafe {
        let address = uia_name_condition(&uia, UIA_AutomationIdPropertyId, "view_1012")?;
        let address_name = uia_name_condition(&uia, UIA_NamePropertyId, "Address and search bar")?;
        let condition = string_result(uia.CreateOrCondition(&address, &address_name))?;
        let mut player = None;
        for (hwnd, title) in open_windows()? {
            if !title.ends_with(" - Google Chrome") || !title.contains("YouTube") {
                continue;
            }
            let Ok(root) = uia.ElementFromHandle(hwnd) else {
                continue;
            };
            let Ok(address) = root.FindFirst(TreeScope_Descendants, &condition) else {
                continue;
            };
            let value = current_pattern::<IUIAutomationValuePattern>(&address, UIA_ValuePatternId)
                .ok()
                .and_then(|pattern| pattern.CurrentValue().ok());
            let Some(value) = value else { continue };
            let value = value.to_string();
            let url = if value.contains("://") {
                value
            } else {
                format!("https://{value}")
            };
            if youtube_video_id(&url)
                .is_some_and(|id| expected.is_none_or(|expected| expected == id))
            {
                if player.is_some() && expected.is_none() {
                    return Err("More than one Chrome window has an active YouTube video.".into());
                }
                player = Some(root);
                if expected.is_some() {
                    break;
                }
            }
        }
        operation(
            &uia,
            &player.ok_or("The active Chrome YouTube video could not be verified.")?,
        )
    })
}

fn adjust_youtube_slider(
    name: &str,
    amount: f64,
    absolute: bool,
    check_cancel: &impl Fn() -> Result<(), &'static str>,
) -> Result<String, String> {
    with_youtube_player(None, |uia, root| unsafe {
        let condition = uia_name_condition(uia, UIA_NamePropertyId, name)?;
        let slider = string_result(root.FindFirst(TreeScope_Descendants, &condition))?;
        let range: IUIAutomationRangeValuePattern =
            current_pattern(&slider, UIA_RangeValuePatternId)?;
        let before = string_result(range.CurrentValue())?;
        let low = string_result(range.CurrentMinimum())?;
        let high = string_result(range.CurrentMaximum())?;
        if !low.is_finite() || !high.is_finite() || high <= low {
            return Err("YouTube did not expose an adjustable slider.".into());
        }
        let target = if absolute {
            low + (high - low) * amount / 100.0
        } else {
            before + amount
        };
        let target = target.clamp(low, high);
        check_cancel()?;
        string_result(range.SetValue(target))?;
        let deadline = Instant::now() + Duration::from_millis(750);
        let tolerance = if name == "Volume" {
            (high - low) * 0.01
        } else {
            2.0
        };
        loop {
            check_cancel()?;
            let actual = string_result(range.CurrentValue())?;
            if (actual - target).abs() <= tolerance {
                return if name == "Volume" {
                    Ok(format!(
                        "YouTube player volume is {:.0}%.",
                        (actual - low) * 100.0 / (high - low)
                    ))
                } else {
                    Ok(format!("YouTube playback moved to {:.0} seconds.", actual))
                };
            }
            if Instant::now() >= deadline {
                return Err("YouTube did not apply the requested setting.".into());
            }
            std::thread::sleep(Duration::from_millis(80));
        }
    })
}

fn youtube_play(
    query: &str,
    check_cancel: impl Fn() -> Result<(), &'static str>,
) -> Result<String, String> {
    if query.is_empty() || query.len() > 180 || query.contains('\0') {
        return Err("Enter a song name of up to 180 bytes.".into());
    }
    let (id, title) = if let Some(id) = youtube_video_id(query) {
        (id, "the requested YouTube video".to_owned())
    } else {
        let search = super::youtube::search_url(query)?;
        match super::youtube::find_video(query, &search, &check_cancel) {
            Ok(video) => (video.id, video.title),
            Err(reason) => {
                check_cancel()?;
                open_chrome(Some(search.as_str()))?;
                return Err(format!("{reason} Opened the results in Chrome."));
            }
        }
    };
    check_cancel()?;
    open_chrome(Some(&format!(
        "https://www.youtube.com/watch?v={id}&autoplay=1&hl=en"
    )))?;
    Ok(format!("Opened {title} in Chrome and requested autoplay."))
}

fn largest_scroll_area(
    uia: &IUIAutomation,
    hwnd: HWND,
) -> Result<IUIAutomationScrollPattern, String> {
    unsafe {
        let root = string_result(uia.ElementFromHandle(hwnd))?;
        let condition = string_result(uia.ControlViewCondition())?;
        let elements = string_result(root.FindAll(TreeScope_Descendants, &condition))?;
        let mut best = None;
        let mut max_area = 0;
        for index in 0..string_result(elements.Length())?.min(5000) {
            let element = string_result(elements.GetElement(index))?;
            if element
                .CurrentIsOffscreen()
                .is_ok_and(|hidden| hidden.as_bool())
            {
                continue;
            }
            let Ok(pattern) =
                current_pattern::<IUIAutomationScrollPattern>(&element, UIA_ScrollPatternId)
            else {
                continue;
            };
            if !pattern
                .CurrentVerticallyScrollable()
                .is_ok_and(|scrollable| scrollable.as_bool())
            {
                continue;
            }
            let Ok(bounds) = element.CurrentBoundingRectangle() else {
                continue;
            };
            let area =
                i64::from(bounds.right - bounds.left) * i64::from(bounds.bottom - bounds.top);
            if area > max_area {
                max_area = area;
                best = Some(pattern);
            }
        }
        best.ok_or_else(|| "The selected window did not expose a vertical scroll area. Try an explicit control name.".into())
    }
}

fn scroll_pattern(
    pattern: IUIAutomationScrollPattern,
    down: bool,
    steps: Option<u8>,
    interval_ms: u64,
    check: impl Fn() -> Result<(), String>,
) -> Result<String, String> {
    unsafe {
        let amount = if down {
            ScrollAmount_SmallIncrement
        } else {
            ScrollAmount_SmallDecrement
        };
        let mut count = 0u64;
        while steps.is_none_or(|limit| count < u64::from(limit)) {
            check()?;
            let before = string_result(pattern.CurrentVerticalScrollPercent())?;
            if (down && before >= 100.0) || (!down && before <= 0.0) {
                break;
            }
            string_result(pattern.Scroll(ScrollAmount_NoAmount, amount))?;
            if before == string_result(pattern.CurrentVerticalScrollPercent())? {
                break;
            }
            count += 1;
            if steps.is_none_or(|limit| count < u64::from(limit)) {
                let mut remaining = interval_ms;
                while remaining > 0 {
                    check()?;
                    let slice = remaining.min(100);
                    std::thread::sleep(Duration::from_millis(slice));
                    remaining -= slice;
                }
            }
        }
        Ok(format!("Verified {count} scroll steps."))
    }
}

fn read_workspace_file(settings: &serde_json::Value, target: &str) -> Result<String, String> {
    let file = workspace_item(settings, target)?;
    if !file.is_file() {
        return Err("Choose a file inside the approved workspace.".into());
    }
    let mut text = String::new();
    std::fs::File::open(file)
        .map_err(|error| error.to_string())?
        .take(64 * 1024)
        .read_to_string(&mut text)
        .map_err(|_| "Choose a UTF-8 text file.")?;
    Ok(text.chars().take(2_000).collect())
}

fn workspace_item(
    settings: &serde_json::Value,
    target: &str,
) -> Result<std::path::PathBuf, String> {
    let target = std::path::Path::new(target);
    if target.as_os_str().is_empty()
        || target.components().any(|component| {
            !matches!(component, std::path::Component::Normal(part)
                if !part.to_string_lossy().contains(':'))
        })
    {
        return Err("Use a relative file path inside the approved workspace.".into());
    }
    let workspace = settings["workspace"]
        .as_str()
        .ok_or("Choose a workspace folder in Desktop Setup.")?;
    let root =
        std::fs::canonicalize(workspace).map_err(|_| "The workspace folder is unavailable.")?;
    if root.parent().is_none() {
        return Err("Choose a workspace folder inside a drive.".into());
    }
    let item = std::fs::canonicalize(root.join(target))
        .map_err(|_| "The requested workspace item could not be found.")?;
    if !item.starts_with(&root) {
        return Err("Choose an item inside the approved workspace.".into());
    }
    Ok(item)
}

/// The primary display as a bitmap file. With `widest` it is made smaller, if it is wider than that.
fn capture_screen(widest: Option<i32>) -> Result<Vec<u8>, String> {
    unsafe {
        let (full_width, full_height) = (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN));
        if !(1..=8192).contains(&full_width) || !(1..=8192).contains(&full_height) {
            return Err("The primary display size is unsupported.".into());
        }
        let width = widest.map_or(full_width, |widest| full_width.min(widest));
        let height = (full_height * width / full_width).max(1);
        let screen = GetDC(HWND(0));
        if screen.0 == 0 {
            return Err("Could not read the primary display.".into());
        }
        let memory = CreateCompatibleDC(screen);
        let bitmap = CreateCompatibleBitmap(screen, width, height);
        let result = (|| {
            if memory.0 == 0 || bitmap.0 == 0 {
                return Err("Could not allocate a screenshot buffer.".into());
            }
            let previous = SelectObject(memory, bitmap);
            if previous.0 == 0 || previous.0 == -1 {
                return Err("Could not select the screenshot bitmap.".into());
            }
            let copied = if width == full_width {
                string_result(BitBlt(memory, 0, 0, width, height, screen, 0, 0, SRCCOPY))
            } else {
                // Averages the pixels, so small letters stay readable.
                SetStretchBltMode(memory, HALFTONE);
                let _ = SetBrushOrgEx(memory, 0, 0, None);
                StretchBlt(memory, 0, 0, width, height, screen, 0, 0, full_width, full_height, SRCCOPY)
                    .as_bool()
                    .then_some(())
                    .ok_or_else(|| "Could not copy the primary display.".to_string())
            };
            SelectObject(memory, previous);
            copied?;
            // Every row of a bitmap with 24 bits is filled up to four bytes.
            let bytes = ((width * 3 + 3) / 4 * 4 * height) as usize;
            let mut pixels = vec![0u8; bytes];
            let mut info = BITMAPINFO::default();
            info.bmiHeader.biSize = 40;
            info.bmiHeader.biWidth = width;
            info.bmiHeader.biHeight = height;
            info.bmiHeader.biPlanes = 1;
            info.bmiHeader.biBitCount = 24;
            if GetDIBits(
                memory,
                bitmap,
                0,
                height as u32,
                Some(pixels.as_mut_ptr().cast()),
                &mut info,
                DIB_RGB_COLORS,
            ) != height
            {
                return Err("Could not read the captured bitmap.".into());
            }
            let mut file = vec![0u8; 54];
            file[0..2].copy_from_slice(b"BM");
            file[2..6].copy_from_slice(&((bytes + 54) as u32).to_le_bytes());
            file[10..14].copy_from_slice(&54u32.to_le_bytes());
            file[14..18].copy_from_slice(&40u32.to_le_bytes());
            file[18..22].copy_from_slice(&width.to_le_bytes());
            file[22..26].copy_from_slice(&height.to_le_bytes());
            file[26..28].copy_from_slice(&1u16.to_le_bytes());
            file[28..30].copy_from_slice(&24u16.to_le_bytes());
            file.extend_from_slice(&pixels);
            Ok(file)
        })();
        let _ = DeleteObject(bitmap);
        let _ = DeleteDC(memory);
        ReleaseDC(HWND(0), screen);
        result
    }
}

fn screenshot(data_dir: &std::path::Path) -> Result<String, String> {
    let picture = capture_screen(None)?;
    let folder = data_dir.join("screenshots");
    std::fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
    let time = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|error| error.to_string())?
        .as_nanos();
    let path = folder.join(format!("susi-{time}.bmp"));
    use std::io::Write;
    std::fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&path)
        .and_then(|mut file| file.write_all(&picture))
        .map_err(|error| error.to_string())?;
    Ok(format!("Screenshot saved to {}", path.display()))
}

/// Wide enough to read small letters, small enough to be sent quickly.
const SEEN_WIDTH: i32 = 1600;

/// For "what is on my screen?": a picture for the page, which asks an AI about it. Nothing is stored.
/// SUSI's own window is left out, because the user means what is behind it.
#[tauri::command]
pub(super) async fn look_at_screen(window: tauri::Window) -> Result<String, String> {
    let own = HWND(window.hwnd().map_or(0, |handle| handle.0));
    tauri::async_runtime::spawn_blocking(move || {
        read_permitted(&super::desktop_data_dir()?, &["screen"])
            .map_err(|_| "Allow \"Screen capture and window controls\" in Desktop Setup first.")?;
        let left_out = unsafe { SetWindowDisplayAffinity(own, WDA_EXCLUDEFROMCAPTURE) }.is_ok();
        if left_out {
            // Windows draws the desktop once more without it.
            std::thread::sleep(Duration::from_millis(120));
        }
        let picture = capture_screen(Some(SEEN_WIDTH));
        let _ = unsafe { SetWindowDisplayAffinity(own, WDA_NONE) };
        picture.map(|picture| base64(&picture))
    })
    .await
    .map_err(|error| error.to_string())?
}

fn base64(bytes: &[u8]) -> String {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut text = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for part in bytes.chunks(3) {
        let group = (u32::from(part[0]) << 16)
            | (u32::from(*part.get(1).unwrap_or(&0)) << 8)
            | u32::from(*part.get(2).unwrap_or(&0));
        for place in 0..4 {
            text.push(if place > part.len() {
                '='
            } else {
                char::from(LETTERS[(group >> (18 - 6 * place)) as usize & 63])
            });
        }
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_youtube_watch_ids_from_results() {
        assert_eq!(
            youtube_video_id("https://www.youtube.com/watch?v=Umqb9KENgmk&list=something"),
            Some("Umqb9KENgmk".into())
        );
        assert!(
            youtube_video_id("https://www.youtube.com.evil.invalid/watch?v=Umqb9KENgmk").is_none()
        );
        assert!(youtube_video_id("https://www.youtube.com/redirect?v=Umqb9KENgmk").is_none());
        assert!(youtube_video_id("https://www.youtube.com/watch?v=foo").is_none());
    }

    #[test]
    fn verifies_windows_window_enumeration() {
        let windows = open_windows().expect("Windows should enumerate visible windows");
        assert!(windows
            .iter()
            .all(|(handle, title)| handle.0 != 0 && !title.is_empty()));
        assert!(find_window("").is_err());
    }

    fn app(name: &str) -> InstalledApp {
        InstalledApp {
            name: name.into(),
            id: name.into(),
        }
    }

    #[test]
    fn finds_the_app_a_person_means() {
        let apps = [
            "Visual Studio Installer",
            "Visual Studio Code",
            "WhatsApp",
            "Word",
            "WordPad",
            "Uninstall VLC media player",
            "VLC media player website",
            "VLC media player",
            "Adobe Photoshop 2025",
            "Photos",
        ]
        .map(app);
        for (wanted, expected) in [
            ("whatsapp", "WhatsApp"),
            ("Whats App", "WhatsApp"),
            ("VS Code", "Visual Studio Code"),
            ("visual studio code", "Visual Studio Code"),
            ("MS Word", "Word"),
            ("vlc", "VLC media player"),
            ("VLC Player", "VLC media player"),
            ("photoshop", "Adobe Photoshop 2025"),
            ("photos", "Photos"),
            ("uninstall vlc", "Uninstall VLC media player"),
        ] {
            assert_eq!(
                choose_app(&apps, wanted).ok().map(|found| found.name.as_str()),
                Some(expected),
                "{wanted}"
            );
        }
        let refusal = |wanted: &str| choose_app(&apps, wanted).err().unwrap();
        assert!(refusal("Spotify").contains("No app called “Spotify” is installed on this PC"));
        assert!(refusal("Visual Basic").contains("Similar ones: Visual Studio Installer"));
        assert!(choose_app(&apps, " .. ").is_err());
    }

    #[test]
    fn lists_the_apps_of_the_start_menu() {
        let apps = installed_apps().expect("Windows should list its apps");
        assert!(apps.len() > 5);
        assert!(apps.iter().all(|app| !app.name.is_empty() && !app.id.is_empty()));
    }

    #[test]
    fn finds_windows_by_title_program_or_part() {
        let windows: Vec<_> = [
            "Notes about Word - Notepad",
            "Letter - Word",
            "Budget - Word",
            "YouTube - Google Chrome",
            "WhatsApp",
        ]
        .iter()
        .enumerate()
        .map(|(index, name)| (HWND(index as isize + 1), name.to_string()))
        .collect();
        let found = |title: &str| -> Vec<isize> {
            windows_called(&windows, title)
                .unwrap_or_default()
                .iter()
                .map(|(handle, _)| handle.0)
                .collect()
        };
        assert_eq!(found("whatsapp"), [5]);
        assert_eq!(found("Word"), [2, 3]);
        assert_eq!(found("letter - word"), [2]);
        assert_eq!(found("chrome"), [4]);
        assert_eq!(found("youtube"), [4]);
        assert_eq!(found("Notes about"), [1]);
        assert!(windows_called(&windows, "Excel")
            .unwrap_err()
            .contains("Letter - Word"));
        assert!(windows_called(&windows, "  ").is_err());
    }

    #[test]
    fn asks_for_the_right_permission_to_change_windows() {
        let permission = |operation: &str| {
            serde_json::from_value::<ConsoleAction>(serde_json::json!({
                "kind": "window", "window": "Notepad", "operation": operation
            }))
            .map(|action| action.permissions())
        };
        assert_eq!(permission("close").unwrap(), &["apps"]);
        assert_eq!(permission("show").unwrap(), &["screen"]);
        assert!(permission("kill").is_err());
        assert!(app_windows()
            .unwrap()
            .iter()
            .all(|(_, name)| name != "Program Manager"));
    }

    #[test]
    fn writes_base64() {
        for (bytes, text) in [("", ""), ("f", "Zg=="), ("fo", "Zm8="), ("foo", "Zm9v"), ("foobar", "Zm9vYmFy")] {
            assert_eq!(base64(bytes.as_bytes()), text);
        }
    }

    #[test]
    fn captures_a_smaller_picture_of_the_screen() {
        let picture = capture_screen(Some(320)).unwrap();
        let number = |at: usize| i32::from_le_bytes(picture[at..at + 4].try_into().unwrap());
        assert_eq!(&picture[..2], b"BM");
        assert_eq!(number(2) as usize, picture.len());
        assert_eq!(number(18), 320);
        assert!(number(22) > 0);
    }

    #[test]
    fn validates_sensitive_action_categories() {
        let action: ConsoleAction =
            serde_json::from_str(r#"{"kind":"click","window":"Notepad","control":"Save"}"#)
                .unwrap();
        assert_eq!(action.permissions(), &["input", "sensitive"]);
        assert!(serde_json::from_str::<ConsoleAction>(r#"{"kind":"execute_command"}"#).is_err());
    }

    #[test]
    fn rejects_workspace_escape_and_stream_paths_before_opening_files() {
        let settings = serde_json::json!({});
        for path in [
            "../outside.txt",
            "C:/outside.txt",
            "notes.txt:stream",
            "//host/share/file.txt",
        ] {
            assert_eq!(
                read_workspace_file(&settings, path).unwrap_err(),
                "Use a relative file path inside the approved workspace."
            );
        }
    }
}
