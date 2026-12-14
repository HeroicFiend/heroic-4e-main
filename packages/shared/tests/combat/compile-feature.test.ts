/**
 * Feature compiler — class features, racial traits, theme / path / destiny
 * features, feats and item properties through ONE grammar, every sentence
 * with a verdict (Update 1, Phase 0: nothing silent).
 *
 * The rows are the style spec: a feature's printed text in, the verdict per
 * line and the engine data out. The override table is consulted first and
 * every entry names its reason; the residual policy's families carry their
 * rule number; everything else is noted with a concept family.
 *
 * Run: npx tsx --test packages/shared/tests/combat/compile-feature.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  compileFeature, featureKeyOf, rollupLines, splitSentences, tallyLines,
  type CompiledFeature, type FeatureInput, type SheetLine,
} from '../../src/combat/compileFeature.js';
import { FEATURE_OVERRIDES } from '../../src/combat/featureOverrides.js';
import { familyOf, isNoPlayEffect, RESIDUAL_RULE, verdictOfNotes } from '../../src/combat/families.js';
import type { AbilityKey, Effect } from '../../src/combat/types.js';

const FIGHTER = { str: 18, con: 16, dex: 13, int: 10, wis: 12, cha: 8 } as Record<AbilityKey, number>;

function feature(over: Partial<FeatureInput> & { name: string; text: string | null }): FeatureInput {
  return { id: over.id ?? over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: over.name, kind: over.kind ?? 'classFeature', text: over.text, hasBuilderRules: over.hasBuilderRules ?? false, level: over.level ?? null };
}

function compile(input: FeatureInput, ctx: { level?: number; className?: string } = {}): CompiledFeature {
  return compileFeature(input, { level: ctx.level ?? 5, abilities: FIGHTER, className: ctx.className ?? 'fighter' });
}

const verdicts = (c: CompiledFeature): string[] => c.lines.map(l => l.verdict);
const noted = (c: CompiledFeature): SheetLine[] => c.lines.filter(l => l.verdict === 'noted');

// ── The override table ────────────────────────────────────────────────────

describe('compileFeature — the override table', () => {
  it('every override entry states why the grammar cannot express it', () => {
    for (const def of FEATURE_OVERRIDES) {
      assert.ok(typeof def.reason === 'string' && def.reason.trim().length >= 20, `${def.key} has no reason`);
    }
  });

  it("Battlerager Vigor's three sentences: the on-hit temp hp, (SC1) the damage bonus and (SC2) the miss grant are automated", () => {
    const c = compile(feature({ name: 'Battlerager Vigor', text: 'Whenever you hit an enemy with a melee or a close weapon attack, you gain temporary hit points equal to your Constitution modifier.' }));
    assert.equal(c.via, 'override');
    assert.equal(c.overrideKey, 'battleragerVigor');
    assert.equal(c.triggers.length, 2, 'SC2: the missedAll trigger beside the on-hit one');
    assert.equal(c.triggers[0].when, 'hit');
    assert.equal(c.triggers[1].when, 'missedAll');
    assert.deepEqual(c.triggers[0].then.effects?.[0], { kind: 'heal', tempHp: 3, who: 'self', stackTempHp: true });
    assert.equal(c.lines[0].verdict, 'automated');
    assert.equal(c.lines[0].via, 'override');
    assert.match(c.lines[0].note ?? '', /stackTempHp/);
    assert.equal(noted(c).length, 0, 'SC2: the miss grant is a decided automated line');
    assert.equal(c.verdict, 'automated');
    assert.equal(c.notAutomated.length, 0);
    assert.equal(c.modifiers.length, 2, 'SC1: the +1/+2 damage bonus under self.hasTempHp');
  });

  it('Combat Challenge (a power name the stamp grants) compiles to its three triggers', () => {
    const c = compile(feature({ name: 'Combat Challenge', text: null }));
    assert.equal(c.via, 'override');
    assert.deepEqual(c.triggers.map(t => t.when), ['afterAttack', 'markedEnemyAttacksOther', 'markedEnemyShifts']);
  });

  it('an override with a manual leaf is a control (Prime Shot)', () => {
    const c = compile(feature({ name: 'Prime Shot', text: 'If no allies are closer to the target than you, you gain a +1 bonus to ranged attack rolls against that target.' }), { className: 'ranger' });
    assert.equal(c.lines[0].verdict, 'manual');
    assert.equal(c.modifiers.length, 1);
  });

  it('a restricted override does not match another class (the Cleric\'s Armor of Faith utility)', () => {
    const c = compile(feature({ name: 'Armor of Faith', text: 'Until the end of the encounter, you gain a +2 power bonus to AC.', hasBuilderRules: false }), { className: 'cleric' });
    assert.notEqual(c.via, 'override');
  });

  it('a hybrid variant name matches the same entry', () => {
    const c = compile(feature({ name: 'Battlerager Vigor (Hybrid)', text: '' }));
    assert.equal(c.overrideKey, 'battleragerVigor');
  });
});

// ── The grammar ───────────────────────────────────────────────────────────

describe('compileFeature — triggers through the grammar', () => {
  it('"Whenever an enemy hits you with a melee attack, you can shift 1 square as a free action" → a free trigger', () => {
    const c = compile(feature({ name: 'Nimble Step', kind: 'racialTrait', text: 'Whenever an enemy hits you with a melee attack, you can shift 1 square as a free action.' }));
    assert.equal(c.verdict, 'automated');
    assert.equal(c.triggers.length, 1);
    const t = c.triggers[0];
    assert.equal(t.when, 'hit');
    assert.equal(t.who, 'enemy');
    assert.equal(t.actionCost, 'free');
    // A free action is the seat's choice: offered, never forced.
    assert.equal(t.auto, false);
    assert.equal(t.feature, 'nimbleStep');
    assert.deepEqual(t.then.effects, [{ kind: 'shift', optional: true, squares: 1, who: 'self' }]);
  });

  it('"When you are hit by an attack" reads the OWNER as the target, not the attacker', () => {
    const c = compile(feature({ name: 'Stone Skin', kind: 'racialTrait', text: 'When you are hit by a melee attack, you can shift 1 square as a free action.' }));
    assert.equal(c.triggers[0]?.when, 'hit');
    assert.equal(c.triggers[0]?.who, 'enemy');
  });

  it('"Once per round, when you hit an enemy with a melee attack, the target takes 1d6 extra damage" → an owner-attacks trigger with a per-round budget', () => {
    const c = compile(feature({ name: 'Bloody Strikes', text: 'Once per round, when you hit an enemy with a melee attack, the target takes 1d6 extra damage.' }));
    assert.equal(c.verdict, 'automated');
    const t = c.triggers[0];
    assert.equal(t.when, 'hit');
    assert.equal(t.who, 'self');
    assert.deepEqual(t.filter, { attackKind: ['melee'], oncePerRound: true });
    assert.equal(t.actionCost, 'none');
    assert.deepEqual(t.then.effects, [{ kind: 'damage', damage: { dice: '1d6', type: [], auto: true, extra: true }, who: 'target' }]);
  });

  it('an immediate interrupt from a feature is the seat\'s choice (auto false)', () => {
    const c = compile(feature({ name: 'Warding Step', text: 'When an enemy hits you, you can shift 1 square as an immediate interrupt.' }));
    assert.equal(c.triggers[0]?.actionCost, 'immediateInterrupt');
    assert.equal(c.triggers[0]?.auto, false);
  });

  it('"At the start of your turn, you can make a saving throw against one effect that a save can end" (Font of Life) → a startOfTurn save', () => {
    const c = compile(feature({ name: 'Font of Life', text: 'At the start of your turn, you can make a saving throw against one effect that a save can end. On a save, the effect immediately ends, preventing it from affecting you on your current turn.' }), { className: 'warden' });
    const t = c.triggers[0];
    assert.equal(t.when, 'startOfTurn');
    assert.equal(t.who, 'self');
    assert.equal(t.then.effects?.[0]?.kind, 'save');
    assert.equal(c.lines[0].verdict, 'automated');
    // The second sentence restates the timing; it is noted, never dropped.
    assert.equal(c.lines[1].verdict, 'noted');
  });

  it('a trigger head the grammar cannot read is noted with its family (a rune-state head, Phase 6)', () => {
    // S2b: the Action feature family compiles now (see "S2b — action points" below); the fail-loud contract is
    // pinned on a head the vocabulary still lacks.
    const c = compile(feature({ name: 'Bloody Vengeance', kind: 'classFeature', text: 'Whenever you enter a new rune state, you gain a +2 bonus to attack rolls until the end of your next turn.' }), { className: 'runepriest' });
    assert.equal(c.triggers.length, 0);
    assert.equal(c.verdict, 'noted');
    assert.match(c.notAutomated.join(' '), /trigger not understood/);
    assert.equal(familyOf(c.notAutomated[0]), 'misc.trigger');
  });

  it('a level-scaling tail is resolved before the grammar sees it', () => {
    const c = compile(feature({ name: 'Scaling Bite', text: 'Once per round, when you hit an enemy with a melee attack, the target takes 1d6 extra damage. Level 11: 2d6 extra damage.' }), { level: 15 });
    const t = c.triggers[0];
    assert.deepEqual(t.then.effects?.[0], { kind: 'damage', damage: { dice: '2d6', type: [], auto: true, extra: true }, who: 'target' });
  });

  it('an ability count the sheet knows is substituted ("equal to your Constitution modifier")', () => {
    const c = compile(feature({ name: 'Vigorous Hit', text: 'Whenever you hit an enemy with a melee attack, you gain temporary hit points equal to your Constitution modifier.' }));
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    assert.deepEqual(c.triggers[0].then.effects, [{ kind: 'heal', tempHp: 3, who: 'self' }]);
  });
});

describe('compileFeature — sentences without a trigger', () => {
  it('a standing resistance lands on the combatant', () => {
    const c = compile(feature({ name: 'Cold Blood', kind: 'racialTrait', text: 'You gain resist 5 cold.' }));
    assert.deepEqual(c.resist, [{ type: 'cold', value: 5 }]);
    assert.equal(c.verdict, 'automated');
  });

  it('a permanent scoped modifier compiles from prose (Weapon Focus without rule nodes): the chosen group is a control, the tier is read', () => {
    const c = compile(feature({ name: 'Weapon Focus', kind: 'feat', text: 'Choose a weapon group, such as spear or heavy blade. You gain a +1 feat bonus to the damage rolls of weapon attacks that you make with a weapon from that group. This bonus increases to +2 at 11th level and +3 at 21st level.' }), { level: 15 });
    // "Choose a weapon group…" is the builder's choice (rule 2); the bonus is a manual toggle labelled with the scope the text cannot name.
    assert.deepEqual(verdicts(c), ['noPlayEffect', 'manual']);
    assert.equal(c.verdict, 'manual');
    assert.equal(c.triggers.length, 0);
    assert.equal(c.modifiers.length, 1);
    assert.equal(c.modifiers[0].applies, 'damage');
    assert.equal(c.modifiers[0].type, 'feat');
    assert.equal(c.modifiers[0].value, 2);
    assert.match(JSON.stringify(c.modifiers[0].predicate), /"kind":"manual"/);
    assert.match(JSON.stringify(c.modifiers[0].predicate), /"keyword","any":\["weapon"\]/);
  });

  it('with rule nodes, a stamped rider sentence is the builder\'s (Weapon Focus on a saved sheet); the scaling sentence folds into it', () => {
    const c = compile(feature({ name: 'Weapon Focus', kind: 'feat', hasBuilderRules: true, text: 'You gain a +1 feat bonus to the damage rolls of weapon attacks that you make with a weapon from that group. This bonus increases to +2 at 11th level and +3 at 21st level.' }));
    assert.deepEqual(verdicts(c), ['automated']);
    assert.deepEqual(c.lines.map(l => l.via), ['builder']);
    assert.equal(c.verdict, 'automated');
    assert.equal(c.modifiers.length, 0, 'the stamp carries it; the grammar must not double it');
  });

  it("Toughness's scaling sentence folds into the hit-point sentence, which is the builder's", () => {
    const c = compile(feature({ name: 'Toughness', kind: 'feat', hasBuilderRules: true, text: 'You gain 5 additional hit points. These additional hit points increase to 10 at 11th level and 15 at 21st level.' }), { level: 12 });
    assert.deepEqual(c.lines.map(l => l.via), ['builder']);
    assert.equal(c.lines[0].text, 'You gain 10 additional hit points.');
    assert.equal(c.verdict, 'automated');
  });

  it("Dwarven Resilience's grant sentence is the builder's; the power compiles elsewhere", () => {
    const c = compile(feature({ name: 'Dwarven Resilience', kind: 'racialTrait', hasBuilderRules: true, text: 'You have the dwarven resilience power.' }));
    assert.equal(c.verdict, 'automated');
    assert.equal(c.via, 'builder');
    assert.equal(c.triggers.length, 0);
  });

  it('a rider with no event to hang on is noted, not applied', () => {
    const c = compile(feature({ name: 'Odd Feature', text: 'You can shift 1 square.' }));
    assert.equal(c.verdict, 'noted');
    assert.match(c.notAutomated[0], /no trigger to apply it on/);
    assert.equal(c.triggers.length, 0);
  });
});

describe('compileFeature — the residual policy', () => {
  it('out-of-combat text is no play effect under rule 1', () => {
    const c = compile(feature({ name: 'Elven Tongue', kind: 'racialTrait', text: 'You can speak Elven.' }));
    assert.equal(c.verdict, 'noPlayEffect');
    assert.equal(c.lines[0].rule, 1);
    assert.equal(c.lines[0].via, 'residual');
    assert.equal(c.notAutomated.length, 0);
  });

  it('builder-side text without rule nodes is no play effect under rule 2', () => {
    const c = compile(feature({ name: 'Blade Training', text: 'You gain proficiency with the longsword.' }));
    assert.equal(c.verdict, 'noPlayEffect');
    assert.equal(c.lines[0].rule, 2);
  });

  it('a restated engine rule is no play effect under rule 3', () => {
    const c = compile(feature({ name: 'Stacking Note', text: 'Bonuses of the same type do not stack.' }));
    assert.equal(c.verdict, 'noPlayEffect');
    assert.equal(c.lines[0].rule, 3);
  });

  it('a residual line next to a noted line rolls up to noted', () => {
    const c = compile(feature({ name: 'Mixed', text: 'You can speak Elven. Your allies gain a +2 bonus to speed.' }));
    assert.equal(c.verdict, 'noted');
    assert.deepEqual(verdicts(c), ['noPlayEffect', 'noted']);
  });

  // S6: the fixture's scope was "while raging", which the grammar now reads (`self.stance`); the row keeps its
  // purpose with a scope the grammar cannot read.
  it('a residual line next to a control rolls up to a control (S2a)', () => {
    // 0.8.331 (lane druid-grammar-1003, owed item 6 — contract moved by design): a SPEED bonus behind a hand switch is no
    // longer a control (nothing ever offered it; it is said instead), so the control in this row is a defense bonus's.
    const c = compile(feature({ name: 'Mixed', text: 'You can speak Elven. You gain a +2 bonus to AC while singing.' }));
    assert.equal(c.verdict, 'manual');
    assert.deepEqual(verdicts(c), ['noPlayEffect', 'manual']);
    assert.equal(c.modifiers[0].applies, 'defense');
    assert.deepEqual(c.modifiers[0].predicate, { kind: 'manual', label: 'while singing' });
  });

  it('"You gain a +2 bonus to speed while raging." (S6) is a bonus scoped by the rage, no control', () => {
    const c = compile(feature({ name: 'Rager', text: 'You gain a +2 bonus to speed while raging.' }));
    assert.equal(c.verdict, 'automated');
    assert.deepEqual(c.modifiers[0].predicate, { kind: 'self.stance', form: 'rage' });
  });

  it('every no-play-effect family carries a rule number', () => {
    for (const key of Object.keys(RESIDUAL_RULE)) assert.ok(isNoPlayEffect(key), key);
    assert.equal(verdictOfNotes(['You can speak Elven']), 'noPlayEffect');
    assert.equal(verdictOfNotes(['You can speak Elven', 'the target is affected by the flames']), 'noted');
    assert.equal(verdictOfNotes([]), 'automated');
  });
});

describe('compileFeature — shape', () => {
  it('an element with no text is automated with no lines (nothing to do)', () => {
    const c = compile(feature({ name: 'Blank', text: '' }));
    assert.equal(c.verdict, 'automated');
    assert.equal(c.via, 'empty');
    assert.deepEqual(c.lines, []);
  });

  it('splits sentences on terminal punctuation followed by a capital, and strips markup', () => {
    assert.deepEqual(splitSentences('You gain resist 5 cold.\r\tWhen you charge, you deal 1d6 extra damage. (See below.)'), ['You gain resist 5 cold.', 'When you charge, you deal 1d6 extra damage.', '(See below.)']);
    assert.deepEqual(splitSentences('<p>You gain resist 5 cold.</p>'), ['You gain resist 5 cold.']);
    assert.deepEqual(splitSentences(null), []);
  });

  it('featureKeyOf is stable and apostrophe-blind', () => {
    assert.equal(featureKeyOf("Hunter's Quarry"), 'huntersQuarry');
    assert.equal(featureKeyOf('Sohei Flurry'), 'soheiFlurry');
    assert.equal(featureKeyOf('  '), 'feature');
  });

  it('rollupLines and tallyLines follow the audit\'s roll-up', () => {
    const l = (verdict: SheetLine['verdict']): SheetLine => ({ source: 'x', kind: 'feat', text: 't', verdict, via: 'grammar' });
    assert.equal(rollupLines([l('automated')]), 'automated');
    assert.equal(rollupLines([l('automated'), l('manual')]), 'manual');
    assert.equal(rollupLines([l('automated'), l('noPlayEffect')]), 'noPlayEffect');
    assert.equal(rollupLines([l('noPlayEffect'), l('noted')]), 'noted');
    assert.equal(rollupLines([]), 'automated');
    assert.deepEqual(tallyLines([l('automated'), l('noted'), l('noted')]), { automated: 1, manual: 0, noPlayEffect: 0, noted: 2 });
  });

  it('every noted line names a concept family (unclassified when none claims it)', () => {
    const c = compile(feature({ name: 'Strange', text: 'Your shadow whispers the names of the dead to you when you sleep near a grave.' }));
    for (const l of noted(c)) assert.ok(typeof l.family === 'string' && l.family.length > 0);
  });

  it('kind and owner pass through to every line', () => {
    const c = compile(feature({ name: 'Sohei Discipline', kind: 'themeFeature', text: 'Once per round, when you hit an enemy with a melee attack, the target takes 1d6 extra damage.' }));
    assert.ok(c.lines.every(l => l.kind === 'themeFeature' && l.source === 'Sohei Discipline'));
  });
});

// ── Update 1, S2a: the standing modifier and the predicate grammar through the feature compiler ──

describe('compileFeature — S2a: standing modifiers from prose', () => {
  const mods = (c: CompiledFeature) => c.modifiers.map(m => ({ a: m.applies, t: m.type, v: m.value, ...(m.skill ? { sk: m.skill } : {}), ...(m.defenses ? { d: m.defenses } : {}), p: m.predicate }));

  it('a scoped damage bonus lands on the combatant with its predicate (no trigger, no clock)', () => {
    const c = compile(feature({ name: 'Melee Focus', kind: 'feat', text: 'You gain a +2 power bonus to damage rolls with melee attacks.' }));
    assert.equal(c.verdict, 'automated');
    assert.equal(c.lines[0].via, 'grammar');
    assert.deepEqual(mods(c), [{ a: 'damage', t: 'power', v: 2, p: { kind: 'attackType', any: ['melee'] } }]);
    assert.equal(c.triggers.length, 0);
  });

  it('Kensei Focus: a named weapon', () => {
    const c = compile(feature({ name: 'Kensei Focus Greatsword', kind: 'unattributed', text: 'You gain a +1 bonus to weapon attack rolls with a Greatsword.' }));
    assert.equal(c.verdict, 'automated');
    assert.deepEqual(mods(c)[0].p, { kind: 'and', all: [{ kind: 'keyword', any: ['weapon'] }, { kind: 'weaponName', any: ['greatsword'] }] });
  });

  it('the hybrid defense spelling and a racial defense list', () => {
    assert.deepEqual(mods(compile(feature({ name: 'Hybrid Avenger Will', kind: 'unattributed', text: 'You gain a +1 bonus to Will Defense Class Bonus.' }))), [{ a: 'defense', t: 'untyped', v: 1, d: ['will'], p: { kind: 'always' } }]);
    assert.deepEqual(mods(compile(feature({ name: 'Human Defense Bonuses', kind: 'racialTrait', text: 'You gain a +1 racial bonus to Fortitude, Reflex, and Will.' }))), [{ a: 'defense', t: 'racial', v: 1, d: ['fort', 'ref', 'will'], p: { kind: 'always' } }]);
  });

  it('skills, a skill list and a racial skill bonus without "checks"', () => {
    assert.deepEqual(mods(compile(feature({ name: 'Psionic Skill (Acrobatics)', kind: 'unattributed', text: 'You gain a +2 feat bonus to acrobatics checks.' }))), [{ a: 'skill', t: 'feat', v: 2, sk: 'Acrobatics', p: { kind: 'always' } }]);
    assert.deepEqual(mods(compile(feature({ name: 'Moon Elf Skill Bonuses', kind: 'racialTrait', text: 'You gain a +2 bonus to Insight checks and Streetwise checks.' }))).map(m => m.sk), ['Insight', 'Streetwise']);
    assert.deepEqual(mods(compile(feature({ name: 'Endurance Bonus', kind: 'racialTrait', text: 'Gain a +2 racial bonus to Endurance.' }))), [{ a: 'skill', t: 'racial', v: 2, sk: 'Endurance', p: { kind: 'always' } }]);
  });

  it("the armor worn (Warpriest's Training, Vampiric Reflexes)", () => {
    assert.deepEqual(mods(compile(feature({ name: "Warpriest's Training", kind: 'pathFeature', text: 'You gain a +1 bonus to AC while wearing heavy armor.' }))), [{ a: 'defense', t: 'untyped', v: 1, d: ['ac'], p: { kind: 'self.armor', any: ['heavy'] } }]);
    const v = compile(feature({ name: 'Vampiric Reflexes', text: "You gain a +2 shield bonus to AC while you are wearing cloth armor or no armor and aren't using a shield." }), { className: 'vampire' });
    assert.equal(v.verdict, 'automated');
    assert.deepEqual(mods(v)[0].p, { kind: 'and', all: [{ kind: 'self.armor', any: ['cloth', 'none'] }, { kind: 'not', p: { kind: 'self.wielding', what: 'shield' } }] });
  });

  it('the wield (Two-Weapon Defense without rule nodes, Shield Specialization)', () => {
    assert.deepEqual(mods(compile(feature({ name: 'Two-Weapon Defense', kind: 'feat', text: 'While wielding a melee weapon in each hand, you gain a +1 shield bonus to AC and Reflex.' }))), [{ a: 'defense', t: 'shield', v: 1, d: ['ac', 'ref'], p: { kind: 'self.wielding', what: 'twoWeapons' } }]);
    assert.deepEqual(mods(compile(feature({ name: 'Shield Specialization', kind: 'feat', text: 'You gain a +1 feat bonus to AC and Reflex when using a shield with which you are proficient.' })))[0].p, { kind: 'self.wielding', what: 'shield' });
  });

  it('bloodied on either side, a condition on the target, a mark, a designation', () => {
    assert.deepEqual(mods(compile(feature({ name: 'Level 10 Mercenary Feature', kind: 'themeFeature', text: 'Benefit: While you are bloodied, you gain a +1 power bonus to all defenses.' })))[0].p, { kind: 'self.bloodied' });
    assert.deepEqual(mods(compile(feature({ name: 'Vicious Spirit', kind: 'feat', text: 'You gain a +2 bonus to damage rolls against bloodied enemies.' })))[0].p, { kind: 'target.isBloodied' });
    assert.deepEqual(mods(compile(feature({ name: 'Unfair Advantage', kind: 'pathFeature', text: 'You gain a +2 bonus to melee attack rolls against prone creatures.' })))[0].p, { kind: 'and', all: [{ kind: 'attackType', any: ['melee'] }, { kind: 'target.has', condition: 'prone' }] });
    assert.deepEqual(mods(compile(feature({ name: 'Marked Prey', kind: 'feat', text: 'You gain a +1 bonus to attack rolls against enemies marked by you.' })))[0].p, { kind: 'target.markedByMe' });
    assert.deepEqual(mods(compile(feature({ name: 'Quarry Focus', kind: 'feat', text: 'You gain a +2 bonus to damage rolls against your quarry.' })))[0].p, { kind: 'target.designated', which: 'quarry' });
  });

  it('adjacency, flanking, distance, allies adjacent to the target, size', () => {
    assert.deepEqual(mods(compile(feature({ name: 'Shoulder to Shoulder', kind: 'feat', text: 'You gain a +1 bonus to AC while you are adjacent to an ally.' })))[0].p, { kind: 'self.adjacentTo', who: 'ally' });
    assert.deepEqual(mods(compile(feature({ name: 'Flanker', kind: 'feat', text: 'You gain a +1 bonus to attack rolls when you are flanking.' })))[0].p, { kind: 'flanking' });
    assert.deepEqual(mods(compile(feature({ name: 'Point-Blank', kind: 'feat', text: 'You gain a +1 bonus to ranged attack rolls against enemies within 5 squares of you.' })))[0].p, { kind: 'and', all: [{ kind: 'attackType', any: ['ranged'] }, { kind: 'target.within', squares: 5 }] });
    assert.deepEqual(mods(compile(feature({ name: 'Pack Attack', kind: 'feat', text: 'You gain a +2 bonus to damage rolls against a target that is adjacent to an ally.' })))[0].p, { kind: 'ally.adjacentTo', who: 'target' });
    assert.deepEqual(mods(compile(feature({ name: 'Giant Killer', kind: 'feat', text: 'You gain a +2 bonus to damage rolls against creatures larger than you.' })))[0].p, { kind: 'target.sizeRelative', is: 'larger' });
  });

  it('power class, usage, keyword and the defense attacked', () => {
    assert.deepEqual(mods(compile(feature({ name: 'Warlock Focus', kind: 'feat', text: 'You gain a +1 bonus to attack rolls with warlock powers.' })))[0].p, { kind: 'power.class', any: ['warlock'] });
    assert.deepEqual(mods(compile(feature({ name: 'Practiced At-Will', kind: 'feat', text: 'You gain a +1 bonus to attack rolls with at-will attack powers.' })))[0].p, { kind: 'usage', any: ['atWill'] });
    assert.deepEqual(mods(compile(feature({ name: 'Venom Hand Killer', kind: 'feat', text: 'You gain a +2 feat bonus to poison damage rolls.' })))[0].p, { kind: 'keyword', any: ['poison'] });
    assert.deepEqual(mods(compile(feature({ name: 'Will Breaker', kind: 'feat', text: 'You gain a +1 bonus to attack rolls with implement attacks vs. Will.' })))[0].p, { kind: 'and', all: [{ kind: 'implement' }, { kind: 'vsDefense', any: ['will'] }] });
  });

  it('opportunity attacks, charges, basic attacks', () => {
    assert.deepEqual(mods(compile(feature({ name: 'Focused Superiority', kind: 'feat', text: 'You gain a +1 bonus to damage rolls with opportunity attacks.' })))[0].p, { kind: 'opportunityAttack' });
    const charge = compile(feature({ name: 'Powerful Charge', kind: 'feat', text: 'When you charge, you gain a +2 bonus to damage and a +2 bonus to bull rush attempts.' }));
    assert.deepEqual(mods(charge), [{ a: 'damage', t: 'untyped', v: 2, p: { kind: 'charging' } }]);
    // The bull-rush half has no slot in the engine: noted, never dropped.
    assert.equal(charge.verdict, 'noted');
    assert.match(charge.notAutomated[0], /bull rush/);
    assert.deepEqual(mods(compile(feature({ name: 'Basic Focus', kind: 'feat', text: 'You gain a +1 bonus to attack rolls with melee basic attacks.' })))[0].p, { kind: 'basic', which: 'melee' });
  });

  it('saving throws: against a keyword, against conditions, the death save', () => {
    assert.deepEqual(mods(compile(feature({ name: 'Cast-Iron Stomach', kind: 'racialTrait', text: 'You have a +5 racial bonus to saving throws against poison.' }))), [{ a: 'save', t: 'racial', v: 5, p: { kind: 'keyword', any: ['poison'] } }]);
    assert.deepEqual(mods(compile(feature({ name: "Basilisk's Boon", kind: 'pathFeature', text: 'You gain a +2 bonus to saving throws against effects that immobilize, restrain, or slow you.' })))[0].p, { kind: 'keyword', any: ['immobilized', 'restrained', 'slowed'] });
    assert.deepEqual(mods(compile(feature({ name: 'Periapt of Recovery', kind: 'itemProperty', text: 'Gain a +2 item bonus to death saving throws.' }))), [{ a: 'save', t: 'item', v: 2, p: { kind: 'keyword', any: ['death'] } }]);
  });

  it('speed and initiative', () => {
    assert.deepEqual(mods(compile(feature({ name: "Spider's Swiftness", kind: 'feat', text: 'You gain a +1 feat bonus to speed.' }))), [{ a: 'speed', t: 'feat', v: 1, p: { kind: 'always' } }]);
    assert.deepEqual(mods(compile(feature({ name: 'Martial Alacrity', kind: 'feat', text: 'You gain a +2 feat bonus to initiative checks.' }))), [{ a: 'initiative', t: 'feat', v: 2, p: { kind: 'always' } }]);
  });

  it('an item property: "with this weapon" names the item; a bow-or-crossbow scope', () => {
    const c = compile(feature({ name: 'Frost Weapon +2', kind: 'itemProperty', text: 'You gain a +2 item bonus to damage rolls with this weapon.' }));
    assert.deepEqual(mods(c), [{ a: 'damage', t: 'item', v: 2, p: { kind: 'weaponName', any: ['Frost Weapon'] } }]);
    assert.deepEqual(mods(compile(feature({ name: 'Bracers of Archery', kind: 'itemProperty', text: 'Gain a +2 item bonus to damage rolls when attacking with a bow or crossbow.' })))[0].p, { kind: 'weaponGroup', any: ['bow', 'crossbow'] });
  });
});

describe('compileFeature — S2a: controls, carried scopes, scaling and the builder boundary', () => {
  it('a scope the grammar cannot read is a control (manual), never silent (Lost in the Crowd)', () => {
    const c = compile(feature({ name: 'Lost in the Crowd', kind: 'feat', text: 'You gain a +2 bonus to AC when you are adjacent to at least two enemies larger than you.' }));
    assert.equal(c.verdict, 'manual');
    assert.deepEqual(c.modifiers[0].predicate, { kind: 'manual', label: 'when you are adjacent to at least two enemies larger than you' });
    assert.match(c.lines[0].note ?? '', /^control: /);
  });

  it('"you gain the following benefits" carries its scope into the sentences after it (Arkhosian Fang Student)', () => {
    const c = compile(feature({ name: 'Arkhosian Fang Student', kind: 'feat', text: 'When you are attacking with a bastard sword and you have proficiency with that weapon, you gain the following two benefits. You gain a +1 bonus to damage rolls. Your attacks with the weapon deal 1d6 extra damage on a critical hit.' }));
    assert.deepEqual(verdicts(c), ['automated', 'automated', 'noted']);
    assert.deepEqual(c.modifiers[0].predicate, { kind: 'weaponName', any: ['bastard sword'] });
    // S3: the extra damage itself compiles now; what stays unautomated is the crit gate on it.
    assert.equal(c.lines[2].family, 'damage.weaponDieOrCrit');
  });

  it('a tier-scaled bonus reads the level (Iron Will at 21st: +4)', () => {
    const c = compile(feature({ name: 'Iron Will', kind: 'feat', text: 'You gain a +2 feat bonus to Will. This bonus increases to +3 at 11th level and +4 at 21st level.' }), { level: 21 });
    assert.deepEqual(verdicts(c), ['automated']);
    assert.equal(c.modifiers[0].value, 4);
  });

  it('a scaled resistance (Elemental Infusion at 12th: resist 10)', () => {
    const c = compile(feature({ name: 'Elemental Infusion', kind: 'feat', text: 'You gain resist 5 fire. At 11th level, the resistance improves to 10. At 21st level, the resistance improves to 15.' }), { level: 12 });
    assert.equal(c.verdict, 'automated');
    assert.deepEqual(c.resist, [{ type: 'fire', value: 10 }]);
  });

  it('"The bonus equals your Constitution modifier" folds into the bonus (a pact reward)', () => {
    const c = compile(feature({ name: 'Infernal Pact Reward', text: 'You gain a bonus to damage rolls with warlock powers. The bonus equals your Constitution modifier.' }), { className: 'warlock' });
    assert.equal(c.verdict, 'automated');
    assert.deepEqual(c.modifiers, [{ source: 'Infernal Pact Reward', applies: 'damage', type: 'untyped', value: 3, predicate: { kind: 'power.class', any: ['warlock'] } }]);
  });

  it('"Level 15: +3 item bonus." on an item property scales the bonus like a dice tail', () => {
    const c = compile(feature({ name: "Tiamat's Insatiable Greed", kind: 'itemProperty', text: 'You gain a +1 item bonus to damage rolls against any creature that has damaged you since the end of your last turn. Level 15: +3 item bonus. Level 25: +5 item bonus.' }), { level: 16 });
    assert.equal(c.modifiers[0].value, 3);
    assert.equal(c.verdict, 'manual');
  });

  it('"At level 5, you gain…" is a level gate on the sentence', () => {
    const at4 = compile(feature({ name: 'Dark Moon Coven', text: 'At level 5, you gain a +2 bonus to Intimidate checks and Stealth checks.' }), { level: 4 });
    assert.equal(at4.modifiers.length, 0);
    const at6 = compile(feature({ name: 'Dark Moon Coven', text: 'At level 5, you gain a +2 bonus to Intimidate checks and Stealth checks.' }), { level: 6 });
    assert.deepEqual(at6.modifiers.map(m => m.skill), ['Intimidate', 'Stealth']);
  });

  it('with rule nodes, a defense or skill bonus is the stamp\'s even with a scope (Two-Weapon Defense) — no double count', () => {
    const c = compile(feature({ name: 'Two-Weapon Defense', kind: 'feat', hasBuilderRules: true, text: 'While wielding a melee weapon in each hand, you gain a +1 shield bonus to AC and Reflex.' }));
    assert.deepEqual(c.lines.map(l => l.via), ['builder']);
    assert.equal(c.modifiers.length, 0);
  });

  it('with rule nodes, a situational attack or damage bonus is the grammar\'s (the stamp never carries "when you charge")', () => {
    const c = compile(feature({ name: 'Powerful Charge', kind: 'feat', hasBuilderRules: true, text: 'When you charge, you gain a +2 bonus to damage and a +2 bonus to bull rush attempts.' }));
    assert.equal(c.lines[0].via, 'grammar');
    assert.deepEqual(c.modifiers.map(m => [m.applies, m.value, m.predicate]), [['damage', 2, { kind: 'charging' }]]);
  });

  it('with rule nodes, a situational defense scope is the grammar\'s — the interpreter fails closed on it (Shadow Control; review finding 1)', () => {
    const c = compile(feature({ name: 'Shadow Control', kind: 'feat', hasBuilderRules: true, text: 'You gain a +1 bonus to all defenses while you are in dim light or darkness.' }));
    assert.equal(c.lines[0].via, 'grammar');
    assert.equal(c.verdict, 'manual');
    assert.deepEqual(c.modifiers[0].predicate, { kind: 'manual', label: 'while you are in dim light or darkness' });
    const b = compile(feature({ name: 'Bloodied Guard', kind: 'feat', hasBuilderRules: true, text: 'You gain a +1 bonus to AC while you are bloodied.' }));
    assert.equal(b.lines[0].via, 'grammar');
    assert.deepEqual(b.modifiers[0].predicate, { kind: 'self.bloodied' });
    // The armor worn is a prerequisite the builder settled at save: Armor Specialization's "+1 AC" is stamped flat.
    const a = compile(feature({ name: 'Armor Specialization (Chainmail)', kind: 'feat', hasBuilderRules: true, text: 'You gain a +1 feat bonus to AC while wearing chainmail.' }));
    assert.equal(a.lines[0].via, 'builder');
    assert.equal(a.modifiers.length, 0);
  });

  it('a compound manual label is not the group choice (review finding 2)', () => {
    const c = compile(feature({ name: 'Odd Focus', kind: 'feat', hasBuilderRules: true, text: 'While you are in dim light, you gain a +1 bonus to damage rolls with a weapon from that group.' }));
    assert.equal(c.lines[0].via, 'grammar');
    assert.equal(c.verdict, 'manual');
  });

  it('a carried scope covers the benefits it promised and stops at "In addition" (review finding 3)', () => {
    const c = compile(feature({ name: 'Flail Student', kind: 'feat', text: 'When you are attacking with a flail, you gain the following two benefits. You gain a +1 bonus to damage rolls. Your attacks with the weapon deal 1d6 extra damage on a critical hit. In addition, you gain a +1 bonus to Perception checks.' }));
    assert.deepEqual(c.modifiers.map(m => [m.applies, m.predicate]), [['damage', { kind: 'weaponGroup', any: ['flail'] }], ['skill', { kind: 'always' }]]);
  });

  it('with rule nodes, a wield-shaped damage rider is the stamp\'s (Weapon Focus (Mace))', () => {
    const c = compile(feature({ name: 'Weapon Focus (Mace)', kind: 'unattributed', hasBuilderRules: true, text: 'You gain a +1 per tier feat bonus to damage rolls of weapon attacks with weapons in the Mace group.' }));
    assert.deepEqual(c.lines.map(l => l.via), ['builder']);
    assert.equal(c.modifiers.length, 0);
  });

  it('a power-point spend is Phase 4\'s, not a standing modifier (Psionic Skill)', () => {
    const c = compile(feature({ name: 'Psionic Skill (Acrobatics)', kind: 'unattributed', text: 'You gain a +2 feat bonus to acrobatics checks. In addition, you can spend 1 power point to gain a +3 power bonus to the skill check.' }));
    assert.deepEqual(verdicts(c), ['automated', 'noted']);
    assert.equal(c.lines[1].family, 'resource.powerPoints');
    assert.equal(c.modifiers.length, 1);
  });

  it('an allies-only bonus is noted (Phase 6 owns the aura), never applied to the owner', () => {
    const c = compile(feature({ name: 'Group Stealth', kind: 'feat', text: 'Allies within 10 squares of you gain a +2 racial bonus to Stealth checks.' }));
    assert.equal(c.verdict, 'noted');
    assert.equal(c.modifiers.length, 0);
  });

  it('the residual policy: a builder choice, a key ability, a power replacement, an ability score are rule 2', () => {
    for (const text of ['Choose a weapon group, such as spear or heavy blade.', 'You use Wisdom as your key ability with Call of Letherna.', 'This new power replaces the daily attack power you gained at 15th level.', 'Your Dexterity score increases by 2.', 'You gain training in one skill of your choice.', 'You gain Two-Weapon Defense as a bonus feat, even if you don\'t meet the prerequisites.']) {
      const c = compile(feature({ name: 'R2', text }));
      assert.equal(c.verdict, 'noPlayEffect', text);
      assert.equal(c.lines[0].rule, 2, text);
    }
  });

  it('the augment boilerplate restates the augment rule (rule 3)', () => {
    const c = compile(feature({ name: 'Aspect', text: "This augmentation is in addition to the effects that an at-will power might have; this augmentation doesn't supersede them." }));
    assert.equal(c.verdict, 'noPlayEffect');
    assert.equal(c.lines[0].rule, 3);
  });

  it('a standing resistance in the "grants resist 5 to Acid" and "resistance to X equal to 5" spellings', () => {
    assert.deepEqual(compile(feature({ name: 'Armor of Adaptable Resistance +1 (Acid)', kind: 'unattributed', text: 'Your Armor of Adaptable Resistance +1 grants resist 5 to Acid.' })).resist, [{ type: 'acid', value: 5 }]);
    assert.deepEqual(compile(feature({ name: 'Astral Resistance', kind: 'racialTrait', text: 'You have resistance to necrotic damage and radiant damage equal to 5.' })).resist, [{ type: 'necrotic', value: 5 }, { type: 'radiant', value: 5 }]);
  });

  it('"Add your Wisdom modifier to your History checks" is a numbered skill bonus', () => {
    const c = compile(feature({ name: "People's History", kind: 'pathFeature', text: 'Add your Wisdom modifier to your History checks.' }));
    assert.deepEqual(c.modifiers, [{ source: "People's History", applies: 'skill', type: 'untyped', value: 1, predicate: { kind: 'always' }, skill: 'History' }]);
  });

  it('an item property compiles its modifier onto the item (compileItem carries it)', () => {
    const c = compileFeature({ id: 'x', name: 'Boots of Striding', kind: 'itemProperty', text: 'Gain a +1 item bonus to speed when wearing light or no armor.', hasBuilderRules: false }, { level: 5, abilities: FIGHTER });
    assert.deepEqual(c.modifiers, [{ source: 'Boots of Striding', applies: 'speed', type: 'item', value: 1, predicate: { kind: 'self.armor', any: ['light', 'none'] } }]);
  });
});

// ── Phase 3: what a feature's body says about damage and defenses (S3) ────
// Real feature, trait and feat text; the compiler's job here is the slot the
// sentence lands in — the combatant's resistances, an attack-filtered bonus,
// the cost of second wind, a timed damage rider inside a trigger.

describe('compileFeature — Phase 3: damage, defenses and second wind (S3)', () => {
  it('a resistance with the type before the number lands on the combatant (Acid Resistance, 90 elements)', () => {
    const c = compile(feature({ name: 'Acid Resistance', kind: 'racialTrait', text: 'You have resist acid 5 + one-half your level.' }));
    assert.deepEqual(c.resist, [{ type: 'acid', value: 7 }]);
    assert.deepEqual(verdicts(c), ['automated']);
  });

  it('a second resistance conjoined with no verb of its own is not lost (Angelic Resistance, 168 elements)', () => {
    const c = compile(feature({ name: 'Angelic Resistance', text: 'You gain resist 10 necrotic and resist 10 radiant.' }));
    assert.deepEqual(c.resist, [{ type: 'necrotic', value: 10 }, { type: 'radiant', value: 10 }]);
    assert.deepEqual(c.notAutomated, []);
  });

  it('a defense bonus against a KIND of attack rides an AttackFilter, not a seat toggle (Nimble Reaction; condition.defenseVsType)', () => {
    const c = compile(feature({ name: 'Nimble Reaction', kind: 'racialTrait', text: 'You gain a +2 racial bonus to AC against opportunity attacks.' }));
    assert.deepEqual(c.modifiers, [{
      source: 'Nimble Reaction', applies: 'defense', type: 'racial', value: 2,
      predicate: { kind: 'always' }, defenses: ['ac'], against: { opportunity: true },
    }]);
    assert.deepEqual(verdicts(c), ['automated']);
  });

  it('the same rule reads a keyword filter (Truth Sense) and leaves a scope it cannot evaluate as a control (Astral Majesty)', () => {
    const truth = compile(feature({ name: 'Truth Sense', text: 'You gain a +2 bonus to Will against charm, fear, and illusion effects and a +2 bonus to Insight checks.' }));
    assert.deepEqual(truth.modifiers[0].predicate, { kind: 'keyword', any: ['charm', 'fear', 'illusion'] });
    assert.equal(truth.modifiers[0].defenses?.[0], 'will');
    const astral = compile(feature({ name: 'Astral Majesty', kind: 'racialTrait', text: 'You have a +1 bonus to all defenses against attacks made by bloodied or minion creatures.' }));
    assert.equal(astral.verdict, 'manual');
    assert.equal(astral.modifiers[0].against, undefined, 'a filter the engine cannot evaluate never grants the bonus silently');
  });

  it('"You can use your second wind as a free action" is what second wind COSTS, not an action to take (Stoneheart Warrior)', () => {
    const c = compile(feature({ name: 'Stoneheart Warrior', kind: 'feat', text: 'You can use your second wind as a free action.' }));
    assert.equal(c.secondWindAction, 'free');
    assert.deepEqual(verdicts(c), ['automated']);
    assert.deepEqual(c.triggers, []);
  });

  it('the minor-action half of the same family (Form of the Frenzied Wolverine); the dwarf carries it on its power', () => {
    const c = compile(feature({ name: 'Form of the Frenzied Wolverine', text: 'In addition, you can use your second wind as a minor action.' }));
    assert.equal(c.secondWindAction, 'minor');
    assert.deepEqual(c.notAutomated, []);
    // The dwarf's own trait is a grant the builder stamps ("You have the dwarven resilience power."); the
    // minor action is printed on that power's card, and compile-pc-power.test.ts pins it there.
    const dwarf = compile(feature({ name: 'Dwarven Resilience', kind: 'racialTrait', text: 'You have the dwarven resilience power.', hasBuilderRules: true }));
    assert.deepEqual(verdicts(dwarf), ['automated']);
    assert.equal(dwarf.lines[0].via, 'builder');
  });

  it('lowering the cost for SOMEONE ELSE has no slot and fails loud (Persistence of Life)', () => {
    const c = compile(feature({ name: 'Persistence of Life', text: 'You and any allies within 5 squares of you can use second wind as a minor action.' }));
    assert.equal(c.secondWindAction, undefined);
    assert.equal(c.verdict, 'noted');
    assert.equal(noted(c)[0].family, 'heal.secondWind');
  });

  it('extra damage with a clock is a standing damage rider for as long as it runs (Memorable Action)', () => {
    const c = compile(feature({
      name: 'Memorable Action', kind: 'pathFeature', level: 11,
      text: 'When you spend an action point to make an attack, your weapon attacks deal 1[W] extra damage until the end of your next turn.',
    }), { level: 11 });
    assert.equal(c.triggers.length, 1);
    assert.equal(c.triggers[0].when, 'spendActionPoint');
    assert.deepEqual(c.triggers[0].then.effects, [{
      kind: 'modifier',
      modifier: { source: 'Memorable Action', applies: 'damage', type: 'untyped', value: 0, predicate: { kind: 'keyword', any: ['weapon'] }, dice: '1[W]' },
      duration: 'eont', who: 'self',
    }]);
    assert.deepEqual(c.notAutomated, []);
  });

  it('the same rider with dice and a narrower scope (Bloodied Enmity: melee attacks, once per encounter)', () => {
    const c = compile(feature({
      name: 'Bloodied Enmity', kind: 'feat',
      text: 'The first time you are bloodied during an encounter, your melee attacks deal 1d6 extra damage until the end of your next turn.',
    }));
    assert.equal(c.triggers[0].when, 'bloodied');
    assert.equal(c.triggers[0].filter?.oncePerEncounter, true);
    const eff = c.triggers[0].then.effects?.[0] as Extract<Effect, { kind: 'modifier' }>;
    assert.equal(eff.kind, 'modifier');
    assert.equal(eff.modifier.dice, '1d6');
    assert.deepEqual(eff.modifier.predicate, { kind: 'attackType', any: ['melee'] });
    assert.equal(eff.duration, 'eont');
  });

  it('concealment a feature grants lands as the condition; a concealment SCOPE it cannot see is a control', () => {
    const cover = compile(feature({ name: 'Cover Action', kind: 'pathFeature', text: 'Whenever you spend an action point to take an extra action, you gain concealment at the end of that action.' }), { level: 11 });
    assert.equal(cover.triggers[0].when, 'spendActionPoint');
    assert.equal((cover.triggers[0].then.effects?.[0] as Extract<Effect, { kind: 'condition' }>).condition, 'concealed');
    // "at the end of that action" is a timing the engine does not place: it fails loud beside the grant.
    assert.equal(noted(cover)[0].note, 'at the end of that action');
    // The other side of the family: a bonus that holds only WHILE you have concealment is the seat's
    // toggle (the engine cannot yet answer "do I have concealment?" from the board).
    const hells = compile(feature({ name: "Hell's Shadows", text: 'When you have concealment or total concealment, you gain a +1 bonus to all defenses.' }));
    assert.equal(hells.verdict, 'manual');
    assert.deepEqual(hells.modifiers[0].predicate, { kind: 'manual', label: 'you have concealment or total concealment' });
  });
});

// ── S3 fix stage: the resistance conjunct, and one fail-loud that stays ────

describe('S3 (fix) — a resistance list, and the subject the grammar must not guess', () => {
  it('Lich Resistances: "resist necrotic and resist poison equal to 5 + one-half your level" is BOTH types', () => {
    const c = compile(feature({ name: 'Lich Resistances', kind: 'destinyFeature', text: 'You gain resist necrotic and resist poison equal to 5 + one-half your level.' }), { level: 21 });
    assert.equal(c.verdict, 'automated');
    assert.deepEqual(c.resist, [{ type: 'necrotic', value: 15 }, { type: 'poison', value: 15 }]);
  });

  it('Superior Fortitude: "resist 3 to ongoing damage" — ongoing damage is its own resistance target', () => {
    const c = compile(feature({ name: 'Superior Fortitude', kind: 'feat', text: 'You also gain resist 3 to ongoing damage. This resistance increases to 6 at 11th level and 9 at 21st level.' }), { level: 12 });
    assert.equal(c.verdict, 'automated');
    assert.deepEqual(c.resist, [{ type: 'ongoing', value: 6 }]);
  });

  it('War Captain of Avernus: the list rides the trigger, both resistances on the ally', () => {
    const c = compile(feature({ name: 'War Captain of Avernus', kind: 'feat', text: 'When an ally you can see spends an action point, the ally gains resistance to fire and resistance to poison equal to 5 + one-half your level until the end of his or her next turn.' }), { level: 12 });
    assert.equal(c.verdict, 'automated');
    assert.deepEqual(c.triggers[0].then.effects, [
      { kind: 'resist', value: 11, type: 'fire', duration: 'eotnt', who: 'ally' },
      { kind: 'resist', value: 11, type: 'poison', duration: 'eotnt', who: 'ally' },
    ]);
  });

  it('Predator Action: ONE enemy adjacent to your SPIRIT COMPANION — the anchor AND the count are the card\'s', () => {
    // CORRECTED by pass69 report wYR8UhPOKysFkfPyoTG5. This pinned the whole feature as `noted`, on the
    // grounds that reading the subject as the enemies adjacent to YOU would put the vulnerability on the
    // wrong creatures. Both halves that made it unreadable are gone: a BARE "vulnerable 5" is a vulnerability
    // to all damage (it had no rule at all), and "ONE enemy adjacent to your spirit companion" is one enemy —
    // the ally form has read the article since S7, the enemy form had only a plural, so a card that says one
    // reached every one of them. The anchor the test was written to protect is still the COMPANION's.
    const c = compile(feature({ name: 'Predator Action', kind: 'pathFeature', text: 'When you spend an action point to take an extra action, one enemy adjacent to your spirit companion gains vulnerable 5 damage until the end of your next turn.' }), { level: 11 });
    assert.equal(c.verdict, 'automated');
    const v = c.triggers[0]?.then.effects[0] as { kind: string; value: number; type: string; who: string; duration: string } | undefined;
    assert.deepEqual(v, { kind: 'vulnerable', value: 5, type: 'all', duration: 'eont', who: 'oneEnemyAdjacentToCompanion' });
  });
});

// ── S4: the designation prose, the clocked second wind, the extra use ─────
// The curse / quarry / oath / shroud rules a card RESTATES are rules the engine
// already enforces (§3.13): the grammar reads them and applies nothing, and the
// compiler accounts them under residual rule 3 instead of reporting them.

describe('S4 — resource.pactBoon: the designation rules a feature restates are accounted', () => {
  it("Warlock's Curse: the placement, the clock and the extra damage are the engine's own rules", () => {
    const c = compile(feature({
      name: "Warlock's Curse (restated)", kind: 'classFeature',
      text: "A Warlock's Curse remains in effect until the end of the encounter or until the cursed enemy is defeated."
        + " You can place a Warlock's Curse on multiple targets over the course of an encounter; each curse requires the use of a minor action."
        + ' A cursed enemy is more vulnerable to your attacks.',
    }), { className: 'warlock' });
    assert.equal(c.verdict, 'noPlayEffect');
    assert.deepEqual(verdicts(c), ['noPlayEffect', 'noPlayEffect', 'noPlayEffect']);
    for (const l of c.lines) {
      assert.equal(l.family, 'none.restatedRule');
      assert.equal(l.rule, RESIDUAL_RULE['none.restatedRule']);
    }
  });

  it("Hunter's Quarry: the same rules said of the quarry", () => {
    const c = compile(feature({
      name: "Hunter's Quarry (restated)", kind: 'classFeature',
      text: "The hunter's quarry effect remains active until the end of the encounter, until the quarry is defeated, or until you designate a different target as your quarry."
        + ' You can designate one enemy as your quarry at a time.'
        + ' You can deal this extra damage only once per turn.',
    }), { className: 'ranger' });
    assert.equal(c.verdict, 'noPlayEffect');
    assert.deepEqual(verdicts(c), ['noPlayEffect', 'noPlayEffect', 'noPlayEffect']);
    assert.equal(c.lines[0].family, 'none.restatedRule');
  });

  it('a sentence the grammar could NOT read is still noted (the accounting never hides a rule)', () => {
    const c = compile(feature({
      name: 'Darkspiral Aura', kind: 'classFeature',
      text: "When an enemy under your Warlock's Curse is reduced to 0 hit points or fewer, add 1 to your Darkspiral Aura.",
    }), { className: 'warlock' });
    assert.equal(c.verdict, 'noted');
    assert.match(noted(c)[0].note ?? '', /Darkspiral Aura/);
  });
});

describe('S4 — resource.actionEconomy: a clocked second wind is not a permanent passive', () => {
  it('Frantic Recovery: the clock is a granted action whose whole body is the second wind use', () => {
    const c = compile(feature({ name: 'Frantic Recovery', kind: 'feat', text: 'Until the end of your turn, you can use your second wind as a minor action.' }));
    assert.equal(c.verdict, 'noted');
    assert.equal(c.secondWindAction, undefined);
  });

  it('the standing spelling (S3) still lands on the same slot', () => {
    const c = compile(feature({ name: 'Stoneheart Warrior', kind: 'pathFeature', text: 'You can use your second wind as a minor action.' }));
    assert.equal(c.verdict, 'automated');
    assert.equal(c.secondWindAction, 'minor');
  });

  it('a granted action whose body is NOT the second wind keeps its own effect (no hoist)', () => {
    const c = compile(feature({ name: 'Beacon of Penance', kind: 'pathFeature', text: 'Until the end of your turn, you can use your second wind as a minor action and gain 5 temporary hit points.' }));
    assert.equal(c.secondWindAction, undefined);
  });
});

// ── S5 (Phase 5): the standing movement modes, speeds and the two attack scopes ──
// A mode with no clock on a feature is not an effect the engine applies: the feature
// compiler hoists it onto `traits` / `speeds`, where the sheet and the engine read it.

describe('S5 — move.speedAndModes on a feature: the standing traits and speeds', () => {
  it('Feywild Grace: "You ignore difficult terrain." is a standing trait', () => {
    const c = compile(feature({ name: 'Feywild Grace', kind: 'racialTrait', text: 'You ignore difficult terrain.' }));
    assert.equal(c.verdict, 'automated');
    assert.deepEqual(c.traits, ['ignoreDifficultTerrain']);
  });

  it('Platinum Wings: "You can hover." is the hover trait AND the hover speed', () => {
    const c = compile(feature({ name: 'Platinum Wings', kind: 'pathFeature', text: 'You can hover.' }));
    assert.equal(c.verdict, 'automated');
    assert.deepEqual(c.traits, ['hover']);
    assert.deepEqual(c.speeds, { hover: true });
  });

  it('Heaven\'s Boon: "You gain a fly speed of 6." is a speed, not a trait', () => {
    const c = compile(feature({ name: "Heaven's Boon", kind: 'pathFeature', text: 'You gain a fly speed of 6.' }));
    assert.equal(c.verdict, 'automated');
    assert.deepEqual(c.speeds, { fly: 6 });
  });

  it('Spider Climb: "You have a climb speed equal to your speed." keeps the reference, not a number', () => {
    const c = compile(feature({ name: 'Spider Climb', kind: 'racialTrait', text: 'You have a climb speed equal to your speed.' }));
    assert.equal(c.verdict, 'automated');
    assert.deepEqual(c.speeds, { climb: 'speed' });
  });

  it('Mountain Stance: "You gain a swim speed of 6." and "You gain phasing." read the same way', () => {
    assert.deepEqual(compile(feature({ name: 'Deep Diver', kind: 'racialTrait', text: 'You gain a swim speed of 6.' })).speeds, { swim: 6 });
    assert.deepEqual(compile(feature({ name: 'Wraithform', kind: 'pathFeature', text: 'You gain phasing.' })).traits, ['phasing']);
  });
});

describe('S5 — move.noProvoke / attack.basicAttackWrap on a feature: the two attack scopes', () => {
  it('Combat Reflexes: "+1 bonus to opportunity attack rolls" is an attack modifier under the opportunity scope', () => {
    const c = compile(feature({ name: 'Combat Reflexes', kind: 'feat', text: 'You gain a +1 bonus to opportunity attack rolls.' }));
    assert.equal(c.verdict, 'automated');
    assert.deepEqual(c.modifiers, [{ source: 'Combat Reflexes', applies: 'attack', type: 'untyped', value: 1, predicate: { kind: 'opportunityAttack' } }]);
  });

  it('Form of the Fearsome Ram: "+2 bonus to charge attack rolls" is the same modifier under the charging scope', () => {
    const c = compile(feature({ name: 'Form of the Fearsome Ram', kind: 'classFeature', text: 'You gain a +2 bonus to charge attack rolls.' }));
    assert.equal(c.verdict, 'automated');
    assert.deepEqual(c.modifiers, [{ source: 'Form of the Fearsome Ram', applies: 'attack', type: 'untyped', value: 2, predicate: { kind: 'charging' } }]);
  });

  it('Primal Ape: "+2 power bonus to speed when you charge" applies to SPEED under the same scope', () => {
    const c = compile(feature({ name: 'Primal Ape', kind: 'classFeature', text: 'You gain a +2 power bonus to speed when you charge.' }));
    assert.equal(c.verdict, 'automated');
    assert.deepEqual(c.modifiers, [{ source: 'Primal Ape', applies: 'speed', type: 'power', value: 2, predicate: { kind: 'charging' } }]);
  });

  it('a standing "You cannot be pulled, pushed, or slid." is NOT a trait the engine keeps: it stays noted', () => {
    // S5 rows stage: the sentence is a `noForcedMove` CONDITION under a clock (effect-text-s5's contract row);
    // with no clock on a feature there is no standing trait for it, so the line is reported instead of applied.
    const c = compile(feature({ name: 'Rock Steady', kind: 'racialTrait', text: 'You cannot be pulled, pushed, or slid.' }));
    assert.equal(c.verdict, 'noted');
    assert.equal(noted(c).length, 1);
  });
});

// ── S6 (Phase 6): a feature's standing regeneration, its stance-scoped bonuses, ──
// its standing restriction and the mark it reacts to. Every text below is the
// compendium's own (scripts/qa-tmp/card.mjs).

describe('S6 — stance.regeneration on a feature: the standing tick', () => {
  it("Enduring Soul: \"While you are bloodied, you gain regeneration equal to your Charisma modifier.\" is `CompiledFeature.regeneration`; the radiant clause stays noted", () => {
    const c = compile(feature({
      name: 'Enduring Soul',
      text: 'While you are bloodied, you gain regeneration equal to your Charisma modifier. If you take radiant damage, your regeneration does not function until the end of your next turn.',
    }), { className: 'paladin' });
    assert.deepEqual(c.regeneration, { amount: 0, whileBloodiedOnly: true });
    assert.deepEqual(verdicts(c), ['automated', 'noted']);
    assert.equal(noted(c)[0].family, 'stance.regeneration');
    assert.deepEqual(c.notAutomated, ['your regeneration does not function until the end of your next turn']);
  });

  it('a flat "You gain regeneration 5." with no gate is the same field without the bloodied flag', () => {
    const c = compile(feature({ name: 'Troll Vigor', kind: 'racialTrait', text: 'You gain regeneration 5.' }));
    assert.equal(c.verdict, 'automated');
    assert.deepEqual(c.regeneration, { amount: 5 });
  });
});

describe('S6 — stance.entry on a feature: the scoped bonus', () => {
  it('Hunting Wolf Form: "While you are in beast form, …" scopes BOTH bonuses with `self.stance` (beside the existing "while raging" row)', () => {
    const c = compile(feature({
      name: 'Hunting Wolf Form', kind: 'feat',
      text: 'While you are in beast form, you gain a +5 feat bonus to Perception checks and a +1 feat bonus to speed.',
    }), { className: 'druid' });
    assert.equal(c.verdict, 'automated');
    assert.deepEqual(c.modifiers, [
      { source: 'Hunting Wolf Form', applies: 'skill', type: 'feat', value: 5, predicate: { kind: 'self.stance', form: 'form', label: 'beast' }, skill: 'Perception' },
      { source: 'Hunting Wolf Form', applies: 'speed', type: 'feat', value: 1, predicate: { kind: 'self.stance', form: 'form', label: 'beast' } },
    ]);
  });
});

describe('S6 — condition.custom / condition.markMulti on a feature', () => {
  it('a standing "You cannot be marked." (Bred for Battle) has no clock to hang on, so it is REPORTED with its family, never silently applied', () => {
    const c = compile(feature({ name: 'Bred for Battle', kind: 'racialTrait', text: 'You cannot be marked.' }));
    assert.equal(c.verdict, 'noted');
    assert.equal(noted(c).length, 1);
    assert.equal(noted(c)[0].family, 'condition.markMulti');
    assert.deepEqual(c.notAutomated, ['You cannot be marked. (no trigger to apply it on)']);
  });

  it('Deneith Mark: "Whenever you mark an enemy…" is a trigger the reader now understands (S6 `markedEnemy`); only its body — ending marks on yourself — stays noted', () => {
    const c = compile(feature({ name: 'Deneith Mark', kind: 'pathFeature', text: 'Whenever you mark an enemy, you end any marks on you.' }));
    // Before S6 the note read "trigger not understood: whenever you mark an enemy"; it now names the body instead.
    assert.deepEqual(c.notAutomated, ['you end any marks on you']);
    assert.equal(noted(c)[0].family, 'condition.markMulti');
    assert.ok(c.notAutomated.every(n => !/trigger not understood/.test(n)), c.notAutomated.join(' | '));
  });
});

describe('S7 — summon.spiritCompanion on a feature: the Spirit Boon and the beast companion', () => {
  it('Protector Spirit: a Spirit Boon that HEALS rather than grants a bonus has no aura shape — it is NOTED with its family, never half-applied', () => {
    const c = compile(feature({
      name: 'Protector Spirit', kind: 'classFeature',
      text: 'Spirit Boon: Any ally adjacent to your spirit companion regains additional hit points equal to your Constitution modifier when he or she uses second wind or when you use a healing power on him or her.',
    }), { className: 'shaman' });
    assert.equal(c.verdict, 'noted');
    assert.equal(c.companionAuras, undefined);
    assert.deepEqual(c.notAutomated, ['or when you use a healing power on him or her']);
    assert.equal(noted(c)[0].family, 'heal.special');
  });

  it('World Speaker Spirit: a Spirit Boon gated on PROVOKING an opportunity attack keeps the Constitution modifier in its printed text and is NOTED for want of a trigger to hang it on', () => {
    const c = compile(feature({
      name: 'World Speaker Spirit', kind: 'classFeature',
      text: 'Spirit Boon: Any ally who provokes an opportunity attack by entering or leaving a square adjacent to your spirit companion gains a bonus to all defenses against that attack. The bonus equals your Constitution modifier.',
    }), { className: 'shaman' });
    assert.equal(c.verdict, 'noted');
    assert.equal(c.companionAuras, undefined);
    // The two sentences are folded into one line; the Constitution modifier (+3 for this spread) is already resolved.
    assert.deepEqual(c.notAutomated, ['Spirit Boon: Any ally who provokes an opportunity attack by entering or leaving a square adjacent to your spirit companion gains a +3 bonus to all defenses against that attack. (no trigger to apply it on)']);
    assert.equal(noted(c)[0].family, 'summon.spiritCompanion');
  });

  it('Goring Boar: "Your beast companion gains a +2 bonus to saving throws." (5 feats print it word for word) is a modifier the BEAST carries, not the ranger', () => {
    const c = compile(feature({ name: 'Goring Boar', kind: 'feat', text: 'Your beast companion gains a +2 bonus to saving throws.' }), { className: 'ranger' });
    assert.equal(c.verdict, 'automated');
    assert.deepEqual(c.companionModifiers, [{ source: 'Goring Boar', applies: 'save', type: 'untyped', value: 2, predicate: { kind: 'always' } }]);
    assert.deepEqual(c.modifiers, []);
  });

  it('Githzerai Beast Mastery: the same shape with the conditions the save is against carried into the predicate', () => {
    const c = compile(feature({
      name: 'Githzerai Beast Mastery', kind: 'feat',
      text: 'Your beast companion gains a +2 bonus to saving throws against the dazed, dominated, and stunned conditions.',
    }), { className: 'ranger' });
    assert.equal(c.verdict, 'automated');
    assert.deepEqual(c.companionModifiers, [{
      source: 'Githzerai Beast Mastery', applies: 'save', type: 'untyped', value: 2,
      predicate: { kind: 'keyword', any: ['dazed', 'dominated', 'stunned'] },
    }]);
  });

  it('Beast Mastery (Hybrid): "the beast takes a -1 penalty to attack rolls and all defenses" is a penalty on ANOTHER feature\'s companion — reported whole, and nothing is applied to the hybrid', () => {
    const c = compile(feature({
      name: 'Beast Mastery (Hybrid)', kind: 'classFeature',
      text: 'This class feature functions as the ranger class feature except that the beast takes a -1 penalty to attack rolls and all defenses.',
    }), { className: 'ranger' });
    assert.equal(c.verdict, 'noted');
    assert.equal(c.companionModifiers, undefined);
    assert.deepEqual(c.modifiers, []);
    assert.deepEqual(c.notAutomated, ['This class feature functions as the ranger class feature except that the beast takes a -1 penalty to attack rolls and all defenses']);
    assert.equal(noted(c)[0].family, 'attack.rollBonusOnThis');
  });
});

// ── S8b (Phase 8): the long tail — features and feats. Every text below is the ──
// compendium's own, pasted as printed (scripts/qa-tmp/s8b-feat.mts); the families
// are the ones Part 6 admits, each row naming the rule the residual policy gives it.

describe('S8b — the long tail: features and feats', () => {

  // ── Rule 2: the builder's list intros and the grants it makes ──

  describe('S8b — rule 2 (none.builderSide): the builder\'s list intros and grants', () => {
    const grants: Array<[string, string, FeatureInput['kind'], number, boolean]> = [
      ['Level 2 Warpriest Utility Power', 'You gain one of the following powers of your choice.', 'classFeature', 2, false],
      ['Level 16 Hunter Utility Power', 'You gain one of the following utility powers of your choice.', 'classFeature', 16, false],
      ['Level 5 Cavalier Daily Power', 'You gain one of the following daily powers of your choice.', 'classFeature', 5, false],
      ['Level 16 Blackguard Utility Power', 'You gain a new paladin utility power of your level or lower.', 'classFeature', 16, false],
      ['Level 17 Extra Slayer Stance', 'You gain one additional fighter stance.', 'classFeature', 17, false],
      ["Level 4 Extra Rogue's Trick", 'You gain one additional rogue trick.', 'classFeature', 4, false],
      ['Bladesinger Cantrips', 'You gain three cantrips of your choice.', 'classFeature', 1, false],
      ['Level 5 Domain Feature', 'You gain a feature associated with your domain.', 'classFeature', 5, true],
      ['Hybrid Talent', 'You gain a hybrid talent option for one of your hybrid class entries.', 'feat', 1, false],
    ];
    for (const [name, text, kind, level, hasBuilderRules] of grants) {
      it(`${name}: ${JSON.stringify(text)} is the builder's side of the sheet — rule 2, nothing to play`, () => {
        const c = compile(feature({ name, text, kind, level, hasBuilderRules }), { level });
        assert.equal(c.verdict, 'noPlayEffect');
        assert.equal(c.lines.length, 1);
        assert.equal(c.lines[0].verdict, 'noPlayEffect');
        assert.equal(c.lines[0].family, 'none.builderSide');
        assert.equal(c.lines[0].rule, 2);
        assert.equal(c.lines[0].via, 'residual');
        assert.deepEqual(c.notAutomated, []);
        assert.deepEqual(c.modifiers, []);
        assert.deepEqual(c.triggers, []);
      });
    }

    it("the negative: a grant of something the sheet KEEPS is not the builder's — \"You gain a +2 bonus to Insight checks and Streetwise checks.\" (Moon Elf Skill Bonuses) is a standing modifier", () => {
      const s = 'You gain a +2 bonus to Insight checks and Streetwise checks.';
      assert.equal(familyOf(s), 'modifier.permanentScoped');
      assert.equal(isNoPlayEffect(familyOf(s)), false);
      const c = compile(feature({ name: 'Moon Elf Skill Bonuses', kind: 'racialTrait', text: s }));
      assert.equal(c.lines[0].verdict, 'automated');
      assert.notEqual(c.lines[0].rule, 2);
    });
  });

  // ── Rule 2: the upgrade sentence ──

  describe('S8b — rule 2 (none.builderSide): the upgrade sentence', () => {
    it('Level 23 Assassin\'s Strike Upgrade 2: "Your Assassin\'s Strike improves." names a builder-side upgrade, not a play effect', () => {
      const c = compile(feature({ name: "Level 23 Assassin's Strike Upgrade 2", text: "Your Assassin's Strike improves.", level: 23, hasBuilderRules: true }), { level: 23 });
      assert.equal(c.verdict, 'noPlayEffect');
      assert.deepEqual(c.lines.map(l => l.family), ['none.builderSide']);
      assert.deepEqual(c.lines.map(l => l.rule), [2]);
      assert.deepEqual(c.notAutomated, []);
    });

    it('the negative: "Your speed increases by 1." is an upgrade the engine DOES apply — move.speedAndModes, never rule 2', () => {
      assert.equal(familyOf('Your speed increases by 1.'), 'move.speedAndModes');
      assert.equal(isNoPlayEffect(familyOf('Your speed increases by 1.')), false);
    });
  });

  // ── Rule 2: the choices and the swaps ──

  describe('S8b — rule 2 (none.builderSide): the choices and the swaps', () => {
    it('Extra Manifestation (feat): the choice is rule 2, the rest-time swap is rule 1 — a mixed no-play-effect feat', () => {
      const c = compile(feature({
        name: 'Extra Manifestation', kind: 'feat',
        text: 'Select a new genasi elemental manifestation. When you take a short rest or an extended rest, you can adopt this new elemental manifestation instead of the one you had been exhibiting.',
      }));
      assert.equal(c.verdict, 'noPlayEffect');
      assert.deepEqual(c.lines.map(l => l.family), ['none.builderSide', 'none.outOfCombat']);
      assert.deepEqual(c.lines.map(l => l.rule), [2, 1]);
      assert.deepEqual(c.notAutomated, []);
    });

    it('Seeking Power: "You can exchange any 6th-level or higher utility power you know for seeking power." is the retraining the builder does', () => {
      const c = compile(feature({ name: 'Seeking Power', kind: 'feat', text: 'You can exchange any 6th-level or higher utility power you know for seeking power.' }));
      assert.equal(c.verdict, 'noPlayEffect');
      assert.deepEqual(c.lines.map(l => l.rule), [2]);
      assert.equal(c.lines[0].family, 'none.builderSide');
    });

    // 0.8.330 (lane pn-wrong-auto-3): the +2 to the chosen skill rode a manual predicate whose switch no skill roll asks; it is said now.
    it('Psionic Skill: "Choose any skill." is rule 2; the +2 to the chosen skill is said; the power-point sentence is noted with its two families', () => {
      const c = compile(feature({
        name: 'Psionic Skill', kind: 'feat',
        text: 'Choose any skill. You gain a +2 feat bonus to checks with that skill.\tWhen you make a check with that skill, you can spend 1 power point to gain a +3 power bonus to the skill check.',
      }));
      assert.equal(c.verdict, 'noted');
      assert.deepEqual(verdicts(c), ['noPlayEffect', 'noted', 'noted', 'noted']);
      assert.equal(c.lines[0].family, 'none.builderSide');
      assert.equal(c.lines[0].rule, 2);
      assert.deepEqual(c.modifiers, []);
      assert.deepEqual(c.lines.slice(2).map(l => l.family), ['trigger.selfAttack', 'resource.powerPoints']);
      assert.deepEqual(c.notAutomated, [
        'the skill bonus (with that skill) is not added to the delve\'s skill rolls, which add only unconditional bonuses — add it by hand',
        'trigger not understood: When you make a check with that skill',
        'you can spend 1 power point to gain a +3 power bonus to the skill check',
      ]);
    });

    it('Divine Channeler: the "add the selected … to your list" sentence is rule 2 beside two lines the builder\'s own rule nodes already carry', () => {
      const c = compile(feature({
        name: 'Divine Channeler', kind: 'feat', hasBuilderRules: true,
        text: "Choose a divine class other than your own and a Channel Divinity power available as a class feature for that class.\rIf you don't already have the Channel Divinity class feature, you can use the selected Channel Divinity power once per day.\rIf you already have the Channel Divinity class feature, add the selected Channel Divinity power to your list of available Channel Divinity powers.\rYou are treated as having the Channel Divinity class feature for the purpose of meeting prerequisites. If you gain additional Channel Divinity powers by selecting divinity feats, you can use them in place of the power granted by this feat, but that doesn't change your normal limit on uses of Channel Divinity.",
      }));
      assert.equal(c.verdict, 'noPlayEffect');
      assert.deepEqual(verdicts(c), ['noPlayEffect', 'automated', 'noPlayEffect', 'noPlayEffect', 'automated']);
      assert.deepEqual(c.lines.map(l => l.rule ?? null), [2, null, 2, 2, null]);
      // The "once per day" sentence and the "in place of the power granted by this feat" sentence are the builder's
      // own rule nodes, not the grammar's: automated `via: 'builder'`, never counted residual.
      assert.deepEqual([c.lines[1].via, c.lines[4].via], ['builder', 'builder']);
      assert.deepEqual(c.notAutomated, []);
    });

    it('the negative: the sentence AFTER the choice is a standing modifier — "You gain a +2 feat bonus to checks with that skill." is not rule 2', () => {
      const s = 'You gain a +2 feat bonus to checks with that skill.';
      assert.equal(familyOf(s), 'modifier.permanentScoped');
      assert.equal(isNoPlayEffect(familyOf(s)), false);
    });
  });

  // ── Rule 2: the key-ability substitution and the feature replacements ──

  describe('S8b — rule 2 (none.builderSide): the key-ability substitution and the replacements', () => {
    it('Melee Training (Dexterity): "in place of strength for the attack roll with melee basic attack" is the builder\'s substitution', () => {
      const c = compile(feature({
        name: 'Melee Training (Dexterity)', kind: 'feat',
        text: 'You can use Dexterity in place of strength for the attack roll with melee basic attack, and its ability modifier in place of the strength modifier for the damage roll.',
      }));
      assert.equal(c.verdict, 'noPlayEffect');
      assert.deepEqual(c.lines.map(l => l.family), ['none.builderSide']);
      assert.deepEqual(c.lines.map(l => l.rule), [2]);
      assert.equal(RESIDUAL_RULE['none.builderSide'], 2);
    });

    it('Combat Agility: "This class feature replaces the Combat Superiority class feature." is rule 2; the power it grants is the builder\'s node', () => {
      const c = compile(feature({
        name: 'Combat Agility', hasBuilderRules: true, level: 1,
        text: 'This class feature replaces the Combat Superiority class feature. You gain the power Combat Agility.',
      }), { level: 1 });
      assert.equal(c.verdict, 'noPlayEffect');
      assert.deepEqual(verdicts(c), ['noPlayEffect', 'automated']);
      assert.deepEqual(c.lines.map(l => l.rule ?? null), [2, null]);
      assert.equal(c.lines[1].via, 'builder');
      assert.deepEqual(c.notAutomated, []);
    });

    it('Moon Elf Skill Bonuses: the bonus is the builder\'s node, and only "This benefit replaces the normal eladrin skill bonuses…" is rule 2', () => {
      const c = compile(feature({
        name: 'Moon Elf Skill Bonuses', kind: 'racialTrait', hasBuilderRules: true, level: 1,
        text: 'You gain a +2 bonus to Insight checks and Streetwise checks. This benefit replaces the normal eladrin skill bonuses to Arcana and History.',
      }), { level: 1 });
      assert.equal(c.verdict, 'noPlayEffect');
      assert.deepEqual(verdicts(c), ['automated', 'noPlayEffect']);
      assert.deepEqual(c.lines.map(l => l.rule ?? null), [null, 2]);
      assert.equal(c.lines[1].family, 'none.builderSide');
      assert.deepEqual(c.notAutomated, []);
    });

    it('the negative: Canny Leader\'s "replaces" sentence is rule 2, but the ally bonus printed beside it stays NOTED with modifier.permanentScoped — never swallowed by the replacement', () => {
      const c = compile(feature({
        name: 'Canny Leader', hasBuilderRules: true, level: 1,
        text: 'This class feature replaces your Combat Leader class feature.\r\rYou and any ally within 10 squares of you who can see and hear you gain a +2 bonus to Insight checks and Perception checks.',
      }), { level: 1 });
      assert.equal(c.verdict, 'noted');
      assert.deepEqual(verdicts(c), ['noPlayEffect', 'noted']);
      assert.equal(c.lines[0].rule, 2);
      assert.equal(c.lines[1].family, 'modifier.permanentScoped');
      assert.equal(c.lines[1].rule, undefined);
      assert.deepEqual(c.notAutomated, ['You and any ally within 10 squares of you who can see and hear you gain a +2 bonus to Insight checks and Perception checks']);
    });
  });

  // ── Rule 1: the languages ──

  describe('S8b — rule 1 (none.outOfCombat): languages', () => {
    it('Linguist (the feat as the compendium prints it): both sentences are out of play, rules [1, 1]', () => {
      const c = compile(feature({ name: 'Linguist', kind: 'feat', text: 'Choose three languages. You can now speak, read, and write those languages fluently.' }));
      assert.equal(c.verdict, 'noPlayEffect');
      assert.deepEqual(c.lines.map(l => l.family), ['none.outOfCombat', 'none.outOfCombat']);
      assert.deepEqual(c.lines.map(l => l.rule), [1, 1]);
      assert.deepEqual(c.notAutomated, []);
    });

    it('"You gain an additional two languages." (Gain an additional two languages) is the same rule with no choice sentence in front of it', () => {
      const c = compile(feature({ name: 'Gain an additional two languages', text: 'You gain an additional two languages.' }));
      assert.equal(c.verdict, 'noPlayEffect');
      assert.deepEqual(c.lines.map(l => l.rule), [1]);
      assert.equal(c.lines[0].family, 'none.outOfCombat');
    });

    it("the negative: a sentence that COUNTS languages is a modifier, not the out-of-play family — Traveler's Insight", () => {
      const s = 'You gain a feat bonus to Insight checks equal to the number of languages you know.';
      assert.equal(familyOf(s), 'modifier.permanentScoped');
      assert.equal(isNoPlayEffect(familyOf(s)), false);
    });
  });

  // ── The "at level N" tier ──

  describe('S8b — the "at level N" tier on a feature', () => {
    const BOW = 'When you make a weapon attack with a Bow and score a critical hit, the attack deals 1d6 extra damage to the target. This increases to 2d6 extra damage at level 21.';

    it('Bow (Level 10 Samurai Feature) at level 21: the crit trigger carries 2d6, nothing noted', () => {
      const c = compile(feature({ name: 'Bow (Level 10 Samurai Feature)', text: BOW }), { level: 21 });
      assert.equal(c.verdict, 'automated');
      assert.equal(c.triggers.length, 1);
      assert.equal(c.triggers[0].when, 'crit');
      assert.deepEqual(c.triggers[0].then.effects?.[0], { kind: 'damage', damage: { dice: '2d6', type: [], auto: true, extra: true }, who: 'target' });
      assert.deepEqual(c.notAutomated, []);
    });

    it('the negative: at level 20 the tier has NOT fired — the same feature still deals 1d6', () => {
      const c = compile(feature({ name: 'Bow (Level 10 Samurai Feature)', text: BOW }), { level: 20 });
      assert.deepEqual(c.triggers[0].then.effects?.[0], { kind: 'damage', damage: { dice: '1d6', type: [], auto: true, extra: true }, who: 'target' });
    });

    it('Level 10 Samurai Feature (the generic card): the weapon-group choice is rule 2 and the crit tier reads at both levels', () => {
      const text = 'Choose a weapon group when you gain this feature. When you make a weapon attack with a weapon from that group and score a critical hit, the attack deals 1d6 extra damage to the target. This increases to 2d6 extra damage at level 21.';
      const at10 = compile(feature({ name: 'Level 10 Samurai Feature', text, level: 10 }), { level: 10 });
      assert.deepEqual(verdicts(at10), ['noPlayEffect', 'automated']);
      assert.equal(at10.lines[0].family, 'none.builderSide');
      assert.equal(at10.lines[0].rule, 2);
      assert.deepEqual(at10.triggers[0].then.effects?.[0], { kind: 'damage', damage: { dice: '1d6', type: [], auto: true, extra: true }, who: 'target' });
      const at21 = compile(feature({ name: 'Level 10 Samurai Feature', text, level: 10 }), { level: 21 });
      assert.deepEqual(at21.triggers[0].then.effects?.[0], { kind: 'damage', damage: { dice: '2d6', type: [], auto: true, extra: true }, who: 'target' });
      assert.deepEqual(at21.notAutomated, []);
    });
  });

  // ── The negatives the residual must never swallow ──

  describe('S8b — the negatives: what must NOT read as residual', () => {
    it('"You gain a +2 feat bonus to Thievery checks." (Power of Change) is the builder\'s stamp when the element has rule nodes, and the grammar\'s standing modifier when it does not — automated either way, residual neither', () => {
      const text = 'You gain a +2 feat bonus to Thievery checks.';
      const withRules = compile(feature({ name: 'Power of Change', kind: 'feat', text, hasBuilderRules: true }));
      assert.equal(withRules.verdict, 'automated');
      assert.equal(withRules.lines[0].via, 'builder');
      assert.equal(withRules.lines[0].rule, undefined);
      const withoutRules = compile(feature({ name: 'Power of Change', kind: 'feat', text, hasBuilderRules: false }));
      assert.equal(withoutRules.verdict, 'automated');
      assert.equal(withoutRules.lines[0].via, 'grammar');
      assert.deepEqual(withoutRules.modifiers, [{ source: 'Power of Change', applies: 'skill', type: 'feat', value: 2, predicate: { kind: 'always' }, skill: 'Thievery' }]);
    });

    it('Rapid Aegis Reaction stays NOTED: the engine has no immediate-action budget to lift, so both sentences are reported as gaps', () => {
      const c = compile(feature({
        name: 'Rapid Aegis Reaction', kind: 'feat',
        text: 'The first time you use the immediate action granted by your Swordmage Aegis each round, it does not count toward the normal limit on the number of immediate actions you can take in one round. You still cannot use this immediate action more than once per triggering event.',
      }));
      assert.equal(c.verdict, 'noted');
      assert.deepEqual(verdicts(c), ['noted', 'noted']);
      assert.deepEqual(noted(c).map(l => l.family), ['unclassified', 'condition.custom']);
      assert.deepEqual(c.notAutomated, [
        'it does not count toward the normal limit on the number of immediate actions you can take in one round',
        'You still cannot use this immediate action more than once per triggering event',
      ]);
      assert.ok(c.lines.every(l => l.rule === undefined), 'a gap must never be filed under a residual rule');
    });

    it('Genasi Soul: the choice and the power it grants are rule 2, but the either-or racial-power budget stays NOTED', () => {
      const c = compile(feature({
        name: 'Genasi Soul', kind: 'feat',
        text: "Choose an Elemental Manifestation available to genasi (Forgotten Realms Player's Guide, pages 10-11). You gain the racial power associated with that Elemental Manifestation. In a given encounter, you can use your genasi racial power or your dark reaping racial power.",
      }));
      assert.equal(c.verdict, 'noted');
      assert.deepEqual(verdicts(c), ['noPlayEffect', 'noPlayEffect', 'noted']);
      assert.deepEqual(c.lines.map(l => l.rule ?? null), [2, 2, null]);
      assert.deepEqual(c.notAutomated, ['In a given encounter, you can use your genasi racial power or your dark reaping racial power']);
    });

    it('Defended Mind: "a +2 racial bonus to saving throws against effects that daze, dominate, or stun" is AUTOMATED — a keyword-predicated save modifier with rule nodes or without (0.8.331: the stamp never carried it) (modifier.permanentScoped, never residual)', () => {
      const text = 'You have a +2 racial bonus to saving throws against effects that daze, dominate, or stun.';
      assert.equal(familyOf(text), 'modifier.permanentScoped');
      assert.equal(isNoPlayEffect(familyOf(text)), false);
      const withRules = compile(feature({ name: 'Defended Mind', kind: 'racialTrait', text, hasBuilderRules: true, level: 1 }), { level: 1 });
      assert.equal(withRules.verdict, 'automated');
      // 0.8.331 review (fix-grammar-1003 #1): the stamp's save number is the UNCONDITIONAL total — this scoped bonus never
      // folds into it (interpreter isNarrativeConditional), so it is the grammar's with rule nodes too (it had been in
      // neither surface).
      assert.equal(withRules.lines[0].via, 'grammar');
      assert.deepEqual(withRules.modifiers.map(m => m.predicate), [{ kind: 'keyword', any: ['dazed', 'dominated', 'stunned'] }]);
      const withoutRules = compile(feature({ name: 'Defended Mind', kind: 'racialTrait', text, hasBuilderRules: false, level: 1 }), { level: 1 });
      assert.equal(withoutRules.verdict, 'automated');
      assert.deepEqual(withoutRules.modifiers, [{
        source: 'Defended Mind', applies: 'save', type: 'racial', value: 2,
        predicate: { kind: 'keyword', any: ['dazed', 'dominated', 'stunned'] },
      }]);
    });
  });
});
