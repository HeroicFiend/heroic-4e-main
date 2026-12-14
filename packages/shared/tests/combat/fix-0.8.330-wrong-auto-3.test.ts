/**
 * 0.8.330 (lane pn-wrong-auto-3) — automations the other 0.8.330 lanes found WRONG or silently partial outside their
 * scope. Wrong automation is worse than none: each block proves the printed shape now plays as printed, or that the half
 * the engine cannot do is said on the card. Card text as the local compendium mirror prints it; monster text as the
 * production API prints it.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.330-wrong-auto-3.test.ts
 */
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { compileItem, type ItemInput } from '../../src/combat/compileItemPower.js';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { parseTriggerText, OWN_ITEM_WEAPON } from '../../src/combat/triggerText.js';
import type { EncounterSetup, MonsterSetup, PcSetup, PowerDef, TriggerDef, WeaponInfo } from '../../src/combat/types.js';
import { compileMonster, monsterSetupFrom } from '../../src/combat/compileMonster.js';
import { parseCompendiumMonster } from '../../../client/src/utils/compendiumMonster.js';
import { arena, ev, evs, longsword, mba, monster, monsterAttack, pc, runner } from './harness.js';

const ABILITIES = { str: 18, con: 12, dex: 16, int: 10, wis: 12, cha: 10 };
const ITEM_CTX = { level: 10, abilities: ABILITIES, weaponDieExpr: '1d8', className: 'ranger' };
const item = (over: Partial<ItemInput> & { name: string; fields: Record<string, string> }): ItemInput => ({
  id: `it-${over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, enhancement: null, level: 10, hasBuilderRules: false, ...over,
});
/** A scene the replay can rebuild: the setup is kept beside the runner. */
function scene(combatants: Array<PcSetup | MonsterSetup>, seed = 330) {
  const setup: EncounterSetup = {
    seed, battlefield: arena(), combatants,
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return {
    setup, r,
    replay: () => {
      const rep = replayEvents(setup, r.log, r.state.rngLog);
      assert.deepEqual(rep.state, r.state);
      assert.equal(rep.rolls.used, rep.rolls.recorded);
    },
  };
}

// ── 1. "With this weapon" on an item trigger is the item's own weapon ─────────────────────────────────────────────────

// Challenge-Seeking Weapon +1 (Property, as the mirror prints it) and Flaming Weapon +2 (Power, daily).
const CHALLENGE = item({ name: 'Challenge-Seeking Weapon +1', enhancement: 1, level: 3, fields: { Property: 'You deal 1d6 extra damage when you hit enemies that are at maximum hit points with this weapon.' } });
const FLAMING = item({ name: 'Flaming Weapon +2', enhancement: 2, level: 6, fields: { Power: 'Power (At-Will • Fire): Free Action. All untyped damage dealt by this weapon changes to fire damage. Another free action returns the damage to normal.\rPower (Daily • Fire): Free Action. Use this power when you hit with the weapon. Deal 1d6 fire damage, and the target takes ongoing 5 fire damage (save ends).' } });
// Khazid'hea +5 (Power): the item calls itself by name.
const KHAZIDHEA = item({ name: "Khazid'hea +5", enhancement: 5, level: 25, fields: { Power: "Power (Daily): Free Action. Trigger: You hit an enemy with a melee weapon attack using Khazid'hea. Effect: The target takes ongoing 10 damage (save ends). If the triggering attack was made using an extra action gained by using an action point, the target takes a –5 penalty to saving throws against this ongoing damage." } });

describe('0.8.330 W1 — an item trigger\'s "with this weapon" names that item\'s weapon, not any weapon', () => {
  it('the grammar marks the phrase as the own item; the item compiler binds it to the item\'s name', () => {
    assert.deepEqual(parseTriggerText('When you hit enemies that are at maximum hit points with this weapon', 'you')?.filter?.weaponName, [OWN_ITEM_WEAPON]);
    const cs = compileItem(CHALLENGE, ITEM_CTX);
    assert.deepEqual(cs.property?.triggers[0]?.filter?.weaponName, ['Challenge-Seeking Weapon']);
    assert.equal(cs.property?.triggers[0]?.filter?.weaponOnly, true);
    const fl = compileItem(FLAMING, ITEM_CTX);
    const daily = fl.powers.find(p => p.def.trigger)?.def.trigger;
    assert.deepEqual(daily?.filter, { weaponOnly: true, weaponName: ['Flaming Weapon'] });
  });

  it('an item that names itself ("using Khazid\'hea") is its own weapon, not a power named so that no attack ever is', () => {
    const k = compileItem(KHAZIDHEA, ITEM_CTX);
    const t = k.powers.find(p => p.def.trigger)?.def.trigger;
    assert.deepEqual(t?.filter, { attackKind: ['melee'], weaponOnly: true, weaponName: ["Khazid'hea"] });
  });

  it('a card that is no item keeps the reading it had: any weapon attack (the marker is dropped)', () => {
    const r = compilePcPower({ id: 'pw-x', name: 'Test Reaction', level: 1, usage: 'Encounter', usageRaw: 'Encounter', actionType: 'Free Action', attackType: null, rangeLine: 'Personal', keywords: [], className: null,
      target: null, attackLine: null, hitLine: null, missLine: null, effectLine: 'You gain 5 temporary hit points.', triggerLine: 'You hit an enemy with this weapon.', computedAttackBonus: null, computedDamageExpression: null, targetDefense: null } as never,
    { level: 1, abilities: ABILITIES } as never);
    assert.equal(r.def.trigger?.filter?.weaponOnly, true);
    assert.equal(r.def.trigger?.filter?.weaponName, undefined);
    const f = compileFeature({ id: 'f', name: 'Test Feat', kind: 'feat', text: 'Whenever you hit an enemy with this weapon, you gain 2 temporary hit points.', hasBuilderRules: false, level: 1 } as never, { level: 1, abilities: ABILITIES } as never);
    assert.ok(f.triggers.every(t => !t.filter?.weaponName), JSON.stringify(f.triggers));
  });

  // A two-weapon ranger: a longsword enchanted as Challenge-Seeking Weapon +1 in the main hand, a plain longsword in the
  // off hand. The off-hand swing is not "this weapon": it deals no extra 1d6. Before, `weaponOnly` let it.
  function twoWeapon() {
    const t = compileItem(CHALLENGE, ITEM_CTX).property!.triggers as TriggerDef[];
    const main: WeaponInfo = { ...longsword, enchantmentName: 'Challenge-Seeking Weapon +1', enhancement: 1 };
    const off: WeaponInfo = { ...longsword, offHand: true };
    return scene([
      pc('hero', { initiativeBonus: 30, pos: { x: 3, y: 3, elev: 0 }, weapon: main, offHand: off, triggers: t, powers: [mba(30, '1d8', { id: 'pw-mba' })] }),
      monster('orc', { pos: { x: 4, y: 3, elev: 0 }, maxHp: 300, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
    ]);
  }
  const extra = (events: ReturnType<ReturnType<typeof twoWeapon>['r']['do']>) => evs(events, 'TriggerFired').filter(e => e.label === 'Challenge-Seeking Weapon +1');

  it('in play: the off-hand longsword\'s hit on a creature at full hit points deals no extra damage; replay', () => {
    const s = twoWeapon();
    s.r.d20(15);
    const ev = s.r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'], options: { weapon: 'offHand' } });
    assert.equal(evs(ev, 'AttackResolved')[0]?.outcome, 'hit');
    assert.equal(extra(ev).length, 0, 'the off-hand weapon is not the Challenge-Seeking Weapon');
    s.replay();
  });

  it('in play: the enchanted main-hand longsword\'s hit deals the extra 1d6; replay', () => {
    const s = twoWeapon();
    s.r.d20(15);
    const ev = s.r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] });
    assert.equal(evs(ev, 'AttackResolved')[0]?.outcome, 'hit');
    assert.equal(extra(ev).length, 1, 'the weapon the enchantment rides answers');
    s.replay();
  });

  it('in play: an item that is its own weapon (no enchantment, named by the sheet as the item) still answers', () => {
    const t = compileItem(CHALLENGE, ITEM_CTX).property!.triggers as TriggerDef[];
    const own: WeaponInfo = { ...longsword, name: 'Challenge-Seeking Weapon +1' };
    const s = scene([
      pc('hero', { initiativeBonus: 30, pos: { x: 3, y: 3, elev: 0 }, weapon: own, triggers: t, powers: [mba(30, '1d8', { id: 'pw-mba' })] }),
      monster('orc', { pos: { x: 4, y: 3, elev: 0 }, maxHp: 300, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
    ]);
    s.r.d20(15);
    const ev = s.r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] });
    assert.equal(extra(ev).length, 1);
    s.replay();
  });

  it('in play: Flaming Weapon\'s daily answers the flaming main hand only (the off hand\'s hit leaves it unspent)', () => {
    const fl = compileItem(FLAMING, ITEM_CTX).powers.find(p => p.def.trigger)!.def;
    const daily: PowerDef = { ...fl, id: 'pw-flaming' };
    const main: WeaponInfo = { ...longsword, enchantmentName: 'Flaming Weapon +2', enhancement: 2 };
    const off: WeaponInfo = { ...longsword, name: 'Short Sword', groups: ['light blade'], offHand: true };
    const s = scene([
      pc('hero', { initiativeBonus: 30, pos: { x: 3, y: 3, elev: 0 }, weapon: main, offHand: off, powers: [mba(30, '1d8', { id: 'pw-mba' }), daily] }),
      monster('orc', { pos: { x: 4, y: 3, elev: 0 }, maxHp: 300, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
    ]);
    s.r.d20(15);
    const offHit = s.r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'], options: { weapon: 'offHand' } });
    assert.equal(evs(offHit, 'TriggerFired').filter(e => /Flaming Weapon/.test(e.label)).length, 0);
    assert.equal(s.r.at('orc').conditions.filter(c => c.kind === 'ongoing').length, 0, 'no ongoing fire from the short sword');
    s.r.endTurn();
    s.r.untilTurn('hero');
    s.r.d20(15);
    const mainHit = s.r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] });
    assert.equal(evs(mainHit, 'TriggerFired').filter(e => /Flaming Weapon/.test(e.label)).length, 1, 'the flaming longsword\'s hit answers');
    s.replay();
  });
});

// ── 2 (compile half). A secondary attack's leading condition on the Hit line ──────────────────────────────────────────
// The seat now places a keyed line under the Hit where the book prints it (tests/unit/fix-0.8.330-wrong-auto-3.test.ts):
// Chaos Bolt's Wild Magic line is "If you rolled an even number for the primary attack roll, make a secondary attack."
// The compiler read that leading condition on the Effect line only, and dropped the stage prose from every line — on
// the Hit line the stage lost its gate and swung after every hit.

const CHAOS_BOLT_CTX = { level: 10, abilities: { str: 10, con: 14, dex: 14, int: 11, wis: 10, cha: 20 }, weaponDieExpr: '1d8' };
function chaosBolt(hitLine: string): PowerDef {
  return compilePcPower({
    id: 'pw-chaos-bolt', name: 'Chaos Bolt', usage: 'At-Will', actionType: 'Standard action', attackType: 'Ranged', rangeLine: 'Ranged 10',
    keywords: ['Arcane', 'Implement', 'Psychic'], className: 'Sorcerer', level: 1, target: 'One creature', attackLine: 'Charisma vs. Will', hitLine, missLine: null, effectLine: null,
    secondaryAttackLine: 'Charisma vs. Will', secondaryTargetLine: 'One creature within 5 squares of the target last hit by this power',
    secondaryHitLine: '1d6 psychic damage. If you rolled an even number for the secondary attack roll, repeat the secondary attack. You can attack a creature only once with a single use of this power.',
    computedAttackBonus: 12, computedDamageExpression: null, targetDefense: 'Will',
  } as never, CHAOS_BOLT_CTX as never).def;
}

describe('0.8.330 W2 — a leading secondary-attack condition is read on the Hit line', () => {
  const HIT = '1d10 + Charisma modifier psychic damage. If you rolled an even number for the primary attack roll, make a secondary attack.';

  it('Chaos Bolt with its Wild Magic line under the Hit: the stage follows a hit, on an even roll only', () => {
    const def = chaosBolt(HIT);
    assert.ok(def.secondary);
    assert.deepEqual(def.secondaryRequires, { kind: 'rollParity', parity: 'even' });
    assert.notEqual(def.secondaryAlways, true, 'the Hit line\'s stage is a hit\'s, not the use\'s');
  });

  function table(natural: number, defenseWill = 10) {
    const def = chaosBolt(HIT);
    return scene([
      pc('sorc', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
      monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 15, fort: 15, ref: 15, will: defenseWill } }),
      monster('ogre', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 15, fort: 15, ref: 15, will: 10 } }),
    ]);
  }
  it('in play: an even hit makes the secondary against the other enemy; an odd hit and an even miss make none; replay', () => {
    const even = table(18);
    even.r.d20(18, 15);
    const e = evs(even.r.do({ type: 'Attack', actorId: 'sorc', powerId: 'pw-chaos-bolt', targetIds: ['orc'] }), 'AttackDeclared');
    assert.deepEqual(e.map(x => x.targetIds[0]), ['orc', 'ogre']);
    even.replay();
    const odd = table(17);
    odd.r.d20(17, 15);
    assert.equal(evs(odd.r.do({ type: 'Attack', actorId: 'sorc', powerId: 'pw-chaos-bolt', targetIds: ['orc'] }), 'AttackDeclared').length, 1);
    odd.replay();
    const evenMiss = table(4, 40);
    evenMiss.r.d20(4, 15);
    const m = evenMiss.r.do({ type: 'Attack', actorId: 'sorc', powerId: 'pw-chaos-bolt', targetIds: ['orc'] });
    assert.equal(evs(m, 'AttackResolved')[0]?.outcome, 'miss');
    assert.equal(evs(m, 'AttackDeclared').length, 1, 'a miss makes no secondary, even roll or not');
    evenMiss.replay();
  });

  it('a condition the grammar cannot read is noted AND the stage is not swung on its own (Guarded Attack)', () => {
    const r = compilePcPower({
      id: 'pw-guarded', name: 'Guarded Attack', usage: 'Encounter', actionType: 'Standard action', attackType: 'Melee weapon', rangeLine: 'Melee weapon',
      keywords: ['Martial', 'Weapon'], className: 'Rogue', level: 1, target: 'One creature', attackLine: 'Dexterity vs. AC',
      hitLine: '2[W] + Dexterity modifier damage, and if the target makes a melee attack against you before the start of your next turn, you can make a secondary attack against it as an immediate interrupt.',
      missLine: null, effectLine: null, secondaryAttackLine: 'Strength vs. AC', secondaryHitLine: '1[W] + Strength modifier damage, and the target takes a –2 penalty to the triggering attack roll.',
      computedAttackBonus: 8, computedDamageExpression: null, targetDefense: 'AC',
    } as never, { level: 1, abilities: ABILITIES, weaponDieExpr: '1d8' } as never);
    assert.ok(r.notAutomated.some(n => /secondary attack: condition not understood \(the target makes a melee attack against you before the start of your next turn\)/.test(n)), r.notAutomated.join(' | '));
    assert.equal(r.def.secondaryRequires?.kind, 'manual');
    const s = scene([
      pc('rogue', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [{ ...r.def, id: 'pw-guarded' }] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 5, fort: 15, ref: 15, will: 15 } }),
    ]);
    s.r.d20(15);
    const ev = s.r.do({ type: 'UsePower', actorId: 'rogue', powerId: 'pw-guarded', targetIds: ['orc'] });
    assert.equal(evs(ev, 'AttackResolved')[0]?.outcome, 'hit');
    assert.equal(evs(ev, 'AttackDeclared').length, 1, 'no secondary swing at once: it waits for the orc\'s melee attack, which the engine does not read');
    s.replay();
  });
});

// ── 3. "… you OR AN ALLY": both halves, or the half that cannot be done is said ───────────────────────────────────────

/** A hero power as the mirror's fields print it, compiled the way the seat compiles it. */
function card(name: string, level: number, className: string, f: Record<string, string>): { def: PowerDef; notes: string[] } {
  const pick = (k: string): string | null => (typeof f[k] === 'string' && f[k].trim() ? f[k] : null);
  const attackLine = pick('Attack');
  const r = compilePcPower({
    id: `pw-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name, level, usage: f['Power Usage'], usageRaw: f['Power Usage'], actionType: f['Action Type'],
    attackType: f['Attack Type'], rangeLine: f['Attack Type'], keywords: String(f.Keywords ?? '').split(',').map(s => s.trim()).filter(Boolean), className,
    target: pick('Target'), attackLine, hitLine: pick('Hit'), missLine: pick('Miss'), effectLine: pick('Effect'), triggerLine: pick('Trigger'), specialLine: null,
    requirementLine: pick('Requirement'), computedAttackBonus: attackLine ? 30 : null, computedDamageExpression: null,
    targetDefense: attackLine ? /vs\.?\s+(AC|Fortitude|Reflex|Will)/i.exec(attackLine)?.[1] ?? null : null, type: f['Power Type'],
  } as never, { level, abilities: { str: 18, con: 14, dex: 16, int: 10, wis: 16, cha: 14 }, weaponDieExpr: '1d8' } as never);
  return { def: r.def, notes: r.notAutomated };
}
// The cards as the mirror prints them (entries.fields).
const IMMEDIATE_VENGEANCE = { Hit: '1d10 damage, and the target is weakened until the end of your next turn.', Attack: 'Strength + 3 vs. Fortitude', Target: 'The triggering enemy', Trigger: 'An enemy adjacent to you hits you or an ally with a melee attack', Keywords: 'Martial', 'Power Type': 'Attack', 'Action Type': 'Immediate Interrupt', 'Attack Type': 'Melee 1', 'Power Usage': 'Encounter' };
const DISRUPTIVE_STRIKE = { Hit: '1[W] + Strength modifier damage (melee) or 1[W] + Dexterity modifier damage (ranged). The target takes a penalty to its attack roll for the triggering attack equal to 3 + your Wisdom modifier.', Attack: 'Strength vs. AC (melee) or Dexterity vs. AC (ranged)', Target: 'The attacking creature', Trigger: 'You or an ally is attacked by a creature', Keywords: 'Martial, Weapon', 'Power Type': 'Attack', 'Action Type': 'Immediate Interrupt', 'Attack Type': 'Melee weapon', 'Power Usage': 'Encounter' };
const PARRY_AND_RIPOSTE = { Hit: '1[W] + Strength modifier damage, and the target grants combat advantage to you and your allies until the end of your next turn.', Attack: 'Strength vs. AC', Target: 'The triggering enemy', Trigger: 'An enemy misses you or an ally with a melee attack', Keywords: 'Martial, Weapon', 'Power Type': 'Attack', 'Action Type': 'Immediate Reaction', 'Attack Type': 'Melee weapon', 'Power Usage': 'Encounter' };
const SHIELDING_WORD = { Effect: 'The target gains a +4 power bonus to AC until the end of your next turn.', Target: 'The triggering ally', Trigger: 'An ally in 5 squares of you is hit by an attack', Keywords: 'Divine', 'Power Type': 'Utility', 'Action Type': 'Immediate Interrupt', 'Attack Type': 'Ranged 5', 'Power Usage': 'Encounter' };
const DANCING_SHADOWS = { Effect: 'The target gains partial concealment until the end of his or her next turn.', Target: 'The character who was hit', Trigger: 'You or an ally within 10 squares of you is hit by a melee or a ranged attack.', Keywords: 'Arcane', 'Power Type': 'Utility', 'Action Type': 'Immediate Interrupt', 'Attack Type': 'Ranged 10', 'Power Usage': 'Encounter' };

