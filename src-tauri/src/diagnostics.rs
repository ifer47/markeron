use std::collections::VecDeque;
use std::fs::{self, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use time::macros::format_description;
use time::OffsetDateTime;
use tracing::{info, warn};
use tracing_subscriber::fmt::MakeWriter;
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};

use crate::config::{lock_or_recover, AppState};
use crate::error::{AppError, AppResult};
use crate::overlay;

const LOG_TAIL_BYTES: u64 = 96 * 1024;
const EVENTS_FILE_TAIL_BYTES: u64 = 512 * 1024;
const EVENTS_FILE_MAX_BYTES: u64 = 2 * 1024 * 1024;
const MAX_PRIORITY_EVENTS: usize = 300;
const MAX_POINTER_EVENTS: usize = 50;
const MAX_NOISE_EVENTS: usize = 40;
const GITHUB_ISSUE_REPO: &str = "https://github.com/ifer47/markeron/issues/new";
const EVENTS_FILE_NAME: &str = "diagnostics.jsonl";

static EVENTS_PATH: OnceLock<PathBuf> = OnceLock::new();
static EVENTS_FILE_LOCK: Mutex<()> = Mutex::new(());
static SESSION_STARTED_AT_MS: OnceLock<u64> = OnceLock::new();
static SHORTCUT_STATUSES: OnceLock<Mutex<Vec<ShortcutStatus>>> = OnceLock::new();
static LOG_WRITER: OnceLock<Arc<Mutex<tracing_appender::rolling::RollingFileAppender>>> =
    OnceLock::new();

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticEvent {
    pub ts: u64,
    pub level: String,
    pub category: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticSummary {
    pub total: usize,
    pub errors: usize,
    pub warnings: usize,
    pub sessions: usize,
    pub actions: usize,
    pub pointers: usize,
    pub other: usize,
    /// Events recorded after this process started (excludes hydrated history).
    pub since_launch: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    pub name: Option<String>,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
    pub is_primary: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowStateInfo {
    pub label: String,
    pub visible: bool,
    pub focused: bool,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutStatus {
    pub name: String,
    pub binding: String,
    pub registered: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticBundle {
    pub exported_at: String,
    pub session_started_at_ms: u64,
    pub uptime_secs: u64,
    pub app_version: String,
    pub app_identifier: String,
    pub platform: String,
    pub arch: String,
    pub os_version: Option<String>,
    pub webview_version: Option<String>,
    pub is_portable: bool,
    pub locale: Option<String>,
    pub overlay_mode: String,
    pub whiteboard_mode: bool,
    pub monitors: Vec<MonitorInfo>,
    pub windows: Vec<WindowStateInfo>,
    pub shortcut_statuses: Vec<ShortcutStatus>,
    pub config: Value,
    pub description: Option<String>,
    pub summary: DiagnosticSummary,
    pub frontend_events: Vec<DiagnosticEvent>,
    pub log_tail: String,
}

#[derive(Debug, Default)]
pub struct DiagnosticBuffer {
    priority: VecDeque<DiagnosticEvent>,
    pointer: VecDeque<DiagnosticEvent>,
    /// console / uncaught runtime noise — capped separately so it cannot crowd out actions.
    noise: VecDeque<DiagnosticEvent>,
}

impl DiagnosticBuffer {
    pub fn push(&mut self, event: DiagnosticEvent) {
        if is_pointer_event(&event) {
            self.pointer.push_back(event);
            while self.pointer.len() > MAX_POINTER_EVENTS {
                self.pointer.pop_front();
            }
        } else if is_noise_event(&event) {
            self.noise.push_back(event);
            while self.noise.len() > MAX_NOISE_EVENTS {
                self.noise.pop_front();
            }
        } else {
            self.priority.push_back(event);
            while self.priority.len() > MAX_PRIORITY_EVENTS {
                self.priority.pop_front();
            }
        }
    }

    pub fn clear(&mut self) {
        self.priority.clear();
        self.pointer.clear();
        self.noise.clear();
    }

    pub fn snapshot(&self) -> Vec<DiagnosticEvent> {
        let mut events: Vec<DiagnosticEvent> = self
            .priority
            .iter()
            .chain(self.pointer.iter())
            .chain(self.noise.iter())
            .cloned()
            .collect();
        events.sort_by_key(|event| event.ts);
        events
    }

    pub fn summary(&self) -> DiagnosticSummary {
        summarize_events_since(
            self.priority
                .iter()
                .chain(self.pointer.iter())
                .chain(self.noise.iter()),
            session_started_at_ms(),
        )
    }
}

fn is_pointer_event(event: &DiagnosticEvent) -> bool {
    event.category == "pointer"
}

fn is_noise_event(event: &DiagnosticEvent) -> bool {
    matches!(event.category.as_str(), "console" | "runtime")
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn session_started_at_ms() -> u64 {
    *SESSION_STARTED_AT_MS.get_or_init(now_ms)
}

fn mark_session_started() {
    let _ = SESSION_STARTED_AT_MS.set(now_ms());
}

fn summarize_events_since<'a>(
    events: impl Iterator<Item = &'a DiagnosticEvent>,
    started_at_ms: u64,
) -> DiagnosticSummary {
    let mut summary = DiagnosticSummary::default();
    for event in events {
        summary.total += 1;
        if event.ts >= started_at_ms {
            summary.since_launch += 1;
        }
        match event.level.as_str() {
            "error" => summary.errors += 1,
            "warn" => summary.warnings += 1,
            _ => {}
        }
        match event.category.as_str() {
            "session" => summary.sessions += 1,
            "action" => summary.actions += 1,
            "pointer" => summary.pointers += 1,
            _ => summary.other += 1,
        }
    }
    summary
}

#[cfg(test)]
fn summarize_events<'a>(events: impl Iterator<Item = &'a DiagnosticEvent>) -> DiagnosticSummary {
    summarize_events_since(events, 0)
}

pub fn set_shortcut_statuses(statuses: Vec<ShortcutStatus>) {
    let store = SHORTCUT_STATUSES.get_or_init(|| Mutex::new(Vec::new()));
    let mut guard = store
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    *guard = statuses;
}

pub fn shortcut_statuses() -> Vec<ShortcutStatus> {
    let Some(store) = SHORTCUT_STATUSES.get() else {
        return Vec::new();
    };
    store
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone()
}

fn truncate_chars(input: &str, max_chars: usize) -> String {
    let mut chars = input.chars();
    let taken: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        format!("{taken}…")
    } else {
        taken
    }
}

#[allow(dead_code)]
pub struct LogGuard;

/// Synchronous flushing wrapper around `RollingFileAppender` so logs are never
/// lost in a background channel when exporting diagnostics or during a panic.
#[derive(Clone)]
struct SyncRollingWriter(Arc<Mutex<tracing_appender::rolling::RollingFileAppender>>);

struct SyncRollingGuard<'a>(
    std::sync::MutexGuard<'a, tracing_appender::rolling::RollingFileAppender>,
);

impl Write for SyncRollingGuard<'_> {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0.write(buf)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.0.flush()
    }
}

