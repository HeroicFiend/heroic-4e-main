#!/usr/bin/env node
/**
 * Multiplayer smoke: two real browser contexts (DM = tester, player =
 * tester2) against one campaign. Exercises the wiring that single-account
 * probes can't: invite join, token visibility + sync, DM→player live-doc
 * effects, the surge-prompt channel across users, YOUR TURN + interrupt
 * relay, and locked-door gating.
 *
 * Usage: node scripts/smoke-multiplayer.mjs   (dev server on :5173)
 *
 * Accounts: tester seats 1 and 2 (scripts/lib/tester-accounts.mjs). All test
 * artifacts are labeled [CLAUDE-MP] and deleted at the end.
 */
import { chromium } from 'playwright';
const BASE = process.env.SMOKE_BASE || 'http://localhost:5173';
import { testerAccount } from './lib/tester-accounts.mjs';
const DM = { ...testerAccount(), username: 'tester' };
const PLAYER = { ...testerAccount(2), username: 'tester2' };

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok });
  console.log(`${ok ? '  ✓' : '  ✗ FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}

const b = await chromium.launch();

async function makePage(ctx, label) {
  const p = await ctx.newPage();
  p.on('pageerror', e => console.log(`[${label}] PAGEERROR:`, String(e).slice(0, 160)));
  p.on('console', m => {
    if (/denied|failed|insufficient|error/i.test(m.text()) && !/favicon|analytics/i.test(m.text()))
      console.log(`[${label}] CONSOLE:`, m.text().slice(0, 180));
  });
  return p;
}
async function signIn(p, acct) {
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.waitForTimeout(2200);
  await p.evaluate(async ({ email, password }) => {
    const { signInWithEmail } = await import('/src/firebase.ts');
    await signInWithEmail(email, password);
    await new Promise(r => setTimeout(r, 1500));
  }, acct);
}
async function cellPoint(p, cx, cy) {
  return await p.evaluate(({ cx, cy }) => {
    const engine = window.__heroic4eEngine;
    if (!engine) return null;
    const rect = engine.getCanvas().getBoundingClientRect();
    for (let sx = 4; sx < rect.width; sx += 5) for (let sy = 4; sy < rect.height; sy += 5) {
      const cell = engine.screenToCell(sx, sy);
      if (cell && cell.x === cx && cell.y === cy) return { x: rect.left + sx, y: rect.top + sy };
    }
    return null;
  }, { cx, cy });
}
async function storeTokens(p) {
  return await p.evaluate(() => {
    const s = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mapEditor');
    return s.tokens.map(t => ({ id: t.id, name: t.name, x: t.x, y: t.y, hp: t.currentHp, hidden: t.hidden, conds: (t.activeConditions ?? []).map(c => c.conditionId) }));
  });
}

// ── Setup: DM context ─────────────────────────────────────────
const ctxDM = await b.newContext({ viewport: { width: 1600, height: 950 } });
const dm = await makePage(ctxDM, 'DM');
dm.on('dialog', d => d.accept('2'));
await signIn(dm, DM);

// Sweep strays from crashed runs.
await dm.evaluate(async () => {
  const { useFirebaseAuth } = await import('/src/firebase.ts');
  const fc = await import('/src/firebaseCampaigns.ts');
  const uid = useFirebaseAuth().currentUser.value?.uid;
  const mine = await fc.listMyCampaigns(uid);
  for (const c of mine.filter(x => x.name.includes('[CLAUDE-MP]'))) await fc.deleteCampaign(c.id);
  const em = await import('/src/api/editorMaps.ts');
  const maps = await em.listEditorMaps();
  for (const m of maps.filter(x => x.name?.includes('[CLAUDE-MP]'))) await em.deleteEditorMap(m.id);
});

const setup = await dm.evaluate(async () => {
  const { useFirebaseAuth } = await import('/src/firebase.ts');
  const uid = useFirebaseAuth().currentUser.value?.uid;
  const fc = await import('/src/firebaseCampaigns.ts');
  const campaignId = await fc.createCampaign(uid, 'tester', { name: '[CLAUDE-MP] smoke — safe to delete', description: 'multiplayer smoke' });
  await fc.getOrCreateSession(campaignId, uid);
  const campaign = await fc.getCampaign(campaignId);
  // Map: floor + one wall with a LOCKED door at its midpoint.
  const em = await import('/src/api/editorMaps.ts');
  const cs = 64;
  const tiles = {};
  for (let x = 0; x < 14; x++) for (let y = 0; y < 12; y++) tiles[`${x},${y}`] = 'stone-floor';
  const wall = { id: 'w1', x1: 2 * cs, y1: 2 * cs, x2: 6 * cs, y2: 2 * cs, type: 'stone' };
  const door = { id: 'd1', wallId: 'w1', position: 0.5, type: 'locked', state: 'closed', isLocked: true };
  const mapData = em.serializeMapState({
    mapName: '[CLAUDE-MP] arena', mapId: null, createdBy: uid, createdAt: Date.now(),
    gridWidth: 14, gridHeight: 12, cellSize: cs, feetPerSquare: 5, showGrid: true,
    tiles, walls: [wall], doors: [door], objects: [], lights: [], effects: [], labels: [],
    terrainMarkers: [], tokens: [], fogMode: 'manual',
    fogRevealed: new Set(), exploredCells: new Set(),
    layers: [{ id: 'tokens', visible: true, locked: false, opacity: 1 }],
    ambientColor: 0xffffff, ambientIntensity: 1,
  });
  const mapId = await em.createEditorMap(mapData);
  await fc.shareMap(campaignId, mapId);
  return { campaignId, uid, mapId, inviteCode: campaign?.inviteCode ?? null };
});
check('DM: campaign + locked-door map created', !!setup.campaignId && !!setup.inviteCode, `code=${setup.inviteCode}`);

// ── Player context: character + join ─────────────────────────
const ctxP = await b.newContext({ viewport: { width: 1600, height: 950 } });
const pl = await makePage(ctxP, 'PLAYER');
await signIn(pl, PLAYER);

// Character via the real builder store.
await pl.goto(BASE + '/builder', { waitUntil: 'load' });
await pl.waitForTimeout(4500);
const charId = await pl.evaluate(async () => {
  const s = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('builder-v3');
  const payload = {
    version: 3, payloadRev: 1, level: 1,
    classInternalId: 'ID_FMP_CLASS_3', raceInternalId: 'ID_FMP_RACE_7',
    baseAbilities: { Str: 16, Con: 14, Dex: 13, Int: 10, Wis: 12, Cha: 8 },
    resolvedChoices: {}, selectedPowers: {}, selectedFeats: [], selectedEquipment: [],
    trainedSkills: ['Athletics'], abilityOverrides: {}, customBonuses: [], bonusEntries: [],
    deityName: '', backgroundName: '', themeName: '', alignment: 'Unaligned',
    characterNotes: '', acquiredRituals: [], powerTextOverrides: {},
    goldOverride: null, startingGold: null, paragonPathInternalId: null,
    epicDestinyInternalId: null, inherentBonuses: false, featPrereqOverride: false,
    skillTrainingOverride: false, hybridPairingOverride: false, kiFocusAttunement: false,
    additionalDeityIds: [], buildKeyAbilities: '', classBaseKeyAbilities: '',
  };
  await s.restoreFromPayload(payload, '[CLAUDE-MP] Bron', null);
  await new Promise(r => setTimeout(r, 5000));
  return await s.save();
});
check('Player: character created via builder store', !!charId, charId ?? 'save failed');

// Join via the REAL invite page.
await pl.goto(`${BASE}/join/${setup.inviteCode}`, { waitUntil: 'load' });
await pl.waitForTimeout(2500);
await pl.locator('button', { hasText: /join/i }).first().click().catch(() => {});
await pl.waitForTimeout(2500);
const joined = await pl.evaluate(async ({ campaignId }) => {
  const fc = await import('/src/firebaseCampaigns.ts');
  const { useFirebaseAuth } = await import('/src/firebase.ts');
  const uid = useFirebaseAuth().currentUser.value?.uid;
  const m = await fc.getMyMember(campaignId, uid);
  return { isMember: !!m, uid };
}, { campaignId: setup.campaignId });
check('Player: joined via /join/<code> page', joined.isMember);
if (charId) {
  await pl.evaluate(async ({ campaignId, uid, charId }) => {
    const fc = await import('/src/firebaseCampaigns.ts');
    await fc.updateMemberCharacters(campaignId, uid, [charId]);
  }, { campaignId: setup.campaignId, uid: joined.uid, charId });
}

// ── Both open the VTT ────────────────────────────────────────
await dm.goto(`${BASE}/campaign/${setup.campaignId}/vtt`, { waitUntil: 'load' });
await dm.waitForTimeout(9000);
await pl.goto(`${BASE}/campaign/${setup.campaignId}/vtt`, { waitUntil: 'load' });
await pl.waitForTimeout(9000);

// DM seeds tokens: visible monster, HIDDEN monster, player's PC token.
await dm.evaluate(async ({ campaignId, playerUid, charId }) => {
  const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mapEditor');
  const { useTokenSync } = await import('/src/composables/useTokenSync.ts');
  const ts = useTokenSync(campaignId);
  const mk = (o) => ({
    statusEffects: [], elevation: 0, hidden: false, ownerId: '', visionRange: 0,
    isPlayerControlled: false, color: 0xcc4444, ...o,
  });
  const toks = [
    mk({ id: 'mon-vis', name: 'Orc', x: 8, y: 4, size: 'medium', initials: 'OR', currentHp: 30, maxHp: 30 }),
    mk({ id: 'mon-hid', name: 'Lurker', x: 10, y: 4, size: 'medium', initials: 'LU', currentHp: 20, maxHp: 20, hidden: true }),
    mk({ id: 'pc-bron', name: 'Bron', x: 4, y: 6, size: 'medium', initials: 'BR', currentHp: 29, maxHp: 29, color: 0x4488cc, ownerId: playerUid, isPlayerControlled: true, characterId: charId, visionRange: 6 }),
  ];
  store.tokens.push(...toks);
  for (const t of toks) await ts.addToken(t);
  return window.__heroic4eEngine.rebuildTokens(store.tokens, true);
}, { campaignId: setup.campaignId, playerUid: joined.uid, charId });
await dm.waitForTimeout(2500);
await pl.waitForTimeout(2500);

// Player sees synced tokens; hidden token not rendered for player.
const plTokens = await storeTokens(pl);
check('Player: synced tokens arrived', plTokens.length === 3, JSON.stringify(plTokens.map(t => t.id)));
const plHiddenRender = await pl.evaluate(() => {
  const eng = window.__heroic4eEngine;
  const vis = {};
  for (const id of ['mon-vis', 'mon-hid', 'pc-bron']) {
    const c = eng.getTokenContainer ? eng.getTokenContainer(id) : null;
    vis[id] = c ? c.visible !== false && (c.alpha ?? 1) > 0.05 : null;
  }
  return vis;
});
console.log('   player token render state:', JSON.stringify(plHiddenRender));

// DM moves the orc; player sees the move.
await dm.evaluate(async ({ campaignId }) => {
  const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mapEditor');
  const { useTokenSync } = await import('/src/composables/useTokenSync.ts');
  const ts = useTokenSync(campaignId);
  const t = store.tokens.find(x => x.id === 'mon-vis');
  t.x = 9; t.y = 5;
  await ts.pushTokenMove('mon-vis', 9, 5);
}, { campaignId: setup.campaignId });
// Poll: snapshot delivery is latency-variable under probe load (the
// v0.6.185 lesson) — up to 8s before calling it a failure.
let orcOnPlayer = null;
for (let i = 0; i < 8; i++) {
  await pl.waitForTimeout(1000);
  orcOnPlayer = (await storeTokens(pl)).find(t => t.id === 'mon-vis');
  if (orcOnPlayer?.x === 9 && orcOnPlayer?.y === 5) break;
}
check('Player: sees DM token move', orcOnPlayer?.x === 9 && orcOnPlayer?.y === 5, JSON.stringify(orcOnPlayer));

// ── DM → player live-doc effects (damage + condition) ────────
const pcPt = await cellPoint(dm, 4, 6);
await dm.mouse.click(pcPt.x, pcPt.y, { button: 'right' });
await dm.waitForTimeout(500);
await dm.locator('.context-item', { hasText: 'Effects (damage, conditions)' }).click();
await dm.waitForTimeout(700);
console.log('   [DM effects panel]', (await dm.locator('.tep-title').textContent().catch(() => 'NO PANEL'))?.trim());
await dm.locator('.tep-amount').fill('5');
await dm.locator('.tep-btn--dmg').click();
await dm.waitForTimeout(600);
await dm.locator('.cond-grid button', { hasText: 'Dazed' }).click();
await dm.waitForTimeout(2500);
const dmTokenState = await dm.evaluate(() => {
  const st = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mapEditor');
  const t = st.tokens.find(x => x.id === 'pc-bron');
  return { status: t?.statusEffects, hp: t?.currentHp };
});
console.log('   [DM-side pc-bron token]', JSON.stringify(dmTokenState));
const dmView = await dm.evaluate(async (charId) => {
  const fb = await import('/src/firebase.ts');
  const src = await (await fetch('/src/firebase.ts')).text();
  const mm = src.match(/["']([^"']*firebase_firestore\.js[^"']*)["']/);
  const fs = await import(mm[1]);
  try {
    const s2 = await fs.getDoc(fs.doc(fb.getDb(), 'characters', charId, 'live', 'current'));
    return s2.exists() ? { hp: s2.data().currentHp, conds: s2.data().conditions, by: s2.data().updatedBy } : 'MISSING';
  } catch (e) { return 'DENIED ' + String(e).slice(0, 80); }
}, charId);
console.log('   [DM sdk live-doc after damage]', JSON.stringify(dmView));

// DEBUG: live doc via REST as both identities. Each page hands over its own sign-in and the project the running
// site talks to, so this file names neither a key nor a project. A failed read is printed and never fails the run.
async function restLiveDoc(page, label) {
  try {
    const { token, projectId } = await page.evaluate(async () => {
      const fb = await import('/src/firebase.ts');
      return { token: await fb.getIdToken(), projectId: fb.getFirebaseApp()?.options?.projectId ?? null };
    });
    if (!token || !projectId) { console.log(`   [live-doc as ${label}] skipped: the page gave no sign-in or project`); return; }
    const r = await fetch(`https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/characters/${charId}/live/current`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await r.json();
    const f = body.fields ?? {};
    const flat = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.integerValue ?? v.stringValue ?? JSON.stringify(v).slice(0, 40)]));
    console.log(`   [live-doc as ${label}] status=${r.status}`, JSON.stringify({ currentHp: flat.currentHp, campaignId: flat.campaignId, conditions: flat.conditions, updatedBy: flat.updatedBy }));
  } catch (e) { console.log(`   [live-doc as ${label}] read failed:`, String(e).slice(0, 120)); }
}
await restLiveDoc(pl, 'player');
await restLiveDoc(dm, 'DM');
// The mirror lands after two serial live-doc round trips — poll up to 12s.
let plHud = null;
for (let i = 0; i < 8; i++) {
  plHud = await pl.evaluate(() => {
    const s = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mapEditor');
    const t = s.tokens.find(x => x.id === 'pc-bron');
    const strip = document.querySelector('.status-strip')?.textContent?.replace(/\s+/g, ' ') ?? '';
    return { tokenHp: t?.currentHp, strip: strip.slice(0, 120), tokenStatus: t?.statusEffects ?? [] };
  });
  if (/24\/29/.test(plHud.strip) && plHud.tokenStatus.includes('dazed')) break;
  await pl.waitForTimeout(1500);
}
check('Player: DM damage reached player HUD/live doc', /24\/29/.test(plHud.strip), JSON.stringify({ strip: plHud.strip.slice(0, 60) }));
check('Player: DM condition mirrored to battlefield token', plHud.tokenStatus.includes('dazed'), JSON.stringify(plHud.tokenStatus));

// ── Surge prompt across users ────────────────────────────────
const surgeBtn = dm.locator('.tep-btn', { hasText: 'Prompt surge' });
if (await surgeBtn.count()) {
  await surgeBtn.click(); // dialog '2'
  await dm.locator('.tep-x').click().catch(() => {});
  const toastAppeared = await pl.locator('.turn-prompts--incoming .tp-label').first()
    .waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
  check('Player: surge prompt toast arrived cross-user', toastAppeared);
  if (toastAppeared) {
    await pl.locator('.turn-prompts--incoming .rr-roll', { hasText: 'Spend surge' }).first().click();
    const gone = await pl.locator('.turn-prompts--incoming').waitFor({ state: 'detached', timeout: 25000 })
      .then(() => true).catch(() => false);
    const hpAfter = await pl.evaluate(() => {
      const strip = document.querySelector('.status-strip')?.textContent?.replace(/\s+/g, ' ') ?? '';
      return strip.slice(0, 120);
    });
    check('Player: spend surge resolved (toast cleared)', gone, hpAfter);
  }
} else {
  check('DM: Prompt surge button on PC token', false, 'button missing');
}

// ── Encounter: YOUR TURN + interrupt relay ───────────────────
for (const id of ['pc-bron', 'mon-vis']) {
  const cell = id === 'pc-bron' ? [4, 6] : [9, 5];
  const pt = await cellPoint(dm, cell[0], cell[1]);
  await dm.mouse.click(pt.x, pt.y, { button: 'right' });
  await dm.waitForTimeout(400);
  await dm.locator('.context-item', { hasText: 'Roll Initiative' }).click();
  await dm.waitForTimeout(800);
}
const startBtn = dm.locator('.tracker-btn--start');
if (await startBtn.count()) { await startBtn.click(); await dm.waitForTimeout(1500); }
// Cycle until the player's combatant is current (max 3 nexts).
let sawBanner = false;
for (let i = 0; i < 3 && !sawBanner; i++) {
  await pl.waitForTimeout(1500);
  sawBanner = (await pl.locator('.your-turn-banner').count()) > 0;
  if (!sawBanner) {
    const trk = await pl.locator('.tracker').first().textContent().catch(() => 'NO TRACKER');
    console.log(`   [player tracker @${i}]`, (trk || '').replace(/\s+/g, ' ').slice(0, 120));
    await dm.locator('.tracker-btn--next').click().catch(() => {});
  }
}
check('Player: YOUR TURN banner appears on their turn', sawBanner);
// Advance so it is NOT the player's turn, then interrupt.
await dm.locator('.tracker-btn--next').click().catch(() => {});
let intVisible = false;
for (let i = 0; i < 6 && !intVisible; i++) {
  await pl.waitForTimeout(1500);
  intVisible = (await pl.locator('.interrupt-btn').count()) > 0;
}
const intBtn = pl.locator('.interrupt-btn');
if (intVisible) {
  // The tracker re-renders on every encounter snapshot; a positional click
  // detaches mid-retry. Dispatch straight on the element.
  await pl.evaluate(() => document.querySelector('.interrupt-btn')?.click());
  let dmBanner = false, plBanner = false;
  for (let i = 0; i < 8 && !(dmBanner && plBanner); i++) {
    await pl.waitForTimeout(1500);
    dmBanner = (await dm.locator('.interrupt-banner').count()) > 0;
    plBanner = (await pl.locator('.interrupt-banner').count()) > 0;
  }
  check('Interrupt relay: player request applied by DM client', dmBanner && plBanner, `dm=${dmBanner} player=${plBanner}`);
} else {
  check('Player: interrupt button visible when not their turn', false, 'button missing');
}

// ── Locked door gating ───────────────────────────────────────
const doorPt = await pl.evaluate(() => {
  const engine = window.__heroic4eEngine;
  const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mapEditor');
  const cs = store.cellSize;
  const target = { x: 4 * cs, y: 2 * cs };
  const rect = engine.getCanvas().getBoundingClientRect();
  let best = null, bestD = 1e9;
  for (let sx = 2; sx < rect.width; sx += 2) for (let sy = 2; sy < rect.height; sy += 2) {
    const w = engine.screenToWorld(sx, sy);
    const d = Math.hypot(w.x - target.x, w.y - target.y);
    if (d < bestD) { bestD = d; best = { x: rect.left + sx, y: rect.top + sy }; }
  }
  return bestD < 6 ? best : null;
});
if (doorPt) {
  await pl.mouse.click(doorPt.x, doorPt.y);
  await pl.waitForTimeout(1500);
  const doorAfterPlayer = await pl.evaluate(() => {
    const s = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mapEditor');
    return s.doors[0]?.state;
  });
  check('Player: locked door refuses to open', doorAfterPlayer === 'closed', `state=${doorAfterPlayer}`);
  const dmDoorPt = await dm.evaluate(() => {
    const engine = window.__heroic4eEngine;
    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mapEditor');
    const cs = store.cellSize;
    const rect = engine.getCanvas().getBoundingClientRect();
    let best = null, bestD = 1e9;
    for (let sx = 2; sx < rect.width; sx += 2) for (let sy = 2; sy < rect.height; sy += 2) {
      const w = engine.screenToWorld(sx, sy);
      const d = Math.hypot(w.x - 4 * cs, w.y - 2 * cs);
      if (d < bestD) { bestD = d; best = { x: rect.left + sx, y: rect.top + sy }; }
    }
    return bestD < 6 ? best : null;
  });
  await dm.mouse.click(dmDoorPt.x, dmDoorPt.y);
  await dm.waitForTimeout(2500);
  const dmDoorState = await dm.evaluate(() => {
    const s = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mapEditor');
    return s.doors[0]?.state;
  });
  console.log('   [DM door state after own click]', dmDoorState);
  await dm.waitForTimeout(3000); // debounce (600ms) + write + fan-out
  const runtimeDoc = await dm.evaluate(async ({ campaignId, mapId }) => {
    const fb = await import('/src/firebase.ts');
    const src = await (await fetch('/src/firebase.ts')).text();
    const mm = src.match(/["']([^"']*firebase_firestore\.js[^"']*)["']/);
    const fs = await import(mm[1]);
    try {
      const s2 = await fs.getDoc(fs.doc(fb.getDb(), 'campaigns', campaignId, 'mapRuntime', mapId));
      return s2.exists() ? JSON.stringify(s2.data().doors).slice(0, 120) : 'MISSING';
    } catch (e) { return 'ERR ' + String(e).slice(0, 80); }
  }, { campaignId: setup.campaignId, mapId: setup.mapId });
  console.log('   [runtime doc doors]', runtimeDoc);
  await pl.waitForTimeout(2500);
  const doorOnPlayer = await pl.evaluate(() => {
    const s = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mapEditor');
    return s.doors[0]?.state;
  });
  check('DM opens locked door; player sees it open', doorOnPlayer === 'open', `player sees state=${doorOnPlayer}`);
} else {
  check('Door click point found', false);
}

// ── Cleanup ──────────────────────────────────────────────────
await cleanup();
async function cleanup() {
await dm.evaluate(async ({ campaignId, mapId }) => {
  const fc = await import('/src/firebaseCampaigns.ts');
  await fc.deleteCampaign(campaignId);
  const em = await import('/src/api/editorMaps.ts');
  await em.deleteEditorMap(mapId);
}, { campaignId: setup.campaignId, mapId: setup.mapId });
if (charId) {
  await pl.evaluate(async (id) => {
    const fb = await import('/src/firebase.ts');
    await fb.deleteCharacter(id);
  }, charId).catch(() => {});
}
console.log('cleanup done');
}

const failed = checks.filter(c => !c.ok);
console.log(`\n[multiplayer-smoke] ${checks.length - failed.length}/${checks.length} checks passed`);
if (failed.length) { console.log('FAILED:', failed.map(f => f.name).join(' | ')); process.exit(1); }
await b.close();
process.exit(0);
