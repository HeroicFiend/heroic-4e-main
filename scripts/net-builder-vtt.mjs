#!/usr/bin/env node
/**
 * BUILDER → CAMPAIGN → VTT NET — permanent regression harness (N3).
 *
 * The full stat spine: a player builds an L8 Tiefling Fighter (innate
 * resist fire 5 + half level = 9), saves it, links it to a campaign, and
 * the VTT must run on the builder's real numbers:
 *   - the character doc's cachedStats carry defenses + savingThrowBonus +
 *     resistances (the contract attack resolution / saves / resist math read)
 *   - typed damage the DM applies respects the innate resistance
 *   - untyped damage bypasses it (RAW)
 *   - the player's HUD strip shows builder HP
 *
 * Usage: node scripts/net-builder-vtt.mjs   (vite dev server on :5173)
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

// First-run tutorials (0.8.23x) overlay a .tut-backdrop that swallows canvas
// clicks — the DM right-click died on it for weeks as a "context menu"
// timeout. The net plays a RETURNING user: every tour is already done.
const TUTORIALS_DONE = JSON.stringify([
  'builder-intro', 'homebrew-create', 'campaign-setup', 'vtt-basics',
  'map-editor', 'vtt-dm', 'vtt-player',
]);
async function seedTutorialsDone(ctx) {
  await ctx.addInitScript((done) => {
    try { localStorage.setItem('heroic4e_tutorials_done', done); } catch { /* private mode */ }
  }, TUTORIALS_DONE);
}

async function signIn(ctx, acct, path = '/') {
  const p = await ctx.newPage();
  p.on('pageerror', e => console.log('PAGEERROR:', String(e).slice(0, 200)));
  p.on('console', m => {
    if ((m.type() === 'error' || m.type() === 'warning')
      && !/favicon|analytics|Uncaught Error in snapshot listener/i.test(m.text()))
      console.log(`CONSOLE-${m.type().toUpperCase()}:`, m.text().slice(0, 250));
  });
  await p.goto(BASE + path, { waitUntil: 'load' });
  await p.waitForTimeout(2500);
  await p.evaluate(async ({ email, password }) => {
    const { signInWithEmail } = await import('/src/firebase.ts');
    await signInWithEmail(email, password);
    await new Promise(r => setTimeout(r, 1500));
  }, acct);
  return p;
}

// ── Player: build + save the Tiefling Fighter ────────────────
const ctxP = await b.newContext({ viewport: { width: 1500, height: 950 } });
await seedTutorialsDone(ctxP);
const pl = await signIn(ctxP, PLAYER, '/builder');
await pl.waitForTimeout(4000);

const truth = await pl.evaluate(async () => {
  const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('builder-v3');
  await store.setClass('ID_FMP_CLASS_3');   // Fighter
  await store.setRace('ID_FMP_RACE_8');     // Tiefling
  store.level = 8;
  Object.assign(store.baseAbilities, { Str: 18, Con: 14, Dex: 13, Int: 10, Wis: 12, Cha: 14 });
  store.characterName = '[CLAUDE-N3] Ember';
  store.recompute();
  await new Promise(r => setTimeout(r, 3500));
  const snap = store.cachedStatsSnapshot();
  const charId = await store.save();
  return { charId, snap };
});
check('Player: character saved', !!truth.charId, truth.charId ?? 'save failed');
const fireRes = (truth.snap.resistances ?? []).find(r => r.type === 'fire' && r.kind === 'resist');
check('Builder truth: tiefling fire resistance in snapshot', fireRes?.value === 9,
  JSON.stringify(truth.snap.resistances));
check('Builder truth: defenses + save bonus present', truth.snap.defenses?.ac > 10 && typeof truth.snap.savingThrowBonus === 'number',
  `AC ${truth.snap.defenses?.ac}, saves +${truth.snap.savingThrowBonus}`);

// The saved DOC must carry the same contract (both save paths share it now)
const doc = await pl.evaluate(async ({ charId }) => {
  const { loadCharacter } = await import('/src/firebase.ts');
  const c = await loadCharacter(charId);
  return c?.cachedStats ?? null;
}, { charId: truth.charId });
check('Character doc cachedStats match builder truth',
  !!doc && doc.maxHp === truth.snap.maxHp
  && doc.defenses?.ac === truth.snap.defenses.ac
  && doc.savingThrowBonus === truth.snap.savingThrowBonus
  && JSON.stringify(doc.resistances) === JSON.stringify(truth.snap.resistances),
  JSON.stringify({ docHp: doc?.maxHp, truthHp: truth.snap.maxHp, docRes: doc?.resistances }));

