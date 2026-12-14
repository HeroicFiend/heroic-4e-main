/**
 * S5 (Update 1, Phase 5) — the movement and targeting grammar
 * (`shared/src/combat/effectText.ts`).
 *
 * Every row parses a spelling the compendium actually prints (the card it comes from is named beside it)
 * and asserts the `Effect` / `Predicate` shape the compilers and the engine build against. The fail-loud
 * contract is the same as `effect-text.test.ts`: a clause the grammar only half understands returns what
 * it could express PLUS the leftover words, never silence.
 *
 * The first block is the contract (written with the grammar); the blocks after it are the families'
 * spellings, added in the S5 volume stage.
 *
 * Run: npx tsx --test packages/shared/tests/combat/effect-text-s5.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseEffectText, predicateFrom, scopePredicate, type EffectTextCtx } from '../../src/combat/effectText.js';
import type { Effect } from '../../src/combat/types.js';

const HIT: EffectTextCtx = { who: 'hit', sourceLabel: 'Power' };
const EFFECT: EffectTextCtx = { who: 'effect', sourceLabel: 'Power' };
const TRAIT: EffectTextCtx = { who: 'trait', sourceLabel: 'Trait' };

/** Parse and assert nothing was left unexplained. */
function clean(text: string, ctx: EffectTextCtx = EFFECT): Effect[] {
  const r = parseEffectText(text, ctx);
  assert.deepEqual(r.notAutomated, [], `unexpected notAutomated for ${JSON.stringify(text)}`);
  return r.effects;
}

function one(text: string, ctx: EffectTextCtx = EFFECT): Effect {
  const fx = clean(text, ctx);
  assert.equal(fx.length, 1, `expected exactly one effect from ${JSON.stringify(text)}, got ${JSON.stringify(fx)}`);
  return fx[0];
}

// ── The contract ──────────────────────────────────────────────────────────

describe('S5 — the movement contract: object phrases, speeds, ability counts, destinations', () => {
  it('"you teleport the target 5 squares" (Baleful Teleport) moves the TARGET, read off the object phrase', () => {
    assert.deepEqual(one('you teleport the target 5 squares', HIT), { kind: 'teleport', squares: 5, who: 'target' });
  });

  it('"You shift up to half your speed." (Timely Dodge) is a half-speed shift', () => {
    assert.deepEqual(one('You shift up to half your speed.'), { kind: 'shift', squares: 'halfSpeed', who: 'self' });
  });

  it('"You shift a number of squares equal to your Wisdom modifier and must not end the shift adjacent to any enemy." (Invigorating Stride)', () => {
    const fx = clean('You shift a number of squares equal to your Wisdom modifier and must not end the shift adjacent to any enemy. You can use your second wind.');
    assert.deepEqual(fx[0], { kind: 'shift', squares: 0, ability: 'wis', destination: 'notAdjacentToEnemies', who: 'self' });
    assert.equal(fx[1].kind, 'secondWind');
  });

  it('"You teleport the target to a square adjacent to you." (Recall Ally) has no count: as far as the destination needs', () => {
    assert.deepEqual(one('You teleport the target to a square adjacent to you.'), { kind: 'teleport', squares: 'any', destination: 'adjacentToSelf', who: 'target' });
  });

  it('"You teleport to a square adjacent to the target." (Psionic Ambush) lands beside the target', () => {
    assert.deepEqual(one('You teleport to a square adjacent to the target.'), { kind: 'teleport', squares: 'any', destination: 'adjacentToTarget', who: 'self' });
  });

  it('"to a square within 5 squares of you" (Space Vortex) is a radius around the mover', () => {
    assert.deepEqual(one('you teleport the target to a square within 5 squares of you', HIT), { kind: 'teleport', squares: 'any', destination: 'within5OfSelf', who: 'target' });
  });

  it('"You fly and land in a space adjacent to the triggering enemy. This movement doesn\'t provoke opportunity attacks." (Spirit Steed)', () => {
    assert.deepEqual(one("You fly and land in a space adjacent to the triggering enemy. This movement doesn't provoke opportunity attacks."), {
      kind: 'move', squares: 'any', mode: 'fly', destination: 'adjacentToTriggering', who: 'self', noProvoke: true,
    });
  });

  it('"You then shift into a square the target vacated." (Savage Advance) is the vacated square with no count', () => {
    assert.deepEqual(one('You then shift into a square the target vacated.'), { kind: 'shift', squares: 'any', destination: 'vacatedByTarget', who: 'self' });
  });
});

