// Computer use (desktop_* tools) against a fake agent-desktop CLI (fake-agent-desktop.ts): no
// desktop needed. The real CLI is exercised on Windows CI by desktop-e2e.ts.
import { afterAll, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Request } from "../src/protocol.ts";
import { ShellRequests } from "../src/requests.ts";
import { cliRunner, type DesktopRunner, parseEnvelope } from "../src/tools/desktop/cli.ts";
import { actionArgs, COVERED_NOTE, desktopTools, Interference, INTERFERENCE_NOTE, RISKY_LABEL, TOUCHED_NOTE } from "../src/tools/desktop/index.ts";
import { outline, renderError } from "../src/tools/desktop/render.ts";
import { type AnyTool, agentTools } from "../src/tools/index.ts";
import { DECLINED, policyFrom } from "../src/tools/permission.ts";
import { DEFAULT_LIMITS, REPEAT_NUDGE, REPEAT_STOP } from "../src/tools/run-guard.ts";
import { removeTempDirs, tempDir } from "./harness.ts";

afterAll(removeTempDirs);

const FAKE = join(import.meta.dir, "fake-agent-desktop.ts");
const WINKU_PID = 4242;

interface Rig {
	dir: string;
	run: DesktopRunner;
	sent: Request[];
	requests: ShellRequests;
	tools: Map<string, AnyTool>;
	calls: () => { args: string[]; stdin?: string }[];
	/** Answer screen_target with this (or an error when undefined). */
	target: { windowId: string; app?: string; windowTitle?: string; chromium: boolean; pid?: number } | undefined;
	interference: Interference;
	/** The running reply's id. */
	reply: string;
	/** Answers to screen_target with a windowId (the shell describing that window); others are errors. */
	described: Record<string, { windowId: string; chromium: boolean; minimized?: boolean; offscreen?: boolean; coveredPercent?: number }>;
	askBeforeRunning: boolean;
	askBeforeRisky: boolean;
	lookAfterActions: boolean;
	/** allowKeys the user chose "Always allow" for. */
	alwaysAllowed: string[];
	decisions: string[];
	permissionAsks: Record<string, unknown>[];
}

function rig(): Rig {
	const dir = tempDir("winku-desktop-");
	const r = {
		dir,
		run: cliRunner(process.execPath, dir, ["run", FAKE]),
		sent: [] as Request[],
		target: { windowId: "w-1001", app: "notepad.exe", windowTitle: "Untitled - Notepad", chromium: false },
		interference: new Interference(),
		reply: "p1",
		described: {},
		askBeforeRunning: false,
		askBeforeRisky: false,
		lookAfterActions: true,
		alwaysAllowed: [] as string[],
		decisions: [] as string[],
		permissionAsks: [] as Record<string, unknown>[],
		calls: () =>
			readFileSync(join(dir, "calls.jsonl"), "utf8")
				.trim()
				.split("\n")
				.map((l) => JSON.parse(l)),
	} as Rig;
	r.requests = new ShellRequests((request) => {
		r.sent.push(request);
		queueMicrotask(() => {
			const named = (request.params as { windowId?: string }).windowId;
			if (request.method === "screen_target" && named) {
				const described = r.described[named];
				r.requests.handle(
					described
						? { type: "response", id: request.id, ok: true, data: described }
						: { type: "response", id: request.id, ok: false, error: `no window ${named}` },
				);
			} else if (request.method === "screen_target")
				r.requests.handle(
					r.target
						? { type: "response", id: request.id, ok: true, data: r.target }
						: { type: "response", id: request.id, ok: false, error: "no window" },
				);
			if (request.method === "screen_capture")
				r.requests.handle({
					type: "response",
					id: request.id,
					ok: true,
					data: {
						app: r.target?.app,
						windowTitle: r.target?.windowTitle,
						windowId: r.target?.windowId,
						chromium: r.target?.chromium,
						pid: r.target?.pid,
						text: "uia text",
					},
				});
			if (request.method === "permission") {
				r.permissionAsks.push(request.params as unknown as Record<string, unknown>);
				r.requests.handle({ type: "response", id: request.id, ok: true, data: { decision: r.decisions.shift() ?? "deny" } });
			}
		});
	});
	const list = agentTools({
		home: dir,
		dataDir: () => dir,
		shells: { powershell: false, bash: undefined },
		ripgrep: false,
		policy: () => policyFrom(r.askBeforeRunning, [...r.alwaysAllowed], r.askBeforeRisky),
		requests: r.requests,
		replyId: () => r.reply,
		threadVisuals: () => [],
		scheduledRun: () => undefined,
		spoken: () => false,
		supportsImages: () => false,
		searchKey: () => undefined,
		desktop: { run: (a, o) => r.run(a, o), ownPids: [WINKU_PID], interference: r.interference, lookAfterActions: () => r.lookAfterActions },
	});
	r.tools = new Map(list.map((t) => [t.name, t]));
	return r;
}

