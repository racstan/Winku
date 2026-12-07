// The mouth and nose (SPEC §4, Appearance; docs/EYES.md): a pose for every look, and the shapes
// each style draws from a pose. Pure maths, so it is tested directly; Mouth.svelte only draws it.
//
// Every mouth is the same closed path, an upper lip from the left corner to the right and a lower
// lip back, sampled at fixed points. Because every pose gives a path with the same commands, one
// look morphs into the next with a plain CSS transition on `d`. The box is `MOUTH_VIEW` units.
import type { MouthId, NoseId } from "../appearance.ts";
import type { EyeState } from "./look.ts";

export const MOUTH_VIEW = { w: 40, h: 24, cx: 20, cy: 8 } as const;
/** Half the mouth's width at `width` 1, the corner lift at `smile` 1, the opening at `open` 1. */
const HALF_W = 9;
const LIFT = 5;
const OPEN = 7;

export interface MouthPose {
	/** -1 a frown … 1 a big smile: the corners rise and the middle dips. */
	smile: number;
	/** 0 closed (a line) … 1 wide open. */
	open: number;
	/** Width, 1 = the resting mouth's full width. */
	width: number;
	/** 0 a lens-shaped opening … 1 a round O. */
	round: number;
	/** A wobbly, uncertain line (thinking, confused, nervous): 0 … 1. */
	wave: number;
	/** One corner up and the other down (a smirk), -1 … 1; + lifts the right corner. */
	skew: number;
	/** Moves the mouth sideways, in box units (+ right). */
	dx: number;
	/** The tongue shows when the mouth is open enough. */
	tongue: boolean;
	/** Gritted teeth. */
	teeth: boolean;
	/** Moves while a reply streams or is read aloud (only with motion allowed). */
	talk: boolean;
}

const REST: MouthPose = { smile: 0.35, open: 0, width: 0.8, round: 0, wave: 0, skew: 0, dx: 0, tongue: false, teeth: false, talk: false };

/** The mouth for every look. Every `EyeState` has an entry (the tests check it). */
const POSES: Record<EyeState, Partial<MouthPose>> = {
	idle: {},
	hover: { smile: 0.65, width: 0.85 },
	listening: { smile: 0, open: 0.32, width: 0.3, round: 1 },
	thinking: { smile: -0.05, wave: 0.5, width: 0.6, skew: 0.2, dx: 2 },
	speaking: { smile: 0.3, open: 0.45, width: 0.72, round: 0.4, talk: true },
	drawing: { smile: 0.2, open: 0.12, width: 0.42, skew: 0.5, dx: 2, tongue: true },
	happy: { smile: 1, open: 0.32, width: 1 },
	hearts: { smile: 0.9, open: 0.14, width: 0.9 },
	sad: { smile: -0.85, width: 0.72 },
	surprised: { smile: 0, open: 0.8, width: 0.42, round: 1 },
	pondering: { smile: 0, width: 0.55, skew: -0.4, dx: 3 },
	curious: { smile: 0.15, open: 0.22, width: 0.36, round: 0.8, skew: 0.3 },
	confused: { smile: -0.1, wave: 0.75, width: 0.7, skew: -0.3 },
	proud: { smile: 0.7, width: 0.9, skew: 0.45 },
	excited: { smile: 1, open: 0.7, width: 1, tongue: true },
	annoyed: { smile: -0.3, width: 0.58, skew: -0.3 },
	embarrassed: { smile: 0.2, wave: 0.45, width: 0.5 },
	bored: { smile: -0.15, width: 0.7, dx: 2 },
	wink: { smile: 0.7, open: 0.2, width: 0.8, skew: 0.6, tongue: true },
	angry: { smile: -0.7, open: 0.35, width: 0.85, teeth: true },
	scared: { smile: -0.5, open: 0.55, width: 0.8, wave: 0.35, teeth: true },
	disgusted: { smile: -0.5, open: 0.22, width: 0.8, wave: 0.3, skew: -0.6, tongue: true },
	sorry: { smile: -0.45, width: 0.6, wave: 0.2 },
	grateful: { smile: 0.8, width: 0.85 },
	calm: { smile: 0.45, width: 0.65 },
	laughing: { smile: 1, open: 0.95, width: 1.05, tongue: true },
	amazed: { smile: 0.1, open: 0.9, width: 0.55, round: 1 },
	determined: { smile: -0.15, open: 0.16, width: 0.75, teeth: true },
	nervous: { smile: -0.1, open: 0.16, width: 0.8, wave: 0.8, teeth: true },
	sympathetic: { smile: 0.25, width: 0.6, wave: 0.15 },
	disappointed: { smile: -0.55, width: 0.7, dx: -1 },
	frustrated: { smile: -0.6, open: 0.25, width: 0.85, wave: 0.4, teeth: true },
	dizzy: { smile: 0, open: 0.1, width: 0.9, wave: 1 },
	sleepy: { smile: 0, open: 0.5, width: 0.45, round: 0.9 },
	squint: { smile: 0.1, width: 0.6, skew: 0.3 },
	error: { smile: -0.4, width: 0.8, wave: 0.9 },
	cleared: { smile: 0.5, width: 0.75 },
	sleeping: { smile: 0, open: 0.12, width: 0.22, round: 1 },
	rattled: { smile: 0, open: 0.45, width: 0.55, round: 0.7, wave: 0.3 },
	reeling: { smile: -0.3, open: 0.2, width: 0.8, wave: 0.7, teeth: true },
	overloaded: { smile: 0, open: 0.45, width: 0.85, wave: 1 },
	dazed: { smile: 0, open: 0.15, width: 0.6, wave: 0.6, dx: 2 },
	relieved: { smile: 0.45, open: 0.12, width: 0.5, round: 0.6 },
	relievedSweat: { smile: 0.4, open: 0.2, width: 0.45, round: 0.8 },
};

