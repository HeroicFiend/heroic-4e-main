/**
 * 0.8.353 (lane T-ATWILL) — 7g67idJ3hrjcLGoX5LpY: "It won't let me use my at-wills even though I have a
 * standard action left. I can still do basic melee attack." One run, room 3 of 3, round 3.
 *
 * The record, replayed through the 0.8.350 engine it was played on (3 rejections, as live), puts Ardentia the ardent
 * on her own turn at cmd 468: minor spent (opened a door), move spent (1 square), standard left, no conditions, PP 0
 * of 2, adjacent to the Id Fiend. The engine allowed every at-will (Ire Strike, Focusing Strike, Psionic Shield) at
 * augment 0 — `propose` legal, the view's row `usable: true`. The refusal was the client's: the bar read the card's
 * `usage.pool: 'pp'` (the pool its AUGMENTS spend) as its use budget and printed "Used" at 0 PP. The Melee Basic
 * Attack has no pool, so it stayed open — the ticket's "I can still do basic melee attack".
 *
 * This file pins the ENGINE half of that state (a power with augment tiers, an empty pool, a standard action left):
 * augment 0 is legal and usable in the view; augment 1 is refused naming the PP; an encounter card's pool is still a
 * use budget. The client half (the card's verb and its reason line) is tests/unit/t-atwill-1106.test.ts, which feeds
 * this same view row to the bar.
 *
 * Ire Strike as production prints it (https://heroic4e.com/api/entries/cdc52827-e851-48c9-a229-83d985f560a1, checked
 * 2026-11-06): At-Will • Augmentable, Psionic; Standard Action, Melee 1; Augment 1, 2.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/t-atwill-1106.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { view } from '../../src/combat/view.js';
import type { PowerDef } from '../../src/combat/types.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { encounter, mba, monster, pc, power, runner } from './harness.js';

/** Ire Strike's shape: an at-will psionic card whose augments spend PP (the harness `power()` drops `augments`). */
function ireStrike(): PowerDef {
  return {
    ...power({
      id: 'ire-strike', name: 'Ire Strike', usage: { kind: 'atWill', pool: 'pp' }, keywords: ['augmentable', 'psionic'],
      kind: 'utility', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
      className: 'ardent',
    }),
    augments: [{ cost: 1 }, { cost: 2 }],
  } as PowerDef;
}

/** Focusing Strike's shape: an at-will psionic WEAPON attack with an augment tier. */
function focusingStrike(): PowerDef {
  return {
    ...power({
      id: 'focusing-strike', name: 'Focusing Strike', usage: { kind: 'atWill', pool: 'pp' }, keywords: ['augmentable', 'psionic', 'weapon'],
      attack: { bonus: 6, vs: 'ac' } as never, area: { kind: 'melee', reach: 1, weapon: true },
      hit: [{ kind: 'damage', damage: { dice: '1d10', type: [] } } as never], className: 'ardent',
    }),
    augments: [{ cost: 1 }, { cost: 2 }],
  } as PowerDef;
}

/** Ardentia's turn at cmd 468: minor and move spent, a standard left, PP 0 of 2. */
function ardentiasTurn() {
  const s = encounter({
    combatants: [
      pc('ardentia', {
        name: 'Ardentia', className: 'ardent', role: 'leader', powerPoints: 2, initiativeBonus: 10,
        pos: { x: 2, y: 2, elev: 0 }, powers: [ireStrike(), focusingStrike(), mba(6, '1d10+3')],
      } as never),
      pc('ally', { name: 'Battlebrain', pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0 }),
      monster('fiend', { name: 'Id Fiend', pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: -5 }),
    ],
  });
  const r = runner(s);
  r.start();
  r.untilTurn('ardentia');
  const me = r.state.combatants['ardentia'];
  me.usage.pools = { pp: 0 };
  me.actions.minor = 0;
  me.actions.move = 0;
  assert.equal(me.actions.standard, 1, 'the standard action is left');
  return r;
}

