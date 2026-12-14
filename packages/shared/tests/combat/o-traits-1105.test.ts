/**
 * 0.8.351 (lane O-TRAITS — the 0.8.348 D-TRAITS leftovers, OWED-1105 item 17).
 *
 *  1. A natural 20 on a death save (decision 14, RAW for everyone): a healing surge is spent if there is one; with none,
 *     nothing happens and the log says so. No special rule for a lone hero (the §3.15 wipe on the drop stands).
 *  2. Bladed Stalker (Dragon 419, prod 27f33962-36fd-4b32-af8e-08d46ffab62e): "Your unarmed attack gains the high crit
 *     weapon property." — the empty hand (and an Unarmed-group weapon) rolls the high-crit dice.
 *  3. Bladestorm Technique (Dragon 378, prod e0e5707d-fb62-49bf-85ef-4e910dca96e7): "While wielding a rapier and an
 *     off-hand light blade, you gain a +1 bonus to attack rolls and damage rolls with your rapier, and any rapier you use
 *     gains the high crit property." — both halves, gated on the two hands.
 *  4. Claw Gloves (AV2, prod 4492e481-4a50-44dc-9132-7ee90341855c): "When you're in beast form and an enemy grants
 *     combat advantage to you, your melee attacks deal 1d10 extra damage against that enemy." — every combat-advantage
 *     source the engine's judgement knows (`combatAdvantage` + "must see the target" + a declared one) reaches it.
 *  5. Blood Is Life (HoS, prod 8479922e-77c5-4d20-a557-2266e2f392a0): the ally's willing surge at a short rest.
 *  6. Serene Blade (Dragon 404, prod bfc808be-e586-441d-88c8-6bcfd4a8aae1): the Wisdom-for-AC sentence reads as the
 *     builder's number.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-traits-1105.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { compileItem } from '../../src/combat/compileItemPower.js';
import { describeEvent } from '../../src/combat/describe.js';
import { applyWeaponPropertyGrants } from '../../src/combat/traitSentences.js';
import type { Decision, Modifier, WeaponInfo } from '../../src/combat/types.js';
import { arena, encounter, ev, evs, has, mba, monster, pc, power, runner, type Runner } from './harness.js';

const AB = { str: 4, con: 1, dex: 3, int: 0, wis: 2, cha: 0 };
const compile = (name: string, text: string, kind = 'feat', level = 12, hasBuilderRules = false) =>
  compileFeature({ id: name, name, kind, text, hasBuilderRules } as never, { level, abilities: AB } as never);

// ── 1. Natural 20 on a death save ─────────────────────────────────────────────────────────────────────────────────────
describe('O-TRAITS — a 20 on a death save (decision 14: RAW for everyone)', () => {
  /** Two heroes (so the drop is no wipe); `hero` drops on the orc's turn and rolls its death save at the end of its own. */
  function party(heroOver: Parameters<typeof pc>[1] = {}): Runner {
    const r = runner(encounter({
      combatants: [
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 200 }),
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, ...heroOver }),
        pc('friend', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: -5 }),
      ],
      options: { autoWipe: true },
    }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 33, type: [] } } });
    assert.equal(r.at('hero').status.dying, true);
    r.untilTurn('hero');
    return r;
  }
  const lineOf = (r: Runner, events: ReturnType<Runner['endTurn']>) => {
    const ds = events.find(e => e.body.type === 'DeathSave')!;
    return describeEvent(r.state, ds);
  };

  it('with a surge left: the surge is spent and the hero wakes on its value', () => {
    const r = party({ surges: 3, surgeValue: 7 });
    r.d20(20);
    const events = r.endTurn();
    assert.equal(ev(events, 'DeathSave').result, 'surge');
    assert.equal(ev(events, 'DeathSave').twentyWasted, undefined);
    assert.equal(r.at('hero').surges, 2);
    assert.equal(r.at('hero').status.dying, false);
    assert.equal(r.at('hero').hp, 7);
  });

  it('with no surge left: nothing happens, the event says why, and the log line says so', () => {
    const r = party({ surges: 0, surgeValue: 7 });
    r.d20(20);
    const events = r.endTurn();
    const ds = ev(events, 'DeathSave');
    assert.equal(ds.result, 'nothing');
    assert.equal(ds.twentyWasted, 'noSurges');
    assert.equal(r.at('hero').status.dying, true, 'still dying');
    assert.equal(r.at('hero').hp, -2, 'no hit points');
    assert.equal(r.at('hero').status.deathFailures, 0);
    const line = lineOf(r, events);
    assert.ok(line, 'a log line');
    assert.match(line!.text, /a 20 lets hero spend a healing surge, but there is none left: nothing happens \(still dying\)/);
  });

  it('a 10–19 is still the plain "no change" (no reason attached)', () => {
    const r = party({ surges: 0 });
    r.d20(15);
    const events = r.endTurn();
    assert.equal(ev(events, 'DeathSave').result, 'nothing');
    assert.equal(ev(events, 'DeathSave').twentyWasted, undefined);
  });

  it('a revenant conscious while dying: a 20 spends the surge, wakes it and ends Unnatural Vitality\'s daze', () => {
    const r = party({ surges: 2, surgeValue: 7, features: ['consciousWhileDying'] });
    assert.equal(r.at('hero').status.dyingConscious, true);
    assert.equal(has(r.at('hero'), 'dazed'), true);
    r.d20(20);
    const events = r.endTurn();
    assert.equal(ev(events, 'DeathSave').result, 'surge');
    assert.equal(r.at('hero').status.dying, false);
    assert.equal(r.at('hero').status.dyingConscious, false);
    assert.equal(has(r.at('hero'), 'dazed'), false);
  });

  it('…and with no surge, the revenant stays conscious and dying (the 20 is not a failure)', () => {
    const r = party({ surges: 0, features: ['consciousWhileDying'] });
    r.d20(20);
    const events = r.endTurn();
    assert.equal(ev(events, 'DeathSave').twentyWasted, 'noSurges');
    assert.equal(r.at('hero').status.dyingConscious, true);
  });

  it('no lone-hero rule: a plain hero alone still ends the run on the drop (§3.15), before any death save', () => {
    const r = runner(encounter({
      combatants: [monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }), pc('hero', { pos: { x: 2, y: 2, elev: 0 } })],
      options: { autoWipe: true },
    }));
    r.start();
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 33, type: [] } } });
    assert.equal(r.state.phase, 'ended');
    assert.equal(evs(events, 'DeathSave').length, 0);
  });
});

