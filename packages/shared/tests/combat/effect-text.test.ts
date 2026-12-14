/**
 * Rider-text grammar (`shared/src/combat/effectText.ts`).
 *
 * Two things are under test: that the shapes the corpus actually prints
 * compile to the right `Effect`s, and that everything else is REPORTED
 * rather than dropped. The `not automated` block at the bottom is the
 * fail-loud contract — if a clause stops being understood it must show up
 * in `notAutomated`, never vanish.
 *
 * Run: npx tsx --test packages/shared/tests/combat/effect-text.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  parseEffectText, parseZoneText, missIsHalf, durationFrom, splitClauses, applyLevelScaling,
  scopePredicate, parseStandingModifier, applyScalingSentences, resolveBonusEquals, liftRollTable,
  type EffectTextCtx,
} from '../../src/combat/effectText.js';
import type { Effect } from '../../src/combat/types.js';

const DRAGON: EffectTextCtx = { actorName: 'Young Black Dragon', who: 'hit' };
const KOBOLD: EffectTextCtx = { actorName: 'Kobold Dragonshield', who: 'hit' };

/** Parse and assert nothing was left unexplained. */
function clean(text: string, ctx: EffectTextCtx = {}): Effect[] {
  const r = parseEffectText(text, ctx);
  assert.deepEqual(r.notAutomated, [], `unexpected notAutomated for ${JSON.stringify(text)}`);
  return r.effects;
}

function one(text: string, ctx: EffectTextCtx = {}): Effect {
  const fx = clean(text, ctx);
  assert.equal(fx.length, 1, `expected exactly one effect from ${JSON.stringify(text)}, got ${JSON.stringify(fx)}`);
  return fx[0];
}

describe('effectText — damage', () => {
  it('rolls damage with no type', () => {
    assert.deepEqual(one('2d8 + 4 damage'), { kind: 'damage', damage: { dice: '2d8+4', type: [], auto: true } });
  });

  it('reads the damage type off the expression', () => {
    assert.deepEqual(one('2d8+4 acid damage'), { kind: 'damage', damage: { dice: '2d8+4', type: ['acid'], auto: true } });
  });

  it('handles flat damage', () => {
    assert.deepEqual(one('5 damage'), { kind: 'damage', damage: { dice: '5', type: [], auto: true } });
  });

  it('handles dual-typed damage', () => {
    assert.deepEqual(one('10 fire and thunder damage'), {
      kind: 'damage', damage: { dice: '10', type: ['fire', 'thunder'], auto: true },
    });
  });

  it('reads a PC weapon expression', () => {
    assert.deepEqual(one('1[W] + Strength modifier damage'), {
      kind: 'damage', damage: { weaponDice: 1, ability: 'str', type: [], auto: true },
    });
  });

  it('reads Magic Missile\'s flat + ability effect damage', () => {
    assert.deepEqual(one('2 + Intelligence modifier force damage', { who: 'effect' }), {
      kind: 'damage', damage: { flat: 2, ability: 'int', type: ['force'], auto: true },
    });
  });

  it('reads ongoing damage', () => {
    assert.deepEqual(one('ongoing 5 acid damage (save ends)', DRAGON), {
      kind: 'ongoing', amount: 5, type: 'acid', who: 'target',
    });
  });

  it('defaults untyped ongoing damage', () => {
    assert.deepEqual(one('ongoing 10 damage (save ends)', DRAGON), {
      kind: 'ongoing', amount: 10, type: 'untyped', who: 'target',
    });
  });

  it('splashes onto adjacent creatures', () => {
    // S2b: "adjacent to the TARGET" is the target's neighbourhood, not the actor's (the who grammar).
    assert.deepEqual(one('each creature adjacent to the target takes 5 damage', DRAGON), {
      kind: 'damage', damage: { dice: '5', type: [], auto: true }, who: 'eachCreatureAdjacentToTarget',
    });
    assert.deepEqual(one('each creature adjacent to the dragon takes 5 damage', DRAGON), {
      kind: 'damage', damage: { dice: '5', type: [], auto: true }, who: 'eachAdjacentCreature',
    });
  });

  it('splashes onto the target\'s adjacent allies', () => {
    assert.deepEqual(one("each of the target's allies adjacent to the target takes 5 damage", DRAGON), {
      kind: 'damage', damage: { dice: '5', type: [], auto: true }, who: 'targetAlliesAdjacent',
    });
  });

  it('compiles a Miss line of flat typed damage', () => {
    assert.deepEqual(one('5 acid damage.', { ...DRAGON, who: 'miss' }), {
      kind: 'damage', damage: { dice: '5', type: ['acid'], auto: true },
    });
  });

  it('recognises "Half damage" as the caller\'s halfOnMiss, not an effect', () => {
    assert.equal(missIsHalf('Half damage.'), true);
    assert.equal(missIsHalf('5 acid damage.'), false);
    assert.deepEqual(clean('Half damage.', { who: 'miss' }), []);
  });
});

describe('effectText — conditions and durations', () => {
  it('save-ends condition', () => {
    assert.deepEqual(one('the target is dazed (save ends)'), {
      kind: 'condition', condition: 'dazed', duration: 'saveEnds', who: 'target',
    });
  });

  it('two conditions share one duration', () => {
    assert.deepEqual(clean('the target is slowed and weakened (save ends)'), [
      { kind: 'condition', condition: 'slowed', duration: 'saveEnds', who: 'target' },
      { kind: 'condition', condition: 'weakened', duration: 'saveEnds', who: 'target' },
    ]);
  });

  it("the actor's next turn is eont", () => {
    assert.deepEqual(one("the target is immobilized until the end of the kobold's next turn", KOBOLD), {
      kind: 'condition', condition: 'immobilized', duration: 'eont', who: 'target',
    });
  });

  it("the target's own next turn is eotnt", () => {
    assert.deepEqual(one('the target is dazed until the end of its next turn'), {
      kind: 'condition', condition: 'dazed', duration: 'eotnt', who: 'target',
    });
  });

  it('start of your next turn is sont', () => {
    assert.deepEqual(one('the target is dazed until the start of your next turn'), {
      kind: 'condition', condition: 'dazed', duration: 'sont', who: 'target',
    });
  });

  it('end of the encounter', () => {
    assert.deepEqual(one('the target is blinded until the end of the encounter'), {
      kind: 'condition', condition: 'blinded', duration: 'encounter', who: 'target',
    });
  });

  it('knocked prone', () => {
    assert.deepEqual(one('the target is knocked prone'), { kind: 'knockProne', who: 'target' });
  });

  it('falls prone', () => {
    assert.deepEqual(one('the target falls prone'), { kind: 'knockProne', who: 'target' });
  });

  it('grabbed needs no clock', () => {
    assert.deepEqual(one('the target is grabbed'), { kind: 'grab', who: 'target' });
  });

  it('dominated', () => {
    assert.deepEqual(one('the target is dominated (save ends)'), {
      kind: 'condition', condition: 'dominated', duration: 'saveEnds', who: 'target',
    });
  });

  it('stunned / petrified / restrained', () => {
    for (const c of ['stunned', 'petrified', 'restrained'] as const) {
      assert.deepEqual(one(`the target is ${c} (save ends)`), {
        kind: 'condition', condition: c, duration: 'saveEnds', who: 'target',
      });
    }
  });

  it('dying has no clock either', () => {
    assert.deepEqual(one('the target is dying'), {
      kind: 'condition', condition: 'dying', duration: 'permanent', who: 'target',
    });
  });

  it('removed from play until the start of a turn', () => {
    assert.deepEqual(one("the target is removed from play until the start of the dragon's next turn", DRAGON), {
      kind: 'removeFromPlay', duration: 'sont',
    });
  });

  it('durationFrom reads the four common phrasings', () => {
    assert.equal(durationFrom('(save ends)'), 'saveEnds');
    assert.equal(durationFrom('until the end of the encounter'), 'encounter');
    assert.equal(durationFrom('until the start of your next turn'), 'sont');
    assert.equal(durationFrom('until the end of its next turn'), 'eotnt');
    assert.equal(durationFrom('nonsense'), null);
  });
});

