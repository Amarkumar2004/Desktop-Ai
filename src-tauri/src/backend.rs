//! The local server of SUSI. It starts with the window, is started again when it breaks off, and never
//! outlives the window.

use std::collections::BTreeMap;
use std::error::Error;
use std::fs::{File, OpenOptions};
use std::io::Write;
use std::net::{SocketAddr, TcpStream};
use std::os::windows::io::AsRawHandle;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use sysinfo::System;
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS, HANDLE};
use windows::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK,
};
use windows::Win32::System::Threading::CreateMutexW;
use windows::Win32::UI::WindowsAndMessaging::{
    FindWindowW, IsIconic, SetForegroundWindow, ShowWindow, SW_RESTORE, SW_SHOW,
};

pub(super) const PORT: u16 = 32149;
const WHISPER_PORT: u16 = 8080;
const CREATE_NO_WINDOW: u32 = 0x08000000;

const LOOK_EVERY: Duration = Duration::from_secs(2);
/// A server that breaks off more often than this has a problem that another start does not solve.
const MAX_RESTARTS: usize = 5;
const RESTART_PERIOD: Duration = Duration::from_secs(600);

/// True when SUSI is open already. Its window comes to the front then.
pub(super) fn show_open_window(title: &str) -> bool {
    let title: Vec<u16> = title.encode_utf16().chain([0]).collect();
    unsafe {
        // Windows keeps the mark until this program ends.
        if CreateMutexW(None, false, w!("Local\\com.susi.ai.open")).is_err()
            || !GetLastError().is_err_and(|error| error.code() == ERROR_ALREADY_EXISTS.to_hresult())
        {
            return false;
        }
        // With the class, because a folder in the Explorer can have the same title.
        let window = FindWindowW(w!("Window Class"), PCWSTR(title.as_ptr()));
        if window.0 != 0 {
            ShowWindow(window, if IsIconic(window).as_bool() { SW_RESTORE } else { SW_SHOW });
            SetForegroundWindow(window);
        }
    }
    true
}

fn is_listening(port: u16) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    TcpStream::connect_timeout(&addr, Duration::from_millis(300)).is_ok()
}

