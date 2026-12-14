/**
 * After importing a .dnd4e, list the choices the builder still shows as open — the "N choices remaining"
 * and the "!" step badges a user sees. Same rule as composables/usePendingSelections.ts (dedicated Power /
 * Feat / Skill Training slots excluded, field-backed types resolved by their store fields).
 *
 *   node scripts/cb-verify/open-choices.mjs <devUrl> <file.dnd4e> [...]
 */
import { chromium } from 'playwright';

const [BASE, ...FILES] = process.argv.slice(2);
const browser = await chromium.launch({ headless: true });
for (const file of FILES) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
  await page.goto(`${BASE}/builder`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(5000);
  await page.setInputFiles('input[type=file][accept*=".dnd4e"]', file);
  await page.waitForFunction(() => document.querySelector('#app')?.__vue_app__?.config.globalProperties.$pinia._s.get('builder-v3')?.className, null, { timeout: 90000 });
  await page.waitForTimeout(10000);
  const open = await page.evaluate(() => {
    const s = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('builder-v3');
    const rc = s.resolvedChoices;
    const fieldResolved = {
      Race: !!s.raceInternalId, Class: !!s.classInternalId, 'Paragon Path': !!s.paragonPathInternalId,
      'Epic Destiny': !!s.epicDestinyInternalId, Theme: !!s.themeName, Background: !!s.backgroundName, Deity: !!s.deityName,
      Alignment: true, Gender: true, Build: true,
    };
    const out = [];
    for (const sel of s.pendingSelections) {
      if (['Power', 'Feat', 'Skill Training'].includes(sel.selectionType) && !(sel.selectionType === 'Power' && sel.existing)) continue;
      if (fieldResolved[sel.selectionType]) continue;
      if (sel.selectionType === 'Background Choice' && Object.keys(rc).some(k => k.startsWith('Background Skill:'))) continue;
      const base = `${sel.selectionType}:${sel.sourceEntryId}`;
      const count = sel.count || 1;
      let done = false;
      if (count > 1) { let n = 0; for (let i = 0; i < count; i++) if (rc[`${base}:${i}`] !== undefined) n++; done = n >= count; }
      else done = rc[base] !== undefined || (sel.category && rc[`${base}:${sel.category}`] !== undefined);
      if (!done) out.push(`${sel.optional ? 'optional' : 'REQUIRED'} ${sel.selectionType} <- ${s.nameMap?.[sel.sourceEntryId] ?? sel.sourceEntryId} [${sel.sourceEntryId}] cat=${sel.category ?? ''} n=${count}`);
    }
    return out;
  });
  console.log('== ' + file.split(/[\\/]/).pop());
  for (const o of open) console.log('   ' + o);
  } catch (e) {
    // One file that will not load (a busy API, a slow dev server) must not end the run for the rest.
    console.log('== ' + file.split(/[\\/]/).pop() + '  FAILED: ' + String(e?.message ?? e).split('\n')[0]);
  }
  await ctx.close();
  await new Promise(r => setTimeout(r, 8000));
}
await browser.close();