describe('S5 — swapping places', () => {
  it('"You swap places with the target." (Swarm Swap) is a shift swap', () => {
    assert.deepEqual(one('You swap places with the target.'), { kind: 'swapPlaces', mode: 'shift' });
  });

  it('"You teleport yourself and the target, swapping positions." (Dimension Swap) is a teleport swap', () => {
    assert.deepEqual(one('You teleport yourself and the target, swapping positions.'), { kind: 'swapPlaces', mode: 'teleport' });
  });

  it('"You then teleport yourself and one ally within 3 squares of you, swapping positions." (Violent Ubiquity) names the partner', () => {
    assert.deepEqual(one('You then teleport yourself and one ally within 3 squares of you, swapping positions.'), { kind: 'swapPlaces', with: 'oneAllyWithin3', mode: 'teleport' });
  });
});

describe('S5 — forced movement with a twist', () => {
  it('"You slide the enemy three squares into a square adjacent to you" (Unbalancing Parry) keeps the slide AND its destination', () => {
    const fx = clean('You slide the enemy three squares into a square adjacent to you and gain combat advantage against it until the end of your next turn.');
    assert.deepEqual(fx.find(e => e.kind === 'forcedMove'), { kind: 'forcedMove', move: 'slide', squares: 3, destination: 'adjacentToSelf', who: 'target' });
    assert.ok(fx.some(e => e.kind === 'grantCA'), 'the combat advantage survives beside it');
  });

  it('"You pull the target to a square adjacent to you." (Stroke of Doom) has no count', () => {
    assert.deepEqual(one('You pull the target to a square adjacent to you.', HIT), { kind: 'forcedMove', move: 'pull', squares: 'any', destination: 'adjacentToSelf', who: 'target' });
  });

  it('"you push the target its speed" (Craven Chorus) and "a number of squares equal to 3 + your Wisdom modifier" (Clear the Slate)', () => {
    assert.deepEqual(one('you push the target its speed', HIT), { kind: 'forcedMove', move: 'push', squares: 'speed', who: 'target' });
    assert.deepEqual(one('you slide the target a number of squares equal to 3 + your Wisdom modifier', HIT), { kind: 'forcedMove', move: 'slide', squares: 3, ability: 'wis', who: 'target' });
  });

  it('"cannot be pulled, pushed, or slid" (Flowing Magma) is one condition, not three fragments', () => {
    assert.deepEqual(one('Until the end of your next turn, you cannot be pulled, pushed, or slid.'), { kind: 'condition', condition: 'noForcedMove', duration: 'eont', who: 'self' });
  });
});

describe('S5 — timing on a move, and the no-provoke sentence', () => {
  it('"Before the attack, you teleport to a square adjacent to the target." (Relentless Stride) is timed before', () => {
    assert.deepEqual(one('Before the attack, you teleport to a square adjacent to the target.'), { kind: 'teleport', squares: 'any', destination: 'adjacentToTarget', who: 'self', timing: 'before' });
  });

  it('"Shift 1 square before or after you attack." (Nimble Strike, Special) is either', () => {
    assert.deepEqual(one('Shift 1 square before or after you attack.'), { kind: 'shift', squares: 1, who: 'self', timing: 'either' });
  });

  it('"You shift 3 squares after each attack." (Darting Grace Strike) and "After the first attack and after the second attack, you can shift 1 square." (Cruel Cage of Steel)', () => {
    assert.deepEqual(one('You shift 3 squares after each attack.'), { kind: 'shift', squares: 3, who: 'self', timing: 'afterEachAttack' });
    assert.deepEqual(one('After the first attack and after the second attack, you can shift 1 square.'), { kind: 'shift', squares: 1, optional: true, who: 'self', timing: 'afterFirstAttack' });
  });

  it('"You do not provoke an opportunity attack from the target for this movement." (Battering Ram) folds onto the move before it', () => {
    assert.deepEqual(clean('You move your speed. You do not provoke an opportunity attack from the target for this movement.'), [
      { kind: 'move', squares: 'speed', who: 'self', noProvoke: 'target' },
    ]);
  });

  it('a no-provoke sentence with no move before it stands as its own effect; one about the attack keeps its scope for the compiler', () => {
    assert.deepEqual(one("Doing so doesn't provoke opportunity attacks."), { kind: 'noProvoke', scope: 'move' });
    assert.deepEqual(one("This attack doesn't provoke opportunity attacks.", HIT), { kind: 'noProvoke', scope: 'attack' });
  });
});

