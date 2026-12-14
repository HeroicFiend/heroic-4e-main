#!/usr/bin/env node
/**
 * 4-PLAYER TABLE SMOKE — permanent harness (DM + three players).
 *
 * The 2-player smoke (smoke-multiplayer.mjs) covers the wiring; this one
 * covers SCALE: three linked characters at once, four-way token sync,
 * initiative with a full party, bulk surge prompts, and concurrent
 * player moves — the failure modes a real table hits that pairwise
 * testing can't.
 *
 * Accounts: tester (DM) + tester2/3/4. All artifacts labeled [CLAUDE-4P]
 * and deleted at the end.
 *
 * Usage: node scripts/smoke-4player.mjs   (vite dev server on :5173)
 */
import { chromium } from 'playwright';
const BASE = process.env.SMOKE_BASE || 'http://localhost:5173';
import { testerAccount } from './lib/tester-accounts.mjs';
const DM = testerAccount();
const PLAYERS = [
  { ...testerAccount(2), charName: '[CLAUDE-4P] Anka' },
  { ...testerAccount(3), charName: '[CLAUDE-4P] Borin' },
  { ...testerAccount(4), charName: '[CLAUDE-4P] Cyra' },
];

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
  for (const c of (await fc.listMyCampaigns(uid)).filter(x => x.name.includes('[CLAUDE-4P]'))) await fc.deleteCampaign(c.id);
  const em = await import('/src/api/editorMaps.ts');
  for (const m of (await em.listEditorMaps()).filter(x => x.name?.includes('[CLAUDE-4P]'))) await em.deleteEditorMap(m.id);
});
const setup = await dm.evaluate(async () => {
  const { useFirebaseAuth } = await import('/src/firebase.ts');
  const uid = useFirebaseAuth().currentUser.value?.uid;
  const fc = await import('/src/firebaseCampaigns.ts');
  const campaignId = await fc.createCampaign(uid, 'tester', { name: '[CLAUDE-4P] table', description: 'smoke' });
  await fc.getOrCreateSession(campaignId, uid);
  const campaign = await fc.getCampaign(campaignId);
  const em = await import('/src/api/editorMaps.ts');
  const cs = 64; const tiles = {};
  for (let x = 0; x < 16; x++) for (let y = 0; y < 12; y++) tiles[`${x},${y}`] = 'stone-floor';
  const mapData = em.serializeMapState({
    mapName: '[CLAUDE-4P] arena', mapId: null, createdBy: uid, createdAt: Date.now(),
    gridWidth: 16, gridHeight: 12, cellSize: cs, feetPerSquare: 5, showGrid: true,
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
check('DM: campaign + arena created', !!setup.campaignId && !!setup.inviteCode, `code=${setup.inviteCode}`);

// ── Players: character + join + link (sequential to limit load) ──
const players = [];
for (const acct of PLAYERS) {
  const p = await signIn(acct, '/builder');
  await p.waitForTimeout(4000);
  const charId = await p.evaluate(async ({ charName }) => {
    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('builder-v3');
    const payload = {
      version: 3, payloadRev: 1, level: 3,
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
    await store.restoreFromPayload(payload, charName, null);
    await new Promise(r => setTimeout(r, 4000));
    return await store.save();
  }, acct);
  await p.goto(`${BASE}/join/${setup.inviteCode}`, { waitUntil: 'load' });
  await p.waitForTimeout(2500);
  await p.locator('button', { hasText: /join/i }).first().click().catch(() => {});
  await p.waitForTimeout(2500);
  const uid = await p.evaluate(async ({ campaignId, charId }) => {
    const fc = await import('/src/firebaseCampaigns.ts');
    const { useFirebaseAuth } = await import('/src/firebase.ts');
    const uid = useFirebaseAuth().currentUser.value?.uid;
    await fc.updateMemberCharacters(campaignId, uid, [charId]);
    return uid;
  }, { campaignId: setup.campaignId, charId });
  players.push({ page: p, acct, charId, uid });
}
check('Players: three characters built + joined + linked',
  players.length === 3 && players.every(pl => pl.charId && pl.uid),
  players.map(pl => pl.charId?.slice(0, 6)).join(','));

// ── All four open the VTT ────────────────────────────────────
await dm.goto(`${BASE}/campaign/${setup.campaignId}/vtt`, { waitUntil: 'load' });
await dm.waitForTimeout(9000);
for (const pl of players) {
  await pl.page.goto(`${BASE}/campaign/${setup.campaignId}/vtt`, { waitUntil: 'load' });
  await pl.page.waitForTimeout(6000);
}

// DM sees all three linked characters (per-id party read at scale)
let partyOnDm = [];
for (let i = 0; i < 10; i++) {
  partyOnDm = await dm.evaluate(async ({ campaignId }) => {
    const fc = await import('/src/firebaseCampaigns.ts');
    const { loadCharacter, useFirebaseAuth } = await import('/src/firebase.ts');
    const uid = useFirebaseAuth().currentUser.value?.uid;
    const members = await fc.getCampaignMembers(campaignId);
    const names = [];
    for (const m of members.filter(x => x.uid !== uid)) {
      for (const cid of m.characterIds ?? []) {
        const c = await loadCharacter(cid).catch(() => null);
        if (c?.name) names.push(c.name);
      }
    }
    return names.sort();
  }, { campaignId: setup.campaignId });
  if (partyOnDm.length === 3) break;
  await dm.waitForTimeout(1000);
}
check('DM: all three party characters readable', partyOnDm.length === 3
  && partyOnDm.every(n => n.startsWith('[CLAUDE-4P]')), JSON.stringify(partyOnDm));

// ── DM seeds 3 PC tokens + a monster; everyone sees 4 ───────
await dm.evaluate(async ({ campaignId, players }) => {
  const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mapEditor');
  const { useTokenSync } = await import('/src/composables/useTokenSync.ts');
  const ts = useTokenSync(campaignId);
  const mk = (o) => ({
    statusEffects: [], elevation: 0, hidden: false, ownerId: '', visionRange: 0,
    isPlayerControlled: false, color: 0xcc4444, size: 'medium', floor: 0, ...o,
  });
  const toks = [
    ...players.map((pl, i) => mk({
      id: `pc-${i}`, name: pl.charName.replace('[CLAUDE-4P] ', ''), x: 2 + i * 2, y: 8,
      initials: 'P' + (i + 1), currentHp: 39, maxHp: 39, color: 0x4488cc,
      ownerId: pl.uid, isPlayerControlled: true, characterId: pl.charId, visionRange: 6,
      initiativeModifier: 1,
    })),
    mk({ id: 'boss', name: 'Ogre', x: 8, y: 3, size: 'large', initials: 'OG', currentHp: 60, maxHp: 60, initiativeModifier: 2 }),
  ];
  for (const t of toks) { store.tokens.push(t); await ts.addToken(t); }
  return window.__heroic4eEngine.rebuildTokens(store.tokensOnActiveFloor(), true);
}, { campaignId: setup.campaignId, players: players.map(pl => ({ uid: pl.uid, charId: pl.charId, charName: pl.acct.charName })) });

let tokenCounts = [];
for (let i = 0; i < 10; i++) {
  tokenCounts = [];
  for (const pl of players) {
    tokenCounts.push(await pl.page.evaluate(() => {
      const s = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mapEditor');
      return s.tokens.length;
    }));
  }
  if (tokenCounts.every(n => n === 4)) break;
  await dm.waitForTimeout(1000);
}
check('All three players see all four tokens', tokenCounts.every(n => n === 4), JSON.stringify(tokenCounts));

// ── Initiative with the full party ───────────────────────────
await dm.evaluate(async ({ campaignId, players }) => {
  const { useInitiative } = await import('/src/composables/useInitiative.ts');
  const t = useInitiative(campaignId);
  const base = {
    charId: null, tokenId: null, hp: 39, maxHp: 39, conditions: [],
    isDelayed: false, isReadied: false, isHidden: false, isDefeated: false,
    immediateUsedThisRound: false, initiative: 0,
  };
  for (let i = 0; i < players.length; i++) {
    await t.addCombatant({
      ...base, name: players[i].charName.replace('[CLAUDE-4P] ', ''), type: 'pc',
      initiativeModifier: 1, ownerId: players[i].uid, charId: players[i].charId, tokenId: `pc-${i}`,
    });
  }
  await t.addCombatant({
    ...base, name: 'Ogre', type: 'monster', initiativeModifier: 2, ownerId: '',
    tokenId: 'boss', hp: 60, maxHp: 60, isHidden: false,
  });
  await t.startEncounter();
  await t.rollInitiative();
}, { campaignId: setup.campaignId, players: players.map(pl => ({ uid: pl.uid, charId: pl.charId, charName: pl.acct.charName })) });
await dm.waitForTimeout(3000);

let trackerCounts = [];
for (let i = 0; i < 8; i++) {
  trackerCounts = [];
  for (const pl of players) {
    trackerCounts.push(await pl.page.evaluate(async ({ campaignId }) => {
      const fc = await import('/src/firebaseCampaigns.ts');
      return await new Promise((resolve) => {
        const unsub = fc.watchEncounter(campaignId, (s) => { unsub(); resolve(s?.combatants?.length ?? 0); });
        setTimeout(() => resolve(-1), 4000);
      });
    }, { campaignId: setup.campaignId }));
  }
  if (trackerCounts.every(n => n === 4)) break;
  await dm.waitForTimeout(1000);
}
check('Initiative: all clients see 4 combatants rolled', trackerCounts.every(n => n === 4), JSON.stringify(trackerCounts));

// Turn advance propagates
const turnBefore = await players[0].page.evaluate(async ({ campaignId }) => {
  const fc = await import('/src/firebaseCampaigns.ts');
  return await new Promise((resolve) => {
    const unsub = fc.watchEncounter(campaignId, (s) => { unsub(); resolve(s?.turnIndex ?? -1); });
  });
}, { campaignId: setup.campaignId });
await dm.evaluate(async ({ campaignId }) => {
  const { useInitiative } = await import('/src/composables/useInitiative.ts');
  await useInitiative(campaignId).nextTurn();
}, { campaignId: setup.campaignId });
await dm.waitForTimeout(2500);
const turnAfter = await players[1].page.evaluate(async ({ campaignId }) => {
  const fc = await import('/src/firebaseCampaigns.ts');
  return await new Promise((resolve) => {
    const unsub = fc.watchEncounter(campaignId, (s) => { unsub(); resolve(s?.turnIndex ?? -1); });
  });
}, { campaignId: setup.campaignId });
check('Turn advance reaches other players', turnAfter === (turnBefore + 1) % 4, `turn ${turnBefore} → ${turnAfter}`);

// ── Bulk surge prompt: DM prompts ALL THREE at once ─────────
await dm.evaluate(async ({ campaignId, players }) => {
  const fc = await import('/src/firebaseCampaigns.ts');
  const { useFirebaseAuth } = await import('/src/firebase.ts');
  const uid = useFirebaseAuth().currentUser.value?.uid;
  for (const pl of players) {
    await fc.sendVttPrompt(campaignId, {
      kind: 'surge', toUid: pl.uid, fromUid: uid, fromName: 'DM',
      label: 'spend a healing surge', amount: 0,
    });
  }
}, { campaignId: setup.campaignId, players: players.map(pl => ({ uid: pl.uid })) });
let toastCounts = [];
for (let i = 0; i < 10; i++) {
  toastCounts = [];
  for (const pl of players) {
    toastCounts.push(await pl.page.evaluate(() =>
      /spend a healing surge/i.test(document.body.textContent) ? 1 : 0));
  }
  if (toastCounts.every(n => n === 1)) break;
  await dm.waitForTimeout(1000);
}
check('Bulk surge prompt lands on ALL three players', toastCounts.every(n => n === 1), JSON.stringify(toastCounts));

// ── Concurrent moves: each player moves their own token ─────
await Promise.all(players.map((pl, i) => pl.page.evaluate(async ({ campaignId, i }) => {
  const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mapEditor');
  const { useTokenSync } = await import('/src/composables/useTokenSync.ts');
  const ts = useTokenSync(campaignId);
  const t = store.tokens.find(x => x.id === `pc-${i}`);
  if (!t) return;
  t.x = 2 + i * 2; t.y = 5;
  await ts.pushTokenMove(`pc-${i}`, t.x, 5);
}, { campaignId: setup.campaignId, i })));
let dmSees = null;
for (let i = 0; i < 10; i++) {
  dmSees = await dm.evaluate(() => {
    const s = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mapEditor');
    return s.tokens.filter(t => t.id.startsWith('pc-')).map(t => t.y);
  });
  if (dmSees.every(y => y === 5)) break;
  await dm.waitForTimeout(1000);
}
check('Concurrent player moves all reach the DM', dmSees?.every(y => y === 5), JSON.stringify(dmSees));

// ── Cleanup ──────────────────────────────────────────────────
await dm.evaluate(async ({ campaignId, mapId }) => {
  const fc = await import('/src/firebaseCampaigns.ts');
  const em = await import('/src/api/editorMaps.ts');
  await fc.deleteCampaign(campaignId);
  await em.deleteEditorMap(mapId);
}, setup);
for (const pl of players) {
  await pl.page.evaluate(async ({ charId }) => {
    const m = await import('/src/firebase.ts');
    const uid = m.useFirebaseAuth().currentUser.value?.uid;
    await m.deleteCharacter?.(uid, charId)?.catch?.(() => {});
  }, { charId: pl.charId }).catch(() => {});
}
console.log('cleanup done');
await b.close();
const pass = checks.filter(Boolean).length;
console.log(`\n[4player-smoke] ${pass}/${checks.length} checks passed`);
process.exit(pass === checks.length ? 0 : 1);
