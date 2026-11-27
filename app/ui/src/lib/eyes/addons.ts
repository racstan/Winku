// Geometry of the pet add-ons (SPEC §4): eyelashes and hair. Pure maths, so it is tested directly;
// Eyes.svelte only draws what comes out. Lashes are in one eye's 108-unit box (the left eye; the
// right is mirrored), hair is in the pair's box: x 0…pairWidth, y 0 at the top of the eye boxes.
import type { HairId, LashId } from "../appearance.ts";

export type Pt = [number, number];
export type LashShape = "rect" | "arc" | "heart" | "spiral" | "closed";

const C = 54;
const rad = (deg: number) => (deg * Math.PI) / 180;
const f = (n: number) => Math.round(n * 100) / 100;

/** A tapered lash: wide at the root, a point at the tip, curling upward by `curl` degrees. */
function lash(root: Pt, angle: number, len: number, width: number, curl: number): string {
	const d: Pt = [Math.cos(rad(angle)), Math.sin(rad(angle))];
	const n: Pt = [-d[1], d[0]];
	const tipA = rad(angle + curl);
	const tip: Pt = [root[0] + Math.cos(tipA) * len, root[1] + Math.sin(tipA) * len];
	const ctl: Pt = [root[0] + d[0] * len * 0.62, root[1] + d[1] * len * 0.62];
	const p = (b: Pt, k: number, o: Pt = [0, 0]) => `${f(b[0] + n[0] * k + o[0])} ${f(b[1] + n[1] * k + o[1])}`;
	return `M ${p(root, width / 2)} Q ${p(ctl, width * 0.3)} ${f(tip[0])} ${f(tip[1])} Q ${p(ctl, -width * 0.3)} ${p(root, -width / 2)} Z`;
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

/** Where a lash grows on the left eye: the root and outward angle of each, by shape. */
function roots(shape: LashShape, bodyY: number, count: number): { at: Pt; angle: number }[] {
	if (shape === "rect") {
		// The upper outer corner of the rounded rectangle (centre x 41, radius 21).
		const angles = count === 3 ? [-102, -128, -154] : [-108, -140];
		return angles.map((a) => ({ at: [41 + 21 * Math.cos(rad(a)), bodyY + 21 + 21 * Math.sin(rad(a))] as Pt, angle: a }));
	}
	const quad: [Pt, Pt, Pt] = shape === "arc" ? [[C - 37, 68], [C, 22], [C + 37, 68]] : [[C - 36, 64], [C, 48], [C + 36, 64]];
	const ts = count === 3 ? [0.12, 0.27, 0.42] : [0.16, 0.36];
	return onQuad(...quad, ts);
}

/** The lashes of the left eye as SVG: `fill` paths (feminine) or `stroke` lines (masculine). */
export function lashParts(kind: LashId, shape: LashShape, bodyY = 20): { fills: string[]; strokes: { d: string; width: number }[] } {
	if (kind === "none" || shape === "heart" || shape === "spiral") return { fills: [], strokes: [] };
	if (kind === "feminine") {
		const lens = [15, 17, 14];
		return { fills: roots(shape, bodyY, 3).map((r, i) => lash(r.at, r.angle, lens[i] ?? 13, 6, 24)), strokes: [] };
	}
	return {
		fills: [],
		strokes: roots(shape, bodyY, 2).map((r) => {
			const a = rad(r.angle);
			return { d: `M ${f(r.at[0])} ${f(r.at[1])} L ${f(r.at[0] + Math.cos(a) * 9)} ${f(r.at[1] + Math.sin(a) * 9)}`, width: 6 };
		}),
	};
}

/**
 * Hair sits on top of the pill, outside it, like hair on a head. It is drawn in its own box,
 * `HAIR_VIEW` units, as wide as the pill (92 units = the pill's width): the pill's top edge is the
 * line y = `HAIR_VIEW.top`, and the hair dips `HAIR_VIEW.h - HAIR_VIEW.top` units onto the pill,
 * never far enough to reach the eyes. The pill is a stadium (its ends are half circles of radius
 * 28 units), so the hair hugs its curve at the sides.
 */
export const HAIR_VIEW = { w: 92, h: 32, top: 24 } as const;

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

/** Hair as SVG in the `HAIR_VIEW` box: filled locks, a shine stroke, and a hair tie for the bun. */
export function hairShapes(kind: HairId): { fills: string[]; shine: string | null; tie: { cx: number; cy: number; rx: number; ry: number } | null } {
	if (kind === "tuft") {
		// A cowlick: three tapered locks springing from one spot in the middle of the top edge.
		return {
			fills: [
				"M 42 27 Q 37 12 52 1 Q 47 13 50 27 Z",
				"M 47 27 Q 52 15 64 12 Q 55 19 54 27 Z",
				"M 39 27 Q 32 19 33 11 Q 38 19 45 27 Z",
				"M 36 27.5 Q 46 22 56 27.5 Q 46 29.5 36 27.5 Z",
			],
			shine: "M 46 9 Q 48 5 51 3",
			tie: null,
		};
	}
	if (kind === "bangs") {
		// A soft cap over the top of the pill, with a scalloped fringe resting on its top edge.
		return {
			fills: ["M 10 31 C 9 16 28 6 46 6 C 64 6 83 16 82 31 Q 78 23 73 32 Q 69 22 61 32 Q 55 21 46 32 Q 37 21 31 32 Q 23 22 19 32 Q 14 23 10 31 Z"],
			shine: "M 27 13 Q 38 8 52 9",
			tie: null,
		};
	}
	if (kind === "bun") {
		// A small round bun on top, held by a pink tie, on a cap that hugs the pill's top.
		return {
			fills: ["M 24 30 C 26 17 66 17 68 30 Q 46 26.5 24 30 Z", "M 46 0 A 9 9 0 1 1 45.99 0 Z"],
			shine: "M 41 5 Q 44 2.5 48 3",
			tie: { cx: 46, cy: 18.5, rx: 7, ry: 2.4 },
		};
	}
	return { fills: [], shine: null, tie: null };
}
