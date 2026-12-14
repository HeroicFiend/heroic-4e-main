/**
 * Feature compiler — Update 1, Session S2b: the feature trigger vocabulary.
 *
 * One row per trigger kind × the phrasings the corpus prints: action points
 * (the paragon-path Action feature family), power use by name / keyword /
 * usage / class, second wind, saving throws either way, conditions landing,
 * forced movement, charges, the owner's own moves, kills and bloodying with
 * the designation gates, ally hits and misses, turn boundaries with the
 * subject named, the who grammar for rider subjects, action costs and
 * budgets read from the sentence, continuations, no-play-effect heads,
 * scope heads, and racial traits / theme features through the same path.
 *
 * Run: npx tsx --test packages/shared/tests/combat/compile-feature-triggers.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature, type CompiledFeature, type FeatureInput } from '../../src/combat/compileFeature.js';
import { parseTriggerText, powerUseFilterFrom } from '../../src/combat/compileMonster.js';
import { familyOf } from '../../src/combat/families.js';
import type { AbilityKey, TriggerDef } from '../../src/combat/types.js';

const AB = { str: 18, con: 16, dex: 13, int: 10, wis: 12, cha: 14 } as Record<AbilityKey, number>;

function feature(over: Partial<FeatureInput> & { name: string; text: string | null }): FeatureInput {
  return { id: over.id ?? over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: over.name, kind: over.kind ?? 'feat', text: over.text, hasBuilderRules: over.hasBuilderRules ?? false, level: over.level ?? null };
}
function compile(input: FeatureInput, ctx: { level?: number; className?: string } = {}): CompiledFeature {
  return compileFeature(input, { level: ctx.level ?? 5, abilities: AB, className: ctx.className ?? 'fighter' });
}
const one = (c: CompiledFeature): TriggerDef => { assert.equal(c.triggers.length, 1, `expected one trigger, got ${c.triggers.length}: ${JSON.stringify(c.lines)}`); return c.triggers[0]; };
const automated = (c: CompiledFeature): CompiledFeature => { assert.equal(c.verdict, 'automated', JSON.stringify(c.lines)); return c; };

// ── 2.6 action points (the Action feature family) ─────────────────────────

describe('S2b — action points: the paragon-path Action feature family', () => {
  it('"When you spend an action point to take an extra action, you gain a +4 bonus to all defenses until the end of your next turn" (Dark Action)', () => {
    const t = one(automated(compile(feature({ name: 'Dark Action', kind: 'pathFeature', text: 'When you spend an action point to take an extra action, you gain a +4 bonus to all defenses until the end of your next turn.' }))));
    assert.equal(t.when, 'spendActionPoint');
    assert.equal(t.who, 'self');
    assert.equal(t.actionCost, 'none');
    assert.equal(t.auto, true);
    assert.deepEqual(t.then.effects, [{ kind: 'defenseBonus', bonusType: 'untyped', value: 4, which: 'all', duration: 'eont', who: 'self' }]);
  });

  it('"When you spend an action point, you can make a saving throw" (Unstoppable) — the bare spelling', () => {
    const t = one(automated(compile(feature({ name: 'Unstoppable', kind: 'pathFeature', text: 'When you spend an action point, you can make a saving throw.' }))));
    assert.equal(t.when, 'spendActionPoint');
    assert.deepEqual(t.then.effects, [{ kind: 'save', who: 'self' }]);
  });

  it('"…you also make a saving throw with a +2 bonus" (Questing Knight Resolute Action) keeps the bonus', () => {
    const t = one(automated(compile(feature({ name: 'Questing Knight Resolute Action', kind: 'pathFeature', text: 'When you spend an action point to take an extra action, you also make a saving throw with a +2 bonus.' }))));
    assert.deepEqual(t.then.effects, [{ kind: 'save', bonus: 2, who: 'self' }]);
  });

  it('"When you spend an action point to make an attack, …" is the same spend (the extra action is the attack)', () => {
    const t = one(compile(feature({ name: 'Battle Surge', kind: 'pathFeature', text: 'When you spend an action point to make an attack, you gain a +2 power bonus to attack rolls until the end of your turn.' })));
    assert.equal(t.when, 'spendActionPoint');
    assert.deepEqual(t.then.effects, [{ kind: 'attackBonus', value: 2, duration: 'thisTurn', who: 'self' }]);
  });

  it('"Whenever you spend an action point while you are bloodied" carries the bloodied filter', () => {
    const t = one(compile(feature({ name: 'Vengeful Action', kind: 'pathFeature', text: 'Whenever you spend an action point while you are bloodied, you gain 10 temporary hit points.' })));
    assert.deepEqual(t.filter, { whileBloodied: true });
    assert.deepEqual(t.then.effects, [{ kind: 'heal', tempHp: 10, who: 'self' }]);
  });

  it('"When an ally who can see you spends an action point to take an extra standard action, that ally can make a saving throw as a free action" (Inspired Recovery) → who ally, the triggering ally saves, a free action offered', () => {
    const c = compile(feature({ name: 'Inspired Recovery', text: 'When an ally who can see you spends an action point to take an extra standard action, that ally can make a saving throw as a free action.' }));
    const t = one(c);
    assert.equal(t.when, 'spendActionPoint');
    assert.equal(t.who, 'ally');
    assert.equal(t.actionCost, 'free');
    assert.equal(t.auto, false);
    assert.deepEqual(t.then.effects, [{ kind: 'save', who: 'triggeringAlly' }]);
  });

  it('"When an ally within 5 squares of you spends an action point" carries the range', () => {
    const t = one(compile(feature({ name: 'Rallying Action', kind: 'pathFeature', text: 'When an ally within 5 squares of you spends an action point to take an extra action, that ally gains 5 temporary hit points.' })));
    assert.equal(t.who, 'ally');
    assert.deepEqual(t.filter, { range: 5 });
    assert.deepEqual(t.then.effects, [{ kind: 'heal', tempHp: 5, who: 'triggeringAlly' }]);
  });

  it('"When an enemy within 10 squares of you spends an action point" → who enemy with the range', () => {
    const t = one(compile(feature({ name: 'Heroic Interjection', kind: 'pathFeature', text: 'When an enemy within 10 squares of you spends an action point, you can shift 1 square as a free action.' })));
    assert.equal(t.who, 'enemy');
    assert.deepEqual(t.filter, { range: 10 });
  });

  it('the Action features of five paths compile to spendActionPoint (Shadow-Fade, Prowling, Selfless, On Sorrow\'s Wings, Fiery Surge)', () => {
    const paths: Array<[string, string]> = [
      ['Shadow-Fade Action', 'When you spend an action point to take an extra action, you become invisible until the end of your next turn.'],
      ['Selfless Action', 'When you spend an action point to take an extra action, an ally within 5 squares of you can also spend a healing surge.'],
      ["On Sorrow's Wings", 'When you spend an action point to take an extra action, you can teleport 10 squares before taking the action.'],
      ['Fiery Surge', 'When you spend an action point to take an extra action, all enemies adjacent to you take fire damage equal to one-half your level + your Strength modifier.'],
      ['Sea Legs', 'When you spend an action point to take an extra action, you gain a +2 bonus to speed until the end of your next turn.'],
    ];
    for (const [name, text] of paths) {
      const c = compile(feature({ name, kind: 'pathFeature', text }));
      assert.equal(c.verdict, 'automated', `${name}: ${JSON.stringify(c.lines)}`);
      assert.equal(c.triggers[0]?.when, 'spendActionPoint', name);
    }
  });

  it('Selfless Action heals ONE ally within 5 squares (the who grammar), Fiery Surge every adjacent enemy', () => {
    assert.deepEqual(one(compile(feature({ name: 'Selfless Action', kind: 'pathFeature', text: 'When you spend an action point to take an extra action, an ally within 5 squares of you can also spend a healing surge.' }))).then.effects, [{ kind: 'heal', surge: true, who: 'oneAllyWithin5' }]);
    assert.deepEqual(one(compile(feature({ name: 'Fiery Surge', kind: 'pathFeature', text: 'When you spend an action point to take an extra action, all enemies adjacent to you take fire damage equal to one-half your level + your Strength modifier.' }))).then.effects, [{ kind: 'damage', damage: { dice: '6', type: ['fire'], auto: true }, who: 'eachAdjacentEnemy' }]);
  });

  it("a body the grammar cannot express stays noted by ITS family while the head compiles (Paragon's Action: a bonus the player chooses, Phase 9)", () => {
    // S4 (Phase 4) moved this row's example by design: Resurgent Action's "regain the use of an encounter
    // attack power" compiles now (the row below), so the fail-loud contract is pinned on a body a later
    // phase still owns — a bonus the seat has to pick has no `Decision` kind yet.
    const c = compile(feature({ name: "Paragon's Action", kind: 'pathFeature', text: 'When you spend an action point to take an extra action, gain a bonus of your choice.' }));
    assert.equal(c.triggers.length, 0);
    assert.equal(c.verdict, 'noted');
    assert.doesNotMatch(c.notAutomated.join(' '), /trigger not understood/);
  });

  it('Resurgent Action: regaining a spent power compiles now (S4, resource.usage)', () => {
    const c = compile(feature({ name: 'Resurgent Action', kind: 'pathFeature', text: 'When you spend an action point to take an extra action, you can regain the use of an encounter attack power that you have already used during this encounter.' }));
    assert.equal(c.verdict, 'automated');
    assert.equal(c.triggers[0].when, 'spendActionPoint');
    assert.deepEqual(c.triggers[0].then.effects, [{ kind: 'regainPower', which: 'any', usage: ['encounter'], powerKind: 'attack', who: 'self' }]);
  });

  it('Prowling Action: the concealment body compiles now (S3, condition.invisibleHidden)', () => {
    const c = compile(feature({ name: 'Prowling Action', kind: 'pathFeature', text: 'When you spend an action point to take an extra action, you also gain concealment until the end of your next turn.' }));
    assert.equal(c.verdict, 'automated');
    assert.deepEqual(c.triggers[0].then.effects, [{ kind: 'condition', condition: 'concealed', duration: 'eont', who: 'self' }]);
  });
});

// ── 2.6 power use ─────────────────────────────────────────────────────────

describe('S2b — power use by name, keyword, usage and class', () => {
  it('"When you use the fey step power, you gain a +2 bonus to all defenses until the end of your next turn" → usedPower by name', () => {
    const t = one(automated(compile(feature({ name: 'Feywild Protection', text: 'When you use the fey step power, you gain a +2 bonus to all defenses until the end of your next turn.' }))));
    assert.equal(t.when, 'usedPower');
    assert.deepEqual(t.filter, { powerName: ['fey step'] });
  });

  it('"When you use your warforged resolve racial power" strips the racial-power tail from the name', () => {
    const t = one(compile(feature({ name: 'Improved Warforged Resolve', text: 'When you use your warforged resolve racial power, you gain 5 temporary hit points.' })));
    assert.deepEqual(t.filter, { powerName: ['warforged resolve'] });
    assert.deepEqual(t.then.effects, [{ kind: 'heal', tempHp: 5, who: 'self' }]);
  });

  it('"When you use majestic word, the target of the power gains temporary hit points equal to your Charisma modifier" — a bare name, the target of the power', () => {
    const t = one(automated(compile(feature({ name: 'Improved Majestic Word', text: 'When you use majestic word, the target of the power gains temporary hit points equal to your Charisma modifier.' }))));
    assert.deepEqual(t.filter, { powerName: ['majestic word'] });
    assert.deepEqual(t.then.effects, [{ kind: 'heal', tempHp: 2, who: 'target' }]);
  });

  it('"Whenever you use your longtooth shifting or razorclaw shifting racial power" names two powers', () => {
    const t = one(compile(feature({ name: 'Dynamic Transformation', kind: 'themeFeature', text: 'Whenever you use your longtooth shifting or razorclaw shifting racial power, you can shift 1 square as a free action.' })));
    assert.deepEqual(t.filter, { powerName: ['longtooth shifting', 'razorclaw shifting'] });
    assert.equal(t.actionCost, 'free');
  });

  it('"When you use a channel divinity power" → the name prefix', () => {
    const t = one(compile(feature({ name: "Bahamut's Warding", kind: 'themeFeature', text: 'When you use a channel divinity power, you gain a +1 bonus to all defenses until the end of your next turn.' })));
    assert.deepEqual(t.filter, { powerName: ['channel divinity'] });
  });

  it('"Whenever you use a power that has the fire keyword" → the keyword filter; an unknown keyword fails loud', () => {
    const t = one(compile(feature({ name: 'Burning Blood', text: 'Whenever you use a power that has the fire keyword, you gain 5 temporary hit points.' })));
    assert.deepEqual(t.filter, { keyword: ['fire'] });
    assert.equal(powerUseFilterFrom('use a power that has the sparkly keyword'), null);
  });

  it('"When you use an at-will attack power" → usage; "when you use a close or area power" → attack kinds; "when you use a warlock power" → class', () => {
    assert.deepEqual(powerUseFilterFrom('you use an at-will attack power'), { usage: ['atWill'] });
    assert.deepEqual(powerUseFilterFrom('you use a close or area power'), { attackKind: ['close', 'area'] });
    assert.deepEqual(powerUseFilterFrom('you use a warlock power'), { powerClass: ['warlock'] });
    assert.deepEqual(powerUseFilterFrom('you use a daily arcane power'), { usage: ['daily'], keyword: ['arcane'] });
  });

  it('a racial power named only by its race, an engine action and "a power associated with this feat" fail loud', () => {
    assert.equal(powerUseFilterFrom('you use a wilden racial power'), null);
    assert.equal(powerUseFilterFrom('you use the bull rush action'), null);
    assert.equal(powerUseFilterFrom('you use a power associated with this feat'), null);
    const c = compile(feature({ name: 'Improved Bull Rush', text: 'When you use the bull rush action, you gain a +4 feat bonus to the attack roll.' }));
    assert.equal(c.triggers.length, 0);
    assert.equal(c.verdict, 'noted');
  });

  it('"When you use the elven accuracy power, you gain a +2 bonus to the new attack roll" → a one-use attack modifier on the use', () => {
    const t = one(automated(compile(feature({ name: 'Elven Precision', text: 'When you use the elven accuracy power, you gain a +2 bonus to the new attack roll.' }))));
    assert.equal(t.when, 'usedPower');
    assert.equal(t.then.effects?.[0]?.kind, 'modifier');
  });

  it('"When you use an attack power … with the acid keyword, you gain a +1 feat bonus to the damage roll" is a STANDING modifier scoped by the keyword, not a trigger', () => {
    const c = automated(compile(feature({ name: 'Alchemical Blood (Acid)', kind: 'themeFeature', text: 'When you use an attack power or alchemical item attack power with the acid keyword, you gain a +1 feat bonus to the damage roll.' })));
    assert.equal(c.triggers.length, 0);
    assert.deepEqual(c.modifiers, [{ source: 'Alchemical Blood (Acid)', applies: 'damage', type: 'feat', value: 1, predicate: { kind: 'keyword', any: ['acid'] } }]);
  });
});

// ── 2.6 second wind, saves, conditions, forced movement ───────────────────

describe('S2b — second wind, saving throws, conditions and forced movement', () => {
  it('"When you use your second wind, you regain an additional 5 hit points" fires on the second wind command', () => {
    const t = one(compile(feature({ name: 'Improved Second Wind', text: 'When you use your second wind, you regain 5 hit points.' })));
    assert.equal(t.when, 'usedSecondWind');
    assert.equal(t.who, 'self');
    assert.deepEqual(t.then.effects, [{ kind: 'heal', amount: 5, who: 'self' }]);
  });

  it('"When an ally adjacent to you uses his or her second wind, that ally regains additional hit points equal to your Constitution modifier" (Guardian Resurgence)', () => {
    const t = one(automated(compile(feature({ name: 'Guardian Resurgence', text: 'When an ally adjacent to you uses his or her second wind, that ally regains additional hit points equal to your Constitution modifier.' }))));
    assert.equal(t.when, 'usedSecondWind');
    assert.equal(t.who, 'ally');
    assert.deepEqual(t.filter, { adjacent: true });
    assert.deepEqual(t.then.effects, [{ kind: 'heal', amount: 3, who: 'triggeringAlly' }]);
  });

  it('"When you succeed on a saving throw, you gain a +2 bonus to your next attack roll…" (Divine Perseverance) → saveSucceeded', () => {
    const t = one(automated(compile(feature({ name: 'Divine Perseverance', text: 'When you succeed on a saving throw, you gain a +2 bonus to your next attack roll made before the end of your next turn.' }))));
    assert.equal(t.when, 'saveSucceeded');
    assert.equal(t.who, 'self');
  });

  it('"If you fail a saving throw" → saveFailed; "if you succeed on a death saving throw" carries the death-save filter', () => {
    assert.equal(one(compile(feature({ name: 'Prisoner\'s Resolve', text: 'If you fail a saving throw, you gain 5 temporary hit points.' }))).when, 'saveFailed');
    const t = one(compile(feature({ name: 'Timely Revival', text: 'If you succeed on a death saving throw, you gain 5 temporary hit points.' })));
    assert.equal(t.when, 'saveSucceeded');
    assert.deepEqual(t.filter, { deathSave: true });
  });

  it('"When an enemy fails a saving throw against an effect caused by one of your warlock powers, you can shift 1 square as a free action" (Cruel Whimsy) → who enemy, caused by me', () => {
    const t = one(automated(compile(feature({ name: 'Cruel Whimsy', text: 'When an enemy fails a saving throw against an effect caused by one of your warlock powers, you can shift 1 square as a free action.' }))));
    assert.equal(t.when, 'saveFailed');
    assert.equal(t.who, 'enemy');
    assert.deepEqual(t.filter, { causedByMe: true });
    assert.equal(t.actionCost, 'free');
  });

  it('"When an enemy saves against an effect bestowed by your fire attack, it takes fire damage equal to 5 + your Charisma modifier" (Hellfire Master) → the enemy takes it', () => {
    const t = one(automated(compile(feature({ name: 'Hellfire Master', text: 'When an enemy saves against an effect bestowed by your fire attack, it takes fire damage equal to 5 + your Charisma modifier.' }))));
    assert.equal(t.when, 'saveSucceeded');
    assert.equal(t.who, 'enemy');
    assert.deepEqual(t.then.effects, [{ kind: 'damage', damage: { dice: '7', type: ['fire'], auto: true }, who: 'target' }]);
  });

  it('"When you save against ongoing damage at the start of your turn" carries the condition saved against', () => {
    const t = one(compile(feature({ name: 'Font of Vengeance', text: 'When you save against ongoing damage at the start of your turn, you gain 5 temporary hit points.' })));
    assert.equal(t.when, 'saveSucceeded');
    assert.deepEqual(t.filter, { condition: ['ongoing'] });
  });

  it('"When you are knocked prone, you can stand up as an immediate reaction" (Keep Your Feet) → conditionApplied[prone] with the stand-up as its body', () => {
    // GRIND w6 — strengthened, not weakened. The head always read; the BODY read as nothing, because standing
    // up was a verb no rule in the grammar had, so the trigger was never built and the whole feat was a note.
    // Standing up is now `endEffects ['prone']`, so the reaction the feat prints is the reaction the engine
    // grants — and the seat still chooses whether to spend its immediate action (`auto: false`).
    const t = one(automated(compile(feature({ name: 'Keep Your Feet', text: 'When you are knocked prone, you can stand up as an immediate reaction.' }))));
    assert.equal(t.when, 'conditionApplied');
    assert.deepEqual(t.filter, { condition: ['prone'] });
    assert.equal(t.actionCost, 'immediateReaction');
    assert.equal(t.auto, false);
    assert.deepEqual(t.then.effects, [{ kind: 'endEffects', which: ['prone'], who: 'self' }]);
    assert.deepEqual(parseTriggerText('When you are knocked prone'), { when: 'conditionApplied', who: 'self', filter: { condition: ['prone'] } });
  });

  it('"When you become slowed, immobilized, or restrained, you can shift 1 square as a free action" → the list rides the head, not the body', () => {
    const t = one(automated(compile(feature({ name: 'Torog\'s Lamentation', kind: 'itemProperty', text: 'When you become slowed, immobilized, or restrained, you can shift 1 square as a free action.' }))));
    assert.equal(t.when, 'conditionApplied');
    assert.deepEqual(t.filter, { condition: ['slowed', 'immobilized', 'restrained'] });
  });

  it('"Whenever an enemy dazes, dominates, or stuns you, that enemy takes 5 psychic damage" — the verb form', () => {
    const t = one(automated(compile(feature({ name: 'Quori Backlash', text: 'Whenever an enemy dazes, dominates, or stuns you, that enemy takes 5 psychic damage.' }))));
    assert.equal(t.when, 'conditionApplied');
    assert.deepEqual(t.filter, { condition: ['dazed', 'dominated', 'stunned'] });
    assert.deepEqual(t.then.effects, [{ kind: 'damage', damage: { dice: '5', type: ['psychic'], auto: true }, who: 'triggering' }]);
  });

  it('"Whenever you are subjected to a dazing or stunning effect that a save can end" → the S1 event with the conditions', () => {
    assert.deepEqual(parseTriggerText('Whenever you are subjected to a dazing or stunning effect that a save can end'), { when: 'saveEndsApplied', who: 'self', filter: { condition: ['dazed', 'stunned'] } });
  });

  it('"Whenever an enemy pulls, pushes, or slides you, you can shift 1 square as a free action at the end of the forced movement" (Roll with It)', () => {
    const t = one(automated(compile(feature({ name: 'Roll with It', text: 'Whenever an enemy pulls, pushes, or slides you, you can shift 1 square as a free action at the end of the forced movement.' }))));
    assert.equal(t.when, 'forcedMoved');
    assert.equal(t.actionCost, 'free');
    assert.deepEqual(t.then.effects, [{ kind: 'shift', optional: true, squares: 1, who: 'self' }]);
  });
});

// ── 2.6 self attack, kills, bloodying, charges, moves ─────────────────────

describe('S2b — the owner\'s own attack, kill, bloodying, charge and move', () => {
  it('"When you reduce an enemy to 0 hit points, you gain a +2 feat bonus to weapon damage rolls until the end of your next turn" (Rising Fury) → selfKills', () => {
    const t = one(automated(compile(feature({ name: 'Rising Fury', text: 'When you reduce an enemy to 0 hit points, you gain a +2 feat bonus to weapon damage rolls until the end of your next turn.' }))));
    assert.equal(t.when, 'selfKills');
    assert.equal(t.who, 'self');
    assert.equal(t.then.effects?.[0]?.kind, 'modifier');
  });

  // Coverage batch 3: the kill event carried no fact of the attack, so "with a melee attack" was a filter that could never
  // pass (the rider never fired), and the head was refused. Update 2 (Track G, G-a): the kill carries its attack's facts
  // now (engine/attackFacts.ts), so the head is read — the kill, by an attack, in melee. "A nonminion enemy" is read (it
  // had been read past).
  it('"Whenever you reduce a nonminion enemy to 0 hit points or fewer" reads the nonminion; "with a melee attack" on a kill names the attack that made it; "your quarry" the designation', () => {
    assert.deepEqual(parseTriggerText('Whenever you reduce a nonminion enemy to 0 hit points or fewer with a melee attack', 'you'),
      { when: 'selfKills', who: 'self', filter: { otherIs: { kind: 'not', p: { kind: 'target.isMinion' } }, attackKind: ['melee'], fromAttack: true } });
    assert.deepEqual(parseTriggerText('Whenever you reduce a nonminion enemy to 0 hit points or fewer', 'you'), { when: 'selfKills', who: 'self', filter: { otherIs: { kind: 'not', p: { kind: 'target.isMinion' } } } });
    const t = one(compile(feature({ name: 'Hunter\'s Resurgence', text: 'When you reduce your quarry to 0 hit points, you gain 5 temporary hit points.' })));
    assert.equal(t.when, 'selfKills');
    assert.deepEqual(t.filter, { designated: 'quarry' });
  });

  it('"whenever you or an ally reduces an enemy to 0 hit points" has no event for the ally\'s kill and fails loud', () => {
    assert.equal(parseTriggerText('whenever an ally reduces an enemy to 0 hit points', 'you'), null);
  });

  it('"When you bloody an enemy" → bloodiesEnemy; "When an enemy bloodies you" → bloodied (the enemy is the counterpart)', () => {
    assert.deepEqual(parseTriggerText('When you bloody an enemy', 'you'), { when: 'bloodiesEnemy', who: 'self' });
    const t = one(compile(feature({ name: 'Silver Flame\'s Embrace', text: 'When an enemy bloodies you, that enemy takes 5 radiant damage.' })));
    assert.equal(t.when, 'bloodied');
    assert.deepEqual(t.then.effects, [{ kind: 'damage', damage: { dice: '5', type: ['radiant'], auto: true }, who: 'triggering' }]);
  });

  it('"When you are bloodied for the first time in an encounter" is the once-per-encounter bloodied event', () => {
    const t = one(automated(compile(feature({ name: 'Bloody Tenacity', text: 'When you are bloodied for the first time in an encounter, you gain a +2 bonus to all defenses until the end of your next turn.' }))));
    assert.equal(t.when, 'bloodied');
  });

  it('"When you charge an enemy, your allies gain combat advantage against that enemy until the end of your next turn" (Impetuous Charger) → charged', () => {
    const t = one(automated(compile(feature({ name: 'Impetuous Charger', text: 'When you charge an enemy, your allies gain combat advantage against that enemy until the end of your next turn.' }))));
    assert.equal(t.when, 'charged');
    assert.deepEqual(t.then.effects, [{ kind: 'grantCA', duration: 'eont', who: 'target', to: 'ownerSide' }]);
  });

  it('"When you charge, you gain a +2 bonus to damage rolls" (Powerful Charge) stays the S2a standing modifier scoped by the charge, not a trigger', () => {
    const c = compile(feature({ name: 'Powerful Charge', text: 'When you charge, you gain a +2 bonus to damage rolls.' }));
    assert.equal(c.triggers.length, 0);
    assert.deepEqual(c.modifiers.map(m => m.predicate), [{ kind: 'charging' }]);
  });

  it('"When you shift 2 or more squares on your turn, you gain a +1 bonus to AC and Reflex until the start of your next turn" (Evasive Footwork) → moved[shift, ≥2]', () => {
    const t = one(automated(compile(feature({ name: 'Evasive Footwork', text: 'When you shift 2 or more squares on your turn, you gain a +1 bonus to AC and Reflex until the start of your next turn.' }))));
    assert.equal(t.when, 'moved');
    // 0.8.301: "on your turn" is a filter the grammar keeps (a shift forced on another creature's turn is not this).
    assert.deepEqual(t.filter, { moveMode: ['shift'], movedAtLeast: 2, ownTurn: true });
  });

  it('"Whenever you shift", "When you run", "Whenever you teleport" name the mode', () => {
    assert.deepEqual(parseTriggerText('Whenever you shift', 'you'), { when: 'moved', who: 'self', filter: { moveMode: ['shift'] } });
    assert.deepEqual(parseTriggerText('When you run', 'you'), { when: 'moved', who: 'self', filter: { moveMode: ['run'] } });
    assert.deepEqual(parseTriggerText('Whenever you teleport', 'you'), { when: 'moved', who: 'self', filter: { moveMode: ['teleport'] } });
  });

  it('"Whenever you take fire damage, you regain 2 hit points" carries the damage type; "takes ongoing damage" is not the event', () => {
    const t = one(automated(compile(feature({ name: 'Spellfire Healing', text: 'Whenever you take fire damage, you regain 2 hit points.' }))));
    assert.deepEqual(t.filter, { damageType: ['fire'] });
    assert.deepEqual(parseTriggerText('you take acid, cold, fire, lightning, or thunder damage', 'you'), { when: 'takesDamage', who: 'self', filter: { damageType: ['acid', 'cold', 'fire', 'lightning', 'thunder'] } });
    assert.equal(parseTriggerText('when the target takes ongoing damage from this power'), null);
  });

  it('"When an enemy scores a critical hit against you" → crit from the enemy; "when you score a critical hit" → your own; an ALLY\'s crit has no event and fails loud', () => {
    assert.deepEqual(parseTriggerText('When an enemy scores a critical hit against you', 'you'), { when: 'crit', who: 'enemy' });
    assert.deepEqual(parseTriggerText('When you score a critical hit with a melee attack', 'you'), { when: 'crit', who: 'self', filter: { attackKind: ['melee'] } });
    // `allyHits` fires on every hit; compiling an ally's crit to it would fire the rider on ordinary hits (S2b review).
    assert.equal(parseTriggerText('When an ally scores a critical hit', 'you'), null);
    const c = compile(feature({ name: 'Shared Triumph', text: 'When an ally scores a critical hit, you can shift 1 square as a free action.' }));
    assert.equal(c.triggers.length, 0);
    assert.match(c.notAutomated[0], /trigger not understood/);
  });
});

// ── 2.6 enemy and ally events, turn boundaries ────────────────────────────

describe('S2b — enemy and ally events, turn boundaries with the subject named', () => {
  it('"Whenever an enemy misses you with an attack, you can shift 2 squares as an immediate reaction" (Roof Runner)', () => {
    const t = one(automated(compile(feature({ name: 'Roof Runner', kind: 'themeFeature', text: 'Whenever an enemy misses you with an attack, you can shift 2 squares as an immediate reaction.' }))));
    assert.equal(t.when, 'enemyMissesMe');
    assert.equal(t.actionCost, 'immediateReaction');
    assert.equal(t.auto, false);
  });

  it('"When an enemy adjacent to you hits you" carries the adjacency; "an enemy within 5 squares of you hits you" the range', () => {
    assert.deepEqual(parseTriggerText('When an enemy adjacent to you hits you'), { when: 'hit', who: 'enemy', filter: { adjacent: true } });
    assert.deepEqual(parseTriggerText('When an enemy within 5 squares of you hits you with a melee attack'), { when: 'hit', who: 'enemy', filter: { range: 5, attackKind: ['melee'] } });
  });

  it('"When an enemy marked by you drops to 0 hit points" → enemyDrops gated by the mark', () => {
    const t = one(compile(feature({ name: 'Limitless Wrath', text: 'When an enemy marked by you drops to 0 hit points, you gain 5 temporary hit points.' })));
    assert.equal(t.when, 'enemyDrops');
    assert.deepEqual(t.filter, { onlyIfMarkedByMe: true });
  });

  it('"When an ally hits your oath of enmity target" → allyHits gated by the oath; "an ally within 10 squares of you misses with an attack roll" → allyMisses', () => {
    assert.deepEqual(parseTriggerText('When an ally hits your oath of enmity target', 'you'), { when: 'allyHits', who: 'ally', filter: { designated: 'oath' } });
    assert.deepEqual(parseTriggerText('When an ally within 10 squares of you misses with an attack roll', 'you'), { when: 'allyMisses', who: 'ally', filter: { range: 10 } });
  });

  it('the Bravura form ("if the ally chooses to do so and the attack hits") still fails loud', () => {
    assert.equal(parseTriggerText('If the ally chooses to do so and the attack hits', 'you'), null);
  });

  it('"When an ally within 3 squares is reduced to 0 hit points or lower, gain 5 temporary hit points" (Tarn-Trader Bodyguard) → allyDrops with the range', () => {
    const t = one(automated(compile(feature({ name: 'Tarn-Trader Bodyguard', text: 'When an ally within 3 squares is reduced to 0 hit points or lower, gain 5 temporary hit points.' }))));
    assert.equal(t.when, 'allyDrops');
    assert.deepEqual(t.filter, { range: 3 });
  });

  it('"At the start of each of your turns" and "at the end of each of your turns" are the owner\'s turn boundaries', () => {
    assert.deepEqual(parseTriggerText('At the start of each of your turns'), { when: 'startOfTurn', who: 'self' });
    assert.deepEqual(parseTriggerText('At the end of each of your turns'), { when: 'endOfTurn', who: 'self' });
    assert.deepEqual(parseTriggerText('At the start of each encounter'), { when: 'startOfEncounter', who: 'self' });
  });

  it('"At the start of your turn, you can make a saving throw against each effect currently rendering you dazed or dominated" (Dual Soul, a racial trait)', () => {
    const t = one(automated(compile(feature({ name: 'Dual Soul', kind: 'racialTrait', text: 'At the start of your turn, you can make a saving throw against each effect currently rendering you dazed or dominated.' }))));
    assert.equal(t.when, 'startOfTurn');
    assert.deepEqual(t.then.effects, [{ kind: 'save', who: 'self' }]);
  });

  it('"at the end of the encounter" has no event and fails loud', () => {
    assert.equal(parseTriggerText('At the end of the encounter'), null);
  });
});

// ── 2.7 the who grammar for rider subjects ────────────────────────────────

describe('S2b — the who grammar for rider subjects', () => {
  it('"each enemy adjacent to the target takes 5 damage" → the target\'s neighbours; "each enemy adjacent to you" → the actor\'s', () => {
    const a = one(compile(feature({ name: 'Blood Splash', text: 'When you hit an enemy with a melee attack, each enemy adjacent to the target takes 5 damage.' })));
    assert.deepEqual(a.then.effects, [{ kind: 'damage', damage: { dice: '5', type: [], auto: true }, who: 'eachEnemyAdjacentToTarget' }]);
    const b = one(compile(feature({ name: 'Backlash', text: 'When you hit an enemy with a melee attack, each enemy adjacent to you takes 5 damage.' })));
    assert.deepEqual(b.then.effects, [{ kind: 'damage', damage: { dice: '5', type: [], auto: true }, who: 'eachAdjacentEnemy' }]);
  });

  it('"each enemy within 5 squares of you takes 5 fire damage" → eachEnemyWithin5; "each creature within 3 squares of the target" → of the target', () => {
    assert.deepEqual(one(compile(feature({ name: 'Nova', text: 'When you spend an action point, each enemy within 5 squares of you takes 5 fire damage.' }))).then.effects,
      [{ kind: 'damage', damage: { dice: '5', type: ['fire'], auto: true }, who: 'eachEnemyWithin5' }]);
    assert.deepEqual(one(compile(feature({ name: 'Ripple', text: 'When you hit an enemy, each creature within 3 squares of the target takes 5 damage.' }))).then.effects,
      [{ kind: 'damage', damage: { dice: '5', type: [], auto: true }, who: 'eachCreatureWithin3OfTarget' }]);
  });

  it('"one ally within 10 squares of you gains 5 temporary hit points" → oneAllyWithin10; "you or an ally within 5 squares of you" → oneAllyOrSelfWithin5', () => {
    assert.deepEqual(one(compile(feature({ name: 'Lend Strength', text: 'When you spend an action point, one ally within 10 squares of you gains 5 temporary hit points.' }))).then.effects,
      [{ kind: 'heal', tempHp: 5, who: 'oneAllyWithin10' }]);
    assert.deepEqual(one(compile(feature({ name: 'Paragon\'s Action', kind: 'pathFeature', text: 'When you spend an action point, you or an ally within 5 squares of you can make a saving throw with a +5 bonus.' }))).then.effects,
      [{ kind: 'save', bonus: 5, who: 'oneAllyOrSelfWithin5' }]);
  });

  it('"that ally" on a feature is the ally the event was about; "that enemy" the triggering enemy', () => {
    assert.deepEqual(one(compile(feature({ name: 'Rousing Voice', text: 'When an ally within 10 squares of you uses second wind, that ally gains 5 temporary hit points.' }))).then.effects, [{ kind: 'heal', tempHp: 5, who: 'triggeringAlly' }]);
    assert.deepEqual(one(compile(feature({ name: 'Vengeful Curse', text: 'When an enemy hits you, that enemy takes 5 damage.' }))).then.effects, [{ kind: 'damage', damage: { dice: '5', type: [], auto: true }, who: 'triggering' }]);
  });
});

// ── action costs, budgets, continuations, heads with no event ─────────────

describe('S2b — action costs and budgets read from the sentence; continuations; heads with no event', () => {
  it('"as a free action" is offered (auto false); "as an immediate interrupt" the seat\'s interrupt; no cost fires by itself', () => {
    assert.equal(one(compile(feature({ name: 'A', text: 'When you spend an action point, you can shift 1 square as a free action.' }))).actionCost, 'free');
    assert.equal(one(compile(feature({ name: 'B', text: 'When an enemy hits you, you can shift 1 square as an immediate interrupt.' }))).actionCost, 'immediateInterrupt');
    const c = one(compile(feature({ name: 'C', text: 'When you spend an action point, you gain 5 temporary hit points.' })));
    assert.equal(c.actionCost, 'none');
    assert.equal(c.auto, true);
  });

  it('"The first time you hit an enemy during an encounter, …" is a once-per-encounter budget on the hit', () => {
    const t = one(automated(compile(feature({ name: 'Opening Blow', text: 'The first time you hit an enemy during an encounter, you gain 5 temporary hit points.' }))));
    assert.equal(t.when, 'hit');
    assert.equal(t.who, 'self');
    assert.deepEqual(t.filter, { oncePerEncounter: true });
  });

  it('"Once per round, when you spend…" and "once per encounter" budgets ride the filter', () => {
    assert.deepEqual(one(compile(feature({ name: 'D', text: 'Once per round, when an enemy misses you, you gain 2 temporary hit points.' }))).filter, { oncePerRound: true });
    assert.deepEqual(one(compile(feature({ name: 'E', text: 'Once per encounter, when you use your second wind, you regain 5 hit points.' }))).filter, { oncePerEncounter: true });
  });

  it('"If you do so, you also gain 10 temporary hit points" continues the trigger before it', () => {
    const c = automated(compile(feature({ name: 'Savage Recovery', text: 'When you spend an action point, you can shift 1 square as a free action. If you do so, you also gain 10 temporary hit points.' })));
    const t = one(c);
    assert.deepEqual(t.then.effects, [{ kind: 'shift', optional: true, squares: 1, who: 'self' }, { kind: 'heal', tempHp: 10, who: 'self' }]);
  });

  it('a continuation with nothing to continue is noted by its own body, never as a trigger', () => {
    const c = compile(feature({ name: 'Burst of Savagery', text: 'You can end your rage as a free action. When you do so, you also gain 10 temporary hit points.' }));
    assert.equal(c.verdict, 'noted');
    assert.equal(c.lines[1].family, 'heal.special');
    assert.match(c.lines[1].note ?? '', /continues a sentence/);
  });

  it('a head in a no-play-effect family classifies the sentence by the residual policy ("After an extended rest", "When you take this feat", "Each time you gain a level")', () => {
    for (const [name, text, rule] of [
      ['Components', 'After an extended rest, you regain all your components.', 1],
      ["Patron's Guidance", 'When you take this feat, choose a patron.', 2],
      ['Monastic Perfection', 'Each time you gain a level, you may retrain one power.', 2],
      ['Welcome Guest', 'Whenever you are in a village, you can find lodging for free.', 1],
    ] as Array<[string, string, 1 | 2]>) {
      const c = compile(feature({ name, text }));
      assert.equal(c.verdict, 'noPlayEffect', `${name}: ${JSON.stringify(c.lines)}`);
      assert.equal(c.lines[0].rule, rule, name);
    }
  });

  it('a scope head over a bonus is the S2a standing modifier ("While you are bloodied, you gain a +2 bonus to damage rolls"); an unreadable scope is a control', () => {
    const a = automated(compile(feature({ name: 'Dragonborn Frenzy', text: 'While you are bloodied, you gain a +2 bonus to damage rolls.' })));
    assert.deepEqual(a.modifiers.map(m => m.predicate), [{ kind: 'self.bloodied' }]);
    const b = compile(feature({ name: 'Arcane Malice', text: 'If you have the Student of the Plague feat, you gain a +2 bonus to damage rolls against bloodied creatures.' }));
    assert.equal(b.verdict, 'manual');
    assert.equal(b.triggers.length, 0);
    assert.equal(b.modifiers.length, 1);
  });

  it('a scope head over a benefit with no standing slot is noted by the BODY\'s family with the scope named, not as a trigger the grammar missed', () => {
    const c = compile(feature({ name: "Knight's Resurgence", kind: 'classFeature', text: 'While you are bloodied, you can use your second wind as a free action on your turn.' }));
    assert.equal(c.verdict, 'noted');
    assert.equal(c.lines[0].family, 'heal.secondWind');
    assert.match(c.lines[0].note ?? '', /standing scope, no trigger: While you are bloodied/);
    assert.notEqual(familyOf(c.lines[0].note ?? ''), 'misc.trigger');
  });

  it('a list inside the head is not the head\'s end: "When you become slowed, immobilized, or restrained, you can…"', () => {
    const c = compile(feature({ name: 'F', text: 'When you become slowed, immobilized, or restrained, you gain 5 temporary hit points.' }));
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    assert.deepEqual(one(c).then.effects, [{ kind: 'heal', tempHp: 5, who: 'self' }]);
  });

  it('a head the vocabulary still lacks fails loud with its family ("Whenever you enter a new rune state", Phase 6)', () => {
    const c = compile(feature({ name: 'Bloody Vengeance', kind: 'classFeature', text: 'Whenever you enter a new rune state, you gain 5 temporary hit points.' }));
    assert.equal(c.triggers.length, 0);
    assert.match(c.notAutomated[0], /trigger not understood/);
  });
});

// ── 2.8 / 2.9 races, themes, classes through the same path ────────────────

describe('S2b — racial traits and theme features through the same path (nothing race-specific in code)', () => {
  it('Dwarven Resilience\'s trigger sentence: "When you use your second wind, you regain 5 additional hit points" (a racial trait)', () => {
    const c = compile(feature({ name: 'Stalwart Second Wind', kind: 'racialTrait', text: 'When you use your second wind, you regain 5 additional hit points.' }));
    assert.equal(one(c).when, 'usedSecondWind');
  });

  it('Elven Accuracy\'s feat rider: "When you use the elven accuracy power, you gain a +2 bonus to the new attack roll" (Elven Precision)', () => {
    assert.equal(one(compile(feature({ name: 'Elven Precision', text: 'When you use the elven accuracy power, you gain a +2 bonus to the new attack roll.' }))).filter?.powerName?.[0], 'elven accuracy');
  });

  it('Tiefling: "When you use the infernal wrath power, the target takes 5 extra fire damage" — the head compiles, the extra-damage body is Phase 3\'s', () => {
    // S3 (Phase 3) moved this row's contract by design: the extra-damage body compiles now, so the
    // whole sentence is automated instead of a compiling head over a noted body.
    const c = compile(feature({ name: 'Fiery Rebuke', text: 'When you use the infernal wrath power, the target takes 5 extra fire damage.' }));
    assert.equal(c.verdict, 'automated');
    assert.doesNotMatch(c.notAutomated.join(' '), /trigger not understood/);
    assert.deepEqual(c.triggers[0].then.effects, [{ kind: 'damage', damage: { flat: 5, type: ['fire'], auto: true, extra: true }, who: 'target' }]);
  });

  it('Dragonborn: "When you use your dragon breath racial power, you gain 5 temporary hit points" → by name', () => {
    assert.deepEqual(one(compile(feature({ name: 'Breath Ward', text: 'When you use your dragon breath racial power, you gain 5 temporary hit points.' }))).filter, { powerName: ['dragon breath'] });
  });

  it('Longtooth Shifter: "Whenever you use your longtooth shifting racial power, you gain 5 temporary hit points"', () => {
    assert.deepEqual(one(compile(feature({ name: 'Unchained Beast', text: 'Whenever you use your longtooth shifting racial power, you gain 5 temporary hit points.' }))).filter, { powerName: ['longtooth shifting'] });
  });

  it('Halfling: "When you use the halfling second chance power, the attacker takes a -2 penalty to the new attack roll" (Halfling Agility)', () => {
    const t = one(automated(compile(feature({ name: 'Halfling Agility', text: 'When you use the halfling second chance power, the attacker takes a -2 penalty to the new attack roll.' }))));
    assert.deepEqual(t.filter, { powerName: ['halfling second chance'] });
    assert.equal(t.then.effects?.[0]?.kind, 'modifier');
  });

  it('a theme feature: "Whenever an enemy misses you with an attack, you can shift 2 squares as an immediate reaction" (Roof Runner, Guttersnipe)', () => {
    assert.equal(compile(feature({ name: 'Roof Runner', kind: 'themeFeature', text: 'Whenever an enemy misses you with an attack, you can shift 2 squares as an immediate reaction.' })).verdict, 'automated');
  });

  it('a theme feature: "When you use a channel divinity power, you gain a +1 bonus to all defenses until the end of your next turn" (Ordained Priest)', () => {
    assert.equal(compile(feature({ name: "Bahamut's Warding", kind: 'themeFeature', text: 'When you use a channel divinity power, you gain a +1 bonus to all defenses until the end of your next turn.' })).verdict, 'automated');
  });

  it('a class feature: "Whenever you use the healing word power, each enemy adjacent to the power\'s target takes radiant damage equal to your Charisma modifier" (Radiant Healing)', () => {
    const t = one(automated(compile(feature({ name: 'Radiant Healing', kind: 'classFeature', text: "Whenever you use the healing word power, each enemy adjacent to the power's target takes radiant damage equal to your Charisma modifier." }), { className: 'cleric' })));
    assert.deepEqual(t.filter, { powerName: ['healing word'] });
    assert.deepEqual(t.then.effects, [{ kind: 'damage', damage: { ability: 'cha', type: ['radiant'], auto: true }, who: 'eachAdjacentEnemy' }]);
  });

  it('a destiny feature: "Whenever you reduce an enemy to 0 hit points, you gain a +1 feat bonus to all defenses until the end of your next turn" (Sickening Finish)', () => {
    assert.equal(one(automated(compile(feature({ name: 'Sickening Finish', kind: 'destinyFeature', text: 'Whenever you reduce an enemy to 0 hit points, you gain a +1 feat bonus to all defenses until the end of your next turn.' })))).when, 'selfKills');
  });

  it('an item property: "Whenever you charge, you gain 5 temporary hit points" (Tusk Shield)', () => {
    assert.equal(one(automated(compile(feature({ name: 'Tusk Shield', kind: 'itemProperty', text: 'Whenever you charge, you gain 5 temporary hit points.' })))).when, 'charged');
  });

  it('every trigger compiled from a feature carries its key and label', () => {
    const t = one(compile(feature({ name: 'Dark Action', kind: 'pathFeature', text: 'When you spend an action point to take an extra action, you gain a +4 bonus to all defenses until the end of your next turn.' })));
    assert.equal(t.feature, 'darkAction');
    assert.equal(t.label, 'Dark Action');
  });
});

// ── S4 (resource.pactBoon): the pact-boon trigger line ────────────────────
// Every warlock pact boon prints the same head — "An enemy under your Warlock's
// Curse is reduced to 0 hit points or fewer" — and the boon fires only when the
// enemy that dropped was the CURSED one. Before S4 the designation was read only
// after "against", so `filter.designated` was missing and every boon fired on any
// enemy dropping.

describe('S4 — pact boons: the designation is read off the trigger SUBJECT', () => {
  it("Dark One's Blessing (Infernal pact): enemyDrops, filtered to the cursed enemy", () => {
    const t = one(automated(compile(feature({
      name: "Dark One's Blessing", kind: 'classFeature',
      text: "When an enemy under your Warlock's Curse is reduced to 0 hit points or fewer, you immediately gain temporary hit points equal to your level.",
    }), { className: 'warlock' })));
    assert.equal(t.when, 'enemyDrops');
    assert.equal(t.who, 'self');
    assert.deepEqual(t.filter, { designated: 'curse' });
    assert.deepEqual(t.then.effects, [{ kind: 'heal', asTempHp: true, level: 1, who: 'self' }]);
  });

  it('Misty Step (Fey pact): the same head, a free-action teleport offered to the seat', () => {
    const t = one(automated(compile(feature({
      name: 'Misty Step', kind: 'classFeature',
      text: "When an enemy under your Warlock's Curse is reduced to 0 hit points or fewer, you can immediately teleport 3 squares as a free action.",
    }), { className: 'warlock' })));
    assert.deepEqual(t.filter, { designated: 'curse' });
    assert.equal(t.actionCost, 'free');
    assert.equal(t.auto, false);
    assert.deepEqual(t.then.effects, [{ kind: 'teleport', squares: 3, who: 'self' }]);
  });

  it('Fate of the Void (Star pact): the head reads, the body does not — the boon fails loud', () => {
    // "a +1 bonus to any single d20 roll you make" is a bonus with no roll named: no `Modifier.applies`
    // says "the next d20 roll of the player's choosing", so the boon is reported rather than guessed at.
    assert.deepEqual(parseTriggerText("An enemy under your Warlock's Curse is reduced to 0 hit points or fewer"),
      { when: 'enemyDrops', who: 'self', filter: { designated: 'curse' } });
    const c = compile(feature({
      name: 'Fate of the Void', kind: 'classFeature',
      text: "When an enemy under your Warlock's Curse is reduced to 0 hit points or fewer, you gain a +1 bonus to any single d20 roll you make before the end of your next turn.",
    }), { className: 'warlock' });
    assert.equal(c.verdict, 'noted');
    assert.equal(c.triggers.length, 0);
    assert.match(c.notAutomated.join(' '), /any single d20 roll/);
  });

  it('the quarry and the oath say it the same way (the phrase family, not the warlock)', () => {
    assert.deepEqual(parseTriggerText("an enemy affected by your Hunter's Quarry drops to 0 hit points"),
      { when: 'enemyDrops', who: 'self', filter: { designated: 'quarry' } });
    assert.deepEqual(parseTriggerText('an enemy subject to your oath of enmity is reduced to 0 hit points'),
      { when: 'enemyDrops', who: 'self', filter: { designated: 'oath' } });
  });

  it('resource.usage: "one additional use of Channel Divinity" rides the trigger as an extraUse', () => {
    const t = one(automated(compile(feature({
      name: 'Divine Reserves', kind: 'pathFeature',
      text: 'When you spend an action point, you gain one additional use of Channel Divinity for this encounter.',
    }), { className: 'paladin' })));
    assert.equal(t.when, 'spendActionPoint');
    assert.deepEqual(t.then.effects, [{ kind: 'extraUse', power: 'channel divinity', scope: 'encounter', who: 'self' }]);
  });
});

// ── S13a: what the class matrix's vampire seat found (Phase 13) ──────────────
// The seat killed itself: Child of the Night's sunlight clause fired at the end of every turn (5 radiant, doubled by
// the vampire's own radiant vulnerability, and weakened), and the Aberrant Mark feats fired on every hit though
// they say "with a daily attack power". Both are heads whose tail narrows the moment; both must fail loud or carry
// the filter, never fire wide.
describe('S13a — a turn boundary with a narrowing tail fails loud; a hit "with a … power" carries the power filter', () => {
  it('"If you end your turn in direct sunlight and lack a protective covering…" (Child of the Night) is not an end-of-turn trigger', () => {
    assert.equal(parseTriggerText('If you end your turn in direct sunlight and lack a protective covering such as a cloak or other heavy clothing', 'you'), null);
    const c = compile(feature({
      name: 'Child of the Night', kind: 'classFeature',
      text: 'You have resist 5 necrotic. If you end your turn in direct sunlight and lack a protective covering such as a cloak or other heavy clothing, you take 5 radiant damage (plus additional damage from your radiant vulnerability) from the sunlight, and you are weakened (save ends).',
    }), { className: 'vampire' });
    assert.equal(c.triggers.length, 0, JSON.stringify(c.triggers));
    assert.deepEqual(c.resist, [{ type: 'necrotic', value: 5 }]);
    const sun = c.lines.find(l => /direct sunlight/.test(l.text));
    // SC1: sunlight is a dimension the delve does not model (rule 1) — the line is residual, never a trigger.
    assert.equal(sun?.verdict, 'noPlayEffect', JSON.stringify(c.lines));
    assert.equal(sun?.family, 'none.unmodeled');
  });
  it('"when you start your turn adjacent to an enemy" narrows the same way; the bare boundaries still read', () => {
    assert.equal(parseTriggerText('When you start your turn adjacent to an enemy', 'you'), null);
    assert.equal(parseTriggerText('If you end your turn within 2 squares of an ally', 'you'), null);
    assert.deepEqual(parseTriggerText('At the start of each of your turns'), { when: 'startOfTurn', who: 'self' });
    assert.deepEqual(parseTriggerText('At the end of each of your turns'), { when: 'endOfTurn', who: 'self' });
    assert.deepEqual(parseTriggerText('Whenever you end your turn', 'you'), { when: 'endOfTurn', who: 'self' });
    assert.equal(parseTriggerText('Whenever the dragon ends its turn')?.when, 'endOfTurn');
  });
  it('"Whenever you hit an enemy with a daily attack power" (Aberrant Mark of Madness) fires only on a daily hit', () => {
    assert.deepEqual(parseTriggerText('Whenever you hit an enemy with a daily attack power', 'you'), { when: 'hit', who: 'self', filter: { usage: ['daily'] } });
    assert.deepEqual(parseTriggerText('When you hit with an encounter or daily attack power', 'you'), { when: 'hit', who: 'self', filter: { usage: ['encounter', 'daily'] } });
    assert.deepEqual(parseTriggerText('Whenever you hit an enemy with an arcane power', 'you'), { when: 'hit', who: 'self', filter: { keyword: ['arcane'] } });
    const t = one(automated(compile(feature({
      name: 'Aberrant Mark of Madness',
      text: 'Whenever you hit an enemy with a daily attack power, that enemy takes a -2 penalty to Will until the end of the encounter.',
    }))));
    assert.equal(t.when, 'hit');
    assert.deepEqual(t.filter, { usage: ['daily'] });
    assert.equal(t.then.effects[0]?.kind, 'defenseBonus');
  });
  it('"with an attack power" is every hit (Longhand Bravo); "with an arcane necromancy attack power" (Necromancy Apprentice) is the two keywords', () => {
    assert.deepEqual(parseTriggerText('When you hit an enemy with an attack power', 'you'), { when: 'hit', who: 'self' });
    // 0.8.318 (round 4): the two keywords side by side are ONE power carrying both (`keywordAll`), not either.
    assert.deepEqual(parseTriggerText('When you hit at least one target with an arcane necromancy attack power', 'you'), { when: 'hit', who: 'self', filter: { keywordAll: ['arcane', 'necromancy'] } });
    // The item's own qualifier (S8b: the seat wields the item the block is printed on). 0.8.331 (lane items-owed-1003):
    // it is the attack made THROUGH that implement — the own-item marker the item compiler binds to the item's name.
    assert.deepEqual(parseTriggerText('Whenever you hit an enemy with a primal attack power using this totem', 'you'), { when: 'hit', who: 'self', filter: { keyword: ['primal'], weaponName: ['$this'] } });
    // Coverage batch 3: a power "using this weapon" is a weapon attack (an implement power does not use it).
    // 0.8.330 (lane pn-wrong-auto-3): the item's own weapon — the marker the item compiler binds to the item's name.
    assert.deepEqual(parseTriggerText('When you hit with a power using this weapon', 'you'), { when: 'hit', who: 'self', filter: { weaponOnly: true, weaponName: ['$this'] } });
  });
  it('a hit "with a power" the grammar cannot name fails loud instead of firing on every hit', () => {
    assert.equal(parseTriggerText('Whenever you hit an enemy with a power associated with this feat', 'you'), null);
    // "an unaugmented at-will psionic attack power while you have at least 1 power point" (Defensive Aura): the
    // augment state is not a filter the engine has — loud, not every hit.
    assert.equal(parseTriggerText('Whenever you hit with an unaugmented at-will psionic attack power while you have at least 1 power point', 'you'), null);
    // The wield stays what it was: "with a melee attack" is the attack kind, not a power phrase.
    assert.deepEqual(parseTriggerText('Whenever you hit an enemy with a melee attack', 'you'), { when: 'hit', who: 'self', filter: { attackKind: ['melee'] } });
  });
});
