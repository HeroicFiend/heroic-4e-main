/**
 * 0.8.306 — "The power Form of the Primeval Bear must be active in order to use this power."
 *
 * That Requirement line compiled to `{kind:'manual'}`, and a manual predicate answers `manual`, which never
 * blocks — so Primeval Bear Attack was legal in any beast form, or in none at all. The line now compiles to
 * `{kind:'self.powerActive', power:'Form of the Primeval Bear'}`, judged against the actor's own stances.
 *
 * The stance had nothing to match on: "You assume the form of the primeval bear" makes the stance's label
 * "primeval bear", while the Requirement names the CARD. Every stance the compiler builds now carries
 * `sourcePower` — the card's own name — and the engine puts it on the stance condition.
 *
 * Prod sample (/api/search "must be active", 2026-09-18): 242 power rows print this Requirement, in four
 * spellings — "The power X must be active in order to use this power", "The X power must be active to use
 * this power", "... for you to use this power", "... in order for you to use this power". The family is far
 * wider than the druid: it is every card whose parent places or assumes something (Wall of Blades Attack,
 * Grease Attack, Melf's Minute Meteors Secondary Power, the psion augment chains, the Wyrm Form attacks).
 * Only the parents the engine can SEE as stances can refuse — see the fail-open tests below.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.306-power-active.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, requirementPredicate, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { evalPredicate, type EvalContext } from '../../src/combat/modifiers.js';
import type { AbilityKey, Combatant, PowerDef, Predicate } from '../../src/combat/types.js';

const DRUID = { str: 18, con: 14, dex: 12, int: 10, wis: 20, cha: 10 } as Record<AbilityKey, number>;

const card = (over: Partial<PcPowerInput> & { name: string }): PcPowerInput => ({
  id: over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: over.name, usage: 'at-will', usageRaw: null,
  actionType: 'Standard', attackType: null, rangeLine: null, keywords: [], className: 'Druid', level: 1,
  target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null, triggerLine: null,
  specialLine: null, requirementLine: null, sustainLine: null, secondaryAttackLine: null,
  secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null,
  computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: null, ...over,
});

/** Form of the Primeval Bear (ID_FMP_POWER_10840), prod text. */
const formOfTheBear = (): PowerDef => compilePcPower(card({
  name: 'Form of the Primeval Bear', usage: 'daily', actionType: 'Minor', attackType: 'Personal',
  keywords: ['Beast Form', 'Implement', 'Primal'],
  effectLine: 'You assume the form of the primeval bear until the end of the encounter, or until you use the wild shape power again. While you are in this form, you gain a +1 bonus to damage rolls with beast form powers. Once before the end of the encounter, you can use the Primeval Bear Attack power.',
}), { level: 1, abilities: DRUID, primaryAbility: 'wis' }).def;

/** Primeval Bear Attack — the card the Requirement gates. */
const bearAttack = (): PowerDef => compilePcPower(card({
  name: 'Primeval Bear Attack', usage: 'encounter', actionType: 'Standard', attackType: 'Melee',
  rangeLine: 'Melee 1', keywords: ['Beast Form', 'Primal'],
  requirementLine: 'The power Form of the Primeval Bear must be active in order to use this power.',
  target: 'One creature', attackLine: 'Strength vs. AC', hitLine: '2d8 + Strength modifier damage.',
}), { level: 1, abilities: DRUID, primaryAbility: 'str' }).def;

/** A druid with those two cards and whatever conditions the test puts on it. */
function druid(conditions: Combatant['conditions']): Combatant {
  return {
    id: 'druid', conditions,
    powers: [{ def: formOfTheBear(), expended: false }, { def: bearAttack(), expended: false }],
    passives: { auras: [] },
  } as unknown as Combatant;
}

const judge = (p: Predicate, actor: Combatant): { applies: boolean | 'manual'; reason: string } =>
  evalPredicate(p, { attacker: actor, target: null, power: null, weapon: null, ca: false, flanking: false } as unknown as EvalContext);

const stanceCondition = (over: Record<string, unknown>) => ([{
  id: 'c1', kind: 'stance', sourceId: 'druid', sourceLabel: 'primeval bear',
  duration: { kind: 'stance', ownerId: 'druid' }, data: { modifiers: [], form: 'form', beastForm: true },
  ...over,
}] as unknown as Combatant['conditions']);

