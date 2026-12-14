/**
 * S3 (Update 1, Phase 3) — the damage, healing, defence and critical-dice grammar
 * (`shared/src/combat/effectText.ts`).
 *
 * Every row parses a spelling the compendium actually prints (the power or feature it comes from is
 * named beside it) and asserts the `Effect` shape stage 2 (the compilers) and stage 3 (the engine)
 * build against. The fail-loud contract is the same as `effect-text.test.ts`: a clause the grammar
 * only half understands returns what it could express PLUS the leftover words, never silence.
 *
 * Run: npx tsx --test packages/shared/tests/combat/effect-text-s3.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseEffectText, type EffectTextCtx } from '../../src/combat/effectText.js';
import type { Effect } from '../../src/combat/types.js';

const HIT: EffectTextCtx = { who: 'hit', sourceLabel: 'Power' };
const EFFECT: EffectTextCtx = { who: 'effect', sourceLabel: 'Power' };
const TRAIT: EffectTextCtx = { who: 'trait', sourceLabel: 'Trait' };

/** Parse and assert nothing was left unexplained. */
function clean(text: string, ctx: EffectTextCtx = HIT): Effect[] {
  const r = parseEffectText(text, ctx);
  assert.deepEqual(r.notAutomated, [], `unexpected notAutomated for ${JSON.stringify(text)}`);
  return r.effects;
}

function one(text: string, ctx: EffectTextCtx = HIT): Effect {
  const fx = clean(text, ctx);
  assert.equal(fx.length, 1, `expected exactly one effect from ${JSON.stringify(text)}, got ${JSON.stringify(fx)}`);
  return fx[0];
}

// ── damage.extraDice ──────────────────────────────────────────────────────

describe('S3 — damage.extraDice: extra damage rides the attack', () => {
  it('"the target takes 2d6 extra fire and radiant damage" (Flame of Censure) carries both types', () => {
    assert.deepEqual(one('the target takes 2d6 extra fire and radiant damage'), {
      kind: 'damage', damage: { dice: '2d6', type: ['fire', 'radiant'], auto: true, extra: true }, who: 'target',
    });
  });

  it('"the enemy takes 5 extra psychic damage" (Victorious Vision) is a flat extra term', () => {
    assert.deepEqual(one('the enemy takes 5 extra psychic damage'), {
      kind: 'damage', damage: { flat: 5, type: ['psychic'], auto: true, extra: true }, who: 'target',
    });
  });

  it('"the attack deals 2 extra damage" (Warpath): the swing is the subject, the target takes it', () => {
    assert.deepEqual(one('the attack deals 2 extra damage'), {
      kind: 'damage', damage: { flat: 2, type: [], auto: true, extra: true }, who: 'target',
    });
  });

  it('"your weapon attacks deal 1[W] extra damage" (Memorable Action) is [W], not a die', () => {
    assert.deepEqual(one('your weapon attacks deal 1[W] extra damage'), {
      kind: 'damage', damage: { weaponDice: 1, type: [], auto: true, extra: true }, who: 'target',
    });
  });

  it('"Add an extra 1[W] damage" (Perfect Strike) reads "extra" before the amount', () => {
    assert.deepEqual(one('Add an extra 1[W] damage'), {
      kind: 'damage', damage: { weaponDice: 1, type: [], auto: true, extra: true }, who: 'target',
    });
  });

  it('"the attack deals extra damage equal to your Dexterity modifier" (Flanking Assault)', () => {
    assert.deepEqual(one('the attack deals extra damage equal to your Dexterity modifier'), {
      kind: 'damage', damage: { ability: 'dex', type: [], auto: true, extra: true }, who: 'target',
    });
  });

  it('"it takes extra damage equal to 2 + your Dexterity modifier" (Battering Ram) keeps the flat head', () => {
    assert.deepEqual(one('it takes extra damage equal to 2 + your Dexterity modifier'), {
      kind: 'damage', damage: { flat: 2, ability: 'dex', type: [], auto: true, extra: true }, who: 'target',
    });
  });

  it('"your melee basic attacks deal 5 extra necrotic damage" (Shadow Defense)', () => {
    assert.deepEqual(one('your melee basic attacks deal 5 extra necrotic damage'), {
      kind: 'damage', damage: { flat: 5, type: ['necrotic'], auto: true, extra: true }, who: 'target',
    });
  });

  it('without the word "extra" the plain damage rules still own the clause (no `extra` flag)', () => {
    assert.deepEqual(one('the target takes 5 fire damage'), {
      kind: 'damage', damage: { dice: '5', type: ['fire'], auto: true }, who: 'target',
    });
  });
});

// ── damage.halfAbility / damage.eitherAbility ─────────────────────────────

