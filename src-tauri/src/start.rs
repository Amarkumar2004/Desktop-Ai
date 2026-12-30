//! The first moments of SUSI. Its server needs a few seconds, and after an update up to a minute, because
//! Windows checks every new file. So the window is there at once and says what is going on.

use super::backend::{Supervisor, PORT};
use std::error::Error;
use std::sync::Arc;
use std::time::Duration;
use tauri::http::{Request, Response, ResponseBuilder};
use tauri::{App, AppHandle, Manager, Window, WindowBuilder, WindowUrl};

/// These pages are part of the program, because nothing else can be loaded yet.
pub(super) const SCHEME: &str = "susi";

pub(super) fn page(_: &AppHandle, request: &Request) -> Result<Response, Box<dyn Error>> {
    let (kind, body): (&str, &[u8]) = match request.uri().rsplit('/').next() {
        Some("logo.png") => ("image/png", include_bytes!("../icons/128x128.png")),
        Some("susi.svg") => ("image/svg+xml", include_bytes!("../../public/susi-icon.svg")),
        Some("small") => ("text/html", include_bytes!("small.html")),
        _ => ("text/html", include_bytes!("start.html")),
    };
    ResponseBuilder::new().mimetype(kind).body(body.to_vec())
}

/// Opens the window and shows SUSI in it as soon as the server answers.
pub(super) fn open(app: &App, supervisor: Arc<Supervisor>) -> Result<Window, Box<dyn Error>> {
    // The dashboard is made for the whole screen. The size is for whoever makes the window smaller.
    let window = |url| {
        WindowBuilder::new(app, "main", url).title(super::WINDOW_TITLE).inner_size(1280.0, 760.0).maximized(true).build()
    };
    // During development the server runs already.
    if !cfg!(feature = "custom-protocol") {
        return Ok(window(WindowUrl::App("index.html".into()))?);
    }
    let resource_dir = app.path_resolver().resource_dir().ok_or("SUSI runtime folder could not be located.")?;
    let data_dir = super::desktop_data_dir()?;
    let window = window(WindowUrl::External(format!("{SCHEME}://localhost/").parse()?))?;
    let shown = window.clone();
    std::thread::spawn(move || {
        if let Err(error) = supervisor.start(resource_dir, data_dir) {
            super::show_error("SUSI AI could not start", &error.to_string());
            shown.app_handle().exit(1);
            return;
        }
        // The first page may still be loading. Then it takes a second try.
        while shown.is_visible().is_ok() && shown.url().port() != Some(PORT) {
            let _ = shown.eval(&format!("location.replace('http://127.0.0.1:{PORT}/')"));
            std::thread::sleep(Duration::from_millis(400));
        }
    });
    Ok(window)
}