// ── 2. Bladed Stalker ────────────────────────────────────────────────────────────────────────────────────────────────
const BLADED_STALKER = 'Your unarmed attack gains the high crit weapon property.\r(A high crit weapon deals more damage when you score a critical hit with it. A critical hit deals maximum weapon damage and an extra 1[W] at 1st-10th levels, an extra 2[W] at 11th-20th levels, and an extra 3[W] at 21st-30th levels. This extra damage is in addition to any critical damage the weapon supplies if it is a magic weapon.)';

describe('O-TRAITS — Bladed Stalker: the unarmed attack has the high crit property', () => {
  it('compiles to a grant on the empty hand; the parenthesis is the property\'s own rules (automated, by the engine)', () => {
    const c = compile('Bladed Stalker', BLADED_STALKER, 'feat', 2);
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    assert.deepEqual(c.weaponPropertyGrants, [{ source: 'Bladed Stalker', weapons: ['unarmed'], property: 'highCrit' }]);
    assert.ok(c.lines.slice(1).every(l => l.via === 'engine'), JSON.stringify(c.lines));
  });

  it('a reminder parenthesis with no grant before it is not claimed', () => {
    const c = compile('Lone Reminder', '(A high crit weapon deals more damage when you score a critical hit with it.)', 'feat', 2);
    assert.notEqual(c.lines[0]?.via, 'engine');
  });

  function crit(over: Parameters<typeof pc>[1]) {
    const r = runner(encounter({ combatants: [
      pc('blade', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, level: 2, weapon: null, unarmedDie: '1d6', powers: [power({ id: 'pw-fist', name: 'Bladed Fist', attack: { vs: 'ac', bonus: 8, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { weaponDice: 1, flat: 2, type: [] } }] })], ...over }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, maxHp: 200 }),
    ] }));
    r.start();
    r.d20(20).die(6, 4, 4, 4);
    const events = r.do({ type: 'Attack', actorId: 'blade', powerId: 'pw-fist', targetIds: ['orc'] });
    return evs(events, 'RollMade').filter(x => x.kind === 'critDice' && x.label === 'high crit');
  }

  it('an unarmed crit at level 2 rolls 1d6 more (tier 1 × the empty hand\'s die)', () => {
    const hc = crit({ unarmedHighCrit: true });
    assert.equal(hc.length, 1);
    assert.equal(hc[0].expr, '1d6');
  });

  it('without the feat: no high-crit dice; with a weapon in hand the feat does not reach it', () => {
    assert.equal(crit({}).length, 0);
    const sword: WeaponInfo = { name: 'Longsword', dieExpr: '1d8', groups: ['heavy blade'], properties: [], enhancement: 0 };
    assert.equal(crit({ unarmedHighCrit: true, weapon: sword }).length, 0);
  });

  it('a held weapon of the Unarmed group (a spiked gauntlet) is an unarmed attack too', () => {
    const gauntlet: WeaponInfo = { name: 'Spiked Gauntlet', dieExpr: '1d6', groups: ['unarmed'], properties: [], enhancement: 0 };
    const hc = crit({ unarmedHighCrit: true, weapon: gauntlet });
    assert.equal(hc.length, 1);
    assert.equal(hc[0].expr, '1d6');
  });
});

