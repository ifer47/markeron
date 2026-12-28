use std::sync::{mpsc, OnceLock};

use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};
use tracing::{info, warn};

use crate::config::{lock_or_recover, AppState};
use crate::diagnostics::{log_backend_event, set_shortcut_statuses, ShortcutStatus};

type MainThreadTask = Box<dyn FnOnce() + Send + 'static>;

/// Serializes global-shortcut actions off the `on_shortcut` callback stack.
///
/// `tauri-plugin-global-shortcut` holds its internal `shortcuts` mutex while
/// invoking `on_shortcut` synchronously inside Windows `WM_HOTKEY`. Running
/// `WebviewWindowBuilder::build()` (which pumps Win32 messages via
/// `webview2_com::wait_with_pump`) on that stack lets a second `WM_HOTKEY`
/// re-enter the plugin on the same main thread and self-deadlock on the mutex.
///
/// Calling `app.run_on_main_thread(...)` directly from the main thread runs
/// inline in `tauri-runtime-wry`, so it does not unwind the lock. Routing
/// through a dedicated FIFO worker thread ensures:
/// 1. `on_shortcut` returns immediately and releases the plugin's mutex.
/// 2. `run_on_main_thread` always posts to the top-level event loop queue.
/// 3. Task N finishes on the main thread before task N+1 is posted, preventing
///    re-entrant shortcut execution during a nested WebView2 message pump.
struct ActionQueue<Ctx> {
    tx: mpsc::Sender<(Ctx, MainThreadTask)>,
}

impl<Ctx: Send + 'static> ActionQueue<Ctx> {
    fn spawn<F>(name: &str, schedule: F) -> Self
    where
        F: Fn(Ctx, MainThreadTask) -> bool + Send + 'static,
    {
        let (tx, rx) = mpsc::channel::<(Ctx, MainThreadTask)>();
        let spawn_result = std::thread::Builder::new()
            .name(name.into())
            .spawn(move || {
                while let Ok((ctx, action)) = rx.recv() {
                    let (done_tx, done_rx) = mpsc::sync_channel::<()>(1);
                    let scheduled = schedule(
                        ctx,
                        Box::new(move || {
                            struct DoneGuard(mpsc::SyncSender<()>);
                            impl Drop for DoneGuard {
                                fn drop(&mut self) {
                                    let _ = self.0.try_send(());
                                }
                            }
                            let _guard = DoneGuard(done_tx);
                            action();
                        }),
                    );
                    if scheduled {
                        let _ = done_rx.recv();
                    }
                }
            });
        if let Err(err) = spawn_result {
            warn!("Failed to spawn {name} thread: {err}");
        }
        Self { tx }
    }

    fn enqueue(&self, ctx: Ctx, action: impl FnOnce() + Send + 'static) -> bool {
        self.tx.send((ctx, Box::new(action))).is_ok()
    }
}

fn shortcut_dispatcher() -> &'static ActionQueue<AppHandle> {
    static DISPATCHER: OnceLock<ActionQueue<AppHandle>> = OnceLock::new();
    DISPATCHER.get_or_init(|| {
        ActionQueue::spawn("markeron-shortcut-dispatch", |app: AppHandle, task| {
            app.run_on_main_thread(task).is_ok()
        })
    })
}

#[derive(Debug, PartialEq)]
enum ScreenshotAction {
    Start,
    Cancel(u64),
    Ignore,
}

fn screenshot_action(pressed: Option<u64>, current: Option<u64>) -> ScreenshotAction {
    match (pressed, current) {
        // Two presses can both arrive before the first queued action starts.
        (None, None) => ScreenshotAction::Start,
        (None, Some(generation)) => ScreenshotAction::Cancel(generation),
        (Some(expected), Some(generation)) if expected == generation => {
            ScreenshotAction::Cancel(generation)
        }
        (Some(_), _) => ScreenshotAction::Ignore,
    }
}

/// Queue a global-shortcut action to run on the main thread after the plugin
/// releases its shortcut-map lock.
pub(crate) fn dispatch_shortcut_action(
    app: &AppHandle,
    action: impl FnOnce(&AppHandle) + Send + 'static,
) {
    let app_for_action = app.clone();
    if !shortcut_dispatcher().enqueue(app.clone(), move || action(&app_for_action)) {
        warn!("Shortcut dispatcher channel closed; dropping shortcut action");
    }
}

pub fn parse_shortcut(accel: &str) -> Option<Shortcut> {
    accel.parse::<Shortcut>().ok()
}

