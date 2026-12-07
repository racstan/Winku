import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { appearanceOf, contrast, defaultAppearance, faceIsLight, FIXED_COLOURS, onSkin, partColours, SKIN_TONES } from "../src/lib/appearance.ts";
import { TINTS } from "../src/lib/eyes/look.ts";

describe("Skin tone", () => {
	test("off by default (the theme's face); a colour is upper-cased, a bad one reads as off", () => {
		expect(defaultAppearance().skin).toBeNull();
		expect(appearanceOf({ skin: "#a86e48" }).skin).toBe("#A86E48");
		expect(appearanceOf({ skin: "tan" }).skin).toBeNull();
		expect(appearanceOf({}).skin).toBeNull();
	});

	test("eight natural tones from light to deep", () => {
		expect(SKIN_TONES.length).toBe(8);
		expect(faceIsLight(SKIN_TONES[0].hex, "midnight")).toBe(true);
		expect(faceIsLight(SKIN_TONES[7].hex, "midnight")).toBe(false);
		expect(faceIsLight(null, "snow")).toBe(true);
		expect(faceIsLight(null, "midnight")).toBe(false);
	});

	test("the eyes, mouth and nose stand out on every tone in every eye colour", () => {
		const colours = [...Object.values(TINTS), ...Object.values(FIXED_COLOURS), "#FF4B4B", "#C9B8FF", "#FFD56A"];
		for (const { hex } of SKIN_TONES) {
			for (const c of colours) expect(contrast(onSkin(c, "midnight", hex), hex), `${c} on ${hex}`).toBeGreaterThanOrEqual(3);
		}
	});

	test("a colour that already stands out is kept; no skin keeps today's look", () => {
		expect(onSkin(FIXED_COLOURS.cyan, "midnight", SKIN_TONES[7].hex)).toBe(FIXED_COLOURS.cyan);
		expect(onSkin(FIXED_COLOURS.cyan, "midnight", null)).toBe(FIXED_COLOURS.cyan);
	});

	test("automatic lashes and brows are dark on a light skin", () => {
		const a = { ...defaultAppearance(), skin: SKIN_TONES[0].hex };
		expect(partColours(a, "midnight").lashes).toBe("#2B2433");
		expect(partColours({ ...a, skin: SKIN_TONES[7].hex }, "midnight").lashes).toBe("#F3EEFC");
	});

	test("the shell validates the skin like the other part colours", () => {
		const rust = readFileSync(new URL("../../src-tauri/src/settings.rs", import.meta.url), "utf8");
		expect(rust).toContain("pub skin: Option<String>,");
		expect(rust).toContain("colour(&mut self.skin);");
	});
});
