#!/usr/bin/env node
/**
 * CO-DM SMOKE — permanent harness (DM + co-DM + player).
 *
 * tester5 gets promoted to co-DM and must be able to RUN THE TABLE:
 * DM-view VTT, create/move monster tokens, write the encounter, and apply
 * damage to a player's linked character (live-doc rules clause). The
 * regular player must NOT be able to do those things.
 *
 * Usage: node scripts/smoke-codm.mjs   (vite dev server on :5173)
 */
import { chromium } from 'playwright';
const BASE = process.env.SMOKE_BASE || 'http://localhost:5173';
import { testerAccount } from './lib/tester-accounts.mjs';
const DM = testerAccount();
const CODM = testerAccount(5);
const PLAYER = testerAccount(2);

const checks = [];
function check(name, ok, detail = '') {
  checks.push(ok);
  console.log(`${ok ? '  ✓' : '  ✗ FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}
const b = await chromium.launch();

async function signIn(acct, path = '/') {
  const ctx = await b.newContext({ viewport: { width: 1500, height: 950 } });
  const p = await ctx.newPage();
  p.on('pageerror', e => console.log(`PAGEERROR(${acct.email}):`, String(e).slice(0, 160)));
  await p.goto(BASE + path, { waitUntil: 'load' });
  await p.waitForTimeout(2500);
  await p.evaluate(async ({ email, password }) => {
    const { signInWithEmail } = await import('/src/firebase.ts');
    await signInWithEmail(email, password);
    await new Promise(r => setTimeout(r, 1500));
  }, acct);
  return p;
}

// ── DM: campaign + map ───────────────────────────────────────
const dm = await signIn(DM);
await dm.evaluate(async () => {
  const { useFirebaseAuth } = await import('/src/firebase.ts');
  const fc = await import('/src/firebaseCampaigns.ts');
  const uid = useFirebaseAuth().currentUser.value?.uid;
  for (const c of (await fc.listMyCampaigns(uid)).filter(x => x.name.includes('[CLAUDE-CODM]'))) await fc.deleteCampaign(c.id);
  const em = await import('/src/api/editorMaps.ts');
  for (const m of (await em.listEditorMaps()).filter(x => x.name?.includes('[CLAUDE-CODM]'))) await em.deleteEditorMap(m.id);
});
const setup = await dm.evaluate(async () => {
  const { useFirebaseAuth } = await import('/src/firebase.ts');
  const uid = useFirebaseAuth().currentUser.value?.uid;
  const fc = await import('/src/firebaseCampaigns.ts');
  const campaignId = await fc.createCampaign(uid, 'tester', { name: '[CLAUDE-CODM] table', description: 'smoke' });
  await fc.getOrCreateSession(campaignId, uid);
  const campaign = await fc.getCampaign(campaignId);
  const em = await import('/src/api/editorMaps.ts');
  const cs = 64; const tiles = {};
  for (let x = 0; x < 12; x++) for (let y = 0; y < 10; y++) tiles[`${x},${y}`] = 'stone-floor';
  const mapData = em.serializeMapState({
    mapName: '[CLAUDE-CODM] arena', mapId: null, createdBy: uid, createdAt: Date.now(),
    gridWidth: 12, gridHeight: 10, cellSize: cs, feetPerSquare: 5, showGrid: true,
    tiles, walls: [], doors: [], objects: [], lights: [], effects: [], labels: [],
    terrainMarkers: [], traps: [], tokens: [], fogMode: 'manual',
    fogRevealed: new Set(), exploredCells: new Set(),
    layers: [{ id: 'tokens', visible: true, locked: false, opacity: 1 }],
    ambientColor: 0xffffff, ambientIntensity: 1,
  });
  const mapId = await em.createEditorMap(mapData);
  await fc.shareMap(campaignId, mapId);
  return { campaignId, uid, mapId, inviteCode: campaign?.inviteCode ?? null };
});

// ── Co-DM + player join; player links a character ────────────
const codm = await signIn(CODM);
await codm.goto(`${BASE}/join/${setup.inviteCode}`, { waitUntil: 'load' });
await codm.waitForTimeout(2500);
await codm.locator('button', { hasText: /join/i }).first().click().catch(() => {});
await codm.waitForTimeout(2500);
const codmUid = await codm.evaluate(async () => {
  const { useFirebaseAuth } = await import('/src/firebase.ts');
  return useFirebaseAuth().currentUser.value?.uid;
});

const pl = await signIn(PLAYER, '/builder');
await pl.waitForTimeout(4000);
const charId = await pl.evaluate(async () => {
  const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('builder-v3');
  const payload = {
    version: 3, payloadRev: 1, level: 1,
    classInternalId: 'ID_FMP_CLASS_3', raceInternalId: 'ID_FMP_RACE_7',
    baseAbilities: { Str: 16, Con: 14, Dex: 13, Int: 10, Wis: 12, Cha: 8 },
    resolvedChoices: {}, selectedPowers: {}, selectedFeats: [], selectedEquipment: [],
    trainedSkills: [], abilityOverrides: {}, customBonuses: [], bonusEntries: [],
    deityName: '', backgroundName: '', themeName: '', alignment: 'Unaligned',
    characterNotes: '', acquiredRituals: [], powerTextOverrides: {},
    goldOverride: null, startingGold: null, paragonPathInternalId: null,
    epicDestinyInternalId: null, inherentBonuses: false, featPrereqOverride: false,
    skillTrainingOverride: false, hybridPairingOverride: false, kiFocusAttunement: false,
    additionalDeityIds: [], buildKeyAbilities: '', classBaseKeyAbilities: '',
  };
  await store.restoreFromPayload(payload, '[CLAUDE-CODM] Pip', null);
  await new Promise(r => setTimeout(r, 4000));
  return await store.save();
});
await pl.goto(`${BASE}/join/${setup.inviteCode}`, { waitUntil: 'load' });
await pl.waitForTimeout(2500);
await pl.locator('button', { hasText: /join/i }).first().click().catch(() => {});
await pl.waitForTimeout(2500);
const plUid = await pl.evaluate(async ({ campaignId, charId }) => {
  const fc = await import('/src/firebaseCampaigns.ts');
  const { useFirebaseAuth } = await import('/src/firebase.ts');
  const uid = useFirebaseAuth().currentUser.value?.uid;
  await fc.updateMemberCharacters(campaignId, uid, [charId]);
  return uid;
}, { campaignId: setup.campaignId, charId });

// ── DM promotes tester5 to co-DM ─────────────────────────────
await dm.evaluate(async ({ campaignId, codmUid }) => {
  const fc = await import('/src/firebaseCampaigns.ts');
  await fc.updateMemberRole(campaignId, codmUid, 'co-dm');
}, { campaignId: setup.campaignId, codmUid });
check('DM promotes tester5 to co-DM', true);

// ── Co-DM opens the VTT and runs the table ───────────────────
await codm.goto(`${BASE}/campaign/${setup.campaignId}/vtt`, { waitUntil: 'load' });
await codm.waitForTimeout(9000);
await pl.goto(`${BASE}/campaign/${setup.campaignId}/vtt`, { waitUntil: 'load' });
await pl.waitForTimeout(7000);

const codmView = await codm.evaluate(() => {
  const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mapEditor');
  return { isDMView: store.isDMView, addTokenBtn: /add token/i.test(document.body.textContent) };
});
check('Co-DM gets the DM view', codmView.isDMView === true, JSON.stringify(codmView));

// Co-DM creates a monster token + the player's PC token
const seedOk = await codm.evaluate(async ({ campaignId, plUid, charId }) => {
  try {
    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mapEditor');
    const { useTokenSync } = await import('/src/composables/useTokenSync.ts');
    const ts = useTokenSync(campaignId);
    const mk = (o) => ({
      statusEffects: [], elevation: 0, hidden: false, ownerId: '', visionRange: 0,
      isPlayerControlled: false, color: 0xcc4444, size: 'medium', floor: 0, ...o,
    });
    const toks = [
      mk({ id: 'codm-orc', name: 'Orc', x: 7, y: 3, initials: 'OR', currentHp: 30, maxHp: 30 }),
      mk({ id: 'codm-pip', name: 'Pip', x: 3, y: 6, initials: 'PI', currentHp: 27, maxHp: 27, color: 0x4488cc, ownerId: plUid, isPlayerControlled: true, characterId: charId, visionRange: 6 }),
    ];
    for (const t of toks) { store.tokens.push(t); await ts.addToken(t); }
    await window.__heroic4eEngine.rebuildTokens(store.tokensOnActiveFloor(), true);
    return true;
  } catch (e) { return String(e).slice(0, 120); }
}, { campaignId: setup.campaignId, plUid, charId });
check('Co-DM can create session tokens', seedOk === true, String(seedOk));

// Co-DM writes the encounter (DM/Co-DM-only rules path)
const encOk = await codm.evaluate(async ({ campaignId }) => {
  try {
    const { useInitiative } = await import('/src/composables/useInitiative.ts');
    const t = useInitiative(campaignId);
    await t.addCombatant({
      name: 'Orc', type: 'monster', initiative: 0, initiativeModifier: 2,
      charId: null, tokenId: 'codm-orc', hp: 30, maxHp: 30, conditions: [],
      isDelayed: false, isReadied: false, isHidden: false, isDefeated: false,
      immediateUsedThisRound: false, ownerId: '',
    });
    await t.startEncounter();
    await t.rollInitiative();
    return true;
  } catch (e) { return String(e).slice(0, 120); }
}, { campaignId: setup.campaignId });
check('Co-DM can write the encounter', encOk === true, String(encOk));

// Co-DM damages the LINKED character through the real effects UI
async function cellPoint(page, cx, cy) {
  return await page.evaluate(({ cx, cy }) => {
    const engine = window.__heroic4eEngine;
    const canvas = engine.getCanvas();
    const rect = canvas.getBoundingClientRect();
    for (let sx = 4; sx < rect.width; sx += 5) for (let sy = 4; sy < rect.height; sy += 5) {
      const cell = engine.screenToCell(sx, sy);
      if (cell && cell.x === cx && cell.y === cy) {
        const px = rect.left + sx, py = rect.top + sy;
        if (document.elementFromPoint(px, py) === canvas) return { x: px, y: py };
      }
    }
    return null;
  }, { cx, cy });
}
// Baseline BEFORE damage — the live doc bootstraps at the character's
// REAL builder HP (the player's client creates it seconds after load, so
// POLL until it exists before damaging).
let hpBefore = null;
for (let i = 0; i < 15 && typeof hpBefore !== 'number'; i++) {
  hpBefore = await pl.evaluate(async ({ charId }) => {
    const fc = await import('/src/firebaseCampaigns.ts');
    return await new Promise((resolve) => {
      const unsubs = fc.watchCharacterLiveStates([charId], (m) => {
        const s = m.get(charId);
        unsubs.forEach(u => u());
        resolve(s ? Number(s.currentHp) : null);
      });
      setTimeout(() => { unsubs.forEach(u => u()); resolve(null); }, 3000);
    });
  }, { charId });
  if (typeof hpBefore !== 'number') await pl.waitForTimeout(1000);
}

const pt = await cellPoint(codm, 3, 6);
await codm.mouse.click(pt.x, pt.y, { button: 'right' });
await codm.waitForTimeout(600);
await codm.locator('.context-item', { hasText: 'Effects (damage' }).click();
await codm.waitForTimeout(800);
await codm.locator('.tep-amount').fill('5');
await codm.locator('.tep-btn--dmg').click();
await codm.waitForTimeout(3000);

let liveHp = null;
for (let i = 0; i < 8; i++) {
  liveHp = await pl.evaluate(async ({ charId }) => {
    const fc = await import('/src/firebaseCampaigns.ts');
    return await new Promise((resolve) => {
      const unsubs = fc.watchCharacterLiveStates([charId], (m) => {
        const s = m.get(charId);
        unsubs.forEach(u => u());
        resolve(s ? Number(s.currentHp) : null);
      });
      setTimeout(() => { unsubs.forEach(u => u()); resolve('none'); }, 4000);
    });
  }, { charId });
  if (typeof liveHp === 'number' && typeof hpBefore === 'number' && liveHp === hpBefore - 5) break;
  await codm.waitForTimeout(1000);
}
const expected = typeof hpBefore === 'number' ? hpBefore - 5 : null;
check('Co-DM damage reaches the linked character (live-doc rules)',
  typeof liveHp === 'number' && liveHp === expected, `hp ${hpBefore} → ${liveHp} (expected ${expected})`);

// ── Player must NOT have DM powers ──────────────────────────
const plDenied = await pl.evaluate(async ({ campaignId }) => {
  const out = {};
  try {
    const { useTokenSync } = await import('/src/composables/useTokenSync.ts');
    const ts = useTokenSync(campaignId);
    await ts.addToken({
      id: 'pl-rogue-token', name: 'Nope', x: 1, y: 1, size: 'medium', initials: 'NO',
      currentHp: 1, maxHp: 1, statusEffects: [], elevation: 0, hidden: false,
      ownerId: '', visionRange: 0, isPlayerControlled: false, color: 0x000000, floor: 0,
    });
    out.tokenCreate = 'ALLOWED';
  } catch (e) { out.tokenCreate = 'denied'; }
  try {
    const { useInitiative } = await import('/src/composables/useInitiative.ts');
    await useInitiative(campaignId).nextTurn();
    out.encounterWrite = 'ALLOWED';
  } catch (e) { out.encounterWrite = 'denied'; }
  return out;
}, { campaignId: setup.campaignId });
check('Player CANNOT create tokens or write the encounter',
  plDenied.tokenCreate === 'denied' && plDenied.encounterWrite === 'denied', JSON.stringify(plDenied));

const plView = await pl.evaluate(() => {
  const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mapEditor');
  return store.isDMView;
});
check('Player keeps the player view', plView === false, `isDMView=${plView}`);

// ── Cleanup ──────────────────────────────────────────────────
await dm.evaluate(async ({ campaignId, mapId }) => {
  const fc = await import('/src/firebaseCampaigns.ts');
  const em = await import('/src/api/editorMaps.ts');
  await fc.deleteCampaign(campaignId);
  await em.deleteEditorMap(mapId);
}, setup);
console.log('cleanup done');
await b.close();
const pass = checks.filter(Boolean).length;
console.log(`\n[codm-smoke] ${pass}/${checks.length} checks passed`);
process.exit(pass === checks.length ? 0 : 1);
