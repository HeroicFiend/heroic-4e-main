/**
 * S8a (Update 1, Phase 8) — the long tail: powers. The grammar rules the powers residue asked for, in frequency
 * order (`shared/src/combat/effectText.ts`, `compilePcPower.ts`).
 *
 * Every row parses a spelling the compendium actually prints (the card it comes from is named beside it) and
 * asserts the `Effect` / `Predicate` shape the compilers and the engine build against. The fail-loud contract is
 * the same as `effect-text.test.ts`: a clause the grammar only half understands returns what it could express PLUS
 * the leftover words, never silence.
 *
 * The first blocks are the contract (written with the grammar); the blocks after them are the families' corpus
 * spellings, added in the S8a volume stage.
 *
 * Run: npx tsx --test packages/shared/tests/combat/effect-text-s8a.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseEffectText, predicateFrom, type EffectTextCtx } from '../../src/combat/effectText.js';
import { restoreDamageWord, substituteAbilityCounts } from '../../src/combat/compilePcPower.js';
import type { Effect } from '../../src/combat/types.js';

const HIT: EffectTextCtx = { who: 'hit', sourceLabel: 'Power' };
const MISS: EffectTextCtx = { who: 'miss', sourceLabel: 'Power' };
const EFFECT: EffectTextCtx = { who: 'effect', sourceLabel: 'Power' };

/** Parse and assert nothing was left unexplained. */
function clean(text: string, ctx: EffectTextCtx = EFFECT): Effect[] {
  const r = parseEffectText(text, ctx);
  assert.deepEqual(r.notAutomated, [], `unexpected notAutomated for ${JSON.stringify(text)}`);
  return r.effects;
}

// ── The contract: connectives and list tails ──

describe('S8a — the contract: connectives the splitter leaves standing carry no rule', () => {
  it('"Instead, the target regains hit points as if it had spent two healing surges." (Death Ward) — the connective is a qualifier', () => {
    const fx = clean('Instead, the target regains hit points as if it had spent two healing surges.');
    assert.equal(fx.length, 1);
    assert.equal(fx[0].kind, 'heal');
    assert.equal((fx[0] as Effect & { kind: 'heal' }).surgeCount, 2);
  });

  it('"it becomes stunned instead (save ends)" (Horrifying Truth) — a trailing "instead" is a qualifier; "instead of" is not', () => {
    assert.deepEqual(clean('it becomes stunned instead (save ends)', HIT), [{ kind: 'condition', condition: 'stunned', duration: 'saveEnds', who: 'target' }]);
    // "Instead of the hit points you would normally regain" keeps its meaning (S4's rule); with nothing before it, it is reported.
    const r = parseEffectText('Instead of the hit points you would normally regain, you regain 10 hit points.', EFFECT);
    assert.ok(r.notAutomated.length > 0);
  });

  it('"the target takes 1d12 extra necrotic damage from the attack" (Essence of Death) and "the next Diplomacy check you make" (Words of Friendship) name their object twice', () => {
    const fx = clean('You take 1d6 necrotic damage, and the target takes 1d12 extra necrotic damage from the attack.');
    assert.equal(fx.length, 2);
    assert.deepEqual(fx[1], { kind: 'damage', damage: { dice: '1d12', type: ['necrotic'], auto: true, extra: true }, who: 'target' });
    const w = clean('You gain a +5 power bonus to the next Diplomacy check you make before the end of your next turn.');
    assert.equal(w.length, 1);
    assert.equal(w[0].kind, 'modifier');
    assert.equal((w[0] as Effect & { kind: 'modifier' }).oneUse, true);
  });

  it('"Your weapon returns to your hand." (Falcon\'s Mark) and a Miss line\'s "the target is not slowed" (Checking Jab) apply nothing — the engine never lets a thrown weapon leave the hand, and a Miss lands no rider', () => {
    assert.deepEqual(clean('Your weapon returns to your hand.'), []);
    assert.deepEqual(clean('Half damage, and the target is not slowed.', MISS), []);
    assert.deepEqual(clean('Half damage per attack, and the target is not stunned or immobilized.', MISS), []);
  });
});

