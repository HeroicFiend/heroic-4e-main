/**
 * 0.8.305 — three druid reports from the delve.
 *
 *  A. (trackers WllWOhELRMlguqjGtKps + nB5bLpMSgaiqnEA2u7DE):
 *     "when I did finally get an attack, it defaulted to my MBA instead of letting me use
 *     grasping claws" — and three charges in beast form swung NOTHING at all (record seq 548/624/711: `Charged`,
 *     then the charging condition expiring, with no attack between them). RC p.240: a charge ends with a melee
 *     basic attack; Grasping Claws' printed Special ("This power can be used as a melee basic attack") makes it
 *     one, and PHB2 p.83 forbids the weapon basic attack in beast form.
 *  B. A user (same runs): Enraged Boar Form's +1 showed on every attack card in beast form. Printed (PHB2, as
 *     the compendium carries it): "While you are in beast form, you gain a +1 bonus to attack rolls and a +2 bonus
 *     to damage rolls with charge attacks." Both bonuses are scoped to the charge.
 *  C. (tracker O1X8hR67zWWkVH9Irx4f): "Form of the Primeval Bear (and presumably other wildshape variants)
 *     don't make the Druid count as in Beast Form and don't allow beast form talents (including the associated
 *     daily attack power) to be used." Printed Effect: "You assume the form of the primeval bear until the end of
 *     the encounter…"; keywords Beast Form, Implement, Primal.
 *
 * Contract: ENGINE-SEMANTICS.md (Movement / Charge; S6 stances).
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.305-charge-beast-form.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, encounter, ev, evs, mba, monster, pathTo, pc, power, runner,
  type PowerDef, type Runner,
} from './harness.js';
import type { Effect, Modifier, PcSetup } from '../../src/combat/index.js';
import { parseStandingModifier } from '../../src/combat/effectText.js';
import { inBeastForm } from '../../src/combat/conditions.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';

const DRUID = { str: 12, con: 14, dex: 12, int: 10, wis: 20, cha: 10 };

/** Wild Shape (PHB2): a minor action that enters the "beast" form. */
const wildShape = (): PowerDef => power({
  id: 'pw-wild-shape', name: 'Wild Shape', kind: 'utility', action: 'minor', usage: { kind: 'atWill' },
  keywords: ['polymorph', 'primal'], area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  effect: [{ kind: 'stance', label: 'beast', modifiers: [], form: 'form' }],
});

/** "Form of the Primeval Bear" as the compiler makes it: a BEAST FORM card entering a form of its own. */
const formOf = (label: string, id = 'pw-form-bear', name = 'Form of the Primeval Bear'): PowerDef => power({
  id, name, kind: 'utility', action: 'minor', usage: { kind: 'daily' },
  keywords: ['beast form', 'implement', 'primal'], area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  effect: [{ kind: 'stance', label, modifiers: [], form: 'form', beastForm: true } as Effect],
});

/** Grasping Claws (PHB2 druid at-will): beast form, implement, "can be used as a melee basic attack". */
const graspingClaws = (): PowerDef => power({
  id: 'pw-grasping-claws', name: 'Grasping Claws', action: 'standard', usage: { kind: 'atWill' },
  keywords: ['beast form', 'implement', 'primal'], area: { kind: 'melee', reach: 1 },
  targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ref', bonus: 9, kind: 'melee', implement: true },
  hit: [{ kind: 'damage', damage: { dice: '1d8+5', type: [] } }],
  basicSubstitute: { kind: 'melee', when: 'any' }, chargeable: true,
  special: 'This power can be used as a melee basic attack.',
} as Partial<PowerDef> & { name: string });

