import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { appearanceOf, DEFAULT_MOUTH, DEFAULT_NOSE, defaultAppearance, MOUTH_IDS, mouthOf, NOSE_IDS, noseOf } from "../src/lib/appearance.ts";
import { MOOD_LOOKS, SHAKE_STATES, type EyeState } from "../src/lib/eyes/look.ts";
import { MOUTH_STATES, MOUTH_VIEW, mouthArt, mouthPose, noseArt, nosePose } from "../src/lib/eyes/mouth.ts";

const ACTIVITY: EyeState[] = ["idle", "hover", "listening", "thinking", "speaking", "drawing", "error", "cleared", "sleeping", "squint"];
const ALL: EyeState[] = [...ACTIVITY, ...MOOD_LOOKS, ...SHAKE_STATES];
const drawn = MOUTH_IDS.filter((id) => id !== "none");

/** The commands of a path, without the numbers: equal for two paths means one morphs into the other. */
const commands = (d: string) => d.replace(/[-\d.]+/g, "").replace(/\s+/g, "");
const numbers = (d: string) => (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);

describe("Mouth expressions", () => {
	test("every look, mood and shake stage has its own mouth entry", () => {
		for (const s of ALL) expect(MOUTH_STATES).toContain(s);
	});

	test("every style gives the same path commands for every look, so moods morph", () => {
		for (const kind of drawn) {
			const shape = commands(mouthArt(kind, mouthPose("idle")).d);
			for (const s of ALL) expect(commands(mouthArt(kind, mouthPose(s)).d)).toBe(shape);
		}
	});

	test("the mouth stays inside its box", () => {
		for (const kind of drawn) {
			for (const s of ALL) {
				const n = numbers(mouthArt(kind, mouthPose(s)).d);
				for (let i = 0; i < n.length; i += 2) {
					expect(n[i]!).toBeGreaterThanOrEqual(0);
					expect(n[i]!).toBeLessThanOrEqual(MOUTH_VIEW.w);
					expect(n[i + 1]!).toBeGreaterThanOrEqual(0);
					expect(n[i + 1]!).toBeLessThanOrEqual(MOUTH_VIEW.h);
				}
			}
		}
	});

	test("happy smiles, sad frowns, surprised opens round", () => {
		expect(mouthPose("happy").smile).toBeGreaterThan(0.5);
		expect(mouthPose("sad").smile).toBeLessThan(-0.5);
		expect(mouthPose("surprised").open).toBeGreaterThan(0.5);
		expect(mouthPose("surprised").round).toBe(1);
		expect(mouthPose("laughing").open).toBeGreaterThan(mouthPose("happy").open);
	});

	test("only speaking talks; the tongue and teeth show only in an open mouth", () => {
		for (const s of ALL) expect(mouthPose(s).talk).toBe(s === "speaking");
		const closed = { ...mouthPose("laughing"), open: 0 };
		expect(mouthArt("cartoon", closed).tongue).toBeNull();
		expect(mouthArt("cartoon", mouthPose("laughing")).tongue).not.toBeNull();
		expect(mouthArt("line", { ...mouthPose("angry"), open: 0 }).teeth).toBeNull();
		expect(mouthArt("line", mouthPose("angry")).teeth).not.toBeNull();
	});

	test("none draws nothing; the dot is always a little open shape", () => {
		expect(mouthArt("none", mouthPose("happy")).d).toBe("");
		for (const s of ALL) expect(mouthArt("dot", mouthPose(s)).opened).toBe(true);
	});

	test("a mood's mouth differs from the resting one", () => {
		const rest = mouthArt("line", mouthPose("idle")).d;
		for (const s of MOOD_LOOKS) expect(mouthArt("line", mouthPose(s)).d).not.toBe(rest);
	});
});

describe("Nose", () => {
	test("each style draws something; none draws nothing", () => {
		for (const id of NOSE_IDS) {
			const art = noseArt(id);
			const parts = art.fills.length + art.strokes.length;
			expect(parts > 0).toBe(id !== "none");
		}
	});
	test("it wrinkles for disgust, flares in anger and twitches when curious", () => {
		expect(nosePose("disgusted").wrinkle).toBe(true);
		expect(nosePose("angry").sx).toBeGreaterThan(1);
		expect(nosePose("curious").twitch).toBe(true);
		expect(nosePose("idle")).toEqual({ dy: 0, sx: 1, sy: 1, wrinkle: false, twitch: false });
	});
});

describe("Mouth and nose settings", () => {
	test("the mouth is on by default; a missing or unknown value reads as the default", () => {
		const d = defaultAppearance();
		expect(d.mouth).toBe(DEFAULT_MOUTH);
		expect(d.nose).toBe(DEFAULT_NOSE);
		expect(mouthOf("grin")).toBe(DEFAULT_MOUTH);
		expect(mouthOf(undefined)).toBe(DEFAULT_MOUTH);
		expect(noseOf("snoot")).toBe(DEFAULT_NOSE);
		for (const id of MOUTH_IDS) expect(mouthOf(id)).toBe(id);
		for (const id of NOSE_IDS) expect(noseOf(id)).toBe(id);
		expect(appearanceOf({ mouth: "none", nose: "cat" })).toMatchObject({ mouth: "none", nose: "cat" });
		expect(appearanceOf({})).toMatchObject({ mouth: DEFAULT_MOUTH, nose: DEFAULT_NOSE });
	});
	test("the ids match the settings the shell accepts", () => {
		expect([...MOUTH_IDS]).toEqual(["none", "line", "cartoon", "cat", "dot"]);
		expect([...NOSE_IDS]).toEqual(["none", "button", "cat", "curve"]);
		const rust = readFileSync(new URL("../../src-tauri/src/settings.rs", import.meta.url), "utf8");
		expect(rust).toContain(`pub const MOUTHS: [&str; ${MOUTH_IDS.length}] = [${MOUTH_IDS.map((id) => `"${id}"`).join(", ")}];`);
		expect(rust).toContain(`pub const NOSES: [&str; ${NOSE_IDS.length}] = [${NOSE_IDS.map((id) => `"${id}"`).join(", ")}];`);
		expect(rust).toContain(`pub const DEFAULT_MOUTH: &str = "${DEFAULT_MOUTH}";`);
		expect(rust).toContain(`pub const DEFAULT_NOSE: &str = "${DEFAULT_NOSE}";`);
	});
	test("the loops only run with motion allowed", () => {
		const src = readFileSync(new URL("../src/lib/eyes/Mouth.svelte", import.meta.url), "utf8");
		expect(src).toContain("const moving = $derived(animate && !reduceMotion);");
		expect(src).toContain("class:still={reduceMotion}");
	});
});
