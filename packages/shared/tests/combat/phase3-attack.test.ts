/**
 * Phase 3 correctness pass — combat advantage, cover, concealment and attack penalties (PLAYABLE-NOTES-PLAN)
 *
 * Adversarial checks of the situational terms every attack roll carries — combat advantage (flanking, the target's
 * conditions, the attacker unseen), cover, concealment and the attacker's own penalties — looking for automation that
 * fires WIDER than its printed rule (a +2 the rule does not give, a −2 it does not take) or silently not at all (wrong
 * automation is worse than none). Each case asserts the rule as printed on `AttackResolved.terms`; one the engine
 * still gets wrong stays a `todo` naming the defect. What earlier suites already pin is cited, not re-tested:
 *   - combat advantage is one +2 term; flanking: opposite sides or corners, both adjacent, melee only, a Large target
 *     across its space, a dazed / stunned / unconscious / petrified / blinded ally does not flank, a prone / immobilized
 *     / weakened one does, a dazed attacker does not: gap-conditions-advantage.test.ts, gap-team-flanking.test.ts,
 *     targeting-geometry.test.ts, conditions.test.ts
 *   - a dazed / stunned / helpless / restrained / surprised / unconscious / running / blinded target grants combat
 *     advantage; prone to melee only, +2 defence against a non-adjacent ranged attack; an invisible or hidden attacker
 *     has it: targeting-geometry.test.ts, gap-conditions-advantage.test.ts, conditions.test.ts
 *   - painted cover −2 / superior −5, corner-line cover from a wall, no cover for an adjacent melee target; painted
 *     concealment −2 / total −5, close and area attacks ignore concealment, a blinded attacker −5, an invisible target
 *     −5; long range −2; a hidden enemy cannot be targeted: targeting-geometry.test.ts
 *   - prone / restrained attacker −2, a marked attacker −2 unless the marker is a target: attack-roll.test.ts,
 *     phase3-marks.test.ts; charge +1: gap-movement-charge.test.ts; squeezing moves at half speed: gap-movement-large
 *
 *   node --import tsx --test packages/shared/tests/combat/phase3-attack.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import type { Cell, ConditionKind } from '../../src/combat/types.js';
import {
  arena, encounter, evs, has, key, mba, monster, pc, power, runner,
  type Command, type EncounterEvent, type Runner,
} from './harness.js';

// ── helpers ───────────────────────────────────────────────────────────────

const at = (x: number, y: number) => ({ x, y, elev: 0 });

const shot = power({
  id: 'pw-shot', name: 'Shot', keywords: ['weapon'], area: { kind: 'ranged', range: 10 },
  targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 8, kind: 'ranged', weapon: true },
  hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }],
});
const lunge = power({
  id: 'pw-lunge', name: 'Lunge', keywords: ['weapon'], area: { kind: 'melee', reach: 2 },
  targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 8, kind: 'melee', weapon: true },
  hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }],
});
const fireball = (size: number) => power({
  id: `pw-fireball-${size}`, name: 'Fireball', keywords: ['implement', 'fire'], area: { kind: 'areaBurst', size, within: 10 },
  targets: { count: 'each', filter: 'enemy' }, attack: { vs: 'ref', bonus: 6, kind: 'area', implement: true },
  hit: [{ kind: 'damage', damage: { flat: 1, type: ['fire'] } }],
});
const thunderclap = (size: number) => power({
  id: `pw-thunderclap-${size}`, name: 'Thunderclap', keywords: ['implement', 'thunder'], area: { kind: 'closeBurst', size },
  targets: { count: 'each', filter: 'enemy' }, attack: { vs: 'fort', bonus: 6, kind: 'close', implement: true },
  hit: [{ kind: 'damage', damage: { flat: 1, type: ['thunder'] } }],
});
const sword = mba(8, '1d8+4', { id: 'pw-sword' });
const heroPowers = () => [sword, shot, lunge, fireball(1), fireball(2), thunderclap(1), thunderclap(2)];

/** The hero (acting first) with every test power, the foes and allies given. */
function table(combatants: Parameters<typeof encounter>[0]['combatants'], extra: Parameters<typeof arena>[2] = {}): Runner {
  const r = runner(encounter({ battlefield: arena(14, 12, extra), combatants }));
  r.start();
  return r;
}
const hero = (x: number, y: number, over: Parameters<typeof pc>[1] = {}) =>
  pc('hero', { pos: at(x, y), initiativeBonus: 20, powers: heroPowers(), ...over });
