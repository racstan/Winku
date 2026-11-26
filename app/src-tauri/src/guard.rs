//! Hands off while Winku operates the screen.
//!
//! From the first `desktop_*` tool of a reply until the reply ends, the Raw Input watcher
//! (`hint/rawinput.rs`, Windows) also listens to the mouse. Only physical input counts: input
//! Winku sends itself (SendInput, which agent-desktop uses) carries no device handle and is
//! ignored. A physical `Esc` aborts the reply; any other key, click or real mouse movement is
//! interference: the eyes look worried (`interference` on the `ui` channel) and the engine is
//! told (`user_interference`) so the next computer-use result says the screen may have changed.
//! Outside a computer-use reply nothing is registered, so the idle cost is zero.
//! The decisions live in `Guard` and `Watch`, which are pure and tested below.

use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

/// At most one interference report in this long.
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
    Interference,
}

#[derive(Debug, Default)]
pub struct Guard {
    on: bool,
    last_report: Option<Instant>,
    moved: i32,
}

impl Guard {
    pub fn set(&mut self, on: bool) {
        self.on = on;
        self.moved = 0;
        self.last_report = None;
    }

    /// What to do about an input event. `physical` is false for injected input.
    pub fn decide(&mut self, input: Input, physical: bool, now: Instant) -> Verdict {
        if !self.on || !physical {
            return Verdict::Ignore;
        }
        match input {
            Input::Esc => return Verdict::Abort,
            Input::Move(dx, dy) => {
                self.moved = self.moved.saturating_add(dx.abs().saturating_add(dy.abs()));
                if self.moved < MOVE_THRESHOLD {
                    return Verdict::Ignore;
                }
            }
            Input::Key | Input::Button => {}
        }
        self.moved = 0;
        if self
            .last_report
            .is_some_and(|at| now.saturating_duration_since(at) < DEBOUNCE)
        {
            return Verdict::Ignore;
        }
        self.last_report = Some(now);
        Verdict::Interference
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

/// An input event from the watcher thread (`physical` false: Winku's own injected input).
#[cfg_attr(not(windows), allow(dead_code))]
pub fn input(input: Input, physical: bool) {
    let verdict = with(|g| g.decide(input, physical, Instant::now()));
    let Some(app) = APP.get() else { return };
    let engine = app.state::<crate::engine::Engine>();
    match verdict {
        Verdict::Ignore => {}
        Verdict::Abort => {
            let _ = engine.send(&json!({ "type": "abort" }));
        }
        Verdict::Interference => {
            let _ = app.emit_to(
                crate::window::MAIN,
                "ui",
                &json!({ "kind": "interference" }),
            );
            let _ = engine.send(&json!({ "type": "user_interference" }));
        }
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

    #[test]
    fn off_ignores_everything() {
        let mut g = Guard::default();
        let t = Instant::now();
        assert_eq!(g.decide(Input::Esc, true, t), Verdict::Ignore);
        assert_eq!(g.decide(Input::Key, true, t), Verdict::Ignore);
    }

    #[test]
    fn injected_input_is_ignored() {
        let mut g = on();
        let t = Instant::now();
        assert_eq!(g.decide(Input::Esc, false, t), Verdict::Ignore);
        assert_eq!(g.decide(Input::Key, false, t), Verdict::Ignore);
        assert_eq!(g.decide(Input::Button, false, t), Verdict::Ignore);
        assert_eq!(g.decide(Input::Move(50, 50), false, t), Verdict::Ignore);
    }

    #[test]
    fn physical_esc_aborts_even_right_after_an_interference() {
        let mut g = on();
        let t = Instant::now();
        assert_eq!(g.decide(Input::Key, true, t), Verdict::Interference);
        assert_eq!(g.decide(Input::Esc, true, ms(t, 10)), Verdict::Abort);
    }

    #[test]
    fn keys_and_buttons_interfere() {
        let mut g = on();
        let t = Instant::now();
        assert_eq!(g.decide(Input::Key, true, t), Verdict::Interference);
        assert_eq!(
            g.decide(Input::Button, true, ms(t, 3000)),
            Verdict::Interference
        );
    }

    #[test]
    fn reports_are_debounced_to_one_per_two_seconds() {
        let mut g = on();
        let t = Instant::now();
        assert_eq!(g.decide(Input::Key, true, t), Verdict::Interference);
        assert_eq!(g.decide(Input::Key, true, ms(t, 1999)), Verdict::Ignore);
        assert_eq!(
            g.decide(Input::Key, true, ms(t, 2000)),
            Verdict::Interference
        );
    }

    #[test]
    fn small_mouse_jitter_adds_up_but_stays_quiet_until_the_threshold() {
        let mut g = on();
        let t = Instant::now();
        assert_eq!(g.decide(Input::Move(1, 1), true, t), Verdict::Ignore);
        assert_eq!(g.decide(Input::Move(2, 1), true, t), Verdict::Ignore);
        assert_eq!(g.decide(Input::Move(3, 3), true, t), Verdict::Interference);
        // The count starts again after a report.
        assert_eq!(
            g.decide(Input::Move(1, 0), true, ms(t, 5000)),
            Verdict::Ignore
        );
    }

    #[test]
    fn turning_it_off_and_on_forgets_the_debounce() {
        let mut g = on();
        let t = Instant::now();
        assert_eq!(g.decide(Input::Key, true, t), Verdict::Interference);
        g.set(false);
        g.set(true);
        assert_eq!(g.decide(Input::Key, true, ms(t, 10)), Verdict::Interference);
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
