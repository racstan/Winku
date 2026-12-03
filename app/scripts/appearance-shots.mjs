// Screenshots of every Appearance style (Settings > Appearance, SPEC §4) from the eyes gallery,
// on the browser mock: one picture per row (hair, mustache, beard), on Midnight and Snow, plus the
// Settings page's three tabs. Start the UI first:  bun run ui:dev
//
//   node scripts/appearance-shots.mjs [hairhex]
//   BASE_URL=http://127.0.0.1:5173 node scripts/appearance-shots.mjs 3a2720
//
// Output: app/.screenshots/appearance/<part>.png and settings-<tab>.png
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const baseURL = process.env.BASE_URL || "http://127.0.0.1:5173";
const hex = process.argv[2];
const out = path.join(import.meta.dirname, "..", ".screenshots", "appearance");
await mkdir(out, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
await page.goto(`${baseURL}/eyes.html${hex ? `?hairhex=${hex}` : ""}`);
for (const part of ["hair", "mustache", "beard"]) {
	const row = page.locator(`[data-shot="${part}"]`);
	await row.scrollIntoViewIfNeeded();
	await row.screenshot({ path: path.join(out, `${part}${hex ? `-${hex}` : ""}.png`) });
}

// Settings > Appearance, each tab, with a few parts picked so the preview shows them.
await page.setViewportSize({ width: 860, height: 900 });
await page.goto(`${baseURL}/settings.html?hair=swept&mustache=classic&beard=goatee&lashes=feminine&brows=natural#appearance`);
for (const tab of ["Hair", "Eyes", "Face"]) {
	await page.getByRole("tab", { name: tab }).click();
	await page.waitForTimeout(150);
	await page.locator("main, .content").first().screenshot({ path: path.join(out, `settings-${tab.toLowerCase()}.png`) });
}
await browser.close();
console.log(`saved to ${out}`);