const foe = (id: string, x: number, y: number, over: Parameters<typeof monster>[1] = {}) =>
  monster(id, { pos: at(x, y), initiativeBonus: 0, maxHp: 500, ...over });

const give = (r: Runner, id: string, condition: ConditionKind): EncounterEvent[] =>
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: id, effect: { kind: 'condition', condition, duration: 'encounter' } });

/** One attack by `actorId` with its power `powerId`; the AttackResolved against `targetId`. */
function swing(r: Runner, actorId: string, powerId: string, targetId: string, origin?: Cell) {
  r.d20(10, 10, 10, 10);
  const cmd: Command = origin
    ? { type: 'Attack', actorId, powerId, origin }
    : { type: 'Attack', actorId, powerId, targetIds: [targetId] };
  const res = evs(r.do(cmd), 'AttackResolved').find(x => x.targetId === targetId);
  assert.ok(res, `no AttackResolved against ${targetId}`);
  return res;
}
type Resolved = ReturnType<typeof swing>;
/** The values of the roll's terms whose label matches. */
const termsOf = (res: Resolved, label: RegExp): number[] => res.terms.filter(t => label.test(t.label)).map(t => t.value);
const caTerm = (res: Resolved) => termsOf(res, /^combat advantage/);
const powerOf = (r: Runner, id: string, name: string): string => r.at(id).powers.find(p => p.def.name === name)!.def.id;

// ── Combat advantage: where it reaches (PHB p.279 / RC p.218–219) ─────────────

describe('Combat advantage — the target\'s state and who it is granted to', () => {
  it('a dazed target grants combat advantage to a ranged attack and to an area burst, not to melee alone (only prone is melee-only)', () => {
    // RULE: "grant combat advantage" (dazed, RC p.229) names no attack kind; prone is the one condition that limits it
    // ("to enemies making melee attacks against you", RC p.232 — wording from memory). FINE.
    const mk = () => { const r = table([hero(2, 2), foe('orc', 8, 2)]); give(r, 'orc', 'dazed'); return r; };
    assert.deepEqual(caTerm(swing(mk(), 'hero', 'pw-shot', 'orc')), [2], 'the ranged shot');
    assert.deepEqual(caTerm(swing(mk(), 'hero', 'pw-fireball-1', 'orc', { x: 8, y: 2 })), [2], 'the area burst');
  });

  it('a prone target: an ADJACENT ranged attack gets neither combat advantage nor the +2 defence; an area burst gets neither; a reach-2 swing gets the combat advantage and no +2', () => {
    // RULE: prone "grant[s] combat advantage to enemies making melee attacks against you" and "+2 to all defenses
    // against ranged attacks from nonadjacent enemies" (PHB p.277, wording from memory) — an adjacent shot is not
    // nonadjacent, a burst is not a ranged attack, a reach swing is a melee attack at any distance. FINE.
    const mk = (heroX: number) => {
      const r = table([hero(heroX, 2), foe('orc', 8, 2)]);
      r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'knockProne' } });
      return r;
    };
    const adjacentShot = swing(mk(7), 'hero', 'pw-shot', 'orc');
    assert.equal(adjacentShot.ca, false);
    assert.equal(adjacentShot.defenseTerms.some(t => /prone/.test(t.label)), false, 'no +2 against an adjacent shot');
    const burst = swing(mk(2), 'hero', 'pw-fireball-1', 'orc', { x: 9, y: 2 });
    assert.equal(burst.ca, false);
    assert.equal(burst.defenseTerms.some(t => /prone/.test(t.label)), false, 'no +2 against an area burst');
    // the reach swing from two squares away
    const reach = swing(mk(6), 'hero', 'pw-lunge', 'orc');
    assert.deepEqual(caTerm(reach), [2]);
    assert.equal(reach.defenseTerms.some(t => /prone/.test(t.label)), false, 'a melee swing is not a ranged attack');
  });

  it('"grants combat advantage to you" reaches only the one who laid it; "to you and your allies" reaches the side; unscoped reaches anyone', () => {
    // RULE: the printed recipient is the scope ("grants combat advantage to you until…" — a card's own words); an
    // ally standing at right angles (no flank) is the probe. FINE.
    const expectations: Array<[('attacker' | 'ownerSide' | 'all'), boolean, boolean]> = [
      ['attacker', true, false], ['ownerSide', true, true], ['all', true, true],
    ];
    for (const [to, heroGets, allyGets] of expectations) {
      const r = table([hero(2, 2), pc('ally', { pos: at(3, 3), initiativeBonus: 15 }), foe('orc', 3, 2)]);
      r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'hero', targetId: 'orc', effect: { kind: 'grantCA', duration: 'encounter', who: 'target', to } });
      assert.equal(swing(r, 'hero', 'pw-sword', 'orc').ca, heroGets, `${to}: the hero`);
      r.untilTurn('ally');
      assert.equal(swing(r, 'ally', powerOf(r, 'ally', 'Melee Basic Attack'), 'orc').ca, allyGets, `${to}: the ally`);
    }
  });

  it('a reach-2 swing from two squares away does not flank with an ally adjacent on the far side; a RESTRAINED ally still flanks', () => {
    // RULE: "you and an ally must be adjacent to the enemy" (RC p.221 as gap-team-flanking quotes it); restrained
    // forbids moving, not attacking, and names no "can't flank" (PHB p.277, wording from memory). FINE.
    const r = table([hero(2, 2), pc('ally', { pos: at(5, 2), initiativeBonus: 15 }), foe('orc', 4, 2)]);
    const reach = swing(r, 'hero', 'pw-lunge', 'orc');
    assert.equal(reach.ca, false, reach.terms.map(t => t.label).join(', '));
    const r2 = table([hero(3, 2), pc('ally', { pos: at(5, 2), initiativeBonus: 15 }), foe('orc', 4, 2)]);
    give(r2, 'ally', 'restrained');
    assert.deepEqual(caTerm(swing(r2, 'hero', 'pw-sword', 'orc')), [2]);
  });
});

