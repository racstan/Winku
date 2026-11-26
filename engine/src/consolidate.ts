// Consolidation (SPEC §9, ADR 0006): a pass, on the Quick actions model, that reviews the notes topic by
// topic and merges ones that say the same thing, rewrites ones later notes made out of date, and forgets
// stale ones. The model proposes; the engine enforces the forget rule and drops ops naming unknown ids.
// Every topic file a pass touches is copied first, so Undo can put the notes back. threads.md is never
// shown to the model or touched.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "@earendil-works/pi-ai";
import { appendSection, dateSection, MemoryStore, type Note, parseNotes, removeNote, replaceNote, THREADS_TOPIC, topicSlug } from "./memory.ts";
import type { ConsolidateItem, ConsolidateReason, ConsolidateRun, ConsolidateSummary } from "./protocol.ts";
import type { TidyModel } from "./tidy.ts";
import { textOf } from "./thread.ts";
import type { Usage } from "./recall.ts";
import type { MemoryUsage } from "./usage.ts";

/** A pass at most this often when it starts by itself (after a tidy). */
export const CONSOLIDATE_EVERY_MS = 7 * 86_400_000;
/** The forget rule: a note must be at least this old and not recalled for this long. */
export const FORGET_AFTER_DAYS = 90;
/** About this many characters of notes per model call. */
export const BATCH_CHARS = 12_000;
/** The model sees this much of each note; a longer note can be forgotten but not merged or rewritten (it would lose the rest). */
export const BODY_SHOWN = 400;

export type { ConsolidateItem, ConsolidateReason, ConsolidateRun, ConsolidateSummary };

export interface MergeOp {
	ids: string[];
	topic: string;
	title: string;
	content: string;
}
export interface RewriteOp {
	id: string;
	title: string;
	content: string;
}
export interface ConsolidatePlan {
	merge: MergeOp[];
	rewrite: RewriteOp[];
	forget: { id: string }[];
}

interface State {
	lastRun: number | null;
}

interface Manifest {
	/** Each topic file the pass touched: whether it existed before, and a hash of what the pass left (null = removed). */
	files: Record<string, { before: boolean; after: string | null }>;
}

// ───────────────────────────── pure parts ─────────────────────────────

function isObject(v: unknown): v is Record<string, unknown> {
	return !!v && typeof v === "object" && !Array.isArray(v);
}

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** The model's reply as a plan; malformed ops are dropped. Throws when there is no JSON object. */
export function parsePlan(reply: string): ConsolidatePlan {
	const start = reply.indexOf("{");
	const end = reply.lastIndexOf("}");
	if (start < 0 || end <= start) throw new Error("The consolidation reply had no JSON");
	const data = JSON.parse(reply.slice(start, end + 1)) as unknown;
	if (!isObject(data)) throw new Error("The consolidation reply wasn't an object");
	const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObject) : []);
	const merge = list(data.merge).flatMap((m) => {
		const ids = Array.isArray(m.ids) ? [...new Set(m.ids.filter((i): i is string => typeof i === "string"))] : [];
		const op = { ids, topic: str(m.topic), title: str(m.title), content: str(m.content) };
		return ids.length >= 2 && op.topic && op.title && op.content ? [op] : [];
	});
	const rewrite = list(data.rewrite).flatMap((r) => {
		const op = { id: str(r.id), title: str(r.title), content: str(r.content) };
		return op.id && op.title && op.content ? [op] : [];
	});
	const forget = list(data.forget).flatMap((f) => (str(f.id) ? [{ id: str(f.id) }] : []));
	return { merge, rewrite, forget };
}

/** Why the engine refuses to forget a note, or undefined when the rule allows it. */
export function forgetRefusal(note: Note, usage: Usage | undefined, now: number): string | undefined {
	const cutoff = now - FORGET_AFTER_DAYS * 86_400_000;
	if (note.important) return "marked important";
	if (note.date > cutoff) return `under ${FORGET_AFTER_DAYS} days old`;
	if (usage?.lastRecalled != null && usage.lastRecalled > cutoff) return `recalled in the last ${FORGET_AFTER_DAYS} days`;
	return undefined;
}

function day(ms: number): string {
	return new Date(ms).toISOString().slice(0, 10);
}

