/**
 * 0.8.348 (lane D-TRAITS) — a user's revenant (ticket 60bnr3EtOMuPgiw5zlu9): a party of one
 * whose only hero dropped below 0 ended the delve at once. The revenant's Unnatural Vitality keeps it conscious, dazed,
 * while dying — death saves as normal, a failed one drops it unconscious.
 *
 * Card text: production API, 2026-11-03 — /api/entries/a86e9772-d6d2-4ad7-8974-4b2366834474 (racial trait, Revenant).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-traits-1103-revenant.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { encounter, ev, evs, has, monster, pc, runner, type Runner } from './harness.js';

const UNNATURAL_VITALITY = 'When you drop to 0 hit points or fewer and are subjected to the dying condition, you can choose to be dazed, instead of falling unconscious. You make death saving throws as normal, and if you fail one, you fall unconscious instead of being dazed.';

function flagsOf(): string[] {
  const r = compileFeature({ id: 'uv', name: 'Unnatural Vitality', kind: 'racialTrait', text: UNNATURAL_VITALITY } as never, { level: 1, abilities: { str: 0, con: 2, dex: 3, int: 0, wis: 4, cha: 1 } } as never);
  assert.equal(r.verdict, 'automated', JSON.stringify(r.lines));
  return r.features;
}

/** A solo party (autoWipe, as a delve): the orc acts first. */
function solo(heroOver: Parameters<typeof pc>[1] = {}, options: Record<string, unknown> = {}): Runner {
  const r = runner(encounter({
    combatants: [
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 200 }),
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, ...heroOver }),
    ],
    options: { autoWipe: true, ...options },
  }));
  r.start();
  return r;
}
const drop = (r: Runner) => r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 33, type: [] } } });

describe('D-TRAITS — Unnatural Vitality (revenant)', () => {
  it('the trait compiles to the conscious-while-dying flag, both sentences automated', () => {
    assert.deepEqual(flagsOf(), ['consciousWhileDying']);
  });

  it('a plain hero alone: the drop is the wipe (no conscious PC, §3.15) — unchanged', () => {
    const r = solo();
    const events = drop(r);
    assert.equal(r.at('hero').status.dying, true);
    assert.equal(has(r.at('hero'), 'unconscious'), true);
    assert.equal(r.state.phase, 'ended');
    assert.ok(evs(events, 'EncounterEnded').length === 1 || r.state.phase === 'ended');
  });

  it('a revenant alone: dying, dazed, conscious, not prone — and the delve goes on', () => {
    const r = solo({ features: flagsOf() });
    drop(r);
    const hero = r.at('hero');
    assert.equal(hero.hp, -2);
    assert.equal(hero.status.dying, true);
    assert.equal(hero.status.dyingConscious, true);
    assert.equal(has(hero, 'dying'), true);
    assert.equal(has(hero, 'dazed'), true);
    assert.equal(has(hero, 'unconscious'), false);
    assert.equal(has(hero, 'prone'), false);
    assert.notEqual(r.state.phase, 'ended');
  });

  it('it acts on its turn (dazed: one action) and rolls its death save at the end of the turn', () => {
    const r = solo({ features: flagsOf() });
    drop(r);
    r.untilTurn('hero');
    const atk = r.check({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    assert.equal(atk.legal, true, atk.legal ? '' : atk.reasons.join('; '));
    r.d20(15); // the death save: 15 — nothing happens
    const events = r.endTurn();
    assert.equal(ev(events, 'DeathSave').result, 'nothing');
    assert.equal(r.at('hero').status.dyingConscious, true);
    assert.notEqual(r.state.phase, 'ended');
  });

  it('a failed death save drops it unconscious (and prone); alone, that is the wipe', () => {
    const r = solo({ features: flagsOf() });
    drop(r);
    r.untilTurn('hero');
    r.d20(3);
    const events = r.endTurn();
    assert.equal(ev(events, 'DeathSave').result, 'fail');
    const hero = r.at('hero');
    assert.equal(hero.status.dyingConscious, false);
    assert.equal(has(hero, 'unconscious'), true);
    assert.equal(has(hero, 'prone'), true);
    assert.equal(hero.conditions.some(c => c.kind === 'dazed' && c.sourceLabel === 'Unnatural Vitality'), false);
    assert.equal(r.state.phase, 'ended');
  });

  it('healing above 0 ends the dying condition and the daze it brought', () => {
    const r = solo({ features: flagsOf() });
    drop(r);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'heal', surge: true } });
    const hero = r.at('hero');
    assert.ok(hero.hp > 0);
    assert.equal(hero.status.dying, false);
    assert.equal(hero.status.dyingConscious, false);
    assert.equal(has(hero, 'dazed'), false);
  });

  it('a seat that can be asked gets the choice; "Fall unconscious" drops it as an ordinary dying hero', () => {
    const r = solo({ features: flagsOf(), controller: 'player:u1' }, { autoPlayerReactions: false, autoWipe: false });
    drop(r);
    const d = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect');
    assert.ok(d, 'the drop opens the choice');
    assert.equal(d!.forId, 'hero');
    r.do({ type: 'ChooseEffect', actorId: 'hero', decisionId: d!.id, option: '1' });
    const hero = r.at('hero');
    assert.equal(hero.status.dying, true);
    assert.equal(hero.status.dyingConscious, false);
    assert.equal(has(hero, 'unconscious'), true);
    assert.equal(has(hero, 'dazed'), false);
  });

  it('…and "Stay conscious and dazed" keeps it up', () => {
    const r = solo({ features: flagsOf(), controller: 'player:u1' }, { autoPlayerReactions: false, autoWipe: false });
    drop(r);
    const d = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect')!;
    r.do({ type: 'ChooseEffect', actorId: 'hero', decisionId: d.id, option: '0' });
    assert.equal(r.at('hero').status.dyingConscious, true);
    assert.equal(has(r.at('hero'), 'unconscious'), false);
  });
});
