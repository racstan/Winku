// Geometry of the pet add-ons (SPEC §4): eyelashes, eyebrows, and hair. Pure maths, so it is
// tested directly; Eyes.svelte and Hair.svelte only draw what comes out. Lashes and eyebrows are
// in one eye's 108-unit box (the left eye; the right is mirrored), hair is in the pill's box:
// x 0…HAIR_VIEW.w, y 0 at the top of the box, pill top edge at y = HAIR_VIEW.top.
import type { BrowId, HairId, LashId } from "../appearance.ts";
import type { EyeState } from "./look.ts";

export type Pt = [number, number];
export type LashShape = "rect" | "arc" | "heart" | "spiral" | "closed";

const C = 54;
const rad = (deg: number) => (deg * Math.PI) / 180;
const f = (n: number) => Math.round(n * 100) / 100;

/** A tapered lash: wide at the root, a point at the tip, sweeping smoothly by `curl` degrees. */
function lash(root: Pt, angle: number, len: number, width: number, curl: number): string {
	const d: Pt = [Math.cos(rad(angle)), Math.sin(rad(angle))];
	const n: Pt = [-d[1], d[0]];
	const ctlA = rad(angle + curl * 0.35);
	const tipA = rad(angle + curl);
	const ctl: Pt = [root[0] + Math.cos(ctlA) * len * 0.56, root[1] + Math.sin(ctlA) * len * 0.56];
	const tip: Pt = [root[0] + Math.cos(tipA) * len, root[1] + Math.sin(tipA) * len];
	const cn: Pt = [-Math.sin(ctlA), Math.cos(ctlA)];
	const p = (b: Pt, norm: Pt, k: number) => `${f(b[0] + norm[0] * k)} ${f(b[1] + norm[1] * k)}`;
	return `M ${p(root, n, width / 2)} Q ${p(ctl, cn, width * 0.22)} ${f(tip[0])} ${f(tip[1])} Q ${p(ctl, cn, -width * 0.22)} ${p(root, n, -width / 2)} Z`;
}

/** Points along the quadratic a→c→b (the top edge of the happy and closed eyes) with their outward angle. */
function onQuad(a: Pt, c: Pt, b: Pt, ts: number[]): { at: Pt; angle: number }[] {
	return ts.map((t) => {
		const u = 1 - t;
		const at: Pt = [u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]];
		const tx = 2 * u * (c[0] - a[0]) + 2 * t * (b[0] - c[0]);
		const ty = 2 * u * (c[1] - a[1]) + 2 * t * (b[1] - c[1]);
		// The normal that points up (negative y).
		const angle = (Math.atan2(-tx, ty) * 180) / Math.PI;
		const up = ty < 0 ? angle : angle + 180;
		return { at, angle: ((up % 360) + 540) % 360 - 180 };
	});
}

/** Where a lash grows on the left eye: the root and outward angle of each, by shape and style. */
function roots(shape: LashShape, bodyY: number, kind: Exclude<LashId, "none">): { at: Pt; angle: number }[] {
	if (shape === "rect") {
		// Nested slightly inside the upper outer corner of the rounded rectangle (centre x 41, radius 21).
		const angles = kind === "feminine" ? [-114, -135, -156] : [-132, -154];
		const r = 20.2;
		return angles.map((a) => ({ at: [41 + r * Math.cos(rad(a)), bodyY + 21 + r * Math.sin(rad(a))] as Pt, angle: a }));
	}
	if (shape === "arc") {
		const quad: [Pt, Pt, Pt] = [[C - 37, 68], [C, 22], [C + 37, 68]];
		const ts = kind === "feminine" ? [0.1, 0.19, 0.28] : [0.09, 0.19];
		return onQuad(...quad, ts);
	}
	// Closed sleeping crescent: sweep outward from the outer corner instead of pointing straight up.
	const quad: [Pt, Pt, Pt] = [[C - 36, 64], [C, 48], [C + 36, 64]];
	const ts = kind === "feminine" ? [0.06, 0.13, 0.21] : [0.06, 0.14];
	const base = onQuad(...quad, ts);
	const angles = kind === "feminine" ? [-154, -138, -122] : [-156, -140];
	return base.map((b, i) => ({ at: b.at, angle: angles[i] ?? b.angle }));
}

