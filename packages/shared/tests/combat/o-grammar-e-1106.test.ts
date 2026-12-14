/**
 * 0.8.353 — lane O-GRAMMAR-E (the Nov 6 everything release): O-GRAMMAR-A/-B/-C's by-hand and not-reached lines.
 *
 * Prod text read Nov 6 (heroic4e.com/api/entries/<id>), compiled through the test kit (the sheet's path):
 * - ID_FMP_POWER_13967 Dark Invocation, Effect: "Until the end of the encounter, when any enemy targets you with a melee or a
 *   ranged attack, roll a d20. On a 10 or higher, you gain total concealment against that attack. On a 1 or 2, the enemy gains a
 *   +10 power bonus to the attack's damage roll (if any) against you, and you are weakened until the end of your next turn.
 *   Otherwise, the attack is resolved as normal."
 * - ID_FMP_POWER_13676 Fey Invocation, Effect: "Until the end of the encounter, whenever you take damage, roll a d20. On a 10 or
 *   higher, you take only half damage. On a 1 or a 2, you take double damage. Otherwise, you take the damage as normal."
 * - ID_FMP_POWER_2990 Words of Protective Fate (Target: You and each ally in burst), Effect: "Until the end of the encounter,
 *   whenever a critical hit is scored on the target, you roll a d20. If you roll a 10 or higher, the attack hits but is not a
 *   critical hit."
 * - ID_FMP_POWER_2971 Satire of Fortune, Effect: "The next time an ally misses the target with an attack during this encounter,
 *   you roll a d20 and replace the ally's attack roll with yours."
 * - ID_FMP_POWER_5703 Satire of Evasion, Hit: "… While the target is affected by the satire, whenever an ally misses it with an
 *   attack, you can roll a d20 and replace the ally's die roll with yours." Miss: "Half damage. Until the end of your next turn,
 *   whenever an ally misses the target with an attack, you can roll a d20 and replace the ally's die roll with yours."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-grammar-e-1106.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { cell, encounter, mba, monster, monsterAttack, pathTo, pc, power, runner, type Runner } from './harness.js';
import type { Effect, PowerDef } from '../../src/combat/index.js';
import { compileCard } from './d-grammar-1103-kit.js';

type Grant = Extract<Effect, { kind: 'grantTrigger' }>;
type Table = Extract<Effect, { kind: 'rollTable' }>;

const DARK = compileCard({
  id: 'ID_FMP_POWER_13967', name: 'Dark Invocation', usage: 'Daily', action: 'Minor Action', attackType: 'Personal', keywords: 'Arcane, Shadow',
  Effect: "Until the end of the encounter, when any enemy targets you with a melee or a ranged attack, roll a d20. On a 10 or higher, you gain total concealment against that attack. On a 1 or 2, the enemy gains a +10 power bonus to the attack's damage roll (if any) against you, and you are weakened until the end of your next turn. Otherwise, the attack is resolved as normal.",
});
const FEY = compileCard({
  id: 'ID_FMP_POWER_13676', name: 'Fey Invocation', usage: 'Daily', action: 'Minor action', attackType: 'Personal', keywords: 'Arcane',
  Effect: 'Until the end of the encounter, whenever you take damage, roll a d20. On a 10 or higher, you take only half damage. On a 1 or a 2, you take double damage. Otherwise, you take the damage as normal.',
});
const FATE = compileCard({
  id: 'ID_FMP_POWER_2990', name: 'Words of Protective Fate', usage: 'Daily', action: 'Minor Action', attackType: 'Close burst 5', keywords: 'Arcane',
  Target: 'You and each ally in burst',
  Effect: 'Until the end of the encounter, whenever a critical hit is scored on the target, you roll a d20. If you roll a 10 or higher, the attack hits but is not a critical hit.',
});
const FORTUNE = compileCard({
  id: 'ID_FMP_POWER_2971', name: 'Satire of Fortune', usage: 'Daily', action: 'Standard action', attackType: 'Ranged 10', keywords: 'Arcane, Implement, Psychic',
  Target: 'One creature', Attack: 'Charisma vs. Will', Hit: '2d8 + Charisma modifier psychic damage.', Miss: 'Half damage.',
  Effect: "The next time an ally misses the target with an attack during this encounter, you roll a d20 and replace the ally's attack roll with yours.",
});
const EVASION = compileCard({
  id: 'ID_FMP_POWER_5703', name: 'Satire of Evasion', usage: 'Daily', action: 'Standard action', attackType: 'Ranged 10', keywords: 'Arcane, Implement',
  Target: 'One creature', Attack: 'Charisma vs. Will',
  Hit: "2d6 + Charisma modifier damage, and the target is affected by your satire of evasion (save ends). While the target is affected by the satire, whenever an ally misses it with an attack, you can roll a d20 and replace the ally's die roll with yours.",
  Miss: "Half damage. Until the end of your next turn, whenever an ally misses the target with an attack, you can roll a d20 and replace the ally's die roll with yours.",
});

const tableOf = (d: PowerDef): Table => ((d.effect.find(e => e.kind === 'grantTrigger') as Grant).trigger.then.effects!.find(e => e.kind === 'rollTable')) as Table;
const resolved = (r: Runner) => r.log.map(e => e.body).filter(b => b.type === 'AttackResolved') as Array<{ targetId?: string; outcome?: string; rerolled?: boolean }>;
const damageTo = (r: Runner, id: string) => (r.log.map(e => e.body).filter(b => b.type === 'DamageApplied' && (b as { targetId?: string }).targetId === id) as Array<{ amount: number }>).map(b => b.amount);

/** A hero with the card, an orc beside it with a club (bonus `bonus`, 1d6+5 damage), the orc on the host. */
function duel(card: PowerDef, bonus = 10, extra: { ally?: boolean } = {}): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 80, defenses: { ac: 18, fort: 15, ref: 15, will: 15 }, powers: [card, mba(5, '1d8', { id: 'mba-h' })] }),
    ...(extra.ally ? [pc('ally', { pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: 25, maxHp: 80, defenses: { ac: 18, fort: 15, ref: 15, will: 15 }, powers: [mba(2, '1d8', { id: 'mba-a' })] })] : []),
    monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 300, controller: 'host', defenses: { ac: 16, fort: 15, ref: 15, will: 14 }, powers: [monsterAttack('Club', bonus, 'ac' as never, '1d6+5', { id: 'club' })] }),
  ] }));
  r.start();
  return r;
}

