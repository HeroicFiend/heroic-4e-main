/**
 * Post-deploy prod smoke — the checks only a real browser catches.
 * Run after deploys (not part of verify; needs network + Chromium):
 *
 *   npm run smoke:prod
 *
 * Flow 1 (the 2026-07-30 leak class): seed a wizard with a Mindwarp staff
 * via the autosave localStorage key, restore it in the real builder, SPA-
 * navigate to the sheet, and assert the superior implement's Energized
 * (psychic) +2 shows in Winged Horde's computed damage.
 * Flow 2: Power Card Studio double-import produces no duplicate cards.
 * Plus: page-load console-error sweep on the main surfaces.
 *
 * The site checked: SMOKE_BASE when set, else SITE_ORIGIN from the site settings (scripts/lib/site-settings.mjs).
 * With neither it stops (exit 2) before opening a browser, and says how to set it.
 */
import { chromium } from 'playwright';
import { requireSiteOrigin } from './lib/site-settings.mjs';

const BASE = process.env.SMOKE_BASE ?? requireSiteOrigin('smoke-prod (it checks the deployed site in a browser)');
const fails = [];
const ok = (name) => console.log(`  ✓ ${name}`);
const bad = (name, detail) => { fails.push(name); console.error(`  ✖ ${name}${detail ? ` — ${detail}` : ''}`); };

const j = async (path) => (await fetch(`${BASE}${path}`)).json();

// ── Compose the seed character from live ids ─────────────────
async function buildSeed() {
  const wh = (await j('/api/search?q=Winged%20Horde&category=power&limit=1')).items[0].entry;
  const staff = (await j('/api/builder/equipment?nameExact=Mindwarp%20staff&limit=1&level=30')).items[0];
  const training = (await j('/api/search?q=Superior%20Implement%20Training%20(Mindwarp%20staff)&category=feat&limit=3')).items
    .map(x => x.entry).find(e => e.name === 'Superior Implement Training (Mindwarp staff)');
  if (!training) throw new Error('smoke seed: Superior Implement Training (Mindwarp staff) not found');
  return {
    version: 3, level: 1, characterName: 'Smoke Wizard',
    classInternalId: 'ID_FMP_CLASS_9', raceInternalId: null,
    baseAbilities: { Str: 10, Con: 10, Dex: 10, Int: 16, Wis: 10, Cha: 10 },
    resolvedChoices: {}, trainedSkills: [], acquiredRituals: [],
    // 0.8.309: a superior implement's property is gated on its training feat (the item's own
    // `requires`), so the seeded wizard must own it — the check is still "the property reaches
    // the computed damage", now for a character the rules let it reach.
    selectedFeats: [{ id: training.id, internalId: training.internalId, name: training.name }],
    selectedPowers: { 'At-Will:0': { id: wh.id, internalId: wh.internalId, name: wh.name, className: 'Wizard' } },
    selectedEquipment: [{
      id: staff.id, internalId: staff.internalId, name: staff.name,
      weaponGroup: 'Staff', weaponProperties: 'Distant, Energized (psychic)',
      equippedSlot: 'implement', goldCost: staff.goldCost, acquiredFree: true,
    }],
  };
}

