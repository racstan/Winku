// Decides what the eyes show. Activity comes from the engine and hotkeys; moods and the
// cleared look are short transients; sleep comes from inactivity.
//
// Motion budget (SPEC §4). Battery saver: continuous loops and idle blinks/glances run only while
// the bar is showing; with the bar hidden or the eyes asleep everything is still, so the resting
// pill costs nothing. Lively (the default) also runs the idle blink, glance and a rare
// micro-emotion on the resting pill, and eases the gaze toward the pointer and the caret. All of it
// is one-off timers, never loops, and off while asleep, hidden, under a fullscreen app or with
// reduced motion. One-off reactions (noted, yawn, wipe) always play because they mark events.
import { untrack } from "svelte";
import type { Mood } from "../../../../../engine/src/protocol.ts";
import { defaultMotion, type Motion, type Tune } from "../settings.ts";
import { Pressure, STEAM_AT, UNEVEN_AT } from "./pressure.ts";
import { BIG_SACCADE, blinkGap, blinkKind, distance, gazeToward, type Point } from "./gaze.ts";
import { afterReply, type EyeState, HeartsGate, type MoodLook, moodLook } from "./look.ts";

export type Activity = "idle" | "listening" | "thinking" | "working" | "speaking" | "drawing" | "error";
type Transient = MoodLook | "cleared" | "squint" | "worried";

interface EyeHandle {
	blink(kind?: "full" | "half"): void;
	glance(): void;
	noted(): void;
	yawn(): void;
	wipe(): void;
	/** Two quick blinks, for the idle micro-emotion. */
	doubleBlink(natural?: boolean): void;
	/** Centre of the eyes in window px, to aim the gaze from. */
	centre(): Point | null;
	/** A squash and an exhale, for letting off pressure. */
	exhale(): void;
	/** Wipes the sweat drop away with a small shake of the head (after a big puff). */
	mop?(): void;
}

/** The parts of Settings > Eyes the controller reads. */
export interface EffectSettings {
	effects: "lively" | "saver";
	motion: Motion;
	hidden: boolean;
	/** Fall asleep after `SLEEP_AFTER_MS` idle; off (or left out) keeps them awake. */
	sleepWhenIdle?: boolean;
}

const SLEEP_AFTER_MS = 10 * 60_000;

/** How long each mood shows after a reply, in ms. */
const MOOD_MS: Record<MoodLook, number> = {
	happy: 2000,
	hearts: 2600,
	sad: 2400,
	surprised: 1600,
	pondering: 2000,
	curious: 2200,
	confused: 2400,
	proud: 2200,
	excited: 2000,
	annoyed: 2200,
	embarrassed: 2400,
	bored: 2600,
	wink: 1500,
	angry: 2400,
	scared: 2000,
	disgusted: 2200,
	sorry: 2600,
	grateful: 2400,
	calm: 2800,
	laughing: 2200,
	amazed: 2200,
	determined: 1800,
	nervous: 2200,
	sympathetic: 2800,
	disappointed: 2600,
	frustrated: 2400,
	dizzy: 2400,
	sleepy: 2800,
};

/** Idle micro-emotions, about once a minute: a curious tilt, a tiny squint or a double blink. */
const MICRO = ["curious", "squint", "double"] as const;
const MICRO_MS = { curious: 1300, squint: 900 };
/** How long the eyes keep looking at the caret, and at a pointer that stopped, in ms. */
const CARET_GLANCE_MS = 2500;
const POINTER_REST_MS = 4000;
/** While there is pressure it is moved on this often, ms (one-off timers that stop at 0). */
const PRESSURE_STEP_MS = 100;
/** How long the relieved look stays after the puff, ms. */
const RELIEVED_MS = 1000;
/** After a big build-up (at the steam level) the relieved look also sweats: it lasts this long, ms,
 * and the drop is wiped away at `MOP_AT_MS`. */
const SWEAT_RELIEVED_MS = 2000;
const MOP_AT_MS = 900;
/** A run this long (ms) or this many tool steps shows the determined look once. */
const LONG_RUN_MS = 3 * 60_000;
const LONG_RUN_STEPS = 12;
const DETERMINED_MS = 1800;
/** How long Winku looks sorry after an error has cleared, ms. */
const SORRY_AFTER_ERROR_MS = 2600;
/** The pointer must rest on the pill this long before the hover look. */
const HOVER_DELAY_MS = 250;
/** Idle glance every 5-12 s, a micro-emotion every 45-75 s (÷ the motion's frequency). Blinks have
 * their own uneven gaps (`blinkGap`). */
