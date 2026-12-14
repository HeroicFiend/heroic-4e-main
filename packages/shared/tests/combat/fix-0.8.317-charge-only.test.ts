/**
 * 0.8.317 round 2, lane R — (tracker ei1pepxu7RotLWCHK53X, 2026-09-23): "Fighter's Rhino Strike requires a
 * charge, is not select-able as part of a charge action but is usable without using a charge. Should only be usable
 * as part of a charge."
 *
 * Printed (Martial Power, Fighter Attack 3, Encounter, Standard action, Melee weapon; Martial, Weapon):
 *   Requirement: "You must charge and use this power in place of a melee basic attack. If you're using a shield, the
 *                 movement during your charge does not provoke opportunity attacks."
 *   Attack: Strength vs. AC   Hit: 2[W] + Strength modifier damage.
 *
 * ROOT CAUSE. The Requirement line was never read for charge sentences: `chargeable` came only from the Special line
 * ("when charging", "as part of a charge"), so the Charge command's `chargeSubstitutes` never offered the card; and
 * `requirementPredicate` found the word "shield" in the no-provoke CLAUSE and compiled the whole card to "must be
 * wielding a shield" — a fighter with a shield could press it anywhere, one without could never use it at all.
 * Thirteen more Requirement lines print the same sentence (they compiled to an advisory `manual` toggle that never
 * blocked anything) and Radiant Charge prints it on its Special line.
 *
 * Contract: the ENGINE-SEMANTICS note in lane R's report (chargeOnly, chargeNoProvoke).
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.317-charge-only.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, encounter, ev, evs, longsword, mba, monster, pathTo, pc, power, runner, type Runner,
} from './harness.js';
import type { PcSetup, PowerDef, WeaponInfo } from '../../src/combat/index.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { view } from '../../src/combat/view.js';
import { Ctx } from '../../src/combat/engine/ctx.js';
import { addCondition } from '../../src/combat/engine/effects.js';
import { monsterPlaybook, nextCommand } from '../../src/proving/brain.js';
import { heroPlaybookFor } from '../../src/proving/heroBot.js';
import { mulberry32 } from '../../src/proving/rng.js';
import type { Combatant } from '../../src/combat/types.js';

const FIGHTER = { str: 18, con: 14, dex: 12, int: 10, wis: 12, cha: 8 };
const SHIELD: WeaponInfo = { name: 'Heavy Shield', dieExpr: '', groups: [], properties: [], shield: true, enhancement: 0 };

/** A printed card as the sheet hands it to the compiler (`usePowerUsage.buildVttPower` → `heroSetup`). */
function card(name: string, fields: Record<string, string>, over: Partial<PcPowerInput> = {}): PcPowerInput {
  const pick = (...ns: string[]): string | null => {
    for (const n of ns) { const v = fields[n]; if (typeof v === 'string' && v.trim()) return v; }
    return null;
  };
  const attackLine = pick('Attack', 'Primary Attack');
  return {
    id: `pw-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name, usage: 'Encounter', usageRaw: 'Encounter',
    actionType: 'Standard action', attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['Martial', 'Weapon'],
    className: 'Fighter', level: 3, target: pick('Target', 'Targets', 'Primary Target'), attackLine,
    hitLine: pick('Hit'), missLine: pick('Miss'), effectLine: pick('Effect'), triggerLine: pick('Trigger'),
    specialLine: pick('Special'), requirementLine: pick('Requirement'), sustainLine: null,
    computedAttackBonus: attackLine ? 8 : null, computedDamageExpression: null, targetDefense: 'AC', type: 'Attack',
    ...over,
  };
}
const compile = (p: PcPowerInput) => compilePcPower(p, { level: 3, abilities: FIGHTER, weaponDieExpr: '1d8' });

// The printed cards (prod compendium, /api/entries/<id>).
const RHINO = card('Rhino Strike', {
  Attack: 'Strength vs. AC', Target: 'One creature', Hit: '2[W] + Strength modifier damage.',
  Requirement: "You must charge and use this power in place of a melee basic attack. If you're using a shield, the movement during your charge does not provoke opportunity attacks.",
});

// ── 1. the grammar ────────────────────────────────────────────────────────

describe('0.8.317 R1 — the charge sentences are read wherever the card prints them', () => {
  it('Rhino Strike: the attack of a charge and nothing else, and the shield clause is a charge rider, not a requirement', () => {
    const { def, notAutomated } = compile(RHINO);
    assert.equal(def.chargeOnly, true);
    assert.equal(def.chargeable, true, 'the Charge command offers a chargeable melee card');
    assert.deepEqual(def.chargeNoProvoke, { when: { kind: 'self.wielding', what: 'shield' } });
    assert.equal(def.requires, undefined, 'the card no longer demands a shield');
    assert.equal(def.requirement, RHINO.requirementLine, 'the printed line stays the display text');
    assert.equal(def.charge, undefined, 'pressing it is not itself a charge');
    assert.equal(def.basic, undefined);
    assert.deepEqual(notAutomated, []);
  });

  it('the rest of a Requirement line is still the requirement (Wild Tumble Cut, Punishing Charge)', () => {
    // "…, and you must charge …": the clause is lifted and the light blade stays.
    const wild = compile(card('Wild Tumble Cut', {
      Attack: 'Dexterity vs. AC', Target: 'One creature', Hit: '4[W] + Dexterity modifier damage.',
      Requirement: 'You must be wielding a light blade, and you must charge and use this power in place of a melee basic attack.',
    })).def;
    assert.equal(wild.chargeOnly, true);
    assert.deepEqual(wild.requires, { kind: 'self.wielding', what: 'lightBlade' });
    const punishing = compile(card('Punishing Charge', {
      Attack: 'Strength vs. AC', Target: 'One creature', Hit: '1[W] + Strength modifier + Constitution modifier damage.',
      Requirement: 'You must be wielding a two-handed weapon. You must charge and use this power in place of the melee basic attack.',
    })).def;
    assert.equal(punishing.chargeOnly, true, '"the melee basic attack" reads the same');
    assert.deepEqual(punishing.requires, { kind: 'self.wielding', what: 'twoHanded' });
  });

  it('the object of the charge and a companion charging beside you are the same sentence', () => {
    const predatory = compile(card('Predatory Charge', {
      Attack: 'Strength vs. AC', Target: 'One creature', Hit: '2[W] + Strength modifier damage.',
      Requirement: 'You must charge the primary target and use this power in place of a melee basic attack.',
    })).def;
    assert.equal(predatory.chargeOnly, true);
    assert.equal(predatory.requires, undefined);
    const rampage = compile(card('Primal Rampage', {
      Attack: 'Strength vs. AC', Target: 'One creature', Hit: '3[W] + Strength modifier damage.',
      Requirement: 'You and your beast companion must charge and use this power in place of a melee basic attack.',
    }));
    assert.equal(rampage.def.chargeOnly, true);
    assert.ok(rampage.notAutomated.some(n => /companion charges beside you/.test(n)), 'the companion half is reported, not dropped');
  });

  it('Radiant Charge prints it on the Special line; the Special still shows whole', () => {
    const special = 'You must charge as part of this attack.';
    const def = compile(card('Radiant Charge', { Attack: 'Strength vs. AC', Target: 'One creature', Hit: '3[W] + Strength modifier radiant damage.', Special: special })).def;
    assert.equal(def.chargeOnly, true);
    assert.equal(def.special, special);
  });

  it('the charge-movement no-provoke rider reads its sibling spellings (Land Shark Charge, Bounding Assault, Thunderfury Charge)', () => {
    const landShark = compile(card('Land Shark Charge', {
      Attack: 'Strength vs. AC', Target: 'One creature', Hit: '4[W] + Strength modifier damage.',
      Requirement: 'You must charge and use this power in place of a melee basic attack.',
      Special: 'You receive a +2 bonus to the attack roll instead of the normal +1 bonus for a charge. You do not provoke opportunity attacks for movement made during this charge.',
    })).def;
    assert.equal(landShark.chargeOnly, true);
    assert.deepEqual(landShark.chargeNoProvoke, {}, 'no condition: the charge never provokes with its movement');
    const bounding = compile(card('Bounding Assault', {
      Attack: 'Dexterity vs. Reflex', Target: 'One creature', Hit: '6[W] + Dexterity modifier damage.',
      Special: "When charging, you can use this power in place of a melee basic attack. The charge's movement does not provoke opportunity attacks.",
    })).def;
    assert.equal(bounding.chargeOnly, undefined, 'a card that MAY be the charge attack is not charge-only');
    assert.deepEqual(bounding.basicSubstitute, { kind: 'melee', when: 'charge' });
    assert.deepEqual(bounding.chargeNoProvoke, {});
    const thunderfury = compile(card('Thunderfury Charge', {
      'Primary Attack': 'Strength vs. AC', 'Primary Target': 'One creature', Hit: '3[W] + Strength modifier damage.',
      Requirement: 'You must begin with your beast companion adjacent to you. You charge a target and use the following attack in place of a melee basic attack. Your movement during this charge does not provoke opportunity attacks.',
    })).def;
    assert.equal(thunderfury.charge, 'required', '"You charge … and use the following attack" means what it means on an Effect line');
    assert.equal(thunderfury.chargeable, true);
    assert.deepEqual(thunderfury.chargeNoProvoke, {});
    assert.equal(thunderfury.requires?.kind, 'manual', 'only the companion sentence is left for the requirement');
    assert.doesNotMatch((thunderfury.requires as { label: string }).label, /charge/i);
  });

  it('a condition the predicate grammar cannot read is reported, and the charge provokes as usual', () => {
    const r = compile(card('Lily Pad Charge', {
      Attack: 'Strength vs. AC', Target: 'One creature', Hit: '1[W] damage.',
      Requirement: 'You must charge and use this power in place of a melee basic attack. If you are standing on a lily pad, the movement during your charge does not provoke opportunity attacks.',
    }));
    assert.equal(r.def.chargeOnly, true);
    assert.equal(r.def.chargeNoProvoke, undefined);
    assert.ok(r.notAutomated.some(n => /lily pad/.test(n)), JSON.stringify(r.notAutomated));
  });

  it('"in place of a basic melee attack" is the same sentence (Devastating Charge)', () => {
    const def = compile(card('Devastating Charge', {
      Attack: 'Strength vs. AC', Target: 'One creature', Hit: '3[W] + Strength modifier damage.',
      Effect: 'You charge and make the following attack in place of a basic melee attack.',
    })).def;
    assert.equal(def.charge, 'required');
    assert.equal(def.chargeable, true);
  });

  it('"You can use this ATTACK in place of a melee basic attack when charging" is a charge stand-in, not a basic attack', () => {
    const def = compile(card('Driving Blades', {
      Attack: 'Strength vs. AC', Target: 'One creature', Hit: '2[W] + Strength modifier damage.',
      Special: 'You can use this attack in place of a melee basic attack when charging.',
    }, { usage: 'Daily', usageRaw: 'Daily' })).def;
    assert.deepEqual(def.basicSubstitute, { kind: 'melee', when: 'charge' });
    assert.equal(def.basic, undefined, 'a daily is no longer the melee basic attack for opportunity attacks');
    assert.equal(def.chargeable, true);
  });

  it('Goring Charge (the use IS a charge) compiles as it always did', () => {
    const def = compile(card('Goring Charge', {
      Attack: 'Strength vs. AC', Target: 'One creature', Hit: '1d6 + Strength modifier damage, and you knock the target prone.',
      Effect: 'You charge and make the following attack in place of a melee basic attack.',
    }, { keywords: [], className: 'Minotaur', rangeLine: 'Melee 1' })).def;
    assert.equal(def.charge, 'required');
    assert.equal(def.basic, 'melee');
    assert.equal(def.chargeOnly, undefined);
  });
});

// ── 2. the engine ─────────────────────────────────────────────────────────

const rhino = (): PowerDef => ({ ...compile(RHINO).def, id: 'pw-rhino' });

/** Fighter at (2,5), an orc six squares east; a goblin beside the fighter when `gob`. */
function table(opts: { shield?: boolean; gob?: boolean; controller?: PcSetup['controller'] } = {}): Runner {
  const r = runner(encounter({
    battlefield: arena(14, 12),
    combatants: [
      pc('hero', {
        name: 'Hero', pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, speed: 6, level: 3, abilities: FIGHTER,
        powers: [mba(8, '1d8+4', { id: 'pw-mba' }), rhino()], weapon: longsword,
        ...(opts.shield ? { offHand: SHIELD } : {}), ...(opts.controller ? { controller: opts.controller } : {}),
      }),
      monster('orc', { name: 'Orc', pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 120 }),
      ...(opts.gob ? [monster('gob', { name: 'Goblin', pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: -1, maxHp: 60 })] : []),
    ],
  }));
  r.start();
  assert.equal(r.turn(), 'hero');
  return r;
}
const CHARGE_PATH = pathTo(cell(2, 5), cell(7, 5));

describe('0.8.317 R2 — Rhino Strike is used only as the attack of a charge', () => {
  it('used on its own it is refused with the reason, and nothing is spent', () => {
    const r = table();
    // Walk up to the orc first, so reach is not the reason.
    r.at('orc').pos = { x: 3, y: 5, elev: 0 };
    for (const type of ['Attack', 'UsePower'] as const) {
      const leg = r.check({ type, actorId: 'hero', powerId: 'pw-rhino', targetIds: ['orc'] });
      assert.equal(leg.legal, false);
      assert.equal(leg.reasons[0], 'Rhino Strike is used as the attack of a charge — press Charge');
      const res = r.tryDo({ type, actorId: 'hero', powerId: 'pw-rhino', targetIds: ['orc'] });
      assert.equal(res.legality.legal, false);
      assert.equal(evs(res.events, 'AttackDeclared').length, 0);
    }
    const hero = r.at('hero');
    assert.equal(hero.actions.standard, 1, 'the standard action is still there');
    assert.equal(hero.powers.find(p => p.def.id === 'pw-rhino')!.expended, false, 'the encounter power is still there');
  });

  it('the Charge offers it beside the melee basic attack, with no shield needed', () => {
    const r = table();
    const leg = r.check({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: CHARGE_PATH });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    assert.deepEqual((leg.preview?.chargeOptions ?? []).map(o => o.label), ['Melee Basic Attack', 'Rhino Strike'],
      'the printed basic attack first, as every automatic path expects; Rhino Strike beside it');
  });

  it('a Charge that names it swings Rhino Strike at +1 and spends the encounter power', () => {
    const r = table();
    r.d20(15);
    const events = r.do({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: CHARGE_PATH, powerId: 'pw-rhino' });
    assert.equal(evs(events, 'Charged').length, 1);
    const swing = ev(events, 'AttackDeclared');
    assert.equal(swing.powerName, 'Rhino Strike');
    assert.equal(swing.attackerId, 'hero');
    const roll = evs(events, 'RollMade').find(x => x.kind === 'd20' && x.attackId === swing.attackId);
    assert.ok(roll?.breakdown.some(t => /charg/i.test(t.label)), `the charge's +1 is on the roll: ${JSON.stringify(roll?.breakdown)}`);
    assert.equal(r.at('hero').powers.find(p => p.def.id === 'pw-rhino')!.expended, true);
    assert.equal(r.at('hero').actions.charged, true);
  });

  it('once it is spent, a Charge that names it is refused before the standard action goes', () => {
    const r = table();
    r.at('hero').powers.find(p => p.def.id === 'pw-rhino')!.expended = true;
    const leg = r.check({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: CHARGE_PATH, powerId: 'pw-rhino' });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.includes('a charge ends with an attack: Rhino Strike is expended'), leg.reasons.join('; '));
    assert.deepEqual((leg.preview?.chargeOptions ?? []).map(o => o.label), ['Melee Basic Attack'], 'and the chooser no longer lists it');
  });

  it('it cannot be readied: a readied card fires on its own', () => {
    const r = table();
    const leg = r.check({ type: 'Ready', actorId: 'hero', trigger: 'attacksMe', powerId: 'pw-rhino' });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.includes('Rhino Strike is used as the attack of a charge — press Charge'), leg.reasons.join('; '));
  });
});

