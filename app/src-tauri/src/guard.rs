//! Hands off while Winku operates the screen.
//!
//! From the first `desktop_*` tool of a reply until the reply ends, the Raw Input watcher
//! (`hint/rawinput.rs`, Windows) also listens to the mouse. Only physical input counts: input
//! Winku sends itself (SendInput, which agent-desktop uses) carries no device handle and is
//! ignored. A physical `Esc` aborts the reply. Any other key, click or real mouse movement makes
//! the eyes look worried (`interference` on the `ui` channel). A key or click is also interference
//! for the engine (`user_interference`), with the window it went to: the foreground window for a
//! key, the window under the pointer for a click or the wheel. The engine then holds back
//! physical input in that window only until it has looked again, so a user working in another
//! window never locks the agent out. Mouse movement alone tells the engine nothing.
//! Outside a computer-use reply nothing is registered, so the idle cost is zero.
//! The decisions live in `Guard` and `Watch`, which are pure and tested below.

use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

/// At most one report in this long, per window (and one for movement).
const DEBOUNCE: Duration = Duration::from_secs(2);
/// Mouse movement below this many pixels (summed) is noise, not a hand on the mouse.
const MOVE_THRESHOLD: i32 = 8;

/// One input event, reduced to what the guard cares about. Only the Windows raw-input hook
/// builds these; elsewhere only the tests do.
#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Input {
    Esc,
    Key,
    Button,
    /// Relative mouse movement.
    Move(i32, i32),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    Ignore,
    Abort,
    /// The mouse moved: the eyes look worried, the engine isn't told.
    Moved,
    /// A key or click: the eyes look worried and the engine is told which window it went to.
    Interference,
}

#[derive(Debug, Default)]
pub struct Guard {
    on: bool,
    /// When each window (None: unknown) last had a key or click reported.
    reported: Vec<(Option<isize>, Instant)>,
    last_move: Option<Instant>,
    moved: i32,
}

fn recent(at: Option<Instant>, now: Instant) -> bool {
    at.is_some_and(|at| now.saturating_duration_since(at) < DEBOUNCE)
}

impl Guard {
    pub fn set(&mut self, on: bool) {
        self.on = on;
        self.moved = 0;
        self.reported.clear();
        self.last_move = None;
    }

    /// What to do about an input event. `physical` is false for injected input; `window` is the
    /// window a key or click went to (ignored for movement).
    pub fn decide(
        &mut self,
        input: Input,
        physical: bool,
        window: Option<isize>,
        now: Instant,
    ) -> Verdict {
        if !self.on || !physical {
            return Verdict::Ignore;
        }
        match input {
            Input::Esc => Verdict::Abort,
            Input::Move(dx, dy) => {
                self.moved = self.moved.saturating_add(dx.abs().saturating_add(dy.abs()));
                if self.moved < MOVE_THRESHOLD {
                    return Verdict::Ignore;
                }
                self.moved = 0;
                if recent(self.last_move, now) {
                    return Verdict::Ignore;
                }
                self.last_move = Some(now);
                Verdict::Moved
            }
            Input::Key | Input::Button => {
                self.reported
                    .retain(|(_, at)| now.saturating_duration_since(*at) < DEBOUNCE);
                if self.reported.iter().any(|(w, _)| *w == window) {
                    return Verdict::Ignore;
                }
                self.reported.push((window, now));
                Verdict::Interference
            }
        }
    }
}

/// Follows the engine's records to know when a computer-use reply starts and ends.
#[derive(Debug, Default)]
pub struct Watch {
    reply: Option<String>,
}

impl Watch {
    /// `Some(true)` when the guard should go on, `Some(false)` when it should go off.
    pub fn observe(&mut self, record: &Value) -> Option<bool> {
        let id = record["id"].as_str();
        match record["type"].as_str()? {
            "tool_start" if record["name"].as_str()?.starts_with("desktop_") => {
                let first = self.reply.is_none();
                self.reply = Some(id.unwrap_or_default().to_string());
                first.then_some(true)
            }
            "reply_end" | "action_end" | "error" => {
                let mine = self.reply.as_deref()?;
                // An error with no id is not tied to a reply: it ends the guard too.
                if id.is_some_and(|id| id != mine) {
                    return None;
                }
                self.reply = None;
                Some(false)
            }
            _ => None,
        }
    }

    /// The engine went away.
    pub fn reset(&mut self) -> Option<bool> {
        self.reply.take().map(|_| false)
    }
}

static APP: OnceLock<AppHandle> = OnceLock::new();
static GUARD: Mutex<Option<Guard>> = Mutex::new(None);
static WATCH: Mutex<Option<Watch>> = Mutex::new(None);

