// Winku's skill files: short playbooks for browser, form, desktop-app and file tasks (observe,
// act, verify, stop and ask). They are compiled into the engine, written to
// <dataDir>\engine\skills\<name>\SKILL.md when a session opens, and listed to the model by pi
// (name, description, path); the model reads one with the read tool when a task matches.
// See docs/research/agent-reliability.md (fix 5).
import type { Skill } from "@earendil-works/pi-coding-agent";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import browser from "./skills/browser.md" with { type: "text" };
import desktopApps from "./skills/desktop-apps.md" with { type: "text" };
import files from "./skills/files.md" with { type: "text" };
import forms from "./skills/forms.md" with { type: "text" };

export const SKILL_TEXTS: readonly string[] = [browser, forms, desktopApps, files];

/** The name and description from a skill file's front matter. */
export function frontMatter(text: string): { name: string; description: string } {
	const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
	const field = (key: string) => new RegExp(`^${key}:\\s*(.+)$`, "m").exec(block)?.[1]?.trim() ?? "";
	const name = field("name");
	const description = field("description");
	if (!name || !description) throw new Error("A skill file needs a name and a description in its front matter.");
	return { name, description };
}

/**
 * Write the skill files under `dir` (only those that changed) and describe them for pi. A file that
 * can't be written is left out rather than listed with a path the model can't read.
 */
export function installSkills(dir: string): Skill[] {
	const skills: Skill[] = [];
	for (const text of SKILL_TEXTS) {
		const { name, description } = frontMatter(text);
		const baseDir = join(dir, name);
		const filePath = join(baseDir, "SKILL.md");
		try {
			let current: string | undefined;
			try {
				current = readFileSync(filePath, "utf8");
			} catch {}
			if (current !== text) {
				mkdirSync(baseDir, { recursive: true });
				writeFileSync(filePath, text);
			}
		} catch {
			continue;
		}
		skills.push({
			name,
			description,
			filePath,
			baseDir,
			sourceInfo: { path: filePath, source: "winku", scope: "temporary", origin: "top-level", baseDir },
			disableModelInvocation: false,
		});
	}
	return skills;
}
