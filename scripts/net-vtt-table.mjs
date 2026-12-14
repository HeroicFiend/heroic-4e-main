#!/usr/bin/env node
/**
 * VTT TABLE-COMPLETE NET — regression harness for the 0.8.077 wave.
 *
 * Covers the loop-of-play additions:
 *   - range-line parsing + AoE geometry + targeting state machine (in-page)
 *   - hit-rider parsing (conditions/ongoing/forced movement)
 *   - multi-target resolution vs real monster defenses carrying riders
 *   - OA advisory on a real token drag that leaves an enemy's reach
 *   - zone-entry advisory on a real token drag into a zone
 *   - surprise round: roll → skip surprised → wrap clears it, round stays 1
 *
 * Usage: node scripts/net-vtt-table.mjs   (vite dev server on :5173)
 */
import { chromium } from 'playwright';
const BASE = process.env.SMOKE_BASE || 'http://localhost:5173';
import { testerAccount } from './lib/tester-accounts.mjs';
const DM = testerAccount();

const checks = [];
function check(name, ok, detail = '') {
  checks.push(ok);
  console.log(`${ok ? '  ✓' : '  ✗ FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1500, height: 950 } });
const dm = await ctx.newPage();
dm.on('pageerror', e => console.log('PAGEERROR:', String(e).slice(0, 200)));
await dm.goto(BASE + '/', { waitUntil: 'load' });
await dm.waitForTimeout(2500);
await dm.evaluate(async ({ email, password }) => {
  // 3D dice OFF: software WebGL in headless runs starves the main thread
  // and delays Firestore watcher echoes past the net's sampling windows.
  localStorage.setItem('heroic4e_dice3d_on', '0');
  const { signInWithEmail } = await import('/src/firebase.ts');
  await signInWithEmail(email, password);
  await new Promise(r => setTimeout(r, 1500));
}, DM);

// ── A. Pure logic, in-page (same modules the VTT imports) ──
const SHARED = '/@fs/C:/Users/15026/Documents/CoworkWorkspace/heroic-4e/packages/shared/src/rules';
const pure = await dm.evaluate(async (SHARED) => {
  const { parseRangeLine, burstCells, blastCells } = await import(`${SHARED}/rangeLine.ts`);
  const { parseHitEffects } = await import(`${SHARED}/hitEffects.ts`);
  const blast = parseRangeLine('Close blast 3');
  const area = parseRangeLine('Area burst 1 within 10');
  const fx = parseHitEffects('2d8 damage, the target is dazed (save ends), takes ongoing 5 fire damage (save ends), and you push the target 3 squares.');
  return {
    blast, area,
    burst1: burstCells(5, 5, 1).length,
    blast3: blastCells(5, 5, 3).length,
    fxKinds: fx.map(e => e.kind).sort(),
    dazed: fx.find(e => e.conditionId === 'dazed')?.duration?.type,
    push: fx.find(e => e.kind === 'forcedMovement')?.movement,
  };
}, SHARED);
check('parseRangeLine: close blast 3 / area burst 1 within 10',
  pure.blast?.form === 'closeBlast' && pure.blast?.size === 3
  && pure.area?.form === 'areaBurst' && pure.area?.size === 1 && pure.area?.range === 10,
  JSON.stringify([pure.blast, pure.area]));
check('geometry: burst 1 = 9 cells, blast 3 = 9 cells', pure.burst1 === 9 && pure.blast3 === 9,
  `${pure.burst1}/${pure.blast3}`);
check('hit riders: dazed save-ends + ongoing + push 3',
  pure.fxKinds.join(',') === 'condition,forcedMovement,ongoing'
  && pure.dazed === 'saveEnds' && pure.push?.type === 'push' && pure.push?.distance === 3,
  JSON.stringify(pure));

// Target-line sides + miss semantics (0.8.078 follow-up).
const tl = await dm.evaluate(async (SHARED) => {
  const { parseTargetLine, missMeansHalfDamage } = await import(`${SHARED}/targetLine.ts`);
  return {
    fireball: parseTargetLine('Each creature in the area'),
    enemies: parseTargetLine('Each enemy in burst'),
    allies: parseTargetLine('Each ally in burst'),
    youAnd: parseTargetLine('You and each ally in burst'),
    trig: parseTargetLine('The triggering enemy in burst'),
    half: missMeansHalfDamage('Half damage.'),
    notHalf: missMeansHalfDamage('The target is slowed.'),
  };
}, SHARED);
check('target lines: creature/enemy/ally/you-and/triggering all classify',
  tl.fireball?.kind === 'creatures' && tl.fireball?.self === 'ifInArea'
  && tl.enemies?.kind === 'enemies' && tl.allies?.kind === 'allies' && tl.allies?.self === 'never'
  && tl.youAnd?.kind === 'allies' && tl.youAnd?.self === 'always'
  && tl.trig?.kind === 'enemies' && tl.half && !tl.notHalf,
  JSON.stringify(tl));

// ── Targeting state machine with fake tokens ──
const targ = await dm.evaluate(async () => {
  const { useVttTargeting } = await import('/src/composables/useVttTargeting.ts');
  const tokens = [
    { id: 'me', name: 'Hero', x: 5, y: 5, size: 1, isPlayerControlled: true, ownerId: 'u1' },
    { id: 'orc', name: 'Orc', x: 8, y: 5, size: 1, isPlayerControlled: false, ownerId: '' },
    { id: 'far', name: 'Far Orc', x: 20, y: 20, size: 1, isPlayerControlled: false, ownerId: '' },
  ];
  let shown = null;
  const t = useVttTargeting({
    tokens: () => tokens,
    showTemplate: (cells, opts) => { shown = { n: cells.length, opts }; },
    clearTemplate: () => { shown = null; },
  });
  const power = { id: 'p1', name: 'Fireburst', attackType: 'Area burst 1 within 10', target: 'Each creature in burst' };
  const started = t.startTargeting(power, 'Area burst 1 within 10', tokens[0]);
  t.moveCursor(8, 5);          // aim the burst at the orc
  t.clickCell(8, 5);           // lock
  const sel = [...(t.state.value?.selectedIds ?? [])];
  const active = t.active.value;
  t.cancel();
  // Fireball on your own head: "each creature" area burst INCLUDES the
  // caster standing in the template (RAW), and catches allies too.
  const ally = { id: 'friend', name: 'Friend', x: 6, y: 5, size: 1, isPlayerControlled: true, ownerId: 'u2' };
  const tokens2 = [tokens[0], tokens[1], ally];
  const t2 = useVttTargeting({ tokens: () => tokens2, showTemplate: () => {}, clearTemplate: () => {} });
  t2.startTargeting(power, 'Area burst 1 within 10', tokens2[0]);
  t2.moveCursor(6, 5); t2.clickCell(6, 5); // burst 1 at (6,5): covers 5..7 — hero, ally, none of orc(8,5)? orc at 8 is outside 5-7
  const selfHit = [...(t2.state.value?.selectedIds ?? [])];
  t2.cancel();
  // Ally-only power selects the ally, not the enemy, not the caster.
  const t3 = useVttTargeting({ tokens: () => tokens2, showTemplate: () => {}, clearTemplate: () => {} });
  t3.startTargeting({ id: 'p2', name: 'Shout', attackType: 'Close burst 5', target: 'Each ally in burst' }, 'Close burst 5', tokens2[0]);
  const allySel = [...(t3.state.value?.selectedIds ?? [])];
  t3.cancel();
  return { started, sel, active, cleared: shown === null, selfHit, allySel };
});
check('targeting: area burst locks on target, selects it, cancel clears',
  targ.sel.includes('orc') && !targ.sel.includes('far') && targ.active && targ.cleared,
  JSON.stringify(targ));
check('fireball catches allies AND the caster inside an area burst',
  targ.selfHit.includes('me') && targ.selfHit.includes('friend') && !targ.selfHit.includes('orc'),
  JSON.stringify(targ.selfHit));
check('ally-only power selects allies, not enemies, not the caster',
  targ.allySel.includes('friend') && !targ.allySel.includes('orc') && !targ.allySel.includes('me'),
  JSON.stringify(targ.allySel));

// ── B. Live table ──
await dm.evaluate(async () => {
  const { useFirebaseAuth } = await import('/src/firebase.ts');
  const fc = await import('/src/firebaseCampaigns.ts');
  const uid = useFirebaseAuth().currentUser.value?.uid;
  for (const c of (await fc.listMyCampaigns(uid)).filter(x => x.name.includes('[CLAUDE-TC]'))) await fc.deleteCampaign(c.id);
  const em = await import('/src/api/editorMaps.ts');
  for (const m of (await em.listEditorMaps()).filter(x => x.name?.includes('[CLAUDE-TC]'))) await em.deleteEditorMap(m.id);
});
const setup = await dm.evaluate(async () => {
  const { useFirebaseAuth } = await import('/src/firebase.ts');
  const uid = useFirebaseAuth().currentUser.value?.uid;
  const fc = await import('/src/firebaseCampaigns.ts');
  const campaignId = await fc.createCampaign(uid, 'tester', { name: '[CLAUDE-TC] table', description: 'net' });
  await fc.getOrCreateSession(campaignId, uid);
  const em = await import('/src/api/editorMaps.ts');
  const cs = 64; const tiles = {};
  for (let x = 0; x < 14; x++) for (let y = 0; y < 12; y++) tiles[`${x},${y}`] = 'stone-floor';
  const mapData = em.serializeMapState({
    mapName: '[CLAUDE-TC] table', mapId: null, createdBy: uid, createdAt: Date.now(),
    gridWidth: 14, gridHeight: 12, cellSize: cs, feetPerSquare: 5, showGrid: true,
    tiles, walls: [], doors: [], objects: [], lights: [], effects: [], labels: [],
    terrainMarkers: [], traps: [], tokens: [], fogMode: 'manual',
    fogRevealed: new Set(), exploredCells: new Set(),
    layers: [{ id: 'tokens', visible: true, locked: false, opacity: 1 }],
    ambientColor: 0xffffff, ambientIntensity: 1,
  });
  const mapId = await em.createEditorMap(mapData);
  await fc.shareMap(campaignId, mapId);
  return { campaignId, uid, mapId };
});
await dm.goto(`${BASE}/campaign/${setup.campaignId}/vtt`, { waitUntil: 'load' });
await dm.waitForTimeout(9000);

// Resolution vs real monster defenses, riders attached.
const resolve = await dm.evaluate(async () => {
  const { useCombatAutomation } = await import('/src/composables/useCombatAutomation.ts');
  // Plain {value} stands in for a Ref — resolveMultiTargetAttack doesn't
  // touch the token list, only the passed targets.
  const auto = useCombatAutomation({ value: [] });
  const orc = {
    id: 'tc-orc', name: 'Orc Raider', x: 6, y: 6,
    monsterData: JSON.stringify({ defenses: { ac: 15, fortitude: 13, reflex: 12, will: 11 } }),
  };
  const res = auto.resolveMultiTargetAttack(
    'Fireburst', 7, 'Reflex', '2d8+5', [orc],
    (t, d) => JSON.parse(t.monsterData).defenses[d.toLowerCase()] ?? null,
    () => null,
    'the target is dazed (save ends) and takes ongoing 5 fire damage (save ends)',
    'Half damage, and the target is slowed until the end of your next turn.',
    'The target is knocked prone.');
  const t0 = res.targets[0];
  const dmg = t0?.damageRoll?.total ?? null;
  const shared = res.targets.find(x => x.damageRoll)?.damageRoll?.total;
  const applyOk = t0?.hit
    ? (t0.attackRoll.isCritical ? t0.applyDamage === 21 /* 2d8+5 maximized */ : t0.applyDamage === dmg)
    : t0?.applyDamage != null; // missHalf → half damage present on the miss
  return {
    defenseValue: t0?.defenseValue,
    hitConsistent: t0?.hit === (t0?.attackRoll.isCritical || (!t0?.attackRoll.isFumble && t0?.attackRoll.total >= 12)),
    effectN: res.effects.length,
    missHalf: res.missHalf,
    missFx: res.missEffects.map(e => e.conditionId ?? e.kind),
    alwaysFx: res.alwaysEffects.map(e => e.conditionId ?? e.kind),
    applyOk, hit: t0?.hit, applyDamage: t0?.applyDamage, shared,
  };
});
check('resolution: real Reflex 12 lookup, hit math consistent, riders attached',
  resolve.defenseValue === 12 && resolve.hitConsistent && resolve.effectN === 2,
  JSON.stringify(resolve));
check('miss semantics: half damage + miss riders + unconditional Effect riders',
  resolve.missHalf && resolve.missFx.includes('slowed') && resolve.alwaysFx.includes('prone') && resolve.applyOk,
  JSON.stringify(resolve));

// Combat log (plans/combat-log): entry + private subdoc round-trip, and
// the intake pipeline (resist → halve → temp HP, RAW non-stacking).
const clog = await dm.evaluate(async (cid) => {
  const { useCombatLog } = await import('/src/composables/useCombatLog.ts');
  const log = useCombatLog(cid);
  await log.record({
    kind: 'power', round: 1,
    actor: { name: 'Net Attacker', side: 'pc' },
    power: { name: 'Fireburst', usage: 'encounter' },
    targeting: { form: 'burst', sizeText: 'burst 1' },
    targets: [{ name: 'Orc Raider', side: 'enemy', outcome: 'hit', damage: { total: 12, type: 'fire' } }],
  }, {
    targets: [{ name: 'Orc Raider', attackRoll: { d20: 15, bonus: 7, total: 22, vsDefense: 'Reflex', defenseValue: 12 } }],
  });
  await new Promise(r => setTimeout(r, 1200));
  log.start();
  await new Promise(r => setTimeout(r, 1500));
  const entry = log.entries.value.find(e => e.power?.name === 'Fireburst');
  const priv = entry?.id ? await log.fetchPrivate(entry.id) : null;
  log.stop();
  return {
    entryFound: !!entry,
    publicHasNoDefense: entry ? !JSON.stringify(entry).includes('defenseValue') : false,
    privateDefense: priv?.targets?.[0]?.attackRoll?.defenseValue ?? null,
  };
}, setup.campaignId);
check('combat log: public entry lands without defense values; DM private carries them',
  clog.entryFound && clog.publicHasNoDefense && clog.privateDefense === 12,
  JSON.stringify(clog));
const { resolveDamageIntake } = await import('../packages/shared/dist/rules/damageIntake.js');
const intake = resolveDamageIntake(20, {
  resistances: [{ label: 'Resist all 2', value: 2 }, { label: 'Primal Swarm 4', value: 4 }],
  vulnerabilities: [], halvings: [{ label: 'Scattered Form' }], tempHp: 2,
});
check('damage intake: RAW non-stacking resist → halve → temp HP (20 → 6)',
  intake.final === 6 && intake.tempHpConsumed === 2,
  JSON.stringify({ final: intake.final, temp: intake.tempHpConsumed }));

// Tokens for the drag advisories: Hero adjacent to Orc.
await dm.evaluate(async ({ campaignId, uid }) => {
  const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('mapEditor');
  const { useTokenSync } = await import('/src/composables/useTokenSync.ts');
  const ts = useTokenSync(campaignId);
  const mk = (t) => ({
    size: 'medium', statusEffects: [], elevation: 0, hidden: false,
    visionRange: 0, color: 0x4488cc, ...t,
  });
  const hero = mk({ id: 'tc-hero', name: 'Hero', x: 2, y: 6, initials: 'HE', currentHp: 30, maxHp: 30, ownerId: uid, isPlayerControlled: true });
  const orc = mk({ id: 'tc-orc', name: 'Orc', x: 3, y: 6, initials: 'OR', currentHp: 30, maxHp: 30, ownerId: '', isPlayerControlled: false, color: 0xcc4444 });
  store.tokens.push(hero, orc);
  await ts.addToken(hero); await ts.addToken(orc);
  // Zone at (8,8)-(9,8) for the entry advisory.
  store.effects.push({ id: 'tc-zone', cells: ['8,8', '9,8', '8,9', '9,9'], color: 0x44cc44, opacity: 0.3, label: 'Cloud of Daggers', description: '1d6 force to any creature entering' });
  return window.__heroic4eEngine.rebuildTokens(store.tokens, true);
}, setup);
await dm.waitForTimeout(1500);

// Synthetic pointer events on the canvas: cells can sit outside the
// window viewport (big grids), where real mouse input can't reach —
// offsetX/Y are computed from clientX at dispatch, no hit-testing.
async function dragToken(fx, fy, tx, ty) {
  await dm.evaluate(({ fx, fy, tx, ty }) => {
    const engine = window.__heroic4eEngine;
    const canvas = engine.getCanvas();
    const rect = canvas.getBoundingClientRect();
    const canvasPoint = (cx, cy) => {
      const p = engine.cellToScreen(cx, cy);
      // cellToScreen may give a corner — nudge until the round-trip agrees.
      for (const d of [0, 2, 5, 10, 20, 30]) {
        const cell = engine.screenToCell(p.x + d, p.y + d);
        if (cell && cell.x === cx && cell.y === cy) return { x: p.x + d, y: p.y + d };
      }
      return p;
    };
    const fire = (type, pt) => canvas.dispatchEvent(new PointerEvent(type, {
      pointerId: 1, isPrimary: true, pointerType: 'mouse', button: 0, buttons: type === 'pointerup' ? 0 : 1,
      clientX: rect.left + pt.x, clientY: rect.top + pt.y, bubbles: true, cancelable: true,
    }));
    const from = canvasPoint(fx, fy);
    const to = canvasPoint(tx, ty);
    fire('pointerdown', from);
    for (let i = 1; i <= 5; i++) {
      fire('pointermove', { x: from.x + (to.x - from.x) * i / 5, y: from.y + (to.y - from.y) * i / 5 });
    }
    fire('pointerup', to);
  }, { fx, fy, tx, ty });
  await dm.waitForTimeout(600);
}
const readToasts = () => dm.evaluate(async () => {
  const { useToast } = await import('/src/composables/useToast.ts');
  return useToast().toasts.value.map(t => t.message);
});

// OA advisory: Hero starts adjacent to Orc, walks away.
await dragToken(2, 6, 2, 3);
let toasts = await readToasts();
check('OA advisory fires when leaving an enemy\'s reach at a walk',
  toasts.some(m => /provokes an opportunity attack from Orc/.test(m)), JSON.stringify(toasts));

// Zone-entry advisory: Hero moves into the zone.
await dragToken(2, 3, 8, 8);
toasts = await readToasts();
check('zone-entry advisory names the zone + description',
  toasts.some(m => /Hero enters Cloud of Daggers/.test(m) && /1d6 force/.test(m)), JSON.stringify(toasts));

// ── Surprise round lifecycle (encounter doc, DM writes) ──
const surprise = await dm.evaluate(async ({ campaignId }) => {
  const { useInitiative } = await import('/src/composables/useInitiative.ts');
  const tr = useInitiative(campaignId);
  tr.start();
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  await wait(1200);
  const base = { charId: null, tokenId: null, hp: 20, maxHp: 20, conditions: [], isDelayed: false, isReadied: false, isHidden: false, isDefeated: false, immediateUsedThisRound: false, ownerId: '' };
  await tr.addCombatant({ ...base, name: 'Hero', type: 'pc', initiative: 0, initiativeModifier: 20 });
  await tr.addCombatant({ ...base, name: 'Orc A', type: 'monster', initiative: 0, initiativeModifier: 0, surprised: true });
  await tr.addCombatant({ ...base, name: 'Orc B', type: 'monster', initiative: 0, initiativeModifier: -20 });
  await wait(800);
  await tr.rollInitiative();
  await wait(800);
  const s1 = JSON.parse(JSON.stringify(tr.encounter.value));
  // Advance through the surprise round until it wraps into round 1 proper.
  for (let i = 0; i < s1.combatants.length + 1; i++) {
    await tr.nextTurn();
    await wait(500);
    if (!tr.encounter.value?.surpriseRound) break;
  }
  const s2 = JSON.parse(JSON.stringify(tr.encounter.value));
  await tr.endEncounter();
  tr.stop();
  const actor1 = s1.combatants[s1.turnIndex];
  return {
    started: s1.surpriseRound === true,
    firstActorNotSurprised: actor1 && !actor1.surprised,
    surprisedSkipped: s1.combatants.some(c => c.surprised),
    ended: s2.surpriseRound === false,
    roundStays1: s2.round === 1,
    flagsCleared: s2.combatants.every(c => !c.surprised),
  };
}, setup);
check('surprise round: starts when someone is surprised, first actor is not surprised',
  surprise.started && surprise.firstActorNotSurprised && surprise.surprisedSkipped, JSON.stringify(surprise));
check('surprise round: wrap clears it, round stays 1, flags cleared',
  surprise.ended && surprise.roundStays1 && surprise.flagsCleared, JSON.stringify(surprise));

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
console.log(`\n[vtt-table-net] ${pass}/${checks.length} checks passed`);
process.exit(pass === checks.length ? 0 : 1);