// ── 3. Bladestorm Technique ──────────────────────────────────────────────────────────────────────────────────────────
const BLADESTORM = 'While wielding a rapier and an off-hand light blade, you gain a +1 bonus to attack rolls and damage rolls with your rapier, and any rapier you use gains the high crit property.';
const rapier = (): WeaponInfo => ({ name: 'Rapier', dieExpr: '1d8', groups: ['light blade'], properties: [], enhancement: 0 });
const dagger = (): WeaponInfo => ({ name: 'Dagger', dieExpr: '1d4', groups: ['light blade'], properties: ['off-hand'], enhancement: 0 });
const longsword = (): WeaponInfo => ({ name: 'Longsword', dieExpr: '1d8', groups: ['heavy blade'], properties: ['versatile'], enhancement: 0 });

describe('O-TRAITS — Bladestorm Technique: +1 and high crit with the rapier while an off-hand light blade is held', () => {
  const c = compile('Bladestorm Technique', BLADESTORM, 'classFeature', 16);

  it('compiles: one automated line, two gated modifiers, one gated grant', () => {
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    assert.deepEqual(c.modifiers.map(m => [m.applies, m.value]), [['attack', 1], ['damage', 1]]);
    assert.equal(c.weaponPropertyGrants?.length, 1);
    assert.deepEqual(c.weaponPropertyGrants![0].whileWielding, { main: ['rapier'], offHand: ['light blade'] });
  });

  it('the grant stamps high crit on the rapier only when the off hand holds a light blade', () => {
    const r1 = rapier();
    assert.deepEqual(applyWeaponPropertyGrants(r1, c.weaponPropertyGrants!, { weapon: r1, offHand: dagger() }), ['Bladestorm Technique']);
    assert.equal(r1.highCrit, true);
    const r2 = rapier();
    assert.deepEqual(applyWeaponPropertyGrants(r2, c.weaponPropertyGrants!, { weapon: r2, offHand: null }), []);
    assert.equal(r2.highCrit, undefined);
    const r3 = rapier();
    assert.deepEqual(applyWeaponPropertyGrants(r3, c.weaponPropertyGrants!, { weapon: r3, offHand: longsword() }), []);
    // No hands given: a gated grant is never applied.
    const r4 = rapier();
    assert.deepEqual(applyWeaponPropertyGrants(r4, c.weaponPropertyGrants!), []);
  });

  function swing(weapon: WeaponInfo | null, offHand: WeaponInfo | null) {
    const r = runner(encounter({ combatants: [
      pc('duelist', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, level: 16, weapon, offHand, modifiers: c.modifiers as Modifier[],
        powers: [mba(20, '1[W]+0')] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, maxHp: 500, defenses: { ac: 30, fort: 30, ref: 30, will: 30 } }),
    ] }));
    r.start();
    r.d20(10).die(8, 5).die(4, 3);
    const events = r.do({ type: 'Attack', actorId: 'duelist', powerId: r.at('duelist').powers[0].def.id, targetIds: ['orc'] });
    const atk = ev(events, 'AttackResolved');
    const dmg = evs(events, 'DamageApplied').filter(e => e.targetId === 'orc').reduce((n, e) => n + e.amount, 0);
    return { total: atk.total, terms: atk.terms.map(t => t.label), dmg };
  }

  it('rapier + dagger: +1 to the roll and +1 damage; rapier alone or with a longsword: neither', () => {
    const both = swing(rapier(), dagger());
    const alone = swing(rapier(), null);
    const sword = swing(rapier(), longsword());
    assert.equal(both.total - alone.total, 1, JSON.stringify(both.terms));
    assert.ok(both.terms.some(t => /Bladestorm Technique/.test(t)));
    assert.equal(sword.total, alone.total);
    assert.equal(both.dmg - alone.dmg, 1);
  });
});

