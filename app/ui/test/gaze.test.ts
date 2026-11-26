import { describe, expect, test } from "bun:test";
import { GAZE_MAX, gazeToward } from "../src/lib/eyes/gaze.ts";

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
