/**
 * 0.8.351 lane V-CTABLE — the by-hand campaign table (no engine): OWED-1105 items 25 and 23, the T-HEXBLADE gap and the
 * F-MISC by-hand gaps.
 *
 * Run: node --import tsx --test tests/unit/v-ctable-1105.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { liveVitalsPatch, mergeLiveVitals, vitalsOf } from '../../packages/client/src/utils/liveVitalsMerge.ts';
import { refundPowerUse, tableUseMarks, tableUsesPerEncounter, usageRulesStamp } from '../../packages/client/src/utils/tablePowerUses.ts';
import { pressPowerUse } from '../../packages/shared/src/rules/powerUses.ts';
import { seatVitalsSnapshot } from '../../packages/client/src/utils/seatUndo.ts';
import { allEnemiesDown, placeEncounterPatch } from '../../packages/client/src/utils/encounterLifecycle.ts';
import { cardReach, parseHealGrants } from '../../packages/client/src/utils/healRiders.ts';
import { tableMiscDefense, withMiscDefenseNote } from '../../packages/client/src/utils/tableMiscDefense.ts';
import { creatureNowFromToken } from '../../packages/client/src/utils/tokenCreatureNow.ts';

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

// ── 3. the 800 ms persist: last writer per field ─────────────────────────────────────────────────────────────────
test('race: a player edits HP while the DM has a surge click pending — the DM write keeps the player HP', () => {
  const baseline = vitalsOf({ currentHp: 30, tempHp: 0, surgesUsed: 0, actionPoints: 1, conditions: ['slowed'] });
  // The player's own screen wrote 22 HP (and dropped slowed) inside the DM's 800 ms window.
  const remote = vitalsOf({ currentHp: 22, tempHp: 0, surgesUsed: 0, actionPoints: 1, conditions: [] });
  // The DM's drawer: a surge marked spent, and the stale 30 HP + slowed still on screen.
  const local = vitalsOf({ currentHp: 30, tempHp: 0, surgesUsed: 1, actionPoints: 1, conditions: ['slowed'] });
  const patch = liveVitalsPatch(baseline, local, remote);
  assert.deepEqual(patch, { surgesUsed: 1 }, 'only the DM own change goes out');
  const merged = mergeLiveVitals(baseline, local, remote);
  assert.equal(merged.currentHp, 22);
  assert.deepEqual(merged.conditions, []);
});

test('merge: conditions are a set, powers per card, death saves per count', () => {
  const baseline = vitalsOf({ conditions: ['dazed'], powersUsed: { a: true }, deathSaves: { successes: 0, failures: 1 } });
  const remote = vitalsOf({ conditions: ['dazed', 'prone'], powersUsed: { a: true, b: true }, deathSaves: { successes: 1, failures: 1 } });
  const local = vitalsOf({ conditions: ['dazed', 'marked'], powersUsed: {}, deathSaves: { successes: 0, failures: 2 } });
  const merged = mergeLiveVitals(baseline, local, remote);
  assert.deepEqual(merged.conditions.sort(), ['dazed', 'marked', 'prone']);
  assert.deepEqual(merged.powersUsed, { b: true }, 'a un-pressed here, b pressed there');
  assert.deepEqual(merged.deathSaves, { successes: 1, failures: 2 });
  assert.deepEqual(liveVitalsPatch(baseline, baseline, remote), {}, 'nothing changed here: nothing written');
});

test('VttPage persists through the merge, not the whole block', () => {
  const src = read('packages/client/src/pages/VttPage.vue');
  assert.match(src, /async function writeLiveVitals\(/);
  assert.match(src, /runTransaction\(getDb\(\), async \(tx\) => \{\s*const snap = await tx\.get\(ref\);/);
  assert.match(src, /const view = mergeLiveVitals\(liveBaseline, localLiveVitals\(\), remote\);/);
  assert.doesNotMatch(src, /powersUsed,\s*\n\s*ongoingDamage: myOngoingDamage\.value\.map/, 'the old whole-block write is gone');
});

// ── 8. the power bar counts uses with powerUsesSpent ─────────────────────────────────────────────────────────────
test('power bar: Inspiring Word 2 of 2 → 1 of 2 → used; Improved Pact Weapon from the stamp', () => {
  const iw = { id: 'p1', name: 'Inspiring Word', usage: 'encounter' };
  const special = 'You can use this power twice per encounter, but only once per round. At 16th level, you can use inspiring word three times per encounter.';
  assert.equal(tableUsesPerEncounter(iw, special, 5, []), 2);
  assert.equal(tableUsesPerEncounter(iw, special, 16, []), 3);
  // Fight On's sentence rides the stamp (its modify on Inspiring Word, Field "Fight On").
  const stamp = usageRulesStamp(new Map([['inspiring word', [
    { field: '_ADDITIONAL_USES', value: '1', source: 'ID_FMP_FEAT_2501' },
    { field: 'Fight On', value: 'You can use your inspiring word one additional time per encounter.', source: 'ID_FMP_FEAT_2501' },
  ]], ['id_fmp_power_13747', [
    { field: 'Special', value: 'You can use this power twice per encounter, but only once per turn.', source: 'ID_WOG_HEXBLADE_CLASS_FEATURE_7' },
  ]]]));
  assert.equal(stamp.length, 2, 'the bare "_ADDITIONAL_USES 1" is not a sentence the readers use');
  assert.equal(tableUsesPerEncounter(iw, special, 11, stamp), 3);
  const well = { id: 'uuid-1', internalId: 'ID_FMP_POWER_13747', name: 'Well of Light', usage: 'encounter' };
  assert.equal(tableUsesPerEncounter(well, null, 5, stamp), 2);
  assert.equal(tableUsesPerEncounter(well, null, 5, []), 1, 'no stamp (an old save): one use, as before');

  let state: { powersUsed: Record<string, boolean>; powerUsesSpent: Record<string, number> } = { powersUsed: {}, powerUsesSpent: {} };
  const marks = () => tableUseMarks([{ id: 'p1', usage: 'encounter' }], { p1: 2 }, new Set(Object.keys(state.powersUsed)), state.powerUsesSpent);
  assert.equal(marks().p1.note, '2 of 2 left');
  state = { ...state, ...pressPowerUse(state, 'p1', 2) } as typeof state;
  assert.equal(marks().p1.note, '1 of 2 left');
  state = { ...state, ...pressPowerUse(state, 'p1', 2) } as typeof state;
  assert.equal(state.powersUsed.p1, true);
  assert.equal(marks().p1, undefined, 'used: the bar crosses it out by the hand toggle');
  // A Reliable miss gives one use back.
  const back = refundPowerUse(state, 'p1', 2);
  assert.deepEqual(back, { powersUsed: {}, powerUsesSpent: { p1: 1 } });
});

test('power bar wiring: usePowerUsage presses one use, rests clear the count, the live doc carries it', () => {
  const pu = read('packages/client/src/composables/usePowerUsage.ts');
  assert.match(pu, /pressPowerUse\(\{ powersUsed: \{\}, powerUsesSpent: usesSpent\.value \}, powerId, maxUsesOf\(powerId\)\)/);
  // 0.8.353 (O-ITEMS2 + B-HYB3): the rest keeps a consumable stack's partial count and resets the day's poison vials.
  assert.match(pu, /function extendedRest\(\): void \{[\s\S]*?usesSpent\.value = Object\.fromEntries\(Object\.entries\(usesSpent\.value\)\.filter\(/);
  const vtt = read('packages/client/src/pages/VttPage.vue');
  assert.match(vtt, /powerUsage\.syncFromLiveState\(s\.powersUsed \?\? \{\}, s\.powerUsesSpent\)/);
  assert.match(vtt, /powerUsesSpent: \{ \.\.\.powerUsage\.usesSpent\.value \}/);
  assert.match(vtt, /tableUseMarks\(powerUsage\.encounterPowers\.value, playerUsesMax\.value/);
  assert.match(read('packages/client/src/stores/builder-v3.ts'), /usageRules: u/);
});

// ── 5. undo covers powers used and death saves ───────────────────────────────────────────────────────────────────
test('seat undo snapshot holds powers used, a card count, death saves and Second Wind', () => {
  const used = new Set(['p1']);
  const snap = seatVitalsSnapshot({ currentHp: 10, tempHp: 0, surgesRemaining: 3, activeConditions: [], deathSaves: { successes: 1, failures: 2 }, secondWindUsed: true, usedPowers: used, usesSpent: { p2: 1 } });
  used.add('p3');
  assert.deepEqual(snap.usedPowers, ['p1'], 'a copy, not the live set');
  assert.deepEqual(snap.deathSaves, { successes: 1, failures: 2 });
  assert.deepEqual(snap.usesSpent, { p2: 1 });
  const vtt = read('packages/client/src/pages/VttPage.vue');
  assert.match(vtt, /pushSeatVitalsUndo\('death save'\);\s*const r = combatResources\.rollDeathSave/);
  assert.match(vtt, /if \(!isProving\.value\) pushPowerUseUndo\(power\.id\);\s*const result = powerUsage\.usePower\(power\);/);
  assert.match(vtt, /powerUsage\.usedPowers\.value = new Set\(before\.usedPowers\);/);
});

// ── 6. NPC allies and custom NPC enemies in the "every monster is down" bar ──────────────────────────────────────
const row = (id: string, type: 'pc' | 'npc' | 'monster', down: boolean, tokenId: string | null = null) =>
  ({ id, name: id, type, initiative: 10, initiativeModifier: 0, charId: null, tokenId, hp: down ? 0 : 5, maxHp: 5, conditions: [], isDelayed: false, isReadied: false, isHidden: false, isDefeated: down, immediateUsedThisRound: false, ownerId: '' });

test('all-down bar: a custom NPC enemy standing keeps it off; a standing NPC ally does not', () => {
  const enc = (rows: ReturnType<typeof row>[]) => ({ active: true, combatants: rows });
  assert.equal(allEnemiesDown(enc([row('orc', 'monster', true), row('bandit', 'npc', false)])), false, 'custom NPC enemy up');
  assert.equal(allEnemiesDown(enc([row('orc', 'monster', true), row('bandit', 'npc', true)])), true);
  assert.equal(allEnemiesDown(enc([row('orc', 'monster', true), row('guard', 'npc', false, 'tok-guard')]), ['tok-guard']), true, 'ally NPC up');
  assert.equal(allEnemiesDown(enc([row('bandit', 'npc', true)])), true, 'an NPC-only fight still gets the bar');
  // A placed encounter after a fight with only an ally standing: the old fight closes (not reinforcements).
  const patch = placeEncounterPatch(enc([row('orc', 'monster', true, 'tok-orc'), row('guard', 'npc', false, 'tok-guard')]),
    [row('wolf', 'monster', false, 'tok-wolf')], new Set(['tok-guard', 'tok-wolf']), ['tok-guard']);
  assert.equal(patch?.active, false);
  assert.ok(!patch?.combatants?.some(c => c.id === 'orc'));
});

// ── 7. the engine mirror writes the encounter doc through the queue ──────────────────────────────────────────────
test('updateEncounter rides mutateEncounter (the queue), never a bare setDoc', () => {
  const src = read('packages/client/src/firebaseCampaigns.ts');
  const body = src.slice(src.indexOf('export async function updateEncounter('), src.indexOf('export function mutateEncounter('));
  assert.match(body, /await mutateEncounter\(campaignId, uid, \(\) => \(\{ \.\.\.data \}\)\);/);
  assert.doesNotMatch(body, /setDoc\(/);
});

// ── 1. heals by token click ──────────────────────────────────────────────────────────────────────────────────────
test('heal riders: Healing Word, Majestic Word, Healing Strike, Cure Light Wounds, Lay on Hands (prod text)', () => {
  const ctx = { level: 7, abilities: { Cha: 16, Wis: 14 } };
  const hw = parseHealGrants('The target can spend a healing surge and regain 1d6 additional hit points.\rLevel 6: 2d6 additional hit points.\rLevel 11: 3d6 additional hit points.', ctx, 'You or one ally in burst', cardReach('Close burst 5'));
  assert.deepEqual(hw.map(g => [g.who, g.kind, g.dice, g.range]), [['selfOrAlly', 'surge', '2d6', 5]]);
  const mw = parseHealGrants('The target can spend a healing surge and regain additional hit points equal to your Charisma modifier. You also slide the target 1 square.\rLevel 6: 1d6 + Charisma modifier additional hit points.', ctx, 'You or one ally in burst', 5);
  assert.deepEqual(mw.map(g => [g.who, g.kind, g.dice]), [['selfOrAlly', 'surge', '1d6+3']]);
  const hs = parseHealGrants('2[W] + Strength modifier radiant damage, and you mark the target until the end of your next turn. In addition, you or one ally within 5 squares of you can spend a healing surge.', ctx, 'One creature', 1);
  assert.deepEqual(hs.map(g => [g.who, g.kind, g.dice, g.range]), [['selfOrAlly', 'surge', null, 5]]);
  const clw = parseHealGrants('The target regains hit points as if it had spent a healing surge.', ctx, 'You or one creature', cardReach('Melee touch'));
  assert.deepEqual(clw.map(g => [g.who, g.kind, g.range]), [['selfOrCreature', 'asIfSurge', 1]]);
  const loh = parseHealGrants('You spend a healing surge but regain no hit points. Instead, the target regains hit points as if it had spent a healing surge. You must have at least one healing surge remaining to use this power.', ctx, 'One creature', 1);
  assert.deepEqual(loh.map(g => [g.who, g.kind]), [['creature', 'asIfSurge']]);
  const spirit = parseHealGrants('The target can spend a healing surge. If the target does so, one ally adjacent to your spirit companion, other than the target, regains 1d6 hit points.\rLevel 6: 2d6 hit points.', ctx, 'You or one ally in burst', 5);
  // 0.8.353 (V-CTABLE2): the spirit clause is read now (the ally next to the spirit companion, after the target spends).
  assert.deepEqual(spirit.map(g => [g.who, g.kind, g.dice]), [['selfOrAlly', 'surge', null], ['allyNearCompanion', 'fixed', '2d6']]);
});

test('heal wiring: one ally in reach → token-click pick, landed through landHeal', () => {
  const vtt = read('packages/client/src/pages/VttPage.vue');
  assert.match(vtt, /function applyHealRiders\(/);
  assert.match(vtt, /prompt: `\$\{power\.name\}: click who \$\{healWord\(g\)\}/);
  assert.match(vtt, /x\.kind === 'heal' && !autoApprovedPrompts\.has\(x\.id\)/);
});

// ── 2. unlinked character's surges ───────────────────────────────────────────────────────────────────────────────
test('surges on an unlinked character queue a prompt; one party character can be picked', () => {
  const pp = read('packages/client/src/components/vtt/PartyPanel.vue');
  assert.match(pp, /if \(!v\) \{ emit\('queue-surge-adjust', charId, delta\); return; \}/);
  assert.doesNotMatch(pp, /may not be linked to this campaign yet/);
  const vtt = read('packages/client/src/pages/VttPage.vue');
  assert.match(vtt, /kind: 'surge-adjust',/);
  assert.match(vtt, /x\.kind === 'surge-adjust' && !autoApprovedPrompts\.has\(x\.id\)/);
  const pcp = read('packages/client/src/components/vtt/PowerCardsPanel.vue');
  assert.match(pcp, /return n > 1 \|\| \(n === 1 && \(decksOnly\.value \|\| props\.characters!\[0\]\.id !== props\.selectedCharacterId\)\);/);
});

// ── F-MISC by-hand gaps: (a) per-token standing misc defense, (b) a character's sheet misc defense ───────────────
test('misc defense at the by-hand table: token + sheet, in the defense and named on the line', () => {
  const tok = { miscDefense: { ac: 2 } };
  assert.deepEqual(tableMiscDefense(tok, null, 'ac'), { total: 2, note: 'misc AC +2' });
  assert.deepEqual(tableMiscDefense(tok, { miscDefense: { ac: -1, will: 3 } }, 'ac'), { total: 1, note: 'misc AC +2, misc AC −1 (sheet)' });
  assert.deepEqual(tableMiscDefense({}, { miscDefense: { will: 3 } }, 'will'), { total: 3, note: 'misc Will +3 (sheet)' });
  assert.deepEqual(tableMiscDefense(tok, null, 'reflex'), { total: 0, note: '' });
  assert.deepEqual(withMiscDefenseNote({ penalty: 2, reason: 'CA +2' }, 'misc AC +2'), { penalty: 2, reason: 'CA +2, misc AC +2' });
  assert.equal(withMiscDefenseNote(null, ''), null);
  const vtt = read('packages/client/src/pages/VttPage.vue');
  // 0.8.365 (8wBCayud): the misc defense is one named part of the creature's current defense (utils/currentDefenses).
  assert.match(vtt, /out\[k\] = currentDefense\(printed\[k\]!, k, effects, token \? tokenMiscDefense\(token, k\) : null\);/);
  // (b) the monster's attack (onMonsterRollAttack) names a character's misc defense on its line.
  // Update 2 (W1-PENALTY): through `defenseNotesVs`, which joins the misc defense with a conditional bonus that holds.
  assert.match(vtt, /const miscNote = defenseNotesVs\(t, power\.defense \?\? '', attacker\);/);
  assert.match(vtt, /return \[tokenMiscDefense\(t, defenseName\)\.note, conditionalDefenseVs\(t, defenseName, attacker\)\.note\]\.filter\(Boolean\)\.join\(', '\);/);
  assert.match(vtt, /label: line \? `Misc defense \(\$\{line\}\)…` : 'Misc defense…',\s*icon: '±',\s*action: \(\) => openTableMiscDefense\(hitToken\.id\),/);
  assert.match(read('packages/client/src/composables/useTokenSync.ts'), /miscDefense: \(data\.miscDefense as MapToken\['miscDefense'\]\) \?\? null,/);
});

// ── 9. the one target card at a DM table ─────────────────────────────────────────────────────────────────────────
test('target card from a token: HP, temp HP, conditions with clocks, mark, misc defense', () => {
  const now = creatureNowFromToken({
    id: 't1', name: 'Orc', currentHp: 10, maxHp: 30, tempHp: 4, markedBy: 'Borin', miscDefense: { ac: 2 },
    activeConditions: [{ conditionId: 'slowed', duration: { type: 'saveEnds' }, source: 'Borin' }, { conditionId: 'marked', duration: null, source: 'Borin' }],
  }, id => id === 'slowed' ? 'Slowed' : id);
  assert.equal(now.wound, 'bloodied');
  assert.equal(now.side, 'enemy');
  assert.equal(now.hp, 10);
  assert.equal(now.tempHp, 4);
  assert.equal(now.markedBy, 'Borin');
  assert.equal(now.miscDefense, 'AC +2');
  assert.deepEqual(now.effects, [{ label: 'Slowed', clock: 'save ends', source: 'Borin' }]);
  const pc = creatureNowFromToken({ id: 't2', name: 'Kael', characterId: 'c1', currentHp: 0, maxHp: 20 }, x => x, { will: 1 });
  assert.equal(pc.side, 'party');
  assert.equal(pc.wound, 'down');
  assert.equal(pc.miscDefense, 'Will +1 (sheet)');
  const panel = read('packages/client/src/components/vtt/TokenEffectsPanel.vue');
  assert.match(panel, /<CreatureNowCard/);
  assert.match(panel, /<template #adjust>/);
  assert.match(panel, /emit\('adjust-one', id, kind, v\)/);
  const vtt = read('packages/client/src/pages/VttPage.vue');
  assert.match(vtt, /@adjust-one="onTargetCardAdjust"/);
  assert.match(vtt, /@misc-defense="openTableMiscDefense"/);
});

// ── 4. the move budget: teleports, forced moves, stand-up, card grants, the DM's drags ──────────────────────────────
import { CLOSED_LEG, cardMoveGrant, dragMoveCost, oneShotMoveMode } from '../../packages/client/src/utils/tableTurnBudget.ts';

test('move budget: a card teleport / move is free and splits the walk; forced movement is free and does not', () => {
  const open = { open: true, squares: 3 };
  assert.deepEqual(dragMoveCost(open, 3, 6, 'teleport'), { newMove: false, leg: CLOSED_LEG });
  assert.deepEqual(dragMoveCost(open, 2, 6, 'granted'), { newMove: false, leg: CLOSED_LEG });
  assert.deepEqual(dragMoveCost(open, 2, 6, 'forced'), { newMove: false, leg: open });
  assert.equal(dragMoveCost(open, 4, 6, 'walk').newMove, true, 'walking past speed still opens a new move');
  assert.ok(oneShotMoveMode('teleport') && oneShotMoveMode('forced') && !oneShotMoveMode('walk'));
  assert.deepEqual(cardMoveGrant('You teleport 3 squares.'), { mode: 'teleport', squares: 3, shift: false }); // 0.8.353 (V-CTABLE2): + shift
  assert.deepEqual(cardMoveGrant('Effect: Before the attack, you can shift 2 squares.'), { mode: 'granted', squares: 2, shift: true });
  assert.deepEqual(cardMoveGrant('You can move your speed.'), { mode: 'granted', squares: 'speed', shift: false });
  assert.equal(cardMoveGrant('You slide the target 2 squares.'), null, 'moving the target is not the user moving');
  assert.equal(cardMoveGrant('The target can shift 1 square as a free action.'), null);
  const vtt = read('packages/client/src/pages/VttPage.vue');
  assert.match(vtt, /if \(isDm\.value && !\(token\.characterId && token\.characterId === selectedCharId\.value\)\) return true;/);
  assert.match(vtt, /if \(counted\) \{ tableMoveLeg = CLOSED_LEG; payTurnAction\('move'\); \}\s*pushSeatVitalsUndo\('stood up'\);/);
  assert.match(vtt, /armCardMoveGrant\(power, powerDetailMap\.value\.get\(power\.id\)\?\.fields \?\? \{\}\)/);
});

test('TDZ guard: the uses-per-encounter map is a lazy computed, never evaluated during setup', () => {
  const vtt = read('packages/client/src/pages/VttPage.vue');
  assert.match(vtt, /const playerUsesMax = computed<Record<string, number>>\(\(\) => tableUsesMaxNow\(\)\);/);
  assert.match(vtt, /function tableUsesMaxNow\(\): Record<string, number> \{/);
  assert.doesNotMatch(vtt, /watchEffect\(\(\) => \{\s*const level = normalizeBuild/);
});