describe('effectText — movement', () => {
  it('pushes', () => {
    assert.deepEqual(one('the dragon pushes the target 2 squares', DRAGON), {
      kind: 'forcedMove', move: 'push', squares: 2, who: 'target',
    });
  });

  it('is pushed (passive voice)', () => {
    assert.deepEqual(one('the target is pushed 3 squares'), {
      kind: 'forcedMove', move: 'push', squares: 3, who: 'target',
    });
  });

  it('slides up to N', () => {
    assert.deepEqual(one('slides the target up to 5 squares'), {
      kind: 'forcedMove', move: 'slide', squares: 5, who: 'target',
    });
  });

  it('pulls', () => {
    assert.deepEqual(one('pulls it 2 squares'), {
      kind: 'forcedMove', move: 'pull', squares: 2, who: 'target',
    });
  });

  it('the actor shifts itself', () => {
    assert.deepEqual(one('The kobold shifts 1 square.', { ...KOBOLD, who: 'effect' }), {
      kind: 'shift', squares: 1, who: 'self',
    });
  });

  it('the target shifts', () => {
    assert.deepEqual(one('the target shifts 2 squares'), { kind: 'shift', squares: 2, who: 'target' });
  });

  it('teleports', () => {
    assert.deepEqual(one('The dragon teleports 5 squares.', { ...DRAGON, who: 'effect' }), {
      kind: 'teleport', squares: 5, who: 'self',
    });
  });
});

describe('effectText — marks, riders, healing', () => {
  it('marks until the end of the actor\'s next turn', () => {
    assert.deepEqual(one("The kobold marks the target until the end of the kobold's next turn.", { ...KOBOLD, who: 'effect' }), {
      kind: 'mark', duration: 'eont', who: 'target',
    });
  });

  it('marks (save ends)', () => {
    assert.deepEqual(one('marks the target (save ends)'), { kind: 'mark', duration: 'saveEnds', who: 'target' });
  });

  it('vulnerability with a duration', () => {
    assert.deepEqual(one('gains vulnerable 5 acid until the end of the encounter'), {
      kind: 'vulnerable', value: 5, type: 'acid', duration: 'encounter', who: 'target',
    });
  });

  it('resistance with a duration', () => {
    assert.deepEqual(one('gains resist 5 fire until the end of the encounter'), {
      kind: 'resist', value: 5, type: 'fire', duration: 'encounter', who: 'target',
    });
  });

  it('attack penalty', () => {
    assert.deepEqual(one('takes a -2 penalty to attack rolls until the end of its next turn'), {
      kind: 'attackPenalty', value: -2, duration: 'eotnt', who: 'target',
    });
  });

  it('attack bonus', () => {
    assert.deepEqual(one('The dragon gains a +2 power bonus to attack rolls until the end of your next turn', DRAGON), {
      kind: 'attackBonus', value: 2, duration: 'eont', who: 'self',
    });
  });

  it('defence bonus to all defences', () => {
    assert.deepEqual(one('You gain a +2 bonus to all defenses until the end of your next turn'), {
      kind: 'defenseBonus', bonusType: 'untyped', value: 2, which: 'all', duration: 'eont', who: 'self',
    });
  });

  it('defence bonus to named defences (Shield)', () => {
    assert.deepEqual(one('You gain a +4 power bonus to AC and Reflex until the end of your next turn'), {
      kind: 'defenseBonus', value: 4, which: ['ac', 'ref'], duration: 'eont', who: 'self',
    });
  });

  it('grants combat advantage', () => {
    assert.deepEqual(one('the target grants combat advantage until the end of your next turn'), {
      kind: 'grantCA', duration: 'eont', who: 'target',
    });
  });

  it('flat healing', () => {
    assert.deepEqual(one('The target regains 10 hit points'), { kind: 'heal', amount: 10, who: 'target' });
  });

  it('dice healing', () => {
    assert.deepEqual(one('The target regains 1d6 hit points'), { kind: 'heal', dice: '1d6', who: 'target' });
  });

  it('surge healing', () => {
    // S3 (heal.surgeValue) moved this row's contract by design: "as if it had spent a healing surge"
    // heals the surge VALUE and spends no surge (RC); `surge: true` is the spelling that spends one.
    assert.deepEqual(one('The dragon regains hit points as if it had spent a healing surge', DRAGON), {
      kind: 'heal', surge: true, noSurgeSpent: true, who: 'self',
    });
  });

  it('spend a healing surge', () => {
    assert.deepEqual(one('The target can spend a healing surge'), { kind: 'heal', surge: true, who: 'target' });
  });

  it('temporary hit points', () => {
    assert.deepEqual(one('The target gains 5 temporary hit points'), { kind: 'heal', tempHp: 5, who: 'target' });
  });
});

describe('effectText — recharge, aftereffects, end effects', () => {
  it('recharges a named power and uses it', () => {
    assert.deepEqual(one('Breath weapon recharges, and the dragon uses it.', { ...DRAGON, who: 'effect' }), {
      kind: 'rechargeOther', powerName: 'Breath weapon', use: true,
    });
  });

  it('recharges without using', () => {
    assert.deepEqual(one('Breath weapon recharges.', { ...DRAGON, who: 'effect' }), {
      kind: 'rechargeOther', powerName: 'Breath weapon',
    });
  });

  it('does not read a usage note as a recharge effect', () => {
    const r = parseEffectText('This power recharges when the dragon is first bloodied.', DRAGON);
    assert.equal(r.effects.filter(e => e.kind === 'rechargeOther').length, 0);
  });

  it('attaches an aftereffect to the ongoing it follows', () => {
    const fx = clean('ongoing 10 acid damage (save ends). Aftereffect: the target is slowed (save ends).');
    assert.equal(fx.length, 1);
    assert.deepEqual(fx[0], {
      kind: 'ongoing', amount: 10, type: 'acid', who: 'target',
      aftereffect: [{ kind: 'condition', condition: 'slowed', duration: 'saveEnds', who: 'target' }],
    });
  });

  it('attaches an aftereffect to a save-ends condition', () => {
    const fx = clean('the target is stunned (save ends). Aftereffect: the target is dazed (save ends).');
    assert.deepEqual(fx, [{
      kind: 'condition', condition: 'stunned', who: 'target',
      duration: { kind: 'saveEnds', aftereffect: [{ kind: 'condition', condition: 'dazed', duration: 'saveEnds', who: 'target' }] },
    }]);
  });

  it('Action Recovery ends its own conditions', () => {
    assert.deepEqual(one('any dazing, stunning, or dominating effect on it ends.', { ...DRAGON, who: 'trait' }), {
      kind: 'endEffects', which: ['dazed', 'stunned', 'dominated'], who: 'self',
    });
  });

  it('splits clauses on sentences and ", and" joins', () => {
    assert.deepEqual(splitClauses('2d8 + 4 damage, and ongoing 5 acid damage (save ends). The target falls prone.'),
      ['2d8 + 4 damage', 'ongoing 5 acid damage (save ends)', 'The target falls prone']);
  });
});

