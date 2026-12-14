/**
 * 0.8.330 — lane pn-damage-interrupts.
 *
 *  1. Interrupts on "you take damage" (Iron Warding, Strange Anatomy, Indomitable Resolve, Dull Pain …) are answered
 *     before the damage lands: at an attack's hit window for a seat (attack.ts stage hit, `fireTriggerPasses`), inline
 *     for an automatic owner wherever damage lands (effects.ts `damageInterrupts`). A seat's damage that cannot wait
 *     (ongoing damage, a zone, an Effect line) is not offered and the log says so.
 *  2. The failed-save window answers rerolls, "treat the roll as a 20" and automatic saves too (see part 2).
 *
 * Card text as the local compendium mirror prints it.
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.330-damage-interrupts.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, ev, evs, has, mba, monster, monsterAttack, pc, runner, type PowerDef } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { applyLevelScaling, parseEffectText } from '../../src/combat/effectText.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import type { AbilityKey, EncounterSetup, MonsterSetup, PcSetup } from '../../src/combat/types.js';

const ABIL: Record<AbilityKey, number> = { str: 12, con: 14, dex: 14, int: 16, wis: 18, cha: 12 };

function card(over: Partial<PcPowerInput> & { name: string }, level = 10): { def: PowerDef; notes: string[] } {
  const input = {
    id: over.id ?? over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: over.name,
    usage: over.usage ?? 'Encounter', usageRaw: over.usage ?? 'Encounter', actionType: over.actionType ?? 'Immediate Interrupt',
    attackType: over.attackType ?? 'Personal', rangeLine: over.rangeLine ?? over.attackType ?? 'Personal', keywords: over.keywords ?? [],
    className: over.className ?? null, level: over.level ?? level, target: over.target ?? null,
    attackLine: over.attackLine ?? null, hitLine: over.hitLine ?? null, missLine: over.missLine ?? null,
    effectLine: over.effectLine ?? null, triggerLine: over.triggerLine ?? null, specialLine: over.specialLine ?? null,
    requirementLine: null, sustainLine: null, computedAttackBonus: over.attackLine ? 8 : null, computedDamageExpression: null,
    targetDefense: over.targetDefense ?? null, type: over.type ?? 'Utility',
  } as PcPowerInput;
  const c = compilePcPower(input, { level, abilities: ABIL, weaponDieExpr: '1d8' } as never);
  return { def: c.def, notes: c.notAutomated };
}

const IRON_WARDING = card({ name: 'Iron Warding', usage: 'Daily', keywords: ['Psionic'], className: 'Battlemind', triggerLine: 'You take damage from an attack', effectLine: 'The damage is reduced to 0, but you are subject to all other effects of the attack, if any.' });
const DEATH_SHROUD = card({ name: 'Death Shroud Aspect', keywords: ['Arcane'], className: 'Warlock', triggerLine: 'You take damage from an attack', effectLine: 'You take only half the damage.' }, 16);
const SHIELD = card({ name: 'Shield', keywords: ['Arcane'], className: 'Wizard', triggerLine: 'You are hit by an attack', effectLine: 'You gain a +4 power bonus to AC and Reflex until the end of your next turn.' }, 2);
const SWARM_DISPERSAL = card({ name: 'Swarm Dispersal', keywords: ['Primal'], className: 'Druid', triggerLine: 'You take damage from a melee or a ranged attack', effectLine: 'You gain resist 10 to all damage until the end of your next turn.' }, 6);
const ELEMENTAL_RESILIENCE = card({ name: 'Elemental Resilience', keywords: ['Elemental', 'Psionic'], className: 'Monk', triggerLine: 'You take acid, cold, fire, lightning, or thunder damage.', effectLine: 'You gain resist 5 to the triggering damage type until the start of your next turn.' });
const STORM_FATHER = card({ name: 'Blessing of the Storm Father', usage: 'Daily', keywords: ['Divine'], className: 'Invoker', type: 'Attack', triggerLine: 'An enemy damages you with an attack', effectLine: 'You gain temporary hit points equal to your healing surge value. Add the lightning and thunder damage types to the next attack you make before the end of your next turn. The power also gains those keywords. If the next attack you make before the end of your next turn hits the triggering enemy, it is dazed (save ends).' }, 16);
const KEEPERS_MANTLE = card({ name: "Keeper's Mantle", usage: 'Daily', keywords: ['Divine', 'Teleportation'], className: 'Keeper of the Nine', triggerLine: "You take damage from an enemy's attack while you are bloodied", effectLine: 'You teleport 5 squares. Each enemy adjacent to you when you teleport grants combat advantage until the end of your next turn.' }, 12);
const RETRIBUTION = card({ name: 'Overpowering Retribution', keywords: ['Divine', 'Weapon'], className: 'Mighty Judge', type: 'Attack', attackType: 'Melee weapon', rangeLine: 'Melee weapon', target: 'The triggering enemy', attackLine: 'Wisdom vs. AC', targetDefense: 'AC', triggerLine: "You are damaged by an enemy's attack", hitLine: '2[W] + Wisdom modifier damage. If your attack does more damage than the triggering attack, reduce the damage from the triggering attack to 0.' }, 11);
const DULL_PAIN = card({ name: 'Dull Pain', keywords: ['Psionic'], className: 'Ardent', attackType: 'Ranged 5', rangeLine: 'Ranged 5', target: 'The triggering ally', triggerLine: 'An ally within 5 squares of you takes damage from an attack', effectLine: 'Reduce the damage the target would take by your Wisdom modifier. The target also gains a +2 power bonus to saving throws until the end of his or her next turn.' }, 2);
const INDOMITABLE = card({ name: 'Indomitable Resolve', usage: 'Daily', keywords: ['Divine'], className: 'Avenger', triggerLine: 'You take damage', effectLine: 'The damage is reduced to 0.' }, 22);
const UNERRING_PARRY = card({ name: 'Unerring Parry', keywords: ['Arcane'], className: 'Swordmage', triggerLine: 'A melee attack damages you', effectLine: 'The triggering attack deals half damage to you.' }, 16);

// ── the compiled cards ────────────────────────────────────────────────────────────────────────────────────────────
describe('0.8.330 — "you take damage" interrupts compile to what they print', () => {
  it('the representative set reads whole, with no "not offered" note left', () => {
    for (const c of [IRON_WARDING, DEATH_SHROUD, SWARM_DISPERSAL, ELEMENTAL_RESILIENCE, KEEPERS_MANTLE, DULL_PAIN, INDOMITABLE, UNERRING_PARRY]) {
      assert.ok(!c.notes.some(n => /not offered|use it by hand/.test(n)), `${c.def.name}: ${c.notes.join(' | ')}`);
      assert.equal(c.def.trigger?.actionCost, 'immediateInterrupt', c.def.name);
    }
    assert.deepEqual(IRON_WARDING.def.trigger?.then.effects, [{ kind: 'reduceDamage', toZero: true }]);
    assert.deepEqual(IRON_WARDING.def.trigger?.filter, { fromAttack: true });
    assert.deepEqual(DEATH_SHROUD.def.trigger?.then.effects, [{ kind: 'reduceDamage', half: true }]);
    assert.deepEqual(INDOMITABLE.def.trigger?.filter ?? {}, {}, 'any damage');
    assert.deepEqual(UNERRING_PARRY.def.trigger?.then.effects, [{ kind: 'reduceDamage', half: true }]);
    assert.equal(UNERRING_PARRY.def.trigger?.when, 'hit');
    assert.deepEqual(ELEMENTAL_RESILIENCE.def.trigger?.then.effects?.[0], { kind: 'resist', value: 5, type: 'triggering', duration: 'sont', who: 'self' });
    assert.deepEqual(DULL_PAIN.def.trigger?.then.effects?.[0], { kind: 'reduceDamage', ability: 'wis' });
    assert.equal(DULL_PAIN.def.trigger?.who, 'ally');
  });

  it('heads that name an attack are the attack\'s damage; heads about another creature or another source are refused', () => {
    const fortune = card({ name: 'Miraculous Fortune', keywords: ['Divine'], triggerLine: "You are damaged by an enemy's attack", effectLine: 'The damage is reduced by 5. One ally within 5 squares of you gains a +1 power bonus to attack rolls until the start of your next turn.' }, 2);
    assert.deepEqual(fortune.def.trigger?.filter, { byEnemy: true, fromAttack: true });
    assert.equal(STORM_FATHER.def.trigger?.filter?.fromAttack, true);
    assert.deepEqual(KEEPERS_MANTLE.def.trigger?.filter, { fromAttack: true, byEnemy: true, whileBloodied: true });
    const mantis = card({ name: 'Mantis Dodge', triggerLine: 'You take damage from an area attack or a ranged attack against AC or Reflex.', effectLine: 'You take only half damage from the triggering attack. After the attack is resolved, you can jump up to half your speed. This movement does not provoke opportunity attacks.' }, 6);
    assert.deepEqual(mantis.def.trigger?.filter?.vs, ['ac', 'ref']);
    for (const [name, trig, eff] of [
      ["Spelunker's Instincts", 'You take damage from a trap, a hazard, or a fall.', 'Reduce the damage by 5 + one-half your level.'],
      ['Warded Summons', 'A summoned creature you control within 10 squares of you takes damage from an attack', 'The target takes no damage from the triggering attack.'],
      ['Battle Riding', 'A mount you are riding is damaged by an attack.', 'Your mount takes half damage from the triggering attack. After the attack is resolved, your mount can shift 1 square.'],
    ]) {
      const c = card({ name, triggerLine: trig, effectLine: eff });
      assert.equal(c.def.trigger, undefined, `${name} must not read as the owner's own damage`);
      assert.ok(c.notes.some(n => /trigger not understood/.test(n)), name);
    }
  });

  it('"One ally in burst" is within the card\'s burst (Sympathetic Agony)', () => {
    const agony = card({ name: 'Sympathetic Agony', attackType: 'Close burst 5', rangeLine: 'Close burst 5', target: 'The triggering ally', triggerLine: 'One ally in burst takes damage from an attack', effectLine: 'The target takes half damage from the triggering attack.' }, 2);
    assert.equal(agony.def.trigger?.who, 'ally');
    assert.equal(agony.def.trigger?.filter?.range, 5);
  });

  it('reduction amounts: the level tiers and "+ your level"', () => {
    const elan = (lvl: number) => card({ name: 'Elan Resilience', triggerLine: 'You take damage from an attack', effectLine: "Reduce the triggering attack's damage by your Intelligence modifier.\rLevel 11: 3 + Intelligence modifier.\rLevel 21: 6 + Intelligence modifier." }, lvl);
    assert.deepEqual(elan(5).def.trigger?.then.effects, [{ kind: 'reduceDamage', ability: 'int' }]);
    assert.deepEqual(elan(11).def.trigger?.then.effects, [{ kind: 'reduceDamage', amount: 3, ability: 'int' }]);
    assert.deepEqual(elan(24).def.trigger?.then.effects, [{ kind: 'reduceDamage', amount: 6, ability: 'int' }]);
    const torment = card({ name: 'Endure Torment', triggerLine: 'You take damage from an attack.', effectLine: 'You reduce the damage of the triggering attack by 5 + your level. After the attack is resolved, you gain resist 5 to all damage until the start of your next turn.' }, 8);
    assert.deepEqual(torment.def.trigger?.then.effects?.[0], { kind: 'reduceDamage', amount: 13 });
    // An amount the reading stops short of stays a note (never "by 1" for "by 1d10 + …").
    const block = card({ name: 'Shield Block', triggerLine: 'You are hit by an attack', effectLine: 'The damage dealt to the target is reduced by 1d10 + your Constitution modifier.' }, 6);
    assert.deepEqual(block.def.trigger?.then.effects ?? [], []);
    assert.ok(block.notes.some(n => /1d10/.test(n)));
  });
});

// ── the fight ─────────────────────────────────────────────────────────────────────────────────────────────────────
const CLUB = monsterAttack('Club', 9, 'ac', '1d8+3', { basic: 'melee' });
// A melee fire attack: a ranged one from the adjacent orc would provoke the hero's opportunity attack first.
const FIRE_CLAW = monsterAttack('Fire Claw', 9, 'ac', '1d8+3', { keywords: ['fire'] });

interface Fight { r: ReturnType<typeof runner>; setup: EncounterSetup }
function fight(opts: { powers: PowerDef[]; seat?: boolean; hero?: Partial<PcSetup>; ally?: Partial<PcSetup> | null; foe?: Partial<MonsterSetup> }): Fight {
  const setup: EncounterSetup = {
    seed: 330, battlefield: arena(),
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: !opts.seat },
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, level: 10, maxHp: 60, surgeValue: 15, abilities: ABIL, controller: opts.seat ? 'player:u1' : 'host', powers: [mba(12, '1d8+4', { id: 'hero-mba' }), ...opts.powers], ...opts.hero }),
      ...(opts.ally ? [pc('ally', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 20, maxHp: 60, controller: 'player:u2', ...opts.ally })] : []),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 120, powers: [CLUB, FIRE_CLAW], ...opts.foe }),
    ],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  r.untilTurn('orc');
  return { r, setup };
}
const swing = (r: Fight['r'], target = 'hero', power = CLUB) => r.do({ type: 'Attack', actorId: 'orc', powerId: power.id, targetIds: [target] });
const expended = (r: Fight['r'], who: string, name: string): boolean => !!r.at(who).powers.find(p => p.def.name === name)?.expended;
function replayed(f: Fight): void {
  const rep = replayEvents(f.setup, f.r.log, f.r.state.rngLog);
  assert.deepEqual(rep.rejected, []);
  assert.deepEqual(rep.state, f.r.state);
  assert.equal(rep.rolls.used, rep.rolls.recorded);
}

describe('0.8.330 — a seat is asked at the hit, before the damage lands', () => {
  it('Iron Warding: the window opens on the hit; using it lands the hit for 0 and spends the daily', () => {
    const f = fight({ powers: [IRON_WARDING.def], seat: true });
    f.r.d20(15).die(8, 5);
    swing(f.r);
    const d = f.r.state.pendingDecisions.find(x => x.forId === 'hero');
    assert.ok(d && d.kind === 'attackHit', `the defender's hit window: ${f.r.state.pendingDecisions.map(x => x.kind).join(',')}`);
    assert.deepEqual(d.options.map(o => o.label), ['Iron Warding']);
    assert.equal(d.damage, 8);
    assert.equal(f.r.at('hero').hp, 60, 'nothing has landed yet');
    const after = f.r.do({ type: 'React', actorId: 'hero', decisionId: d.id, powerId: d.options[0].powerId });
    assert.equal(ev(after, 'AttackResolved').outcome, 'hit');
    assert.equal(f.r.at('hero').hp, 60);
    assert.equal(ev(after, 'DamageApplied').amount, 0);
    assert.equal(expended(f.r, 'hero', 'Iron Warding'), true);
    replayed(f);
  });

  it('declined: the full damage lands and the card stays', () => {
    const f = fight({ powers: [IRON_WARDING.def], seat: true });
    f.r.d20(15).die(8, 5);
    swing(f.r);
    const d = f.r.state.pendingDecisions.find(x => x.forId === 'hero')!;
    f.r.do({ type: 'DeclineReaction', actorId: 'hero', decisionId: d.id });
    assert.equal(f.r.at('hero').hp, 52);
    assert.equal(expended(f.r, 'hero', 'Iron Warding'), false);
    replayed(f);
  });

  it('one immediate, one window: Shield and Iron Warding ride the same decision', () => {
    const f = fight({ powers: [SHIELD.def, IRON_WARDING.def], seat: true });
    f.r.d20(15).die(8, 5);
    swing(f.r);
    const windows = f.r.state.pendingDecisions.filter(x => x.forId === 'hero');
    assert.equal(windows.length, 1, 'one window for the one immediate action');
    assert.deepEqual(windows[0].kind === 'attackHit' && windows[0].options.map(o => o.label).sort(), ['Iron Warding', 'Shield']);
    f.r.do({ type: 'React', actorId: 'hero', decisionId: windows[0].id, powerId: IRON_WARDING.def.id });
    assert.equal(f.r.at('hero').hp, 60);
    assert.equal(expended(f.r, 'hero', 'Shield'), false);
    replayed(f);
  });

  it('a miss that still deals half damage is an attack\'s damage too: the window opens before the half lands', () => {
    const grind: PowerDef = { ...CLUB, id: 'pw-grind', name: 'Grinding Claw', hit: [{ kind: 'damage', damage: { dice: '2d6', type: [], halfOnMiss: true } }] } as PowerDef;
    const f = fight({ powers: [IRON_WARDING.def], seat: true, foe: { powers: [CLUB, grind] } });
    f.r.d20(2).die(6, 5, 5);
    f.r.do({ type: 'Attack', actorId: 'orc', powerId: grind.id, targetIds: ['hero'] });
    const d = f.r.state.pendingDecisions.find(x => x.forId === 'hero');
    assert.ok(d && d.kind === 'reaction' && d.trigger === 'takesDamage', `the window on the miss: ${JSON.stringify(f.r.state.pendingDecisions.map(x => x.kind))}`);
    assert.equal(f.r.at('hero').hp, 60, 'the half has not landed');
    f.r.do({ type: 'React', actorId: 'hero', decisionId: d!.id, powerId: IRON_WARDING.def.id });
    assert.equal(f.r.at('hero').hp, 60, 'reduced to 0');
    assert.equal(expended(f.r, 'hero', 'Iron Warding'), true);
    replayed(f);
  });

  it('declined on the miss: the half that was rolled lands, once', () => {
    const grind: PowerDef = { ...CLUB, id: 'pw-grind', name: 'Grinding Claw', hit: [{ kind: 'damage', damage: { dice: '2d6', type: [], halfOnMiss: true } }] } as PowerDef;
    const f = fight({ powers: [IRON_WARDING.def], seat: true, foe: { powers: [CLUB, grind] } });
    f.r.d20(2).die(6, 5, 5);
    f.r.do({ type: 'Attack', actorId: 'orc', powerId: grind.id, targetIds: ['hero'] });
    const d = f.r.state.pendingDecisions.find(x => x.forId === 'hero')!;
    const after = f.r.do({ type: 'DeclineReaction', actorId: 'hero', decisionId: d.id });
    assert.equal(evs(after, 'DamageApplied').filter(x => x.targetId === 'hero').length, 1);
    assert.equal(f.r.at('hero').hp, 55, 'half of 10');
    replayed(f);
  });

  it('a hit the hero would take nothing from (resisted whole) opens no window', () => {
    const f = fight({ powers: [IRON_WARDING.def], seat: true, hero: { resist: [{ type: 'fire', value: 20 }] } as Partial<PcSetup> });
    f.r.d20(15).die(8, 5);
    swing(f.r, 'hero', FIRE_CLAW);
    assert.equal(f.r.state.pendingDecisions.filter(x => x.forId === 'hero').length, 0);
    assert.equal(f.r.at('hero').hp, 60);
    assert.equal(expended(f.r, 'hero', 'Iron Warding'), false);
  });

  it('"A melee attack damages you" (Unerring Parry, a hit that deals damage) is offered at the hit and halves it', () => {
    const f = fight({ powers: [UNERRING_PARRY.def], seat: true });
    f.r.d20(15).die(8, 5);
    swing(f.r);
    const d = f.r.state.pendingDecisions.find(x => x.forId === 'hero');
    assert.ok(d, 'offered');
    f.r.do({ type: 'React', actorId: 'hero', decisionId: d!.id, powerId: UNERRING_PARRY.def.id });
    assert.equal(f.r.at('hero').hp, 56, 'half of 8');
    replayed(f);
  });

  it('an ally\'s card (Dull Pain): the ardent is asked for the ally being hit; the ally takes 8 - 4', () => {
    const f = fight({ powers: [], seat: true, ally: { powers: [mba(8), DULL_PAIN.def], abilities: ABIL } });
    f.r.d20(15).die(8, 5);
    swing(f.r);
    const d = f.r.state.pendingDecisions.find(x => x.forId === 'ally');
    assert.ok(d && d.kind === 'attackHit', 'the ally\'s window');
    const after = f.r.do({ type: 'React', actorId: 'ally', decisionId: d.id, powerId: DULL_PAIN.def.id });
    assert.equal(f.r.at('hero').hp, 56, 'Wisdom 18: 8 - 4');
    assert.ok(f.r.at('hero').conditions.some(c => c.kind === 'modifier' || /Dull Pain/.test(c.sourceLabel ?? '')), 'the +2 to saves lands on the hero');
    assert.ok(evs(after, 'TriggerFired').some(t => t.label === 'Dull Pain' && t.againstId === 'hero'));
    replayed(f);
  });
});

describe('0.8.330 — an automatic owner takes it inline, one per effect kind', () => {
  it('reduce: Death Shroud Aspect halves the hit', () => {
    const f = fight({ powers: [DEATH_SHROUD.def] });
    f.r.d20(15).die(8, 5);
    const events = swing(f.r);
    assert.ok(evs(events, 'TriggerFired').some(t => t.label === 'Death Shroud Aspect' && t.when === 'takesDamage'));
    assert.equal(f.r.at('hero').hp, 56);
    replayed(f);
  });

  it('resist: Swarm Dispersal\'s resist 10 is on the druid when the 8 lands', () => {
    const f = fight({ powers: [SWARM_DISPERSAL.def] });
    f.r.d20(15).die(8, 5);
    swing(f.r);
    assert.equal(f.r.at('hero').hp, 60);
    replayed(f);
  });

  it('resist to the triggering type: a fire hit leaves resist 5 fire on the monk, and the 8 lands as 3', () => {
    const f = fight({ powers: [ELEMENTAL_RESILIENCE.def] });
    f.r.d20(15).die(8, 5);
    swing(f.r, 'hero', FIRE_CLAW);
    assert.equal(f.r.at('hero').hp, 57);
    assert.ok(f.r.at('hero').conditions.some(c => c.kind === 'resist' && c.data?.damageType === 'fire' && c.data?.value === 5));
    replayed(f);
  });

  it('the untyped club does not set it off (the trigger names the types)', () => {
    const f = fight({ powers: [ELEMENTAL_RESILIENCE.def] });
    f.r.d20(15).die(8, 5);
    swing(f.r);
    assert.equal(f.r.at('hero').hp, 52);
    assert.equal(expended(f.r, 'hero', 'Elemental Resilience'), false);
  });

  it('temporary hit points: the Storm Father\'s surge-value pool absorbs the hit', () => {
    const f = fight({ powers: [STORM_FATHER.def] });
    f.r.d20(15).die(8, 5);
    swing(f.r);
    assert.equal(f.r.at('hero').hp, 60);
    assert.equal(f.r.at('hero').tempHp, 7, '15 temporary hit points, 8 spent');
    replayed(f);
  });

  it('a move: Keeper\'s Mantle teleports the bloodied keeper away; the hit still lands', () => {
    const f = fight({ powers: [KEEPERS_MANTLE.def], hero: { hp: 25 } as Partial<PcSetup> });
    f.r.d20(15).die(8, 5);
    const events = swing(f.r);
    assert.ok(evs(events, 'TriggerFired').some(t => t.label === "Keeper's Mantle"));
    assert.ok(evs(events, 'Teleported').some(t => t.combatantId === 'hero'), 'the teleport is made before the damage');
    assert.ok(f.r.at('orc').conditions.some(c => c.kind === 'grantingAdvantage'), 'the adjacent orc grants combat advantage');
    assert.equal(f.r.at('hero').hp, 17, 'the damage lands all the same');
    replayed(f);
  });

  it('an attack back: Overpowering Retribution swings at the orc before the club\'s damage lands', () => {
    const f = fight({ powers: [RETRIBUTION.def] });
    f.r.d20(15).die(8, 5).d20(16).die(8, 6);
    const events = swing(f.r);
    const resolved = evs(events, 'AttackResolved');
    assert.ok(resolved.some(e => e.attackerId === 'hero' && e.targetId === 'orc'), 'the retribution swings');
    const dmg = evs(events, 'DamageApplied');
    const i = dmg.findIndex(e => e.targetId === 'orc');
    const j = dmg.findIndex(e => e.targetId === 'hero');
    assert.ok(i >= 0 && j >= 0 && i < j, 'the interrupt resolves before the triggering damage');
    assert.ok(f.r.at('orc').hp < 120);
    replayed(f);
  });
});

describe('0.8.330 — a free action that shapes the damage is made before it lands too', () => {
  const ENERGY = card({ name: 'Energy Transformation', actionType: 'Free Action', triggerLine: 'You take damage from an attack.', effectLine: 'You take half damage from the triggering attack.' }, 16);
  it('Energy Transformation (free action) halves the hit; a free action that does not shape it still follows the damage', () => {
    assert.equal(ENERGY.def.trigger?.actionCost, 'free');
    const f = fight({ powers: [ENERGY.def] });
    f.r.d20(15).die(8, 5);
    swing(f.r);
    assert.equal(f.r.at('hero').hp, 56, 'half of 8 — it answered before the damage, not after');
    assert.equal(expended(f.r, 'hero', 'Energy Transformation'), true);
    replayed(f);
  });
});

describe('0.8.330 — damage that is not an attack\'s hit', () => {
  const burn = { type: 'ApplyEffect' as const, actorId: 'host', targetId: 'hero', sourceId: 'orc', label: 'brazier', effect: { kind: 'damage' as const, damage: { flat: 9, type: ['fire'], auto: true } } };
  it('an automatic owner answers it inline (Indomitable Resolve: "You take damage")', () => {
    const f = fight({ powers: [INDOMITABLE.def] });
    const events = f.r.do(burn);
    assert.ok(evs(events, 'TriggerFired').some(t => t.label === 'Indomitable Resolve'));
    assert.equal(f.r.at('hero').hp, 60);
    replayed(f);
  });

  it('a seat is not offered it — the damage cannot wait — and the log says so; the card stays', () => {
    const f = fight({ powers: [INDOMITABLE.def], seat: true });
    const events = f.r.do(burn);
    assert.ok(evs(events, 'Note').some(n => /Indomitable Resolve: not offered/.test(n.text)), JSON.stringify(evs(events, 'Note')));
    assert.equal(f.r.at('hero').hp, 51);
    assert.equal(expended(f.r, 'hero', 'Indomitable Resolve'), false);
  });

  it('an attack-only card does not answer it (Iron Warding)', () => {
    const f = fight({ powers: [IRON_WARDING.def] });
    f.r.do(burn);
    assert.equal(f.r.at('hero').hp, 51);
    assert.equal(expended(f.r, 'hero', 'Iron Warding'), false);
  });
});

// ── part 2: the failed-save window answers rerolls and automatic saves ───────────────────────────────────────────
const TYMORA = card({ name: "Tymora's Luck", usage: 'Encounter', actionType: 'No Action', className: 'Harper Agent', triggerLine: 'You fail a saving throw.', effectLine: 'Reroll the saving throw with a +2 power bonus.' });
const BODY_OVER_MIND = card({ name: 'Body over Mind', actionType: 'No Action', keywords: ['Martial'], className: 'Heir of Delzoun', triggerLine: 'You fail a saving throw.', effectLine: 'You lose one healing surge and instead succeed on the saving throw.' });
const CHAUNTEA = card({ name: "Chauntea's Blessing", actionType: 'No Action', attackType: 'Close burst 10', rangeLine: 'Close burst 10', keywords: ['Channel Divinity', 'Divine'], target: 'The triggering ally', triggerLine: 'An ally within 10 squares fails a saving throw', effectLine: 'The target rerolls the failed saving throw with a +4 power bonus.' });
const HEAVENLY = card({ name: 'Heavenly Courage', actionType: 'No Action', keywords: ['Divine', 'Radiant'], triggerLine: 'You fail a saving throw against a charm or fear effect', effectLine: 'You reroll the saving throw. If you save, the enemy that caused the charm or fear effect takes radiant damage equal to your Charisma modifier.' }, 12);
const THIEF = card({ name: 'Thief of Fortune', usage: 'Daily', actionType: 'No Action', keywords: ['Martial'], className: 'Rogue', triggerLine: 'Your attack misses or you fail a saving throw', effectLine: 'Reroll the triggering attack roll or saving throw and use the new result. One creature you can see takes a –2 penalty to attack rolls and saving throws until the end of your next turn.' }, 22);
const HOPE = card({ name: 'Hope Beyond Death', usage: 'Daily', attackType: 'Ranged 10', rangeLine: 'Ranged 10', keywords: ['Primal'], target: 'The triggering ally', triggerLine: 'An ally within 10 squares of you fails a death saving throw', effectLine: 'The target is considered to have rolled a 20 for the death saving throw.' }, 12);
const REVENANT = card({ name: 'Vengeful Revenant', usage: 'Daily', actionType: 'No Action', keywords: ['Divine', 'Healing'], triggerLine: 'You fail a death saving throw', effectLine: 'You succeed on the death saving throw and spend a healing surge. You gain a +5 power bonus to all defenses until the end of your next turn.' }, 16);

/** A charm attack: on a hit the target is dazed (save ends) — the condition carries the power's keywords. */
const CHARM_GAZE = monsterAttack('Charm Gaze', 30, 'will', '1', { area: { kind: 'ranged', range: 10 }, keywords: ['charm', 'psychic'], hit: [{ kind: 'condition', condition: 'dazed', duration: 'saveEnds' }] });

