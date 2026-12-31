//! While the window of SUSI is minimised, her face stays at the top of the screen. It shows whether she listens,
//! works or speaks. A click turns the microphone on and off, like Ctrl+Alt+S.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::scope::ipc::RemoteDomainAccessScope;
use tauri::{AppHandle, GlobalWindowEvent, LogicalSize, Manager, State, Window, WindowBuilder, WindowEvent, WindowUrl};
use windows::Win32::Foundation::HWND;
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromWindow, HMONITOR, MONITORINFO, MONITOR_DEFAULTTONEAREST, MONITOR_DEFAULTTONULL,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, ShowWindow, GWL_EXSTYLE, HWND_TOPMOST, SWP_NOACTIVATE,
    SWP_NOSIZE, SW_HIDE, SW_SHOWNOACTIVATE, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
};

const LABEL: &str = "small";
/// The face and the ring around it, in the pixels of a screen without zoom.
const SIZE: f64 = 92.0;
const STATES: [&str; 5] = ["idle", "listening", "thinking", "speaking", "error"];

#[derive(Default)]
pub(super) struct SmallSusi {
    /// What the voice does. Nothing while nobody is signed in, or if the user does not want the small window.
    voice: Mutex<Option<String>>,
    /// The small window is being made, or its page is still loading.
    loading: AtomicBool,
    /// It has got its first place on the screen.
    placed: AtomicBool,
}

/// The page of the small window may only call the commands of this program, not the rest of Tauri.
pub(super) fn allow(app: &AppHandle) {
    let scope = RemoteDomainAccessScope::new(format!("{}.localhost", super::start::SCHEME)).add_window(LABEL);
    app.ipc_scope().configure_remote_access(scope);
}

/// Minimising and restoring both change the size of the window.
pub(super) fn follow(event: &GlobalWindowEvent) {
    let window = event.window();
    if window.label() != "main" {
        return;
    }
    match event.event() {
        WindowEvent::Resized(_) => refresh(&window.app_handle()),
        // The program ends with its last window.
        WindowEvent::Destroyed => {
            if let Some(small) = window.app_handle().get_window(LABEL) {
                let _ = small.close();
            }
        }
        _ => {}
    }
}

fn handle(window: &Window) -> HWND {
    HWND(window.hwnd().map_or(0, |handle| handle.0))
}

/// Shows or hides the small window, whatever is right now.
fn refresh(app: &AppHandle) {
    let small = app.state::<SmallSusi>();
    let minimized = app.get_window("main").is_some_and(|main| main.is_minimized().unwrap_or(false));
    let wanted = minimized && small.voice.lock().is_ok_and(|voice| voice.is_some());
    match app.get_window(LABEL) {
        Some(_) if small.loading.load(Ordering::SeqCst) => {}
        Some(window) if wanted => {
            place(app, &window);
            // The app that the user goes on with keeps the keyboard.
            unsafe { ShowWindow(handle(&window), SW_SHOWNOACTIVATE) };
        }
        Some(window) => {
            unsafe { ShowWindow(handle(&window), SW_HIDE) };
        }
        None if wanted && !small.loading.swap(true, Ordering::SeqCst) => {
            let app = app.clone();
            // In a thread, because a window cannot be made while another one is being asked something.
            std::thread::spawn(move || {
                if make(&app).is_err() {
                    app.state::<SmallSusi>().loading.store(false, Ordering::SeqCst);
                }
            });
        }
        None => {}
    }
}

fn make(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let page = format!("{}://localhost/small", super::start::SCHEME).parse()?;
    let window = WindowBuilder::new(app, LABEL, WindowUrl::External(page))
        // Not the title of the main window, which a second start of the app looks for.
        .title("Small SUSI")
        .inner_size(SIZE, SIZE)
        .min_inner_size(SIZE, SIZE)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .visible(false)
        .build()?;
    // Not in Alt+Tab, and a click on it leaves the keyboard where it is.
    unsafe {
        let style = GetWindowLongPtrW(handle(&window), GWL_EXSTYLE);
        let more = (WS_EX_NOACTIVATE.0 | WS_EX_TOOLWINDOW.0) as isize;
        SetWindowLongPtrW(handle(&window), GWL_EXSTYLE, style | more);
    }
    // Windows makes every new window at least as wide as a title with its buttons.
    window.set_size(LogicalSize::new(SIZE, SIZE))?;
    Ok(())
}

/// The first place is the middle of the upper edge. After that it stays where the user has moved it,
/// unless that screen is gone.
fn place(app: &AppHandle, window: &Window) {
    let small = app.state::<SmallSusi>();
    let known = small.placed.load(Ordering::SeqCst);
    if known && unsafe { MonitorFromWindow(handle(window), MONITOR_DEFAULTTONULL) } != HMONITOR(0) {
        return;
    }
    let (Some(main), Ok(size)) = (app.get_window("main"), window.outer_size()) else { return };
    let mut screen = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
    unsafe {
        if !GetMonitorInfoW(MonitorFromWindow(handle(&main), MONITOR_DEFAULTTONEAREST), &mut screen).as_bool() {
            return;
        }
        let left = (screen.rcWork.left + screen.rcWork.right - size.width as i32) / 2;
        let moved = SetWindowPos(handle(window), HWND_TOPMOST, left, screen.rcWork.top, 0, 0, SWP_NOACTIVATE | SWP_NOSIZE);
        small.placed.store(moved.is_ok(), Ordering::SeqCst);
    }
}

fn draw(window: &Window, state: &str, level: f32) {
    let _ = window.eval(&format!("show('{state}', {:.2})", level.clamp(0.0, 1.0)));
}

/// The page of SUSI tells what the voice does. The level is how loud the user is, from 0 to 1.
#[tauri::command]
pub(super) fn show_voice(app: AppHandle, state: Option<String>, level: f32, small: State<SmallSusi>) {
    let state = state.filter(|state| STATES.contains(&state.as_str()));
    let changed = small.voice.lock().map_or(false, |mut voice| {
        let changed = voice.is_some() != state.is_some();
        voice.clone_from(&state);
        changed
    });
    if let (Some(state), Some(window)) = (state, app.get_window(LABEL)) {
        draw(&window, &state, level);
    }
    if changed {
        refresh(&app);
    }
}

/// The page of the small window is drawn, so it can be shown.
#[tauri::command]
pub(super) fn small_ready(app: AppHandle, window: Window, small: State<SmallSusi>) {
    if let Some(state) = small.voice.lock().ok().and_then(|voice| voice.clone()) {
        draw(&window, &state, 0.0);
    }
    small.loading.store(false, Ordering::SeqCst);
    refresh(&app);
}

#[tauri::command]
pub(super) fn small_talk(app: AppHandle) {
    if let Some(main) = app.get_window("main") {
        let _ = main.eval(super::voice_key::PRESS);
    }
}

#[tauri::command]
pub(super) fn small_open(app: AppHandle) {
    if let Some(main) = app.get_window("main") {
        super::focus_auth_window(main);
    }
}

#[tauri::command]
pub(super) fn small_move(window: Window) {
    let _ = window.start_dragging();
}
