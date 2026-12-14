/**
 * 0.8.353 (lane O-REROLL-C) — the damage-reroll lines O-REROLL-A and O-REROLL-B left by hand: the seat's pick of the dice
 * (`engine/damageDicePick.ts`), "up to N dice", the exploding die, the [W] dice only, the Raven Queen's Shroud's per-target
 * reroll on an area attack (a per-target override of decision 24), the rerolls granted to OTHER creatures' rolls (Poetic
 * Flourish, Beacon of Dol Arrah, Brutal Tactics, Inescapable Fate, Leave It Dead), the action point's damage half, and the
 * O-REROLL-A/-B leftovers (Dragon-Slayer's Action's save, Speaker's Action's damage die and check, Boon of Kukulkan's check,
 * Bowstring of Accuracy's race and power, Nimble Dodge, Dawn Hunter Training, Avandra's Whisper). Card text read from
 * heroic4e.com/api/entries on 2026-11-06 (ids in PROD below).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-reroll-c-1106.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, ev, evs, greataxe, longbow, mba, monster, monsterAttack, noEv, pc, power, runner, type Runner } from './harness.js';
import { createEncounter, replay } from '../../src/combat/index.js';
import { compileItem } from '../../src/combat/compileItemPower.js';
import { ABIL, card, feature } from './o-reroll-a-1105-fixtures.js';
import { damageReroll, dealt, swing, table } from './o-reroll-b-1105-fixtures.js';
import { dicePickOptions } from '../../src/combat/engine/damageDicePick.js';
import type { DamageDie } from '../../src/combat/engine/damageReroll.js';
import type { Command, Effect, EncounterEvent, EncounterSetup, PowerDef, TriggerDef } from '../../src/combat/types.js';

type Spec = Extract<Effect, { kind: 'rerollDamage' }>;
type Grant = Extract<Effect, { kind: 'grantTrigger' }>;
const specOf = (t: TriggerDef | undefined): Spec | undefined => t?.then.effects?.find((e): e is Spec => e.kind === 'rerollDamage');
const grants = (list: readonly Effect[] | undefined): Grant[] => (list ?? []).filter((e): e is Grant => e.kind === 'grantTrigger');
const fired = (events: EncounterEvent[], label: string): boolean => evs(events, 'TriggerFired').some(t => t.label === label);

/** Prod text (heroic4e.com/api/entries, 2026-11-06). */
export const PROD = {
  raptor: { id: '8c42676b-6fe6-4e6b-8802-4c6a28123c43', effect: "You enter the rage of the raptor's eye. Until the rage ends, you can reroll a single damage die each time you roll damage." },
  argent: { id: 'da0caa8e-c071-40d4-ac10-86c096ca20f7', effect: 'Until the end of the encounter, you can reroll the damage roll for any avenger attack power you use, including this one, and you must use the second result.' },
  beacon: { id: '27b90cf7-ae43-40db-95db-7b907c09b0f4', effect: 'Until the end of your next turn, each target can reroll any damage die roll of 1 or 2 when using a radiant attack power. In addition, all squares within 5 squares of you are illuminated by bright light until the end of your next turn.' },
  poetic: { id: '83cdb72a-8037-4398-97dc-16131fc23ae2', trigger: 'You hit with a melee weapon attack', effect: 'Until the end of your next turn, each target can reroll one damage die, using either result, each time he or she hit an enemy with an attack.' },
  inescapable: { id: '9f43b316-6ad1-4c56-b637-22224823d02d', hit: "3[W] + Charisma modifier damage. Until the end of your next turn, when the target is hit by an attack, the attacker rerolls the attack's damage roll and uses the higher result." },
  leaveItDead: { id: 'fd741421-28bd-4eca-b2ff-048aa9f5b6d1', hit: '3[W] + Charisma modifier damage. Until the end of the encounter, whenever you or an ally rolls the maximum result on any damage die against the target, reroll the die and add that result as extra damage to the total damage dealt.', miss: 'Half damage. Until the end of your next turn, whenever you or an ally rolls the maximum result on any damage die against the target, reroll the die and add that result as extra damage to the total damage dealt.' },
  timeless: { id: '42d5acda-b208-4022-b25d-ce3d69c1730e', effect: 'You activate an aura 1 that lasts until the end of your next turn. Your melee weapon attacks and ranged weapon attacks against enemies in the aura gain the brutal 2 weapon property (against those enemies, reroll any weapon damage die that shows 1 or 2). In addition, any enemy that starts its turn in the aura is slowed until the end of your next turn.' },
  brutalTactics: { id: '5074751f-7169-4126-81d3-c494f21e3b6a', text: 'While you flank an enemy and wield a two-handed weapon, the ally with whom you flank the enemy can reroll any damage die that displays a 1 when making a melee attack against the flanked enemy. The ally can reroll each die once.' },
  justice: { id: 'afb8f6ed-4198-439b-831a-a5157259b365', text: 'The first enemy that damages you in an encounter is subject to your wrath. Until the end of the encounter, you can reroll any damage die that comes up as a 1 when you make a damage roll that includes that enemy as a target.' },
  stormraider: { id: '839f857c-addf-4e7f-a5a0-8c54c053c85a', text: "You gain a +2 power bonus to initiative checks. If your initiative is higher than any enemy's initiative, during your first turn of the encounter you can reroll any melee attack damage dice that come up as 1." },
  sneaky: { id: '3cb9827d-b057-4286-8821-bccef805677d', text: 'When you deal Sneak Attack damage to a creature adjacent to you, you can reroll any Sneak Attack damage die that results in a 1 until it no longer results in a 1.' },
  brutalReach: { id: 'c161b9f5-684b-4303-b746-e6e73b4f871b', text: "When you are raging and wielding a two-handed reach weapon, you can reroll any weapon damage die that displays a 1 when making melee attacks." },
  dawnHunter: { id: '954c0b16-fa7f-4c4a-ae4f-8a4d5a085a46', text: 'You can use your elven accuracy racial power to reroll a damage roll instead of an attack roll. You must reroll all the dice. Use the higher of the two results.' },
  daggermaster: { id: 'c3b43c3f-db82-4dfe-bc98-a77dad37c29b', text: 'You can spend an action point to reroll one attack roll or damage roll you made using a dagger, instead of taking an extra action.' },
  kensei: { id: '892ad5ac-dc9d-4593-a724-35c99d047e47', text: 'You can spend an action point to reroll one attack roll, damage roll, skill check, or ability check, instead of taking an extra action.' },
  dragonSlayer: { id: '7d23d126-c585-4038-96bc-f2fc35ec19fb', text: "You can spend an action point to reroll an attack roll against a dragon, or to end a condition currently affecting you that originated from a dragon, and that a save can end. Using this feature replaces the normal action point benefit of taking an extra action." },
  speaker: { id: 'a71009a7-d531-40d8-b14c-9b01a6df1ab2', text: 'When you spend an action point to take an extra action, you can also reroll one die you roll during the same turn for an attack roll, a damage roll, a skill check, or a saving throw and use either result.' },
  nimbleDodge: { id: '3218f425-411d-4af1-94fb-f085e94daaff', text: "When you make an enemy reroll an attack roll using your second chance racial power, the enemy takes a -5 penalty to the second attack roll and can't score a critical hit on that roll." },
  secondChance: { id: '20e7f2f8-3796-469d-abd5-cd95a945da23', trigger: 'You are hit by an attack.', effect: 'The attacker must reroll the attack and use the second roll, even if it is lower.' },
  elvenAccuracy: { id: '0490e606-bd55-4b4f-86f6-b5dfe29a182b', trigger: 'You make an attack roll and dislike the result.', effect: "Reroll the attack roll. Use the second roll, even if it's lower." },
  manual: { id: 'b34ebc63-1c15-4c73-b792-73e3699f4e6b', property: "When you use assassin's strike on a target granting combat advantage to you, you can reroll any of the power's damage dice that come up as a 1. Continue until all the dice roll higher than a 1. Level 13 or 18: Reroll 1s or 2s; result higher than a 2. Level 23 or 28: Reroll 1s, 2s, or 3s; result higher than a 3." },
  staffFiery: { id: '6ac3c844-8e02-4708-b2a8-ecbabbbf21d7', power: "Power (Daily): Free Action. Use this power when using a power that has the fire keyword. After rolling damage, you can reroll a number of damage dice equal to or less than the staff's enhancement bonus. You must keep the new results, and you can't reroll any die more than once." },
  pelor: { id: '3e4f2082-536f-4ca7-beaf-98c3cdee3358', property: 'Divine characters can use this rod as a holy symbol implement for divine powers. When you hit an enemy with a divine radiant power using this rod, you can reroll any damage die that shows a 1. Against elemental creatures, you can reroll any damage die that shows a 1 or a 2.' },
  vorpal: { id: '9c7102f0-8f2b-437b-8be2-bf8ecebb4654', property: 'Whenever you roll the maximum result on any damage die for this weapon, roll that die again and add the additional result to the damage total. If a reroll results in another maximum damage result, roll it again and keep adding.' },
  avandra: { id: '4d7575ce-0c3a-476c-8867-5d2ffd7f0693', power: 'Power (Daily): Free Action. Reroll one attack roll or damage roll made with this weapon. You must use the result of the second roll.' },
  kukulkan: { id: '26b3b075-2a56-443c-95b9-ffee3d72a6eb', property: 'Whenever you reroll an attack roll, a skill check, or an ability check, you gain a +2 power bonus to the reroll.' },
  bowstring: { id: '961aa71a-7e42-4bda-86fb-3e707d3e1a28', power: 'Power (Encounter): Free Action. Trigger: You miss with an attack using the bow this bowstring is fitted to while you have an elf ally within 10 squares of you. Effect: You expend your fey step racial power or your use of the Lolthtouched racial trait and reroll the attack roll.', property: 'When you use your elven accuracy racial power while you have a drow or eladrin ally within 10 squares of you, you gain a +2 bonus to the reroll.' },
  shroud: { id: 'b0e7… (O-REROLL-B PROD.shroud)', text: "Power (Encounter): Minor Action. Choose a target within 10 squares of you. That target gains the mark of the Raven Queen until the end of the encounter. On your turn, you can reroll the result of one damage die against that target. This reroll does not alter the damage for other targets hit by an area or close attack." },
};

