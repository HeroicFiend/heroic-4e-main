/**
 * Lane F-CONJ (0.8.348, tickets 9nSCH171vRGEqjICQaGR, yYCOtDZeteC35VOEXp2l): conjurations that act.
 *
 * Every card here is compiled from its PRODUCTION text (heroic4e.com/api/entries/<id>, read 2026-11-03), pasted below,
 * and played on the board: Static Mote placed in a picked square, its aura slowing, its clock running out at the
 * owner's next turn start and the Static Mote Attack made from the mote's square (unaugmented on every automatic path,
 * at the seat's tier — paid in power points — when the seat is asked); the child card refused on its own; Shaped
 * Consciousness placed in a picked square of its burst, blocking enemies only, moved, immune to its owner's attacks,
 * and a psion power made from the fragment's square.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/f-conj-1103-engine.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, ev, evs, monster, pc, runner, type PowerDef, type Runner } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { view } from '../../src/combat/view.js';

const AB = { str: 10, con: 12, dex: 12, int: 18, wis: 10, cha: 14 };
const CTX = { level: 1, abilities: AB };

/** Static Mote (e7e4e88a-599e-4c48-a6f7-8ce9382e2110), Psion Attack 1. */
const STATIC_MOTE: PcPowerInput = {
  id: 'e7e4e88a-599e-4c48-a6f7-8ce9382e2110', name: 'Static Mote', usage: 'At-Will', actionType: 'Standard action',
  attackType: 'Ranged', rangeLine: 'Ranged 10', keywords: ['Augmentable', 'Conjuration', 'Implement', 'Lightning', 'Psionic'],
  className: 'Psion', level: 1, target: null, attackLine: null, hitLine: null, missLine: null,
  effectLine: 'You conjure a static mote in an unoccupied square within range. Any creature that starts its turn adjacent to the mote is slowed until the end of its turn. At the start of your next turn, the mote disappears and you use the Static Mote Attack power.',
};
/** Static Mote Attack (788a8e9e-3476-460d-8821-6cbdd0bbbcf8) with its two "Hit (Augment N)" lines. */
const STATIC_MOTE_ATTACK: PcPowerInput = {
  id: '788a8e9e-3476-460d-8821-6cbdd0bbbcf8', name: 'Static Mote Attack', usage: 'At-Will', actionType: 'No Action',
  attackType: 'Close', rangeLine: 'Close burst 3 centered on the square the mote occupied', keywords: ['Augmentable', 'Conjuration', 'Implement', 'Lightning', 'Psionic'],
  className: null, level: null, target: 'Each creature in burst', attackLine: 'Intelligence vs. Reflex',
  hitLine: '1d6 + Intelligence modifier lightning damage.', missLine: null, effectLine: null,
  requirementLine: 'This power follows the use of the power Static Mote.',
  augmentLines: [
    { cost: 1, fields: { Hit: 'As above, and one target is pulled 1 square toward the center of the burst.' } },
    { cost: 2, fields: { Hit: '2d6 + Intelligence modifier lightning damage.' } },
  ],
};
/** Shaped Consciousness (bd26f8a1-74d5-4068-9d9f-523424a538cb), Psion feature power. */
const SHAPED: PcPowerInput = {
  id: 'bd26f8a1-74d5-4068-9d9f-523424a538cb', name: 'Shaped Consciousness', usage: 'Encounter', actionType: 'Minor Action',
  attackType: 'Close', rangeLine: 'Close burst 10', keywords: ['Conjuration', 'Psionic'], className: 'Psion', level: null,
  target: null, attackLine: null, hitLine: null, missLine: null, type: 'Feature',
  effectLine: "You conjure a fragment of your consciousness in an unoccupied square in the burst. The fragment lasts until the end of the encounter or until you dismiss it as a minor action. The fragment occupies its square, and you and your allies can move through it. When you take a move action, you can also move your fragment a number of squares equal to your speed. You can see, hear, and use psion powers as if you were in your fragment's space.\r\tYour fragment can be attacked. If it takes any damage, it disappears. It is immune to your attacks.",
} as PcPowerInput;
/** Mind Thrust (d75b65e4-ddac-4fdb-9207-6d0630584a0f), Psion Attack 1 — a psion power to make from the fragment. */
const MIND_THRUST: PcPowerInput = {
  id: 'd75b65e4-ddac-4fdb-9207-6d0630584a0f', name: 'Mind Thrust', usage: 'At-Will', actionType: 'Standard action',
  attackType: 'Ranged', rangeLine: 'Ranged 10', keywords: ['Augmentable', 'Implement', 'Psionic', 'Psychic'], className: 'Psion', level: 1,
  target: 'One creature', attackLine: 'Intelligence vs. Will', hitLine: '1d10 + Intelligence modifier psychic damage.', missLine: null, effectLine: null,
};

