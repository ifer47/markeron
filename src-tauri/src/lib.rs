#[cfg(not(any(target_os = "windows", target_os = "macos")))]
compile_error!("MarkerOn only supports Windows and macOS.");

mod capture;
mod clipboard;
mod commands;
mod config;
mod diagnostics;
mod error;
mod i18n;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
mod macos_cursor;
mod monitor;
mod overlay;
mod pin;
#[cfg(target_os = "windows")]
mod pin_drag;
mod portable;
mod shortcuts;
#[cfg(target_os = "windows")]
mod single_instance_win;
mod theme;
#[cfg(target_os = "windows")]
mod video_compat;
#[cfg(target_os = "windows")]
mod win32;
mod zoom;

use std::sync::Mutex;
use std::time::Duration;
use tauri::{
    menu::{MenuBuilder, MenuItem, MenuItemBuilder},
    tray::{TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder,
};
use tracing::{info, warn};

use config::{lock_or_recover, AppConfig, AppState};
use diagnostics::log_backend_event;
pub use overlay::{
    activate_drawing, clear_drawing, deactivate_drawing, enter_penetration_mode,
    exit_penetration_mode, raise_toolbar_above_overlay, set_toolbar_window_visible,
    setup_overlay_size, toggle_drawing, toggle_penetration_mode,
};

/// Serve frozen-screen previews and pinned images from MarkerOn's temp directory.
///
/// The asset protocol's scope rules were unreliable here, so this tiny custom
/// protocol is limited to `%TEMP%/MarkerOn` and only serves files we wrote.
/// True when `path` resolves under the MarkerOn temp dir.
///
/// WebView2 can rewrite drive/path casing in the request URL; Rust's
/// `Path::starts_with` is case-sensitive even on Windows, so also accept an
/// ASCII-case-insensitive prefix match on the normalized string form.
pub(crate) fn is_marketon_temp_bmp(path: &std::path::Path, dir: &std::path::Path) -> bool {
    let allowed_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| {
            let pin_or_preview = name.starts_with("capture-preview-") || name.starts_with("pin-");
            let ext_ok = name.ends_with(".bmp") || name.ends_with(".png");
            pin_or_preview && ext_ok
        });
    if !allowed_name {
        return false;
    }
    if path
        .components()
        .any(|part| matches!(part, std::path::Component::ParentDir))
    {
        return false;
    }
    if path.starts_with(dir) {
        return true;
    }
    let req = path.to_string_lossy().replace('/', "\\");
    let base = dir.to_string_lossy().replace('/', "\\");
    req.len() > base.len()
        && req.as_bytes()[..base.len()].eq_ignore_ascii_case(base.as_bytes())
        && req.as_bytes().get(base.len()) == Some(&b'\\')
}

