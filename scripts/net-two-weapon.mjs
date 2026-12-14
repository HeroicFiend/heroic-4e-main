#!/usr/bin/env node
/**
 * TWO-WEAPON / EQUIPMENT-FLOW NET — permanent regression harness.
 *
 * Born from the two reports that each took multiple release rounds to
 * nail (2026-08-14): one user's urgrosh secondary-attack lines and
 * another's spare-weapon purchases. Guards both forever.
 *
 * Build (real store): L1 Dwarf Fighter, Str 18, Urgrosh equipped, feat
 * Weapon Proficiency (Urgrosh), powers Dual Strike + Surprising Stab.
 * Hand-computed RAW (prod data: axe end 1d12 / spear end 1d6, prof +2):
 *   Dual Strike      primary  (+6) vs. AC, 1d12 damage
 *                    secondary (+6) vs. AC, 1d6 damage   ← the +5/+7 bug:
 *                    secondary end must inherit proficiency & compute
 *                    against the SECONDARY line, not the primary's
 *   Surprising Stab  primary  (+6) vs. Reflex
 *                    secondary (+6) vs. AC, 2d6+4        ← round-4 bug:
 *                    data keys are ' Secondary Attack'/' Hit' (leading
 *                    space); the appended computed text rides them
 * Equipment flow (DOM):
 *   - off-hand row Browse → buy Dagger lands in offHand (not mainHand)
 *   - buying the same dagger again while equipped yields a CARRIED
 *     '<id>#2' copy (not a silent refusal), original stays equipped
 *   - equipped stack renders its ×N quantity badge in the slot row
 *   - both copies visible on the character sheet
 *
 * Usage: node scripts/net-two-weapon.mjs
 *   (vite dev server with DEV_API_TARGET=<the site in SITE_ORIGIN, or the local API>; override
 *    base with SMOKE_BASE=http://localhost:5174)
 */
import { chromium } from 'playwright';
const BASE = process.env.SMOKE_BASE || 'http://localhost:5173';
import { compendiumApiBase } from './lib/site-settings.mjs';
// The compendium the page's lookups read: SITE_ORIGIN from the site settings, else the local API (said in one line).
const COMPENDIUM = compendiumApiBase({ label: 'net-two-weapon' });

