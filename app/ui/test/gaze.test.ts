import { describe, expect, test } from "bun:test";
import {
	BIG_SACCADE,
	blinkGap,
	blinkKind,
	FIXATION_MIN,
	GAZE_MAX,
	gazeToward,
	glanceFrames,
	holdIfSmall,
	jumpMs,
	SACCADE_OVERSHOOT,
	SACCADE_SETTLE_MS,
	saccadeFrames,
} from "../src/lib/eyes/gaze.ts";

const centre = { x: 100, y: 100 };

describe("gazeToward", () => {
	test("a target on the eyes means no preference", () => {
		expect(gazeToward({ x: 100, y: 101 }, centre)).toEqual([0, 0]);
	});
	test("looks toward the target", () => {
		const [x, y] = gazeToward({ x: 300, y: 100 }, centre);
		expect(x).toBeGreaterThan(0);
		expect(y).toBe(0);
		const [a, b] = gazeToward({ x: 0, y: 0 }, centre);
		expect(a).toBeLessThan(0);
		expect(b).toBeLessThan(0);
	});
	test("eases with distance and stays inside the range, however far", () => {
		const near = gazeToward({ x: 130, y: 100 }, centre)[0];
		const mid = gazeToward({ x: 250, y: 100 }, centre)[0];
		expect(near).toBeLessThan(mid);
		for (const t of [{ x: 1e6, y: 1e6 }, { x: -1e6, y: 5 }, { x: 5, y: -1e6 }]) {
			const [x, y] = gazeToward(t, centre);
			expect(Math.abs(x)).toBeLessThanOrEqual(GAZE_MAX[0]);
			expect(Math.abs(y)).toBeLessThanOrEqual(GAZE_MAX[1]);
		}
	});
	test("ignores garbage", () => {
		expect(gazeToward({ x: Number.NaN, y: 3 }, centre)).toEqual([0, 0]);
		expect(gazeToward({ x: Number.POSITIVE_INFINITY, y: 3 }, centre)).toEqual([0, 0]);
	});
});

describe("saccades", () => {
	test("tiny changes hold still, real ones move", () => {
		expect(holdIfSmall([0.1, 0], [0.1 + FIXATION_MIN / 2, 0])).toEqual([0.1, 0]);
		expect(holdIfSmall([0.1, 0], [0.1 + FIXATION_MIN * 2, 0])).toEqual([0.1 + FIXATION_MIN * 2, 0]);
		expect(BIG_SACCADE).toBeGreaterThan(FIXATION_MIN);
	});
	test("the jump takes 40-70 ms, longer for longer jumps, divided by the speed", () => {
		expect(jumpMs(0, 1)).toBe(40);
		expect(jumpMs(10, 1)).toBe(70);
		expect(jumpMs(0.1, 1)).toBeGreaterThan(40);
		expect(jumpMs(0.1, 1)).toBeLessThan(70);
		expect(jumpMs(0.1, 2)).toBeCloseTo(jumpMs(0.1, 1) / 2, 6);
	});
	test("a saccade starts at the old gaze, overshoots by about 5%, settles on the new one", () => {
		const f = saccadeFrames([0, 0], [0.2, 0.1], 30, 1);
		const [a, over, end] = f.keyframes;
		expect(a?.transform).toBe("translate(0px, 0px)");
		expect(SACCADE_OVERSHOOT).toBe(0.05);
		expect(over?.transform).toBe("translate(6.3px, 3.15px)");
		expect(end?.transform).toBe("translate(6px, 3px)");
		expect(a?.offset).toBe(0);
		expect(end?.offset).toBe(1);
		const jump = jumpMs(Math.hypot(0.2, 0.1), 1);
		expect(f.duration).toBe(jump + SACCADE_SETTLE_MS);
		expect(over?.offset).toBeCloseTo(jump / f.duration, 3);
	});
	test("a faster speed shortens the jump but not the settle", () => {
		const slow = saccadeFrames([0, 0], [0.2, 0], 30, 0.5);
		const fast = saccadeFrames([0, 0], [0.2, 0], 30, 2);
		expect(fast.duration).toBeLessThan(slow.duration);
		expect(fast.duration).toBeGreaterThan(SACCADE_SETTLE_MS);
	});
	test("a glance jumps out, holds, and jumps back to rest, with ordered offsets", () => {
		const f = glanceFrames([0.16, 0.02], 30, 1, 1100);
		expect(f.duration).toBe(1100);
		expect(f.keyframes[0]?.transform).toBe("translate(0px, 0px)");
		expect(f.keyframes.at(-1)?.transform).toBe("translate(0px, 0px)");
		const offsets = f.keyframes.map((k) => k.offset);
		expect(offsets).toEqual([...offsets].sort((x, y) => x - y));
		expect(offsets[0]).toBe(0);
		expect(offsets.at(-1)).toBe(1);
		expect(f.keyframes.some((k) => k.transform === "translate(4.8px, 0.6px)")).toBe(true);
	});
});

describe("natural blinks", () => {
	test("gaps are mostly 3-7 s with occasional 8-15 s ones", () => {
		expect(blinkGap(0, 0)).toBe(3000);
		expect(blinkGap(0.84, 1)).toBe(7000);
		expect(blinkGap(0.85, 0)).toBe(8000);
		expect(blinkGap(0.99, 1)).toBe(15000);
		// A seeded run: about 85% short, and the long tail pulls the mean above the short range's.
		let seed = 12345;
		const rand = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
		const gaps = Array.from({ length: 4000 }, () => blinkGap(rand(), rand()));
		const short = gaps.filter((g) => g <= 7000).length / gaps.length;
		expect(short).toBeGreaterThan(0.8);
		expect(short).toBeLessThan(0.9);
		const mean = gaps.reduce((s, g) => s + g, 0) / gaps.length;
		expect(mean).toBeGreaterThan(5000);
		expect(mean).toBeLessThan(7500);
	});
	test("about 12% double and 8% half blinks", () => {
		let seed = 777;
		const rand = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
		const kinds = Array.from({ length: 10000 }, () => blinkKind(rand()));
		const share = (k: string) => kinds.filter((x) => x === k).length / kinds.length;
		expect(share("double")).toBeGreaterThan(0.1);
		expect(share("double")).toBeLessThan(0.14);
		expect(share("half")).toBeGreaterThan(0.06);
		expect(share("half")).toBeLessThan(0.1);
	});
});
