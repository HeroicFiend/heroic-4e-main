/**
 * Spellbook slot-count audit (Discord 2026-08-09: L30 wizard
 * showed "Daily 6 / 10" — spellbook selects paired with the REPLACE
 * schedule (Power Daily 15/19/25/29) surfaced as extra slots).
 *
 * RAW: a spellbook wizard KNOWS two spells per daily/utility slot and
 * prepares half. End-state slot counts:
 *   L30: Daily 6 (3 slots × 2), Utility 10 (5 × 2), Encounter 3
 *   L1:  Daily 2 (1 slot × 2)
 *
 * Run with the dev client up:  node scripts/audit-spellbook-slots.mjs
 */
import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await (await browser.newContext()).newPage();
const errors = [];
page.on('pageerror', e => errors.push(String(e).slice(0, 140)));

let failed = false;
const ok = (label) => console.log(` ok  ${label}`);
const fail = (label, detail) => { failed = true; console.log(` FAIL ${label}${detail ? ` — ${detail}` : ''}`); };

try {
  await page.goto('http://localhost:5173/', { waitUntil: 'load' });
  await page.waitForTimeout(3000);

  const res = await page.evaluate(async () => {
    const { useBuilderV3Store } = await import('/src/stores/builder-v3.ts');
    const store = useBuilderV3Store();
    await store.init();

    const search = async (q, category) => {
      const r = await fetch(`/api/search?q=${encodeURIComponent(q)}&limit=20`);
      const data = await r.json();
      return (data.results || data.items || []).map(x => x.entry ?? x)
        .filter(e => !category || e.category === category);
    };
    const wizard = (await search('Wizard', 'class')).find(e => e.name === 'Wizard');
    if (!wizard) return { err: 'Wizard class not found' };
    await store.setClass(wizard.internalId || wizard.id);
    store.setAbilities({ Str: 8, Con: 12, Dex: 13, Int: 18, Wis: 14, Cha: 10 });
    await new Promise(r => setTimeout(r, 1000));

    const counts = () => {
      const out = {};
      for (const s of store.powerSlots) out[s.usage] = (out[s.usage] ?? 0) + 1;
      return out;
    };
    const l1 = counts();

    store.level = 30;
    store.recompute();
    await new Promise(r => setTimeout(r, 1500));
    const l30 = counts();

    return { l1, l30 };
  });

  if (res.err) fail('setup', res.err);
  else {
    if (res.l1['Daily'] === 2) ok(`L1 wizard: 2 daily picks (slot + book pair)`);
    else fail('L1 daily count', `got ${res.l1['Daily']}`);
    if (res.l30['Daily'] === 6) ok(`L30 wizard: 6 daily picks (3 slots × 2 known)`);
    else fail('L30 daily count', `got ${res.l30['Daily']}`);
    if (res.l30['Utility'] === 10) ok(`L30 wizard: 10 utility picks (5 slots × 2 known)`);
    else fail('L30 utility count', `got ${res.l30['Utility']}`);
    if (res.l30['Encounter'] === 3) ok(`L30 wizard: 3 encounter slots`);
    else fail('L30 encounter count', `got ${res.l30['Encounter']}`);
  }
  if (errors.length) fail('page errors', errors.join(' | '));
} catch (e) {
  fail('probe crashed', String(e).slice(0, 200));
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