describe('S8a — the contract: a condition list read whole, whatever the splitter did to it', () => {
  it('"the target is knocked prone and deafened until the end of your next turn" (Primal Roar) — the fall is the knock rule\'s, the list after it is the condition rule\'s', () => {
    const fx = clean('2d8 + Wisdom modifier psychic damage, and the target is knocked prone and deafened until the end of your next turn.', HIT);
    assert.deepEqual(fx.slice(1), [
      { kind: 'knockProne', who: 'target' },
      { kind: 'condition', condition: 'deafened', duration: 'eont', who: 'target' },
    ]);
  });

  it('"stunned until the end of its next turn and knocked prone" (Long Fall into Darkness) — the fall after a clocked condition, its "is" elided', () => {
    const fx = clean('4d8 + Charisma or Constitution modifier psychic damage, and the target is stunned until the end of its next turn and knocked prone.', HIT);
    // The knock and the stun are both there (the order between the two rules is not the contract).
    assert.equal(fx.length, 3);
    assert.ok(fx.some(e => e.kind === 'knockProne' && e.who === 'target'), JSON.stringify(fx));
    assert.deepEqual(fx.find(e => e.kind === 'condition'), { kind: 'condition', condition: 'stunned', duration: 'eotnt', who: 'target' });
  });

  it('"immobilized (save ends) and weakened (save ends)" (Fraught with Failure) and "deafened (save ends), blinded (save ends), and slowed (save ends)" (Microcosm) — one list under one clock, printed once per word', () => {
    assert.deepEqual(clean('the target is immobilized (save ends) and weakened (save ends)', HIT), [
      { kind: 'condition', condition: 'immobilized', duration: 'saveEnds', who: 'target' },
      { kind: 'condition', condition: 'weakened', duration: 'saveEnds', who: 'target' },
    ]);
    assert.deepEqual(clean('the target is deafened (save ends), blinded (save ends), and slowed (save ends).', HIT), [
      { kind: 'condition', condition: 'deafened', duration: 'saveEnds', who: 'target' },
      { kind: 'condition', condition: 'blinded', duration: 'saveEnds', who: 'target' },
      { kind: 'condition', condition: 'slowed', duration: 'saveEnds', who: 'target' },
    ]);
  });

  it('"The target falls unconscious (save ends)." (Mind Blade), "is then dazed" (Lightning Sigil), "(saved ends)" (Clasp of the Psion) are the same condition rule', () => {
    assert.deepEqual(clean('The target falls unconscious (save ends).', HIT), [{ kind: 'condition', condition: 'unconscious', duration: 'saveEnds', who: 'target' }]);
    assert.deepEqual(clean('That creature is then dazed (save ends).', EFFECT), [{ kind: 'condition', condition: 'dazed', duration: 'saveEnds', who: 'target' }]);
    assert.deepEqual(clean('The target is slowed (saved ends).', HIT), [{ kind: 'condition', condition: 'slowed', duration: 'saveEnds', who: 'target' }]);
  });

  it('NOT EXPRESSED: a list tail after a REMOVAL is not a new condition — "You are no longer immobilized, marked, or slowed" (Renewed Focus) keeps "or slowed" reported', () => {
    const r = parseEffectText('You are no longer immobilized, marked, or slowed.', EFFECT);
    assert.ok(r.notAutomated.some(n => /slowed/.test(n)), JSON.stringify(r));
    assert.ok(!r.effects.some(e => e.kind === 'condition'), JSON.stringify(r.effects));
  });
});

// ── The contract: numbers the sheet knows, and damage packets ──

describe('S8a — the contract: counts the sheet already knows, damage packets the head forgot', () => {
  const A = { str: 10, con: 10, dex: 10, int: 16, wis: 18, cha: 10 };

  it('"a number of squares equal to your Intelligence modifier or Wisdom modifier" (Driving Volley) is the HIGHER modifier; "(minimum 1)" (Here Waits Thy Doom) is a floor; "up to your Intelligence modifier" (Own the Battlefield) a cap', () => {
    assert.equal(substituteAbilityCounts('you push the target a number of squares equal to your Intelligence modifier or Wisdom modifier', A), 'you push the target 4 squares');
    assert.equal(substituteAbilityCounts('you pull the target a number of squares equal to your Charisma modifier (minimum 1)', A), 'you pull the target 1 squares');
    assert.equal(substituteAbilityCounts('You slide the target a number of squares up to your Intelligence modifier, but not into hindering terrain.', A), 'You slide the target up to 3 squares, but not into hindering terrain.');
  });

  it('"1[W] + Wisdom modifier damage plus 1d10 thunder damage" (Thunder and Echo) — the second packet is typed extra damage on the same swing', () => {
    // (In the compiler the [W] head is cut and read by `parseDamageLine` before the clause grammar runs, so only the
    // "plus" packet reaches the grammar; here both do, and the order between them is not the contract.)
    const fx = clean('1[W] + Wisdom modifier damage plus 1d10 thunder damage.', HIT);
    assert.equal(fx.length, 2);
    assert.ok(fx.some(e => e.kind === 'damage' && e.damage.weaponDice === 1 && e.damage.ability === 'wis' && !e.damage.extra), JSON.stringify(fx));
    assert.deepEqual(fx.find(e => e.kind === 'damage' && e.damage.extra), { kind: 'damage', damage: { dice: '1d10', type: ['thunder'], auto: true, extra: true }, who: 'target' });
    const flat = clean('1[W] + Strength modifier damage plus 5 poison damage.', HIT);
    assert.deepEqual(flat.find(e => e.kind === 'damage' && e.damage.extra), { kind: 'damage', damage: { flat: 5, type: ['poison'], auto: true, extra: true }, who: 'target' });
  });

  it('"2[W] + Strength modifier, and you can designate the target as your quarry" (Tag Quarry) — the word is restored ONCE, before the head is read; an ability list keeps its comma', () => {
    assert.equal(restoreDamageWord('2[W] + Strength modifier, and you can designate the target as your quarry.'), '2[W] + Strength modifier damage, and you can designate the target as your quarry.');
    assert.equal(restoreDamageWord('1[W] + Charisma modifier, Strength modifier, or Wisdom modifier damage, and you gain'), '1[W] + Charisma modifier, Strength modifier, or Wisdom modifier damage, and you gain');
    assert.equal(restoreDamageWord('1[W] + Strength modifier damage, and the target is dazed.'), '1[W] + Strength modifier damage, and the target is dazed.');
  });
});

// ── The contract: where a move ends, a move that rides both sides of the attack, the action the turn loses ──