/** The hero (saves +0) acts first, dazed (save ends) by the orc's "hex"; `ally` stands beside it. `charm`: the orc acts
 *  first and dazes the hero with a charm attack instead. `noHex`: nobody is dazed. */
function saveFight(opts: { powers?: PowerDef[]; seat?: boolean; ally?: Partial<PcSetup>; charm?: boolean; noHex?: boolean; hero?: Partial<PcSetup>; hexDuration?: unknown }): Fight {
  const setup: EncounterSetup = {
    seed: 331, battlefield: arena(),
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: !opts.seat },
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, level: 10, maxHp: 60, surgeValue: 15, abilities: ABIL, controller: opts.seat ? 'player:u1' : 'host', powers: [mba(12, '1d8+4', { id: 'hero-mba' }), ...(opts.powers ?? [])], ...opts.hero }),
      ...(opts.ally ? [pc('ally', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 20, maxHp: 60, controller: opts.seat ? 'player:u2' : 'host', ...opts.ally })] : []),
      monster('orc', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: opts.charm ? 40 : 0, maxHp: 120, powers: [CLUB, CHARM_GAZE] }),
    ],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  if (opts.charm) {
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'orc', powerId: CHARM_GAZE.id, targetIds: ['hero'] });
    r.untilTurn('hero');
  } else if (!opts.noHex) {
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', sourceId: 'orc', label: 'hex', effect: { kind: 'condition', condition: 'dazed', duration: (opts.hexDuration ?? 'saveEnds') as never } });
  }
  return { r, setup };
}