/** The hero, an ally beside the orc, and the orc beside both — the orc acts first. */
function guarded(power: PowerDef, orcBonus = 30) {
  return scene([
    monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 300, defenses: { ac: 10, fort: 10, ref: 10, will: 10 }, powers: [mba(orcBonus, '1d4', { id: 'pw-slam', name: 'Slam' })] }),
    pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, shield: 'light', powers: [{ ...power, id: 'pw-card' }, mba(8, '1d8', { id: 'pw-mba' })] }),
    pc('ally', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 60, powers: [mba(8, '1d8', { id: 'pw-ally' })] }),
  ]);
}
const fired = (events: ReturnType<ReturnType<typeof guarded>['r']['do']>, label: string) => evs(events, 'TriggerFired').filter(e => e.label === label);

describe('0.8.330 W3 — "you or an ally": the ally\'s half answers too (TriggerDef.also)', () => {
  it('Immediate Vengeance compiles both heads: the user hit, and an ally hit by an adjacent enemy\'s melee attack', () => {
    const { def } = card('Immediate Vengeance', 3, 'Fighter', IMMEDIATE_VENGEANCE);
    assert.equal(def.trigger?.when, 'hit');
    assert.equal(def.trigger?.who, 'enemy');
    assert.deepEqual(def.trigger?.also, [{ when: 'allyHit', who: 'ally', filter: { adjacent: true, attackKind: ['melee'], byEnemy: true } }]);
  });

  it('in play: the orc hits the ALLY — the fighter\'s Immediate Vengeance answers it (it never did); replay', () => {
    const s = guarded(card('Immediate Vengeance', 3, 'Fighter', IMMEDIATE_VENGEANCE).def);
    assert.equal(s.r.turn(), 'orc');
    s.r.d20(15, 15);
    const ev = s.r.do({ type: 'UsePower', actorId: 'orc', powerId: 'pw-slam', targetIds: ['ally'] });
    assert.equal(fired(ev, 'Immediate Vengeance').length, 1, 'the interrupt answered the attack on the ally');
    assert.ok(evs(ev, 'AttackDeclared').some(e => e.attackerId === 'hero' && e.targetIds.includes('orc')), 'and swung at the orc');
    s.replay();
  });

  it('Disruptive Strike ("You or an ally is attacked by a creature"): the USER\'s half answers now — it had been the ally\'s alone; replay', () => {
    const { def } = card('Disruptive Strike', 3, 'Ranger', DISRUPTIVE_STRIKE);
    assert.equal(def.trigger?.when, 'attacked');
    assert.deepEqual(def.trigger?.also?.map(h => h.when), ['allyAttacked']);
    const s = guarded(def);
    s.r.d20(15, 15);
    const ev = s.r.do({ type: 'UsePower', actorId: 'orc', powerId: 'pw-slam', targetIds: ['hero'] });
    assert.equal(fired(ev, 'Disruptive Strike').length, 1, 'the orc\'s attack on the ranger is answered');
    s.replay();
  });

  it('Parry and Riposte: the orc MISSES the ally — the reaction answers it; replay', () => {
    const { def } = card('Parry and Riposte', 3, 'Fighter', PARRY_AND_RIPOSTE);
    assert.deepEqual(def.trigger?.also?.map(h => h.when), ['allyMissed']);
    const s = guarded(def, 1);
    s.r.d20(2, 15);
    const ev = s.r.do({ type: 'UsePower', actorId: 'orc', powerId: 'pw-slam', targetIds: ['ally'] });
    assert.equal(evs(ev, 'AttackResolved')[0]?.outcome, 'miss');
    assert.equal(fired(ev, 'Parry and Riposte').length, 1, 'the miss on the ally is answered');
    s.replay();
  });

  it('a card answers once per use, whichever head — the orc\'s next attack, on the fighter himself, finds it spent', () => {
    const s = guarded(card('Immediate Vengeance', 3, 'Fighter', IMMEDIATE_VENGEANCE).def);
    s.r.d20(15, 15);
    s.r.do({ type: 'UsePower', actorId: 'orc', powerId: 'pw-slam', targetIds: ['ally'] });
    s.r.endTurn();
    s.r.untilTurn('orc');
    s.r.d20(15);
    const second = s.r.do({ type: 'UsePower', actorId: 'orc', powerId: 'pw-slam', targetIds: ['hero'] });
    assert.equal(fired(second, 'Immediate Vengeance').length, 0, 'one encounter use between both heads');
    s.replay();
  });
});