impl Drop for SyncRollingGuard<'_> {
    fn drop(&mut self) {
        let _ = self.0.flush();
    }
}

impl<'a> MakeWriter<'a> for SyncRollingWriter {
    type Writer = SyncRollingGuard<'a>;

    fn make_writer(&'a self) -> Self::Writer {
        SyncRollingGuard(
            self.0
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner()),
        )
    }
}

fn install_panic_hook() {
    let prev = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let thread = std::thread::current();
        let thread_name = thread.name().unwrap_or("unnamed");
        let location = info
            .location()
            .map(|loc| format!("{}:{}:{}", loc.file(), loc.line(), loc.column()))
            .unwrap_or_else(|| "unknown".to_string());
        let payload = if let Some(s) = info.payload().downcast_ref::<&str>() {
            (*s).to_string()
        } else if let Some(s) = info.payload().downcast_ref::<String>() {
            s.clone()
        } else {
            "non-string panic payload".to_string()
        };
        let backtrace = std::backtrace::Backtrace::capture();
        let line =
            format!("[PANIC] thread='{thread_name}' at {location}: {payload}\n{backtrace}\n");
        // Use try_lock() so a panic while holding the writer or events-file mutex
        // never deadlocks the process.
        if let Some(writer) = LOG_WRITER.get() {
            if let Ok(mut guard) = writer.try_lock() {
                let _ = guard.write_all(line.as_bytes());
                let _ = guard.flush();
            }
        }
        try_persist_event_line(&DiagnosticEvent {
            ts: now_ms(),
            level: "error".to_string(),
            category: "panic".to_string(),
            message: format!(
                "PANIC on '{thread_name}': {}",
                truncate_chars(&payload, 180)
            ),
            detail: Some(serde_json::json!({
                "thread": thread_name,
                "location": location,
            })),
        });
        prev(info);
    }));
}

pub fn log_dir(app: &AppHandle) -> AppResult<PathBuf> {
    let logs = if let Some(data) = crate::portable::data_dir() {
        data.join("logs")
    } else {
        let dir = app
            .path()
            .app_log_dir()
            .map_err(|e| AppError::Other(e.to_string()))?;
        dir.join("logs")
    };
    fs::create_dir_all(&logs).map_err(|e| AppError::Other(e.to_string()))?;
    Ok(logs)
}

pub fn events_path() -> Option<&'static Path> {
    EVENTS_PATH.get().map(PathBuf::as_path)
}

/// How long after an update the leftover installer is still considered "this run".
#[cfg(target_os = "windows")]
const UPDATER_TIMING_WINDOW_SECS: u64 = 30 * 60;

/// Log the update handoff timeline so a slow in-app update can be measured from
/// an exported diagnostics bundle instead of guessed.
///
/// `windows/hooks.nsh` records when the installer's install section started
/// (file mtime). The updater also leaves the downloaded installer in `%TEMP%`;
/// its mtime is when the app handed off. Both are logged relative to this
/// launch, and the marker is consumed so it is only reported once.
#[cfg(target_os = "windows")]
pub fn log_updater_timing(app: &AppHandle) {
    let Ok(logs) = log_dir(app) else {
        return;
    };

    let marker = logs.join("updater-timing.log");
    if let Ok(meta) = fs::metadata(&marker) {
        let line = fs::read_to_string(&marker)
            .ok()
            .and_then(|text| {
                text.lines()
                    .rev()
                    .find(|line| !line.trim().is_empty())
                    .map(str::trim)
                    .map(str::to_owned)
            })
            .unwrap_or_default();
        if let Ok(modified) = meta.modified() {
            info!(
                "Updater installer started {}s before this launch ({})",
                secs_ago(modified),
                line
            );
        }
        let _ = fs::remove_file(&marker);
    }

    if let Some(installer) = newest_updater_installer() {
        if let Ok(modified) = installer.metadata().and_then(|meta| meta.modified()) {
            let secs = secs_ago(modified);
            if secs <= UPDATER_TIMING_WINDOW_SECS {
                info!(
                    "Updater installer downloaded {}s before this launch ({})",
                    secs,
                    installer.display()
                );
            }
        }
    }
}

#[cfg(target_os = "windows")]
fn secs_ago(at: std::time::SystemTime) -> u64 {
    std::time::SystemTime::now()
        .duration_since(at)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or(0)
}

