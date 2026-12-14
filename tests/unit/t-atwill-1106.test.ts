/**
 * 0.8.353 (lane T-ATWILL) — 7g67idJ3hrjcLGoX5LpY: "It won't let me use my at-wills even though I have a
 * standard action left. I can still do basic melee attack."
 *
 * Cause (the run replayed to cmd 468 through the 0.8.350 engine): Ardentia, PP 0 of 2, standard left.
 * The engine allowed Ire Strike, Focusing Strike and Psionic Shield at augment 0. The bar's `powerButtonLabel` and
 * `powerUseMark` (engineUi.ts) read the at-will's `usage.pool: 'pp'` — the pool its AUGMENTS spend — as its use
 * budget, so at 0 PP each card read "Used" (disabled, hint "Spent — a rest brings it back."). The Melee Basic Attack
 * has no pool and stayed open. Only an encounter card's pool counts uses (view.ts usableNow; attack.ts).
 *
 * Here the engine's own view row (built by the harness in the state of the ticket) goes through the bar's functions.
 *
 * Run: node --import tsx --test tests/unit/t-atwill-1106.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  augmentPickerModel, augmentPoolNote, cardRefusalText, poolCountsUses, powerButtonLabel, powerUseMark,
} from '../../packages/client/src/components/proving/engineUi.ts';
import { view } from '../../packages/shared/src/combat/view.ts';
import type { PowerDef } from '../../packages/shared/src/combat/types.ts';
import { encounter, mba, monster, pc, power, runner } from '../../packages/shared/tests/combat/harness.ts';

function augmentable(id: string, name: string): PowerDef {
  return {
    ...power({ id, name, usage: { kind: 'atWill', pool: 'pp' }, keywords: ['augmentable', 'psionic'], kind: 'utility',
      area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' } }),
    augments: [{ cost: 1 }, { cost: 2 }],
  } as PowerDef;
}

/** The seat's row at Ardentia's turn: minor and move spent, a standard left, PP 0 of 2. */
function seat(standard = 1) {
  const r = runner(encounter({
    combatants: [
      pc('ardentia', { name: 'Ardentia', powerPoints: 2, initiativeBonus: 10, pos: { x: 2, y: 2, elev: 0 },
        powers: [augmentable('ire-strike', 'Ire Strike'), mba(6)] } as never),
      monster('fiend', { name: 'Id Fiend', pos: { x: 3, y: 2, elev: 0 } }),
    ],
  }));
  r.start();
  r.untilTurn('ardentia');
  const me = r.state.combatants['ardentia'];
  me.usage.pools = { pp: 0 };
  me.actions.minor = 0;
  me.actions.move = 0;
  me.actions.standard = standard;
  return view(r.state, 'party').combatants.find(c => c.id === 'ardentia')!;
}

test('the ticket state: Ire Strike at 0 PP with a standard left is offered, not "Used"', () => {
  const me = seat();
  const row = me.powers!.find(p => p.id === 'ire-strike')!;
  const b = powerButtonLabel(row, me.pools ?? null);
  assert.equal(b.label, 'Choose targets', 'was "Used" before 0.8.353');
  assert.equal(b.enabled, true);
  assert.equal(b.refusal, null);
  assert.equal(b.poolNote, '0 PP: as printed (augment 0) only.', 'the card says what 0 PP means instead of greying out');
  const mark = powerUseMark(row, { pools: me.pools ?? null });
  assert.equal(mark.used, false, 'not crossed out on the bar either');
  assert.equal(mark.note, null);
  // The melee basic attack (no pool) was always open — the ticket's "I can still do basic melee attack".
  const basic = me.powers!.find(p => p.name === 'Melee Basic Attack')!;
  assert.equal(powerButtonLabel(basic, me.pools ?? null).enabled, true);
});

test('the augment picker at 0 PP: augment 0 enabled, the tiers greyed with the reason', () => {
  const me = seat();
  const row = me.powers!.find(p => p.id === 'ire-strike')!;
  const m = augmentPickerModel(row, me.pools ?? undefined, 0)!;
  assert.deepEqual(m.tiers.map(t => [t.cost, t.enabled, t.why]), [
    [0, true, null],
    [1, false, 'costs 1 PP; you have 0'],
    [2, false, 'costs 2 PP; you have 0'],
  ]);
});

test('with PP in the pool there is no pool note', () => {
  const me = seat();
  const row = me.powers!.find(p => p.id === 'ire-strike')!;
  assert.equal(augmentPoolNote(row, { pp: 1 }), null);
  assert.equal(powerButtonLabel(row, { pp: 2 }).poolNote, null);
});