function item(name: string, fields: Record<string, string>, level = 8, enhancement = 2): ReturnType<typeof compileItem> {
  return compileItem({ id: name, name, fields, enhancement, level, slot: 'Weapon', category: 'item', hasBuilderRules: false } as never, { level: 20, abilities: ABIL, weaponDieExpr: '1d8' } as never);
}
const itemPowers = (c: ReturnType<typeof compileItem>): PowerDef[] => c.powers.map(p => (p as { def?: PowerDef }).def ?? (p as unknown as PowerDef));
const itemTriggers = (c: ReturnType<typeof compileItem>): TriggerDef[] => (c as unknown as { property?: { triggers: TriggerDef[] } }).property?.triggers ?? [];

// ── 1. The seat picks the dice ──────────────────────────────────────────────

describe('O-REROLL-C — the seat picks which damage dice a partial reroll rolls again', () => {
  const d = (v: number, sides = 6): DamageDie => ({ v, sides, part: 'base' });
  it('one die: one option per distinct die, the engine\'s pick first; up to N: the k dice that gain most', () => {
    const one: Spec = { kind: 'rerollDamage', keep: 'second', dice: 'one' };
    assert.deepEqual(dicePickOptions(one, [d(4), d(1), d(4)]).map(o => o.pick), [[1], [0]], 'the 1 first, the two 4s are one option');
    assert.deepEqual(dicePickOptions(one, [d(3)]), [], 'one die — no choice to make');
    const upTo: Spec = { kind: 'rerollDamage', keep: 'second', dice: 'upTo', count: 2 };
    assert.deepEqual(dicePickOptions(upTo, [d(1), d(2), d(5)]).map(o => o.pick), [[0, 1], [0]], 'the engine\'s own pair first, then the one die');
    assert.deepEqual(dicePickOptions({ kind: 'rerollDamage', keep: 'second', dice: 'atMost', atMost: 2 }, [d(1), d(2)]), [], 'a 1-or-2 rule leaves no choice');
  });

  it('a seat\'s window lists the dice; the die it picks is the one rolled again (Raptor\'s Eye Rage\'s shape)', () => {
    const r = table({ seats: true, hero: { triggers: [damageReroll("Raptor's Eye Rage", { keep: 'second', dice: 'one' }, { actionCost: 'none', offer: true, offerDefault: 'decline' })] } });
    r.d20(15).die(6, 1, 4);
    const dec = ev(swing(r), 'DecisionOpened').decision as Extract<ReturnType<typeof ev<'DecisionOpened'>>['decision'], { kind: 'attackHit' }>;
    assert.deepEqual(dec.options.map(o => o.rerollPick), [[0], [1]]);
    assert.deepEqual(dec.options.map(o => o.dicePick), ['the 1 on a d6', 'the 4 on a d6']);
    r.die(6, 6);
    const after = r.do({ type: 'React', actorId: 'hero', decisionId: dec.id, powerId: dec.options[1].powerId, dice: [1] } as Command);
    assert.equal(dealt(after), 1 + 6 + 4, 'the 4 was rolled again (the seat\'s pick), the 1 stands');
  });

  it('a pick the window did not list is refused; no pick takes the engine\'s', () => {
    const r = table({ seats: true, hero: { triggers: [damageReroll("Raptor's Eye Rage", { keep: 'second', dice: 'one' }, { actionCost: 'none', offer: true, offerDefault: 'decline' })] } });
    r.d20(15).die(6, 1, 4);
    const dec = ev(swing(r), 'DecisionOpened').decision;
    assert.equal(r.tryDo({ type: 'React', actorId: 'hero', decisionId: dec.id, powerId: dec.options[0].powerId, dice: [0, 1] } as Command).legality.legal, false);
    r.die(6, 5);
    const after = r.do({ type: 'React', actorId: 'hero', decisionId: dec.id, powerId: dec.options[0].powerId });
    assert.equal(dealt(after), 5 + 4 + 4, 'the engine\'s pick, the 1');
  });

  it('up to N dice (Staff of Fiery Might\'s shape): the seat takes one die of the two the engine would', () => {
    const r = table({ seats: true, hero: { powers: [mba(7, '3d6+4')], triggers: [damageReroll('Staff of Fiery Might', { keep: 'second', dice: 'upTo', count: 2 })] } });
    r.d20(15).die(6, 1, 2, 5);
    const dec = ev(swing(r), 'DecisionOpened').decision;
    assert.deepEqual(dec.options.map(o => o.rerollPick), [[0, 1], [0]]);
    assert.deepEqual(dec.options[0].answer, { rerollDamage: 'second', rerollDice: 'upTo', rerollCount: 2 });
    r.die(6, 6);
    const after = r.do({ type: 'React', actorId: 'hero', decisionId: dec.id, powerId: dec.options[1].powerId, dice: [0] } as Command);
    assert.equal(dealt(after), 6 + 2 + 5 + 4);
  });

  it('a picked reroll replays bit for bit', () => {
    const setup: EncounterSetup = {
      seed: 7, battlefield: arena(),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, controller: 'player:u1', powers: [mba(7, '3d6+4')], triggers: [damageReroll("Raptor's Eye Rage", { keep: 'second', dice: 'one' }, { actionCost: 'none', offer: true, offerDefault: 'decline' })] }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
      ],
      objects: [],
      options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: false },
    };
    const r = runner(createEncounter(setup));
    const cmds: Command[] = [];
    const push = (c: Command): void => { cmds.push(c); r.do(c); };
    push({ type: 'StartEncounter', actorId: 'host' });
    r.d20(15).die(6, 1, 3, 5);
    push({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    const dec = r.state.pendingDecisions.find(d => d.kind === 'attackHit')!;
    r.die(6, 6);
    push({ type: 'React', actorId: 'hero', decisionId: dec.id, powerId: dec.options[1].powerId, dice: dec.options[1].rerollPick } as Command);
    assert.equal(r.at('orc').hp, 200 - (1 + 6 + 5 + 4), 'the 3 (the second option) was rolled again');
    push({ type: 'EndTurn', actorId: 'hero' });
    const replayed = replay(setup, cmds, r.state.rngLog);
    assert.deepEqual(replayed.rejected, []);
    assert.deepStrictEqual(replayed.state, r.state);
    assert.equal(replayed.rolls.used, replayed.rolls.recorded);
  });
});