describe('S3 — damage.halfAbility: the modifier halved or doubled', () => {
  it('"Half Strength modifier damage." (Reaping Strike, Miss) is the modifier at 0.5', () => {
    assert.deepEqual(one('Half Strength modifier damage.', { ...HIT, who: 'miss' }), {
      kind: 'damage', damage: { ability: 'str', abilityFactor: 0.5, type: [], auto: true },
    });
  });

  it('"it takes damage equal to twice your Intelligence modifier" (Fell the Strong)', () => {
    assert.deepEqual(one('it takes damage equal to twice your Intelligence modifier'), {
      kind: 'damage', damage: { ability: 'int', abilityFactor: 2, type: [], auto: true }, who: 'target',
    });
  });

  it('"the attack deals extra damage equal to twice your Constitution modifier" (Mountain Crush)', () => {
    assert.deepEqual(one('the attack deals extra damage equal to twice your Constitution modifier'), {
      kind: 'damage', damage: { ability: 'con', abilityFactor: 2, type: [], auto: true, extra: true }, who: 'target',
    });
  });

  it('"take psychic damage equal to twice your Constitution modifier" (Vestige of Xandor) keeps its type', () => {
    assert.deepEqual(one('the target takes psychic damage equal to twice your Constitution modifier'), {
      kind: 'damage', damage: { ability: 'con', abilityFactor: 2, type: ['psychic'], auto: true }, who: 'target',
    });
  });
});

describe('S3 — damage.eitherAbility: the higher of two modifiers', () => {
  it('"1d10 + Charisma or Constitution modifier damage." (Eldritch Blast) carries both, first as `ability`', () => {
    assert.deepEqual(one('1d10 + Charisma or Constitution modifier damage.'), {
      kind: 'damage', damage: { dice: '1d10', ability: 'cha', abilityAny: ['cha', 'con'], type: [], auto: true },
    });
  });

  it('"5[W] + Wisdom or Charisma modifier cold and radiant damage." (Moon Shot)', () => {
    assert.deepEqual(one('5[W] + Wisdom or Charisma modifier cold and radiant damage.'), {
      kind: 'damage', damage: { weaponDice: 5, ability: 'wis', abilityAny: ['wis', 'cha'], type: ['cold', 'radiant'], auto: true },
    });
  });

  it('"2[W] + Strength or Wisdom modifier damage." (Battle Cry)', () => {
    assert.deepEqual(one('2[W] + Strength or Wisdom modifier damage.'), {
      kind: 'damage', damage: { weaponDice: 2, ability: 'str', abilityAny: ['str', 'wis'], type: [], auto: true },
    });
  });

  it('"it takes an extra 1d6 + Charisma or Constitution modifier damage" (Dire Radiance) is extra AND either', () => {
    assert.deepEqual(one('it takes an extra 1d6 + Charisma or Constitution modifier damage'), {
      kind: 'damage', damage: { dice: '1d6', ability: 'cha', abilityAny: ['cha', 'con'], type: [], auto: true, extra: true }, who: 'target',
    });
  });

  it('one ability alone leaves `abilityAny` off', () => {
    assert.deepEqual(one('1d10 + Charisma modifier damage.'), {
      kind: 'damage', damage: { dice: '1d10', ability: 'cha', type: [], auto: true },
    });
  });
});

// ── damage.perTargetScaling ───────────────────────────────────────────────

describe('S3 — damage.perTargetScaling: damage counted per creature or per square', () => {
  it('"1[W] + Strength modifier damage + 1 damage for each enemy adjacent to you" (Great Cleave) is two terms', () => {
    assert.deepEqual(clean('1[W] + Strength modifier damage + 1 damage for each enemy adjacent to you.'), [
      { kind: 'damage', damage: { weaponDice: 1, ability: 'str', type: [], auto: true } },
      { kind: 'damage', damage: { flat: 1, type: [], auto: true, extra: true, per: { of: 'enemyAdjacentToSelf' } } },
    ]);
  });

  it('"The attack deals 5 extra force damage for each target it hits." (Force Storm)', () => {
    assert.deepEqual(one('The attack deals 5 extra force damage for each target it hits.'), {
      kind: 'damage', damage: { flat: 5, type: ['force'], auto: true, extra: true, per: { of: 'targetHit' } }, who: 'target',
    });
  });

  it('"For each ally within 2 squares of you, the target takes 1[W] extra damage (maximum 4[W] extra damage)." (Diamond Blade of Victory)', () => {
    assert.deepEqual(one('For each ally within 2 squares of you, the target takes 1[W] extra damage (maximum 4[W] extra damage).'), {
      kind: 'damage', damage: { weaponDice: 1, type: [], auto: true, extra: true, per: { of: 'allyWithin', within: 2, max: 4 } }, who: 'target',
    });
  });

  it('"For each ally adjacent to the target, the attack deals extra damage equal to your Dexterity modifier." (Flanking Assault)', () => {
    assert.deepEqual(one('For each ally adjacent to the target, the attack deals extra damage equal to your Dexterity modifier.'), {
      kind: 'damage', damage: { ability: 'dex', type: [], auto: true, extra: true, per: { of: 'allyAdjacentToTarget' } }, who: 'target',
    });
  });

  it('"The attack deals 1 extra damage for each enemy adjacent to you." (Tide of Blood)', () => {
    assert.deepEqual(one('The attack deals 1 extra damage for each enemy adjacent to you.'), {
      kind: 'damage', damage: { flat: 1, type: [], auto: true, extra: true, per: { of: 'enemyAdjacentToSelf' } }, who: 'target',
    });
  });
});

// ── damage.type ───────────────────────────────────────────────────────────

