/**
 * 0.8.351 (lane V-PERM-B): the follow-ups to V-PERM's table relay —
 *   1. a player's damage request ('apply-damage') and heal ('heal'), and a DM's surge change on a character another DM
 *      runs ('surge-adjust'), go to every DM of the table (TABLE_DMS) instead of one uid; the DM tab that claims a
 *      prompt lands it, and a heal or surge change on a character is claimed in ONE transaction with its live-doc
 *      write, so a DM tab the rules refuse leaves the prompt for one they allow;
 *   2. My Content's map Public/Private toggle writes `meta.visibility` (the field the rules and the community browse
 *      read), and scripts/map-visibility-audit-1105.mjs carries the old toggle's intent over.
 * The rule side is scripts/check-vtt-rules.mjs ("V-PERM-B" section, emulator).
 *
 * Run: node --import tsx --test tests/unit/v-perm-b-1105.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import {
  TABLE_DMS, RELAY_KEYS, RELAY_LIMITS, TABLE_DM_PROMPT_KEYS, APPLY_LIMITS, healRelay, applyDamageRelay, surgeAdjustRelay,
  promptRecipient, relayKeysRefused, tableDmPromptKeysRefused, relayLanding, applyTargetsLanding, healLivePatch,
} from '../../packages/client/src/utils/tableRelay.ts';
import { surgeAdjustPatch } from '../../packages/client/src/utils/tableDmEdits.ts';
import { nextMapVisibility, mapVisibilityLabel, mapIsShared } from '../../packages/client/src/utils/mapVisibility.ts';
// @ts-expect-error — a plain .mjs script (no types); importing it does not run it (main runs only as the entry point)
import { intendedMetaVisibility } from '../../scripts/map-visibility-audit-1105.mjs';

const read = (rel: string) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const RULES = read('firestore.rules');
const VTT = read('packages/client/src/pages/VttPage.vue');
const scriptOf = (sfc: string) => sfc.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];
const VTT_SCRIPT = scriptOf(VTT);
const VTT_AST = ts.createSourceFile('VttPage.ts', VTT_SCRIPT, ts.ScriptTarget.Latest, true);
const MYC = read('packages/client/src/pages/MyContentPage.vue');
const MYC_AST = ts.createSourceFile('MyContentPage.ts', scriptOf(MYC), ts.ScriptTarget.Latest, true);
const transpile = (source: string) => ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
function declarationIn(ast: ts.SourceFile, name: string): string {
  const node = ast.statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === name
    || ts.isVariableStatement(s) && s.declarationList.declarations.some(d => d.name.getText(ast) === name));
  assert(node, name);
  return node.getText(ast);
}
const vttDecl = (name: string) => declarationIn(VTT_AST, name);
/** Compile VttPage declarations into a function of `deps`, returning the named one. */
function build<T = any>(names: string[], ret: string, deps: Record<string, unknown>): T {
  const code = transpile(names.map(vttDecl).join('\n'));
  return new Function(...Object.keys(deps), `${code}; return ${ret};`)(...Object.values(deps));
}
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