describe('S5 — speeds and modes', () => {
  it('"You gain a fly speed of 8 until the end of your next turn." (Fly) is a timed fly speed', () => {
    assert.deepEqual(one('You gain a fly speed of 8 until the end of your next turn.'), { kind: 'moveMode', mode: 'fly', value: 8, duration: 'eont', who: 'self' });
  });

  it('"you gain a climb speed equal to your speed" (Spider Scuttle), "you gain phasing" (Wraithform Blast), "you ignore difficult terrain"', () => {
    assert.deepEqual(one('Until the end of your next turn, you gain a climb speed equal to your speed.'), { kind: 'moveMode', mode: 'climb', value: 'speed', duration: 'eont', who: 'self' });
    assert.deepEqual(one('Until the end of your next turn, you gain phasing.'), { kind: 'moveMode', mode: 'phasing', duration: 'eont', who: 'self' });
    assert.deepEqual(one('Until the end of your turn, you ignore difficult terrain.'), { kind: 'moveMode', mode: 'ignoreDifficultTerrain', duration: 'thisTurn', who: 'self' });
  });

  it('on a feature ("You ignore difficult terrain.", "You can hover.") the mode has no clock: a standing trait for the feature compiler', () => {
    assert.deepEqual(one('You ignore difficult terrain.', TRAIT), { kind: 'moveMode', mode: 'ignoreDifficultTerrain', who: 'self' });
    assert.deepEqual(one('You can hover.', TRAIT), { kind: 'moveMode', mode: 'hover', who: 'self' });
  });

  it('a power\'s mode with no clock at all is reported, never guessed', () => {
    const r = parseEffectText('You gain a fly speed of 6.', EFFECT);
    assert.deepEqual(r.effects, []);
    assert.equal(r.notAutomated.length, 1);
  });

  it('"cannot teleport" (Bead of Force) is a condition under the clause\'s clock', () => {
    assert.deepEqual(clean('The target is restrained and cannot teleport (save ends).', HIT).map(e => e.kind === 'condition' ? e.condition : e.kind).sort(), ['cannotTeleport', 'restrained']);
  });
});

describe('S5 — targeting: the pick, the exclusion, the same or a new target', () => {
  it('"Choose an ally within 5 squares of you. That ally …" (Divine Bodyguard shape) nests what follows on the pick', () => {
    assert.deepEqual(one('Choose an ally within 5 squares of you. That ally gains a +2 power bonus to all defenses until the end of your next turn.'), {
      kind: 'choose', who: 'oneAllyWithin5', then: [{ kind: 'defenseBonus', value: 2, which: 'all', duration: 'eont', who: 'ally' }],
    });
  });

  it('"Each enemy within 3 squares of you other than the target takes 5 fire damage." (Ruthless Slaughter shape) excludes the target', () => {
    assert.deepEqual(one('Each enemy within 3 squares of you other than the target takes 5 fire damage.', HIT), {
      kind: 'damage', damage: { dice: '5', type: ['fire'], auto: true }, who: 'eachEnemyWithin3', except: 'target',
    });
  });

  it('"Make the attack one more time against the same target or a different one." (Twin Panthers) repeats THIS power', () => {
    assert.deepEqual(one('Make the attack one more time against the same target or a different one.'), { kind: 'usePower', power: '$this', times: 1, who: 'targetOrNew' });
  });

  it('"One ally adjacent to the target can make an opportunity attack against it as a free action" (Forced Opportunity)', () => {
    assert.deepEqual(one('One ally adjacent to the target can make an opportunity attack against it as a free action.', HIT), { kind: 'usePower', power: '$mba', who: 'target', by: 'ally', opportunity: true });
  });

  it('charges: "You can make a charge attack against a different target." (Murderous Assault), "You charge and make the following attack in place of a melee basic attack." (Goring Charge)', () => {
    assert.deepEqual(one('You can make a charge attack against a different target.'), { kind: 'charge', who: 'newTarget' });
    assert.deepEqual(one('You charge and make the following attack in place of a melee basic attack.'), { kind: 'charge', following: true });
  });
});

describe('S5 — multi-hit riders and the predicates the phase adds', () => {
  it('"If both attacks hit, the target is stunned (save ends)." (Stunning Steel) is a when on the swings\' tally', () => {
    assert.deepEqual(one('If both attacks hit, the target is stunned (save ends).', HIT), {
      kind: 'when', predicate: { kind: 'attackHits', count: 'both' }, then: [{ kind: 'condition', condition: 'stunned', duration: 'saveEnds', who: 'target' }],
    });
  });

  it('the attack-count spellings', () => {
    assert.deepEqual(predicateFrom('if one attack hits'), { kind: 'attackHits', count: 'atLeastOne' });
    assert.deepEqual(predicateFrom('if at least one attack roll hits'), { kind: 'attackHits', count: 'atLeastOne' });
    assert.deepEqual(predicateFrom('if both attacks hit the same target'), { kind: 'attackHits', count: 'both' });
    assert.deepEqual(predicateFrom('if the first attack roll hits'), { kind: 'attackHits', count: 'first' });
    assert.deepEqual(predicateFrom('if two attacks hit'), { kind: 'attackHits', count: 2 });
    assert.deepEqual(predicateFrom('if all three attacks hit'), { kind: 'attackHits', count: 'all' });
    assert.deepEqual(predicateFrom('if both attacks miss'), { kind: 'attackHits', count: 'none' });
  });

  it('"have Dexterity 15 or higher" (Rain of Blows) and "no larger than one size category larger than you" (Tide of Iron)', () => {
    assert.deepEqual(scopePredicate("you're wielding a flail, a light blade, or a spear and have Dexterity 15 or higher"), {
      kind: 'and', all: [{ kind: 'weaponGroup', any: ['flail', 'light blade', 'spear'] }, { kind: 'self.ability', ability: 'dex', min: 15 }],
    });
    assert.deepEqual(predicateFrom('if it is no larger than one size category larger than you'), { kind: 'target.sizeRelative', is: 'atMostOneLarger' });
  });
});