async function call(r: Rig, name: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
	const tool = r.tools.get(name);
	if (!tool) throw new Error(`no tool ${name}`);
	const result = await tool.execute("call-1", params, signal, undefined, undefined as never);
	return (result.content as { type: string; text?: string }[]).map((c) => c.text ?? "").join("\n");
}

const T = 30_000;

test("the runner parses one envelope and reports garbage as INTERNAL", async () => {
	expect(parseEnvelope('{"ok":true,"data":{"a":1}}\n', 0)).toEqual({ ok: true, data: { a: 1 } });
	expect(parseEnvelope("", 1, "boom\n").error).toMatchObject({ code: "INTERNAL", message: "agent-desktop gave no result (boom)" });
	const r = rig();
	const { envelope, ms } = await r.run(["garbage"]);
	expect(envelope.ok).toBe(false);
	expect(envelope.error?.code).toBe("INTERNAL");
	expect(ms).toBeGreaterThan(0);
}, T);

test("the runner kills the process on abort and on timeout", async () => {
	const r = rig();
	const controller = new AbortController();
	const started = performance.now();
	const pending = r.run(["slow"], { signal: controller.signal });
	setTimeout(() => controller.abort(), 300);
	await expect(pending).rejects.toThrow("Stopped");
	expect(performance.now() - started).toBeLessThan(5_000);
	const timed = await r.run(["slow"], { timeoutMs: 500 });
	expect(timed.envelope.error?.code).toBe("TIMEOUT");
}, T);

test("desktop tools are offered only with agent-desktop, and the acting ones are gated", () => {
	const r = rig();
	expect([...r.tools.keys()].filter((n) => n.startsWith("desktop_"))).toEqual([
		"desktop_observe",
		"desktop_act",
		"desktop_press",
		"desktop_windows",
		"desktop_window",
		"desktop_wait",
	]);
	const without = agentTools({
		home: r.dir,
		dataDir: () => r.dir,
		shells: { powershell: false, bash: undefined },
		ripgrep: false,
		policy: () => policyFrom(false, []),
		requests: r.requests,
		replyId: () => undefined,
		threadVisuals: () => [],
		scheduledRun: () => undefined,
		spoken: () => false,
		supportsImages: () => false,
		searchKey: () => undefined,
	});
	expect(without.some((t) => t.name.startsWith("desktop_"))).toBe(false);
});

test("observe → set_value → the fresh outline shows the text; text goes through stdin", async () => {
	const r = rig();
	const seen = await call(r, "desktop_observe", {});
	expect(r.sent.some((q) => q.method === "screen_target")).toBe(true);
	expect(seen).toContain('textfield "Text editor" @s1:e2');
	expect(seen).toContain("window w-1001");
	// Interactive, compact, and scoped to the target window, never the foreground.
	expect(r.calls()[0]?.args).toEqual(["snapshot", "-i", "--compact", "--timeout-ms", "4000", "--window-id", "w-1001"]);

	const done = await call(r, "desktop_act", { ref: "@s1:e2", action: "set_value", text: "hello from winku" });
	expect(done).toContain('Set textfield "Text editor": done.');
	expect(done).toContain("It landed and the result was checked.");
	expect(done).toContain('value="hello from winku"');
	const setValue = r.calls().find((c) => c.args[0] === "set-value");
	expect(setValue?.args).toEqual(["set-value", "--stdin", "--", "@s1:e2"]);
	expect(setValue?.stdin).toBe("hello from winku");
	expect(JSON.stringify(setValue?.args)).not.toContain("hello");
}, T);