/// Release every OS-global hotkey.
///
/// Called on quit before the event loop starts tearing down. Without this, a
/// stalled exit (for example a modal dialog that blocks the main thread) leaves
/// the process alive with Alt+S / Ctrl+Shift+D still firing while the tray icon
/// is already gone.
pub fn unregister_all(app: &AppHandle) {
    if let Err(e) = app.global_shortcut().unregister_all() {
        warn!("Failed to unregister shortcuts: {}", e);
    }
}

pub fn register_shortcuts(app: &AppHandle) {
    let state = app.state::<AppState>();
    let config = lock_or_recover(&state.config).clone();

    if let Err(e) = app.global_shortcut().unregister_all() {
        warn!("Failed to unregister shortcuts: {}", e);
    }

    let mut statuses: Vec<ShortcutStatus> = Vec::new();
    let app_handle = app.clone();
    if let Some(shortcut) = parse_shortcut(&config.shortcuts.toggle_drawing) {
        let h = app_handle.clone();
        if let Err(e) =
            app.global_shortcut()
                .on_shortcut(shortcut, move |_app, _shortcut, event| {
                    if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        dispatch_shortcut_action(&h, |app_handle| {
                            let state = app_handle.state::<AppState>();
                            log_backend_event(
                                &state,
                                "session",
                                "toggle drawing requested",
                                Some(serde_json::json!({ "reason": "global-shortcut" })),
                                "info",
                            );
                            crate::toggle_drawing(app_handle);
                        });
                    }
                })
        {
            warn!("Failed to register toggle_drawing shortcut: {}", e);
            statuses.push(ShortcutStatus {
                name: "toggleDrawing".into(),
                binding: config.shortcuts.toggle_drawing.clone(),
                registered: false,
                error: Some(e.to_string()),
            });
        } else {
            info!(
                "Registered toggle_drawing shortcut: {}",
                config.shortcuts.toggle_drawing
            );
            statuses.push(ShortcutStatus {
                name: "toggleDrawing".into(),
                binding: config.shortcuts.toggle_drawing.clone(),
                registered: true,
                error: None,
            });
        }
    }

    if let Some(shortcut) = parse_shortcut(&config.shortcuts.clear_drawing) {
        if let Err(e) = app
            .global_shortcut()
            .on_shortcut(shortcut, move |app, _shortcut, event| {
                if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                    dispatch_shortcut_action(app, |app_handle| {
                        let state = app_handle.state::<crate::config::AppState>();
                        log_backend_event(
                            &state,
                            "action",
                            "canvas cleared",
                            Some(serde_json::json!({ "reason": "global-shortcut" })),
                            "info",
                        );
                        crate::clear_drawing(app_handle, &state);
                    });
                }
            })
        {
            warn!("Failed to register clear_drawing shortcut: {}", e);
            statuses.push(ShortcutStatus {
                name: "clearDrawing".into(),
                binding: config.shortcuts.clear_drawing.clone(),
                registered: false,
                error: Some(e.to_string()),
            });
        } else {
            statuses.push(ShortcutStatus {
                name: "clearDrawing".into(),
                binding: config.shortcuts.clear_drawing.clone(),
                registered: true,
                error: None,
            });
        }
    }

    if let Some(shortcut) = parse_shortcut(&config.shortcuts.toggle_penetration) {
        if let Err(e) = app
            .global_shortcut()
            .on_shortcut(shortcut, move |app, _shortcut, event| {
                if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                    dispatch_shortcut_action(app, |app_handle| {
                        let state = app_handle.state::<crate::config::AppState>();
                        log_backend_event(
                            &state,
                            "action",
                            "toggle penetration requested",
                            Some(serde_json::json!({ "reason": "global-shortcut" })),
                            "info",
                        );
                        crate::toggle_penetration_mode(app_handle, &state);
                    });
                }
            })
        {
            warn!("Failed to register toggle_penetration shortcut: {}", e);
            statuses.push(ShortcutStatus {
                name: "togglePenetration".into(),
                binding: config.shortcuts.toggle_penetration.clone(),
                registered: false,
                error: Some(e.to_string()),
            });
        } else {
            info!(
                "Registered toggle_penetration shortcut: {}",
                config.shortcuts.toggle_penetration
            );
            statuses.push(ShortcutStatus {
                name: "togglePenetration".into(),
                binding: config.shortcuts.toggle_penetration.clone(),
                registered: true,
                error: None,
            });
        }
    }

    if let Some(shortcut) = parse_shortcut(&config.shortcuts.screenshot) {
        let app_handle = app.clone();
        if let Err(e) =
            app.global_shortcut()
                .on_shortcut(shortcut, move |_app, _shortcut, event| {
                    if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        let pressed = std::time::Instant::now();
                        let at_press = crate::capture::active_generation(&app_handle);
                        dispatch_shortcut_action(&app_handle, move |h| {
                            let queue_ms = pressed.elapsed().as_millis();
                            let current = crate::capture::active_generation(h);
                            let action = screenshot_action(at_press, current);
                            match action {
                                ScreenshotAction::Start => {
                                    if let Err(err) = crate::capture::start_capture(h) {
                                        warn!("Screenshot shortcut failed: {}", err);
                                    }
                                }
                                ScreenshotAction::Cancel(generation) => {
                                    crate::capture::capture_cancel(h.clone(), generation);
                                }
                                ScreenshotAction::Ignore => {}
                            }
                            // Capture diagnostics use the background writer. Never put a
                            // file write or log rotation ahead of the second Alt+S.
                            log_backend_event(
                                &h.state::<AppState>(),
                                "capture",
                                "screenshot requested",
                                Some(serde_json::json!({
                                    "reason": "global-shortcut",
                                    "cancelGeneration": at_press.or(current),
                                    "ignored": action == ScreenshotAction::Ignore,
                                    "queueMs": queue_ms,
                                    "totalMs": pressed.elapsed().as_millis()
                                })),
                                "info",
                            );
                        });
                    }
                })
        {
            warn!("Failed to register screenshot shortcut: {}", e);
            statuses.push(ShortcutStatus {
                name: "screenshot".into(),
                binding: config.shortcuts.screenshot.clone(),
                registered: false,
                error: Some(e.to_string()),
            });
        } else {
            info!(
                "Registered screenshot shortcut: {}",
                config.shortcuts.screenshot
            );
            statuses.push(ShortcutStatus {
                name: "screenshot".into(),
                binding: config.shortcuts.screenshot.clone(),
                registered: true,
                error: None,
            });
        }
    }

    if let Some(shortcut) = parse_shortcut(&config.shortcuts.pin_from_clipboard) {
        let app_handle = app.clone();
        if let Err(e) =
            app.global_shortcut()
                .on_shortcut(shortcut, move |_app, _shortcut, event| {
                    if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        dispatch_shortcut_action(&app_handle, |h| {
                            // During a capture Alt+D pins the current selection, the
                            // same as the toolbar button; the overlay owns that action.
                            if let Some(generation) = crate::capture::active_generation(h) {
                                let _ = h.emit_to(
                                    crate::capture::OVERLAY_LABEL,
                                    "capture-pin-request",
                                    generation,
                                );
                                // DOM fallback when Tauri listen callbacks were dropped (HMR).
                                if let Some(overlay) =
                                    h.get_webview_window(crate::capture::OVERLAY_LABEL)
                                {
                                    let _ = overlay.eval(format!(
                                        "window.dispatchEvent(new CustomEvent('markeron-capture-pin', {{ detail: {generation} }}))"
                                    ));
                                }
                                return;
                            }
                            if let Err(err) = crate::pin::pin_from_clipboard(h) {
                                // No image on the clipboard: Alt+D is simply a no-op.
                                if err == crate::pin::NO_CLIPBOARD_IMAGE {
                                    tracing::debug!("Pin from clipboard: no clipboard image");
                                    return;
                                }
                                warn!("Pin from clipboard failed: {}", err);
                                let state = h.state::<AppState>();
                                log_backend_event(
                                    &state,
                                    "pin",
                                    "pin from clipboard failed",
                                    Some(serde_json::json!({ "error": err })),
                                    "error",
                                );
                                let s = crate::i18n::strings();
                                // Never block the main thread here: this handler runs on
                                // the thread that owns the event loop and the tray menu.
                                h.dialog()
                                    .message(&err)
                                    .title(s.pin_failed)
                                    .show(|_| {});
                            }
                        });
                    }
                })
        {
            warn!("Failed to register pin_from_clipboard shortcut: {}", e);
            statuses.push(ShortcutStatus {
                name: "pinFromClipboard".into(),
                binding: config.shortcuts.pin_from_clipboard.clone(),
                registered: false,
                error: Some(e.to_string()),
            });
        } else {
            info!(
                "Registered pin_from_clipboard shortcut: {}",
                config.shortcuts.pin_from_clipboard
            );
            statuses.push(ShortcutStatus {
                name: "pinFromClipboard".into(),
                binding: config.shortcuts.pin_from_clipboard.clone(),
                registered: true,
                error: None,
            });
        }
    }

    if let Some(shortcut) = parse_shortcut(&config.shortcuts.zoom) {
        let app_handle = app.clone();
        if let Err(e) =
            app.global_shortcut()
                .on_shortcut(shortcut, move |_app, _shortcut, event| {
                    if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        dispatch_shortcut_action(&app_handle, |h| {
                            let state = h.state::<AppState>();
                            log_backend_event(
                                &state,
                                "action",
                                "zoom toggle requested",
                                Some(serde_json::json!({ "reason": "global-shortcut" })),
                                "info",
                            );
                            crate::zoom::toggle(h);
                        });
                    }
                })
        {
            warn!("Failed to register zoom shortcut: {}", e);
            statuses.push(ShortcutStatus {
                name: "zoom".into(),
                binding: config.shortcuts.zoom.clone(),
                registered: false,
                error: Some(e.to_string()),
            });
        } else {
            info!("Registered zoom shortcut: {}", config.shortcuts.zoom);
            statuses.push(ShortcutStatus {
                name: "zoom".into(),
                binding: config.shortcuts.zoom.clone(),
                registered: true,
                error: None,
            });
        }
    }

    set_shortcut_statuses(statuses);

    // `unregister_all` dropped the preserved-layer Esc binding along with the configured
    // shortcuts; re-register it if the ink is still on screen.
    crate::overlay::sync_preserved_escape(app);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delayed_cancel_never_reopens_capture_or_closes_a_newer_session() {
        use ScreenshotAction::*;
        assert_eq!(screenshot_action(Some(7), None), Ignore);
        assert_eq!(screenshot_action(Some(7), Some(8)), Ignore);
        assert_eq!(screenshot_action(Some(7), Some(7)), Cancel(7));
        assert_eq!(screenshot_action(None, None), Start);
        assert_eq!(screenshot_action(None, Some(7)), Cancel(7));
    }

    #[test]
    fn parse_valid_shortcuts() {
        assert!(parse_shortcut("Ctrl+Shift+D").is_some());
        assert!(parse_shortcut("Ctrl+Shift+C").is_some());
        assert!(parse_shortcut("Ctrl+Alt+X").is_some());
        assert!(parse_shortcut("Shift+A").is_some());
        assert!(parse_shortcut("Ctrl+Z").is_some());
    }

    #[test]
    fn parse_invalid_shortcuts() {
        assert!(parse_shortcut("").is_none());
        assert!(parse_shortcut("NotAKey").is_none());
        assert!(parse_shortcut("+++").is_none());
    }

    #[test]
    fn parse_single_modifier_only_is_invalid() {
        assert!(parse_shortcut("Ctrl").is_none());
        assert!(parse_shortcut("Shift").is_none());
        assert!(parse_shortcut("Alt").is_none());
    }

    #[test]
    fn parse_function_keys() {
        assert!(parse_shortcut("F1").is_some());
        assert!(parse_shortcut("Ctrl+F5").is_some());
        assert!(parse_shortcut("Alt+F12").is_some());
    }

    #[test]
    fn parse_settings_recorder_keys() {
        for key in [
            "F13",
            "F20",
            "F24",
            "PrintScreen",
            "Pause",
            "Ctrl+Shift+1",
            "Ctrl+Shift+=",
            "Alt+Shift+/",
            "Ctrl+NumpadAdd",
            "Ctrl+Numpad1",
        ] {
            assert!(parse_shortcut(key).is_some(), "{key}");
        }
        assert_ne!(parse_shortcut("Ctrl+Numpad1"), parse_shortcut("Ctrl+1"));
    }

    #[test]
    fn parse_bare_escape() {
        // The preserved-ink layer binds Esc globally; both spellings must resolve.
        assert_eq!(parse_shortcut("Esc"), parse_shortcut("Escape"));
        assert!(parse_shortcut("Esc").is_some());
    }

    #[test]
    fn parse_default_shortcuts_are_valid() {
        let defaults = crate::config::default_shortcuts();
        assert!(parse_shortcut(&defaults.toggle_drawing).is_some());
        assert!(parse_shortcut(&defaults.clear_drawing).is_some());
        assert!(parse_shortcut(&defaults.toggle_penetration).is_some());
        assert!(parse_shortcut(&defaults.screenshot).is_some());
        assert!(parse_shortcut(&defaults.pin_from_clipboard).is_some());
        assert!(parse_shortcut(&defaults.zoom).is_some());
    }

    #[test]
    fn default_zoom_shortcut_is_distinct_from_the_other_defaults() {
        let d = crate::config::default_shortcuts();
        let zoom = parse_shortcut(&d.zoom);
        for other in [
            &d.toggle_drawing,
            &d.clear_drawing,
            &d.toggle_penetration,
            &d.screenshot,
            &d.pin_from_clipboard,
        ] {
            assert_ne!(
                parse_shortcut(other),
                zoom,
                "zoom default collides with {other}"
            );
        }
    }

    #[test]
    fn action_queue_enqueues_without_blocking_caller_lock() {
        use std::sync::{Arc, Mutex};
        use std::time::Duration;

        // Simulates `tauri-plugin-global-shortcut` holding its mutex during `on_shortcut`.
        let plugin_lock = Arc::new(Mutex::new(()));
        let (done_tx, done_rx) = mpsc::channel();
        let queue = ActionQueue::spawn("test-shortcut-lock", |(), task| {
            std::thread::spawn(task);
            true
        });

        let lock_for_action = plugin_lock.clone();
        {
            let _held = plugin_lock.lock().unwrap();
            assert!(queue.enqueue((), move || {
                let _reacquired = lock_for_action.lock().unwrap();
                let _ = done_tx.send(());
            }));
        }

        done_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("action should complete after caller releases plugin lock");
    }

    #[test]
    fn action_queue_serializes_fifo_without_reentrancy() {
        use std::sync::{Arc, Mutex};
        use std::time::Duration;

        let (main_tx, main_rx) = mpsc::channel::<MainThreadTask>();
        let main_runner = std::thread::spawn(move || {
            while let Ok(task) = main_rx.recv() {
                task();
            }
        });

        let queue = ActionQueue::spawn("test-shortcut-fifo", move |(), task| {
            main_tx.send(task).is_ok()
        });

        let events = Arc::new(Mutex::new(Vec::<&'static str>::new()));
        let (started_tx, started_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let (all_done_tx, all_done_rx) = mpsc::channel();

        let e1 = events.clone();
        assert!(queue.enqueue((), move || {
            e1.lock().unwrap().push("start-1");
            let _ = started_tx.send(());
            let _ = release_rx.recv_timeout(Duration::from_secs(2));
            e1.lock().unwrap().push("end-1");
        }));

        started_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("first action should start");

        // Enqueue actions 2 and 3 while action 1 is still active (simulating a
        // nested WebView2 pump receiving more WM_HOTKEY presses).
        let e2 = events.clone();
        assert!(queue.enqueue((), move || {
            e2.lock().unwrap().push("start-2");
            e2.lock().unwrap().push("end-2");
        }));
        let e3 = events.clone();
        assert!(queue.enqueue((), move || {
            e3.lock().unwrap().push("start-3");
            e3.lock().unwrap().push("end-3");
            let _ = all_done_tx.send(());
        }));

        std::thread::sleep(Duration::from_millis(30));
        assert_eq!(
            *events.lock().unwrap(),
            vec!["start-1"],
            "subsequent actions must wait until action 1 finishes"
        );

        let _ = release_tx.send(());
        all_done_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("all queued actions should finish in order");
        drop(queue);
        let _ = main_runner.join();

        assert_eq!(
            *events.lock().unwrap(),
            vec!["start-1", "end-1", "start-2", "end-2", "start-3", "end-3"]
        );
    }

    #[test]
    fn action_queue_recovers_when_scheduler_rejects_or_drops_task() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;
        use std::time::Duration;

        let calls = Arc::new(AtomicUsize::new(0));
        let calls_for_sched = calls.clone();
        let queue = ActionQueue::spawn("test-shortcut-failures", move |(), task| {
            match calls_for_sched.fetch_add(1, Ordering::SeqCst) {
                0 => false, // scheduler rejected task
                1 => {
                    drop(task); // scheduler accepted then dropped without running
                    true
                }
                _ => {
                    std::thread::spawn(task);
                    true
                }
            }
        });

        let (done_tx, done_rx) = mpsc::channel();
        assert!(queue.enqueue((), || {}));
        assert!(queue.enqueue((), || {}));
        assert!(queue.enqueue((), move || {
            let _ = done_tx.send(());
        }));

        done_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("queue must not wedge after rejected or dropped tasks");
    }

    #[test]
    fn action_queue_recovers_after_panicking_action() {
        use std::panic::{catch_unwind, AssertUnwindSafe};
        use std::time::Duration;

        let queue = ActionQueue::spawn("test-shortcut-panic", |(), task| {
            std::thread::spawn(move || {
                let _ = catch_unwind(AssertUnwindSafe(task));
            });
            true
        });

        let (done_tx, done_rx) = mpsc::channel();
        assert!(queue.enqueue((), || {
            panic!("simulated action panic");
        }));
        assert!(queue.enqueue((), move || {
            let _ = done_tx.send(());
        }));

        done_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("queue must continue running after a panicking action");
    }
}
