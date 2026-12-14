#!/usr/bin/env node
/**
 * Responsive screenshot harness for Heroic 4e.
 * Captures every route at 4 breakpoints (375, 768, 1024, 1440).
 *
 * Usage:
 *   node scripts/responsive-shots.mjs                    # against localhost:5173
 *   node scripts/responsive-shots.mjs --base=<address>   # against any address
 *   node scripts/responsive-shots.mjs --site             # against the deployed site (npm run shots:prod): SITE_ORIGIN
 *                                                        # from the site settings (scripts/lib/site-settings.mjs);
 *                                                        # without it, stops before opening a browser
 *
 * Output: docs/responsive-polish/screens/<route-slug>/<width>.png
 *
 * Requires: npm install -D playwright @playwright/test && npx playwright install chromium
 */

import { chromium } from 'playwright';
import { mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { requireSiteOrigin } from './lib/site-settings.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

// Parse --base flag
const baseArg = process.argv.find(a => a.startsWith('--base='));
const BASE = baseArg ? baseArg.split('=')[1]
  : process.argv.includes('--site') ? requireSiteOrigin('responsive-shots --site (it photographs the deployed site)')
  : 'http://localhost:5173';

const WIDTHS = [375, 768, 1024, 1440];
const HEIGHT = 900;

// Routes to capture — covers every user-facing page.
// Parameterized routes use example values that should render something
// (even if it's "not found" — we still want to see the layout).
const ROUTES = [
  '/',
  '/compendium',
  '/compendium/power',
  '/builder',
  '/builder/class',
  '/builder/race',
  '/builder/abilities',
  '/builder/skills',
  '/builder/powers',
  '/builder/feats',
  '/builder/equipment',
  '/builder/details',
  '/sheet',
  '/characters',
  '/homebrew',
  '/community',
  '/campaigns',
  '/monster-builder',
  '/dm-tools/map-editor',
  '/bugs',
  '/bugs/new',
  '/profile',
  '/my-content',
  '/changelog',
  '/content-policy',
];

function slugify(route) {
  return route.replace(/^\//, '').replace(/\//g, '--') || 'root';
}

async function main() {
  console.log(`Capturing screenshots against ${BASE}`);
  console.log(`Routes: ${ROUTES.length}, Widths: ${WIDTHS.join(', ')}`);

  const outDir = join(ROOT, 'docs', 'responsive-polish', 'screens');
  mkdirSync(outDir, { recursive: true });

  const browser = await chromium.launch({ headless: true });
  let captured = 0;

  for (const route of ROUTES) {
    const slug = slugify(route);
    const routeDir = join(outDir, slug);
    mkdirSync(routeDir, { recursive: true });

    for (const width of WIDTHS) {
      const context = await browser.newContext({
        viewport: { width, height: HEIGHT },
        deviceScaleFactor: 1,
        colorScheme: 'dark',
      });
      const page = await context.newPage();

      try {
        await page.goto(`${BASE}${route}`, {
          waitUntil: 'networkidle',
          timeout: 15000,
        });
        // Wait a beat for Vue transitions and lazy images
        await page.waitForTimeout(500);
      } catch (e) {
        console.warn(`  ⚠  Timeout on ${route} @ ${width}px — capturing anyway`);
      }

      const outPath = join(routeDir, `${width}.png`);
      await page.screenshot({ path: outPath, fullPage: true });
      captured++;

      await context.close();
      process.stdout.write(`\r  ${captured}/${ROUTES.length * WIDTHS.length} captured`);
    }
  }

  await browser.close();
  console.log(`\nDone! ${captured} screenshots saved to docs/responsive-polish/screens/`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