/** Primeval Bear Attack: the encounter attack the Form-of daily grants (Beast Form, Implement). */
const bearAttack = (): PowerDef => power({
  id: 'pw-bear-attack', name: 'Primeval Bear Attack', action: 'standard', usage: { kind: 'encounter' },
  keywords: ['beast form', 'implement', 'primal'], area: { kind: 'melee', reach: 1 },
  targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'fort', bonus: 9, kind: 'melee', implement: true },
  hit: [{ kind: 'damage', damage: { dice: '2d10+5', type: [] } }],
  requirement: 'The power Form of the Primeval Bear must be active in order to use this power.',
  requires: { kind: 'manual', label: 'The power Form of the Primeval Bear must be active in order to use this power.' },
});

/** Druid at (2,5) with speed 6, an orc six squares east at (8,5). */
function field(powers: PowerDef[], over: Partial<PcSetup> = {}): Runner {
  const r = runner(encounter({
    battlefield: arena(14, 14),
    combatants: [
      pc('druid', {
        pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6, level: 7,
        className: 'druid', role: 'controller', abilities: DRUID,
        powers: [mba(9, '1d8+3'), ...powers], ...over,
      }),
      monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 120 }),
    ],
  }));
  r.start();
  return r;
}

const chargePath = pathTo(cell(2, 5), cell(7, 5));

// ── A. the charge attack ─────────────────────────────────────────────────

describe('0.8.305 A — a charge offers every card that may stand in for the melee basic attack', () => {
  it('outside beast form the printed melee basic attack is still the default, and the stand-in is offered beside it', () => {
    // RULE (RC p.240): the charge ends with a melee basic attack — or a power the card says may be used as one.
    // GIVEN a druid out of beast form (Grasping Claws is a beast form power and cannot be used).
    const r = field([graspingClaws()]);
    // WHEN the charge is proposed with no power named
    const leg = r.check({ type: 'Charge', actorId: 'druid', targetId: 'orc', path: chargePath });
    // THEN it is legal, the basic attack leads the options, and the beast form card is not among them
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    const options = leg.preview?.chargeOptions ?? [];
    assert.equal(options[0]?.label, 'Melee Basic Attack');
    assert.equal(options.some(o => o.label === 'Grasping Claws'), false, 'a beast form power out of beast form is not offered');
    // AND the swing made is the basic attack, as it always was
    r.d20(15);
    const events = r.do({ type: 'Charge', actorId: 'druid', targetId: 'orc', path: chargePath });
    assert.equal(ev(events, 'AttackDeclared').powerName, 'Melee Basic Attack');
  });

  it('in beast form the charge swings Grasping Claws instead of swinging nothing', () => {
    // RECORD (seq 548-555): `Charged`, then `ConditionEnded charging expired` — no attack.
    // RULE (PHB2 p.83): in beast form a druid cannot use weapon or implement powers that are not beast form
    // powers, so the weapon melee basic attack is out; Grasping Claws' Special makes IT the charge attack.
    // GIVEN a druid in beast form
    const r = field([wildShape(), graspingClaws()]);
    r.do({ type: 'UsePower', actorId: 'druid', powerId: 'pw-wild-shape' });
    // WHEN the charge is proposed with no power named
    const leg = r.check({ type: 'Charge', actorId: 'druid', targetId: 'orc', path: chargePath });
    // THEN Grasping Claws is the only option, and the default
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    assert.deepEqual((leg.preview?.chargeOptions ?? []).map(o => o.label), ['Grasping Claws']);
    assert.equal(leg.preview?.chargePower, 'pw-grasping-claws');
    // AND the charge actually swings it, at the charge's +1
    r.d20(15);
    const events = r.do({ type: 'Charge', actorId: 'druid', targetId: 'orc', path: chargePath });
    const declared = ev(events, 'AttackDeclared');
    assert.equal(declared.powerName, 'Grasping Claws');
    assert.ok(ev(events, 'AttackResolved').terms.some(t => t.label === 'charge' && t.value === 1), 'the charge bonus is on the roll');
  });

  it('a seat may name the stand-in itself; a card that cannot stand in on a charge is still refused', () => {
    // GIVEN a druid in beast form with a second beast form card that says nothing about basic attacks
    const thornWhip = power({
      id: 'pw-thorn-whip', name: 'Thorn Whip', action: 'standard', usage: { kind: 'atWill' },
      keywords: ['beast form', 'implement', 'primal'], area: { kind: 'melee', reach: 1 },
      targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ref', bonus: 9, kind: 'melee', implement: true },
      hit: [{ kind: 'damage', damage: { dice: '1d8+5', type: [] } }],
    });
    const r = field([wildShape(), graspingClaws(), thornWhip]);
    r.do({ type: 'UsePower', actorId: 'druid', powerId: 'pw-wild-shape' });
    // THEN only the card whose text says so is offered
    const leg = r.check({ type: 'Charge', actorId: 'druid', targetId: 'orc', path: chargePath });
    assert.deepEqual((leg.preview?.chargeOptions ?? []).map(o => o.label), ['Grasping Claws']);
    // AND naming the other one is refused in the schema-64 words
    const refused = r.check({ type: 'Charge', actorId: 'druid', targetId: 'orc', path: chargePath, powerId: 'pw-thorn-whip' });
    assert.equal(refused.legal, false);
    assert.ok(refused.reasons.some(x => /cannot be used when charging/.test(x)), refused.reasons.join('; '));
    // AND naming Grasping Claws is accepted and swung
    r.d20(15);
    const events = r.do({ type: 'Charge', actorId: 'druid', targetId: 'orc', path: chargePath, powerId: 'pw-grasping-claws' });
    assert.equal(ev(events, 'AttackDeclared').powerName, 'Grasping Claws');
  });

  it('a charge that can end in no attack at all is refused in the attack\'s own words, not walked for free', () => {
    // RECORD: the druid spent a standard action on each of three charges and swung nothing.
    // GIVEN a druid in beast form with no beast form attack to make
    const r = field([wildShape()]);
    r.do({ type: 'UsePower', actorId: 'druid', powerId: 'pw-wild-shape' });
    // WHEN the charge is proposed
    const leg = r.check({ type: 'Charge', actorId: 'druid', targetId: 'orc', path: chargePath });
    // THEN it is refused, and says why
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /a charge ends with an attack/.test(x) && /beast form/.test(x)), leg.reasons.join('; '));
    // AND nothing was spent
    assert.equal(r.at('druid').actions.standard, 1);
  });
});