describe('O-GRAMMAR-E #1 — row bodies inside granted triggers', () => {
  it('compile: every row of the five cards carries its answer or a reroll; nothing noted', () => {
    for (const c of [DARK, FEY, FATE, FORTUNE, EVASION]) assert.deepEqual(c.notAutomated, [], c.def.name);
    assert.deepEqual(tableOf(DARK.def).rows.map(r => [r.min, r.max, r.answer]), [[1, 2, { damageBonus: 10 }], [10, 20, { totalConcealment: true }]]);
    assert.deepEqual(tableOf(DARK.def).rows[0].effects, [{ kind: 'condition', condition: 'weakened', duration: 'eont', who: 'self' }]);
    assert.deepEqual(tableOf(FEY.def).rows.map(r => r.answer), [{ doubleDamage: true }, { halveDamage: true }]);
    const fate = FATE.def.effect.find(e => e.kind === 'grantTrigger') as Grant;
    assert.equal(fate.who, 'target', 'each target holds it');
    assert.equal(fate.trigger.when, 'hit');
    assert.equal(fate.trigger.who, 'enemy');
    assert.equal(fate.trigger.filter?.critOnly, true);
    const fortune = FORTUNE.def.effect.find(e => e.kind === 'grantTrigger') as Grant;
    assert.deepEqual(fortune.trigger.then.effects, [{ kind: 'rerollAttack' }]);
    for (const list of [EVASION.def.hit, EVASION.def.miss]) {
      const g = list.find(e => e.kind === 'grantTrigger') as Grant;
      assert.deepEqual(g.trigger.then.effects, [{ kind: 'rerollAttack' }], 'Satire of Evasion: Hit and Miss lines');
    }
  });

  it('Dark Invocation: a 14 gives total concealment against that attack (-5) — the 18 misses; it ends with the attack', () => {
    const r = duel(DARK.def, 10);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: DARK.def.id });
    r.endTurn(); r.untilTurn('orc');
    // row roll 14 (10+), then the attack roll 10: 10 + 10 = 20 vs AC 18 hits without the -5, misses with it.
    r.d20(14, 10);
    r.do({ type: 'UsePower', actorId: 'orc', powerId: 'club', targetIds: ['hero'] });
    const last = resolved(r).filter(x => x.targetId === 'hero').pop()!;
    assert.equal(last.outcome, 'miss');
    const roll = r.log.map(e => e.body).filter(b => b.type === 'RollMade' && (b as { kind?: string }).kind === 'd20').pop() as { breakdown: Array<{ label: string; value: number }> };
    assert.ok(roll.breakdown.some(t => t.label === 'total concealment' && t.value === -5), JSON.stringify(roll.breakdown));
    assert.ok(!r.at('hero').conditions.some(c => c.kind === 'totallyConcealed'), 'gone once the attack is resolved');
  });

  it('Dark Invocation: a 2 gives the orc +10 damage on that hit and weakens the hero; a 5 does nothing', () => {
    for (const [die, bonus] of [[2, true], [5, false]] as const) {
      const r = duel(DARK.def, 30);
      r.do({ type: 'UsePower', actorId: 'hero', powerId: DARK.def.id });
      r.endTurn(); r.untilTurn('orc');
      r.d20(die, 10);
      r.die(6, 3);
      r.do({ type: 'UsePower', actorId: 'orc', powerId: 'club', targetIds: ['hero'] });
      assert.deepEqual(damageTo(r, 'hero'), [bonus ? 18 : 8], `die ${die}`);
      assert.equal(r.at('hero').conditions.some(c => c.kind === 'weakened'), bonus);
    }
  });

  it('Fey Invocation: a 15 halves the club\'s damage, a 1 doubles it, a 6 leaves it', () => {
    for (const [die, dealt] of [[15, 4], [1, 16], [6, 8]] as const) {
      const r = duel(FEY.def, 30);
      r.do({ type: 'UsePower', actorId: 'hero', powerId: FEY.def.id });
      r.endTurn(); r.untilTurn('orc');
      r.d20(10, die);
      r.die(6, 3);
      r.do({ type: 'UsePower', actorId: 'orc', powerId: 'club', targetIds: ['hero'] });
      assert.deepEqual(damageTo(r, 'hero'), [dealt], `die ${die}`);
    }
  });

  it('Words of Protective Fate: the orc\'s crit on the ally is a normal hit on a 12; a 4 lets the crit stand; the user\'s own crit rolls nothing', () => {
    for (const [die, out] of [[12, 'hit'], [4, 'crit']] as const) {
      const r = duel(FATE.def, 10, { ally: true });
      r.do({ type: 'UsePower', actorId: 'hero', powerId: FATE.def.id });
      assert.ok(r.at('ally').conditions.some(c => c.data?.trigger?.label === 'Words of Protective Fate'), 'the ally holds it');
      r.d20(20);
      r.do({ type: 'UsePower', actorId: 'hero', powerId: 'mba-h', targetIds: ['orc'] });
      assert.equal(resolved(r).filter(x => x.targetId === 'orc').pop()!.outcome, 'crit', "the hero's own crit stands");
      assert.ok(!r.log.some(e => e.body.type === 'RollMade' && (e.body as { label?: string }).label === 'Words of Protective Fate'), 'and rolls nothing');
      r.endTurn(); r.untilTurn('orc');
      r.d20(20, die);
      r.do({ type: 'UsePower', actorId: 'orc', powerId: 'club', targetIds: ['ally'] });
      const last = resolved(r).filter(x => x.targetId === 'ally').pop()!;
      assert.equal(last.outcome, out, `die ${die}`);
    }
  });

  it('Satire of Fortune: the ally\'s next miss on the target is rolled again and the new die stands; once only', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 50, powers: [{ ...FORTUNE.def, attack: { ...FORTUNE.def.attack!, bonus: 40 } } as PowerDef] }),
      pc('ally', { pos: { x: 5, y: 3, elev: 0 }, initiativeBonus: 25, maxHp: 40, powers: [mba(2, '1d8', { id: 'mba-a' })] }),
      monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 300, controller: 'host', defenses: { ac: 16, fort: 15, ref: 15, will: 14 } }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: FORTUNE.def.id, targetIds: ['orc'] });
    r.endTurn(); r.untilTurn('ally');
    r.d20(3, 18);
    r.do({ type: 'UsePower', actorId: 'ally', powerId: 'mba-a', targetIds: ['orc'] });
    const first = resolved(r).filter(x => x.targetId === 'orc').pop()!;
    assert.equal(first.outcome, 'hit', 'the 3 is replaced by the 18');
    assert.equal(first.rerolled, true);
  });
});