pub fn init(app: &AppHandle) {
    let _ = APP.set(app.clone());
}

fn with<T>(f: impl FnOnce(&mut Guard) -> T) -> T {
    let mut guard = GUARD.lock().unwrap_or_else(|e| e.into_inner());
    f(guard.get_or_insert_with(Guard::default))
}

/// An engine record went by: switch the guard on or off when a computer-use reply starts or ends.
pub fn on_engine_record(record: &Value) {
    let change = {
        let mut watch = WATCH.lock().unwrap_or_else(|e| e.into_inner());
        watch.get_or_insert_with(Watch::default).observe(record)
    };
    if let Some(on) = change {
        engage(on);
    }
}

/// The engine process ended: nothing to guard.
pub fn on_engine_exit() {
    let change = {
        let mut watch = WATCH.lock().unwrap_or_else(|e| e.into_inner());
        watch.get_or_insert_with(Watch::default).reset()
    };
    if let Some(on) = change {
        engage(on);
    }
}

fn engage(on: bool) {
    with(|g| g.set(on));
    crate::hint::set_guard(on);
}

/// The window a key or click goes to: the foreground window for a key, the top-level window under
/// the pointer for a click or the wheel. None when it can't be told.
#[cfg(windows)]
fn window_of(input: Input) -> Option<crate::platform::WindowHandle> {
    use crate::platform::{self, WindowHandle};
    let window = match input {
        Input::Key => platform::foreground_window(),
        Input::Button => {
            let (x, y) = platform::cursor_position()?;
            platform::root_window_at(x, y)
        }
        Input::Esc | Input::Move(..) => return None,
    };
    (window != WindowHandle(0)).then_some(window)
}

#[cfg(not(windows))]
#[allow(dead_code)]
fn window_of(_input: Input) -> Option<crate::platform::WindowHandle> {
    None
}

/// An input event from the watcher thread (`physical` false: Winku's own injected input).
#[cfg_attr(not(windows), allow(dead_code))]
pub fn input(input: Input, physical: bool) {
    let window = if physical && matches!(input, Input::Key | Input::Button) {
        window_of(input)
    } else {
        None
    };
    let verdict = with(|g| g.decide(input, physical, window.map(|w| w.0), Instant::now()));
    let Some(app) = APP.get() else { return };
    let engine = app.state::<crate::engine::Engine>();
    match verdict {
        Verdict::Ignore => {}
        Verdict::Abort => {
            let _ = engine.send(&json!({ "type": "abort" }));
        }
        Verdict::Moved | Verdict::Interference => {
            let _ = app.emit_to(
                crate::window::MAIN,
                "ui",
                &json!({ "kind": "interference" }),
            );
            if verdict == Verdict::Interference {
                let _ = engine.send(&interference_record(window));
            }
        }
    }
}

