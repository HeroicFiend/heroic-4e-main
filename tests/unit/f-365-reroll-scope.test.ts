/**
 * 0.8.365 (lane F, item 7 a–c — left by lane K2): a feature's reroll was offered on every miss; it answers only the kind
 * of roll its line names (utils/tableFeatures `rollScopeOf`, utils/tableGrants `scopeMet` / `liveRerollFor`):
 *   a. ranged / melee, a weapon group, an attack against a defense, a power keyword, a saving throw, a skill check;
 *   b. "reroll the damage dice that come up as a 1 or a 2" rolls the low dice again ('lowDice', `rerollLowDice`), and
 *      "+N to the triggering roll" is offered on a roll that missed or failed ('add');
 *   c. "that attack deals 2d6 extra fire damage on a hit" waits on the hero's next hit of the kind named ('nextHit' →
 *      'extra'), folded in VttPage `offerAttackRerolls`.
 * Texts are printed shapes (one per kind), never a name branch.
 *
 * Run: node --import tsx --test tests/unit/f-365-reroll-scope.test.ts
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { featureActsOf, rollScopeOf } from '../../packages/client/src/utils/tableFeatures.ts';
import { liveRerollFor, liveRerollMarker, rerollLowDice, scopeMet, type LiveReroll } from '../../packages/client/src/utils/tableGrants.ts';

const AB = { Strength: 16, Constitution: 14, Dexterity: 14, Intelligence: 10, Wisdom: 12, Charisma: 18 };
const acts = (t: string) => featureActsOf(t, AB, 11).map(a => { const { text: _t, ...rest } = a; return rest; });
const VTT = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');

test('a. the kind of roll the line names', () => {
  assert.deepEqual(rollScopeOf('You can reroll one ranged attack roll or ranged damage roll.'), { attack: ['ranged'] });
  assert.deepEqual(rollScopeOf('Once per encounter, you can reroll an attack roll against Will.'), { vs: ['will'] });
  assert.deepEqual(rollScopeOf('You can reroll a melee attack roll made with a light blade.'), { attack: ['melee'], groups: ['light blade'] });
  assert.deepEqual(rollScopeOf('You can reroll an attack roll with an arcane power.'), { keywords: ['arcane'] });
  assert.deepEqual(rollScopeOf('You can reroll an Arcana check.'), { skills: ['arcana'] });
  assert.equal(rollScopeOf('You can reroll an attack roll.'), undefined);
  // A skill check and a saving throw are their own roll kinds.
  assert.deepEqual(acts('You can reroll a skill check.'), [{ kind: 'reroll', rolls: ['skill'], mode: 'reroll' }]);
  assert.deepEqual(acts('Once per day, you can reroll a d20 roll (attack roll, skill check, ability check, or saving throw).'), [{ kind: 'reroll', rolls: ['attack', 'save', 'skill'], mode: 'reroll' }]);
});

test('a. a live reroll answers a roll that meets its scope; one the table cannot check is offered, not used at once', () => {
  const live: LiveReroll[] = [
    { id: 'will', source: 'W', rolls: ['attack'], mode: 'reroll', scope: { vs: ['will'] } },
    { id: 'ranged', source: 'R', rolls: ['attack', 'damage'], mode: 'reroll', scope: { attack: ['ranged'] } },
    { id: 'blade', source: 'B', rolls: ['attack'], mode: 'twice', scope: { groups: ['light blade'] } },
    { id: 'arcana', source: 'A', rolls: ['skill'], mode: 'reroll', scope: { skills: ['arcana'] } },
  ];
  assert.equal(liveRerollFor(live, 'attack', 'reroll', { attack: 'melee', vs: 'ac', keywords: ['weapon'], groups: ['axe'] }), null);
  assert.equal(liveRerollFor(live, 'attack', 'reroll', { attack: 'melee', vs: 'will', keywords: [] })?.id, 'will');
  assert.equal(liveRerollFor(live, 'damage', undefined, { attack: 'ranged', vs: 'ac', keywords: [] })?.id, 'ranged');
  assert.equal(liveRerollFor(live, 'attack', 'twice', { attack: 'melee', vs: 'ac', keywords: ['weapon'], groups: null }, true), null);
  assert.equal(liveRerollFor(live, 'attack', 'twice', { attack: 'melee', vs: 'ac', keywords: ['weapon'], groups: null })?.id, 'blade');
  assert.equal(liveRerollFor(live, 'attack', 'twice', { attack: 'melee', vs: 'ac', keywords: ['weapon'], groups: ['light blade'] }, true)?.id, 'blade');
  assert.equal(liveRerollFor(live, 'skill', 'reroll', { skill: 'Athletics' }), null);
  assert.equal(liveRerollFor(live, 'skill', 'reroll', { skill: 'Arcana' })?.id, 'arcana');
  assert.equal(scopeMet({ weapon: true }, { keywords: ['Implement', 'Arcane'] }), false);
  assert.match(liveRerollMarker(live[0]).title, /against Will/);
  // The table passes the attack's facts and asks with the kind in the question when it cannot tell.
  assert.match(VTT, /await offerAttackRerolls\(res, bonus, attackRollFacts\(power, zoneKind, defense\)\);/);
  assert.match(VTT, /const twice = liveRerollFor\(liveRerolls\.value, 'attack', 'twice', facts, true\);/);
});

test('b. the low damage dice rolled again, and "+N to the roll" offered on a miss or a failed save', () => {
  assert.deepEqual(acts('When you roll damage for a weapon attack, you can reroll any of the damage dice that come up as a 1 or a 2.'), [{ kind: 'reroll', rolls: ['damage'], mode: 'lowDice', atMost: 2, scope: { weapon: true } }]);
  assert.deepEqual(acts('Reroll any damage die that shows a 1 or 2. You must use the second result.'), [{ kind: 'reroll', rolls: ['damage'], mode: 'lowDice', atMost: 2 }]);
  const roll = { groups: [{ sides: 6, modifier: 0, subtotal: 9, dice: [{ value: 1, dropped: false }, { value: 2, dropped: false }, { value: 6, dropped: false }] }, { sides: 0, modifier: 4, subtotal: 4, dice: [] }], results: [1, 2, 6], total: 13 };
  const { roll: again, rerolled } = rerollLowDice(roll, 2, () => 5);
  assert.equal(rerolled, 2);
  assert.deepEqual(again.results, [5, 5, 6]);
  assert.equal(again.total, 20);
  assert.deepEqual(acts('You add 1d6 to the triggering roll.'), [{ kind: 'reroll', rolls: ['attack', 'save', 'skill'], mode: 'add', add: { flat: 0, dice: '1d6' } }]);
  assert.deepEqual(acts('When you miss with an attack or fail a saving throw, you gain a +4 racial bonus to the attack roll or the saving throw.'), [{ kind: 'reroll', rolls: ['attack', 'save'], mode: 'add', add: { flat: 4, dice: null } }]);
  // A bonus to a roll still to come is not "+N to a roll already made".
  assert.deepEqual(acts('When you charge, you gain a +2 bonus to the attack roll.'), []);
  assert.match(VTT, /const savePlus = r\.total < 10 \? liveRerollFor\(liveRerolls\.value, 'save', 'add'\) : null;/);
  assert.match(VTT, /const low = liveRerollFor\(liveRerolls\.value, 'damage', 'lowDice', facts\);/);
});

test('c. extra damage on a hit waits on the hero\'s next hit of the kind named', () => {
  assert.deepEqual(acts('Once per encounter, when you hit with a melee attack, that attack deals 2d6 extra fire damage on a hit.'), [{ kind: 'nextHit', flat: 0, dice: '2d6', type: 'fire', scope: { attack: ['melee'] } }]);
  assert.deepEqual(acts('Your next attack this turn deals extra damage equal to your Charisma modifier on a hit.'), [{ kind: 'nextHit', flat: 4, dice: null, type: null }]);
  // An ally's extra damage is the ally's.
  assert.deepEqual(acts('One ally adjacent to you deals 1d6 extra damage on a hit.').filter(a => a.kind === 'nextHit'), []);
  const extra: LiveReroll = { id: 'x', source: 'S', rolls: ['damage'], mode: 'extra', extra: { flat: 0, dice: '2d6', type: 'fire' }, scope: { attack: ['melee'] } };
  assert.equal(liveRerollFor([extra], 'damage', 'extra', { attack: 'ranged', vs: 'ac', keywords: [] }, true), null);
  assert.equal(liveRerollFor([extra], 'damage', 'extra', { attack: 'melee', vs: 'ac', keywords: [] }, true)?.id, 'x');
  // A plain damage reroll does not take an extra-damage entry.
  assert.equal(liveRerollFor([extra], 'damage'), null);
  assert.equal(liveRerollMarker(extra).label, '+2d6 damage');
  assert.match(VTT, /const extra = res\.targets\.some\(t => t\.hit\) \? liveRerollFor\(liveRerolls\.value, 'damage', 'extra', facts, true\) : null;/);
});
