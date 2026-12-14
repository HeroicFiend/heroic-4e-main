/**
 * 0.8.351 — lane O-GRAMMAR-C item 3: drop-trigger bodies, rolls the engine now makes, and the sentences left by O-GRAMMAR-A.
 *
 * Prod text (heroic4e.com/api/entries/<id>, read Nov 5):
 * - ID_FMP_POWER_5506 Fires of Life, Hit: "1d6 + Wisdom modifier fire damage, and ongoing 5 fire damage (save ends). If the target
 *   drops to 0 hit points before it saves against the ongoing damage, one creature of your choice within 5 squares of the target
 *   regains hit points equal to 5 + your Constitution modifier." — the second sentence was a note.
 * - ID_FMP_POWER_3395 Obliterating Blaze, Effect: "Arcane fire continually burns in your target's veins. When the target is reduced
 *   to 0 hit points or fewer (if this happens before the end of the encounter), make a secondary attack." Secondary Attack:
 *   Intelligence vs. Fortitude; Secondary Target: "Each enemy within 2 squares of the primary target"; Hit 4d10 fire; Miss half.
 *   — the secondary kept a manual gate and was never swung.
 * - ID_FMP_POWER_2946 Prophesied Strike, Hit: "… The next time you or an ally attacks the target before the end of your next turn,
 *   the attacker rolls a d20 twice and uses either result." — said by hand.
 * - ID_FMP_POWER_9809 Inevitable Winter, Effect: "When the target saves against any effect, you can roll a d20. If your roll is
 *   higher than the target's save, the target instead fails the saving throw (save ends)." — said by hand.
 * - ID_FMP_POWER_5685 Arrow of Ill Omen, Effect: "Choose an ally within 10 squares of you. Until the end of the encounter, when that
 *   ally hits the target but does not score a critical hit, you roll a d20. If you roll a 15 or higher, that attack becomes a
 *   critical hit, and this effect ends." — said by hand.
 * - ID_FMP_POWER_7445 Creation Secret, Trigger: "You use a magic item's daily power"; Effect "Roll a d20. If you roll 10 or higher,
 *   the use of the daily power is not expended." — the trigger was not understood.
 * - ID_HOS_COMPANION_8_POWERCARD_1 Displacer Beast (the Binder's Greater Summon [Fey Pact]), "Displacement (Illusion)": "When a
 *   melee or a ranged attack hits the displacer beast, roll a d20. On a 10 or higher, the attack misses instead. On a 9 or lower,
 *   the displacer beast loses this trait until the start of your next turn."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-grammar-c-1105-rolled.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, mba, monster, monsterAttack, pc, power, runner, type Runner } from './harness.js';
import type { Effect, PowerDef } from '../../src/combat/index.js';
import { compileCard } from './d-grammar-1103-kit.js';
import { companionChanceTrait } from '../../src/combat/oGrammarC.js';

const FIRES = compileCard({
  id: 'ID_FMP_POWER_5506', name: 'Fires of Life', usage: 'Daily', action: 'Standard action', attackType: 'Close burst 1', keywords: 'Fire, Healing, Primal',
  Target: 'Each enemy in burst', Attack: 'Wisdom vs. Reflex', Miss: 'Half damage.',
  Hit: '1d6 + Wisdom modifier fire damage, and ongoing 5 fire damage (save ends). If the target drops to 0 hit points before it saves against the ongoing damage, one creature of your choice within 5 squares of the target regains hit points equal to 5 + your Constitution modifier.',
});
const BLAZE = compileCard({
  id: 'ID_FMP_POWER_3395', name: 'Obliterating Blaze', usage: 'Daily', action: 'Standard action', attackType: 'Melee weapon', keywords: 'Arcane, Fire, Weapon',
  'Primary Target': 'One creature', Attack: 'Intelligence vs. AC', Hit: '5[W] + Intelligence modifier damage.',
  Effect: "Arcane fire continually burns in your target's veins. When the target is reduced to 0 hit points or fewer (if this happens before the end of the encounter), make a secondary attack.",
  ' Secondary Attack': 'Intelligence vs. Fortitude', ' Secondary Target': 'Each enemy within 2 squares of the primary target', ' Hit': '4d10 fire damage', ' Miss': 'Half damage.',
} as never);
const PROPHESIED = compileCard({
  id: 'ID_FMP_POWER_2946', name: 'Prophesied Strike', usage: 'Encounter', action: 'Standard action', attackType: 'Melee weapon', keywords: 'Divine, Weapon',
  Target: 'One creature', Attack: 'Charisma vs. AC',
  Hit: '1[W] + Charisma modifier damage. The next time you or an ally attacks the target before the end of your next turn, the attacker rolls a d20 twice and uses either result.',
});
const WINTER = compileCard({
  id: 'ID_FMP_POWER_9809', name: 'Inevitable Winter', usage: 'Daily', action: 'Standard action', attackType: 'Ranged 10', keywords: 'Cold, Implement, Primal',
  Target: 'One creature', Attack: 'Wisdom vs. Will', Hit: '3d10 + Wisdom modifier damage.', Miss: 'Half damage.',
  Effect: "When the target saves against any effect, you can roll a d20. If your roll is higher than the target's save, the target instead fails the saving throw (save ends).",
});
const OMEN = compileCard({
  id: 'ID_FMP_POWER_5685', name: 'Arrow of Ill Omen', usage: 'Daily', action: 'Standard action', attackType: 'Ranged weapon', keywords: 'Divine, Weapon',
  Target: 'One creature', Attack: 'Charisma vs. AC', Hit: '2[W] + Charisma modifier damage.', Miss: 'Half damage.',
  Effect: 'Choose an ally within 10 squares of you. Until the end of the encounter, when that ally hits the target but does not score a critical hit, you roll a d20. If you roll a 15 or higher, that attack becomes a critical hit, and this effect ends.',
});
const SECRET = compileCard({
  id: 'ID_FMP_POWER_7445', name: 'Creation Secret', usage: 'Encounter', action: 'Free Action', attackType: 'Personal', keywords: 'Divine',
  Trigger: "You use a magic item's daily power",
  Effect: 'Roll a d20. If you roll 10 or higher, the use of the daily power is not expended.',
});

const attackOf = (d: PowerDef, bonus = 40): PowerDef => ({ ...d, attack: { ...d.attack!, bonus } } as PowerDef);
const rolls = (r: Runner) => r.log.map(e => e.body).filter(b => b.type === 'RollMade') as Array<{ label: string; value: number; kind: string }>;
const resolved = (r: Runner) => r.log.map(e => e.body).filter(b => b.type === 'AttackResolved') as Array<{ targetId?: string; outcome?: string; hit?: boolean; crit?: boolean }>;

describe('O-GRAMMAR-C #3 — drop bodies', () => {
  it('Fires of Life: the drop rider is read, gated on the ongoing damage; nothing noted', () => {
    assert.deepEqual(FIRES.notAutomated, []);
    const g = FIRES.def.hit.find(e => e.kind === 'grantTrigger') as Extract<Effect, { kind: 'grantTrigger' }>;
    assert.equal(g.trigger.when, 'drops');
    const gate = g.trigger.then.effects![0] as Extract<Effect, { kind: 'when' }>;
    assert.deepEqual(gate.predicate, { kind: 'target.has', condition: 'ongoing' });
    assert.equal((gate.then[0] as { who?: string }).who, 'oneCreatureWithin5OfTarget');
  });

  it('Fires of Life in play: the orc drops with the ongoing fire on it — an ally within 5 regains 5 + Con; after a save, nothing', () => {
    for (const saved of [false, true]) {
      const r = runner(encounter({ combatants: [
        pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 50, abilities: { str: 12, con: 14, dex: 12, int: 10, wis: 18, cha: 10 }, powers: [attackOf(FIRES.def), mba(5, '1d8', { id: 'mba-h' })] }),
        pc('ally', { pos: { x: 5, y: 3, elev: 0 }, initiativeBonus: 25, maxHp: 40, powers: [mba(40, '1d8+100', { id: 'mba-a' })] }),
        monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 60, controller: 'host' }),
      ] }));
      r.start();
      r.at('ally').hp = 10;
      r.d20(19);
      r.do({ type: 'UsePower', actorId: 'hero', powerId: FIRES.def.id });
      assert.ok(r.at('orc').conditions.some(c => c.kind === 'ongoing'), 'the ongoing fire is on the orc');
      if (saved) for (const c of [...r.at('orc').conditions]) if (c.kind === 'ongoing') r.state.combatants.orc.conditions = r.state.combatants.orc.conditions.filter(x => x.id !== c.id);
      r.endTurn(); r.untilTurn('ally');
      r.d20(19);
      r.do({ type: 'UsePower', actorId: 'ally', powerId: 'mba-a', targetIds: ['orc'] });
      assert.equal(r.at('orc').status.dead, true);
      if (saved) assert.equal(r.at('ally').hp, 10, 'the save ended the rider');
      else assert.ok(r.at('ally').hp > 10, `the ally heals (${r.at('ally').hp})`);
    }
  });

  it('Obliterating Blaze: no secondary swung after the hit; a granted drop trigger makes it from the dropped creature\'s square', () => {
    assert.equal(BLAZE.def.secondary, undefined);
    assert.ok(!BLAZE.notAutomated.some(n => /secondary attack: condition not understood|reduced to 0 hit points or fewer \($/i.test(n)), JSON.stringify(BLAZE.notAutomated));
    const g = BLAZE.def.effect.find(e => e.kind === 'grantTrigger') as Extract<Effect, { kind: 'grantTrigger' }>;
    const sec = g.trigger.then.effects![0] as Extract<Effect, { kind: 'secondaryAttack' }>;
    assert.equal(sec.kind, 'secondaryAttack');
    assert.equal(sec.who, 'aroundTarget');
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 50, powers: [attackOf(BLAZE.def), mba(5, '1d8', { id: 'mba-h' })] }),
      pc('ally', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 25, maxHp: 40, powers: [mba(40, '1d8+100', { id: 'mba-a' })] }),
      monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200, controller: 'host' }),
      monster('gob', { pos: { x: 6, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200, controller: 'host' }),
      monster('far', { pos: { x: 10, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200, controller: 'host' }),
    ] }));
    r.start();
    r.d20(19);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: BLAZE.def.id, targetIds: ['orc'] });
    const swungAtGob = () => resolved(r).filter(x => x.targetId === 'gob').length;
    assert.equal(swungAtGob(), 0, 'nothing more after the hit');
    r.endTurn(); r.untilTurn('ally');
    r.at('orc').hp = 5;
    r.d20(19, 15);
    r.do({ type: 'UsePower', actorId: 'ally', powerId: 'mba-a', targetIds: ['orc'] });
    assert.equal(r.at('orc').status.dead, true);
    assert.equal(swungAtGob(), 1, 'the secondary is made against the enemy within 2 squares of the dropped orc');
    assert.ok(r.at('gob').hp < 200, `gob ${r.at('gob').hp}`);
    assert.equal(r.at('far').hp, 200, 'beyond 2 squares');
    assert.equal(resolved(r).filter(x => x.targetId === 'ally').length, 0, 'enemies only');
  });
});

describe('O-GRAMMAR-C #3 — rolls the engine makes', () => {
  function trio(p: PowerDef): Runner {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 50, powers: [attackOf(p), mba(5, '1d8', { id: 'mba-h' })] }),
      pc('ally', { pos: { x: 5, y: 3, elev: 0 }, initiativeBonus: 25, maxHp: 40, powers: [mba(6, '1d8', { id: 'mba-a' })] }),
      monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 300, controller: 'host', defenses: { ac: 20, fort: 15, ref: 15, will: 15 } }),
    ] }));
    r.start();
    return r;
  }

  it('Prophesied Strike: the ally\'s next attack on the target rolls two dice and keeps the higher; spent by that attack', () => {
    assert.deepEqual(PROPHESIED.notAutomated, []);
    const r = trio(PROPHESIED.def);
    r.d20(19);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: PROPHESIED.def.id, targetIds: ['orc'] });
    assert.ok(r.at('orc').conditions.some(c => c.data?.chanceMark?.rollTwiceVs));
    r.endTurn(); r.untilTurn('ally');
    r.d20(3, 17);
    r.do({ type: 'UsePower', actorId: 'ally', powerId: 'mba-a', targetIds: ['orc'] });
    const roll = rolls(r).filter(x => x.kind === 'd20').pop()!;
    assert.equal((roll as unknown as { natural: number }).natural, 17, 'the higher die');
    assert.ok(!r.at('orc').conditions.some(c => c.data?.chanceMark?.rollTwiceVs), 'spent');
  });

  it('Inevitable Winter: a save that the caster\'s die beats fails; one it does not beat stands', () => {
    assert.deepEqual(WINTER.notAutomated, []);
    for (const [die, fails] of [[18, true], [5, false]] as const) {
      const r = trio(WINTER.def);
      r.d20(19);
      r.do({ type: 'UsePower', actorId: 'hero', powerId: WINTER.def.id, targetIds: ['orc'] });
      assert.ok(r.at('orc').conditions.some(c => c.data?.chanceMark?.saveContest), 'the marker is on the orc');
      // A save-ends slow on the orc to save against.
      r.state.combatants.orc.conditions.push({ id: 'fx-slow', kind: 'slowed', sourceId: 'ally', sourceLabel: 'a slow', duration: { kind: 'saveEnds' }, appliedRound: 1, armed: true } as never);
      r.untilTurn('orc');
      // The orc's end-of-turn saves: the slow first (13), the caster's die; then the marker itself.
      r.d20(13, die, 13, die);
      r.endTurn();
      const slowed = r.at('orc').conditions.some(c => c.id === 'fx-slow');
      assert.equal(slowed, fails, `die ${die}: ${JSON.stringify(rolls(r).slice(-4).map(x => x.label))}`);
    }
  });

  it('Arrow of Ill Omen: the chosen ally\'s non-critical hit becomes a critical hit on a 15+, and the omen ends; a 9 leaves it a hit', () => {
    assert.deepEqual(OMEN.notAutomated, []);
    const choose = OMEN.def.effect[0] as Extract<Effect, { kind: 'choose' }>;
    assert.equal(choose.kind, 'choose');
    assert.ok(choose.then.some(e => e.kind === 'affectedBy' && !!e.chanceMark?.critOmen));
    for (const [die, crit] of [[16, true], [9, false]] as const) {
      const r = trio(OMEN.def);
      r.d20(19);
      r.do({ type: 'UsePower', actorId: 'hero', powerId: OMEN.def.id, targetIds: ['orc'] });
      const mark = r.at('orc').conditions.find(c => c.data?.chanceMark?.critOmen);
      assert.ok(mark, 'the omen is on the target');
      assert.equal(mark!.data!.chanceMark!.critOmen!.allyId, 'ally', 'bound to the chosen ally');
      r.endTurn(); r.untilTurn('ally');
      r.d20(18, die);
      r.do({ type: 'UsePower', actorId: 'ally', powerId: 'mba-a', targetIds: ['orc'] });
      const res = resolved(r).filter(x => x.targetId === 'orc').pop()!;
      assert.equal(res.outcome ?? (res.crit ? 'crit' : res.hit ? 'hit' : 'miss'), crit ? 'crit' : 'hit', JSON.stringify(res));
      assert.equal(r.at('orc').conditions.some(c => c.data?.chanceMark?.critOmen), !crit, 'the omen ends on the crit');
    }
  });

  it('Creation Secret: a magic item\'s daily power is the trigger; a 10+ gives the use back', () => {
    assert.deepEqual(SECRET.notAutomated, []);
    assert.deepEqual(SECRET.def.trigger?.filter, { itemPower: true, usage: ['daily'] });
    const ring = power({ name: 'Ring of Light (power)', id: 'ring-power', action: 'minor', usage: { kind: 'daily' }, area: { kind: 'personal' }, targets: { count: 'self' } as never, effect: [{ kind: 'heal', amount: 1, who: 'self' }], fromItem: 'Ring of Light' } as never);
    const plain = power({ name: 'Plain Daily', id: 'plain-daily', action: 'minor', usage: { kind: 'daily' }, area: { kind: 'personal' }, targets: { count: 'self' } as never, effect: [{ kind: 'heal', amount: 1, who: 'self' }] } as never);
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 50, powers: [SECRET.def, ring, plain] }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 60, controller: 'host' }),
    ] }));
    r.start();
    r.d20(14);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'ring-power' });
    assert.equal(r.at('hero').powers.find(p => p.def.id === 'ring-power')!.expended, false, 'the item daily is not expended');
    assert.equal(r.at('hero').powers.find(p => p.def.id === SECRET.def.id)!.expended, true, 'Creation Secret is spent');
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'plain-daily' });
    assert.equal(r.at('hero').powers.find(p => p.def.id === 'plain-daily')!.expended, true, 'a class daily is no trigger');
  });
});

describe('O-GRAMMAR-C #3 — the Displacer Beast\'s Displacement', () => {
  const TEXT = 'When a melee or a ranged attack hits the displacer beast, roll a d20. On a 10 or higher, the attack misses instead. On a 9 or lower, the displacer beast loses this trait until the start of your next turn.';
  it('reads as the creature\'s own rolled trigger', () => {
    const t = companionChanceTrait('Displacement (Illusion)', TEXT)!;
    assert.equal(t.label, 'Displacement');
    assert.equal(t.when, 'hit');
    assert.equal(t.interruptEffect, 'turnHitToMiss');
    assert.deepEqual(t.chance, { die: 'd20', min: 10, text: 'the attack misses instead', onFail: 'suspendUntilOwnerTurn' });
    assert.equal(companionChanceTrait('Special Movement (At-Will; 1/round)', 'Minor Action. Effect: The beast shifts up to half its speed.'), null);
  });

  it('in play: a 12 turns the hit into a miss; a 5 lets it land and the trait is lost until the summoner\'s next turn', () => {
    const t = companionChanceTrait('Displacement (Illusion)', TEXT)!;
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 50 }),
      monster('beast', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 29, maxHp: 100, side: 'party', controller: 'host', ownerId: 'hero', passives: { triggers: [t] } } as never),
      monster('orc', { pos: { x: 5, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 60, controller: 'host', powers: [monsterAttack('Club', 30, 'ac' as never, '1d6+5', { id: 'club' })] }),
    ] }));
    r.start();
    r.untilTurn('orc');
    r.d20(15, 12);
    r.do({ type: 'UsePower', actorId: 'orc', powerId: 'club', targetIds: ['beast'] });
    assert.equal(r.at('beast').hp, 100, 'a 12: the attack misses instead');
    r.d20(15, 5);
    r.state.combatants.orc.actions.standard = 1;
    r.do({ type: 'UsePower', actorId: 'orc', powerId: 'club', targetIds: ['beast'] } as never);
    const after = r.at('beast').hp;
    assert.ok(after < 100, 'a 5: the hit lands');
    assert.ok(r.at('beast').conditions.some(c => /Displacement: lost/.test(String(c.data?.label))), 'the trait is lost');
    r.d20(15);
    r.state.combatants.orc.actions.standard = 1;
    r.do({ type: 'UsePower', actorId: 'orc', powerId: 'club', targetIds: ['beast'] } as never);
    assert.ok(r.at('beast').hp < after, 'no roll while it is lost');
    r.untilTurn('hero');
    assert.ok(!r.at('beast').conditions.some(c => /Displacement: lost/.test(String(c.data?.label))), 'back at the start of the summoner\'s turn');
  });
});
