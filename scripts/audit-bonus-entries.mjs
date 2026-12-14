/**
 * Bonus Entries audit — the Customize panel's "add any power, feat, item,
 * or feature" override actually APPLIES what it adds. Born from a user's
 * report (Discord, 2026-08): a bonus feat was saved and listed but never
 * evaluated, so it changed nothing on the character.
 *
 * Legs:
 *   1. bonus FEAT (Toughness) → +5 HP at heroic tier + granted id set
 *   2. save/restore round-trip → the feat still applies after reload
 *   3. bonus POWER → granted id set (surfaces as sheet card/chip)
 *
 * Run with the dev client up:  node scripts/audit-bonus-entries.mjs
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

    // A level-1 character with a class, like a user's party members.
    const search = async (q) => {
      const r = await fetch(`/api/search?q=${encodeURIComponent(q)}&limit=20`);
      const data = await r.json();
      return (data.results || data.items || []).map(x => x.entry ?? x);
    };
    const fighter = (await search('Fighter')).find(e => e.category === 'class' && e.name === 'Fighter');
    if (!fighter) return { err: 'Fighter class not found via /api/search' };
    await store.setClass(fighter.internalId || fighter.id);
    store.setAbilities({ Str: 16, Con: 14, Dex: 13, Int: 10, Wis: 12, Cha: 8 });

    const hpBefore = store.hp;

    // Leg 1: add Toughness exactly the way the Customize panel does.
    const toughness = (await search('Toughness')).find(e => e.category === 'feat' && e.name === 'Toughness');
    if (!toughness) return { err: 'Toughness feat not found via /api/search' };
    const beId = toughness.internalId || toughness.id;
    store.bonusEntries.push({ id: toughness.id, internalId: beId, name: toughness.name, category: 'feat' });
    await store.refreshBonusEntryBundles();
    const hpAfter = store.hp;
    const granted = store.grantedIds.has(beId);

    // Leg 2: serialize → reset → restore (the reload path). Bundle fetch is
    // fire-and-forget, so give it a beat.
    const payload = store.serializePayload();
    store.reset();
    const hpReset = store.hp;
    await store.restoreFromPayload(payload, 'Bonus Entry Probe');
    await new Promise(r => setTimeout(r, 2500));
    const hpRestored = store.hp;
    const grantedRestored = store.grantedIds.has(beId);

    // Leg 3: a bonus POWER lands in grantedIds (that set feeds the sheet's
    // granted power cards and the builder's bonus chips).
    const mm = (await search('Magic Missile')).find(e => e.category === 'power' && e.name === 'Magic Missile');
    if (mm) {
      const mmId = mm.internalId || mm.id;
      store.bonusEntries.push({ id: mm.id, internalId: mmId, name: mm.name, category: 'power' });
      await store.refreshBonusEntryBundles();
      return {
        hpBefore, hpAfter, granted, hpReset, hpRestored, grantedRestored,
        powerGranted: store.grantedIds.has(mmId),
      };
    }
    return { hpBefore, hpAfter, granted, hpReset, hpRestored, grantedRestored, powerGranted: null };
  });

  if (res.err) throw new Error(res.err);

  if (res.hpAfter === res.hpBefore + 5 && res.granted) ok(`bonus feat applies (HP ${res.hpBefore} → ${res.hpAfter}, granted)`);
  else fail('bonus feat applies', JSON.stringify(res));

  if (res.hpRestored === res.hpAfter && res.grantedRestored) ok(`survives save/restore (HP ${res.hpRestored} after reload)`);
  else fail('survives save/restore', JSON.stringify({ hpReset: res.hpReset, hpRestored: res.hpRestored, grantedRestored: res.grantedRestored }));

  if (res.powerGranted === true) ok('bonus power lands in grantedIds');
  else if (res.powerGranted === null) fail('bonus power', 'Magic Missile not found in search');
  else fail('bonus power lands in grantedIds');

  // Auspicious Birth (report #2): starting HP uses the HIGHEST ability
  // score instead of Con. Str 16 / Con 14 fighter → +2 HP with it on.
  const ab = await page.evaluate(async () => {
    const { useBuilderV3Store } = await import('/src/stores/builder-v3.ts');
    const store = useBuilderV3Store();
    store.reset();
    await store.init();
    const r = await fetch('/api/search?q=Fighter&limit=20');
    const data = await r.json();
    const fighter = (data.results || data.items || []).map(x => x.entry ?? x)
      .find(e => e.category === 'class' && e.name === 'Fighter');
    await store.setClass(fighter.internalId || fighter.id);
    store.setAbilities({ Str: 16, Con: 14, Dex: 13, Int: 10, Wis: 12, Cha: 8 });
    const before = store.hp;
    await store.setBackground('ID_FMP_BACKGROUND_54');
    const after = store.hp;
    await store.setBackground(null);
    return { before, after, reverted: store.hp };
  });
  if (ab.after === ab.before + 2 && ab.reverted === ab.before) ok(`Auspicious Birth: HP ${ab.before} → ${ab.after} (highest score), reverts clean`);
  else fail('Auspicious Birth', JSON.stringify(ab));
} catch (err) {
  fail('audit run', String(err).slice(0, 300));
} finally {
  await browser.close();
}

if (errors.length) { console.log('JS errors:', errors); failed = true; }
else console.log('no JS errors');
process.exit(failed ? 1 : 0);