// ── Item 2: two-sided zones left, Rain Serpent's combat advantage, Hero's Beacon's printed shape ─────────────────────
/*
 * Prod text read Nov 6:
 * - ID_FMP_POWER_6948 Life and Death Struggle (Close burst 2, Zone), Effect: "Each ally within the burst can spend a healing surge.
 *   This burst creates a zone that lasts until the end of the encounter. While within the zone, you and your allies gain a +5 power
 *   bonus to death saves. Enemies within the zone cannot heal or regenerate."
 * - ID_FMP_POWER_14069 Summon Divine Presence (Close burst 5), Effect: "The burst creates a zone that lasts until the end of your
 *   next turn. While within the zone, enemies gain vulnerable 10 radiant and vulnerable 10 necrotic to your attacks. Depending on
 *   the deity you worship, the power creates an additional effect: Aurom: … Enemies that begin their turn in the zone are dazed
 *   until the start of their next turn. Haramathur: … allies gain a +2 bonus to AC and Fortitude. Enemies treat the zone as
 *   difficult terrain, and enemies that begin their turn in the zone are slowed until the start of their next turn. Laeris: …
 *   Nusemnee: … Sagawehn: The zone is filled with buzzing insects. While within the zone, enemies have a -2 penalty to attack
 *   rolls and to all defenses."
 * - ID_FMP_POWER_11823 Rain Serpent Elemental, Effect: "… Each enemy that starts its turn within the zone takes 2d8 lightning damage
 *   and grants combat advantage until the start of its next turn."
 * - ID_FMP_POWER_5504 Hero's Beacon, Effect: "The attack creates a zone of bright light in a burst 2 centered on the target. …"
 */
const LDS = compileCard({
  id: 'ID_FMP_POWER_6948', name: 'Life and Death Struggle', usage: 'Daily', action: 'Standard action', attackType: 'Close burst 2', keywords: 'Healing, Primal, Zone',
  Effect: 'Each ally within the burst can spend a healing surge. This burst creates a zone that lasts until the end of the encounter. While within the zone, you and your allies gain a +5 power bonus to death saves. Enemies within the zone cannot heal or regenerate.',
});
const SDP_TEXT = 'The burst creates a zone that lasts until the end of your next turn. While within the zone, enemies gain vulnerable 10 radiant and vulnerable 10 necrotic to your attacks. Depending on the deity you worship, the power creates an additional effect: Aurom: The zone is filled with a mind-numbing gloom. Enemies that begin their turn in the zone are dazed until the start of their next turn. Haramathur: Those within the zone take on the semblance of stone. While within the zone, allies gain a +2 bonus to AC and Fortitude. Enemies treat the zone as difficult terrain, and enemies that begin their turn in the zone are slowed until the start of their next turn. Laeris: The zone is filled with a magical mist. Enemies treat the zone as heavily obscured to all senses, including blindsight and tremorsense. Nusemnee: Pulsing light illuminates the zone. While within the zone, allies gain a +2 power bonus to saving throws and can use second wind as a minor action (or as a free action if they can use second wind as a minor action normally). Sagawehn: The zone is filled with buzzing insects. While within the zone, enemies have a -2 penalty to attack rolls and to all defenses.';
const SDP = compileCard({ id: 'ID_FMP_POWER_14069', name: 'Summon Divine Presence', usage: 'Encounter', action: 'Minor Action', attackType: 'Close burst 5', keywords: 'Divine, Zone', Effect: SDP_TEXT });
const RAIN = compileCard({
  id: 'ID_FMP_POWER_11823', name: 'Rain Serpent Elemental', usage: 'Daily', action: 'Standard action', attackType: 'Area burst 2 within 10', keywords: 'Healing, Implement, Lightning, Primal, Zone',
  Target: 'Each enemy in burst', Attack: 'Wisdom vs. Reflex', Hit: '2d8 + Wisdom modifier lightning damage, and the target is dazed (save ends).',
  Effect: 'The burst creates a zone that lasts until the end of your next turn. You can move the zone 4 squares as a move action. All squares within the zone are lightly obscured. Bloodied allies who start their turn within the zone gain regain 10 hit points. Each enemy that starts its turn within the zone takes 2d8 lightning damage and grants combat advantage until the start of its next turn.',
  'Sustain Minor': 'The zone persists.',
} as never);
const BEACON = compileCard({
  id: 'ID_FMP_POWER_5504', name: "Hero's Beacon", usage: 'Daily', action: 'Standard action', attackType: 'Melee weapon', keywords: 'Arcane, Healing, Radiant, Weapon, Zone',
  Target: 'One creature', Attack: 'Charisma vs. AC', Hit: '4[W] + Charisma modifier radiant damage.',
  Effect: 'The attack creates a zone of bright light in a burst 2 centered on the target. The zone lasts until the end of the encounter. When the target moves, the zone moves with it, remaining centered on it. Any ally who starts his or her turn within the zone regains hit points equal to your Charisma modifier. Any enemy that starts its turn within the zone takes 10 radiant damage.',
});

type Zone = Extract<Effect, { kind: 'zone' }>;

