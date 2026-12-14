/**
 * 0.8.353 — lane T-FIGHTER15: a user's solo "halberd fighter 15" (veteran L15, played on 0.8.352).
 *
 * PRINTED TEXT (prod compendium, https://heroic4e.com/api/entries/<id>, read 2026-11-06)
 *   Unbreakable (dfc636bf-…, Fighter Utility 6), Immediate Reaction, Personal. Trigger: "You are hit and damaged by an attack."
 *     Effect: "The damage against you is reduced by 5 + your Constitution modifier."
 *   Ultimate Parry (e6fcd199-…, Kensei Utility 12), Immediate Reaction. Trigger: "You take damage from an attack" Effect: "The
 *     damage is reduced by an amount equal to your level."
 *   Kensei Focus (47e6b2da-…): "You gain a +1 bonus to weapon attack rolls with a melee weapon of your choice."; the pick
 *     Kensei Focus Glaive (d3453ebf-…): "You gain a +1 bonus to weapon attack rolls with a Glaive." (+1 Glaive,weapon:attack)
 *   Storm of Blows (4c5369af-…, Fighter Attack 13), Melee weapon, Strength vs. AC, Hit "1[W] + Strength modifier damage."
 *     Effect: "After the attack, you can shift 1 square and repeat the attack against another creature within reach. You can
 *     then shift 1 square and repeat the attack against a third creature within reach. After the final attack, you can shift
 *     1 square."
 *   Unyielding Avalanche (d67fedcb-…, Fighter Attack 15), Minor, Stance. Effect: "You assume the unyielding avalanche stance.
 *     Until the stance ends, you gain regeneration equal to your Constitution modifier while you are bloodied and a +1 power
 *     bonus to AC and saving throws. In addition, any enemy that starts its turn adjacent to you takes 1[W] damage and is
 *     slowed until the end of its turn, but only if you are able to make opportunity attacks."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/t-fighter15-1106.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { ridersToModifiers } from '../../src/combat/featureOverrides.js';
import { dropChoiceModsClaimedByVariant } from '../../src/combat/riderChoice1106.js';
import { evalPredicate } from '../../src/combat/modifiers.js';
import type { AbilityKey, EncounterSetup, Modifier, MonsterSetup, PcSetup, PowerDef, WeaponInfo } from '../../src/combat/types.js';
import { arena, evs, mba, monster, monsterAttack, pc, runner, type Runner } from './harness.js';

const FIGHTER: Record<AbilityKey, number> = { str: 21, con: 16, dex: 14, int: 12, wis: 16, cha: 11 };
const ctx = { level: 15, abilities: FIGHTER, weaponDieExpr: '2d4' };
const GLAIVE: WeaponInfo = { name: 'Glaive', dieExpr: '2d4', groups: ['heavy blade', 'polearm'], highCrit: true, reach: 2, twoHanded: true, properties: ['reach'], enhancement: 4, proficiency: 2, enchantmentName: 'Magic Weapon +4' } as WeaponInfo;
const HALBERD: WeaponInfo = { name: 'Halberd', dieExpr: '1d10', groups: ['axe', 'polearm'], reach: 2, twoHanded: true, properties: ['reach'], enhancement: 0, proficiency: 2 } as WeaponInfo;

function card(over: Partial<PcPowerInput> & { name: string }): PcPowerInput {
  return {
    id: over.id ?? over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: over.name, usage: over.usage ?? 'Encounter', usageRaw: null, actionType: over.actionType ?? 'Standard Action',
    attackType: over.attackType ?? null, rangeLine: over.rangeLine ?? null, keywords: over.keywords ?? ['Martial', 'Weapon'], className: over.className ?? 'Fighter', level: over.level ?? 1,
    target: over.target ?? null, attackLine: over.attackLine ?? null, hitLine: over.hitLine ?? null, missLine: over.missLine ?? null, effectLine: over.effectLine ?? null,
    triggerLine: over.triggerLine ?? null, specialLine: null, requirementLine: null, sustainLine: null,
    secondaryAttackLine: null, secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null,
    computedAttackBonus: over.computedAttackBonus ?? null, computedDamageExpression: over.computedDamageExpression ?? null, targetDefense: over.targetDefense ?? null, type: over.type ?? null,
    ...over,
  } as PcPowerInput;
}
const compiled = (over: Partial<PcPowerInput> & { name: string }) => compilePcPower(card(over), ctx);

const UNBREAKABLE = () => compiled({ id: 'unbreakable', name: 'Unbreakable', actionType: 'Immediate Reaction', attackType: 'Personal', rangeLine: 'Personal', keywords: ['Martial'], level: 6, type: 'Utility',
  triggerLine: 'You are hit and damaged by an attack.', effectLine: 'The damage against you is reduced by 5 + your Constitution modifier.' }).def;
const ULTIMATE_PARRY = () => compiled({ id: 'ultimate-parry', name: 'Ultimate Parry', usage: 'Daily', actionType: 'Immediate Reaction', attackType: 'Personal', rangeLine: 'Personal', keywords: ['Martial'], className: 'Kensei', level: 12, type: 'Utility',
  triggerLine: 'You take damage from an attack', effectLine: 'The damage is reduced by an amount equal to your level.' }).def;
const STORM_TEXT = 'After the attack, you can shift 1 square and repeat the attack against another creature within reach. You can then shift 1 square and repeat the attack against a third creature within reach. After the final attack, you can shift 1 square.';
const STORM = () => compiled({ id: 'storm', name: 'Storm of Blows', attackType: 'Melee weapon', rangeLine: 'Melee weapon', level: 13, target: 'One creature', attackLine: 'Strength vs. AC',
  hitLine: '1[W] + Strength modifier damage.', effectLine: STORM_TEXT, computedAttackBonus: 30, computedDamageExpression: '2d4+9', targetDefense: 'AC' });
const AVALANCHE = () => compiled({ id: 'avalanche', name: 'Unyielding Avalanche', usage: 'Daily', actionType: 'Minor Action', attackType: 'Personal', rangeLine: 'Personal', keywords: ['Healing', 'Martial', 'Stance', 'Weapon'], level: 15,
  effectLine: 'You assume the unyielding avalanche stance.  Until the stance ends, you gain regeneration equal to your Constitution modifier while you are bloodied and a +1 power bonus to AC and saving throws. In addition, any enemy that starts its turn adjacent to you takes 1[W] damage and is slowed until the end of its turn, but only if you are able to make opportunity attacks.' });

const FOE = { maxHp: 300, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } };
const setupOf = (combatants: Array<PcSetup | MonsterSetup>, auto: boolean): EncounterSetup => ({
  seed: 42, battlefield: arena(16, 12), combatants, objects: [],
  options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: auto },
});
function board(combatants: Array<PcSetup | MonsterSetup>, auto: boolean): { r: Runner; setup: EncounterSetup } {
  const setup = setupOf(combatants, auto);
  return { r: runner(createEncounter(structuredClone(setup))), setup };
}
function replayOk(b: { r: Runner; setup: EncounterSetup }): void {
  const rep = replayEvents(b.setup, b.r.log, b.r.state.rngLog);
  const commands = b.r.log.map(e => e.body).filter(e => e.type === 'CommandExecuted' || e.type === 'CommandRejected');
  assert.deepEqual(rep.rejected, commands.flatMap((e, index) => e.type === 'CommandRejected' ? [{ index, command: e.command, reasons: e.reasons }] : []));
  assert.deepEqual(rep.state, b.r.state);
}
const hero = (powers: PowerDef[], over: Partial<PcSetup> = {}): PcSetup => pc('hero', { pos: { x: 5, y: 5, elev: 0 }, level: 15, maxHp: 100, abilities: FIGHTER, initiativeBonus: -5, powers: [...powers, mba(25, '2d4+9')], weapon: GLAIVE, ...over });

// ── 1. Unbreakable (ZiP8Ets5W4em9uOyTIKO) ───────────────────────────────────────────────────────────────────────────────────

describe('T-FIGHTER15 1 — a reaction that reduces the triggering damage is made before the damage lands (Unbreakable)', () => {
  const wisp = (dmg = '11') => monster('wisp', { initiativeBonus: 10, maxHp: 200, pos: { x: 6, y: 5, elev: 0 }, powers: [monsterAttack('Wind and Thunder', 30, 'fort', dmg, { basic: 'melee' })] });

  it('compiles the card as a hit reaction whose answer is 5 + Con off the damage', () => {
    const u = UNBREAKABLE();
    assert.equal(u.trigger?.when, 'hit');
    assert.equal(u.trigger?.actionCost, 'immediateReaction');
    assert.deepEqual(u.trigger?.then.effects, [{ kind: 'reduceDamage', amount: 5, ability: 'con' }]);
  });

  it('the seat is asked in the hit\'s defender window, before the damage; 11 becomes 3 (5 + Con 3), and it is not asked again after', () => {
    const b = board([hero([UNBREAKABLE()]), wisp()], false);
    const { r } = b;
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'wisp', powerId: r.at('wisp').powers[0].def.id, targetIds: ['hero'] });
    const d = r.state.pendingDecisions[0];
    assert.ok(d, 'a window is open');
    assert.equal(d.kind, 'attackHit');
    assert.equal(evs(r.log, 'DamageApplied').length, 0, 'no damage has landed while the seat is asked');
    // The client answers an immediate-reaction option with React (VttPage), whatever window it sits in.
    r.do({ type: 'React', actorId: 'hero', decisionId: d.id, powerId: 'unbreakable' } as never);
    const dmg = evs(r.log, 'DamageApplied').filter(x => x.targetId === 'hero');
    assert.equal(dmg.length, 1);
    assert.equal(dmg[0].damageTaken, 3);
    assert.equal(dmg[0].intake.reduced, 8);
    assert.equal(r.at('hero').hp, 97);
    assert.equal(r.state.pendingDecisions.length, 0, 'no second window after the damage');
    assert.equal(evs(r.log, 'ReactionWindow').filter(w => w.options.includes('Unbreakable')).length, 1);
    replayOk(b);
  });

  it('declined in the defender window, it is not offered again once the damage has landed (it would reduce nothing)', () => {
    const { r } = board([hero([UNBREAKABLE()]), wisp()], false);
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'wisp', powerId: r.at('wisp').powers[0].def.id, targetIds: ['hero'] });
    r.do({ type: 'DeclineReaction', actorId: 'hero', decisionId: r.state.pendingDecisions[0].id } as never);
    assert.equal(r.at('hero').hp, 89);
    assert.equal(r.state.pendingDecisions.length, 0);
    assert.equal(r.at('hero').powers.find(p => p.def.id === 'unbreakable')?.expended ?? false, false);
  });

  it('with automatic reactions it is taken before the damage too', () => {
    const { r } = board([hero([UNBREAKABLE()]), wisp()], true);
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'wisp', powerId: r.at('wisp').powers[0].def.id, targetIds: ['hero'] });
    assert.equal(r.at('hero').hp, 97);
  });

  it('Ultimate Parry ("You take damage from an attack … reduced by an amount equal to your level") lands its 15 the same way', () => {
    const p = ULTIMATE_PARRY();
    assert.equal(p.trigger?.when, 'takesDamage');
    const { r } = board([hero([p]), wisp('20')], false);
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'wisp', powerId: r.at('wisp').powers[0].def.id, targetIds: ['hero'] });
    const d = r.state.pendingDecisions[0];
    assert.ok(d && d.kind === 'attackHit', 'asked before the damage');
    r.do({ type: 'React', actorId: 'hero', decisionId: d.id, powerId: 'ultimate-parry' } as never);
    assert.equal(r.at('hero').hp, 95);
  });
});

// ── 2. Kensei Focus Glaive (Wx7JAanaLitklacPXR9u) ──────────────────────────────────────────────────────────────────────────

describe('T-FIGHTER15 2 — the chosen weapon of Kensei Focus reaches the roll with that weapon in hand', () => {
  // The rider as the stamp carried it in the reported run: the glaive was not matched by NAME at save (an enchanted row), so the token
  // stayed a tag.
  const RIDER = { t: 'attack' as const, v: 1, type: 'untyped' as const, src: 'Kensei Focus Glaive', w: 'any' as const, requires: 'weapon' as const, tags: ['glaive'] };
  // The feature's own sentence, as the reported setup carried it.
  const TOGGLE: Modifier = { source: 'Kensei Focus', applies: 'attack', type: 'untyped', value: 1, predicate: { kind: 'and', all: [{ kind: 'keyword', any: ['weapon'] }, { kind: 'manual', label: 'with a melee weapon of your choice' }] } };
  const swing = (): PowerDef => STORM().def;

  it('the restored rider applies to a weapon power with the glaive (enchanted or not) and not with a halberd', () => {
    const [mod] = ridersToModifiers([RIDER]);
    assert.equal(mod.source, 'Kensei Focus Glaive');
    const holder = (w: WeaponInfo) => ({ ...createEncounter(setupOf([hero([swing()], { weapon: w }), monster('m', { ...FOE, pos: { x: 6, y: 5, elev: 0 } })], true)).combatants.hero });
    const ev = (w: WeaponInfo) => evalPredicate(mod.predicate!, { attacker: holder(w), power: swing(), weapon: w } as never).applies;
    assert.equal(ev(GLAIVE), true);
    assert.equal(ev({ ...GLAIVE, name: 'Glaive +4' }), true);
    assert.equal(ev(HALBERD), false);
  });

  it('a tag on a rider that is not weapon-scoped (a class name, a damage type) still reads as the keyword it was', () => {
    const [mod] = ridersToModifiers([{ t: 'damage', v: 2, type: 'untyped', src: 'Pact Reward', w: 'any', tags: ['warlock'] }]);
    assert.deepEqual(mod.predicate, { kind: 'keyword', any: ['warlock'] });
    const [kensei] = ridersToModifiers([RIDER]);
    assert.deepEqual(kensei.predicate, { kind: 'and', all: [{ kind: 'keyword', any: ['weapon'] }, { kind: 'or', any: [{ kind: 'keyword', any: ['glaive'] }, { kind: 'weaponName', any: ['glaive'] }] }] });
  });

  it('the "of your choice" toggle gives way to the chosen variant (the +1 counted once), and stays where no variant is stamped', () => {
    const restored = ridersToModifiers([RIDER]);
    const { kept, dropped } = dropChoiceModsClaimedByVariant([TOGGLE], restored);
    assert.deepEqual(kept, []);
    assert.deepEqual(dropped, ['Kensei Focus → Kensei Focus Glaive']);
    assert.deepEqual(dropChoiceModsClaimedByVariant([TOGGLE], []).kept, [TOGGLE]);
  });

  it('his swing with the glaive rolls Kensei Focus Glaive +1, once, with no toggle to switch on', () => {
    const restored = ridersToModifiers([RIDER]);
    const modifiers = [...dropChoiceModsClaimedByVariant([TOGGLE], restored).kept, ...restored];
    const { r } = board([hero([swing()], { modifiers, initiativeBonus: 10 }), monster('m', { ...FOE, initiativeBonus: -5, pos: { x: 6, y: 5, elev: 0 } })], true);
    r.start();
    r.d20(10);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'storm', targetIds: ['m'] });
    const roll = evs(r.log, 'RollMade').find(x => x.kind === 'd20' && x.combatantId === 'hero')!;
    const kensei = roll.breakdown.filter(t => /Kensei/.test(t.label));
    assert.deepEqual(kensei.map(t => [t.label, t.value]), [['Kensei Focus Glaive', 1]]);
  });
});

// ── 3. Storm of Blows (bUzuAMIr7LobPZU4Lo8V) ──────────────────────────────────────────────────────────────────────────────

describe('T-FIGHTER15 3 — Storm of Blows makes its second and third attacks between its shifts', () => {
  it('compiles shift, repeat, shift, repeat, shift — every line read', () => {
    const { def, notAutomated } = STORM();
    assert.deepEqual(notAutomated, []);
    assert.deepEqual(def.effect.map(e => e.kind), ['shift', 'usePower', 'shift', 'usePower', 'shift']);
    // "You can THEN shift" keeps the reading the grammar has always given it (Tide of Iron and Cruel Pursuit pin it as an
    // instruction); the seat's window for that shift still lists the square it stands on.
    for (const i of [0, 4]) assert.equal((def.effect[i] as { optional?: boolean }).optional, true, `shift ${i} is "can"`);
    for (const i of [1, 3]) assert.deepEqual(def.effect[i], { kind: 'usePower', power: '$this', times: 1, who: 'newTarget', chainPick: { side: 'creature' } });
  });

  // Hero (5,5) with a reach-1 swing; a (6,5), b (6,6), c (4,6). a is attacked first; the shift goes to (5,6), beside all three.
  const three = (auto: boolean) => board([
    hero([STORM().def], { weapon: { ...GLAIVE, reach: 1 }, initiativeBonus: 10 }),
    monster('a', { ...FOE, initiativeBonus: -5, pos: { x: 6, y: 5, elev: 0 } }),
    monster('b', { ...FOE, initiativeBonus: -6, pos: { x: 6, y: 6, elev: 0 } }),
    monster('c', { ...FOE, initiativeBonus: -7, pos: { x: 4, y: 6, elev: 0 } }),
  ], auto);
  const declaredAt = (r: Runner) => evs(r.log, 'AttackDeclared').filter(d => d.attackerId === 'hero').map(d => d.targetIds.join(','));

  it('the seat shifts, picks the second creature (not the first), shifts, picks the third (neither earlier one), shifts', () => {
    const b = three(false);
    const { r } = b;
    r.start();
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'storm', targetIds: ['a'] });
    let d = r.state.pendingDecisions[0];
    assert.equal(d.kind, 'moveDestination');
    r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d.id, cell: { x: 5, y: 6 } } as never);
    d = r.state.pendingDecisions[0];
    assert.equal(d.kind, 'chooseEffect', 'the repeat asks which creature');
    assert.deepEqual(d.kind === 'chooseEffect' && d.options.map(o => o.label), ['b', 'c', 'No attack']);
    r.do({ type: 'ChooseEffect', actorId: 'hero', decisionId: d.id, option: '0' } as never);
    d = r.state.pendingDecisions[0];
    assert.equal(d.kind, 'moveDestination', 'then the second shift');
    r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d.id, cell: { x: 5, y: 6 } } as never);
    d = r.state.pendingDecisions[0];
    assert.equal(d.kind, 'chooseEffect');
    assert.deepEqual(d.kind === 'chooseEffect' && d.options.map(o => o.label), ['c', 'No attack'], 'a and b are not offered again');
    r.do({ type: 'ChooseEffect', actorId: 'hero', decisionId: d.id, option: '0' } as never);
    d = r.state.pendingDecisions[0];
    assert.equal(d.kind, 'moveDestination', 'and the last shift');
    r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d.id, cell: { x: 5, y: 5 } } as never);
    assert.equal(r.state.pendingDecisions.length, 0);
    assert.deepEqual(declaredAt(r), ['a', 'b', 'c']);
    assert.equal(evs(r.log, 'Shifted').filter(s => s.combatantId === 'hero').length, 2, 'two real shifts (the second stayed put)');
    assert.equal(evs(r.log, 'PowerExpended').filter(p => p.powerId === 'storm').length, 1, 'one use of the encounter power');
    assert.equal(evs(r.log, 'NotAutomated').length, 0);
    replayOk(b);
  });

  it('"No attack" skips that repeat; with nobody else in reach the repeat is not made and the log says so', () => {
    const { r } = board([hero([STORM().def], { weapon: { ...GLAIVE, reach: 1 }, initiativeBonus: 10 }), monster('a', { ...FOE, initiativeBonus: -5, pos: { x: 6, y: 5, elev: 0 } })], false);
    r.start();
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'storm', targetIds: ['a'] });
    for (let i = 0; i < 4 && r.state.pendingDecisions[0]; i++) {
      const d = r.state.pendingDecisions[0];
      r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d.id, cell: { x: 5, y: 5 } } as never);
    }
    assert.deepEqual(declaredAt(r), ['a']);
    assert.equal(evs(r.log, 'Note').filter(n => /no other creature within reach/.test(n.text)).length, 2);
  });

  it('with automatic reactions the repeats go to the nearest enemies not yet attacked', () => {
    const { r } = three(true);
    r.start();
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'storm', targetIds: ['a'] });
    assert.equal(new Set(declaredAt(r)).size, declaredAt(r).length, 'no creature attacked twice');
    assert.equal(declaredAt(r)[0], 'a');
  });
});

// ── 4. Unyielding Avalanche (0YhMT17RdH5sL2e7pyIg) ──────────────────────────────────────────────────────────────────────────

describe('T-FIGHTER15 4 — Unyielding Avalanche hurts and slows an enemy that starts its turn beside the fighter', () => {
  it('compiles the "In addition, any enemy that starts its turn adjacent to you …" sentence as the stance\'s start-of-turn trigger', () => {
    const { def, notAutomated } = AVALANCHE();
    const grant = def.effect.find(e => e.kind === 'grantTrigger') as Extract<PowerDef['effect'][number], { kind: 'grantTrigger' }>;
    assert.ok(grant, 'a granted trigger');
    assert.equal(grant.duration, 'stance');
    assert.equal(grant.trigger.when, 'startOfTurn');
    assert.equal(grant.trigger.who, 'enemy');
    assert.deepEqual(grant.trigger.filter, { adjacent: true });
    assert.deepEqual(grant.trigger.then.effects?.map(e => e.kind), ['damage', 'condition']);
    assert.ok(!def.effect.some(e => e.kind === 'damage' || e.kind === 'condition'), 'nothing lands on the user when the stance is entered');
    assert.deepEqual(notAutomated, ['only if you are able to make opportunity attacks']);
  });

  it('entering the stance costs nothing; the Large barlgura that starts its turn beside him takes 1[W] and is slowed; one farther away does not', () => {
    const { r } = board([
      hero([AVALANCHE().def], { initiativeBonus: 10 }),
      monster('barlgura', { ...FOE, size: 'large', initiativeBonus: -5, pos: { x: 6, y: 5, elev: 0 }, powers: [monsterAttack('Claw', 5, 'ac', '1d8', { basic: 'melee' })] }),
      monster('far', { ...FOE, initiativeBonus: -6, pos: { x: 11, y: 5, elev: 0 }, powers: [monsterAttack('Claw', 5, 'ac', '1d8', { basic: 'melee' })] }),
    ], true);
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'avalanche' });
    assert.equal(evs(r.log, 'DamageApplied').length, 0);
    assert.ok(!r.at('hero').conditions.some(c => c.kind === 'slowed'));
    r.endTurn();
    assert.equal(r.turn(), 'barlgura');
    const hit = evs(r.log, 'DamageApplied').filter(x => x.targetId === 'barlgura');
    assert.equal(hit.length, 1);
    assert.ok(hit[0].damageTaken >= 2 && hit[0].damageTaken <= 8, `1[W] of a glaive is 2d4 (${hit[0].damageTaken})`);
    assert.ok(r.at('barlgura').conditions.some(c => c.kind === 'slowed'));
    r.endTurn();
    assert.ok(!r.at('barlgura').conditions.some(c => c.kind === 'slowed'), 'until the end of its turn');
    assert.equal(r.turn(), 'far');
    assert.equal(evs(r.log, 'DamageApplied').filter(x => x.targetId === 'far').length, 0);
  });
});
