/**
 * Update 2 (W1-MAGE; tracker uUt8YDIxS3ympd1nXFv1 — owed from 0.8.354): a Mage's ENCOUNTER spellbook pair.
 * 0.8.354 seated a pair as one shared use; a short rest gave both cards back, so the seat could cast the OTHER spell of
 * the slot in the next fight. The first spell cast is now the day's choice (`PowerDef.groupChoice` →
 * `Combatant.usage.chosen`, engine/groupChoice.ts) until an extended rest.
 *
 * RULES: Heroes of the Fallen Lands p.198 (Mage, Spellbook) — "After each extended rest, you choose which encounter
 * attack powers, daily attack powers, and utility powers you have prepared for that day"; PHB p.158 (Wizard, Spellbook).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/u2-group-choice.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createEncounter, seedGroupChoices } from '../../src/combat/setup.js';
import { view } from '../../src/combat/view.js';
import { Ctx } from '../../src/combat/engine/ctx.js';
import { checkPowerUse } from '../../src/combat/engine/attack.js';
import { arena, pc, monster, runner, power } from './harness.js';
import type { EncounterSetup, PowerDef } from '../../src/combat/types.js';

const GROUP = 'spellbook:burning-hands|icy-terrain';
const spell = (id: string, name: string, extra: Partial<PowerDef> = {}): PowerDef =>
  ({ ...power({ id, name, action: 'minor', area: { kind: 'personal' }, usage: { kind: 'encounter' } }), ...extra });
const PAIR = (choices = true): PowerDef[] => [
  spell('burning-hands', 'Burning Hands', { variantGroup: GROUP, ...(choices ? { groupChoice: 'burning-hands' } : {}) }),
  spell('icy-terrain', 'Icy Terrain', { variantGroup: GROUP, ...(choices ? { groupChoice: 'icy-terrain' } : {}) }),
  // The same spell seated a second way (a second range): the same choice as its first card.
  spell('icy-terrain:far', 'Icy Terrain (far)', { variantGroup: GROUP, ...(choices ? { groupChoice: 'icy-terrain' } : {}) }),
  spell('force-orb', 'Force Orb'),
];

function scene(powers: PowerDef[], seat: Partial<Parameters<typeof pc>[1]> = {}) {
  const setup: EncounterSetup = {
    seed: 355, battlefield: arena(),
    options: { mode: 'delve', exploration: false, autoRolls: { initiative: false }, autoPlayerReactions: true },
    combatants: [
      pc('mage', { initiativeBonus: 30, powers, ...seat }),
      monster('foe', { initiativeBonus: 0, pos: { x: 4, y: 2, elev: 0 }, maxHp: 100, powers: [] }),
    ],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return r;
}
type R = ReturnType<typeof scene>;
const refusal = (r: R, id: string): string[] | null => {
  const l = r.check({ type: 'UsePower', actorId: 'mage', powerId: id });
  return l.legal ? null : l.reasons;
};
const card = (r: R, id: string) => view(r.state, 'party').combatants.find(c => c.id === 'mage')?.powers?.find(p => p.id === id);
const endFightAndRest = (r: R, kind: 'ShortRest' | 'ExtendedRest' = 'ShortRest') => {
  if (r.state.phase !== 'exploration' && r.state.phase !== 'ended') r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'manual' });
  r.do({ type: kind, actorId: 'host' });
};

describe('Update 2 — a Mage\'s encounter spell is the day\'s choice', () => {
  it('as it was (no choice named on the cards): after a short rest the OTHER spell of the pair can be cast', () => {
    const r = scene(PAIR(false));
    r.do({ type: 'UsePower', actorId: 'mage', powerId: 'burning-hands' });
    assert.ok(refusal(r, 'icy-terrain'), 'in the same fight the twin is refused, as 0.8.354 shipped');
    endFightAndRest(r);
    assert.equal(r.at('mage').powers.find(p => p.def.id === 'icy-terrain')?.expended, false);
    assert.equal(r.at('mage').usage.chosen, undefined, 'nothing recorded for a card with no choice');
    assert.equal(card(r, 'icy-terrain')?.expended, false, 'the old seat: the pair is whole again');
  });

  it('now: the spell cast is prepared for the day — after a short rest it is back, and the other is still not prepared', () => {
    const r = scene(PAIR());
    r.do({ type: 'UsePower', actorId: 'mage', powerId: 'burning-hands' });
    assert.deepEqual(r.at('mage').usage.chosen, { [GROUP]: 'burning-hands' });
    assert.deepEqual(refusal(r, 'icy-terrain'), ['Icy Terrain is not prepared today — Burning Hands was cast from the same spellbook slot'], 'in the fight: the words of 0.8.354');
    endFightAndRest(r);
    assert.equal(r.at('mage').powers.find(p => p.def.id === 'burning-hands')?.expended, false, 'the cast spell comes back');
    assert.equal(card(r, 'burning-hands')?.expended, false);
    assert.deepEqual(r.at('mage').usage.chosen, { [GROUP]: 'burning-hands' }, 'the choice is kept');
    const twin = card(r, 'icy-terrain');
    assert.equal(twin?.expended, true, 'the seat shows the other spell as not available');
    assert.equal(twin?.usable, false);
    assert.equal(twin?.whyNot, 'not prepared today — Burning Hands is the spell prepared in the same spellbook slot');
    assert.equal(card(r, 'icy-terrain:far')?.usable, false, 'nor its second card');
  });

  it('…and the power-use check refuses it after the rest too, in the same words (the cast spell is not refused for it)', () => {
    const r = scene(PAIR());
    r.do({ type: 'UsePower', actorId: 'mage', powerId: 'burning-hands' });
    endFightAndRest(r);
    const ctx = new Ctx(r.state, (() => 1) as never, 0);
    const mage = r.at('mage');
    const reasonsFor = (id: string): string[] => checkPowerUse(ctx, mage, mage.powers.find(p => p.def.id === id)!.def, {}).reasons;
    const not = 'is not prepared today — Burning Hands is the spell prepared in the same spellbook slot';
    assert.ok(reasonsFor('icy-terrain').includes(`Icy Terrain ${not}`), JSON.stringify(reasonsFor('icy-terrain')));
    assert.ok(reasonsFor('icy-terrain:far').includes(`Icy Terrain (far) ${not}`));
    assert.ok(!reasonsFor('burning-hands').some(s => /not prepared|expended/.test(s)), JSON.stringify(reasonsFor('burning-hands')));
  });

  it('both cards of the spell that WAS cast stay one spell: the second range is prepared too, and shares the use', () => {
    const r = scene(PAIR());
    r.do({ type: 'UsePower', actorId: 'mage', powerId: 'icy-terrain:far' });
    assert.deepEqual(r.at('mage').usage.chosen, { [GROUP]: 'icy-terrain' });
    assert.ok(refusal(r, 'icy-terrain'), 'same fight: one use between its two cards, the rule of every shared-use group');
    endFightAndRest(r);
    assert.equal(card(r, 'icy-terrain')?.expended, false, 'after the rest the first range is prepared and unspent');
    assert.doesNotMatch(card(r, 'icy-terrain')?.whyNot ?? '', /not prepared/);
    assert.equal(card(r, 'burning-hands')?.expended, true);
    assert.equal(card(r, 'burning-hands')?.whyNot, 'not prepared today — Icy Terrain is the spell prepared in the same spellbook slot');
  });

  it('an extended rest opens the choice again', () => {
    const r = scene(PAIR());
    r.do({ type: 'UsePower', actorId: 'mage', powerId: 'burning-hands' });
    endFightAndRest(r, 'ExtendedRest');
    assert.equal(r.at('mage').usage.chosen, undefined);
    assert.equal(card(r, 'icy-terrain')?.expended, false);
    assert.equal(card(r, 'burning-hands')?.expended, false);
  });

  it('a spell outside the pair is never touched', () => {
    const r = scene(PAIR());
    r.do({ type: 'UsePower', actorId: 'mage', powerId: 'burning-hands' });
    assert.equal(refusal(r, 'force-orb'), null);
    endFightAndRest(r);
    assert.equal(card(r, 'force-orb')?.expended, false);
  });
});

describe('Update 2 — the choices a seat sits down with', () => {
  const powers = PAIR();
  it('a spell that arrives already used is the spell prepared', () => {
    assert.deepEqual(seedGroupChoices(powers, ['icy-terrain:far'], undefined), { [GROUP]: 'icy-terrain' });
  });
  it('a choice the table names wins over a used card, and one naming no card here is dropped', () => {
    assert.deepEqual(seedGroupChoices(powers, ['icy-terrain'], { [GROUP]: 'burning-hands', 'spellbook:x|y': 'x' }), { [GROUP]: 'burning-hands' });
  });
  it('nothing used and nothing named: no record at all', () => {
    assert.equal(seedGroupChoices(powers, [], undefined), null);
    assert.equal(seedGroupChoices(PAIR(false), ['burning-hands'], undefined), null);
  });
  it('a seat built that way refuses the other spell from its first turn', () => {
    const r = scene(PAIR(), { groupChoices: { [GROUP]: 'icy-terrain' } });
    assert.deepEqual(r.at('mage').usage.chosen, { [GROUP]: 'icy-terrain' });
    assert.deepEqual(refusal(r, 'burning-hands'), ['Burning Hands is not prepared today — Icy Terrain is the spell prepared in the same spellbook slot']);
    assert.equal(refusal(r, 'icy-terrain'), null);
  });
});