// ── 4. Claw Gloves and every combat-advantage source ────────────────────────────────────────────────────────────────
const CLAW_GLOVES = "When you're in beast form and an enemy grants combat advantage to you, your melee attacks deal 1d10 extra damage against that enemy.";

describe('O-TRAITS — Claw Gloves read the engine\'s whole combat-advantage judgement', () => {
  const gloves = compileItem({ id: 'cg', name: 'Claw Gloves (heroic tier)', fields: { Property: CLAW_GLOVES, 'Item Slot': 'Hands' } } as never, { level: 12, abilities: AB } as never);
  const claw = () => power({ id: 'pw-claw', name: 'Beast Claw', keywords: ['beast form', 'primal'], attack: { vs: 'ac', bonus: 30, kind: 'melee', weapon: false }, hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }] });

  type Setup = (r: Runner) => void;
  function gloveDie(setup: Setup, over: { druid?: Parameters<typeof pc>[1]; ally?: boolean; target?: Parameters<typeof monster>[1]; options?: Record<string, unknown>; battlefield?: ReturnType<typeof arena> } = {}) {
    const r = runner(encounter({
      combatants: [
        pc('druid', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, level: 12, powers: [claw()], modifiers: gloves.property!.modifiers, ...(over.druid ?? {}) }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, maxHp: 500, ...(over.target ?? {}) }),
        ...(over.ally ? [pc('ally', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: -5 })] : []),
      ],
      ...(over.battlefield ? { battlefield: over.battlefield } : {}),
      options: { ...(over.options ?? {}) },
    }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'druid', effect: { kind: 'stance', label: 'beast', form: 'form', beastForm: true, modifiers: [] } } as never);
    setup(r);
    r.d20(15).die(10, 7);
    const events = r.do({ type: 'Attack', actorId: 'druid', powerId: 'pw-claw', targetIds: ['orc'] });
    const atk = ev(events, 'AttackResolved');
    const dmg = evs(events, 'DamageApplied').filter(e => e.targetId === 'orc').reduce((n, e) => n + e.amount, 0);
    return { ca: atk.ca, dmg };
  }
  const cond = (condition: string, who = 'orc'): Setup => r => { r.do({ type: 'ApplyEffect', actorId: 'host', targetId: who, effect: { kind: 'condition', condition, duration: 'eont' } } as never); };

  it('no combat advantage: 5', () => {
    assert.deepEqual(gloveDie(() => {}), { ca: false, dmg: 5 });
  });

  for (const c of ['dazed', 'stunned', 'prone', 'restrained', 'helpless', 'surprised', 'blinded', 'grantingAdvantage']) {
    it(`a target that is ${c}: 5 + 7`, () => {
      assert.deepEqual(gloveDie(cond(c)), { ca: true, dmg: 12 });
    });
  }

  it('flanking with an ally: 5 + 7', () => {
    assert.deepEqual(gloveDie(() => {}, { ally: true }), { ca: true, dmg: 12 });
  });

  it('an invisible druid (the target cannot see it): 5 + 7', () => {
    assert.deepEqual(gloveDie(cond('invisible', 'druid')), { ca: true, dmg: 12 });
  });

  it('First Strike (the target has not acted): 5 + 7', () => {
    assert.deepEqual(gloveDie(() => {}, { druid: { features: ['firstStrike'] } }), { ca: true, dmg: 12 });
  });

  it('a combat advantage the player declares (the by-hand "I have CA" switch): 5 + 7', () => {
    const r = runner(encounter({ combatants: [
      pc('druid', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, level: 12, powers: [claw()], modifiers: gloves.property!.modifiers }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, maxHp: 500 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'druid', effect: { kind: 'stance', label: 'beast', form: 'form', beastForm: true, modifiers: [] } } as never);
    r.d20(15).die(10, 7);
    const events = r.do({ type: 'Attack', actorId: 'druid', powerId: 'pw-claw', targetIds: ['orc'], options: { ca: true } } as never);
    assert.equal(ev(events, 'AttackResolved').ca, true);
    assert.equal(evs(events, 'DamageApplied').filter(e => e.targetId === 'orc').reduce((n, e) => n + e.amount, 0), 12);
  });

  it('…and where the judgement says no (the druid is blinded: it cannot see a dazed target), the gloves add nothing', () => {
    const r = gloveDie(r0 => { cond('dazed')(r0); cond('blinded', 'druid')(r0); });
    assert.equal(r.ca, false);
    assert.equal(r.dmg, 5);
  });
});