// ── 1. the bodies ────────────────────────────────────────────────────────────────────────────────────────────────────
test('a heal, a damage request and a surge change go to the table\'s DMs with only the keys the rules accept', () => {
  const h = healRelay({ fromUid: 'p1', fromName: 'Artur', tokenId: 'tGuard', tokenName: 'Town Guard', amount: 9.7, source: 'Inspiring Word' });
  assert.equal(h.toUid, TABLE_DMS);
  assert.equal(h.kind, 'heal');
  assert.equal(h.amount, 9);
  assert.equal(h.label, 'Inspiring Word: Town Guard regains 9 hit points');
  assert.deepEqual(relayKeysRefused({ ...h, createdAt: 'ts' }), []);

  const targets = Array.from({ length: 35 }, (_, i) => ({ tokenId: `t${i}`, damage: i === 0 ? 5000 : 4.6, hit: i % 2 === 0 }));
  const d = applyDamageRelay({
    fromUid: 'p1', fromName: 'x'.repeat(120), label: 'y'.repeat(300), applyTargets: targets, damageType: 'fire',
    applyEffects: Array.from({ length: 25 }, () => ({ kind: 'condition' })), alwaysEffects: [], missEffects: [],
    attackerTokenId: 'tArtur',
  });
  assert.equal(d.toUid, TABLE_DMS);
  assert.deepEqual(tableDmPromptKeysRefused({ ...d, createdAt: 'ts' }), []);
  assert.equal((d.applyTargets as unknown[]).length, APPLY_LIMITS.targets);
  assert.deepEqual((d.applyTargets as any[])[0], { tokenId: 't0', damage: APPLY_LIMITS.damage, hit: true });
  assert.deepEqual((d.applyTargets as any[])[1], { tokenId: 't1', damage: 4, hit: false });
  assert.equal((d.applyEffects as unknown[]).length, APPLY_LIMITS.effects);
  assert.ok(String(d.fromName).length <= RELAY_LIMITS.name && String(d.label).length <= RELAY_LIMITS.label);
  assert.ok(!('forcedMoveByPlayer' in d), 'only when the player places the push');
  const withPush = applyDamageRelay({ fromUid: 'p1', fromName: 'A', label: 'l', applyTargets: [targets[0]], damageType: null,
    applyEffects: [], alwaysEffects: [], missEffects: [], attackerTokenId: null, forcedMoveByPlayer: true });
  assert.equal(withPush.forcedMoveByPlayer, true);
  assert.equal(withPush.attackerTokenId, null);
  assert.equal(withPush.damageType, 'untyped');
  assert.deepEqual(tableDmPromptKeysRefused({ ...withPush, tokenId: 'x' }), ['tokenId']);

  const s = surgeAdjustRelay({ fromUid: 'codm', fromName: 'Cora', charId: 'cIll', delta: -3, label: 'mark a healing surge spent on Illathar' });
  assert.deepEqual([s.kind, s.toUid, s.charId, s.amount], ['surge-adjust', TABLE_DMS, 'cIll', -1]);
  assert.deepEqual(tableDmPromptKeysRefused({ ...s, createdAt: 'ts' }), []);
  assert.equal(surgeAdjustRelay({ fromUid: 'a', fromName: 'b', charId: 'c', delta: 1, label: 'l' }).amount, 1);
});

test('firestore.rules holds the same key lists and bounds as the client (V-PERM-B shapes)', () => {
  const start = RULES.indexOf('0.8.351 (V-PERM-B): a player\'s damage request');
  const block = RULES.slice(start, RULES.indexOf('end 0.8.351 (V-PERM-B)', start));
  assert.ok(start > 0 && block.length > 200, 'the V-PERM-B block is in firestore.rules');
  const keysOf = (fn: string) => {
    const body = block.slice(block.indexOf(`function ${fn}(d)`));
    return [...body.match(/hasOnly\(\[([\s\S]*?)\]\)/)![1].matchAll(/'([^']+)'/g)].map(m => m[1]).sort();
  };
  assert.deepEqual(keysOf('validApplyDamageRelay'), [...TABLE_DM_PROMPT_KEYS['apply-damage']].sort());
  assert.deepEqual(keysOf('validSurgeAdjustRelay'), [...TABLE_DM_PROMPT_KEYS['surge-adjust']].sort());
  assert.match(block, new RegExp(`relayList\\(d, 'applyTargets', 1, ${APPLY_LIMITS.targets}\\)`));
  for (const k of ['applyEffects', 'alwaysEffects', 'missEffects']) assert.match(block, new RegExp(`relayList\\(d, '${k}', 0, ${APPLY_LIMITS.effects}\\)`));
  assert.match(block, new RegExp(`d\\.damageType\\.size\\(\\) <= ${APPLY_LIMITS.damageType}`));
  assert.match(block, /&& isDMorCoDM\(\);/, 'only a DM sends a surge change to the table');
  // the heal relay rides V-PERM's token-relay shape
  assert.match(RULES, new RegExp(`d\\.kind == 'heal' && relayKeysOk\\(\\['amount'\\]\\) && relayInt\\(d\\.amount, 1, ${RELAY_LIMITS.maxHeal}\\)`));
  assert.deepEqual([...RELAY_KEYS.heal].sort(), ['kind', 'toUid', 'fromUid', 'fromName', 'label', 'tokenId', 'createdAt', 'amount'].sort());
  assert.match(RULES, /d\.kind in \['designate', 'forced-move', 'temp-hp', 'condition', 'heal'\]/);
  // 0.8.353 (V-PERM-C) appends its own shape (validSurgeSpendRelay) after these two.
  assert.match(RULES, /\|\| validApplyDamageRelay\(d\) \|\| validSurgeAdjustRelay\(d\)/);
});