const compiled = (p: PcPowerInput): PowerDef => compilePcPower(p, CTX).def;

/** A non-psion ranged attack the fragment does not admit. */
const crossbow: PowerDef = {
  id: 'pw-xbow', name: 'Crossbow Shot', action: 'standard', usage: { kind: 'atWill' }, keywords: ['weapon'], kind: 'attack',
  area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ac', bonus: 20, kind: 'ranged', weapon: true }, hit: [{ kind: 'damage', damage: { flat: 3, type: [] } }], miss: [], effect: [],
};

function board(powers: PowerDef[], opts: { pp?: number; orcAt?: { x: number; y: number }; width?: number; seatAsks?: boolean; extra?: Parameters<typeof encounter>[0]['combatants'] } = {}): Runner {
  const r = runner(encounter({
    battlefield: arena(opts.width ?? 24, 12),
    combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, abilities: AB, powers, maxHp: 30, ...(opts.pp != null ? { powerPoints: opts.pp } : {}) }),
      monster('orc', { pos: { ...(opts.orcAt ?? { x: 8, y: 5 }), elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
      ...(opts.extra ?? []),
    ],
  }));
  if (opts.seatAsks) r.state.options.autoPlayerReactions = false;
  r.start();
  return r;
}

describe('F-CONJ compile — the prod text', () => {
  it('Static Mote: a placed one-square conjuration until the start of your next turn that fires Static Mote Attack', () => {
    const { def, notAutomated } = compilePcPower(STATIC_MOTE, CTX);
    const cj = def.effect.find(e => e.kind === 'conjure');
    assert.ok(cj && cj.kind === 'conjure');
    assert.deepEqual(cj.placement, { range: 10, unoccupied: true });
    assert.equal(cj.duration, 'sont');
    assert.deepEqual(cj.thenUse, { power: 'Static Mote Attack' });
    assert.equal(notAutomated.length, 0, notAutomated.join(' | '));
  });
  it('Static Mote Attack: fired by Static Mote, never pressed; two augment tiers', () => {
    const def = compiled(STATIC_MOTE_ATTACK);
    assert.equal(def.firedBy, 'Static Mote');
    assert.equal(def.requires, undefined);
    assert.deepEqual((def.augments ?? []).map(a => a.cost), [1, 2]);
    assert.equal(def.area.kind, 'closeBurst');
  });
  it('Shaped Consciousness: placed in the burst, enemies blocked, origin for psion powers, immune to its owner', () => {
    const { def, notAutomated } = compilePcPower(SHAPED, CTX);
    const cj = def.effect.find(e => e.kind === 'conjure');
    assert.ok(cj && cj.kind === 'conjure');
    assert.deepEqual(cj.placement, { range: 10, unoccupied: true });
    assert.equal(cj.blocks, 'enemies');
    assert.deepEqual(cj.originFor, { className: 'psion', label: 'fragment' });
    assert.equal(cj.immuneToOwner, true);
    assert.deepEqual(cj.move, { squares: 'speed', cost: 'withMove' });
    // The seeing and hearing stay a note: the fragment does not reveal the map.
    // 0.8.351 (O-CONJ-B): was ['You can see, hear'] — the fragment sees for its owner now (`seesFrom`).
    assert.deepEqual(notAutomated, []);
  });
});

