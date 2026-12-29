// Draws decals.html to work/decals.png. Needs `npm install` first, for the font, and Playwright.
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const work = process.env.KEF_WORK ?? fileURLToPath(new URL('work', import.meta.url));
mkdirSync(work, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
await page.goto(new URL('decals.html', import.meta.url).href);
await page.waitForTimeout(400);
await page.screenshot({ path: `${work}/decals.png`, omitBackground: true });
await browser.close();
