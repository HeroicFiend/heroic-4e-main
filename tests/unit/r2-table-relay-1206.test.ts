/**
 * 0.8.365 (lane R2 — EWw0opTa): what a power's line leaves on another player's hero arrives as numbers, with
 * its clock; an aftereffect lands the same way for a hero and a monster.
 *
 *   item 6 — the effect relay carries every key utils/riderEffect readLineEffects counts (damage / save / speed numbers,
 *            conditions, ongoing damage, regeneration, a next-attack rider), bounded, and the rules hold the same lists;
 *   item 8 — "until the end of your turn" is relayed with its clock (the sender's turn, already counted this round);
 *   item 9 — a save that ends a condition lands its aftereffect through one path (endSavedCondition), from the DM's roll
 *            and from the hero's own.
 *
 * Run: node --import tsx --test tests/unit/r2-table-relay-1206.test.ts
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { ref, toRaw } from 'vue';
import {
  RELAY_LIMITS, EFFECT_CONDITION_IDS, EFFECT_ONGOING_TYPES, effectRelay, relayLanding, relayKeysRefused, customEffectId,
} from '../../packages/client/src/utils/tableRelay.ts';
import { zoneLogLine, zoneNameShown } from '../../packages/client/src/utils/zoneLabel.ts';

const read = (rel: string) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const RULES = read('firestore.rules');
const VTT = read('packages/client/src/pages/VttPage.vue');
const VTT_AST = ts.createSourceFile('VttPage.ts', VTT.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1], ts.ScriptTarget.Latest, true);
const transpile = (source: string) => ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
function vttDecl(name: string): string {
  const node = VTT_AST.statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === name);
  assert(node, name);
  return node.getText(VTT_AST);
}
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const listIn = (src: string) => [...src.matchAll(/'([^']+)'/g)].map(m => m[1]);
const asP = (b: Record<string, unknown>) => b as unknown as Parameters<typeof relayLanding>[0];

const B = { fromUid: 'p1', fromName: 'Artur', tokenId: 'tRyn', tokenName: 'Ryn', source: 'Artur', toUid: 'p2' };
const board = [{ id: 'tRyn', name: 'Ryn', x: 1, y: 1, characterId: 'c2' }];

test('item 6: the rules accept the same conditions, ongoing types and bounds the client sends', () => {
  const at = RULES.indexOf('0.8.363 (lane T2 item 1)');
  const block = RULES.slice(at, RULES.indexOf('end 0.8.363 (T2)', at));
  assert.deepEqual(listIn(block.match(/function effectConditionsOk\(l\) \{[\s\S]*?l\.hasOnly\(\[([\s\S]*?)\]\)/)![1]), [...EFFECT_CONDITION_IDS]);
  assert.match(block, new RegExp(`l\\.size\\(\\) <= ${RELAY_LIMITS.maxConditions}`));
  assert.deepEqual(listIn(block.match(/function effectOngoingOk\(m\) \{[\s\S]*?m\.type in \[([\s\S]*?)\]/)![1]), [...EFFECT_ONGOING_TYPES]);
  assert.match(block, new RegExp(`m\\.amount <= ${RELAY_LIMITS.maxRider}`));
  assert.match(block, new RegExp(`d\\.regeneration <= ${RELAY_LIMITS.maxRider}`));
  assert.match(block, new RegExp(`effectRider\\(m, 'extraDamage', ${RELAY_LIMITS.maxRider}\\) && effectRider\\(m, 'attack', ${RELAY_LIMITS.maxBonus}\\) && effectRider\\(m, 'tempHp', ${RELAY_LIMITS.maxRider}\\)`));
  assert.match(block, /d\.duration == 'untilEndOfThisTurn' && 'whose' in d/);
});

test('item 6: effectRelay carries the extras within their bounds; relayLanding reads them back', () => {
  const body = effectRelay({
    ...B, conditionId: customEffectId('Word of Exchange'), duration: 'untilEndOfNextTurn', whose: 'tArtur', custom: { label: 'Word of Exchange' },
    bonuses: { damage: 2, save: 14, speed: 1, initiative: 3 }, conditions: ['dazed', 'quarry', 'dazed', 'slowed', 'blinded', 'weakened', 'deafened'],
    ongoing: { amount: 70, type: 'shadow' }, regeneration: 3.5,
    nextAttack: { by: 'ally', byTokenId: 'tArtur', extraDamage: 4, tempHp: 4, extraDice: 'lots' },
  });
  assert.deepEqual(relayKeysRefused(body), []);
  assert.deepEqual(body.bonuses, { damage: 2, save: 10, speed: 1 });
  assert.deepEqual(body.conditions, ['dazed', 'slowed', 'blinded', 'weakened'], 'designations and repeats dropped, four at most');
  assert.deepEqual(body.ongoing, { amount: 50, type: 'untyped' });
  assert.equal(body.regeneration, 3);
  assert.deepEqual(body.nextAttack, { by: 'ally', byTokenId: 'tArtur', extraDamage: 4, tempHp: 4 });
  const v = relayLanding(asP(body), board);
  assert.ok(v.ok && v.action.kind === 'add-effect');
  if (v.ok && v.action.kind === 'add-effect') {
    assert.deepEqual([v.action.conditions, v.action.ongoing, v.action.regeneration, v.action.nextAttack], [body.conditions, body.ongoing, 3, body.nextAttack]);
  }
});

test('item 8: a this-turn effect needs whose turn it is', () => {
  const body = effectRelay({ ...B, conditionId: 'slowed', duration: 'untilEndOfThisTurn', whose: 'tArtur' });
  const v = relayLanding(asP(body), board);
  assert.ok(v.ok && v.action.kind === 'add-effect' && v.action.duration === 'untilEndOfThisTurn');
  const lost = relayLanding(asP({ ...body, whose: undefined }), board);
  assert.equal(lost.ok, false);
});

test('items 6 + 8: the user\'s own line on another player\'s hero is relayed with its clock and everything it carries', async () => {
  const code = transpile(vttDecl('landOwnLines'));
  const relayed: unknown[] = []; const logs: string[] = [];
  const me = { id: 'tArtur', name: 'Artur', characterId: 'c1', ownerId: 'p1' };
  const ryn = { id: 'tRyn', name: 'Ryn', characterId: 'c2', ownerId: 'p2' };
  const line = { who: 'eachAlly', duration: 'untilEndOfYourTurn', bonuses: { speed: 2 }, conditions: ['partialConcealment'], text: 'Each ally within 5 squares of you gains a +2 bonus to speed and partial concealment until the end of your turn.' };
  const res = { targets: [{ hit: true }] };
  const deps = {
    ownLineEffects: new Map([[res, { hit: [], miss: [], effect: [{ label: 'Veil', text: line.text, line }] }]]), landedOwnLines: new Set(),
    attackSkips: { value: new Set() }, lineAllies: () => [ryn], logDoorEvent: async (m: string) => { logs.push(m); },
    isDm: { value: false }, tokenSync: { mayWrite: (_: string, id: string) => id === 'tArtur' }, landLineOnToken: () => { throw new Error('not mine'); },
    relayEffectTo: async (t: { id: string }, e: unknown) => { relayed.push([t.id, e]); return 'sent'; }, customEffectId, toRaw,
  };
  // read back through the ref, as onApplyAttackDamage / onRequestApplyDamage do: Vue's proxy, not the object keyed
  new Function(...Object.keys(deps), `${code}; return landOwnLines;`)(...Object.values(deps))(ref(res).value, me);
  await flush();
  assert.equal(relayed.length, 1);
  const [id, e] = relayed[0] as [string, Record<string, unknown>];
  assert.equal(id, 'tRyn');
  assert.equal(e.duration, 'untilEndOfThisTurn');
  assert.equal(e.whose, 'tArtur');
  assert.deepEqual([e.bonuses, e.conditions], [{ speed: 2 }, ['partialConcealment']]);
  assert.match(logs[0], /Ryn \(sent to their player\)/);
});

test('items 6 + 8: the hero\'s screen lands the conditions, the ongoing damage and the rider, on the sender\'s this-turn clock', async () => {
  const code = transpile(vttDecl('landEffectRelay'));
  const body = effectRelay({
    ...B, conditionId: customEffectId('Veil'), duration: 'untilEndOfThisTurn', whose: 'tArtur', custom: { label: 'Veil' },
    conditions: ['partialConcealment'], ongoing: { amount: 5, type: 'fire' }, nextAttack: { by: 'ally', byTokenId: 'tArtur', extraDamage: 4 },
  });
  const added: unknown[][] = []; const ongoing: unknown[][] = [];
  const ryn = { id: 'tRyn', name: 'Ryn', x: 1, y: 1, characterId: 'c2', ownerId: 'p2' };
  const deps = {
    store: { tokens: [ryn], gridWidth: 20, gridHeight: 20, tokensOnActiveFloor: () => [] },
    mayLandEffect: () => true, relayLanding, currentUserId: { value: 'p2' }, isDm: { value: false },
    // 0.8.367 (lane C): no fight the table runs here — the board.
    relayFightPlace: () => 'board', landRelayInFight: async () => {},
    tableRelaySeen: new Set<string>(), autoApprovedPrompts: new Set<string>(), campaignId: 'cT',
    claimVttPrompt: async (_: string, id: string) => ({ id, ...body }),
    tokenEffects: { addCondition: async (...a: unknown[]) => { added.push(a.slice(1)); }, addOngoing: async (...a: unknown[]) => { ongoing.push(a.slice(1)); } },
    engine: null, tokenViewAsDm: { value: false }, logDoorEvent: async () => {}, toast: { info: () => {} }, conditionName: (i: string) => i,
  };
  await new Function(...Object.keys(deps), `${code}; return landEffectRelay;`)(...Object.values(deps))({ id: 'fx-p1-0', ...body });
  const clock = { type: 'untilEndOfNextTurn', whose: 'tArtur', count: 0 };
  assert.deepEqual(added[0], ['partialConcealment', clock, 'Artur']);
  assert.deepEqual(ongoing, [[5, 'fire']]);
  assert.deepEqual(added[1][0], 'custom:veil');
  assert.deepEqual(added[1][1], clock);
  assert.deepEqual(added[1][6], { nextAttack: { by: 'ally', byTokenId: 'tArtur', extraDamage: 4 } });
});

test('item 9: a saved condition lands its aftereffect through one path, for a hero or a monster, from either screen', async () => {
  const code = transpile(vttDecl('endSavedCondition'));
  const run = async (dm: boolean, writable: boolean) => {
    const removed: string[] = []; const landed: unknown[] = [];
    const after = [{ label: 'Hold', text: 'The target is slowed (save ends).', line: { conditions: ['slowed'] } }];
    const tok = { id: 'tRyn', activeConditions: [{ conditionId: 'immobilized', aftereffect: after }] };
    const deps = {
      isDm: { value: dm }, tokenSync: { mayWrite: () => writable },
      tokenEffects: { removeCondition: async (_t: unknown, id: string) => { removed.push(id); } },
      landLineOnToken: (t: { id: string }, a: unknown) => { landed.push([t.id, a]); },
    };
    await new Function(...Object.keys(deps), `${code}; return endSavedCondition;`)(...Object.values(deps))(tok, 'immobilized');
    return { removed, landed: landed.length };
  };
  assert.deepEqual(await run(true, false), { removed: ['immobilized'], landed: 1 }, "the DM's roll");
  assert.deepEqual(await run(false, true), { removed: ['immobilized'], landed: 1 }, "the hero's own roll");
  // both save rolls go through it
  assert.match(vttDecl('resolveTurnPrompt'), /await endSavedCondition\(tok, p\.conditionId\)/);
  assert.match(vttDecl('resolveTurnPrompt'), /await endSavedCondition\(selectedCharacterToken\(\) \?\? myToken\.value \?\? null, p\.conditionId\)/);
});

function vttConst(name: string): string {
  const node = VTT_AST.statements.find(s => ts.isVariableStatement(s) && s.declarationList.declarations.some(d => ts.isIdentifier(d.name) && d.name.text === name));
  assert(node, name);
  return node.getText(VTT_AST);
}

test('item 7: a speed number the hero carries changes the shown speed and the squares the move measure allows', () => {
  const code = transpile(`${vttConst('heroSpeed')}\n${vttConst('effectiveSpeed')}\n${vttDecl('conditionNumber')}`);
  const hero = { id: 'tRyn', activeConditions: [{ conditionId: 'custom:fleet', bonuses: { speed: 2 } }] };
  const deps = {
    computed: (f: () => unknown) => ({ get value() { return f(); } }),
    charStats: { value: { speed: 6 } }, selectedCharacterToken: () => hero, myToken: { value: null }, moveMode: { value: 'walk' },
    seatCurrentStats: { value: null as null | { speed: { total: number } } },
  };
  const [heroSpeed, effectiveSpeed] = new Function(...Object.keys(deps), `${code}; return [heroSpeed, effectiveSpeed];`)(...Object.values(deps));
  assert.equal(heroSpeed.value, 8);
  assert.equal(effectiveSpeed.value, 8);
  deps.moveMode.value = 'run';
  assert.equal(effectiveSpeed.value, 10);
  // the strip and the drawer show it
  assert.match(VTT, /:speed="charStats \? heroSpeed : undefined"/);
  // the drawer shows lane TB's current speed (the same effects); with one, the move measure walks it too
  assert.match(VTT, /:current-stats="seatCurrentStats"/);
  deps.moveMode.value = 'walk';
  deps.seatCurrentStats.value = { speed: { total: 2 } };
  assert.equal(effectiveSpeed.value, 2, 'slowed: the drawer and the measure agree');
});

test('item 5: a zone sustained in the Zone Manager lays its Sustain line again — the user, and the creatures still held', () => {
  const code = transpile(vttDecl('layZoneSustain'));
  const laid: Array<[string, string, string | null]> = []; const logs: string[] = [];
  const mage = { id: 'tMage', name: 'Mage', x: 0, y: 0, activeConditions: [] };
  const ogre = { id: 'tOgre', name: 'Ogre', x: 9, y: 9, activeConditions: [{ conditionId: 'immobilized', source: 'Mage' }] };
  const goblin = { id: 'tGob', name: 'Goblin', x: 3, y: 3, activeConditions: [] };
  const bystander = { id: 'tB', name: 'Bat', x: 7, y: 7, activeConditions: [{ conditionId: 'immobilized', source: 'Someone else' }] };
  const deps = {
    initiative: { encounter: { value: { combatants: [{ id: 'cMage', tokenId: 'tMage' }] } } },
    store: { tokens: [mage, ogre, goblin, bystander] }, readLineEffects: (text: string) => ({ effects: [
      { who: 'target', duration: 'untilEndOfNextTurn', conditions: ['immobilized'], text, counted: true },
      { who: 'self', duration: 'untilEndOfNextTurn', bonuses: { ac: 2 }, text: 'You gain a +2 bonus to AC until the end of your next turn.', counted: true },
    ] }),
    lineEffectWords: (e: { text: string }) => e.text,
    landLineOnToken: (t: { id: string }, h: { label: string }, by: string | null) => { laid.push([t.id, h.label, by]); },
    logDoorEvent: async (m: string) => { logs.push(m); },
    // 0.8.370: the log line is built for the writer and for the players (utils/zoneLabel zoneLogLine); a hero's zone here.
    zoneSightFor: () => ({ ownerShown: 'Mage', secret: false, nameHidden: false }), zoneLogLine,
    // 0.8.371: the zone's name as the players are told it rides each entry's own log line.
    zoneNameShown,
  };
  const fn = new Function(...Object.keys(deps), `${code}; return layZoneSustain;`)(...Object.values(deps));
  fn({ id: 'z1', label: 'Grip', powerName: 'Grasping Tide', cells: ['3,3'], ownerCombatantId: 'cMage', ownerName: 'Mage', sustainLine: 'The target remains immobilized until the end of your next turn.' });
  assert.deepEqual(laid.sort(), [['tGob', 'Grasping Tide', 'tMage'], ['tMage', 'Grasping Tide', 'tMage'], ['tOgre', 'Grasping Tide', 'tMage']]);
  assert.match(logs[0], /Grasping Tide sustained/);
  // a zone with no Sustain line lays nothing; the placement keeps the line
  laid.length = 0; fn({ id: 'z2', label: 'x', cells: [] }); assert.equal(laid.length, 0);
  assert.match(read('packages/client/src/composables/placeTemplateZone.ts'), /sustainLine: meta\.sustainLine/);
});

test("the probe's finds: a result read back through its ref still finds its spent riders; a rune under the Hit rides the result", () => {
  // settleNextAttacks: the attacker's temporary hit points from a spent rider, with the result read back through the ref
  const code = transpile(vttDecl('settleNextAttacks'));
  const granted: unknown[] = []; const removed: string[] = [];
  const res = { targets: [{ tokenId: 'tK', hit: true }] };
  const spentNextAttacks = new WeakMap([[res, [{ targetId: 'tK', conditionId: 'custom:woe', tempHp: 3, label: 'Word of Exchange' }]]]);
  const deps = {
    spentNextAttacks, toRaw, store: { tokens: [{ id: 'tK' }] }, isDm: { value: true }, tokenSync: { mayWrite: () => false },
    tokenEffects: { grantTempHp: async (_t: unknown, n: number) => { granted.push(n); }, removeCondition: async (_t: unknown, id: string) => { removed.push(id); } },
  };
  new Function(...Object.keys(deps), `${code}; return settleNextAttacks;`)(...Object.values(deps))(ref(res).value, { id: 'tRyn' });
  assert.deepEqual([granted, removed], [[3], ['custom:woe']]);
  // the rune picked under the Hit: its target side is read by the line reader (the rune reader carries numbers only)
  const attach = vttDecl('attachLineEffectsFrom');
  assert.match(attach, /const riderHit = riderOnHit && riderText \? readLineEffects\(riderText, \{ line: 'hit', abilities, monster \}\)\.effects\.filter\(e => e\.who === 'target'\) : \[\];/);
  assert.match(vttDecl('attachLineEffects'), /!isMonster && riderPlacedOnHit\(power\)\);/);
  assert.doesNotMatch(vttDecl('landRiderOnHits'), /landRiderEffect\(/);
});
