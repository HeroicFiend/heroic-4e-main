/**
 * Lane D (0.8.315) — export a REAL character from our own builder and keep the .dnd4e, so the
 * offline Character Builder can be given something a person actually built rather than a fixture.
 *
 *   node scripts/cb-verify/export-real-character.mjs [devUrl] [nameFilter]
 *
 * Headless (the maintainer uses this machine while it runs; a sign-in that never finishes headless is reported). Writes the file and
 * a JSON dump of what the SHEET says, so the builder's answer can be compared against it rather than
 * against a memory of it.
 */
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE = process.argv[2] ?? 'http://localhost:5288';
const WANT = process.argv[3] ?? '';
const OUT = resolve('.local/cb-verify');
import { testerAccount } from '../lib/tester-accounts.mjs';
const EMAIL = testerAccount().email;
const PASSWORD = testerAccount().password;

mkdirSync(OUT, { recursive: true });
const log = (...a) => console.log('[export]', ...a);

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1500, height: 950 } });
const page = await ctx.newPage();
page.on('pageerror', e => console.log('[pageerror]', e.message));

await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(3000);
await page.evaluate(() => (window.__pinia ?? window.$pinia)._s.get('auth').openAuthModal());
await page.waitForSelector('input[type=email]', { timeout: 20000 });
await page.fill('input[type=email]', EMAIL);
await page.fill('input[type=password]', PASSWORD);
await page.click('form.email-form button[type=submit]');
await page.waitForTimeout(6000);
log('signed in');

await page.goto(`${BASE}/characters`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(7000);
if (WANT) {
  await page.fill('input[placeholder*="Filter"]', WANT);
  await page.waitForTimeout(2500);
}
await page.screenshot({ path: resolve(OUT, 'r01-characters.png') });

// Row text carries "Level N  <race> <class>"; pick the highest level on screen.
const picked = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('*')].filter(e =>
    e.children.length && /Level \d+/.test(e.textContent ?? '') &&
    [...e.querySelectorAll('button')].some(b => /^Sheet$/.test((b.textContent ?? '').trim())));
  const leaves = rows.filter(e => !rows.some(o => o !== e && e.contains(o)));
  const scored = leaves.map((e, i) => ({
    i, level: parseInt((e.textContent.match(/Level (\d+)/) ?? [])[1] ?? '0', 10),
    text: e.textContent.replace(/\s+/g, ' ').trim().slice(0, 120),
  })).sort((a, b) => b.level - a.level);
  if (!scored.length) return null;
  const best = scored[0];
  leaves[best.i].querySelector('button').click();
  return { chosen: best, all: scored.slice(0, 12) };
});
console.log(JSON.stringify(picked, null, 1));
if (!picked) { await browser.close(); throw new Error('no character rows found'); }
await page.waitForTimeout(9000);
await page.screenshot({ path: resolve(OUT, 'r02-sheet.png') });

// What the SHEET believes, straight out of the composable the exporter reads.
const sheet = await page.evaluate(() => {
  const s = window.__h4eSheet;
  if (!s) return null;
  return JSON.parse(JSON.stringify({
    identity: s.identity, combat: s.combat,
    abilities: s.abilities?.map(a => ({ name: a.name, base: a.base, total: a.total, mod: a.mod })),
    skills: s.skills?.filter(k => k.trained).map(k => ({ name: k.name, total: k.total, autoTrained: k.autoTrained })),
    feats: s.feats?.items?.map(f => f.name),
    powers: Object.fromEntries(Object.entries(s.powersByUsage ?? {}).map(([k, v]) => [k, v.map(p => `${p.name} (L${p.level})`)])),
    raceAbilityBonuses: s.raceAbilityBonuses, abilityIncreases: s.abilityIncreases, classBuild: s.classBuild,
  }));
});
writeFileSync(resolve(OUT, 'r-sheet.json'), JSON.stringify(sheet, null, 2), 'utf8');
log('sheet dump:', sheet ? 'ok' : 'no __h4eSheet hook');

await page.click('text=Export / Print');
await page.waitForTimeout(2000);
await page.screenshot({ path: resolve(OUT, 'r03-export-modal.png') });
const dl = await Promise.all([
  page.waitForEvent('download', { timeout: 60000 }),
  page.click('text=.dnd4e (WotC Format)'),
]).then(r => r[0]);
const target = resolve(OUT, 'REAL_' + dl.suggestedFilename());
await dl.saveAs(target);
log('saved', target);
await browser.close();
