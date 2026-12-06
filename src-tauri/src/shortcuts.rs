use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};
use tracing::{info, warn};

use crate::config::{lock_or_recover, AppState};
use crate::diagnostics::log_backend_event;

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

    let app_handle = app.clone();
    if let Some(shortcut) = parse_shortcut(&config.shortcuts.toggle_drawing) {
        let h = app_handle.clone();
        if let Err(e) =
            app.global_shortcut()
                .on_shortcut(shortcut, move |_app, _shortcut, event| {
                    if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        let state = h.state::<AppState>();
                        log_backend_event(
                            &state,
                            "session",
                            "toggle drawing requested",
                            Some(serde_json::json!({ "reason": "global-shortcut" })),
                            "info",
                        );
                        crate::toggle_drawing(&h);
                    }
                })
        {
            warn!("Failed to register toggle_drawing shortcut: {}", e);
        } else {
            info!(
                "Registered toggle_drawing shortcut: {}",
                config.shortcuts.toggle_drawing
            );
        }
    }

    if let Some(shortcut) = parse_shortcut(&config.shortcuts.clear_drawing) {
        if let Err(e) = app
            .global_shortcut()
            .on_shortcut(shortcut, move |app, _shortcut, event| {
                if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                    let state = app.state::<crate::config::AppState>();
                    log_backend_event(
                        &state,
                        "action",
                        "canvas cleared",
                        Some(serde_json::json!({ "reason": "global-shortcut" })),
                        "info",
                    );
                    crate::clear_drawing(app, &state);
                }
            })
        {
            warn!("Failed to register clear_drawing shortcut: {}", e);
        }
    }

    if let Some(shortcut) = parse_shortcut(&config.shortcuts.toggle_penetration) {
        if let Err(e) = app
            .global_shortcut()
            .on_shortcut(shortcut, move |app, _shortcut, event| {
                if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                    let state = app.state::<crate::config::AppState>();
                    log_backend_event(
                        &state,
                        "action",
                        "toggle penetration requested",
                        Some(serde_json::json!({ "reason": "global-shortcut" })),
                        "info",
                    );
                    crate::toggle_penetration_mode(app, &state);
                }
            })
        {
            warn!("Failed to register toggle_penetration shortcut: {}", e);
        } else {
            info!(
                "Registered toggle_penetration shortcut: {}",
                config.shortcuts.toggle_penetration
            );
        }
    }

    if let Some(shortcut) = parse_shortcut(&config.shortcuts.screenshot) {
        let app_handle = app.clone();
        if let Err(e) =
            app.global_shortcut()
                .on_shortcut(shortcut, move |_app, _shortcut, event| {
                    if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        let state = app_handle.state::<AppState>();
                        log_backend_event(
                            &state,
                            "action",
                            "screenshot requested",
                            Some(serde_json::json!({ "reason": "global-shortcut" })),
                            "info",
                        );
                        if let Err(err) = crate::capture::start_capture(&app_handle) {
                            warn!("Screenshot shortcut failed: {}", err);
                        }
                    }
                })
        {
            warn!("Failed to register screenshot shortcut: {}", e);
        } else {
            info!(
                "Registered screenshot shortcut: {}",
                config.shortcuts.screenshot
            );
        }
    }

    if let Some(shortcut) = parse_shortcut(&config.shortcuts.pin_from_clipboard) {
        let app_handle = app.clone();
        if let Err(e) =
            app.global_shortcut()
                .on_shortcut(shortcut, move |_app, _shortcut, event| {
                    if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        // During a capture Alt+D pins the current selection, the
                        // same as the toolbar button; the overlay owns that action.
                        if let Some(generation) = crate::capture::active_generation(&app_handle) {
                            let _ = app_handle.emit_to(
                                crate::capture::OVERLAY_LABEL,
                                "capture-pin-request",
                                generation,
                            );
                            // DOM fallback when Tauri listen callbacks were dropped (HMR).
                            if let Some(overlay) =
                                app_handle.get_webview_window(crate::capture::OVERLAY_LABEL)
                            {
                                let _ = overlay.eval(format!(
                                    "window.dispatchEvent(new CustomEvent('markeron-capture-pin', {{ detail: {generation} }}))"
                                ));
                            }
                            return;
                        }
                        if let Err(err) = crate::pin::pin_from_clipboard(&app_handle) {
                            // No image on the clipboard: Alt+D is simply a no-op.
                            if err == crate::pin::NO_CLIPBOARD_IMAGE {
                                tracing::debug!("Pin from clipboard: no clipboard image");
                                return;
                            }
                            warn!("Pin from clipboard failed: {}", err);
                            let s = crate::i18n::strings();
                            // Never block the main thread here: this handler runs on
                            // the thread that owns the event loop and the tray menu.
                            app_handle
                                .dialog()
                                .message(&err)
                                .title(s.pin_failed)
                                .show(|_| {});
                        }
                    }
                })
        {
            warn!("Failed to register pin_from_clipboard shortcut: {}", e);
        } else {
            info!(
                "Registered pin_from_clipboard shortcut: {}",
                config.shortcuts.pin_from_clipboard
            );
        }
    }

    if let Some(shortcut) = parse_shortcut(&config.shortcuts.zoom) {
        let app_handle = app.clone();
        if let Err(e) =
            app.global_shortcut()
                .on_shortcut(shortcut, move |_app, _shortcut, event| {
                    if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        let state = app_handle.state::<AppState>();
                        log_backend_event(
                            &state,
                            "action",
                            "zoom toggle requested",
                            Some(serde_json::json!({ "reason": "global-shortcut" })),
                            "info",
                        );
                        crate::zoom::toggle(&app_handle);
                    }
                })
        {
            warn!("Failed to register zoom shortcut: {}", e);
        } else {
            info!("Registered zoom shortcut: {}", config.shortcuts.zoom);
        }
    }

    // `unregister_all` dropped the preserved-layer Esc binding along with the configured
    // shortcuts; re-register it if the ink is still on screen.
    crate::overlay::sync_preserved_escape(app);
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