test('promptRecipient: a creature its player runs → that player; a monster, an NPC, a DM-run character → the DMs', () => {
  const dms = new Set(['dm', 'codm']);
  const isDm = (u: string) => dms.has(u);
  assert.equal(promptRecipient('p1', isDm), 'p1');
  assert.equal(promptRecipient('dm', isDm), TABLE_DMS);
  assert.equal(promptRecipient('codm', isDm), TABLE_DMS);
  assert.equal(promptRecipient(null, isDm), TABLE_DMS);
  assert.equal(promptRecipient('', isDm), TABLE_DMS);
});

// ── the DM tab's checks ──────────────────────────────────────────────────────────────────────────────────────────────
const orc = { id: 'tOrc', name: 'Orc Raider', x: 3, y: 3 };
const npcHero = { id: 'tIll', name: 'Illathar', x: 1, y: 1, characterId: 'cIll' };
const board = [orc, npcHero];

test('relayLanding: a heal on a monster or on a character the DMs run; out-of-range amounts refused', () => {
  const heal = (tokenId: string, amount: number) => ({ ...healRelay({ fromUid: 'p1', fromName: 'Artur', tokenId, tokenName: 'x', amount, source: 'Healing Word' }) });
  assert.deepEqual(relayLanding(heal('tOrc', 9) as any, board), { ok: true, action: { kind: 'heal', tokenId: 'tOrc', characterId: null, amount: 9, source: 'Healing Word' } });
  assert.deepEqual(relayLanding(heal('tIll', 7) as any, board), { ok: true, action: { kind: 'heal', tokenId: 'tIll', characterId: 'cIll', amount: 7, source: 'Healing Word' } });
  assert.equal(relayLanding({ ...heal('tOrc', 9), amount: 0 } as any, board).ok, false);
  assert.equal(relayLanding({ ...heal('tOrc', 9), amount: 1000 } as any, board).ok, false);
  assert.equal(relayLanding(heal('tGone', 9) as any, board).ok, false);
});

test('applyTargetsLanding keeps the targets still on the map and clamps every damage', () => {
  assert.deepEqual(applyTargetsLanding([
    { tokenId: 'tOrc', damage: 7, hit: true },
    { tokenId: 'tGone', damage: 5 },
    { tokenId: 'tIll', damage: 1e9, hit: false },
    { tokenId: 'tOrc', damage: 'lots' as unknown as number },
    { tokenId: 7 as unknown as string, damage: 3 },
  ], board), [
    { tokenId: 'tOrc', damage: 7, hit: true },
    { tokenId: 'tIll', damage: APPLY_LIMITS.damage, hit: false },
    { tokenId: 'tOrc', damage: 0, hit: true },
  ]);
  assert.deepEqual(applyTargetsLanding(null, board), []);
});

test('healLivePatch: capped at maximum, dying ends, bloodied ends above half, nothing when nothing changes', () => {
  assert.deepEqual(healLivePatch({ currentHp: -3, maxHp: 20, conditions: ['dying', 'bloodied', 'prone'] }, 8), { currentHp: 8, conditions: ['bloodied', 'prone'] });
  assert.deepEqual(healLivePatch({ currentHp: 9, maxHp: 20, conditions: ['bloodied'] }, 30), { currentHp: 20, conditions: [] });
  assert.equal(healLivePatch({ currentHp: 20, maxHp: 20, conditions: [] }, 5), null);
  assert.equal(healLivePatch({ currentHp: 5, maxHp: 20 }, 0), null);
});

// ── the player's side ────────────────────────────────────────────────────────────────────────────────────────────────
test('isTableDmUid is the rules\' isDMorCoDM: the owner or a dm / co-dm member row', () => {
  const isTableDmUid = build(['isTableDmUid'], 'isTableDmUid', {
    campaign: { value: { dmUid: 'dm' } }, messaging: { dmTeamUids: { value: ['codm', 'dm2'] } },
  });
  assert.deepEqual(['dm', 'codm', 'dm2', 'p1'].map(isTableDmUid), [true, true, true, false]);
});

