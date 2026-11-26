// The bundled skill files (src/skills.ts): front matter, install, and what they promise.
import { afterAll, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { frontMatter, installSkills, SKILL_TEXTS } from "../src/skills.ts";
import { removeTempDirs, tempDir } from "./harness.ts";

afterAll(removeTempDirs);

test("every skill has a name and a description, and the names are unique", () => {
	const names = SKILL_TEXTS.map((text) => frontMatter(text).name);
	expect(names).toEqual(["browser", "forms", "desktop-apps", "files"]);
	for (const text of SKILL_TEXTS) expect(frontMatter(text).description.length).toBeGreaterThan(40);
	expect(() => frontMatter("no front matter")).toThrow();
});

test("each skill covers observe, act, verify and stop-and-ask", () => {
	for (const text of SKILL_TEXTS) {
		const lower = text.toLowerCase();
		expect(lower).toContain("when it doesn't work");
		expect(lower).toMatch(/ask/);
		expect(lower).toMatch(/finish/);
	}
});

test("installing writes the files once and lists them with readable paths", () => {
	const dir = tempDir("winku-skills-");
	const skills = installSkills(dir);
	expect(skills.map((s) => s.name)).toEqual(["browser", "forms", "desktop-apps", "files"]);
	for (const skill of skills) {
		expect(skill.filePath).toBe(join(dir, skill.name, "SKILL.md"));
		expect(readFileSync(skill.filePath, "utf8")).toBe(SKILL_TEXTS[skills.indexOf(skill)] as string);
		expect(skill.disableModelInvocation).toBe(false);
	}
	// A file edited on disk is put back as shipped.
	const browser = skills[0]?.filePath as string;
	writeFileSync(browser, "changed");
	installSkills(dir);
	expect(readFileSync(browser, "utf8")).toBe(SKILL_TEXTS[0] as string);
});
