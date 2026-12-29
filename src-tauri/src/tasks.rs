//! The work of the team, as far as Windows is concerned: news while another window is in front,
//! and a question before the window is closed and work in progress would be cut off.

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use tauri::{GlobalWindowEvent, Manager, State, UserAttentionType, Window, WindowEvent};
use windows::core::{IInspectable, HSTRING};
use windows::Data::Xml::Dom::XmlDocument;
use windows::Foundation::TypedEventHandler;
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, IDYES, MB_DEFBUTTON2, MB_ICONQUESTION, MB_YESNO};
use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};

/// The identifier in tauri.conf.json. Windows knows the app by it from the shortcut in the start menu.
const APP_ID: &str = "com.susi.ai";

#[derive(Default)]
pub(super) struct RunningTasks {
    count: AtomicUsize,
    asking: AtomicBool,
}

#[tauri::command]
pub(super) fn set_running_tasks(count: usize, tasks: State<RunningTasks>) {
    tasks.count.store(count, Ordering::SeqCst);
}

/// The team works in this program, so closing the window stops it.
pub(super) fn ask_before_closing(event: GlobalWindowEvent) {
    let WindowEvent::CloseRequested { api, .. } = event.event() else { return };
    let window = event.window().clone();
    let tasks = window.state::<RunningTasks>();
    let count = tasks.count.load(Ordering::SeqCst);
    if window.label() != "main" || count == 0 {
        return;
    }
    api.prevent_close();
    if tasks.asking.swap(true, Ordering::SeqCst) {
        return;
    }
    // In a thread, so the page goes on while the question is open.
    std::thread::spawn(move || {
        let work = if count == 1 { "a task".into() } else { format!("{count} tasks") };
        let question = format!(
            "The team is still working on {work}.\n\nClose SUSI and stop the work? You can continue it the next time."
        );
        let owner = HWND(window.hwnd().map_or(0, |handle| handle.0));
        let answer = unsafe {
            MessageBoxW(owner, &HSTRING::from(question), &HSTRING::from(super::WINDOW_TITLE), MB_YESNO | MB_ICONQUESTION | MB_DEFBUTTON2)
        };
        window.state::<RunningTasks>().asking.store(false, Ordering::SeqCst);
        if answer == IDYES {
            let _ = window.close();
        }
    });
}

/// Whoever looks at SUSI sees the news there already.
#[tauri::command]
pub(super) fn show_news(window: Window, title: String, text: String) -> Result<(), String> {
    if window.is_focused().unwrap_or(false) {
        return Ok(());
    }
    let _ = window.request_user_attention(Some(UserAttentionType::Informational));
    notify(window, &title, &text).map_err(|error| error.message().to_string())
}

/// A notification without a sound. A click on it brings the window to the front.
fn notify(window: Window, title: &str, text: &str) -> windows::core::Result<()> {
    let content = XmlDocument::new()?;
    content.LoadXml(&HSTRING::from(
        r#"<toast><visual><binding template="ToastGeneric"><text/><text/></binding></visual><audio silent="true"/></toast>"#,
    ))?;
    let lines = content.GetElementsByTagName(&HSTRING::from("text"))?;
    lines.Item(0)?.SetInnerText(&HSTRING::from(title))?;
    lines.Item(1)?.SetInnerText(&HSTRING::from(text))?;
    let news = ToastNotification::CreateToastNotification(&content)?;
    news.Activated(&TypedEventHandler::<ToastNotification, IInspectable>::new(move |_, _| {
        let _ = window.unminimize();
        let _ = window.set_focus();
        Ok(())
    }))?;
    ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(APP_ID))?.Show(&news)
}