/// Newest `MarkerOn-<version>-updater-*` installer left behind in `%TEMP%`
/// (the updater calls `process::exit`, so it never cleans them up).
#[cfg(target_os = "windows")]
fn newest_updater_installer() -> Option<PathBuf> {
    let mut newest: Option<(std::time::SystemTime, PathBuf)> = None;
    for entry in fs::read_dir(std::env::temp_dir()).ok()?.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if !name.starts_with("MarkerOn-") || !name.contains("-updater-") {
            continue;
        }
        let Ok(files) = fs::read_dir(entry.path()) else {
            continue;
        };
        for file in files.flatten() {
            let path = file.path();
            if path.extension().and_then(|ext| ext.to_str()) != Some("exe") {
                continue;
            }
            let Ok(modified) = file.metadata().and_then(|meta| meta.modified()) else {
                continue;
            };
            if newest
                .as_ref()
                .is_none_or(|(current, _)| modified > *current)
            {
                newest = Some((modified, path));
            }
        }
    }
    newest.map(|(_, path)| path)
}

pub fn init_tracing(app: &AppHandle) -> AppResult<LogGuard> {
    let logs = log_dir(app)?;
    let events = logs.join(EVENTS_FILE_NAME);
    let _ = EVENTS_PATH.set(events);

    let file_appender = tracing_appender::rolling::RollingFileAppender::new(
        tracing_appender::rolling::Rotation::DAILY,
        &logs,
        "markeron.log",
    );
    let writer_arc = Arc::new(Mutex::new(file_appender));
    let _ = LOG_WRITER.set(writer_arc.clone());
    let sync_writer = SyncRollingWriter(writer_arc);
    let env_filter = tracing_subscriber::EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| "markeron=info".parse().unwrap());

    tracing_subscriber::registry()
        .with(env_filter)
        .with(tracing_subscriber::fmt::layer())
        .with(
            tracing_subscriber::fmt::layer()
                .with_ansi(false)
                .with_writer(sync_writer),
        )
        .init();

    install_panic_hook();
    info!("Diagnostic log directory: {}", logs.display());
    Ok(LogGuard)
}

/// Load persisted events into the in-memory buffer (survives crash → relaunch).
pub fn hydrate_from_disk(state: &AppState) {
    mark_session_started();
    let Some(path) = events_path() else {
        return;
    };
    // Hold the buffer lock for the whole hydrate so a concurrent append cannot
    // push then get wiped by clear(). File I/O uses the same lock order as append
    // (buffer → file) to avoid deadlock.
    let mut buffer = lock_or_recover(&state.diagnostic_events);
    let events = {
        let _file_guard = EVENTS_FILE_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        read_jsonl_tail(path, EVENTS_FILE_TAIL_BYTES)
    };
    if events.is_empty() {
        return;
    }
    buffer.clear();
    for event in events {
        buffer.push(event);
    }
    info!(
        "Hydrated {} diagnostic events from disk",
        buffer.summary().total
    );
}

const CAPTURE_BACKLOG: usize = 64;

fn enqueue_capture(queue: &mut VecDeque<DiagnosticEvent>, event: DiagnosticEvent) {
    let critical = |e: &DiagnosticEvent| matches!(e.level.as_str(), "error" | "warn");
    if queue.len() >= CAPTURE_BACKLOG {
        if !critical(&event) {
            return;
        }
        // Retain the newest failure even during a burst of errors.
        let index = queue.iter().position(|e| !critical(e)).unwrap_or(0);
        queue.remove(index);
    }
    queue.push_back(event);
}

pub fn append_event(state: &AppState, event: DiagnosticEvent) {
    if event.category == "capture" {
        // Never hold the queue lock across disk I/O.
        static QUEUE: Mutex<VecDeque<DiagnosticEvent>> = Mutex::new(VecDeque::new());
        static WRITER: Mutex<Option<std::thread::JoinHandle<()>>> = Mutex::new(None);
        if let Ok(mut buffer) = state.diagnostic_events.try_lock() {
            buffer.push(event.clone());
        }
        enqueue_capture(&mut lock_or_recover(&QUEUE), event);
        let mut writer = lock_or_recover(&WRITER);
        if writer.as_ref().is_none_or(|h| h.is_finished()) {
            *writer = std::thread::Builder::new()
                .name("markeron-capture-log".into())
                .spawn(|| loop {
                    let pending = lock_or_recover(&QUEUE).pop_front();
                    if let Some(event) = pending {
                        persist_event_line(&event);
                    } else {
                        std::thread::park();
                    }
                })
                .ok();
        }
        if let Some(handle) = writer.as_ref() {
            handle.thread().unpark();
        }
        return;
    }
    let mut buffer = lock_or_recover(&state.diagnostic_events);
    persist_event_line(&event);
    buffer.push(event);
}

pub fn log_backend_event(
    state: &AppState,
    category: &str,
    message: &str,
    detail: Option<Value>,
    level: &str,
) {
    append_event(
        state,
        DiagnosticEvent {
            ts: now_ms(),
            level: level.to_string(),
            category: category.to_string(),
            message: message.to_string(),
            detail,
        },
    );
}

pub fn snapshot_events(state: &AppState) -> Vec<DiagnosticEvent> {
    lock_or_recover(&state.diagnostic_events).snapshot()
}

pub fn event_summary(state: &AppState) -> DiagnosticSummary {
    lock_or_recover(&state.diagnostic_events).summary()
}

fn persist_event_line_inner(event: &DiagnosticEvent) {
    let Some(path) = events_path() else {
        return;
    };
    let Ok(line) = serde_json::to_string(event) else {
        return;
    };
    let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) else {
        return;
    };
    if writeln!(file, "{line}").is_err() {
        return;
    }
    drop(file);
    rotate_events_file_if_needed(path);
}

fn persist_event_line(event: &DiagnosticEvent) {
    let _file_guard = EVENTS_FILE_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    persist_event_line_inner(event);
}

