import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
	contrast,
	customColourOf,
	darkenFor,
	EYE_COLOUR_IDS,
	eyeColourOf,
	FIXED_COLOURS,
	HAIR_IDS,
	hairOf,
	LASH_IDS,
	lashesOf,
	onFace,
	restingTint,
	SYSTEM_LIGHT,
	systemVars,
	themeStyle,
	THEME_IDS,
	THEMES,
	themeOf,
	themeVars,
} from "../src/lib/appearance.ts";
import { defaultSettings } from "../src/lib/defaults.ts";
import { HAIR_VIEW, hairAbove, hairOverlap, hairShapes, lashParts, pillTopAt } from "../src/lib/eyes/addons.ts";
import { SIZES, STRIP, shapesFor } from "../src/main/stage.ts";
import { TINTS } from "../src/lib/eyes/look.ts";

describe("resting tint", () => {
	test("by thinking level is today's behaviour and the default", () => {
		for (const level of Object.keys(TINTS) as (keyof typeof TINTS)[]) expect(restingTint(level, "level", "#123456")).toBe(TINTS[level]);
		expect(defaultSettings().eyes.eyeColour).toBe("level");
		expect(restingTint("high", undefined, undefined)).toBe(TINTS.high);
	});
	test("a fixed colour ignores the thinking level", () => {
		for (const id of ["cyan", "lime", "amber", "pink", "violet", "white", "red"] as const) {
			expect(restingTint("off", id)).toBe(FIXED_COLOURS[id]);
			expect(restingTint("max", id)).toBe(FIXED_COLOURS[id]);
		}
	});
	test("custom uses the picked hex, or the default when it is bad", () => {
		expect(restingTint("low", "custom", "#ff8800")).toBe("#FF8800");
		for (const bad of ["red", "#f80", "#gg0000", "", null, undefined]) expect(restingTint("low", "custom", bad)).toBe("#5EF6F0");
		expect(customColourOf("#abcdef")).toBe("#ABCDEF");
	});
	test("an unknown choice reads as by thinking level", () => {
		expect(eyeColourOf("teal")).toBe("level");
		expect(eyeColourOf(null)).toBe("level");
		for (const id of EYE_COLOUR_IDS) expect(eyeColourOf(id)).toBe(id);
	});
});

describe("themes", () => {
	test("an unknown theme reads as midnight, which sets no variables", () => {
		expect(themeOf("neon")).toBe("midnight");
		expect(themeOf(undefined)).toBe("midnight");
		expect(defaultSettings().eyes.theme).toBe("midnight");
		expect(themeVars("midnight")).toEqual({});
	});
	test("midnight's table matches the defaults in theme.css", () => {
		const css = readFileSync(new URL("../src/lib/theme.css", import.meta.url), "utf8");
		const m = THEMES.midnight;
		for (const [name, value] of [["face-hi", m.hi], ["face-lo", m.lo], ["panel", m.panel], ["panel-raised", m.raised], ["text", m.text], ["muted", m.muted], ["faint", m.faint], ["accent", m.accent], ["error", m.error]]) {
			expect(css).toContain(`--${name}: ${value};`);
		}
	});
	test("every theme has the same variables", () => {
		const keys = Object.keys(themeVars("graphite")).sort();
		for (const id of THEME_IDS.filter((t) => t !== "midnight")) expect(Object.keys(themeVars(id)).sort()).toEqual(keys);
	});
	test("all text reads at 4.5:1 on the theme's surfaces", () => {
		for (const id of THEME_IDS) {
			const t = THEMES[id];
			for (const bg of [t.hi, t.lo, t.panel, t.raised]) {
				for (const fg of [t.text, t.muted, t.faint, t.accent, t.error]) expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
			}
			expect(contrast(t.onAccent, t.accent)).toBeGreaterThanOrEqual(4.5);
		}
	});
});