// ── Combat advantage needs a target the attacker can see ────────────────────

describe('You must be able to see a target to gain combat advantage against it (PHB p.279, "Must See Target")', () => {
  it('a blinded attacker gains no combat advantage from a dazed target — melee or close burst', () => {
    // RULE: "You must be able to see a target to gain combat advantage against it" (PHB p.279 / RC p.218, wording
    // from memory), and blinded is "you can't see any target" (PHB p.277). Before the fix the daze gave the blind
    // swordsman +2 (and every combat-advantage rider — Sneak Attack — with it).
    const mk = () => { const r = table([hero(2, 2), foe('orc', 3, 2)]); give(r, 'orc', 'dazed'); give(r, 'hero', 'blinded'); return r; };
    const melee = swing(mk(), 'hero', 'pw-sword', 'orc');
    assert.equal(melee.ca, false, melee.terms.map(t => t.label).join(', '));
    assert.deepEqual(caTerm(melee), []);
    assert.deepEqual(termsOf(melee, /total concealment/), [-5], 'the −5 stays');
    const burst = swing(mk(), 'hero', 'pw-thunderclap-1', 'orc');
    assert.equal(burst.ca, false, burst.terms.map(t => t.label).join(', '));
  });

  it('flanking an INVISIBLE enemy gives no combat advantage, nor does its daze; "gains no benefit from invisibility" gives it back', () => {
    // RULE: as above — an invisible creature has total concealment and cannot be seen (PHB p.281). The engine's own
    // concealmentDenied ("the target gains no benefit from concealment or invisibility") makes it seen again.
    const mk = () => {
      const r = table([hero(2, 2), pc('ally', { pos: at(4, 2), initiativeBonus: 15 }), foe('orc', 3, 2)]);
      give(r, 'orc', 'invisible');
      give(r, 'orc', 'dazed');
      return r;
    };
    const unseen = swing(mk(), 'hero', 'pw-sword', 'orc');
    assert.equal(unseen.ca, false, unseen.terms.map(t => t.label).join(', '));
    assert.deepEqual(termsOf(unseen, /total concealment/), [-5], 'the −5 stays');
    const r = mk();
    give(r, 'orc', 'concealmentDenied');
    const seen = swing(r, 'hero', 'pw-sword', 'orc');
    assert.deepEqual(caTerm(seen), [2]);
    assert.deepEqual(termsOf(seen, /concealment/), []);
  });

  it('a dazed target in a totally obscured square gives a ranged attack no combat advantage; in a lightly obscured one it still does', () => {
    // RULE: total concealment is "you can't see the target" (PHB p.281); partial concealment is a target you see
    // badly, and keeps the advantage.
    const mk = () => {
      const r = table([hero(2, 2), foe('orc', 8, 2), foe('gob', 8, 5)], { totalConcealment: [key(8, 2)], concealment: [key(8, 5)] });
      give(r, 'orc', 'dazed');
      give(r, 'gob', 'dazed');
      return r;
    };
    const dark = swing(mk(), 'hero', 'pw-shot', 'orc');
    assert.equal(dark.ca, false, dark.terms.map(t => t.label).join(', '));
    assert.deepEqual(termsOf(dark, /total concealment/), [-5], 'the −5 stays');
    const dim = swing(mk(), 'hero', 'pw-shot', 'gob');
    assert.deepEqual(caTerm(dim), [2]);
    assert.deepEqual(termsOf(dim, /^concealment/), [-2]);
  });

  it('control: an invisible attacker still has combat advantage against a target that cannot see it', () => {
    // RULE: "You gain combat advantage against any enemy that can't see you" (PHB p.281, invisible). FINE.
    const r = table([hero(2, 2), foe('orc', 3, 2)]);
    give(r, 'hero', 'invisible');
    assert.deepEqual(caTerm(swing(r, 'hero', 'pw-sword', 'orc')), [2]);
  });

  it('an invisible attacker gets no combat advantage against a creature with truesight', () => {
    // RULE: an invisible creature has combat advantage against an enemy "that can't see you" (PHB p.281); truesight
    // sees invisible creatures within its range (MM p.281 glossary, wording from memory).
    // 0.8.325: a monster's senses ride its passives (compileMonster reads the Senses line, "truesight 6", into
    // `traits` and `senseRanges`) — the setup's top-level `traits` is a PC field a monster never reads.
    const r = table([hero(2, 2), foe('orc', 3, 2, { passives: { traits: ['truesight'] } })]);
    give(r, 'hero', 'invisible');
    assert.equal(swing(r, 'hero', 'pw-sword', 'orc').ca, false);
    // …within its RANGE: truesight 2 does not reach an archer 5 squares away, who is still unseen
    const far = table([hero(2, 2), foe('orc', 7, 2, { passives: { traits: ['truesight'], senseRanges: { truesight: 2 } } })]);
    give(far, 'hero', 'invisible');
    assert.equal(swing(far, 'hero', 'pw-shot', 'orc').ca, true, 'out of truesight range the hero is unseen');
    const near = table([hero(2, 2), foe('orc', 4, 2, { passives: { traits: ['truesight'], senseRanges: { truesight: 2 } } })]);
    give(near, 'hero', 'invisible');
    assert.equal(swing(near, 'hero', 'pw-shot', 'orc').ca, false, 'within it the hero is seen');
  });

  it('0.8.325: the Senses line compiles to the traits and their ranges', async () => {
    const { compileMonster } = await import('../../src/combat/compileMonster.js');
    const { createDefaultMonster } = await import('../../src/monsterTypes.js');
    const m = { ...createDefaultMonster('test'), name: 'Eye Tyrant', level: 5, powers: [], traits: [], senses: ['darkvision', 'truesight 6', 'blindsight'], senseRanges: { blindsight: 10 } };
    const c = compileMonster(m as never);
    assert.ok(c.passives.traits.includes('truesight') && c.passives.traits.includes('blindsight'));
    assert.deepEqual(c.passives.senseRanges, { truesight: 6, blindsight: 10 });
  });
});