fn try_persist_event_line(event: &DiagnosticEvent) {
    let Ok(_file_guard) = EVENTS_FILE_LOCK.try_lock() else {
        return;
    };
    persist_event_line_inner(event);
}

fn rotate_events_file_if_needed(path: &Path) {
    let Ok(meta) = fs::metadata(path) else {
        return;
    };
    if meta.len() <= EVENTS_FILE_MAX_BYTES {
        return;
    }
    let Ok(trimmed) = read_tail(path, EVENTS_FILE_TAIL_BYTES) else {
        return;
    };
    let _ = fs::write(path, trimmed);
}

fn read_jsonl_tail(path: &Path, max_bytes: u64) -> Vec<DiagnosticEvent> {
    let Ok(text) = read_tail(path, max_bytes) else {
        return Vec::new();
    };
    text.lines()
        .filter_map(|line| {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                return None;
            }
            serde_json::from_str::<DiagnosticEvent>(trimmed).ok()
        })
        .collect()
}

fn read_log_tail(dir: &Path) -> String {
    let mut candidates: Vec<PathBuf> = fs::read_dir(dir)
        .ok()
        .into_iter()
        .flatten()
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.path())
        .filter(|path| {
            path.is_file()
                && path
                    .file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| name.starts_with("markeron.log"))
        })
        .collect();
    candidates.sort();

    if candidates.is_empty() {
        return String::new();
    }

    // Read up to the latest 2 daily log files (oldest -> newest) so exports
    // right after midnight still carry the previous evening's context.
    let take_count = candidates.len().min(2);
    let slice = &candidates[candidates.len() - take_count..];
    let mut remaining = LOG_TAIL_BYTES;
    let mut chunks: Vec<String> = Vec::with_capacity(take_count);

    for path in slice.iter().rev() {
        if remaining == 0 {
            break;
        }
        let Ok(text) = read_tail(path, remaining) else {
            continue;
        };
        if text.is_empty() {
            continue;
        }
        let len = text.len() as u64;
        remaining = remaining.saturating_sub(len);
        chunks.push(text);
    }

    chunks.reverse();
    chunks.join("")
}

fn sanitize_home_dir(text: &str, home: &str, replacement: &str) -> String {
    let home = home.trim_end_matches(['\\', '/']);
    if home.is_empty() {
        return text.to_string();
    }
    #[cfg(target_os = "windows")]
    {
        let mut out = String::with_capacity(text.len());
        let mut rest = text;
        let home_lower = home.to_ascii_lowercase();
        let alt_home_lower = home_lower.replace('\\', "/");
        while !rest.is_empty() {
            let rest_lower = rest.to_ascii_lowercase();
            let pos1 = rest_lower.find(&home_lower);
            let pos2 = if alt_home_lower != home_lower {
                rest_lower.find(&alt_home_lower)
            } else {
                None
            };
            let next = match (pos1, pos2) {
                (Some(a), Some(b)) => Some(a.min(b)),
                (Some(a), None) | (None, Some(a)) => Some(a),
                (None, None) => None,
            };
            if let Some(idx) = next {
                out.push_str(&rest[..idx]);
                out.push_str(replacement);
                rest = &rest[idx + home.len()..];
            } else {
                out.push_str(rest);
                break;
            }
        }
        out
    }
    #[cfg(not(target_os = "windows"))]
    {
        text.replace(home, replacement)
    }
}

fn sanitize_log_paths(text: &str) -> String {
    #[cfg(target_os = "windows")]
    if let Ok(home) = std::env::var("USERPROFILE") {
        return sanitize_home_dir(text, &home, "%USERPROFILE%");
    }
    #[cfg(not(target_os = "windows"))]
    if let Ok(home) = std::env::var("HOME") {
        return sanitize_home_dir(text, &home, "~");
    }
    text.to_string()
}

fn extract_recent_backend_issues(log_tail: &str, max_lines: usize) -> Vec<String> {
    let mut lines: Vec<String> = log_tail
        .lines()
        .filter(|line| line.contains(" ERROR ") || line.contains(" WARN "))
        .rev()
        .take(max_lines)
        .map(|line| truncate_chars(line.trim(), 180))
        .collect();
    lines.reverse();
    lines
}

fn read_tail(path: &Path, max_bytes: u64) -> std::io::Result<String> {
    let mut file = fs::File::open(path)?;
    let len = file.metadata()?.len();
    let start = len.saturating_sub(max_bytes);
    file.seek(SeekFrom::Start(start))?;
    let mut buf = Vec::new();
    file.read_to_end(&mut buf)?;
    let mut text = String::from_utf8_lossy(&buf).into_owned();
    if start > 0 {
        if let Some(idx) = text.find('\n') {
            text = text[idx + 1..].to_string();
        }
    }
    Ok(text)
}

#[cfg(target_os = "windows")]
fn os_version() -> Option<String> {
    use winreg::enums::HKEY_LOCAL_MACHINE;
    use winreg::RegKey;

    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    let key = hklm
        .open_subkey(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion")
        .ok()?;
    let product: String = key.get_value("ProductName").unwrap_or_default();
    let display: String = key
        .get_value("DisplayVersion")
        .or_else(|_| key.get_value::<String, _>("ReleaseId"))
        .unwrap_or_default();
    let build: String = key.get_value("CurrentBuild").unwrap_or_default();
    let ubr: u32 = key.get_value("UBR").unwrap_or(0);

    let mut parts = Vec::new();
    if !product.is_empty() {
        parts.push(product);
    }
    if !display.is_empty() {
        parts.push(display);
    }
    if !build.is_empty() {
        if ubr > 0 {
            parts.push(format!("build {build}.{ubr}"));
        } else {
            parts.push(format!("build {build}"));
        }
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join(" · "))
    }
}

