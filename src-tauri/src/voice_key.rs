//! Ctrl+Alt+S turns the microphone of SUSI on and off, whatever app is in front.

use tauri::Window;
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::Input::KeyboardAndMouse::{RegisterHotKey, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT};
use windows::Win32::UI::WindowsAndMessaging::{GetMessageW, MSG, WM_HOTKEY};

/// What the page is told. It then starts, interrupts or stops, whatever makes sense now.
pub(super) const PRESS: &str = "window.dispatchEvent(new Event('susi-voice-key'))";

/// The page of SUSI does the rest, if somebody is signed in.
pub(super) fn follow(window: Window) {
    std::thread::spawn(move || unsafe {
        // Another app may have this key already. Then the button in SUSI is still there.
        if RegisterHotKey(HWND(0), 1, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, u32::from(b'S')).is_err() {
            return;
        }
        let mut message = MSG::default();
        while GetMessageW(&mut message, HWND(0), 0, 0).0 > 0 {
            if message.message == WM_HOTKEY && window.eval(PRESS).is_err() {
                return;
            }
        }
    });
}