test("type, double-click, right-click and focus use real input; the rest stay headless", () => {
	expect(actionArgs("type", "@s1:e2", { text: "-x" })).toEqual({ args: ["type", "--headed", "--stdin", "--", "@s1:e2"], stdin: "-x" });
	expect(actionArgs("click", "@s1:e3", {}).args).toEqual(["click", "--", "@s1:e3"]);
	expect(actionArgs("double_click", "@s1:e3", {}).args).toEqual(["double-click", "--headed", "--", "@s1:e3"]);
	expect(actionArgs("right_click", "@s1:e3", {}).args).toEqual(["right-click", "--headed", "--", "@s1:e3"]);
	expect(actionArgs("select", "@s1:e3", { text: "-5" }).args).toEqual(["select", "--", "@s1:e3", "-5"]);
	expect(actionArgs("scroll", "@s1:e3", { direction: "up", amount: 500 }).args).toEqual([
		"scroll",
		"--direction",
		"up",
		"--amount",
		"50",
		"--",
		"@s1:e3",
	]);
});

test("refs from elsewhere are refused before anything runs; stale refs get advice", async () => {
	const r = rig();
	await expect(call(r, "desktop_act", { ref: "@s9:e1", action: "click" })).rejects.toThrow("isn't from a snapshot taken in this conversation");
	await expect(call(r, "desktop_act", { ref: "e1", action: "click" })).rejects.toThrow("isn't a ref");
	await call(r, "desktop_observe", {});
	await call(r, "desktop_observe", {});
	await call(r, "desktop_observe", {});
	// s1 is now two snapshots old in the fake: STALE_REF.
	const stale = call(r, "desktop_act", { ref: "@s1:e3", action: "click" });
	await expect(stale).rejects.toThrow("STALE_REF");
	await expect(stale).rejects.toThrow("Observe again and use the new ref.");
	await expect(stale).rejects.toThrow("retrying is safe");
	// Something that may have landed: don't retry.
	await expect(call(r, "desktop_act", { ref: "@s3:e99", action: "click", observe: false })).rejects.toThrow("Do not repeat it blindly");
}, T);

test("Winku's own windows are never listed, observed or acted on", async () => {
	const r = rig();
	const list = await call(r, "desktop_windows", {});
	expect(list).toContain("w-1001 notepad");
	expect(list).toContain("[the user was here]");
	expect(list).not.toContain("w-2002");
	expect(list).not.toContain("w-3003");
	await expect(call(r, "desktop_observe", { window: "w-2002" })).rejects.toThrow("no window w-2002 that Winku may use");
	await expect(call(r, "desktop_press", { keys: "ctrl+s", window: "w-3003" })).rejects.toThrow("Winku may use");
	await expect(call(r, "desktop_window", { action: "launch", app: "winku.exe" })).rejects.toThrow("Winku itself");
	expect(r.calls().some((c) => c.args.includes("w-2002") || c.args.includes("w-3003"))).toBe(false);
	// No target window (the shell found none, or only Winku): nothing runs.
	r.target = undefined;
	r.reply = "p2";
	await expect(call(r, "desktop_observe", {})).rejects.toThrow("Couldn't tell which window");
}, T);

test("a window too big for one look comes back as a skeleton with drill targets", async () => {
	const r = rig();
	await call(r, "desktop_observe", {});
	const state = JSON.parse(readFileSync(join(r.dir, "fake.json"), "utf8"));
	writeState(r, { ...state, extraButtons: 400 });
	const seen = await call(r, "desktop_observe", {});
	expect(seen.length).toBeLessThan(7_000);
	expect(seen).toContain('group "Lots" @s3:e4 (400 more inside)');
	expect(seen).toContain("shallow map");
	expect(r.calls().at(-1)?.args).toContain("--skeleton");
	const drill = await call(r, "desktop_observe", { root: "@s3:e4" });
	expect(drill).toContain("Drill-in of");
	expect(drill).toContain("more lines were cut");
}, T);