export function mouthPose(state: EyeState): MouthPose {
	return { ...REST, ...(POSES[state] ?? {}) };
}

/** Every look that has its own mouth entry (the tests check this covers every `EyeState`). */
export const MOUTH_STATES = Object.keys(POSES) as EyeState[];

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const f = (n: number) => Math.round(n * 100) / 100;
type Pt = [number, number];

/** A smooth path through `pts` (Catmull-Rom as cubics), without the leading move. */
function through(pts: Pt[]): string {
	let d = "";
	for (let i = 0; i < pts.length - 1; i++) {
		const p0 = pts[Math.max(0, i - 1)]!;
		const p1 = pts[i]!;
		const p2 = pts[i + 1]!;
		const p3 = pts[Math.min(pts.length - 1, i + 2)]!;
		const c1: Pt = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
		const c2: Pt = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
		d += ` C ${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(p2[0])} ${f(p2[1])}`;
	}
	return d;
}

/** Sample points across the mouth, t from -1 (left corner) to 1 (right corner). */
const TS = [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1];

export interface MouthArt {
	/** The mouth outline: upper lip left to right, lower lip back, closed. */
	d: string;
	/** True when there is an opening to fill (open > 0). */
	opened: boolean;
	/** The tongue, an ellipse inside the opening, or null. */
	tongue: { cx: number; cy: number; rx: number; ry: number } | null;
	/** The teeth line across the opening, or null. */
	teeth: string | null;
}

/** The mouth outline for `kind` in a pose. "none" gives an empty path. */
export function mouthArt(kind: MouthId, pose: MouthPose): MouthArt {
	if (kind === "none") return { d: "", opened: false, tongue: null, teeth: null };
	let { smile, open, width, round, wave, skew } = pose;
	const { dx } = pose;
	// The dot: small and round, a little curve when it smiles.
	if (kind === "dot") {
		width = width * 0.42;
		open = Math.max(open, 0.32);
		round = 1;
		smile *= 0.5;
		wave *= 0.3;
	}
	smile = clamp(smile, -1, 1);
	open = clamp(open, 0, 1);
	const W = HALF_W * clamp(width, 0.15, 1.3);
	// A grin drops the lower lip; an open frown lifts the upper lip.
	const g = clamp(smile, -1, 1) * 0.45;
	// Round → a true ellipse (sqrt profile); lens-shaped otherwise.
	const p = 1 - 0.5 * clamp(round, 0, 1);
	const cat = kind === "cat" ? 1 : 0;
	const base = (t: number) =>
		MOUTH_VIEW.cy +
		smile * LIFT * (0.5 - t * t) * (cat ? 0.6 : 1) +
		wave * 1.6 * Math.sin(Math.PI * t) -
		skew * LIFT * 0.5 * t +
		// The cat's ω: the corners and the middle up, two little dips between.
		cat * 2.6 * Math.abs(Math.sin(Math.PI * t)) * (1 - open * 0.6);
	const gap = (t: number) => open * OPEN * 0.5 * (1 - t * t) ** p;
	const x = (t: number) => MOUTH_VIEW.cx + dx + t * W;
	const upper: Pt[] = TS.map((t) => [x(t), base(t) - gap(t) * (1 - g)]);
	const lower: Pt[] = [...TS].reverse().map((t) => [x(t), base(t) + gap(t) * (1 + g)]);
	const d = `M ${f(upper[0]![0])} ${f(upper[0]![1])}${through(upper)}${through(lower)} Z`;
	const opened = open > 0.04;
	const mid = base(0);
	const tongue =
		pose.tongue && open >= 0.1 && kind !== "dot"
			? { cx: f(x(0) + W * 0.12), cy: f(mid + gap(0) * (1 + g) - 0.4), rx: f(Math.max(2.2, W * 0.42)), ry: f(Math.max(1.6, gap(0) * 0.75)) }
			: null;
	const line: Pt[] = TS.filter((t) => Math.abs(t) <= 0.75).map((t) => [x(t), base(t)]);
	const teeth = pose.teeth && opened && kind !== "dot" ? `M ${f(line[0]![0])} ${f(line[0]![1])}${through(line)}` : null;
	return { d, opened, tongue, teeth };
}

