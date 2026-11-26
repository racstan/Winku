import { afterAll, afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryStore } from "../src/memory.ts";
import { rank, usageMultiplier } from "../src/recall.ts";
import { MemoryUsage, replyUsedNote } from "../src/usage.ts";
import { EngineProcess, removeTempDirs, tempDir } from "./harness.ts";

const running: EngineProcess[] = [];
afterAll(removeTempDirs);
afterEach(() => {
	for (const engine of running.splice(0)) {
		try {
			engine.proc.kill();
		} catch {}
	}
});

const T = 30_000;

test("usage multiplier: up to +25% for used notes, -15% for ones recalled often and never used", () => {
	const u = (recalled: number, used: number) => ({ recalled, used, lastRecalled: null, lastUsed: null });
	expect(usageMultiplier(undefined)).toBe(1);
	expect(usageMultiplier(u(1, 0))).toBe(1);
	expect(usageMultiplier(u(2, 0))).toBe(1);
	expect(usageMultiplier(u(3, 0))).toBeCloseTo(0.85);
	expect(usageMultiplier(u(5, 2))).toBeCloseTo(1.125);
	expect(usageMultiplier(u(9, 4))).toBeCloseTo(1.25);
	expect(usageMultiplier(u(9, 40))).toBeCloseTo(1.25);
});

test("a note is used when the reply shares two distinctive words of it that the user didn't say", () => {
	const note = { title: "Oat milk", body: "Prefers oat milk from Alpro in coffee." };
	expect(replyUsedNote(note, "You prefer the Alpro one, as always.", "which milk for my coffee?")).toBe(false);
	expect(replyUsedNote(note, "Prefers oat, so get Alpro.", "which milk for my coffee?")).toBe(true);
	// Words the user said themselves don't count.
	expect(replyUsedNote(note, "Oat milk in coffee again.", "oat milk in coffee")).toBe(false);
	expect(replyUsedNote(note, "", "anything")).toBe(false);
});

test("usage counts: recalled and used, inherited by a merged note, kept in engine\\memory-usage.json", () => {
	const dir = tempDir("winku-usage-");
	let now = 1000;
	const usage = new MemoryUsage(dir, () => now);
	expect(usage.all()).toEqual({});
	usage.recordRecalled(["a", "b"]);
	now = 2000;
	usage.recordRecalled(["a"]);
	usage.recordUsed(["a"]);
	expect(usage.get("a")).toEqual({ recalled: 2, used: 1, lastRecalled: 2000, lastUsed: 2000 });
	expect(usage.get("b")).toEqual({ recalled: 1, used: 0, lastRecalled: 1000, lastUsed: null });
	usage.inherit(["a", "b"], "c");
	expect(usage.get("a")).toBeUndefined();
	expect(usage.get("c")).toEqual({ recalled: 3, used: 1, lastRecalled: 2000, lastUsed: 2000 });
	// A rewrite keeps its own id's counts when it is also a source.
	usage.inherit(["c"], "c");
	expect(usage.get("c")?.recalled).toBe(3);
	expect(existsSync(join(dir, "engine", "memory-usage.json"))).toBe(true);
	usage.reset();
	expect(usage.all()).toEqual({});
});

test("ranking: a note that proved useful beats a slightly better one that was recalled often and never used", () => {
	const note = (id: string) => ({ id, topic: "t", title: id, date: Date.parse("2026-01-01"), important: false, body: "x" });
	const a = { note: note("a"), ftsRank: 0, keywordHits: 2 };
	const b = { note: note("b"), ftsRank: 1, keywordHits: 2 };
	const now = Date.parse("2026-01-02");
	expect(rank([a, b], now, false, 2).map((c) => c.note.id)).toEqual(["a", "b"]);
	const counts: Record<string, { recalled: number; used: number; lastRecalled: null; lastUsed: null }> = {
		a: { recalled: 5, used: 0, lastRecalled: null, lastUsed: null },
		b: { recalled: 5, used: 4, lastRecalled: null, lastUsed: null },
	};
	expect(rank([a, b], now, false, 2, false, (id) => counts[id]).map((c) => c.note.id)).toEqual(["b", "a"]);
});

test("the engine counts a note recalled when sent and used when the reply shares its words", async () => {
	const engine = EngineProcess.start();
	running.push(engine);
	await engine.configure({ faux: { replies: [{ text: "Prefers oat, so get Alpro." }, { text: "Sure, tea it is." }] } });
	const store = new MemoryStore(engine.dataDir);
	store.save({ title: "Oat milk", topic: "food", content: "Prefers oat milk from Alpro in coffee." }, "x");
	store.save({ title: "Green tea", topic: "drinks", content: "Drinks jasmine green tea every afternoon." }, "x");
	const usagePath = join(engine.dataDir, "engine", "memory-usage.json");
	const counts = async (want: (map: Record<string, { recalled: number; used: number }>) => boolean) => {
		for (let i = 0; i < 100; i++) {
			try {
				const map = JSON.parse(readFileSync(usagePath, "utf8")) as Record<string, { recalled: number; used: number }>;
				if (want(map)) return map;
			} catch {}
			await Bun.sleep(50);
		}
		throw new Error("usage never reached the expected counts");
	};
	await engine.prompt("which milk for my coffee?");
	const first = await counts((m) => Object.values(m).some((u) => u.used === 1));
	expect(Object.values(first)).toEqual([expect.objectContaining({ recalled: 1, used: 1 })]);
	await engine.prompt("and which tea this afternoon, green tea?");
	const second = await counts((m) => Object.keys(m).length === 2);
	expect(Object.values(second).map((u) => `${u.recalled}/${u.used}`).sort()).toEqual(["1/0", "1/1"]);
	await engine.shutdown();
}, T);