describe('0.8.317 R3 — "If you\'re using a shield, the movement during your charge does not provoke opportunity attacks"', () => {
  it('with a shield, a Rhino Strike charge leaves the goblin without an opportunity attack', () => {
    const r = table({ shield: true, gob: true });
    const cmd = { type: 'Charge' as const, actorId: 'hero', targetId: 'orc', path: CHARGE_PATH, powerId: 'pw-rhino' };
    const leg = r.check(cmd);
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    assert.deepEqual(leg.provokes, [], 'the legality says so before the move');
    r.d20(15);
    const events = r.do(cmd);
    assert.equal(evs(events, 'AttackDeclared').filter(a => a.attackerId === 'gob').length, 0, 'no opportunity attack');
    assert.ok(evs(events, 'Note').some(n => /charges with Rhino Strike: the movement does not provoke/.test(n.text)));
    assert.equal(ev(events, 'AttackDeclared').powerName, 'Rhino Strike');
  });

  it('without a shield the same charge provokes', () => {
    const r = table({ gob: true });
    const cmd = { type: 'Charge' as const, actorId: 'hero', targetId: 'orc', path: CHARGE_PATH, powerId: 'pw-rhino' };
    assert.deepEqual(r.check(cmd).provokes.map(p => p.by), ['gob']);
    r.d20(2, 15);
    const events = r.do(cmd);
    assert.equal(evs(events, 'AttackDeclared').filter(a => a.attackerId === 'gob').length, 1, 'the goblin swings as the fighter leaves');
  });

  it('with a shield but the melee basic attack as the charge attack, the charge provokes: the rider is Rhino Strike\'s', () => {
    const r = table({ shield: true, gob: true });
    const cmd = { type: 'Charge' as const, actorId: 'hero', targetId: 'orc', path: CHARGE_PATH, powerId: 'pw-mba' };
    assert.deepEqual(r.check(cmd).provokes.map(p => p.by), ['gob']);
    r.d20(2, 15);
    const events = r.do(cmd);
    assert.equal(evs(events, 'AttackDeclared').filter(a => a.attackerId === 'gob').length, 1);
  });

  it('an unconditional rider (Bounding Assault\'s spelling) never provokes, shield or not', () => {
    const quiet = power({
      id: 'pw-bound', name: 'Bounding Assault', usage: { kind: 'daily' }, chargeable: true,
      basicSubstitute: { kind: 'melee', when: 'charge' }, chargeNoProvoke: {},
      attack: { vs: 'ref', bonus: 9, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { dice: '6d6', type: [] } }],
    });
    const r = runner(encounter({
      battlefield: arena(14, 12),
      combatants: [
        pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, speed: 6, powers: [mba(8, '1d8+4', { id: 'pw-mba' }), quiet] }),
        monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 120 }),
        monster('gob', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: -1, maxHp: 60 }),
      ],
    }));
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: CHARGE_PATH, powerId: 'pw-bound' });
    assert.equal(evs(events, 'AttackDeclared').filter(a => a.attackerId === 'gob').length, 0);
    assert.equal(ev(events, 'AttackDeclared').powerName, 'Bounding Assault');
  });
});