describe('0.8.330 W3 — a card aimed at the creature the attack struck answers that creature (bodyTarget "struck")', () => {
  it('Shielding Word ("Target: The triggering ally"): the +4 AC lands on the ally hit, not on the orc that hit it; replay', () => {
    const { def } = card('Shielding Word', 10, 'Cleric', SHIELDING_WORD);
    assert.equal(def.trigger?.bodyTarget, 'struck');
    const s = guarded(def);
    s.r.d20(15);
    s.r.do({ type: 'UsePower', actorId: 'orc', powerId: 'pw-slam', targetIds: ['ally'] });
    const acOn = (id: string) => s.r.at(id).conditions.filter(c => c.kind === 'defenseBonus' && (c.data as { value?: number } | undefined)?.value === 4).length;
    assert.equal(acOn('ally'), 1, 'the ally hit has the +4');
    assert.equal(acOn('orc'), 0, 'the orc has nothing');
    s.replay();
  });

  it('Dancing Shadows ("You or an ally … is hit"; "Target: The character who was hit"): both halves, each concealing the one hit', () => {
    const { def } = card('Dancing Shadows', 6, 'Wizard', DANCING_SHADOWS);
    assert.equal(def.trigger?.when, 'hit');
    assert.deepEqual(def.trigger?.filter, { attackKind: ['melee', 'ranged'] });
    assert.deepEqual(def.trigger?.also, [{ when: 'allyHit', who: 'ally', filter: { attackKind: ['melee', 'ranged'], range: 10, rangeTo: 'ally' } }]);
    assert.equal(def.trigger?.bodyTarget, 'struck');
    const s = guarded(def);
    s.r.d20(15);
    s.r.do({ type: 'UsePower', actorId: 'orc', powerId: 'pw-slam', targetIds: ['hero'] });
    assert.ok(s.r.at('hero').conditions.some(c => c.kind === 'concealed'), 'the wizard hit is concealed');
    assert.ok(!s.r.at('orc').conditions.some(c => c.kind === 'concealed'), 'not the orc');
    s.replay();
  });
});

