import { describe, expect, test } from "bun:test";
import { lifeState, nextGap, PROFILES, pickNot, pickVariant, TRANSITIONS } from "../src/lib/eyes/life.ts";

describe("life", () => {
	test("never repeats the last pick", () => {
		let last: string | undefined;
		for (let i = 0; i < 500; i++) {
			const next = pickVariant(TRANSITIONS, last, Math.random());
			expect(next).not.toBe(last);
			last = next;
		}
		expect(pickNot([["a", 1]], "a", 0.5)).toBe("a");
	});
	test("every profile has gestures and a breath", () => {
		for (const p of Object.values(PROFILES)) {
			expect(p.gestures.length).toBeGreaterThan(2);
			expect(p.breath.low).toBeLessThan(1);
		}
	});
	test("states and gaps", () => {
		expect(lifeState("thinking", true)).toBe("working");
		expect(lifeState("thinking", false)).toBe("thinking");
		expect(lifeState("idle", false)).toBeNull();
		const p = PROFILES.thinking;
		expect(nextGap(p, 0, 0)).toBe(p.gap[0]);
		expect(nextGap(p, 0, 0, 2)).toBe(p.gap[0] / 2);
	});
});
