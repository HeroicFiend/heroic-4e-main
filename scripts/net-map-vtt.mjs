#!/usr/bin/env node
/**
 * MAP MAKER → VTT NET — permanent regression harness (advertise-ready N4).
 *
 * Authors a map with every 4e-mechanical element (difficult terrain, walls
 * with a locked door, hidden trap, visible hazard, DM-only + public labels)
 * and asserts each one BEHAVES at the table:
 *   - ruler: difficult terrain costs +1, walls force a detour
 *   - player view: hidden trap + DM label invisible; hazard + public label visible
 *   - trap springs when a token lands on it (runtime-synced to the player)
 *
 * (Locked-door behavior lives in smoke-multiplayer.mjs — not duplicated.)
 *
 * Usage: node scripts/net-map-vtt.mjs   (vite dev server on :5173)
 */
import { chromium } from 'playwright';
const BASE = process.env.SMOKE_BASE || 'http://localhost:5173';
import { testerAccount } from './lib/tester-accounts.mjs';
const DM = testerAccount();
const PLAYER = testerAccount(2);

const checks = [];
function check(name, ok, detail = '') {
  checks.push(ok);
  console.log(`${ok ? '  ✓' : '  ✗ FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}
const b = await chromium.launch();

async function signIn(ctx, acct) {
  const p = await ctx.newPage();
  p.on('pageerror', e => console.log('PAGEERROR:', String(e).slice(0, 200)));
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.waitForTimeout(2500);
  await p.evaluate(async ({ email, password }) => {
    const { signInWithEmail } = await import('/src/firebase.ts');
    await signInWithEmail(email, password);
    await new Promise(r => setTimeout(r, 1500));
  }, acct);
  return p;
}

const ctxDM = await b.newContext({ viewport: { width: 1500, height: 950 } });
const dm = await signIn(ctxDM, DM);

await dm.evaluate(async () => {
  const { useFirebaseAuth } = await import('/src/firebase.ts');
  const fc = await import('/src/firebaseCampaigns.ts');
  const uid = useFirebaseAuth().currentUser.value?.uid;
  for (const c of (await fc.listMyCampaigns(uid)).filter(x => x.name.includes('[CLAUDE-N4]'))) await fc.deleteCampaign(c.id);
  const em = await import('/src/api/editorMaps.ts');
  for (const m of (await em.listEditorMaps()).filter(x => x.name?.includes('[CLAUDE-N4]'))) await em.deleteEditorMap(m.id);
});

// Authored map: floor, a wall bar y=3 (x2..6) with no door, difficult
// terrain strip, hidden trap, hazard, two labels.
const setup = await dm.evaluate(async () => {
  const { useFirebaseAuth } = await import('/src/firebase.ts');
  const uid = useFirebaseAuth().currentUser.value?.uid;
  const fc = await import('/src/firebaseCampaigns.ts');
  const campaignId = await fc.createCampaign(uid, 'tester', { name: '[CLAUDE-N4] table', description: 'net' });
  await fc.getOrCreateSession(campaignId, uid);
  const campaign = await fc.getCampaign(campaignId);
  const em = await import('/src/api/editorMaps.ts');
  const cs = 64; const tiles = {};
  for (let x = 0; x < 14; x++) for (let y = 0; y < 12; y++) tiles[`${x},${y}`] = 'stone-floor';
  const mapData = em.serializeMapState({
    mapName: '[CLAUDE-N4] table', mapId: null, createdBy: uid, createdAt: Date.now(),
    gridWidth: 14, gridHeight: 12, cellSize: cs, feetPerSquare: 5, showGrid: true,
    tiles,
    walls: [{ id: 'w1', x1: 2 * cs, y1: 3 * cs, x2: 7 * cs, y2: 3 * cs, type: 'stone' }],
    doors: [],
    // Ambient-effect regions (weather one-shot v0.8.108): ground fog under
    // tokens + embers overlay — asserted at the table on both screens.
    objects: [
      { id: 'wx-fog', assetPath: 'weather:fog', x: 4 * cs, y: 8 * cs, width: 6 * cs, height: 5 * cs,
        rotation: 0, flipX: false, flipY: false, tint: 0xffffff, opacity: 1, locked: false,
        emitter: { type: 'fog', density: 0.8, particleScale: 1, windDeg: 0, color: 0xd8dde2, layer: 'belowTokens' } },
      { id: 'wx-embers', assetPath: 'weather:embers', x: 11 * cs, y: 4 * cs, width: 4 * cs, height: 4 * cs,
        rotation: 0, flipX: false, flipY: false, tint: 0xffffff, opacity: 1, locked: false,
        emitter: { type: 'embers', density: 0.8, particleScale: 1, windDeg: 0, color: 0xffa03c, layer: 'above' } },
    ],
    lights: [], effects: [],
    labels: [
      { id: 'lab-pub', x: 1 * cs, y: 1 * cs, text: 'Great Hall', fontSize: 14, color: 0xffffff },
      { id: 'lab-dm', x: 5 * cs, y: 1 * cs, text: 'Ambush here', fontSize: 14, color: 0xffffff, dmOnly: true },
    ],
    terrainMarkers: [
      { cell: '9,5', type: 'difficult' }, { cell: '9,6', type: 'difficult' }, { cell: '9,7', type: 'difficult' },
    ],
    traps: [
      { id: 'n4-pit', x: 4, y: 6, w: 2, h: 1, name: 'Spiked Pit', note: '2d10+3 and prone.', kind: 'trap' },
      { id: 'n4-lava', x: 11, y: 9, w: 2, h: 2, name: 'Lava Pool', note: 'Ongoing 10 fire.', kind: 'hazard' },
    ],
    tokens: [], fogMode: 'manual',
    fogRevealed: new Set(), exploredCells: new Set(),
    layers: [{ id: 'tokens', visible: true, locked: false, opacity: 1 }],
    ambientColor: 0xffffff, ambientIntensity: 1,
  });
  const mapId = await em.createEditorMap(mapData);
  await fc.shareMap(campaignId, mapId);
  return { campaignId, uid, mapId, inviteCode: campaign?.inviteCode ?? null };
});

const ctxP = await b.newContext({ viewport: { width: 1500, height: 950 } });
const pl = await signIn(ctxP, PLAYER);
await pl.goto(`${BASE}/join/${setup.inviteCode}`, { waitUntil: 'load' });
await pl.waitForTimeout(2500);
await pl.locator('button', { hasText: /join/i }).first().click().catch(() => {});
await pl.waitForTimeout(2500);

await dm.goto(`${BASE}/campaign/${setup.campaignId}/vtt`, { waitUntil: 'load' });
await dm.waitForTimeout(9000);
await pl.goto(`${BASE}/campaign/${setup.campaignId}/vtt`, { waitUntil: 'load' });
await pl.waitForTimeout(9000);

// ── Ruler math (same measurePath the ruler uses, live store data) ──
const measures = await dm.evaluate(async () => {
  const { measurePath, terrainSets } = await import('/src/engine/measurePath.ts');
  const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mapEditor');
  const { blocked, difficult } = terrainSets(store.terrainMarkers);
  const opts = {
    width: store.gridWidth, height: store.gridHeight,
    blocked, difficult, diag15: false,
    walls: store.walls, doors: store.doors, cellSize: store.cellSize,
  };
  // Flat 3-square run x8..11 at y=8 (no terrain): cost 3
  const flat = measurePath({ x: 8, y: 8 }, { x: 11, y: 8 }, opts);
  // Through the difficult strip x8→x10 at y=6 (entering 9,6 costs 2): 3
  const rough = measurePath({ x: 8, y: 6 }, { x: 10, y: 6 }, opts);
  // Wall detour: (4,2) to (4,4) — straight would be 2; wall at y=3 spans
  // x2..7 so the path must round an end.
  const detour = measurePath({ x: 4, y: 2 }, { x: 4, y: 4 }, opts);
  return { flat: flat?.total ?? flat, rough: rough?.total ?? rough, detour: detour?.total ?? detour };
});
// ── Diagonal walls (0.8.114): any-angle segments must block movement the
// same way axis walls do — the whole feature rides on this staying true.
const diag = await dm.evaluate(async () => {
  const { measurePath, terrainSets } = await import('/src/engine/measurePath.ts');
  const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mapEditor');
  const cs = store.cellSize;
  const { blocked, difficult } = terrainSets([]);
  const base = {
    width: store.gridWidth, height: store.gridHeight,
    blocked, difficult, diag15: false, doors: [], cellSize: cs,
  };
  // 45-degree barrier from (9,8) to (13,12) in cell coords (bottom-right
  // quadrant of the 14x12 net map, clear of its terrain fixtures); the
  // route from (12,8) to (9,11) must round the top end instead of crossing.
  const diagWall = [{ id: 'net-diag', x1: 9 * cs, y1: 8 * cs, x2: 13 * cs, y2: 12 * cs }];
  const withoutWall = measurePath({ x: 12, y: 8 }, { x: 9, y: 11 }, { ...base, walls: [] });
  const withWall = measurePath({ x: 12, y: 8 }, { x: 9, y: 11 }, { ...base, walls: diagWall });
  return { without: withoutWall?.total ?? withoutWall, with: withWall?.total ?? withWall };
});
check('ruler: diagonal wall blocks like an axis wall', diag.without === 3
  && typeof diag.with === 'number' && diag.with >= 5, JSON.stringify(diag));

check('ruler: flat run costs its distance', measures.flat === 3, JSON.stringify(measures));
check('ruler: difficult terrain costs +1', measures.rough === 3, `2 squares + 1 = ${measures.rough}`);
check('ruler: wall forces a real detour', typeof measures.detour === 'number' && measures.detour >= 6,
  `straight 2 vs routed ${measures.detour}`);

// ── Player-view policy ──
const vis = (p) => p.evaluate(() => {
  const engine = window.__heroic4eEngine;
  return {
    traps: engine.trapLayer.children.map(c => c.label),
    labels: engine.labelLayer.children.map(c => c.label),
  };
});
const dmVis = await vis(dm);
const plVis = await vis(pl);
check('DM sees trap + hazard + both labels',
  dmVis.traps.includes('trap-n4-pit') && dmVis.traps.includes('trap-n4-lava')
  && dmVis.labels.includes('lab-dm') && dmVis.labels.includes('lab-pub'), JSON.stringify(dmVis));
check('Player sees hazard + public label ONLY',
  plVis.traps.includes('trap-n4-lava') && !plVis.traps.includes('trap-n4-pit')
  && plVis.labels.includes('lab-pub') && !plVis.labels.includes('lab-dm'), JSON.stringify(plVis));

// ── Trap springs on token move, revealed to the player via sync ──
await dm.evaluate(async ({ campaignId }) => {
  const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mapEditor');
  const { useTokenSync } = await import('/src/composables/useTokenSync.ts');
  const ts = useTokenSync(campaignId);
  const t = {
    id: 'n4-orc', name: 'Orc', x: 2, y: 6, size: 'medium', initials: 'OR',
    currentHp: 30, maxHp: 30, statusEffects: [], elevation: 0, hidden: false,
    ownerId: '', visionRange: 0, isPlayerControlled: false, color: 0xcc4444,
  };
  store.tokens.push(t);
  await ts.addToken(t);
  return window.__heroic4eEngine.rebuildTokens(store.tokens, true);
}, { campaignId: setup.campaignId });
await dm.waitForTimeout(1500);

// Synthetic pointer drag on the canvas — real mouse input misses cells
// that scroll outside the window viewport (net-vtt-table lesson):
// offsetX/Y compute from clientX at dispatch, no hit-testing involved.
await dm.evaluate(() => {
  const engine = window.__heroic4eEngine;
  const canvas = engine.getCanvas();
  const rect = canvas.getBoundingClientRect();
  const pt = (cx, cy) => {
    const p = engine.cellToScreen(cx, cy);
    for (const d of [0, 2, 5, 10, 20, 30]) {
      const c = engine.screenToCell(p.x + d, p.y + d);
      if (c && c.x === cx && c.y === cy) return { x: p.x + d, y: p.y + d };
    }
    return p;
  };
  const fire = (type, p2) => canvas.dispatchEvent(new PointerEvent(type, {
    pointerId: 1, isPrimary: true, pointerType: 'mouse', button: 0,
    buttons: type === 'pointerup' ? 0 : 1,
    clientX: rect.left + p2.x, clientY: rect.top + p2.y, bubbles: true, cancelable: true,
  }));
  const from = pt(2, 6), to = pt(4, 6);
  fire('pointerdown', from);
  for (let i = 1; i <= 5; i++) fire('pointermove', { x: from.x + (to.x - from.x) * i / 5, y: from.y + (to.y - from.y) * i / 5 });
  fire('pointerup', to);
});
await dm.waitForTimeout(1500);

const sprung = await dm.evaluate(() => {
  const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mapEditor');
  const trap = store.traps.find(t => t.id === 'n4-pit');
  const banner = document.querySelector('[class*="trap-banner"]')?.textContent ?? '';
  return { sprung: trap?.sprung === true, banner: /Spiked Pit/.test(banner) };
});
check('trap springs when a token lands on it', sprung.sprung && sprung.banner, JSON.stringify(sprung));

let plAfter = null;
for (let i = 0; i < 25; i++) {
  plAfter = await vis(pl);
  if (plAfter.traps.includes('trap-n4-pit')) break;
  await pl.waitForTimeout(1000);
}
check('sprung trap revealed on the player screen via runtime sync',
  plAfter.traps.includes('trap-n4-pit'), JSON.stringify(plAfter.traps));

// ── Ambient effects at the table (weather one-shot, v0.8.108) ──
// Headless note: rAF throttling means only the first-frame bloom spawns —
// assert presence (>0), never steady-state counts.
const wxState = (p) => p.evaluate(() => {
  const w = window.__heroic4eEngine.weather;
  return {
    emitters: w.emitters.size,
    particles: w.particleCount(),
    mode: w.getMode(),
    mid: window.__heroic4eEngine.weatherMidLayer.children.length,
    top: window.__heroic4eEngine.weatherLayer.children.length,
  };
});
const wxDm = await wxState(dm);
const wxPl = await wxState(pl);
check('weather: DM table renders both authored emitters', wxDm.emitters === 2 && wxDm.particles > 0, JSON.stringify(wxDm));
check('weather: player table renders them too', wxPl.emitters === 2 && wxPl.particles > 0, JSON.stringify(wxPl));
check('weather: fog sits in the belowTokens container', wxDm.mid >= 1 && wxDm.top >= 1, JSON.stringify(wxDm));

// Player's own off switch — local, immediate.
const plOff = await pl.evaluate(async () => {
  const prefs = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('preferences');
  prefs.ambientEffects = 'off';
  await new Promise(r => setTimeout(r, 400));
  const w = window.__heroic4eEngine.weather;
  const off = { mode: w.getMode(), particles: w.particleCount() };
  prefs.ambientEffects = 'on';
  await new Promise(r => setTimeout(r, 400));
  return { off, backOn: w.getMode() };
});
check('weather: player off switch kills + restores their own view',
  plOff.off.mode === 'off' && plOff.off.particles === 0 && plOff.backOn === 'on', JSON.stringify(plOff));

// DM scene kill-switch syncs to the player.
await dm.evaluate(async ({ campaignId }) => {
  const fc = await import('/src/firebaseCampaigns.ts');
  await fc.updateSessionFields(campaignId, { weatherOff: true });
}, setup);
let plMode = null;
for (let i = 0; i < 20; i++) {
  plMode = await pl.evaluate(() => window.__heroic4eEngine.weather.getMode());
  if (plMode === 'off') break;
  await pl.waitForTimeout(1000);
}
check('weather: DM scene toggle reaches the player via session sync', plMode === 'off', `mode=${plMode}`);
await dm.evaluate(async ({ campaignId }) => {
  const fc = await import('/src/firebaseCampaigns.ts');
  await fc.updateSessionFields(campaignId, { weatherOff: null });
}, setup);

// ── Cleanup ──
await dm.evaluate(async ({ campaignId, mapId }) => {
  const fc = await import('/src/firebaseCampaigns.ts');
  const em = await import('/src/api/editorMaps.ts');
  await fc.deleteCampaign(campaignId);
  await em.deleteEditorMap(mapId);
}, setup);
console.log('cleanup done');
await b.close();
const pass = checks.filter(Boolean).length;
console.log(`\n[map-vtt-net] ${pass}/${checks.length} checks passed`);
process.exit(pass === checks.length ? 0 : 1);