describe('effectText — fails loud (nothing is dropped silently)', () => {
  const notAutomated = (text: string, ctx: EffectTextCtx = {}): string[] =>
    parseEffectText(text, ctx).notAutomated;

  it('a condition with no duration is refused, not guessed', () => {
    const r = parseEffectText('the target is dazed');
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, ['the target is dazed']);
  });

  it('a numeric rider with no duration is refused', () => {
    const r = parseEffectText('gains vulnerable 5 acid');
    assert.deepEqual(r.effects, []);
    assert.equal(r.notAutomated.length, 1);
  });

  it('compiles action-denial riders (Session E: the contract has the conditions now)', () => {
    const r = parseEffectText('The target cannot take opportunity actions until the end of your next turn');
    assert.deepEqual(r.effects, [{
      kind: 'condition', condition: 'noOpportunityActions', duration: 'eont', who: 'target',
    }]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('reports the Shroud of Gloom Heal-check escape clause', () => {
    const r = parseEffectText(
      'Each target gains vulnerable 5 acid and takes a -2 penalty to attack rolls until the end of the encounter. '
      + 'A character can use a standard action to attempt a DC 10 Heal check to end this effect on himself or herself or an adjacent ally.',
      { ...DRAGON, who: 'effect' });
    assert.equal(r.effects.length, 2);
    assert.equal(r.notAutomated.length, 1);
    assert.match(r.notAutomated[0], /Heal check/);
  });

  it('reports conditional riders it cannot gate ("if it moves")', () => {
    assert.deepEqual(notAutomated('if it moves during its turn (save ends).'),
      ['if it moves during its turn (save ends)']);
  });

  it('reports attack retargeting', () => {
    const r = parseEffectText("The goblin hexer can change the attack's target to an adjacent ally of its level or lower.",
      { actorName: 'Goblin Hexer', who: 'effect' });
    assert.deepEqual(r.effects, []);
    assert.equal(r.notAutomated.length, 1);
  });

  it('reports the untimed half of a partly-parsed trait', () => {
    const r = parseEffectText(
      'The dragon can breathe underwater. In aquatic combat, it gains a +2 bonus to attack rolls against nonaquatic creatures.',
      { ...DRAGON, who: 'trait' });
    assert.deepEqual(r.effects, []);
    assert.equal(r.notAutomated.length, 2);
  });

  it('keeps the effect AND reports the unparsed tail', () => {
    const r = parseEffectText('the targeted ally can shift 2 squares and make an attack.',
      { actorName: 'Goblin Hexer', who: 'effect' });
    assert.deepEqual(r.effects, [{ kind: 'shift', optional: true, squares: 2, who: 'ally' }]);
    assert.deepEqual(r.notAutomated, ['and make an attack']);
  });

  it('reports initiative-order rules it cannot schedule', () => {
    const r = parseEffectText(
      'On an initiative of 10 + its initiative check, the dragon can use a free action to charge or to use bite.',
      { ...DRAGON, who: 'trait' });
    assert.deepEqual(r.effects, []);
    assert.ok(r.notAutomated.length >= 1);
  });

  it('a singular adjacent enemy is one creature, not all of them (Cleave)', () => {
    // Session E: `oneAdjacentEnemy` exists now — the old fail-loud note
    // ("compiled as EACH adjacent enemy") was the placeholder for it.
    const r = parseEffectText('an enemy adjacent to you takes damage equal to your Strength modifier.', { who: 'hit' });
    assert.deepEqual(r.effects, [{
      kind: 'damage', damage: { ability: 'str', type: [], auto: true }, who: 'oneAdjacentEnemy',
    }]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('"each enemy adjacent to you" still widens to every adjacent enemy', () => {
    const r = parseEffectText('each enemy adjacent to you takes damage equal to your Strength modifier.', { who: 'hit' });
    assert.deepEqual(r.effects, [{
      kind: 'damage', damage: { ability: 'str', type: [], auto: true }, who: 'eachAdjacentEnemy',
    }]);
  });
});

describe('parseZoneText', () => {
  it('compiles Vexing Cloud and reports the single-valued filter', () => {
    const z = parseZoneText(
      'all enemies within the zone take a -2 penalty to attack rolls. '
      + 'The zone grants concealment to the goblin hexer and its allies. '
      + 'The goblin hexer can sustain the zone as a minor action, moving it up to 5 squares');
    assert.equal(z.effects.attackPenalty, -2);
    assert.equal(z.effects.concealment, true);
    assert.equal(z.effects.filter, 'enemy');
    assert.equal(z.notAutomated.length, 1);
    assert.match(z.notAutomated[0], /single-valued/);
  });

  it('compiles an ally-concealment aura', () => {
    const z = parseZoneText('the gnome arcanist and all allies in the aura gain concealment.');
    assert.deepEqual(z, { effects: { concealment: true, filter: 'ally' }, notAutomated: [] });
  });

  it('compiles enter/start-of-turn damage and terrain flags', () => {
    const z = parseZoneText(
      'any creature that enters the zone or starts its turn there takes 5 fire damage. '
      + 'The zone is difficult terrain and blocks line of sight.');
    assert.equal(z.effects.difficult, true);
    assert.equal(z.effects.blocksSight, true);
    assert.deepEqual(z.effects.onEnter, [{ kind: 'damage', damage: { dice: '5', type: ['fire'], auto: true } }]);
    assert.deepEqual(z.effects.onStartTurn, [{ kind: 'damage', damage: { dice: '5', type: ['fire'], auto: true } }]);
    assert.deepEqual(z.notAutomated, []);
  });

  // S6: "creatures in the zone cannot regain hit points" is what a creature has while inside now; the row keeps
  // its purpose with prose the zone grammar cannot express.
  it('reports zone prose it cannot express', () => {
    const z = parseZoneText('The zone hums with a strange music.');
    assert.deepEqual(z.effects, {});
    assert.equal(z.notAutomated.length, 1);
  });
});

// ── Session E: the clause clusters the PC-coverage audit ranked ───────────

describe('Session E grammar — durations and scaling', () => {
  it('"until end of your next turn" (no "the") no longer defeats the clause', () => {
    assert.deepEqual(one('The target is slowed until end of your next turn.', { who: 'effect' }), {
      kind: 'condition', condition: 'slowed', duration: 'eont', who: 'target',
    });
  });

  it('"before the end of your next turn" is the same clock said forwards', () => {
    assert.equal(durationFrom('before the end of your next turn'), 'eont');
    assert.equal(durationFrom('before the start of your next turn'), 'sont');
  });

  it('a clause that is ONLY a duration retimes the effect before it', () => {
    const fx = clean('The target is dazed (save ends). The effect lasts until the end of the encounter.');
    assert.deepEqual(fx, [{ kind: 'condition', condition: 'dazed', duration: 'encounter', who: 'target' }]);
  });

  it('a bare duration with nothing to retime is dropped, never reported', () => {
    assert.deepEqual(clean('The target is knocked prone. The effect lasts until the end of the encounter.'),
      [{ kind: 'knockProne', who: 'target' }]);
  });

  it('applyLevelScaling picks the tier the character has reached', () => {
    const line = '1[W] + Strength modifier damage. Level 21: 2[W] + Strength modifier damage.';
    assert.equal(applyLevelScaling(line, 3), '1[W] + Strength modifier damage.');
    assert.equal(applyLevelScaling(line, 21), '2[W] + Strength modifier damage.');
  });

  it('a scaling tier upgrades the damage and keeps the base riders (Cleave)', () => {
    const line = '1[W] + Strength modifier damage, and an enemy adjacent to you other than the target '
      + 'takes damage equal to your Strength modifier. Level 21: 2[W] + Strength modifier damage.';
    // 0.8.330 (lane pn-damage-interrupts, Aggressive Lunge / Jarring Smash): the tier swaps the expression and keeps the
    // base's own joiner — the rider stays in its sentence (it read "…damage. an enemy adjacent…").
    assert.match(applyLevelScaling(line, 21), /^2\[W\] \+ Strength modifier damage, and an enemy adjacent to you/);
  });

  it('"Increase damage to X at 21st level" is scaling, not a gap (Thunderwave)', () => {
    const line = '1d6 + Intelligence modifier thunder damage, and you push the target 3 squares. '
      + 'Increase damage to 2d6 + Intelligence modifier at 21st level.';
    assert.match(applyLevelScaling(line, 1), /^1d6 \+ Intelligence modifier thunder damage/);
    assert.doesNotMatch(applyLevelScaling(line, 1), /21st level/);
    assert.match(applyLevelScaling(line, 21), /^2d6 \+ Intelligence modifier damage\./);
  });

  it('an en-dash penalty is read as a penalty', () => {
    assert.deepEqual(one('the target takes a –2 penalty to attack rolls until the end of your next turn'), {
      kind: 'attackPenalty', value: -2, duration: 'eont', who: 'target',
    });
  });
});

describe('Session E grammar — movement, actions and saves', () => {
  it('"Before the attack … After the attack" are qualifiers, not gaps', () => {
    // S5 (move.shiftBeforeAfter): the contract moved by design — the timing now RIDES the move (`timing`), so the
    // compiler can lift a before-the-attack move into `PowerDef.before` and the engine can run it first.
    assert.deepEqual(clean('Before the attack, you can shift 1 square. After the attack, you shift 2 squares.',
      { who: 'effect' }), [
      { kind: 'shift', optional: true, squares: 1, who: 'self', timing: 'before' },
      { kind: 'shift', squares: 2, who: 'self', timing: 'after' },
    ]);
  });

  it('a move up to your speed compiles (Rapid Advance shape)', () => {
    assert.deepEqual(one('You move up to your speed.', { who: 'effect' }), {
      kind: 'move', squares: 'speed', who: 'self',
    });
  });

  it('a non-provoking fly is a move with noProvoke', () => {
    assert.deepEqual(one('You fly 5 squares without provoking opportunity attacks.', { who: 'effect' }), {
      kind: 'move', squares: 5, mode: 'fly', noProvoke: true, who: 'self',
    });
  });

  it('shifting into the square the target left carries the destination (Tide of Iron)', () => {
    assert.deepEqual(one('You can then shift 1 square into the space the target left.', { who: 'hit' }), {
      kind: 'shift', squares: 1, destination: 'vacatedByTarget', who: 'self',
    });
  });

  it('"make a melee basic attack as a free action" is usePower', () => {
    assert.deepEqual(one('You can make a melee basic attack as a free action.', { who: 'effect' }),
      { kind: 'usePower', power: '$mba' });
    assert.deepEqual(one('You make a ranged basic attack against the triggering enemy.', { who: 'effect' }),
      { kind: 'usePower', power: '$rba', who: 'triggering' });
  });

  it('an ALLY swinging names the swinger (Hammer and Anvil)', () => {
    assert.deepEqual(one('One ally adjacent to the target can make a melee basic attack against it as a free action.',
      { who: 'hit' }), { kind: 'usePower', power: '$mba', who: 'target', by: 'ally' });
  });

  it('the TARGET swinging at someone else (Charm of Misplaced Wrath)', () => {
    // 0.8.330 (Hypnotism, Direct the Strike): "of your choice" is the USER's pick (`pick`), not the engine's for the swinger.
    assert.deepEqual(one('The target makes a melee basic attack as a free action against a creature of your choice.',
      { who: 'hit' }), { kind: 'usePower', power: '$mba', who: 'newTarget', by: 'target', pick: { side: 'creature' } });
  });

  it('Commander\'s Strike hands the swing to an ally', () => {
    assert.deepEqual(one('One of your allies can take a free action to make a melee basic attack against the target.',
      { who: 'effect' }), { kind: 'usePower', power: '$mba', who: 'target', by: 'ally' });
  });

  it('a saving throw compiles, with its bonus', () => {
    assert.deepEqual(one('The target makes a saving throw against one effect that a save can end.'),
      { kind: 'save', who: 'target' });
    // S2b: the distance rides on the subject (the who grammar) — the engine picks an ally within 5, a seat chooses.
    assert.deepEqual(one('One ally within 5 squares of you can make a saving throw with a +2 bonus.', { who: 'effect' }),
      { kind: 'save', bonus: 2, who: 'oneAllyWithin5' });
    assert.deepEqual(one('One ally can make a saving throw with a +2 bonus.', { who: 'effect' }),
      { kind: 'save', bonus: 2, who: 'ally' });
  });

  it('action denial uses the Session E conditions', () => {
    assert.deepEqual(one("The target can't shift until the end of your next turn"), {
      kind: 'condition', condition: 'cannotShift', duration: 'eont', who: 'target',
    });
  });
});

describe('Session E grammar — conditionals, marks and combat advantage', () => {
  it('a leading "if" becomes a `when` wrapper', () => {
    assert.deepEqual(one('If the target is bloodied, it is also weakened (save ends).'), {
      kind: 'when', predicate: { kind: 'target.isBloodied' },
      then: [{ kind: 'condition', condition: 'weakened', duration: 'saveEnds', who: 'target' }],
    });
  });

  it('an unknown predicate is reported without applying its rider', () => {
    const r = parseEffectText('If the target has 10 hit points or fewer, it is dazed (save ends).');
    assert.deepEqual(r.effects, []);
    assert.equal(r.notAutomated.length, 1);
    assert.match(r.notAutomated[0], /hit points/);
  });

  it('a mark rider carries the class feature from the context', () => {
    assert.deepEqual(one('The target is marked until the end of your next turn.',
      { who: 'effect', markFeature: 'combatChallenge' }), {
      kind: 'mark', duration: 'eont', feature: 'combatChallenge', who: 'target',
    });
  });

  it('divine sanction is a mark, in both voices', () => {
    assert.deepEqual(one('The target is subject to your divine sanction until the end of your next turn.'), {
      kind: 'mark', duration: 'eont', feature: 'divineSanction', who: 'target',
    });
    assert.deepEqual(one('You subject the target to your divine sanction until the end of your next turn.',
      { who: 'effect' }), {
      kind: 'mark', duration: 'eont', feature: 'divineSanction', who: 'target',
    });
  });

  it('"you gain combat advantage against the target" is the target granting it', () => {
    assert.deepEqual(one('You gain combat advantage against the target until the end of your next turn.',
      { who: 'hit' }), {
      kind: 'grantCA', duration: 'eont', who: 'target', to: 'attacker',
    });
  });

  it('"grants combat advantage to you and your allies" names the beneficiary', () => {
    assert.deepEqual(one('The target grants combat advantage to you and your allies until the end of your next turn.'), {
      kind: 'grantCA', duration: 'eont', who: 'target', to: 'ownerSide',
    });
  });

  it('a condition after an ongoing in the same clause is not swallowed (Lightning Serpent)', () => {
    assert.deepEqual(clean('the target takes ongoing 5 poison damage and is slowed (save ends both)'), [
      { kind: 'saveGroup', conditions: ['slowed'], ongoing: {amount:5,type:'poison'}, who:'target' },
    ]);
  });

  it('"one ally you can see" is an ally, not you (Lance of Faith)', () => {
    assert.deepEqual(one('One ally you can see gains a +2 power bonus to attack rolls against the target until the end of your next turn.',
      { who: 'hit' }), {kind:'modifier',modifier:{source:'power',applies:'attack',type:'power',value:2,predicate:{kind:'always'},against:{from:'target'}},duration:'eont',who:'ally',
      // 0.8.353 (T-WARLORD-C): "you can see" rides the subject — an ally out of the user's sight is not the one.
      pickRules:{sight:'userSees'}});
  });
});

describe('Session E vocabulary — timed modifiers', () => {
  it('a damage-roll bonus is a timed Modifier', () => {
    assert.deepEqual(one('You gain a +2 power bonus to damage rolls until the end of your next turn.',
      { who: 'effect', sourceLabel: 'Kord\'s Strength' }), {
      kind: 'modifier',
      modifier: { source: "Kord's Strength", applies: 'damage', type: 'power', value: 2 },
      duration: 'eont', who: 'self',
    });
  });

  it('a skill bonus names the skill, once per skill listed', () => {
    assert.deepEqual(clean('Until the end of your next turn, you gain a +2 power bonus to Insight checks and Perception checks.',
      { who: 'effect', sourceLabel: 'Astral Eyes' }), [
      { kind: 'modifier', modifier: { source: 'Astral Eyes', applies: 'skill', type: 'power', value: 2, skill: 'Insight' }, duration: 'eont', who: 'self' },
      { kind: 'modifier', modifier: { source: 'Astral Eyes', applies: 'skill', type: 'power', value: 2, skill: 'Perception' }, duration: 'eont', who: 'self' },
    ]);
  });

  it('a penalty on the target is negative and lands on the target', () => {
    assert.deepEqual(one('The target takes a -2 penalty to damage rolls (save ends).', { who: 'hit', sourceLabel: 'X' }), {
      kind: 'modifier', modifier: { source: 'X', applies: 'damage', type: 'untyped', value: -2 },
      duration: 'saveEnds', who: 'target',
    });
  });

  it('"your next attack roll" is a one-use modifier', () => {
    assert.deepEqual(one('You gain a +2 power bonus to your next attack roll before the end of your next turn.',
      { who: 'effect', sourceLabel: 'X' }), {
      kind: 'modifier', modifier: { source: 'X', applies: 'attack', type: 'power', value: 2 },
      duration: 'eont', who: 'self', oneUse: true,
    });
  });

  it('saving throws and speed have their own applies', () => {
    assert.deepEqual(one('You gain a +2 power bonus to saving throws until the end of the encounter.',
      { who: 'effect', sourceLabel: 'X' }).modifier, { source: 'X', applies: 'save', type: 'power', value: 2 });
    assert.deepEqual(one('Your speed increases by 4 until the end of your next turn.',
      { who: 'effect', sourceLabel: 'X' }).modifier, { source: 'X', applies: 'speed', type: 'untyped', value: 4 });
  });

  it('a bonus to THE (singular) damage roll is a one-shot on this attack', () => {
    // Commander's Strike: the bonus has no printed clock because it rides
    // the one swing the power hands out.
    assert.deepEqual(one('The ally gains a +2 bonus to the damage roll.', { who: 'effect', sourceLabel: 'X' }), {
      kind: 'modifier', modifier: { source: 'X', applies: 'damage', type: 'untyped', value: 2 },
      duration: 'thisTurn', who: 'ally', oneUse: true,
    });
  });

  it('a verbless bonus fragment still compiles ("with a +4 power bonus to the attack roll")', () => {
    assert.deepEqual(one('with a +4 power bonus to the attack roll', { who: 'effect', sourceLabel: 'X' }), {
      kind: 'modifier', modifier: { source: 'X', applies: 'attack', type: 'power', value: 4 },
      duration: 'thisTurn', who: 'self', oneUse: true,
    });
  });

  it('attack and defence bonuses keep their dedicated effects', () => {
    assert.equal(one('You gain a +2 power bonus to attack rolls until the end of your next turn.',
      { who: 'effect' }).kind, 'attackBonus');
    assert.equal(one('You gain a +2 power bonus to all defenses until the end of your next turn.',
      { who: 'effect' }).kind, 'defenseBonus');
  });
});

describe('Session E grammar — zones', () => {
  it('zone bookkeeping is structure, not a gap (Freezing Cloud)', () => {
    const z = parseZoneText(
      'The burst creates a zone that lasts until the end of your next turn or until you dismiss it as a minor action. '
      + 'Any creature that enters the zone or starts its turn there takes 5 cold damage '
      + '(a creature can take this damage only once per turn).');
    assert.deepEqual(z.effects.onEnter, [{ kind: 'damage', damage: { dice: '5', type: ['cold'], auto: true } }]);
    assert.deepEqual(z.effects.onStartTurn, [{ kind: 'damage', damage: { dice: '5', type: ['cold'], auto: true } }]);
    assert.deepEqual(z.notAutomated, []);
  });

  it('dual-typed zone damage keeps both types (Death Smoke)', () => {
    const z = parseZoneText(
      'The burst creates a zone that lasts until the end of your next turn. Squares in the zone are lightly obscured. '
      + 'Any creature that enters the zone or ends its turn there takes 5 necrotic and poison damage. '
      + 'A creature can take this damage only once per turn.');
    assert.equal(z.effects.concealment, true);
    assert.deepEqual(z.effects.onEnter, [{ kind: 'damage', damage: { dice: '5', type: ['necrotic', 'poison'], auto: true } }]);
    assert.deepEqual(z.notAutomated, []);
  });

  it('a zone that hands out combat advantage (Line in the Sand)', () => {
    const z = parseZoneText('Any enemy inside the zone grants combat advantage to you.');
    assert.equal(z.effects.grantCA, true);
    assert.equal(z.effects.filter, 'enemy');
    assert.deepEqual(z.notAutomated, []);
  });

  it('a zone that applies a condition on entry (Web)', () => {
    const z = parseZoneText(
      'The burst creates a zone of webs that fills the area until the end of the encounter. '
      + 'The zone is considered difficult terrain. '
      + 'Any creature that enters the zone is immobilized (save ends).');
    assert.equal(z.effects.difficult, true);
    assert.deepEqual(z.effects.onEnter, [{ kind: 'condition', condition: 'immobilized', duration: 'saveEnds' }]);
    assert.deepEqual(z.notAutomated, []);
  });
});

describe('Session E regression — a condition before an action-denial clause survives', () => {
  it('"the target is slowed and cannot shift until the end of your next turn" keeps both riders', () => {
    // GIVEN / WHEN — Steel Serpent Strike's hit line (the hero-setup unit test tripped on this)
    const r = parseEffectText('the target is slowed and cannot shift until the end of your next turn.', { who: 'hit' });
    // THEN
    const kinds = r.effects.filter(e => e.kind === 'condition').map(e => (e as { condition: string }).condition).sort();
    assert.deepEqual(kinds, ['cannotShift', 'slowed']);
    assert.deepEqual(r.notAutomated, []);
  });
});

// ── Update 1, S2a: the scope grammar and the standing modifier ────────────


describe('S2a — scopePredicate reads every scope the corpus uses', () => {
  const p = (s: string) => scopePredicate(s);

  it('attack kind, weapon and implement', () => {
    assert.deepEqual(p('with melee attacks'), { kind: 'attackType', any: ['melee'] });
    assert.deepEqual(p('with ranged weapon attacks'), { kind: 'and', all: [{ kind: 'attackType', any: ['ranged'] }, { kind: 'keyword', any: ['weapon'] }] });
    assert.deepEqual(p('with implement attacks'), { kind: 'implement' });
    assert.deepEqual(p('of weapon attacks'), { kind: 'keyword', any: ['weapon'] });
  });

  it('weapon groups, plural lists and named weapons', () => {
    assert.deepEqual(p('with a bow or crossbow'), { kind: 'weaponGroup', any: ['bow', 'crossbow'] });
    assert.deepEqual(p('with axes, hammers, or maces'), { kind: 'weaponGroup', any: ['axe', 'hammer', 'mace'] });
    assert.deepEqual(p('with weapons in the Mace group'), { kind: 'weaponGroup', any: ['mace'] });
    assert.deepEqual(p('with a two-handed hammer'), { kind: 'and', all: [{ kind: 'weaponGroup', any: ['hammer'] }, { kind: 'self.wielding', what: 'twoHanded' }] });
    assert.deepEqual(p('with a bastard sword'), { kind: 'weaponName', any: ['bastard sword'] });
    assert.deepEqual(p('with a scimitar or a double scimitar'), { kind: 'weaponName', any: ['scimitar', 'double scimitar'] });
  });

  it('power class, usage and keyword', () => {
    assert.deepEqual(p('with warlock powers'), { kind: 'power.class', any: ['warlock'] });
    assert.deepEqual(p('of your warlock and warlock paragon path attack powers'), { kind: 'power.class', any: ['warlock'] });
    assert.deepEqual(p('with at-will attack powers'), { kind: 'usage', any: ['atWill'] });
    assert.deepEqual(p('with fire and radiant powers'), { kind: 'keyword', any: ['fire', 'radiant'] });
    assert.deepEqual(p('against charm, fear, and psychic effects'), { kind: 'keyword', any: ['charm', 'fear', 'psychic'] });
  });

  it('basic attacks, opportunity attacks, charges and the defense targeted', () => {
    assert.deepEqual(p('with melee basic attacks'), { kind: 'basic', which: 'melee' });
    assert.deepEqual(p('with opportunity attacks'), { kind: 'opportunityAttack' });
    assert.deepEqual(p('when you charge'), { kind: 'charging' });
    assert.deepEqual(p('with implement attacks vs. Will'), { kind: 'and', all: [{ kind: 'implement' }, { kind: 'vsDefense', any: ['will'] }] });
  });

  it('the wield: two hands, one hand, off-hand, two weapons, a shield, a hand free', () => {
    assert.deepEqual(p('while wielding a two-handed weapon'), { kind: 'self.wielding', what: 'twoHanded' });
    assert.deepEqual(p('while wielding a melee weapon in each hand'), { kind: 'self.wielding', what: 'twoWeapons' });
    assert.deepEqual(p('when using a shield with which you are proficient'), { kind: 'self.wielding', what: 'shield' });
    assert.deepEqual(p('while you have a hand free'), { kind: 'self.wielding', what: 'handFree' });
    assert.deepEqual(p("while you aren't using a shield"), { kind: 'not', p: { kind: 'self.wielding', what: 'shield' } });
  });

  it('the armor worn', () => {
    assert.deepEqual(p('while wearing heavy armor'), { kind: 'self.armor', any: ['heavy'] });
    assert.deepEqual(p('while wearing chainmail'), { kind: 'self.armor', any: ['chainmail'] });
    assert.deepEqual(p('while you are wearing cloth armor or no armor'), { kind: 'self.armor', any: ['cloth', 'none'] });
    assert.deepEqual(p('in light armor or no armor'), { kind: 'self.armor', any: ['light', 'none'] });
  });

  it('bloodied, on either side', () => {
    assert.deepEqual(p('while you are bloodied'), { kind: 'self.bloodied' });
    assert.deepEqual(p('while you are not bloodied'), { kind: 'not', p: { kind: 'self.bloodied' } });
    assert.deepEqual(p('against bloodied enemies'), { kind: 'target.isBloodied' });
    assert.deepEqual(p('against a creature that is bloodied'), { kind: 'target.isBloodied' });
  });

  it('a condition on the target, marks and designations', () => {
    assert.deepEqual(p('against prone creatures'), { kind: 'target.has', condition: 'prone' });
    assert.deepEqual(p('against a target that is dazed'), { kind: 'target.has', condition: 'dazed' });
    assert.deepEqual(p('against enemies marked by you'), { kind: 'target.markedByMe' });
    assert.deepEqual(p('against your quarry'), { kind: 'target.designated', which: 'quarry' });
    assert.deepEqual(p('against your oath of enmity target'), { kind: 'target.designated', which: 'oath' });
    assert.deepEqual(p('against a creature affected by your warlock\'s curse'), { kind: 'target.designated', which: 'curse' });
  });

  it('adjacency, flanking, distance and allies', () => {
    assert.deepEqual(p('while you are adjacent to an ally'), { kind: 'self.adjacentTo', who: 'ally' });
    assert.deepEqual(p('when you are adjacent to at least two enemies'), { kind: 'self.adjacentTo', who: 'enemy', min: 2 });
    assert.deepEqual(p('against enemies adjacent to you'), { kind: 'range', is: 'adjacent' });
    assert.deepEqual(p('against a target that is adjacent to an ally'), { kind: 'ally.adjacentTo', who: 'target' });
    assert.deepEqual(p('when you are flanking'), { kind: 'flanking' });
    assert.deepEqual(p('against enemies within 5 squares of you'), { kind: 'target.within', squares: 5 });
    assert.deepEqual(p('while an ally is within 2 squares of you'), { kind: 'ally.within', squares: 2 });
    assert.deepEqual(p('if at least two allies are adjacent to the target'), { kind: 'alliesAdjacentToTarget', min: 2 });
  });

  it('size and creature type', () => {
    assert.deepEqual(p('against creatures larger than you'), { kind: 'target.sizeRelative', is: 'larger' });
    assert.deepEqual(p('against a creature of your size or smaller'), { kind: 'target.sizeRelative', is: 'sameOrSmaller' });
    assert.deepEqual(p('against Large or larger creatures'), { kind: 'target.size', any: ['large', 'huge', 'gargantuan'] });
    assert.deepEqual(p('against undead'), { kind: 'target.creatureType', any: ['undead'] });
    assert.deepEqual(p('against dragons'), { kind: 'target.creatureType', any: ['dragon'] });
  });

  it('clauses join with and; an unreadable part fails the whole scope (never a partial guess)', () => {
    assert.deepEqual(p('while you are wielding a two-handed weapon and you are bloodied'), { kind: 'and', all: [{ kind: 'self.wielding', what: 'twoHanded' }, { kind: 'self.bloodied' }] });
    assert.equal(p('while you are in dim light or darkness'), null);
    assert.equal(p('against any creature that has damaged you since the end of your last turn'), null);
  });

  it('"with this weapon" names the item the property belongs to', () => {
    assert.deepEqual(scopePredicate('with this weapon', 'Frost Weapon +2'), { kind: 'weaponName', any: ['Frost Weapon'] });
  });

  it('predicateFrom reaches the scope grammar too ("if you are wielding a shield", "if your attack was vs. Fortitude")', () => {
    assert.deepEqual(clean('If you are wielding a shield, the target is dazed (save ends).'), [{ kind: 'when', predicate: { kind: 'self.wielding', what: 'shield' }, then: [{ kind: 'condition', condition: 'dazed', duration: 'saveEnds', who: 'target' }] }]);
    assert.deepEqual(clean('If your attack was vs. Fortitude, the target is weakened (save ends).'), [{ kind: 'when', predicate: { kind: 'vsDefense', any: ['fort'] }, then: [{ kind: 'condition', condition: 'weakened', duration: 'saveEnds', who: 'target' }] }]);
  });
});

describe('S2a — parseStandingModifier: a bonus with a scope and no clock', () => {
  const sm = (s: string, extra: Partial<Parameters<typeof parseStandingModifier>[1]> = {}) => parseStandingModifier(s, { sourceLabel: 'X', level: 5, ...extra });
  const mods = (s: string, extra: Partial<Parameters<typeof parseStandingModifier>[1]> = {}) => sm(s, extra)?.modifiers.map(m => ({ a: m.applies, t: m.type, v: m.value, ...(m.skill ? { sk: m.skill } : {}), ...(m.defenses ? { d: m.defenses } : {}), p: m.predicate }));

  it('a scoped damage bonus', () => {
    assert.deepEqual(mods('You gain a +2 power bonus to damage rolls with melee attacks.'), [{ a: 'damage', t: 'power', v: 2, p: { kind: 'attackType', any: ['melee'] } }]);
  });

  it('a defense list, a skill list and the hybrid class-bonus spelling', () => {
    assert.deepEqual(mods('You gain a +1 racial bonus to Fortitude, Reflex, and Will.'), [{ a: 'defense', t: 'racial', v: 1, d: ['fort', 'ref', 'will'], p: { kind: 'always' } }]);
    assert.deepEqual(mods('You gain a +2 bonus to Insight checks and Streetwise checks.'), [{ a: 'skill', t: 'untyped', v: 2, sk: 'Insight', p: { kind: 'always' } }, { a: 'skill', t: 'untyped', v: 2, sk: 'Streetwise', p: { kind: 'always' } }]);
    assert.deepEqual(mods('You gain a +1 bonus to Will Defense Class Bonus.'), [{ a: 'defense', t: 'untyped', v: 1, d: ['will'], p: { kind: 'always' } }]);
  });

  it('a leading scope and a trailing scope', () => {
    assert.deepEqual(mods('While wielding a melee weapon in each hand, you gain a +1 shield bonus to AC and Reflex.'), [{ a: 'defense', t: 'shield', v: 1, d: ['ac', 'ref'], p: { kind: 'self.wielding', what: 'twoWeapons' } }]);
    assert.deepEqual(mods('You gain a +1 bonus to AC while wearing heavy armor.'), [{ a: 'defense', t: 'untyped', v: 1, d: ['ac'], p: { kind: 'self.armor', any: ['heavy'] } }]);
  });

  it('a penalty, a per-tier value and speed', () => {
    assert.deepEqual(mods('You take a -2 penalty to Stealth checks.'), [{ a: 'skill', t: 'untyped', v: -2, sk: 'Stealth', p: { kind: 'always' } }]);
    assert.deepEqual(mods('You gain a +1 per tier feat bonus to damage rolls of weapon attacks with weapons in the Mace group.', { level: 14 }), [{ a: 'damage', t: 'feat', v: 2, p: { kind: 'and', all: [{ kind: 'keyword', any: ['weapon'] }, { kind: 'weaponGroup', any: ['mace'] }] } }]);
    assert.deepEqual(mods('You gain a +1 feat bonus to speed.'), [{ a: 'speed', t: 'feat', v: 1, p: { kind: 'always' } }]);
  });

  it('saving throws scoped by keyword, by condition and the death save', () => {
    assert.deepEqual(mods('You have a +5 racial bonus to saving throws against poison.'), [{ a: 'save', t: 'racial', v: 5, p: { kind: 'keyword', any: ['poison'] } }]);
    assert.deepEqual(mods('You gain a +2 bonus to saving throws against effects that immobilize, restrain, or slow you.'), [{ a: 'save', t: 'untyped', v: 2, p: { kind: 'keyword', any: ['immobilized', 'restrained', 'slowed'] } }]);
    assert.deepEqual(mods('You gain a +2 item bonus to death saving throws.'), [{ a: 'save', t: 'item', v: 2, p: { kind: 'keyword', any: ['death'] } }]);
  });

  it('a scope the grammar cannot read is a manual toggle labelled with the text', () => {
    const r = sm('You gain a +1 bonus to all defenses while you are in dim light or darkness.');
    assert.deepEqual(r?.modifiers[0].predicate, { kind: 'manual', label: 'while you are in dim light or darkness' });
    assert.equal(r?.manual, 'while you are in dim light or darkness');
  });

  it('two bonuses in one sentence: each is its own modifier; an object the engine lacks is the residue', () => {
    const r = sm('When you charge, you gain a +2 bonus to damage and a +2 bonus to bull rush attempts.');
    assert.deepEqual(r?.modifiers.map(m => [m.applies, m.value, m.predicate]), [['damage', 2, { kind: 'charging' }]]);
    assert.equal(r?.residue, 'bull rush attempts');
  });

  it('"with this weapon" on an item property becomes the item\'s name', () => {
    assert.deepEqual(mods('You gain a +2 item bonus to damage rolls with this weapon.', { itemName: 'Frost Weapon +2' }), [{ a: 'damage', t: 'item', v: 2, p: { kind: 'weaponName', any: ['Frost Weapon'] } }]);
  });

  it('a carried scope from an earlier sentence joins the predicate', () => {
    assert.deepEqual(mods('You gain a +1 bonus to damage rolls.', { carried: { kind: 'weaponName', any: ['flail'] } }), [{ a: 'damage', t: 'untyped', v: 1, p: { kind: 'weaponName', any: ['flail'] } }]);
  });

  it('a typed bonus that "increases to" is the higher of its type', () => {
    assert.deepEqual(mods('Your power bonus to Dungeoneering checks increases to +4.'), [{ a: 'skill', t: 'power', v: 4, sk: 'Dungeoneering', p: { kind: 'always' } }]);
  });

  it('a clock, a spend, a next-roll or another subject is not a standing modifier', () => {
    assert.equal(sm('You gain a +2 power bonus to AC until the end of your next turn.'), null);
    assert.equal(sm('You can spend 1 power point to gain a +3 power bonus to the skill check.'), null);
    assert.equal(sm('You gain a +5 bonus to your next attack roll.'), null);
    assert.equal(sm('Allies adjacent to you gain a +2 bonus to saving throws.'), null);
  });
});

describe('S2a — the level-scaling spellings', () => {
  it('"This bonus increases to +2 at 11th level and +3 at 21st level."', () => {
    const t = 'You gain a +1 feat bonus to damage rolls. This bonus increases to +2 at 11th level and +3 at 21st level.';
    assert.equal(applyScalingSentences(t, 5), 'You gain a +1 feat bonus to damage rolls.');
    assert.equal(applyScalingSentences(t, 15), 'You gain a +2 feat bonus to damage rolls.');
    assert.equal(applyScalingSentences(t, 25), 'You gain a +3 feat bonus to damage rolls.');
  });

  it('"At 21st level, increase to 3[W] damage." and "At 11th level, the resistance improves to 10."', () => {
    assert.equal(applyScalingSentences('1[W] + Strength modifier damage, and the target is dazed. At 21st level, increase to 3[W] damage.', 25), '3[W] + Strength modifier damage, and the target is dazed.');
    assert.equal(applyScalingSentences('You gain resist 5 fire. At 11th level, the resistance improves to 10. At 21st level, the resistance improves to 15.', 12), 'You gain resist 10 fire.');
  });

  it('dice, hit points and an in-sentence tail', () => {
    assert.equal(applyScalingSentences('The target takes 1d6 extra damage. The extra damage increases to 2d6 at 21st level.', 21), 'The target takes 2d6 extra damage.');
    assert.equal(applyScalingSentences('You gain 5 additional hit points. These additional hit points increase to 10 at 11th level and 15 at 21st level.', 11), 'You gain 10 additional hit points.');
    assert.equal(applyScalingSentences('You gain a +1 bonus to AC, and this bonus increases to +2 at 11th level.', 11), 'You gain a +2 bonus to AC.');
  });

  it('a scaling sentence with no base value to scale stays as printed (noted downstream, never dropped)', () => {
    assert.equal(applyScalingSentences('Cantrips are minor spells. At 11th level, it increases to 2.', 11), 'Cantrips are minor spells. At 11th level, it increases to 2.');
  });
});

describe('S2a — list tails, the bonus-equals fold, roll tables and typed ability damage', () => {
  it('a list tail rides with its head; a clause after it stands alone', () => {
    assert.deepEqual(splitClauses('You gain a +1 racial bonus to Fortitude, Reflex, and Will and a +2 bonus to Religion checks.'), ['You gain a +1 racial bonus to Fortitude, Reflex, and Will', 'a +2 bonus to Religion checks']);
    assert.deepEqual(splitClauses('You gain resist 5 to acid, cold, or thunder until the end of your next turn.'), ['You gain resist 5 to acid, cold, or thunder until the end of your next turn']);
    assert.deepEqual(splitClauses('If your attack was vs. Fortitude, the target is weakened (save ends).'), ['If your attack was vs. Fortitude, the target is weakened (save ends)']);
  });

  it('"+2 power bonus to attack rolls and damage rolls until the end of the encounter" is two timed modifiers', () => {
    const fx = clean('The target gains a +2 power bonus to attack rolls and damage rolls until the end of the encounter.', { who: 'effect', sourceLabel: 'Divine Favor' });
    assert.deepEqual(fx, [
      { kind: 'attackBonus', value: 2, duration: 'encounter', who: 'target' },
      { kind: 'modifier', modifier: { source: 'Divine Favor', applies: 'damage', type: 'power', value: 2 }, duration: 'encounter', who: 'target' },
    ]);
  });

  it('"The bonus equals your Constitution modifier." folds into the bonus sentence', () => {
    assert.equal(resolveBonusEquals('You gain a bonus to damage rolls with warlock powers. The bonus equals your Constitution modifier.', { str: 10, con: 16, dex: 10, int: 10, wis: 10, cha: 10 }), 'You gain a +3 bonus to damage rolls with warlock powers.');
    assert.equal(resolveBonusEquals('Add your Wisdom modifier to your History checks.', { str: 10, con: 10, dex: 10, int: 10, wis: 14, cha: 10 }), 'You gain a +2 bonus to History checks.');
  });

  it('a roll table is lifted out whole, and S4 reads its rows into one rollTable effect', () => {
    // S4 (Phase 4, misc.rollTable) moved this row's contract by design: the table used to come back as one
    // note, and now comes back as a `rollTable` the seat resolves. What a row's own body cannot express is
    // still reported per row (fail loud) — here the damage-type half of each row.
    const t = liftRollTable("3d10 + Charisma modifier damage. Roll a d6 to determine the attack's damage type and effect. 1. Yellow: Radiant damage, and the target is dazed (save ends). 2. Red: Fire damage.");
    assert.equal(t.text, '3d10 + Charisma modifier damage.');
    assert.equal(t.note, null);
    assert.deepEqual(t.table, { die: 'd6', rows: [
      { min: 1, max: 1, label: 'Yellow', text: 'Radiant damage, and the target is dazed (save ends).' },
      { min: 2, max: 2, label: 'Red', text: 'Fire damage.' },
    ] });
    const r = parseEffectText("Roll a d6 to determine the attack's damage type and effect. 1. Yellow: Radiant damage, and the target is dazed (save ends). 2. Red: Fire damage.", { who: 'hit' });
    assert.equal(r.effects.length, 1, 'the table is one effect, never a rain of riders');
    assert.equal(r.effects[0].kind, 'rollTable');
    // 0.8.348 (D-WEAPONS): the rows' damage types are applied now (`rollTable.typesAttack`), not reported.
    assert.equal(r.notAutomated.length, 0);
  });

  it('"takes psychic damage equal to your Charisma modifier" carries its type', () => {
    // S2b: "each enemy adjacent to the TARGET" (the who grammar); "each enemy adjacent to you" stays the actor's neighbours.
    assert.deepEqual(one('Each enemy adjacent to the target takes psychic damage equal to your Charisma modifier.', { who: 'hit' }), { kind: 'damage', damage: { ability: 'cha', type: ['psychic'], auto: true }, who: 'eachEnemyAdjacentToTarget' });
    assert.deepEqual(one('Each enemy adjacent to you takes psychic damage equal to your Charisma modifier.', { who: 'hit' }), { kind: 'damage', damage: { ability: 'cha', type: ['psychic'], auto: true }, who: 'eachAdjacentEnemy' });
  });

  it('"regains hit points equal to your healing surge value" leaves no "value" behind', () => {
    // S3 (heal.surgeValue) moved this row's contract by design: healing EQUAL TO a surge value spends
    // no surge.
    assert.deepEqual(one('Your thrall regains hit points equal to your healing surge value.', { who: 'effect' }), { kind: 'heal', surge: true, noSurgeSpent: true, who: 'self' });
  });

  it('"grants resist 5 to Acid" and "resistance to necrotic damage and radiant damage equal to 5" are standing resistances on a trait', () => {
    assert.deepEqual(clean('Your Armor of Adaptable Resistance +1 grants resist 5 to Acid.', { who: 'trait' }), [{ kind: 'resist', value: 5, type: 'acid', duration: 'permanent', who: 'self' }]);
    assert.deepEqual(clean('You have resistance to necrotic damage and radiant damage equal to 5.', { who: 'trait' }), [
      { kind: 'resist', value: 5, type: 'necrotic', duration: 'permanent', who: 'self' },
      { kind: 'resist', value: 5, type: 'radiant', duration: 'permanent', who: 'self' },
    ]);
  });
});

describe('S2a — the spellings the corpus sample added', () => {
  const mods = (s: string, level = 5) => parseStandingModifier(s, { sourceLabel: 'X', level })?.modifiers.map(m => ({ a: m.applies, t: m.type, v: m.value, ...(m.skill ? { sk: m.skill } : {}), p: m.predicate }));

  it('"You gain proficiency and a +2 feat bonus to damage rolls with axes and hammers" (Dwarven Weapon Training)', () => {
    assert.deepEqual(mods('You gain proficiency and a +2 feat bonus to damage rolls with axes and hammers.'), [{ a: 'damage', t: 'feat', v: 2, p: { kind: 'weaponGroup', any: ['axe', 'hammer'] } }]);
  });

  it('a damage type or an attack kind before "damage rolls" is a keyword or kind scope', () => {
    assert.deepEqual(mods('You gain a +2 feat bonus to poison damage rolls.'), [{ a: 'damage', t: 'feat', v: 2, p: { kind: 'keyword', any: ['poison'] } }]);
    assert.deepEqual(mods('You gain a +4 bonus to melee weapon damage rolls against surprised enemies.'), [{ a: 'damage', t: 'untyped', v: 4, p: { kind: 'and', all: [{ kind: 'and', all: [{ kind: 'attackType', any: ['melee'] }, { kind: 'keyword', any: ['weapon'] }] }, { kind: 'target.has', condition: 'surprised' }] } }]);
  });

  it('"trained skill checks" is a control (the engine does not carry the trained list)', () => {
    assert.deepEqual(mods('You gain a +1 feat bonus to trained skill checks.'), [{ a: 'skill', t: 'feat', v: 1, p: { kind: 'manual', label: 'trained skill checks' } }]);
  });

  it('a class scope with its paragon-path clause', () => {
    assert.deepEqual(scopePredicate('of your warlock and warlock paragon path attack powers'), { kind: 'power.class', any: ['warlock'] });
  });

  it('"Increase this bonus to +3 at 15th level and +4 at 25th level" and "At level 5, you gain…"', () => {
    assert.equal(applyScalingSentences('You gain a +2 bonus to Will. Increase this bonus to +3 at 15th level and +4 at 25th level.', 16), 'You gain a +3 bonus to Will.');
    assert.equal(applyScalingSentences('At level 5, you gain a +2 bonus to Intimidate checks.', 4), '');
    assert.equal(applyScalingSentences('At level 5, you gain a +2 bonus to Intimidate checks.', 5), 'You gain a +2 bonus to Intimidate checks.');
  });

  it('"This increases to resist 10 necrotic at 11th level" and "to a +4 bonus at 21st level"', () => {
    assert.equal(applyScalingSentences('You gain resist 5 necrotic. This increases to resist 10 necrotic at 11th level and to resist 15 necrotic at 21st level.', 21), 'You gain resist 15 necrotic.');
    assert.equal(applyScalingSentences('You gain a +2 racial bonus to damage rolls. This increases to a +4 bonus at 21st level.', 21), 'You gain a +4 racial bonus to damage rolls.');
  });

  it('a power line\'s "Increase to 2d6 + Constitution modifier fire damage at 11th level, and to 3d6 … at 21st level" (the breath family)', () => {
    assert.equal(applyLevelScaling('1d6 + Constitution modifier fire damage. Increase to 2d6 + Constitution modifier fire damage at 11th level, and to 3d6 + Constitution modifier fire damage at 21st level.', 11), '2d6 + Constitution modifier fire damage.');
    assert.equal(applyLevelScaling('1d6 + Constitution modifier damage. Increase to +4 bonus and 2d6 + Constitution modifier damage at 11th level, and to +6 bonus and 3d6 + Constitution modifier damage at 21st level.', 25), '3d6 + Constitution modifier damage.');
  });

  it('a bare-number list tail rides with its head ("a natural roll of 18, 19, or 20")', () => {
    assert.deepEqual(splitClauses('If the target is a dragon, it scores a critical on a natural roll of 18, 19, or 20.'), ['If the target is a dragon, it scores a critical on a natural roll of 18, 19, or 20']);
  });
});