#[cfg(target_os = "macos")]
fn os_version() -> Option<String> {
    std::process::Command::new("sw_vers")
        .arg("-productVersion")
        .output()
        .ok()
        .and_then(|output| String::from_utf8(output.stdout).ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

#[cfg(target_os = "windows")]
fn webview_version() -> Option<String> {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    use winreg::RegKey;

    const CLIENT_ID: &str = r"{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
    let relative = [
        format!(r"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{CLIENT_ID}"),
        format!(r"SOFTWARE\Microsoft\EdgeUpdate\Clients\{CLIENT_ID}"),
    ];

    for root in [HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER] {
        let hive = RegKey::predef(root);
        for path in &relative {
            if let Ok(key) = hive.open_subkey(path) {
                if let Ok(version) = key.get_value::<String, _>("pv") {
                    if !version.is_empty() && version != "0.0.0.0" {
                        return Some(version);
                    }
                }
            }
        }
    }
    None
}

#[cfg(target_os = "macos")]
fn webview_version() -> Option<String> {
    // WKWebView follows the OS; productVersion already covers the engine family.
    None
}

fn collect_monitors(app: &AppHandle) -> Vec<MonitorInfo> {
    let Ok(monitors) = app.available_monitors() else {
        return Vec::new();
    };
    let primary = app.primary_monitor().ok().flatten();
    let primary_pos = primary.as_ref().map(|m| m.position());
    let primary_size = primary.as_ref().map(|m| m.size());

    monitors
        .into_iter()
        .map(|monitor| {
            let pos = monitor.position();
            let size = monitor.size();
            let is_primary = match (primary_pos, primary_size) {
                (Some(pp), Some(ps)) => {
                    pp == pos && ps.width == size.width && ps.height == size.height
                }
                _ => false,
            };
            MonitorInfo {
                name: monitor.name().map(|s| s.to_string()),
                x: pos.x,
                y: pos.y,
                width: size.width,
                height: size.height,
                scale_factor: monitor.scale_factor(),
                is_primary,
            }
        })
        .collect()
}

fn collect_windows(app: &AppHandle) -> Vec<WindowStateInfo> {
    let mut out = Vec::new();
    for label in ["overlay", "toolbar", "settings"] {
        let Some(window) = app.get_webview_window(label) else {
            continue;
        };
        let pos = window.outer_position().ok();
        let size = window.outer_size().ok();
        out.push(WindowStateInfo {
            label: label.to_string(),
            visible: window.is_visible().unwrap_or(false),
            focused: window.is_focused().unwrap_or(false),
            x: pos.map(|p| p.x).unwrap_or(0),
            y: pos.map(|p| p.y).unwrap_or(0),
            width: size.map(|s| s.width).unwrap_or(0),
            height: size.map(|s| s.height).unwrap_or(0),
            scale_factor: window.scale_factor().unwrap_or(1.0),
        });
    }
    out
}

pub fn build_bundle(
    app: &AppHandle,
    state: &AppState,
    description: Option<String>,
) -> AppResult<DiagnosticBundle> {
    let config = lock_or_recover(&state.config).clone();
    let overlay_mode = overlay::current_mode(state);
    let whiteboard_mode = *lock_or_recover(&state.whiteboard_mode);
    let frontend_events = snapshot_events(state);
    let started_at_ms = session_started_at_ms();
    let summary = summarize_events_since(frontend_events.iter(), started_at_ms);
    let uptime_secs = now_ms().saturating_sub(started_at_ms) / 1000;

    let config_value = serde_json::to_value(&config).map_err(|e| AppError::Other(e.to_string()))?;
    let logs = log_dir(app).unwrap_or_else(|_| PathBuf::from("."));
    let log_tail = sanitize_log_paths(&read_log_tail(&logs));

    Ok(DiagnosticBundle {
        exported_at: exported_at_iso(),
        session_started_at_ms: started_at_ms,
        uptime_secs,
        app_version: app.package_info().version.to_string(),
        app_identifier: app.config().identifier.clone(),
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        os_version: os_version(),
        webview_version: webview_version(),
        is_portable: crate::portable::is_portable(),
        locale: config.general.locale.clone(),
        overlay_mode: overlay_mode.as_str().to_string(),
        whiteboard_mode,
        monitors: collect_monitors(app),
        windows: collect_windows(app),
        shortcut_statuses: shortcut_statuses(),
        config: config_value,
        description,
        summary,
        frontend_events,
        log_tail,
    })
}

fn exported_at_iso() -> String {
    let format = format_description!("[year]-[month]-[day]T[hour]:[minute]:[second]Z");
    OffsetDateTime::now_utc()
        .format(format)
        .unwrap_or_else(|_| "unknown".to_string())
}

pub fn write_bundle(path: &Path, bundle: &DiagnosticBundle) -> AppResult<()> {
    let json = serde_json::to_string_pretty(bundle).map_err(|e| AppError::Other(e.to_string()))?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| AppError::Other(e.to_string()))?;
    }
    fs::write(path, json).map_err(|e| AppError::Other(e.to_string()))?;
    info!("Exported diagnostics to {}", path.display());
    Ok(())
}

fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char)
            }
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

pub fn github_issue_url(title: &str, body: &str) -> String {
    format!(
        "{GITHUB_ISSUE_REPO}?title={}&body={}",
        percent_encode(title),
        percent_encode(body)
    )
}

pub fn issue_title_from_description(description: &Option<String>, fallback: &str) -> String {
    let Some(raw) = description
        .as_ref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
    else {
        return fallback.to_string();
    };
    let first_line = raw.lines().next().unwrap_or(raw).trim();
    let mut chars = first_line.chars();
    let title: String = chars.by_ref().take(80).collect();
    if chars.next().is_some() {
        format!("{title}…")
    } else {
        title
    }
}