/** The lashes of the left eye as SVG: tapered `fill` paths sweeping outward from the outer corner. */
export function lashParts(kind: LashId, shape: LashShape, bodyY = 20): { fills: string[]; strokes: { d: string; width: number }[] } {
	if (kind === "none" || shape === "heart" || shape === "spiral") return { fills: [], strokes: [] };
	if (kind === "feminine") {
		const lens = shape === "closed" ? [10.5, 12, 10] : shape === "arc" ? [12, 13.5, 11.5] : [11.5, 14.5, 12.5];
		const widths = [3.2, 3.6, 3.3];
		const curls = [-16, -18, -20];
		return {
			fills: roots(shape, bodyY, "feminine").map((r, i) => lash(r.at, r.angle, lens[i] ?? 12, widths[i] ?? 3.3, curls[i] ?? -18)),
			strokes: [],
		};
	}
	const lens = shape === "closed" ? [8.5, 7.2] : [9.5, 8.2];
	return {
		fills: roots(shape, bodyY, "masculine").map((r, i) => lash(r.at, r.angle, lens[i] ?? 8.2, 3.0, -9)),
		strokes: [],
	};
}

/**
 * Eyebrows (SPEC §4, add-ons): drawn in the left eye's 108-unit box (mirrored for the right eye),
 * rendered above `.blinker` so they track expression, slant, and lid opening without collapsing
 * during blinks. Base shapes sit cleanly above the eye (`y ≈ 1.5…11`, centered near `y = 6`).
 */
const BROW_SHAPES: Record<Exclude<BrowId, "none">, string> = {
	soft: "M 84 7.2 C 74 2.2 42 1.2 18 8.2 C 17 9.4 18.2 10.6 19.6 10.2 C 42 5.4 72 6.0 82.8 9.8 C 84.8 10.4 85.8 8.2 84 7.2 Z",
	natural: "M 84 5.2 C 86 5.2 86.5 9.8 83.5 10.2 C 66 8.4 44 7.2 18 10.0 C 16.5 10.2 16.2 8.6 17.6 7.8 C 36 2.8 64 3.0 84 5.2 Z",
	thick: "M 83 3.2 C 87.5 3.4 87.5 11.4 82.5 11.4 C 63 10.4 40 10.2 21 11.2 C 16.5 11.4 16.5 5.4 20.8 4.8 C 40 2.6 63 2.4 83 3.2 Z",
	arched: "M 84 5.4 C 85.8 6.0 85.5 9.4 82.8 9.2 C 66 6.8 50 4.6 38 4.8 C 31 5.0 24 8.0 17.4 10.4 C 16.2 10.8 15.8 9.5 16.8 8.6 C 25 2.4 33 1.2 42 1.5 C 55 2.0 70 3.6 84 5.4 Z",
};