describe('S3 — damage.type: the type chosen at use, or substituted', () => {
  it('"3d8 + Constitution modifier damage (choose cold or radiant damage)." (Coldfire Vortex)', () => {
    assert.deepEqual(clean('3d8 + Constitution modifier damage (choose cold or radiant damage).'), [
      { kind: 'damage', damage: { dice: '3d8', ability: 'con', type: [], auto: true } },
      { kind: 'chooseDamageType', any: ['cold', 'radiant'] },
    ]);
  });

  it('"Choose cold, fire, lightning, or thunder." (Closing Spell, Special) is the whole rule', () => {
    assert.deepEqual(one('Choose cold, fire, lightning, or thunder.', { ...HIT, who: 'effect' }), {
      kind: 'chooseDamageType', any: ['cold', 'fire', 'lightning', 'thunder'],
    });
  });

  it('"You also choose the power\'s damage type: acid, cold, fire, lightning, or poison." (Dragon Breath)', () => {
    assert.deepEqual(one("You also choose the power's damage type: acid, cold, fire, lightning, or poison.", EFFECT), {
      kind: 'chooseDamageType', any: ['acid', 'cold', 'fire', 'lightning', 'poison'],
    });
  });

  it('"deal poison damage instead of its normal damage type" (Primal Serpent) is a substitution', () => {
    assert.deepEqual(one('you deal poison damage instead of its normal damage type', EFFECT), {
      kind: 'setDamageType', type: ['poison'], who: 'self',
    });
  });
});

// ── damage.weaponDieOrCrit ────────────────────────────────────────────────

describe('S3 — damage.weaponDieOrCrit: the crit range, the die, the brutal reroll', () => {
  it('"any of your attacks can score a critical hit on a roll of 17-20" (Raise the Stakes)', () => {
    assert.deepEqual(one('Until the end of your next turn, any of your attacks can score a critical hit on a roll of 17-20.', EFFECT), {
      kind: 'modifier', modifier: { source: 'Power', applies: 'critRange', type: 'untyped', value: 17 }, duration: 'eont', who: 'self',
    });
  });

  it('"any attack against the target can score a critical hit on a roll of 18-20" (Focused Sound) is the other direction', () => {
    assert.deepEqual(one('Until the end of your next turn, any attack against the target can score a critical hit on a roll of 18-20.'), {
      kind: 'modifier', modifier: { source: 'Power', applies: 'critRangeVsMe', type: 'untyped', value: 18 }, duration: 'eont', who: 'target',
    });
  });

  it('"you score a critical hit on a natural attack roll of 18 or higher" (Deadeye Strike) reads "or higher"', () => {
    const r = parseEffectText('When using this power, you score a critical hit on a natural attack roll of 18 or higher.', EFFECT);
    assert.deepEqual(r.effects, [{ kind: 'modifier', modifier: { source: 'Power', applies: 'critRange', type: 'untyped', value: 18 }, duration: 'thisTurn', who: 'self' }]);
    assert.deepEqual(r.notAutomated, ['When using this power']);
  });

  it('"roll d12s instead of d6s for that damage" (Last Word) replaces the die', () => {
    assert.deepEqual(one('roll d12s instead of d6s for that damage', EFFECT), {
      kind: 'modifier', modifier: { source: 'Power', applies: 'damageDie', type: 'untyped', value: 12 }, duration: 'thisTurn', who: 'self',
    });
  });

  it('"You can reroll any damage die that has a result of 1 or 2." (Primal Beast Apotheosis) is the brutal floor', () => {
    assert.deepEqual(one('You can reroll any damage die that has a result of 1 or 2.', EFFECT), {
      kind: 'modifier', modifier: { source: 'Power', applies: 'damageDieMin', type: 'untyped', value: 2 }, duration: 'thisTurn', who: 'self',
    });
  });
});

// ── damage.ongoingSpecial ─────────────────────────────────────────────────

describe('S3 — damage.ongoingSpecial: ongoing with a twist', () => {
  it('"ongoing damage equal to 5 + your Strength modifier (save ends)" (Deep Cut) keeps both halves', () => {
    assert.deepEqual(clean('2[W] + Dexterity modifier damage, and ongoing damage equal to 5 + your Strength modifier (save ends).'), [
      { kind: 'damage', damage: { weaponDice: 2, ability: 'dex', type: [], auto: true } },
      { kind: 'ongoing', amount: 5, type: 'untyped', ability: 'str', who: 'target' },
    ]);
  });

  it('"The target takes ongoing damage equal to your Dexterity modifier (save ends)." (Subtle Cut, Miss) has no flat half', () => {
    assert.deepEqual(one('The target takes ongoing damage equal to your Dexterity modifier (save ends).', { ...HIT, who: 'miss' }), {
      kind: 'ongoing', amount: 0, type: 'untyped', ability: 'dex', who: 'target',
    });
  });

  it('"If the target is aberrant, the ongoing damage increases to 10." (Seal the Threshold)', () => {
    assert.deepEqual(one('If the target is aberrant, the ongoing damage increases to 10.', EFFECT), {
      kind: 'when', predicate: { kind: 'target.creatureType', any: ['aberrant'] },
      then: [{ kind: 'ongoingChange', to: 10, who: 'target' }],
    });
  });

  it('"the ongoing damage increases by 5" (Mind Wrack) is a delta, not a replacement', () => {
    assert.deepEqual(one('the ongoing damage increases by 5', EFFECT), {
      kind: 'ongoingChange', by: 5, who: 'target',
    });
  });

  it('"it can\'t make a saving throw against the ongoing damage" (Avenging Flame) suppresses the save', () => {
    assert.deepEqual(one("The target can't make a saving throw against the ongoing damage."), {
      kind: 'ongoingChange', noSave: true, who: 'target',
    });
  });
});

// ── damage.unreducible ────────────────────────────────────────────────────

