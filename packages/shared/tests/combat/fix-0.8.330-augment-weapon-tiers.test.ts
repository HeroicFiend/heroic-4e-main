/**
 * 0.8.330 — psionic augment tiers on WEAPON powers (real-play telemetry since 0.8.321: 23% of the delve's
 * hand-needing hits were augment lines, all Battlemind / Ardent). The sheet stamps the base card's number
 * ("1d10+6" = 1[W] + Con 4 + a +2 weapon); a tier that prints its own Hit line used to keep that number with the
 * note "cannot be safely rebased" whenever the line led with [W] — so a 2[W] tier rolled 1[W], and a tier that
 * kept 1[W] carried a false note. The tier now rolls its own dice with the sheet's addition carried over, and the
 * note is kept only where the reading cannot vouch for the sheet's number. Card text as the compendium prints it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { encounter, evs, mba, monster, pc, runner } from './harness.js';
import type { Decision, WeaponInfo } from '../../src/combat/types.js';

const ctx = { level: 3, abilities: { str: 10, con: 18, dex: 10, int: 10, wis: 14, cha: 16 }, weaponDieExpr: '1d10' };

type Card = { name: string; keywords: string[]; className: string; attack: string; hit: string; effect?: string; tiers: Record<number, Record<string, string>> };
const TWISTED_EYE: Card = {
  name: 'Twisted Eye', keywords: ['Augmentable', 'Psionic', 'Weapon'], className: 'Battlemind', attack: 'Constitution vs. AC',
  hit: '1[W] + Constitution modifier damage. Until the end of your next turn, the target takes a penalty to attack rolls equal to the number of your allies adjacent to it.',
  tiers: { 2: { Hit: '1[W] + Constitution modifier damage, and the target is blinded until the end of your next turn.' } },
};
const IRON_FIST: Card = {
  name: 'Iron Fist', keywords: ['Augmentable', 'Psionic', 'Weapon'], className: 'Battlemind', attack: 'Constitution vs. AC',
  hit: '1[W] + Constitution modifier damage.',
  effect: 'Until the end of your next turn, you gain resistance to all damage equal to your Wisdom modifier.',
  tiers: { 2: { Hit: '2[W] + Constitution modifier damage.' } },
};
const CONDUCTIVE_DEFENSE: Card = {
  name: 'Conductive Defense', keywords: ['Augmentable', 'Lightning', 'Psionic', 'Weapon'], className: 'Battlemind', attack: 'Constitution vs. Reflex',
  hit: '1[W] + Constitution modifier lightning damage. Until the start of your next turn, the target takes lightning damage equal to your Constitution modifier whenever it hits one of your allies.',
  tiers: {
    1: { Hit: 'As above, and, until the start of your next turn, the target also takes the lightning damage whenever it shifts to a square adjacent to one of your allies.' },
    2: { Hit: '2[W] + Constitution modifier lightning damage. Until the start of your next turn, the target takes lightning damage equal to your Constitution modifier whenever it hits one of your allies.' },
  },
};
const ENERGIZING_STRIKE: Card = {
  name: 'Energizing Strike', keywords: ['Augmentable', 'Healing', 'Psionic', 'Weapon'], className: 'Ardent', attack: 'Charisma vs. AC',
  hit: '1[W] + Charisma modifier damage, and one ally within 5 squares of you gains temporary hit points equal to one-half your level + your Charisma modifier.',
  tiers: {
    1: { Hit: '1[W] + Charisma modifier damage, and one dying ally within 5 squares of you regains hit points equal to your Charisma modifier.' },
    2: { Hit: '2[W] + Charisma modifier damage, and you or one ally within 5 squares of you can spend a healing surge.' },
  },
};
const DEMORALIZING_STRIKE: Card = {
  name: 'Demoralizing Strike', keywords: ['Augmentable', 'Fear', 'Psionic', 'Weapon'], className: 'Ardent', attack: 'Charisma vs. AC',
  hit: '1[W] + Charisma modifier damage, and the target takes a -2 penalty to all defenses until the end of your next turn.',
  tiers: {
    1: { Hit: '1[W] + Charisma modifier damage, and the target takes a penalty to Will equal to 1 + your Constitution modifier until the end of your next turn.' },
    2: { Hit: '1[W] + Charisma modifier damage, and the target takes a penalty to all defenses equal to 1 + your Constitution modifier until the end of your next turn.', Close: 'burst 1', Target: 'Each creature in burst' },
  },
};

function compile(card: Card, stamp: string | null, change: Partial<typeof ctx> = {}, input: Partial<PcPowerInput> = {}) {
  return compilePcPower({
    id: card.name.toLowerCase().replace(/\s+/g, '-'), name: card.name, usage: 'At-Will', actionType: 'Standard action',
    attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: card.keywords, className: card.className,
    target: 'One creature', attackLine: card.attack, hitLine: card.hit, missLine: null, effectLine: card.effect ?? null,
    specialLine: null, computedAttackBonus: 7, computedDamageExpression: stamp, targetDefense: 'AC',
    augmentLines: Object.entries(card.tiers).map(([cost, fields]) => ({ cost: Number(cost), fields })),
    ...input,
  }, { ...ctx, ...change });
}
const damageOf = (c: ReturnType<typeof compile>, cost?: number) =>
  (cost == null ? c.def.hit : c.def.augments?.find(a => a.cost === cost)?.hit)?.find(e => e.kind === 'damage');
const sheetNotes = (c: ReturnType<typeof compile>) => c.notAutomated.filter(n => /sheet damage/i.test(n));

test('a tier that keeps 1[W] keeps the sheet number and carries no note (Twisted Eye 2, Demoralizing Strike 1 and 2, Energizing Strike 1)', () => {
  for (const [card, cost, stamp] of [[TWISTED_EYE, 2, '1d10+6'], [DEMORALIZING_STRIKE, 1, '1d10+5'], [DEMORALIZING_STRIKE, 2, '1d10+5'], [ENERGIZING_STRIKE, 1, '1d10+5']] as const) {
    const c = compile(card, stamp);
    assert.deepEqual(sheetNotes(c), [], `${card.name} ${cost}`);
    assert.equal(damageOf(c, cost)?.damage.dice, stamp, `${card.name} ${cost}`);
  }
});

test('a 2[W] tier rolls two weapon dice with the sheet addition (Iron Fist 2, Energizing Strike 2, Conductive Defense 2)', () => {
  assert.equal(damageOf(compile(IRON_FIST, '1d10+6'), 2)?.damage.dice, '2d10+6');
  assert.equal(damageOf(compile(ENERGIZING_STRIKE, '1d10+5'), 2)?.damage.dice, '2d10+5');
  const cd = compile(CONDUCTIVE_DEFENSE, '1d10+6');
  assert.equal(damageOf(cd, 2)?.damage.dice, '2d10+6');
  assert.deepEqual(damageOf(cd, 2)?.damage.type, ['lightning']);
  assert.deepEqual(sheetNotes(cd), []);
});

test('a two-die weapon multiplies its dice: a maul (2d6) makes 2[W] 4d6', () => {
  const c = compile(IRON_FIST, '2d6+6', { weaponDieExpr: '2d6' });
  assert.equal(damageOf(c, 2)?.damage.dice, '4d6+6');
  assert.equal(damageOf(c)?.damage.dice, '2d6+6');
});

test('the rebased tier still rolls under the weapon (brutal reads the head)', () => {
  assert.equal(damageOf(compile(IRON_FIST, '1d10+6'), 2)?.damage.weaponHead, true);
});

test('Conductive Defense 1 ("As above, and, until …") is the base line plus the rider, not an unread "As above and"', () => {
  const c = compile(CONDUCTIVE_DEFENSE, '1d10+6');
  assert.equal(damageOf(c, 1)?.damage.dice, '1d10+6');
  assert.ok(!c.notAutomated.some(n => /^augment 1: As above/i.test(n)), c.notAutomated.join(' | '));
  assert.deepEqual(sheetNotes(c), []);
});

test('a sheet number that is not the base line with this weapon stays loud and unchanged', () => {
  // The sheet rolled a d8 (another weapon) while the compiler is told the wielded die is a d10.
  const c = compile(IRON_FIST, '1d8+6');
  assert.ok(sheetNotes(c).some(n => /^augment 2:/.test(n)));
  assert.equal(damageOf(c, 2)?.damage.dice, '1d8+6');
});

test('no wielded die known: a [W] tier stays loud', () => {
  const c = compile(IRON_FIST, '1d10+6', { weaponDieExpr: null as unknown as string });
  assert.ok(sheetNotes(c).some(n => /^augment 2:/.test(n)));
});

// ── The tier's own stand-in: "When making an opportunity attack, you can use this power in place of a melee basic
// attack" (Twisted Eye's Special at 1 point; Ego Crush and Cage of Cowardice print it too). Played in the delve and
// reported as a note since the tier could not carry it.

const TWISTED_EYE_OA: Card = { ...TWISTED_EYE, tiers: { 1: { Special: 'When making an opportunity attack, you can use this power in place of a melee basic attack.' }, ...TWISTED_EYE.tiers } };
const SWORD: WeaponInfo = { name: 'Longsword', dieExpr: '1d10', groups: ['heavy blade'], properties: [], reach: 1, ranged: null, enhancement: 2 };

test('the compiler carries the tier\'s stand-in on the tier, not on the card, and says nothing about it', () => {
  const c = compile(TWISTED_EYE_OA, '1d10+6');
  assert.equal(c.def.basicSubstitute, undefined, 'the card itself is no stand-in');
  assert.deepEqual(c.def.augments?.find(a => a.cost === 1)?.basicSubstitute, { kind: 'melee', when: 'opportunity' });
  assert.ok(!c.notAutomated.some(n => /basic-attack stand-in/.test(n)), c.notAutomated.join(' | '));
});

function oaWindow(powerPoints: number) {
  const eye = compile(TWISTED_EYE_OA, '1d10+6').def;
  const r = runner(encounter({
    combatants: [
      pc('mind', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, weapon: SWORD, powerPoints, powers: [mba(7, '1d10+6', { id: 'pw-mba' }), eye] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 200, speed: 6 }),
    ],
    options: { autoPlayerReactions: false },
  }));
  r.start();
  const events = r.do({ type: 'Move', actorId: 'orc', path: [{ x: 4, y: 2 }, { x: 5, y: 2 }], mode: 'walk' });
  const d = evs(events, 'DecisionOpened').map(e => e.decision).find(x => x.kind === 'opportunityAttack') as Extract<Decision, { kind: 'opportunityAttack' }>;
  assert.ok(d, 'the seat is asked about the opportunity attack');
  return { r, d, eye };
}

test('with a power point the window offers Twisted Eye at 1; taking it pays the point and swings the card', () => {
  const { r, d, eye } = oaWindow(2);
  assert.deepEqual(d.options, [{ powerId: eye.id, label: 'Twisted Eye (Augment 1)', augment: 1 }]);
  r.d20(15);
  const events = r.do({ type: 'TakeOA', actorId: 'mind', decisionId: d.id, powerId: eye.id, augment: 1 });
  assert.equal(evs(events, 'CommandRejected').length, 0, JSON.stringify(evs(events, 'CommandRejected')));
  assert.equal(evs(events, 'OATaken').length, 1);
  assert.equal(evs(events, 'PowerUsed')[0]?.powerId, eye.id, 'the opportunity attack is Twisted Eye');
  assert.equal(r.at('mind').usage.pools?.pp, 1, 'one power point spent');
});

test('with no power points Twisted Eye is not offered, and naming it anyway is refused', () => {
  const { r, d, eye } = oaWindow(0);
  assert.equal(d.options, undefined);
  assert.throws(() => r.do({ type: 'TakeOA', actorId: 'mind', decisionId: d.id, powerId: eye.id, augment: 1 }), /cannot stand in/);
});

test('the card without its tier is not a stand-in: TakeOA naming it at 0 is refused', () => {
  const { r, d, eye } = oaWindow(2);
  assert.throws(() => r.do({ type: 'TakeOA', actorId: 'mind', decisionId: d.id, powerId: eye.id }), /cannot stand in/);
});

test('a hand-marked weapon term stays loud', () => {
  const card: Card = { ...IRON_FIST, tiers: { 2: { Hit: '1[W] + Constitution modifier damage (main weapon) and 1[W] damage (off-hand weapon).' } } };
  assert.ok(sheetNotes(compile(card, '1d10+6')).some(n => /^augment 2:/.test(n)));
});