const checks = [];
function check(name, ok, detail = '') {
  checks.push(ok);
  console.log(`${ok ? '  ✓' : '  ✗ FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1440, height: 950 } });
const p = await ctx.newPage();
p.on('pageerror', e => console.log('PAGEERROR:', String(e).slice(0, 200)));

await p.goto(BASE + '/builder', { waitUntil: 'load' });
await p.waitForTimeout(3000);

// ── Build the first reporter's twin: dwarf fighter, urgrosh, both powers ──
await p.evaluate(async (API) => {
  const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('builder-v3');
  async function byName(name, category) {
    const res = await fetch(`${API}/api/search?q=${encodeURIComponent(name)}&category=${category}&limit=8`);
    const items = (await res.json()).items ?? [];
    const hit = items.map(r => r.entry).find(e => e?.name?.toLowerCase() === name.toLowerCase());
    return hit ? { id: hit.id, internalId: hit.internalId, name: hit.name } : null;
  }
  await store.setClass('ID_FMP_CLASS_3');   // Fighter
  await store.setRace('ID_FMP_RACE_2');     // Dwarf
  store.level = 1;
  Object.assign(store.baseAbilities, { Str: 18, Con: 16, Dex: 13, Int: 10, Wis: 12, Cha: 8 });
  store.recompute();
  await new Promise(r => setTimeout(r, 2500));

  // Equip through the real store path — it fetches equipment-details and
  // carries isDoubleWeapon/doubleSecondary, which the power math needs to
  // synthesize the off-hand end. A bare setSelectedEquipment skips all that.
  const w = await byName('Urgrosh', 'weapon');
  if (w) await store.addEquipmentByEntryId(w.id);
  const feat = await byName('Weapon Proficiency (Urgrosh)', 'feat');
  if (feat) await store.setSelectedFeats([feat]);
  const dual = await byName('Dual Strike', 'power');
  if (dual) store.setSelectedPower('At-Will:0', dual);
  const stab = await byName('Surprising Stab', 'power');
  if (stab) store.setSelectedPower('Encounter:0', stab);
  store.recompute();
  await new Promise(r => setTimeout(r, 3000));
}, COMPENDIUM);

// ── Sheet: read both cards' computed lines ──
await p.evaluate(() => {
  document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/sheet');
});
await p.waitForTimeout(3500);
await p.evaluate(() => {
  const btn = Array.from(document.querySelectorAll('button')).find(x => /Book text/.test(x.textContent));
  btn?.click();
});
await p.waitForTimeout(1000);

const cards = await p.evaluate(() => {
  const out = {};
  for (const el of document.querySelectorAll('.power-card')) {
    const name = el.querySelector('.power-card-name')?.textContent?.trim();
    if (name) out[name] = el.innerText.replace(/ /g, ' ');
  }
  return out;
});

{
  const t = cards['Dual Strike'] ?? '';
  const acBonuses = [...t.matchAll(/\(\+(\d+)\)\s*vs\.?\s*AC/gi)].map(m => Number(m[1]));
  check('Dual Strike: primary computed (+6) vs. AC', /\(\+6\)\s*vs\.?\s*AC/i.test(t),
    t ? `bonuses=${JSON.stringify(acBonuses)}` : 'card missing');
  check('Dual Strike: primary hit 1d12 (axe end)', /1d12\s+damage/i.test(t));
  check('Dual Strike: secondary line present with appended computed attack',
    /Secondary Attack:[\s\S]*?→[\s\S]*?\(\+\d+\)\s*vs\.?\s*AC/i.test(t));
  check('Dual Strike: secondary bonus EQUALS primary (prof inheritance)',
    acBonuses.length >= 2 && acBonuses.every(n => n === acBonuses[0]),
    `bonuses=${JSON.stringify(acBonuses)}`);
  check('Dual Strike: secondary hit 1d6 (spear end, not the axe die)',
    /→[\s\S]{0,60}1d6\s+damage/i.test(t));
}
{
  const t = cards['Surprising Stab'] ?? '';
  check('Surprising Stab: primary computed (+6) vs. Reflex', /\(\+6\)\s*vs\.?\s*Reflex/i.test(t),
    t ? '' : 'card missing');
  check('Surprising Stab: secondary line present (round-4: leading-space keys)',
    /Secondary Attack:/i.test(t));
  check('Surprising Stab: secondary appended computed (+6) vs. AC (his missing attack bonus)',
    /Secondary Attack:[\s\S]*?→[\s\S]*?\(\+6\)\s*vs\.?\s*AC/i.test(t));
  check('Surprising Stab: secondary hit computed 2d6+4 (against the SECONDARY hit field)',
    /→[\s\S]{0,80}2d6\s*\+\s*4/i.test(t));
}

// ── The second report's flow: off-hand purchase, duplicate purchase, ×N badge ──
await p.evaluate(() => {
  document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/builder');
});
await p.waitForTimeout(2000);
// Jump to the Equipment step (nav names it; fall back to any step button).
await p.evaluate(() => {
  // Step buttons carry a completion mark ("Equipment✓") — prefix match.
  const btn = Array.from(document.querySelectorAll('button, a')).find(x => /^\s*Equipment/i.test(x.textContent ?? ''));
  btn?.click();
});
await p.waitForTimeout(2000);

async function browseAndBuy(slotLabelRe, itemName) {
  const opened = await p.evaluate((reSrc) => {
    const re = new RegExp(reSrc, 'i');
    for (const cell of document.querySelectorAll('.slot-cell')) {
      const label = cell.querySelector('.slot-label')?.textContent ?? '';
      if (re.test(label)) {
        const btn = cell.querySelector('.browse-btn');
        if (btn) { btn.click(); return true; }
      }
    }
    return false;
  }, slotLabelRe.source);
  if (!opened) return { ok: false, why: 'row/browse button not found' };
  await p.waitForTimeout(1200);
  await p.fill('.item-picker .search-input', itemName);
  await p.waitForTimeout(1500);
  const bought = await p.evaluate((name) => {
    for (const row of document.querySelectorAll('.picker-item')) {
      const n = row.querySelector('.picker-item-name')?.textContent?.trim();
      if (n === name) {
        const add = row.querySelector('.picker-add-btn');
        if (add) { add.click(); return true; }
      }
    }
    return false;
  }, itemName);
  await p.waitForTimeout(1200);
  await p.evaluate(() => {
    document.querySelector('.picker-overlay')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.querySelector('.picker-close')?.click();
  });
  await p.waitForTimeout(600);
  return { ok: bought, why: bought ? '' : 'item row / add button not found' };
}

// Clean slate: the urgrosh (a double weapon) deliberately blocks off-hand
// equips, so the second flow starts from empty hands.
await p.evaluate(() => {
  const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('builder-v3');
  store.setSelectedEquipment([]);
});
await p.waitForTimeout(800);

// 1) Buy a dagger FROM the off-hand row → must land in offHand.
const r1 = await browseAndBuy(/^Off/, 'Dagger');
const s1 = await p.evaluate(() => {
  const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('builder-v3');
  const d = store.selectedEquipmentList.filter(e => /^Dagger$/i.test(e.name));
  return d.map(e => ({ id: e.id, slot: e.equippedSlot ?? null, qty: e.quantity ?? 1 }));
});
check('Second report: off-hand Browse purchase lands in offHand', r1.ok && s1.length === 1 && s1[0].slot === 'offHand',
  `${r1.why || ''} state=${JSON.stringify(s1)}`);

// 2) Buy the SAME dagger again while equipped → carried '<id>#2' copy,
//    original untouched (was: silent refusal). Filled rows hide Browse, so
//    the real user path is the unscoped "Browse Gear" picker.
const openedGear = await p.evaluate(() => {
  const btn = Array.from(document.querySelectorAll('.gear-section button'))
    .find(x => /Browse Gear/i.test(x.textContent ?? ''));
  if (btn) { btn.click(); return true; }
  return false;
});
await p.waitForTimeout(1200);
let r2 = { ok: false, why: 'Browse Gear button not found' };
if (openedGear) {
  await p.fill('.item-picker .search-input', 'Dagger');
  await p.waitForTimeout(1500);
  const bought = await p.evaluate(() => {
    for (const row of document.querySelectorAll('.picker-item')) {
      const n = row.querySelector('.picker-item-name')?.textContent?.trim();
      if (n === 'Dagger') {
        const add = row.querySelector('.picker-add-btn');
        if (add) { add.click(); return true; }
      }
    }
    return false;
  });
  await p.waitForTimeout(1200);
  await p.evaluate(() => { document.querySelector('.picker-close')?.click(); });
  await p.waitForTimeout(600);
  r2 = { ok: bought, why: bought ? '' : 'dagger row / add button not found in gear picker' };
}
const s2 = await p.evaluate(() => {
  const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('builder-v3');
  const d = store.selectedEquipmentList.filter(e => /^Dagger$/i.test(e.name));
  return d.map(e => ({ id: e.id, slot: e.equippedSlot ?? null, qty: e.quantity ?? 1 }));
});
check('Second report: duplicate purchase while equipped yields carried #2 copy (no silent refusal)',
  r2.ok && s2.length === 2 && s2.some(e => /#2$/.test(e.id) && !e.slot) && s2.some(e => e.slot === 'offHand'),
  `${r2.why || ''} state=${JSON.stringify(s2)}`);

// 3) Equipped stack shows its ×N badge in the slot row (was: quantity
//    vanished the moment the item was equipped).
await p.evaluate(() => {
  const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('builder-v3');
  store.setSelectedEquipment(store.selectedEquipmentList.map(e =>
    (/^Dagger$/i.test(e.name) && e.equippedSlot === 'offHand') ? { ...e, quantity: 2 } : e));
});
await p.waitForTimeout(800);
const badge = await p.evaluate(() => {
  for (const cell of document.querySelectorAll('.slot-cell')) {
    const label = cell.querySelector('.slot-label')?.textContent ?? '';
    if (/^Off/i.test(label)) return cell.querySelector('.slot-item')?.textContent ?? '';
  }
  return '';
});
check('Second report: equipped stack renders ×2 badge in the slot row', /×\s*2/.test(badge), `row="${badge.trim().slice(0, 60)}"`);

// 4) Sheet carry-over: both copies visible in the sheet's gear list.
await p.evaluate(() => {
  document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/sheet');
});
await p.waitForTimeout(3000);
const sheetDaggers = await p.evaluate(() => {
  const text = document.body.innerText;
  return (text.match(/Dagger/gi) ?? []).length;
});
check('Second report: sheet shows the spare dagger too (carry-over)', sheetDaggers >= 2, `mentions=${sheetDaggers}`);

await b.close();
const pass = checks.filter(Boolean).length;
console.log(`\n[two-weapon-net] ${pass}/${checks.length} checks passed`);
process.exit(pass === checks.length ? 0 : 1);