// ── 2. The exploding die, the [W] dice, the Shroud's per-target reroll ─────────

describe('O-REROLL-C — the exploding die, the weapon dice only, and a per-target reroll on an area attack', () => {
  it('Vorpal Weapon\'s shape: a die at its maximum is rolled again and ADDED, and again while it shows the maximum', () => {
    const r = table({ hero: { triggers: [damageReroll('Vorpal Weapon', { keep: 'second', dice: 'max', until: true }, { actionCost: 'none', auto: true })] } });
    r.d20(15).die(6, 6, 3).die(6, 6, 2);
    assert.equal(dealt(swing(r)), 6 + 3 + 4 + 6 + 2, 'the 6 explodes into a 6 (explodes again) and a 2');
  });
  it('Leave It Dead\'s shape: rolled again once, without "keep adding"', () => {
    const r = table({ hero: { triggers: [damageReroll('Leave It Dead', { keep: 'second', dice: 'max' }, { actionCost: 'none', auto: true })] } });
    r.d20(15).die(6, 6, 6).die(6, 6, 1);
    assert.equal(dealt(swing(r)), 6 + 6 + 4 + 6 + 1, 'each 6 adds one die; the added 6 does not explode');
  });
  it('the [W] dice only (Brutal Reach\'s and Timeless Step\'s "weapon damage die"): the rider\'s d6 showing 1 stands', () => {
    const swingW = power({ name: 'Weapon Swing', keywords: ['weapon'], attack: { vs: 'ac', bonus: 7, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { weaponDice: 1, dice: '1d6', flat: 4, type: [] } }] });
    const r = table({ hero: { powers: [swingW], triggers: [damageReroll('Brutal Reach', { keep: 'second', dice: 'atMost', atMost: 1, weaponDiceOnly: true }, { actionCost: 'none', auto: true })] } });
    r.d20(15).die(8, 1).die(6, 1).die(8, 5);
    assert.equal(dealt(swing(r)), 5 + 1 + 4, 'the d8 (the longsword\'s) 1 → 5; the d6 rider\'s 1 stands');
  });
  it('the Raven Queen\'s Shroud: its reroll on an area attack changes only the marked target\'s damage, in its own window', () => {
    const burst = power({ name: 'Thunder Burst', area: { kind: 'closeBurst', size: 1 }, targets: { count: 'each', filter: 'enemy' }, attack: { vs: 'fort', bonus: 9, kind: 'close' }, hit: [{ kind: 'damage', damage: { dice: '1d10+4', type: [] } }] });
    const shroud = damageReroll("The Raven Queen's Shroud", { keep: 'second', dice: 'one', perTarget: true }, { actionCost: 'none', filter: { otherId: 'orc2' } });
    const r = table({ orcs: 2, hero: { powers: [burst], controller: 'brain', triggers: [shroud] } });
    r.d20(15, 15).die(10, 2, 9);
    const events = swing(r, 'hero', ['orc', 'orc2']);
    assert.ok(fired(events, "The Raven Queen's Shroud"), 'answered in the SECOND target\'s window (the shared roll\'s dice)');
    assert.equal(dealt(events, 'orc'), 6, 'the first target keeps the shared roll');
    assert.equal(dealt(events, 'orc2'), 13, 'the marked target alone takes the reroll');
    assert.ok(evs(events, 'Note').some(n => /this target only/.test(n.text)));
  });
  it('the Shroud compiles with its per-target rule read (prod text)', () => {
    const c = item("The Raven Queen's Shroud", { Power: PROD.shroud.text });
    const g = itemPowers(c).flatMap(p => grants([...p.effect, ...p.hit]));
    const nested = itemPowers(c).flatMap(p => JSON.stringify(p)).join('');
    assert.ok(/"perTarget":true/.test(nested), `perTarget on the shroud's reroll (${g.length} grants seen)`);
  });
});

