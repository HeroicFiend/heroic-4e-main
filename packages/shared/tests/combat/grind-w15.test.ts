/**
 * GRIND wave 15 — `damage.vulnerableResist`: THE CLOCK THE RIDER DOES NOT CARRY (GRIND.md; the ranking in
 * coverage/grind-last.md puts the family eighth, 514 elements / 577 notes, and it was Wave 14's named next target).
 *
 * How the cluster was found: `w15-dump.mjs "damage.vulnerableResist"` — 371 notes over 330 elements, 125 of them
 * solo. Like Wave 13's and Wave 14's, the family has NO dominant sentence: its largest group is three notes. But
 * unlike either, the rider itself is almost always spelled in a way the grammar has read since S3 — "you gain resist
 * 15 fire", "the target gains vulnerable 5 radiant". What it lacks is its CLOCK. `{ kind: 'resist' | 'vulnerable' }`
 * has no standing slot on a power, so the reader at effectText.ts:2269 requires a duration or a trait context and
 * gives up without one; and in this family the duration is very often somewhere else — on the sentence before, at
 * the end of a list, behind a bullet, or inside a form the card entered two sentences ago.
 *
 * Nothing new is asked of the engine. Every row lands in something that already exists:
 *   · `{ kind: 'resist' | 'vulnerable'; value; type; duration; who? }` and `{ kind: 'immune'; type; duration }`;
 *   · `EffectTextCtx.lineDuration` — the clock a LINE carries, which every clause that prints none already reads;
 *   · `{ kind: 'restrict'; forbids; immuneTo?: ConditionKind[]; text; duration }` (types.ts), which has carried
 *     "you cannot be marked or slowed" since S6;
 *   · `ZoneEffects.resist: Array<{ type; value }>` on an `AuraDef` (types.ts:1021), which the engine already applies
 *     to whoever the filter matches while they stand inside — the slot S7's Spirit Boon rides.
 *
 * Two rules correct a FALSE CLAIM rather than fill a gap, and each says so in its row: rule 4 (the last member of a
 * resistance list would have taken the clause fallback `target` — the seat's own resistance handed to the enemy)
 * and rule 12 ("the resistance increases to 5" over two resistances sharing one number raised only the last, so a
 * paragon Majestic Presence would have printed resist 3 necrotic beside resist 5 radiant).
 *
 * What is deliberately NOT read, and stays a loud note (the five fences at the end): a resistance or vulnerability
 * scoped to PARTICULAR ATTACKS ("resist 20 to all damage against the triggering attack", "vulnerable 10 to weapon
 * attacks") — `{ kind: 'resist' }` carries no `against?: AttackFilter`; "immune to fear" and "immune to charm
 * effects" — neither names a `ConditionKind`; an ally resistance whose RADIUS cannot be read ("each ally within your
 * telepathy range"); and "if you already have fire resistance, it increases by 5" — nothing in the grammar can read
 * a resistance the sheet already has. See GRIND-LOG "Needs the engine".
 *
 * Probed on the compendium mirror: Sign of Vulnerability, Flitting Shadow, Shade Form, Primordial Boon, Form of the
 * Imperious Phoenix, Form of the Life-Giver, Primordial Form, Living Iron, Form of the Raven Flock, Majestic
 * Presence, Celestial Resistance, Rune of Protection, Telepathic Bulwark, Relentless Slayer.
 *
 * Twelve rules, one row each, then five fences.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseEffectText, splitClauses, type EffectTextCtx } from '../../src/combat/effectText.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import type { AbilityKey, AuraDef, Effect } from '../../src/combat/types.js';

const HIT: EffectTextCtx = { who: 'hit', sourceLabel: 'Power', keywords: [] };
const TRAIT: EffectTextCtx = { who: 'trait', sourceLabel: 'Feature', keywords: [] };
const parse = (text: string, ctx: EffectTextCtx = HIT) => parseEffectText(text, ctx);

/** Every resistance / vulnerability a sentence granted, as `type:value:who:duration`. */
const resists = (effects: Effect[]): string[] =>
  effects
    .filter((e): e is Extract<Effect, { kind: 'resist' | 'vulnerable' }> => e.kind === 'resist' || e.kind === 'vulnerable')
    .map(e => `${e.kind}:${e.type}:${e.value}:${e.who ?? '-'}:${typeof e.duration === 'string' ? e.duration : e.duration?.kind ?? '-'}`);