// ── The families' corpus spellings (the S5 volume stage) ──────────────────
// One row per spelling the compendium prints, the card it comes from named in the title.

describe('S5 — move.speedAndModes: the corpus spellings', () => {
  it('"You shift half your speed." (Hunter\'s Mobility) — no "up to", and the same half-speed shift', () => {
    assert.deepEqual(one('You shift half your speed.'), { kind: 'shift', squares: 'halfSpeed', who: 'self' });
  });

  it('"You move up to half your speed." (Sudden Formation) is a move, not a shift', () => {
    assert.deepEqual(one('You move up to half your speed.'), { kind: 'move', squares: 'halfSpeed', who: 'self' });
  });

  it('"You then shift up to half your speed." (Lab Conditioning) — the leading "then" is not part of the move', () => {
    assert.deepEqual(one('You then shift up to half your speed.'), { kind: 'shift', squares: 'halfSpeed', who: 'self' });
  });

  it('"You can teleport the target 5 squares." (Sublime Transposition) and "You teleport each target 3 squares." (Astral Step)', () => {
    assert.deepEqual(one('You can teleport the target 5 squares.'), { kind: 'teleport', squares: 5, who: 'target' });
    assert.deepEqual(one('You teleport each target 3 squares.'), { kind: 'teleport', squares: 3, who: 'target' });
  });

  it('"you teleport the target 1 square" (Eye of Dawn) — the singular "square" counts the same', () => {
    assert.deepEqual(one('you teleport the target 1 square', HIT), { kind: 'teleport', squares: 1, who: 'target' });
  });

  it('"Teleport up to 5 squares." (Fey Step) and "You can immediately teleport 3 squares as a free action." (Misty Step) move the actor', () => {
    assert.deepEqual(one('Teleport up to 5 squares.'), { kind: 'teleport', squares: 5, who: 'self' });
    assert.deepEqual(one('You can immediately teleport 3 squares as a free action.'), { kind: 'teleport', squares: 3, who: 'self' });
  });

  it('"Until the end of your next turn, you gain a fly speed of 8." (Platinum Wings) — the clock in front reads the same', () => {
    assert.deepEqual(one('Until the end of your next turn, you gain a fly speed of 8.'), { kind: 'moveMode', mode: 'fly', value: 8, duration: 'eont', who: 'self' });
  });

  it('"You gain a fly speed equal to your speed until the end of your next turn." (Zephyr Wings) is the mover\'s own speed', () => {
    assert.deepEqual(one('You gain a fly speed equal to your speed until the end of your next turn.'), { kind: 'moveMode', mode: 'fly', value: 'speed', duration: 'eont', who: 'self' });
  });

  it('the other modes read the same way: a swim speed under a clock, a burrow speed standing on a feature', () => {
    assert.deepEqual(one('Until the end of your next turn, you gain a swim speed of 6.'), { kind: 'moveMode', mode: 'swim', value: 6, duration: 'eont', who: 'self' });
    assert.deepEqual(one('You gain a burrow speed of 4.', TRAIT), { kind: 'moveMode', mode: 'burrow', value: 4, who: 'self' });
  });

  it('"You fly up to 6 squares." is a move in the fly mode, not a fly speed gained', () => {
    assert.deepEqual(one('You fly up to 6 squares.'), { kind: 'move', squares: 6, mode: 'fly', who: 'self' });
  });
});

