#!/usr/bin/env node
/**
 * BUILDER → POWER CARDS NET — permanent regression harness (advertise-ready N2).
 *
 * Builds characters with known powers + equipment through the real store,
 * then asserts the SHEET's power cards show the correct computed attack and
 * damage lines — anchored to hand-computed RAW values, not just internal
 * agreement:
 *   - weapon path: L1 Dwarf Fighter, Str 18, longsword → Cleave
 *     attack +7 vs. AC (4 Str + 3 prof), hit 1d8+4
 *   - implement path: L1 Human Wizard, Int 16, no implement → Thunderwave
 *     attack +3 vs. Fortitude (3 Int), hit 1d6+3
 *
 * Catches: power-math wiring drift between builder state and what players
 * actually read at the table.
 *
 * Usage: node scripts/net-builder-cards.mjs   (vite dev server on :5173)
 */
import { chromium } from 'playwright';
const BASE = process.env.SMOKE_BASE || 'http://localhost:5173';
import { compendiumApiBase } from './lib/site-settings.mjs';
// The compendium the page's lookups read: SITE_ORIGIN from the site settings, else the local API (said in one line).
const COMPENDIUM = compendiumApiBase({ label: 'net-builder-cards' });
import { testerAccount } from './lib/tester-accounts.mjs';
const DM = testerAccount();

const checks = [];
function check(name, ok, detail = '') {
  checks.push(ok);
  console.log(`${ok ? '  ✓' : '  ✗ FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}

const CASES = [
  {
    label: 'Fighter/Cleave (weapon path)',
    classId: 'ID_FMP_CLASS_3', raceId: 'ID_FMP_RACE_2', level: 1,
    abilities: { Str: 18, Con: 16, Dex: 13, Int: 10, Wis: 12, Cha: 8 },
    weaponName: 'Longsword',
    power: { slot: 'At-Will:0', name: 'Cleave' },
    expectAttack: /\(\+7\)\s*vs\.?\s*AC/i,
    expectHit: /1d8\s*\+\s*4\s+damage/,
  },
  {
    label: 'Wizard/Thunderwave (implement path)',
    classId: 'ID_FMP_CLASS_9', raceId: 'ID_FMP_RACE_7', level: 1,
    abilities: { Str: 10, Con: 14, Dex: 13, Int: 16, Wis: 12, Cha: 8 },
    weaponName: null,
    power: { slot: 'At-Will:0', name: 'Thunderwave' },
    expectAttack: /\(\+3\)\s*vs\.?\s*Fort/i,
    expectHit: /1d6\s*\+\s*3\s+damage/,
  },
];

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1440, height: 950 } });
const p = await ctx.newPage();
p.on('pageerror', e => console.log('PAGEERROR:', String(e).slice(0, 200)));

await p.goto(BASE + '/builder', { waitUntil: 'load' });
await p.waitForTimeout(2500);
await p.evaluate(async ({ email, password }) => {
  const { signInWithEmail } = await import('/src/firebase.ts');
  await signInWithEmail(email, password);
  await new Promise(r => setTimeout(r, 1500));
}, DM);
await p.waitForTimeout(4000);

for (const c of CASES) {
  await p.evaluate(async ({ classId, raceId, level, abilities, weaponName, power, API }) => {
    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('builder-v3');
    async function byName(name, category) {
      const res = await fetch(`${API}/api/search?q=${encodeURIComponent(name)}&category=${category}&limit=5`);
      const items = (await res.json()).items ?? [];
      const hit = items.map(r => r.entry).find(e => e?.name?.toLowerCase() === name.toLowerCase());
      return hit ? { id: hit.id, internalId: hit.internalId, name: hit.name } : null;
    }
    await store.setClass(classId);
    await store.setRace(raceId);
    store.level = level;
    Object.assign(store.baseAbilities, abilities);
    store.recompute();
    await new Promise(r => setTimeout(r, 3000));

    if (weaponName) {
      const w = await byName(weaponName, 'weapon');
      if (w) store.setSelectedEquipment([{ ...w, equippedSlot: 'mainHand' }]);
    }
    const pw = await byName(power.name, 'power');
    if (pw) store.setSelectedPower(power.slot, pw);
    store.recompute();
    await new Promise(r => setTimeout(r, 2500));
  }, { ...c, API: COMPENDIUM });

  // SPA-nav to the sheet and read the card
  await p.evaluate(() => {
    document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/sheet');
  });
  await p.waitForTimeout(3000);

  // Make sure "My numbers" mode is on
  await p.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button')).find(x => /Book text/.test(x.textContent));
    btn?.click();
  });
  await p.waitForTimeout(800);

  const card = await p.evaluate((powerName) => {
    const cards = Array.from(document.querySelectorAll('.power-card, [class*="power-card"]'));
    const target = cards.find(el => el.textContent.includes(powerName)
      && el.querySelector('.field-value--computed'));
    if (!target) {
      // fallback: any element containing the power name + Attack:
      const any = cards.find(el => el.textContent.includes(powerName));
      return any ? { found: false, text: any.textContent.replace(/\s+/g, ' ').slice(0, 300) } : null;
    }
    const fields = {};
    for (const f of target.querySelectorAll('.power-card-field')) {
      const label = f.querySelector('.field-label')?.textContent?.replace(':', '').trim();
      const value = f.querySelector('.field-value--computed, .field-value')?.textContent?.trim();
      if (label) fields[label] = value;
    }
    return { found: true, fields };
  }, c.power.name);

  check(`${c.label}: card renders with computed values`, !!card?.found,
    card ? JSON.stringify(card).slice(0, 200) : 'card not found');
  if (card?.found) {
    check(`${c.label}: attack line = hand-computed RAW`, c.expectAttack.test(card.fields.Attack ?? ''),
      `expected ${c.expectAttack} got "${card.fields.Attack}"`);
    check(`${c.label}: hit line = hand-computed RAW`, c.expectHit.test(card.fields.Hit ?? ''),
      `expected ${c.expectHit} got "${card.fields.Hit}"`);
  }

  await p.evaluate(() => {
    document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/builder');
  });
  await p.waitForTimeout(2000);
}

await b.close();
const pass = checks.filter(Boolean).length;
console.log(`\n[builder-cards-net] ${pass}/${checks.length} checks passed`);
process.exit(pass === checks.length ? 0 : 1);