test('a heal on a creature only the table may write goes to every DM; one a player runs goes to that player', async () => {
  const sent: any[] = []; const toasts: string[] = [];
  // 0.8.367 (lane C): the recipient is relayRecipientFor's (a creature a table-run fight seats goes to the DMs); no fight here.
  const send = build(['relayRecipientFor', 'sendHealPrompt'], 'sendHealPrompt', {
    isEngineTable: { value: false }, tableEngineSeats: () => false, promptRecipient, isTableDmUid: (u: string) => u === 'dm' || u === 'codm', TABLE_DMS, healRelay,
    selectedCharName: { value: 'Kael' }, currentUserName: { value: 'P' }, currentUserId: { value: 'p1' },
    sendVttPrompt: async (_c: string, b: any) => { sent.push(b); }, campaignId: 'cT',
    toast: { info: (m: string) => toasts.push(m), warn: (m: string) => toasts.push(m) },
  });
  await send({ id: 'tGuard', name: 'Town Guard', ownerId: 'dm' }, 9, 'Inspiring Word');
  await send({ id: 'tMon', name: 'Ghoul' }, 4, 'Inspiring Word');
  await send({ id: 'tIll', name: 'Illathar', ownerId: 'codm', characterId: 'cIll' }, 6, 'Healing Word');
  await send({ id: 'tWolf', name: 'Wolf', ownerId: 'p2' }, 5, 'Healing Word');
  await flush();
  assert.deepEqual(sent.map(b => [b.kind, b.toUid, b.tokenId, b.amount]), [
    ['heal', TABLE_DMS, 'tGuard', 9], ['heal', TABLE_DMS, 'tMon', 4], ['heal', TABLE_DMS, 'tIll', 6], ['heal', 'p2', 'tWolf', 5],
  ]);
  for (const b of sent.slice(0, 3)) assert.deepEqual(relayKeysRefused({ ...b, createdAt: 'ts' }), []);
  assert.match(toasts[0], /sent to the DM to apply/);
  assert.match(toasts[3], /sent to their player to apply/);
  // landHeal's last branch is this one
  assert.match(vttDecl('landHeal'), /await sendHealPrompt\(t, amount, source\);/);
});

