// Usage counts (SPEC §9 Usage, ADR 0006): per note, how often recall sent it and how often the
// reply then used it. Lives in engine\memory-usage.json, only affects ranking and consolidation,
// and is lost harmlessly when deleted. Ids are hashes of the note's text, so a note that is edited,
// merged or rewritten gets a new id and inherits the counts of the notes it replaced (inherit).
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { stripMood } from "./mood.ts";
import { keywords, type Usage } from "./recall.ts";
import { splitSay } from "./say.ts";
import { textOf } from "./thread.ts";

export type UsageMap = Record<string, Usage>;

/** A reply uses a note when it shares at least this many of the note's keywords that the user's message lacks. */
export const USED_MIN_WORDS = 2;
const BLANK: Usage = { recalled: 0, used: 0, lastRecalled: null, lastUsed: null };

/** Whether `reply` used the note: it shares at least USED_MIN_WORDS distinctive keywords of it that the user's message doesn't contain. */
export function replyUsedNote(note: { title: string; body: string }, reply: string, userMessage: string): boolean {
	const said = new Set(wordsOf(userMessage));
	const replied = new Set(wordsOf(reply));
	let hits = 0;
	for (const word of keywords(`${note.title}\n${note.body}`)) {
		if (word.length > 0 && !said.has(word) && replied.has(word) && ++hits >= USED_MIN_WORDS) return true;
	}
	return false;
}

function wordsOf(text: string): string[] {
	return text.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [];
}

/** The text of the last assistant message in a thread, as the user read it (no mood tag, no <say> markup). */
export function lastAssistantText(entries: { type: string; message?: unknown }[]): string {
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		if (entry?.type !== "message") continue;
		const message = entry.message as { role: string; content?: unknown };
		if (message.role !== "assistant") continue;
		const split = splitSay(stripMood(textOf(message.content)).text);
		const text = `${split.text} ${split.said.join(" ")}`.trim();
		if (text) return text;
	}
	return "";
}

function isCount(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export class MemoryUsage {
	readonly path: string;

	constructor(
		dataDir: string,
		private readonly now: () => number = Date.now,
	) {
		this.path = join(dataDir, "engine", "memory-usage.json");
	}

	all(): UsageMap {
		try {
			const data = JSON.parse(readFileSync(this.path, "utf8")) as unknown;
			if (!data || typeof data !== "object" || Array.isArray(data)) return {};
			const out: UsageMap = {};
			for (const [id, raw] of Object.entries(data)) {
				const u = raw as Partial<Usage> | null;
				if (!u || typeof u !== "object") continue;
				out[id] = {
					recalled: isCount(u.recalled) ? u.recalled : 0,
					used: isCount(u.used) ? u.used : 0,
					lastRecalled: isCount(u.lastRecalled) ? u.lastRecalled : null,
					lastUsed: isCount(u.lastUsed) ? u.lastUsed : null,
				};
			}
			return out;
		} catch {
			return {};
		}
	}

	get(id: string): Usage | undefined {
		return this.all()[id];
	}

	private write(map: UsageMap): void {
		mkdirSync(dirname(this.path), { recursive: true });
		const tmp = `${this.path}.tmp`;
		writeFileSync(tmp, `${JSON.stringify(map)}\n`);
		renameSync(tmp, this.path);
	}

	/** Recall put these notes into a message. */
	recordRecalled(ids: string[]): void {
		if (!ids.length) return;
		const map = this.all();
		const at = this.now();
		for (const id of ids) {
			const u = map[id] ?? { ...BLANK };
			map[id] = { ...u, recalled: u.recalled + 1, lastRecalled: at };
		}
		this.write(map);
	}

	/** The reply used these notes. */
	recordUsed(ids: string[]): void {
		if (!ids.length) return;
		const map = this.all();
		const at = this.now();
		for (const id of ids) {
			const u = map[id] ?? { ...BLANK };
			map[id] = { ...u, used: u.used + 1, lastUsed: at };
		}
		this.write(map);
	}

	/** `to` takes the summed counts of `from` (and its own), and the `from` entries go. */
	inherit(from: string[], to: string): void {
		const map = this.all();
		const sources = [...new Set([...from, to])].flatMap((id) => (map[id] ? [map[id] as Usage] : []));
		if (!sources.length) return;
		const latest = (pick: (u: Usage) => number | null) => sources.reduce<number | null>((best, u) => Math.max(best ?? 0, pick(u) ?? 0) || best, null);
		const merged: Usage = {
			recalled: sources.reduce((n, u) => n + u.recalled, 0),
			used: sources.reduce((n, u) => n + u.used, 0),
			lastRecalled: latest((u) => u.lastRecalled),
			lastUsed: latest((u) => u.lastUsed),
		};
		for (const id of from) delete map[id];
		map[to] = merged;
		this.write(map);
	}

	reset(): void {
		rmSync(this.path, { force: true });
	}
}
