// The loop guard (tools/run-guard.ts): step budget, repeats with the same result, repeated failures.
import { expect, test } from "bun:test";
import type { AnyTool } from "../src/tools/index.ts";
import { BUDGET_NOTE, DEFAULT_LIMITS, limitsFrom, normalize, REPEAT_NUDGE, REPEAT_STOP, RunGuard, type RunLimits, SENSITIVITY } from "../src/tools/run-guard.ts";

function fakeTool(name: string, answer: (params: Record<string, unknown>) => string): AnyTool & { runs: number } {
	const tool = {
		name,
		label: name,
		description: name,
		parameters: {},
		runs: 0,
		async execute(_id: string, params: Record<string, unknown>) {
			tool.runs++;
			const out = answer(params);
			if (out.startsWith("ERR ")) throw new Error(out.slice(4));
			return { content: [{ type: "text", text: out }], details: undefined };
		},
	};
	return tool as unknown as AnyTool & { runs: number };
}

async function run(tool: AnyTool, params: Record<string, unknown> = {}): Promise<string> {
	const result = await tool.execute("c1", params, undefined, undefined, undefined as never);
	return (result.content as { type: string; text?: string }[]).map((c) => c.text ?? "").join("\n");
}

function guard(limits: Partial<RunLimits> = {}, reply = { id: "p1" as string | undefined }) {
	const all: RunLimits = { maxSteps: 80, nudgeAt: 3, stopAt: 5, ...limits };
	return { guard: new RunGuard(() => reply.id, () => all), reply };
}

test("the same call with the same result is nudged, then refused", async () => {
	const { guard: g } = guard();
	const raw = fakeTool("desktop_observe", () => 'button "Next" @s8f3k2p9:e5');
	const tool = g.wrap(raw);
	expect(await run(tool)).not.toContain(REPEAT_NUDGE(1));
	expect(await run(tool)).not.toContain("exact call");
	expect((await run(tool)).startsWith(REPEAT_NUDGE(3))).toBe(true);
	expect((await run(tool)).startsWith(REPEAT_NUDGE(4))).toBe(true);
	await expect(run(tool)).rejects.toThrow(REPEAT_STOP(5));
	expect(raw.runs).toBe(4);
});

test("a fresh snapshot id doesn't make the same screen look new", async () => {
	let n = 0;
	const { guard: g } = guard();
	const tool = g.wrap(fakeTool("desktop_observe", () => `Snapshot of window w-1, snapshot s${100000 + n++}, 1 refs.\nbutton "Next" @s${100000 + n}:e5`));
	await run(tool);
	await run(tool);
	expect((await run(tool)).startsWith(REPEAT_NUDGE(3))).toBe(true);
	expect(normalize("@sabc123:e5 and @s9:e12")).toBe("@ref and @ref");
});

test("different results or different arguments are not repeats", async () => {
	let n = 0;
	const { guard: g } = guard();
	const tool = g.wrap(fakeTool("desktop_observe", () => `page ${n++}`));
	for (let i = 0; i < 8; i++) expect(await run(tool)).not.toContain("exact call");
	// Different arguments are a different call.
	const other = g.wrap(fakeTool("desktop_act", () => "done."));
	for (let i = 0; i < 2; i++) await run(other, { ref: `@s1:e${i}`, action: "click" });
	expect(await run(other, { ref: "@s1:e9", action: "click" })).not.toContain("exact call");
});

test("the same failure again and again is nudged, then refused", async () => {
	const { guard: g } = guard({ nudgeAt: 2, stopAt: 3 });
	const raw = fakeTool("desktop_act", () => "ERR STALE_REF: observe again");
	const tool = g.wrap(raw);
	await expect(run(tool, { ref: "@s1:e2", action: "click" })).rejects.toThrow(/^STALE_REF: observe again$/);
	await expect(run(tool, { ref: "@s1:e2", action: "click" })).rejects.toThrow(REPEAT_NUDGE(2));
	await expect(run(tool, { ref: "@s1:e2", action: "click" })).rejects.toThrow(REPEAT_STOP(3));
	expect(raw.runs).toBe(2);
});

test("the step budget ends a reply's tool calls; the next reply starts again", async () => {
	const { guard: g, reply } = guard({ maxSteps: 3 });
	let n = 0;
	const tool = g.wrap(fakeTool("read", () => `line ${n++}`));
	for (let i = 0; i < 3; i++) await run(tool);
	await expect(run(tool)).rejects.toThrow(BUDGET_NOTE(3));
	reply.id = "p2";
	expect(await run(tool)).toContain("line");
});