describe('O-GRAMMAR-E #2 — two-sided zones left', () => {
  it('Life and Death Struggle: +5 to death saves for you and your allies inside; enemies inside cannot heal; nothing noted', () => {
    assert.deepEqual(LDS.notAutomated, []);
    const z = LDS.def.effect.find(e => e.kind === 'zone') as Zone;
    assert.deepEqual(z.effects.whileInside, [{ kind: 'modifier', modifier: { source: 'power', applies: 'save', type: 'power', value: 5, predicate: { kind: 'keyword', any: ['death'] } }, duration: 'encounter' }]);
    assert.equal(z.effects.filters?.whileInside, 'allyOrSelf');
    assert.deepEqual(z.sides?.[0].whileInside, [{ kind: 'condition', condition: 'noHealing', duration: 'encounter' }]);
    assert.equal(z.sides?.[0].filters?.whileInside, 'enemy');
  });

  it('Life and Death Struggle in play: the dying ally inside saves at +5 (a 6 is 11, no failure); the orc inside cannot regain hit points', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 50, powers: [LDS.def] }),
      pc('ally', { pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: 25, maxHp: 40 }),
      monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 60, controller: 'host' }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: LDS.def.id });
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'ally', hp: 0 });
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'noHealing'), 'the orc inside cannot heal');
    r.endTurn();
    r.d20(6);
    r.endTurn();
    const save = r.log.map(e => e.body).filter(b => b.type === 'RollMade' && (b as { kind?: string }).kind === 'death').pop() as { value: number; natural: number };
    assert.equal(save.natural, 6);
    assert.equal(save.value, 11, 'the +5 power bonus');
    assert.equal(r.at('ally').status.deathFailures, 0);
  });

  it("Summon Divine Presence: one zone per deity, the use picks one; the vulnerabilities answer the user's attacks only", () => {
    const ch = SDP.def.effect[0] as Extract<Effect, { kind: 'choose' }>;
    assert.equal(ch.kind, 'choose');
    assert.deepEqual(ch.options!.map(o => o.label), ['Aurom', 'Haramathur', 'Laeris', 'Nusemnee', 'Sagawehn']);
    const zoneOf = (i: number) => ch.options![i].then.find(e => e.kind === 'zone') as Zone;
    // Aurom: the daze is a start-of-turn tick, nothing else rides along.
    assert.deepEqual(zoneOf(0).effects.onStartTurn, [{ kind: 'condition', condition: 'dazed', duration: 'sont' }]);
    assert.ok(!(zoneOf(0).effects.whileInside ?? []).some(e => e.kind === 'condition' || e.kind === 'modifier'), 'no slow, daze or -2 while inside');
    for (const v of (zoneOf(0).effects.whileInside ?? []).filter(e => e.kind === 'vulnerable')) assert.deepEqual((v as { scope?: unknown }).scope, { attacker: 'source' });
    // Haramathur: slow on the tick, allies +2 AC/Fort.
    assert.deepEqual(zoneOf(1).effects.onStartTurn, [{ kind: 'condition', condition: 'slowed', duration: 'sont' }]);
    assert.ok(zoneOf(1).sides?.some(s => s.whileInside?.some(e => e.kind === 'defenseBonus')));
    // Sagawehn: -2 to attack rolls AND all defenses (the defence half had been dropped silently).
    assert.ok(zoneOf(4).effects.whileInside!.some(e => e.kind === 'defenseBonus' && e.value === -2 && e.which === 'all'));
    // What stays by hand: the flavor lines and Nusemnee's saves / second wind.
    assert.ok(SDP.notAutomated.some(n => /second wind as a minor action/.test(n)));
  });

  it("Summon Divine Presence in play (Aurom, the engine's pick): the orc inside is not dazed at once; its own turn starts dazed", () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 50, powers: [SDP.def] }),
      monster('orc', { pos: { x: 5, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200, controller: 'host' }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: SDP.def.id });
    assert.ok(!r.at('orc').conditions.some(c => c.kind === 'dazed'), 'not dazed while merely inside');
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'vulnerable'), 'vulnerable while inside');
    r.endTurn();
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'dazed'), 'dazed at the start of its turn');
  });

  it('Rain Serpent Elemental: the enemy that starts its turn inside grants combat advantage until the start of its next turn (its tick, not the zone)', () => {
    assert.deepEqual(RAIN.notAutomated, []);
    const z = RAIN.def.effect.find(e => e.kind === 'zone') as Zone;
    assert.equal(z.effects.grantCA, undefined, 'no while-inside grant');
    assert.deepEqual(z.sides?.[0].onStartTurn?.[1], { kind: 'grantCA', duration: 'sotnt' });
  });

  it("Hero's Beacon: the zone is a burst 2 on the target that follows it", () => {
    const z = BEACON.def.effect.find(e => e.kind === 'zone') as Zone;
    assert.deepEqual(z.shape, { kind: 'closeBurst', size: 2 });
    assert.equal(z.anchor, 'target');
    assert.equal(z.follows, 'target');
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 50, abilities: { str: 10, con: 10, dex: 10, int: 10, wis: 10, cha: 16 }, powers: [{ ...BEACON.def, attack: { ...BEACON.def.attack!, bonus: 40 } } as PowerDef] }),
      monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200, controller: 'host' }),
      monster('gob', { pos: { x: 6, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200, controller: 'host' }),
    ] }));
    r.start();
    r.d20(19);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: BEACON.def.id, targetIds: ['orc'] });
    const zone = Object.values((r.state as unknown as { zones?: Record<string, { label?: string; cells: string[] }> }).zones ?? {}).find(x => x.label === "Hero's Beacon");
    assert.ok(zone, 'the zone is laid');
    assert.equal(zone!.cells.length, 25, 'a burst 2 (5 x 5)');
    assert.ok(zone!.cells.includes('6,3'), `reaches the goblin two squares from the orc (${zone!.cells.join(' ')})`);
  });
});

// ── Item 3: Shadow Mire's leaving roll, Herald the Storm Unleashed's leaving damage, Shade Twin's damage share ─────────
/*
 * Prod text read Nov 6:
 * - ID_FMP_POWER_13896 Shadow Mire (Area burst 2 within 20, Zone), Effect: "The burst creates a zone that lasts until the end of the
 *   encounter. Any creature that tries to leave the zone must roll a d20. On a 10 or higher, it cannot leave the zone during its
 *   current turn and its movement ends. Any creature that ends its turn in the zone takes 10 necrotic damage."
 * - ID_FMP_POWER_7188 Herald the Storm Unleashed, Effect: "… Any creature that begins its turn within the zone takes 5 lightning
 *   damage. Any creature that leaves the zone takes 5 thunder damage. …" (the leaving damage had landed at every turn's start).
 * - ID_FMP_POWER_13880 Shade Twin (Daily, Minor), Effect: "You adopt the target's appearance until the end of your next turn. …
 *   Whenever you take damage while you have adopted the target's appearance, the target takes psychic damage equal to half the
 *   damage you take. Whenever the target takes damage from this effect, roll a d20. On a 10 or higher, the effect ends."
 *   Sustain Minor: "The effect persists until the end of your next turn."
 */
const MIRE = compileCard({
  id: 'ID_FMP_POWER_13896', name: 'Shadow Mire', usage: 'Daily', action: 'Standard Action', attackType: 'Area burst 2 within 20', keywords: 'Arcane, Implement, Necrotic, Shadow, Zone',
  Target: 'Each enemy in the burst', Attack: 'Charisma vs. Reflex', Hit: '3d8 + Charisma modifier necrotic damage, and the target is slowed (save ends).', Miss: 'Half damage, and the target is slowed (save ends).',
  Effect: 'The burst creates a zone that lasts until the end of the encounter. Any creature that tries to leave the zone must roll a d20. On a 10 or higher, it cannot leave the zone during its current turn and its movement ends. Any creature that ends its turn in the zone takes 10 necrotic damage.',
});
const HERALD = compileCard({
  id: 'ID_FMP_POWER_7188', name: 'Herald the Storm Unleashed', usage: 'Daily', action: 'Standard action', attackType: 'Area burst 1 within 10', keywords: 'Lightning, Primal, Thunder, Zone',
  Target: 'Each creature in burst', Attack: 'Wisdom vs. Fortitude', Hit: '3d6 + Wisdom modifier lightning and thunder damage, and you slide the target 2 squares.',
  Effect: 'The burst creates a zone of lightning and thunder that lasts until the end of your next turn. Any creature that begins its turn within the zone takes 5 lightning damage. Any creature that leaves the zone takes 5 thunder damage. As a move action, you can move the zone 5 squares.',
  'Sustain Minor': 'The zone persists.',
} as never);
const SHADE = compileCard({
  id: 'ID_FMP_POWER_13880', name: 'Shade Twin', usage: 'Daily', action: 'Minor Action', attackType: 'Close burst 5', keywords: 'Arcane, Illusion, Psychic, Shadow',
  Target: 'One creature in the burst',
  Effect: "You adopt the target's appearance until the end of your next turn. Creatures that observe you using this power are aware that you have done so. You gain a +5 power bonus to Bluff checks related to mimicking the target. Whenever you take damage while you have adopted the target's appearance, the target takes psychic damage equal to half the damage you take. Whenever the target takes damage from this effect, roll a d20. On a 10 or higher, the effect ends.",
  'Sustain Minor': 'The effect persists until the end of your next turn.',
} as never);

