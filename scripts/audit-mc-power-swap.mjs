/**
 * Multiclass power-swap audit — Adept Power's daily swap actually surfaces
 * (Discord 2026-08-09: "the adept power feat doesn't have a menu
 * that lets you trade out a daily"). Novice (encounter) and Acolyte
 * (utility) ride along as controls.
 *
 * Legs:
 *   1. Fighter L10 + Initiate of the Faith (Cleric MC) + Adept Power
 *      → multiclassClassName === 'Cleric', multiclassSwapUsages has 'daily'
 *   2. same chain reports 'encounter' with Novice Power
 *   3. the multiclass-powers endpoint returns Cleric dailies for the slot
 *
 * Run with the dev client up:  node scripts/audit-mc-power-swap.mjs
 */
import { chromium } from 'playwright';

const BASE = process.env.AUDIT_BASE ?? 'http://localhost:5173';

const browser = await chromium.launch();
const page = await (await browser.newContext()).newPage();
const errors = [];
page.on('pageerror', e => errors.push(String(e).slice(0, 140)));

let failed = false;
const ok = (label) => console.log(` ok  ${label}`);
const fail = (label, detail) => { failed = true; console.log(` FAIL ${label}${detail ? ` — ${detail}` : ''}`); };

try {
  await page.goto(BASE + '/', { waitUntil: 'load' });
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

    const fighter = (await search('Fighter', 'class')).find(e => e.name === 'Fighter');
    if (!fighter) return { err: 'Fighter class not found' };
    await store.setClass(fighter.internalId || fighter.id);
    store.setAbilities({ Str: 16, Con: 14, Dex: 13, Int: 10, Wis: 14, Cha: 8 });
    store.level = 10;

    const feat = async (name) => {
      const e = (await search(name, 'feat')).find(x => x.name === name);
      return e ? { id: e.id, internalId: e.internalId || e.id, name: e.name } : null;
    };
    const initiate = await feat('Initiate of the Faith');
    const adept = await feat('Adept Power');
    const novice = await feat('Novice Power');
    if (!initiate || !adept || !novice) {
      return { err: `feat lookup failed: ${JSON.stringify({ initiate: !!initiate, adept: !!adept, novice: !!novice })}` };
    }

    // Leg 1: MC feat + Adept Power
    await store.setSelectedFeats([initiate, adept]);
    await new Promise(r => setTimeout(r, 500));
    const leg1 = {
      mcClass: store.multiclassClassName,
      swapUsages: [...store.multiclassSwapUsages],
      replacements: store.context?.replacements?.filter(r => r.multiclass).length ?? -1,
    };

    // Leg 2: swap Adept for Novice — usage should follow
    await store.setSelectedFeats([initiate, novice]);
    await new Promise(r => setTimeout(r, 500));
    const leg2 = { swapUsages: [...store.multiclassSwapUsages] };

    // Leg 3: the endpoint the Daily tab would call
    const mcRes = await fetch(`/api/builder/multiclass-powers?targetClassName=${encodeURIComponent(leg1.mcClass ?? 'Cleric')}&level=10&swapType=daily`);
    const mcData = await mcRes.json();
    const dailies = (mcData.items || []).filter(p => (p.powerUsage ?? '') === 'Daily');

    return { leg1, leg2, dailyCount: dailies.length, sample: dailies.slice(0, 3).map(p => p.name) };
  });

  if (res.err) { fail('setup', res.err); }
  else {
    if (res.leg1.mcClass === 'Cleric') ok(`multiclassClassName = Cleric`);
    else fail('multiclassClassName', `got ${res.leg1.mcClass}`);
    if (res.leg1.swapUsages.includes('daily')) ok(`Adept Power → swapUsages ${JSON.stringify(res.leg1.swapUsages)}`);
    else fail('Adept Power daily swap missing', `swapUsages = ${JSON.stringify(res.leg1.swapUsages)}, mc replacements = ${res.leg1.replacements}`);
    if (res.leg2.swapUsages.includes('encounter')) ok(`Novice Power → swapUsages ${JSON.stringify(res.leg2.swapUsages)}`);
    else fail('Novice Power encounter swap missing', JSON.stringify(res.leg2.swapUsages));
    if (res.dailyCount > 0) ok(`multiclass-powers daily → ${res.dailyCount} Cleric dailies (${res.sample.join(', ')})`);
    else fail('multiclass-powers daily returned nothing');
  }
  if (errors.length) fail('page errors', errors.join(' | '));
} catch (e) {
  fail('probe crashed', String(e).slice(0, 200));
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