describe('S3 — damage.unreducible: damage nothing may reduce', () => {
  it('"You take 5 damage, which can\'t be reduced in any way." (Blood of the Mighty)', () => {
    assert.deepEqual(one("You take 5 damage, which can't be reduced in any way.", EFFECT), {
      kind: 'damage', damage: { dice: '5', type: [], auto: true, unreducible: true }, who: 'self',
    });
  });

  it('"This damage ignores all resistances." (Hellfire Blade) flags the damage the line before it rolled', () => {
    assert.deepEqual(clean('3[W] + Strength modifier damage. This damage ignores all resistances.'), [
      { kind: 'damage', damage: { weaponDice: 3, ability: 'str', type: [], auto: true, ignoreResist: true } },
    ]);
  });

  it('"This damage ignores insubstantial." (Necromantic Disruption)', () => {
    assert.deepEqual(clean('2[W] + Dexterity modifier damage. This damage ignores insubstantial.'), [
      { kind: 'damage', damage: { weaponDice: 2, ability: 'dex', type: [], auto: true, ignoreInsubstantial: true } },
    ]);
  });

  it('"This damage ignores resist psychic and insubstantial." (Excoriating Strands) sets both flags', () => {
    assert.deepEqual(clean('2d8 + Charisma modifier psychic damage. This damage ignores resist psychic and insubstantial.'), [
      { kind: 'damage', damage: { dice: '2d8', ability: 'cha', type: ['psychic'], auto: true, ignoreResist: true, ignoreInsubstantial: true } },
    ]);
  });

  it('"This damage cannot be reduced or negated." (Painful Transference)', () => {
    assert.deepEqual(clean('You take 5 psychic damage. This damage cannot be reduced or negated.', EFFECT), [
      { kind: 'damage', damage: { dice: '5', type: ['psychic'], auto: true, unreducible: true }, who: 'self' },
    ]);
  });
});

// ── damage.vulnerableResist ───────────────────────────────────────────────

describe('S3 — damage.vulnerableResist: resist, vulnerable, immune', () => {
  it('"The target gains resist 10 to all damage until the end of the encounter." (Stoneskin) — type "all"', () => {
    assert.deepEqual(one('The target gains resist 10 to all damage until the end of the encounter.'), {
      kind: 'resist', value: 10, type: 'all', duration: 'encounter', who: 'target',
    });
  });

  it('"you gain resistance to all damage equal to 3 + your Wisdom modifier" (Battle Resilience)', () => {
    assert.deepEqual(one('Until the end of your next turn, you gain resistance to all damage equal to 3 + your Wisdom modifier.', EFFECT), {
      kind: 'resist', value: 3, type: 'all', ability: 'wis', duration: 'eont', who: 'self',
    });
  });

  it('"both targets gain vulnerable 5 all until the end of the encounter" (Sune\'s Censure)', () => {
    assert.deepEqual(one('both targets gain vulnerable 5 all until the end of the encounter', EFFECT), {
      kind: 'vulnerable', value: 5, type: 'all', duration: 'encounter', who: 'target',
    });
  });

  it('"gains vulnerability to all damage equal to half your Wisdom modifier (save ends both)" (Extermination Urge) keeps the dazed conjunct', () => {
    // pass69 finding 4 (order corrected, not behavior): the two riders are now split at the bare "and" before
    // either matcher runs, so each lands in the order the card PRINTS them — "The target is DAZED and gains
    // vulnerability…", the condition first. The old order was an artifact of the matcher sequence (the condition
    // rule runs late in `parseClause` and pushed second), not of the printed text.
    assert.deepEqual(clean('The target is dazed and gains vulnerability to all damage equal to half your Wisdom modifier (save ends both).', { ...HIT, who: 'miss' }), [{kind:'saveGroup',conditions:[],who:'target',effects:[
      { kind: 'condition', condition: 'dazed', duration: 'saveEnds', who: 'target' },
      { kind: 'vulnerable', value: 0, type: 'all', ability: 'wis', abilityFactor: 0.5, duration: 'saveEnds', who: 'target' },
    ]}]);
  });

  it('"The target is stunned and immune to all damage but psychic damage" (Iron Tomb) — the exception stays loud', () => {
    const r = parseEffectText('The target is stunned and immune to all damage but psychic damage until the end of your next turn.', { ...HIT, who: 'miss' });
    assert.deepEqual(r.effects, [
      { kind: 'immune', type: 'all', duration: 'eont', who: 'target' },
      { kind: 'condition', condition: 'stunned', duration: 'eont', who: 'target' },
    ]);
    assert.deepEqual(r.notAutomated, ['but psychic damage']);
  });

  it('"The target is immune to fire until the end of the encounter." is one immunity', () => {
    assert.deepEqual(one('The target is immune to fire until the end of the encounter.'), {
      kind: 'immune', type: 'fire', duration: 'encounter', who: 'target',
    });
  });

  it('a trait\'s "resist 10 fire" is still standing (Summon Succubus) — S2a\'s contract unchanged', () => {
    assert.deepEqual(one('The succubus has resist 10 fire.', TRAIT), {
      kind: 'resist', value: 10, type: 'fire', duration: 'permanent', who: 'self',
    });
  });
});

// ── condition.defenseVsType ───────────────────────────────────────────────