test('a card that really is refused says why on the card, naming the gate', () => {
  const me = seat(0);
  const row = me.powers!.find(p => p.id === 'ire-strike')!;
  const b = powerButtonLabel(row, me.pools ?? null);
  assert.equal(b.enabled, false);
  assert.equal(b.label, 'Choose targets', 'not "Used": the card is not spent, the action is');
  assert.equal(b.hint, 'no standard action left', 'the hover title keeps the engine\'s words');
  assert.equal(b.refusal, 'No standard action left this turn.');
  assert.equal(b.poolNote, null, 'a refused card says the refusal, not the pool');
});

test('refusal text: each engine gate reads as a sentence', () => {
  const b = { label: 'Choose targets' as const, hint: 'Not usable now.' };
  assert.equal(cardRefusalText('no minor action left', b), 'No minor action left this turn.');
  assert.equal(cardRefusalText('expended', { label: 'Used', hint: 'expended' }), 'Spent: a rest brings it back.');
  assert.equal(cardRefusalText(null, { label: 'Used', hint: 'Spent — a rest brings it back.' }), 'Spent: a rest brings it back.');
  assert.equal(cardRefusalText('Ardentia is stunned and cannot act', b), 'Ardentia is stunned and cannot act.');
  assert.equal(cardRefusalText('not your turn', b), 'Not your turn.');
  assert.equal(cardRefusalText('once per round', b), 'Used this round: it comes back next round.');
  assert.equal(cardRefusalText('charged this turn', b), 'You charged this turn: a charge ends your actions.');
  assert.equal(cardRefusalText('no infusion uses left', b), 'No infusion uses left.');
  assert.equal(cardRefusalText(null, b), 'Not usable now.');
});

test('a banner card is not "refused" (it waits for its trigger)', () => {
  const card = { id: 'ms', name: 'Mind Spike', kind: 'attack', action: 'immediateReaction', usage: { kind: 'atWill' },
    expended: false, usable: false, whyNot: 'not on your own turn' } as never;
  const b = powerButtonLabel(card, {});
  assert.equal(b.label, 'On the banner');
  assert.equal(b.refusal, null);
});

test('poolCountsUses: an encounter card\'s pool counts uses; an at-will\'s or a daily\'s pool is its augments\'', () => {
  assert.equal(poolCountsUses({ kind: 'encounter', pool: 'infusion' }), 'infusion');
  assert.equal(poolCountsUses({ kind: 'atWill', pool: 'pp' }), null);
  assert.equal(poolCountsUses({ kind: 'daily', pool: 'pp' }), null);
  assert.equal(poolCountsUses({ kind: 'encounter' }), null);
  // An empty encounter pool still reads Used (Enlarged Dragon Breath; tests/unit/pooled-card-used-label.test.ts).
  const pooled = { id: 'hi', name: 'Healing Infusion', kind: 'utility', action: 'minor', usage: { kind: 'encounter', pool: 'infusion' },
    expended: false, usable: false, whyNot: 'no infusion uses left' } as never;
  assert.equal(powerButtonLabel(pooled, { infusion: 0 }).label, 'Used');
  assert.equal(powerButtonLabel(pooled, { infusion: 0 }).refusal, 'No infusion uses left.');
  assert.equal(powerUseMark(pooled, { pools: { infusion: 0 } }).used, true);
  // A daily augmentable card (Psyweave Cloak) is not spent by an empty PP pool either.
  const daily = { id: 'pc', name: 'Psyweave Cloak', kind: 'utility', action: 'minor', usage: { kind: 'daily', pool: 'pp' },
    expended: false, usable: true, augments: [{ cost: 1 }], area: { kind: 'personal' } } as never;
  assert.equal(powerButtonLabel(daily, { pp: 0 }).enabled, true);
  assert.equal(powerUseMark(daily, { pools: { pp: 0 } }).used, false);
  assert.equal(powerUseMark(daily, { pools: { pp: 0 } }).note, null, 'no "0 left" from the PP count');
});

test('both card surfaces print the reason line and the pool note under the verb', () => {
  const bar = readFileSync(new URL('../../packages/client/src/components/vtt/PowerBar.vue', import.meta.url), 'utf8');
  assert.match(bar, /v-if="buttonLabelFor && buttonLabelFor\(p\)\.refusal" class="card-why"/);
  assert.match(bar, /v-else-if="buttonLabelFor && buttonLabelFor\(p\)\.poolNote"/);
  const panel = readFileSync(new URL('../../packages/client/src/components/vtt/PowerCardsPanel.vue', import.meta.url), 'utf8');
  assert.match(panel, /buttonLabelFor\(openRow\.power\)\.refusal" class="pcp-why"/);
  assert.match(panel, /buttonLabelFor\(openRow\.power\)\.poolNote"/);
});
