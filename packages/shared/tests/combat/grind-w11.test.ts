/**
 * GRIND wave 11 — `misc.trigger`: the TARGET-CARRIED trigger head (GRIND.md; the ranking in coverage/grind-last.md
 * puts `misc.trigger` third, 1,306 elements / 1,395 notes).
 *
 * How the cluster was found: `w9-notes.mjs "^(if|when|whenever|each time|every time|the first time|the next time)
 * (the target|it|that creature|that enemy|each target)\b"` — 592 notes, 334 of them solo, 561 elements. One shape:
 * a rider the card hangs on something the POWER'S TARGET does after the power resolves.
 *
 * Nothing new is asked of the engine. S6 already grants exactly this trigger for one event — "If the target moves
 * on its next turn, …" compiles to a `grantTrigger` with `when:'moved'`, `who:'enemy'`, `filter.onlySubject:'target'`
 * — and the engine fires the other five with the same subject scope: `filterOk` (engine/triggers.ts) gates every
 * `when` on `filter.subjectId`, which the `grantTrigger` handler fills from the target, and `matches()` scopes
 * `takesDamage` / `startOfTurn` / `endOfTurn` / `drops` / `bloodied` / `saveFailed` by `who:'enemy'` the same way it
 * scopes `moved`.
 *
 * What the grammar lacked was the sentence. `triggerSentence` demanded a clock BEFORE the head and then read only
 * `moves|shifts`, so every other spelling stopped there — and the clause grammar then applied the BODY
 * UNCONDITIONALLY with only the head reported. That is a false claim, and it is the thing these rows exist to
 * fence: before this wave
 *
 *   Fortune Spurned Smite  "The next time the target takes damage before the start of your next turn, it moves up
 *                           to its speed away from you"   -> the target moved away THE INSTANT THE POWER HIT
 *   Telekinetic Anchor     "Each target takes 5 force damage the first time it moves on its next turn"
 *                                                         -> the 5 force damage landed at once
 *   Thread the Needle      "If the target starts its next turn adjacent to you, you can make a melee basic attack"
 *                                                         -> the free attack was offered with no trigger at all
 *
 * with the head alone in `notAutomated`. Each is now the rider it says it is.
 *
 * What is deliberately NOT read (the last two rows): "takes damage FROM AN ATTACK" and "takes THIS ONGOING damage"
 * name a SOURCE the `takesDamage` filter cannot express — engine/effects.ts fires that one event on every damage
 * intake — so reading them would set the rider off on the wrong damage. They stay reported. See GRIND-LOG "Needs
 * the engine".
 *
 * Probed on the compendium mirror with `sc2-probe.mjs`: Fortune Spurned Smite, Telekinetic Anchor, Glyph of
 * Imprisonment, Thread the Needle, Ruler of Life and Death.
 *
 * Eleven rules, one row each, then two fences.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseEffectText, type EffectTextCtx } from '../../src/combat/effectText.js';

const HIT: EffectTextCtx = { who: 'hit', sourceLabel: 'Power', keywords: [] };
const parse = (text: string, ctx: EffectTextCtx = HIT) => parseEffectText(text, ctx);

/** The one shape every row asserts: a trigger granted to the actor, scoped to the power's own target. */
function grant(r: ReturnType<typeof parseEffectText>) {
  assert.equal(r.notAutomated.length, 0, r.notAutomated.join(' | '));
  const g = r.effects.find((e) => e.kind === 'grantTrigger');
  assert.ok(g && g.kind === 'grantTrigger', JSON.stringify(r.effects));
  // 0.8.330 (lane pn-wrong-auto-2, Bond of Protection): a takes-damage head answers the power's target whatever its side
  // (`onlySubject` binds it); an ally target had never matched `enemy`.
  assert.equal(g.trigger.who, g.trigger.when === 'takesDamage' ? 'any' : 'enemy');
  assert.equal(g.trigger.filter?.onlySubject, 'target');
  return g;
}