const GLANCE_MIN_MS = 5000;
const GLANCE_SPAN_MS = 7000;
const MICRO_MIN_MS = 45_000;
const MICRO_SPAN_MS = 30_000;
/** After a big saccade the eyes blink this often, a moment later, as people do. */
const BLINK_AFTER_SACCADE = 0.3;
const SACCADE_BLINK_DELAY_MS = 60;

export class EyeController {
	activity: Activity = $state("idle");
	transient: Transient | null = $state(null);
	sleeping = $state(false);
	barVisible = $state(false);
	reduceMotion = $state(false);
	/** Gaze offset in eye-size units while following the pointer or the caret. */
	gaze: [number, number] = $state([0, 0]);

	#effects: "lively" | "saver" = $state("lively");
	#hidden = $state(false);
	#fullscreen = $state(false);
	#motion: Motion = $state(defaultMotion());
	/** Size multiplier for the micro-emotion face on screen now; 1 for every other look. */
	microScale = $state(1);

	/** The pointer has rested on the pill; it shows only while idle and awake, and yields to any look. */
	hovering = $state(false);

	/** Confusion pressure from shaking the mouse, 0…1 (SPEC §4). */
	pressure = $state(0);
	/** The puff was let off a moment ago: the relieved look. */
	relieved = $state(false);
	/** The pill is being dragged: it blushes (the Held motion). */
	held = $state(false);
	/** The puff came from a big build-up: the relieved look also sweats. */
	sweaty = $state(false);