// ── Cover (PHB p.280 / RC p.219) ─────────────────────────────────────────

describe('Cover', () => {
  it('a reach-2 swing past a pillar: the target has cover, as against a ranged attack', () => {
    // RULE: a reach attack on a non-adjacent target is judged for cover like a ranged one (PHB p.280, "Reach" —
    // wording from memory). Layout: the pillar (5,5) blocks two of the four corner lines from (4,4) to (6,5). FINE.
    const r = table([hero(4, 4), foe('orc', 6, 5)], { blocked: [key(5, 5)] });
    assert.deepEqual(termsOf(swing(r, 'hero', 'pw-lunge', 'orc'), /cover/), [-2]);
  });

  it('cover and concealment both count: −2 and −2; superior cover and total concealment −5 and −5', () => {
    // RULE: separate rows of the attack-modifier table (PHB p.279) — a target behind a low wall in fog pays both. FINE.
    const mk = () => table([hero(2, 2), foe('orc', 8, 2), foe('gob', 8, 6)], {
      cover: [key(8, 2)], concealment: [key(8, 2)], superiorCover: [key(8, 6)], totalConcealment: [key(8, 6)],
    });
    const light = swing(mk(), 'hero', 'pw-shot', 'orc');
    assert.deepEqual([termsOf(light, /^cover/), termsOf(light, /^concealment/)], [[-2], [-2]]);
    const heavy = swing(mk(), 'hero', 'pw-shot', 'gob');
    assert.deepEqual([termsOf(heavy, /^superior cover/), termsOf(heavy, /^total concealment/)], [[-5], [-5]]);
  });

  it('an area burst\'s cover is traced from its ORIGIN square, not from the caster', () => {
    // RULE: "With an area attack, a target has cover if there's an obstruction between the origin square and the
    // target, not between you and the target" (PHB p.280, wording from memory). Before the fix the engine traced
    // cover from the caster for every attack: a wall between caster and target cost a burst centred on the target
    // −2 (wider), and a pillar between the burst's centre and the target cost it nothing (silent).
    // (a) the stub wall at x = 5 shelters the orc from the caster's own line (a ranged shot pays −2) …
    const mkA = () => table([hero(2, 8), foe('orc', 9, 2)], { blocked: [key(5, 6), key(5, 7), key(5, 8)] });
    assert.deepEqual(termsOf(swing(mkA(), 'hero', 'pw-shot', 'orc'), /cover/), [-2], 'control: the shot is sheltered');
    // … but a burst centred ON the orc has nothing between its origin and the orc
    assert.deepEqual(termsOf(swing(mkA(), 'hero', 'pw-fireball-1', 'orc', { x: 9, y: 2 }), /cover/), [], 'the burst is not');
    // (b) the caster sees the orc clean along row 2; the burst's centre (7,4) sees it past the pillar (8,3)
    const mkB = () => table([hero(2, 2), foe('orc', 8, 2)], { blocked: [key(8, 3)] });
    assert.deepEqual(termsOf(swing(mkB(), 'hero', 'pw-shot', 'orc'), /cover/), [], 'control: the shot is clean');
    assert.deepEqual(termsOf(swing(mkB(), 'hero', 'pw-fireball-2', 'orc', { x: 7, y: 4 }), /cover/), [-2], 'the burst is sheltered');
  });

  it('a close burst\'s cover is traced from the caster\'s own square, its origin', () => {
    // RULE: a close attack's origin square is the user's space (RC p.? "close attacks", wording from memory). FINE.
    const r = table([hero(7, 4), foe('orc', 8, 2)], { blocked: [key(8, 3)] });
    assert.deepEqual(termsOf(swing(r, 'hero', 'pw-thunderclap-2', 'orc'), /cover/), [-2]);
  });

  it('enemies in the way give the target cover against a ranged attack; the attacker\'s allies never do', () => {
    // RULE: "If one or two of those lines are blocked by an obstacle or an enemy, the target has cover … Your allies
    // never give cover to your enemies, but your enemies' allies do" (PHB p.280, wording from memory).
    const r = table([hero(2, 5), foe('gob', 4, 5), foe('orc', 6, 5)]);
    assert.deepEqual(termsOf(swing(r, 'hero', 'pw-shot', 'orc'), /cover/), [-2], 'the goblin shelters the orc');
    const r2 = table([hero(2, 5), pc('ally', { pos: at(4, 5), initiativeBonus: 15 }), foe('orc', 6, 5)]);
    assert.deepEqual(termsOf(swing(r2, 'hero', 'pw-shot', 'orc'), /cover/), [], 'the ally does not');
  });

  it('NOTED-RULING: a painted cover square shelters its occupant from an ADJACENT ranged attack and from a burst centred on it', () => {
    // ENGINE-SEMANTICS (Cover): "the target is in a painted cover cell → −2 … Adjacent creatures never get cover from
    // each other in melee" — the painted square is an obstacle with no direction, so only adjacent MELEE is exempt.
    // RAW traces lines, and neither the adjacent archer's nor the burst's (from inside the orc's square) crosses one.
    const mk = () => table([hero(7, 2), foe('orc', 8, 2)], { cover: [key(8, 2)] });
    assert.deepEqual(termsOf(swing(mk(), 'hero', 'pw-shot', 'orc'), /cover/), [-2], 'the adjacent shot');
    assert.deepEqual(termsOf(swing(mk(), 'hero', 'pw-fireball-1', 'orc', { x: 8, y: 2 }), /cover/), [-2], 'the burst on it');
    assert.deepEqual(termsOf(swing(mk(), 'hero', 'pw-sword', 'orc'), /cover/), [], 'the sword: exempt');
  });
});