function writeState(r: Rig, state: unknown) {
	Bun.write(join(r.dir, "fake.json"), JSON.stringify(state));
}

test("press and window actions target the window by id", async () => {
	const r = rig();
	await call(r, "desktop_press", { keys: "Ctrl+S" });
	expect(r.calls().at(-1)?.args).toEqual(["press", "--headed", "--window-id", "w-1001", "--", "ctrl+s"]);
	const launched = await call(r, "desktop_window", { action: "launch", app: "notepad" });
	expect(launched).toContain("window w-5005");
	await call(r, "desktop_window", { action: "focus", window: "w-5005" });
	expect(r.calls().at(-1)?.args).toEqual(["focus-window", "--headed", "--window-id", "w-5005"]);
}, T);

test("Ask before running gates acting tools with a readable summary; observing is never gated", async () => {
	const r = rig();
	r.askBeforeRunning = true;
	await call(r, "desktop_observe", {});
	await call(r, "desktop_windows", {});
	expect(r.permissionAsks).toHaveLength(0);
	await expect(call(r, "desktop_act", { ref: "@s1:e2", action: "set_value", text: "hi" })).rejects.toThrow(DECLINED);
	expect(r.permissionAsks[0]).toMatchObject({
		tool: "desktop_act",
		summary: 'Set textfield "Text editor" to "hi" in notepad.exe "Untitled - Notepad"',
		allowKey: "desktop:notepad",
	});
	expect(r.calls().some((c) => c.args[0] === "set-value")).toBe(false);
	r.decisions.push("allow_once");
	await call(r, "desktop_press", { keys: "return", window: "w-1001" });
	expect(r.permissionAsks[1]).toMatchObject({ tool: "desktop_press", summary: 'Press return in notepad.exe "Untitled - Notepad"', allowKey: "desktop:notepad" });
}, T);

test("Esc stops a running action and a pause", async () => {
	const r = rig();
	const controller = new AbortController();
	const pause = call(r, "desktop_wait", { ms: 20_000 }, controller.signal);
	setTimeout(() => controller.abort(), 100);
	await expect(pause).rejects.toThrow("Stopped.");
}, T);

test("with a pid (Linux), the shell's window is found among agent-desktop's by process and title", async () => {
	const r = rig();
	r.target = { windowId: "w-90001", app: "gedit", windowTitle: "Untitled - Notepad", chromium: false, pid: 77 };
	const seen = await call(r, "desktop_observe", {});
	expect(seen).toContain("window w-1001");
	expect(r.calls().map((c) => c.args[0])).toEqual(["list-windows", "snapshot"]);
	expect(r.calls()[1]?.args).toContain("w-1001");
	// The shell's id now names the same window, and isn't looked up again.
	await call(r, "desktop_press", { keys: "ctrl+s", window: "w-90001" });
	expect(r.calls().at(-1)?.args).toEqual(["press", "--headed", "--window-id", "w-1001", "--", "ctrl+s"]);
	expect(r.calls().filter((c) => c.args[0] === "list-windows").length).toBe(1);

	r.target = { windowId: "w-90002", app: "gedit", windowTitle: "Other", chromium: false, pid: 999 };
	r.reply = "p2";
	await expect(call(r, "desktop_observe", {})).rejects.toThrow("isn't visible to accessibility tools");

	// look_at_screen leaves out the shell's id, which desktop_* tools don't take.
	r.target = { windowId: "w-90001", app: "gedit", windowTitle: "Untitled - Notepad", chromium: false, pid: 77 };
	const look = await call(r, "look_at_screen", {});
	expect(look).not.toContain("Window id:");
	expect(look).toContain('textfield "Text editor"');
}, T);

