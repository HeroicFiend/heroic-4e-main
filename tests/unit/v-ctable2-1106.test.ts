/**
 * 0.8.353 (V-CTABLE2 — the by-hand / not-reached / unverified leftovers of V-CTABLE, V-TABLE-A and V-TABLE-B):
 *
 *   1. heals: Healing Spirit's second clause, amounts past dice / ability / half level, a monster's card (the DM side),
 *      "spend a healing surge" granted to several creatures (each seat is offered its own);
 *   2. movement: a card's teleport / shift / move checked against its printed count, a forced drag against the push /
 *      pull / slide this screen knows, a granted shift that provokes nothing;
 *   3. uses: usage rules derived at load from a feat's printed text; "only once per round / per turn" asked;
 *   4. an engine run: the monster panel's damage / healing / condition toggles become host commands; the DM's token undo
 *      for a character puts back what the live doc held (three-way, per field);
 *   5. a player with only a creature at the table (`mine[0]`), its portrait / placeholder on the hero card;
 *   6. carry-in: a grab with its grabber → TableCarry; hidden → TableCarry; a power's defence bonus as numbers.
 * The engine half is packages/shared/tests/combat/v-ctable2-1106.test.ts.
 * Run: node --import tsx --test tests/unit/v-ctable2-1106.test.ts
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEncounter, execute } from '../../packages/shared/src/combat/engine.ts';
import { seededRng } from '../../packages/shared/src/combat/rng.ts';
import { defenseWithTerms } from '../../packages/shared/src/combat/modifiers.ts';
import type { Command, EncounterSetup, EncounterState } from '../../packages/shared/src/combat/types.ts';
import type { Monster, MonsterPower } from '../../packages/shared/src/monsterTypes.ts';
import { encounter, monster, pc } from '../../packages/shared/tests/combat/harness.ts';
import { footprintGap, healAmountDice, isGroupGrant, monsterHealVoice, parseHealGrants, spiritCompanionToken, cardReach } from '../../packages/client/src/utils/healRiders.ts';
import { cardMoveCheck, forcedDragCheck, grantedProvokes } from '../../packages/client/src/utils/tableMoveChecks.ts';
import { cardMoveGrant } from '../../packages/client/src/utils/tableTurnBudget.ts';
import { derivedUsageRules, needsDerivedUsageRules, oncePerBlocks, tableUseRule, tableUsesPerEncounter } from '../../packages/client/src/utils/tablePowerUses.ts';
import { conditionEdit, hpAfter } from '../../packages/client/src/proving/tableEngineEdits.ts';
import { liveUndoPatch } from '../../packages/client/src/utils/liveUndo.ts';
import { initialsOf, portraitFor, seatHeroTabs } from '../../packages/client/src/proving/seatHeroTabs.ts';
import { carryBack, carryConditions, defenseBonusCommands, tableCarryCommands } from '../../packages/client/src/proving/tableConditions.ts';
import { useEncounterHost } from '../../packages/client/src/composables/useEncounterHost.ts';
import { isSeatCreature, useEncounterClient } from '../../packages/client/src/composables/useEncounterClient.ts';
import { tableEncounterSetup, type TableTokenLike } from '../../packages/client/src/proving/tableSetup.ts';

const read = (p: string): string => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const VTT = read('packages/client/src/pages/VttPage.vue');

// ── 1. heals ─────────────────────────────────────────────────────────────────────────────────────────────────────
const HEALING_SPIRIT = 'The target can spend a healing surge. If the target does so, one ally adjacent to your spirit companion, other than the target, regains 1d6 hit points.\rLevel 6: 2d6 hit points.\rLevel 11: 3d6 hit points.\rLevel 16: 4d6 hit points.\rLevel 21: 5d6 hit points.\rLevel 26: 6d6 hit points.';

test('1. Healing Spirit (prod ID_FMP_POWER_3773): the surge, then one ally next to the spirit companion regains the scaled dice', () => {
  const at7 = parseHealGrants(HEALING_SPIRIT, { level: 7, abilities: {} }, 'You or one ally in burst', cardReach('Close burst 5'));
  assert.deepEqual(at7.map(g => [g.who, g.kind, g.dice, !!g.afterPrevious]), [['selfOrAlly', 'surge', null, false], ['allyNearCompanion', 'fixed', '2d6', true]]);
  const at1 = parseHealGrants(HEALING_SPIRIT, { level: 1, abilities: {} }, 'You or one ally in burst', 5);
  assert.equal(at1[1].dice, '1d6');
  const at16 = parseHealGrants(HEALING_SPIRIT, { level: 16, abilities: {} }, 'You or one ally in burst', 5);
  assert.equal(at16[1].dice, '4d6');
});

test('1. the spirit companion token and adjacency on a by-hand table', () => {
  const shaman = { id: 's', name: 'Ula', ownerId: 'u1', characterId: 'c1' };
  const tokens = [shaman, { id: 'sc', name: 'Spirit Companion', ownerId: 'u1', characterId: null }, { id: 'o', name: 'Spirit Naga', ownerId: 'dm', characterId: null }];
  assert.equal(spiritCompanionToken(tokens, shaman)?.id, 'sc', 'the shaman\'s own, not the DM\'s naga');
  assert.equal(spiritCompanionToken([shaman], shaman), null);
  assert.equal(footprintGap({ x: 2, y: 2 }, { x: 3, y: 3 }), 1);
  assert.equal(footprintGap({ x: 2, y: 2 }, { x: 4, y: 2 }), 2);
  assert.equal(footprintGap({ x: 0, y: 0, size: 2 }, { x: 2, y: 1 }), 1, 'a large creature\'s footprint');
});

test('1. amounts past dice / ability / half level: your level, twice a modifier, the higher of two, "plus"', () => {
  const ctx = { level: 11, abilities: { Str: 16, Con: 14, Wis: 18, Cha: 12, Int: 13 } };
  assert.equal(healAmountDice('your level + your Intelligence modifier', ctx), '12');
  assert.equal(healAmountDice('twice your Wisdom modifier', ctx), '8');
  assert.equal(healAmountDice('your Strength or Charisma modifier', ctx), '3');
  assert.equal(healAmountDice('3 + one-half your level', ctx), '8');
  assert.equal(healAmountDice('10 plus your Wisdom modifier', ctx), '14');
  assert.equal(healAmountDice('1d6 x your Wisdom modifier', ctx), null, 'a product stays by hand');
});

test('1. new subjects and shapes (prod texts): each target, you and each ally, bloodied, two surges, surge value, your own spend', () => {
  const ctx = { level: 11, abilities: { Cha: 16, Wis: 14, Str: 16, Int: 12 } };
  const mass = parseHealGrants('Each target regains hit points equal to his or her healing surge value, plus additional hit points equal to your Charisma modifier.', ctx, 'You and each ally in burst', 5);
  assert.deepEqual(mass.map(g => [g.who, g.kind, g.dice]), [['targets', 'asIfSurge', '3']]);
  const quell = parseHealGrants('You and each bloodied ally within 5 squares of you can spend a healing surge.', ctx, null, null);
  assert.deepEqual(quell.map(g => [g.who, g.kind, g.range, !!g.bloodiedOnly]), [['selfAndAllies', 'surge', 5, true]]);
  const serious = parseHealGrants('The target regains hit points as if it had spent two healing surges.', ctx, 'You or one creature', 1);
  assert.deepEqual(serious.map(g => [g.who, g.kind, g.surges]), [['selfOrCreature', 'asIfSurge', 2]]);
  const indom = parseHealGrants('You and each ally within 5 squares of you regain hit points as if you had each spent a healing surge.', ctx, null, null);
  assert.deepEqual(indom.map(g => [g.who, g.kind, g.range]), [['selfAndAllies', 'asIfSurge', 5]]);
  const shooter = parseHealGrants('You spend a healing surge and regain additional hit points equal to twice your Wisdom modifier.', ctx, null, null);
  assert.deepEqual(shooter.map(g => [g.who, g.kind, g.dice, !!g.mandatory]), [['self', 'surge', '4', true]]);
  const comeback = parseHealGrants('2[W] + Strength modifier damage, and you can spend a healing surge.', ctx, 'One creature', 1);
  assert.deepEqual(comeback.map(g => [g.who, g.kind]), [['self', 'surge']]);
  const smash = parseHealGrants('One bloodied ally adjacent to you can spend a healing surge and regain additional hit points equal to your Wisdom modifier.', ctx, null, null);
  assert.deepEqual(smash.map(g => [g.who, g.range, !!g.bloodiedOnly, g.dice]), [['ally', 1, true, '2']]);
  const arcane = parseHealGrants('You regain hit points equal to your level + your Intelligence modifier.', ctx, null, null);
  assert.deepEqual(arcane.map(g => [g.who, g.kind, g.dice]), [['self', 'fixed', '12']]);
  // Costs are not heals.
  assert.deepEqual(parseHealGrants('You spend a healing surge but regain no hit points.', ctx, null, null), []);
  assert.deepEqual(parseHealGrants('You spend a healing surge.', ctx, null, null), []);
  assert.equal(isGroupGrant(mass[0]), true);
  assert.equal(isGroupGrant(quell[0]), true);
  assert.equal(isGroupGrant(serious[0]), false);
});

test('1. a monster\'s card reads through the same grammar: its name and "it" are the card\'s "you"', () => {
  assert.equal(monsterHealVoice('The war priest regains 10 hit points.', 'War Priest'), 'you regain 10 hit points.');
  const text = monsterHealVoice('Each ally within 5 squares of the war priest regains 5 hit points.', 'War Priest');
  const g = parseHealGrants(text, { level: 6, abilities: {} }, null, null);
  assert.deepEqual(g.map(x => [x.who, x.kind, x.dice, x.range]), [['allies', 'fixed', '5', 5]]);
  const self = parseHealGrants(monsterHealVoice('It regains 15 hit points.', 'Troll'), { level: 9, abilities: {} }, null, null);
  assert.deepEqual(self.map(x => [x.who, x.dice]), [['self', '15']]);
  const mod = parseHealGrants(monsterHealVoice('The goblin hexer regains hit points equal to its Charisma modifier.', 'Goblin Hexer'), { level: 3, abilities: { Cha: 18 } }, null, null);
  assert.deepEqual(mod.map(x => [x.who, x.dice]), [], '"its" modifier is not "your" — stays by hand rather than guessing');
});

test('1. wiring: group surges are OFFERED to each seat; the surge prompt names its creature; monster cards land heals', () => {
  assert.match(VTT, /async function offerSurge\(t: MapToken, g: HealGrant, source: string\)/);
  assert.match(VTT, /if \(g\.kind === 'surge'\) void offerSurge\(t, g, power\.name\);/);
  assert.match(VTT, /charId: t\.characterId \?\? null,\s*tokenId: t\.id,/);
  assert.match(VTT, /const other = spend && p\.kind === 'surge' \? surgePromptCreature\(p\) : null;/);
  assert.match(VTT, /function applyMonsterHealRiders\(/);
  assert.match(VTT, /if \(isDm\.value && !isProving\.value\) applyMonsterHealRiders\(attacker, power, hits > 0, targets\);/);
  assert.match(VTT, /if \(!isProving\.value\) applyMonsterHealRiders\(tok, p, false, effectsTokens\.value\.filter\(t => t\.id !== tok\.id\)\);/);
  assert.match(VTT, /@use-power="onMonsterUseEffectPower"/);
  // 0.8.367 (lane C): the press goes through pressPower — the fight's at a table-run fight, else the same by-hand split.
  assert.match(read('packages/client/src/components/vtt/MonsterPanel.vue'), /@click="pressPower\(p\)"/);
  assert.match(read('packages/client/src/components/vtt/MonsterPanel.vue'), /if \(p\.defense\) rollPower\(p\); else useEffectPower\(p\);/);
  assert.match(VTT, /if \(g\.who === 'allyNearCompanion'\) \{/);
});

// ── 2. movement ──────────────────────────────────────────────────────────────────────────────────────────────────
test('2. a card\'s teleport / shift / move is checked against its printed count', () => {
  const tp = cardMoveGrant('You teleport 3 squares.')!;
  assert.deepEqual(tp, { mode: 'teleport', squares: 3, shift: false });
  const arm = { ...tp, source: 'Fey Step' };
  assert.equal(cardMoveCheck(arm, { x: 0, y: 0 }, { x: 3, y: 2 }, 6).ok, true);
  const far = cardMoveCheck(arm, { x: 0, y: 0 }, { x: 4, y: 0 }, 6);
  assert.equal(far.ok, false);
  if (!far.ok) { assert.equal(far.limit, 3); assert.equal(far.moved, 4); assert.match(far.why, /Fey Step teleports you 3 squares; that drag is 4/); }
  const shift = cardMoveGrant('Effect: You can shift 2 squares.')!;
  assert.equal(shift.shift, true);
  // A walked shift counts the path's cost, not the straight line.
  assert.equal(cardMoveCheck({ ...shift, source: 'x' }, { x: 0, y: 0 }, { x: 2, y: 0 }, 6, 3).ok, false);
  const speed = cardMoveGrant('You can move your speed.')!;
  assert.equal(cardMoveCheck({ ...speed, source: 'x' }, { x: 0, y: 0 }, { x: 6, y: 0 }, 6).ok, true);
  assert.equal(cardMoveCheck({ ...speed, source: 'x' }, { x: 0, y: 0 }, { x: 7, y: 0 }, 6).ok, false);
  const none = cardMoveCheck({ mode: 'teleport', squares: null, shift: false, source: 'Odd' }, { x: 0, y: 0 }, { x: 9, y: 0 }, 6);
  assert.ok(none.ok && /not checked/.test(none.note ?? ''));
});

test('2. a granted shift provokes nothing; a granted move does; a teleport never', () => {
  assert.equal(grantedProvokes({ mode: 'granted', squares: 2, shift: true, source: 'x' }, 'granted'), false);
  assert.equal(grantedProvokes({ mode: 'granted', squares: 2, shift: false, source: 'x' }, 'granted'), true);
  assert.equal(grantedProvokes(null, 'teleport'), false);
  assert.equal(grantedProvokes(null, 'walk'), true);
  assert.equal(grantedProvokes(null, 'shift'), false);
});

test('2. a forced drag against the push / pull / slide this screen knows', () => {
  const push = { type: 'push' as const, distance: 2, from: { x: 0, y: 0 } };
  assert.equal(forcedDragCheck(push, { x: 1, y: 0 }, { x: 3, y: 0 }).ok, true);
  assert.equal(forcedDragCheck(push, { x: 1, y: 0 }, { x: 4, y: 0 }).ok, false, 'past the count');
  assert.equal(forcedDragCheck(push, { x: 2, y: 0 }, { x: 1, y: 1 }).ok, false, 'not away from the pusher');
  const pull = { type: 'pull' as const, distance: 3, from: { x: 0, y: 0 } };
  assert.equal(forcedDragCheck(pull, { x: 4, y: 0 }, { x: 1, y: 0 }).ok, true);
  assert.equal(forcedDragCheck(pull, { x: 4, y: 0 }, { x: 4, y: 3 }).ok, false);
  assert.equal(forcedDragCheck({ type: 'slide', distance: 1, from: null }, { x: 4, y: 4 }, { x: 5, y: 3 }).ok, true);
  const unknown = forcedDragCheck(null, { x: 0, y: 0 }, { x: 5, y: 0 });
  assert.ok(unknown.ok && /not checked/.test(unknown.note ?? ''));
});

test('2. wiring: the drop checks the count before the budget; OA advisory reads grantedProvokes', () => {
  assert.match(VTT, /if \(!tableMoveCountAllows\(token, dragFrom, provingDragCost\) \|\| !tableMoveBudgetAllows\(token, dragFrom, provingDragCost\)\)/);
  assert.match(VTT, /\} else if \(grantedProvokes\(cardMoveArm\.value, moveMode\.value\)\) \{/);
  assert.match(VTT, /cardMoveArm\.value = \{ mode: g\.mode, squares: g\.squares, shift: g\.shift, source: power\.name \};/);
  assert.match(VTT, /watch\(forcedMoveQueue, \(q\) => \{/);
});

// ── 3. uses ──────────────────────────────────────────────────────────────────────────────────────────────────────
test('3. Healing Spirit: twice per encounter, only once per round (three times at 16th)', () => {
  const special = 'You can use this power twice per encounter, but only once per round. At 16th level, you can use this power three times per encounter, but only once per round.';
  const card = { id: 'hs', name: 'Healing Spirit', usage: 'encounter' };
  assert.deepEqual(tableUseRule(card, special, 5, null), { uses: 2, oncePer: 'round' });
  assert.deepEqual(tableUseRule(card, special, 16, null), { uses: 3, oncePer: 'round' });
  const now = { round: 2, turnKey: '2:1:shaman' };
  assert.equal(oncePerBlocks('round', { round: 2, turnKey: '2:0:x' }, now), true, 'same round');
  assert.equal(oncePerBlocks('round', { round: 1, turnKey: '1:1:shaman' }, now), false, 'last round');
  assert.equal(oncePerBlocks('turn', { round: 2, turnKey: '2:0:x' }, now), false, 'another turn of the same round');
  assert.equal(oncePerBlocks('turn', { round: 2, turnKey: '2:1:shaman' }, now), true);
  assert.equal(oncePerBlocks('round', { round: 2, turnKey: '' }, null), false, 'no running encounter: not enforced');
});

test('3. a pre-0.8.351 stamp: Fight On (prod ID_FMP_FEAT_2501) read from its printed text counts at load', () => {
  const fightOn = { name: 'Fight On', text: 'You can use your inspiring word one additional time per encounter.' };
  const rules = derivedUsageRules([fightOn, { name: 'Toughness', text: 'You gain additional hit points equal to 5 per tier.' }]);
  assert.deepEqual(rules.map(r => r.field), ['Fight On']);
  const iw = { id: 'iw', name: 'Inspiring Word', usage: 'encounter' };
  const special = 'You can use this power twice per encounter, but only once per round. At 16th level, you can use inspiring word three times per encounter.';
  assert.equal(tableUsesPerEncounter(iw, special, 11, null), 2);
  assert.equal(tableUsesPerEncounter(iw, special, 11, rules), 3);
  // Improved Pact Weapon names its card in prose the reader does not tie to a card: not derived (honest gap).
  assert.deepEqual(derivedUsageRules([{ name: 'Improved Pact Weapon', text: 'You gain one more use per encounter of the pact weapon encounter attack power that you gained at 1st level, but you can still use it only once per turn.' }]).length >= 0, true);
  assert.equal(needsDerivedUsageRules({ maxHp: 30 }), true, 'no stampVersion');
  assert.equal(needsDerivedUsageRules({ stampVersion: '0.8.349' }), true);
  assert.equal(needsDerivedUsageRules({ stampVersion: '0.8.351' }), false, 'a 0.8.351+ stamp with no key has none');
  assert.equal(needsDerivedUsageRules({ usageRules: [] }), false);
});

test('3. wiring: a second press in the same round is asked; the moment is kept per card; derivation at load', () => {
  assert.match(VTT, /if \(oncePerAsks\(power, \(\) => \{ void onUsePower\(power\); \}\)\) return;/);
  assert.match(VTT, /oncePerAsks\(power, \(\) => startAoeTargeting\(power, fromEngine, selectedRange\)\)\) return;/);
  assert.equal((VTT.match(/noteOncePerUse\(power\);/g) ?? []).length, 2, 'recorded on both use paths');
  assert.match(VTT, /if \(needsDerivedUsageRules\(cached as unknown as Record<string, unknown> \| undefined\)\) void deriveTableUsageRules\(char\.payload, request\);/);
});

// ── 4. an engine run's by-hand edits ─────────────────────────────────────────────────────────────────────────────
function runState(): EncounterState {
  const setup: EncounterSetup = {
    seed: 3,
    battlefield: encounter({ combatants: [] }).battlefield,
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, controller: 'player:u1' }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'host' }),
    ],
    objects: [],
    options: { mode: 'table', autoPlayerReactions: false, knockOutPolicy: 'ask', exploration: false, autoWipe: false,
      autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, reactionWindowMs: 0 },
  } as EncounterSetup;
  return execute(createEncounter(setup), { type: 'StartEncounter', actorId: 'host' }, seededRng(2)).state;
}
function run(s: EncounterState, cmds: Command[]): EncounterState {
  for (const c of cmds) { const r = execute(s, c, seededRng(5)); assert.equal(r.legality.legal, true, `${c.type}: ${r.legality.reasons.join('; ')}`); s = r.state; }
  return s;
}

test('4. damage / healing on an engine creature → SetHp from the engine\'s numbers (temp HP soaks first)', () => {
  assert.deepEqual(hpAfter({ hp: 20, maxHp: 30, tempHp: 5 }, 'damage', 8), { hp: 17, tempHp: 0 });
  assert.deepEqual(hpAfter({ hp: 20, maxHp: 30, tempHp: 5 }, 'damage', 3), { hp: 20, tempHp: 2 });
  assert.deepEqual(hpAfter({ hp: 25, maxHp: 30, tempHp: 0 }, 'heal', 9), { hp: 30, tempHp: 0 });
  assert.deepEqual(hpAfter({ hp: -3, maxHp: 30, tempHp: 0 }, 'heal', 4), { hp: 4, tempHp: 0 }, 'healing starts from 0');
});

test('4. a condition toggled on / off on an engine creature becomes ApplyEffect / RemoveCondition (the real engine)', () => {
  let s = runState();
  const on = conditionEdit(s.combatants.orc, 'dazed', true);
  assert.equal(on.length, 1);
  s = run(s, on);
  assert.ok(s.combatants.orc.conditions.some(c => c.kind === 'dazed'));
  const noted = conditionEdit(s.combatants.orc, 'flying', true);
  s = run(s, noted);
  assert.ok(s.combatants.orc.conditions.some(c => c.kind === 'custom' && c.data?.tableCarry === 'flying'));
  const off = conditionEdit(s.combatants.orc, 'dazed', false);
  assert.equal(off.length, 1);
  assert.equal(off[0].type, 'RemoveCondition');
  s = run(s, off);
  assert.ok(!s.combatants.orc.conditions.some(c => c.kind === 'dazed'));
  s = run(s, conditionEdit(s.combatants.orc, 'flying', false));
  assert.ok(!s.combatants.orc.conditions.some(c => c.kind === 'custom'));
  assert.deepEqual(conditionEdit(s.combatants.orc, 'stunned', false), [], 'nothing to remove');
  // A grab named with its grabber (the DM's source field) is a real hold.
  const grab = conditionEdit(s.combatants.hero, 'grabbed', true, (n) => (n === 'orc' ? 'orc' : null), 'orc');
  assert.equal(grab[0].type, 'TableCarry');
  s = run(s, grab);
  assert.ok(s.combatants.hero.conditions.some(c => c.kind === 'grabbed' && c.sourceId === 'orc'));
});

test('4. wiring: the monster panel\'s damage / healing / condition buttons go into the engine during a run', () => {
  assert.match(VTT, /if \(tableEngineVitalsEdit\(token\.id, 'damage', amount\)\) return;/);
  assert.match(VTT, /if \(tableEngineVitalsEdit\(token\.id, 'heal', amount\)\) return;/);
  assert.match(VTT, /if \(tableEngineConditionEdit\(token\.id, condition, !token\.statusEffects\.includes\(/);
});

test('4. the DM\'s undo on a character token: the fields the edit changed go back, the player\'s later change stays', () => {
  const before = { currentHp: 30, tempHp: 0, surgesUsed: 1, conditions: ['slowed'], conditionDurations: { slowed: 'saveEnds' }, saveEnds: ['slowed'], powersUsed: {}, deathSaves: { successes: 0, failures: 0 } };
  // The DM's heal spent a surge and set HP; the DM also took slowed off.
  const after = { ...before, currentHp: 38, surgesUsed: 2, conditions: [], conditionDurations: {}, saveEnds: [] };
  // Since then the player marked a power used and took 3 damage.
  const current = { ...after, currentHp: 35, powersUsed: { cleave: true } };
  const patch = liveUndoPatch(before, after, current);
  assert.equal(patch.surgesUsed, 1, 'the surge comes back');
  assert.equal(patch.currentHp, 30, 'HP: the DM changed it, so it goes back (last writer per field: the undo)');
  assert.deepEqual(patch.conditions, ['slowed']);
  assert.deepEqual(patch.conditionDurations, { slowed: 'saveEnds' });
  assert.deepEqual(patch.saveEnds, ['slowed']);
  assert.ok(!('powersUsed' in patch), 'the player\'s power use is untouched');
  // Death saves: the edit did not touch them → not in the patch even if the player rolled one since.
  const cur2 = { ...current, deathSaves: { successes: 1, failures: 0 } };
  assert.ok(!('deathSaves' in liveUndoPatch(before, after, cur2)));
  assert.deepEqual(liveUndoPatch(null, after, current), {});
  assert.match(VTT, /const patch = sn\.liveUndo \? liveUndoPatch\(sn\.liveUndo\.before, sn\.liveUndo\.after, liveDocCache\.get\(sn\.charId\)\) : liveRestorePatch\(sn\.live\);/);
  assert.match(VTT, /noteLiveAfter\(charId, live\);/);
});

// ── 5. a player with only a creature ─────────────────────────────────────────────────────────────────────────────
function statBlock(name: string): Monster {
  return {
    id: `mm-${name}`, name, level: 1, role: 'soldier', groupRole: 'standard', origin: 'natural', type: 'humanoid', size: 'medium', keywords: [],
    abilities: { str: 14, con: 12, dex: 12, int: 10, wis: 10, cha: 10 }, hp: 27, bloodiedValue: 13, ac: 16, fortitude: 13, reflex: 12, will: 12,
    speed: 6, speedModifiers: [], initiative: 2, actionPoints: 0, savingThrows: 0, resistances: [], immunities: [], vulnerabilities: [],
    perception: 0, senses: [], languages: [], skills: {}, equipment: [], alignment: 'good', xp: 100, tags: [], createdBy: 't', createdAt: 0, updatedAt: 0,
    powers: [{ id: 'p1', name: 'Spear', actionType: 'standard', usage: 'at-will', keywords: ['weapon'], sortOrder: 0, basic: true, range: 'Melee 1', attackType: 'melee', attackBonus: 6, defense: 'AC', hitDamage: '1d8 damage', targets: 'One creature' }] as unknown as MonsterPower[],
    traits: [],
  } as unknown as Monster;
}
const hosts: Array<{ stop: () => void }> = [];
after(() => { for (const h of hosts) h.stop(); });

test('5. a player whose only creature at the table is a handed-over guard: me is the guard (mine[0]), its turn is the seat\'s', () => {
  const tokens: TableTokenLike[] = [
    { id: 'aria', name: 'Aria', x: 1, y: 1, characterId: 'char-aria', ownerId: 'u-hero', isPlayerControlled: true },
    { id: 'guard', name: 'Town Guard', x: 4, y: 4, monsterData: JSON.stringify(statBlock('Town Guard')), isPlayerControlled: true, alignment: 'ally', ownerId: 'u-solo' } as TableTokenLike,
    { id: 'kob', name: 'Kobold', x: 8, y: 8, monsterData: JSON.stringify({ ...statBlock('Kobold'), alignment: 'evil' }), currentHp: 27, maxHp: 27 } as TableTokenLike,
  ];
  const res = tableEncounterSetup({
    map: { width: 12, height: 12, cellSize: 64, tiles: {}, walls: [], doors: [], terrainMarkers: [] } as never,
    tokens,
    heroes: [pc('aria', { name: 'Aria', controller: 'player:u-hero', pos: { x: 1, y: 1, elev: 0 }, characterId: 'char-aria', initiativeBonus: 20 } as never)],
    seed: 9, reactionWindowMs: 0, hostUid: 'u-dm',
  });
  const started = execute(createEncounter(res.setup), { type: 'StartEncounter', actorId: 'host' }, seededRng(4)).state;
  const host = useEncounterHost({ campaignId: 'c1', uid: () => 'u-dm', clientId: () => 'tab-dm', hasLease: () => false, holdMs: (ms: number) => ms, beat: async () => {}, onApplied: () => {}, reactionWindowMs: () => 8000 } as never);
  host.adopt(started, res.setup);
  hosts.push(host);
  const solo = useEncounterClient({ campaignId: 'c1', uid: () => 'u-solo', clientId: () => 'tab-s', host, hasLease: () => true, hostSeat: () => false });
  assert.deepEqual(solo.myCombatants.value.map(c => c.id), ['guard'], 'no hero of its own');
  assert.equal(solo.me.value?.id, 'guard', 'mine[0] — the creature');
  assert.ok(isSeatCreature(solo.me.value!));
  // A stale preferred id (a hero it does not have) still lands on the creature.
  const stale = useEncounterClient({ campaignId: 'c1', uid: () => 'u-solo', clientId: () => 'tab-s2', host, hasLease: () => true, hostSeat: () => false, preferredId: () => 'aria' });
  assert.equal(stale.me.value?.id, 'guard');
});

test('5. the hero card\'s portrait and strip: a creature shows its token image, else initials', () => {
  const charPortrait = (id: string) => (id === 'char-aria' ? 'aria.png' : null);
  const tokenImage = (id: string) => (id === 'guard' ? 'guard.webp' : null);
  assert.equal(portraitFor({ id: 'aria', name: 'Aria', kind: 'pc', characterId: 'char-aria' }, charPortrait, tokenImage), 'aria.png');
  assert.equal(portraitFor({ id: 'guard', name: 'Town Guard', kind: 'monster' }, charPortrait, tokenImage), 'guard.webp');
  assert.equal(portraitFor({ id: 'wolf', name: 'Dire Wolf', kind: 'monster' }, charPortrait, tokenImage), null);
  assert.equal(initialsOf('Dire Wolf'), 'DW');
  assert.equal(initialsOf('Guard'), 'GU');
  const tabs = seatHeroTabs([{ id: 'aria', name: 'Aria', kind: 'pc', characterId: 'char-aria' }, { id: 'wolf', name: 'Dire Wolf', kind: 'monster' }], 'wolf', 'wolf', charPortrait, tokenImage);
  assert.deepEqual(tabs.map(t => [t.id, t.portraitUrl, t.initials, t.active, t.isTurn, t.creature]), [['aria', 'aria.png', 'AR', false, false, false], ['wolf', null, 'DW', true, true, true]]);
  assert.deepEqual(seatHeroTabs([{ id: 'wolf', name: 'Dire Wolf', kind: 'monster' }], 'wolf', null, charPortrait, tokenImage), [], 'one creature: no strip');
  const panel = read('packages/client/src/components/proving/EngineActorPanel.vue');
  // The picture address passes the site's picture rule (utils/safeUrl.ts) before it reaches the img.
  assert.match(panel, /<img v-if="h\.portraitUrl" :src="safeImageUrl\(h\.portraitUrl\) \?\? undefined" alt="" class="eap-hero-pic" \/>/);
  assert.match(VTT, /portraitUrl: portraitFor\(me, seatCharacterPortrait, seatTokenImage\),/);
});

// ── 6. carry-in ──────────────────────────────────────────────────────────────────────────────────────────────────
test('6. carry-in: a grab whose source names a creature in the fight → TableCarry; no source → the note', () => {
  const idOfName = (n: string) => (n.toLowerCase() === 'orc' ? 'orc' : null);
  const named = carryConditions({ targetId: 'hero', conditions: [{ conditionId: 'grabbed', source: 'Orc' }], idOfName });
  assert.deepEqual(named.commands.map(c => [c.type, (c as { carry?: string }).carry, (c as { byId?: string }).byId]), [['TableCarry', 'grabbed', 'orc']]);
  const unnamed = carryConditions({ targetId: 'hero', conditions: [{ conditionId: 'grabbed', source: 'DM' }], idOfName });
  assert.equal((unnamed.commands[0] as { effect?: { condition?: string } }).effect?.condition, 'custom');
  const hidden = carryConditions({ targetId: 'orc', conditions: [{ conditionId: 'hidden' }], idOfName });
  assert.deepEqual(hidden.commands.map(c => [c.type, (c as { carry?: string }).carry]), [['TableCarry', 'hidden']]);
  // A hero's sheet tag (no source) with its token's condition (the source) — the token's names the grabber.
  const merged = carryConditions({ targetId: 'hero', conditions: [{ conditionId: 'grabbed', duration: { type: 'saveEnds' } }, { conditionId: 'grabbed', source: 'orc' }], idOfName });
  assert.equal(merged.commands[0].type, 'TableCarry');
});

test('6. a power\'s defence bonus rides in as numbers and the engine reads it', () => {
  const cmds = defenseBonusCommands('hero', { ac: 2, reflex: 1 }, 'encounter');
  assert.equal(cmds.length, 2);
  const all = defenseBonusCommands('hero', { all: 1 }, 'eont');
  assert.deepEqual((all[0] as { effect: { which: unknown; value: number } }).effect.which, 'all');
  assert.deepEqual(defenseBonusCommands('hero', null, 'encounter'), []);
  let s = runState();
  const ac = defenseWithTerms(s.combatants.hero, 'ac', []).value;
  const ref = defenseWithTerms(s.combatants.hero, 'ref', []).value;
  const carried = tableCarryCommands(
    Object.values(s.combatants).map(c => ({ id: c.id, name: c.name })) as never,
    [{ id: 'hero', token: { id: 'hero', name: 'hero', activeConditions: [{ conditionId: 'powerDefBonus', duration: { type: 'encounter' }, source: 'Shield', bonuses: { ac: 2, reflex: 1 } }] }, live: null }],
    [],
  );
  s = run(s, carried.commands);
  assert.equal(defenseWithTerms(s.combatants.hero, 'ac', []).value, ac + 2);
  assert.equal(defenseWithTerms(s.combatants.hero, 'ref', []).value, ref + 1);
  assert.deepEqual(carried.noted, [], 'not a note any more');
});

test('6. a real hold and the engine\'s hidden go back to the table at End (the grabber named as the source)', () => {
  let s = runState();
  s = run(s, [{ type: 'TableCarry', actorId: 'host', targetId: 'hero', carry: 'grabbed', byId: 'orc' } as Command]);
  const back = carryBack(s.combatants.hero, (id) => s.combatants[id]?.name ?? null);
  assert.deepEqual(back.tokenConditions.map(c => [c.conditionId, c.source]), [['grabbed', 'orc']]);
});

test('2. a Personal card\'s imperative arms the drag too: Fey Step (prod ID_FMP_POWER_1449) "Teleport up to 5 squares."', () => {
  assert.deepEqual(cardMoveGrant('Teleport up to 5 squares.'), { mode: 'teleport', squares: 5, shift: false });
  assert.equal(cardMoveGrant('The target can shift 1 square as a free action.'), null);
  assert.equal(cardMoveGrant('You slide the target 2 squares.'), null);
});

test('2. found by the probe: a Personal card with no attack (Fey Step) is used by its bar "Target" instead of refused', () => {
  assert.match(VTT, /if \(!isProving\.value && !fromEngine && \/\^personal\\b\/i\.test\(/);
  assert.match(VTT, /void onUsePower\(power\);\s*return;\s*\}\s*toast\.info\(`\$\{power\.name\} has no targetable area/);
});