describe('S5 — move.destinationChoice: the corpus spellings', () => {
  it('"You and the target swap places." (Benign Transposition) is the shift swap in the other word order', () => {
    assert.deepEqual(one('You and the target swap places.'), { kind: 'swapPlaces', mode: 'shift' });
  });

  it('"You then teleport to a space adjacent to the target." (Sequestering Strike) — "space" and "square" are the same word here', () => {
    assert.deepEqual(one('You then teleport to a space adjacent to the target.'), { kind: 'teleport', squares: 'any', destination: 'adjacentToTarget', who: 'self' });
  });

  it('"you teleport to a square adjacent to the enemy" (Persistent Harrier) — "the enemy" is the power\'s target', () => {
    assert.deepEqual(one('you teleport to a square adjacent to the enemy', HIT), { kind: 'teleport', squares: 'any', destination: 'adjacentToTarget', who: 'self' });
  });

  it('"you teleport the target 5 squares to a square adjacent to an ally" (Dismissive Strike) keeps BOTH the count and the destination', () => {
    assert.deepEqual(one('you teleport the target 5 squares to a square adjacent to an ally', HIT), { kind: 'teleport', squares: 5, destination: 'adjacentToAlly', who: 'target' });
  });

  it('"You teleport the target to a square adjacent to an ally." (Open the Way) has no count at all', () => {
    assert.deepEqual(one('You teleport the target to a square adjacent to an ally.'), { kind: 'teleport', squares: 'any', destination: 'adjacentToAlly', who: 'target' });
  });

  it('"you can teleport the target to a square adjacent to you" (Evoker\'s Summoning) — "can" does not change the move', () => {
    assert.deepEqual(one('you can teleport the target to a square adjacent to you', HIT), { kind: 'teleport', squares: 'any', destination: 'adjacentToSelf', who: 'target' });
  });
});

describe('S5 — move.forcedSpecial: the corpus spellings', () => {
  it('"you push the target 3 squares and knock it prone" (Flailing Shove shape) is the push and the prone, both', () => {
    assert.deepEqual(clean('you push the target 3 squares and knock it prone', HIT), [
      { kind: 'forcedMove', move: 'push', squares: 3, who: 'target' },
      { kind: 'knockProne', who: 'target' },
    ]);
  });

  it('"you pull the target 2 squares into a square adjacent to you" (Feigned Opening shape) keeps the count AND the destination', () => {
    assert.deepEqual(one('you pull the target 2 squares into a square adjacent to you', HIT), { kind: 'forcedMove', move: 'pull', squares: 2, destination: 'adjacentToSelf', who: 'target' });
  });

  it('"a number of squares equal to your Charisma modifier" with no flat half is the ability alone', () => {
    assert.deepEqual(one('you slide the target a number of squares equal to your Charisma modifier', HIT), { kind: 'forcedMove', move: 'slide', squares: 0, ability: 'cha', who: 'target' });
  });

  it('"You push each enemy in the blast other than the target 3 squares." (Concussive Spike) pushes everyone but the target', () => {
    assert.deepEqual(one('You push each enemy in the blast other than the target 3 squares.', HIT), { kind: 'forcedMove', move: 'push', squares: 3, who: 'eachEnemyInArea', except: 'target' });
  });
});

describe('S5 — move.noProvoke: the corpus spellings', () => {
  it('"This movement does not provoke opportunity attacks from the target." (Bounding Escape) is scoped to the target', () => {
    assert.deepEqual(one('This movement does not provoke opportunity attacks from the target.'), { kind: 'noProvoke', scope: 'move', from: 'target' });
  });

  it('"This movement does not provoke an opportunity attack from the target." (Disruptive Stunt) — the singular reads the same', () => {
    assert.deepEqual(one('This movement does not provoke an opportunity attack from the target.'), { kind: 'noProvoke', scope: 'move', from: 'target' });
  });

  it('"You do not provoke an opportunity attack from the target of your attack." (Harrowing Swarm Captain)', () => {
    assert.deepEqual(one('You do not provoke an opportunity attack from the target of your attack.'), { kind: 'noProvoke', scope: 'move', from: 'target' });
  });

  it('"This does not provoke opportunity attacks." (Arms of the Unseen Way) has no "movement" word and is still the move\'s', () => {
    assert.deepEqual(one('This does not provoke opportunity attacks.'), { kind: 'noProvoke', scope: 'move' });
  });

  it('"You don\'t provoke opportunity attacks for leaving a square at the start of this movement." (Precise Assault)', () => {
    assert.deepEqual(one("You don't provoke opportunity attacks for leaving a square at the start of this movement."), { kind: 'noProvoke', scope: 'move' });
  });

  it('the sentence folds onto the move before it wherever that move came from (Bounding Escape\'s shift)', () => {
    assert.deepEqual(clean('You shift 3 squares. This movement does not provoke opportunity attacks from the target.'), [
      { kind: 'shift', squares: 3, who: 'self' },
    ]);
  });
});