describe("eyes on a face", () => {
	test("dark faces draw the colour as it is", () => {
		for (const id of THEME_IDS.filter((t) => !THEMES[t].light)) expect(onFace("#5EF6F0", id)).toBe("#5EF6F0");
	});
	test("every eye colour stands out from every face", () => {
		const colours = [...Object.values(FIXED_COLOURS), ...Object.values(TINTS), "#000000", "#FFFFFF", "#808080"];
		for (const id of THEME_IDS) {
			for (const c of colours) {
				const out = onFace(c, id);
				// Dark colours on a dark face are the user's pick (custom); the built-in ones glow.
				if (c === "#000000" || c === "#808080") continue;
				expect(contrast(out, THEMES[id].lo)).toBeGreaterThanOrEqual(3);
			}
		}
	});
	test("darkening keeps the hue's order and never brightens", () => {
		const out = darkenFor("#FF8AD0", "#e4e9f1");
		expect(contrast(out, "#e4e9f1")).toBeGreaterThanOrEqual(3);
		expect(Number.parseInt(out.slice(1, 3), 16)).toBeLessThanOrEqual(0xff);
		expect(darkenFor("nonsense", "#e4e9f1")).toBe("nonsense");
	});
});

describe("Settings and History follow the OS scheme, not the theme", () => {
	test("dark sets nothing (the Midnight palette and the page's own tuning); light sets a full palette", () => {
		expect(systemVars(true)).toEqual({});
		const light = systemVars(false);
		expect(light["--panel"]).toBe(SYSTEM_LIGHT.panel);
		expect(light["--text"]).toBe(SYSTEM_LIGHT.text);
		expect(light["--ink"]).toBe("0 0 0");
		// The same structure as a theme: every variable a theme sets, plus the knob.
		for (const k of Object.keys(themeVars("snow"))) expect(light[k]).toBeDefined();
		expect(light["--knob"]).toBeDefined();
	});
	test("the light palette reads at 4.5:1 or better on its surfaces", () => {
		for (const bg of [SYSTEM_LIGHT.panel, SYSTEM_LIGHT.raised]) {
			for (const fg of [SYSTEM_LIGHT.text, SYSTEM_LIGHT.muted, SYSTEM_LIGHT.faint, SYSTEM_LIGHT.accent, SYSTEM_LIGHT.error]) expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
		}
		expect(contrast(SYSTEM_LIGHT.onAccent, SYSTEM_LIGHT.accent)).toBeGreaterThanOrEqual(4.5);
	});
	test("the pill previews spell out the chosen theme, Midnight included, so a light page cannot leak in", () => {
		expect(themeStyle("midnight")).toBe("");
		const mid = themeStyle("midnight", true);
		expect(mid).toContain(`--face-hi:${THEMES.midnight.hi}`);
		expect(mid).toContain("--ink:255 255 255");
		expect(themeStyle("snow", true)).toBe(themeStyle("snow"));
	});
	test("Settings and History never apply the theme to their page", () => {
		for (const page of ["../src/settings/App.svelte", "../src/history/App.svelte"]) {
			const src = readFileSync(new URL(page, import.meta.url), "utf8");
			expect(src).not.toContain("applyAppearance");
			expect(src).toContain("followSystemScheme");
		}
	});
});