// ── 3. Rerolls granted to another creature's roll ──────────────────────────

describe('O-REROLL-C — rerolls granted to other creatures\' rolls (the seat that rolls is asked)', () => {
  it('Poetic Flourish Attack (prod): each ally in the burst holds the grant; the ALLY\'s seat is asked, either result', () => {
    const c = card({ name: 'Poetic Flourish Attack', type: 'Utility', actionType: 'Free Action', attackType: 'Close burst 3', target: 'Each ally in burst', effectLine: PROD.poetic.effect });
    const g = grants(c.def.effect)[0];
    assert.equal(g.who, 'target');
    assert.deepEqual(specOf(g.trigger), { kind: 'rerollDamage', keep: 'higher', dice: 'one' });
    const use = power({ name: 'Poetic Flourish Attack', action: 'free', kind: 'utility', area: { kind: 'closeBurst', size: 3 }, targets: { count: 'each', filter: 'ally' }, effect: c.def.effect });
    const r = table({ seats: true, hero: { powers: [mba(7, '2d6+4'), use] }, ally: { pos: { x: 2, y: 3, elev: 0 } } });
    r.do({ type: 'Attack', actorId: 'hero', powerId: use.id, targetIds: ['ally'] });
    assert.ok(r.at('ally').conditions.some(x => x.data?.trigger), 'the ally holds the grant');
    r.untilTurn('ally');
    r.d20(15).die(8, 2);
    const dec = ev(swing(r, 'ally'), 'DecisionOpened').decision;
    assert.equal(dec.forId, 'ally', 'the ally\'s own seat');
    r.die(8, 7);
    assert.equal(dealt(r.do({ type: 'React', actorId: 'ally', decisionId: dec.id, powerId: dec.options[0].powerId })), 7 + 2);
  });

  it('Beacon of Dol Arrah (prod): you and each ally hold it — a radiant attack\'s 1s and 2s are rerolled, unasked', () => {
    const c = card({ name: 'Beacon of Dol Arrah', type: 'Utility', actionType: 'Minor Action', attackType: 'Close burst 5', target: 'You and each ally in burst', keywords: ['Divine'], effectLine: PROD.beacon.effect });
    const g = grants(c.def.effect)[0];
    assert.equal(g.who, 'target');
    assert.deepEqual(g.trigger.filter, { keyword: ['radiant'] });
    assert.deepEqual(specOf(g.trigger), { kind: 'rerollDamage', keep: 'second', dice: 'atMost', atMost: 2 });
    assert.deepEqual(c.notes, ['In addition, all squares within 5 squares of you are illuminated by bright light until the end of your next turn'], 'the light stays by hand');
    const use = power({ name: 'Beacon of Dol Arrah', action: 'minor', kind: 'utility', area: { kind: 'closeBurst', size: 5 }, targets: { count: 'each', filter: 'ally' }, effect: c.def.effect });
    const r = table({ seats: true, hero: { powers: [mba(7, '2d6+4'), use] }, ally: { pos: { x: 2, y: 3, elev: 0 }, powers: [mba(7, '1d8+2', { keywords: ['weapon', 'radiant'] })] } });
    r.do({ type: 'Attack', actorId: 'hero', powerId: use.id, targetIds: ['ally'] });
    r.untilTurn('ally');
    r.d20(15).die(8, 2, 5);
    const events = swing(r, 'ally');
    noEv(events, 'DecisionOpened');
    assert.equal(dealt(events), 5 + 2);
  });

  it('Brutal Tactics (prod): the ally flanking WITH you rerolls its 1s; an ally not flanking with you does not', () => {
    const f = feature('Brutal Tactics', PROD.brutalTactics.text, 'feat');
    assert.equal(f.verdict, 'automated');
    const build = (allyAt: { x: number; y: number }): Runner => {
      const r = runner(encounter({
        combatants: [
          pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, weapon: greataxe, triggers: f.triggers }),
          pc('ally', { pos: { ...allyAt, elev: 0 }, initiativeBonus: 10, powers: [mba(7, '1d8+2')] }),
          monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
        ], options: { autoPlayerReactions: true },
      }));
      r.start(); r.untilTurn('ally');
      return r;
    };
    const flank = build({ x: 4, y: 2 });
    flank.d20(15).die(8, 1, 6);
    assert.equal(dealt(swing(flank, 'ally')), 6 + 2);
    const side = build({ x: 3, y: 3 });
    side.d20(15).die(8, 1, 6);
    assert.equal(dealt(swing(side, 'ally')), 1 + 2, 'adjacent to the orc but not opposite the hero');
  });

  it('Inescapable Fate (prod): anyone\'s hit on the target is rerolled, the higher kept', () => {
    const c = card({ name: 'Inescapable Fate', attackType: 'Ranged weapon', target: 'One creature', attackLine: 'Charisma vs. AC', hitLine: PROD.inescapable.hit });
    const g = grants(c.def.hit)[0];
    assert.deepEqual(g.trigger.filter, { rollBy: 'anyone', onlyOther: 'target' });
    assert.deepEqual(specOf(g.trigger), { kind: 'rerollDamage', keep: 'higher' });
    const r = table({ hero: { triggers: [damageReroll('Inescapable Fate', { keep: 'higher' }, { actionCost: 'none', auto: true, filter: { rollBy: 'anyone', otherId: 'orc' } })] }, ally: { pos: { x: 2, y: 3, elev: 0 } } });
    r.untilTurn('ally');
    r.d20(15).die(8, 1, 7);
    assert.equal(dealt(swing(r, 'ally')), 7 + 2);
  });

  it('Leave It Dead (prod): the Hit line\'s grant for the encounter, the Miss line\'s until the end of the next turn', () => {
    const c = card({ name: 'Leave It Dead', attackType: 'Ranged weapon', target: 'One creature', attackLine: 'Charisma vs. Fortitude', hitLine: PROD.leaveItDead.hit, usage: 'Daily' });
    const h = grants(c.def.hit)[0];
    assert.equal(h.duration, 'encounter');
    assert.deepEqual(h.trigger.filter, { rollBy: 'selfOrAlly', onlyOther: 'target' });
    assert.deepEqual(specOf(h.trigger), { kind: 'rerollDamage', keep: 'second', dice: 'max' });
    assert.deepEqual(c.notes.filter(n => /maximum result/.test(n)), []);
  });
});

