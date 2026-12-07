import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { appearanceOf, contrast, DEFAULT_FACE, defaultAppearance, faceInk, faceIsLight, FIXED_COLOURS, onSkin, partColours, SKIN_TONES, THEME_IDS, type Appearance, type ThemeId } from "../src/lib/appearance.ts";
import { lookFor, MOOD_LOOKS, SHAKE_STATES, TINTS, type EyeState } from "../src/lib/eyes/look.ts";

describe("Skin tone", () => {
	test("off by default (the theme's face); a colour is upper-cased, a bad one reads as off", () => {
		expect(defaultAppearance().skin).toBeNull();
		expect(appearanceOf({ skin: "#a86e48" }).skin).toBe("#A86E48");
		expect(appearanceOf({ skin: "tan" }).skin).toBeNull();
		expect(appearanceOf({}).skin).toBeNull();
	});

	test("eight natural tones from light to deep", () => {
		expect(SKIN_TONES.length).toBe(8);
		expect(faceIsLight(SKIN_TONES[0].hex)).toBe(true);
		expect(faceIsLight(SKIN_TONES[7].hex)).toBe(false);
		expect(faceIsLight(null)).toBe(false);
	});

	test("the eyes, mouth and nose stand out on every tone in every eye colour", () => {
		const colours = [...Object.values(TINTS), ...Object.values(FIXED_COLOURS), "#FF4B4B", "#C9B8FF", "#FFD56A"];
		for (const { hex } of SKIN_TONES) {
			for (const c of colours) expect(contrast(onSkin(c, hex), hex), `${c} on ${hex}`).toBeGreaterThanOrEqual(3);
		}
	});

	test("a colour that already stands out is kept; no skin keeps today's look", () => {
		expect(onSkin(FIXED_COLOURS.cyan, SKIN_TONES[7].hex)).toBe(FIXED_COLOURS.cyan);
		expect(onSkin(FIXED_COLOURS.cyan, null)).toBe(FIXED_COLOURS.cyan);
	});

	test("automatic lashes and brows are dark on a light skin", () => {
		const a = { ...defaultAppearance(), skin: SKIN_TONES[0].hex };
		expect(partColours(a).lashes).toBe("#2B2433");
		expect(partColours({ ...a, skin: SKIN_TONES[7].hex }).lashes).toBe("#F3EEFC");
	});

	test("the shell validates the skin like the other part colours", () => {
		const rust = readFileSync(new URL("../../src-tauri/src/settings.rs", import.meta.url), "utf8");
		expect(rust).toContain("pub skin: Option<String>,");
		expect(rust).toContain("colour(&mut self.skin);");
	});
});

describe("The theme never changes the face", () => {
	/** Every colour the face is drawn in, as the face code computes it, for one look. */
	const faceColours = (a: Appearance, tint: string, state: EyeState, _theme: ThemeId) => ({
		face: faceInk(a.skin),
		eyes: onSkin(lookFor(state, tint).colour, a.skin),
		parts: partColours(a),
	});
	const LOOKS: EyeState[] = ["idle", "listening", "thinking", "speaking", "error", "sleeping", ...MOOD_LOOKS, ...SHAKE_STATES];

	test("the same face colours under a dark and a light theme, with and without skin", () => {
		const looks: Appearance[] = [
			defaultAppearance(),
			{ ...defaultAppearance(), skin: SKIN_TONES[0].hex, brows: "soft", lashes: "feminine", hair: "bob", mustache: "classic" },
			{ ...defaultAppearance(), skin: SKIN_TONES[6].hex, browColour: "#222222" },
		];
		for (const a of looks) {
			for (const tint of [TINTS.medium, "#FF4B4B"]) {
				for (const state of LOOKS) {
					const midnight = faceColours(a, tint, state, "midnight");
					for (const t of THEME_IDS) expect(faceColours(a, tint, state, t), `${state} on ${t}`).toEqual(midnight);
				}
			}
		}
	});

	test("without a skin tone the face is the default dark face, not the theme's", () => {
		expect(faceInk(null)).toEqual(DEFAULT_FACE);
		expect(onSkin("#5EF6F0", null)).toBe("#5EF6F0");
	});

	test("the face's code reads no theme", () => {
		for (const file of ["Eyes.svelte", "Skin.svelte", "Mouth.svelte", "Hair.svelte", "FaceParts.svelte", "mouth.ts", "addons.ts"]) {
			const src = readFileSync(new URL(`../src/lib/eyes/${file}`, import.meta.url), "utf8");
			for (const banned of ["THEMES", "faceState.theme", "--face-hi", "--face-lo", "onFace(", "themeOf("]) expect(src, `${file} uses ${banned}`).not.toContain(banned);
		}
	});
});