test("a player's damage request is built by applyDamageRelay (to every DM), and the Apply on one claims it first", () => {
  // 0.8.367 (lane P): built first (it carries the attack's form for the DM's effect), then sent.
  assert.match(vttDecl('onRequestApplyDamage'), /const relay = applyDamageRelay\(\{/);
  assert.match(vttDecl('onRequestApplyDamage'), /await sendVttPrompt\(campaignId, relay as unknown as/);
  assert.doesNotMatch(vttDecl('onRequestApplyDamage'), /toUid: dmUid/);
  assert.match(VTT, /<div v-for="p in shownIncomingPrompts" :key="p\.id" class="turn-prompt">/);
  assert.match(VTT, /@click="p\.toUid === TABLE_DMS \? approveTableApply\(p\) : approveApplyPrompt\(p\)">Apply<\/button>/);
  assert.match(vttDecl('shownIncomingPrompts'), /\[\.\.\.incomingPrompts\.value, \.\.\.tableDmPending\.value\]/);
});

test("a DM's surge change on a character another DM runs goes to every DM; a player's character still to its player", async () => {
  const sent: any[] = []; const toasts: string[] = []; const adjusted: string[] = [];
  const queue = build(['queueSurgeAdjust'], 'queueSurgeAdjust', {
    partyCharacters: { value: [{ id: 'cIll', name: 'Illathar', ownerUid: 'dm' }, { id: 'cKael', name: 'Kael', ownerUid: 'p1' }, { id: 'cMine', name: 'Mine', ownerUid: 'codm' }] },
    store: { tokens: [{ id: 'tMine', characterId: 'cMine' }] }, currentUserId: { value: 'codm' }, myCharacters: { value: [] },
    tokenEffects: { adjustSurges: async (t: any, d: number) => { adjusted.push(`${t.id} ${d}`); return true; } },
    logDoorEvent: async () => {}, toast: { info: (m: string) => toasts.push(m), warn: (m: string) => toasts.push(m) },
    promptRecipient, isTableDmUid: (u: string) => u === 'dm' || u === 'codm', TABLE_DMS, surgeAdjustRelay,
    sendVttPrompt: async (_c: string, b: any) => { sent.push(b); }, currentUserName: { value: 'Cora' }, campaignId: 'cT',
  });
  await queue('cIll', -1); await queue('cKael', 1); await queue('cMine', -1); await flush();
  assert.deepEqual(adjusted, ['tMine -1'], "the co-DM's own character is written directly");
  assert.deepEqual(sent.map(b => [b.kind, b.toUid, b.charId, b.amount]), [['surge-adjust', TABLE_DMS, 'cIll', -1], ['surge-adjust', 'p1', 'cKael', 1]]);
  assert.deepEqual(tableDmPromptKeysRefused({ ...sent[0], createdAt: 'ts' }), []);
  assert.match(toasts[0], /run by another DM/);
});

// ── the DM tab: route, claim, land ───────────────────────────────────────────────────────────────────────────────────
function routeHarness(auto: boolean) {
  const calls: string[] = [];
  const deps = {
    tableRelaySeen: new Set<string>(), autoApplyDamage: { value: auto }, tableDmPending: { value: [] as any[] },
    approveTableApply: async (p: any) => { calls.push(`apply ${p.id}`); },
    landTableSurgeAdjust: async (p: any) => { calls.push(`surge ${p.id}`); },
    landTableRelay: async (p: any) => { calls.push(`relay ${p.id}`); },
  };
  const route = build(['onTableDmPrompts'], 'onTableDmPrompts', deps);
  return { route, calls, deps };
}

test('every DM tab routes the table-DM prompts: damage (on arrival, or held for Apply), surge changes, relays', () => {
  const list = [{ id: 'a1', kind: 'apply-damage' }, { id: 'h1', kind: 'heal' }, { id: 's1', kind: 'surge-adjust' }, { id: 'd1', kind: 'designate' }];
  let h = routeHarness(true);
  h.route(list); h.route(list);
  assert.deepEqual(h.calls, ['apply a1', 'relay h1', 'surge s1', 'relay d1'], 'each once, the damage applied on arrival');
  assert.deepEqual(h.deps.tableDmPending.value, []);
  h = routeHarness(false);
  h.route(list);
  assert.deepEqual(h.calls, ['relay h1', 'surge s1', 'relay d1']);
  assert.deepEqual(h.deps.tableDmPending.value.map((p: any) => p.id), ['a1'], 'held for a DM\'s Apply');
  h.route(list.slice(1));
  assert.deepEqual(h.deps.tableDmPending.value, [], 'another DM took it: gone from the list');
  assert.match(vttDecl('syncTableRelayWatch'), /watchVttPrompts\(campaignId, TABLE_DMS, onTableDmPrompts\)/);
});

function applyHarness(claimed: any) {
  const calls: string[] = []; const approved: any[] = [];
  const deps = {
    tableRelaySeen: new Set<string>(), tableDmPending: { value: [{ id: 'a1' }, { id: 'a2' }] },
    claimVttPrompt: async (_c: string, id: string) => { calls.push(`claim ${id}`); return claimed; },
    campaignId: 'cT', applyTargetsLanding, store: { tokens: board },
    toast: { info: (m: string) => calls.push(`toast ${m}`) },
    approveApplyPrompt: async (p: any) => { approved.push(p); },
  };
  const apply = build(['approveTableApply'], 'approveTableApply', deps);
  return { apply, calls, approved, deps };
}

test('a DM tab applies a damage request only after claiming it, to the targets still on its map', async () => {
  const p = { id: 'a1', kind: 'apply-damage', toUid: TABLE_DMS, fromName: 'Kael', label: 'Twin Strike: apply 7 damage',
    applyTargets: [{ tokenId: 'tOrc', damage: 7, hit: true }, { tokenId: 'tGone', damage: 3, hit: true }] };
  let h = applyHarness(p);
  await h.apply({ id: 'a1' }); await flush();
  assert.deepEqual(h.calls, ['claim a1']);
  assert.equal(h.approved.length, 1);
  assert.deepEqual(h.approved[0].applyTargets, [{ tokenId: 'tOrc', damage: 7, hit: true }]);
  assert.deepEqual(h.deps.tableDmPending.value.map((x: any) => x.id), ['a2']);
  assert.ok(h.deps.tableRelaySeen.has('a1'));
  h = applyHarness(null);
  await h.apply({ id: 'a1' }); await flush();
  assert.deepEqual([h.calls, h.approved.length], [['claim a1'], 0], 'another DM tab applied it: nothing here');
  h = applyHarness({ ...p, applyTargets: [{ tokenId: 'tGone', damage: 3 }] });
  await h.apply({ id: 'a1' }); await flush();
  assert.equal(h.approved.length, 0);
  assert.match(h.calls[1], /not applied — its targets are no longer on the map/);
});

function landHarness(opts: { claimed?: any; liveResults?: string[]; ensureLive?: boolean; selected?: string | null } = {}) {
  const calls: string[] = []; const patches: any[] = [];
  const results = [...(opts.liveResults ?? ['landed'])];
  const tokens = [{ ...orc, currentHp: 10, maxHp: 46, statusEffects: [] }, { ...npcHero }];
  const deps = {
    store: { tokens, gridWidth: 12, gridHeight: 10, tokensOnActiveFloor: () => tokens },
    campaignId: 'cT', relayLanding, healLivePatch, surgeAdjustPatch,
    claimVttPrompt: async (_c: string, id: string) => { calls.push(`claim ${id}`); return opts.claimed === undefined ? { id } : opts.claimed; },
    claimVttPromptWithLivePatch: async (_c: string, id: string, charId: string, patchOf: (l: any, p: any) => any) => {
      const status = results.shift() ?? 'refused';
      calls.push(`tx ${id} ${charId} ${status}`);
      if (status === 'landed') patches.push(patchOf({ currentHp: 3, maxHp: 30, conditions: ['dying'], surgesUsed: 2, maxSurges: 6 }, { id }));
      return { status };
    },
    tokenEffects: {
      ensureLive: async (t: any) => { calls.push(`seed ${t.id}`); return opts.ensureLive ?? true; },
      applyHeal: async (t: any, a: number) => { calls.push(`heal ${t.id} ${a}`); },
      grantTempHp: async () => {}, addCondition: async () => {}, removeCondition: async () => {},
    },
    toast: { info: (m: string) => calls.push(`toast ${m}`) },
    logDoorEvent: async (m: string) => { calls.push(`log ${m}`); },
    selectedCharId: { value: opts.selected ?? null }, liveLoaded: true,
    combatResources: { applyHealing: (a: number) => calls.push(`own ${a}`) }, persistLiveState: () => calls.push('persist'),
    partyCharacters: { value: [{ id: 'cIll', name: 'Illathar' }] },
    applyDesignation: () => {}, tokenSync: { pushTokenMove: async () => true }, checkTrapSpring: () => {}, engine: null,
    tokenViewAsDm: { value: true }, fogSync: null,
    // 0.8.367 (lane C): no fight the table runs here, so every relay lands on the board (relayFightPlace's 'board').
    tableEngineSeats: () => false, isDm: { value: true }, tableEngine: { hosting: { value: false } },
  };
  const names = ['relayFightPlace', 'landTableRelay', 'claimWithLivePatch', 'landTableCharacterHeal', 'landTableSurgeAdjust'];
  const fns = build<Record<string, (p: any) => Promise<void>>>(names, `({ ${names.join(', ')} })`, deps);
  return { ...fns, calls, patches };
}
const healPrompt = (tokenId: string, amount = 9) => ({ id: 'h1', ...healRelay({ fromUid: 'p1', fromName: 'Kael', tokenId, tokenName: 'x', amount, source: 'Inspiring Word' }) });

test('a heal on a monster or NPC: claimed, then written to its token', async () => {
  const h = landHarness({ claimed: healPrompt('tOrc') });
  await h.landTableRelay(healPrompt('tOrc')); await flush();
  assert.deepEqual(h.calls, ['claim h1', 'heal tOrc 9', 'log Orc Raider regains 9 hit points (Inspiring Word).']);
});

test("a heal on a character the DMs run: claimed in one transaction with its live-doc write; a refused tab leaves it", async () => {
  let h = landHarness();
  await h.landTableRelay(healPrompt('tIll', 8)); await flush();
  assert.deepEqual(h.calls, ['tx h1 cIll landed', 'log Illathar regains 8 hit points (Inspiring Word).']);
  assert.deepEqual(h.patches, [{ currentHp: 11, conditions: [] }], 'from the live doc read inside the transaction (3 + 8)');

  h = landHarness({ liveResults: ['refused'] });
  await h.landTableRelay(healPrompt('tIll')); await flush();
  assert.deepEqual(h.calls, ['tx h1 cIll refused'], 'no claim outside the transaction, nothing written, no toast');

  h = landHarness({ liveResults: ['no-live', 'landed'] });
  await h.landTableRelay(healPrompt('tIll', 5)); await flush();
  assert.deepEqual(h.calls.slice(0, 3), ['tx h1 cIll no-live', 'seed tIll', 'tx h1 cIll landed'], 'seeded from the token, then claimed');

  h = landHarness({ liveResults: ['no-live'], ensureLive: false });
  await h.landTableRelay(healPrompt('tIll', 5)); await flush();
  assert.deepEqual(h.calls, ['tx h1 cIll no-live', 'seed tIll'], 'cannot seed here: left for another DM tab');

  h = landHarness({ selected: 'cIll' });
  await h.landTableRelay(healPrompt('tIll', 6)); await flush();
  assert.deepEqual(h.calls.slice(0, 3), ['claim h1', 'own 6', 'persist'], "the DM's own drawer character heals through its resources");

  h = landHarness({ claimed: { id: 'h1' } });
  await h.landTableRelay({ ...healPrompt('tIll'), amount: 5000 }); await flush();
  assert.equal(h.calls[0], 'claim h1');
  assert.match(h.calls[1], /^toast Kael's healing was not applied — hit points 5000 out of range/);
});

test("a DM's surge change lands where the live doc may be written (one transaction), and only there", async () => {
  const s = { id: 's1', ...surgeAdjustRelay({ fromUid: 'codm', fromName: 'Cora', charId: 'cIll', delta: -1, label: 'x' }) };
  let h = landHarness();
  await h.landTableSurgeAdjust(s); await flush();
  assert.deepEqual(h.calls, ['tx s1 cIll landed', 'log Illathar marks a healing surge spent (from Cora).']);
  assert.deepEqual(h.patches, [{ surgesUsed: 3, maxSurges: 6 }]);
  h = landHarness({ liveResults: ['refused'] });
  await h.landTableSurgeAdjust(s); await flush();
  assert.deepEqual(h.calls, ['tx s1 cIll refused'], "a co-DM who cannot write it: left for the tab that can");
  h = landHarness();
  await h.landTableSurgeAdjust({ ...s, amount: 0 }); await flush();
  assert.deepEqual(h.calls, ['claim s1'], 'a malformed change is just taken off the list');
});

test('claimVttPromptWithLivePatch reads the prompt and the live doc, writes both or neither, and never rejects', () => {
  const src = read('packages/client/src/firebaseCampaigns.ts');
  const fn = src.slice(src.indexOf('export async function claimVttPromptWithLivePatch'), src.indexOf('/** DM requests a skill check'));
  assert.match(fn, /runTransaction\(getDb\(\), async \(tx\) => \{/);
  assert.match(fn, /const snap = await tx\.get\(promptRef\);\s*if \(!snap\.exists\(\)\) return \{ status: 'gone' as const \};/);
  assert.match(fn, /const live = await tx\.get\(liveRef\);\s*if \(!live\.exists\(\)\) return \{ status: 'no-live' as const, prompt \};/);
  assert.match(fn, /if \(patch\) tx\.update\(liveRef, \{ \.\.\.patch, updatedAt: serverTimestamp\(\), updatedBy: /);
  assert.match(fn, /tx\.delete\(promptRef\);/);
  assert.match(fn, /catch \(err\) \{[\s\S]*return \{ status: 'refused' \};/);
  assert.match(read('packages/client/src/composables/useTokenEffects.ts'), /async function ensureLive\(token: MapToken\): Promise<boolean> \{/);
});

// ── 2. My Content's map visibility toggle ────────────────────────────────────────────────────────────────────────────
test('the toggle goes Public ↔ not Public, keeping a campaign share; the chip reads Public / Shared / Private', () => {
  assert.equal(nextMapVisibility({}), 'public');
  assert.equal(nextMapVisibility({ visibility: 'private' }), 'public');
  assert.equal(nextMapVisibility({ visibility: 'shared', sharedWith: ['p1'] }), 'public');
  assert.equal(nextMapVisibility({ visibility: 'public' }), 'private');
  assert.equal(nextMapVisibility({ visibility: 'public', sharedWith: [] , campaignIds: ['c1'] }), 'shared');
  assert.equal(nextMapVisibility({ visibility: 'public', sharedWith: ['p1'] }), 'shared');
  assert.equal(mapVisibilityLabel({ visibility: 'public', campaignIds: ['c1'] }), 'Public');
  assert.equal(mapVisibilityLabel({ visibility: 'shared', sharedWith: ['p1'] }), 'Shared');
  assert.equal(mapVisibilityLabel({ visibility: 'private', campaignIds: ['c1'] }), 'Shared', "an old editor save's 'private' on a campaign map: players read it (the campaign arm)");
  assert.equal(mapVisibilityLabel({}), 'Private');
  assert.equal(mapIsShared({ sharedWith: [], campaignIds: [] }), false);
});

test('My Content writes meta.visibility (never a top-level field) and shows the new state only once written', async () => {
  const writes: Array<[string, string]> = []; const toasts: string[] = [];
  let fail = false;
  const code = transpile(declarationIn(MYC_AST, 'onToggleMapVisibility'));
  const toggle = new Function('nextMapVisibility', 'setEditorMapVisibility', 'toast', `${code}; return onToggleMapVisibility;`)(
    nextMapVisibility,
    async (id: string, v: string) => { if (fail) throw new Error('denied'); writes.push([id, v]); },
    { error: (m: string) => toasts.push(m) },
  );
  const m: any = { id: 'm1', name: 'Crypt', visibility: 'shared', sharedWith: ['p1'], campaignIds: ['c1'] };
  await toggle(m);
  assert.deepEqual(writes, [['m1', 'public']]);
  assert.equal(m.visibility, 'public');
  await toggle(m);
  assert.deepEqual(writes.at(-1), ['m1', 'shared'], 'back to its campaign share, not private');
  fail = true;
  await toggle(m);
  assert.equal(m.visibility, 'shared', 'a refused write leaves the chip as it was');
  assert.equal(toasts.length, 1);
  assert.doesNotMatch(scriptOf(MYC), /updateEditorMap\(/);
  const api = read('packages/client/src/api/editorMaps.ts');
  const set = api.slice(api.indexOf('export async function setEditorMapVisibility'), api.indexOf('export async function deleteEditorMap'));
  assert.match(set, /updateDoc\(doc\(mapsRef, mapId\), \{ 'meta\.visibility': visibility, visibility: deleteField\(\) \}\)/);
  // updateEditorMap still never writes visibility (0.8.311) — the toggle is its own write.
  assert.match(api, /if \(k === 'visibility' \|\| k === 'sharedWith' \|\| k === 'campaignIds' \|\| v === undefined\) continue;/);
});

test("the audit script carries the old toggle's intent over by the same rule", () => {
  const metas = [
    {}, { visibility: 'private' }, { visibility: 'shared', sharedWith: ['p1'] }, { visibility: 'public' },
    { visibility: 'public', campaignIds: ['c1'] }, { visibility: 'public', sharedWith: ['p1'] },
  ];
  for (const meta of metas) {
    const cur = (meta as any).visibility ?? 'private';
    // top-level 'public' = the user pressed Public
    assert.equal(intendedMetaVisibility('public', meta), cur === 'public' ? null : 'public', JSON.stringify(meta));
    // top-level 'private' = the user pressed "not Public": a public meta goes where the toggle now sends it
    assert.equal(intendedMetaVisibility('private', meta), cur === 'public' ? nextMapVisibility(meta) : null, JSON.stringify(meta));
  }
  assert.equal(intendedMetaVisibility(undefined, {}), null);
});
