// Records headless videos of the eye gallery's sequence player (listening, drawing, mood changes,
// waking) and of the mock app opening and closing. Start the UI first:  bun run ui:dev
//
//   BASE_URL=http://127.0.0.1:5173 node scripts/life-video.mjs
//
// Output: app/.screenshots/life/<name>.webm and a few .png shots.
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const baseURL = process.env.BASE_URL || "http://127.0.0.1:5173";
const out = path.join(import.meta.dirname, "..", ".screenshots", "life");
await mkdir(out, { recursive: true });
const browser = await chromium.launch();

async function record(name, url, play, size = { width: 900, height: 640 }) {
	const tmp = path.join(out, `.v-${name}`);
	await rm(tmp, { recursive: true, force: true });
	const context = await browser.newContext({ viewport: size, recordVideo: { dir: tmp, size } });
	const page = await context.newPage();
	await page.goto(`${baseURL}${url}`);
	await page.waitForTimeout(800);
	await play(page, (m) => page.screenshot({ path: path.join(out, `${name}-${m}.png`) }));
	const video = page.video();
	await context.close();
	await video?.saveAs(path.join(out, `${name}.webm`));
	await rm(tmp, { recursive: true, force: true });
	console.log(name);
}

const click = (page, label) => page.getByRole("button", { name: label, exact: true }).click();

await record("gallery-listening-drawing-moods", "/eyes.html", async (page, shot) => {
	await click(page, "Listening");
	await page.waitForTimeout(1500);
	await shot("listening");
	await page.waitForTimeout(1500);
	await click(page, "Drawing a visual");
	await page.waitForTimeout(2000);
	await shot("drawing");
	await page.waitForTimeout(2500);
	for (const label of ["Reply lands (no tag)", "User says thanks", "User is sad (no tag)", "Long run succeeds (proud)", "Fall asleep, wake up"]) {
		await click(page, label);
		await page.waitForTimeout(3200);
	}
});

await record("app-open-close-thinking-speaking", "/?demo=thinking&noauto", async (page, shot) => {
	await page.waitForTimeout(500);
	await shot("closed");
	await page.keyboard.press("Tab");
	await page.keyboard.press("Enter");
	await page.waitForTimeout(1200);
	await shot("opened");
	await page.keyboard.type("hello");
	await page.keyboard.press("Enter");
	await page.waitForTimeout(6000);
	await shot("thinking");
	await page.waitForTimeout(6000);
	await shot("speaking");
	await page.keyboard.press("Escape");
	await page.waitForTimeout(1500);
	await shot("closed-again");
});
// Close-ups: a small viewport so the bar fills the picture.
for (const demo of ["thinking", "tools"]) {
	await record(`closeup-${demo}`, `/?demo=${demo}`, async (page, shot) => {
		await page.waitForTimeout(4000);
		await shot("thinking");
		await page.waitForTimeout(demo === "tools" ? 14000 : 6000);
		await shot("later");
	}, { width: 460, height: 300 });
}
await browser.close();
