import { afterAll, afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { batches, consolidatePrompt, forgetRefusal, noteForModel, parsePlan } from "../src/consolidate.ts";
import { MemoryStore, type Note, parseNotes } from "../src/memory.ts";
import type { MemoryOverview, OutboundMessage } from "../src/protocol.ts";
import { MemoryUsage } from "../src/usage.ts";
import { EngineProcess, removeTempDirs } from "./harness.ts";

const running: EngineProcess[] = [];
function start(): EngineProcess {
	const engine = EngineProcess.start();
	running.push(engine);
	return engine;
}
afterAll(removeTempDirs);
afterEach(() => {
	for (const engine of running.splice(0)) {
		try {
			engine.proc.kill();
		} catch {}
	}
});

const T = 30_000;
const read = (path: string) => readFileSync(path, "utf8");
const DAY = 86_400_000;

const note = (over: Partial<Note> = {}): Note => ({ id: "n1", topic: "food", title: "Oat milk", date: Date.parse("2025-01-01T12:00:00Z"), important: false, body: "Prefers oat milk.", ...over });

test("plans parse leniently: bad ops are dropped, ids deduplicated", () => {
	const plan = parsePlan(
		'Here: {"merge":[{"ids":["a","b","a"],"topic":"food","title":"T","content":"C"},{"ids":["a"],"topic":"x","title":"T","content":"C"},{"ids":["a","b"],"topic":"","title":"T","content":"C"}],"rewrite":[{"id":"c","title":"T","content":"C"},{"id":"","title":"T","content":"C"}],"forget":[{"id":"d"},{"nope":1}]}',
	);
	expect(plan).toEqual({ merge: [{ ids: ["a", "b"], topic: "food", title: "T", content: "C" }], rewrite: [{ id: "c", title: "T", content: "C" }], forget: [{ id: "d" }] });
	expect(parsePlan('{"merge":3}')).toEqual({ merge: [], rewrite: [], forget: [] });
	expect(() => parsePlan("no json")).toThrow();
});

test("the forget rule: not important, 90+ days old, not recalled in 90 days", () => {
	const now = Date.parse("2026-06-01T00:00:00Z");
	const recalled = (daysAgo: number) => ({ recalled: 1, used: 0, lastRecalled: now - daysAgo * DAY, lastUsed: null });
	expect(forgetRefusal(note(), undefined, now)).toBeUndefined();
	expect(forgetRefusal(note({ important: true }), undefined, now)).toBe("marked important");
	expect(forgetRefusal(note({ date: now - 89 * DAY }), undefined, now)).toBe("under 90 days old");
	expect(forgetRefusal(note({ date: now - 91 * DAY }), recalled(10), now)).toBe("recalled in the last 90 days");
	expect(forgetRefusal(note({ date: now - 91 * DAY }), recalled(120), now)).toBeUndefined();
});

test("notes are shown topic by topic in batches, threads.md left out, bodies cut", () => {
	const long = "x".repeat(900);
	const notes = [
		note({ id: "a", topic: "food", body: long }),
		note({ id: "b", topic: "travel" }),
		note({ id: "t", topic: "threads", title: "A thread", body: "recap" }),
	];
	const shown = noteForModel(notes[0] as Note, { recalled: 4, used: 1, lastRecalled: 1, lastUsed: Date.parse("2026-02-03T00:00:00Z") });
	expect(shown).toContain("id a | 2025-01-01 | not important | recalled 4, used 1 | last used 2026-02-03");
	expect(shown.endsWith("… (cut)")).toBe(true);
	expect(shown.length).toBeLessThan(560);
	expect(batches(notes, {}).flat().map((g) => g.topic)).toEqual(["food", "travel"]);
	// A small budget splits topics into separate batches.
	expect(batches(notes, {}, 500).map((b) => b.map((g) => g.topic))).toEqual([["food"], ["travel"]]);
	const prompt = consolidatePrompt([{ topic: "travel", notes: [notes[1] as Note] }], {}, "2026-06-01");
	expect(prompt).toContain('<topic name="travel">');
	expect(prompt).not.toContain("A thread");
});

function seed(dataDir: string) {
	const old = (iso: string) => new MemoryStore(dataDir, () => new Date(`${iso}T12:00:00Z`));
	const fresh = new MemoryStore(dataDir);
	old("2025-01-01").save({ title: "Oat milk", topic: "food", content: "Prefers oat milk." }, "s");
	old("2025-01-02").save({ title: "Oat milk brand", topic: "food", content: "The oat milk is Alpro." }, "s");
	old("2025-02-01").save({ title: "Berlin trip", topic: "travel", content: "Went to Berlin in February 2025." }, "s");
	old("2025-01-01").save({ title: "Passport", topic: "travel", content: "Passport expires in 2030.", important: true }, "s");
	old("2025-03-01").save({ title: "Standup", topic: "work", content: "Standup is at 9:30 every day." }, "s");
	fresh.save({ title: "Paris trip", topic: "travel", content: "Paris in December." }, "s");
	fresh.saveThreadRecap("thread-1", "Planning", "Talked about the trip.", new Date("2025-01-01T12:00:00Z"));
	const notes = new MemoryStore(dataDir).notes();
	const id = (title: string) => (notes.find((n) => n.title === title) as Note).id;
	return { id };
}

type Done = Extract<OutboundMessage, { type: "memory_consolidate" }>;
const done = (e: EngineProcess, from: number) => e.waitFor<Done>((r) => r.type === "memory_consolidate" && r.state !== "running", from);

test("consolidation merges, rewrites and forgets, refuses what breaks the rules, and Undo puts it all back", async () => {
	const engine = start();
	const { id } = seed(engine.dataDir);
	const m = join(engine.dataDir, "memory");
	const before = Object.fromEntries(readdirSync(m).map((f) => [f, read(join(m, f))]));
	const usage = new MemoryUsage(engine.dataDir);
	usage.recordRecalled([id("Oat milk"), id("Oat milk brand")]);
	usage.recordUsed([id("Oat milk")]);
	const plan = {
		merge: [{ ids: [id("Oat milk"), id("Oat milk brand")], topic: "food", title: "Oat milk (Alpro)", content: "Prefers Alpro oat milk." }],
		rewrite: [{ id: id("Standup"), title: "Standup", content: "Standup is at 9:30 on weekdays." }],
		forget: [{ id: id("Berlin trip") }, { id: id("Paris trip") }, { id: id("Passport") }, { id: "does-not-exist" }, { id: id("Planning") }],
	};
	const from = engine.records.length;
	await engine.configure({ faux: { replies: [{ text: JSON.stringify(plan) }] } });
	expect(await engine.callOk({ type: "memory_consolidate" })).toEqual({ changed: true });
	expect(await done(engine, from)).toMatchObject({ state: "done", changed: true });

	const food = read(join(m, "food.md"));
	expect(food).toContain("Oat milk (Alpro)");
	expect(food).toContain("Prefers Alpro oat milk.");
	expect(food).not.toContain("The oat milk is Alpro.");
	expect(read(join(m, "work.md"))).toContain("Standup is at 9:30 on weekdays.");
	const travel = read(join(m, "travel.md"));
	expect(travel).not.toContain("Berlin");
	expect(travel).toContain("Passport");
	expect(travel).toContain("Paris in December.");
	expect(read(join(m, "MEMORY.md"))).toContain("](food.md)");
	// threads.md is never touched, and its note id was refused.
	expect(read(join(m, "threads.md"))).toBe(before["threads.md"]);

	// The merged note starts with the summed counts of the notes it replaced.
	const merged = parseNotes("food", food, 0).find((n) => n.title === "Oat milk (Alpro)") as Note;
	expect(new MemoryUsage(engine.dataDir).get(merged.id)).toMatchObject({ recalled: 2, used: 1 });
	expect(new MemoryUsage(engine.dataDir).get(id("Oat milk"))).toBeUndefined();

	const overview = await engine.callOk<MemoryOverview>({ type: "memory_overview" });
	expect(overview.consolidation.running).toBe(false);
	expect(overview.consolidation.lastRun).toBeNumber();
	expect(overview.consolidation.last).toMatchObject({ reason: "manual", undoable: true, undone: false });
	expect(overview.consolidation.last?.merged).toHaveLength(1);
	expect(overview.consolidation.last?.rewritten).toHaveLength(1);
	expect(overview.consolidation.last?.forgotten).toEqual([{ topic: "travel", title: "Berlin trip" }]);
	expect(overview.consolidation.last?.refused.map((r) => r.reason).sort()).toEqual([
		"marked important",
		"no such note",
		"no such note",
		"under 90 days old",
	]);
	const log = read(join(engine.dataDir, "engine", "memory-consolidate.jsonl")).trim().split("\n");
	expect(log).toHaveLength(1);
	expect(JSON.parse(log[0] as string).backup).toBeString();

	// Undo restores every touched file exactly.
	expect(await engine.callOk({ type: "memory_consolidate_undo" })).toEqual({ restored: 3, skipped: 0 });
	for (const [file, text] of Object.entries(before)) if (file !== "MEMORY.md") expect(read(join(m, file))).toBe(text);
	expect(read(join(m, "MEMORY.md"))).toContain("](travel.md)");
	const after = await engine.callOk<MemoryOverview>({ type: "memory_overview" });
	expect(after.consolidation.last).toMatchObject({ undone: true, undoable: false });
	const again = await engine.call({ type: "memory_consolidate_undo" });
	expect(again.ok).toBe(false);
	await engine.shutdown();
}, T);

test("Undo leaves a topic file alone when it was edited after the pass", async () => {
	const engine = start();
	const { id } = seed(engine.dataDir);
	const m = join(engine.dataDir, "memory");
	const original = read(join(m, "work.md"));
	const plan = {
		merge: [{ ids: [id("Oat milk"), id("Oat milk brand")], topic: "food", title: "Oat milk (Alpro)", content: "Prefers Alpro oat milk." }],
		rewrite: [{ id: id("Standup"), title: "Standup", content: "Standup is at 9:30 on weekdays." }],
		forget: [],
	};
	await engine.configure({ faux: { replies: [{ text: JSON.stringify(plan) }] } });
	await engine.callOk({ type: "memory_consolidate" });
	writeFileSync(join(m, "work.md"), `${read(join(m, "work.md"))}\n## 2026-01-01: Mine\n\nAdded by hand.\n`);
	expect(await engine.callOk({ type: "memory_consolidate_undo" })).toEqual({ restored: 1, skipped: 1 });
	expect(read(join(m, "work.md"))).toContain("Added by hand.");
	expect(read(join(m, "work.md"))).not.toBe(original);
	expect(read(join(m, "food.md"))).toContain("Prefers oat milk.");
	await engine.shutdown();
}, T);

test("a consolidation that fails writes nothing and reports it; a note too long to show is only forgettable", async () => {
	const engine = start();
	seed(engine.dataDir);
	const m = join(engine.dataDir, "memory");
	new MemoryStore(engine.dataDir, () => new Date("2025-01-05T12:00:00Z")).save({ title: "Long", topic: "long", content: "word ".repeat(200) }, "s");
	const long = new MemoryStore(engine.dataDir).notes().find((n) => n.title === "Long") as Note;
	const rewriteLong = { merge: [], rewrite: [{ id: long.id, title: "Long", content: "short" }], forget: [] };
	await engine.configure({ faux: { replies: [{ text: "not json" }, { text: JSON.stringify(rewriteLong) }] } });
	const before = read(join(m, "food.md"));
	const from = engine.records.length;
	expect(await engine.callOk({ type: "memory_consolidate" })).toEqual({ changed: false });
	expect(await done(engine, from)).toMatchObject({ state: "failed" });
	expect(read(join(m, "food.md"))).toBe(before);
	expect(existsSync(join(engine.dataDir, "engine", "memory-consolidate"))).toBe(false);

	expect(await engine.callOk({ type: "memory_consolidate" })).toEqual({ changed: false });
	expect(read(join(m, "long.md"))).toContain("word word");
	const overview = await engine.callOk<MemoryOverview>({ type: "memory_overview" });
	expect(overview.consolidation.last?.refused).toEqual([{ op: "rewrite", id: long.id, reason: "longer than what the model saw" }]);
	await engine.shutdown();
}, T);

test("weekly: a successful tidy starts the clock, then runs a consolidation once a week with learning on", async () => {
	const engine = start();
	const tidyPlan = { profile: [], goals: [], lessons: [], notes: [], recap: null };
	const consolidation = { merge: [], rewrite: [], forget: [{ id: "x" }] };
	const say = "A message that is long enough to pass the tidy floor of forty characters.";
	seed(engine.dataDir);
	await engine.configure({
		memoryTidy: true,
		faux: { replies: [{ text: "ok" }, { text: JSON.stringify(tidyPlan) }, { text: "ok" }, { text: JSON.stringify(tidyPlan) }, { text: JSON.stringify(consolidation) }] },
	});
	let from = engine.records.length;
	await engine.prompt(say);
	expect(await engine.callOk({ type: "memory_tidy" })).toEqual({ changed: false });
	// First tidy: the clock starts, nothing runs.
	expect(engine.records.slice(from).some((r) => r.type === "memory_consolidate")).toBe(false);
	const state = join(engine.dataDir, "engine", "memory-consolidate.json");
	expect(JSON.parse(read(state)).lastRun).toBeNumber();
	// A week and a day later the next successful tidy brings the pass.
	writeFileSync(state, `${JSON.stringify({ lastRun: Date.now() - 8 * DAY })}\n`);
	from = engine.records.length;
	await engine.prompt(say);
	await engine.callOk({ type: "memory_tidy" });
	expect(await done(engine, from)).toMatchObject({ state: "done", changed: false });
	expect(JSON.parse(read(state)).lastRun).toBeGreaterThan(Date.now() - 60_000);
	await engine.shutdown();

	// With learning off the pass never starts by itself.
	const off = start();
	seed(off.dataDir);
	await off.configure({ memoryTidy: true, memoryLearn: false, faux: { replies: [{ text: "ok" }, { text: JSON.stringify(tidyPlan) }] } });
	const stateOff = join(off.dataDir, "engine", "memory-consolidate.json");
	mkdirSync(join(stateOff, ".."), { recursive: true });
	writeFileSync(stateOff, `${JSON.stringify({ lastRun: Date.now() - 30 * DAY })}\n`);
	from = off.records.length;
	await off.prompt(say);
	await off.callOk({ type: "memory_tidy" });
	expect(off.records.slice(from).some((r) => r.type === "memory_consolidate")).toBe(false);
	await off.shutdown();
}, T);

test("consolidation refuses to merge notes into threads.md", async () => {
	const engine = start();
	const { id } = seed(engine.dataDir);
	const m = join(engine.dataDir, "memory");
	const threads = read(join(m, "threads.md"));
	const plan = { merge: [{ ids: [id("Oat milk"), id("Oat milk brand")], topic: "threads", title: "Oat milk", content: "Prefers Alpro oat milk." }], rewrite: [], forget: [] };
	await engine.configure({ faux: { replies: [{ text: JSON.stringify(plan) }] } });
	expect(await engine.callOk({ type: "memory_consolidate" })).toEqual({ changed: false });
	expect(read(join(m, "threads.md"))).toBe(threads);
	expect(read(join(m, "food.md"))).toContain("The oat milk is Alpro.");
});