describe('0.8.306 — "the power X must be active" is a predicate, not a manual toggle', () => {
  it('the Requirement line compiles to self.powerActive naming the card', () => {
    assert.deepEqual(bearAttack().requires, { kind: 'self.powerActive', power: 'Form of the Primeval Bear' });
  });

  it('the other printed spellings read the same', () => {
    for (const line of [
      'The Form of the Primeval Bear power must be active to use this power.',
      'The Form of the Primeval Bear power must be active for you to use this power.',
      'The power Form of the Primeval Bear must be active in order for you to use this power.',
      'While Form of the Primeval Bear is active.',
    ]) {
      assert.deepEqual(requirementPredicate(line), { kind: 'self.powerActive', power: 'Form of the Primeval Bear' }, line);
    }
  });

  it('the stance remembers the card that entered it', () => {
    const stance = formOfTheBear().effect.find(e => e.kind === 'stance');
    assert.ok(stance && stance.kind === 'stance');
    assert.equal(stance.label, 'primeval bear', 'the label is still what the sentence calls the form');
    assert.equal(stance.sourcePower, 'Form of the Primeval Bear');
  });

  it('with the form up the attack is allowed, and says why', () => {
    const r = judge(bearAttack().requires!, druid(stanceCondition({ data: { modifiers: [], form: 'form', beastForm: true, sourcePower: 'Form of the Primeval Bear' } })));
    assert.equal(r.applies, true);
    assert.match(r.reason, /Form of the Primeval Bear is active/);
  });

  it('in no form at all the attack is refused in the card\'s own words', () => {
    const r = judge(bearAttack().requires!, druid([]));
    assert.equal(r.applies, false);
    assert.equal(r.reason, 'Form of the Primeval Bear is not active');
  });

  it('in a DIFFERENT beast form the attack is still refused', () => {
    // Wild Shape's plain beast form, and another Form-of daily, both fail it — one form supersedes the last.
    const wildShape = druid(stanceCondition({ sourceLabel: 'beast', data: { modifiers: [], form: 'form' } }));
    assert.equal(judge(bearAttack().requires!, wildShape).applies, false);
    const otherForm = druid(stanceCondition({ sourceLabel: 'hunting tiger', data: { modifiers: [], form: 'form', beastForm: true, sourcePower: 'Form of the Hunting Tiger' } }));
    assert.equal(judge(bearAttack().requires!, otherForm).applies, false);
  });

  it('a Requirement that names the FORM rather than the card still passes', () => {
    // Some rows print the form's own words; the stance's label answers those.
    const p: Predicate = { kind: 'self.powerActive', power: 'primeval bear' };
    assert.equal(judge(p, druid(stanceCondition({}))).applies, true);
  });
});

describe('0.8.306 — it fails open, so nothing that worked is refused for an invented reason', () => {
  it('a named power the actor does not have blocks nothing', () => {
    const p: Predicate = { kind: 'self.powerActive', power: 'Wyrm Form' };
    const r = judge(p, druid([]));
    assert.equal(r.applies, 'manual', 'a manual answer never blocks — the reading before this leaf existed');
  });

  it('a ZONE parent is judged by its zone (0.8.317 round 2: it no longer fails open)', () => {
    // 242 prod rows print this Requirement and most of their parents place a ZONE or a conjuration (Grease,
    // Wall of Blades, Melf's Minute Meteors). 0.8.306 declined to judge those; 0.8.317 (round 2) looks for what
    // the parent placed — see fix-0.8.317-parent-placed.test.ts — so with no Grease zone on the board the attack
    // is refused, and with one it is allowed.
    const grease = compilePcPower(card({
      name: 'Grease', className: 'Wizard', usage: 'encounter', actionType: 'Standard', attackType: 'Area',
      rangeLine: 'Area burst 1 within 10 squares', keywords: ['Arcane', 'Zone'],
      effectLine: 'The burst creates a zone of slippery grease that lasts until the end of your next turn. The zone is difficult terrain.',
    }), { level: 1, abilities: DRUID, primaryAbility: 'int' }).def;
    const greaseAttack = compilePcPower(card({
      name: 'Grease Attack', className: 'Wizard', usage: 'encounter', actionType: 'Free Action', attackType: 'Ranged',
      rangeLine: 'Ranged 10', requirementLine: 'The Grease power must be active to use this power.',
      target: 'One creature in the zone', attackLine: 'Intelligence vs. Reflex', hitLine: 'The target falls prone.',
    }), { level: 1, abilities: DRUID, primaryAbility: 'int' }).def;
    assert.deepEqual(greaseAttack.requires, { kind: 'self.powerActive', power: 'Grease' });
    const wizard = {
      id: 'wiz', conditions: [], powers: [{ def: grease, expended: false }, { def: greaseAttack, expended: false }],
      passives: { auras: [] },
    } as unknown as Combatant;
    const none = judge(greaseAttack.requires!, wizard);
    assert.equal(none.applies, false, 'no grease on the board: refused');
    assert.match(none.reason, /Grease is not active — its zone is not on the battlefield/);
    const withZone = evalPredicate(greaseAttack.requires!, {
      attacker: wizard, target: null, power: null, weapon: null, ca: false, flanking: false,
      state: { zones: [{ id: 'zn-1', label: 'Grease', ownerId: 'wiz', sourcePowerId: grease.id, cells: ['5,5'], effects: {}, duration: { kind: 'untilEndOfEncounter' }, enteredThisTurn: [], createdRound: 1 }], conjurations: [] },
    } as unknown as EvalContext);
    assert.equal(withZone.applies, true, 'with the zone standing it is allowed');
  });

  it('an unrelated Requirement line is untouched', () => {
    assert.deepEqual(requirementPredicate('You must be wielding a shield.'), { kind: 'self.wielding', what: 'shield' });
    assert.equal(requirementPredicate('You must be in a rising position.')?.kind, 'manual');
  });
});
