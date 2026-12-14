/**
 * S4 (Update 1, Phase 4) — the resources, usage, pools and consumables grammar
 * (`shared/src/combat/effectText.ts`).
 *
 * Every row parses a spelling the compendium actually prints (the card it comes from is named beside it)
 * and asserts the `Effect` / `UsageRule` / `Predicate` shape stage 2 (the compilers) and stage 3 (the
 * engine) build against. The fail-loud contract is the same as `effect-text.test.ts` and
 * `effect-text-s3.test.ts`: a clause the grammar only half understands returns what it could express PLUS
 * the leftover words, never silence.
 *
 * Run: npx tsx --test packages/shared/tests/combat/effect-text-s4.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseEffectText, parseUsageRule, predicateFrom, type EffectTextCtx } from '../../src/combat/effectText.js';
import type { Effect } from '../../src/combat/types.js';

const HIT: EffectTextCtx = { who: 'hit', sourceLabel: 'Power' };
const EFFECT: EffectTextCtx = { who: 'effect', sourceLabel: 'Power' };
const MISS: EffectTextCtx = { who: 'miss', sourceLabel: 'Power' };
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

// ── resource.usage: the use is refunded ───────────────────────────────────

describe('S4 — resource.usage: a power whose use is not spent', () => {
  it('"The power is not expended." (Delusions of Loyalty, Miss) refunds this power\'s use', () => {
    assert.deepEqual(one('The power is not expended.', MISS), { kind: 'notExpended', which: 'this' });
  });

  it('"The power isn\'t expended." (Symbol of Prayers Recovered +4) is the same rule, contracted', () => {
    assert.deepEqual(one("The power isn't expended."), { kind: 'notExpended', which: 'this' });
  });

  it('"That power is not expended." (Staff of Power +5) points at the power an earlier clause named', () => {
    assert.deepEqual(one('That power is not expended.'), { kind: 'notExpended', which: 'named' });
  });

  it('"The triggering ally\'s attack is not expended." (No Gambit Is Wasted) refunds the TRIGGERING use', () => {
    assert.deepEqual(one("The triggering ally's attack is not expended."), { kind: 'notExpended', which: 'triggering' });
  });

  it('"If this attack drops a target to 0 hit points, the power is not expended." (Dreadtheft) is a kill refund', () => {
    assert.deepEqual(one('If this attack drops a target to 0 hit points, the power is not expended.', HIT),
      { kind: 'notExpended', which: 'this', when: 'kill' });
  });

  it('"If this attack reduces the target to 0 hit points, this power is not expended." (Sustaining Strike) reads "reduces" the same way', () => {
    assert.deepEqual(one('If this attack reduces the target to 0 hit points, this power is not expended.', HIT),
      { kind: 'notExpended', which: 'this', when: 'kill' });
  });

  it('"If the attack misses, this power is not expended." (Just Punishment) is a miss refund', () => {
    assert.deepEqual(one('If the attack misses, this power is not expended.'),
      { kind: 'notExpended', which: 'this', when: 'miss' });
  });

  it('"If the attack hits, this power is not expended." (Flattening Charge, Bravura Presence) is a hit refund', () => {
    assert.deepEqual(one('If the attack hits, this power is not expended.'),
      { kind: 'notExpended', which: 'this', when: 'hit' });
  });

  it('"misses every target" (Speaker of Prophecy) is the Reliable window, not a single miss', () => {
    assert.deepEqual(one('When an encounter attack power misses every target, the power is not expended.', TRAIT),
      { kind: 'notExpended', which: 'this', when: 'allMiss' });
  });
});

// ── resource.usage: a spent power comes back ──────────────────────────────

describe('S4 — resource.usage: regaining the use of a power', () => {
  it('"You regain the use of this power." (Oath of Enmity) names the power the text is on', () => {
    assert.deepEqual(one('You regain the use of this power.'), { kind: 'regainPower', which: 'this', who: 'self' });
  });

  it('"the use of a fighter encounter attack power" (Fighter\'s Recovery) carries class, usage and kind', () => {
    assert.deepEqual(one('You regain the use of a fighter encounter attack power you have used during this encounter.'),
      { kind: 'regainPower', which: 'any', usage: ['encounter'], powerKind: 'attack', className: 'fighter', who: 'self' });
  });

  it('"the use of an expended encounter power" (Orb of Invasive Fortune) leaves the kind open', () => {
    assert.deepEqual(one('You regain the use of an expended encounter power.'),
      { kind: 'regainPower', which: 'any', usage: ['encounter'], who: 'self' });
  });

  it('"one martial encounter attack power that you have expended" (Sign of Hope) reads the SOURCE as a keyword', () => {
    assert.deepEqual(one('You regain one martial encounter attack power that you have expended.'),
      { kind: 'regainPower', which: 'any', usage: ['encounter'], powerKind: 'attack', keyword: ['martial'], who: 'self' });
  });

  it('"a daily utility power you have used today" (Never at a Loss) reads utility as the kind', () => {
    assert.deepEqual(one('You regain the use of a daily utility power you have used today.'),
      { kind: 'regainPower', which: 'any', usage: ['daily'], powerKind: 'utility', who: 'self' });
  });

  it('"one arcane power you have already used" (Shape Magic) has no usage window of its own', () => {
    assert.deepEqual(one('You regain one arcane power you have already used.'),
      { kind: 'regainPower', which: 'any', keyword: ['arcane'], who: 'self' });
  });

  it('"the recharge fails" (Orb of Invasive Fortune) is not a power recharging', () => {
    const r = parseEffectText('Instead, the recharge fails and you regain the use of an expended encounter power.', EFFECT);
    assert.deepEqual(r.effects, [{ kind: 'regainPower', which: 'any', usage: ['encounter'], who: 'self' }]);
  });

  it('"Gain one additional use of Channel Divinity for this encounter." (Crusader\'s Weapon +2)', () => {
    assert.deepEqual(one('Gain one additional use of Channel Divinity for this encounter.'),
      { kind: 'extraUse', power: 'channel divinity', scope: 'encounter', who: 'self' });
  });

  it('"Gain an additional use of your healing word power for this encounter." (Star of Corellon +2)', () => {
    assert.deepEqual(one('Gain an additional use of your healing word power for this encounter.'),
      { kind: 'extraUse', power: 'healing word', scope: 'encounter', who: 'self' });
  });

  it('"Each target regains the use of his or her second wind" (Divine Vigor) stays the second-wind rule', () => {
    assert.deepEqual(one('Each target regains the use of his or her second wind.'),
      { kind: 'secondWind', mode: 'regain', who: 'target' });
  });
});

// ── resource.usage: the usage sentence itself ─────────────────────────────

describe('S4 — resource.usage: parseUsageRule reads the Special line', () => {
  it('"twice per encounter, but only once per round" (Healing Word, Inspiring Word, Majestic Word)', () => {
    assert.deepEqual(parseUsageRule('You can use this power twice per encounter, but only once per round.'),
      { per: 'encounter', uses: 2, oncePerRound: true });
  });

  it('"three times per encounter" at 16th level (Ardent Surge, Healing Spirit)', () => {
    assert.deepEqual(parseUsageRule('At 16th level, you can use this power three times per encounter, but only once per round.'),
      { per: 'encounter', uses: 3, oncePerRound: true });
  });

  it('"up to twice per encounter" ([Boon] Variable Resistance) is the same count', () => {
    assert.deepEqual(parseUsageRule('You can use this power up to twice per encounter.'), { per: 'encounter', uses: 2 });
  });

  it('"twice per day" (Call Celestial Steed) names the day window', () => {
    assert.deepEqual(parseUsageRule('You can use this power twice per day.'), { per: 'day', uses: 2 });
  });

  it('"a number of times per day equal to your Wisdom modifier (minimum 1)" (Lay on Hands, Virtue\'s Touch)', () => {
    assert.deepEqual(parseUsageRule('You can use this power a number of times per day equal to your Wisdom modifier (minimum 1), but only once per round.'),
      { per: 'day', usesAbility: 'wis', oncePerRound: true });
  });

  it('"Twice per encounter but only once per turn" (Skald\'s Aura) is the turn-scoped limit', () => {
    assert.deepEqual(parseUsageRule('Twice per encounter but only once per turn, you or any ally in the aura can use a minor action to spend a healing surge.'),
      { per: 'encounter', uses: 2, oncePerTurn: true });
  });

  it('a usage rule about ANOTHER power (Level 10 Knight Hospitaler Feature) is not this power\'s usage — fail loud', () => {
    assert.equal(parseUsageRule('You can use shield of devotion twice per encounter.'), null);
  });

  it('an ordinary rider is not a usage sentence', () => {
    assert.equal(parseUsageRule('The target is dazed until the end of your next turn.'), null);
  });
});

// ── resource.actionEconomy: extra actions ─────────────────────────────────

describe('S4 — resource.actionEconomy: an action the subject gains', () => {
  it('"You gain an extra move action this turn." (Alien Insight) lands in the action pool', () => {
    assert.deepEqual(one('You gain an extra move action this turn.'), { kind: 'regainAction', action: 'move', who: 'self' });
  });

  it('"You gain an extra standard action during your next turn." (The Deluvian Hourglass) belongs to the NEXT turn', () => {
    assert.deepEqual(one('You gain an extra standard action during your next turn.'),
      { kind: 'regainAction', action: 'standard', when: 'nextTurn', who: 'self' });
  });

  it('"You gain a move action that you must use before the end of your turn." (Quicksilver Blade +1) needs no "extra"', () => {
    assert.deepEqual(one('You gain a move action that you must use before the end of your turn.'),
      { kind: 'regainAction', action: 'move', who: 'self' });
  });

  it('"an extra standard action that you must spend before the end of your next turn" (Gem of Valor) is gained now', () => {
    assert.deepEqual(one('You gain an extra standard action that you must spend before the end of your next turn.'),
      { kind: 'regainAction', action: 'standard', who: 'self' });
  });

  it('"you gain an extra standard action during your current turn" (Diligent Reaping) rides its kill condition', () => {
    const r = parseEffectText('If the attack reduces the target to 0 hit points, you gain an extra standard action during your current turn.', EFFECT);
    assert.deepEqual(r.effects, []);
    // The kill condition is an outcome of the swing, not a state of the actor: it is reported, never assumed.
    assert.ok(r.notAutomated.some(n => n.includes('If the attack reduces')));
  });
});

// ── resource.actionEconomy: a cost, and what paying it does ───────────────

describe('S4 — resource.actionEconomy: a cost phrase is the COST, not an action to take now', () => {
  it('"you can take a minor action to restore 10 hit points to one ally within 2 squares of you" (Beacon of Penance)', () => {
    assert.deepEqual(one('Once per round until the end of the encounter, you can take a minor action to restore 10 hit points to one ally within 2 squares of you.'), {
      kind: 'grantedAction', action: 'minor',
      effects: [{ kind: 'heal', amount: 10, who: 'oneAllyWithin2' }],
      duration: 'encounter', oncePerRound: true, who: 'self',
    });
  });

  it('"until the end of your turn, you can use your second wind as a minor action" (Frantic Recovery) is the COST, not "use it now"', () => {
    // S3 left this shape compiling as an immediate second wind (the Phase 4 gap named in the S3 notes).
    assert.deepEqual(one('Until the end of your turn, you can use your second wind as a minor action.'), {
      kind: 'grantedAction', action: 'minor',
      effects: [{ kind: 'secondWind', mode: 'use', who: 'self' }],
      duration: 'thisTurn', who: 'self',
    });
  });

  it('with NO clock the same words are still the action to take now (Platinum Blood Smite) — the S3 contract holds', () => {
    assert.deepEqual(one('You or an ally within 5 squares of you can use second wind as a free action.'),
      { kind: 'secondWind', mode: 'use', asAction: 'free', who: 'oneAllyOrSelfWithin5' });
  });

  it('and a free action granted to an ally is still the swing itself (Commander\'s Strike) — the Session E contract holds', () => {
    assert.deepEqual(one('One of your allies can take a free action to make a melee basic attack against the target.'),
      { kind: 'usePower', power: '$mba', who: 'target', by: 'ally' });
  });

  it('"you can take a free action to teleport up to 5 squares" under a clock is a standing option (Shadow Leap)', () => {
    assert.deepEqual(one('Until the end of the encounter, you can take a free action to teleport up to 5 squares.'), {
      kind: 'grantedAction', action: 'free',
      effects: [{ kind: 'teleport', squares: 5, who: 'self' }],
      duration: 'encounter', who: 'self',
    });
  });
});

// ── resource.powerPoints ──────────────────────────────────────────────────

describe('S4 — resource.powerPoints: the psionic pool', () => {
  it('"You regain 2 power points." (Alien Insight) adds to the pp pool', () => {
    assert.deepEqual(one('You regain 2 power points.'), { kind: 'poolChange', pool: 'pp', change: 2, who: 'self' });
  });

  it('"You regain 1 power point." (Psychic Leech) reads the singular', () => {
    assert.deepEqual(one('You regain 1 power point.'), { kind: 'poolChange', pool: 'pp', change: 1, who: 'self' });
  });

  it('"You regain 6 power points." (Vitality Theft)', () => {
    assert.deepEqual(one('You regain 6 power points.'), { kind: 'poolChange', pool: 'pp', change: 6, who: 'self' });
  });

  it('"you lose 2 power points" spends from the same pool', () => {
    assert.deepEqual(one('You lose 2 power points.'), { kind: 'poolChange', pool: 'pp', change: -2, who: 'self' });
  });

  it('"you may spend 1 power point to deal 1d6 extra radiant damage" (Brilliant Overload) is a point COST', () => {
    assert.deepEqual(one('You may spend 1 power point to deal 1d6 extra radiant damage.'), {
      kind: 'grantedAction', pool: 'pp', points: 1,
      effects: [{ kind: 'damage', damage: { dice: '1d6', type: ['radiant'], auto: true, extra: true }, who: 'target' }],
      who: 'self',
    });
  });

  it('a point cost whose purchase the grammar cannot read spends nothing (Psionic Skill) — fail loud', () => {
    const r = parseEffectText('In addition, you can spend 1 power point to gain a +3 power bonus to the skill check.', TRAIT);
    assert.deepEqual(r.effects, []);
    assert.equal(r.notAutomated.length, 1);
    assert.match(r.notAutomated[0], /power point/);
  });
});

// ── resource.pactBoon ─────────────────────────────────────────────────────

describe('S4 — resource.pactBoon: the boon body and the designation prose', () => {
  it('"You immediately gain temporary hit points equal to your level." (Dark One\'s Blessing)', () => {
    assert.deepEqual(one('You immediately gain temporary hit points equal to your level.'),
      { kind: 'heal', asTempHp: true, level: 1, who: 'self' });
  });

  it('"You can immediately teleport 3 squares as a free action." (Misty Step)', () => {
    assert.deepEqual(one('You can immediately teleport 3 squares as a free action.'),
      { kind: 'teleport', squares: 3, who: 'self' });
  });

  it('"Soul Feast: you gain temporary hit points equal to your Constitution modifier" is the same amount grammar', () => {
    assert.deepEqual(one('You gain temporary hit points equal to your Constitution modifier.'),
      { kind: 'heal', asTempHp: true, ability: 'con', who: 'self' });
  });

  it('"an enemy under your Warlock\'s Curse" (Dark One\'s Blessing, Misty Step, Fate of the Void) is a designation predicate', () => {
    assert.deepEqual(predicateFrom("an enemy under your Warlock's Curse"), { kind: 'target.designated', which: 'curse' });
  });

  it('"a creature cursed by you" (Tyrannical Threat) and "an enemy cursed by you" (Caiphon\'s Leap)', () => {
    assert.deepEqual(predicateFrom('a creature cursed by you'), { kind: 'target.designated', which: 'curse' });
    assert.deepEqual(predicateFrom('an enemy cursed by you'), { kind: 'target.designated', which: 'curse' });
  });

  it('"a target affected by your Warlock\'s Curse" (Pact Sword +1)', () => {
    assert.deepEqual(predicateFrom("a target affected by your Warlock's Curse"), { kind: 'target.designated', which: 'curse' });
  });

  it('"your oath of enmity target" (Blessing of Vengeance) and "your quarry"', () => {
    assert.deepEqual(predicateFrom('your oath of enmity target'), { kind: 'target.designated', which: 'oath' });
    assert.deepEqual(predicateFrom('your quarry'), { kind: 'target.designated', which: 'quarry' });
  });

  it('"You can designate the nearest enemy to you that you can see as your quarry." (Hunter\'s Quarry) designates', () => {
    assert.deepEqual(one('You can designate the nearest enemy to you that you can see as your quarry.'),
      { kind: 'designate', which: 'quarry', who: 'target' });
  });

  it('the restated curse rules are the engine\'s own and apply nothing (Warlock\'s Curse)', () => {
    for (const s of [
      'A cursed enemy is more vulnerable to your attacks.',
      'If you hit a cursed enemy with an attack, you deal extra damage.',
      'You decide whether to apply the extra damage after making the damage roll.',
      'You can deal this extra damage only once per turn.',
      "A Warlock's Curse remains in effect until the end of the encounter or until the cursed enemy is defeated.",
      "Once per turn as a minor action, you can place a Warlock's Curse on the enemy nearest to you that you can see.",
      "You can't place a Warlock's Curse on a creature that is already affected by your or another character's Warlock's Curse.",
      'As you advance in level, your extra damage increases.',
    ]) {
      const r = parseEffectText(s, TRAIT);
      assert.deepEqual(r.effects, [], s);
      assert.deepEqual(r.notAutomated, [], s);
    }
  });

  it('the restated quarry rules are the engine\'s own too (Hunter\'s Quarry)', () => {
    for (const s of [
      'You can designate one enemy as your quarry at a time.',
      'The hunter\'s quarry effect remains active until the end of the encounter, until the quarry is defeated.',
      'If you have dealt Hunter\'s Quarry damage since the start of your turn, you cannot deal it again until the start of your next turn.',
      'If you can make multiple attacks in a round, you decide which attack to apply the extra damage to after all the attacks are rolled.',
    ]) {
      const r = parseEffectText(s, TRAIT);
      assert.deepEqual(r.effects, [], s);
      assert.deepEqual(r.notAutomated, [], s);
    }
  });
});

// ── skill.check ───────────────────────────────────────────────────────────

describe('S4 — skill.check: a skill check inside a power', () => {
  it('"You can make an Intimidate check against an enemy\'s Will defense." (Quickened Coercion) with its success branch', () => {
    assert.deepEqual(one('You can make an Intimidate check against an enemy\'s Will defense. If you succeed, you gain combat advantage against that enemy until the end of your next turn.'), {
      kind: 'skillCheck', skill: 'Intimidate', vs: 'will', who: 'self',
      success: [{ kind: 'grantCA', duration: 'eont', who: 'target', to: 'attacker' }],
    });
  });

  it('"Make a Bluff check opposed by the target\'s passive Insight." (Hellish Gaze) is an opposed check', () => {
    assert.deepEqual(one("Make a Bluff check opposed by the target's passive Insight. If the check succeeds, you can push the target 1 square."), {
      kind: 'skillCheck', skill: 'Bluff', opposedBy: { skill: 'Insight', passive: true }, who: 'self',
      success: [{ kind: 'forcedMove', move: 'push', squares: 1, who: 'target' }],
    });
  });

  it('"opposed by the target\'s Insight check" (Quick Change) reads the active spelling', () => {
    assert.deepEqual(one("Make a Bluff check opposed by the target's Insight check."),
      { kind: 'skillCheck', skill: 'Bluff', opposedBy: { skill: 'Insight' }, who: 'self' });
  });

  it('"must make a DC 11 Acrobatics check or fall prone" (Water to Ice) carries its failure branch', () => {
    assert.deepEqual(one('A creature that enters a square of this ice or starts its turn there must make a DC 11 Acrobatics check or fall prone.'), {
      kind: 'skillCheck', skill: 'Acrobatics', dc: 11, failure: [{ kind: 'knockProne', who: 'target' }], who: 'self',
    });
  });

  it('a DC the sheet has to work out is carried as written (Walls of Hestavar)', () => {
    assert.deepEqual(one('It can be climbed with an Athletics check (DC 20 + one-half your level).'),
      { kind: 'skillCheck', skill: 'Athletics', dcText: '20 + one-half your level', who: 'target' });
  });

  it('a branch with no check before it is reported, never applied (fail loud)', () => {
    const r = parseEffectText('If the check succeeds, you gain combat advantage against the target.', EFFECT);
    assert.deepEqual(r.effects, []);
    assert.equal(r.notAutomated.length, 1);
  });
});

// ── misc.rollTable ────────────────────────────────────────────────────────

describe('S4 — misc.rollTable: a table the seat resolves', () => {
  it('"Roll a d6 …" with 1-2 / 3-4 / 5-6 rows (Cosmos Call) is one effect beside the damage', () => {
    const r = parseEffectText("2d8 + Charisma modifier psychic damage. Roll a d6 to determine the attack's additional benefit. 1-2: The target takes ongoing 5 radiant damage (save ends). 3-4: The target is slowed (save ends). 5-6: The target is dazed (save ends).", HIT);
    assert.deepEqual(r.notAutomated, []);
    const table = r.effects.find(e => e.kind === 'rollTable');
    assert.deepEqual(table, {
      kind: 'rollTable', die: 'd6', rows: [
        { min: 1, max: 2, text: 'The target takes ongoing 5 radiant damage (save ends).', effects: [{ kind: 'ongoing', amount: 5, type: 'radiant', who: 'target' }] },
        { min: 3, max: 4, text: 'The target is slowed (save ends).', effects: [{ kind: 'condition', condition: 'slowed', duration: 'saveEnds', who: 'target' }] },
        { min: 5, max: 6, text: 'The target is dazed (save ends).', effects: [{ kind: 'condition', condition: 'dazed', duration: 'saveEnds', who: 'target' }] },
      ],
    });
    assert.ok(r.effects.some(e => e.kind === 'damage'), 'the damage before the table still lands');
  });

  it('"Roll a d4 …" with "1. …" rows (Alien Insight) reads each row\'s own body', () => {
    assert.deepEqual(one("Roll a d4 to determine the power's effect. 1. You gain an extra move action this turn. 2. You gain a +2 power bonus to all defenses until the end of your next turn. 4. You regain 2 power points."), {
      kind: 'rollTable', die: 'd4', rows: [
        { min: 1, max: 1, text: 'You gain an extra move action this turn.', effects: [{ kind: 'regainAction', action: 'move', who: 'self' }] },
        { min: 2, max: 2, text: 'You gain a +2 power bonus to all defenses until the end of your next turn.', effects: [{ kind: 'defenseBonus', value: 2, which: 'all', duration: 'eont', who: 'self' }] },
        { min: 4, max: 4, text: 'You regain 2 power points.', effects: [{ kind: 'poolChange', pool: 'pp', change: 2, who: 'self' }] },
      ],
    });
  });

  it('a row printed as "1-2:" after a clock sentence (Uncontrolled Fury) still joins the table', () => {
    // 0.8.331 review (fix-grammar-1003 #4) moved this row's contract by design: the roll is made "at the start of each of
    // the target's turns", not on the use, so the table is HELD — its rows are found (never riders of the use) and said
    // with the roll sentence; nothing rolls now. It had rolled once on the use.
    const r = parseEffectText("Until this condition ends, roll a d6 at the start of each of the target's turns. 1-2: The target takes 10 psychic damage.", EFFECT);
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, ['d6 1–2: The target takes 10 psychic damage', "Until this condition ends, roll a d6 at the start of each of the target's turns"]);
  });

  it('"On a roll of 6, …" joins the die the sentence before it rolled (Clockwork Bomb)', () => {
    const r = parseEffectText('Each round, at the start of your turn, move the clockwork bomb one square in a direction of your choosing and roll a d6. On a roll of 6, the bomb detonates prematurely.', EFFECT);
    assert.deepEqual(r.effects, [{
      kind: 'rollTable', die: 'd6', who: 'self',
      rows: [{ min: 6, max: 6, text: 'the bomb detonates prematurely' }],
      // 0.8.348 (D-GRAMMAR item 7): rows printed "On a roll of N, …" — the other results do nothing (said as such).
      elseNothing: true,
    }]);
    // The row's body names an object on the board, not a rider: it is reported, and so is the repeating
    // clock that carries the roll (fail loud).
    assert.deepEqual(r.notAutomated, ['Each round at the start of your turn', 'the bomb detonates prematurely']);
  });

  it('a row with no die rolled before it is reported, never applied (fail loud)', () => {
    const r = parseEffectText('On a roll of 6, the bomb detonates prematurely.', EFFECT);
    assert.deepEqual(r.effects, []);
    assert.equal(r.notAutomated.length, 1);
  });

  it('a row whose body the grammar cannot read is reported per row, and the table still stands', () => {
    const r = parseEffectText("Roll a d6 to determine the attack's damage type and effect. 1. Yellow: Radiant damage, and the target is dazed (save ends). 2. Red: Fire damage.", HIT);
    assert.equal(r.effects.length, 1);
    assert.equal(r.effects[0].kind, 'rollTable');
    // 0.8.331 review (fix-grammar-1003 #9): the type half is said in words that say what it is (it had read as a leftover).
    // 0.8.348 (D-WEAPONS): the type is applied now — each row carries it and the table types the attack's damage.
    assert.deepEqual(r.notAutomated, []);
    const t = r.effects[0] as Extract<typeof r.effects[number], { kind: 'rollTable' }>;
    assert.equal(t.typesAttack, true);
    assert.deepEqual(t.rows.map(x => x.damageType), [['radiant'], ['fire']]);
  });
});

// ── item.consumableUsage ──────────────────────────────────────────────────

describe('S4 — item.consumableUsage: how the charge is spent', () => {
  it('"You drink the potion." (Potion of Clarity) is the charge, not a rider', () => {
    assert.deepEqual(one('You drink the potion.'), { kind: 'consume', what: 'potion', who: 'self' });
  });

  it('"You drink this potion and lose a healing surge." (Potion of Regeneration) keeps the surge cost beside it', () => {
    assert.deepEqual(clean('You drink this potion and lose a healing surge.'), [
      { kind: 'consume', what: 'potion', who: 'self' },
      { kind: 'loseSurge', who: 'self' },
    ]);
  });

  it('"You apply the oil to one weapon." (Kinetic Oil) scopes the riders to that weapon', () => {
    assert.deepEqual(one('You apply the oil to one weapon.'), { kind: 'consume', what: 'oil', applyTo: 'weapon', who: 'self' });
  });

  it('"You apply the poison to your melee weapon or one piece of your ammunition." (Bloodroot Poison)', () => {
    assert.deepEqual(one('You apply the poison to your melee weapon or one piece of your ammunition.'),
      { kind: 'consume', what: 'poison', applyTo: 'weapon', who: 'self' });
  });

  it('"You apply the poison to a single handheld object." (Dragon Bile) is not a weapon', () => {
    assert.deepEqual(one('You apply the poison to a single handheld object.'),
      { kind: 'consume', what: 'poison', applyTo: 'object', who: 'self' });
  });

  it('"You drink the potion and lose a healing surge." (Cryptspawn Potion) reads "the" as well as "this"', () => {
    assert.deepEqual(clean('You drink the potion and lose a healing surge.'), [
      { kind: 'consume', what: 'potion', who: 'self' },
      { kind: 'loseSurge', who: 'self' },
    ]);
  });
});

// ── the fix stage: the consumable cards' own sentences, through the delve's path ────────────────────────
// After the after-audit the four items the S4 prompt names for the matrix still read NOTED through
// `compileItem`: the stage 2 rows asserted the usage and the first effect and never the leftover words.
// These rows assert the whole card: nothing left over.

describe('S4 (fix) — the consumable cards: the whole sentence, nothing left over', () => {
  it('"Drink this potion and spend a healing surge. Instead of the hit points you would normally regain, you regain 10 hit points." (Potion of Healing): one surge spent, a flat amount instead of its value', () => {
    assert.deepEqual(clean('Drink this potion and spend a healing surge. Instead of the hit points you would normally regain, you regain 10 hit points.'), [
      { kind: 'consume', what: 'potion', who: 'self' },
      { kind: 'heal', surge: true, noHitPoints: true, who: 'self' },
      { kind: 'heal', amount: 10, who: 'self' },
    ]);
  });

  it('"Touch this whetstone to a melee or ranged weapon you hold. The next creature successfully attacked by the weapon takes ongoing 5 poison damage (save ends)." (Whetstone of Venom): the rider waits on the weapon', () => {
    const fx = clean('Touch this whetstone to a melee or ranged weapon you hold. The next creature successfully attacked by the weapon takes ongoing 5 poison damage (save ends).');
    assert.equal(fx.length, 1, JSON.stringify(fx));
    const c = fx[0] as Extract<Effect, { kind: 'consume' }>;
    assert.equal(c.kind, 'consume');
    assert.equal(c.what, 'other');
    assert.equal(c.applyTo, 'weapon');
    assert.equal(c.riders?.length, 1, JSON.stringify(c));
    const r = c.riders![0] as Extract<Effect, { kind: 'ongoing' }>;
    assert.equal(r.kind, 'ongoing');
    assert.equal(r.amount, 5);
    assert.equal(r.who, 'target');
  });

  it('"…During this encounter, the next creature you hit with a weapon attack using the poisoned item takes 6 extra poison damage, and it is dazed (save ends)." (Bloodroot Poison): both riders, the clock read as the window', () => {
    const fx = clean('You apply the poison to your melee weapon or one piece of your ammunition. During this encounter, the next creature you hit with a weapon attack using the poisoned item takes 6 extra poison damage, and it is dazed (save ends).');
    assert.equal(fx.length, 1, JSON.stringify(fx));
    const c = fx[0] as Extract<Effect, { kind: 'consume' }>;
    assert.equal(c.what, 'poison');
    assert.equal(c.applyTo, 'weapon');
    assert.deepEqual(c.riders?.map(r => r.kind), ['damage', 'condition']);
    assert.equal((c.riders![0] as Extract<Effect, { kind: 'damage' }>).damage.extra, true);
    assert.deepEqual((c.riders![0] as Extract<Effect, { kind: 'damage' }>).damage.type, ['poison']);
    assert.equal((c.riders![1] as Extract<Effect, { kind: 'condition' }>).condition, 'dazed');
  });

  it('a next-hit sentence with no coating before it goes through the ordinary grammar unchanged (Hexblade\'s Action keeps its body)', () => {
    // The lift is for consumables only: a paragon feature's "the next enemy you hit or miss…" compiled before
    // S4 and must compile the same way after it — the after-audit caught two Hexblade's Action features
    // flipping to noted when the lift swallowed the sentence.
    const r = parseEffectText('the next enemy you hit or miss with an attack before the end of your turn takes 7 fire damage.', EFFECT);
    assert.deepEqual(r.notAutomated, []);
    assert.ok(r.effects.length >= 1 && r.effects[0].kind === 'damage', JSON.stringify(r.effects));
  });

  it('"Ignore cover on your next attack this turn when using a bow or crossbow." (Bracers of Archery, the daily): one use, this turn, with the weapon predicate', () => {
    const e = one('Ignore cover on your next attack this turn when using a bow or crossbow.') as Extract<Effect, { kind: 'modifier' }>;
    assert.equal(e.kind, 'modifier');
    assert.equal(e.modifier.applies, 'ignoreCover');
    assert.equal(e.modifier.value, 1);
    assert.deepEqual(e.modifier.predicate, predicateFrom('using a bow or crossbow'));
    assert.equal(e.duration, 'thisTurn');
    assert.equal(e.oneUse, true);
  });

  it('"You ignore cover on your next attack." with no clock is one use for the encounter', () => {
    const e = one('You ignore cover on your next attack.') as Extract<Effect, { kind: 'modifier' }>;
    assert.equal(e.modifier.applies, 'ignoreCover');
    assert.equal(e.oneUse, true);
    assert.equal(e.duration, 'encounter');
  });

  it('"This attack ignores cover." (Argent Arrow) is unchanged by the next-attack spelling: this attack, no one-use flag', () => {
    const e = one('This attack ignores cover.', HIT) as Extract<Effect, { kind: 'modifier' }>;
    assert.equal(e.modifier.applies, 'ignoreCover');
    assert.equal(e.oneUse, undefined);
  });
});