async function main() {
  const seed = await buildSeed();
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const consoleErrors = [];
  page.on('pageerror', e => consoleErrors.push(String(e).slice(0, 200)));
  // Vue's app-level errorHandler CATCHES component crashes (no pageerror
  // fires) and logs them via console.error — a setup() TDZ crashed
  // /power-cards on every load for 15 releases while this sweep stayed
  // green (2026-07-31). Count console errors that look like real JS
  // exceptions; skip resource/network noise.
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/(Reference|Type|Syntax|Range)Error|error-reference/.test(t) && !/Failed to load resource/.test(t)) {
      consoleErrors.push(`console: ${t.slice(0, 200)}`);
    }
  });

  // ── Flow 1: superior implement math on the sheet ──
  // Run right after a deploy, the CDN can serve a mixed old/new chunk set
  // for a minute — retry once before declaring failure.
  console.log('Flow 1: sheet shows Energized +2 for a seeded wizard');
  let flow1Attempts = 0;
  flow1: while (true) {
    flow1Attempts++;
  await page.goto(`${BASE}/builder`, { waitUntil: 'networkidle' });
  await page.evaluate((p) => {
    localStorage.setItem('heroic4e_v3_autosave', JSON.stringify(p));
    // Fresh profiles default the sheet to book text — the smoke asserts MATH.
    localStorage.setItem('heroic4e_sheet_computed_powers', '1');
  }, seed);
  await page.reload({ waitUntil: 'networkidle' });
  const restore = page.getByRole('button', { name: 'Restore', exact: true });
  if (await restore.count()) {
    await restore.click();
    await page.waitForTimeout(3500);
    await page.evaluate(() => {
      history.pushState({}, '', '/sheet');
      window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
    });
    await page.waitForTimeout(4500);
    const cardText = await page.evaluate(() => {
      const card = [...document.querySelectorAll('[class*=power-card]')].find(c => /Winged Horde/.test(c.textContent ?? ''));
      return card?.textContent?.replace(/\s+/g, ' ') ?? null;
    });
    if (!cardText) {
      if (flow1Attempts < 2) { console.log('  … card not found, retrying once (CDN settle)'); continue flow1; }
      bad('Winged Horde card renders', 'card not found on sheet');
    }
    else if (cardText.includes('1d6+2')) ok('Energized (psychic) +2 in computed damage');
    else bad('Energized (psychic) +2 in computed damage', `card says: ${cardText.slice(0, 160)}`);

    // Dense and Classic share the card pipeline (useSheetPowerCards) since
    // v0.6.145 — assert the same computed damage in BOTH alternate layouts,
    // so "book text only" can never quietly return (the maintainer, 2026-07-30).
    // Mode switches use the sidebar buttons (SPA) — a reload would drop the
    // restored store state and show the empty sheet.
    for (const [label, probe] of [
      ['Classic', () => {
        const card = [...document.querySelectorAll('[class*=power-card]')].find(c => /Winged Horde/.test(c.textContent ?? ''));
        return card?.textContent?.replace(/\s+/g, ' ') ?? null;
      }],
      ['Dense', () => {
        const row = [...document.querySelectorAll('.ds-power-row')].find(r => /Winged Horde/.test(r.textContent ?? ''));
        return row?.textContent?.replace(/\s+/g, ' ') ?? null;
      }],
    ]) {
      try {
        await page.getByRole('button', { name: label, exact: true }).click();
        await page.waitForTimeout(2500);
        const text = await page.evaluate(probe);
        if (text?.includes('1d6+2')) ok(`${label} layout shows computed damage`);
        else bad(`${label} layout shows computed damage`, text ? text.slice(0, 120) : 'power not found');
      } catch (e) {
        bad(`${label} layout shows computed damage`, String(e).slice(0, 120));
      }
    }
    try { await page.getByRole('button', { name: 'Digital', exact: true }).click(); } catch { /* mode persists in localStorage otherwise */ }
  } else {
    if (flow1Attempts < 2) { console.log('  … no Restore banner, retrying once (CDN settle)'); continue flow1; }
    bad('builder Restore banner', 'seeded autosave was not offered for restore');
  }
  break flow1;
  }

  // ── Flow 2: studio double-import does not duplicate ──
  console.log('Flow 2: studio double-import stays deduped');
  await page.evaluate(() => {
    history.pushState({}, '', '/power-cards');
    window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
  });
  await page.waitForTimeout(2500);
  const importTwice = async () => {
    await page.getByRole('button', { name: /Import from character/ }).click();
    await page.getByRole('button', { name: /Current build/ }).click();
    await page.waitForTimeout(3000);
  };
  try {
    await importTwice();
    await importTwice();
    const counts = await page.evaluate(() => {
      // One .board-card per card on the board; its first text run is the name.
      const tally = {};
      for (const el of document.querySelectorAll('.board-card')) {
        const name = el.textContent?.trim().split('\n')[0]?.slice(0, 40) ?? '?';
        tally[name] = (tally[name] ?? 0) + 1;
      }
      return Object.entries(tally).filter(([, c]) => c > 1);
    });
    if (counts.length === 0) ok('no duplicated cards after double import');
    else bad('no duplicated cards after double import', JSON.stringify(counts.slice(0, 4)));
  } catch (e) {
    bad('studio import flow', String(e).slice(0, 160));
  }

  // ── Flow 3: Universal VTT import (v0.6.150) ──
  // A synthetic .dd2vtt (image + room walls + portal + 2 lights) dropped on
  // the live editor must resize the grid and land the lights.
  console.log('Flow 3: Universal VTT import lands grid, walls, lights');
  try {
    await page.goto(`${BASE}/dm-tools/map-editor`, { waitUntil: 'load' });
    await page.waitForTimeout(5000);
    const uvttResult = await page.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 64; c.height = 48;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#b03a2e'; ctx.fillRect(0, 0, 64, 48);
      const uvtt = {
        format: 0.3,
        resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 16, y: 12 }, pixels_per_grid: 128 },
        line_of_sight: [[{ x: 2, y: 2 }, { x: 14, y: 2 }, { x: 14, y: 10 }, { x: 2, y: 10 }, { x: 2, y: 2 }]],
        portals: [{ position: { x: 8, y: 2 }, bounds: [{ x: 7.5, y: 2 }, { x: 8.5, y: 2 }], rotation: 0, closed: true, freestanding: false }],
        lights: [
          { position: { x: 5, y: 5 }, range: 4, intensity: 1.2, color: 'ffcc66ff', shadows: true },
          { position: { x: 11, y: 7 }, range: 3, intensity: 0.8, color: '66aaffff', shadows: true },
        ],
        image: c.toDataURL('image/png').split(',')[1],
      };
      const file = new File([JSON.stringify(uvtt)], 'smoke.dd2vtt', { type: 'application/json' });
      const dt = new DataTransfer();
      dt.items.add(file);
      document.querySelector('canvas').dispatchEvent(
        new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      await new Promise(r => setTimeout(r, 5000));
      const text = document.body.textContent ?? '';
      return {
        grid: text.match(/(\d+)×(\d+) · \d+px/)?.[0] ?? null,
        lights: text.match(/(\d+) lights/)?.[0] ?? null,
        bgControls: !!document.querySelector('.bg-opacity-slider'),
      };
    });
    if (uvttResult.grid === '16×12 · 64px' && uvttResult.lights === '2 lights' && uvttResult.bgControls) {
      ok('UVTT import: grid resized, lights placed, background set');
    } else {
      bad('UVTT import: grid resized, lights placed, background set', JSON.stringify(uvttResult));
    }
  } catch (e) {
    bad('UVTT import flow', String(e).slice(0, 160));
  }

  // ── Page-load error sweep ──
  console.log('Sweep: main surfaces load without page errors');
  // ── API spot checks: endpoints the browser flows don't exercise ──
  console.log('Sweep: API spot checks');
  try {
    const r = await fetch(`${BASE}/api/builder/feats`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      // tier included deliberately: the real picker always sends it, and the
      // case-sensitive tier filter bug (v0.6.144) only reproduced with it.
      body: JSON.stringify({ level: 12, tier: 'paragon', search: 'Sorcerous Power', className: 'Wizard', multiclassTargets: ['Sorcerer'] }),
    });
    if (!r.ok) bad('feats search responds', `HTTP ${r.status}`);
    else {
      const d = await r.json();
      const items = d.items || d.feats || [];
      if (items[0]?.name === 'Sorcerous Power') ok('feats search: exact match ranks first');
      else bad('feats search: exact match ranks first', `first: ${items[0]?.name ?? 'none'}`);
    }
  } catch (e) { bad('feats search responds', String(e).slice(0, 120)); }
  // Power-swap feats must not trip the one-multiclass rule (v0.6.146, 
  // "Already multiclassing into Vampire" on Acolyte Power).
  try {
    const r = await fetch(`${BASE}/api/builder/feats`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ level: 8, search: 'Acolyte Power', className: 'Battlemind', multiclassTargets: ['Vampire'], countsAsClasses: ['Vampire'] }),
    });
    const items = (await r.json()).items ?? [];
    const ap = items.find(i => i.name === 'Acolyte Power');
    if (ap?.eligible === true) ok('power-swap feat eligible alongside a multiclass');
    else bad('power-swap feat eligible alongside a multiclass', ap ? `note: ${ap.eligibilityNote}` : 'Acolyte Power not in results');
  } catch (e) { bad('power-swap feat eligible alongside a multiclass', String(e).slice(0, 120)); }
  // Equipment search ranks name matches first (v0.6.146, the
  // enchant drawer never surfaced Staff of Ruin). Probe with the picker's
  // FULL param set — raceName + excludeSources ride along in the real UI,
  // and a rank-param numbering bug 500'd only when they were present
  // (2026-07-31; the bare-search probe stayed green).
  try {
    const r = await fetch(`${BASE}/api/builder/equipment?level=30&limit=10&raceName=Human&excludeSources=${encodeURIComponent('Dragon Magazine 000')}&search=${encodeURIComponent('staff of ruin')}`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const items = (await r.json()).items ?? [];
    if (items[0]?.name?.startsWith('Staff of Ruin')) ok('equipment search: name match ranks first (full picker params)');
    else bad('equipment search: name match ranks first (full picker params)', `first: ${items[0]?.name ?? 'none'}`);
  } catch (e) { bad('equipment search: name match ranks first (full picker params)', String(e).slice(0, 120)); }
  // Implement browse search (a user's exact repro: Browse Implement + type-ahead).
  try {
    const r = await fetch(`${BASE}/api/builder/equipment?level=30&limit=10&magicItemType=Implement&raceName=Human&search=Accu`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const items = (await r.json()).items ?? [];
    if (items.length > 0) ok('implement browse search returns items');
    else bad('implement browse search returns items', 'empty result set');
  } catch (e) { bad('implement browse search returns items', String(e).slice(0, 120)); }

  // 'load' + settle, not networkidle — /bugs keeps a Firestore stream open.
  for (const path of [
    '/compendium', '/bugs', '/dm-tools/encounter-builder',
    // Widened 2026-07-31 (polish pass): every signed-out top-level surface.
    '/power-cards', '/characters', '/campaigns', '/homebrew', '/community',
    '/monster-builder', '/dm-tools/map-editor', '/changelog', '/builder',
    // 2026-09-12: the VTT route. A setup() TDZ (the follow-turn watcher read `initiative` above its
    // declaration) blanked every table and delve from 0.8.272 to 0.8.276 while this sweep stayed green,
    // because no VTT route was in it. Signed out, the page still runs setup and mounts (its listeners
    // end permission-denied as warnings, not errors), so a setup crash shows here as a console error.
    '/campaign/smoke-sweep-no-such-campaign/vtt',
  ]) {
    consoleErrors.length = 0;
    await page.goto(`${BASE}${path}`, { waitUntil: 'load' });
    await page.waitForTimeout(2500);
    if (consoleErrors.length === 0) ok(`${path} loads clean`);
    else bad(`${path} loads clean`, consoleErrors[0]);
  }

  await browser.close();
  if (fails.length) {
    console.error(`\nSMOKE FAILED: ${fails.length} check(s): ${fails.join('; ')}`);
    process.exit(1);
  }
  console.log('\nSMOKE GREEN');
}

main().catch(e => { console.error('smoke crashed:', e); process.exit(1); });