describe('S3 — condition.defenseVsType: a defence bonus scoped to a kind of attack', () => {
  it('"a +4 bonus to AC against opportunity attacks" (Recitation of Foreknowledge)', () => {
    assert.deepEqual(one('One ally within 10 squares of you gains a +4 bonus to AC against opportunity attacks until the end of your next turn.', EFFECT), {
      kind: 'defenseBonus', bonusType: 'untyped', value: 4, which: ['ac'], duration: 'eont', who: 'oneAllyWithin10', against: { opportunity: true },
    });
  });

  it('"a +2 power bonus to AC against the target\'s attacks" (Courageous Strike) names the attacker', () => {
    assert.deepEqual(one("you and one ally adjacent to you gain a +2 power bonus to AC against the target's attacks until the end of your next turn"), {
      kind: 'defenseBonus', value: 2, which: ['ac'], duration: 'eont', who: 'eachAdjacentAlly', against: { from: 'target' },
    });
  });

  it('"a +2 power bonus to saving throws against fear effects" (Incite Bravery) scopes a save bonus', () => {
    assert.deepEqual(one('Until the end of your next turn, each target gains a +2 power bonus to saving throws against fear effects.', EFFECT), {
      kind: 'modifier', modifier: { source: 'Power', applies: 'save', type: 'power', value: 2, against: { keyword: ['fear'] } }, duration: 'eont', who: 'target',
    });
  });

  it('"a +1 power bonus to all defenses against its attacks" (Hounding Strike) reads the attack kind list too', () => {
    assert.deepEqual(one('you gain a +1 power bonus to all defenses against melee and ranged attacks until the end of your next turn'), {
      kind: 'defenseBonus', value: 1, which: 'all', duration: 'eont', who: 'self', against: { attackType: ['melee', 'ranged'] },
    });
  });

  it('a scope the filter cannot read defers the bonus rather than granting it unscoped', () => {
    const r = parseEffectText('You gain a +4 power bonus to all defenses against any attack that does not include both you and the duplicate until the end of your next turn.', EFFECT);
    assert.deepEqual(r.effects, []);
    assert.equal(r.notAutomated.length, 1);
    assert.match(r.notAutomated[0], /duplicate/);
  });
});

// ── condition.invisibleHidden ─────────────────────────────────────────────

describe('S3 — condition.invisibleHidden: concealment, cover, invisibility, hiding', () => {
  it('"You gain concealment until the end of your next turn." (Balefire Scourge)', () => {
    assert.deepEqual(one('You gain concealment until the end of your next turn.', EFFECT), {
      kind: 'condition', condition: 'concealed', duration: 'eont', who: 'self',
    });
  });

  it('"you gain total concealment until the end of your next turn" is the stronger state', () => {
    assert.deepEqual(one('you gain total concealment until the end of your next turn', EFFECT), {
      kind: 'condition', condition: 'totallyConcealed', duration: 'eont', who: 'self',
    });
  });

  it('"You gain cover against all attacks until the end of the encounter." (Hunker Down)', () => {
    assert.deepEqual(one('You gain cover against all attacks until the end of the encounter.', EFFECT), {
      kind: 'condition', condition: 'cover', duration: 'encounter', who: 'self',
    });
  });

  it('"you are invisible to the target until the start of your next turn" (Eyebite) is scoped invisibility', () => {
    assert.deepEqual(one('you are invisible to the target until the start of your next turn'), {
      kind: 'condition', condition: 'invisible', duration: 'sont', data: { vsWho: 'target' }, who: 'self',
    });
  });

  it('"The target becomes invisible until the end of your next turn." (Concealing Umbra) is unscoped', () => {
    assert.deepEqual(one('The target becomes invisible until the end of your next turn.', EFFECT), {
      kind: 'condition', condition: 'invisible', duration: 'eont', who: 'target',
    });
  });

  it('"The target gains no benefit from concealment or invisibility, nor can it become hidden (save ends)." (Glitterdust) is the denial', () => {
    assert.deepEqual(one('The target gains no benefit from concealment or invisibility, nor can it become hidden (save ends).', EFFECT), {
      kind: 'condition', condition: 'concealmentDenied', duration: 'saveEnds', who: 'target',
    });
  });

  it('"The target and each ally within 5 squares of him or her gain concealment" (Releasing Breath) reads the who grammar', () => {
    assert.deepEqual(one('The target and each ally within 5 squares of him or her gain concealment until the end of your next turn.', EFFECT), {
      kind: 'condition', condition: 'concealed', duration: 'eont', who: 'eachAllyWithin5',
    });
  });
});

// ── condition.grantCAAll ──────────────────────────────────────────────────