describe('S8a — the contract: the predicate after a move, two shifts around an attack, the lost standard action', () => {
  it('"if the target ends the push adjacent to one of your allies" (Driving Volley) is the positional predicate read after the move', () => {
    assert.deepEqual(predicateFrom('if the target ends the push adjacent to one of your allies'), { kind: 'ally.adjacentTo', who: 'target' });
    assert.deepEqual(predicateFrom('if you end the shift adjacent to an ally'), { kind: 'self.adjacentTo', who: 'ally' });
    assert.deepEqual(predicateFrom('if it ends this movement adjacent to you'), { kind: 'range', is: 'adjacent' });
    assert.deepEqual(predicateFrom('if the target ends the slide within 2 squares of you'), { kind: 'target.within', squares: 2 });
  });

  it('"Before and after the attack, you can shift 1 square." (Subtle Cut) is TWO shifts, one before and one after — not a choice', () => {
    assert.deepEqual(clean('Before and after the attack, you can shift 1 square.'), [
      { kind: 'shift', optional: true, squares: 1, who: 'self', timing: 'before' },
      { kind: 'shift', optional: true, squares: 1, who: 'self', timing: 'after' },
    ]);
  });

  it('"You don\'t get your normal standard action on your next turn." (Armor of Blades) is the standard-action restriction on the owner\'s next-turn clock', () => {
    assert.deepEqual(clean("You don't get your normal standard action on your next turn."), [
      { kind: 'restrict', forbids: ['standardActions'], text: "don't get your normal standard action", duration: 'eont', who: 'self' },
    ]);
  });
});

// ══════════════════════════════════════════════════════════════════════════
// ── S8a volume: the corpus spellings ──
//
// Every text below is printed on a real compendium card (named beside it), read out of the local mirror with
// `node scripts/qa-tmp/card.mjs "<name>"`. Each row parses a spelling that DIFFERS from the contract rows' and
// asserts what the grammar ACTUALLY returns — a clause it only half understands comes back with its leftover
// words in `notAutomated`, and the row asserts that too. Where the grammar returns something silently WRONG the
// row is left commented out with the real output beside it, so the gap is recorded rather than pinned.
// ══════════════════════════════════════════════════════════════════════════