/// The `user_interference` record for the engine: with the agent-desktop id of the window the
/// input went to, when known.
#[cfg_attr(not(windows), allow(dead_code))]
fn interference_record(window: Option<crate::platform::WindowHandle>) -> Value {
    match window {
        Some(window) => json!({
            "type": "user_interference",
            "window": crate::capture::agent_desktop_window_id(window),
        }),
        None => json!({ "type": "user_interference" }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn on() -> Guard {
        let mut g = Guard::default();
        g.set(true);
        g
    }

    fn ms(base: Instant, n: u64) -> Instant {
        base + Duration::from_millis(n)
    }

    const A: Option<isize> = Some(101);
    const B: Option<isize> = Some(202);

    #[test]
    fn off_ignores_everything() {
        let mut g = Guard::default();
        let t = Instant::now();
        assert_eq!(g.decide(Input::Esc, true, None, t), Verdict::Ignore);
        assert_eq!(g.decide(Input::Key, true, A, t), Verdict::Ignore);
    }

    #[test]
    fn injected_input_is_ignored() {
        let mut g = on();
        let t = Instant::now();
        assert_eq!(g.decide(Input::Esc, false, None, t), Verdict::Ignore);
        assert_eq!(g.decide(Input::Key, false, A, t), Verdict::Ignore);
        assert_eq!(g.decide(Input::Button, false, A, t), Verdict::Ignore);
        assert_eq!(
            g.decide(Input::Move(50, 50), false, None, t),
            Verdict::Ignore
        );
    }

    #[test]
    fn physical_esc_aborts_even_right_after_an_interference() {
        let mut g = on();
        let t = Instant::now();
        assert_eq!(g.decide(Input::Key, true, A, t), Verdict::Interference);
        assert_eq!(g.decide(Input::Esc, true, None, ms(t, 10)), Verdict::Abort);
    }

    #[test]
    fn keys_and_buttons_interfere() {
        let mut g = on();
        let t = Instant::now();
        assert_eq!(g.decide(Input::Key, true, A, t), Verdict::Interference);
        assert_eq!(
            g.decide(Input::Button, true, A, ms(t, 3000)),
            Verdict::Interference
        );
    }

    #[test]
    fn reports_are_debounced_per_window() {
        let mut g = on();
        let t = Instant::now();
        assert_eq!(g.decide(Input::Key, true, A, t), Verdict::Interference);
        assert_eq!(g.decide(Input::Key, true, A, ms(t, 1999)), Verdict::Ignore);
        // Another window right away is news: the engine must hear which windows were touched.
        assert_eq!(
            g.decide(Input::Button, true, B, ms(t, 10)),
            Verdict::Interference
        );
        assert_eq!(
            g.decide(Input::Key, true, None, ms(t, 20)),
            Verdict::Interference
        );
        assert_eq!(
            g.decide(Input::Key, true, A, ms(t, 2000)),
            Verdict::Interference
        );
    }

    #[test]
    fn mouse_movement_only_moves_the_eyes() {
        let mut g = on();
        let t = Instant::now();
        assert_eq!(g.decide(Input::Move(1, 1), true, None, t), Verdict::Ignore);
        assert_eq!(g.decide(Input::Move(2, 1), true, None, t), Verdict::Ignore);
        assert_eq!(g.decide(Input::Move(3, 3), true, None, t), Verdict::Moved);
        // Debounced, and the count starts again after a report.
        assert_eq!(
            g.decide(Input::Move(30, 0), true, None, ms(t, 100)),
            Verdict::Ignore
        );
        assert_eq!(
            g.decide(Input::Move(1, 0), true, None, ms(t, 5000)),
            Verdict::Ignore
        );
        // Movement doesn't hold back a click's report.
        assert_eq!(
            g.decide(Input::Button, true, A, ms(t, 5001)),
            Verdict::Interference
        );
    }

    #[test]
    fn turning_it_off_and_on_forgets_the_debounce() {
        let mut g = on();
        let t = Instant::now();
        assert_eq!(g.decide(Input::Key, true, A, t), Verdict::Interference);
        g.set(false);
        g.set(true);
        assert_eq!(
            g.decide(Input::Key, true, A, ms(t, 10)),
            Verdict::Interference
        );
    }

    #[test]
    fn the_engine_record_names_the_window() {
        use crate::platform::WindowHandle;
        assert_eq!(
            interference_record(Some(WindowHandle(4242))),
            json!({ "type": "user_interference", "window": "w-4242" })
        );
        assert_eq!(
            interference_record(None),
            json!({ "type": "user_interference" })
        );
    }

    fn rec(kind: &str, name: Option<&str>, id: Option<&str>) -> Value {
        let mut v = json!({ "type": kind });
        if let Some(n) = name {
            v["name"] = json!(n);
        }
        if let Some(i) = id {
            v["id"] = json!(i);
        }
        v
    }

    #[test]
    fn watch_goes_on_at_the_first_desktop_tool_only() {
        let mut w = Watch::default();
        assert_eq!(
            w.observe(&rec("tool_start", Some("bash"), Some("r1"))),
            None
        );
        assert_eq!(
            w.observe(&rec("tool_start", Some("desktop_observe"), Some("r1"))),
            Some(true)
        );
        assert_eq!(
            w.observe(&rec("tool_start", Some("desktop_act"), Some("r1"))),
            None
        );
    }

    #[test]
    fn watch_goes_off_when_that_reply_ends_or_fails() {
        for end in ["reply_end", "action_end", "error"] {
            let mut w = Watch::default();
            w.observe(&rec("tool_start", Some("desktop_act"), Some("r1")));
            assert_eq!(
                w.observe(&rec(end, None, Some("r2"))),
                None,
                "{end}: another reply"
            );
            assert_eq!(w.observe(&rec(end, None, Some("r1"))), Some(false), "{end}");
            assert_eq!(
                w.observe(&rec(end, None, Some("r1"))),
                None,
                "{end}: already off"
            );
        }
    }

    #[test]
    fn an_error_without_an_id_ends_it_and_so_does_the_engine_exiting() {
        let mut w = Watch::default();
        w.observe(&rec("tool_start", Some("desktop_act"), Some("r1")));
        assert_eq!(w.observe(&rec("error", None, None)), Some(false));
        w.observe(&rec("tool_start", Some("desktop_act"), Some("r3")));
        assert_eq!(w.reset(), Some(false));
        assert_eq!(w.reset(), None);
    }
}