describe('S3 — condition.grantCAAll: who the advantage is granted to', () => {
  it('"You grant combat advantage to all enemies until the start of your next turn." (Avalanche of Steel) is the whole table', () => {
    assert.deepEqual(one('You grant combat advantage to all enemies until the start of your next turn.', EFFECT), {
      kind: 'grantCA', duration: 'sont', to: 'all', who: 'self',
    });
  });

  it('"the target grants combat advantage to you and your allies" (Righteous Inferno) is the owner\'s side', () => {
    assert.deepEqual(clean('3d10 + Charisma modifier fire damage, and the target grants combat advantage to you and your allies until the end of your next turn.'), [
      { kind: 'damage', damage: { dice: '3d10', ability: 'cha', type: ['fire'], auto: true } },
      { kind: 'grantCA', duration: 'eont', to: 'ownerSide', who: 'target' },
    ]);
  });

  it('"Each target grants combat advantage to your allies until the end of your next turn." (Storm of Victory)', () => {
    assert.deepEqual(one('Each target grants combat advantage to your allies until the end of your next turn.', EFFECT), {
      kind: 'grantCA', duration: 'eont', to: 'ownerSide', who: 'target',
    });
  });

  it('"You have combat advantage against the target while it is slowed by this attack." (Checking Jab) reads the condition as the clock', () => {
    assert.deepEqual(one('You have combat advantage against the target while it is slowed by this attack.'), {
      kind: 'grantCA', duration: 'encounter', who: 'target', to: 'attacker', while: 'slowed',
    });
  });

  it('"Each enemy adjacent to you grants combat advantage to you" (Loyal Unto Death) keeps the who grammar', () => {
    assert.deepEqual(one('Each enemy adjacent to you grants combat advantage to you until the end of your next turn.', EFFECT), {
      kind: 'grantCA', duration: 'eont', to: 'attacker', who: 'eachAdjacentEnemy',
    });
  });
});

// ── heal.special ──────────────────────────────────────────────────────────

describe('S3 — heal.special: healing with a twist', () => {
  it('"You regain hit points equal to 2 + your Constitution modifier." (Troll Rampage, Miss)', () => {
    assert.deepEqual(one('You regain hit points equal to 2 + your Constitution modifier.', { ...HIT, who: 'miss' }), {
      kind: 'heal', amount: 2, ability: 'con', who: 'self',
    });
  });

  it('"you gain temporary hit points equal to the damage it deals" (Psychic Leech) is the transfer form', () => {
    assert.deepEqual(one('you gain temporary hit points equal to the damage it deals'), {
      kind: 'heal', asTempHp: true, ofDamage: 'triggeringAttack', who: 'self',
    });
  });

  it('"You gain temporary hit points equal to twice your Wisdom modifier." (Earthbond Gift)', () => {
    assert.deepEqual(one('You gain temporary hit points equal to twice your Wisdom modifier.', EFFECT), {
      kind: 'heal', asTempHp: true, ability: 'wis', abilityFactor: 2, who: 'self',
    });
  });

  it('"regains hit points equal to his or her healing surge value, plus additional hit points equal to your Charisma modifier" (Mass Cure Light Wounds) is one heal', () => {
    assert.deepEqual(one('Each target regains hit points equal to his or her healing surge value, plus additional hit points equal to your Charisma modifier.', EFFECT), {
      kind: 'heal', ability: 'cha', surge: true, noSurgeSpent: true, who: 'target',
    });
  });

  it('"You spend a healing surge but regain no hit points." (Lay on Hands) spends the surge for nothing', () => {
    assert.deepEqual(one('You spend a healing surge but regain no hit points.', EFFECT), {
      kind: 'heal', surge: true, noHitPoints: true, who: 'self',
    });
  });

  it('"the target cannot regain hit points until the start of your next turn" (Fatal Strike) is a condition', () => {
    assert.deepEqual(one('the target cannot regain hit points until the start of your next turn'), {
      kind: 'condition', condition: 'noHealing', duration: 'sont', who: 'target',
    });
  });

  it('"Each ally who can see you regains hit points equal to his or her healing surge value + your Charisma modifier." (Renew the Troops) lands on the allies', () => {
    // 0.8.330: "each ally" with no place named is every ally (`eachAlly`), not one ally the seat picks.
    assert.deepEqual(one('Each ally who can see you regains hit points equal to his or her healing surge value + your Charisma modifier.'), {
      // 0.8.353 (T-WARLORD-C): "who can see you" rides the subject (`pickRules.sight`).
      kind: 'heal', ability: 'cha', surge: true, noSurgeSpent: true, who: 'eachAlly', pickRules: { sight: 'seesUser' },
    });
  });
});

// ── heal.surgeValue ───────────────────────────────────────────────────────

describe('S3 — heal.surgeValue: the surge value, with and without the surge', () => {
  it('"The target regains hit points as if it had spent a healing surge." (Cure Light Wounds) spends no surge', () => {
    assert.deepEqual(one('The target regains hit points as if it had spent a healing surge.', EFFECT), {
      kind: 'heal', surge: true, noSurgeSpent: true, who: 'target',
    });
  });

  it('"You gain temporary hit points equal to your healing surge value." (Psychic Feast) is temp hp at surge value', () => {
    assert.deepEqual(one('You gain temporary hit points equal to your healing surge value.', EFFECT), {
      kind: 'heal', asTempHp: true, surge: true, noSurgeSpent: true, who: 'self',
    });
  });

  it('"Each target regains a healing surge." (Divine Renewal) gives the surge back', () => {
    assert.deepEqual(one('Each target regains a healing surge.', EFFECT), {
      kind: 'gainSurge', who: 'target',
    });
  });

  it('"you lose a healing surge" is still the toll (Summon Shadow Serpent)', () => {
    assert.deepEqual(one('you lose a healing surge', EFFECT), { kind: 'loseSurge', who: 'self' });
  });

  it('"The target can spend a healing surge" still SPENDS one (the contract S3 did not move)', () => {
    assert.deepEqual(one('The target can spend a healing surge'), { kind: 'heal', surge: true, who: 'target' });
  });
});

// ── heal.secondWind ───────────────────────────────────────────────────────

