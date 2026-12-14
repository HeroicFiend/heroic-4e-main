/**
 * GRIND wave 13 — `condition.invisibleHidden`: COVER, CONCEALMENT and the INSUBSTANTIAL QUALITY, the four spellings
 * the readers for them did not take (GRIND.md; the ranking in coverage/grind-last.md puts `condition.invisibleHidden`
 * fifteenth, 331 elements / 378 notes, and it was Wave 12's named next target).
 *
 * How the cluster was found: `w12-fam.mjs "condition.invisibleHidden"` — 371 notes, 113 of them solo, 318 elements.
 * The family has NO dominant sentence: its largest group is six notes. What it has instead is a long tail whose top
 * entries are all FRAGMENTS — "or total concealment", "total concealment", "but not total concealment" — the tails of
 * lists that were split away from the sentence that owned them. That is the shape this wave reads.
 *
 * Nothing new is asked of the engine. Every row lands in something that already exists:
 *   · `ModifierApplies` `ignoreCover` / `ignoreConcealment`, `value` 1 = partial, 2 = superior/total (types.ts:342);
 *   · the `concealed` / `totallyConcealed` / `cover` / `superiorCover` / `invisible` ConditionKinds (types.ts:195)
 *     with the `data.vsWho` scope S3 already writes for "you are invisible TO THE TARGET" (types.ts:287);
 *   · `{ kind: 'suppressTrait'; trait; duration; who }` (types.ts:819), which `compileMonster.ts:518` has produced
 *     from "loses insubstantial until …" since Session E and the PC reader never did;
 *   · `DamageSpec.ignoreInsubstantial` (types.ts:612).
 *
 * Two of the ten rules correct a FALSE CLAIM rather than fill a gap, and both are named in their row:
 *   · "You have concealment AGAINST THE TARGET" — `against` was not one of the scope's prepositions, so the scope
 *     fell out of the match and the reader claimed concealment against EVERY creature (rule 7);
 *   · "YOU AND YOUR ALLIES gain partial concealment" — `whoFrom` reads the "you", returns 'self', and the allies were
 *     dropped SILENTLY: the span was covered, nothing was noted, and half the sentence was gone (rule 6).
 *
 * What is deliberately NOT read, and stays a loud note (fence 1 below): "you take no worse than a -2 penalty to
 * attack rolls against targets that have superior cover or total concealment" (Aspect of the Soaring Hawk). That is
 * a CAP on the penalty, not an exemption from it; `ignoreCover` / `ignoreConcealment` can only switch a level off
 * whole, so saying it with them would hand the seat a bigger benefit than the card grants. See GRIND-LOG "Needs the
 * engine".
 *
 * Probed on the compendium mirror with `sc2-probe.mjs`: Focused Sight, Root Sense, Padfoot Advance, Song of Sonic
 * Striking, Discorporate Retaliation, Twilight Menace (plus a text dump of Far Sight, Shattering Strike, Phantom
 * Hook, Aspect of the Soaring Hawk, Sphere of Shadows).
 *
 * Ten rules, one row each, then two fences.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseEffectText, type EffectTextCtx } from '../../src/combat/effectText.js';

const HIT: EffectTextCtx = { who: 'hit', sourceLabel: 'Power', keywords: [] };
const parse = (text: string, ctx: EffectTextCtx = HIT) => parseEffectText(text, ctx);

/** The `ignoreCover` / `ignoreConcealment` levels a sentence claims, in that order; -1 = not claimed at all. */
function ignores(r: ReturnType<typeof parseEffectText>): [number, number] {
  const of = (applies: string) => {
    const e = r.effects.find((x) => x.kind === 'modifier' && x.modifier.applies === applies);
    return e && e.kind === 'modifier' ? e.modifier.value : -1;
  };
  return [of('ignoreCover'), of('ignoreConcealment')];
}

