/**
 * 0.8.365 (lane K2 — "features the table only notes"). Texts are the compendium's (local entries, 2026-12-06), one or
 * two printed examples per sentence KIND (never a name branch):
 *   acts      — an extra action (this turn / next turn), a free basic attack, a free shift / teleport / fly, an ally's
 *               action, a reroll / roll twice, damage dealt to others, healing for an ally, forced movement and a swap,
 *               knock prone, regaining a used power;
 *   not acts  — an ally's basic attack is not the hero's ("extra … damage on a hit" and "damage dice that come up as a 1
 *               or a 2" became acts in lane F: tests/unit/f-365-reroll-scope.test.ts);
 *   options   — printed "Label: text" choices under a sentence with something to do; a build's picks are not offered;
 *   level     — "The bonus equals one-half your level" is read as a number;
 *   grants    — the Your turn row's markers (utils/tableGrants) and the turn budget's extra actions;
 *   reroll    — a new d20 against one target: hit, critical hit and damage worked out again.
 *
 * Run: node --import tsx --test tests/unit/k2-365-feature-acts.test.ts
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { featureActsOf, featureOptionsOf, bonusEqualsLevel } from '../../packages/client/src/utils/tableFeatures.ts';
import { grantLabel, grantedActions, liveRerollFor, rerollTargetAttack, sustainOf, sustainsDue, sustainsAfterTurn, type Grant } from '../../packages/client/src/utils/tableGrants.ts';
import { budgetLeft } from '../../packages/client/src/utils/tableTurnBudget.ts';

const AB = { Strength: 16, Constitution: 16, Dexterity: 14, Intelligence: 16, Wisdom: 16, Charisma: 14 };
const acts = (t: string, level = 11) => featureActsOf(t, AB, level).map(a => { const { text: _t, ...rest } = a; return rest; });

test('an extra action: this turn, and on the next turn', () => {
  assert.deepEqual(acts('You also gain an extra move action that you must use this turn.'), [{ kind: 'extraAction', action: 'move' }]);
  assert.deepEqual(acts('You also gain an extra action on your next turn.'), [{ kind: 'extraAction', action: 'standard', nextTurn: true }]);
});

test('a free basic attack is the hero\'s; an ally\'s is the ally\'s action', () => {
  assert.deepEqual(acts('You can also make a melee basic attack as a free action.'), [{ kind: 'freeAttack', basic: 'melee' }]);
  const ally = acts('One of your allies within 10 squares of you can take a move action as a free action.');
  assert.equal(ally.length, 1);
  assert.equal(ally[0].kind, 'allyAction');
});

test('a free shift / teleport / fly carries its count (an ability modifier is the hero\'s)', () => {
  assert.deepEqual(acts('You can shift a number of squares equal to your Wisdom modifier as a free action before or after the attack.'), [{ kind: 'freeMove', mode: 'shift', squares: 3 }]);
  assert.deepEqual(acts('To teleport 10 squares, instead of taking an extra action.'), [{ kind: 'freeMove', mode: 'teleport', squares: 10 }]);
  assert.deepEqual(acts('You can fly your speed before taking that action.'), [{ kind: 'freeMove', mode: 'move', squares: 'speed' }]);
});

test('a reroll and a roll twice', () => {
  // 0.8.365 (lane F): the kind of roll the line names rides the act (scope); the low damage dice are rolled again (lowDice).
  assert.deepEqual(acts('To reroll one ranged attack roll or ranged damage roll, instead of taking an extra action.'), [{ kind: 'reroll', rolls: ['attack', 'damage'], mode: 'reroll', scope: { attack: ['ranged'] } }]);
  assert.deepEqual(acts('You can roll twice for one of that attack\'s attack rolls and use either result.'), [{ kind: 'reroll', rolls: ['attack'], mode: 'twice' }]);
  assert.deepEqual(acts('You can reroll any of the attack\'s damage dice that come up as a 1 or a 2.'), [{ kind: 'reroll', rolls: ['damage'], mode: 'lowDice', atMost: 2 }]);
});

test('damage dealt to others, with its amount; extra damage on a hit is the attack\'s', () => {
  assert.deepEqual(acts('Each enemy adjacent to you takes damage equal to 5 + your Constitution modifier when you resolve the attack.'), [{ kind: 'damage', who: 'eachAdjacentEnemy', amount: 8, dice: null, type: null }]);
  assert.deepEqual(acts('You can use a free action to deal fire damage to each enemy in a close blast 3. The fire damage equals 5 + your Strength modifier.'), [{ kind: 'damage', who: 'closeBlast3', amount: 8, dice: null, type: 'fire' }]);
  // 0.8.365 (lane F): extra damage on a hit waits on the hero's next hit (nextHit), not laid when the feature fires.
  assert.deepEqual(acts('That attack deals 2d6 extra fire damage on a hit.'), [{ kind: 'nextHit', flat: 0, dice: '2d6', type: 'fire' }]);
});

test('healing for an ally: hit points as if a surge was spent, and a printed number', () => {
  const h = acts('When any ally within 20 squares of you drops to 0 hit points or fewer, you can spend a healing surge as an immediate interrupt. You regain no hit points from spending the surge, but the ally regains hit points as if he or she had spent a healing surge.');
  assert.ok(h.some(a => a.kind === 'heal' && a.who === 'ally' && a.asIfSurge), JSON.stringify(h));
});

test('forced movement with its count, and two creatures swapping places', () => {
  assert.deepEqual(acts('You push each target you hit with that attack a number of squares equal to your Intelligence modifier.'), [{ kind: 'forced', move: 'push', squares: 3, who: 'target' }]);
  assert.deepEqual(acts('When you use an arcane power that is an area or a close attack, you can teleport two creatures hit by the attack, swapping their positions before resolving the attack.'), [{ kind: 'forced', move: 'swap', squares: 0, who: 'twoTargets' }]);
});

test('knock prone, and regaining a used encounter power', () => {
  assert.deepEqual(acts('Once per round, when you use your stone fist flurry of blows against a target that was not the target of the triggering attack, you can knock the target prone instead of dealing damage.'), [{ kind: 'prone', who: 'target' }]);
  assert.deepEqual(acts('To regain one paladin encounter power you have already used, instead of taking an extra action.'), [{ kind: 'regainPower', className: 'paladin' }]);
});

test('printed options: offered under a sentence with something to do; a build\'s own features are not', () => {
  const life = 'When a creature under your Warlock\'s Curse drops to 0 hit points or fewer, you take a portion of its life energy by collecting a life spark. As a minor action, you can expend this life spark to gain a benefit based on the creature\'s origin.\nAberrant: You gain a +2 power bonus to all defenses until the end of your next turn.\nImmortal: You gain resist 5 to all damage until the end of your next turn.';
  assert.deepEqual(featureOptionsOf(life).map(o => o.label), ['Aberrant', 'Immortal']);
  const iron = 'When you choose your Monastic Tradition, you can choose the Iron Soul tradition instead of another option. You gain the following features:\nFlurry of Blows: You gain the iron soul flurry of blows power.\nMental Arsenal: While wielding a weapon other than one in the unarmed weapon group, you gain a +1 shield bonus to AC.';
  assert.deepEqual(featureOptionsOf(iron), []);
});

test('"The bonus equals one-half your level" is read as a number', () => {
  const t = bonusEqualsLevel('You gain a power bonus to the damage rolls of your next wizard or spellstorm mage attack during this turn. The bonus equals one-half your level.', 12);
  assert.match(t, /\+6\b/);
  assert.doesNotMatch(t, /one-half your level/);
});

test('grants: the marker\'s words, the extra actions they add to the budget, a live reroll found by roll kind', () => {
  const g: Grant[] = [
    { id: 'a', kind: 'action', action: 'move', source: 'Acrobatic Action' },
    { id: 'b', kind: 'action', action: 'standard', source: 'X', nextTurn: true },
    { id: 'c', kind: 'attack', basic: 'melee', source: 'Y' },
    { id: 'd', kind: 'move', mode: 'shift', squares: 3, source: 'Z' },
  ];
  assert.deepEqual(g.map(grantLabel), ['+Move action', '+Standard action', 'Free melee basic attack', 'Free shift 3']);
  const extra = grantedActions(g);
  assert.deepEqual(extra, { standard: 0, move: 1, minor: 0 });
  assert.deepEqual(budgetLeft({ standard: 1, move: 1, minor: 0, extraStandard: 0, extraMove: extra.move }), { standard: 0, move: 1, minor: 1 });
  const live = [{ id: 'r', source: 'Archer\'s Action', rolls: ['attack', 'damage'] as Array<'attack' | 'damage' | 'save'>, mode: 'reroll' as const }];
  assert.equal(liveRerollFor(live, 'damage')?.id, 'r');
  assert.equal(liveRerollFor(live, 'save'), null);
});

test('a new d20 against one target: a reroll keeps the second, roll twice the better; hit and damage worked out again', () => {
  const roll = (d: number, bonus = 5) => ({ results: [d], total: d + bonus, isCritical: d === 20, isFumble: d === 1 }) as never;
  const miss = { attackRoll: roll(4), hit: false, damageRoll: null, defenseValue: 16, applyDamage: null, damageNote: null };
  const dmg = { roll: { results: [6], total: 10 } as never, max: 14, missHalf: false };
  const r1 = rerollTargetAttack(miss, roll(15), 'second', dmg, 'Archer\'s Action');
  assert.equal(r1.hit, true);
  assert.equal(r1.applyDamage, 10);
  assert.match(r1.riderNotes!.at(-1)!, /^Archer's Action: rerolled — 4 then 15, the second kept$/);
  const r2 = rerollTargetAttack({ ...miss, attackRoll: roll(14) }, roll(3), 'higher', dmg, 'Accurate Action');
  assert.equal(r2.hit, true);
  assert.equal((r2.attackRoll as { results: number[] }).results[0], 14);
  const crit = rerollTargetAttack(miss, roll(20), 'second', dmg, 'S');
  assert.deepEqual([crit.hit, crit.applyDamage, crit.damageNote], [true, 14, 'max']);
});

test('a non-zone power\'s Sustain line: offered from the owner\'s next turn; a turn without it lets it lapse', () => {
  const sus = sustainOf({ Hit: '1d8 + Wisdom modifier damage, and the target is immobilized until the end of your next turn.', 'Sustain Minor': 'The target remains immobilized until the end of your next turn.' });
  assert.deepEqual(sus, { action: 'minor', line: 'The target remains immobilized until the end of your next turn.' });
  assert.equal(sustainOf({ Hit: 'The target is slowed (save ends).' }), null);
  const s = { id: 's', power: 'P', action: 'minor' as const, line: sus!.line, usedKey: '1:0', sustainedKey: null };
  assert.deepEqual(sustainsDue([s], '1:0'), []);
  assert.deepEqual(sustainsDue([s], '2:0').map(x => x.id), ['s']);
  assert.deepEqual(sustainsAfterTurn([{ ...s, sustainedKey: '2:0' }], '2:0'), { lapsed: [], kept: [{ ...s, sustainedKey: '2:0' }] });
  assert.deepEqual(sustainsAfterTurn([s], '2:0').lapsed.map(x => x.id), ['s']);
});
