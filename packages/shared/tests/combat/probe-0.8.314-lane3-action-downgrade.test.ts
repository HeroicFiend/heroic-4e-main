/**
 * 0.8.314, lane 3 — adversarial probes against the action-downgrade claims for release 0.8.314.
 *
 * fix-0.8.314-action-downgrade.test.ts pins: move + minor + minor -> the second minor is paid by the
 * standard, with a note; the ordinary (single-minor) case stays quiet.
 *
 * This file checks: (1) what actually happens with a genuinely EMPTY budget (move, minor AND standard
 * all spent) — a true refusal, "not silently spent"; (2) the LITERAL "standard + minor + minor" order
 * named in the brief, to see whether it is really refused as claimed or whether the move budget quietly
 * absorbs the second minor instead (both are plausible readings of RC p.236's downgrade chain — this
 * is the adversarial check); (3) a "movement technique" (minor) used AFTER an "attack technique"
 * (standard) with the minor budget untouched — ordinary case, must stay quiet.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, evs, mba, monster, pc, power, runner } from './harness.js';

const minorSelf = (id: string, name: string) => power({
  id, name, kind: 'utility', action: 'minor', usage: { kind: 'atWill' },
  targets: { count: 'one', filter: 'self' }, effect: [],
});

describe('action downgrade — a genuinely empty budget is refused, not silently spent (0.8.314 lane 3)', () => {
  it('move + minor + minor + minor: the THIRD minor (nothing left at all) is refused outright', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10, powers: [minorSelf('m1', 'Minor One'), minorSelf('m2', 'Minor Two'), minorSelf('m3', 'Minor Three')] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'Move', actorId: 'hero', path: [{ x: 3, y: 2, elev: 0 }], mode: 'walk' });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'm1', targetIds: ['hero'] }); // pays minor
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'm2', targetIds: ['hero'] }); // pays standard (downgrade)
    assert.equal(r.at('hero').actions.standard, 0);
    assert.equal(r.at('hero').actions.minor, 0);
    assert.equal(r.at('hero').actions.move, 0);
    // WHEN — a third minor with genuinely nothing left
    const leg = r.check({ type: 'UsePower', actorId: 'hero', powerId: 'm3', targetIds: ['hero'] });
    // THEN — refused, not silently paid from nowhere
    assert.equal(leg.legal, false, 'a power use with no action of any size left must be refused');
    assert.ok(leg.reasons.some(x => /no minor action left/.test(x)), leg.reasons.join('; '));
  });
});

describe('action downgrade — the literal "standard + minor + minor" order from the brief (0.8.314 lane 3)', () => {
  it('standard (via a standard-cost power) then two minors: what actually happens to the second minor', () => {
    // GIVEN — a hero who has NOT moved, so the move budget is still full when the standard is spent.
    const std = power({
      id: 'pw-std', name: 'Standard Strike', kind: 'attack', action: 'standard', usage: { kind: 'atWill' },
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 20, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d6', flat: 1, type: [] } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 10, powers: [std, minorSelf('m1', 'Minor One'), minorSelf('m2', 'Minor Two')] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-std', targetIds: ['orc'] }); // pays the standard
    assert.equal(r.at('hero').actions.standard, 0);
    assert.equal(r.at('hero').actions.move, 1, 'the move budget was never touched by the standard-cost power');
    const first = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'm1', targetIds: ['hero'] }); // pays minor
    assert.equal(r.at('hero').actions.minor, 0);
    assert.equal(evs(first, 'Note').filter(n => /pays for/.test(n.text)).length, 0, 'the first minor pays with its own minor action, quietly');
    // WHEN — the second minor, with only the move action left (standard already spent on the attack)
    const leg = r.check({ type: 'UsePower', actorId: 'hero', powerId: 'm2', targetIds: ['hero'] });
    // The brief calls this "refused (no action left)". Adversarial finding: the move budget is still
    // available at this point (only standard and one minor have been spent), and `canPayAction`'s chain
    // (minor -> move -> standard) downgrades to MOVE before ever reaching "refused" — so this is legal,
    // paid by the move action, with a note. Recorded here as the actual behaviour, not asserted as a bug:
    // a true refusal needs the move ALSO already spent (covered by the move+minor+minor+minor case above).
    if (leg.legal) {
      const second = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'm2', targetIds: ['hero'] });
      assert.equal(r.at('hero').actions.move, 0, 'paid by the move action');
      const note = evs(second, 'Note').find(n => /pays for Minor Two/.test(n.text));
      assert.ok(note, `expected a downgrade note; saw: ${evs(second, 'Note').map(n => n.text).join(' | ')}`);
      assert.match(note!.text, /minor action.*move action/);
    } else {
      assert.ok(leg.reasons.some(x => /no (minor|move) action left/.test(x)), leg.reasons.join('; '));
    }
  });
});

describe('action downgrade — an ordinary standard-then-minor sequence with the minor budget intact stays quiet (0.8.314 lane 3)', () => {
  it('an "attack technique" (standard) followed by a "movement technique" (minor) pays the minor with the minor, no note', () => {
    const attackTechnique = power({
      id: 'pw-attack-tech', name: 'Attack Technique', kind: 'attack', action: 'standard', usage: { kind: 'atWill' },
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 20, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d6', flat: 1, type: [] } }],
    });
    const movementTechnique = minorSelf('pw-move-tech', 'Movement Technique');
    const r = runner(encounter({ combatants: [
      pc('monk', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 10, powers: [attackTechnique, movementTechnique] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'monk', powerId: 'pw-attack-tech', targetIds: ['orc'] });
    const events = r.do({ type: 'UsePower', actorId: 'monk', powerId: 'pw-move-tech', targetIds: ['monk'] });
    // THEN — paid with the minor action itself; the standard/downgrade note never fires.
    assert.equal(r.at('monk').actions.minor, 0);
    assert.equal(r.at('monk').actions.standard, 0);
    assert.equal(evs(events, 'Note').filter(n => /pays for/.test(n.text)).length, 0,
      evs(events, 'Note').map(n => n.text).join(' | '));
  });
});
