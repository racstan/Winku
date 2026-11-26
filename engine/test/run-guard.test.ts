// The loop guard (tools/run-guard.ts): step budget, repeats with the same result, repeated failures.
import { expect, test } from "bun:test";
import type { AnyTool } from "../src/tools/index.ts";
import { BUDGET_NOTE, normalize, REPEAT_NUDGE, REPEAT_STOP, RunGuard, type RunLimits } from "../src/tools/run-guard.ts";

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