describe('0.8.330 — the failed-save window: rerolls and automatic saves', () => {
  it('the cards compile to the window\'s answers', () => {
    assert.deepEqual(TYMORA.def.trigger?.then.effects, [{ kind: 'rerollSave', bonus: 2 }]);
    assert.equal(TYMORA.def.trigger?.when, 'saveFailed');
    assert.equal(TYMORA.def.trigger?.offer, true, 'a limited no-action card is offered to a seat');
    assert.deepEqual(BODY_OVER_MIND.def.trigger?.then.effects, [{ kind: 'autoSave' }, { kind: 'loseSurge', who: 'self' }]);
    assert.deepEqual(CHAUNTEA.def.trigger?.then.effects, [{ kind: 'rerollSave', bonus: 4 }]);
    assert.deepEqual(HEAVENLY.def.trigger?.filter, { keyword: ['charm', 'fear'] });
    assert.deepEqual(HOPE.def.trigger?.then.effects, [{ kind: 'autoSave', as20: true }]);
    assert.equal(HOPE.def.trigger?.filter?.deathSave, true);
    for (const c of [TYMORA, BODY_OVER_MIND, CHAUNTEA, HOPE]) assert.deepEqual(c.notes, [], c.def.name);
    const extra = card({ name: 'Extra Effort', actionType: 'No Action', triggerLine: 'You make a saving throw and dislike the result.', effectLine: 'Reroll the saving throw with a +2 power bonus. The next saving throw you make before the end of the encounter takes a -2 penalty.' }, 2);
    assert.equal(extra.def.trigger?.when, 'saveFailed', 'a saving throw head is not an attack roll');
    const destined = card({ name: 'Destined for Greatness', actionType: 'No Action', keywords: ['Healing'], triggerLine: 'You fail a saving throw and you are not dying', effectLine: 'You reroll the saving throw with a +4 power bonus. In addition, you can spend a healing surge.' }, 12);
    assert.deepEqual(destined.def.trigger?.filter, { deathSave: false });
  });

  it('an automatic owner: a failed 5 is rerolled with +2 (a 9 makes 11) and the daze ends', () => {
    const f = saveFight({ powers: [TYMORA.def] });
    f.r.d20(5, 9);
    const events = f.r.endTurn();
    const saves = evs(events, 'SaveRolled');
    assert.equal(saves.length, 1, 'one save, reported once');
    assert.deepEqual([saves[0].natural, saves[0].total, saves[0].success], [9, 11, true]);
    assert.ok(evs(events, 'RollMade').some(m => /reroll: Tymora's Luck/.test(m.label ?? '')));
    assert.equal(has(f.r.at('hero'), 'dazed'), false);
    assert.equal(expended(f.r, 'hero', "Tymora's Luck"), true);
    replayed(f);
  });

  it('the reroll\'s result stands, even when it fails again', () => {
    const f = saveFight({ powers: [TYMORA.def] });
    f.r.d20(5, 2);
    f.r.endTurn();
    assert.equal(has(f.r.at('hero'), 'dazed'), true);
    assert.equal(expended(f.r, 'hero', "Tymora's Luck"), true);
  });

  it('a seat is asked; the end of turn waits; "use" rerolls and the turn goes on', () => {
    const f = saveFight({ powers: [TYMORA.def], seat: true });
    f.r.d20(5, 9);
    const events = f.r.endTurn();
    const d = f.r.state.pendingDecisions.find(x => x.kind === 'reaction' && x.forId === 'hero');
    assert.ok(d && d.kind === 'reaction', 'a window opened');
    assert.equal(d.trigger, 'saveFailed');
    assert.deepEqual(d.options[0].answer, { reroll: true, add: 2 }, 'the window says what the card does to the roll');
    assert.deepEqual(d.saveRoll, { natural: 5, total: 5, against: 'hex' });
    assert.equal(evs(events, 'SaveRolled').length, 0, 'the save is not judged yet');
    assert.equal(f.r.state.suspended?.kind, 'save');
    const after = f.r.do({ type: 'React', actorId: 'hero', decisionId: d.id, powerId: d.options[0].powerId });
    assert.deepEqual([ev(after, 'SaveRolled').natural, ev(after, 'SaveRolled').total, ev(after, 'SaveRolled').success], [9, 11, true]);
    assert.equal(has(f.r.at('hero'), 'dazed'), false);
    assert.notEqual(f.r.turn(), 'hero', 'the turn ended');
    replayed(f);
  });

  it('an automatic save: Body over Mind costs a healing surge and the save succeeds on the 3', () => {
    const f = saveFight({ powers: [BODY_OVER_MIND.def] });
    const surges = f.r.at('hero').surges;
    f.r.d20(3);
    const events = f.r.endTurn();
    assert.equal(ev(events, 'SaveRolled').success, true);
    assert.equal(has(f.r.at('hero'), 'dazed'), false);
    assert.equal(f.r.at('hero').surges, surges - 1);
    replayed(f);
  });

  it('an ally\'s card (Chauntea\'s Blessing): the ally rerolls the hero\'s failed save with +4', () => {
    const f = saveFight({ ally: { powers: [mba(8), CHAUNTEA.def], abilities: ABIL } });
    f.r.d20(4, 7);
    const events = f.r.endTurn();
    assert.ok(evs(events, 'TriggerFired').some(t => t.label === "Chauntea's Blessing" && t.ownerId === 'ally'));
    assert.deepEqual([ev(events, 'SaveRolled').total, ev(events, 'SaveRolled').success], [11, true]);
    replayed(f);
  });

  it('a keyword-scoped card answers only the effect it names (Heavenly Courage: charm or fear)', () => {
    const plain = saveFight({ powers: [HEAVENLY.def] });
    plain.r.d20(5);
    plain.r.endTurn();
    assert.equal(expended(plain.r, 'hero', 'Heavenly Courage'), false, 'a daze with no charm or fear keyword');
    const charm = saveFight({ powers: [HEAVENLY.def], charm: true });
    assert.ok(has(charm.r.at('hero'), 'dazed'), 'the charm gaze dazed the hero');
    charm.r.d20(5, 15);
    charm.r.endTurn();
    assert.equal(expended(charm.r, 'hero', 'Heavenly Courage'), true);
    assert.equal(has(charm.r.at('hero'), 'dazed'), false);
  });

  it('a reroll that cannot reach 10 is not offered (the use stays)', () => {
    const f = saveFight({ powers: [TYMORA.def], hexDuration: { kind: 'saveEnds', saveBonus: -15 } });
    f.r.d20(5);
    f.r.endTurn();
    assert.equal(expended(f.r, 'hero', "Tymora's Luck"), false);
  });
});

describe('0.8.330 — Thief of Fortune answers the miss AND the failed save', () => {
  it('compiles to both events, each with its own reroll', () => {
    assert.equal(THIEF.def.trigger?.when, 'missed');
    assert.equal(THIEF.def.trigger?.alsoWhen, 'saveFailed');
    assert.deepEqual(THIEF.notes, []);
    const kinds = (THIEF.def.trigger?.then.effects ?? []).map(e => e.kind);
    assert.ok(kinds.includes('rerollAttack') && kinds.includes('rerollSave'));
  });

  it('a failed save is rerolled', () => {
    const f = saveFight({ powers: [THIEF.def] });
    f.r.d20(4, 14);
    const events = f.r.endTurn();
    assert.deepEqual([ev(events, 'SaveRolled').natural, ev(events, 'SaveRolled').success], [14, true]);
    assert.equal(expended(f.r, 'hero', 'Thief of Fortune'), true);
    replayed(f);
  });

  it('a missed attack is rerolled', () => {
    const f = saveFight({ powers: [THIEF.def], noHex: true });
    f.r.do({ type: 'Move', actorId: 'hero', path: [{ x: 3, y: 3 }, { x: 4, y: 4 }, { x: 5, y: 5 }] } as never);
    f.r.d20(2, 18).die(8, 4);
    const events = f.r.do({ type: 'Attack', actorId: 'hero', powerId: 'hero-mba', targetIds: ['orc'] });
    assert.ok(evs(events, 'RollMade').some(m => /reroll/.test(m.label ?? '')));
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit');
    assert.equal(expended(f.r, 'hero', 'Thief of Fortune'), true);
  });
});

describe('0.8.330 — the failed death saving throw is answered before it counts', () => {
  function dying(opts: { hero?: PowerDef[]; ally?: PowerDef[]; seat?: boolean }): Fight {
    const f = saveFight({ powers: opts.hero ?? [], seat: opts.seat, noHex: true, ally: { powers: [mba(8), ...(opts.ally ?? [])], abilities: ABIL } });
    f.r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 0 });
    assert.equal(f.r.at('hero').status.dying, true);
    return f;
  }

  it('an ally\'s Hope Beyond Death: the failed 4 counts as a 20, the hero spends a surge and wakes', () => {
    const f = dying({ ally: [HOPE.def] });
    f.r.d20(4);
    const events = f.r.endTurn();
    assert.ok(evs(events, 'TriggerFired').some(t => t.label === 'Hope Beyond Death'));
    assert.equal(ev(events, 'DeathSave').result, 'surge');
    assert.equal(f.r.at('hero').status.deathFailures, 0, 'no failure counted');
    assert.ok(f.r.at('hero').hp > 0);
    replayed(f);
  });

  it('the hero\'s own Vengeful Revenant: the save succeeds, a surge is spent, +5 to defenses', () => {
    const f = dying({ hero: [REVENANT.def] });
    f.r.d20(3);
    const events = f.r.endTurn();
    assert.equal(ev(events, 'DeathSave').result, 'nothing');
    assert.equal(f.r.at('hero').status.deathFailures, 0);
    assert.ok(f.r.at('hero').hp > 0, 'the surge woke the hero');
    replayed(f);
  });

  it('a seat\'s ally is asked; the dying hero\'s end of turn waits for the answer', () => {
    const f = dying({ ally: [HOPE.def], seat: true });
    f.r.d20(4);
    f.r.endTurn();
    const d = f.r.state.pendingDecisions.find(x => x.forId === 'ally');
    assert.ok(d, 'the ally\'s window opened');
    assert.equal(f.r.state.suspended?.kind === 'save' && f.r.state.suspended.death, true);
    assert.equal(f.r.turn(), 'hero');
    const after = f.r.do({ type: 'React', actorId: 'ally', decisionId: d!.id, powerId: d!.options[0].powerId });
    assert.equal(ev(after, 'DeathSave').result, 'surge');
    assert.notEqual(f.r.turn(), 'hero');
    replayed(f);
  });

  it('declined: the failure counts and the turn goes on', () => {
    const f = dying({ ally: [HOPE.def], seat: true });
    f.r.d20(4);
    f.r.endTurn();
    const d = f.r.state.pendingDecisions.find(x => x.forId === 'ally')!;
    const after = f.r.do({ type: 'DeclineReaction', actorId: 'ally', decisionId: d.id });
    assert.equal(ev(after, 'DeathSave').result, 'fail');
    assert.equal(f.r.at('hero').status.deathFailures, 1);
    assert.notEqual(f.r.turn(), 'hero');
  });

  it('a general reroll does not answer a death save (Tymora\'s Luck)', () => {
    const f = dying({ hero: [TYMORA.def] });
    f.r.d20(4);
    f.r.endTurn();
    assert.equal(f.r.at('hero').status.deathFailures, 1);
    assert.equal(expended(f.r, 'hero', "Tymora's Luck"), false);
  });
});