describe('GRIND w13 — cover, concealment and the insubstantial quality', () => {
  it('rule 1: the PLURAL penalty and "because of" as its source word (Focused Sight)', () => {
    // `takes? no` was a verb the reader knew, but the noun after it had to be the singular "penalty" and the source
    // word one of "imposed by | for | from", so the whole sentence was lost.
    const r = parse('You take no penalties to attack rolls because of cover and concealment.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(ignores(r), [1, 1]);
  });

  it('rule 2: "ignore penalties FOR …" reads the same as "ignore the penalty imposed by …" (Root Sense)', () => {
    const r = parse('You ignore penalties for cover and concealment.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(ignores(r), [1, 1]);
  });

  it('rule 3: the OXFORD COMMA keeps the last list member with its sentence (Focused Sight)', () => {
    // Before: the splitter cut at ", or " and the head claimed concealment 1 while "total concealment" became a
    // note of its own. The whole list is one claim.
    const r = parse('You take no penalties to attack rolls because of cover, superior cover, concealment, or total concealment.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(ignores(r), [2, 2]);
  });

  it('rule 4: a BRACKETED exclusion narrows what may be claimed, and ends at the bracket (Root Sense)', () => {
    // "cover (but not superior cover)" is cover 1 — and the ")" closes the exclusion, so the "total concealment"
    // after it is still a grant, not a second thing withheld.
    const r = parse('You ignore penalties for cover (but not superior cover), concealment, and total concealment.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(ignores(r), [1, 2]);
  });

  it('rule 5: a TRAILING exclusion belongs to the match, and may name a list (Far Sight)', () => {
    // "including superior cover but not total concealment" (Song of Sonic Striking) raises the cover and caps the
    // concealment in one phrase; "but not superior cover or total concealment" (Far Sight) caps both.
    const a = parse('Your attacks with a bow ignore cover and concealment, including superior cover but not total concealment.');
    assert.deepEqual(a.notAutomated, []);
    assert.deepEqual(ignores(a), [2, 1]);
    const b = parse('Your ranged weapon attack rolls ignore cover and concealment, but not superior cover or total concealment.');
    assert.deepEqual(b.notAutomated, []);
    assert.deepEqual(ignores(b), [1, 1]);
  });

  it('rule 6: "YOU AND YOUR ALLIES" is two subjects, not one (Shadowy Figurine, Sphere of Shadows)', () => {
    // A silent loss before this row: the span was covered, nothing was noted, and the allies got nothing.
    const r = parse('You and your allies gain partial concealment until the end of your next turn.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(r.effects, [
      { kind: 'condition', condition: 'concealed', duration: 'eont', who: 'self' },
      // 0.8.365: "your allies" is every ally ('eachAlly'), not one ally picked ('ally'); lane R2's "you and your allies"
      // reader and this row now agree on it and lay it once.
      { kind: 'condition', condition: 'concealed', duration: 'eont', who: 'eachAlly' },
    ]);
  });

  it('rule 7: "AGAINST the target" is the scope, not residue — a false claim before (Lurker\'s Cloak)', () => {
    const r = parse('You have concealment against the target until the end of your next turn.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(r.effects, [
      { kind: 'condition', condition: 'concealed', duration: 'eont', data: { vsWho: 'target' }, who: 'self' },
    ]);
  });

  it('rule 8: the condition said from the OTHER side — "treats you as having …" (Twilight Menace)', () => {
    const a = parse('The target treats you as having concealment (save ends).');
    assert.deepEqual(a.notAutomated, []);
    assert.deepEqual(a.effects, [
      { kind: 'condition', condition: 'concealed', duration: 'saveEnds', data: { vsWho: 'target' }, who: 'self' },
    ]);
    // A whole side is what an unscoped condition already means, so no scope is written rather than a wrong one.
    const b = parse('Each enemy treats you as having total concealment until the end of your next turn.');
    assert.deepEqual(b.notAutomated, []);
    assert.deepEqual(b.effects, [
      { kind: 'condition', condition: 'totallyConcealed', duration: 'eont', who: 'self' },
    ]);
  });

  it('rule 9: "until the end of the triggering attacker\'s turn" is THIS turn (Discorporate Retaliation)', () => {
    // No "next": an interrupt or a reaction runs inside the turn that triggered it. The generic "end of …"
    // fall-through would have called it the actor's next turn and handed the seat an extra round of the effect.
    const r = parse('You are insubstantial until the end of the triggering attacker\u2019s turn.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(r.effects, [
      { kind: 'condition', condition: 'insubstantial', duration: 'thisTurn', who: 'self' },
    ]);
  });

  it('rule 10: "loses the insubstantial quality" is the suppressTrait the monster reader already makes (Phantom Hook)', () => {
    const r = parse('If the target is insubstantial, it loses the insubstantial quality until the end of your next turn.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(r.effects, [{
      kind: 'when',
      predicate: { kind: 'target.has', condition: 'insubstantial' },
      then: [{ kind: 'suppressTrait', trait: 'insubstantial', duration: 'eont', who: 'target' }],
    }]);
  });

  it('rule 10b: no clock = fail closed, exactly as compileMonster does', () => {
    const r = parse('The target loses the insubstantial quality.');
    assert.deepEqual(r.effects, []);
    assert.equal(r.notAutomated.length, 1);
  });

  it('rule 11: the damage qualifier said as its OWN sentence stops being a note (Shattering Strike)', () => {
    // The flag was already going on the damage; only the SPAN was short, so "This damage" and "quality" were left
    // in the residue and a sentence that HAD been read was reported as unread.
    const r = parse('3[W] + Strength modifier force damage. This damage ignores the insubstantial quality.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(r.effects, [{
      kind: 'damage',
      damage: { weaponDice: 3, ability: 'str', type: ['force'], auto: true, ignoreInsubstantial: true },
    }]);
  });

  it('rule 12: a bare duration clause retimes every effect of the clause before it, not just the last (Focused Sight)', () => {
    // "This benefit lasts until …" names ONE benefit, and this sentence gives it as two modifiers. Retiming only
    // the last left the other on its default clock — a silent short-change the moment rule 1 made both exist.
    const r = parse('You take no penalties to attack rolls because of cover, superior cover, concealment, or total concealment. This benefit lasts until the end of your next turn.');
    assert.deepEqual(ignores(r), [2, 2]);
    for (const e of r.effects) assert.equal('duration' in e ? e.duration : null, 'eont', JSON.stringify(e));
  });

  // ── The fences ─────────────────────────────────────────────────────────────

  it('fence 1: a CAP on the penalty is not an exemption from it, and stays a loud note (Aspect of the Soaring Hawk)', () => {
    const r = parse('You take no worse than a -2 penalty to attack rolls against targets that have superior cover or total concealment.');
    assert.deepEqual(ignores(r), [-1, -1]);
    assert.equal(r.notAutomated.length, 1);
  });

  it('fence 2: the DENIAL reader still owns "no benefit from concealment", which is the other direction', () => {
    // The exclusion walk must not turn "gains no benefit from cover or concealment" into an ignore for the subject.
    const r = parse('The target gains no benefit from concealment or invisibility until the end of your next turn.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(ignores(r), [-1, -1]);
    assert.deepEqual(r.effects, [
      { kind: 'condition', condition: 'concealmentDenied', duration: 'eont', who: 'target' },
    ]);
  });
});