describe('0.8.330 W3 — the half that cannot be answered is said; a head that contradicts its card is reported', () => {
  it('a critical hit on an ally has no event: Armor of Bahamut answers the user\'s and says the ally\'s', () => {
    const { def, notes } = card('Armor of Bahamut', 16, 'Paladin', { Effect: 'Turn the critical hit into a normal hit.', Trigger: 'An enemy scores a critical hit on you or an ally within 5 squares of you.', Keywords: 'Divine', 'Power Type': 'Utility', 'Action Type': 'Immediate Interrupt', 'Attack Type': 'Ranged 5', 'Power Usage': 'Daily' });
    assert.equal(def.trigger?.when, 'crit');
    assert.equal(def.trigger?.also, undefined);
    assert.ok(notes.some(n => /^the ally's half of the trigger is not automated \(an enemy scores a critical hit on an ally within 5 squares of you\)/.test(n)), notes.join(' | '));
  });

  it('Shield Riposte: an ally\'s hit is answered; an ally\'s MISS is said (the attacker\'s adjacency is not checked on it)', () => {
    const { def, notes } = card('Shield Riposte', 9, 'Fighter', { Hit: '1d10 + Strength modifier damage, and you push the target 1 square. You then shift 2 squares to a square adjacent to the target.', Attack: 'Strength vs. AC', Target: 'The triggering enemy', Trigger: 'An enemy adjacent to you hits or misses you or an ally with a melee attack', Keywords: 'Martial', 'Power Type': 'Attack', 'Action Type': 'Immediate Reaction', 'Attack Type': 'Melee 1', 'Power Usage': 'Encounter' });
    assert.deepEqual(def.trigger?.also?.map(h => h.when), ['allyHit']);
    assert.ok(notes.some(n => /a miss on an ally is not answered/.test(n)), notes.join(' | '));
  });

  it('"An adjacent ally is hit" is the ally\'s event (Martyr\'s Blessing; it had read as the paladin hit)', () => {
    const { def } = card("Martyr's Blessing", 2, 'Paladin', { Effect: 'You are hit by the attack instead.', Trigger: 'An adjacent ally is hit by a melee or a ranged attack', Keywords: 'Divine', 'Power Type': 'Utility', 'Action Type': 'Immediate Interrupt', 'Attack Type': 'Close burst 1', 'Power Usage': 'Daily' });
    assert.equal(def.trigger?.when, 'allyHit');
    assert.deepEqual(def.trigger?.filter, { attackKind: ['melee', 'ranged'], range: 1, rangeTo: 'ally' });
  });

  it('a card whose target is the triggering ally but whose head reads as the user attacked is not answered (Urge to Victory)', () => {
    const { def, notes } = card('Urge to Victory', 22, 'Warlord', { Effect: 'The target can either make a basic attack or charge an enemy as a free action, even if the target is dominated or stunned. If the attack hits, it deals 1d10 extra damage.', Target: 'The triggering ally', Trigger: 'An ally within 10 squares of you ends his or her turn without having made an attack.', Keywords: 'Martial', 'Power Type': 'Utility', 'Action Type': 'Immediate Reaction', 'Attack Type': 'Ranged 10', 'Power Usage': 'Daily' });
    assert.equal(def.trigger, undefined, 'it had answered every attack on the warlord, giving the attacker 1d10 extra damage');
    // Merged with the grammar review's fix: an ally-led head is refused by the `attacks` catch-all before this lane's
    // contradiction note is reached, so the head is reported as not understood — the same loud outcome, other words.
    assert.ok(notes.some(n => /^trigger not understood: An ally within 10 squares of you ends his or her turn without having made an attack/.test(n)), notes.join(' | '));
  });
});

// ── 4. Cloak of Doom: a lasting state on any enemy within 3 is the harbinger's aura ───────────────────────────────────

const CLOAK_OF_DOOM = { Effect: 'Until the end of the encounter, any enemy within 3 squares of you grants combat advantage to your allies, cannot teleport, and takes 5 damage whenever it misses with an attack.', 'Power Type': 'Utility', 'Action Type': 'Minor Action', 'Attack Type': 'Personal', 'Power Usage': 'Daily' };

describe('0.8.330 W4 — Cloak of Doom', () => {
  it('compiles to an aura 3 on the user: enemies inside grant combat advantage and cannot teleport; the miss damage is said', () => {
    const { def, notes } = card('Cloak of Doom', 26, 'Harbinger of Doom', CLOAK_OF_DOOM);
    assert.deepEqual(def.effect, [{ kind: 'aura', radius: 3, effects: { filter: 'enemy', whileInside: [
      { kind: 'grantCA', duration: 'encounter', to: 'ownerSide', who: 'target' },
      { kind: 'condition', condition: 'cannotTeleport', duration: 'encounter', who: 'target' },
    ] }, duration: 'encounter', label: 'Cloak of Doom', who: 'self' }]);
    assert.deepEqual(notes, ['any enemy within 3 squares of you takes 5 damage whenever it misses with an attack']);
  });

  it('in play: the orc within 3 grants combat advantage and cannot teleport, the one 6 away neither, the harbinger nothing; the far orc walks in and is caught; replay', () => {
    const { def } = card('Cloak of Doom', 26, 'Harbinger of Doom', CLOAK_OF_DOOM);
    const s = scene([
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, powers: [{ ...def, id: 'pw-cloak' }, mba(10, '1d8', { id: 'pw-mba' })] }),
      pc('ally', { pos: { x: 6, y: 4, elev: 0 }, initiativeBonus: 20, powers: [mba(10, '1d8', { id: 'pw-ally' })] }),
      monster('near', { pos: { x: 5, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200, powers: [] }),
      monster('far', { pos: { x: 9, y: 3, elev: 0 }, initiativeBonus: 10, maxHp: 200, powers: [] }),
    ]);
    s.r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-cloak' });
    const has = (id: string, kind: string) => s.r.at(id).conditions.some(c => c.kind === kind);
    assert.ok(has('near', 'grantingAdvantage') && has('near', 'cannotTeleport'), 'the orc within 3');
    assert.ok(!has('far', 'grantingAdvantage') && !has('far', 'cannotTeleport'), 'not the orc 6 squares away');
    assert.ok(!has('hero', 'cannotTeleport'), 'the harbinger can still teleport (it had landed on the user)');
    s.r.endTurn();
    assert.equal(s.r.turn(), 'ally');
    s.r.d20(10);
    const swing = s.r.do({ type: 'UsePower', actorId: 'ally', powerId: 'pw-ally', targetIds: ['near'] });
    const roll = evs(swing, 'RollMade').find(e => e.kind === 'd20' && e.combatantId === 'ally');
    assert.ok(roll?.breakdown.some(t => /^combat advantage/.test(t.label)), `the ally has combat advantage: ${JSON.stringify(roll?.breakdown)}`);
    s.r.endTurn();
    assert.equal(s.r.turn(), 'far');
    s.r.do({ type: 'Move', actorId: 'far', path: [{ x: 8, y: 3 }, { x: 7, y: 3 }, { x: 6, y: 3 }], mode: 'walk' });
    assert.ok(has('far', 'grantingAdvantage') && has('far', 'cannotTeleport'), 'an orc that walks within 3 is caught by the aura');
    s.replay();
  });
});

// ── 5 / 10. Monster stat blocks (production compendium, fixtures/fix-0.8.330-wrong-auto-3.json) ─────────────────────

const FX = JSON.parse(fs.readFileSync(new URL('./fixtures/fix-0.8.330-wrong-auto-3.json', import.meta.url), 'utf8'));
type FxKey = 'elturgardPaladin' | 'bromMartikova' | 'devlin' | 'scarecrowGuardian' | 'fool' | 'soraKatra' | 'tenebrousInfiltrator'
  | 'bonePicker' | 'bladebearerStrangler' | 'durudHealer' | 'youngIronDragon' | 'mualTar' | 'chevesh';
const statBlock = (k: FxKey) => parseCompendiumMonster(FX[k].source)!;
const compiled = (k: FxKey) => compileMonster(statBlock(k));
const powerOf = (k: FxKey, name: string): PowerDef => {
  const p = compiled(k).powers.find(x => x.name === name);
  assert.ok(p, `${k}: no power ${name}`);
  return p;
};
function foe(k: FxKey, id: string, pos: { x: number; y: number }, over: Partial<MonsterSetup> = {}): MonsterSetup {
  return { ...monsterSetupFrom(statBlock(k), { id, pos: { ...pos, elev: 0 } }), initiativeBonus: -10, ...over } as MonsterSetup;
}

describe('0.8.330 W5 — the monsters\' Defender Aura and Devlin\'s crit range keep the scope they print', () => {
  it('Elturgard Paladin and Brom Martikova: the −2 is waived for an attack that includes the paladin, and marked enemies are exempt', () => {
    for (const k of ['elturgardPaladin', 'bromMartikova'] as const) {
      const aura = compiled(k).passives.auras.find(a => a.label === 'Defender Aura');
      assert.ok(aura, k);
      assert.equal(aura.radius, 1);
      assert.equal(aura.effects.attackPenalty, -2);
      assert.equal(aura.effects.unlessTargets, 'auraOwner', `${k}: the attack that includes the paladin takes no penalty`);
      assert.equal(aura.effects.exemptIfMarked, true, `${k}: "unmarked enemies" / "marked enemies are not subject to this aura"`);
    }
  });

  it('in play: the fighter beside the Elturgard Paladin swings at the paladin with no penalty and at the orc with −2; replay', () => {
    const s = scene([
      pc('hero', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, powers: [mba(10, '1d8', { id: 'pw-mba' })] }),
      foe('elturgardPaladin', 'paladin', { x: 5, y: 4 }, { maxHp: 300 }),
      monster('orc', { pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: -20, maxHp: 300, powers: [] }),
    ]);
    const penalty = (events: Parameters<typeof evs>[0]) => evs(events, 'RollMade').find(e => e.kind === 'd20' && e.combatantId === 'hero')
      ?.breakdown.find(t => t.label === 'zone/aura penalty')?.value;
    s.r.d20(10);
    assert.equal(penalty(s.r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mba', targetIds: ['paladin'] })), undefined, 'against the paladin');
    s.r.endTurn();
    while (s.r.turn() !== 'hero') s.r.endTurn();
    s.r.d20(10);
    assert.equal(penalty(s.r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] })), -2, 'against the orc');
    s.replay();
  });

  it('Devlin\'s Bloodthirsty Tactics: 19–20 only against a bloodied enemy with a melee or ranged attack', () => {
    const aura = compiled('devlin').passives.auras.find(a => a.label === 'Bloodthirsty Tactics');
    assert.ok(aura);
    const crit = aura.effects.whileInside?.find(e => e.kind === 'modifier');
    assert.deepEqual(crit && crit.kind === 'modifier' ? crit.modifier : null, {
      source: 'power', applies: 'critRange', type: 'untyped', value: 19,
      predicate: { kind: 'and', all: [{ kind: 'target.isBloodied' }, { kind: 'attackType', any: ['melee', 'ranged'] }] },
    });
    assert.ok(!compiled('devlin').coverage.misses.some(m => m.power === 'Bloodthirsty Tactics'), 'nothing left over');
  });

  it('in play: an ally in Devlin\'s aura crits a bloodied fighter on a 19 and only hits a fighter at full hit points on one; replay', () => {
    for (const [hp, outcome] of [[10, 'crit'], [31, 'hit']] as const) {
      const s = scene([
        monster('brute', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 40, maxHp: 200, powers: [monsterAttack('Slam', 30, 'ac', '1d8+3', { id: 'slam', basic: 'melee' } as never)] }),
        foe('devlin', 'devlin', { x: 6, y: 3 }, { maxHp: 300 }),
        pc('hero', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 0, hp, powers: [mba(10, '1d8', { id: 'pw-mba' })] }),
      ]);
      assert.equal(s.r.turn(), 'brute');
      s.r.d20(19);
      const swing = s.r.do({ type: 'UsePower', actorId: 'brute', powerId: 'slam', targetIds: ['hero'] });
      assert.equal(ev(swing, 'AttackResolved').outcome, outcome, `fighter at ${hp} hit points`);
      s.replay();
    }
  });
});

