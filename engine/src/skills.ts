// Skills: procedural memory (docs/research/self-learning.md). A skill is skills\<name>\SKILL.md in
// the data folder (Hermes's format: frontmatter name + description, then When to use / Procedure /
// Pitfalls / Verification). The system prompt lists them as "name: description"; skill_read loads
// one; skill_save creates one or patches it by exact text, with Undo like memory_save.
// A few built-in skills ship with the app: read-only, and a user skill of the same name wins.
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import browser from "./skills-builtin/browser.md" with { type: "text" };
import desktopApps from "./skills-builtin/desktop-apps.md" with { type: "text" };
import files from "./skills-builtin/files.md" with { type: "text" };
import forms from "./skills-builtin/forms.md" with { type: "text" };
import type { SkillInfo } from "./protocol.ts";
import { EngineError } from "./runtime.ts";

/** A whole SKILL.md may be this long. */
export const SKILL_MAX_CHARS = 12_000;
export const NAME_MAX = 48;
export const DESCRIPTION_MAX = 200;
/** No more than this many skills of the user's own. */
export const SKILL_MAX_COUNT = 80;

const NAME_PATTERN = /^[a-z0-9][a-z0-9-]*$/;


const BUILTIN: Record<string, string> = { browser, "desktop-apps": desktopApps, files, forms };