describe('S3 — heal.secondWind: used, or its use regained', () => {
  it('"Each target regains the use of his or her second wind." (Divine Vigor)', () => {
    assert.deepEqual(one('Each target regains the use of his or her second wind.', EFFECT), {
      kind: 'secondWind', mode: 'regain', who: 'target',
    });
  });

  it('"You regain your second wind if you have already used it during this encounter." (Cold Steel Hurricane)', () => {
    assert.deepEqual(one('You regain your second wind if you have already used it during this encounter.', EFFECT), {
      kind: 'secondWind', mode: 'regain', who: 'self',
    });
  });

  it('"you or an ally within 5 squares of you can use second wind as a free action" (Platinum Blood Smite) carries the action', () => {
    assert.deepEqual(one('you or an ally within 5 squares of you can use second wind as a free action'), {
      kind: 'secondWind', mode: 'use', asAction: 'free', who: 'oneAllyOrSelfWithin5',
    });
  });

  it('"each ally within 10 squares of you regains the use of second wind" (Girding Strike) reads the who grammar', () => {
    assert.deepEqual(one('each ally within 10 squares of you regains the use of second wind'), {
      kind: 'secondWind', mode: 'regain', who: 'eachAllyWithin10',
    });
  });
});

// ── attack.rollBonusOnThis ────────────────────────────────────────────────

describe('S3 — attack.rollBonusOnThis: the bonus on THIS attack, and ignoring cover', () => {
  it('"you gain a +2 power bonus to the attack roll" is a one-shot on this swing', () => {
    assert.deepEqual(one('you gain a +2 power bonus to the attack roll'), {
      kind: 'modifier', modifier: { source: 'Power', applies: 'attack', type: 'power', value: 2 }, duration: 'thisTurn', who: 'self', oneUse: true,
    });
  });

  it('"This attack ignores cover, including superior cover." (Argent Arrow) ignores both levels', () => {
    assert.deepEqual(one('This attack ignores cover, including superior cover.', EFFECT), {
      kind: 'modifier', modifier: { source: 'Power', applies: 'ignoreCover', type: 'untyped', value: 2 }, duration: 'thisTurn', who: 'self',
    });
  });

  it('"your attacks ignore cover and concealment" (Song of Sonic Striking) is two modifiers at the partial level', () => {
    assert.deepEqual(clean('Until the end of your next turn, your attacks ignore cover and concealment.', EFFECT), [
      { kind: 'modifier', modifier: { source: 'Power', applies: 'ignoreCover', type: 'untyped', value: 1 }, duration: 'eont', who: 'self' },
      { kind: 'modifier', modifier: { source: 'Power', applies: 'ignoreConcealment', type: 'untyped', value: 1 }, duration: 'eont', who: 'self' },
    ]);
  });

  it('"ignoring the penalty to attack rolls imposed by partial cover and partial concealment" (Aimed Shot) rides the basic attack', () => {
    assert.deepEqual(clean('You make a ranged basic attack with a weapon, ignoring the penalty to attack rolls imposed by partial cover and partial concealment.', EFFECT), [
      { kind: 'usePower', power: '$rba' },
      { kind: 'modifier', modifier: { source: 'Power', applies: 'ignoreCover', type: 'untyped', value: 1 }, duration: 'thisTurn', who: 'self' },
      { kind: 'modifier', modifier: { source: 'Power', applies: 'ignoreConcealment', type: 'untyped', value: 1 }, duration: 'thisTurn', who: 'self' },
    ]);
  });

  it('"ignore concealment and total concealment" (Sure Sight) reaches the stronger level', () => {
    assert.deepEqual(one('Until the end of the encounter, you ignore concealment and total concealment.', EFFECT), {
      kind: 'modifier', modifier: { source: 'Power', applies: 'ignoreConcealment', type: 'untyped', value: 2 }, duration: 'encounter', who: 'self',
    });
  });
});

// ── fail loud ─────────────────────────────────────────────────────────────