describe('S5 — move.moveOthers: the corpus spellings', () => {
  it('"The ally shifts up to 2 squares." (Bane\'s Battle Acumen) moves the ally, not the actor', () => {
    assert.deepEqual(one('The ally shifts up to 2 squares.', HIT), { kind: 'shift', squares: 2, who: 'ally' });
  });

  it('"One ally within 5 squares of you can shift 1 square as a free action." (Righteous Judgment) names the ally by distance', () => {
    assert.deepEqual(one('One ally within 5 squares of you can shift 1 square as a free action.', HIT), { kind: 'shift', squares: 1, optional: true, who: 'oneAllyWithin5' });
  });

  it('"One ally within 5 squares of you can move up to half his or her speed as a free action." (Rabbits and Wolves) is a MOVE for that ally', () => {
    // 0.8.295: "can move" is a move the mover may decline (`optional`).
    assert.deepEqual(one('One ally within 5 squares of you can move up to half his or her speed as a free action.', HIT), { kind: 'move', squares: 'halfSpeed', who: 'oneAllyWithin5', optional: true });
  });

  it('"you slide the ally 3 squares" (Telekinetic Boost) is forced movement on an ALLY', () => {
    assert.deepEqual(one('you slide the ally 3 squares', HIT), { kind: 'forcedMove', move: 'slide', squares: 3, who: 'ally' });
  });

  it('"Each ally adjacent to you can shift 1 square." (Field of Alacrity shape) moves the whole set', () => {
    assert.deepEqual(one('Each ally adjacent to you can shift 1 square.', HIT), { kind: 'shift', squares: 1, optional: true, who: 'eachAdjacentAlly' });
  });

  it('"The target can shift 1 square as a free action." moves the TARGET of its own will', () => {
    assert.deepEqual(one('The target can shift 1 square as a free action.', HIT), { kind: 'shift', squares: 1, optional: true, who: 'target' });
  });

  it('"You teleport the ally 3 squares." moves the ally by teleport', () => {
    assert.deepEqual(one('You teleport the ally 3 squares.'), { kind: 'teleport', squares: 3, who: 'ally' });
  });
});

describe('S5 — move.shiftBeforeAfter: the corpus spellings', () => {
  it('"Before or after the attack, you can shift half your speed." (Ranger\'s Recovery) is either', () => {
    assert.deepEqual(one('Before or after the attack, you can shift half your speed.'), { kind: 'shift', squares: 'halfSpeed', optional: true, who: 'self', timing: 'either' });
  });

  it('"You shift half your speed before or after the attack." (Aspect of Disembodiment) — the clause behind the move reads the same', () => {
    assert.deepEqual(one('You shift half your speed before or after the attack.'), { kind: 'shift', squares: 'halfSpeed', who: 'self', timing: 'either' });
  });

  it('"Before the attack, you move your speed." (Precise Assault) is a full move timed before', () => {
    assert.deepEqual(one('Before the attack, you move your speed.'), { kind: 'move', squares: 'speed', who: 'self', timing: 'before' });
  });

  it('"After the attack, you shift half your speed." (Whirling Lotulis) says the Effect line\'s ordinary place out loud', () => {
    assert.deepEqual(one('After the attack, you shift half your speed.'), { kind: 'shift', squares: 'halfSpeed', who: 'self', timing: 'after' });
  });

  it('"After the attack is resolved, you shift up to half your speed as a free action." (Hit and Withdraw)', () => {
    assert.deepEqual(one('After the attack is resolved, you shift up to half your speed as a free action.'), { kind: 'shift', squares: 'halfSpeed', who: 'self', timing: 'after' });
  });

  it('"After the attack, you shift half your speed to a square adjacent to the target." (Wild Speed) keeps the destination with the timing', () => {
    assert.deepEqual(one('After the attack, you shift half your speed to a square adjacent to the target.'), { kind: 'shift', squares: 'halfSpeed', destination: 'adjacentToTarget', who: 'self', timing: 'after' });
  });
});

describe('S5 — move.vacated: the corpus spellings', () => {
  it('"You can shift 1 square into the space that the target left." (Tide of Iron)', () => {
    assert.deepEqual(one('You can shift 1 square into the space that the target left.', HIT), { kind: 'shift', squares: 1, destination: 'vacatedByTarget', optional: true, who: 'self' });
  });

  it('"You can shift 1 square into a square that the target vacated." (Charging Strike)', () => {
    assert.deepEqual(one('You can shift 1 square into a square that the target vacated.'), { kind: 'shift', squares: 1, destination: 'vacatedByTarget', optional: true, who: 'self' });
  });

  it('"You must shift to a square the target vacated." (Form of the Stalwart Master) — "must", and no count', () => {
    assert.deepEqual(one('You must shift to a square the target vacated.'), { kind: 'shift', squares: 'any', destination: 'vacatedByTarget', who: 'self' });
  });

  it('"and can shift into the space the target occupied" (Switching Leap) — "occupied" is the same square', () => {
    assert.deepEqual(one('and can shift into the space the target occupied', HIT), { kind: 'shift', squares: 'any', destination: 'vacatedByTarget', optional: true, who: 'self' });
  });

  it('"You can shift into the space it occupied." (Blood Justice) — the pronoun is the target', () => {
    assert.deepEqual(one('You can shift into the space it occupied.', HIT), { kind: 'shift', squares: 'any', destination: 'vacatedByTarget', optional: true, who: 'self' });
  });

  it('"you shift into the square the target vacated" (Savage Advance) — the definite article reads the same', () => {
    assert.deepEqual(one('you shift into the square the target vacated', HIT), { kind: 'shift', squares: 'any', destination: 'vacatedByTarget', who: 'self' });
  });
});