describe('F-CONJ engine — Static Mote', () => {
  const mote = (): PowerDef => compiled(STATIC_MOTE);
  const moteAttack = (): PowerDef => compiled(STATIC_MOTE_ATTACK);

  it('needs a picked square, within range, unoccupied', () => {
    const r = board([mote(), moteAttack()]);
    assert.equal(r.turn(), 'hero');
    const none = r.check({ type: 'UsePower', actorId: 'hero', powerId: STATIC_MOTE.id, targetIds: [] });
    assert.equal(none.legal, false);
    assert.match(none.reasons.join(' '), /needs a conjuration origin square/);
    const far = r.check({ type: 'UsePower', actorId: 'hero', powerId: STATIC_MOTE.id, targetIds: [], origin: cell(14, 5), cells: [cell(14, 5)] });
    assert.equal(far.legal, false);
    const onOrc = r.check({ type: 'UsePower', actorId: 'hero', powerId: STATIC_MOTE.id, targetIds: [], origin: cell(8, 5), cells: [cell(8, 5)] });
    assert.equal(onOrc.legal, false);
    assert.equal(r.check({ type: 'UsePower', actorId: 'hero', powerId: STATIC_MOTE.id, targetIds: [], origin: cell(7, 5), cells: [cell(7, 5)] }).legal, true);
  });

  it('stands where it was put, slows the creature that starts adjacent, and bursts from its square at the owner\'s next turn', () => {
    const r = board([mote(), moteAttack()]);
    const used = r.do({ type: 'UsePower', actorId: 'hero', powerId: STATIC_MOTE.id, targetIds: [], origin: cell(7, 5), cells: [cell(7, 5)] });
    const conj = ev(used, 'Conjured');
    assert.deepEqual(conj.cells, ['7,5']);
    // The orc's turn: it starts adjacent to the mote — slowed.
    r.endTurn();
    assert.equal(r.turn(), 'orc');
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'slowed'), 'the orc starting adjacent to the mote is slowed');
    // The hero's next turn: the mote ends and Static Mote Attack is made from 7,5 (close burst 3 — the orc at 8,5
    // is caught; the hero at 2,5, five squares from the mote, is not).
    r.d20(15);
    const next = r.untilTurn('hero');
    const ended = evs(next, 'ConjurationEnded');
    assert.equal(ended.length, 1);
    assert.equal(ended[0].reason, 'expired');
    const declared = evs(next, 'AttackDeclared');
    assert.equal(declared.length, 1, 'one Static Mote Attack');
    assert.equal(declared[0].powerName, 'Static Mote Attack');
    assert.deepEqual(declared[0].targetIds, ['orc']);
    assert.equal(r.state.conjurations.length, 0);
    // A free use: the hero's standard action is still there.
    assert.equal(r.at('hero').actions.standard, 1);
  });

  it('the child card is not pressed on its own', () => {
    const r = board([mote(), moteAttack()]);
    const own = r.check({ type: 'UsePower', actorId: 'hero', powerId: STATIC_MOTE_ATTACK.id, targetIds: [] });
    assert.equal(own.legal, false);
    assert.match(own.reasons.join(' '), /made from Static Mote's conjuration/);
    const v = view(r.state, 'hero');
    const card = v.combatants.find(c => c.id === 'hero')?.powers?.find(p => p.id === STATIC_MOTE_ATTACK.id);
    assert.equal(card?.usable, false);
    assert.equal(card?.firedBy, 'Static Mote');
    const parent = v.combatants.find(c => c.id === 'hero')?.powers?.find(p => p.id === STATIC_MOTE.id);
    assert.deepEqual(parent?.place, { range: 10 });
  });

  it('a seat with power points is asked the tier; the augment is paid from the pool', () => {
    const r = board([mote(), moteAttack()], { pp: 2, seatAsks: true });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: STATIC_MOTE.id, targetIds: [], origin: cell(7, 5), cells: [cell(7, 5)] });
    r.endTurn();
    const next = r.untilTurn('hero');
    const opened = ev(next, 'DecisionOpened');
    assert.equal(opened.decision.kind, 'chooseEffect');
    assert.equal(opened.decision.forId, 'hero');
    const labels = (opened.decision as { options: Array<{ label: string }> }).options.map(o => o.label);
    assert.deepEqual(labels, ['Static Mote Attack (no augment)', 'Static Mote Attack — augment 1 (1 pp)', 'Static Mote Attack — augment 2 (2 pp)']);
    assert.equal(evs(next, 'AttackDeclared').length, 0, 'nothing is rolled before the seat answers');
    r.d20(15);
    const answered = r.do({ type: 'ChooseEffect', actorId: 'hero', decisionId: opened.decision.id, option: '2' });
    const declared = evs(answered, 'AttackDeclared');
    assert.equal(declared.length, 1);
    assert.deepEqual(declared[0].targetIds, ['orc']);
    assert.equal(r.at('hero').usage.pools?.pp, 0, 'augment 2 cost 2 power points');
    assert.ok(evs(answered, 'RollMade').some(x => x.kind === 'damage' && /2d6/.test(x.expr)), 'augment 2 rolls 2d6');
  });

  it('every automatic path fires it unaugmented, power points untouched', () => {
    const r = board([mote(), moteAttack()], { pp: 2 });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: STATIC_MOTE.id, targetIds: [], origin: cell(7, 5), cells: [cell(7, 5)] });
    r.endTurn();
    const next = r.untilTurn('hero');
    assert.equal(evs(next, 'DecisionOpened').length, 0);
    assert.equal(evs(next, 'AttackDeclared').length, 1);
    assert.equal(r.at('hero').usage.pools?.pp, 2);
  });

  it('with no Static Mote Attack on the bar it fires the summary the parent prints, else says so', () => {
    const fallback = compiled({ ...STATIC_MOTE_ATTACK, id: 'fallback', augmentLines: undefined });
    const parent = mote();
    const cj = parent.effect.find(e => e.kind === 'conjure');
    if (cj?.kind === 'conjure' && cj.thenUse) cj.thenUse.fallback = fallback;
    const r = board([parent]);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: STATIC_MOTE.id, targetIds: [], origin: cell(7, 5), cells: [cell(7, 5)] });
    r.endTurn();
    const next = r.untilTurn('hero');
    assert.equal(evs(next, 'AttackDeclared').length, 1);
    const bare = board([mote()]);
    bare.do({ type: 'UsePower', actorId: 'hero', powerId: STATIC_MOTE.id, targetIds: [], origin: cell(7, 5), cells: [cell(7, 5)] });
    bare.endTurn();
    const said = bare.untilTurn('hero');
    assert.ok(evs(said, 'NotAutomated').some(e => /Static Mote Attack is not on/.test(e.text)));
  });
});

