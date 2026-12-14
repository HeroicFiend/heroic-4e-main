/**
 * 0.8.365 lane TA — the campaign table: turns, vitals, conditions, tokens (a user's seven tickets and the 0.8.363
 * leftovers). One test per rule changed.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ref } from 'vue';
import { usePowerUsage } from '../../packages/client/src/composables/usePowerUsage.ts';
import { tokenBadgeEntries } from '../../packages/client/src/utils/conditionTiming.ts';
import {
  advanceTurnPatch, boundaryClaimPatch, delayHeld, delayLapsed, endsWhenDelaying, holdTurnPatch, returnFromDelayPatch, rowHpEdits, rowsWithHeroHp,
  type TableEncounterState,
} from '../../packages/client/src/utils/encounterLifecycle.ts';
import { countedEffects, currentDefenses, currentSpeed, numberWithParts } from '../../packages/client/src/utils/currentDefenses.ts';

const read = (p: string): string => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

// ── jPz2xiJH: the Bloodied pill ─────────────────────────────────────────────────────────────────────────────────────
test('jPz2xiJH: a bloodied token draws the Bloodied pill first, from its hit points or its flag', () => {
  const ids = (t: Parameters<typeof tokenBadgeEntries>[0]) => tokenBadgeEntries(t).map(c => c.conditionId);
  // From hit points (the 0.8.363 pills dropped it here and left it to the ring).
  assert.deepEqual(ids({ id: 'g', currentHp: 10, maxHp: 20, markedBy: 'Wharton', statusEffects: ['dazed'] }), ['bloodied', 'dazed']);
  // A stale flag on a healed creature is not drawn; at 0 hit points the dying/dead states speak instead.
  assert.deepEqual(ids({ id: 'g', currentHp: 11, maxHp: 20, statusEffects: ['bloodied'] }), []);
  assert.deepEqual(ids({ id: 'g', currentHp: 0, maxHp: 20, statusEffects: ['bloodied'] }), []);
  // No hit points on the token: the flat flag, or a hero's public wound word.
  assert.deepEqual(ids({ id: 'g', statusEffects: ['bloodied', 'prone'] }), ['bloodied', 'prone']);
  assert.deepEqual(ids({ id: 'h', characterId: 'c', heroState: { wound: 'bloodied', conditions: ['slowed'] } }), ['bloodied', 'slowed']);
});

// ── v5GobxYW: temporary hit points on the token's pop-up ────────────────────────────────────────────────────────────
test('v5GobxYW: the token pop-up draws temporary hit points with the one bar rule and "+N" beside the numbers', () => {
  const popup = read('packages/client/src/components/vtt/TokenInfoPopup.vue');
  assert.match(popup, /hpBarSegments\(props\.token\.currentHp, props\.token\.maxHp, props\.token\.tempHp\)/);
  assert.match(popup, /data-popup-temp-hp/);
  assert.match(popup, /\+\{\{ tempShown \}\}/);
});

// ── item 9: a character's hit points, one number ────────────────────────────────────────────────────────────────────
test('item 9: a character row prints its token\'s hit points; the row→token mirror carries only a tracker edit', () => {
  const rows = [
    { id: 'r1', tokenId: 'tHero', hp: 20, maxHp: 35 },
    { id: 'r2', tokenId: 'tGob', hp: 12, maxHp: 30 },
  ];
  const shown = rowsWithHeroHp(rows, { tHero: { hp: 28, maxHp: 35 } });
  assert.deepEqual(shown.map(r => r.hp), [28, 12], 'the hero row reads its token (the live doc), the monster row its own');
  const seen = new Map<string, number | null>();
  const tok: Record<string, number> = { tHero: 28, tGob: 12 };
  assert.deepEqual(rowHpEdits(rows, seen, id => tok[id]), [], 'first sight is never an edit');
  // Another row changes while the hero's row is still a step behind its token: nothing is written back.
  assert.deepEqual(rowHpEdits([rows[0], { ...rows[1], hp: 12 }], seen, id => tok[id]), []);
  // The token→row mirror's own write lands after the token moved on again: not an edit either.
  const mirrored = new Map([['r1', 28]]);
  tok.tHero = 33;
  assert.deepEqual(rowHpEdits([{ ...rows[0], hp: 28 }, rows[1]], seen, id => tok[id], mirrored), []);
  // A real edit in the tracker is carried.
  assert.deepEqual(rowHpEdits([{ ...rows[0], hp: 15 }, rows[1]], seen, id => tok[id], mirrored), [{ id: 'r1', tokenId: 'tHero', hp: 15 }]);
});

// ── PFqE0mdJ: second wind asks first ────────────────────────────────────────────────────────────────────────────────
test('PFqE0mdJ: every Second Wind button goes through one handler that asks (in-app dialog) before spending it', () => {
  const vtt = read('packages/client/src/pages/VttPage.vue');
  for (const m of vtt.matchAll(/@second-wind="([^"]*)"/g)) assert.equal(m[1], 'onSeatSecondWind');
  assert.match(vtt, /async function confirmSecondWind\(\): Promise<boolean> \{[\s\S]{0,400}return confirmDialog\(\{/);
  assert.match(vtt, /if \(!\(await confirmSecondWind\(\)\)\) return;\s*if \(!combatResources\.secondWind\(\)\) return;/);
  assert.doesNotMatch(vtt, /\bwindow\.confirm\(|[^.\w]confirm\(`/);
});

// ── 59bDBpCL: a spent use marked unused again, logged ───────────────────────────────────────────────────────────────
test('59bDBpCL: Second Wind and any spent encounter/daily card can be marked unused by hand, and the table log says so', () => {
  const vtt = read('packages/client/src/pages/VttPage.vue');
  const hp = read('packages/client/src/components/vtt/HpTracker.vue');
  const cards = read('packages/client/src/components/vtt/PowerCardsPanel.vue');
  assert.match(hp, /v-if="secondWindUsed"[\s\S]{0,400}@click="emit\('undo-second-wind'\)"/);
  assert.match(cards, /v-if="secondWind\.used"[\s\S]{0,400}@click="emit\('undo-second-wind'\)"/);
  // 0.8.365 (lane TB): and the Your turn row.
  assert.equal([...vtt.matchAll(/@undo-second-wind="onUndoSecondWind"/g)].length, 3, 'the Vitals panel, the Power Cards panel and the Your turn row');
  assert.match(vtt, /function onUndoSecondWind\(\): void \{[\s\S]{0,200}pushSeatVitalsUndo\('Second Wind marked unused'\);\s*combatResources\.secondWindUsed\.value = false;\s*persistLiveState\(\);\s*void logDoorEvent\(/);
  assert.match(vtt, /marks \$\{card\.name\} \$\{powerUsage\.isPowerUsed\(powerId\) \? 'unused again' : 'used'\} \(by hand\)/);
});

// ── 0CEZCxuG: a player takes a condition off their own hero, logged, under a campaign setting ───────────────────────
test('0CEZCxuG: the token pop-up offers removal to the token\'s owner while the setting is on (absent = on), logged', () => {
  const vtt = read('packages/client/src/pages/VttPage.vue');
  const popup = read('packages/client/src/components/vtt/TokenInfoPopup.vue');
  const panel = read('packages/client/src/components/campaign/CampaignSettingsPanel.vue');
  const types = read('packages/shared/src/types.ts');
  assert.match(types, /playersRemoveOwnConditions\?: boolean;/);
  assert.match(panel, /key: 'playersRemoveOwnConditions'/);
  assert.match(panel, /DEFAULT_ON = new Set<keyof CampaignSettings>\(\[[^\]]*'playersRemoveOwnConditions'/);
  assert.match(vtt, /t\.ownerId === currentUserId\.value\s*&& campaign\.value\?\.settings\?\.playersRemoveOwnConditions !== false/);
  assert.match(vtt, /:can-remove-conditions="canRemoveConditionsOn\(infoPopupToken\)"/);
  assert.match(vtt, /@remove-condition="onPopupRemoveCondition"/);
  assert.match(vtt, /removes \$\{name\} from \$\{t\.name\} \(by hand\)\./);
  // Bloodied and the other states read from hit points are not offered.
  assert.match(popup, /v-if="canRemoveConditions && !DERIVED_STATES\.has\(ring\.conditionId\)"/);
});

// ── JVv8k3vR: the selection says what it is for and clears ──────────────────────────────────────────────────────────
test('JVv8k3vR: Escape, a tap on empty map and a right click on empty map clear the marked targets; a bar says what they are', () => {
  const vtt = read('packages/client/src/pages/VttPage.vue');
  assert.match(vtt, /const marks = !aoeTargeting\.active\.value && clearTokenSelection\(\);/, 'Escape');
  // 0.8.365 (lane TB): in a delve too, and a right click on a marked creature unmarks it.
  assert.match(vtt, /selectedTokenIds\.value\.size > 0 && !tokenUnderClient\(e\.clientX, e\.clientY\)\) \{\s*clearTokenSelection\(\);/, 'empty tap');
  assert.match(vtt, /if \(!under\.length\) clearTokenSelection\(\);/, 'right click');
  // 0.8.366 (6pbV63WI): one short line; the explanation is its title (and a second line on a wider screen).
  assert.match(vtt, /<div v-if="selectionHint" class="sel-bar" role="status" data-testid="selection-hint" :title="selectionHint\.why">/);
  assert.match(vtt, /Roll Attack is made against them, at their own defenses/);
});

// ── c7XKR4Cp: every basic attack on the table's bar ─────────────────────────────────────────────────────────────────
test('c7XKR4Cp: the table bar holds RBA (with a carried thrown weapon), bull rush, grab and an OA that rolls the MBA', () => {
  const build = ref({
    id: 'b1', name: 'Wharton', className: 'Warden', version: 3, level: 4, selectedPowers: {}, selectedFeats: {}, trainedSkills: [],
    selectedEquipment: [
      { id: 'w', name: 'Longsword', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade', weaponCategory: 'Military Melee' },
      { id: 'j', name: 'Javelin', weaponGroup: 'Spear', weaponCategory: 'Simple Ranged', weaponProperties: 'Heavy Thrown' },
    ],
  } as never);
  const scores = ref({ Str: 18, Con: 16, Dex: 12, Int: 10, Wis: 14, Cha: 8 } as never);
  const names = (on: boolean) => usePowerUsage(build, ref(new Map()) as never, scores, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, { allBasicActions: () => on }).sheetPowers.value;
  assert.deepEqual(names(false).map(p => p.name), ['Melee Basic Attack'], 'the delve seat (off): as before');
  const on = names(true);
  assert.deepEqual(on.map(p => p.name), ['Melee Basic Attack', 'Ranged Basic Attack', 'Bull Rush Attack', 'Grab Attack', 'Opportunity Attack']);
  const by = new Map(on.map(p => [p.name, p]));
  assert.equal(by.get('Ranged Basic Attack')!.requiredWeaponName, 'Javelin', 'made with the javelin, and says so');
  assert.equal(by.get('Bull Rush Attack')!.targetDefense, 'Fortitude');
  assert.equal(by.get('Grab Attack')!.targetDefense, 'Reflex');
  const oa = by.get('Opportunity Attack')!, mba = by.get('Melee Basic Attack')!;
  assert.equal(oa.actionType, 'Opportunity Action');
  assert.equal(oa.computedAttackExpression, mba.computedAttackExpression);
  assert.equal(oa.computedDamageExpression, mba.computedDamageExpression);
  // The non-attack basic actions the table already does sit in the same group, wired to the strip's picker and Delay/Ready.
  const vtt = read('packages/client/src/pages/VttPage.vue');
  assert.equal([...vtt.matchAll(/:basic-moves="isProving \? \[\] : TABLE_BASIC_MOVES"/g)].length, 2);
  assert.match(vtt, /if \(m\.id === 'delay' \|\| m\.id === 'ready'\) \{ void onHudDeclare\(m\.id\); return; \}\s*onSetMoveMode\(m\.id\);/);
});

// ── 8wBCayud: current defenses, one source ──────────────────────────────────────────────────────────────────────────
test('8wBCayud: second wind + Earthstrength read 25 (19 +2 +4) on the Stats panel and in the hit comparison alike', () => {
  const printed = { ac: 19, fortitude: 17, reflex: 13, will: 15 };
  // Earthstrength is laid on the token with its numbers; second wind is the hero's own condition (no numbers of its own).
  const laid = [{ conditionId: 'custom:feature-earthstrength', label: 'Earthstrength (second wind)', bonuses: { ac: 4 } }];
  const fx = countedEffects(laid, ['secondWind']);
  const now = currentDefenses(printed, fx, k => (k === 'will' ? { total: 1, note: 'misc Will +1' } : null));
  assert.equal(now.ac.total, 25);
  assert.equal(numberWithParts(now.ac), '25 (19 +2 second wind +4 Earthstrength (second wind))');
  assert.deepEqual([now.fortitude.total, now.reflex.total, now.will.total], [19, 15, 18]);
  // An entry that already carries second wind's numbers is not counted twice; unconscious (or dying) is −5, once.
  assert.equal(currentDefenses(printed, countedEffects([{ conditionId: 'secondWind', bonuses: { all: 2 } }], ['secondWind'])).ac.total, 21);
  assert.equal(currentDefenses(printed, countedEffects([], ['dying', 'unconscious'])).ac.total, 14);
  // Speed: an effect's number, then slowed (2 at most) or held in place (0).
  assert.equal(currentSpeed(6, countedEffects([{ conditionId: 'c', label: 'Fleet', bonuses: { speed: 2 } }])).total, 8);
  assert.equal(currentSpeed(6, [], ['slowed']).total, 2);
  assert.equal(currentSpeed(6, [], ['grabbed', 'slowed']).total, 0);
  // The table: the hit comparison and the Stats panel both read currentDefensesOf; the panel shows `defNow`.
  const vtt = read('packages/client/src/pages/VttPage.vue');
  assert.match(vtt, /function getTokenDefense\(token: MapToken, defenseName: string\): number \| null \{[\s\S]{0,200}return tokenCurrentDefenses\(token\)\?\.\[key\]\?\.total \?\? null;/);
  assert.match(vtt, /defenses: currentDefensesOf\(tok, cs\.defenses, charId\),/);
  assert.match(vtt, /:current-stats="seatCurrentStats"/);
  const drawer = read('packages/client/src/components/vtt/CharacterDrawer.vue');
  assert.match(drawer, /<b>\{\{ defNow\(k\) \}\}<\/b>/);
  assert.match(drawer, /data-testid="stats-now">Now: \{\{ nowLines\.join\(' · '\) \}\}/);
});

// ── MqG1lVK8: defenses on the token's pop-up ────────────────────────────────────────────────────────────────────────
test('MqG1lVK8: the pop-up shows defenses now under the hit point bar, from the hit comparison\'s source; a monster\'s only to the DM', () => {
  const vtt = read('packages/client/src/pages/VttPage.vue');
  const popup = read('packages/client/src/components/vtt/TokenInfoPopup.vue');
  assert.match(vtt, /if \(!t \|\| isProving\.value \|\| \(!isDm\.value && !onPartySide\(t\)\)\) return null;/);
  assert.match(vtt, /return tokenCurrentDefenses\(t\);\s*\}\);/);
  assert.match(vtt, /:defenses="infoPopupDefenses"/);
  // Under the hit point bar, before the hero's state words; a changed number says why.
  const hp = popup.indexOf('class="popup-hp"'), defs = popup.indexOf('data-testid="popup-defenses"'), words = popup.indexOf('data-hero-state');
  assert.ok(hp > 0 && hp < defs && defs < words);
  assert.match(popup, /why: `\$\{DEFENSE_SHORT\[k\]\} \$\{numberWithParts\(n\)\}`/);
  assert.match(popup, /<div v-if="defenseWhy" class="popup-def-why">\{\{ defenseWhy \}\}<\/div>/);
});

// ── item 8: Delay at the table run by hand (Rules Compendium 241) ──────────────────────────────────────────────────
test('item 8 (by hand): a delayed turn not taken before the initiative comes round is lost; delaying ends what helps the delayer', () => {
  const rows = [
    { id: 'a', name: 'Wharton', type: 'pc', initiative: 20 },
    { id: 'b', name: 'Goblin', type: 'monster', initiative: 15 },
  ] as never[];
  let cur = { active: true, round: 1, turnIndex: 0, turnSeq: 1, combatants: rows, turnEnds: [] } as never as TableEncounterState;
  // Wharton delays: the goblin's turn starts; his row reads Delayed and he may step back in.
  cur = { ...cur, ...holdTurnPatch(cur, 'delay', 'u1', null, 1)! };
  assert.equal(cur.turnIndex, 1);
  assert.equal(delayHeld(cur.combatants[0], cur), true);
  // The goblin ends its turn and Wharton has not stepped back in: his initiative comes round — the delayed turn is lost,
  // he takes this one at his old place (not stepped over, as before), and the record says so.
  const next = advanceTurnPatch(cur, 'u2', 2)!;
  assert.equal(next.turnIndex, 0);
  assert.equal(next.round, 2);
  assert.equal(next.turnEnds!.at(-1)!.lostDelay, true);
  cur = { ...cur, ...next };
  assert.equal(delayLapsed(cur.combatants[0], cur), true);
  assert.equal(delayHeld(cur.combatants[0], cur), false);
  assert.equal(returnFromDelayPatch(cur, 'a'), null, 'a lost delayed turn cannot be taken');
  // The DM tab claiming the boundary takes the stale mark off.
  const claim = boundaryClaimPatch(cur)!;
  assert.equal(claim.patch.combatants![0].isDelayed, false);
  // Delaying again in the new turn holds again.
  const again = { ...cur, ...holdTurnPatch(cur, 'delay', 'u1', null, 3)! } as TableEncounterState;
  assert.equal(delayHeld(again.combatants[0], again), true);
  // The split at the moment of delay: what is on others ends; on the delayer, a help ends and a harm waits.
  const on: Record<string, { conditionId: string; bonuses?: Record<string, number> }> = {
    'tW:custom:earth': { conditionId: 'custom:earth', bonuses: { ac: 4 } },
    'tW:weakened': { conditionId: 'weakened' },
    'tW:custom:hex': { conditionId: 'custom:hex', bonuses: { attack: -2 } },
  };
  const entryOn = (t: string, c: string) => on[`${t}:${c}`];
  assert.equal(endsWhenDelaying({ tokenId: 'tGob', conditionId: 'stunned' }, 'tW', entryOn), true);
  assert.equal(endsWhenDelaying({ tokenId: 'tW', conditionId: 'custom:earth' }, 'tW', entryOn), true);
  assert.equal(endsWhenDelaying({ tokenId: 'tW', conditionId: 'weakened' }, 'tW', entryOn), false);
  assert.equal(endsWhenDelaying({ tokenId: 'tW', conditionId: 'custom:hex' }, 'tW', entryOn), false);
  // The table: the split reads it; the tracker shows Delayed / Take my turn / Undelay only for a delay still held, and
  // Delay only on the creature whose turn it is; the server's copy of the advance is the client's.
  assert.match(read('packages/client/src/pages/VttPage.vue'), /ending\.push\(\.\.\.end\.remove\.filter\(r => endsWhenDelaying\(r, prevTok\?\.id, entryOn\)\)\);/);
  const tracker = read('packages/client/src/components/campaign/InitiativeTracker.vue');
  assert.doesNotMatch(tracker, /c\.isDelayed/);
  assert.match(tracker, /v-if="held\(c\) \|\| c\.id === currentTurnId"/);
  assert.match(read('packages/server/src/services/tableTurn.ts'), /lostDelay: true as const/);
});