describe('S5 — attack.targetingRule: the corpus spellings', () => {
  it('"Choose one ally within 5 squares of you." (Sentinel Strike) — "one" and "an" pick the same way', () => {
    assert.deepEqual(one('Choose one ally within 5 squares of you. That ally can shift 2 squares as a free action.'), {
      kind: 'choose', who: 'oneAllyWithin5', then: [{ kind: 'shift', optional: true, squares: 2, who: 'ally' }],
    });
  });

  it('"Choose one enemy within 6 squares of you." (Three Winds Kick) nests the sentence after it on the pick', () => {
    assert.deepEqual(one('Choose one enemy within 6 squares of you. You teleport to a square adjacent to that enemy.'), {
      kind: 'choose', who: 'oneEnemyWithin6', then: [{ kind: 'teleport', squares: 'any', destination: 'adjacentToTarget', who: 'self' }],
    });
  });

  it('"Choose one ally within 5 squares of the target." (Drain Speed) measures from the TARGET', () => {
    assert.deepEqual(one('Choose one ally within 5 squares of the target. That ally gains 5 temporary hit points.'), {
      kind: 'choose', who: 'oneAllyWithin5OfTarget', then: [{ kind: 'heal', tempHp: 5, who: 'ally' }],
    });
  });

  it('"Choose one creature within 10 squares of you." (Calculated Acumen) and "Choose a target within 10 squares of you." (Orb of Far Seeing) are one pick', () => {
    assert.deepEqual(one('Choose one creature within 10 squares of you. You gain combat advantage against that creature until the end of your next turn.'), {
      kind: 'choose', who: 'oneCreatureWithin10', then: [{ kind: 'grantCA', duration: 'eont', who: 'target', to: 'attacker' }],
    });
    assert.deepEqual(one('Choose a target within 10 squares of you. That target takes 5 damage.'), {
      kind: 'choose', who: 'oneCreatureWithin10', then: [{ kind: 'damage', damage: { dice: '5', type: [], auto: true }, who: 'target' }],
    });
  });

  it('"Each enemy in the blast other than the target" (Howl of Fury) excludes the target from the area\'s set', () => {
    assert.deepEqual(one('Each enemy in the blast other than the target takes 5 thunder damage.', HIT), {
      kind: 'damage', damage: { dice: '5', type: ['thunder'], auto: true }, who: 'eachEnemyInArea', except: 'target',
    });
  });

  it('the exclusion rides whatever the sentence does — a shift for the allies, a prone for the neighbours', () => {
    assert.deepEqual(one('Each ally in the burst other than the target can shift 1 square.', HIT), { kind: 'shift', squares: 1, optional: true, who: 'eachAllyInArea', except: 'target' });
    assert.deepEqual(one('Each creature adjacent to the target other than the target is knocked prone.', HIT), { kind: 'knockProne', who: 'eachCreatureAdjacentToTarget', except: 'target' });
  });
});

describe('S5 — attack.freeAttackOn: the corpus spellings', () => {
  it('"Make the attack two more times against the same target or different ones." (Blood Reaper Spirit) is two more swings of THIS power', () => {
    assert.deepEqual(one('Make the attack two more times against the same target or different ones.'), { kind: 'usePower', power: '$this', times: 2, who: 'targetOrNew' });
  });

  it('"You make the attack one more time against the same target." keeps the target it had', () => {
    assert.deepEqual(one('You make the attack one more time against the same target.'), { kind: 'usePower', power: '$this', times: 1, who: 'target' });
  });

  it('"Each of your allies adjacent to the target can make an opportunity attack against it as a free action." (Forced Opportunity, Augment 4)', () => {
    assert.deepEqual(one('Each of your allies adjacent to the target can make an opportunity attack against it as a free action.', HIT), {
      kind: 'usePower', power: '$mba', who: 'target', by: 'eachAdjacentAlly', opportunity: true,
    });
  });

  it('"Each ally adjacent to the target can make an opportunity attack against it." (Anticipate Attack) — no "as a free action", the same swing', () => {
    assert.deepEqual(one('Each ally adjacent to the target can make an opportunity attack against it.', HIT), {
      kind: 'usePower', power: '$mba', who: 'target', by: 'eachAdjacentAlly', opportunity: true,
    });
  });
});