// ── 4. Compiled from prod text ──────────────────────────────────────────────

describe('O-REROLL-C — the partial-dice cards compile from prod text', () => {
  it('Raptor\'s Eye Rage: a standing one-die grant on the rage\'s clock', () => {
    const c = card({ name: "Raptor's Eye Rage", attackType: 'Melee weapon', target: 'One creature', attackLine: 'Strength vs. AC', hitLine: '5[W] + Strength modifier damage.', effectLine: PROD.raptor.effect, usage: 'Daily', keywords: ['Primal', 'Rage', 'Weapon'] });
    const g = grants(c.def.effect)[0];
    assert.equal(g.duration, 'stance');
    assert.deepEqual(g.grant, { uses: 'standing' });
    assert.deepEqual(specOf(g.trigger), { kind: 'rerollDamage', keep: 'second', dice: 'one' });
    assert.ok(c.def.effect.findIndex(e => e.kind === 'stance') < c.def.effect.indexOf(g), 'the rage is entered first');
    // In play: the grant rides the rage's clock and is offered on the next hit.
    const rage = power({ name: "Raptor's Eye Rage", action: 'minor', kind: 'utility', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect: c.def.effect });
    const r = table({ seats: true, hero: { powers: [mba(7, '2d6+4'), rage] } });
    r.do({ type: 'Attack', actorId: 'hero', powerId: rage.id, targetIds: ['hero'] });
    const held = r.at('hero').conditions.find(x => x.data?.trigger);
    assert.equal(held?.duration.kind, 'stance', 'the grant ends with the rage');
    r.d20(15).die(6, 1, 4);
    const dec = ev(swing(r), 'DecisionOpened').decision;
    assert.deepEqual(dec.options.map(o => o.dicePick), ['the 1 on a d6', 'the 4 on a d6']);
  });
  it('Argent Mantle: the avenger\'s attack powers for the encounter, and "this one" on its own Hit list', () => {
    const c = card({ name: 'Argent Mantle', className: 'Avenger', attackType: 'Close burst 1', target: 'Each enemy in burst', attackLine: 'Wisdom vs. Fortitude', hitLine: '2d10 + Wisdom modifier radiant and thunder damage.', effectLine: PROD.argent.effect, usage: 'Daily' });
    const g = grants(c.def.effect)[0];
    assert.deepEqual(g.trigger.filter, { powerClass: ['avenger'] });
    assert.ok(c.def.hit.some(e => e.kind === 'rerollDamage'));
    assert.deepEqual(c.notes.filter(n => /reroll/.test(n)), []);
  });
  it('Timeless Step: the [W] dice showing 2 or less against an enemy in the aura, until higher, on the aura\'s clock', () => {
    const c = card({ name: 'Timeless Step', type: 'Utility', actionType: 'Minor Action', attackType: 'Personal', effectLine: PROD.timeless.effect, usage: 'Daily' });
    const g = grants(c.def.effect)[0];
    assert.equal(g.duration, 'eont');
    assert.deepEqual(specOf(g.trigger), { kind: 'rerollDamage', keep: 'second', dice: 'atMost', atMost: 2, until: true, weaponDiceOnly: true });
    assert.ok(c.def.effect.some(e => e.kind === 'aura'), 'the aura and its slow are read as before');
    assert.deepEqual(c.notes, []);
  });
  it('Justice\'s Wrath, the Stormraider feature, Sneaky Stabber, Brutal Reach, Dawn Hunter Training, Nimble Dodge: automated', () => {
    for (const [name, text, kind] of [["Justice's Wrath", PROD.justice.text], ['Level 5 Stormraider Feature', PROD.stormraider.text], ['Sneaky Stabber', PROD.sneaky.text, 'feat'], ['Brutal Reach', PROD.brutalReach.text, 'feat'], ['Dawn Hunter Training', PROD.dawnHunter.text, 'feat'], ['Nimble Dodge', PROD.nimbleDodge.text, 'feat']] as const) {
      const f = feature(name, text, (kind ?? 'classFeature') as never);
      assert.equal(f.verdict, 'automated', `${name}: ${f.notes.join(' | ')}`);
    }
    const reach = feature('Brutal Reach', PROD.brutalReach.text, 'feat');
    assert.deepEqual(reach.triggers[0].filter?.weaponProperty, ['reach']);
    assert.deepEqual(specOf(reach.triggers[0]), { kind: 'rerollDamage', keep: 'second', dice: 'atMost', atMost: 1, weaponDiceOnly: true });
  });
  it('Daggermaster\'s Action: the action point buys the attack OR the damage reroll; Kensei\'s check half stays by hand', () => {
    const d = feature("Daggermaster's Action", PROD.daggermaster.text);
    assert.equal(d.verdict, 'automated');
    assert.deepEqual(d.triggers.map(t => [t.when, t.actionPointCost, t.filter?.weaponName]), [['missed', 1, ['dagger']], ['hit', 1, ['dagger']]]);
    const k = feature('Kensei Control Action', PROD.kensei.text);
    assert.deepEqual(k.triggers.map(t => t.when), ['missed', 'hit']);
    assert.equal(k.notes.length, 1);
  });
  it('items: Manual of Ninjutsu by the item\'s level, Staff of Fiery Might up to its bonus, Pelor\'s Scepter\'s tier, Vorpal Weapon', () => {
    const tiers = (level: number): number | undefined => specOf(itemTriggers(item('Manual of Ninjutsu', { Property: PROD.manual.property }, level)).find(t => specOf(t)))?.atMost;
    assert.equal(tiers(3), 1); assert.equal(tiers(13), 2); assert.equal(tiers(28), 3);
    const manual = itemTriggers(item('Manual of Ninjutsu', { Property: PROD.manual.property }, 13))[0];
    assert.equal(manual.when, 'hit', 'the hit window, not "used a power" (where no damage roll is open)');
    assert.deepEqual(manual.filter, { powerName: ["assassin's strike"], requiresCA: true });
    const staff = itemPowers(item('Staff of Fiery Might', { Power: PROD.staffFiery.power }, 8, 2))[0];
    assert.deepEqual(staff.trigger?.filter, { keyword: ['fire'] });
    assert.deepEqual(specOf(staff.trigger), { kind: 'rerollDamage', keep: 'second', dice: 'upTo', count: 2 });
    const pelor = itemTriggers(item("Pelor's Scepter", { Property: PROD.pelor.property }, 29, 6));
    assert.deepEqual(pelor.map(t => specOf(t)?.atMost), [1, 2], 'one or the other, never both');
    const vorpal = itemTriggers(item('Vorpal Weapon', { Property: PROD.vorpal.property }, 30, 6))[0];
    assert.deepEqual(specOf(vorpal), { kind: 'rerollDamage', keep: 'second', dice: 'max', until: true });
  });
});