describe('O-GRAMMAR-E #3 — leaving a zone, the damage share', () => {
  it('compile: Shadow Mire holds on a d20 of 10+; Herald\'s thunder is the leaving step\'s; Shade Twin shares half; nothing of them noted', () => {
    const mire = MIRE.def.effect.find(e => e.kind === 'zone') as Zone;
    assert.deepEqual(mire.effects.leaveHold, { die: 20, min: 10 });
    assert.ok(!MIRE.notAutomated.some(n => /leave the zone/i.test(n)), JSON.stringify(MIRE.notAutomated));
    const herald = HERALD.def.effect.find(e => e.kind === 'zone') as Zone;
    assert.deepEqual(herald.effects.onLeave, [{ kind: 'damage', damage: { dice: '5', type: ['thunder'], auto: true } }]);
    assert.ok(!herald.effects.onStartTurn!.some(e => e.kind === 'damage' && e.damage.type?.includes('thunder')), 'no thunder at the turn start');
    const g = SHADE.def.effect.find(e => e.kind === 'grantTrigger') as Grant;
    assert.equal(g.trigger.when, 'takesDamage');
    assert.deepEqual(g.trigger.then.effects, [{ kind: 'echoDamage', of: 'triggeringAttack', half: true, who: 'target', type: ['psychic'], endRoll: { die: 20, min: 10 } }]);
    // 0.8.353 (merged with O-GRAMMAR-D): Shade Twin prints "Sustain Minor: The effect persists", so the grant carries the sustain
    // clock (it was 'eont' when this lane pinned it; O-GRAMMAR-D's persist-only Sustain reading landed first).
    assert.deepEqual(g.duration, { kind: 'sustained', action: 'minor' });
    assert.ok(!SHADE.notAutomated.some(n => /half the damage you take|effect ends$|roll a d20/i.test(n)), JSON.stringify(SHADE.notAutomated));
  });

  function inMire(): Runner {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 1, y: 1, elev: 0 }, initiativeBonus: 30, maxHp: 50, powers: [{ ...MIRE.def, attack: { ...MIRE.def.attack!, bonus: -40 } } as PowerDef] }),
      pc('ally', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 25, maxHp: 40, speed: 6 } as never),
      monster('far', { pos: { x: 14, y: 14, elev: 0 }, initiativeBonus: 0, maxHp: 100, controller: 'host' }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: MIRE.def.id, targetIds: [], origin: cell(5, 5) } as never);
    r.endTurn();
    return r;
  }

  it('Shadow Mire in play: a 12 refuses the step out (the move ends, and a second try this turn is refused unrolled); a 5 lets the ally leave', () => {
    const r = inMire();
    const zone = Object.values((r.state as unknown as { zones: Record<string, { label: string; cells: string[] }> }).zones).find(z => z.label === 'Shadow Mire');
    assert.ok(zone?.cells.includes('5,5') && zone.cells.includes('7,5') && !zone.cells.includes('8,5'), JSON.stringify(zone?.cells));
    r.d20(12);
    r.do({ type: 'Move', actorId: 'ally', path: pathTo(cell(5, 5), cell(9, 5)), mode: 'walk' } as never);
    assert.deepEqual([r.at('ally').pos.x, r.at('ally').pos.y], [7, 5], 'stopped on the zone\'s last square');
    const again = r.tryDo({ type: 'Move', actorId: 'ally', path: pathTo(cell(7, 5), cell(9, 5)), mode: 'walk' } as never);
    assert.deepEqual([r.at('ally').pos.x, r.at('ally').pos.y], [7, 5], `held for the turn (${JSON.stringify(again).slice(0, 80)})`);
    const r2 = inMire();
    r2.d20(5);
    r2.do({ type: 'Move', actorId: 'ally', path: pathTo(cell(5, 5), cell(9, 5)), mode: 'walk' } as never);
    assert.deepEqual([r2.at('ally').pos.x, r2.at('ally').pos.y], [9, 5]);
  });

  it('Herald the Storm Unleashed in play: leaving the zone costs 5 thunder; staying in it does not', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 1, y: 1, elev: 0 }, initiativeBonus: 30, maxHp: 50, powers: [{ ...HERALD.def, attack: { ...HERALD.def.attack!, bonus: -40 } } as PowerDef] }),
      pc('ally', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 25, maxHp: 40 }),
      monster('far', { pos: { x: 14, y: 14, elev: 0 }, initiativeBonus: 0, maxHp: 100, controller: 'host' }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: HERALD.def.id, targetIds: [], origin: cell(5, 5) } as never);
    r.endTurn();
    const hp = r.at('ally').hp;
    r.do({ type: 'Move', actorId: 'ally', path: pathTo(cell(5, 5), cell(6, 5)), mode: 'walk' } as never);
    assert.equal(r.at('ally').hp, hp, 'a step within the zone');
    r.do({ type: 'Move', actorId: 'ally', path: pathTo(cell(6, 5), cell(8, 5)), mode: 'walk' } as never);
    assert.equal(r.at('ally').hp, hp - 5, 'the step out');
  });

  it('Shade Twin in play: the club\'s 8 on the user deals 4 psychic to the target; a 12 then ends the effect, a 4 keeps it', () => {
    for (const [die, ends] of [[12, true], [4, false]] as const) {
      const r = runner(encounter({ combatants: [
        pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 80, powers: [SHADE.def] }),
        monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 100, controller: 'host', powers: [monsterAttack('Club', 30, 'ac' as never, '1d6+5', { id: 'club' })] }),
      ] }));
      r.start();
      r.do({ type: 'UsePower', actorId: 'hero', powerId: SHADE.def.id, targetIds: ['orc'] });
      r.endTurn(); r.untilTurn('orc');
      r.d20(10, die);
      r.die(6, 3);
      r.do({ type: 'UsePower', actorId: 'orc', powerId: 'club', targetIds: ['hero'] });
      assert.equal(r.at('hero').hp, 72);
      assert.equal(r.at('orc').hp, 96, 'half of 8, psychic, on the target');
      assert.equal(r.at('hero').conditions.some(c => c.data?.trigger?.label === 'Shade Twin'), !ends, `die ${die}`);
    }
  });
});