describe('S5 — attack.basicAttackWrap: the corpus spellings', () => {
  it('"You charge the triggering enemy and make the following attack in place of a melee basic attack." (Charge of the Conqueror) names its victim', () => {
    assert.deepEqual(one('You charge the triggering enemy and make the following attack in place of a melee basic attack.'), { kind: 'charge', following: true, who: 'triggering' });
  });

  it('"You then charge and make the following attack in place of a melee basic attack." (Wrathful Charge) follows the sentence before it', () => {
    assert.deepEqual(one('You then charge and make the following attack in place of a melee basic attack.'), { kind: 'charge', following: true });
  });

  it('"You charge and use the following attack in place of a melee basic attack." (Driving Gore) — "use" for "make"', () => {
    assert.deepEqual(one('You charge and use the following attack in place of a melee basic attack.'), { kind: 'charge', following: true });
  });

  it('"Make a charge attack against a creature other than the target." (Momentum Swing) charges someone else', () => {
    assert.deepEqual(one('Make a charge attack against a creature other than the target.'), { kind: 'charge', who: 'newTarget' });
  });

  it('"You make a charge attack against the same target as a free action." (Time to Die) charges the one already hit', () => {
    assert.deepEqual(one('You make a charge attack against the same target as a free action.'), { kind: 'charge', who: 'target' });
  });

  it('"The target makes a charge attack as a free action." (Provocative Order) — the TARGET charges; Fanatic Charge names its victim', () => {
    assert.deepEqual(one('The target makes a charge attack as a free action.'), { kind: 'charge', by: 'target' });
    assert.deepEqual(one('The target makes a charge attack as a free action against an enemy you choose.'), { kind: 'charge', who: 'newTarget', by: 'target' });
  });

  it('"You can make a charge attack against the target as an immediate interrupt." (Driving Force)', () => {
    assert.deepEqual(one('You can make a charge attack against the target as an immediate interrupt.'), { kind: 'charge', who: 'target' });
  });
});

describe('S5 — attack.multiHit: the corpus spellings', () => {
  it('"If two attacks hit, deal an extra 1[W] damage." and "If all three attacks hit, deal an extra 2[W] damage." (Manticore\'s Volley)', () => {
    assert.deepEqual(one('If two attacks hit, deal an extra 1[W] damage.', HIT), {
      kind: 'when', predicate: { kind: 'attackHits', count: 2 },
      then: [{ kind: 'damage', damage: { weaponDice: 1, type: [], auto: true, extra: true }, who: 'target' }],
    });
    assert.deepEqual(one('If all three attacks hit, deal an extra 2[W] damage.', HIT), {
      kind: 'when', predicate: { kind: 'attackHits', count: 'all' },
      then: [{ kind: 'damage', damage: { weaponDice: 2, type: [], auto: true, extra: true }, who: 'target' }],
    });
  });

  it('"If both attack rolls hit, the target is dazed (save ends)." (Prescient Boon) — "attack rolls" for "attacks"', () => {
    assert.deepEqual(one('If both attack rolls hit, the target is dazed (save ends).', HIT), {
      kind: 'when', predicate: { kind: 'attackHits', count: 'both' },
      then: [{ kind: 'condition', condition: 'dazed', duration: 'saveEnds', who: 'target' }],
    });
  });

  it('"If one attack roll hits, the target takes 5 extra damage." (Pain to Pleasure) is at least one', () => {
    assert.deepEqual(one('If one attack roll hits, the target takes 5 extra damage.', HIT), {
      kind: 'when', predicate: { kind: 'attackHits', count: 'atLeastOne' },
      then: [{ kind: 'damage', damage: { flat: 5, type: [], auto: true, extra: true }, who: 'target' }],
    });
  });

  it('"If the second attack roll hits, the target is knocked prone." (Thunderstorm Rage) names the swing', () => {
    assert.deepEqual(one('If the second attack roll hits, the target is knocked prone.', HIT), {
      kind: 'when', predicate: { kind: 'attackHits', count: 'second' }, then: [{ kind: 'knockProne', who: 'target' }],
    });
  });

  it('"If one attack hits, the target is immobilized (save ends)." (Stunning Steel) is the same tally read the other way', () => {
    assert.deepEqual(one('If one attack hits, the target is immobilized (save ends).', HIT), {
      kind: 'when', predicate: { kind: 'attackHits', count: 'atLeastOne' },
      then: [{ kind: 'condition', condition: 'immobilized', duration: 'saveEnds', who: 'target' }],
    });
  });

  it('"If both attacks miss, you can shift 1 square." (Leonine Surge) — the rider on nothing landing', () => {
    assert.deepEqual(one('If both attacks miss, you can shift 1 square.', HIT), {
      kind: 'when', predicate: { kind: 'attackHits', count: 'none' }, then: [{ kind: 'shift', optional: true, squares: 1, who: 'self' }],
    });
  });
});