// ── B. Enraged Boar Form ─────────────────────────────────────────────────

describe('0.8.305 B — Enraged Boar Form is +1 only on a charge', () => {
  const PRINTED = 'While you are in beast form, you gain a +1 bonus to attack rolls and a +2 bonus to damage rolls with charge attacks.';

  it('the printed sentence compiles with BOTH conditions on BOTH bonuses', () => {
    // RULE: the scope that closes a list of bonuses governs the whole list.
    const parsed = parseStandingModifier(PRINTED, { sourceLabel: 'Enraged Boar Form', level: 7 });
    assert.ok(parsed, 'the sentence is a standing modifier');
    assert.equal(parsed!.modifiers.length, 2);
    for (const m of parsed!.modifiers) {
      const all = m.predicate.kind === 'and' ? m.predicate.all : [m.predicate];
      assert.ok(all.some(p => p.kind === 'self.stance' && p.label === 'beast'), `${m.applies}: gated on beast form`);
      assert.ok(all.some(p => p.kind === 'charging'), `${m.applies}: gated on charging`);
    }
  });

  const boarFeat = (): Modifier[] => parseStandingModifier(PRINTED, { sourceLabel: 'Enraged Boar Form', level: 7 })!.modifiers;

  it('in beast form, charging: +1; in beast form, not charging: +0; not in beast form, charging: +0', () => {
    const bonusOf = (events: ReturnType<Runner['do']>): number =>
      ev(events, 'AttackResolved').terms.filter(t => t.label.includes('Enraged Boar Form')).reduce((s, t) => s + t.value, 0);

    // GIVEN the feat on the sheet, in beast form, charging
    {
      const r = field([wildShape(), graspingClaws()], { modifiers: boarFeat() });
      r.do({ type: 'UsePower', actorId: 'druid', powerId: 'pw-wild-shape' });
      r.d20(15);
      assert.equal(bonusOf(r.do({ type: 'Charge', actorId: 'druid', targetId: 'orc', path: chargePath })), 1, 'beast form + charging');
    }
    // AND in beast form, standing next to the orc, NOT charging
    {
      const r = field([wildShape(), graspingClaws()], { pos: { x: 7, y: 5, elev: 0 }, modifiers: boarFeat() });
      r.do({ type: 'UsePower', actorId: 'druid', powerId: 'pw-wild-shape' });
      r.d20(15);
      assert.equal(bonusOf(r.do({ type: 'Attack', actorId: 'druid', powerId: 'pw-grasping-claws', targetIds: ['orc'] })), 0, 'beast form, no charge');
    }
    // AND out of beast form, charging with the melee basic attack
    {
      const r = field([graspingClaws()], { modifiers: boarFeat() });
      r.d20(15);
      assert.equal(bonusOf(r.do({ type: 'Charge', actorId: 'druid', targetId: 'orc', path: chargePath })), 0, 'charging, no beast form');
    }
  });

  it('a list whose earlier bonus carries its OWN scope is left alone', () => {
    // The shared scope is only taken when the segments before the last carry no scope of their own.
    const parsed = parseStandingModifier(
      'You gain a +2 bonus to AC while bloodied and a +2 bonus to Reflex against opportunity attacks',
      { sourceLabel: 'Test', level: 1 });
    assert.ok(parsed);
    const ac = parsed!.modifiers.find(m => m.defenses?.includes('ac'))!;
    assert.equal(JSON.stringify(ac.predicate).includes('opportunity'), false, 'the AC bonus keeps its own scope');
  });
});