fn format_event_time(ts_ms: u64) -> String {
    let secs = (ts_ms / 1000) as i64;
    let Ok(dt) = OffsetDateTime::from_unix_timestamp(secs) else {
        return "--:--:--".to_string();
    };
    let fmt = format_description!("[hour]:[minute]:[second]");
    dt.format(fmt).unwrap_or_else(|_| "--:--:--".to_string())
}

fn format_event_line(event: &DiagnosticEvent) -> String {
    let message = truncate_chars(&event.message, 120);
    let time_str = format_event_time(event.ts);
    let mut line = format!(
        "- [{time_str}] [{}] {}: {}",
        event.level, event.category, message
    );
    if let Some(detail) = &event.detail {
        let compact = serde_json::to_string(detail).unwrap_or_default();
        if compact != "null" && compact != "{}" {
            line.push_str(&format!(" — {}", truncate_chars(&compact, 120)));
        }
    }
    line
}

pub fn issue_body_from_bundle(bundle: &DiagnosticBundle) -> String {
    let mut lines = vec![
        "## 问题描述 / Description".to_string(),
        bundle
            .description
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "_请补充复现步骤 / Please add reproduction steps_".to_string()),
        String::new(),
        "## 环境 / Environment".to_string(),
        format!(
            "- MarkerOn v{} ({})",
            bundle.app_version, bundle.app_identifier
        ),
        format!(
            "- OS: {} {} ({})",
            bundle.platform,
            bundle.os_version.as_deref().unwrap_or("unknown"),
            bundle.arch
        ),
    ];

    if let Some(webview) = &bundle.webview_version {
        lines.push(format!("- WebView2: {webview}"));
    }

    lines.push(format!(
        "- Overlay: {}, whiteboard: {}, portable: {}, uptime: {}s",
        bundle.overlay_mode, bundle.whiteboard_mode, bundle.is_portable, bundle.uptime_secs
    ));

    if !bundle.monitors.is_empty() {
        let monitor_bits: Vec<String> = bundle
            .monitors
            .iter()
            .map(|m| {
                let name = m.name.as_deref().unwrap_or("display");
                let primary = if m.is_primary { " primary" } else { "" };
                format!(
                    "{name}{primary} {}x{} @{}x ({},{})",
                    m.width, m.height, m.scale_factor, m.x, m.y
                )
            })
            .collect();
        lines.push(format!("- Monitors: {}", monitor_bits.join("; ")));
    }

    let summary = &bundle.summary;
    lines.push(String::new());
    lines.push("## 事件摘要 / Event summary".to_string());
    lines.push(format!(
        "- total {} (this session {}), errors {}, warnings {}, session {}, action {}, pointer {}",
        summary.total,
        summary.since_launch,
        summary.errors,
        summary.warnings,
        summary.sessions,
        summary.actions,
        summary.pointers
    ));

    let failed_shortcuts: Vec<&ShortcutStatus> = bundle
        .shortcut_statuses
        .iter()
        .filter(|s| !s.registered)
        .collect();
    if !failed_shortcuts.is_empty() {
        lines.push(String::new());
        lines.push("## 快捷键注册异常 / Failed shortcuts".to_string());
        for s in failed_shortcuts {
            let reason = s.error.as_deref().unwrap_or("unknown");
            lines.push(format!(
                "- {} ({}): {}",
                s.name,
                s.binding,
                truncate_chars(reason, 120)
            ));
        }
    }

    // Prefer actionable categories over console/runtime noise in the Issue URL body.
    let notable: Vec<&DiagnosticEvent> = bundle
        .frontend_events
        .iter()
        .filter(|e| e.level == "error" || e.level == "warn")
        .filter(|e| !is_noise_event(e))
        .rev()
        .take(5)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    if !notable.is_empty() {
        lines.push(String::new());
        lines.push("## 最近错误 / Recent errors & warnings".to_string());
        for event in notable {
            lines.push(format_event_line(event));
        }
    }

    let backend_issues = extract_recent_backend_issues(&bundle.log_tail, 5);
    if !backend_issues.is_empty() {
        lines.push(String::new());
        lines.push("## 最近后端日志 / Recent backend logs".to_string());
        for line in backend_issues {
            lines.push(format!("- {line}"));
        }
    }

    lines.push(String::new());
    lines.push("## 诊断包 / Diagnostics".to_string());
    lines.push("1. 在 MarkerOn 中：**设置 → 应用诊断 → 导出日志**，保存 JSON 文件。".to_string());
    lines.push(
        "2. 在本 Issue 编辑框中 **拖拽该 JSON 文件**（或粘贴）作为附件，再点击 Submit。"
            .to_string(),
    );
    lines.push(String::new());
    lines.push(
        "1. In MarkerOn: **Settings → Diagnostics → Export logs**, save the JSON file.".to_string(),
    );
    lines.push(
        "2. **Drag the JSON file** into this issue editor (or paste) as an attachment, then click Submit.".to_string(),
    );
    lines.join("\n")
}

#[tauri::command]
pub fn append_diagnostic_event(state: State<'_, AppState>, event: DiagnosticEvent) {
    append_event(&state, event);
}

#[tauri::command]
pub fn get_diagnostics_summary(state: State<'_, AppState>) -> DiagnosticSummary {
    event_summary(&state)
}

#[tauri::command]
pub async fn export_diagnostics(
    app: AppHandle,
    state: State<'_, AppState>,
    description: Option<String>,
) -> AppResult<Option<String>> {
    let bundle = build_bundle(&app, &state, description)?;
    let default_name = format!(
        "markeron-diagnostics-{}.json",
        bundle.exported_at.replace(':', "-")
    );
    let Some(path) = app
        .dialog()
        .file()
        .set_title("MarkerOn Diagnostics")
        .set_file_name(&default_name)
        .add_filter("JSON", &["json"])
        .blocking_save_file()
    else {
        return Ok(None);
    };

    let file_path = path
        .into_path()
        .map_err(|e| AppError::Other(e.to_string()))?;
    write_bundle(&file_path, &bundle)?;
    Ok(Some(file_path.to_string_lossy().into_owned()))
}