test("outside a reply (one-off actions) nothing is counted; 0 turns a limit off", async () => {
	const off = guard({}, { id: undefined });
	const tool = off.guard.wrap(fakeTool("read", () => "same"));
	for (let i = 0; i < 8; i++) expect(await run(tool)).toBe("same");

	const { guard: g } = guard({ maxSteps: 0, nudgeAt: 0, stopAt: 0 });
	const free = g.wrap(fakeTool("read", () => "same"));
	for (let i = 0; i < 100; i++) expect(await run(free)).toBe("same");
});

test("an aborted call is passed through as it is", async () => {
	const { guard: g } = guard({ nudgeAt: 1 });
	const controller = new AbortController();
	controller.abort();
	const tool = g.wrap(fakeTool("read", () => "ERR Stopped."));
	const result = tool.execute("c1", {}, controller.signal, undefined, undefined as never);
	await expect(result).rejects.toThrow(/^Stopped\.$/);
});

function imageTool(name: string, next: () => string): AnyTool & { runs: number } {
	const tool = {
		name,
		label: name,
		description: name,
		parameters: {},
		runs: 0,
		async execute() {
			tool.runs++;
			return {
				content: [
					{ type: "text", text: "App: chrome.exe\n(A Chromium-based app: its text wasn't read.)" },
					{ type: "image", data: next(), mimeType: "image/png" },
				],
				details: undefined,
			};
		},
	};
	return tool as unknown as AnyTool & { runs: number };
}

test("look_at_screen on a changing screen is progress: images count by their data", async () => {
	const { guard: g } = guard();
	let n = 0;
	const changing = g.wrap(imageTool("look_at_screen", () => `pixels-${n++}`));
	for (let i = 0; i < 10; i++) expect(await run(changing)).not.toContain("exact call");

	// The very same screenshot again and again is a repeat.
	const { guard: g2 } = guard();
	const frozen = g2.wrap(imageTool("look_at_screen", () => "same-pixels"));
	await run(frozen);
	await run(frozen);
	expect((await run(frozen)).startsWith(REPEAT_NUDGE(3))).toBe(true);
});

test("polling with the same arguments while the page changes never hits the stop", async () => {
	const { guard: g } = guard();
	let loaded = 0;
	// desktop_wait with the same text, returning a fresh outline that grows as the page loads.
	const wait = g.wrap(fakeTool("desktop_wait", () => `outline with ${loaded++} items`));
	for (let i = 0; i < 12; i++) expect(await run(wait, { text: "Results", ms: 2000 })).not.toContain("exact call");
});

test("a plain pause between looks at a loading page isn't a repeat; with nothing changing it is", async () => {
	const { guard: g } = guard();
	let page = 0;
	const pause = g.wrap(fakeTool("desktop_wait", () => "Waited 2000 ms."));
	const observe = g.wrap(fakeTool("desktop_observe", () => `page, ${page++} rows loaded`));
	for (let i = 0; i < 10; i++) {
		expect(await run(pause, { ms: 2000 })).not.toContain("exact call");
		expect(await run(observe)).not.toContain("exact call");
	}

	// The same loop on a page that never changes: nudged, then stopped.
	const { guard: stuck } = guard();
	const pause2 = stuck.wrap(fakeTool("desktop_wait", () => "Waited 2000 ms."));
	const observe2 = stuck.wrap(fakeTool("desktop_observe", () => "page, 0 rows loaded"));
	const seen: string[] = [];
	await expect(
		(async () => {
			for (let i = 0; i < 10; i++) {
				seen.push(await run(pause2, { ms: 2000 }));
				seen.push(await run(observe2));
			}
		})(),
	).rejects.toThrow(REPEAT_STOP(5));
	expect(seen.some((text) => text.startsWith(REPEAT_NUDGE(3)))).toBe(true);
});

test("Settings › Agent maps onto the limits; odd values fall back to the defaults", () => {
	expect(limitsFrom(undefined)).toEqual(DEFAULT_LIMITS);
	expect(limitsFrom({ maxSteps: 30, loopGuard: "strict" })).toEqual({ maxSteps: 30, ...SENSITIVITY.strict });
	expect(limitsFrom({ maxSteps: 0, loopGuard: "off" })).toEqual({ maxSteps: 0, nudgeAt: 0, stopAt: 0 });
	expect(limitsFrom({ maxSteps: -3, loopGuard: "weird" as never })).toEqual(DEFAULT_LIMITS);
	expect(limitsFrom({ maxSteps: 12.6 }).maxSteps).toBe(13);
});
