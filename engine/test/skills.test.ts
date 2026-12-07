import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LoopGuard, REPEAT_STEER, STEER_NOTE, TOOL_FAILS_STEER, WARN_NOTE } from "../src/loopguard.ts";
import { buildSystemPrompt } from "../src/prompt.ts";
import { looksLikeCorrection } from "../src/engine.ts";
import { SKILL_MAX_CHARS, SkillStore, parseSkill } from "../src/skills.ts";
import { parseReview, reviewThrough } from "../src/tidy.ts";
import { EngineProcess, removeTempDirs, tempDir } from "./harness.ts";

afterAll(removeTempDirs);

const PAINT = "## When to use\nSaving a drawing in Paint.\n\n## Procedure\n1. File > Save as.\n\n## Pitfalls\n- Use File > Save as, not Ctrl+S: Ctrl+S saves over the open file.";

// ───────────────────────────── the store ─────────────────────────────

test("built-in skills are listed and read-only; user skills are created, patched (after a read) and undone", () => {
	const store = new SkillStore(tempDir("skills-"));
	expect(store.list().map((s) => s.name)).toEqual(["browser", "desktop-apps", "files", "forms"]);
	expect(store.list().every((s) => s.builtin && s.description)).toBe(true);
	expect(() => store.save({ action: "patch", name: "files", oldText: "a", newText: "b" }, "s1")).toThrow(/built in/);

	const created = store.save({ action: "create", name: "paint-saving", description: "Saving in Paint", content: PAINT }, "s1");
	expect(created).toMatchObject({ title: "Learned: paint-saving", created: true });
	expect(parseSkill(store.read("paint-saving") ?? "")).toMatchObject({ name: "paint-saving", description: "Saving in Paint" });
	expect(() => store.save({ action: "create", name: "paint-saving", description: "x", content: "y" }, "s1")).toThrow(/already a skill/);
	expect(() => store.save({ action: "create", name: "Bad Name!", description: "x", content: "y" }, "s1")).toThrow(/lowercase/);

	// A fresh store (a new run) hasn't read it: a patch needs the read first.
	const again = new SkillStore((store as unknown as { root: string }).root.replace(/skills$/, ""));
	expect(() => again.save({ action: "patch", name: "paint-saving", oldText: "Ctrl+S", newText: "Ctrl+Shift+S" }, "s2")).toThrow(/skill_read/);
	again.read("paint-saving");
	expect(() => again.save({ action: "patch", name: "paint-saving", oldText: "not in the skill", newText: "x" }, "s2")).toThrow(/isn't in the skill/);
	expect(() => again.save({ action: "patch", name: "paint-saving", oldText: "Save", newText: "x" }, "s2")).toThrow(/more than once/);
	const patched = again.save({ action: "patch", name: "paint-saving", oldText: "not Ctrl+S", newText: "not Ctrl+S (it overwrites)" }, "s2");
	expect(patched.title).toBe("Updated: paint-saving");
	expect(again.read("paint-saving")).toContain("(it overwrites)");

	again.undo(patched.saveId);
	expect(again.read("paint-saving")).not.toContain("(it overwrites)");
	expect(() => again.undo(patched.saveId)).toThrow(/Already undone/);
	again.undo(created.saveId);
	expect(again.read("paint-saving")).toBeUndefined();
});

test("size limits, archive and Settings edits", () => {
	const dir = tempDir("skills-");
	const store = new SkillStore(dir);
	expect(() => store.save({ action: "create", name: "big", description: "x", content: "x".repeat(SKILL_MAX_CHARS) }, "s")).toThrow(/limit/);
	expect(() => store.save({ action: "create", name: "long-desc", description: "x".repeat(300), content: "y" }, "s")).toThrow(/description/);
	store.save({ action: "create", name: "paint-saving", description: "Saving in Paint", content: PAINT }, "s");
	store.setText("paint-saving", "---\nname: paint-saving\ndescription: Paint saves\n---\n\nNew text.\n");
	expect(store.list().find((s) => s.name === "paint-saving")?.description).toBe("Paint saves");
	expect(() => store.setText("paint-saving", "no frontmatter")).toThrow(/--- block/);
	expect(() => store.archive("files")).toThrow(/Built-in/);
	store.archive("paint-saving");
	expect(store.read("paint-saving")).toBeUndefined();
	expect(store.list({ archived: true }).some((s) => s.archived && s.name === "paint-saving")).toBe(true);
	store.unarchive("paint-saving");
	expect(store.read("paint-saving")).toContain("New text.");
	expect(existsSync(join(dir, "skills", "paint-saving", "SKILL.md"))).toBe(true);
});

test("the prompt lists skills as name: description, within the instructions", () => {
	const prompt = buildSystemPrompt({ assistantStyle: "", skills: [{ name: "files", description: "Working with files" }, { name: "browser", description: "A website" }] });
	expect(prompt).toContain("<skills>\nbrowser: A website\nfiles: Working with files\n</skills>");
	expect(prompt).toContain("skill_read");
	expect(buildSystemPrompt({ assistantStyle: "" })).not.toContain("<skills>\n");
});

// ───────────────────────────── loop guards ─────────────────────────────

test("the same failing call twice warns, five times steers; eight failures of one tool steer", async () => {
	const guard = new LoopGuard();
	const failing = { name: "t", execute: async () => { throw new Error("boom"); } } as never as Parameters<LoopGuard["wrap"]>[0];
	const tool = guard.wrap(failing);
	const run = (args: unknown) => (tool.execute as (...a: unknown[]) => Promise<unknown>)("id", args, undefined, undefined, undefined).catch((e: Error) => e.message);
	expect(await run({ a: 1 })).toBe("boom");
	expect(await run({ a: 1 })).toBe(`boom${WARN_NOTE}`);
	expect(await run({ a: 1 })).toBe(`boom${WARN_NOTE}`);
	expect(await run({ a: 1 })).toBe(`boom${WARN_NOTE}`);
	expect(await run({ a: 1 })).toBe(`boom${STEER_NOTE}`);
	expect(REPEAT_STEER).toBe(5);
	expect(guard.signals).toMatchObject({ steps: 5, failed: 5, fired: true });
	guard.newReply();
	// Different arguments each time: only the per-tool count builds up.
	const messages: unknown[] = [];
	for (let i = 0; i < TOOL_FAILS_STEER; i++) messages.push(await run({ n: i }));
	expect(messages.slice(0, -1).every((m) => m === "boom")).toBe(true);
	expect(messages.at(-1)).toBe(`boom${STEER_NOTE}`);
});

test("a call that works after a failure counts as worked around, and take() starts over", async () => {
	const guard = new LoopGuard();
	let n = 0;
	const tool = guard.wrap({ name: "t", execute: async () => { if (n++ === 0) throw new Error("first"); return { content: [] }; } } as never as Parameters<LoopGuard["wrap"]>[0]);
	const run = () => (tool.execute as (...a: unknown[]) => Promise<unknown>)("id", {}, undefined, undefined, undefined).catch(() => "failed");
	expect(await run()).toBe("failed");
	await run();
	expect(guard.take()).toMatchObject({ steps: 2, failed: 1, recovered: true, fired: false });
	expect(guard.signals).toMatchObject({ steps: 0, failed: 0, recovered: false });
});

// ───────────────────────────── review parts ─────────────────────────────

test("looksLikeCorrection", () => {
	for (const yes of ["No, that's wrong", "no", "not like that", "I said the blue one", "That's not what I asked", "wrong file", "No it should be PNG"]) expect(looksLikeCorrection(yes)).toBe(true);
	for (const no of ["No problem, thanks", "Nothing else", "now save it", "great, thanks", "notes from today please", ""]) expect(looksLikeCorrection(no)).toBe(false);
});

test("parseReview keeps good changes and drops malformed ones", () => {
	const plan = parseReview(
		`Sure! ${JSON.stringify({
			skills: [
				{ action: "create", name: "a-b", description: "d", content: "c" },
				{ action: "create", name: "no-content", description: "d" },
				{ action: "patch", name: "x", oldText: "o", newText: "n" },
				{ action: "delete", name: "x" },
			],
			memory: [{ kind: "note", title: "t", content: "c" }, { kind: "profile", title: "t", content: "Likes tea" }],
		})}`,
	);
	expect(plan.skills.map((s) => s.name)).toEqual(["a-b", "x"]);
	expect(plan.memory).toEqual([{ kind: "profile", title: "t", content: "Likes tea" }]);
	expect(() => parseReview("nothing")).toThrow();
	expect(reviewThrough([], undefined, "steps")).toBeUndefined();
});

// ───────────────────────────── the engine ─────────────────────────────

test("skill_save and skill_read work in a reply, with Undo; a repeated failing read is warned", async () => {
	const engine = EngineProcess.start();
	try {
		await engine.configure({
			faux: {
				replies: [
					{ toolCalls: [{ name: "skill_save", arguments: { action: "create", name: "paint-saving", description: "Saving in Paint", content: PAINT } }] },
					{ text: "Saved a skill." },
					{ toolCalls: [{ name: "skill_read", arguments: { name: "nothing" } }] },
					{ toolCalls: [{ name: "skill_read", arguments: { name: "nothing" } }] },
					{ text: "Giving up." },
				],
			},
		});
		const first = await engine.prompt("learn how to save in Paint");
		const saved = first.records.find((r) => r.type === "memory_saved");
		expect(saved).toMatchObject({ title: "Learned: paint-saving", what: "skill" });
		const file = join(engine.dataDir, "skills", "paint-saving", "SKILL.md");
		expect(readFileSync(file, "utf8")).toContain("File > Save as");
		await engine.prompt("try a missing one twice");
		const transcript = await engine.callOk<{ kind: string; name?: string; detail?: string; what?: string }[]>({ type: "transcript" });
		const reads = transcript.filter((i) => i.kind === "tool" && i.name === "skill_read");
		expect(reads).toHaveLength(2);
		expect(reads[0]?.detail).toContain("No skill named");
		expect(reads[1]?.detail).toContain("failed twice");
		expect(transcript.find((i) => i.kind === "memory_saved")).toMatchObject({ what: "skill", undone: false });

		await engine.callOk({ type: "memory_undo", saveId: (saved as { saveId: string }).saveId });
		expect(existsSync(file)).toBe(false);
		const list = await engine.callOk<{ name: string }[]>({ type: "skills_list" });
		expect(list.map((s) => s.name)).toEqual(["browser", "desktop-apps", "files", "forms"]);
	} finally {
		await engine.shutdown();
	}
});

test("Settings: skills_list, skill_get, skill_set and skill_archive", async () => {
	const engine = EngineProcess.start();
	try {
		await engine.configure();
		mkdirSync(join(engine.dataDir, "skills", "mine"), { recursive: true });
		writeFileSync(join(engine.dataDir, "skills", "mine", "SKILL.md"), "---\nname: mine\ndescription: My thing\n---\n\nText.\n");
		const list = await engine.callOk<{ name: string; builtin: boolean }[]>({ type: "skills_list" });
		expect(list.find((s) => s.name === "mine")).toMatchObject({ builtin: false, description: "My thing" });
		expect(await engine.callOk({ type: "skill_get", name: "files" })).toMatchObject({ builtin: true });
		await engine.callOk({ type: "skill_set", name: "mine", text: "---\nname: mine\ndescription: Edited\n---\n\nNew.\n" });
		expect(await engine.callOk({ type: "skill_get", name: "mine" })).toMatchObject({ text: expect.stringContaining("New."), builtin: false });
		expect((await engine.call({ type: "skill_set", name: "mine", text: "broken" })).ok).toBe(false);
		await engine.callOk({ type: "skill_archive", name: "mine", archived: true });
		const after = await engine.callOk<{ name: string; archived: boolean }[]>({ type: "skills_list" });
		expect(after.find((s) => s.name === "mine")).toMatchObject({ archived: true });
		expect((await engine.call({ type: "skill_archive", name: "files", archived: true })).ok).toBe(false);
	} finally {
		await engine.shutdown();
	}
});

test("the loop guard steers after five identical failures", async () => {
	const engine = EngineProcess.start();
	try {
		const call = { toolCalls: [{ name: "skill_read", arguments: { name: "nothing" } }] };
		await engine.configure({ faux: { replies: [call, call, call, call, call, { text: "ok" }] } });
		await engine.prompt("loop");
		const transcript = await engine.callOk<{ kind: string; name?: string; detail?: string }[]>({ type: "transcript" });
		const reads = transcript.filter((i) => i.kind === "tool" && i.name === "skill_read");
		expect(reads).toHaveLength(5);
		expect(reads[1]?.detail).toContain("failed twice");
		expect(reads[4]?.detail).toContain("Change approach");
	} finally {
		await engine.shutdown();
	}
});

// ───────────────────────────── the review, end to end ─────────────────────────────

test("a correction is reviewed, the skill is written, and the next thread lists it and the model reads it", async () => {
	const engine = EngineProcess.start();
	try {
		const learned = {
			skills: [{ action: "create", name: "saving-in-paint", description: "Saving a drawing in Paint", content: PAINT }],
			memory: [],
		};
		await engine.configure({
			memoryTidy: true,
			faux: {
				tidyIdleMs: 600_000,
				replies: [
					{ text: "Saved with Ctrl+S." },
					{ text: "Sorry, using File > Save as now." },
					{ text: JSON.stringify(learned) },
					// The clear below tidies the old thread.
					{ text: JSON.stringify({ profile: [], goals: [], notes: [], recap: null }) },
					{ echoSystemPrompt: true },
					{ toolCalls: [{ name: "skill_read", arguments: { name: "saving-in-paint" } }] },
					{ text: "Done." },
				],
			},
		});
		await engine.prompt("Please save my drawing in Paint to the desktop as a PNG file");
		const from = engine.records.length;
		await engine.prompt("No, that's wrong: it overwrote the old file. Use Save as, not Ctrl+S.");
		const saved = await engine.waitFor((r) => r.type === "memory_saved", from);
		expect(saved).toMatchObject({ title: "Learned: saving-in-paint", what: "skill" });
		const file = join(engine.dataDir, "skills", "saving-in-paint", "SKILL.md");
		expect(readFileSync(file, "utf8")).toContain("not Ctrl+S");

		// Session 2: a cleared thread starts with a fresh prompt.
		await engine.callOk({ type: "clear" });
		await engine.waitFor((r) => r.type === "memory_tidy" && r.state !== "running", from);
		const second = await engine.prompt("hello again");
		expect(second.records.map((r) => (r.type === "text_delta" ? r.delta : "")).join("")).toContain("saving-in-paint: Saving a drawing in Paint");
		await engine.prompt("save my drawing in Paint");
		const transcript = await engine.callOk<{ kind: string; name?: string; detail?: string }[]>({ type: "transcript" });
		const read = transcript.find((i) => i.kind === "tool" && i.name === "skill_read");
		expect(read?.detail).toContain("use File > Save as, not Ctrl+S".replace("use", "Use"));
	} finally {
		await engine.shutdown();
	}
});

test("a quiet reply with few steps is not reviewed", async () => {
	const engine = EngineProcess.start();
	try {
		await engine.configure({ memoryTidy: true, faux: { tidyIdleMs: 600_000, replies: [{ text: "Hi." }, { echoSystemPrompt: true }] } });
		await engine.prompt("Hello there, how are you doing on this fine day?");
		const prompt = await engine.prompt("again");
		// The second reply took the second scripted step: no review call came between.
		expect(prompt.end.text).toContain("You are Winku");
	} finally {
		await engine.shutdown();
	}
});

const review = (name: string) => ({ text: JSON.stringify({ skills: [{ action: "create", name, description: `About ${name}`, content: PAINT }], memory: [] }) });
const readFiles = { toolCalls: [{ name: "skill_read", arguments: { name: "files" } }] };

test("eight tool steps start a review", async () => {
	const engine = EngineProcess.start();
	try {
		await engine.configure({ memoryTidy: true, faux: { tidyIdleMs: 600_000, replies: [...Array.from({ length: 8 }, () => readFiles), { text: "Done." }, review("many-steps")] } });
		const from = engine.records.length;
		await engine.prompt("read the files skill a few times");
		expect(await engine.waitFor((r) => r.type === "memory_saved", from)).toMatchObject({ title: "Learned: many-steps", what: "skill" });
	} finally {
		await engine.shutdown();
	}
});

test("seven steps don't; a tool error the model worked around does", async () => {
	const engine = EngineProcess.start();
	try {
		await engine.configure({
			memoryTidy: true,
			faux: { tidyIdleMs: 600_000, replies: [...Array.from({ length: 7 }, () => readFiles), { text: "Done." }, { toolCalls: [{ name: "skill_read", arguments: { name: "nope" } }] }, readFiles, { text: "Worked." }, review("worked-around")] },
		});
		await engine.prompt("seven reads");
		expect(engine.records.some((r) => r.type === "memory_saved")).toBe(false);
		const from = engine.records.length;
		await engine.prompt("one miss, then a hit");
		expect(await engine.waitFor((r) => r.type === "memory_saved", from)).toMatchObject({ title: "Learned: worked-around" });
	} finally {
		await engine.shutdown();
	}
});