#[tauri::command]
pub async fn reveal_diagnostics_file(app: AppHandle, path: String) -> AppResult<()> {
    let path = PathBuf::from(path);
    if !path.exists() {
        return Err(AppError::Other("File not found".into()));
    }
    app.opener()
        .reveal_item_in_dir(&path)
        .map_err(|e| AppError::Other(e.to_string()))?;
    Ok(())
}

#[tauri::command]
pub async fn open_github_issue_report(
    app: AppHandle,
    state: State<'_, AppState>,
    title: String,
    description: Option<String>,
) -> AppResult<()> {
    let bundle = build_bundle(&app, &state, description.clone())?;
    let resolved_title = issue_title_from_description(&description, &title);
    let body = issue_body_from_bundle(&bundle);
    let mut url = github_issue_url(&resolved_title, &body);
    if !url.starts_with("https://github.com/ifer47/markeron/") {
        return Err(AppError::Other("URL not allowed".into()));
    }
    // Browsers / GitHub truncate very long query strings; fall back to a compact body.
    if url.len() > 7000 {
        warn!(
            "GitHub issue URL is long ({} chars); retrying with a compact body",
            url.len()
        );
        let compact = issue_body_from_bundle(&DiagnosticBundle {
            frontend_events: Vec::new(),
            log_tail: String::new(),
            ..bundle.clone()
        });
        url = github_issue_url(&resolved_title, &compact);
    }
    app.opener()
        .open_url(&url, None::<&str>)
        .map_err(|e| AppError::Other(e.to_string()))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capture_backlog_preserves_failures_under_load() {
        let mut queue = VecDeque::new();
        let event = |ts, level: &str| DiagnosticEvent {
            ts,
            level: level.into(),
            category: "capture".into(),
            message: "test".into(),
            detail: None,
        };
        enqueue_capture(&mut queue, event(0, "error"));
        for _ in 0..CAPTURE_BACKLOG {
            enqueue_capture(&mut queue, event(1, "info"));
        }
        enqueue_capture(&mut queue, event(2, "warn"));
        enqueue_capture(&mut queue, event(3, "info"));
        assert_eq!(queue.len(), CAPTURE_BACKLOG);
        assert_eq!(queue.front().unwrap().ts, 0);
        assert_eq!(queue.back().unwrap().ts, 2);
    }

    #[test]
    fn percent_encode_handles_spaces() {
        assert_eq!(percent_encode("hello world"), "hello+world");
    }

    #[test]
    fn github_issue_url_uses_repo() {
        let url = github_issue_url("bug", "steps");
        assert!(url.starts_with(GITHUB_ISSUE_REPO));
        assert!(url.contains("title=bug"));
        assert!(url.contains("body=steps"));
    }

    #[test]
    fn buffer_keeps_pointer_and_priority_separately() {
        let mut buffer = DiagnosticBuffer::default();
        for i in 0..80 {
            buffer.push(DiagnosticEvent {
                ts: i,
                level: "info".into(),
                category: "pointer".into(),
                message: format!("stroke-{i}"),
                detail: None,
            });
        }
        for i in 0..10 {
            buffer.push(DiagnosticEvent {
                ts: 1000 + i,
                level: "error".into(),
                category: "copy".into(),
                message: format!("fail-{i}"),
                detail: None,
            });
        }
        let summary = buffer.summary();
        assert_eq!(summary.pointers, MAX_POINTER_EVENTS);
        assert_eq!(summary.errors, 10);
        assert_eq!(summary.total, MAX_POINTER_EVENTS + 10);
        let snap = buffer.snapshot();
        assert!(snap.iter().any(|e| e.message == "fail-9"));
        assert!(snap.iter().any(|e| e.message == "stroke-79"));
        assert!(!snap.iter().any(|e| e.message == "stroke-0"));
    }

    #[test]
    fn issue_title_uses_first_line() {
        let desc = Some("抬笔就复制\n第二行".to_string());
        assert_eq!(
            issue_title_from_description(&desc, "Bug report"),
            "抬笔就复制"
        );
        assert_eq!(
            issue_title_from_description(&None, "Bug report"),
            "Bug report"
        );
    }

    #[test]
    fn summarize_counts_levels_and_categories() {
        let events = [
            DiagnosticEvent {
                ts: 1,
                level: "error".into(),
                category: "copy".into(),
                message: "a".into(),
                detail: None,
            },
            DiagnosticEvent {
                ts: 2,
                level: "warn".into(),
                category: "session".into(),
                message: "b".into(),
                detail: None,
            },
            DiagnosticEvent {
                ts: 3,
                level: "info".into(),
                category: "pointer".into(),
                message: "c".into(),
                detail: None,
            },
        ];
        let summary = summarize_events(events.iter());
        assert_eq!(summary.total, 3);
        assert_eq!(summary.errors, 1);
        assert_eq!(summary.warnings, 1);
        assert_eq!(summary.sessions, 1);
        assert_eq!(summary.pointers, 1);
        assert_eq!(summary.other, 1);
    }

    #[test]
    fn truncate_chars_is_utf8_safe() {
        let text = "错误信息：剪贴板复制失败，请重试一次";
        let truncated = truncate_chars(text, 8);
        assert!(truncated.ends_with('…'));
        assert_eq!(truncated.chars().count(), 9); // 8 + ellipsis
    }

    #[test]
    fn format_event_line_does_not_panic_on_multibyte_detail() {
        let event = DiagnosticEvent {
            ts: 1,
            level: "error".into(),
            category: "copy".into(),
            message: "copyScreen failed".into(),
            detail: Some(serde_json::json!({
                "error": "剪贴板写入失败：权限不足或格式不受支持，请稍后重试并检查系统设置"
            })),
        };
        let line = format_event_line(&event);
        assert!(line.contains("copyScreen failed"));
        assert!(line.contains('…') || line.contains("剪贴板"));
    }

    #[test]
    fn noise_events_do_not_evict_priority() {
        let mut buffer = DiagnosticBuffer::default();
        buffer.push(DiagnosticEvent {
            ts: 1,
            level: "info".into(),
            category: "session".into(),
            message: "keep-me".into(),
            detail: None,
        });
        for i in 0..80 {
            buffer.push(DiagnosticEvent {
                ts: 10 + i,
                level: "error".into(),
                category: "console".into(),
                message: format!("noise-{i}"),
                detail: None,
            });
        }
        let snap = buffer.snapshot();
        assert!(snap.iter().any(|e| e.message == "keep-me"));
        assert_eq!(
            snap.iter().filter(|e| e.category == "console").count(),
            MAX_NOISE_EVENTS
        );
    }

    #[test]
    fn summarize_events_since_counts_only_current_session() {
        let events = [
            DiagnosticEvent {
                ts: 100,
                level: "info".into(),
                category: "session".into(),
                message: "old".into(),
                detail: None,
            },
            DiagnosticEvent {
                ts: 500,
                level: "error".into(),
                category: "copy".into(),
                message: "new-err".into(),
                detail: None,
            },
            DiagnosticEvent {
                ts: 600,
                level: "info".into(),
                category: "action".into(),
                message: "new-act".into(),
                detail: None,
            },
        ];
        let summary = summarize_events_since(events.iter(), 500);
        assert_eq!(summary.total, 3);
        assert_eq!(summary.since_launch, 2);
        assert_eq!(summary.errors, 1);
    }

    #[test]
    fn sanitize_home_dir_masks_user_path() {
        #[cfg(target_os = "windows")]
        {
            let raw = r"Diagnostic log directory: c:\users\Alice\AppData\Roaming\MarkerOn\logs";
            let masked = sanitize_home_dir(raw, r"C:\Users\Alice", "%USERPROFILE%");
            assert_eq!(
                masked,
                r"Diagnostic log directory: %USERPROFILE%\AppData\Roaming\MarkerOn\logs"
            );
        }
        #[cfg(not(target_os = "windows"))]
        {
            let raw = "Diagnostic log directory: /Users/Alice/Library/Logs/MarkerOn";
            let masked = sanitize_home_dir(raw, "/Users/Alice", "~");
            assert_eq!(masked, "Diagnostic log directory: ~/Library/Logs/MarkerOn");
        }
    }

    #[test]
    fn extract_recent_backend_issues_filters_warn_and_error() {
        let log = "\
2026-12-21T01:00:00Z  INFO markeron: Starting MarkerOn
2026-12-21T01:00:01Z  WARN markeron::shortcuts: Failed to register zoom
2026-12-21T01:00:02Z  INFO markeron: Overlay shown
2026-12-21T01:00:03Z ERROR markeron::capture: Screen grab failed
";
        let issues = extract_recent_backend_issues(log, 5);
        assert_eq!(issues.len(), 2);
        assert!(issues[0].contains("WARN"));
        assert!(issues[1].contains("ERROR"));
    }

    #[test]
    fn read_log_tail_merges_two_latest_files() {
        let dir = std::env::temp_dir().join(format!("markeron-diag-test-{}", now_ms()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("markeron.log.2026-12-19"), "day1\n").unwrap();
        fs::write(dir.join("markeron.log.2026-12-20"), "day2\n").unwrap();
        fs::write(dir.join("markeron.log.2026-12-21"), "day3\n").unwrap();

        let tail = read_log_tail(&dir);
        let _ = fs::remove_dir_all(&dir);

        assert!(!tail.contains("day1"));
        assert!(tail.contains("day2"));
        assert!(tail.contains("day3"));
        assert!(tail.find("day2").unwrap() < tail.find("day3").unwrap());
    }

    #[test]
    fn issue_body_includes_backend_logs_and_failed_shortcuts() {
        let bundle = DiagnosticBundle {
            exported_at: "2026-12-21T09:00:00Z".into(),
            session_started_at_ms: 1_700_000_000_000,
            uptime_secs: 42,
            app_version: "2.40.1".into(),
            app_identifier: "cn.markeron.app".into(),
            platform: "windows".into(),
            arch: "x86_64".into(),
            os_version: Some("Windows 11".into()),
            webview_version: None,
            is_portable: true,
            locale: Some("zh-CN".into()),
            overlay_mode: "drawing".into(),
            whiteboard_mode: false,
            monitors: Vec::new(),
            windows: Vec::new(),
            shortcut_statuses: vec![ShortcutStatus {
                name: "zoom".into(),
                binding: "Alt+Shift+Z".into(),
                registered: false,
                error: Some("hotkey already registered".into()),
            }],
            config: serde_json::json!({}),
            description: Some("zoom fails".into()),
            summary: DiagnosticSummary {
                total: 2,
                since_launch: 1,
                ..Default::default()
            },
            frontend_events: Vec::new(),
            log_tail: "2026-12-21T08:59:59Z ERROR markeron::zoom: capture failed\n".into(),
        };
        let body = issue_body_from_bundle(&bundle);
        assert!(body.contains("portable: true, uptime: 42s"));
        assert!(body.contains("this session 1"));
        assert!(body.contains("zoom (Alt+Shift+Z): hotkey already registered"));
        assert!(body.contains("ERROR markeron::zoom: capture failed"));
    }
}
