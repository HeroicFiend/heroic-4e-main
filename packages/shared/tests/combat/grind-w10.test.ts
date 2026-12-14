/**
 * GRIND wave 10 — `modifier.permanentScoped`: the DEFENCE MODIFIER the corpus writes as a SECOND CONJUNCT
 * (GRIND.md; the ranking in coverage/grind-last.md).
 *
 * How the cluster was found: `w9-notes.mjs "."` ranks every unautomated note compendium-wide by normalised text,
 * and `w9-notes.mjs "all defenses"` narrows it — 164 elements, 68 of them solo, and the top of that list is one
 * shape said six ways: "and a -2 penalty to all defenses", "The target takes and a -2 penalty to all defenses",
 * "takes a -2 penalty to all defenses", "damage and a +4 power bonus to all defenses", "a +2 power bonus to all
 * defenses", "and a +2 bonus to all defenses".
 *
 * Nothing new is asked of the engine. Every rule lands in the `defenseBonus` the file has made since S6 (and in the
 * `against` / predicate forms S3 and S8a added to it). What the grammar lacked was a sentence shape: the defence
 * reader demanded a VERB of its own — `(gains|takes) a -2 penalty to all defenses` — and the corpus keeps writing
 * the defence as the SECOND half of a conjunction whose verb belongs to the first half:
 *
 *   Ego Whip          the target takes a -2 penalty to attack rolls AND A -2 PENALTY TO ALL DEFENSES
 *   Spirit of Endings the target takes ongoing 5 damage AND A -2 PENALTY TO ALL DEFENSES (save ends both)
 *   Shadow Armor      you gain a +2 power bonus to Stealth checks AND A +2 POWER BONUS TO ALL DEFENSES
 *   Stand Invincible  you … gain resist 5 to all damage AND A +4 POWER BONUS TO ALL DEFENSES
 *
 * So a joiner may stand in for the verb, and then the sign comes from the bonus/penalty word rather than from
 * takes/gains. Only the conjunct is covered, never the head — a first half the grammar could not read still fails
 * loud. And two silent losses are closed: "defenses" is a FILLER word in the residue, so a defence named in a bonus
 * LIST ("a +2 power bonus to saving throws and all defenses") produced no effect and no note either.
 *
 * Probed on the compendium mirror with `sc2-probe.mjs` and `w9-ptext.mjs`: Ego Whip, Path of War, Spirit of Endings
 * Begun, Persuasive Strike, Shadow Armor, Stand Invincible, Warding Flame.
 *
 * Ten rules, one row each, then two fences.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseEffectText, type EffectTextCtx } from '../../src/combat/effectText.js';

const HIT: EffectTextCtx = { who: 'hit', sourceLabel: 'Power', keywords: [] };
const parse = (text: string, ctx: EffectTextCtx = HIT) => parseEffectText(text, ctx);

describe('GRIND w10 — the defence modifier as a second conjunct', () => {
  it('rule 1: after an attack-roll penalty (Ego Whip, Path of War)', () => {
    const r = parse('The target takes a -2 penalty to attack rolls and a -2 penalty to all defenses until the end of your next turn.');
    assert.deepEqual(r.effects, [
      { kind: 'attackPenalty', value: -2, duration: 'eont', who: 'target' },
      { kind: 'defenseBonus', bonusType: 'untyped', value: -2, which: 'all', duration: 'eont', who: 'target' },
    ]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('rule 2: after ongoing damage, under the same save (Spirit of Endings Begun, Falcon\'s Rent, Flames of Torment)', () => {
    const r = parse('The target takes ongoing 5 damage and a -2 penalty to all defenses (save ends both).');
    assert.deepEqual(r.effects, [{kind:'saveGroup',conditions:[],who:'target',effects:[
      { kind: 'ongoing', amount: 5, type: 'untyped', who: 'target' },
      { kind: 'defenseBonus', bonusType: 'untyped', value: -2, which: 'all', duration: 'saveEnds', who: 'target' },
    ]}]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('rule 3: after a skill bonus (Shadow Armor)', () => {
    const r = parse('You gain a +2 power bonus to Stealth checks and a +2 power bonus to all defenses until the end of the encounter.');
    assert.deepEqual(r.effects, [
      { kind: 'defenseBonus', value: 2, which: 'all', duration: 'encounter', who: 'self' },
      { kind: 'modifier', modifier: { source: 'Power', applies: 'skill', type: 'power', value: 2, skill: 'Stealth' }, duration: 'encounter', who: 'self' },
    ]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('rule 4: after a resistance, with the subject the first conjunct had (Stand Invincible, Shield of Stone)', () => {
    const r = parse('Until the end of your next turn, you and each ally within 5 squares of you gain resist 5 to all damage and a +4 power bonus to all defenses.');
    // Coverage batch 4: "you AND each ally within 5 squares of you" includes the user (it had been the allies alone).
    assert.deepEqual(r.effects, [
      { kind: 'resist', value: 5, type: 'all', duration: 'eont', who: 'eachAllyOrSelfWithin5' },
      { kind: 'defenseBonus', value: 4, which: 'all', duration: 'eont', who: 'eachAllyOrSelfWithin5' },
    ]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('rule 5: after temporary hit points, the untyped join (Sacrificial Assault, Empty Vessel)', () => {
    const r = parse('The target gains 10 temporary hit points and a +2 bonus to all defenses until the end of your next turn.');
    assert.deepEqual(r.effects, [
      { kind: 'heal', tempHp: 10, who: 'target' },
      { kind: 'defenseBonus', bonusType: 'untyped', value: 2, which: 'all', duration: 'eont', who: 'target' },
    ]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('rule 6: the conjunct may name ONE defence, not "all" (Warding Flame, Duplicate Image)', () => {
    const r = parse('You gain a +2 power bonus to AC and a +2 power bonus to Fortitude until the end of your next turn.');
    assert.deepEqual(r.effects, [
      { kind: 'defenseBonus', value: 2, which: ['ac'], duration: 'eont', who: 'self' },
      { kind: 'defenseBonus', value: 2, which: ['fort'], duration: 'eont', who: 'self' },
    ]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('rule 7: the attack scope rides the conjunct, it is not reported (Summon Dust Devil, Wrathful Charge)', () => {
    const r = parse('You gain a +2 power bonus to Stealth checks and a +2 power bonus to all defenses against opportunity attacks until the end of your next turn.');
    assert.deepEqual(r.effects, [
      { kind: 'defenseBonus', value: 2, which: 'all', duration: 'eont', who: 'self', against: { opportunity: true } },
      { kind: 'modifier', modifier: { source: 'Power', applies: 'skill', type: 'power', value: 2, skill: 'Stealth' }, duration: 'eont', who: 'self' },
    ]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('rule 8: a trailing state the conjunct holds under becomes the modifier\'s predicate (the S8a shape)', () => {
    const r = parse('You gain a +2 power bonus to Stealth checks and a +2 power bonus to all defenses while you are bloodied until the end of your next turn.');
    assert.deepEqual(r.effects, [
      { kind: 'modifier', modifier: { source: 'Power', applies: 'defense', type: 'power', value: 2, predicate: { kind: 'self.bloodied' } }, duration: 'eont', who: 'self' },
      { kind: 'modifier', modifier: { source: 'Power', applies: 'skill', type: 'power', value: 2, skill: 'Stealth' }, duration: 'eont', who: 'self' },
    ]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('rule 9: a defence named in a bonus LIST is no longer silently lost (Time Strider, Hope Remains)', () => {
    // "defenses" is a FILLER word in the residue, so before this the defence half made no effect AND no note.
    const r = parse('You gain a +2 power bonus to saving throws and all defenses until the end of your next turn.');
    assert.deepEqual(r.effects, [
      { kind: 'modifier', modifier: { source: 'Power', applies: 'save', type: 'power', value: 2 }, duration: 'eont', who: 'self' },
      { kind: 'defenseBonus', value: 2, which: 'all', duration: 'eont', who: 'self' },
    ]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('rule 10: the comma alone joins that list — the Oxford joiner (Enervation)', () => {
    const r = parse('The target takes a -1 penalty to attack rolls, all defenses, and saving throws until the end of your next turn.');
    assert.deepEqual(r.effects, [
      { kind: 'attackPenalty', value: -1, duration: 'eont', who: 'target' },
      { kind: 'defenseBonus', bonusType: 'untyped', value: -1, which: 'all', duration: 'eont', who: 'target' },
      { kind: 'modifier', modifier: { source: 'Power', applies: 'save', type: 'untyped', value: -1 }, duration: 'eont', who: 'target' },
    ]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('rule 11: with no subject to read, a PENALTY lands on the target, not on the hero (Hellforged Blade)', () => {
    // A corrected false claim: the splitter's comma cuts the subject off, and the old default handed the hero its
    // own -2. The mark before it is still reported — the head of the sentence is never covered by this reader.
    const r = parse('The target is marked, takes a -2 penalty to all defenses until the end of your next turn.');
    assert.deepEqual(r.effects, [{ kind: 'defenseBonus', bonusType: 'untyped', value: -2, which: 'all', duration: 'eont', who: 'target' }]);
    assert.deepEqual(r.notAutomated, ['The target is marked']);
  });

  it('fence: no clock, no claim — a defence penalty with no duration stays noted (Persuasive Strike)', () => {
    const r = parse('It has 1 hit point, and takes a -2 penalty to all defenses.');
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, ['It has 1 hit point', 'takes a -2 penalty to all defenses']);
  });

  it('fence: "Acrobatics" is not AC, and the verbed spellings are unchanged (Wave 7\'s lesson)', () => {
    const acro = parse('You gain a +2 power bonus to Stealth checks and a +5 bonus to Acrobatics checks until the end of your next turn.');
    assert.deepEqual(acro.effects, [
      { kind: 'modifier', modifier: { source: 'Power', applies: 'skill', type: 'power', value: 2, skill: 'Stealth' }, duration: 'eont', who: 'self' },
      { kind: 'modifier', modifier: { source: 'Power', applies: 'skill', type: 'untyped', value: 5, skill: 'Acrobatics' }, duration: 'eont', who: 'self' },
    ]);
    assert.deepEqual(acro.notAutomated, []);
    assert.deepEqual(parse('The target takes a -2 penalty to all defenses until the end of your next turn.').effects,
      [{ kind: 'defenseBonus', bonusType: 'untyped', value: -2, which: 'all', duration: 'eont', who: 'target' }]);
    assert.deepEqual(parse('You gain a +2 power bonus to AC until the end of your next turn.').effects,
      [{ kind: 'defenseBonus', value: 2, which: ['ac'], duration: 'eont', who: 'self' }]);
  });
});