describe('F-CONJ engine — Shaped Consciousness', () => {
  const shaped = (): PowerDef => compiled(SHAPED);
  const thrust = (): PowerDef => compiled(MIND_THRUST);

  it('is placed in a picked square of its burst, not beside its caster', () => {
    const r = board([shaped(), thrust()]);
    const far = r.check({ type: 'UsePower', actorId: 'hero', powerId: SHAPED.id, targetIds: [], origin: cell(13, 5), cells: [cell(13, 5)] });
    assert.equal(far.legal, false, 'eleven squares is outside the burst');
    const used = r.do({ type: 'UsePower', actorId: 'hero', powerId: SHAPED.id, targetIds: [], origin: cell(11, 5), cells: [cell(11, 5)] });
    assert.deepEqual(ev(used, 'Conjured').cells, ['11,5']);
    assert.equal(r.at('hero').actions.minor, 0);
    assert.equal(r.at('hero').actions.standard, 1);
  });

  it('a psion power is made from the fragment\'s square; a weapon attack is not', () => {
    // The orc stands 17 squares from the hero — out of Mind Thrust's range 10 — and 6 from the fragment.
    const r = board([shaped(), thrust(), crossbow], { orcAt: { x: 19, y: 5 } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: SHAPED.id, targetIds: [], origin: cell(12, 5), cells: [cell(12, 5)] });
    const cjId = r.state.conjurations[0].id;
    assert.equal(r.check({ type: 'Attack', actorId: 'hero', powerId: MIND_THRUST.id, targetIds: ['orc'] }).legal, false, 'out of range from the hero');
    const v = view(r.state, 'hero');
    const card = v.combatants.find(c => c.id === 'hero')?.powers?.find(p => p.id === MIND_THRUST.id);
    assert.deepEqual(card?.fromConjurations, [{ id: cjId, label: 'fragment' }]);
    const xbow = r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-xbow', targetIds: ['orc'], options: { fromConjurationId: cjId } });
    assert.equal(xbow.legal, false);
    assert.match(xbow.reasons.join(' '), /cannot be used from Shaped Consciousness/);
    r.d20(18);
    const hit = r.do({ type: 'Attack', actorId: 'hero', powerId: MIND_THRUST.id, targetIds: ['orc'], options: { fromConjurationId: cjId } });
    assert.equal(evs(hit, 'AttackResolved').length, 1);
  });

  it('blocks enemies, not allies; moves with a move action; its owner cannot attack it', () => {
    const r = board([shaped(), thrust()], { extra: [pc('ally', { pos: { x: 3, y: 7, elev: 0 }, initiativeBonus: 5, abilities: AB, powers: [] })] });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: SHAPED.id, targetIds: [], origin: cell(5, 5), cells: [cell(5, 5)] });
    const cj = r.state.conjurations[0];
    assert.equal(cj.blocks, 'enemies');
    assert.equal(cj.immuneToOwner, true);
    const atk = r.check({ type: 'AttackConjuration', actorId: 'hero', powerId: MIND_THRUST.id, conjurationId: cj.id });
    assert.equal(atk.legal, false);
    assert.match(atk.reasons.join(' '), /immune to your attacks/);
    const mv = r.do({ type: 'MoveConjuration', actorId: 'hero', conjurationId: cj.id, to: cell(9, 5) });
    assert.deepEqual(ev(mv, 'ConjurationMoved').cells, ['9,5']);
  });
});