// ── DM: campaign + map; player joins + links the character ───
const ctxDM = await b.newContext({ viewport: { width: 1500, height: 950 } });
await seedTutorialsDone(ctxDM);
const dm = await signIn(ctxDM, DM);
await dm.evaluate(async () => {
  const { useFirebaseAuth } = await import('/src/firebase.ts');
  const fc = await import('/src/firebaseCampaigns.ts');
  const uid = useFirebaseAuth().currentUser.value?.uid;
  for (const c of (await fc.listMyCampaigns(uid)).filter(x => x.name.includes('[CLAUDE-N3]'))) await fc.deleteCampaign(c.id);
  const em = await import('/src/api/editorMaps.ts');
  for (const m of (await em.listEditorMaps()).filter(x => x.name?.includes('[CLAUDE-N3]'))) await em.deleteEditorMap(m.id);
});
const setup = await dm.evaluate(async () => {
  const { useFirebaseAuth } = await import('/src/firebase.ts');
  const uid = useFirebaseAuth().currentUser.value?.uid;
  const fc = await import('/src/firebaseCampaigns.ts');
  const campaignId = await fc.createCampaign(uid, 'tester', { name: '[CLAUDE-N3] spine', description: 'net' });
  await fc.getOrCreateSession(campaignId, uid);
  const campaign = await fc.getCampaign(campaignId);
  const em = await import('/src/api/editorMaps.ts');
  const cs = 64; const tiles = {};
  for (let x = 0; x < 10; x++) for (let y = 0; y < 8; y++) tiles[`${x},${y}`] = 'stone-floor';
  const mapData = em.serializeMapState({
    mapName: '[CLAUDE-N3] arena', mapId: null, createdBy: uid, createdAt: Date.now(),
    gridWidth: 10, gridHeight: 8, cellSize: cs, feetPerSquare: 5, showGrid: true,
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

await pl.goto(`${BASE}/join/${setup.inviteCode}`, { waitUntil: 'load' });
await pl.waitForTimeout(2500);
await pl.locator('button', { hasText: /join/i }).first().click().catch(() => {});
await pl.waitForTimeout(2500);
const playerUid = await pl.evaluate(async ({ campaignId, charId }) => {
  const fc = await import('/src/firebaseCampaigns.ts');
  const { useFirebaseAuth } = await import('/src/firebase.ts');
  const uid = useFirebaseAuth().currentUser.value?.uid;
  await fc.updateMemberCharacters(campaignId, uid, [charId]);
  return uid;
}, { campaignId: setup.campaignId, charId: truth.charId });

// ── Both open the VTT; DM seeds the PC token ─────────────────
await dm.goto(`${BASE}/campaign/${setup.campaignId}/vtt`, { waitUntil: 'load' });
await dm.waitForTimeout(9000);
await pl.goto(`${BASE}/campaign/${setup.campaignId}/vtt`, { waitUntil: 'load' });
await pl.waitForTimeout(9000);

await dm.evaluate(async ({ campaignId, playerUid, charId, maxHp }) => {
  const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mapEditor');
  const { useTokenSync } = await import('/src/composables/useTokenSync.ts');
  const ts = useTokenSync(campaignId);
  const t = {
    id: 'n3-pc', name: 'Ember', x: 4, y: 4, size: 'medium', initials: 'EM',
    currentHp: maxHp, maxHp, statusEffects: [], elevation: 0, hidden: false,
    ownerId: playerUid, visionRange: 6, isPlayerControlled: true, characterId: charId,
    color: 0x4488cc,
  };
  store.tokens.push(t);
  await ts.addToken(t);
  return window.__heroic4eEngine.rebuildTokens(store.tokens, true);
}, { campaignId: setup.campaignId, playerUid, charId: truth.charId, maxHp: truth.snap.maxHp });
await dm.waitForTimeout(3000);

// Helper: DM applies damage through the REAL UI — right-click the token,
// open the effects panel, type amount, pick type, click Damage.
async function cellPoint(page, cx, cy) {
  return await page.evaluate(({ cx, cy }) => {
    const engine = window.__heroic4eEngine;
    const rect = engine.getCanvas().getBoundingClientRect();
    for (let sx = 4; sx < rect.width; sx += 5) for (let sy = 4; sy < rect.height; sy += 5) {
      const cell = engine.screenToCell(sx, sy);
      if (cell && cell.x === cx && cell.y === cy) return { x: rect.left + sx, y: rect.top + sy };
    }
    return null;
  }, { cx, cy });
}
async function dmApplyDamage(amount, type) {
  const pt = await cellPoint(dm, 4, 4);
  // A tutorial the seed above doesn't know yet would still cover the canvas —
  // skip it like a user would rather than time out on a dead right-click.
  if (await dm.locator('.tut-skip').isVisible().catch(() => false)) {
    await dm.locator('.tut-skip').click();
    await dm.waitForTimeout(400);
  }
  await dm.mouse.click(pt.x, pt.y, { button: 'right' });
  await dm.waitForTimeout(600);
  const menu = await dm.evaluate(() => Array.from(document.querySelectorAll('.context-item')).map(e => e.textContent.trim()).slice(0, 8));
  console.log('  [dm] context menu:', JSON.stringify(menu));
  await dm.locator('.context-item', { hasText: 'Effects (damage' }).click();
  await dm.waitForTimeout(800);
  const panel = await dm.evaluate(() => !!document.querySelector('.tep'));
  console.log('  [dm] effects panel open:', panel);
  await dm.locator('.tep-amount').fill(String(amount));
  await dm.locator('.tep-type').selectOption(type);
  await dm.locator('.tep-btn--dmg').click();
  await dm.waitForTimeout(2500);
  const log = await dm.evaluate(() => document.body.textContent.match(/Ember takes [^.]+\./)?.[0] ?? null);
  console.log('  [dm] damage log line:', log);
}
// Source of truth: the character's live doc, read through the app's own
// watcher API (avoids the duplicate-firestore-module trap).
const liveHp = () => pl.evaluate(async ({ charId }) => {
  const fc = await import('/src/firebaseCampaigns.ts');
  return await new Promise((resolve) => {
    const unsubs = fc.watchCharacterLiveStates([charId], (m) => {
      const s = m.get(charId);
      unsubs.forEach(u => u());
      resolve(s ? { cur: Number(s.currentHp), max: Number(s.maxHp) } : null);
    });
    setTimeout(() => { unsubs.forEach(u => u()); resolve('no-live-doc'); }, 6000);
  });
}, { charId: truth.charId });

// The auto-pick chain (member read → char load → live bootstrap) takes a
// few seconds after page load — poll rather than snapshot.
let pick = null;
for (let i = 0; i < 20 && !pick; i++) {
  pick = await pl.evaluate((cid) => localStorage.getItem(`vtt-character-${cid}`), setup.campaignId);
  if (!pick) await pl.waitForTimeout(1000);
}
check('Player client auto-picked the linked character', pick === truth.charId,
  `pick=${pick} expected=${truth.charId}`);
let preLive = null;
for (let i = 0; i < 10; i++) {
  preLive = await liveHp();
  if (preLive && preLive !== 'no-live-doc') break;
  await pl.waitForTimeout(1000);
}
check('Player client bootstrapped the live doc at full HP',
  preLive?.cur === truth.snap.maxHp && preLive?.max === truth.snap.maxHp,
  JSON.stringify(preLive));

// DM applies 10 FIRE damage → resist 9 → only 1 lands
await dmApplyDamage(10, 'fire');
await pl.waitForTimeout(3500);
let hp = await liveHp();
check('Typed fire damage respects builder resistance (10 fire − resist 9 = 1)',
  hp?.cur === truth.snap.maxHp - 1 && hp?.max === truth.snap.maxHp,
  `live doc ${JSON.stringify(hp)} (expected ${truth.snap.maxHp - 1}/${truth.snap.maxHp})`);

// Untyped damage bypasses resistance entirely
await dmApplyDamage(10, 'untyped');
await pl.waitForTimeout(3500);
hp = await liveHp();
// Firestore JS SDK 12.x can poison itself mid-session (INTERNAL ASSERTION
// FAILED: Unexpected state, IDs ca9/b815 — reproduced on an IDLE page by
// scripts probe 2026-09-01; headless multi-context makes it likely). Every
// op on the page then surfaces as permission-denied until the SDK heals.
// That's SDK flake, not stat-spine truth — reload both pages (fresh SDK
// instances) and retry ONCE before failing the check.
if (hp?.cur !== truth.snap.maxHp - 11) {
  console.log('  [net] second apply did not land (SDK assertion flake?) — reloading both pages, retrying once');
  await dm.reload({ waitUntil: 'load' });
  await pl.reload({ waitUntil: 'load' });
  // Both pages re-bootstrap (auto-pick chain: member read → char load →
  // live watch) — give them the same patience as the original bootstrap.
  await dm.waitForTimeout(8000);
  await dmApplyDamage(10, 'untyped');
  for (let i = 0; i < 10; i++) {
    hp = await liveHp();
    if (hp && hp !== 'no-live-doc' && hp.cur === truth.snap.maxHp - 11) break;
    await pl.waitForTimeout(1500);
  }
}
check('Untyped damage bypasses resistance (full 10)',
  hp?.cur === truth.snap.maxHp - 11,
  `live doc ${JSON.stringify(hp)} (expected ${truth.snap.maxHp - 11}/${truth.snap.maxHp})`);

// ── Cleanup ──────────────────────────────────────────────────
// N3_KEEP=1 leaves the artifacts in place for post-mortem inspection
// (the start-of-run sweep collects them on the next run anyway).
if (process.env.N3_KEEP) {
  console.log(`N3_KEEP set — keeping campaign=${setup.campaignId} map=${setup.mapId} char=${truth.charId}`);
} else {
  await dm.evaluate(async ({ campaignId, mapId }) => {
    const fc = await import('/src/firebaseCampaigns.ts');
    const em = await import('/src/api/editorMaps.ts');
    await fc.deleteCampaign(campaignId);
    await em.deleteEditorMap(mapId);
  }, setup);
  await pl.evaluate(async ({ charId }) => {
    const { deleteCharacter, useFirebaseAuth } = await import('/src/firebase.ts');
    const uid = useFirebaseAuth().currentUser.value?.uid;
    await deleteCharacter?.(uid, charId).catch?.(() => {});
  }, { charId: truth.charId }).catch(() => {});
  console.log('cleanup done');
}
await b.close();
const pass = checks.filter(Boolean).length;
console.log(`\n[builder-vtt-net] ${pass}/${checks.length} checks passed`);
process.exit(pass === checks.length ? 0 : 1);
