/**
 * 0.8.359 — the fourth failed death save. Owed since 0.8.358 (tracker 7hTjsLRhOf0zEe8O6MVZ: "Not done: the
 * fourth failed death save for Former Gladiator and Wandering Mercenary is still yours to count by hand").
 *
 * Printed:
 *   Former Gladiator / Wandering Mercenary (background benefit)  "It takes four failed death saves to kill you."
 *   Never Surrender to Darkness (class feature, level 16)        "You die after failing four death saving throws, instead
 *                                                                 of three."
 *   Death's Brink Armor (property)                                "While you're dying, you don't die until you fail four
 *                                                                 death saving throws."
 *
 * One trait, `fourDeathSaves`: the compilers read the sentence; a background's benefit (no feature the seat compiles)
 * reaches the seat through the sheet's own count ('Death Saves Count', heroSetup).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/t-0.8.359-fourth-death-save.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, ev, evs, monster, noEv, pc, runner, type Runner } from './harness.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { compileItem } from '../../src/combat/compileItemPower.js';
import { deathSavesToDie } from '../../src/combat/conditions.js';
import { view } from '../../src/combat/view.js';

const AB = { str: 16, con: 14, dex: 12, int: 10, wis: 12, cha: 10 };
const feature = (name: string, text: string, kind = 'feat') =>
  compileFeature({ id: name, name, kind, text, hasBuilderRules: false, level: null } as never, { level: 16, abilities: AB, className: 'paladin' } as never);

function orcFirst(traits: string[] = []): Runner {
  const r = runner(encounter({ combatants: [
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'player:u1', ...(traits.length ? { traits: traits as never } : {}) }),
  ] }));
  r.start();
  return r;
}
/** One failed death save: the hero's turn comes and ends on a 5. */
const failOne = (r: Runner) => { r.d20(5); noEv(r.endTurn(), 'DeathSave'); return r.endTurn(); };

describe('0.8.359 — the printed sentences, as compiled', () => {
  it('Never Surrender to Darkness', () => {
    const f = feature('Never Surrender to Darkness', 'You die after failing four death saving throws, instead of three.', 'classFeature');
    assert.deepEqual(f.traits, ['fourDeathSaves']);
  });
  it('Death\'s Brink Armor\'s property', () => {
    const c = compileItem({ id: 'ID_ARMOR', name: 'Death\'s Brink Armor +2', fields: { Property: 'While you\'re dying, you don\'t die until you fail four death saving throws.' }, enhancement: 2, level: 8, slot: 'Armor', category: 'item', hasBuilderRules: false },
      { level: 8, abilities: AB, weaponDieExpr: '1d8' } as never);
    assert.deepEqual(c.property?.traits, ['fourDeathSaves']);
  });
  it('the backgrounds\' benefit, as printed', () => {
    assert.deepEqual(feature('Former Gladiator Benefit', 'It takes four failed death saves to kill you.').traits, ['fourDeathSaves']);
  });
  it('a sentence about death saves that is not this one is not it', () => {
    assert.equal((feature('Winterkin', 'You gain a +2 racial bonus to death saving throws.').traits ?? []).includes('fourDeathSaves' as never), false);
  });
});

describe('0.8.359 — the fourth failed death save, in play', () => {
  it('without it, the third failure kills (the rule as it was)', () => {
    const r = orcFirst();
    assert.equal(deathSavesToDie(r.at('hero')), 3);
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 0 });
    failOne(r); failOne(r);
    const events = failOne(r);
    assert.equal(ev(events, 'DeathSave').failures, 3);
    assert.equal(r.at('hero').status.dead, true);
  });

  it('with it, the third failure does not kill; the fourth does', () => {
    const r = orcFirst(['fourDeathSaves']);
    assert.equal(deathSavesToDie(r.at('hero')), 4);
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 0 });
    failOne(r); failOne(r);
    const third = failOne(r);
    assert.equal(ev(third, 'DeathSave').failures, 3);
    assert.equal(evs(third, 'Died').length, 0, 'three failures: still dying');
    assert.equal(r.at('hero').status.dead, false);
    assert.equal(r.at('hero').status.dying, true);
    const fourth = failOne(r);
    assert.equal(ev(fourth, 'DeathSave').failures, 4);
    assert.equal(ev(fourth, 'Died').reason, 'deathSaves');
    assert.equal(r.at('hero').status.dead, true);
  });

  it('the hero\'s own view says how many it takes, only when it is not three', () => {
    const four = orcFirst(['fourDeathSaves']);
    assert.equal(view(four.state, 'u1').combatants.find(c => c.id === 'hero')!.status.deathSavesToDie, 4);
    const three = orcFirst();
    assert.equal(view(three.state, 'u1').combatants.find(c => c.id === 'hero')!.status.deathSavesToDie, undefined);
  });
});