describe('0.8.330 — a bonus scoped to a list of attacks rides only those (Sword of the Sovereign, Lethal Ancestor Rage)', () => {
  it('"with basic attacks and at-will attacks" is either; "with at-will attack powers and rage strike" names the power', () => {
    const sword = parseEffectText('Each target also gains a +2 power bonus to attack rolls with basic attacks and at-will attacks until the end of the encounter.', { who: 'effect', sourceLabel: 'Sword of the Sovereign' });
    assert.deepEqual(sword.notAutomated, []);
    const m = sword.effects.find(e => e.kind === 'modifier');
    assert.ok(m && m.kind === 'modifier');
    assert.deepEqual(m.modifier.predicate, { kind: 'or', any: [{ kind: 'basic' }, { kind: 'usage', any: ['atWill'] }] });
    const rage = parseEffectText('Until the end of the encounter, you gain a +2 power bonus to attack rolls with at-will attack powers and rage strike.', { who: 'effect', sourceLabel: 'Lethal Ancestor Rage' });
    const r = rage.effects.find(e => e.kind === 'modifier');
    assert.ok(r && r.kind === 'modifier');
    assert.deepEqual(r.modifier.predicate, { kind: 'or', any: [{ kind: 'usage', any: ['atWill'] }, { kind: 'keyword', any: ['rage strike'] }] });
    const sun = parseEffectText('Until the end of your next turn, you gain a +2 power bonus to attack rolls with fire powers and radiant powers.', { who: 'effect', sourceLabel: 'Light of the Crimson Sun' });
    const s = sun.effects.find(e => e.kind === 'modifier');
    assert.ok(s && s.kind === 'modifier');
    assert.deepEqual(s.modifier.predicate, { kind: 'or', any: [{ kind: 'keyword', any: ['fire'] }, { kind: 'keyword', any: ['radiant'] }] });
  });

  it('in play: the at-will basic attack gets the +2, an encounter attack does not', () => {
    const encounterStrike = mba(12, '1d8+4', { id: 'hero-enc', name: 'Brute Strike', basic: undefined, usage: { kind: 'encounter' } });
    const f = fight({ powers: [encounterStrike] });
    f.r.untilTurn('hero');
    f.r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', sourceId: 'hero', label: 'Sword of the Sovereign', effect: { kind: 'modifier', modifier: { source: 'Sword of the Sovereign', applies: 'attack', type: 'power', value: 2, predicate: { kind: 'or', any: [{ kind: 'basic' }, { kind: 'usage', any: ['atWill'] }] } }, duration: 'encounter', who: 'self' } as never });
    const termOf = (events: ReturnType<Fight['r']['do']>): number[] => (ev(events, 'AttackResolved').terms ?? []).filter(t => t.label === 'Sword of the Sovereign').map(t => t.value);
    f.r.d20(15).die(8, 4);
    assert.deepEqual(termOf(f.r.do({ type: 'Attack', actorId: 'hero', powerId: 'hero-mba', targetIds: ['orc'] })), [2]);
    f.r.endTurn();
    f.r.untilTurn('hero');
    f.r.d20(15).die(8, 4);
    assert.deepEqual(termOf(f.r.do({ type: 'Attack', actorId: 'hero', powerId: 'hero-enc', targetIds: ['orc'] })), []);
  });
});