describe('S3 — fails loud (the halves the grammar still cannot express)', () => {
  // S6 (condition.durationSpecial): the alternative end condition is a clock of its own now — whichever comes first.
  it('"You become hidden until you attack or until the end of your next turn." ends on the attack or the turn, whichever comes first', () => {
    const r = parseEffectText('You become hidden until you attack or until the end of your next turn.', EFFECT);
    assert.deepEqual(r.effects, [{ kind: 'condition', condition: 'hidden', duration: { kind: 'untilEvent', event: 'attacks', who: 'owner', also: 'eont' }, who: 'self' }]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('"a bonus to the damage roll equal to the number of squares you moved during the charge" (Longstrike Charge) is not a damage expression', () => {
    const r = parseEffectText('you gain a bonus to the damage roll equal to the number of squares you moved during the charge', EFFECT);
    assert.equal(r.effects.length, 0);
    assert.equal(r.notAutomated.length, 1);
  });

  it('an ongoing change with no ongoing damage named is still reported, never invented', () => {
    const r = parseEffectText('The ongoing damage becomes psychic damage.', EFFECT);
    assert.equal(r.effects.length, 0);
    assert.equal(r.notAutomated.length, 1);
  });
});

// ── S3 fix stage: the spellings the S3 rules narrowed ──────────────────────
// Each row is a real compendium spelling that compiled before Phase 3 and stopped
// compiling when an S3 rule was written narrower than its family.

describe('S3 (fix) — heal.surgeValue: the whole as-if family, with a count', () => {
  it('"as if it had spent two healing surges" (Cure Serious Wounds) heals the value TWICE, spending nothing', () => {
    assert.deepEqual(one('The target regains hit points as if it had spent two healing surges.', EFFECT), {
      kind: 'heal', surge: true, noSurgeSpent: true, surgeCount: 2, who: 'target',
    });
  });

  it('"as if it had spent three healing surges" (Cure Critical Wounds) carries the three', () => {
    assert.deepEqual(one('The target regains hit points as if it had spent three healing surges.', EFFECT), {
      kind: 'heal', surge: true, noSurgeSpent: true, surgeCount: 3, who: 'target',
    });
  });

  it('"as if he or she had spent two healing surges" (Mass Cure Serious Wounds) is the same rule', () => {
    assert.deepEqual(one('Each target regains hit points as if he or she had spent two healing surges.', EFFECT), {
      kind: 'heal', surge: true, noSurgeSpent: true, surgeCount: 2, who: 'target',
    });
  });

  it('"as if spending a healing surge" (Shared Healing) is the gerund spelling of one surge value', () => {
    assert.deepEqual(one('Each target regains hit points as if spending a healing surge.', EFFECT), {
      kind: 'heal', surge: true, noSurgeSpent: true, who: 'target',
    });
  });

  it('"as if you had each spent a healing surge" (Indomitable Spirit) reads through the "each"', () => {
    // Coverage batch 4: "you AND each ally within 5 squares of you" heals the user too (it had been the allies alone).
    assert.deepEqual(one('You and each ally within 5 squares of you regain hit points as if you had each spent a healing surge.', EFFECT), {
      kind: 'heal', surge: true, noSurgeSpent: true, who: 'eachAllyOrSelfWithin5',
    });
  });
});

describe('S3 (fix) — heal.special: the amount is the damage, capped in surge values', () => {
  it('"Regain hit points equal to the damage taken up to twice your healing surge value" (Mantle of Faith)', () => {
    assert.deepEqual(one('Regain hit points equal to the damage taken up to twice your healing surge value.', EFFECT), {
      kind: 'heal', ofDamage: 'triggeringAttack', maxSurges: 2, who: 'self',
    });
  });

  it('the same rule at one surge value ("up to your healing surge value")', () => {
    assert.deepEqual(one('You regain hit points equal to the damage taken up to your healing surge value.', EFFECT), {
      kind: 'heal', ofDamage: 'triggeringAttack', maxSurges: 1, who: 'self',
    });
  });

  it('"regain hit points equal to the damage dealt" (Vampiric Weapon) is the same amount with no cap', () => {
    assert.deepEqual(one('You regain hit points equal to the damage dealt.', EFFECT), {
      kind: 'heal', ofDamage: 'triggeringAttack', who: 'self',
    });
  });
});

describe('S3 (fix) — damage.vulnerableResist: the conjunct that repeats the noun', () => {
  it('"resist necrotic and resist poison equal to 5" (Lich Resistances) is TWO resistances, not the last one', () => {
    assert.deepEqual(clean('You gain resist necrotic and resist poison equal to 5.', TRAIT), [
      { kind: 'resist', value: 5, type: 'necrotic', duration: 'permanent', who: 'self' },
      { kind: 'resist', value: 5, type: 'poison', duration: 'permanent', who: 'self' },
    ]);
  });

  it('"resistance to fire and resistance to poison equal to 11" (War Captain of Avernus) reads the same list', () => {
    assert.deepEqual(clean('the ally gains resistance to fire and resistance to poison equal to 11 until the end of his or her next turn', EFFECT), [
      { kind: 'resist', value: 11, type: 'fire', duration: 'eotnt', who: 'ally' },
      { kind: 'resist', value: 11, type: 'poison', duration: 'eotnt', who: 'ally' },
    ]);
  });

  it('"resist 3 to ongoing damage" (Superior Fortitude) — ongoing damage is a resistance target of its own', () => {
    assert.deepEqual(one('You also gain resist 3 to ongoing damage.', TRAIT), {
      kind: 'resist', value: 3, type: 'ongoing', duration: 'permanent', who: 'self',
    });
  });
});

describe('S3 (fix) — condition.invisibleHidden: invisibility conjoined with a condition', () => {
  it('"You become invisible and insubstantial until the end of your next turn." (Death\'s Veil) lands both', () => {
    assert.deepEqual(clean('You become invisible and insubstantial until the end of your next turn.', EFFECT), [
      { kind: 'condition', condition: 'invisible', duration: 'eont', who: 'self' },
      { kind: 'condition', condition: 'insubstantial', duration: 'eont', who: 'self' },
    ]);
  });

  it('the same rule on the second card that prints it (Wraith\'s Cord, epic tier)', () => {
    assert.deepEqual(clean('The wearer becomes invisible and insubstantial until the end of his or her next turn.', EFFECT), [
      { kind: 'condition', condition: 'invisible', duration: 'eotnt', who: 'self' },
      { kind: 'condition', condition: 'insubstantial', duration: 'eotnt', who: 'self' },
    ]);
  });

  it('a list led by another word of the family reads the same ("hidden and invisible")', () => {
    assert.deepEqual(clean('You are hidden and invisible until the end of your next turn.', EFFECT), [
      { kind: 'condition', condition: 'hidden', duration: 'eont', who: 'self' },
      { kind: 'condition', condition: 'invisible', duration: 'eont', who: 'self' },
    ]);
  });
});
