/**
 * 0.8.314 — report #4: "encounter 2, round 3, I can't figure out what happened to Vultryx's standard
 * action, I think it got lost somehow."
 *
 * It was not lost: RC p.236 lets a minor action be paid for with a move or a standard when the smaller
 * budgets are gone, and `canPayAction` does exactly that. Vultryx moved, opened Cloud of Darkness (minor)
 * and then dropped beast form with Wild Shape (minor) — the second minor came out of the standard, and the
 * attack never happened. Nothing said so: `ActionSpent` is dropped as noise by `describeEvent`.
 *
 * The downgrade is still legal. It now writes a line, so the turn can be read back.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, evs, monster, pc, power, runner } from './harness.js';

const minorSelf = (id: string, name: string) => power({
  id, name, kind: 'utility', action: 'minor', usage: { kind: 'atWill' },
  targets: { count: 'one', filter: 'self' }, effect: [],
});

describe('a minor paid out of the standard says so (0.8.314)', () => {
  it('writes a line when the standard pays for a minor-action power', () => {
    // GIVEN — a hero with two minor-action cards and a basic attack
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10, powers: [minorSelf('cloud', 'Cloud of Darkness'), minorSelf('wild', 'Wild Shape')] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN — the move goes first, then two minors in one turn
    r.do({ type: 'Move', actorId: 'hero', path: [{ x: 3, y: 2, elev: 0 }], mode: 'walk' });
    const first = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'cloud', targetIds: ['hero'] });
    assert.equal(r.at('hero').actions.minor, 0);
    assert.equal(r.at('hero').actions.standard, 1);
    assert.equal(evs(first, 'Note').filter(n => /pays for/.test(n.text)).length, 0, 'the first minor pays with the minor');
    const second = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'wild', targetIds: ['hero'] });
    // THEN — the standard paid for it, and the log says which action went where
    assert.equal(r.at('hero').actions.standard, 0);
    const note = evs(second, 'Note').find(n => /pays for Wild Shape/.test(n.text));
    assert.ok(note, evs(second, 'Note').map(n => n.text).join(' | '));
    assert.match(note!.text, /minor action.*standard action/);
  });

  it('the ordinary case stays quiet', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10, powers: [minorSelf('cloud', 'Cloud of Darkness')] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'cloud', targetIds: ['hero'] });
    assert.equal(evs(events, 'Note').filter(n => /pays for/.test(n.text)).length, 0);
    assert.equal(r.at('hero').actions.standard, 1);
  });
});
