// Where the eyes look when they follow the pointer or glance at the caret (SPEC §4, Lively).
// Pure maths: positions in logical px, the gaze in eye-size units like `Look.gaze`.

/** The most the gaze may travel, [x, y], in eye-size units: a little beyond the idle glance. */
export const GAZE_MAX: readonly [number, number] = [0.2, 0.12];

/** Distance in px at which the gaze reaches about 76% of its range; further saturates smoothly. */
export const GAZE_REACH = 180;

export interface Point {
	x: number;
	y: number;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** The gaze toward `target` from the eyes' `centre`: eased with distance and clamped to `GAZE_MAX`. */
export function gazeToward(target: Point, centre: Point): [number, number] {
	const dx = target.x - centre.x;
	const dy = target.y - centre.y;
	if (!Number.isFinite(dx) || !Number.isFinite(dy)) return [0, 0];
	// A target right on top of the eyes means no preference.
	const dist = Math.hypot(dx, dy);
	if (dist < 2) return [0, 0];
	const ease = Math.tanh(dist / GAZE_REACH);
	return [round((dx / dist) * ease * GAZE_MAX[0]), round((dy / dist) * ease * GAZE_MAX[1])];
}

// ── Saccades (SPEC §4) ──
// A jump of the gaze: fast, a small overshoot, a short settle. One animation per jump.

/** Gaze changes smaller than this, in eye-size units, are ignored: the eyes hold still. */
export const FIXATION_MIN = 0.012;
/** The jump takes `SACCADE_MIN_MS`..`SACCADE_MAX_MS` (longer for a longer jump), ÷ speed. */
export const SACCADE_MIN_MS = 40;
export const SACCADE_MAX_MS = 70;
/** After the jump the eyes settle back from the overshoot for this long. */
export const SACCADE_SETTLE_MS = 80;
export const SACCADE_OVERSHOOT = 0.05;
/** A jump this far, in eye-size units, counts as a big one (it can be followed by a blink). */
export const BIG_SACCADE = 0.12;

export type Vec = readonly [number, number];

export const distance = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** The gaze to show after a change from `shown` to `next`: `shown` again when the move is tiny. */
export function holdIfSmall(shown: Vec, next: Vec, min = FIXATION_MIN): [number, number] {
	return distance(shown, next) < min ? [shown[0], shown[1]] : [next[0], next[1]];
}

/** How long the jump itself takes over `dist` eye-size units at `speed` (0.5-2), ms. */
export function jumpMs(dist: number, speed: number): number {
	const reach = Math.hypot(GAZE_MAX[0], GAZE_MAX[1]);
	const k = Math.min(1, Math.max(0, dist / reach));
	return (SACCADE_MIN_MS + (SACCADE_MAX_MS - SACCADE_MIN_MS) * k) / (speed > 0 ? speed : 1);
}

export interface Frames {
	keyframes: { transform: string; offset: number; easing?: string }[];
	duration: number;
}

/** The translate, in px, for a gaze in eye-size units. */
const at = (g: Vec, eyeSize: number) => `translate(${round(g[0] * eyeSize)}px, ${round(g[1] * eyeSize)}px)`;

/** From `from` to `to` in a fast ease-out jump, past it by `SACCADE_OVERSHOOT`, then back to it. */
export function saccadeFrames(from: Vec, to: Vec, eyeSize: number, speed = 1): Frames {
	const dist = distance(from, to);
	const jump = jumpMs(dist, speed);
	const total = jump + SACCADE_SETTLE_MS;
	const over: [number, number] = [to[0] + (to[0] - from[0]) * SACCADE_OVERSHOOT, to[1] + (to[1] - from[1]) * SACCADE_OVERSHOOT];
	return {
		duration: total,
		keyframes: [
			{ transform: at(from, eyeSize), offset: 0, easing: "cubic-bezier(0.1, 0.7, 0.3, 1)" },
			{ transform: at(over, eyeSize), offset: round(jump / total), easing: "ease-in-out" },
			{ transform: at(to, eyeSize), offset: 1 },
		],
	};
}

/** A glance: the same jump out to `by`, a hold, and the same jump back, over `holdMs` in all. */
export function glanceFrames(by: Vec, eyeSize: number, speed = 1, holdMs = 1100): Frames {
	const jump = jumpMs(Math.hypot(by[0], by[1]), speed);
	const out = saccadeFrames([0, 0], by, eyeSize, speed);
	const back = saccadeFrames(by, [0, 0], eyeSize, speed);
	const total = Math.max(holdMs, 2 * out.duration + 100);
	const o = (ms: number) => round(ms / total);
	const frames = [
		...out.keyframes.map((f) => ({ ...f, offset: o(f.offset * out.duration) })),
		{ transform: at(by, eyeSize), offset: o(total - back.duration), easing: back.keyframes[0]?.easing },
		...back.keyframes.slice(1).map((f) => ({ ...f, offset: o(total - back.duration + f.offset * back.duration) })),
	];
	void jump;
	return { duration: total, keyframes: frames };
}

// ── Natural blinks ──

/** The gap to the next blink, ms: mostly 3-7 s, now and then 8-15 s. `r1` picks which, `r2` where in it. */
export function blinkGap(r1: number, r2: number): number {
	return r1 < 0.85 ? 3000 + r2 * 4000 : 8000 + r2 * 7000;
}

export type BlinkKind = "full" | "double" | "half";

/** About 12% double blinks and 8% half blinks. */
export function blinkKind(r: number): BlinkKind {
	return r < 0.12 ? "double" : r < 0.2 ? "half" : "full";
}