test("look_at_screen adds the controls, except in Chromium windows", async () => {
	const r = rig();
	const plain = await call(r, "look_at_screen", {});
	expect(plain).toContain("Window id: w-1001");
	expect(plain).toContain('Controls (refs for desktop_act):\nSnapshot of window w-1001');
	expect(plain).toContain("@s1:e2");
	const before = r.calls().length;
	r.target = { windowId: "w-1001", app: "chrome.exe", windowTitle: "Inbox", chromium: true };
	const chrome = await call(r, "look_at_screen", {});
	expect(r.calls().length).toBe(before);
	expect(chrome).toContain("Use desktop_observe if you need to operate this app");
}, T);

test("outline: one line per node, quiet states dropped, capped", () => {
	const tree = {
		role: "window",
		name: "W",
		children: [
			{ role: "group", children: [{ role: "button", name: "OK", ref_id: "@s1:e1", states: ["enabled", "focused"] }] },
			{ role: "text" },
		],
	};
	const out = outline(tree, 1000);
	expect(out.text).toBe('window "W"\n  group\n    button "OK" @s1:e1 [focused]');
	expect(out.labels.get("@s1:e1")).toBe('button "OK"');
	expect(outline(tree, 12).cut).toBe(2);
	expect(renderError("Click", { ok: false, error: { code: "PERM_DENIED", message: "no" } })).toContain(
		process.platform === "win32" ? "administrator" : process.platform === "darwin" ? "Accessibility" : "another user",
	);
});

test("the user working in another window doesn't hold the agent up (the moved-window slowdown)", async () => {
	// The reported loop: the user drags the browser aside and goes on working elsewhere, so a key or
	// click lands in another window during every model turn. Before, each one refused the next action
	// until another observe, which the user's next input undid again.
	const r = rig();
	await call(r, "desktop_observe", {});
	for (let turn = 0; turn < 3; turn++) {
		r.interference.mark("w-9999");
		const done = await call(r, "desktop_act", { ref: "@s1:e2", action: "set_value", text: `step ${turn}`, observe: false });
		expect(done).toContain("done.");
		expect(done).not.toContain(INTERFERENCE_NOTE);
		r.interference.mark("w-9999");
		expect(await call(r, "desktop_press", { keys: "return" })).not.toContain(INTERFERENCE_NOTE);
	}
	expect(r.calls().filter((c) => c.args[0] === "snapshot").length).toBe(1);
}, T);

test("a key or click in the agent's window holds back physical input there until it looks again", async () => {
	const r = rig();
	const seen = await call(r, "desktop_observe", {});
	expect(seen).not.toContain(INTERFERENCE_NOTE);

	r.interference.mark("w-1001");
	expect(await call(r, "desktop_windows", {})).not.toContain(INTERFERENCE_NOTE);
	// Physical input is refused and sends nothing to the desktop.
	const before = r.calls().length;
	for (const [name, params] of [
		["desktop_act", { ref: "@s1:e2", action: "type", text: "x" }],
		["desktop_act", { ref: "@s1:e2", action: "double_click" }],
		["desktop_press", { keys: "return" }],
		["desktop_window", { action: "focus" }],
	] as const) await expect(call(r, name, params)).rejects.toThrow(INTERFERENCE_NOTE);
	expect(r.calls().length).toBe(before);

	// A headless ref action still runs: agent-desktop checks the ref live. Its fresh outline is a new look.
	const set = await call(r, "desktop_act", { ref: "@s1:e2", action: "set_value", text: "ok" });
	expect(set.startsWith(TOUCHED_NOTE)).toBe(true);
	expect(set).toContain("done.");
	expect(r.interference.interfered).toBe(false);
	expect(await call(r, "desktop_press", { keys: "return" })).not.toContain(INTERFERENCE_NOTE);

	// Without a fresh outline the note says to look again; observing clears it.
	r.interference.mark("w-1001");
	const blind = await call(r, "desktop_act", { ref: "@s2:e2", action: "set_value", text: "again", observe: false });
	expect(blind.startsWith(INTERFERENCE_NOTE)).toBe(true);
	await call(r, "desktop_observe", {});
	expect(r.interference.interfered).toBe(false);
	expect(await call(r, "desktop_act", { ref: "@s3:e2", action: "type", text: "!" })).toContain("done.");
}, T);