describe('0.8.330 W10 — monster triggers on damage and on others\' events, as printed', () => {
  it('"An attack damages Fool while he is bloodied" / "An attack damages the guardian": damage from an attack, the bloodied state kept', () => {
    assert.deepEqual(powerOf('fool', 'Last One Standing').trigger && { when: powerOf('fool', 'Last One Standing').trigger!.when, filter: powerOf('fool', 'Last One Standing').trigger!.filter },
      { when: 'takesDamage', filter: { fromAttack: true, whileBloodied: true } });
    const scare = powerOf('scarecrowGuardian', 'Malleable Straw').trigger!;
    assert.equal(scare.when, 'takesDamage');
    assert.deepEqual(scare.filter, { fromAttack: true });
    assert.deepEqual(scare.then.effects, [{ kind: 'reduceDamage', half: true }]);
  });

  it('in play: Fool is not answered on a miss (it had been — the generic "attacked" spent the interrupt at the declaration); a hit while bloodied is; replay', () => {
    const hp = Math.floor(statBlock('fool').hp / 2);
    const s = scene([
      pc('hero', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, powers: [mba(10, '1d8+20', { id: 'pw-mba' })] }),
      foe('fool', 'fool', { x: 5, y: 4 }, { hp }),
    ]);
    assert.ok(s.r.at('fool').hp <= statBlock('fool').hp / 2, 'Fool starts bloodied');
    const answered = (events: Parameters<typeof evs>[0]) => evs(events, 'TriggerFired').filter(e => e.label === 'Last One Standing').length;
    s.r.d20(1);
    assert.equal(answered(s.r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mba', targetIds: ['fool'] })), 0, 'not on a miss');
    s.r.endTurn();
    while (s.r.turn() !== 'hero') s.r.endTurn();
    s.r.d20(19);
    const hit = s.r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mba', targetIds: ['fool'] });
    assert.equal(answered(hit), 1, 'a damaging hit while bloodied is answered');
    s.replay();
  });

  it('another creature\'s attack roll is not the monster\'s own: Sora Katra says so; an enemy\'s roll AGAINST the monster is it attacked (Mual-Tar)', () => {
    assert.equal(powerOf('soraKatra', 'Broken Curse').trigger, undefined);
    assert.match((powerOf('soraKatra', 'Broken Curse').notAutomated ?? []).join(' | '), /trigger not understood: when a creature within 10 squares of sora katra/);
    const tail = powerOf('mualTar', 'Lightning Tail').trigger!;
    assert.deepEqual({ when: tail.when, who: tail.who, filter: tail.filter }, { when: 'attacked', who: 'enemy', filter: { range: 4 } });
  });

  it('a power filed under another action that prints a trigger is answered as one (Bloodied Breath, Body of Flame); the half it cannot read is said (Shadow Flight)', () => {
    const breath = powerOf('youngIronDragon', 'Bloodied').trigger!;
    assert.deepEqual({ when: breath.when, then: breath.then, cost: breath.actionCost }, { when: 'firstBloodied', then: { effects: [{ kind: 'rechargeOther', powerName: 'Breath Weapon', use: true }] }, cost: 'free' });
    const flame = powerOf('chevesh', 'Body of Flame').trigger!;
    assert.deepEqual({ when: flame.when, who: flame.who, filter: flame.filter }, { when: 'hit', who: 'enemy', filter: { attackKind: ['melee'] } });
    const flight = powerOf('tenebrousInfiltrator', 'Shadow Flight');
    assert.equal(flight.action, 'immediateInterrupt');
    assert.deepEqual({ when: flight.trigger?.when, filter: flight.trigger?.filter }, { when: 'takesDamage', filter: { damageType: ['radiant'] } });
    assert.match((flight.notAutomated ?? []).join(' | '), /only part of the trigger is answered; not read: A source of bright light comes within 5 squares/);
  });

  it('misreads the new answers would have made worse are fixed or said: the strangler\'s grabbed creature, the bone picker\'s struck creature, the durud healer\'s choice', () => {
    const alacrity = powerOf('bladebearerStrangler', "Strangler's Alacrity");
    assert.equal(alacrity.trigger, undefined, 'it had fired when the strangler itself dropped');
    assert.match((alacrity.notAutomated ?? []).join(' | '), /trigger not understood: when a creature the bladebearer strangler has grabbed drops/);
    const once = powerOf('bonePicker', 'Once Over').trigger!;
    assert.deepEqual(once.then.effects?.[0], { kind: 'grantCA', duration: 'eont', who: 'target' }, 'the creature the bone picker hit grants it, not the bone picker');
    const durud = powerOf('durudHealer', 'Implacable Determination');
    assert.deepEqual(durud.trigger?.then.effects, [], 'not a basic attack AND a shift AND a move');
    assert.deepEqual(durud.notAutomated, ['The durud healer can make a basic attack, shift 1 square, or move its speed']);
    const printed = statBlock('bladebearerStrangler').powers.find(p => p.name === 'Body Shield');
    assert.ok(printed);
  });

  it('PC cards: "the enemy you hit" is the target (Lesser Flash of Distraction had dazed the bard), and "a creature within 5 squares drops" is not the user\'s own drop', () => {
    // As the mirror prints them.
    const flash = card('Lesser Flash of Distraction', 1, 'Bard', { Effect: 'The enemy you hit is dazed until the end of your next turn.', Trigger: 'You hit an enemy with a basic attack using a weapon.',
      Keywords: 'Arcane', 'Power Type': 'Attack', 'Action Type': 'No Action', 'Attack Type': 'Special', 'Power Usage': 'Encounter' });
    assert.equal(flash.def.trigger?.then.effects?.[0]?.who, 'target', JSON.stringify(flash.def.trigger?.then.effects));
    const reaping = card('Dark Reaping', 1, 'Revenant', { Effect: 'One creature of your choice that you hit with an attack before the end of your next turn takes extra necrotic damage equal to 1d8 + your Constitution modifier or your Charisma modifier.',
      Trigger: 'A creature within 5 squares of you is reduced to 0 hit points', Keywords: 'Necrotic', 'Power Type': 'Utility', 'Action Type': 'Free Action', 'Power Usage': 'Encounter' });
    // 0.8.331 (lane druid-grammar-1003, owed item 4 — contract moved by design): the head now reads as ANOTHER creature's
    // drop (`creatureDrops`, who 'any' — the engine never answers it with the owner's own drop), not refused; the unread
    // Effect line is still said.
    assert.deepEqual({ when: reaping.def.trigger?.when, who: reaping.def.trigger?.who, filter: reaping.def.trigger?.filter }, { when: 'creatureDrops', who: 'any', filter: { range: 5 } }, 'it had answered the revenant\'s own drop');
    assert.match(reaping.notes.join(' | '), /One creature of your choice that you hit/);
  });
});

// ── 7. A situational skill bonus offered a switch no skill roll asks ─────────────────────────────────────────────────

describe('0.8.330 W7 — a skill bonus behind a scope the grammar did not read is said, not given a switch that does nothing', () => {
  it('Camouflage ("When you have any cover or concealment outdoors, +5 to Stealth checks"): a noted line, no inert modifier', () => {
    const f = compileFeature({ id: 'ID_FMP_FEAT_764', name: 'Camouflage', kind: 'feat', text: 'When you have any cover or concealment outdoors, you gain a +5 feat bonus to Stealth checks.', hasBuilderRules: false, level: 1 } as never,
      { level: 1, abilities: ABILITIES } as never);
    assert.deepEqual(f.modifiers, []);
    assert.equal(f.lines.length, 1);
    assert.equal(f.lines[0].verdict, 'noted', 'it was "manual" — "control: …", a switch the seat never offers on a skill roll');
    assert.equal(f.lines[0].note, 'the Stealth bonus (you have any cover or concealment outdoors) is not added to the delve\'s skill rolls, which add only unconditional bonuses — add it by hand');
  });

  it('Necklace of Keys +5 ("+5 to Thievery checks to open locks"): the same, on an item property', () => {
    const k = compileItem(item({ name: 'Necklace of Keys +5', enhancement: 5, level: 23, fields: { Property: 'You gain an item bonus to Thievery checks to open locks equal to the necklace\'s enhancement bonus.' } }), ITEM_CTX);
    assert.deepEqual(k.property?.modifiers ?? [], []);
    assert.ok(k.property?.lines.every(l => l.verdict !== 'manual'), JSON.stringify(k.property?.lines));
    assert.ok(k.property?.lines.some(l => /^the Thievery bonus \(to open locks\) is not added/.test(l.note ?? '')), JSON.stringify(k.property?.lines));
  });

  it('a skill bonus with no scope still applies (Stealth +2 always)', () => {
    const f = compileFeature({ id: 'f-x', name: 'Test Stealth', kind: 'feat', text: 'You gain a +2 feat bonus to Stealth checks.', hasBuilderRules: false, level: 1 } as never, { level: 1, abilities: ABILITIES } as never);
    assert.deepEqual(f.modifiers.map(m => [m.applies, m.skill, m.value, m.predicate.kind]), [['skill', 'Stealth', 2, 'always']]);
  });
});

// ── 8. "+2 to attack rolls and +5 to damage rolls AGAINST THE TARGET" scopes both ───────────────────────────────────

const RIGHTEOUS_DISRUPTION = { Effect: 'Your allies gain a +2 power bonus to attack rolls and a +5 power bonus to damage rolls against the target. In addition, the target takes a -2 penalty to attack rolls. These effects last until the end of the encounter.',
  Target: 'One creature', Keywords: 'Shadow', 'Power Type': 'Attack', 'Action Type': 'Standard Action', 'Attack Type': 'Ranged 10', 'Power Usage': 'Daily' };
const VILLAINS_MENACE = { Hit: '2[W] + Strength modifier damage, and you gain a +2 power bonus to attack rolls and a +4 power bonus to damage rolls against the target until the end of the encounter.',
  Miss: 'You gain a +1 power bonus to attack rolls and a +2 power bonus to damage rolls against the target until the end of the encounter.', Attack: 'Strength vs. AC', Target: 'One creature',
  Keywords: 'Martial, Weapon', 'Power Type': 'Attack', 'Action Type': 'Standard Action', 'Attack Type': 'Melee weapon', 'Power Usage': 'Daily' };

describe('0.8.330 W8 — a coordinated attack-and-damage bonus "against the target" is against the target, for every ally it names', () => {
  it('Righteous Disruption: each ally +2 attack and +5 damage against the target (it was +2 against everything, and +5 for one ally)', () => {
    const { def, notes } = card('Righteous Disruption', 20, 'Dark Watcher', RIGHTEOUS_DISRUPTION);
    const mods = def.effect.filter(e => e.kind === 'modifier').map(e => e.kind === 'modifier' ? [e.modifier.applies, e.modifier.value, e.modifier.against, e.who, e.duration] : null);
    assert.deepEqual(mods, [['attack', 2, { from: 'target' }, 'eachAlly', 'encounter'], ['damage', 5, { from: 'target' }, 'eachAlly', 'encounter']]);
    assert.ok(!def.effect.some(e => e.kind === 'attackBonus'), 'no unscoped attack bonus');
    assert.deepEqual(notes, []);
  });

  it('Villain\'s Menace: the fighter\'s own +2/+4 (hit) and +1/+2 (miss) hold against the target alone', () => {
    const { def } = card("Villain's Menace", 1, 'Fighter', VILLAINS_MENACE);
    const scoped = (es: typeof def.hit) => es.filter(e => e.kind === 'modifier').map(e => e.kind === 'modifier' ? [e.modifier.applies, e.modifier.value, e.modifier.against?.from] : null);
    assert.deepEqual(scoped(def.hit), [['attack', 2, 'target'], ['damage', 4, 'target']]);
    assert.deepEqual(scoped(def.miss), [['attack', 1, 'target'], ['damage', 2, 'target']]);
    assert.ok(![...def.hit, ...def.miss].some(e => e.kind === 'attackBonus'));
  });

  it('in play: after Righteous Disruption on the orc, the ally\'s swing at the orc carries +2 and the swing at the goblin does not; replay', () => {
    const { def } = card('Righteous Disruption', 20, 'Dark Watcher', RIGHTEOUS_DISRUPTION);
    const s = scene([
      pc('watcher', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [{ ...def, id: 'pw-rd' }] }),
      pc('ally', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 20, powers: [mba(10, '1d8', { id: 'pw-ally' })] }),
      monster('orc', { pos: { x: 6, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 300, powers: [] }),
      monster('goblin', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: -5, maxHp: 300, powers: [] }),
    ]);
    s.r.do({ type: 'UsePower', actorId: 'watcher', powerId: 'pw-rd', targetIds: ['orc'] });
    s.r.endTurn();
    assert.equal(s.r.turn(), 'ally');
    const bonus = (events: Parameters<typeof evs>[0]) => evs(events, 'RollMade').find(e => e.kind === 'd20' && e.combatantId === 'ally')
      ?.breakdown.filter(t => /Righteous Disruption/.test(t.label)).reduce((n, t) => n + t.value, 0);
    s.r.d20(10);
    assert.equal(bonus(s.r.do({ type: 'UsePower', actorId: 'ally', powerId: 'pw-ally', targetIds: ['orc'] })), 2, 'against the orc');
    s.r.endTurn();
    while (s.r.turn() !== 'ally') s.r.endTurn();
    s.r.d20(10);
    assert.equal(bonus(s.r.do({ type: 'UsePower', actorId: 'ally', powerId: 'pw-ally', targetIds: ['goblin'] })), 0, 'not against the goblin');
    s.replay();
  });
});

