//! Keep a pin's live size while Windows drags it (#105).
//!
//! `startDragging()` hands the pin to Windows' modal move loop, which places the
//! window at "start rect + cursor offset" on every mouse move. A wheel zoom
//! during the drag resizes the window, and the next move would restore the size
//! and position captured when the drag began. This subclass rewrites each
//! `WM_MOVING` rect from the window's *current* rect plus the cursor movement
//! since the previous step, so zoom changes made mid-drag survive.

use std::io;

use tauri::WebviewWindow;
use tracing::warn;
use windows_sys::Win32::{
    Foundation::{BOOL, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
    UI::WindowsAndMessaging::{
        GetCursorPos, GetWindowRect, IsWindow, WM_ENTERSIZEMOVE, WM_EXITSIZEMOVE, WM_MOVING,
        WM_NCDESTROY,
    },
};

const SUBCLASS_ID: usize = 0x4d4f_0105;
type SubclassProc = unsafe extern "system" fn(HWND, u32, WPARAM, LPARAM, usize, usize) -> LRESULT;
type CursorSource = fn() -> Option<(i32, i32)>;

// Use the common-controls subclass chain; never replace tao/WebView2's WndProc.
#[link(name = "comctl32")]
extern "system" {
    fn SetWindowSubclass(
        hwnd: HWND,
        callback: Option<SubclassProc>,
        id: usize,
        data: usize,
    ) -> BOOL;
    fn RemoveWindowSubclass(hwnd: HWND, callback: Option<SubclassProc>, id: usize) -> BOOL;
    fn DefSubclassProc(hwnd: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT;
}

struct DragState {
    /// Cursor position at the previous move step; `None` outside a move loop.
    last_cursor: Option<(i32, i32)>,
    cursor: CursorSource,
}

fn system_cursor() -> Option<(i32, i32)> {
    let mut point = POINT { x: 0, y: 0 };
    // SAFETY: `point` is a valid out-pointer for the duration of the call.
    (unsafe { GetCursorPos(&mut point) } != 0).then_some((point.x, point.y))
}

/// Move `current` by the cursor delta, keeping its size.
fn follow_cursor(current: RECT, last: (i32, i32), cursor: (i32, i32)) -> RECT {
    let dx = cursor.0 - last.0;
    let dy = cursor.1 - last.1;
    RECT {
        left: current.left + dx,
        top: current.top + dy,
        right: current.right + dx,
        bottom: current.bottom + dy,
    }
}

unsafe extern "system" fn pin_drag_proc(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    data: usize,
) -> LRESULT {
    let state = data as *mut DragState;
    match message {
        WM_NCDESTROY => {
            RemoveWindowSubclass(hwnd, Some(pin_drag_proc), SUBCLASS_ID);
            let result = DefSubclassProc(hwnd, message, wparam, lparam);
            drop(Box::from_raw(state));
            return result;
        }
        WM_ENTERSIZEMOVE => (*state).last_cursor = ((*state).cursor)(),
        WM_EXITSIZEMOVE => (*state).last_cursor = None,
        WM_MOVING if lparam != 0 => {
            let result = DefSubclassProc(hwnd, message, wparam, lparam);
            let (Some(last), Some(cursor)) = ((*state).last_cursor, ((*state).cursor)()) else {
                return result;
            };
            let mut current = RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            };
            if GetWindowRect(hwnd, &mut current) == 0 {
                return result;
            }
            *(lparam as *mut RECT) = follow_cursor(current, last, cursor);
            (*state).last_cursor = Some(cursor);
            return 1;
        }
        _ => {}
    }
    DefSubclassProc(hwnd, message, wparam, lparam)
}

/// Must run on the window's owning UI thread.
unsafe fn install(hwnd: HWND, cursor: CursorSource) -> io::Result<()> {
    let state = Box::into_raw(Box::new(DragState {
        last_cursor: None,
        cursor,
    }));
    if SetWindowSubclass(hwnd, Some(pin_drag_proc), SUBCLASS_ID, state as usize) == 0 {
        drop(Box::from_raw(state));
        return Err(io::Error::other("SetWindowSubclass failed"));
    }
    Ok(())
}

/// Install the drag fix on a newly built pin window. Call once per window.
pub fn configure_pin(window: &WebviewWindow) {
    let Ok(hwnd) = window.hwnd() else {
        warn!("pin-drag: cannot inspect pin HWND");
        return;
    };
    // HWND is a raw pointer (not Send); the subclass must be set on the UI thread.
    let hwnd = hwnd.0 as isize;
    let scheduled = window.run_on_main_thread(move || unsafe {
        let hwnd = hwnd as HWND;
        if IsWindow(hwnd) == 0 {
            return;
        }
        if let Err(error) = install(hwnd, system_cursor) {
            warn!(%error, "pin-drag: could not subclass pin window");
        }
    });
    if let Err(error) = scheduled {
        warn!(%error, "pin-drag: could not schedule pin subclass");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, SendMessageW, SetWindowPos, SWP_NOACTIVATE, SWP_NOMOVE,
        SWP_NOZORDER, WS_POPUP,
    };

    thread_local! {
        static FAKE_CURSOR: Cell<(i32, i32)> = const { Cell::new((0, 0)) };
    }

    fn fake_cursor() -> Option<(i32, i32)> {
        Some(FAKE_CURSOR.with(Cell::get))
    }

    struct TestWindow(HWND);
    impl Drop for TestWindow {
        fn drop(&mut self) {
            unsafe { DestroyWindow(self.0) };
        }
    }

    fn rect(left: i32, top: i32, right: i32, bottom: i32) -> RECT {
        RECT {
            left,
            top,
            right,
            bottom,
        }
    }

    fn as_tuple(r: RECT) -> (i32, i32, i32, i32) {
        (r.left, r.top, r.right, r.bottom)
    }

    unsafe fn moving(hwnd: HWND, proposed: RECT) -> RECT {
        let mut proposed = proposed;
        SendMessageW(hwnd, WM_MOVING, 0, &mut proposed as *mut RECT as LPARAM);
        proposed
    }

    #[test]
    fn follow_cursor_moves_by_cursor_delta_and_keeps_size() {
        let moved = follow_cursor(rect(100, 200, 400, 350), (10, 10), (25, 5));
        assert_eq!(as_tuple(moved), (115, 195, 415, 345));
    }

    #[test]
    fn drag_keeps_a_size_changed_during_the_move_loop() {
        unsafe {
            let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
            let hwnd = CreateWindowExW(
                0,
                class.as_ptr(),
                std::ptr::null(),
                WS_POPUP,
                100,
                100,
                200,
                100,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null(),
            );
            assert!(!hwnd.is_null(), "{}", io::Error::last_os_error());
            let _window = TestWindow(hwnd);
            install(hwnd, fake_cursor).unwrap();

            // Outside a move loop the proposed rect passes through untouched.
            assert_eq!(as_tuple(moving(hwnd, rect(1, 2, 3, 4))), (1, 2, 3, 4));

            FAKE_CURSOR.with(|c| c.set((150, 150)));
            SendMessageW(hwnd, WM_ENTERSIZEMOVE, 0, 0);

            // Wheel zoom mid-drag: the window grows to 300x150.
            SetWindowPos(
                hwnd,
                std::ptr::null_mut(),
                0,
                0,
                300,
                150,
                SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE,
            );

            // The move loop proposes the stale start size; the pin keeps 300x150
            // and follows the cursor delta instead.
            FAKE_CURSOR.with(|c| c.set((160, 145)));
            let next = moving(hwnd, rect(110, 95, 310, 195));
            assert_eq!(as_tuple(next), (110, 95, 410, 245));

            // Deltas accumulate from the previous step, not the drag start.
            SetWindowPos(
                hwnd,
                std::ptr::null_mut(),
                next.left,
                next.top,
                next.right - next.left,
                next.bottom - next.top,
                SWP_NOZORDER | SWP_NOACTIVATE,
            );
            FAKE_CURSOR.with(|c| c.set((170, 145)));
            assert_eq!(
                as_tuple(moving(hwnd, rect(120, 95, 320, 195))),
                (120, 95, 420, 245)
            );

            SendMessageW(hwnd, WM_EXITSIZEMOVE, 0, 0);
            assert_eq!(as_tuple(moving(hwnd, rect(1, 2, 3, 4))), (1, 2, 3, 4));
        }
    }
}