// ── 5. Blood Is Life's ally surge ───────────────────────────────────────────────────────────────────────────────────
describe('O-TRAITS — Blood Is Life: an ally willingly loses a surge at a short rest; the vampire regains its bloodied value', () => {
  function rest(allies: Array<Parameters<typeof pc>[1] & { id: string }>, vampOver: Parameters<typeof pc>[1] = {}, seats = false): Runner {
    const r = runner(encounter({
      battlefield: arena(14, 14),
      combatants: [
        pc('vamp', { pos: { x: 2, y: 2, elev: 0 }, className: 'vampire', maxHp: 40, hp: 10, surges: 2, surgeValue: 10, features: ['bloodIsLife'],
          controller: seats ? 'player:u-v' : 'host', ...vampOver }),
        // 0.8.353 (O-GEAR2): "an ally ADJACENT to you" is read now — the givers stand beside the vampire.
        ...allies.map((a, i) => pc(a.id, { pos: [{ x: 3, y: 2, elev: 0 }, { x: 2, y: 3, elev: 0 }, { x: 3, y: 3, elev: 0 }][i], ...a })),
      ],
      options: { exploration: true, autoPlayerReactions: !seats },
    }));
    r.start();
    return r;
  }
  const windows = (r: Runner) => r.state.pendingDecisions.filter((d): d is Extract<Decision, { kind: 'chooseEffect' }> => d.kind === 'chooseEffect');
  const answerRests = (r: Runner) => {
    for (const d of r.state.pendingDecisions.filter(x => x.kind === 'restSurges')) r.do({ type: 'ChooseRestSurges', actorId: d.forId, decisionId: d.id, surges: 0 });
  };

  it('a brain-run ally gives: it loses one surge (no spend, its hit points unchanged), the vampire regains 20', () => {
    const r = rest([{ id: 'bot', controller: 'brain', surges: 5, maxHp: 30, hp: 25 }]);
    r.do({ type: 'ShortRest', actorId: 'host' });
    assert.equal(r.at('bot').surges, 4);
    assert.equal(r.at('bot').hp, 25);
    assert.equal(r.at('vamp').hp, 30);
    assert.equal(r.at('vamp').surges, 2, 'the vampire spends none of its own');
  });

  it('a player\'s ally is asked in a window to its own seat; yes: the gift lands', () => {
    const r = rest([{ id: 'ana', controller: 'player:u1', surges: 6 }], {}, true);
    r.do({ type: 'ShortRest', actorId: 'host' });
    answerRests(r);
    const w = windows(r);
    assert.equal(w.length, 1);
    assert.equal(w[0].forId, 'ana');
    assert.match(w[0].reason, /Blood Is Life: will ana willingly lose one healing surge \(6 left\) so vamp regains 20 hit points\?/);
    assert.equal(r.at('vamp').hp, 10, 'nothing before the answer');
    r.do({ type: 'ChooseEffect', actorId: 'ana', decisionId: w[0].id, option: '1' });
    assert.equal(r.at('ana').surges, 5);
    assert.equal(r.at('vamp').hp, 30);
    assert.equal(windows(r).length, 0);
  });

  it('no: the next ally with a surge is asked; no answer at all (the default) is no — a surge is never taken without a yes', () => {
    const r = rest([{ id: 'ana', controller: 'player:u1', surges: 6 }, { id: 'bo', controller: 'player:u2', surges: 3 }], {}, true);
    r.do({ type: 'ShortRest', actorId: 'host' });
    answerRests(r);
    const first = windows(r)[0];
    assert.equal(first.forId, 'ana');
    r.do({ type: 'ChooseEffect', actorId: 'ana', decisionId: first.id, option: '0' });
    assert.equal(r.at('ana').surges, 6);
    const second = windows(r)[0];
    assert.equal(second.forId, 'bo');
    r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: second.id, choice: 'default' } as never);
    assert.equal(r.at('bo').surges, 3);
    assert.equal(r.at('vamp').hp, 10);
    assert.equal(windows(r).length, 0);
  });

  it('nobody is asked when the vampire is at full hit points, or when no ally has a surge', () => {
    const full = rest([{ id: 'bot', controller: 'brain', surges: 5 }], { hp: 40 });
    full.do({ type: 'ShortRest', actorId: 'host' });
    assert.equal(full.at('bot').surges, 5);
    const dry = rest([{ id: 'bot', controller: 'brain', surges: 0 }]);
    dry.do({ type: 'ShortRest', actorId: 'host' });
    assert.equal(dry.at('vamp').hp, 10);
  });

  it('a run where the engine answers every window (the sim) takes nothing from a player\'s ally', () => {
    const r = rest([{ id: 'fighter', controller: 'host', surges: 4 }]);
    r.do({ type: 'ShortRest', actorId: 'host' });
    assert.equal(r.at('fighter').surges, 4);
    assert.equal(r.at('vamp').hp, 10);
  });
});

// ── 6. Serene Blade's Wisdom-for-AC ─────────────────────────────────────────────────────────────────────────────────
describe('O-TRAITS — Serene Blade: Wisdom in place of Dexterity or Intelligence for AC is the builder\'s number', () => {
  const SENTENCE = 'While you are not wearing heavy armor, you can use your Wisdom modifier in place of your Dexterity or Intelligence modifier to determine your AC.';
  it('with the builder rule behind it: automated, via the builder', () => {
    const c = compile('Serene Blade', SENTENCE, 'classFeature', 1, true);
    assert.equal(c.lines[0].verdict, 'automated');
    assert.equal(c.lines[0].via, 'builder');
    assert.match(c.lines[0].note ?? '', /AC uses your Wisdom modifier when it is higher \(you are not wearing heavy armor\)/);
  });
  it('without one: never claimed as automated (the residual "builder side" reading, as before)', () => {
    const c = compile('Serene Blade', SENTENCE, 'classFeature', 1, false);
    assert.notEqual(c.lines[0].verdict, 'automated');
  });
});