// ── 9. A damage keyword the card's own typed damage explains does not type the weapon damage ───────────────────────────
// PHB p.55: "a power that deals acid damage is an acid effect and has the acid keyword" — the keyword follows the damage.

describe('0.8.330 W9 — the untyped weapon damage beside a typed rider stays untyped', () => {
  it('Venomous Bloodfang: 1[W] + ability is untyped, the 2d6 is necrotic (the Necrotic keyword had typed the whole hit)', () => {
    const { def } = card('Venomous Bloodfang', 7, 'Spellscarred', { Hit: '1[W] + Strength, Dexterity, or Constitution damage + 2d6 necrotic damage. You regain hit points equal to twice the necrotic damage you dealt.',
      Attack: 'Strength vs. AC, Dexterity vs. AC, or Constitution vs. AC', Target: 'One creature', Keywords: 'Arcane, Necrotic, Weapon', 'Power Type': 'Attack', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon', 'Power Usage': 'Encounter' });
    const dmg = def.hit.filter(e => e.kind === 'damage').map(e => e.kind === 'damage' ? e.damage.type : null);
    assert.deepEqual(dmg, [[], ['necrotic']]);
  });

  it('Deep Freeze (the cold is the Effect line\'s) and Clarified Pain (the psychic is the ongoing): the [W] hit is untyped', () => {
    const freeze = card('Deep Freeze', 15, 'Swordmage', { Hit: '2[W] + Intelligence modifier damage.', Effect: 'until the end of the encounter, any enemy takes 1d10 cold damage when it moves adjacent to or starts its turn adjacent to the target.',
      Attack: 'Intelligence vs. AC', Target: 'One creature', Keywords: 'Arcane, Cold, Weapon', 'Power Type': 'Attack', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon', 'Power Usage': 'Encounter' });
    const pain = card('Clarified Pain', 15, 'Battlemind', { Hit: '3[W] + Charisma modifier damage, and ongoing 10 psychic damage (save ends).', Miss: 'Ongoing 10 psychic damage (save ends).',
      Attack: 'Constitution vs. AC', Target: 'One creature', Keywords: 'Psionic, Psychic, Weapon', 'Power Type': 'Attack', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon', 'Power Usage': 'Daily' });
    for (const { def } of [freeze, pain]) {
      const first = def.hit.find(e => e.kind === 'damage');
      assert.deepEqual(first && first.kind === 'damage' ? first.damage.type : null, []);
    }
  });

  it('a damage keyword nothing else on the card names still types the line (the card prints the type only as a keyword)', () => {
    const { def } = card('Test Flame', 1, 'Wizard', { Hit: '2d6 + Intelligence modifier damage.', Attack: 'Intelligence vs. Reflex', Target: 'One creature', Keywords: 'Arcane, Fire, Implement',
      'Power Type': 'Attack', 'Action Type': 'Standard action', 'Attack Type': 'Ranged 10', 'Power Usage': 'Encounter' });
    const first = def.hit.find(e => e.kind === 'damage');
    assert.deepEqual(first && first.kind === 'damage' ? first.damage.type : null, ['fire']);
  });
});