test('0 PP, a standard action left: an augmentable at-will is legal at augment 0 (as printed)', () => {
  const r = ardentiasTurn();
  for (const id of ['ire-strike', 'focusing-strike']) {
    const leg = r.check({ type: 'Attack', actorId: 'ardentia', powerId: id, targetIds: ['fiend'] });
    assert.equal(leg.legal, true, `${id} at augment 0: ${leg.reasons.join('; ')}`);
  }
  const basic = r.check({ type: 'Attack', actorId: 'ardentia', powerId: r.state.combatants['ardentia'].powers.find(p => p.def.name === 'Melee Basic Attack')!.def.id, targetIds: ['fiend'] });
  assert.equal(basic.legal, true, 'the melee basic attack too (the ticket: "I can still do basic melee attack")');
});

test('0 PP: augment 1 is refused, and the reason names the PP', () => {
  const r = ardentiasTurn();
  const leg = r.check({ type: 'Attack', actorId: 'ardentia', powerId: 'focusing-strike', targetIds: ['fiend'], options: { augment: 1 } } as never);
  assert.equal(leg.legal, false);
  assert.match(leg.reasons.join('; '), /Focusing Strike at 1 pp costs 1; Ardentia has 0/);
});

test('the view row agrees: usable, no whyNot, the tiers listed, the pool at 0', () => {
  const r = ardentiasTurn();
  const me = view(r.state, 'party').combatants.find(c => c.id === 'ardentia')!;
  assert.deepEqual(me.pools, { pp: 0 });
  for (const id of ['ire-strike', 'focusing-strike']) {
    const row = me.powers!.find(p => p.id === id)!;
    assert.equal(row.usable, true, `${id} usable in the view`);
    assert.equal(row.whyNot, undefined);
    assert.equal(row.expended, false);
    assert.deepEqual(row.usage, { kind: 'atWill', pool: 'pp' }, 'the card still names the pool its augments spend');
    assert.deepEqual(row.augments, [{ cost: 1 }, { cost: 2 }]);
  }
});

test('augment 0 at 0 PP resolves and leaves the pool at 0 (no negative spend)', () => {
  const r = ardentiasTurn();
  r.d20(15);
  const events = r.do({ type: 'Attack', actorId: 'ardentia', powerId: 'focusing-strike', targetIds: ['fiend'] });
  assert.ok(events.some(e => e.body.type === 'AttackResolved'), 'the attack rolled');
  assert.equal(r.state.combatants['ardentia'].usage.pools?.pp, 0);
  assert.equal(r.state.combatants['ardentia'].actions.standard, 0);
});

test('with the standard spent, the view names the gate: "no standard action left"', () => {
  const r = ardentiasTurn();
  r.state.combatants['ardentia'].actions.standard = 0;
  const row = view(r.state, 'party').combatants.find(c => c.id === 'ardentia')!.powers!.find(p => p.id === 'ire-strike')!;
  assert.equal(row.usable, false);
  assert.equal(row.whyNot, 'no standard action left');
});

test('an ENCOUNTER card\'s pool is still its use budget (Healing Infusion\'s shared count): empty pool, not usable', () => {
  const infusion = power({ id: 'infusion', name: 'Healing Infusion', action: 'minor', usage: { kind: 'encounter', pool: 'infusion' }, targets: { count: 'one', filter: 'allyOrSelf' } });
  const s = encounter({
    combatants: [
      pc('a', { name: 'A', initiativeBonus: 10, powers: [infusion, mba(6)] }),
      monster('m', { pos: { x: 6, y: 6, elev: 0 } }),
    ],
  });
  const r = runner(s);
  r.start();
  r.untilTurn('a');
  r.state.combatants['a'].usage.pools = { infusion: 0 };
  const row = view(r.state, 'party').combatants.find(c => c.id === 'a')!.powers!.find(p => p.id === 'infusion')!;
  assert.equal(row.usable, false);
  assert.equal(row.whyNot, 'no infusion uses left');
});

// ── The same misreading on an augmentable ENCOUNTER card (found while tracing the ticket) ─────────────────────────
// compilePcPower put `pool: 'pp'` on every Augmentable card. On an encounter card the engine reads `usage.pool` as the
// card's use budget, so Argent Strike (Argent Soul 11, an encounter power) spent 1 PP per use at augment 0, was never
// expended, and refused itself at 0 PP. Argent Strike as production prints it
// (https://heroic4e.com/api/entries/84dce8f7-0824-4dd3-bacc-37c9e6463d8f, checked 2026-11-06): Encounter • Augmentable,
// Healing, Psionic, Radiant, Weapon; Melee weapon; Charisma vs. AC; Augment 2.