describe('0.8.330 — the number-first level tier keeps the base\'s riders (Aggressive Lunge, Jarring Smash)', () => {
  it('"…damage, and you push the target 1 square" stays one sentence at 21st level', () => {
    const lunge = '1[W] + Strength modifier damage, and you push the target 1 square. You then shift 1 square into the space the target just left.\tLevel 21: 2[W] + Strength modifier damage.';
    assert.equal(applyLevelScaling(lunge, 21), '2[W] + Strength modifier damage, and you push the target 1 square. You then shift 1 square into the space the target just left.');
    assert.equal(applyLevelScaling(lunge, 20), '1[W] + Strength modifier damage, and you push the target 1 square. You then shift 1 square into the space the target just left.');
    const smash = '1[W] + Strength modifier damage, and the target grants combat advantage until the end of your next turn.\tLevel 21: 2[W] + Strength modifier damage.';
    assert.equal(applyLevelScaling(smash, 25), '2[W] + Strength modifier damage, and the target grants combat advantage until the end of your next turn.');
    // Power Strike's subject-first head with a weapon-dice tier.
    assert.equal(applyLevelScaling('The target takes 1[W] extra damage from the triggering attack.\tLevel 21: 2[W] extra damage.', 21), 'The target takes 2[W] extra damage from the triggering attack.');
  });
});