// ── Concealment (PHB p.281 / RC p.220) ───────────────────────────────────────

describe('Concealment', () => {
  it('partial concealment costs an adjacent MELEE swing −2 too (melee and ranged attacks)', () => {
    // RULE: "Target has concealment (melee and ranged only) −2" (PHB p.279, wording from memory). FINE.
    const r = table([hero(2, 2), foe('orc', 3, 2)], { concealment: [key(3, 2)] });
    assert.deepEqual(termsOf(swing(r, 'hero', 'pw-sword', 'orc'), /concealment/), [-2]);
  });

  it('an invisible target costs a close burst nothing, and so does a blinded caster\'s blindness', () => {
    // RULE: total concealment is "(melee and ranged only) −5" (PHB p.279); a blinded creature's targets have total
    // concealment (PHB p.277) — so its close and area attacks take no −5. FINE.
    const r = table([hero(2, 2), foe('orc', 3, 2)]);
    give(r, 'orc', 'invisible');
    assert.deepEqual(swing(r, 'hero', 'pw-thunderclap-1', 'orc').terms.filter(t => t.value < 0).map(t => t.label), []);
    const r2 = table([hero(2, 2), foe('orc', 3, 2)]);
    give(r2, 'hero', 'blinded');
    assert.deepEqual(swing(r2, 'hero', 'pw-thunderclap-1', 'orc').terms.filter(t => t.value < 0).map(t => t.label), []);
  });
});