fn serve_temp_bmp(request: tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Vec<u8>> {
    use tauri::http::{Response, StatusCode};

    let raw = percent_encoding::percent_decode_str(request.uri().path().trim_start_matches('/'))
        .decode_utf8_lossy()
        .to_string();
    let path = std::path::PathBuf::from(&raw);
    let dir = std::env::temp_dir().join("MarkerOn");

    let not_found = || {
        Response::builder()
            .status(StatusCode::NOT_FOUND)
            .body(Vec::new())
            .unwrap()
    };
    if !is_marketon_temp_bmp(&path, &dir) {
        return Response::builder()
            .status(StatusCode::FORBIDDEN)
            .body(Vec::new())
            .unwrap();
    }
    let content_type = if path.extension().and_then(|e| e.to_str()) == Some("png") {
        "image/png"
    } else {
        "image/bmp"
    };
    match std::fs::read(&path) {
        Ok(bytes) => Response::builder()
            .status(StatusCode::OK)
            .header("Content-Type", content_type)
            .header("Cache-Control", "no-store")
            .header("Access-Control-Allow-Origin", "*")
            .body(bytes)
            .unwrap(),
        Err(_) => not_found(),
    }
}

// muda silently drops Pause and displays keypad digits like number-row digits.
// Windows uses a tab to align a display-only shortcut in the same menu column.
#[cfg(windows)]
fn tray_shortcut_text(label: &str, accel: &str) -> Option<String> {
    let key = shortcuts::parse_shortcut(accel)?.key;
    if key == tauri_plugin_global_shortcut::Code::Pause || key.to_string().starts_with("Numpad") {
        Some(format!("{label}\t{accel}"))
    } else {
        None
    }
}

/// Tray item that shows its global shortcut on the right. The accelerator is
/// display-only here: tray menus pop up via TrackPopupMenu / NSStatusItem, so
/// no window accelerator table is installed and the global-shortcut plugin
/// stays the only handler. A binding the menu cannot render falls back to a
/// plain label instead of dropping the item.
fn tray_item_with_shortcut(
    app: &AppHandle,
    id: &str,
    label: &str,
    accel: &str,
) -> tauri::Result<MenuItem<tauri::Wry>> {
    if !accel.is_empty() {
        #[cfg(windows)]
        if let Some(text) = tray_shortcut_text(label, accel) {
            return MenuItemBuilder::with_id(id, text).build(app);
        }
        match MenuItemBuilder::with_id(id, label)
            .accelerator(accel)
            .build(app)
        {
            Ok(item) => return Ok(item),
            Err(e) => warn!("Tray menu cannot display shortcut {accel:?} for {id}: {e}"),
        }
    }
    MenuItemBuilder::with_id(id, label).build(app)
}

pub fn rebuild_tray_menu(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let s = i18n::strings();
    if let Some(tray) = app.tray_by_id("main") {
        let shortcuts = {
            let state = app.state::<AppState>();
            let cfg = lock_or_recover(&state.config);
            cfg.shortcuts.clone()
        };
        let drawing_item = tray_item_with_shortcut(
            app,
            "toggle_drawing",
            s.start_annotating,
            &shortcuts.toggle_drawing,
        )?;
        let screenshot_item =
            tray_item_with_shortcut(app, "screenshot", s.screenshot, &shortcuts.screenshot)?;
        let zoom_item = tray_item_with_shortcut(app, "zoom", s.zoom, &shortcuts.zoom)?;
        let settings_item = MenuItemBuilder::with_id("settings", s.settings).build(app)?;
        let help_item = MenuItemBuilder::with_id("help", s.help).build(app)?;
        let about_item = MenuItemBuilder::with_id("about", s.about).build(app)?;
        let quit_item = MenuItemBuilder::with_id("quit", s.quit).build(app)?;
        let menu = MenuBuilder::new(app)
            .item(&drawing_item)
            .item(&screenshot_item)
            .item(&zoom_item)
            .separator()
            .item(&settings_item)
            .item(&help_item)
            .item(&about_item)
            .separator()
            .item(&quit_item)
            .build()?;
        tray.set_menu(Some(menu))?;
        tray.set_tooltip(Some(s.tray_tooltip))?;
    }
    Ok(())
}

fn install_main_tray(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    // macOS: template glyph so the status item follows the menu-bar appearance
    // like other apps. Windows keeps the brand-blue icon.
    #[cfg(target_os = "macos")]
    let (icon, is_template) = (theme::main_tray_template_icon()?, true);
    #[cfg(not(target_os = "macos"))]
    let (icon, is_template) = (theme::main_tray_icon()?, false);
    let s = i18n::strings();
    let _tray = TrayIconBuilder::with_id("main")
        .icon(icon)
        .icon_as_template(is_template)
        .tooltip(s.tray_tooltip)
        .show_menu_on_left_click(false)
        .build(app)?;
    Ok(())
}

/// Hide the tray icon before the process goes away. Abrupt console stops (and
/// Windows shell caching) otherwise leave a ghost MarkerOn icon until hover.
fn remove_main_tray(app: &AppHandle) {
    if let Some(tray) = app.tray_by_id("main") {
        let _ = tray.set_visible(false);
    }
}

/// Quit from the tray or the dev console.
///
/// Global hotkeys are released *before* the event loop exits. If teardown stalls
/// (a modal dialog, a hung webview, a slow WebView2 shutdown), the process used
/// to stay alive with the tray icon hidden while Alt+S and friends still fired.
/// A watchdog now guarantees the process really goes away; the normal exit path
/// returns from the event loop long before it fires.
fn quit_app(app: &AppHandle, reason: &str, grace: Duration) {
    // Arm the watchdog first: the cleanup below touches the main thread and must
    // never be able to keep a quit request alive forever.
    let watchdog = std::thread::Builder::new()
        .name("markeron-quit-watchdog".into())
        .spawn(move || {
            std::thread::sleep(grace);
            // Only reached when the graceful exit wedged. Never leave an invisible
            // MarkerOn holding global hotkeys.
            warn!(
                "Quit did not finish within {}ms; forcing process exit",
                grace.as_millis()
            );
            std::process::exit(0);
        });
    if watchdog.is_err() {
        warn!("Failed to arm quit watchdog; relying on the graceful exit");
    }

    let state = app.state::<AppState>();
    log_backend_event(
        &state,
        "session",
        "quit requested",
        Some(serde_json::json!({ "reason": reason })),
        "info",
    );
    // Do this synchronously while the event loop still runs. It is cheap and
    // keeps the OS hotkeys from outliving the UI.
    shortcuts::unregister_all(app);
    crate::monitor::release_drawing_cursor_clip();
    remove_main_tray(app);
    app.exit(0);
}

fn shutdown_from_console(app: &AppHandle) {
    quit_app(app, "console", Duration::from_millis(750));
}

fn open_settings(app: &AppHandle) {
    open_settings_tab(app, None);
}

pub(crate) fn focus_settings_window(app: &AppHandle, tab: Option<&str>) {
    let Some(win) = app.get_webview_window("settings") else {
        return;
    };
    #[cfg(target_os = "macos")]
    macos::activate_for_settings(app);
    win.show().ok();
    win.set_focus().ok();
    // `show()` / WebView2 can restore a shell-cached icon.ico; re-apply brand blue.
    #[cfg(target_os = "windows")]
    theme::apply_windows_brand_icons(app);
    if let Some(t) = tab {
        app.emit_to("settings", "switch-tab", t).ok();
    }
}

/// Second launch while the app is already running (desktop icon / pinned taskbar /
/// opening the .app again on macOS). Match tray left-click: toggle annotation.
///
/// Previously this only focused the settings window, which no-ops when settings
/// was never opened — so relaunch appeared to do nothing. `toggle_drawing` is the
/// same path as the tray and global shortcut; safe on macOS Accessory policy.
///
/// Also re-binds global shortcuts so a relaunch can heal OS hotkeys lost after
/// sleep/session changes while the process is otherwise still alive.
fn on_second_instance(app: &AppHandle) {
    shortcuts::register_shortcuts(app);
    let state = app.state::<AppState>();
    log_backend_event(
        &state,
        "session",
        "toggle drawing requested",
        Some(serde_json::json!({ "reason": "second-instance" })),
        "info",
    );
    toggle_drawing(app);
}

/// Called from the settings webview after it mounts (window starts hidden to avoid white flash).
pub fn reveal_settings_window(app: &AppHandle) {
    focus_settings_window(app, None);
}

fn open_settings_tab(app: &AppHandle, tab: Option<&str>) {
    if app.get_webview_window("settings").is_some() {
        focus_settings_window(app, tab);
        return;
    }

    let hash = match tab {
        Some(t) => format!("index.html#settings/{}", t),
        None => "index.html#settings".to_string(),
    };
    let url = WebviewUrl::App(hash.into());
    let builder = WebviewWindowBuilder::new(app, "settings", url)
        .title(i18n::strings().window_title)
        .inner_size(660.0, 500.0)
        .min_inner_size(540.0, 420.0)
        .resizable(true)
        .center()
        .visible(false);

    #[cfg(target_os = "windows")]
    let builder = builder.decorations(false);

    #[cfg(target_os = "macos")]
    let builder = macos::style_settings_builder(builder);

    match builder.build() {
        #[cfg(target_os = "macos")]
        Ok(window) => {
            macos::activate_for_settings(app);
            let preference = lock_or_recover(&app.state::<AppState>().config)
                .general
                .theme;
            macos::configure_settings_window(&window, theme::resolve_theme(&preference));
        }
        #[cfg(not(target_os = "macos"))]
        Ok(_) => {
            let preference = lock_or_recover(&app.state::<AppState>().config)
                .general
                .theme;
            theme::apply_app_theme(app, &preference);
        }
        Err(e) => warn!("Failed to open settings window: {}", e),
    }
}

pub fn run() {
    // Redirect WebView2 profile before any webview is created (portable builds).
    portable::apply_webview_user_data_dir();

    let builder = tauri::Builder::default();
    #[cfg(target_os = "windows")]
    let builder = builder.plugin(single_instance_win::init(|app, _args, _cwd| {
        on_second_instance(app);
    }));
    #[cfg(not(target_os = "windows"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        on_second_instance(app);
    }));
    // Overlay/toolbar become non-activating NSPanels in `macos::configure_*_window`.
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_nspanel::init());
    builder
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![]),
        ))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .register_asynchronous_uri_scheme_protocol("markeron", |ctx, request, responder| {
            if ctx.webview_label().starts_with("pin-") {
                // Large pins must not hold up the native window event loop on file I/O.
                tauri::async_runtime::spawn_blocking(move || {
                    responder.respond(serve_temp_bmp(request))
                });
            } else {
                responder.respond(serve_temp_bmp(request));
            }
        })
        .manage(AppState {
            config: Mutex::new(AppConfig::default()),
            overlay_session: Mutex::default(),
            suppress_penetration_until: Mutex::new(None),
            whiteboard_mode: Mutex::new(false),
            diagnostic_events: Mutex::new(diagnostics::DiagnosticBuffer::default()),
        })
        .manage(capture::CaptureState::default())
        .manage(pin::PinManager::default())
        .on_menu_event(|app, event| pin::handle_pin_menu_event(app, event.id().as_ref()))
        .invoke_handler(tauri::generate_handler![
            commands::get_config,
            commands::overlay_listener_ready,
            commands::confirm_drawing_entry,
            commands::get_overlay_pointer_position,
            commands::get_overlay_monitor_logical_bounds,
            commands::is_pointer_over_toolbar_panel,
            commands::set_overlay_ignore_cursor_events,
            commands::focus_overlay,
            commands::save_shortcuts,
            commands::save_general,
            commands::save_line_widths,
            commands::save_color_preferences,
            commands::save_drawing_style,
            commands::save_toolbar_position,
            commands::save_locale,
            commands::apply_app_theme,
            commands::exit_drawing,
            commands::enter_penetration_mode,
            commands::exit_penetration_mode,
            commands::toggle_penetration_mode,
            commands::set_toolbar_visible,
            commands::set_toolbar_popup,
            commands::suppress_penetration,
            commands::raise_toolbar,
            commands::set_whiteboard_mode,
            commands::open_url,
            commands::reveal_settings_window,
            commands::is_portable,
            commands::supports_autostart,
            diagnostics::export_diagnostics,
            diagnostics::open_github_issue_report,
            diagnostics::append_diagnostic_event,
            diagnostics::get_diagnostics_summary,
            diagnostics::reveal_diagnostics_file,
            clipboard::copy_screen,
            clipboard::copy_whiteboard,
            capture::capture_is_active,
            capture::get_capture_generation,
            capture::submit_capture_ink,
            capture::submit_capture_frame,
            capture::get_capture_default_rect,
            capture::get_capture_window_rects,
            capture::capture_hover_rect,
            capture::capture_hover_rect_at_cursor,
            capture::get_capture_preview,
            capture::capture_preview_data_url,
            capture::show_capture_window,
            capture::hide_capture_window,
            capture::capture_copy,
            capture::capture_recover_output,
            capture::capture_save,
            capture::capture_sample_region,
            capture::capture_pin,
            capture::capture_cancel,
            pin::get_pin_image,
            pin::get_pin_data_url,
            pin::pin_warm_ready,
            pin::show_pin_window,
            pin::pin_copy,
            pin::pin_save,
            pin::pin_close,
            pin::pin_show_menu,
            zoom::zoom_capture,
            zoom::sample_region,
            zoom::toggle_zoom,
            zoom::zoom_finish,
            zoom::zoom_release_pins,
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            let log_guard = diagnostics::init_tracing(&handle)?;
            app.manage(log_guard);
            {
                let state = handle.state::<AppState>();
                diagnostics::hydrate_from_disk(&state);
            }
            if portable::is_portable() {
                info!("Starting MarkerOn (portable mode)");
            } else {
                info!("Starting MarkerOn");
            }

            #[cfg(target_os = "windows")]
            diagnostics::log_updater_timing(&handle);

            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let loaded = config::load_config(&handle);
            i18n::init(loaded.general.locale.as_deref());
            {
                let state = handle.state::<AppState>();
                *lock_or_recover(&state.config) = loaded.clone();
                config::apply_autostart_preference(&handle, &state, loaded.general.auto_start);
            }

            install_main_tray(&handle)?;
            rebuild_tray_menu(&handle).ok();
            crate::pin::cleanup_stale_pin_files();

            if let Some(tray) = app.tray_by_id("main") {
                tray.on_menu_event(move |app, event| match event.id().as_ref() {
                    "toggle_drawing" => {
                        let state = app.state::<AppState>();
                        log_backend_event(
                            &state,
                            "session",
                            "toggle drawing requested",
                            Some(serde_json::json!({ "reason": "tray-menu" })),
                            "info",
                        );
                        toggle_drawing(app);
                    }
                    "screenshot" => {
                        if let Err(err) = capture::start_capture_from_tray(app) {
                            warn!("Screenshot failed: {err}");
                        }
                    }
                    "zoom" => zoom::toggle_zoom_from_tray(app),
                    "settings" => open_settings(app),
                    "help" => open_settings_tab(app, Some("help")),
                    "about" => open_settings_tab(app, Some("about")),
                    "quit" => quit_app(app, "tray", Duration::from_millis(1500)),
                    _ => {}
                });
                let handle_click = handle.clone();
                tray.on_tray_icon_event(move |_tray, event| {
                    if let TrayIconEvent::Click {
                        button: tauri::tray::MouseButton::Left,
                        button_state: tauri::tray::MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let state = handle_click.state::<AppState>();
                        log_backend_event(
                            &state,
                            "session",
                            "toggle drawing requested",
                            Some(serde_json::json!({ "reason": "tray" })),
                            "info",
                        );
                        toggle_drawing(&handle_click);
                    }
                });
            }

            theme::apply_app_theme(&handle, &loaded.general.theme);

            #[cfg(target_os = "windows")]
            if let Some(window) = handle.get_webview_window("overlay") {
                video_compat::configure_overlay(&window);
            }

            setup_overlay_size(&handle);

            #[cfg(target_os = "macos")]
            {
                macos::configure_overlay_window(&handle);
                overlay::precreate_toolbar_window(&handle);
            }

            #[cfg(target_os = "windows")]
            {
                if let Some(window) = handle.get_webview_window("overlay") {
                    window
                        .set_background_color(Some(tauri::window::Color(0, 0, 0, 0)))
                        .ok();
                }
            }

            shortcuts::register_shortcuts(&handle);

            let ctrlc_handle = handle.clone();
            ctrlc::set_handler(move || {
                // Git Bash / tauri may tear down the console before the event
                // loop drains; quit_app's watchdog forces the exit so we never
                // leave a tray orphan.
                shutdown_from_console(&ctrlc_handle);
            })
            .ok();

            #[cfg(target_os = "windows")]
            {
                let host_handle = handle.clone();
                win32::watch_cargo_host_then(move || {
                    shutdown_from_console(&host_handle);
                });
            }

            Ok(())
        })
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::CloseRequested { api, .. }
                if window.label() == "overlay" || window.label() == "toolbar" =>
            {
                api.prevent_close();
                let app = window.app_handle();
                if window.label() == "overlay" && capture::is_capture_active(app) {
                    // Alt+F4 during a capture must end the session like Esc.
                    // Hiding only the window would leave an invisible drawing
                    // session that the next Alt+S tries to "cancel" back into.
                    let state = app.state::<capture::CaptureState>();
                    capture::cancel_capture(app, &state);
                } else {
                    window.hide().ok();
                }
            }
            tauri::WindowEvent::Focused(false) if window.label() == "overlay" => {
                let app = window.app_handle();
                // During screenshot capture the overlay may briefly lose focus to
                // its own pin/dialog; do not treat that as an annotation exit.
                if !capture::is_capture_active(app) {
                    let state = app.state::<AppState>();
                    overlay::on_overlay_focus_lost(app, &state);
                }
            }
            // WebView2 can lose the transparent clear color after long idle /
            // GPU recycle and repaint opaque black once it regains focus.
            tauri::WindowEvent::Focused(true) if window.label() == "overlay" => {
                overlay::reassert_overlay_transparency(window.app_handle());
            }
            // DPI change / monitor move can rebuild the compositor and drop the
            // transparent backdrop; re-assert it as soon as the scale settles.
            tauri::WindowEvent::ScaleFactorChanged { .. } if window.label() == "overlay" => {
                overlay::reassert_overlay_transparency(window.app_handle());
            }
            // WebView2 / set_theme may restore a cached icon.ico after post-show
            // set_icon; focus is a reliable later beat to re-apply brand blue.
            #[cfg(target_os = "windows")]
            tauri::WindowEvent::Focused(true) if window.label() == "settings" => {
                theme::apply_windows_brand_icons(window.app_handle());
                overlay::sync_preserved_escape(window.app_handle());
            }
            // Settings has its own Esc semantics; release the preserved-layer global Esc
            // while it owns focus and restore it when settings goes away.
            tauri::WindowEvent::Focused(_) if window.label() == "settings" => {
                overlay::sync_preserved_escape(window.app_handle());
            }
            tauri::WindowEvent::Destroyed if window.label() == "settings" => {
                #[cfg(target_os = "macos")]
                macos::restore_accessory_policy(window.app_handle());
                // A destroyed window may skip its final Focused(false); re-arm the
                // preserved-layer Esc binding if the ink is still on screen.
                overlay::sync_preserved_escape(window.app_handle());
            }
            tauri::WindowEvent::Focused(_) | tauri::WindowEvent::Destroyed
                if window.label().starts_with("pin-") =>
            {
                // Focused pins own Esc. Re-arm on blur/close even if focus
                // goes straight to another application's window.
                overlay::sync_preserved_escape(window.app_handle());
            }
            _ => {}
        })
        .build(tauri::generate_context!())
        .expect("error while building MarkerOn")
        .run(|app_handle, event| match event {
            RunEvent::ExitRequested { .. } => {
                // Keep the tray icon until the process is actually leaving: hiding
                // it here made a stalled exit look like a successful quit.
                crate::monitor::release_drawing_cursor_clip();
            }
            RunEvent::Exit => {
                shortcuts::unregister_all(app_handle);
                remove_main_tray(app_handle);
                crate::monitor::release_drawing_cursor_clip();
            }
            _ => {}
        });
}

