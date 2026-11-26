// Scenario checks (docs/research/agent-reliability.md, Progressor t5): whole agent runs through the
// real engine process, with the faux model scripting the agent's tool calls, a compiled fake
// agent-desktop (fake-agent-desktop.ts) as the desktop and this file playing the shell. Each run
// must finish, or stop cleanly within its budget, instead of looping.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Request } from "../src/protocol.ts";
import { COVERED_NOTE, INTERFERENCE_NOTE } from "../src/tools/desktop/index.ts";
import { EngineProcess, removeTempDirs, tempDir } from "./harness.ts";

const T = 60_000;
let fakeBin = "";
const running: EngineProcess[] = [];

beforeAll(async () => {
	const dir = tempDir("winku-fake-cli-");
	fakeBin = join(dir, process.platform === "win32" ? "agent-desktop.exe" : "agent-desktop");
	const build = Bun.spawnSync(["bun", "build", "--compile", join(import.meta.dir, "fake-agent-desktop.ts"), "--outfile", fakeBin], {
		stdout: "pipe",
		stderr: "pipe",
	});
	if (build.exitCode !== 0) throw new Error(`Couldn't build the fake agent-desktop: ${build.stderr.toString()}`);
}, T);

afterEach(async () => {
	for (const engine of running.splice(0)) await engine.shutdown().catch(() => {});
});
afterAll(removeTempDirs);

interface Shell {
	engine: EngineProcess;
	requests: Request[];
	/** How the shell describes a window asked about by id (window health); undefined: it can't. */
	describe: (windowId: string) => Record<string, unknown> | undefined;
	permission: "allow_once" | "deny";
	/** What screen_target answers: the window the user was in. */
	target: Record<string, unknown>;
	cli: () => { args: string[]; stdin?: string }[];
	cliState: (state: Record<string, unknown>) => void;
}

const NOTEPAD = { windowId: "w-1001", app: "notepad.exe", windowTitle: "Untitled - Notepad", chromium: false };

function shell(): Shell {
	const engine = EngineProcess.start({ WINKU_AGENT_DESKTOP_BIN: fakeBin });
	running.push(engine);
	const cliHome = join(engine.dataDir, "engine", "agent-desktop");
	// The real CLI makes its state folder; the fake expects it.
	mkdirSync(cliHome, { recursive: true });
	const s: Shell = {
		engine,
		requests: [],
		describe: () => undefined,
		permission: "deny",
		target: NOTEPAD,
		cli: () => {
			try {
				return readFileSync(join(cliHome, "calls.jsonl"), "utf8")
					.trim()
					.split("\n")
					.map((line) => JSON.parse(line));
			} catch {
				return [];
			}
		},
		cliState: (state) => {
			mkdirSync(cliHome, { recursive: true });
			writeFileSync(join(cliHome, "fake.json"), JSON.stringify({ text: "", snapshots: 0, extraButtons: 0, winkuPid: -1, ...state }));
		},
	};
	engine.onRequest = (request) => {
		s.requests.push(request);
		const params = (request.params ?? {}) as { windowId?: string };
		if (request.method === "screen_target") {
			if (!params.windowId) return { ok: true, data: s.target };
			const described = s.describe(params.windowId);
			return described ? { ok: true, data: described } : { ok: false, error: "no such window" };
		}
		if (request.method === "permission") return { ok: true, data: { decision: s.permission } };
		return undefined;
	};
	return s;
}

type Call = { name: string; arguments?: Record<string, unknown> };
/** One model turn per call, then a turn that reports every tool result. */
const script = (...calls: Call[]) => [...calls.map((call) => ({ toolCalls: [call] })), { echoToolResults: true }];
const results = (text: string) => text.split("\n---\n");
const snapshots = (s: Shell) => s.cli().filter((c) => c.args[0] === "snapshot").length;

test("a short task in an app finishes with no nudges, refusals or extra looks", async () => {
	const s = shell();
	await s.engine.configure({
		faux: {
			replies: script(
				{ name: "desktop_observe" },
				{ name: "desktop_act", arguments: { ref: "@s1:e2", action: "set_value", text: "Shopping list" } },
				{ name: "desktop_press", arguments: { keys: "ctrl+s" } },
			),
		},
	});
	const { end } = await s.engine.prompt("Write 'Shopping list' in Notepad and save it.");
	expect(end.aborted).toBe(false);
	const out = results(end.text);
	expect(out).toHaveLength(3);
	expect(out.some((r) => r.includes("(error)"))).toBe(false);
	expect(end.text).not.toContain("exact call");
	expect(out[1]).toContain('value="Shopping list"');
	expect(s.cli().map((c) => c.args[0])).toEqual(["snapshot", "set-value", "snapshot", "press"]);
}, T);