describe('S8a volume — connectives as qualifiers: the word that joins two sentences carries no rule', () => {
  it('Disperse the Horde (Hit): "Otherwise, you push the target 2 squares and knock it prone." — the branch after a quarry test reads whole', () => {
    const r = parseEffectText('2[W] + Strength modifier damage. If the target is your quarry, the attack deals 2[W] extra damage. Otherwise, you push the target 2 squares and knock it prone.', { ...HIT, sourceLabel: 'Disperse the Horde' });
    assert.deepEqual(r.effects, [
      { kind: 'damage', damage: { weaponDice: 2, ability: 'str', type: [], auto: true } },
      { kind: 'when', predicate: { kind: 'target.designated', which: 'quarry' }, then: [{ kind: 'damage', damage: { weaponDice: 2, type: [], auto: true, extra: true }, who: 'target' }] },
      { kind: 'forcedMove', move: 'push', squares: 2, who: 'target' },
      { kind: 'knockProne', who: 'target' },
    ]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('Punitive Radiance (Effect): "Additionally, the target grants combat advantage and cannot benefit from invisibility until the end of your next turn."', () => {
    const fx = clean('The target takes 1d6 extra radiant damage. Additionally, the target grants combat advantage and cannot benefit from invisibility until the end of your next turn.', { ...EFFECT, sourceLabel: 'Punitive Radiance' });
    assert.deepEqual(fx, [
      { kind: 'damage', damage: { dice: '1d6', type: ['radiant'], auto: true, extra: true }, who: 'target' },
      { kind: 'grantCA', duration: 'eont', who: 'target' },
      { kind: 'condition', condition: 'concealmentDenied', duration: 'eont', who: 'target' },
    ]);
  });

  it('No Surrender (Effect): "However, you take a –2 penalty to attack rolls until the end of the encounter." — the connective goes, the penalty lands, and the heal sentence before it is still reported', () => {
    const r = parseEffectText('You regain enough hit points to bring you to half your maximum hit points. However, you take a –2 penalty to attack rolls until the end of the encounter.', { ...EFFECT, sourceLabel: 'No Surrender' });
    // 0.8.351 (O-GRAMMAR-A item 3): the heal is read now — up to the bloodied value (`heal.toBloodied`).
    assert.deepEqual(r.effects, [{ kind: 'heal', toBloodied: true, who: 'self' }, { kind: 'attackPenalty', value: -2, duration: 'encounter', who: 'self' }]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('Dancing Weapon (Effect): "Instead, the weapon returns to your hand." — the connective and the no-op in one sentence apply nothing', () => {
    assert.deepEqual(clean('Instead, the weapon returns to your hand.', { ...EFFECT, sourceLabel: 'Dancing Weapon' }), []);
  });

  it('NOT SWALLOWED: stripping the connective never makes the clause a no-op — Ruinous Phrase\'s "Otherwise, you deal it no damage…" and Shared Endurance\'s "instead of the target" stay reported', () => {
    const r = parseEffectText('If the target has hit points equal to 20 + your level or fewer, you destroy it. Otherwise, you deal it no damage and do not expend this power.', { ...EFFECT, sourceLabel: 'Ruinous Phrase' });
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, ['If the target has hit points equal to 20 + your level or fewer, you destroy it', 'Otherwise, you deal it no damage and do not expend this power']);
    const s = parseEffectText('You or an ally within 10 squares of you takes the damage from the triggering attack instead of the target, but the target takes any other effect caused by the attack.', { ...EFFECT, sourceLabel: 'Shared Endurance' });
    assert.deepEqual(s.effects, []);
    assert.equal(s.notAutomated.length, 2);
    assert.ok(/instead of the target$/.test(s.notAutomated[0]), JSON.stringify(s.notAutomated));
  });
});

describe('S8a volume — the qualifiers that name their object twice: whose roll, which attack, which save', () => {
  it('Harmony of Erathis (Effect): "the first attack roll he or she makes before the start of your next turn" — the ally\'s roll named twice is one bonus', () => {
    const fx = clean('The target gains a +2 power bonus to the first attack roll he or she makes before the start of your next turn.', { ...EFFECT, sourceLabel: 'Harmony of Erathis' });
    // (Rewritten by design in the fix stage: "the first attack roll" is one roll, like "the next" — `oneUse`.)
    assert.deepEqual(fx, [{ kind: 'modifier', modifier: { source: 'Harmony of Erathis', applies: 'attack', type: 'power', value: 2 }, duration: 'sont', who: 'target', oneUse: true }]);
  });

  it('Conviction (Effect): "the next saving throw you make before the start of your next turn" is one use of a save bonus', () => {
    const fx = clean('You gain a +5 bonus to the next saving throw you make before the start of your next turn.', { ...EFFECT, sourceLabel: 'Conviction' });
    assert.deepEqual(fx, [{ kind: 'modifier', modifier: { source: 'Conviction', applies: 'save', type: 'untyped', value: 5 }, duration: 'sont', who: 'self', oneUse: true }]);
  });

  it('Savage Parry (Hit): "the ally takes only half damage from the triggering attack" — the swing is named, the halving is the rule', () => {
    const fx = clean('Strength modifier damage, and the ally takes only half damage from the triggering attack.', { ...HIT, sourceLabel: 'Savage Parry' });
    assert.deepEqual(fx, [
      { kind: 'damage', damage: { ability: 'str', type: [], auto: true } },
      { kind: 'reduceDamage', half: true },
    ]);
  });

  it('Snarling Defiance (Effect): "You take half damage from the attack and gain a +2 power bonus to attack rolls against the attacker" — the halving and the bonus land; the "against the attacker" scope is retained', () => {
    const r = parseEffectText('You take half damage from the attack and gain a +2 power bonus to attack rolls against the attacker until the end of your next turn.', { ...EFFECT, sourceLabel: 'Snarling Defiance' });
    assert.deepEqual(r.effects, [
      { kind: 'reduceDamage', half: true },
      {kind:'modifier',modifier:{source:'Snarling Defiance',applies:'attack',type:'power',value:2,predicate:{kind:'always'},against:{from:'triggering'}},duration:'eont',who:'self'},
    ]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('Quick Recovery (Effect, as the compiler preps it): "with a +2 bonus to the saving throw" — the second naming of the throw is a qualifier, the save is the effect', () => {
    const fx = clean('The target makes a saving throw against the effect, with a +2 bonus to the saving throw.', { ...EFFECT, sourceLabel: 'Quick Recovery' });
    assert.deepEqual(fx, [{ kind: 'save', bonus: 2, who: 'target' }]);
  });

  it('NOT EXPRESSED: Sharp Retort\'s "the target takes a –2 penalty to the saving throw" — a standing penalty on the target\'s next save has no rule; the clause is reported whole', () => {
    const r = parseEffectText('2d8 + Charisma modifier psychic damage, and the target takes a –2 penalty to the saving throw.', { ...HIT, sourceLabel: 'Sharp Retort' });
    assert.deepEqual(r.effects, [{ kind: 'damage', damage: { dice: '2d8', ability: 'cha', type: ['psychic'], auto: true } }]);
    assert.deepEqual(r.notAutomated, ['the target takes a -2 penalty to the saving throw']);
  });
});

describe('S8a volume — a Miss line\'s leading "Half damage,": the half is the compiler\'s, the rest is the clause', () => {
  it('Booming Shout (Miss): "Half damage, you push the target 1 square, and the target takes ongoing 5 thunder damage (save ends)."', () => {
    const fx = clean('Half damage, you push the target 1 square, and the target takes ongoing 5 thunder damage (save ends).', { ...MISS, sourceLabel: 'Booming Shout' });
    assert.deepEqual(fx, [
      { kind: 'forcedMove', move: 'push', squares: 1, who: 'target' },
      { kind: 'ongoing', amount: 5, type: 'thunder', who: 'target' },
    ]);
  });

  it('Cruel Pursuit (Miss): "Half damage, you slide the target 2 squares, and you can then shift 3 squares to a square adjacent to the target."', () => {
    const fx = clean('Half damage, you slide the target 2 squares, and you can then shift 3 squares to a square adjacent to the target.', { ...MISS, sourceLabel: 'Cruel Pursuit' });
    assert.deepEqual(fx, [
      { kind: 'forcedMove', move: 'slide', squares: 2, who: 'target' },
      { kind: 'shift', squares: 3, destination: 'adjacentToTarget', who: 'self' },
    ]);
  });

  it('Marked Beating (Miss): "Half damage, the target is dazed…, and no penalty to defenses." — the daze lands and the "no penalty" half is the Miss restating that a packet did not land (rewritten by design in the fix stage: the rows stage found it reported)', () => {
    const r = parseEffectText('Half damage, the target is dazed until the end of your next turn, and no penalty to defenses.', { ...MISS, sourceLabel: 'Marked Beating' });
    assert.deepEqual(r.effects, [{ kind: 'condition', condition: 'dazed', duration: 'eont', who: 'target' }]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('Submission of the Earth (Miss): "Half damage, no ongoing fire damage, and the target is not immobilized." — every half restates that a rider did not land (rewritten by design in the fix stage)', () => {
    const r = parseEffectText('Half damage, no ongoing fire damage, and the target is not immobilized.', { ...MISS, sourceLabel: 'Submission of the Earth' });
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, []);
  });
});

describe('S8a volume — NOOP_CLAUSE: the thrown weapon back in the hand, the rider a Miss did not land', () => {
  it('Whirling Blade (Hit): "…, and your weapon returns to your hand." rides a damage head and applies nothing of its own', () => {
    const fx = clean('2[W] + Intelligence modifier damage, and your weapon returns to your hand.', { ...HIT, sourceLabel: 'Whirling Blade' });
    assert.deepEqual(fx, [{ kind: 'damage', damage: { weaponDice: 2, ability: 'int', type: [], auto: true } }]);
  });

  it('Whirling Blade (Miss) prints it with the compendium\'s typo — "you weapon then returns to your hand."', () => {
    assert.deepEqual(clean('you weapon then returns to your hand.', { ...MISS, sourceLabel: 'Whirling Blade' }), []);
  });

  it('Thunder of Justice (Effect): "Your melee weapon returns to your hand." is the no-op; the teleport sentence beside it is REPORTED, never dropped with it', () => {
    const r = parseEffectText('Your melee weapon returns to your hand. You can then teleport yourself and up to three allies within 10 squares of you to squares adjacent to the target.', { ...EFFECT, sourceLabel: 'Thunder of Justice' });
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, ['You can then teleport yourself and up to three allies within 10 squares of you to squares adjacent to the target']);
  });

  it('Walking Wounded and Knee Breaker (Miss): "the target is not knocked prone" / "is not slowed or immobilized" — a Miss restating that no rider landed', () => {
    assert.deepEqual(clean('Half damage, and the target is not knocked prone.', { ...MISS, sourceLabel: 'Walking Wounded' }), []);
    assert.deepEqual(clean('Half damage, and the target is not slowed or immobilized.', { ...MISS, sourceLabel: 'Knee Breaker' }), []);
  });

  it('A return with its own timing — Winged Weapon\'s "after you make that attack" and Hammer Throw\'s "after the attacks are resolved" — is the same no-op (rewritten by design in the fix stage: the rows stage found them reported)', () => {
    const w = parseEffectText('The weapon returns to your hand after you make that attack.', { ...EFFECT, sourceLabel: 'Winged Weapon' });
    assert.deepEqual(w.effects, []);
    assert.deepEqual(w.notAutomated, []);
    const h = parseEffectText('The hammer returns to your hand after the attacks are resolved.', { ...EFFECT, sourceLabel: 'Hammer Throw' });
    assert.deepEqual(h.notAutomated, []);
  });

  it('Cruel Cage of Steel (Miss): a THREE-condition negation — "the target is not dazed, stunned, or weakened" — is the same no-op, split clause and all', () => {
    assert.deepEqual(clean('Half damage per attack, and the target is not dazed, stunned, or weakened.', { ...MISS, sourceLabel: 'Cruel Cage of Steel' }), []);
  });

  it('NOT SWALLOWED: "is not marked" inside a CLOCK is not the Miss no-op — Marked Savagery retains its unknown save scope for follow-up', () => {
    const r = parseEffectText('2[W] + Strength modifier damage, and ongoing 15 damage (save ends). Until the target is not marked by you, it takes a –2 penalty to saving throws against the ongoing damage.', { ...HIT, sourceLabel: 'Marked Savagery' });
    assert.equal(r.effects.length, 2);
    assert.ok(r.notAutomated.some(n=>n.includes('against the ongoing damage')));
  });
});

describe('S8a volume — the condition list, however the card printed it', () => {
  it('Knockout (Hit): "…damage, and the target falls unconscious (save ends)" — the fall is the verb form of the condition', () => {
    const fx = clean('2[W] + Dexterity modifier damage, and the target falls unconscious (save ends).', { ...HIT, sourceLabel: 'Knockout' });
    assert.deepEqual(fx, [
      { kind: 'damage', damage: { weaponDice: 2, ability: 'dex', type: [], auto: true } },
      { kind: 'condition', condition: 'unconscious', duration: 'saveEnds', who: 'target' },
    ]);
  });

  it('Not Worth My Time (Hit): "The target is then immobilized (save ends)." after a push — "then" is a qualifier, the condition is the rule', () => {
    const fx = clean('2[W] + Dexterity modifier damage, and you push the target 1 square. The target is then immobilized (save ends).', { ...HIT, sourceLabel: 'Not Worth My Time' });
    assert.deepEqual(fx.slice(1), [
      { kind: 'forcedMove', move: 'push', squares: 1, who: 'target' },
      { kind: 'condition', condition: 'immobilized', duration: 'saveEnds', who: 'target' },
    ]);
  });

  it('Thunder Riposte (Hit): "the target is knocked prone and dazed until the end of your next turn" — the knock, then the list under the clock', () => {
    const fx = clean('1[W] + Intelligence modifier thunder damage, and the target is knocked prone and dazed until the end of your next turn.', { ...HIT, sourceLabel: 'Thunder Riposte' });
    assert.deepEqual(fx.slice(1), [
      { kind: 'knockProne', who: 'target' },
      { kind: 'condition', condition: 'dazed', duration: 'eont', who: 'target' },
    ]);
  });

  it('Ground the Foe (Hit): the same shape under a save-ends clock — "knocked prone and immobilized (save ends)"', () => {
    const fx = clean('5d6 + Charisma modifier force damage, and the target is knocked prone and immobilized (save ends).', { ...HIT, sourceLabel: 'Ground the Foe' });
    assert.deepEqual(fx.slice(1), [
      { kind: 'knockProne', who: 'target' },
      { kind: 'condition', condition: 'immobilized', duration: 'saveEnds', who: 'target' },
    ]);
  });

  it('Crushing Bludgeon (Hit): the compendium\'s "(saved ends)" typo is the save-ends clock', () => {
    const fx = clean('4d10 + Intelligence modifier force damage, and the target is slowed (saved ends).', { ...HIT, sourceLabel: 'Crushing Bludgeon' });
    assert.deepEqual(fx[1], { kind: 'condition', condition: 'slowed', duration: 'saveEnds', who: 'target' });
  });

  it("Caiphon's Abominable Melody (Hit): three conditions each printing their own \"(save ends)\" — the list folds under one clock and the tail clause the splitter cut off continues it", () => {
    const fx = clean('6d8 + Charisma modifier psychic damage, and the target is deafened (save ends), blinded (save ends), and slowed (save ends).', { ...HIT, sourceLabel: "Caiphon's Abominable Melody" });
    assert.deepEqual(fx.slice(1), [
      { kind: 'condition', condition: 'deafened', duration: 'saveEnds', who: 'target' },
      { kind: 'condition', condition: 'blinded', duration: 'saveEnds', who: 'target' },
      { kind: 'condition', condition: 'slowed', duration: 'saveEnds', who: 'target' },
    ]);
  });

  it('NOT A CONDITION: Indomitable Agility\'s removal list — "You are no longer dazed, grabbed, immobilized, marked, restrained, or slowed" lands nothing and keeps its tail reported', () => {
    const r = parseEffectText("You are no longer dazed, grabbed, immobilized, marked, restrained, or slowed. In addition, you shift your speed and can move through enemies' squares during the shift.", { ...EFFECT, sourceLabel: 'Indomitable Agility' });
    assert.deepEqual(r.effects, [{ kind: 'shift', squares: 'speed', who: 'self' }]);
    assert.ok(!r.effects.some(e => e.kind === 'condition' || e.kind === 'mark'), JSON.stringify(r.effects));
    assert.ok(r.notAutomated.some(n => /no longer dazed/.test(n)) && r.notAutomated.includes('slowed'), JSON.stringify(r.notAutomated));
  });
});

describe('S8a volume — damage.extraDice: the "plus" packet rides the same swing', () => {
  it('Forge of Fire and Smoke (Hit): "1[W] + Strength modifier damage plus 1d12 fire damage."', () => {
    const fx = clean('1[W] + Strength modifier damage plus 1d12 fire damage.', { ...HIT, sourceLabel: 'Forge of Fire and Smoke' });
    assert.equal(fx.length, 2);
    assert.deepEqual(fx.find(e => e.kind === 'damage' && e.damage.extra), { kind: 'damage', damage: { dice: '1d12', type: ['fire'], auto: true, extra: true }, who: 'target' });
    assert.ok(fx.some(e => e.kind === 'damage' && e.damage.weaponDice === 1 && e.damage.ability === 'str' && !e.damage.extra), JSON.stringify(fx));
  });

  it('Focus Bind (Hit): "plus 3d10 psychic damage, and you mark the target until the end of the encounter" — the extra packet and the mark', () => {
    const fx = clean('2[W] + Constitution modifier damage plus 3d10 psychic damage, and you mark the target until the end of the encounter.', { ...HIT, sourceLabel: 'Focus Bind' });
    assert.deepEqual(fx.find(e => e.kind === 'damage' && e.damage.extra), { kind: 'damage', damage: { dice: '3d10', type: ['psychic'], auto: true, extra: true }, who: 'target' });
    assert.deepEqual(fx.find(e => e.kind === 'mark'), { kind: 'mark', duration: 'encounter', who: 'target' });
  });

  it('Inner Eye Opened (Hit): a dice head with no [W] — "1d8 + Dexterity modifier damage plus 1d8 psychic damage" is still two packets, one of them extra', () => {
    const fx = clean('1d8 + Dexterity modifier damage plus 1d8 psychic damage.', { ...HIT, sourceLabel: 'Inner Eye Opened' });
    assert.equal(fx.length, 2);
    assert.deepEqual(fx.find(e => e.kind === 'damage' && e.damage.extra), { kind: 'damage', damage: { dice: '1d8', type: ['psychic'], auto: true, extra: true }, who: 'target' });
    assert.ok(fx.some(e => e.kind === 'damage' && e.damage.dice === '1d8' && e.damage.ability === 'dex' && !e.damage.extra), JSON.stringify(fx));
  });

  it('NOT EXTRA: a packet on another subject is its own damage — Immolating Fist Attack\'s "each enemy adjacent to the target takes 5 fire damage" is not marked extra', () => {
    const fx = clean('1d8 + Dexterity modifier damage plus 1d12 fire damage, and each enemy adjacent to the target takes 5 fire damage.', { ...HIT, sourceLabel: 'Immolating Fist Attack' });
    assert.deepEqual(fx.find(e => e.kind === 'damage' && e.who === 'eachEnemyAdjacentToTarget'), { kind: 'damage', damage: { dice: '5', type: ['fire'], auto: true }, who: 'eachEnemyAdjacentToTarget' });
    assert.equal(fx.filter(e => e.kind === 'damage' && e.damage.extra).length, 1);
  });
});

describe('S8a volume — restoreDamageWord: the Hit line that forgot the word', () => {
  it('Blood Hunger Rage and Ruinous Assault: "7[W] + Strength modifier, and …" gets the word once, in front of the comma', () => {
    assert.equal(restoreDamageWord('7[W] + Strength modifier, and the target is dazed (save ends).'), '7[W] + Strength modifier damage, and the target is dazed (save ends).');
    assert.equal(restoreDamageWord('1[W] + Strength modifier, and ongoing 5 damage (save ends).'), '1[W] + Strength modifier damage, and ongoing 5 damage (save ends).');
  });

  it('Forcing the Portal and Invocation of War: the same head in front of a teleport and in front of a next-attack rider', () => {
    assert.equal(restoreDamageWord('1[W] + Strength modifier, and you teleport the target 2 squares.'), '1[W] + Strength modifier damage, and you teleport the target 2 squares.');
    assert.equal(restoreDamageWord('2[W] + Strength modifier, and the next attack that hits the target before the end of your next turn deals extra damage equal to your Strength modifier.'), '2[W] + Strength modifier damage, and the next attack that hits the target before the end of your next turn deals extra damage equal to your Strength modifier.');
  });

  it('LEFT ALONE: Noxious Strike\'s six-ability list already says the word, and Fever Poison\'s "2[W] damage plus 5 poison damage" never lost it', () => {
    const list = '1[W] + Strength, Dexterity, Constitution, Intelligence, Wisdom, or Charisma modifier damage plus 5 poison damage.';
    assert.equal(restoreDamageWord(list), list);
    assert.equal(restoreDamageWord('2[W] damage plus 5 poison damage.'), '2[W] damage plus 5 poison damage.');
    assert.equal(restoreDamageWord('1[W] + Dexterity modifier damage, and you shift 1 square.'), '1[W] + Dexterity modifier damage, and you shift 1 square.');
  });
});

describe('S8a volume — substituteAbilityCounts: the counts the sheet already knows', () => {
  // Strength +5, Constitution +1, Dexterity +3, Intelligence +2, Wisdom –1, Charisma +4: every arithmetic below is visible.
  const A = { str: 20, con: 12, dex: 16, int: 14, wis: 8, cha: 18 };

  it('Magic Weapon and Together We Survive: "equal to your Constitution modifier or your Wisdom modifier" / "your Wisdom modifier or Charisma modifier" is the HIGHER of the two', () => {
    assert.equal(substituteAbilityCounts('each ally adjacent to you gains a power bonus to damage rolls equal to your Constitution modifier or your Wisdom modifier until the end of your next turn', A),
      'each ally adjacent to you gains a +1 power bonus to damage rolls until the end of your next turn');
    assert.equal(substituteAbilityCounts('that ally gains temporary hit points equal to your Wisdom modifier or Charisma modifier', A), 'that ally gains 4 temporary hit points');
  });

  it('Telekinetic Maul and Cloud of Daggers: "(minimum 1)" is the floor a negative modifier lands on', () => {
    assert.equal(substituteAbilityCounts('you push the target a number of squares equal to your Wisdom modifier (minimum 1)', A), 'you push the target 1 squares');
    assert.equal(substituteAbilityCounts('Any creature that enters the zone or starts its turn there takes force damage equal to your Wisdom modifier (minimum 1).', A),
      'Any creature that enters the zone or starts its turn there takes 1 force damage.');
  });

  it('Sudden Surge and Reactive Shift: "a number of squares up to your X modifier" is a cap, and a negative modifier caps at 0 rather than going backwards', () => {
    assert.equal(substituteAbilityCounts('You move a number of squares up to your Dexterity modifier (minimum 1).', A), 'You move up to 3 squares.');
    assert.equal(substituteAbilityCounts('You shift a number of squares up to your Wisdom modifier.', A), 'You shift up to 0 squares.');
  });

  it('NOT THE HIGHER: Narrow Escape\'s "equal to your Charisma modifier + your Dexterity modifier" is a SUM, not a choice — both modifiers add (rewritten by design in the fix stage: the rows stage found the sum reported, the fix stage resolved it)', () => {
    assert.equal(substituteAbilityCounts('You then teleport a number of squares equal to your Charisma modifier + your Dexterity modifier.', A), 'You then teleport 7 squares.');
    // "or" is still the choice, and "+" beside a number is still the flat add.
    assert.equal(substituteAbilityCounts('You teleport a number of squares equal to your Charisma modifier or Dexterity modifier.', A), 'You teleport 4 squares.');
    assert.equal(substituteAbilityCounts('You teleport a number of squares equal to 2 + your Dexterity modifier.', A), 'You teleport 5 squares.');
  });
});

describe('S8a volume — predicateFrom: where the forced move ends', () => {
  it('Tactical Detonation: "if the target ends its movement adjacent to one of your allies" is the ally-adjacency predicate read after the slide', () => {
    assert.deepEqual(predicateFrom('if the target ends its movement adjacent to one of your allies'), { kind: 'ally.adjacentTo', who: 'target' });
  });

  it('Bond of Censure: "If the target ends this movement adjacent to you" is measured to your own square', () => {
    assert.deepEqual(predicateFrom('if the target ends this movement adjacent to you'), { kind: 'range', is: 'adjacent' });
  });

  it("Armathor's Step: \"If you end this move adjacent to an enemy\" is the same rule with you as the mover", () => {
    assert.deepEqual(predicateFrom('if you end this move adjacent to an enemy'), { kind: 'self.adjacentTo', who: 'enemy' });
    assert.deepEqual(predicateFrom('if the target ends the pull within 3 squares of you'), { kind: 'target.within', squares: 3 });
  });

  it('NOT A PREDICATE: Oak Skewer\'s "adjacent to a solid obstacle" and Invigorating Stride\'s prohibition are not read — null', () => {
    assert.equal(predicateFrom('if the target ends this movement adjacent to a solid obstacle'), null);
    assert.equal(predicateFrom('must not end the shift adjacent to any enemy'), null);
  });

  // W8 (move.forcedSpecial): S8a asserted Warrior's Urging's fence unread because it is not a PREDICATE — true, and
  // the wrong question. "Only if it can end the pull adjacent to you" says where the pull must finish, which the
  // `forcedMove` effect has always had a field for. The row is kept and its expectation raised: the destination is
  // now on the pull it was printed for, and nothing is left reported.
  it("Warrior's Urging: \"only if it CAN end the pull adjacent to you\" is the pull's DESTINATION, not a predicate", () => {
    const r = parseEffectText('You pull the target up to 3 squares, but only if it can end the pull adjacent to you.', { ...HIT, sourceLabel: "Warrior's Urging" });
    assert.deepEqual(r.effects, [{ kind: 'forcedMove', move: 'pull', squares: 3, who: 'target', destination: 'adjacentToSelf' }]);
    assert.deepEqual(r.notAutomated, []);
  });
});

describe('S8a volume — stampMoves: "before and after the attack" is two moves, "before or after" is one', () => {
  it('Shifting Rake (Effect): "Before and after the attack, you shift 2 squares." — one shift lifted before the attack, one after', () => {
    assert.deepEqual(clean('Before and after the attack, you shift 2 squares.', { ...EFFECT, sourceLabel: 'Shifting Rake' }), [
      { kind: 'shift', squares: 2, who: 'self', timing: 'before' },
      { kind: 'shift', squares: 2, who: 'self', timing: 'after' },
    ]);
  });

  it('Spinning Blade Leap (Effect): the same rule on a speed-sized shift — "Before and after the attack, you shift your speed."', () => {
    assert.deepEqual(clean('Before and after the attack, you shift your speed.', { ...EFFECT, sourceLabel: 'Spinning Blade Leap' }), [
      { kind: 'shift', squares: 'speed', who: 'self', timing: 'before' },
      { kind: 'shift', squares: 'speed', who: 'self', timing: 'after' },
    ]);
  });

  it("NOT TWO: Ranger's Recovery's \"Before OR after the attack, you can shift half your speed.\" is ONE shift the player times", () => {
    assert.deepEqual(clean('Before or after the attack, you can shift half your speed.', { ...EFFECT, sourceLabel: "Ranger's Recovery" }), [
      { kind: 'shift', optional: true, squares: 'halfSpeed', who: 'self', timing: 'either' },
    ]);
  });

  // GAP (recorded, not pinned): Whirlwind of Blades — "Before and after the attack, you move your speed. This movement does not
  // provoke opportunity attacks from the target." stamps `noProvoke: 'target'` on the AFTER move only, so the before-stage move
  // provokes. Panther Pounce — "Before and after the attack, your beast companion can shift its speed" makes two shifts with
  // `who: 'self'`, the PC's, not the companion's (Circling Strike prints the same subject with "or" and reads it the same way).
  // assert.deepEqual(clean('Before and after the attack, you move your speed. This movement does not provoke opportunity attacks from the target.'), [
  //   { kind: 'move', squares: 'speed', who: 'self', timing: 'before' },
  //   { kind: 'move', squares: 'speed', who: 'self', timing: 'after', noProvoke: 'target' },   ← the real output
  // ]);
});

describe('S8a volume — RESTRICTIONS: the standard action the next turn does not get', () => {
  it('Kinetic Shield (Effect, augment 0): "You don\'t HAVE your normal standard action on your next turn."', () => {
    assert.deepEqual(clean("You don't have your normal standard action on your next turn.", { ...EFFECT, sourceLabel: 'Kinetic Shield' }), [
      { kind: 'restrict', forbids: ['standardActions'], text: "don't have your normal standard action", duration: 'eont', who: 'self' },
    ]);
  });

  it('NOT A RESTRICTION: the augment that GIVES the action back — Armor of Blades (augment 6) "You get your normal standard action on your next turn." restricts nothing and is reported', () => {
    const r = parseEffectText('You get your normal standard action on your next turn.', { ...EFFECT, sourceLabel: 'Armor of Blades' });
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, ['You get your normal standard action on your next turn']);
  });

  it('NOT EXPRESSED: Forceful Reversal\'s "on your turn" (the turn the interrupt happens in, not the next one) has no clock in the rule — the clause is reported whole', () => {
    const r = parseEffectText("You don't get your normal standard action on your turn.", { ...EFFECT, sourceLabel: 'Forceful Reversal' });
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, ["You don't get your normal standard action on your turn"]);
  });
});