#[cfg(all(test, windows))]
#[test]
fn tray_preserves_pause_and_keypad_names_without_adding_a_menu_accelerator() {
    for keys in ["Pause", "Alt+Pause", "Ctrl+Numpad1", "Ctrl+NumpadAdd"] {
        assert_eq!(
            tray_shortcut_text("Zoom", keys),
            Some(format!("Zoom\t{keys}"))
        );
    }
    for keys in ["", "Alt+S", "Ctrl+1", "PrintScreen", "F24", "NotAKey"] {
        assert_eq!(tray_shortcut_text("Zoom", keys), None);
    }
}

#[cfg(test)]
mod marketon_protocol_tests {
    use super::is_marketon_temp_bmp;
    use std::path::PathBuf;

    #[test]
    fn pin_protocol_serves_png_bytes_and_never_caches_stale_images() {
        let dir = std::env::temp_dir().join("MarkerOn");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(format!("pin-test protocol-{}.png", std::process::id()));
        let encoded = percent_encoding::utf8_percent_encode(
            path.to_str().unwrap(),
            percent_encoding::NON_ALPHANUMERIC,
        );
        let request = || {
            tauri::http::Request::builder()
                .uri(format!("http://markeron.localhost/{encoded}"))
                .body(Vec::new())
                .unwrap()
        };
        let bytes = crate::capture::encode_preview_png(&image::RgbaImage::new(3, 2)).unwrap();
        std::fs::write(&path, &bytes).unwrap();
        let response = super::serve_temp_bmp(request());
        std::fs::remove_file(&path).unwrap();
        assert_eq!(response.headers()["Content-Type"], "image/png");
        assert_eq!(response.headers()["Cache-Control"], "no-store");
        assert_eq!(response.body(), &bytes);
        assert_eq!(
            super::serve_temp_bmp(request()).status(),
            tauri::http::StatusCode::NOT_FOUND
        );
    }

    #[test]
    #[cfg(windows)]
    fn marketon_temp_bmp_allows_case_insensitive_prefix() {
        let dir = PathBuf::from(r"C:\Users\demo\AppData\Local\Temp\MarkerOn");
        let path = PathBuf::from(r"c:\users\demo\AppData\Local\Temp\MarkerOn\pin-1.bmp");
        assert!(is_marketon_temp_bmp(&path, &dir));
    }

    #[test]
    fn marketon_temp_bmp_rejects_escape() {
        let dir = PathBuf::from(r"C:\Users\demo\AppData\Local\Temp\MarkerOn");
        let path = PathBuf::from(r"C:\Users\demo\AppData\Local\Temp\MarkerOn\..\pin-1.bmp");
        assert!(!is_marketon_temp_bmp(&path, &dir));
    }

    #[test]
    fn marketon_temp_bmp_rejects_other_names() {
        let dir = PathBuf::from(r"C:\Users\demo\AppData\Local\Temp\MarkerOn");
        let path = PathBuf::from(r"C:\Users\demo\AppData\Local\Temp\MarkerOn\secret.bmp");
        assert!(!is_marketon_temp_bmp(&path, &dir));
    }
}
