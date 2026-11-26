//! Key down/up events through Raw Input, for the hotkey hints.
//!
//! One thread owns a hidden message-only window and sleeps in `GetMessageW`. The window is
//! registered for keyboard input with `RIDEV_INPUTSINK`, so it gets `WM_INPUT` for every key
//! whichever window has focus. A single `SetTimer` runs only while a hold is pending.
//! Not a `WH_KEYBOARD_LL` hook: that sits in the path of every keystroke on the system.
//! Elevated foreground windows don't deliver raw input to a non-elevated process.

use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::sync::{Mutex, OnceLock};

use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::UI::Input::{
    GetRawInputData, RegisterRawInputDevices, HRAWINPUT, RAWINPUT, RAWINPUTDEVICE, RAWINPUTHEADER,
    RIDEV_INPUTSINK, RIDEV_REMOVE, RID_INPUT, RIM_TYPEKEYBOARD, RIM_TYPEMOUSE,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, KillTimer, PostMessageW,
    RegisterClassW, SetTimer, HWND_MESSAGE, MSG, WM_APP, WM_INPUT, WM_TIMER, WNDCLASSW,
};

use super::{Key, Timer};
use crate::guard::{self, Input};

const RI_KEY_BREAK: u16 = 1;
const RI_KEY_E0: u16 = 2;
const RI_KEY_E1: u16 = 4;
const TIMER_ID: usize = 1;
const VK_ESCAPE: u16 = 0x1B;
const MOUSE_MOVE_ABSOLUTE: u16 = 1;
/// Any button going down: left, right, middle, button 4, button 5, and the wheel.
const MOUSE_DOWN_OR_WHEEL: u16 = 0x1 | 0x4 | 0x10 | 0x40 | 0x100 | 0x400;
/// WM_APP + 1: the guard was switched (wparam 1 = on).
const WM_GUARD: u32 = WM_APP + 1;

/// The watcher's window, and whether the guard is meant to be on (set before the window exists).
static WINDOW: AtomicIsize = AtomicIsize::new(0);
static GUARD_ON: AtomicBool = AtomicBool::new(false);
/// The last absolute pointer position, for devices that report absolute movement.
static LAST_ABS: Mutex<Option<(i32, i32)>> = Mutex::new(None);

/// While a computer-use reply runs, also listen to the mouse and report physical input to the
/// guard; off again when it ends, so the mouse costs nothing at idle.
pub fn set_guard(on: bool) {
    GUARD_ON.store(on, Ordering::SeqCst);
    let hwnd = WINDOW.load(Ordering::SeqCst);
    if hwnd != 0 {
        // SAFETY: posting to a window this module created; if it is gone the call just fails.
        unsafe {
            PostMessageW(hwnd as HWND, WM_GUARD, usize::from(on), 0);
        }
    }
}

fn register_mouse(hwnd: HWND, on: bool) {
    let device = RAWINPUTDEVICE {
        usUsagePage: 0x01, // generic desktop
        usUsage: 0x02,     // mouse
        dwFlags: if on { RIDEV_INPUTSINK } else { RIDEV_REMOVE },
        hwndTarget: if on { hwnd } else { std::ptr::null_mut() },
    };
    // SAFETY: a plain registration call on this thread.
    let ok = unsafe {
        RegisterRawInputDevices(&device, 1, std::mem::size_of::<RAWINPUTDEVICE>() as u32)
    };
    if ok == 0 {
        eprintln!("winku: raw input mouse registration failed, no hands-off guard");
    }
    *LAST_ABS.lock().unwrap_or_else(|e| e.into_inner()) = None;
}

struct Callbacks {
    on_key: fn(Key, bool) -> Timer,
    on_timer: fn() -> Option<u32>,
    delay_ms: u32,
}

static CALLBACKS: OnceLock<Callbacks> = OnceLock::new();

/// Starts the watcher thread. `on_key` runs on it for every key event; `on_timer` when the timer
/// fires (it may ask for another run). Safe to call once.
pub fn watch(on_key: fn(Key, bool) -> Timer, on_timer: fn() -> Option<u32>, delay_ms: u32) {
    if CALLBACKS
        .set(Callbacks {
            on_key,
            on_timer,
            delay_ms,
        })
        .is_err()
    {
        return;
    }
    std::thread::spawn(|| {
        // SAFETY: the window belongs to this thread and is serviced by its message loop.
        unsafe {
            let class: Vec<u16> = "WinkuKeyWatch\0".encode_utf16().collect();
            let wc = WNDCLASSW {
                lpfnWndProc: Some(proc),
                lpszClassName: class.as_ptr(),
                ..std::mem::zeroed()
            };
            RegisterClassW(&wc);
            let hwnd = CreateWindowExW(
                0,
                class.as_ptr(),
                std::ptr::null(),
                0,
                0,
                0,
                0,
                0,
                HWND_MESSAGE,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null(),
            );
            if hwnd.is_null() {
                return;
            }
            let device = RAWINPUTDEVICE {
                usUsagePage: 0x01, // generic desktop
                usUsage: 0x06,     // keyboard
                dwFlags: RIDEV_INPUTSINK,
                hwndTarget: hwnd,
            };
            if RegisterRawInputDevices(&device, 1, std::mem::size_of::<RAWINPUTDEVICE>() as u32)
                == 0
            {
                eprintln!("winku: raw input registration failed, no hotkey hints");
                return;
            }
            WINDOW.store(hwnd as isize, Ordering::SeqCst);
            // The guard may have been switched on before the window existed.
            if GUARD_ON.load(Ordering::SeqCst) {
                register_mouse(hwnd, true);
            }
            let mut msg: MSG = std::mem::zeroed();
            while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                DispatchMessageW(&msg);
            }
        }
    });
}