// ── Item 5: the standing bonuses left noted ───────────────────────────────────────────────────────────────────────────
/*
 * Prod text read Nov 6 (heroic4e.com/api/entries/<id>, the description):
 * - ID_FMP_FEAT_582 Enhanced Font of Life: "You gain a +1 bonus to saving throws granted by your Font of Life."
 *   ID_FMP_CLASS_FEATURE_1280 Font of Life: "At the start of your turn, you can make a saving throw against one effect that a save can
 *   end. …"
 * - ID_FMP_FEAT_3623 Monastic Vampire: "… When you spend a healing surge, you gain a +2 bonus to speed and a +4 bonus to all defenses
 *   against opportunity attacks. These bonuses last until the end of your next turn."
 * - ID_FMP_FEAT_2800 Swift Rider: "You gain a +1 feat bonus to your speed and a +2 feat bonus to the speed of any mount you are riding."
 * - ID_FMP_CLASS_FEATURE_4434 Level 10 The Sentinel Marshal Feature: "You gain a +2 bonus to saving throws against effects your
 *   marshal's quarry imposes on you." / ID_FMP_POWER_16374 Marshal's Interdiction, Effect: "… In addition, you designate the enemy as
 *   your marshal's quarry until the end of the encounter."
 * - ID_FMP_FEAT_3554 Seasoned Veteran: "You gain a +1 feat bonus to initiative checks and to saving throws against fear effects. This
 *   bonus increases by 1 for each ally within 5 squares of you who also has this feat (maximum +5)."
 */
import { compileFeature, triggerRewritesFrom } from '../../src/combat/compileFeature.js';
import { speedFor } from '../../src/combat/engine/movement.js';
import { initiativeBonusOf } from '../../src/combat/engine/turns.js';

const ABIL = { str: 12, con: 12, dex: 12, int: 12, wis: 14, cha: 12 };
const feat = (name: string, text: string, extra: Record<string, unknown> = {}) => compileFeature({ id: name, name, kind: 'feat', text, level: 11 } as never, { level: 11, abilities: ABIL, className: null, ...extra } as never);

describe('O-GRAMMAR-E #5 — the standing bonuses', () => {
  it('Enhanced Font of Life: +1 on the save Font of Life grants; the feat\'s sentence is a rewrite (automated)', () => {
    const efl = feat('Enhanced Font of Life', 'You gain a +1 bonus to saving throws granted by your Font of Life.');
    assert.deepEqual(efl.notAutomated, []);
    const rw = triggerRewritesFrom([{ name: 'Enhanced Font of Life', text: 'You gain a +1 bonus to saving throws granted by your Font of Life.' }]);
    const fol = compileFeature({ id: 'fol', name: 'Font of Life', kind: 'classFeature', text: 'At the start of your turn, you can make a saving throw against one effect that a save can end.', level: 11 } as never,
      { level: 11, abilities: ABIL, className: null, triggerRewrites: rw } as never);
    assert.deepEqual(fol.triggers[0].then.effects, [{ kind: 'save', who: 'self', bonus: 1 }]);
  });

  it('Monastic Vampire: spending a surge gives +2 speed and +4 to all defenses against opportunity attacks until the end of the next turn', () => {
    const mv = feat('Monastic Vampire', 'Once per encounter, when your monk encounter attack power hits at least one enemy, you gain a healing surge.\tWhen you spend a healing surge, you gain a +2 bonus to speed and a +4 bonus to all defenses against opportunity attacks. These bonuses last until the end of your next turn.');
    assert.ok(!mv.notAutomated.some(n => /speed/.test(n)), JSON.stringify(mv.notAutomated));
    const t = mv.triggers.find(x => x.when === 'spentHealingSurge')!;
    assert.ok(t, JSON.stringify(mv.triggers));
    const r = runner(encounter({ combatants: [
      pc('monk', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 50, speed: 6, triggers: [t] } as never),
      monster('orc', { pos: { x: 9, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 50, controller: 'host' }),
    ] }));
    r.start();
    assert.equal(speedFor(r.at('monk'), 'walk'), 6);
    r.at('monk').hp = 20;
    r.do({ type: 'SecondWind', actorId: 'monk' } as never);
    assert.equal(speedFor(r.at('monk'), 'walk'), 8, 'the +2 speed');
    assert.ok(r.at('monk').conditions.some(c => c.kind === 'defenseBonus' && (c.data as { against?: { opportunity?: boolean } } | undefined)?.against?.opportunity), JSON.stringify(r.at('monk').conditions.map(c => [c.kind, c.data])));
  });

  it('Swift Rider: the +1 to your own speed stands; the mount\'s +2 stays noted (mounts are not modelled)', () => {
    const sr = feat('Swift Rider', 'You gain a +1 feat bonus to your speed and a +2 feat bonus to the speed of any mount you are riding.');
    assert.deepEqual(sr.modifiers.filter(m => m.applies === 'speed' && m.predicate.kind === 'always').map(m => m.value), [1]);
    assert.ok(sr.notAutomated.some(n => /of any mount you are riding/.test(n)));
  });

  it("Sentinel Marshal: Marshal's Interdiction marks its quarry; the level-10 save bonus holds against that creature's effects only", () => {
    const sm = compileFeature({ id: 'sm', name: 'Level 10 The Sentinel Marshal Feature', kind: 'classFeature', text: "You gain a +2 bonus to saving throws against effects your marshal's quarry imposes on you.", level: 11 } as never, { level: 11, abilities: ABIL, className: null } as never);
    assert.deepEqual(sm.notAutomated, []);
    assert.deepEqual(sm.modifiers[0].predicate, { kind: 'target.affectedBy', label: "marshal's quarry" });
    const MI = compileCard({ id: 'ID_FMP_POWER_16374', name: "Marshal's Interdiction", usage: 'Encounter', action: 'No Action', attackType: 'Special', keywords: 'Fear',
      Trigger: 'You hit an enemy with an attack.', Target: 'The enemy you hit',
      Effect: 'The target is immobilized until the end of your next turn. You also mark the target until you end your turn without hitting or missing it with an attack. In addition, you designate the enemy as your marshal\'s quarry until the end of the encounter.' });
    assert.deepEqual(MI.notAutomated, []);
    assert.ok(MI.def.effect.some(e => e.kind === 'affectedBy' && e.label === "marshal's quarry" && e.duration === 'encounter'));
  });

  it('Seasoned Veteran: +1 initiative per ally within 5 squares who also has the feat (the feat\'s own +1 is apart); a far ally does not count', () => {
    const sv = feat('Seasoned Veteran', 'You gain a +1 feat bonus to initiative checks and to saving throws against fear effects. This bonus increases by 1 for each ally within 5 squares of you who also has this feat (maximum +5).');
    assert.deepEqual(sv.notAutomated, []);
    assert.ok(sv.features.includes('seasonedVeteran'));
    const allies = sv.modifiers.filter(m => m.per === 'alliesWithFeature');
    assert.deepEqual(allies.map(m => [m.applies, m.perRange, m.perMax]), [['initiative', 5, 4], ['save', 5, 4]]);
    const r = runner(encounter({ combatants: [
      pc('vet', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 50, modifiers: sv.modifiers, features: sv.features } as never),
      pc('near', { pos: { x: 6, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 50, features: ['seasonedVeteran'] } as never),
      pc('far', { pos: { x: 12, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 50, features: ['seasonedVeteran'] } as never),
      pc('plain', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 50 }),
      monster('orc', { pos: { x: 14, y: 14, elev: 0 }, initiativeBonus: 0, maxHp: 50, controller: 'host' }),
    ] }));
    r.start();
    // vet: its own +1 (feat) and +1 for 'near'; 'far' is 9 squares away, 'plain' has no feat.
    const ctx = { s: r.state, living: () => Object.values(r.state.combatants).filter(c => !c.status.dead), note: () => {} } as never;
    assert.equal(initiativeBonusOf(ctx, r.at('vet'), true), 2);
    assert.equal(initiativeBonusOf(ctx, r.at('near'), true), 0, "near holds the flag but not the feat's modifiers");
  });
});