describe('0.8.317 R4 — the seat and the brain', () => {
  it('the view flags the card, and it is usable when a charge is', () => {
    const r = table({ controller: 'player:u1' });
    const row = (): NonNullable<ReturnType<typeof view>['combatants'][number]['powers']>[number] =>
      view(r.state, 'u1').combatants.find(c => c.id === 'hero')!.powers!.find(p => p.id === 'pw-rhino')!;
    assert.equal(row().chargeOnly, true);
    assert.equal(row().usable, true);
    assert.equal(view(r.state, 'u1').combatants.find(c => c.id === 'hero')!.powers!.find(p => p.id === 'pw-mba')!.chargeOnly, undefined);
    const ctx = new Ctx(r.state, () => 1, () => {});
    addCondition(ctx, ctx.c('hero'), 'prone', 'permanent', { sourceId: 'orc', sourceLabel: 'trip' });
    assert.equal(row().usable, false);
    assert.equal(row().whyNot, 'a prone creature cannot charge');
  });

  it('the brain never swings it outside a charge', () => {
    const playbookFor = (c: Combatant) => (c.side === 'party' ? heroPlaybookFor(c) : monsterPlaybook(c.role));
    for (const seed of [1, 2, 3, 4, 5]) {
      // The orc adjacent: the only legal swing is the basic attack.
      const near = table({ controller: 'brain' });
      near.at('orc').pos = { x: 3, y: 5, elev: 0 };
      const a = nextCommand(near.state, 'hero', mulberry32(seed), playbookFor);
      assert.ok(a, 'the brain acts');
      assert.ok(!(('powerId' in a!.command) && a!.command.powerId === 'pw-rhino' && a!.command.type !== 'Charge'),
        `seed ${seed}: ${a!.rationale}`);
      // The orc six squares away: whatever it does, Rhino Strike only ever rides on a Charge.
      const far = table({ controller: 'brain' });
      const b = nextCommand(far.state, 'hero', mulberry32(seed), playbookFor);
      assert.ok(b, 'the brain acts');
      if ('powerId' in b!.command && b!.command.powerId === 'pw-rhino') assert.equal(b!.command.type, 'Charge', `seed ${seed}: ${b!.rationale}`);
      assert.equal(far.check(b!.command).legal, true, `seed ${seed}: the brain's pick is legal (${b!.rationale})`);
    }
  });
});