// ── C. Form of the Primeval Bear ─────────────────────────────────────────

describe('0.8.305 C — a "Form of …" daily is a beast form', () => {
  it('the compiler stamps the form from the card\'s printed Beast Form keyword', () => {
    // GIVEN the prod card, verbatim (heroic4e.com/api/builder/entry-details, ID_FMP_POWER_10840)
    const card: PcPowerInput = {
      id: 'form-bear', name: 'Form of the Primeval Bear', usage: 'daily', usageRaw: null, actionType: 'Minor',
      attackType: 'Personal', rangeLine: null, keywords: ['Beast Form', 'Implement', 'Primal'], className: 'Druid',
      level: 1, target: null, attackLine: null, hitLine: null, missLine: null,
      effectLine: 'You assume the form of the primeval bear until the end of the encounter, or until you use the wild shape power again. While you are in this form, you gain a +1 bonus to damage rolls with beast form powers. Once before the end of the encounter, you can use the Primeval Bear Attack power.',
      triggerLine: null, specialLine: null, requirementLine: null, sustainLine: null,
      secondaryAttackLine: null, secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null,
      computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: null,
    };
    const def = compilePcPower(card, { level: 1, abilities: DRUID, primaryAbility: 'wis' }).def;
    const stance = def.effect.find(e => e.kind === 'stance');
    assert.ok(stance && stance.kind === 'stance', 'the card enters a form');
    assert.equal(stance.form, 'form');
    assert.equal(stance.beastForm, true, 'the Beast Form keyword says the form IS a beast form');
  });

  it('assuming the bear keeps the druid in beast form, and its beast form cards keep working', () => {
    // GIVEN a druid that wild-shaped and then assumed the primeval bear
    const r = field([wildShape(), formOf('primeval bear'), graspingClaws(), bearAttack()], { pos: { x: 7, y: 5, elev: 0 } });
    r.do({ type: 'UsePower', actorId: 'druid', powerId: 'pw-wild-shape' });
    assert.equal(inBeastForm(r.at('druid')), true);
    const entered = r.do({ type: 'UsePower', actorId: 'druid', powerId: 'pw-form-bear' });
    // THEN the bear form replaced the wild shape form (one form at a time) and still counts as beast form
    assert.equal(ev(entered, 'StanceEntered').label, 'primeval bear');
    assert.equal(ev(entered, 'StanceEntered').replaced, 'beast');
    assert.equal(inBeastForm(r.at('druid')), true, 'the bear is a beast form');
    // AND the beast form at-will is usable
    const claws = r.check({ type: 'Attack', actorId: 'druid', powerId: 'pw-grasping-claws', targetIds: ['orc'] });
    assert.equal(claws.legal, true, claws.reasons.join('; '));
    // AND so is the daily's own granted attack
    const bear = r.check({ type: 'Attack', actorId: 'druid', powerId: 'pw-bear-attack', targetIds: ['orc'] });
    assert.equal(bear.legal, true, bear.reasons.join('; '));
    r.d20(15);
    assert.equal(ev(r.do({ type: 'Attack', actorId: 'druid', powerId: 'pw-bear-attack', targetIds: ['orc'] }), 'AttackDeclared').powerName, 'Primeval Bear Attack');
  });

  it('another Form-of daily reads the same way, and a form with no Beast Form keyword does not', () => {
    // GIVEN Form of the Primeval Boar (Beast Form) and Form of the Sprinting Elk (Polymorph only, HotFW)
    const boar = formOf('primeval boar', 'pw-form-boar', 'Form of the Primeval Boar');
    const elk = power({
      id: 'pw-form-elk', name: 'Form of the Sprinting Elk', kind: 'utility', action: 'minor', usage: { kind: 'daily' },
      keywords: ['polymorph', 'primal'], area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [{ kind: 'stance', label: 'sprinting elk', modifiers: [], form: 'form' }],
    });
    const r = field([wildShape(), boar, elk, graspingClaws()], { pos: { x: 7, y: 5, elev: 0 } });
    r.do({ type: 'UsePower', actorId: 'druid', powerId: 'pw-form-boar' });
    assert.equal(inBeastForm(r.at('druid')), true, 'the boar is a beast form');
    assert.equal(r.check({ type: 'Attack', actorId: 'druid', powerId: 'pw-grasping-claws', targetIds: ['orc'] }).legal, true);
    // WHEN the elk (a polymorph that is not a beast form) replaces it
    r.do({ type: 'UsePower', actorId: 'druid', powerId: 'pw-form-elk' });
    // THEN the druid is out of beast form and the beast form card is refused, which the card says
    assert.equal(inBeastForm(r.at('druid')), false);
    const leg = r.check({ type: 'Attack', actorId: 'druid', powerId: 'pw-grasping-claws', targetIds: ['orc'] });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /requires beast form/.test(x)), leg.reasons.join('; '));
  });

  it('the beast form defense profile follows the Form-of daily too', () => {
    // RULE (PHB2 p.83): a druid's beast form has its own AC. GIVEN a sheet with one
    const r = field([wildShape(), formOf('primeval bear'), graspingClaws()], {
      pos: { x: 7, y: 5, elev: 0 },
      defenses: { ac: 15, fort: 14, ref: 18, will: 18 },
      beastFormDefenses: { ac: 20, fort: 14, ref: 18, will: 18 },
    });
    r.do({ type: 'UsePower', actorId: 'druid', powerId: 'pw-form-bear' });
    r.untilTurn('orc');
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['druid'] });
    assert.equal(ev(events, 'AttackResolved').defenseValue, 20, 'the bear uses the beast form AC');
  });
});

/** Coverage note: the Form-of dailies this reading covers are every druid card whose compendium keywords carry
 *  BEAST FORM — Form of the Primeval Ape / Bear / Boar / Cat / Lizard / Raptor / Serpent / Spider / Wolf (Dragon
 *  383), Form of the Hunting Falcon and Form of the Night Owl. It does NOT cover Form of the Sprinting Elk or
 *  Form of the Raven Flock, which print POLYMORPH without Beast Form: those are not beast forms and beast form
 *  powers stay refused inside them, which is what their cards say. */
void evs;