test("input whose window is unknown holds back physical input everywhere until a look", async () => {
	const r = rig();
	await call(r, "desktop_observe", {});
	r.interference.mark();
	await expect(call(r, "desktop_press", { keys: "return" })).rejects.toThrow(INTERFERENCE_NOTE);
	await call(r, "desktop_observe", {});
	expect(await call(r, "desktop_press", { keys: "return" })).toContain("Press return");
}, T);

test("the target is looked up once per reply and kept, even if the user moves to another window", async () => {
	const r = rig();
	const targets = () => r.sent.filter((q) => q.method === "screen_target" && !(q.params as { windowId?: string }).windowId).length;
	await call(r, "desktop_observe", {});
	expect(targets()).toBe(1);
	// The user moves on: the shell would now name another window. This reply keeps the first one.
	r.target = { windowId: "w-7777", app: "code.exe", windowTitle: "main.rs", chromium: true };
	await call(r, "desktop_observe", {});
	expect(await call(r, "desktop_press", { keys: "return" })).toContain("Untitled - Notepad");
	expect(targets()).toBe(1);
	// The next reply asks again.
	r.reply = "p2";
	await expect(call(r, "desktop_observe", {})).rejects.toThrow();
	expect(targets()).toBe(2);
}, T);

test("a window found by listing learns from the shell whether it is Chromium", async () => {
	const r = rig();
	r.described["w-1001"] = { windowId: "w-1001", chromium: true };
	await call(r, "desktop_observe", { window: "w-1001" });
	await call(r, "desktop_observe", { window: "w-1001" });
	const snapshots = r.calls().filter((c) => c.args[0] === "snapshot");
	expect(snapshots.every((c) => c.args.includes("15000"))).toBe(true);

	// A window the shell can't describe gets the normal budget, and isn't asked about again.
	const other = rig();
	await call(other, "desktop_observe", { window: "w-1001" });
	await call(other, "desktop_observe", { window: "w-1001" });
	expect(other.calls().find((c) => c.args[0] === "snapshot")?.args).toContain("4000");
	const asked = other.sent.filter((q) => q.method === "screen_target" && (q.params as { windowId?: string }).windowId === "w-1001");
	expect(asked.length).toBe(1);
}, T);

test("a minimized window is reported at once, without a snapshot", async () => {
	const r = rig();
	r.described["w-1001"] = { windowId: "w-1001", chromium: false, minimized: true };
	await expect(call(r, "desktop_observe", {})).rejects.toThrow("is minimized");
	// Nothing reached agent-desktop (it hasn't even started its call log).
	expect(existsSync(join(r.dir, "calls.jsonl"))).toBe(false);
	r.described["w-1001"] = { windowId: "w-1001", chromium: false, minimized: false };
	expect(await call(r, "desktop_observe", {})).toContain('textfield "Text editor"');
}, T);

test("a covered or off-screen Chromium window says its outline may be stale", async () => {
	const r = rig();
	r.target = { windowId: "w-1001", app: "chrome.exe", windowTitle: "Inbox", chromium: true };
	r.described["w-1001"] = { windowId: "w-1001", chromium: true, coveredPercent: 100 };
	expect((await call(r, "desktop_observe", {})).startsWith(COVERED_NOTE)).toBe(true);
	r.described["w-1001"] = { windowId: "w-1001", chromium: true, coveredPercent: 40 };
	expect(await call(r, "desktop_observe", {})).not.toContain(COVERED_NOTE);
	r.described["w-1001"] = { windowId: "w-1001", chromium: true, offscreen: true };
	expect((await call(r, "desktop_observe", {})).startsWith(COVERED_NOTE)).toBe(true);
	// Other apps keep painting when covered: no note.
	const plain = rig();
	plain.described["w-1001"] = { windowId: "w-1001", chromium: false, coveredPercent: 100 };
	expect(await call(plain, "desktop_observe", {})).not.toContain(COVERED_NOTE);
}, T);