// ── The attacker's own penalties ───────────────────────────────────────────

describe('The attacker\'s own penalties', () => {
  it('running: −5 on the runner\'s attacks and combat advantage to its enemies, both until the start of its next turn', () => {
    // RULE: Run — "−5 penalty to attack rolls … grant combat advantage … until the start of your next turn" (PHB
    // p.291, wording from memory). FINE.
    const r = table([hero(2, 2), foe('orc', 8, 2)]);
    r.do({ type: 'Move', actorId: 'hero', path: [1, 2, 3, 4, 5].map(i => ({ x: 2 + i, y: 2 })), mode: 'run' });
    assert.deepEqual(termsOf(swing(r, 'hero', 'pw-sword', 'orc'), /^running/), [-5]);
    r.untilTurn('orc');
    const back = swing(r, 'orc', r.at('orc').powers[0].def.id, 'hero');
    assert.deepEqual(caTerm(back), [2], back.terms.map(t => t.label).join(', '));
    r.untilTurn('hero');
    assert.equal(has(r.at('hero'), 'running'), false, 'gone at the start of its turn');
  });

  it('squeezing: −5 on the squeezer\'s attacks, and it grants combat advantage', () => {
    // RULE: "While you're squeezing, you move at half speed, you take a −5 penalty to attack rolls, and you grant
    // combat advantage" (PHB p.292, wording from memory). FINE.
    const r = table([hero(2, 2), foe('orc', 3, 2)]);
    give(r, 'hero', 'squeezing');
    assert.deepEqual(termsOf(swing(r, 'hero', 'pw-sword', 'orc'), /^squeezing/), [-5]);
    const r2 = table([hero(2, 2), foe('orc', 3, 2)]);
    give(r2, 'orc', 'squeezing');
    assert.deepEqual(caTerm(swing(r2, 'hero', 'pw-sword', 'orc')), [2]);
  });

  it('prone and restrained together cost −4 (two penalties stack); dazed and weakened cost the roll nothing', () => {
    // RULE: prone −2 and restrained −2 are different conditions, and penalties from different sources add (RC p.222,
    // wording from memory); dazed limits actions and weakened halves damage — neither touches the roll (PHB p.277). FINE.
    const r = table([hero(2, 2), foe('orc', 3, 2)]);
    give(r, 'hero', 'prone');
    give(r, 'hero', 'restrained');
    const both = swing(r, 'hero', 'pw-sword', 'orc');
    assert.deepEqual([termsOf(both, /^prone$/), termsOf(both, /^restrained$/)], [[-2], [-2]]);
    const r2 = table([hero(2, 2), foe('orc', 3, 2)]);
    give(r2, 'hero', 'dazed');
    give(r2, 'hero', 'weakened');
    assert.deepEqual(swing(r2, 'hero', 'pw-sword', 'orc').terms.filter(t => t.value < 0).map(t => t.label), []);
  });
});