// ── Item 6: the forced-move cards ─────────────────────────────────────────────────────────────────────────────────────
/*
 * Prod text read Nov 6: ID_FMP_POWER_5706 Corralling Song (Daily, Standard), Hit: "2d6 + Charisma modifier psychic damage. If the
 * target is not adjacent to an enemy, you can slide the target 3 squares to a space that must be adjacent to an enemy." Miss: "Half
 * damage. If the target is not adjacent to an enemy, you can slide it 1 square to a space that must be adjacent to an enemy." Effect:
 * "Each target that is adjacent to an enemy after this attack is resolved takes 10 psychic damage at the end of its turn if it is not
 * adjacent to an enemy at that time (save ends)." — the Effect line had compiled to 10 psychic damage on every target at once.
 */
const CORRAL = compileCard({
  id: 'ID_FMP_POWER_5706', name: 'Corralling Song', usage: 'Daily', action: 'Standard action', attackType: 'Area burst 1 within 10', keywords: 'Arcane, Implement, Psychic',
  Target: 'Each enemy in burst', Attack: 'Charisma vs. Will',
  Hit: '2d6 + Charisma modifier psychic damage. If the target is not adjacent to an enemy, you can slide the target 3 squares to a space that must be adjacent to an enemy.',
  Miss: 'Half damage. If the target is not adjacent to an enemy, you can slide it 1 square to a space that must be adjacent to an enemy.',
  Effect: 'Each target that is adjacent to an enemy after this attack is resolved takes 10 psychic damage at the end of its turn if it is not adjacent to an enemy at that time (save ends).',
});

describe('O-GRAMMAR-E #6 — forced moves', () => {
  it('Corralling Song: nothing noted; no damage lands at once from the Effect line', () => {
    assert.deepEqual(CORRAL.notAutomated, []);
    assert.ok(!CORRAL.def.effect.some(e => e.kind === 'damage'), JSON.stringify(CORRAL.def.effect));
  });

  it('Corralling Song in play: the lone orc is slid beside the ally; it takes 10 psychic at its turn end only once nobody hostile is beside it', () => {
    const r = runner(encounter({ combatants: [
      pc('bard', { pos: { x: 1, y: 1, elev: 0 }, initiativeBonus: 30, maxHp: 50, abilities: { str: 10, con: 10, dex: 10, int: 10, wis: 10, cha: 10 }, powers: [{ ...CORRAL.def, attack: { ...CORRAL.def.attack!, bonus: 40 } } as PowerDef] }),
      pc('ally', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 25, maxHp: 50 }),
      monster('orc', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 100, controller: 'host' }),
    ] }));
    r.start();
    r.d20(15);
    r.die(6, 3, 3);
    r.do({ type: 'UsePower', actorId: 'bard', powerId: CORRAL.def.id, targetIds: ['orc'], origin: cell(9, 5) } as never);
    assert.equal(r.at('orc').hp, 94, 'the hit\'s 6, nothing more on the use');
    const o = r.at('orc').pos;
    assert.ok(Math.max(Math.abs(o.x - 6), Math.abs(o.y - 5)) <= 1, `slid beside the ally (${o.x},${o.y})`);
    assert.ok(r.at('orc').conditions.some(c => c.data?.trigger?.label === 'Corralling Song'), 'the tick is on the orc');
    r.untilTurn('orc');
    r.d20(5);
    r.endTurn();
    assert.equal(r.at('orc').hp, 94, 'still beside the ally at its turn end: no damage');
    r.untilTurn('orc');
    r.state.combatants.orc.pos = { x: 12, y: 9, elev: 0 } as never;
    r.d20(5);
    const n = r.log.length;
    r.endTurn();
    if (process.env.OGE_DBG) for (const e of r.log.slice(n)) console.log(JSON.stringify(e.body).slice(0, 220));
    assert.equal(r.at('orc').hp, 84, 'alone at its turn end: 10 psychic');
  });
});

// ── Item 7: the qualified "must be active" windows ────────────────────────────────────────────────────────────────────
/*
 * Prod text (heroic4e.com/api/entries, read Nov 6): ID_FMP_POWER_11413 Rune of Judgment's Levy, Effect: "You mark the target until
 * the end of the encounter. Until the mark ends, you can use the Judgment's Levy Attack power against the target."
 * ID_FMP_POWER_13685 Infernal Transformation, Effect: "Until the end of the encounter, you gain both immunity to fire and a +4 power
 * bonus to the damage rolls of melee attacks. In addition, you can use the secondary power once per round." Its secondary power's
 * Requirement names the parent ("The power Infernal Transformation must be active in order to use this power").
 */
import { evalPredicate } from '../../src/combat/modifiers.js';

const LEVY_E = compileCard({
  id: 'ID_FMP_POWER_11413', name: "Rune of Judgment's Levy", usage: 'Daily', action: 'Standard action', attackType: 'Melee weapon', keywords: 'Divine, Weapon',
  Target: 'One creature', Attack: 'Strength vs. Reflex', Hit: '2[W] + Strength modifier damage.', Miss: 'Half damage.',
  Effect: "You mark the target until the end of the encounter. Until the mark ends, you can use the Judgment's Levy Attack power against the target.",
}).def;
const LEVY_CHILD = compileCard({
  id: 'ID_FMP_POWER_11414', name: "Judgment's Levy Attack", usage: 'Daily', action: 'Immediate Interrupt', attackType: 'Close burst 5', keywords: 'Divine, Weapon',
  Trigger: "The target makes an attack that doesn't include you as a target", Attack: 'Strength vs. Will', Hit: '1[W] damage.',
  Requirement: "The power Rune of Judgment's Levy must be active in order to use this power.",
}).def;
const INFERNAL = compileCard({
  id: 'ID_FMP_POWER_13685', name: 'Infernal Transformation', usage: 'Daily', action: 'Minor action', attackType: 'Personal', keywords: 'Arcane, Fire, Polymorph',
  Effect: 'Until the end of the encounter, you gain both immunity to fire and a +4 power bonus to the damage rolls of melee attacks. In addition, you can use the secondary power once per round.',
}).def;
const INFERNAL_CHILD = compileCard({
  id: 'ID_FMP_POWER_13686', name: 'Infernal Transformation (Secondary Power)', usage: 'At-Will', action: 'Standard action', attackType: 'Melee 1', keywords: 'Arcane, Fire',
  Target: 'One creature', Attack: 'Charisma vs. Reflex', Hit: '1d8 fire damage.',
  Requirement: 'The power Infernal Transformation must be active in order to use this power.',
}).def;