test("the outline after an action is never a second, shallow snapshot", async () => {
	const r = rig();
	await call(r, "desktop_observe", {});
	const state = JSON.parse(readFileSync(join(r.dir, "fake.json"), "utf8"));
	writeState(r, { ...state, extraButtons: 400 });
	const before = r.calls().length;
	const done = await call(r, "desktop_act", { ref: "@s1:e2", action: "set_value", text: "x" });
	expect(done).toContain("more lines were cut");
	const after = r.calls().slice(before);
	expect(after.filter((c) => c.args[0] === "snapshot").length).toBe(1);
	expect(after.some((c) => c.args.includes("--skeleton"))).toBe(false);
}, T);

test("a screen that never changes: the loop guard nudges, then stops the repeats", async () => {
	const r = rig();
	for (let i = 0; i < 2; i++) expect(await call(r, "desktop_observe", {})).not.toContain("exact call");
	expect((await call(r, "desktop_observe", {})).startsWith(REPEAT_NUDGE(3))).toBe(true);
	await call(r, "desktop_observe", {});
	const snapshots = r.calls().filter((c) => c.args[0] === "snapshot").length;
	await expect(call(r, "desktop_observe", {})).rejects.toThrow(REPEAT_STOP(DEFAULT_LIMITS.stopAt));
	expect(r.calls().filter((c) => c.args[0] === "snapshot").length).toBe(snapshots);
	// The next reply starts afresh.
	r.reply = "p2";
	expect(await call(r, "desktop_observe", {})).not.toContain("exact call");
}, T);

test("Ask before risky actions: clicking Send asks even with Ask before running off and the app always allowed", async () => {
	const r = rig();
	r.askBeforeRisky = true;
	r.alwaysAllowed = ["desktop:notepad"];
	await call(r, "desktop_observe", {});
	const state = JSON.parse(readFileSync(join(r.dir, "fake.json"), "utf8"));
	writeState(r, { ...state, sendButton: true });
	const seen = await call(r, "desktop_observe", {});
	expect(seen).toContain('button "Send" @s2:e5');
	// Ordinary actions don't ask.
	await call(r, "desktop_act", { ref: "@s2:e2", action: "set_value", text: "hi", observe: false });
	await call(r, "desktop_act", { ref: "@s2:e3", action: "click", observe: false });
	expect(r.permissionAsks).toHaveLength(0);
	// Send does, and "always allow" for the app doesn't cover it.
	await expect(call(r, "desktop_act", { ref: "@s2:e5", action: "click" })).rejects.toThrow(DECLINED);
	expect(r.permissionAsks[0]).toMatchObject({ tool: "desktop_act", summary: 'Click button "Send" in notepad.exe "Untitled - Notepad"' });
	r.decisions.push("allow_once");
	expect(await call(r, "desktop_act", { ref: "@s2:e5", action: "click", observe: false })).toContain("Click button");
	// Off: no question.
	r.askBeforeRisky = false;
	await call(r, "desktop_act", { ref: "@s2:e5", action: "click", observe: false });
	expect(r.permissionAsks).toHaveLength(2);
}, T);

test("risky labels: send, delete, pay, submit…, not words that merely contain them", () => {
	for (const label of ['button "Send"', 'button "Delete draft"', 'button "Place order"', 'button "Pay now"', 'link "Check out"', 'button "Submit"'])
		expect(RISKY_LABEL.test(label)).toBe(true);
	for (const label of ['textfield "Sender"', 'button "Save"', 'link "Payment details"', 'button "Settings"', 'tab "Posts"'])
		expect(RISKY_LABEL.test(label)).toBe(false);
}, T);

test("Look again after actions off: an action returns no outline unless the model asks for one", async () => {
	const r = rig();
	r.lookAfterActions = false;
	await call(r, "desktop_observe", {});
	const quiet = await call(r, "desktop_act", { ref: "@s1:e2", action: "set_value", text: "a" });
	expect(quiet).not.toContain("Now:");
	const asked = await call(r, "desktop_act", { ref: "@s1:e2", action: "set_value", text: "b", observe: true });
	expect(asked).toContain("Now:");
}, T);