function argentStrike(): PowerDef {
  return compilePcPower({
    id: 'argent-strike', name: 'Argent Strike', usage: 'encounter', usageRaw: 'Encounter', actionType: 'Standard',
    attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: ['Augmentable', 'Healing', 'Psionic', 'Radiant', 'Weapon'],
    className: 'Argent Soul', level: 11, target: 'One creature', attackLine: 'Charisma vs. AC', targetDefense: 'AC',
    hitLine: "1[W] + Charisma modifier radiant damage, and one ally within 5 squares of you can both spend a healing surge and shift 1 square as a free action. If the ally doesn't spend a healing surge, he or she gains 10 temporary hit points.",
    missLine: null, effectLine: null, triggerLine: null, specialLine: null, requirementLine: null, sustainLine: null,
    secondaryAttackLine: null, secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null,
    computedAttackBonus: 14, computedDamageExpression: '1d8+5', type: 'Attack',
    augmentLines: [{ cost: 2, fields: { Hit: "2[W] + Charisma modifier radiant damage. Each ally within 3 squares of you can both spend a healing surge and shift 1 square as a free action. Any ally who doesn't spend a healing surge gains 10 temporary hit points." } }],
  } as PcPowerInput, { level: 11, abilities: { str: 14, con: 16, dex: 10, int: 10, wis: 12, cha: 20 } }).def;
}

function argentSeat(pp: number) {
  const r = runner(encounter({
    combatants: [
      pc('soul', { name: 'Soul', level: 11, powerPoints: 4, initiativeBonus: 10, powers: [argentStrike(), mba(14)] } as never),
      monster('m', { name: 'Brute', pos: { x: 3, y: 2, elev: 0 }, maxHp: 300, level: 11 }),
    ],
  }));
  r.start();
  r.untilTurn('soul');
  r.state.combatants['soul'].usage.pools = { pp };
  return r;
}

test('compile: an augmentable ENCOUNTER card keeps its own use (no pp pool); its tier is still priced', () => {
  const def = argentStrike();
  assert.equal(def.usage.kind, 'encounter');
  assert.equal((def.usage as { pool?: string }).pool, undefined);
  assert.deepEqual(def.augments?.map(a => a.cost), [2]);
});

test('Argent Strike at 0 PP: usable at augment 0, refused at augment 2 naming the PP', () => {
  const r = argentSeat(0);
  const row = view(r.state, 'party').combatants.find(c => c.id === 'soul')!.powers!.find(p => p.id === 'argent-strike')!;
  assert.equal(row.usable, true, `was "no pp uses left": ${row.whyNot}`);
  assert.equal(r.check({ type: 'Attack', actorId: 'soul', powerId: 'argent-strike', targetIds: ['m'] }).legal, true);
  const aug = r.check({ type: 'Attack', actorId: 'soul', powerId: 'argent-strike', targetIds: ['m'], options: { augment: 2 } } as never);
  assert.equal(aug.legal, false);
  assert.match(aug.reasons.join('; '), /costs 2; Soul has 0/);
});

test('Argent Strike at augment 0 with 4 PP: expended once, the PP untouched', () => {
  const r = argentSeat(4);
  r.d20(3);
  r.do({ type: 'Attack', actorId: 'soul', powerId: 'argent-strike', targetIds: ['m'] });
  const me = r.state.combatants['soul'];
  assert.equal(me.usage.pools?.pp, 4, 'augment 0 costs no PP (it cost 1 before)');
  assert.equal(me.powers.find(p => p.def.id === 'argent-strike')!.expended, true, 'an encounter power is spent by its use (it never was)');
});

test('Argent Strike at augment 2 with 4 PP: pays 2 from the pp pool and is expended', () => {
  const r = argentSeat(4);
  r.d20(3);
  r.do({ type: 'Attack', actorId: 'soul', powerId: 'argent-strike', targetIds: ['m'], options: { augment: 2 } } as never);
  const me = r.state.combatants['soul'];
  assert.equal(me.usage.pools?.pp, 2);
  assert.equal(me.powers.find(p => p.def.id === 'argent-strike')!.expended, true);
});