/** Vertical offset `dy` and tilt `angle` (deg in left-eye coords: + tilts inner down, - tilts inner up). */
export function browPose(expression: EyeState, shape: LashShape, side = 0): { dy: number; angle: number } {
	switch (expression) {
		case "angry":
			return { dy: 5.5, angle: 14 };
		case "frustrated":
			return { dy: 5, angle: 10 };
		case "annoyed":
			return { dy: 5.5, angle: 9 };
		case "determined":
			return { dy: 2.5, angle: 10 };
		case "working":
			return { dy: 4.5, angle: 6 };
		case "error":
			return { dy: 2.5, angle: 9 };
		case "worried":
			return { dy: -3, angle: -8 };
		case "scared":
			return { dy: -3.5, angle: -8 };
		case "sorry":
			return { dy: 1.5, angle: -10 };
		case "sad":
			return { dy: 1.5, angle: -9 };
		case "sympathetic":
			return { dy: 0.5, angle: -9 };
		case "disappointed":
			return { dy: 3, angle: -8 };
		case "nervous":
			return { dy: 0.5, angle: -8 };
		case "reeling":
			return { dy: 2, angle: -9 };
		case "disgusted":
			return side === 0 ? { dy: 4.5, angle: 6 } : { dy: 1.5, angle: -5 };
		case "amazed":
			return { dy: -3, angle: -4 };
		case "surprised":
			return { dy: -2.5, angle: -3 };
		case "excited":
			return { dy: -2, angle: -3 };
		case "cleared":
			return { dy: -2, angle: -2 };
		case "listening":
		case "hover":
			return { dy: -1.5, angle: -2 };
		case "curious":
			return side === 1 ? { dy: -3, angle: -6 } : { dy: 0, angle: 2 };
		case "confused":
			return side === 1 ? { dy: -3.5, angle: -7 } : { dy: 0, angle: 4 };
		case "thinking":
		case "pondering":
			return side === 1 ? { dy: -1.5, angle: -3 } : { dy: 1, angle: 3 };
		case "bored":
			return { dy: 9, angle: 0 };
		case "sleepy":
			return { dy: 11, angle: -4 };
		case "proud":
			return { dy: 5, angle: 4 };
		case "squint":
			return { dy: 7, angle: -2 };
		case "relieved":
		case "relievedSweat":
			return { dy: 7, angle: -3 };
		case "wink":
			return shape === "arc" ? { dy: 11.5, angle: -4 } : { dy: -1, angle: -3 };
		case "happy":
		case "laughing":
			return { dy: 11.5, angle: -4 };
		case "grateful":
		case "calm":
			return { dy: 13.5, angle: -2 };
		case "sleeping":
			return { dy: 21, angle: 0 };
		case "hearts":
			return { dy: 5, angle: -4 };
		case "dizzy":
			return { dy: 4, angle: -5 };
		case "overloaded":
			return { dy: 3, angle: -9 };
		case "dazed":
			return { dy: 4, angle: -6 };
		case "drawing":
			return side === 1 ? { dy: -1, angle: -3 } : { dy: 2, angle: 3 };
		default:
			return { dy: 0, angle: 0 };
	}
}

/** Eyebrow path and transform for one eye in its 108-unit box. */
export function browParts(kind: BrowId, shape: LashShape, expression: EyeState, side = 0): { d: string | null; dy: number; angle: number } {
	if (kind === "none") return { d: null, dy: 0, angle: 0 };
	const pose = browPose(expression, shape, side);
	return { d: BROW_SHAPES[kind], ...pose };
}

/**
 * Hair sits on top of the pill, outside it, like hair on a head. It is drawn in its own box,
 * `HAIR_VIEW` units, as wide as the pill (92 units = the pill's width): the pill's top edge is the
 * line y = `HAIR_VIEW.top`, and the hair dips `HAIR_VIEW.h - HAIR_VIEW.top` units onto the pill,
 * never far enough to reach the eyebrows or eyes. The pill is a stadium (its ends are half circles
 * of radius 28 units), so the hair hugs its curve at the sides.
 */
export const HAIR_VIEW = { w: 92, h: 33, top: 24 } as const;

/** How far the hair rises above the pill's top edge, px, for a pill `pillW` px wide. */
export function hairAbove(pillW: number): number {
	return Math.ceil((pillW * HAIR_VIEW.top) / HAIR_VIEW.w);
}

/** How far the hair comes down onto the pill, px. */
export function hairOverlap(pillW: number): number {
	return (pillW * (HAIR_VIEW.h - HAIR_VIEW.top)) / HAIR_VIEW.w;
}

/** The pill's top edge at `x` (units), as y in the hair box: flat in the middle, curving down at the ends. */
export function pillTopAt(x: number): number {
	const r = 28;
	const from = Math.min(x, HAIR_VIEW.w - x);
	if (from >= r) return HAIR_VIEW.top;
	const dx = r - Math.max(from, 0);
	return HAIR_VIEW.top + r - Math.sqrt(Math.max(r * r - dx * dx, 0));
}