// ── 5. The O-REROLL-A/-B leftovers ────────────────────────────────────────────

describe('O-REROLL-C — Speaker\'s Action, Avandra\'s Whisper, Dawn Hunter Training: one card, several heads', () => {
  it('Speaker\'s Action (prod): after the point, the damage roll\'s one die — the seat picks it, the better kept', () => {
    const f = feature("Speaker's Action", PROD.speaker.text);
    assert.equal(f.verdict, 'automated');
    const r = table({ seats: true, hero: { triggers: f.triggers } });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    r.d20(15).die(6, 1, 4);
    const dec = ev(swing(r), 'DecisionOpened').decision;
    assert.deepEqual(dec.options.map(o => o.rerollPick), [[0], [1]]);
    r.die(6, 5);
    assert.equal(dealt(r.do({ type: 'React', actorId: 'hero', decisionId: dec.id, powerId: dec.options[0].powerId, dice: [0] } as Command)), 5 + 4 + 4);
  });
  it('Avandra\'s Whisper (prod): its daily answers the damage roll in the hit window with the damage head', () => {
    const c = item("Avandra's Whisper", { Power: PROD.avandra.power }, 17, 4);
    const p = itemPowers(c)[0];
    assert.equal(p.trigger?.when, 'missed');
    assert.deepEqual(p.trigger?.also?.map(h => h.when), ['hit']);
    assert.deepEqual(p.notAutomated ?? [], []);
    const blade = { name: 'Short Sword', dieExpr: '1d6', groups: ['light blade'], properties: ['off-hand'], enhancement: 4, enchantmentName: "Avandra's Whisper" };
    const r = table({ seats: true, hero: { weapon: blade as never, powers: [power({ name: 'Blade Strike', keywords: ['weapon'], attack: { vs: 'ac', bonus: 7, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { weaponDice: 2, flat: 4, type: [] } }] }), p] } });
    r.d20(15).die(6, 1, 1);
    const dec = ev(swing(r), 'DecisionOpened').decision;
    assert.equal(dec.kind, 'attackHit');
    r.die(6, 6, 6);
    const after = r.do({ type: 'React', actorId: 'hero', decisionId: dec.id, powerId: dec.options[0].powerId });
    assert.ok(dealt(after) >= 6 + 6 + 4, 'the damage head rolled the damage again (not the attack roll)');
    assert.equal(r.at('hero').powers.find(x => x.def.id === p.id)?.expended, true, 'the daily is spent');
  });
  it('Dawn Hunter Training: elven accuracy answers the hit window — every die again, the higher total — and is spent', () => {
    const ea = card({ name: 'Elven Accuracy', type: 'Utility', actionType: 'Free Action', triggerLine: PROD.elvenAccuracy.trigger, effectLine: PROD.elvenAccuracy.effect, usage: 'Encounter' }).def;
    const r = table({ seats: true, hero: { powers: [mba(7, '2d6+4'), ea], features: ['dawnHunterTraining'] } });
    r.d20(15).die(6, 1, 2);
    const dec = ev(swing(r), 'DecisionOpened').decision;
    assert.equal(dec.kind, 'attackHit');
    assert.deepEqual(dec.options[0].answer, { rerollDamage: 'higher' });
    r.die(6, 5, 6);
    assert.equal(dealt(r.do({ type: 'React', actorId: 'hero', decisionId: dec.id, powerId: ea.id })), 5 + 6 + 4);
    assert.equal(r.at('hero').powers.find(x => x.def.id === ea.id)?.expended, true);
  });
});