unsafe extern "system" fn proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    let Some(callbacks) = CALLBACKS.get() else {
        return DefWindowProcW(hwnd, msg, wparam, lparam);
    };
    match msg {
        WM_GUARD => {
            register_mouse(hwnd, wparam != 0);
            0
        }
        WM_INPUT => {
            let raw = read_raw(lparam as HRAWINPUT);
            if let Some(Raw::Key {
                vk, down, physical, ..
            }) = raw
            {
                if down && GUARD_ON.load(Ordering::Relaxed) {
                    guard::input(
                        if vk == VK_ESCAPE {
                            Input::Esc
                        } else {
                            Input::Key
                        },
                        physical,
                    );
                }
            } else if let Some(Raw::Mouse { input, physical }) = raw {
                if GUARD_ON.load(Ordering::Relaxed) {
                    guard::input(input, physical);
                }
            }
            if let Some(Raw::Key {
                key: Some(key),
                down,
                ..
            }) = raw
            {
                match (callbacks.on_key)(key, down) {
                    Timer::Start => {
                        SetTimer(hwnd, TIMER_ID, callbacks.delay_ms, None);
                    }
                    Timer::Cancel => {
                        KillTimer(hwnd, TIMER_ID);
                    }
                    Timer::Keep => {}
                }
            }
            // The system cleans up after WM_INPUT in DefWindowProc.
            DefWindowProcW(hwnd, msg, wparam, lparam)
        }
        WM_TIMER if wparam == TIMER_ID => {
            KillTimer(hwnd, TIMER_ID);
            if let Some(again) = (callbacks.on_timer)() {
                SetTimer(hwnd, TIMER_ID, again, None);
            }
            0
        }
        _ => DefWindowProcW(hwnd, msg, wparam, lparam),
    }
}

/// One raw input record, reduced. Input injected with SendInput has no device handle.
#[derive(Clone, Copy)]
enum Raw {
    Key {
        key: Option<Key>,
        vk: u16,
        down: bool,
        physical: bool,
    },
    Mouse {
        input: Input,
        physical: bool,
    },
}

unsafe fn read_raw(handle: HRAWINPUT) -> Option<Raw> {
    let mut input: RAWINPUT = std::mem::zeroed();
    let mut size = std::mem::size_of::<RAWINPUT>() as u32;
    let read = GetRawInputData(
        handle,
        RID_INPUT,
        &mut input as *mut RAWINPUT as *mut _,
        &mut size,
        std::mem::size_of::<RAWINPUTHEADER>() as u32,
    );
    if read == u32::MAX {
        return None;
    }
    let physical = !input.header.hDevice.is_null();
    match input.header.dwType {
        RIM_TYPEKEYBOARD => {
            let kb = input.data.keyboard;
            Some(Raw::Key {
                key: key_from(kb.VKey, kb.MakeCode, kb.Flags),
                vk: kb.VKey,
                down: kb.Flags & RI_KEY_BREAK == 0,
                physical,
            })
        }
        RIM_TYPEMOUSE => {
            let mouse = input.data.mouse;
            let buttons = mouse.Anonymous.Anonymous.usButtonFlags;
            let (dx, dy) = if mouse.usFlags & MOUSE_MOVE_ABSOLUTE != 0 {
                let mut last = LAST_ABS.lock().unwrap_or_else(|e| e.into_inner());
                let now = (mouse.lLastX, mouse.lLastY);
                let d = last.map_or((0, 0), |(x, y)| (now.0 - x, now.1 - y));
                *last = Some(now);
                d
            } else {
                (mouse.lLastX, mouse.lLastY)
            };
            let input = if buttons & MOUSE_DOWN_OR_WHEEL != 0 {
                Input::Button
            } else if dx != 0 || dy != 0 {
                Input::Move(dx, dy)
            } else {
                return None;
            };
            Some(Raw::Mouse { input, physical })
        }
        _ => None,
    }
}

/// Maps a RAWKEYBOARD record to a key. Raw input reports `Ctrl`, `Alt` and `Shift` generically
/// (VK_CONTROL, VK_MENU, VK_SHIFT): the side comes from the E0 flag, or the scan code for Shift.
/// None for fake keys (VK 0xFF, the E0-prefixed Shift Windows injects around arrows, the
/// E1-prefixed Pause).
fn key_from(vk: u16, make: u16, flags: u16) -> Option<Key> {
    if vk == 0xFF || flags & RI_KEY_E1 != 0 {
        return None;
    }
    let e0 = flags & RI_KEY_E0 != 0;
    Some(match vk {
        0x11 if e0 => Key::RCtrl,
        0x11 => Key::LCtrl,
        0x12 if e0 => Key::RAlt,
        0x12 => Key::LAlt,
        0x10 if e0 => return None,
        0x10 if make == 0x36 => Key::RShift,
        0x10 => Key::LShift,
        0x5B => Key::LWin,
        0x5C => Key::RWin,
        0xA0 => Key::LShift,
        0xA1 => Key::RShift,
        0xA2 => Key::LCtrl,
        0xA3 => Key::RCtrl,
        0xA4 => Key::LAlt,
        0xA5 => Key::RAlt,
        other => Key::Other(other),
    })
}