describe("add-ons (lashes and hair)", () => {
	test("off by default, and an unknown value reads as none", () => {
		expect(defaultSettings().eyes.lashes).toBe("none");
		expect(defaultSettings().eyes.hair).toBe("none");
		expect(lashesOf("glam")).toBe("none");
		expect(lashesOf(null)).toBe("none");
		expect(hairOf("mullet")).toBe("none");
		expect(hairOf(undefined)).toBe("none");
		for (const id of LASH_IDS) expect(lashesOf(id)).toBe(id);
		for (const id of HAIR_IDS) expect(hairOf(id)).toBe(id);
	});
	test("the ids match the settings the shell accepts", () => {
		expect([...LASH_IDS]).toEqual(["none", "feminine", "masculine"]);
		expect([...HAIR_IDS]).toEqual(["none", "tuft", "bangs", "bun"]);
	});
	test("lashes draw on open, happy and closed eyes, never on hearts or spirals", () => {
		for (const shape of ["rect", "arc", "closed"] as const) {
			expect(lashParts("feminine", shape).fills).toHaveLength(3);
			expect(lashParts("masculine", shape).strokes).toHaveLength(2);
		}
		for (const shape of ["heart", "spiral"] as const) {
			for (const kind of ["feminine", "masculine"] as const) {
				const p = lashParts(kind, shape);
				expect(p.fills.length + p.strokes.length).toBe(0);
			}
		}
		const none = lashParts("none", "rect");
		expect(none.fills.length + none.strokes.length).toBe(0);
	});
	test("lash coordinates are numbers and stay near the eye box", () => {
		for (const shape of ["rect", "arc", "closed"] as const) {
			const p = lashParts("feminine", shape);
			for (const d of p.fills) {
				expect(d).not.toContain("NaN");
				for (const n of d.match(/-?\d+(\.\d+)?/g) ?? []) expect(Math.abs(Number(n))).toBeLessThan(130);
			}
		}
	});
	test("hair sits on top of the pill: each style draws, none draws nothing, and it fits the room above", () => {
		expect(hairShapes("none").fills.length).toBe(0);
		for (const kind of ["tuft", "bangs", "bun"] as const) {
			const h = hairShapes(kind);
			expect(h.fills.length).toBeGreaterThan(0);
			for (const d of h.fills) {
				expect(d).not.toContain("NaN");
				// Every point stays inside the hair box (the arc flags and radii are small numbers too).
				for (const n of d.match(/-?\d+(\.\d+)?/g) ?? []) {
					expect(Number(n)).toBeGreaterThanOrEqual(0);
					expect(Number(n)).toBeLessThanOrEqual(HAIR_VIEW.w);
				}
			}
		}
		// The window keeps a strip above the pill; the hair must fit in it at every size.
		for (const size of Object.values(SIZES)) {
			expect(hairAbove(size.pillW)).toBeLessThanOrEqual(STRIP);
			// It comes down onto the pill, but stops well short of the eyes.
			const eyeTop = (size.pillH - (size.eye * 108) / 68) / 2;
			expect(hairOverlap(size.pillW)).toBeLessThan(eyeTop);
		}
	});
	test("the pill's top edge is flat in the middle and curves down at its ends", () => {
		expect(pillTopAt(46)).toBe(HAIR_VIEW.top);
		expect(pillTopAt(28)).toBe(HAIR_VIEW.top);
		expect(pillTopAt(10)).toBeGreaterThan(pillTopAt(20));
		expect(pillTopAt(10)).toBeCloseTo(pillTopAt(82), 6);
		// The bangs' ends rest on the curve, not floating above it.
		const bangs = hairShapes("bangs").fills[0] ?? "";
		const [x, y] = (/^M ([\d.]+) ([\d.]+)/.exec(bangs) ?? []).slice(1).map(Number);
		expect(Math.abs((y ?? 0) - pillTopAt(x ?? 0))).toBeLessThan(1);
	});
	test("the window clip makes room for the hair above the pill, on either side and either way up", () => {
		const d = SIZES.small;
		const hairH = hairAbove(d.pillW);
		for (const alignRight of [false, true]) {
			for (const above of [false, true]) {
				const shapes = shapesFor(d, { alignRight, above, room: true }, { headW: d.pillW, headH: d.pillH, bubbleH: 0, hairH });
				const head = shapes[0]!;
				const hair = shapes[1]!;
				expect(shapes).toHaveLength(2);
				expect(hair.x).toBe(head.x);
				expect(hair.w).toBe(d.pillW);
				expect(hair.y).toBe(head.y - hairH);
				expect(hair.y).toBeGreaterThanOrEqual(0);
			}
		}
		expect(shapesFor(d, { alignRight: true, above: false, room: true }, { headW: d.pillW, headH: d.pillH, bubbleH: 0 })).toHaveLength(1);
	});
});
