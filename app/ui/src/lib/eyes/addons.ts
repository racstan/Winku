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

/** The lowest the hair reaches above the eye boxes (units; the smallest pill has room for about 60). */
export const HAIR_TOP = -22;

/** Hair as SVG parts over a pair `width` units wide (both eye boxes and the gap); eyes start at y 20. */
export function hairParts(kind: HairId, width: number): { fills: string[]; strokes: { d: string; width: number }[]; circles: { cx: number; cy: number; r: number }[] } {
	const out = { fills: [] as string[], strokes: [] as { d: string; width: number }[], circles: [] as { cx: number; cy: number; r: number }[] };
	const cx = width / 2;
	if (kind === "tuft") {
		// A cowlick: two tapered wisps rising from one root, the big one leaning right.
		out.fills.push(`M ${f(cx - 4)} 14 Q ${f(cx - 11)} -8 ${f(cx + 9)} -20 Q ${f(cx + 1)} -6 ${f(cx + 4)} 14 Z`);
		out.fills.push(`M ${f(cx - 3)} 14 Q ${f(cx - 16)} 2 ${f(cx - 13)} -10 Q ${f(cx - 8)} 0 ${f(cx + 1)} 14 Z`);
	} else if (kind === "bangs") {
		// A fringe cap over both eyes: a smooth arc on top, a scalloped soft edge below that stays above them.
		const left = 20;
		const right = width - 20;
		const n = 5;
		const step = (right - left) / n;
		let d = `M ${f(left)} 12 Q ${f(cx)} -28 ${f(right)} 12`;
		for (let i = 0; i < n; i++) {
			const x1 = right - step * i;
			const x2 = x1 - step;
			const k = (x1 - step / 2 - cx) / ((right - left) / 2);
			const low = 18 - 6 * k * k;
			d += ` Q ${f(x1 - step * 0.1)} ${f(low + 5)} ${f(x1 - step / 2)} ${f(low)} Q ${f(x2 + step * 0.1)} ${f(low - 2)} ${f(x2)} 12`;
		}
		out.fills.push(`${d} Z`);
	} else if (kind === "bun") {
		out.fills.push(`M ${f(cx - 15)} 12 Q ${f(cx)} 4 ${f(cx + 15)} 12 Q ${f(cx)} 17 ${f(cx - 15)} 12 Z`);
		out.circles.push({ cx: f(cx), cy: 0, r: 15 });
	}
	return out;
}
