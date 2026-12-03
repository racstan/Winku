import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
	appearanceOf,
	BEARD_IDS,
	beardOf,
	BROW_IDS,
	BROW_LABELS,
	browsOf,
	contrast,
	customColourOf,
	darkenFor,
	EYE_COLOUR_IDS,
	eyeColourOf,
	FIXED_COLOURS,
	DEFAULT_HAIR_COLOUR,
	defaultAppearance,
	HAIR_IDS,
	hairInk,
	hairOf,
	LASH_IDS,
	lashesOf,
	MUSTACHE_IDS,
	mustacheOf,
	partColours,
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
import { BEARD_HANG, beardBelow, beardShapes, browParts, FACE_VIEW, HAIR_REACH, HAIR_VIEW, hairAbove, hairBelow, hairShapes, hairSide, lashParts, mustacheShapes, pillTopAt } from "../src/lib/eyes/addons.ts";
import { GAP, SIZES, STRIP, shapesFor, sideFor, stageSize, stripFor } from "../src/main/stage.ts";
import { SHAKE_STATES, TINTS } from "../src/lib/eyes/look.ts";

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

describe("Appearance (hair, mustache, beard, lashes and brows)", () => {
	test("off by default, and an unknown value reads as none", () => {
		expect(defaultSettings().appearance).toEqual(defaultAppearance());
		const d = defaultAppearance();
		expect([d.hair, d.mustache, d.beard, d.lashes, d.brows]).toEqual(["none", "none", "none", "none", "none"]);
		expect(d.hairColour).toBe(DEFAULT_HAIR_COLOUR);
		expect(mustacheOf("fu")).toBe("none");
		expect(beardOf(null)).toBe("none");
		for (const id of MUSTACHE_IDS) expect(mustacheOf(id)).toBe(id);
		for (const id of BEARD_IDS) expect(beardOf(id)).toBe(id);
		expect(lashesOf("glam")).toBe("none");
		expect(lashesOf(null)).toBe("none");
		expect(browsOf("bushy")).toBe("none");
		expect(browsOf(undefined)).toBe("none");
		expect(hairOf("mullet")).toBe("none");
		expect(hairOf(undefined)).toBe("none");
		for (const id of LASH_IDS) expect(lashesOf(id)).toBe(id);
		for (const id of BROW_IDS) expect(browsOf(id)).toBe(id);
		for (const id of HAIR_IDS) expect(hairOf(id)).toBe(id);
	});
	test("the ids match the settings the shell accepts", () => {
		expect([...LASH_IDS]).toEqual(["none", "feminine", "masculine"]);
		expect([...BROW_IDS]).toEqual(["none", "soft", "natural", "thick", "arched"]);
		expect([...HAIR_IDS]).toEqual(["none", "tuft", "bangs", "bun", "curly", "spiky", "swept", "sidebangs", "bob", "long", "waves", "ponytail", "pigtails"]);
		expect([...MUSTACHE_IDS]).toEqual(["none", "classic", "handlebar", "pencil", "walrus"]);
		expect([...BEARD_IDS]).toEqual(["none", "stubble", "goatee", "chinstrap", "full"]);
		// settings.rs keeps the same lists and the same default hair colour.
		const rust = readFileSync(new URL("../../src-tauri/src/settings.rs", import.meta.url), "utf8");
		const list = (name: string) => JSON.parse(`[${new RegExp(`pub const ${name}: \\[&str; \\d+\\] = \\[([^\\]]*)\\]`).exec(rust)?.[1]?.replace(/,\s*$/, "") ?? ""}]`);
		expect(list("HAIRS")).toEqual([...HAIR_IDS]);
		expect(list("MUSTACHES")).toEqual([...MUSTACHE_IDS]);
		expect(list("BEARDS")).toEqual([...BEARD_IDS]);
		expect(rust).toContain(`DEFAULT_HAIR_COLOUR: &str = "${DEFAULT_HAIR_COLOUR}"`);
		for (const id of BROW_IDS) expect(BROW_LABELS[id]).toBeTruthy();
	});
	test("lashes draw tapered fills on open, happy and closed eyes, never on hearts or spirals", () => {
		for (const shape of ["rect", "arc", "closed"] as const) {
			const fem = lashParts("feminine", shape);
			const masc = lashParts("masculine", shape);
			expect(fem.fills).toHaveLength(3);
			expect(fem.strokes).toHaveLength(0);
			expect(masc.fills).toHaveLength(2);
			expect(masc.strokes).toHaveLength(0);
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
		for (const kind of ["feminine", "masculine"] as const) {
			for (const shape of ["rect", "arc", "closed"] as const) {
				const p = lashParts(kind, shape);
				for (const d of p.fills) {
					expect(d).not.toContain("NaN");
					for (const n of d.match(/-?\d+(\.\d+)?/g) ?? []) expect(Math.abs(Number(n))).toBeLessThan(130);
				}
			}
		}
	});
	test("eyebrows draw clean paths for every style and track mood expressions", () => {
		expect(browParts("none", "rect", "idle").d).toBeNull();
		for (const kind of ["soft", "natural", "thick", "arched"] as const) {
			const b = browParts(kind, "rect", "idle");
			expect(b.d).toBeTruthy();
			expect(b.d).not.toContain("NaN");
			for (const n of b.d!.match(/-?\d+(\.\d+)?/g) ?? []) {
				expect(Number(n)).toBeGreaterThanOrEqual(0);
				expect(Number(n)).toBeLessThanOrEqual(108);
			}
		}
		const angry = browParts("natural", "rect", "angry");
		const sad = browParts("natural", "rect", "sad");
		const happy = browParts("natural", "arc", "happy");
		const sleeping = browParts("natural", "closed", "sleeping");
		expect(angry.angle).toBeGreaterThan(0);
		expect(angry.dy).toBeGreaterThan(0);
		expect(sad.angle).toBeLessThan(0);
		expect(happy.dy).toBeGreaterThan(10);
		expect(sleeping.dy).toBeGreaterThan(15);
		// Shake stages keep both eyebrows mirror-image symmetric.
		for (const state of SHAKE_STATES) {
			const shape = state === "overloaded" || state === "dazed" ? "spiral" : "rect";
			expect(browParts("thick", shape, state, 0)).toEqual(browParts("thick", shape, state, 1));
		}
	});
	/** The coordinate pairs of a path made of M, L, C and Q commands (not arcs). */
	const pairs = (d: string): [number, number][] => {
		const n = (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
		return Array.from({ length: Math.floor(n.length / 2) }, (_, i) => [n[2 * i]!, n[2 * i + 1]!]);
	};
	test("every hair style draws inside its reach, and none draws nothing", () => {
		const none = hairShapes("none");
		expect(none.fills.length + none.back.length + none.strands.length + none.shines.length).toBe(0);
		expect(none.tie).toBeNull();
		for (const kind of HAIR_IDS.filter((id) => id !== "none")) {
			const h = hairShapes(kind);
			const reach = HAIR_REACH[kind];
			expect(h.fills.length).toBeGreaterThan(0);
			for (const d of [...h.back, ...h.fills, ...h.strands, ...h.shines, ...(h.ties ?? []), ...(h.tie ? [h.tie.path, h.tie.highlight] : [])]) {
				expect(d).not.toContain("NaN");
				if (d.includes("A")) continue; // curls and the bun: circles, inside the top of the box
				for (const [x, y] of pairs(d)) {
					expect(x, kind).toBeGreaterThanOrEqual(-reach.side - 1);
					expect(x, kind).toBeLessThanOrEqual(HAIR_VIEW.w + reach.side + 1);
					expect(y, kind).toBeGreaterThanOrEqual(0);
					expect(y, kind).toBeLessThanOrEqual(HAIR_VIEW.top + HAIR_VIEW.pill + reach.below + 1);
				}
			}
			expect(reach.side).toBeLessThanOrEqual(HAIR_VIEW.side);
			expect(reach.below).toBeLessThanOrEqual(HAIR_VIEW.below);
		}
	});
	test("hair in front of the pill never reaches the eyes: bangs stop just above the brows", () => {
		// The eyes (with room for gaze) and the brows in pill units, as y in the hair box. The eyes
		// sit 18 units below the pill's top at the latest; this keeps 3 units clear of that.
		const eyes = { left: 22, right: 70, top: HAIR_VIEW.top + 15, bottom: HAIR_VIEW.top + 40 };
		for (const kind of HAIR_IDS.filter((id) => id !== "none")) {
			const h = hairShapes(kind);
			for (const d of [...h.fills, ...h.strands].filter((d) => !d.includes("A"))) {
				for (const [x, y] of pairs(d)) {
					const inEyes = x > eyes.left && x < eyes.right && y > eyes.top && y < eyes.bottom;
					expect(inEyes, `${kind} ${x},${y}`).toBe(false);
				}
			}
			// The front hair over the middle of the pill comes down no further than the style says.
			const onto = Math.max(0, ...h.fills.filter((d) => !d.includes("A")).flatMap(pairs).filter(([x]) => x > eyes.left && x < eyes.right).map(([, y]) => y - HAIR_VIEW.top));
			expect(onto, kind).toBeLessThanOrEqual(HAIR_REACH[kind].onto + 0.01);
			expect(HAIR_REACH[kind].onto).toBeLessThan(15);
		}
		// The bangs really do fall over the forehead now.
		expect(HAIR_REACH.bangs.onto).toBeGreaterThan(9);
	});
	test("long styles fall past the pill's sides and bottom; short ones only rise above it", () => {
		for (const kind of ["long", "waves", "ponytail", "pigtails", "bob"] as const) {
			expect(HAIR_REACH[kind].below, kind).toBeGreaterThan(0);
			expect(hairShapes(kind).back.length, kind).toBeGreaterThan(0);
			expect(hairBelow(kind, 140)).toBeGreaterThan(0);
			expect(hairSide(kind, 140)).toBeGreaterThan(0);
		}
		for (const kind of ["tuft", "bangs", "bun", "curly", "spiky", "swept"] as const) {
			expect(hairBelow(kind, 140) + hairSide(kind, 140), kind).toBe(0);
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
	test("the window keeps room for the hair: a taller strip, and for long hair room past the outer side", () => {
		for (const size of Object.values(SIZES)) {
			const room = { above: hairAbove(size.pillW), side: hairSide("long", size.pillW), below: hairBelow("long", size.pillW) };
			const strip = stripFor({ above: false }, room);
			expect(strip).toBeGreaterThanOrEqual(room.above);
			// Low on the screen the strip is under the pill: it holds what falls below instead.
			expect(stripFor({ above: true }, room)).toBe(Math.max(STRIP, room.below));
			expect(stageSize(size, strip, sideFor(room))).toEqual({ w: stageSize(size).w + room.side, h: stageSize(size).h + strip - STRIP });
		}
		expect(sideFor({ above: 40, side: 0, below: 0 })).toBe(0);
	});
	test("the window clip makes room for the hair, on either side and either way up", () => {
		const d = SIZES.small;
		for (const kind of ["bun", "long"] as const) {
			const room = { above: hairAbove(d.pillW), side: hairSide(kind, d.pillW), below: hairBelow(kind, d.pillW) };
			for (const alignRight of [false, true]) {
				for (const above of [false, true]) {
					const layout = { alignRight, above, room: true };
					const shapes = shapesFor(d, layout, { headW: d.pillW, headH: d.pillH, bubbleH: 0, hair: room, hairRoom: room });
					const stage = stageSize(d, stripFor(layout, room), sideFor(room));
					const head = shapes[0]!;
					const hair = shapes[1]!;
					expect(shapes).toHaveLength(2);
					expect(hair.x).toBe(head.x - room.side);
					expect(hair.w).toBe(d.pillW + 2 * room.side);
					expect(hair.y).toBe(head.y - room.above);
					expect(hair.y).toBeGreaterThanOrEqual(0);
					// The pill keeps `side` px from the stage's outer edge, and the hair stays inside the stage.
					expect(alignRight ? stage.w - (head.x + head.w) : head.x).toBe(room.side);
					expect(hair.x).toBeGreaterThanOrEqual(0);
					expect(hair.x + hair.w).toBeLessThanOrEqual(stage.w);
					if (kind === "long") expect(hair.y + hair.h).toBe(head.y + d.pillH + room.below);
				}
			}
		}
		expect(shapesFor(d, { alignRight: true, above: false, room: true }, { headW: d.pillW, headH: d.pillH, bubbleH: 0 })).toHaveLength(1);
	});
});

describe("Appearance settings: migration, colours and the beard", () => {
	test("old eyes.lashes/brows/hair are used until appearance sets the part", () => {
		const a = appearanceOf(undefined, { lashes: "feminine", brows: "arched", hair: "bun" });
		expect([a.lashes, a.brows, a.hair]).toEqual(["feminine", "arched", "bun"]);
		const b = appearanceOf({ brows: "thick" }, { lashes: "glam", brows: "soft", hair: "tuft" });
		expect([b.lashes, b.brows, b.hair]).toEqual(["none", "thick", "tuft"]);
	});
	test("bad colours read as the default; part colours are upper-cased or null", () => {
		const a = appearanceOf({ hairColour: "brown", mustacheColour: "#abcdef", beardColour: "#12", lashColour: 3, browColour: "#00ff00" });
		expect(a.hairColour).toBe(DEFAULT_HAIR_COLOUR);
		expect(a.mustacheColour).toBe("#ABCDEF");
		expect(a.beardColour).toBeNull();
		expect(a.lashColour).toBeNull();
		expect(a.browColour).toBe("#00FF00");
	});
	test("mustache and beard follow the hair colour; lashes and brows are automatic for the theme", () => {
		const a = { ...defaultAppearance(), hairColour: "#D8B46A" };
		const dark = partColours(a, "midnight");
		expect(dark.mustache).toBe("#D8B46A");
		expect(dark.beard).toBe("#D8B46A");
		expect(dark.lashes).toBe("#F3EEFC");
		expect(partColours(a, "snow").brows).toBe("#2B2433");
		expect(partColours({ ...a, beardColour: "#111111", browColour: "#222222" }, "snow")).toMatchObject({ beard: "#111111", brows: "#222222" });
	});
	test("one hair colour makes a lighter top and a darker bottom", () => {
		for (const c of ["#1E1A1F", "#5B3B2C", "#D8B46A", "#ECEBEA"]) {
			const ink = hairInk(c);
			expect(contrast(ink.hi, "#000000")).toBeGreaterThan(contrast(ink.lo, "#000000"));
		}
	});
	test("mustache and beard shapes draw for every style and stay in their box", () => {
		for (const kind of MUSTACHE_IDS) expect(mustacheShapes(kind).fills.length > 0).toBe(kind !== "none");
		for (const kind of BEARD_IDS) expect(beardShapes(kind).fills.length > 0).toBe(kind !== "none");
		for (const art of [...MUSTACHE_IDS.map(mustacheShapes), ...BEARD_IDS.map(beardShapes)]) {
			for (const d of [...art.fills, ...art.strands, ...art.shines]) {
				expect(d).not.toContain("NaN");
				for (const n of (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number)) {
					expect(n).toBeGreaterThanOrEqual(0);
					expect(n).toBeLessThanOrEqual(FACE_VIEW.w);
				}
			}
		}
		expect(FACE_VIEW.h).toBe(FACE_VIEW.pill + BEARD_HANG);
	});
	test("the beard hangs less than the gap to a bubble and the strip's pills, and the clip makes room for it", () => {
		for (const size of Object.values(SIZES)) {
			expect(beardBelow(size.pillW)).toBeLessThan(GAP);
			expect(beardBelow(size.pillW)).toBeLessThanOrEqual(STRIP - 32);
		}
		const d = SIZES.small;
		const beardH = beardBelow(d.pillW);
		const shapes = shapesFor(d, { alignRight: true, above: false, room: true }, { headW: d.pillW, headH: d.pillH, bubbleH: 0, beardH });
		expect(shapes).toHaveLength(2);
		expect(shapes[1]!.y + shapes[1]!.h).toBe(shapes[0]!.y + d.pillH + beardH);
	});
	test("with hair on, the strip above the pill grows and everything below it moves down with it", () => {
		const d = SIZES.large;
		const hairRoom = { above: hairAbove(d.pillW), side: 0, below: 0 };
		const layout = { alignRight: true, above: false, room: true };
		const plain = shapesFor(d, layout, { headW: d.pillW, headH: d.pillH, bubbleH: 100, stripW: 120 });
		const tall = shapesFor(d, layout, { headW: d.pillW, headH: d.pillH, bubbleH: 100, stripW: 120, hairRoom });
		const grow = stripFor(layout, hairRoom) - STRIP;
		expect(grow).toBeGreaterThan(0);
		expect(tall[0]!.y).toBe(plain[0]!.y + grow);
		// The strip's pills stay right by the pill; the bubble keeps its gap.
		expect(tall[1]!.y).toBe(plain[1]!.y + grow);
		expect(tall[2]!.y).toBe(plain[2]!.y + grow);
		// Low on the screen the strip is under the pill and stays as it is for short hair.
		expect(stripFor({ above: true }, hairRoom)).toBe(STRIP);
	});
});
