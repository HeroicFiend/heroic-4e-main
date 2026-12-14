/**
 * 0.8.354 (tracker uUt8YDIxS3ympd1nXFv1 — "The wizard gets two daily powers … When I used the first power,
 * the second did not go away and I was able to use both in the same encounter"): the two spells known for one
 * spellbook slot are seated as one shared use (`variantGroup` "spellbook:…", client proving/spellbookGroups).
 *
 * RULES: PHB p.158 (Wizard, Spellbook) — two daily (or utility) spells known per slot; "After an extended rest, you can
 * prepare a number of daily and utility spells according to what you can cast per day for your level."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/r354-spellbook-group.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createEncounter } from '../../src/combat/setup.js';
import { view } from '../../src/combat/view.js';
import { arena, pc, monster, runner, power } from './harness.js';
import type { EncounterSetup, PowerDef } from '../../src/combat/types.js';

function scene(group: string | undefined) {
  const daily = { kind: 'daily' as const };
  const sleep: PowerDef = { ...power({ id: 'sleep', name: 'Sleep', action: 'minor', area: { kind: 'personal' }, usage: daily }), ...(group ? { variantGroup: group } : {}) };
  const sphere: PowerDef = { ...power({ id: 'flaming-sphere', name: 'Flaming Sphere', action: 'minor', area: { kind: 'personal' }, usage: daily }), ...(group ? { variantGroup: group } : {}) };
  const fireball = power({ id: 'fireball', name: 'Fireball', action: 'minor', area: { kind: 'personal' }, usage: daily });
  const setup: EncounterSetup = {
    seed: 354, battlefield: arena(),
    options: { mode: 'delve', exploration: false, autoRolls: { initiative: false }, autoPlayerReactions: true },
    combatants: [
      pc('wizard', { initiativeBonus: 30, powers: [sleep, sphere, fireball] }),
      monster('foe', { initiativeBonus: 0, pos: { x: 4, y: 2, elev: 0 }, maxHp: 100, powers: [] }),
    ],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return r;
}
const refusal = (r: ReturnType<typeof scene>, id: string): string[] | null => {
  const l = r.check({ type: 'UsePower', actorId: 'wizard', powerId: id });
  return l.legal ? null : l.reasons;
};
const usable = (r: ReturnType<typeof scene>, id: string) => view(r.state, 'party').combatants.find(c => c.id === 'wizard')?.powers?.find(p => p.id === id);

describe('0.8.354 — a spellbook pair is one prepared spell', () => {
  it('the report, as it was: with no pair seated, both dailies of the slot can be cast', () => {
    const r = scene(undefined);
    r.do({ type: 'UsePower', actorId: 'wizard', powerId: 'sleep' });
    assert.equal(refusal(r, 'flaming-sphere'), null);
  });

  it('casting one spell of the pair leaves the other not prepared — and says which spell was', () => {
    const r = scene('spellbook:sleep|flaming-sphere');
    assert.equal(refusal(r, 'sleep'), null);
    assert.equal(refusal(r, 'flaming-sphere'), null, 'before either is cast, both are open');
    r.do({ type: 'UsePower', actorId: 'wizard', powerId: 'sleep' });
    assert.deepEqual(refusal(r, 'flaming-sphere'), ['Flaming Sphere is not prepared today — Sleep was cast from the same spellbook slot']);
    assert.equal(usable(r, 'flaming-sphere')?.usable, false);
  });

  it('the choice goes either way, and a daily outside the pair is its own', () => {
    const r = scene('spellbook:sleep|flaming-sphere');
    r.do({ type: 'UsePower', actorId: 'wizard', powerId: 'flaming-sphere' });
    assert.deepEqual(refusal(r, 'sleep'), ['Sleep is not prepared today — Flaming Sphere was cast from the same spellbook slot']);
    assert.equal(refusal(r, 'fireball'), null);
  });

  it('any other shared-use group keeps its own words (one power offered two ways)', () => {
    const r = scene('variant:sleep');
    r.do({ type: 'UsePower', actorId: 'wizard', powerId: 'sleep' });
    assert.deepEqual(refusal(r, 'flaming-sphere'), ['Flaming Sphere is expended (used as Sleep)']);
  });
});