function clip(text: string, max: number): string {
	const one = text.replace(/\s+/g, " ").trim();
	return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/** One note as the model sees it. */
export function noteForModel(note: Note, usage: Usage | undefined): string {
	const u = usage ?? { recalled: 0, used: 0, lastRecalled: null, lastUsed: null };
	const flags = [
		`id ${note.id}`,
		day(note.date),
		note.important ? "important" : "not important",
		`recalled ${u.recalled}, used ${u.used}`,
		u.lastUsed ? `last used ${day(u.lastUsed)}` : "never used",
	];
	const body = note.body.replace(/\s+/g, " ").trim();
	return `[${flags.join(" | ")}]\n${note.title}\n${body.length > BODY_SHOWN ? `${body.slice(0, BODY_SHOWN - 1)}… (cut)` : body}`;
}

/** Notes grouped by topic (threads.md left out), cut into batches of about `budget` characters; a topic is split only when it alone is bigger. */
export function batches(notes: Note[], usage: Record<string, Usage>, budget = BATCH_CHARS): { topic: string; notes: Note[] }[][] {
	const byTopic = new Map<string, Note[]>();
	for (const note of notes) {
		if (note.topic === THREADS_TOPIC) continue;
		byTopic.set(note.topic, [...(byTopic.get(note.topic) ?? []), note]);
	}
	const out: { topic: string; notes: Note[] }[][] = [];
	let current: { topic: string; notes: Note[] }[] = [];
	let used = 0;
	const flush = () => {
		if (current.length) out.push(current);
		current = [];
		used = 0;
	};
	for (const [topic, list] of [...byTopic].sort(([a], [b]) => a.localeCompare(b))) {
		list.sort((a, b) => a.date - b.date);
		let chunk: Note[] = [];
		let chunkSize = 0;
		const add = (n: Note) => noteForModel(n, usage[n.id]).length + 2;
		const closeChunk = () => {
			if (!chunk.length) return;
			if (used > 0 && used + chunkSize > budget) flush();
			current.push({ topic, notes: chunk });
			used += chunkSize;
			chunk = [];
			chunkSize = 0;
		};
		for (const note of list) {
			const size = add(note);
			if (chunk.length && chunkSize + size > budget) closeChunk();
			chunk.push(note);
			chunkSize += size;
		}
		closeChunk();
	}
	flush();
	return out;
}

const SYSTEM = `You tidy the long-term notes of Winku, a small desktop assistant, about its user. You read the notes and propose merges, rewrites and removals. Reply with one JSON object and nothing else: no prose and no code fence.`;

export function consolidatePrompt(groups: { topic: string; notes: Note[] }[], usage: Record<string, Usage>, today: string): string {
	const shown = groups
		.map((g) => `<topic name="${g.topic}">\n${g.notes.map((n) => noteForModel(n, usage[n.id])).join("\n\n")}\n</topic>`)
		.join("\n\n");
	return `Today is ${today}. These are the assistant's notes, topic by topic, oldest first. Each shows its id, date, whether it is important, how often it was recalled into a message and used by the reply, and when it was last used.

${shown}

Propose changes:
- merge: notes that say the same thing, or that are fragments of one subject, become one note. Give the ids (two or more, from anywhere in the list above), the topic slug for the merged note, a title of a few words and the content as one to four sentences that make sense on their own. Keep every fact, date and number worth keeping; keep the newest version where two notes disagree.
- rewrite: a note that a later note made out of date, or that is wordy, gets one corrected, tighter version: its id, a title and the content. Never add a fact that no note states.
- forget: notes that are no longer worth keeping: finished one-offs, things clearly superseded, trivia. Only old notes that were never useful are accepted; the app refuses important or recent ones, so don't argue for them.

Do nothing to notes that are fine. Don't merge unrelated notes. A note appears in at most one change. Notes marked (cut) can only be forgotten. Use empty arrays where nothing changes.

Reply in exactly this shape:
{"merge":[{"ids":["…","…"],"topic":"…","title":"…","content":"…"}],"rewrite":[{"id":"…","title":"…","content":"…"}],"forget":[{"id":"…"}]}`;
}

// ───────────────────────────── runner ─────────────────────────────

const sha = (text: string | null): string | null => (text === null ? null : createHash("sha1").update(text).digest("hex"));

export class Consolidator {
	private readonly statePath: string;
	private readonly logPath: string;
	private readonly backupDir: string;
	private active = false;

	constructor(
		dataDir: string,
		private readonly store: () => MemoryStore,
		private readonly usage: () => MemoryUsage,
		private readonly now: () => Date = () => new Date(),
	) {
		this.statePath = join(dataDir, "engine", "memory-consolidate.json");
		this.logPath = join(dataDir, "engine", "memory-consolidate.jsonl");
		this.backupDir = join(dataDir, "engine", "memory-consolidate");
	}

	get running(): boolean {
		return this.active;
	}

	get lastRun(): number | null {
		return this.readState().lastRun;
	}

	/**
	 * Whether the weekly pass is due. The first call, with no pass ever made, starts the clock instead:
	 * a memory that has only just begun has nothing to consolidate yet.
	 */
	due(): boolean {
		const last = this.lastRun;
		if (last === null) {
			this.writeState({ lastRun: this.now().getTime() });
			return false;
		}
		return this.now().getTime() - last >= CONSOLIDATE_EVERY_MS;
	}

	private readState(): State {
		try {
			const data = JSON.parse(readFileSync(this.statePath, "utf8")) as Partial<State>;
			return { lastRun: typeof data.lastRun === "number" ? data.lastRun : null };
		} catch {
			return { lastRun: null };
		}
	}

	private writeState(state: State): void {
		mkdirSync(join(this.statePath, ".."), { recursive: true });
		const tmp = `${this.statePath}.tmp`;
		writeFileSync(tmp, `${JSON.stringify(state)}\n`);
		renameSync(tmp, this.statePath);
	}

	private readLog(): (ConsolidateRun | { type: "undone"; backup: string })[] {
		let text = "";
		try {
			text = readFileSync(this.logPath, "utf8");
		} catch {
			return [];
		}
		const lines: (ConsolidateRun | { type: "undone"; backup: string })[] = [];
		for (const raw of text.split("\n")) {
			if (!raw.trim()) continue;
			try {
				lines.push(JSON.parse(raw));
			} catch {
				// A torn line.
			}
		}
		return lines;
	}

	/** What Settings shows: the last pass, and whether it can still be undone. */
	last(): ConsolidateSummary | null {
		const log = this.readLog();
		const undone = new Set(log.flatMap((l) => ("type" in l ? [l.backup] : [])));
		const runs = log.filter((l): l is ConsolidateRun => !("type" in l));
		const run = runs[runs.length - 1];
		if (!run) return null;
		const isUndone = !!run.backup && undone.has(run.backup);
		return { ...run, undone: isUndone, undoable: !!run.backup && !isUndone && existsSync(join(this.backupDir, run.backup, "manifest.json")) };
	}

	reset(): void {
		rmSync(this.statePath, { force: true });
		rmSync(this.logPath, { force: true });
		rmSync(this.backupDir, { recursive: true, force: true });
	}

	/** Run a pass. Resolves with its record, or null when there was nothing to review. Throws when the model fails (nothing is written then). */
	async run(model: () => TidyModel, reason: ConsolidateReason): Promise<ConsolidateRun | null> {
		if (this.active) throw new Error("A consolidation is already running");
		this.active = true;
		try {
			return await this.pass(model(), reason);
		} finally {
			this.active = false;
		}
	}

	private async ask(setup: TidyModel, prompt: string): Promise<ConsolidatePlan> {
		const request: Context = { systemPrompt: SYSTEM, messages: [{ role: "user", content: prompt, timestamp: Date.now() }] };
		const stream = setup.runtime.streamSimple(setup.model, request, {
			sessionId: "consolidate",
			...(setup.thinking !== "off" ? { reasoning: setup.thinking } : {}),
		});
		let text = "";
		for await (const event of stream) if (event.type === "text_delta") text += event.delta;
		const message = await stream.result();
		if (message.stopReason === "error") throw new Error(message.errorMessage ?? "The model returned an error");
		if (!text.trim()) text = textOf(message.content);
		return parsePlan(text);
	}

	private async pass(setup: TidyModel, reason: ConsolidateReason): Promise<ConsolidateRun | null> {
		const store = this.store();
		const now = this.now().getTime();
		const usage = this.usage().all();
		const all = store.notes().filter((n) => n.topic !== THREADS_TOPIC);
		if (!all.length) return null;
		const today = day(now);
		// Ask for every batch first; nothing is written unless all of them answer.
		const plans: { shown: Map<string, Note>; plan: ConsolidatePlan }[] = [];
		for (const batch of batches(all, usage)) {
			const shown = new Map(batch.flatMap((g) => g.notes).map((n) => [n.id, n]));
			plans.push({ shown, plan: await this.ask(setup, consolidatePrompt(batch, usage, today)) });
		}

		const run: ConsolidateRun = { at: now, reason, backup: "", merged: [], rewritten: [], forgotten: [], refused: [] };
		type Planned =
			| { kind: "merge"; notes: Note[]; op: MergeOp; topic: string }
			| { kind: "rewrite"; note: Note; op: RewriteOp }
			| { kind: "forget"; note: Note };
		const planned: Planned[] = [];
		const claimed = new Set<string>();
		const item = (n: Note): ConsolidateItem => ({ topic: n.topic, title: n.title });
		const tooLong = (n: Note) => n.body.replace(/\s+/g, " ").trim().length > BODY_SHOWN;
		for (const { shown, plan } of plans) {
			const take = (op: "merge" | "rewrite" | "forget", id: string): Note | undefined => {
				const note = shown.get(id);
				if (!note) run.refused.push({ op, id, reason: "no such note" });
				else if (claimed.has(id)) run.refused.push({ op, id, reason: "already part of another change" });
				else return note;
				return undefined;
			};
			for (const op of plan.merge) {
				let topic: string;
				try {
					topic = topicSlug(op.topic);
					if (topic === THREADS_TOPIC) throw new Error("threads.md is not for notes");
				} catch {
					for (const id of op.ids) run.refused.push({ op: "merge", id, reason: "bad topic name" });
					continue;
				}
				const notes = op.ids.map((id) => take("merge", id)).filter((n): n is Note => !!n);
				const long = notes.find(tooLong);
				if (long) {
					for (const n of notes) run.refused.push({ op: "merge", id: n.id, reason: "a note in the merge is longer than what the model saw" });
					continue;
				}
				if (notes.length < 2) {
					for (const n of notes) run.refused.push({ op: "merge", id: n.id, reason: "fewer than two notes to merge" });
					continue;
				}
				for (const n of notes) claimed.add(n.id);
				planned.push({ kind: "merge", notes, op, topic });
			}
			for (const op of plan.rewrite) {
				const note = take("rewrite", op.id);
				if (!note) continue;
				if (tooLong(note)) {
					run.refused.push({ op: "rewrite", id: op.id, reason: "longer than what the model saw" });
					continue;
				}
				claimed.add(note.id);
				planned.push({ kind: "rewrite", note, op });
			}
			for (const op of plan.forget) {
				const note = take("forget", op.id);
				if (!note) continue;
				const refusal = forgetRefusal(note, usage[note.id], now);
				if (refusal) {
					run.refused.push({ op: "forget", id: op.id, reason: refusal });
					continue;
				}
				claimed.add(note.id);
				planned.push({ kind: "forget", note });
			}
		}

		this.writeState({ lastRun: now });
		if (!planned.length) {
			if (run.refused.length) this.log(run);
			return run;
		}

		// Back up every topic file the pass will touch.
		const touched = new Set<string>();
		for (const p of planned) {
			if (p.kind === "merge") {
				touched.add(p.topic);
				for (const n of p.notes) touched.add(n.topic);
			} else touched.add(p.note.topic);
		}
		const backup = this.now().toISOString().replace(/[:.]/g, "-");
		const dir = join(this.backupDir, backup);
		mkdirSync(dir, { recursive: true });
		const manifest: Manifest = { files: {} };
		for (const slug of touched) {
			const text = store.topicText(slug);
			manifest.files[slug] = { before: text !== null, after: null };
			if (text !== null) writeFileSync(join(dir, `${slug}.md`), text);
		}
		run.backup = backup;

		// Write. Notes are found again by id in the files as they are now (they may have been edited since they were shown).
		const sectionOf = (title: string, content: string, date: number, important: boolean): string => dateSection(title, content, new Date(date), important);
		const findNote = (slug: string, id: string): Note | undefined => parseNotes(slug, store.topicText(slug) ?? "", 0).find((n) => n.id === id);
		for (const p of planned) {
			if (p.kind === "forget") {
				const text = store.topicText(p.note.topic);
				const next = text === null ? undefined : removeNote(p.note.topic, text, p.note.id);
				if (next === undefined) continue;
				store.setTopicText(p.note.topic, next);
				run.forgotten.push(item(p.note));
			} else if (p.kind === "rewrite") {
				const text = store.topicText(p.note.topic);
				const section = sectionOf(p.op.title, p.op.content, p.note.date, p.note.important);
				const next = text === null ? undefined : replaceNote(p.note.topic, text, p.note.id, section);
				if (next === undefined) continue;
				store.setTopicText(p.note.topic, next);
				const into = parseNotes(p.note.topic, section, 0)[0] as Note;
				this.usage().inherit([p.note.id], into.id);
				run.rewritten.push({ from: item(p.note), into: item(into) });
			} else {
				const present = p.notes.filter((n) => findNote(n.topic, n.id));
				if (present.length < 2) continue;
				const date = Math.max(...present.map((n) => n.date));
				const section = sectionOf(p.op.title, p.op.content, date, present.some((n) => n.important));
				for (const n of present) {
					const next = removeNote(n.topic, store.topicText(n.topic) ?? "", n.id);
					if (next !== undefined) store.setTopicText(n.topic, next);
				}
				const target = store.topicText(p.topic);
				store.setTopicText(p.topic, appendSection(target, p.topic, section));
				const into = parseNotes(p.topic, section, 0)[0] as Note;
				this.usage().inherit(present.map((n) => n.id), into.id);
				run.merged.push({ from: present.map(item), into: item(into) });
			}
		}
		for (const slug of touched) (manifest.files[slug] as { after: string | null }).after = sha(store.topicText(slug));
		writeFileSync(join(dir, "manifest.json"), `${JSON.stringify(manifest)}\n`);
		if (!run.merged.length && !run.rewritten.length && !run.forgotten.length) {
			rmSync(dir, { recursive: true, force: true });
			run.backup = "";
		}
		this.log(run);
		this.prune();
		return run;
	}

	private log(line: ConsolidateRun | { type: "undone"; backup: string }): void {
		mkdirSync(join(this.logPath, ".."), { recursive: true });
		appendFileSync(this.logPath, `${JSON.stringify(line)}\n`);
	}

	/**
	 * Put the notes back as they were before the last pass. A topic file is restored only if it still matches
	 * what the pass wrote; ones edited since are left alone and counted as skipped.
	 */
	undo(): { restored: number; skipped: number } {
		const last = this.last();
		if (!last?.backup) throw new Error("There is no consolidation to undo");
		if (last.undone) throw new Error("That consolidation was undone already");
		const dir = join(this.backupDir, last.backup);
		let manifest: Manifest;
		try {
			manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as Manifest;
		} catch {
			throw new Error("The backup for that consolidation is gone");
		}
		const store = this.store();
		let restored = 0;
		let skipped = 0;
		for (const [slug, info] of Object.entries(manifest.files)) {
			if (sha(store.topicText(slug)) !== info.after) {
				skipped++;
				continue;
			}
			store.setTopicText(slug, info.before ? readFileSync(join(dir, `${slug}.md`), "utf8") : null);
			restored++;
		}
		if (!restored && skipped) throw new Error("Those notes were edited since, so nothing was put back");
		this.log({ type: "undone", backup: last.backup });
		return { restored, skipped };
	}

	/** Backups of passes beyond the newest few aren't kept. */
	prune(keep = 5): void {
		let names: string[] = [];
		try {
			names = readdirSync(this.backupDir).sort();
		} catch {
			return;
		}
		for (const name of names.slice(0, Math.max(0, names.length - keep))) rmSync(join(this.backupDir, name), { recursive: true, force: true });
	}
}