describe('GRIND w11 — the target-carried trigger head', () => {
  it('rule 1: "takes damage" is takesDamage, and the head\'s own clock is the grant\'s (Fortune Spurned Smite)', () => {
    const r = parse('The next time the target takes damage before the start of your next turn, it moves up to its speed away from you.');
    const g = grant(r);
    assert.equal(g.trigger.when, 'takesDamage');
    assert.equal(g.duration, 'sont');
    assert.deepEqual(g.trigger.then.effects, [{ kind: 'move', squares: 'speed', destination: 'awayFromEnemies', who: 'target' }]);
  });

  it('rule 2: the damage TYPE in the head becomes the trigger filter, not a note', () => {
    const r = parse('The next time the target takes fire damage before the end of your next turn, it is dazed until the end of your next turn.');
    const g = grant(r);
    assert.equal(g.trigger.when, 'takesDamage');
    assert.deepEqual(g.trigger.filter?.damageType, ['fire']);
    assert.deepEqual(g.trigger.then.effects, [{ kind: 'condition', condition: 'dazed', duration: 'eont', who: 'target' }]);
  });

  it('rule 3: "starts its turn" is startOfTurn', () => {
    const r = parse('The next time the target starts its turn before the end of your next turn, it takes 5 damage.');
    const g = grant(r);
    assert.equal(g.trigger.when, 'startOfTurn');
    assert.equal(g.duration, 'eont');
    assert.equal(g.trigger.then.effects[0]?.kind, 'damage');
  });

  it('rule 4: "ends its turn" is endOfTurn', () => {
    const r = parse('Whenever the target ends its turn, it takes 5 fire damage.');
    const g = grant(r);
    assert.equal(g.trigger.when, 'endOfTurn');
    assert.equal(g.trigger.filter?.oncePerEncounter, undefined);
  });

  it('rule 5: "adjacent to you" on a turn boundary is the trigger\'s adjacency filter (Thread the Needle)', () => {
    const r = parse('If the target starts its next turn adjacent to you, it takes 5 damage.');
    const g = grant(r);
    assert.equal(g.trigger.when, 'startOfTurn');
    assert.equal(g.trigger.filter?.adjacent, true);
  });

  it('rule 6: "fails a saving throw against this effect" is saveFailed, scoped to my effect (Ruler of Life and Death)', () => {
    const r = parse('Each time the target fails a saving throw against this effect, it takes 5 damage.');
    const g = grant(r);
    assert.equal(g.trigger.when, 'saveFailed');
    assert.equal(g.trigger.filter?.causedByMe, true);
  });

  it('rule 7: a bare saving throw is saveFailed with no source filter to claim', () => {
    const r = parse('Whenever the target fails a saving throw, it takes 5 psychic damage.');
    const g = grant(r);
    assert.equal(g.trigger.when, 'saveFailed');
    assert.equal(g.trigger.filter?.causedByMe, undefined);
  });

  it('rule 8: "drops to 0 hit points" is drops (Death Shield)', () => {
    const r = parse('The first time the target drops to 0 hit points before the end of your next turn, you gain 5 temporary hit points.');
    const g = grant(r);
    assert.equal(g.trigger.when, 'drops');
    assert.deepEqual(g.trigger.then.effects, [{ kind: 'heal', tempHp: 5, who: 'self' }]);
  });

  it('rule 9: "becomes bloodied" is bloodied', () => {
    const r = parse('When the target becomes bloodied, it is dazed until the end of your next turn.');
    const g = grant(r);
    assert.equal(g.trigger.when, 'bloodied');
  });

  it('rule 10: "the first time" / "the next time" is oncePerEncounter; "whenever" is not', () => {
    const once = grant(parse('The first time the target drops to 0 hit points before the end of your next turn, you gain 5 temporary hit points.'));
    assert.equal(once.trigger.filter?.oncePerEncounter, true);
    const every = grant(parse('Whenever the target becomes bloodied, it takes 5 damage.'));
    assert.equal(every.trigger.filter?.oncePerEncounter, undefined);
  });

  it('rule 11: the TRAILING word order reaches the same trigger (Telekinetic Anchor)', () => {
    const r = parse('Each target takes 5 force damage the first time it moves on its next turn.');
    const g = grant(r);
    assert.equal(g.trigger.when, 'moved');
    assert.equal(g.trigger.filter?.oncePerEncounter, true);
    assert.equal(g.trigger.then.effects[0]?.kind, 'damage');
  });

  it('rule 12: the S6 move head reads the TARGET\'s own clock too (Glyph of Imprisonment)', () => {
    const r = parse('If the target moves before the end of its next turn, it takes 5 damage.');
    const g = grant(r);
    assert.equal(g.trigger.when, 'moved');
    assert.equal(g.duration, 'eotnt');
  });

  // The fences: a source the `takesDamage` filter cannot express must NOT become a rider on every damage intake.
  it('fence 1: "takes damage FROM AN ATTACK" still fails loud, never a takesDamage trigger', () => {
    const r = parse('The next time the target takes damage from an attack before the start of your next turn, it takes 1d6 extra thunder damage.');
    assert.ok(r.notAutomated.length > 0, 'must stay reported');
    assert.ok(!r.effects.some((e) => e.kind === 'grantTrigger'), JSON.stringify(r.effects));
  });

  it('fence 2: "takes the ongoing poison damage" still fails loud', () => {
    const r = parse('The first time the target takes the ongoing poison damage, the target is slowed until the start of its next turn.');
    assert.ok(r.notAutomated.length > 0, 'must stay reported');
    assert.ok(!r.effects.some((e) => e.kind === 'grantTrigger'), JSON.stringify(r.effects));
  });
});