export interface HairArtwork {
	back: string[];
	fills: string[];
	strands: string[];
	shines: string[];
	tie: { path: string; highlight: string } | null;
}

/** Hair as SVG in the `HAIR_VIEW` box: back shadow locks, main fills, subtle strand accents, shines, and a bun tie. */
export function hairShapes(kind: HairId): HairArtwork {
	if (kind === "tuft") {
		// One unified cowlick crown with a sweeping main curl, flanked by two tucked-behind side wisps.
		return {
			back: [
				"M 47 24.5 C 51 15 58 9.5 65 11 C 59 14.5 55.5 19.5 56 24.6 Q 51.5 25.4 47 24.5 Z",
				"M 36 24.6 C 32 19 30.5 13 33.5 9.5 C 34.5 14 37.5 19 42 24.5 Z",
			],
			fills: [
				"M 33 24.6 C 36 22.4 39.5 21.5 41.5 21.2 C 39.5 11.5 45.5 2.5 55 1.2 C 50 6.5 49.2 13.5 51.5 21.2 C 54.5 21.6 57 22.6 59 24.6 Q 46 25.6 33 24.6 Z",
			],
			strands: ["M 44 21.5 Q 45.5 14.5 49.5 8.5"],
			shines: ["M 44.5 12 Q 46.5 6.5 51 3.8"],
			tie: null,
		};
	}
	if (kind === "bangs") {
		// Softly parted layered bangs hugging the pill's shoulder curve cleanly.
		return {
			back: [],
			fills: [
				"M 9 32 C 10.5 16 25 6.5 46 6.5 C 67 6.5 81.5 16 83 32 C 77.5 32.6 74 30.6 71.5 28.4 C 68.5 31.2 63.5 32.2 58 31.4 C 55 30.8 53 28.5 51.5 26 C 48.5 30.6 45 31.8 42.5 26.2 C 39 31.4 33.5 32.2 28 31.2 C 25 30.6 22.5 29.2 20.5 28.4 C 18 30.8 14 32.6 9 32 Z",
			],
			strands: [
				"M 42.5 26.2 Q 43 18 45 11.5",
				"M 51.5 26 Q 52.5 20 55 15",
				"M 28 31.2 Q 30 24 33 19",
			],
			shines: [
				"M 23 14.5 Q 32 9.5 41 10.2",
				"M 51 10.2 Q 59 10.5 67 15",
			],
			tie: null,
		};
	}
	if (kind === "bun") {
		// A rounded organic top-knot with soft wrap shading, contoured parted cap, and curved hair tie.
		return {
			back: [
				"M 49 2.0 C 56.5 2.4 59 10.2 55.2 16.5 L 48 16.5 C 48 10.5 47.5 4.2 49 2.0 Z",
			],
			fills: [
				"M 20 26.6 C 24 19 35 16.2 46 16.2 C 57 16.2 68 19 72 26.6 Q 59 24.6 46 26.5 Q 33 24.6 20 26.6 Z",
				"M 36.5 16.5 C 33 12 34.5 2.4 45.5 1.6 C 55.5 1.0 58 10.5 54.5 16.5 Q 45.5 18 36.5 16.5 Z",
			],
			strands: [
				"M 30 23.5 Q 38 19.5 44 17.8",
				"M 62 23.5 Q 54 19.5 48 17.8",
				"M 39.5 10.5 Q 45 7 52 11",
			],
			shines: ["M 39.5 6.8 Q 42.5 3.6 47.5 3.6"],
			tie: {
				path: "M 36.5 16.2 Q 45.5 18.8 54.5 16.2 C 55.8 16.8 55.6 19.2 53.8 19.5 Q 45.5 21.2 37.2 19.5 C 35.4 19.2 35.2 16.8 36.5 16.2 Z",
				highlight: "M 41 18.2 Q 45.5 19.2 50 18.2",
			},
		};
	}
	return { back: [], fills: [], strands: [], shines: [], tie: null };
}