	readonly state: EyeState = $derived.by(() => {
		if (this.sleeping) return "sleeping";
		if (this.transient) return this.transient;
		if (this.activity !== "idle") return this.activity;
		if (this.held && this.#motion.held.on) return "embarrassed";
		if (this.relieved) return this.sweaty ? "relievedSweat" : "relieved";
		if (this.#motion.confusion.on && this.pressure > UNEVEN_AT) return "strained";
		return this.hovering && this.#motion.hover.on ? "hover" : "idle";
	});
	/** The hover pose is shown without transition or ripple: Battery saver, reduced motion. */
	readonly hoverStill: boolean = $derived(this.reduceMotion || this.#effects === "saver");
	/** Continuous loops allowed right now. */
	readonly animate: boolean = $derived(this.barVisible && !this.sleeping && !this.reduceMotion);
	/** Lively effects allowed right now: the setting, eyes shown, no fullscreen app. */
	readonly lively: boolean = $derived(this.#effects === "lively" && !this.#hidden && !this.#fullscreen);
	/** The eyes can react at all (not asleep, motion allowed): what the shell is told before it polls. */
	readonly awake: boolean = $derived(!this.sleeping && !this.reduceMotion);

	#handle: EyeHandle | undefined;
	#transientTimer: ReturnType<typeof setTimeout> | undefined;
	#sleepTimer: ReturnType<typeof setTimeout> | undefined;
	#blinkTimer: ReturnType<typeof setTimeout> | undefined;
	#glanceTimer: ReturnType<typeof setTimeout> | undefined;
	#afterSaccadeTimer: ReturnType<typeof setTimeout> | undefined;
	#microTimer: ReturnType<typeof setTimeout> | undefined;
	#gazeTimer: ReturnType<typeof setTimeout> | undefined;
	#errorTimer: ReturnType<typeof setTimeout> | undefined;
	#microResetTimer: ReturnType<typeof setTimeout> | undefined;
	#hoverTimer: ReturnType<typeof setTimeout> | undefined;
	#pressureTimer: ReturnType<typeof setTimeout> | undefined;
	#sleepWhenIdle = false;
	#relievedTimer: ReturnType<typeof setTimeout> | undefined;
	#mopTimer: ReturnType<typeof setTimeout> | undefined;
	#longRunTimer: ReturnType<typeof setTimeout> | undefined;
	#steps = 0;
	#determinedShown = false;
	readonly #pressure = new Pressure();
	#caretUntil = 0;
	readonly #hearts = new HeartsGate();

	constructor() {
		const query = window.matchMedia("(prefers-reduced-motion: reduce)");
		this.reduceMotion = query.matches;
		query.addEventListener("change", (e) => {
			this.reduceMotion = e.matches;
			if (e.matches) this.#resetGaze();
			this.#rearm();
		});
		this.touch();
		this.#rearm();
	}

	attach(handle: EyeHandle | undefined) {
		this.#handle = handle;
	}

	/** Any user interaction: wakes the eyes and restarts the sleep timer. */
	touch() {
		const wasAsleep = this.sleeping;
		this.sleeping = false;
		if (wasAsleep) this.#rearm();
		clearTimeout(this.#sleepTimer);
		if (!this.#sleepWhenIdle) return;
		this.#sleepTimer = setTimeout(() => {
			if (this.activity === "idle") {
				this.sleeping = true;
				this.#resetGaze();
				this.#stopPressure();
			}
		}, SLEEP_AFTER_MS);
	}

	setBarVisible(visible: boolean) {
		this.barVisible = visible;
		this.#scheduleIdle();
	}

	/** The tuning in force, for the eyes to scale their own gestures. */
	get motion(): Motion {
		return this.#motion;
	}

	/** Applies Settings > Eyes. */
	configure(fx: EffectSettings) {
		// A command, not a reading: callers run it inside effects (the Settings preview), and it
		// reads and writes the eyes' own state, so none of that may subscribe the caller.
		untrack(() => {
			this.#effects = fx.effects;
			this.#hidden = fx.hidden;
			this.#motion = fx.motion;
			const sleepWas = this.#sleepWhenIdle;
			this.#sleepWhenIdle = fx.sleepWhenIdle === true;
			// Switched off while asleep: wake up; switched on: start the countdown.
			if (this.#sleepWhenIdle !== sleepWas) this.touch();
			if (!this.lively || !fx.motion.pointer.on) this.#resetGaze();
			if (!fx.motion.micro.on) this.#clearMicro();
			if (!fx.motion.hover.on) this.hoverLeave();
			if (!this.lively || !fx.motion.confusion.on) this.#stopPressure();
			this.#rearm();
		});
	}

	/** The pointer came onto the pill: after a short rest the hover look shows, until it leaves. */
	hoverEnter() {
		clearTimeout(this.#hoverTimer);
		if (!this.#motion.hover.on || this.hovering) return;
		this.#hoverTimer = setTimeout(() => {
			this.hovering = this.#motion.hover.on;
		}, HOVER_DELAY_MS);
	}

	hoverLeave() {
		clearTimeout(this.#hoverTimer);
		this.hovering = false;
	}

	/** A fullscreen app took or gave back focus (the shell hides the pill then). */
	setFullscreen(on: boolean) {
		this.#fullscreen = on;
		if (on) {
			this.#resetGaze();
			this.#stopPressure();
		}
		this.#rearm();
	}

	/** The pill was picked up (true) or dropped (false) with the mouse. Dragging moves the pointer
	 * fast, so it never counts as shaking. */
	setHeld(on: boolean) {
		this.held = on;
		if (on) {
			this.hoverLeave();
			this.#stopPressure();
		}
		this.touch();
	}

	/** The pointer, in window px (from the shell's `pointer` event). */
	pointerAt(at: Point, now = performance.now()) {
		if (!this.lively || !this.awake) return;
		if (this.#motion.confusion.on && this.activity === "idle" && !this.held) {
			this.#pressure.sensitivity = this.#motion.confusion.intensity;
			this.#pressure.sample(at.x, at.y, now);
			this.advancePressure(now);
		}
		if (!this.#motion.pointer.on || performance.now() < this.#caretUntil) return;
		this.#aim(at, POINTER_REST_MS, this.#motion.pointer.intensity);
	}

	/** Moves the Confusion pressure on to `now`; keeps itself going on one-off timers while there is any. */
	advancePressure(now = performance.now()) {
		const r = this.#pressure.advance(now);
		this.pressure = r.level;
		if (r.release) this.#puff(r.peak);
		clearTimeout(this.#pressureTimer);
		if (this.#pressure.active) this.#pressureTimer = setTimeout(() => this.advancePressure(), PRESSURE_STEP_MS);
	}

	/** The shaking stopped with enough pressure: a puff, then a relieved look for a moment. */
	#puff(peak: number) {
		// The sweat belongs to Confusion: it only shows while that motion is on.
		this.sweaty = this.#motion.confusion.on && peak >= STEAM_AT;
		this.relieved = true;
		this.#handle?.exhale();
		clearTimeout(this.#relievedTimer);
		clearTimeout(this.#mopTimer);
		if (this.sweaty) this.#mopTimer = setTimeout(() => this.#handle?.mop?.(), MOP_AT_MS);
		this.#relievedTimer = setTimeout(
			() => {
				this.relieved = false;
				this.sweaty = false;
			},
			this.sweaty ? SWEAT_RELIEVED_MS : RELIEVED_MS,
		);
	}

	#stopPressure() {
		clearTimeout(this.#pressureTimer);
		clearTimeout(this.#relievedTimer);
		clearTimeout(this.#mopTimer);
		this.#pressure.reset();
		this.pressure = 0;
		this.relieved = false;
		this.sweaty = false;
	}

	/** The text caret of the app being typed in: a brief glance at it. */
	caretAt(at: Point) {
		if (!this.lively || !this.#motion.caret.on || !this.awake) return;
		const hold = CARET_GLANCE_MS / this.#motion.caret.speed;
		this.#caretUntil = performance.now() + hold;
		this.#aim(at, hold, this.#motion.pointer.on ? this.#motion.pointer.intensity : 1);
	}

	setActivity(activity: Activity) {
		if (activity !== "idle") this.touch();
		if (activity !== "error") clearTimeout(this.#errorTimer);
		this.#trackRun(activity);
		this.activity = activity;
		if (activity !== "idle") {
			this.#clearTransient();
			this.#stopPressure();
		}
		this.#scheduleIdle();
	}

	/** Errors are shown for a while, then the eyes recover on their own, a little sorry. */
	error() {
		this.setActivity("error");
		this.#errorTimer = setTimeout(() => {
			if (this.activity !== "error") return;
			this.setActivity("idle");
			this.#flash("sorry", SORRY_AFTER_ERROR_MS);
		}, 6000);
	}

	/** A tool step started in the agent's run: a long run shows the determined look once. */
	step() {
		this.#steps++;
		if (this.#steps >= LONG_RUN_STEPS) this.#determined();
	}

	/** Tracks one agent run (from the first activity to idle) for the determined look. */
	#trackRun(next: Activity) {
		const running = next !== "idle" && next !== "error" && next !== "listening";
		if (!running) {
			clearTimeout(this.#longRunTimer);
			this.#longRunTimer = undefined;
			this.#steps = 0;
			this.#determinedShown = false;
			return;
		}
		if (this.#longRunTimer === undefined && !this.#determinedShown) this.#longRunTimer = setTimeout(() => this.#determined(), LONG_RUN_MS);
	}

	#determined() {
		if (this.#determinedShown || this.activity === "idle") return;
		this.#determinedShown = true;
		clearTimeout(this.#longRunTimer);
		this.#flash("determined", DETERMINED_MS);
	}

	/**
	 * A reply finished. The mood tag decides the look; without one, the fallback rules are a
	 * short happy look, or hearts when the user said thanks (SPEC §4). `neutral` shows nothing.
	 */
	replyFinished(mood: Mood | undefined, userSaidThanks: boolean, now = Date.now(), fallback: MoodLook | null = null) {
		this.setActivity("idle");
		// Without a tag: thanks is hearts (rare) or else grateful; other rules (a sad user, an apology) next.
		let look = afterReply(moodLook(mood, userSaidThanks), this.#hearts, now, "grateful");
		if (mood === undefined && !userSaidThanks && fallback) look = fallback;
		if (look) this.#flash(look, MOOD_MS[look]);
	}

	cleared() {
		this.touch();
		this.#handle?.wipe();
		this.#flash("cleared", 1600);
	}

	noted() {
		this.#handle?.noted();
	}

	/** The user touched the machine while Winku operated it: a brief worried look, only while working. */
	worried() {
		if (this.activity !== "working") return;
		this.#flash("worried", 1500);
	}

	/** Winku sets off toward the pointer: wide eyes for the trip. */
	travelling() {
		this.touch();
		if (this.activity === "idle") this.#flash("surprised", 700);
	}

	/** It got there: a short pleased look. */
	arrived() {
		if (this.activity === "idle") this.#flash("happy", 1100);
	}

	yawn() {
		this.#handle?.yawn();
	}

	#flash(transient: Transient, ms: number) {
		clearTimeout(this.#transientTimer);
		this.transient = transient;
		if (transient === "sleepy") this.#handle?.yawn();
		this.#transientTimer = setTimeout(() => {
			this.transient = null;
		}, ms);
	}

	#clearTransient() {
		clearTimeout(this.#transientTimer);
		this.transient = null;
	}

	#aim(at: Point, holdMs: number, scale = 1) {
		const centre = this.#handle?.centre();
		if (!centre) return;
		const [x, y] = gazeToward(at, centre);
		const next: [number, number] = [x * scale, y * scale];
		// After a big saccade the eyes sometimes blink.
		if (this.#motion.saccade.on && this.#motion.blink.on && distance(this.gaze, next) >= BIG_SACCADE && Math.random() < BLINK_AFTER_SACCADE) {
			clearTimeout(this.#afterSaccadeTimer);
			this.#afterSaccadeTimer = setTimeout(() => {
				if (this.#idleAllowed && this.state === "idle") this.#playBlink();
			}, SACCADE_BLINK_DELAY_MS);
		}
		this.gaze = next;
		clearTimeout(this.#gazeTimer);
		this.#gazeTimer = setTimeout(() => this.#resetGaze(), holdMs);
	}

	#resetGaze() {
		clearTimeout(this.#gazeTimer);
		this.#caretUntil = 0;
		if (this.gaze[0] !== 0 || this.gaze[1] !== 0) this.gaze = [0, 0];
	}

	/** Re-arms the timers after a change of settings, sleep or fullscreen. */
	#rearm() {
		this.#scheduleIdle();
		this.#scheduleMicro();
	}

	/** Idle blinks and glances are allowed: Lively anywhere, Battery saver only with the bar showing. */
	get #idleAllowed(): boolean {
		return !this.sleeping && !this.reduceMotion && (this.lively || this.barVisible);
	}

	/** A blink as people blink: single, now and then double or half. */
	#playBlink() {
		const kind = blinkKind(Math.random());
		if (kind === "double") this.#handle?.doubleBlink(true);
		else this.#handle?.blink(kind);
	}

	/** Occasional blinks and glances while idle, each on its own timer. One-off timers, no loops; stop when not allowed. */
	#scheduleIdle() {
		this.#scheduleBlink();
		this.#scheduleGlance();
	}

	/** The next blink; re-arms only itself, so a blink never restarts the glance timer. */
	#scheduleBlink() {
		clearTimeout(this.#blinkTimer);
		const { blink } = this.#motion;
		if (!this.#idleAllowed || !blink.on) return;
		this.#blinkTimer = setTimeout(
			() => {
				if (this.#idleAllowed && this.state === "idle") this.#playBlink();
				this.#scheduleBlink();
			},
			blinkGap(Math.random(), Math.random()) / blink.frequency,
		);
	}

	#scheduleGlance() {
		clearTimeout(this.#glanceTimer);
		const { glance } = this.#motion;
		if (!this.#idleAllowed || !glance.on) return;
		this.#glanceTimer = setTimeout(
			() => {
				if (this.#idleAllowed && this.state === "idle") this.#handle?.glance();
				this.#scheduleGlance();
			},
			(GLANCE_MIN_MS + Math.random() * GLANCE_SPAN_MS) / glance.frequency,
		);
	}

	#clearMicro() {
		clearTimeout(this.#microResetTimer);
		this.microScale = 1;
	}

	/** Stops every timer (a controller made for a preview, not the app's own). */
	dispose() {
		for (const t of [this.#transientTimer, this.#sleepTimer, this.#blinkTimer, this.#glanceTimer, this.#afterSaccadeTimer, this.#microTimer, this.#gazeTimer, this.#errorTimer, this.#microResetTimer, this.#hoverTimer, this.#pressureTimer, this.#relievedTimer, this.#mopTimer, this.#longRunTimer]) clearTimeout(t);
	}

	/** Plays a blink or glance once, now (the Settings preview's buttons). */
	playBlink() {
		this.#handle?.blink("full");
	}

	playGlance() {
		this.#handle?.glance();
	}

	/** One small face now: a curious tilt, a squint or a double blink. Also the preview's button. */
	playMicro(pick: (typeof MICRO)[number] = MICRO[Math.floor(Math.random() * MICRO.length)] ?? "double") {
		if (pick === "double") {
			this.#handle?.doubleBlink();
			return;
		}
		this.microScale = this.#motion.micro.intensity;
		this.#flash(pick, MICRO_MS[pick]);
		clearTimeout(this.#microResetTimer);
		this.#microResetTimer = setTimeout(() => (this.microScale = 1), MICRO_MS[pick] + 400);
	}

	/** Lively: about once a minute a small face. */
	#scheduleMicro() {
		clearTimeout(this.#microTimer);
		if (!this.lively || this.sleeping || this.reduceMotion || !this.#motion.micro.on) return;
		this.#microTimer = setTimeout(
			() => {
				if (this.lively && !this.sleeping && !this.reduceMotion && this.state === "idle") this.playMicro();
				this.#scheduleMicro();
			},
			(MICRO_MIN_MS + Math.random() * MICRO_SPAN_MS) / this.#motion.micro.frequency,
		);
	}
}