/// Tauri can name a folder in the long form of Windows. Node expects an ordinary path with a drive.
fn ordinary(path: PathBuf) -> PathBuf {
    path.to_str()
        .and_then(|value| value.strip_prefix(r"\\?\"))
        .filter(|value| value.as_bytes().get(1) == Some(&b':'))
        .map(PathBuf::from)
        .unwrap_or(path)
}

/// Versions up to 0.1.23 left their server running when they broke off. It would keep the port.
fn end_left_over(node: &Path) {
    let same = |path: &Path| ordinary(path.into()).to_string_lossy().eq_ignore_ascii_case(&node.to_string_lossy());
    let mut system = System::new();
    system.refresh_processes();
    for process in system.processes().values() {
        if process.exe().is_some_and(same) && process.kill() {
            process.wait();
        }
    }
}

/// The server keeps finished pages in its own folder, and an update leaves them there.
/// The new version would go on showing the pages of the version before.
fn forget_old_pages(runtime: &Path) {
    let _ = std::fs::remove_dir_all(runtime.join(".next-desktop").join("server").join("route-cache"));
}

/// Windows ends the programs in it as soon as SUSI is gone, also after a crash.
#[derive(Clone, Copy)]
struct Job(HANDLE);

impl Job {
    fn new() -> Option<Self> {
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        // Apps that the server opens for the user are not part of it and stay open.
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK;
        unsafe {
            let job = CreateJobObjectW(None, PCWSTR::null()).ok()?;
            SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                std::ptr::from_ref(&limits).cast(),
                std::mem::size_of_val(&limits) as u32,
            )
            .ok()?;
            Some(Self(job))
        }
    }

    fn add(self, child: &Child) {
        // SUSI also works without it.
        let _ = unsafe { AssignProcessToJobObject(self.0, HANDLE(child.as_raw_handle() as isize)) };
    }
}

fn end(child: &Mutex<Option<Child>>) {
    if let Some(mut child) = child.lock().expect("process lock poisoned").take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

struct Server {
    runtime: PathBuf,
    data_dir: PathBuf,
    public_config: BTreeMap<String, String>,
    bootstrap: String,
    job: Option<Job>,
}

impl Server {
    /// Starts the server and waits until it answers.
    fn launch(&self, log: File) -> Result<Child, Box<dyn Error>> {
        let mut child = Command::new(self.runtime.join("node.exe"))
            .arg("server.js")
            .current_dir(&self.runtime)
            .envs(&self.public_config)
            .env("SUSI_BOOTSTRAP_SECRET", &self.bootstrap)
            .env("PORT", PORT.to_string())
            .env("HOSTNAME", "127.0.0.1")
            .env("NODE_ENV", "production")
            .env("SUSI_MANAGED_DESKTOP", "1")
            .env("SUSI_DESKTOP_DATA_DIR", &self.data_dir)
            .stdout(log.try_clone()?)
            .stderr(log)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()?;
        if let Some(job) = self.job {
            job.add(&child);
        }
        let deadline = Instant::now() + Duration::from_secs(90);
        while Instant::now() < deadline {
            if let Some(status) = child.try_wait()? {
                return Err(format!("SUSI backend stopped ({status}). See desktop-startup.log in %LOCALAPPDATA%\\.susi.").into());
            }
            if is_listening(PORT) {
                return Ok(child);
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        let _ = child.kill();
        let _ = child.wait();
        Err("SUSI backend did not start. See desktop-startup.log in %LOCALAPPDATA%\\.susi.".into())
    }

    fn log(&self) -> PathBuf {
        self.data_dir.join("desktop-startup.log")
    }

    fn launch_again(&self) -> Result<Child, Box<dyn Error>> {
        let mut log = OpenOptions::new().create(true).append(true).open(self.log())?;
        writeln!(log, "\nThe SUSI backend has stopped and is started again.")?;
        self.launch(log)
    }
}

#[derive(Default)]
pub(super) struct Supervisor {
    server: Mutex<Option<Child>>,
    whisper: Mutex<Option<Child>>,
    closing: AtomicBool,
}

impl Supervisor {
    pub(super) fn start(self: &Arc<Self>, resource_dir: PathBuf, data_dir: PathBuf) -> Result<(), Box<dyn Error>> {
        let runtime = ordinary(resource_dir.join("desktop-runtime"));
        end_left_over(&runtime.join("node.exe"));
        if is_listening(PORT) {
            return Err(format!("Another program uses port {PORT}. Restart the computer and open SUSI again.").into());
        }
        forget_old_pages(&runtime);
        std::fs::create_dir_all(&data_dir)?;
        let mut public_config: BTreeMap<String, String> =
            serde_json::from_slice(&std::fs::read(runtime.join("public-config.json"))?)?;
        public_config.retain(|name, _| matches!(
            name.as_str(), "NEXT_PUBLIC_SUPABASE_URL" | "NEXT_PUBLIC_SUPABASE_ANON_KEY" | "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"
        ));
        let server = Arc::new(Server {
            bootstrap: load_or_create_bootstrap(&data_dir)?,
            runtime,
            data_dir,
            public_config,
            job: Job::new(),
        });
        // What the last start said is still there after a crash.
        let _ = std::fs::rename(server.log(), server.data_dir.join("desktop-startup.previous.log"));
        let child = server.launch(File::create(server.log())?)?;
        self.keep(&self.server, child);

        let (supervisor, watched) = (self.clone(), server.clone());
        std::thread::spawn(move || supervisor.watch(&watched));
        // Loading a speech model takes a while, and the window does not need to wait for it.
        let supervisor = self.clone();
        std::thread::spawn(move || supervisor.start_whisper(&server));
        Ok(())
    }

    /// Without its server the window would be useless.
    fn watch(&self, server: &Server) {
        let mut restarts: Vec<Instant> = Vec::new();
        while !self.closing.load(Ordering::SeqCst) {
            std::thread::sleep(LOOK_EVERY);
            let running = match self.server.lock().expect("process lock poisoned").as_mut() {
                Some(child) => matches!(child.try_wait(), Ok(None)),
                None => return,
            };
            if running {
                continue;
            }
            restarts.retain(|at| at.elapsed() < RESTART_PERIOD);
            if restarts.len() == MAX_RESTARTS {
                super::show_error(
                    "SUSI AI has stopped",
                    "The local server of SUSI breaks off again and again. Restart the computer and open SUSI once more.\n\nWhat it said last is in desktop-startup.log in %LOCALAPPDATA%\\.susi.",
                );
                return;
            }
            restarts.push(Instant::now());
            if let Ok(child) = server.launch_again() {
                self.keep(&self.server, child);
            }
        }
    }

    /// SUSI may have been closed while the program was starting.
    fn keep(&self, place: &Mutex<Option<Child>>, child: Child) {
        *place.lock().expect("process lock poisoned") = Some(child);
        if self.closing.load(Ordering::SeqCst) {
            end(place);
        }
    }

    /// Speech recognition on this computer, if the user has set it up.
    fn start_whisper(&self, server: &Server) {
        let root = server.data_dir.join("whisper");
        let cpu = root.join("Release").join("whisper-server.exe");
        let cuda = root.join("cuda").join("Release").join("whisper-server.exe");
        if is_listening(WHISPER_PORT) {
            return;
        }
        let Ok(log) = File::create(server.data_dir.join("whisper-startup.log")) else { return };
        let threads = std::thread::available_parallelism()
            .map_or(4, |count| count.get().min(6))
            .to_string();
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
            let (Ok(out), Ok(err)) = (log.try_clone(), log.try_clone()) else { return };
            let mut command = Command::new(executable);
            command.arg("--model").arg(model)
                .args(["--host", "127.0.0.1", "--port", &WHISPER_PORT.to_string(), "--threads", &threads]);
            if !accelerated {
                command.arg("--no-gpu");
            }
            let Ok(mut child) = command.current_dir(&root).stdout(out).stderr(err).creation_flags(CREATE_NO_WINDOW).spawn()
            else {
                continue;
            };
            if let Some(job) = server.job {
                job.add(&child);
            }
            let deadline = Instant::now() + Duration::from_secs(if accelerated { 15 } else { 8 });
            while Instant::now() < deadline && matches!(child.try_wait(), Ok(None)) {
                if is_listening(WHISPER_PORT) {
                    self.keep(&self.whisper, child);
                    return;
                }
                if self.closing.load(Ordering::SeqCst) {
                    break;
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            let _ = child.kill();
            let _ = child.wait();
            if self.closing.load(Ordering::SeqCst) {
                return;
            }
        }
    }

    pub(super) fn stop(&self) {
        self.closing.store(true, Ordering::SeqCst);
        end(&self.server);
        end(&self.whisper);
    }
}

/// The secret by which the server knows the window. It is made once for each computer.
fn load_or_create_bootstrap(data_dir: &Path) -> Result<String, Box<dyn Error>> {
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