const ABIL = { str: 18, con: 16, dex: 13, int: 10, wis: 12, cha: 8 } as Record<AbilityKey, number>;
const feature = (name: string, text: string) =>
  compileFeature(
    { id: `TEST_${name}`, name, kind: 'classFeature', text, hasBuilderRules: false, level: 1 },
    { level: 12, abilities: ABIL, className: null },
  );
const auraOf = (name: string, text: string): AuraDef | undefined => feature(name, text).auras[0];

describe('GRIND w15 — the clock the resistance does not carry', () => {
  it('rule 1: the noun spelled VULNERABILITY with a number after it (Sign of Vulnerability)', () => {
    // The "equal to" reader has admitted `vulnerab(?:le|ility)` since S3; the amount+type reader beside it listed
    // only `vulnerable`, so the same noun in the same family was read one way and lost the other.
    const r = parse('The target gains vulnerability 5 to radiant damage until the end of the encounter.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(resists(r.effects), ['vulnerable:radiant:5:target:encounter']);
  });

  it('rule 2: a leading EVENT clock is carried to the sentence\u2019s clauses (Flitting Shadow, Shade Form)', () => {
    // `durationFrom` returns a `{ kind: 'untilEvent' }` rule for "or until you attack", and the carry at the sentence
    // loop tested `typeof === 'string'`, so every clause of the sentence lost its clock and the line was reported.
    const r = parse('Until the end of your next turn or until you attack, you gain resist 10 to all damage and you are insubstantial.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(resists(r.effects), ['resist:all:10:self:untilEvent']);
    const clock = r.effects[0].kind === 'resist' ? r.effects[0].duration : null;
    assert.deepEqual(clock, { kind: 'untilEvent', event: 'attacks', who: 'owner', also: 'eont' });
    assert.equal(r.effects.some(e => e.kind === 'condition' && e.condition === 'insubstantial'), true);
  });

  it('rule 3: the resistance list tail keeps the clock of the whole list (Primordial Boon)', () => {
    // W5 gave the tail a shape that ends at the damage type, so a trailing clock defeated it: the split left the
    // head with three resistances and NO clock (and it therefore read none of them) and the tail with a clock and
    // no verb. `LIST_TAIL` has had this shape since S2a; the resistance tail did not.
    const r = parse('You gain resist 15 cold, resist 15 fire, resist 15 lightning, and resist 15 thunder until the end of the encounter.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(resists(r.effects), [
      'resist:cold:15:self:encounter', 'resist:fire:15:self:encounter',
      'resist:lightning:15:self:encounter', 'resist:thunder:15:self:encounter',
    ]);
  });

  it('rule 4: the "and"-joined list member takes the subject of the member before it', () => {
    // FALSE CLAIM prevented. The last member of the list matches on "and", not on the comma, so it is not the
    // `listItem` the comma rule recognises: with no subject of its own it would have taken the clause fallback and
    // handed the seat's own resistance to the TARGET the moment rule 3 made the tail ride with its head.
    const r = parse('Each ally in the burst gains resist 5 fire, resist 5 cold, and resist 5 thunder until the end of your next turn.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(new Set(r.effects.map(e => (e.kind === 'resist' ? e.who : '?'))), new Set(['eachAllyInArea']));
  });

  it('rule 5: the FORM\u2019s clock carries to the sentences after it (Form of the Imperious Phoenix)', () => {
    // The card puts the clock on sentence one and says "While you are in this form" / "In addition" after it. A
    // stance clock was refused by the sentence carry because on a card that is not a stance there is nothing for it
    // to point at — but this text has produced a `stance` effect, so there is.
    const r = parse('You assume the guardian form of the imperious phoenix until the end of the encounter. While you are in this form, you gain a fly speed equal to your speed, and you can hover. In addition, you gain resist 15 fire and resist 15 radiant.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(resists(r.effects), ['resist:fire:15:self:stance', 'resist:radiant:15:self:stance']);
    assert.equal(r.effects.some(e => e.kind === 'moveMode' && e.mode === 'hover'), true);
  });

  it('rule 6: the BULLET MARKER at the head of a clause is punctuation, not a word', () => {
    // The compendium's printed lists arrive as "\\r? Resist 10 to all damage." (the "?" is the bullet glyph the
    // export mangled) and "\\r\\t* You gain resist 5 to all damage." Every item began with a token no reader knows.
    assert.deepEqual(splitClauses('You gain the following benefits. * Your reach increases by 2. ? Resist 10 to all damage.'),
      ['You gain the following benefits', 'Your reach increases by 2', 'Resist 10 to all damage']);
  });

  it('rule 7: a bulleted benefit takes the clock of the form that opened the list (Primordial Form)', () => {
    const r = parse('You assume the form of a Huge primordial-like creature until the end of your next turn. While in this form, you gain the following benefits. * You gain resist 5 to all damage.');
    assert.deepEqual(resists(r.effects), ['resist:all:5:self:stance']);
  });

  it('rule 8: the BARE list item, with no verb at all (Living Iron)', () => {
    // "Resist 10 to all damage." is a whole bullet. Admitted only when it IS the whole clause, so a resistance named
    // in the middle of a sentence still needs the verb that says who gains it.
    const r = parse('Resist 10 to all damage.', { ...HIT, lineDuration: 'encounter' });
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(resists(r.effects), ['resist:all:10:target:encounter']);
    // …and the same words inside a sentence are still the sentence's to read, not a bare item.
    assert.deepEqual(parse('You have no resist 10 to all damage here at all', { ...HIT, lineDuration: 'encounter' }).effects, []);
  });

  it('rule 9: "immune to the slowed condition" is the immunity S6 already carries (Relentless Slayer)', () => {
    // "You cannot be slowed" has landed in `restrict.immuneTo` since S6; the same rule said the other way round was
    // not read at all.
    const r = parse('You are immune to the slowed condition.', TRAIT);
    assert.deepEqual(r.notAutomated, []);
    const e = r.effects[0];
    assert.equal(e.kind, 'restrict');
    assert.deepEqual(e.kind === 'restrict' ? e.immuneTo : null, ['slowed']);
    assert.equal(e.kind === 'restrict' ? e.duration : null, 'permanent');
    // A list of them under a clock (Step of the Pursuer).
    const two = parse('You are immune to the slowed and immobilized conditions until the end of your next turn.');
    assert.deepEqual(two.notAutomated, []);
    assert.deepEqual(two.effects[0].kind === 'restrict' ? two.effects[0].immuneTo : null, ['slowed', 'immobilized']);
  });

  it('rule 10: a standing resistance for the ALLIES around the owner is an aura (Majestic Presence)', () => {
    // The resistance parsed cleanly and simply had no slot: `Passives.resist` is the OWNER's, and the standing path
    // accepted only `who: 'self'`. `ZoneEffects.resist` is the slot the engine already applies to whoever stands
    // inside. The radius comes from the who ("allies adjacent to you" = 1) or from the text ("within 5 squares").
    const a = auraOf('Majestic Presence', 'Allies adjacent to you gain resist 3 necrotic and resist 3 radiant. The resistance increases to 5 at 11th level and 10 at 21st level.');
    assert.equal(a?.radius, 1);
    assert.equal(a?.effects.filter, 'ally');
    assert.deepEqual(a?.effects.resist, [{ type: 'necrotic', value: 5 }, { type: 'radiant', value: 5 }]);
    const b = auraOf('Celestial Resistance', 'Allies you can see have resist 5 necrotic while within 5 squares of you.');
    assert.equal(b?.radius, 5);
    assert.deepEqual(b?.effects.resist, [{ type: 'necrotic', value: 5 }]);
  });

  it('rule 11: the same aura with the radius in the SCOPE HEAD (Rune of Protection)', () => {
    // "While adjacent to you, allies gain resist 2 to all damage" — the scope is the aura's reach, not a predicate,
    // so the standing-scope path noted the whole line ("standing scope, no trigger: While adjacent to you").
    const c = feature('Rune of Protection', 'While adjacent to you, allies gain resist 2 to all damage. The resistance increases to 4 at 11th level and 6 at 21st level.');
    assert.deepEqual(c.notAutomated, []);
    assert.equal(c.auras[0]?.radius, 1);
    assert.deepEqual(c.auras[0]?.effects.resist, [{ type: 'all', value: 4 }]);
  });

  it('rule 12: "the resistance increases to N" raises every resistance that shares one number', () => {
    // FALSE CLAIM corrected. The scaling pass replaced the LAST value it found, so a paragon Majestic Presence would
    // have printed resist 3 necrotic beside resist 5 radiant — a split no card grants. The sentence says "the
    // resistance", singular, over resistances that share one number: it is one resistance said twice.
    const a = auraOf('Majestic Presence', 'Allies adjacent to you gain resist 3 necrotic and resist 3 radiant. The resistance increases to 5 at 11th level and 10 at 21st level.');
    assert.deepEqual(a?.effects.resist, [{ type: 'necrotic', value: 5 }, { type: 'radiant', value: 5 }]);
    // Resistances with DIFFERENT numbers are different rules and only the last one scales, as before.
    const f = feature('Split', 'You gain resist 5 fire and resist 10 cold. The resistance increases to 15 at 11th level.');
    assert.deepEqual(f.resist, [{ type: 'fire', value: 5 }, { type: 'cold', value: 15 }]);
  });

  // ── The fences: what this wave deliberately does not read ────────────────

  it('fence: a resistance scoped to PARTICULAR ATTACKS stays a loud note', () => {
    // `{ kind: 'resist' }` has value / type / duration / who and no `against?: AttackFilter`. Six powers say it of
    // the triggering attack (Diamond Body, Sudden Endurance, Energy Conversion, Adamant Soul, Cerulean Shield,
    // Resolute Shield); reading it as a resistance to ALL of that damage type for a turn is not what the card says.
    const r = parse('You gain resist 20 to all damage against the triggering attack.');
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, ['You gain resist 20 to all damage against the triggering attack']);
  });

  it('a vulnerability to a CLASS OF ATTACK carries the scope the card printed', () => {
    // CORRECTED by pass69 report wYR8UhPOKysFkfPyoTG5 (Bone Crusher). W15 fenced this off as a loud note
    // because the effect had no field for the scope: reading "vulnerable 10 TO WEAPON ATTACKS" as a plain
    // vulnerability would have handed the target's +10 to every implement power and every untyped burst as
    // well. The field exists now (`VulnerableScope`), the damage intake asks the packet what class of attack
    // it came from, and the reported sentence — the most visible line on the card — is automated instead.
    const r = parse('The target gains vulnerable 10 to weapon attacks until the end of your next turn.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(r.effects, [
      { kind: 'vulnerable', value: 10, type: 'all', scope: { attackClass: 'weapon' }, duration: 'eont', who: 'target' },
    ]);
  });

  it('fence: a vulnerability to a scope the grammar cannot READ is still a loud note', () => {
    // The fence moved rather than fell. A keyword filter, a deferred choice and an attack KIND are not the
    // class the scope carries, so they are reported rather than applied too widely.
    for (const line of [
      'The target gains vulnerable 3 to your elemental attacks until the end of your next turn.',
      'The target gains vulnerable 10 to attacks that have the chosen keyword until the end of your next turn.',
      'The target gains vulnerable 5 to melee attacks until the end of your next turn.',
    ]) {
      const r = parse(line);
      assert.deepEqual(r.effects, [], line);
      assert.equal(r.notAutomated.length, 1, line);
    }
  });

  it('fence: "immune to fear" names no condition the engine keeps', () => {
    // Rule 9 admits CONDITION words only, so "fear" and "charm effects" — which name no `ConditionKind` — are not
    // swept up with the slowed and the blinded.
    const r = parse('You are immune to fear until the end of the encounter.');
    assert.deepEqual(r.effects, []);
    assert.equal(r.notAutomated.length, 1);
  });

  it('fence: an ally resistance with no readable RADIUS stays a loud note (Telepathic Bulwark)', () => {
    // "each ally within your telepathy range" — the distance is a property of the seat, not a number in the text.
    // Rule 10 returns null rather than guessing one.
    const f = feature('Telepathic Bulwark', 'Each ally within your telepathy range gains resist 5 psychic.');
    assert.deepEqual(f.auras, []);
    assert.equal(f.notAutomated.length, 1);
  });

  it('fence: "if you already have fire resistance, it increases by 5" stays a loud note', () => {
    // Roughly a dozen notes in the family raise a resistance the sheet may or may not already have. Nothing in the
    // grammar can read an existing resistance, and inventing the base value would be a number no card prints.
    const f = feature('Elemental Echo', 'If you already have fire resistance, it increases by 5.');
    assert.deepEqual(f.resist, []);
    assert.equal(f.notAutomated.length, 1);
  });
});