describe('O-GRAMMAR-E #7 — the qualifiers of "must be active" windows the engine tracks', () => {
  const judgeE = (r: Runner, child: PowerDef, target: string | null = null) => evalPredicate(child.requires!, { state: r.state, attacker: r.at('hero'), target: target ? r.at(target) : null } as never);

  it("Judgment's Levy: \"against the target\" — allowed against the marked parent's target, refused against another; the seat's call with no target named", () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [LEVY_E, LEVY_CHILD], level: 11 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
      monster('gob', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: LEVY_E.id, targetIds: ['orc'] } as never);
    assert.equal(judgeE(r, LEVY_CHILD, 'orc').applies, true);
    const v = judgeE(r, LEVY_CHILD, 'gob');
    assert.equal(v.applies, false);
    assert.match(v.reason, /only against orc/);
    assert.equal(judgeE(r, LEVY_CHILD).applies, 'manual');
  });

  it('Infernal Transformation: "once per round" — the secondary power is refused after its use this round, allowed again next round', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [INFERNAL, { ...INFERNAL_CHILD, attack: { ...INFERNAL_CHILD.attack!, bonus: 30 } } as PowerDef], level: 11 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, controller: 'host' }),
    ] }));
    r.start();
    assert.equal(judgeE(r, INFERNAL_CHILD).applies, false, 'not used yet');
    r.do({ type: 'UsePower', actorId: 'hero', powerId: INFERNAL.id } as never);
    assert.equal(judgeE(r, INFERNAL_CHILD).applies, true);
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: INFERNAL_CHILD.id, targetIds: ['orc'] } as never);
    const v = judgeE(r, INFERNAL_CHILD);
    assert.equal(v.applies, false);
    assert.match(v.reason, /already used this round/);
    r.endTurn(); r.untilTurn('hero');
    assert.equal(judgeE(r, INFERNAL_CHILD).applies, true, 'a new round');
  });
});

// ── Item 8: Sanctified Touch's two sentences ──────────────────────────────────────────────────────────────────────────
/*
 * Prod text read Nov 6: ID_FMP_CLASS_FEATURE_1859 Sanctified Touch: "When you enable a creature adjacent to you to spend a healing
 * surge, the recipient can also make a saving throw. When you grant a saving throw to a creature adjacent to you, that creature can
 * also spend a healing surge. When you use the Heal skill, any creature you grant a saving throw or stabilize with a successful Heal
 * check can spend a healing surge."
 */
const SANCTIFIED_TEXT = 'When you enable a creature adjacent to you to spend a healing surge, the recipient can also make a saving throw. When you grant a saving throw to a creature adjacent to you, that creature can also spend a healing surge. When you use the Heal skill, any creature you grant a saving throw or stabilize with a successful Heal check can spend a healing surge.';

describe('O-GRAMMAR-E #8 — Sanctified Touch', () => {
  const st = compileFeature({ id: 'ID_FMP_CLASS_FEATURE_1859', name: 'Sanctified Touch', kind: 'classFeature', text: SANCTIFIED_TEXT, level: 21 } as never, { level: 21, abilities: ABIL, className: null } as never);
  const PRAYER = power({ name: 'Prayer of Release', id: 'prayer', action: 'minor', usage: { kind: 'encounter' }, area: { kind: 'melee', reach: 1 } as never, targets: { count: 'one', filter: 'ally' } as never, effect: [{ kind: 'save', who: 'target' }] } as never);
  const MEND = power({ name: 'Mending Word', id: 'mend', action: 'minor', usage: { kind: 'encounter' }, area: { kind: 'melee', reach: 1 } as never, targets: { count: 'one', filter: 'ally' } as never, effect: [{ kind: 'heal', surge: true, who: 'target' }] } as never);

  function party(): Runner {
    const r = runner(encounter({ combatants: [
      pc('cleric', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 80, level: 21, skills: { Heal: 30 }, powers: [PRAYER, MEND], triggers: st.triggers } as never),
      pc('ally', { pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: 25, maxHp: 80, surges: 5 }),
      monster('orc', { pos: { x: 12, y: 12, elev: 0 }, initiativeBonus: 0, maxHp: 50, controller: 'host' }),
    ] }));
    r.start();
    r.at('ally').hp = 30;
    r.state.combatants.ally.conditions.push({ id: 'fx-slow', kind: 'slowed', sourceId: 'orc', sourceLabel: 'a slow', duration: { kind: 'saveEnds' }, appliedRound: 1, armed: true } as never);
    return r;
  }

  it('compile: three triggers, nothing noted (the First Aid save half rides the grant-a-save trigger)', () => {
    assert.deepEqual(st.notAutomated, []);
    assert.deepEqual(st.triggers.map(t => [t.when, t.filter?.causedByMe ?? false]), [['spentHealingSurge', true], ['grantedSave', true], ['stabilizedCreature', false]]);
  });

  it('a save the cleric grants an adjacent ally lets it spend a surge — once (the surge does not grant another save)', () => {
    const r = party();
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'cleric', powerId: 'prayer', targetIds: ['ally'] } as never);
    assert.equal(r.at('ally').surges, 4, 'one surge spent');
    assert.ok(r.at('ally').hp > 30, 'and healed');
    assert.equal(r.log.filter(e => e.body.type === 'SaveRolled' && (e.body as { combatantId?: string }).combatantId === 'ally').length, 1, 'one save only');
  });

  it('a surge the cleric lets an adjacent ally spend gives it a save — once; its own second wind gives none', () => {
    const r = party();
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'cleric', powerId: 'mend', targetIds: ['ally'] } as never);
    assert.equal(r.log.filter(e => e.body.type === 'SaveRolled' && (e.body as { combatantId?: string }).combatantId === 'ally').length, 1, 'the save');
    assert.equal(r.at('ally').surges, 4, 'no second surge from the save the surge gave');
    const r2 = party();
    r2.endTurn();
    r2.do({ type: 'SecondWind', actorId: 'ally' } as never);
    assert.equal(r2.log.filter(e => e.body.type === 'SaveRolled').length, 0, 'the ally\'s own surge');
  });

  it('First Aid\'s grant-a-save: the ally saves and spends a surge', () => {
    const r = party();
    r.d20(10, 15);
    r.do({ type: 'FirstAid', actorId: 'cleric', targetId: 'ally', mode: 'grantSave' } as never);
    assert.equal(r.at('ally').surges, 4);
  });
});