/** Name and description from a SKILL.md's frontmatter; undefined when it has none. */
export function parseSkill(text: string): { name: string; description: string; body: string } | undefined {
	const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text.trimStart());
	if (!match) return undefined;
	const field = (key: string) => new RegExp(`^${key}:[ \\t]*(.*)$`, "m").exec(match[1] as string)?.[1]?.trim().replace(/^["']|["']$/g, "") ?? "";
	return { name: field("name"), description: field("description"), body: match[2] as string };
}

export function skillFile(name: string, description: string, body: string): string {
	return `---\nname: ${name}\ndescription: ${description}\n---\n\n${body.trim()}\n`;
}

export function checkName(name: string): string {
	const clean = name.trim().toLowerCase();
	if (!NAME_PATTERN.test(clean) || clean.length > NAME_MAX)
		throw new EngineError(`Skill names are lowercase words joined by dashes, at most ${NAME_MAX} characters (like "excel-charts")`, "engine");
	return clean;
}

function checkDescription(description: string): string {
	const clean = description.replace(/\s+/g, " ").trim();
	if (!clean) throw new EngineError("A skill needs a one-line description of when to use it", "engine");
	if (clean.length > DESCRIPTION_MAX) throw new EngineError(`The description is ${clean.length} characters; keep it under ${DESCRIPTION_MAX}`, "engine");
	return clean;
}

function checkSize(text: string): void {
	if (text.length > SKILL_MAX_CHARS)
		throw new EngineError(`That skill would be ${text.length} characters; the limit is ${SKILL_MAX_CHARS}. Shorten it or fold overlapping parts together.`, "engine");
}

/** One line of engine\skill-undo.jsonl. */
type UndoLine =
	| { type: "save"; saveId: string; sessionId: string; name: string; before: string | null; after: string; at: number }
	| { type: "undone"; saveId: string };

export interface SkillSave {
	saveId: string;
	name: string;
	/** What it did, for the bar: "Learned: excel-charts". */
	title: string;
	created: boolean;
}

export type SkillSaveInput =
	| { action: "create"; name: string; description: string; content: string }
	| { action: "patch"; name: string; oldText: string; newText: string; description?: string };

export class SkillStore {
	private readonly root: string;
	private readonly undoPath: string;
	/** Skills read this run (skill_read, or shown to the reviewer): patching needs one. */
	private readonly seen = new Set<string>();

	constructor(dataDir: string) {
		this.root = join(dataDir, "skills");
		this.undoPath = join(dataDir, "engine", "skill-undo.jsonl");
	}

	private pathOf(name: string): string {
		return join(this.root, name, "SKILL.md");
	}

	private userText(name: string): string | undefined {
		try {
			return readFileSync(this.pathOf(name), "utf8");
		} catch {
			return undefined;
		}
	}

	/** Every skill, built-ins and the user's, sorted by name. A user skill hides a built-in of the same name. */
	list(options: { archived?: boolean } = {}): SkillInfo[] {
		const out = new Map<string, SkillInfo>();
		for (const [name, text] of Object.entries(BUILTIN)) {
			out.set(name, { name, description: parseSkill(text)?.description ?? "", builtin: true, archived: false });
		}
		let entries: string[] = [];
		try {
			entries = readdirSync(this.root, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name);
		} catch {}
		for (const name of entries) {
			const text = this.userText(name);
			const parsed = text ? parseSkill(text) : undefined;
			if (!parsed) continue;
			out.set(name, { name, description: parsed.description, builtin: false, archived: false });
		}
		if (options.archived) {
			try {
				for (const e of readdirSync(join(this.root, ".archive"), { withFileTypes: true })) {
					if (!e.isDirectory()) continue;
					const parsed = parseSkill(readFileSync(join(this.root, ".archive", e.name, "SKILL.md"), "utf8"));
					if (parsed) out.set(`archived:${e.name}`, { name: e.name, description: parsed.description, builtin: false, archived: true });
				}
			} catch {}
		}
		return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
	}

	/** The user's skills only: what a review may change. */
	userCount(): number {
		return this.list().filter((s) => !s.builtin).length;
	}

	/** The whole SKILL.md, or undefined. Counts as read for a later patch. */
	read(name: string): string | undefined {
		const text = this.userText(name) ?? BUILTIN[name];
		if (text !== undefined) this.seen.add(name);
		return text;
	}

	isBuiltinOnly(name: string): boolean {
		return name in BUILTIN && this.userText(name) === undefined;
	}

	private log(line: UndoLine): void {
		mkdirSync(dirname(this.undoPath), { recursive: true });
		appendFileSync(this.undoPath, `${JSON.stringify(line)}\n`);
	}

	private logLines(): UndoLine[] {
		try {
			return readFileSync(this.undoPath, "utf8")
				.split("\n")
				.filter((l) => l.trim())
				.map((l) => JSON.parse(l) as UndoLine);
		} catch {
			return [];
		}
	}

	private write(name: string, text: string): void {
		const file = this.pathOf(name);
		mkdirSync(dirname(file), { recursive: true });
		const tmp = `${file}.tmp`;
		writeFileSync(tmp, text);
		renameSync(tmp, file);
	}

	/** Create a skill, or patch one by exact text. Built-ins can't be patched (a user copy of one can). */
	save(input: SkillSaveInput, sessionId: string): SkillSave {
		const name = checkName(input.name);
		const before = this.userText(name) ?? null;
		let after: string;
		if (input.action === "create") {
			if (before !== null || name in BUILTIN) throw new EngineError(`There is already a skill named "${name}". Read it and patch it instead.`, "engine");
			if (this.userCount() >= SKILL_MAX_COUNT) throw new EngineError(`There are already ${SKILL_MAX_COUNT} skills. Patch or fold one into another instead of adding more.`, "engine");
			after = skillFile(name, checkDescription(input.description), input.content);
		} else {
			if (before === null) throw new EngineError(name in BUILTIN ? `"${name}" is built in and can't be changed. Create a skill with a more specific name instead.` : `No skill named "${name}"`, "engine");
			if (!this.seen.has(name)) throw new EngineError(`Read "${name}" with skill_read before changing it.`, "engine");
			if (!input.oldText) throw new EngineError("oldText is empty", "engine");
			const first = before.indexOf(input.oldText);
			if (first < 0) throw new EngineError("oldText isn't in the skill. Read it again and copy the text exactly.", "engine");
			if (before.indexOf(input.oldText, first + 1) >= 0) throw new EngineError("oldText appears more than once. Include more surrounding text so it is unique.", "engine");
			after = before.slice(0, first) + input.newText + before.slice(first + input.oldText.length);
			const parsed = parseSkill(after);
			if (!parsed || parsed.name !== name) throw new EngineError("The change broke the skill's name line. Leave the frontmatter's name as it is.", "engine");
			if (input.description) after = skillFile(name, checkDescription(input.description), parsed.body);
			else checkDescription(parsed.description);
		}
		checkSize(after);
		this.write(name, after);
		const saveId = randomUUID();
		this.log({ type: "save", saveId, sessionId, name, before, after, at: Date.now() });
		return { saveId, name, title: `${before === null ? "Learned" : "Updated"}: ${name}`, created: before === null };
	}

	/** Undo one save: the skill goes back as it was (or is removed, if it was new). */
	undo(saveId: string): void {
		const lines = this.logLines();
		const save = lines.find((l): l is Extract<UndoLine, { type: "save" }> => l.type === "save" && l.saveId === saveId);
		if (!save) throw new EngineError("Nothing to undo", "engine");
		if (lines.some((l) => l.type === "undone" && l.saveId === saveId)) throw new EngineError("Already undone", "engine");
		const now = this.userText(save.name);
		if (now !== undefined && now !== save.after) throw new EngineError("That skill changed after this. Edit it in Settings instead.", "engine");
		if (save.before === null) rmSync(join(this.root, save.name), { recursive: true, force: true });
		else this.write(save.name, save.before);
		this.log({ type: "undone", saveId });
	}

	/** Whether this saveId belongs to a skill save. */
	owns(saveId: string): boolean {
		return this.logLines().some((l) => l.type === "save" && l.saveId === saveId);
	}

	undone(): Set<string> {
		return new Set(this.logLines().flatMap((l) => (l.type === "undone" ? [l.saveId] : [])));
	}

	/** Settings: replace a skill's whole text. Needs valid frontmatter with the same name. */
	setText(name: string, text: string): void {
		const clean = checkName(name);
		const parsed = parseSkill(text);
		if (!parsed || parsed.name !== clean) throw new EngineError(`The text must start with a --- block that has "name: ${clean}" and a description`, "engine");
		checkDescription(parsed.description);
		checkSize(text);
		this.write(clean, text.endsWith("\n") ? text : `${text}\n`);
	}

	/** Settings: move a skill to skills\.archive (never deleted). A built-in can't be archived. */
	archive(name: string): void {
		const clean = checkName(name);
		if (this.userText(clean) === undefined) throw new EngineError(name in BUILTIN ? "Built-in skills can't be archived" : `No skill named "${clean}"`, "engine");
		const to = join(this.root, ".archive", clean);
		rmSync(to, { recursive: true, force: true });
		mkdirSync(dirname(to), { recursive: true });
		renameSync(join(this.root, clean), to);
	}

	unarchive(name: string): void {
		const clean = checkName(name);
		const from = join(this.root, ".archive", clean);
		if (!existsSync(from)) throw new EngineError(`No archived skill named "${clean}"`, "engine");
		if (existsSync(join(this.root, clean))) throw new EngineError(`There is already a skill named "${clean}"`, "engine");
		renameSync(from, join(this.root, clean));
	}

	/** Forget everything read so far (a new run). */
	forgetSeen(): void {
		this.seen.clear();
	}
}

/** What skill_save's tool result says; the transcript reads `details` back. */
export interface SkillSaveDetails {
	saveId: string;
	title: string;
	topic: string;
}

export function skillTools(store: () => SkillStore, sessionId: () => string, onSaved: (save: SkillSave) => void) {
	const read = defineTool({
		name: "skill_read",
		label: "Read skill",
		description:
			"Load one skill from <skills> in full: the steps for a kind of task, with the mistakes to avoid. " +
			"Do this before starting any task a skill's description even partly covers, and follow it.",
		parameters: Type.Object({ name: Type.String({ description: 'The skill name, as listed in <skills>, e.g. "desktop-apps"' }) }),
		async execute(_id, params) {
			const text = store().read(params.name.trim());
			if (text === undefined) throw new EngineError(`No skill named "${params.name}". The names are listed in <skills>.`, "engine");
			return { content: [{ type: "text", text }], details: undefined };
		},
	});
	const save = defineTool({
		name: "skill_save",
		label: "Save skill",
		description:
			"Keep a way of doing a kind of task for next time, or fix one that turned out wrong or missing something. " +
			"Use it after a task that took trial and error, or when the user corrected how you did something. " +
			"Names are for a kind of task ('excel-charts', 'saving-in-paint'), never one occurrence. Patch a skill that already covers it before creating a new one. " +
			"action create: name, description (one line: when to use it) and content (sections When to use, Procedure, Pitfalls, Verification). " +
			"action patch: name, oldText (exact text from the skill, read it first with skill_read) and newText. " +
			"A pitfall is one general rule and one clause of why. Never save a missing program or key, a claim that a tool doesn't work, or a dead end. " +
			'The user sees a "Learned" note and can undo it.',
		parameters: Type.Object({
			action: Type.Union([Type.Literal("create"), Type.Literal("patch")]),
			name: Type.String({ description: "Lowercase words joined by dashes" }),
			description: Type.Optional(Type.String({ description: "create: one line saying when to use the skill. patch: only to change it." })),
			content: Type.Optional(Type.String({ description: "create: the skill's text after the frontmatter" })),
			oldText: Type.Optional(Type.String({ description: "patch: the exact text to replace" })),
			newText: Type.Optional(Type.String({ description: "patch: its replacement" })),
		}),
		async execute(_id, params) {
			const input: SkillSaveInput =
				params.action === "create"
					? { action: "create", name: params.name, description: params.description ?? "", content: params.content ?? "" }
					: { action: "patch", name: params.name, oldText: params.oldText ?? "", newText: params.newText ?? "", ...(params.description ? { description: params.description } : {}) };
			if (input.action === "create" && !input.content.trim()) throw new EngineError("content is empty", "engine");
			const result = store().save(input, sessionId());
			onSaved(result);
			const details: SkillSaveDetails = { saveId: result.saveId, title: result.title, topic: result.name };
			return { content: [{ type: "text", text: `${result.title} (skills/${result.name}/SKILL.md).` }], details };
		},
	});
	return [read, save];
}
