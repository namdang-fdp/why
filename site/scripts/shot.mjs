// Screenshots the app's browser preview (gui/ui replaying fixtures/mock.json) for the hero image.
// Serve gui/ui first:  python3 -m http.server 4790 --bind 127.0.0.1  (from gui/ui)
// Then:                node scripts/shot.mjs [file to open]
import { chromium } from "playwright-core";
import { fileURLToPath } from "node:url";

const open = process.argv[2] ?? "internal/risk/risk_test.go";
const out = fileURLToPath(new URL("../src/assets/shots/hero.png", import.meta.url));
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});
await page.goto("http://127.0.0.1:4790/#repo");
await page.waitForTimeout(1200);
const file = page.getByText(open.split("/").at(-1), { exact: true }).first();
if (await file.count()) await file.click();
await page.waitForTimeout(800);
await page.screenshot({ path: out });
await browser.close();
console.log(out);