test("a page that never changes: nudged on the 3rd look, stopped from the 5th, and the reply ends", async () => {
	const s = shell();
	const looks = Array.from({ length: 7 }, () => ({ name: "desktop_observe" }));
	await s.engine.configure({ faux: { replies: script(...looks) } });
	const { end } = await s.engine.prompt("Wait until the page says Done.");
	expect(end.aborted).toBe(false);
	const out = results(end.text);
	expect(out).toHaveLength(7);
	expect(out[2]).toContain("You have now made this exact call 3 times");
	for (const refused of out.slice(4)) expect(refused).toContain("desktop_observe (error): Not run: this exact call");
	expect(snapshots(s)).toBe(4);
}, T);

test("Steps per task from Settings › Agent ends the tool calls and the reply still ends", async () => {
	const s = shell();
	const calls = Array.from({ length: 5 }, (_, i) => ({ name: "desktop_act", arguments: { ref: "@s1:e2", action: "set_value", text: `v${i}`, observe: false } }));
	await s.engine.configure({ agent: { maxSteps: 4 }, faux: { replies: script({ name: "desktop_observe" }, ...calls) } });
	const { end } = await s.engine.prompt("Fill it in five times.");
	expect(end.aborted).toBe(false);
	const out = results(end.text);
	expect(out).toHaveLength(6);
	expect(out.slice(0, 4).some((r) => r.includes("(error)"))).toBe(false);
	for (const refused of out.slice(4)) expect(refused).toContain("used its budget of 4 tool calls");
	expect(s.cli().filter((c) => c.args[0] === "set-value")).toHaveLength(3);
}, T);

test("the user working in another window doesn't hold the agent up; in the agent's window, one look clears it", async () => {
	const s = shell();
	// The user drags the window aside and works in another app: input there only.
	s.engine.send({ type: "user_interference", window: "w-9999" });
	await s.engine.configure({
		faux: {
			replies: script(
				{ name: "desktop_observe" },
				{ name: "desktop_act", arguments: { ref: "@s1:e2", action: "type", text: "a" } },
				{ name: "desktop_press", arguments: { keys: "ctrl+s" } },
			),
		},
	});
	const first = await s.engine.prompt("Type a and save.");
	expect(first.end.text).not.toContain("(error)");

	// Now a click in the agent's own window: physical input waits for one fresh look.
	s.engine.send({ type: "user_interference", window: "w-1001" });
	await s.engine.configure({
		faux: { replies: script({ name: "desktop_press", arguments: { keys: "ctrl+s" } }, { name: "desktop_observe" }, { name: "desktop_press", arguments: { keys: "ctrl+s" } }) },
	});
	const second = results((await s.engine.prompt("Save again.")).end.text).slice(-3);
	expect(second[0]).toContain(`desktop_press (error): ${INTERFERENCE_NOTE}`);
	expect(second[1]).not.toContain("(error)");
	expect(second[2]).toContain("Press ctrl+s");
	expect(second[2]).not.toContain("(error)");
}, T);

test("a covered browser says so at once instead of being waited on", async () => {
	const s = shell();
	s.target = { windowId: "w-1001", app: "chrome.exe", windowTitle: "Example Domain", chromium: true };
	s.describe = (windowId) => ({ windowId, chromium: true, coveredPercent: 100, minimized: false, offscreen: false });
	await s.engine.configure({ faux: { replies: script({ name: "desktop_observe" }) } });
	const { end } = await s.engine.prompt("What does the page say?");
	expect(results(end.text)[0]).toContain(`desktop_observe: ${COVERED_NOTE}`);
	// The Chromium budget applies: it is a browser.
	expect(s.cli().find((c) => c.args[0] === "snapshot")?.args).toContain("15000");
}, T);

test("a risky click asks first; declined, nothing is clicked and the reply goes on", async () => {
	const s = shell();
	s.cliState({ sendButton: true });
	await s.engine.configure({
		faux: { replies: script({ name: "desktop_observe" }, { name: "desktop_act", arguments: { ref: "@s1:e5", action: "click" } }) },
	});
	const { end } = await s.engine.prompt("Send it.");
	expect(end.aborted).toBe(false);
	const asked = s.requests.filter((r) => r.method === "permission");
	expect(asked).toHaveLength(1);
	expect((asked[0]?.params as { summary?: string }).summary).toContain('Click button "Send"');
	expect(results(end.text)[1]).toContain("desktop_act (error): The user declined");
	expect(s.cli().some((c) => c.args[0] === "click")).toBe(false);
}, T);