describe('O-REROLL-C — Dragon-Slayer\'s Action, Boon of Kukulkan, Bowstring of Accuracy, Nimble Dodge', () => {
  it('Dragon-Slayer\'s Action (prod): a failed save against a dragon\'s condition — the action point ends it', () => {
    const f = feature("Dragon-Slayer's Action", PROD.dragonSlayer.text);
    assert.equal(f.verdict, 'automated');
    const save = f.triggers.find(t => t.when === 'saveFailed')!;
    assert.deepEqual(save.filter, { otherIs: { kind: 'target.creatureType', any: ['dragon'] } });
    assert.equal(save.actionPointCost, 1);
    const breath = monsterAttack('Frost Breath', 20, 'ref', '1d4', { hit: [{ kind: 'condition', condition: 'slowed', duration: 'saveEnds' }] });
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, triggers: f.triggers }),
        monster('drake', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, creatureType: ['dragon'], powers: [breath], maxHp: 200 }),
      ], options: { autoPlayerReactions: true, autoRolls: { saves: true } },
    }));
    r.start();
    r.d20(19);
    r.do({ type: 'Attack', actorId: 'drake', powerId: breath.id, targetIds: ['hero'] });
    assert.ok(r.at('hero').conditions.some(c => c.kind === 'slowed'));
    r.untilTurn('hero');
    r.d20(3);
    const events = r.endTurn();
    assert.ok(fired(events, "Dragon-Slayer's Action (end the condition)"), 'answered the failed save');
    assert.ok(!r.at('hero').conditions.some(c => c.kind === 'slowed'), 'the slow ended');
    assert.equal(r.at('hero').actions.actionPoints, 0, 'the action point paid for it');
  });

  it('Boon of Kukulkan (prod): +2 to a failed skill check\'s reroll as well', () => {
    const c = item('Boon of Kukulkan', { Property: PROD.kukulkan.property }, 8, 0);
    const mod = (c as unknown as { property: { modifiers: Array<{ rerollChecks?: boolean; value: number }> } }).property.modifiers[0];
    assert.equal(mod.rerollChecks, true);
    const reroll: TriggerDef = { when: 'skillCheckFailed', who: 'self', then: { effects: [{ kind: 'rerollCheck', keep: 'second' }] }, actionCost: 'none', auto: true, label: 'Test Check Reroll' };
    const r = table({ hero: { triggers: [reroll], modifiers: [mod as never] } });
    r.d20(2, 10);
    const events = r.do({ type: 'SkillCheck', actorId: 'hero', skill: 'athletics', dc: 18 } as Command);
    const rr = evs(events, 'RollMade').find(x => /reroll/.test(x.label ?? ''))!;
    assert.ok(rr.breakdown.some(b => b.value === 2), `the +2 rides the reroll (${JSON.stringify(rr.breakdown)})`);
  });

  it('Bowstring of Accuracy (prod): the power reads the elf ally by its race and spends fey step', () => {
    const c = item('Bowstring of Accuracy', { Power: PROD.bowstring.power, Property: PROD.bowstring.property }, 8, 0);
    const p = itemPowers(c)[0];
    assert.equal(p.trigger?.when, 'missed');
    assert.deepEqual(p.notAutomated ?? [], []);
    const feyStep = power({ name: 'Fey Step', action: 'move', usage: { kind: 'encounter' }, kind: 'utility', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' } });
    const bowShot = power({ name: 'Bow Shot', keywords: ['weapon'], area: { kind: 'ranged', range: 20, weapon: true }, attack: { vs: 'ac', bonus: 7, kind: 'ranged', weapon: true }, hit: [{ kind: 'damage', damage: { weaponDice: 1, flat: 4, type: [] } }] });
    const build = (race: string): Runner => {
      const r = runner(encounter({
        combatants: [
          pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, weapon: longbow, powers: [bowShot, feyStep, p], controller: 'brain' }),
          pc('ally', { pos: { x: 1, y: 2, elev: 0 }, initiativeBonus: 10, race }),
          monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
        ], options: { autoPlayerReactions: true },
      }));
      r.start();
      return r;
    };
    const elf = build('Elf');
    elf.d20(2, 18).die(10, 5);
    const ev1 = elf.do({ type: 'Attack', actorId: 'hero', powerId: bowShot.id, targetIds: ['orc'] });
    assert.ok(fired(ev1, 'Bowstring of Accuracy (power)'));
    assert.equal(elf.at('hero').powers.find(x => x.def.name === 'Fey Step')?.expended, true);
    const human = build('Human');
    human.d20(2, 18);
    assert.ok(!fired(human.do({ type: 'Attack', actorId: 'hero', powerId: bowShot.id, targetIds: ['orc'] }), 'Bowstring of Accuracy (power)'), 'no elf ally on the board');
  });

  it('Nimble Dodge: Second Chance\'s forced reroll takes -5 and cannot crit', () => {
    const sc = card({ name: 'Second Chance', type: 'Utility', actionType: 'Immediate Interrupt', triggerLine: PROD.secondChance.trigger, effectLine: PROD.secondChance.effect, usage: 'Encounter' }).def;
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, powers: [mba(7, '1d8+4'), sc], features: ['nimbleDodge'] }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 200 }),
      ], options: { autoPlayerReactions: true },
    }));
    r.start();
    r.d20(15, 20);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['hero'] });
    assert.ok(fired(events, 'Second Chance'));
    const rr = evs(events, 'RollMade').find(x => /\(reroll\)/.test(x.label ?? ''))!;
    assert.ok(rr.breakdown.some(b => b.label === 'forced reroll penalty' && b.value === -5));
    const res = evs(events, 'AttackResolved')[0];
    assert.notEqual(res.outcome, 'crit', 'a natural 20 on the forced reroll is not a critical hit');
  });
});
