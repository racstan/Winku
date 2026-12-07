// The small life in each look: what the eyes, brows and mouth do now and then while Winku thinks,
// works, listens, speaks or draws, and the few ways a change of look can play. Pure (the pickers
// take a random source), so the variety and timing can be tested without a window. Eyes.svelte
// plays the gestures as one-off Web Animations on timers; nothing here runs on its own.

/** A gesture the face can make now and then. */
export type Gesture = "wander" | "squint" | "blink" | "sway" | "brow" | "mouth" | "nod" | "lean" | "glance-up" | "peek";

export type LifeState = "thinking" | "working" | "listening" | "speaking" | "drawing";

export interface Profile {
	/** Gap between gestures, ms: `[min, min + span]`, before the speed and jitter. */
	gap: readonly [number, number];
	/** What it may do, each with a weight. */
	gestures: readonly (readonly [Gesture, number])[];
	/** The slow breathing of the glow: opacity low point and the period, ms. */
	breath: { low: number; ms: number };
}

export const PROFILES: Record<LifeState, Profile> = {
	// Thinking: drifts off in thought, squints, purses and shifts its mouth, sways a little.
	thinking: {
		gap: [900, 1700],
		gestures: [["wander", 5], ["squint", 2], ["blink", 2], ["sway", 3], ["brow", 3], ["mouth", 3], ["glance-up", 2]],
		breath: { low: 0.8, ms: 3200 },
	},
	// Working (tools): brisker and more attentive: quick looks, small nods, short blinks.
	working: {
		gap: [600, 1100],
		gestures: [["wander", 5], ["peek", 3], ["nod", 3], ["blink", 2], ["brow", 2], ["squint", 1]],
		breath: { low: 0.88, ms: 1900 },
	},
	// Listening: leans in, eyes bright, small nods and brow lifts.
	listening: {
		gap: [1100, 1900],
		gestures: [["lean", 3], ["nod", 3], ["brow", 3], ["blink", 2], ["peek", 1]],
		breath: { low: 0.9, ms: 1500 },
	},
	// Speaking: a little head bob with the words, blinks, brows rising on emphasis.
	speaking: {
		gap: [900, 1500],
		gestures: [["nod", 5], ["brow", 3], ["blink", 3], ["sway", 2], ["mouth", 1]],
		breath: { low: 0.92, ms: 2200 },
	},
	// Drawing: concentrates: squints at the page, tiny glances, tongue-side mouth shift.
	drawing: {
		gap: [1000, 1800],
		gestures: [["squint", 3], ["peek", 3], ["mouth", 3], ["blink", 2], ["brow", 2]],
		breath: { low: 0.9, ms: 2600 },
	},
};

/** The life state for an eye look; `working` marks a tool run. Null: no life of its own. */
export function lifeState(expression: string, working: boolean): LifeState | null {
	if (expression === "thinking") return working ? "working" : "thinking";
	if (expression === "listening" || expression === "speaking" || expression === "drawing") return expression;
	return null;
}

/** Picks from `items` (with weights) but never `last`, so the same one does not play twice in a row. */
export function pickNot<T>(items: readonly (readonly [T, number])[], last: T | undefined, r: number): T {
	const pool = items.length > 1 ? items.filter(([item]) => item !== last) : items;
	const total = pool.reduce((sum, [, w]) => sum + w, 0);
	let at = r * total;
	for (const [item, w] of pool) {
		at -= w;
		if (at < 0) return item;
	}
	return (pool[pool.length - 1] ?? items[0])![0];
}

/** An unweighted `pickNot`. */
export function pickVariant<T>(items: readonly T[], last: T | undefined, r: number): T {
	return pickNot(items.map((i) => [i, 1] as const), last, r);
}

/** The wait before the next gesture, ms: uneven, a touch slower or quicker each time. `speed` > 1 is quicker. */
export function nextGap(profile: Profile, r1: number, r2: number, speed = 1, frequency = 1): number {
	const [min, span] = profile.gap;
	// Mostly the usual gap, now and then a longer still moment.
	const stretch = r2 > 0.9 ? 2 + r2 * 2 : 1;
	return ((min + r1 * span) * stretch) / Math.max(0.1, speed * frequency);
}

/** The ways a change of look can play, on top of the colour and shape change. */
export const TRANSITIONS = ["hop", "tilt", "blink", "lookaway", "squash", "sweep"] as const;
export type TransitionKind = (typeof TRANSITIONS)[number];

/** The dot field's rhythm for one run of a loop: how fast it plays and where in its pattern it starts. */
export interface Rhythm {
	speed: number;
	phase: number;
}
export const RHYTHMS: readonly Rhythm[] = [
	{ speed: 1, phase: 0 },
	{ speed: 0.8, phase: 3.1 },
	{ speed: 1.25, phase: 7.7 },
	{ speed: 1.1, phase: 12.4 },
];