// ── the nose ──

export interface NosePose {
	/** Up (-) or down (+), in nose box units. */
	dy: number;
	/** Wider (flared) or narrower. */
	sx: number;
	/** Squashed (wrinkled) or taller. */
	sy: number;
	/** Little wrinkle lines above it (disgusted). */
	wrinkle: boolean;
	/** A twitch now and then (curious), only with motion allowed. */
	twitch: boolean;
}

const NOSE_REST: NosePose = { dy: 0, sx: 1, sy: 1, wrinkle: false, twitch: false };

const NOSE_POSES: Partial<Record<EyeState, Partial<NosePose>>> = {
	disgusted: { sy: 0.8, dy: -0.6, wrinkle: true },
	annoyed: { sx: 1.1, sy: 0.92 },
	angry: { sx: 1.22, sy: 0.9 },
	frustrated: { sx: 1.18, sy: 0.92 },
	determined: { sx: 1.1 },
	surprised: { dy: -0.8 },
	amazed: { dy: -0.8 },
	scared: { dy: -0.6, sx: 0.9 },
	curious: { twitch: true },
	listening: { dy: -0.3 },
	laughing: { sy: 0.88, dy: -0.4 },
	happy: { sy: 0.92, dy: -0.3 },
	sad: { dy: 0.4 },
	sleepy: { dy: 0.4 },
	sleeping: { dy: 0.6 },
	reeling: { sy: 0.85, wrinkle: true },
};

export function nosePose(state: EyeState): NosePose {
	return { ...NOSE_REST, ...(NOSE_POSES[state] ?? {}) };
}

/** The nose box, in its own units; drawn centred between the eyes, just under them. */
export const NOSE_VIEW = { w: 12, h: 10 } as const;

export interface NoseArt {
	fills: string[];
	strokes: string[];
	/** A little white highlight (the button nose), or null. */
	shine: { cx: number; cy: number; r: number } | null;
}

export function noseArt(kind: NoseId): NoseArt {
	switch (kind) {
		case "button":
			return { fills: ["M 6 2.6 C 8.9 2.6 10 4.4 10 5.9 C 10 7.5 8.3 8.4 6 8.4 C 3.7 8.4 2 7.5 2 5.9 C 2 4.4 3.1 2.6 6 2.6 Z"], strokes: [], shine: { cx: 4.6, cy: 4.4, r: 0.9 } };
		case "cat":
			return { fills: ["M 2.4 3.6 C 2.4 2.8 3.1 2.5 4 2.5 L 8 2.5 C 8.9 2.5 9.6 2.8 9.6 3.6 C 9.6 4.9 7.4 7.4 6 7.4 C 4.6 7.4 2.4 4.9 2.4 3.6 Z"], strokes: ["M 6 7.4 L 6 8.8"], shine: { cx: 4.6, cy: 3.6, r: 0.7 } };
		case "curve":
			return { fills: [], strokes: ["M 6.6 1.8 C 6.2 4.2 5 5.8 4.4 6.6 C 4 7.4 5 8.2 6.4 7.9"], shine: null };
		default:
			return { fills: [], strokes: [], shine: null };
	}
}
