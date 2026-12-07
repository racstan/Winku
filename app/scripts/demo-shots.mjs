// Plays each mock demo (?demo=thinking|tools|reply|long, see ui/src/lib/mock.ts) in headless
// chromium: screenshots at the key moments (thinking open, folded once the answer starts,
// expanded) and one webm video per demo. Start the UI first:  bun run ui:dev
//
//   BASE_URL=http://127.0.0.1:5173 node scripts/demo-shots.mjs [thinking tools reply long]
//
// Output: app/.screenshots/demo/<demo>-<moment>.png and <demo>.webm
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const baseURL = process.env.BASE_URL || "http://127.0.0.1:5173";
const out = path.join(import.meta.dirname, "..", ".screenshots", "demo");
await mkdir(out, { recursive: true });

const wanted = process.argv.slice(2);
const demos = ["thinking", "tools", "reply", "long"].filter((d) => !wanted.length || wanted.includes(d));
const browser = await chromium.launch();

for (const demo of demos) {
	const tmp = path.join(out, `.video-${demo}`);
	await rm(tmp, { recursive: true, force: true });
	const context = await browser.newContext({ viewport: { width: 900, height: 640 }, deviceScaleFactor: 1, recordVideo: { dir: tmp, size: { width: 900, height: 640 } } });
	const page = await context.newPage();
	const shot = (moment) => page.screenshot({ path: path.join(out, `${demo}-${moment}.png`) });
	await page.goto(`${baseURL}/?demo=${demo}`);

	const live = page.locator('[aria-label="Reasoning so far"]');
	await live.waitFor({ timeout: 15_000 });
	await page.waitForTimeout(demo === "long" ? 10_000 : 2500);
	await shot("1-thinking-open");

	if (demo === "tools") {
		await page.locator(".tool.running").first().waitFor({ timeout: 20_000 });
		await shot("2-tool-running");
		await page.locator(".tool.failed").first().waitFor({ timeout: 30_000 });
		await shot("3-tool-failed");
	}
	if (demo === "long") {
		await page.waitForTimeout(17_000);
		await shot("2-thinking-late");
	}

	const fold = page.getByRole("button", { name: /^Reasoning/ });
	await fold.waitFor({ timeout: 45_000 });
	await page.waitForTimeout(demo === "tools" ? 600 : 400);
	await shot("4-folded");
	await fold.click();
	await page.waitForTimeout(250);
	await shot("5-expanded");
	await fold.click();
	await page.locator(".reply").first().waitFor();
	await page.waitForTimeout(1500);
	await shot("6-done");

	const video = page.video();
	await context.close();
	await video?.saveAs(path.join(out, `${demo}.webm`));
	await rm(tmp, { recursive: true, force: true });
	console.log(`${demo}: shots and ${demo}.webm`);
}
await browser.close();
console.log(`saved to ${out}`);
