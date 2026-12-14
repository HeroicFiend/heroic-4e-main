/**
 * 0.8.351 (O-FLIGHT-B) — Flyby Attack "at any point during the move" and who its flight provokes from (prod stat blocks of
 * the Blood Hawk and the Adult Green Dragon in fixtures/, Nov 5):
 *
 *  - the engine splits the card's flight where the user aims its attack (`AttackOptions.flight.attackAt`): fly there,
 *    attack, fly on with what is left (engine/flightB1105.ts `flybySplit`); legality judges the attack from that square;
 *  - the climb or dive inside the flight provokes from every creature that threatens the flier, the card's exemption
 *    aside (flightEffects.ts `takePresetFlight`) — it had provoked from nobody;
 *  - the green dragon's "without provoking an opportunity attack from the target" is read (the target only), and the
 *    Blood Hawk's "doesn't provoke opportunity attacks when moving away from the target" is the target only too (it had
 *    been read as no provocation from anyone);
 *  - the brain picks the square along the flight to attack from (proving/brainFlightB1105.ts).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-flight-b-1105-flyby.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { arena, encounter, evs, pc, runner, type Runner } from './harness.js';
import { nextCommand } from '../../src/proving/brain.js';
import { flybyShape } from '../../src/proving/brainFlight.js';
import { mulberry32 } from '../../src/proving/rng.js';
import { compileMonster, monsterSetupFrom } from '../../src/combat/compileMonster.js';
import { parseCompendiumMonster } from '../../../client/src/utils/compendiumMonster.js';
import type { Command, Effect, MonsterSetup, PcSetup } from '../../src/combat/types.js';

function parsed(slug: string) {
  const html = readFileSync(new URL(`./fixtures/${slug}.html`, import.meta.url), 'utf8');
  return parseCompendiumMonster({ id: slug, name: slug, level: null, fields: {}, description: html })!;
}
function fixtureMonster(slug: string, over: Partial<MonsterSetup>): MonsterSetup {
  return { ...monsterSetupFrom(parsed(slug), { id: 'flier', pos: { x: 5, y: 5, elev: 0 } }), initiativeBonus: 20, ...over } as MonsterSetup;
}
const flybyMove = (m: MonsterSetup): Extract<Effect, { kind: 'move' }> => {
  const def = m.powers.find(p => flybyShape(p))!;
  return def.effect.find(e => e.kind === 'move') as Extract<Effect, { kind: 'move' }>;
};
function duel(slug: string, heroes: PcSetup[], over: Partial<MonsterSetup> = {}): Runner {
  const r = runner(encounter({ battlefield: arena(20, 20), combatants: [fixtureMonster(slug, { maxHp: 400, ...over }), ...heroes] }));
  r.start();
  return r;
}
const hero = (id: string, x: number, y: number, over: Partial<PcSetup> = {}): PcSetup => pc(id, { pos: { x, y, elev: 0 }, initiativeBonus: 1, maxHp: 300, ...over });
const flyby = (r: Runner): string => r.at('flier').powers.find(p => flybyShape(p.def))!.def.id;

describe('O-FLIGHT-B — the flyby\'s no-provoke, read by the monster compiler', () => {
  it('the green dragon\'s "without provoking an opportunity attack from the target" — the target only, nothing noted', () => {
    const dragon = fixtureMonster('adult-green-dragon', {});
    assert.equal(flybyMove(dragon).noProvoke, 'target');
    const misses = compileMonster(parsed('adult-green-dragon')).coverage.misses.filter(m => m.power === 'Flyby Attack');
    assert.deepEqual(misses, []);
  });

  it('the Blood Hawk\'s "doesn\'t provoke opportunity attacks when moving away from the target" — the target only', () => {
    assert.equal(flybyMove(fixtureMonster('blood-hawk', {})).noProvoke, 'target');
  });
});

describe('O-FLIGHT-B — the attack at any point of the flight (engine)', () => {
  it('a Blood Hawk 4 squares off flies 3, claws, and flies on with the 3 left — up out of reach', () => {
    const r = duel('blood-hawk', [hero('hero', 9, 5)]);
    r.d20(15);
    const cmd = { type: 'UsePower', actorId: 'flier', powerId: flyby(r), targetIds: ['hero'], options: { flight: { attackAt: { x: 8, y: 5 }, to: { x: 6, y: 5 }, altitude: 2 } } } as Command;
    assert.equal(r.check(cmd).legal, true, JSON.stringify(r.check(cmd).reasons));
    const events = r.do(cmd);
    const body = (e: unknown): { type?: string; combatantId?: string } => ((e as { body?: unknown }).body ?? e) as { type?: string; combatantId?: string };
    const swing = events.findIndex(e => body(e).type === 'AttackResolved');
    assert.ok(swing >= 0, 'the claw was made');
    const moves = events.map((e, i) => ({ e: body(e), i })).filter(x => x.e.type === 'Moved' && x.e.combatantId === 'flier');
    assert.ok(moves.some(x => x.i < swing) && moves.some(x => x.i > swing), `a leg before the attack and one after: ${JSON.stringify(events.map(e => body(e).type))}`);
    assert.deepEqual({ x: r.at('flier').pos.x, y: r.at('flier').pos.y, alt: r.at('flier').altitude }, { x: 6, y: 5, alt: 2 });
    assert.equal(evs(events, 'OATaken').length, 0, 'the target is exempt');
  });

  it('legality judges the attack from the square aimed: the same use with the attack at the start is refused (out of reach)', () => {
    const r = duel('blood-hawk', [hero('hero', 9, 5)]);
    const base = { type: 'UsePower', actorId: 'flier', powerId: flyby(r), targetIds: ['hero'] };
    assert.equal(r.check(base as Command).legal, false);
    // A split past the card's 6 squares is no split at all.
    assert.equal(r.check({ ...base, options: { flight: { attackAt: { x: 15, y: 5 } } } } as Command).legal, false);
  });

  it('the climb inside the flight provokes from another hero in reach — not from the target', () => {
    const r = duel('blood-hawk', [hero('hero', 6, 5), hero('guard', 4, 5)]);
    r.d20(15, 15, 15, 15);
    const events = r.do({ type: 'UsePower', actorId: 'flier', powerId: flyby(r), targetIds: ['hero'], options: { flight: { to: { x: 5, y: 9 }, altitude: 2 } } } as Command);
    const by = evs(events, 'OAProvoked').map(o => o.byId);
    assert.ok(by.includes('guard'), `the guard's opportunity attack: ${JSON.stringify(by)}`);
    assert.ok(!by.includes('hero'), 'not the target');
  });

  it('the green dragon\'s flight away provokes from the other hero beside it, not from the target', () => {
    const r = duel('adult-green-dragon', [hero('hero', 7, 5), hero('guard', 7, 6)], { pos: { x: 5, y: 5, elev: 0 } });
    r.d20(15, 15, 15, 15);
    const events = r.do({ type: 'UsePower', actorId: 'flier', powerId: flyby(r), targetIds: ['hero'], options: { flight: { to: { x: 5, y: 12 } } } } as Command);
    const by = evs(events, 'OAProvoked').map(o => o.byId);
    assert.ok(!by.includes('hero'), 'the target is exempt');
    assert.ok(by.includes('guard'), `the other hero swings: ${JSON.stringify(by)}`);
  });
});

describe('O-FLIGHT-B — the brain picks where along the flight to attack', () => {
  it('a Blood Hawk with nobody in reach: one flyby — flies to the hero, claws, flies on up and away; its move action kept', () => {
    const r = duel('blood-hawk', [hero('hero', 9, 5)]);
    const s = nextCommand(r.state, 'flier', mulberry32(7));
    assert.equal(s?.command.type, 'UsePower', JSON.stringify(s));
    const cmd = s!.command as Extract<Command, { type: 'UsePower' }>;
    assert.ok(cmd.options?.flight?.attackAt, JSON.stringify(cmd));
    r.d20(15);
    const events = r.do(cmd);
    assert.ok(evs(events, 'AttackResolved').some(a => a.targetId === 'hero'));
    const f = r.at('flier');
    assert.ok((f.altitude ?? 0) >= 2, `up out of reach: ${f.altitude}`);
    assert.ok(Math.max(Math.abs(f.pos.x - 9), Math.abs(f.pos.y - 5)) > 1, 'and away');
    assert.equal(f.actions.move > 0, true, 'the move action is still in hand');
  });
});
