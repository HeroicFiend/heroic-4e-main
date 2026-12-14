/**
 * Lane O-MOVE-HEADS (0.8.353; O-CONJ-C's and O-SIGHT-OA's by-hand movement heads): the hero provoke sentences, a shift as a
 * move, the brain around "shifting provokes", the monster movement and reaction heads.
 *
 * Prod text (heroic4e.com/api/entries, read 2026-11-06): Viper's Strike 08166591-cb92-4d56-a108-99545856bb88, Bond of Foresight
 * a0a4a550-30db-480d-9d65-718c712343a0, Disorienting Strike 23a686b1-f505-4b32-8ea5-fbabf0995b90, Thug's Trick 35614cdd…, Fell the
 * Foe 12060913-9be7-4e07-b51a-d1948cc44d77, Sly Gambit b5b82a10-90b2-46f4-ab00-b3d15636ba88, Realm of Battle
 * 2905efba-bb14-4f26-a7d6-03d49ee24745, Reaving Axe Brute 4e5e8711…; monsters Ghesh a808b9de…, Gharash Vren bde7bc35…, Blackstar
 * Prowler 0ba4f2f0…, Dragotha 1c6e4bfe…, Broken Builder Cultist 047172eb… (Fanatical Aura), Sunwarped Wretch 09b561f5… (Swarming
 * Wretches), and the 1,550 triggered statblocks of the O-SIGHT-OA cache (Kirre, Elder Red Dragon, Pennel, Mahin'drazal Guard,
 * Grayspawn Fleshtearer, Turaglas, Fist of the Stone Tyrant, Cyan Bloodbane, Pit Fiend, …).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-move-heads-1106.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, evs, mba, monster, monsterAttack, pc, runner, type Runner } from './harness.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { compileMonster, monsterSetupFrom } from '../../src/combat/compileMonster.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { readProvokesSentence1106, provokeTrait1106 } from '../../src/combat/readers/provokesWhen-1106.js';
import { _brainInternal, monsterPlaybook } from '../../src/proving/brain.js';
import type { Command, ConditionData, Decision, PowerDef } from '../../src/combat/types.js';
import type { Monster, MonsterPower } from '../../src/monsterTypes.js';

const head = (owner: string, text: string) => parseTriggerText(text, undefined, owner);
const AB = { str: 16, con: 12, dex: 14, int: 10, wis: 18, cha: 12 };
function card(input: Partial<PcPowerInput> & { name: string }, level = 5): { def: PowerDef; notes: string[] } {
  const out = compilePcPower({
    id: `pw-${input.name.toLowerCase().replace(/[^a-z]+/g, '-')}`, usage: 'Encounter', actionType: 'Standard action', attackType: 'Melee weapon',
    rangeLine: 'Melee weapon', keywords: ['Weapon'], className: null, level, target: 'One creature', attackLine: 'Strength vs. AC',
    hitLine: null, missLine: null, effectLine: null, computedAttackBonus: 8, ...input,
  } as PcPowerInput, { level, abilities: AB, weaponDieExpr: '1d8' });
  return { def: out.def, notes: out.notAutomated };
}

function statblock(name: string, powers: Array<Partial<MonsterPower> & { name: string }>, traits: Array<{ name: string; description: string }> = []): Monster {
  return {
    id: 'test', name, level: 5, role: 'controller', groupRole: 'standard',
    origin: 'natural', type: 'humanoid', size: 'medium', keywords: [],
    abilities: { str: 16, con: 14, dex: 12, int: 10, wis: 12, cha: 10 },
    hp: 200, bloodiedValue: 100, ac: 21, fortitude: 18, reflex: 17, will: 16,
    speed: 6, speedModifiers: [], initiative: 4, actionPoints: 0, savingThrows: 0,
    resistances: [], immunities: [], vulnerabilities: [],
    perception: 2, senses: [], languages: [], skills: {},
    equipment: [], alignment: 'evil', xp: 200, tags: [],
    createdBy: 'test', createdAt: 0, updatedAt: 0,
    powers: powers.map((p, i) => ({ id: `p${i + 1}`, actionType: 'standard', usage: 'at-will', keywords: [], sortOrder: i, ...p })) as MonsterPower[],
    traits: traits.map((t, i) => ({ id: `t${i + 1}`, ...t })),
  } as Monster;
}
const triggered = (name: string, cost: 'interrupt' | 'reaction' | 'opportunity', triggerCondition: string, effect = 'The triggering creature is immobilized (save ends).') =>
  ({ name, actionType: 'triggered', triggerResponse: cost, triggerCondition, effect }) as const;
const plain = (id: string, x: number, y: number, over: Record<string, unknown> = {}) => ({ kind: 'monster', id, name: id, side: 'enemy', controller: 'brain', pos: { x, y, elev: 0 }, level: 1, role: 'soldier', groupRole: 'standard', size: 'medium', maxHp: 300, speed: 6, defenses: { ac: 10, fort: 10, ref: 10, will: 10 }, powers: [monsterAttack('Slam', 6, 'ac', '1d8+3', { basic: 'melee' })], initiativeBonus: 0, ...over });
function withStatblock(m: Monster, monAt: { x: number; y: number }, heroAt = { x: 2, y: 2 }, extra: unknown[] = [], options: Record<string, unknown> = { autoPlayerReactions: true }): Runner {
  const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
    pc('hero', { pos: { ...heroAt, elev: 0 }, initiativeBonus: 20, maxHp: 200, speed: 8 } as never),
    { ...monsterSetupFrom(m, { id: 'mon', pos: { x: monAt.x, y: monAt.y, elev: 0 }, alerted: true }), initiativeBonus: 1 } as never,
    ...(extra as never[]),
  ], options }));
  r.start();
  return r;
}
const fired = (log: Runner['log'], label: string) => evs(log, 'TriggerFired').filter(e => e.label === label).length;
const oaBy = (log: Runner['log'], id: string): number => evs(log, 'OATaken').filter(o => o.attackerId === id).length;
const provokes = (r: Runner, id: string, sourceId: string | null, p: NonNullable<ConditionData['provokes']>, label = 'card') => {
  r.state.combatants[id].conditions.push({ id: `fx-${id}-${r.state.combatants[id].conditions.length}`, kind: 'provokes', sourceId, sourceLabel: label, duration: { kind: 'untilEndOfEncounter' }, data: { provokes: p } } as never);
};

describe('O-MOVE-HEADS — the hero provoke sentences (prod text)', () => {
  it("Viper's Strike: a shift before the start of your next turn provokes from an ally of your choice", () => {
    const v = card({ name: "Viper's Strike", usage: 'At-Will', hitLine: '1[W] + Strength modifier damage. Level 21: 2[W] + Strength modifier damage.', effectLine: 'If the target shifts before the start of your next turn, it provokes an opportunity attack from an ally of your choice.' }, 1);
    assert.deepEqual(v.def.effect.find(e => e.kind === 'condition'), { kind: 'condition', condition: 'provokes', duration: 'sont', who: 'target', data: { provokes: { acts: ['shift'], from: 'allyOfChoice' } } });
    assert.equal(v.notes.length, 0, v.notes.join(' | '));
  });
  it('Bond of Foresight: "hits or misses you or shifts" → an attack on the avenger or a shift, save ends', () => {
    const b = card({ name: 'Bond of Foresight', usage: 'Daily', attackLine: 'Wisdom vs. AC', hitLine: '2[W] + Wisdom modifier damage.', missLine: 'Half damage.', effectLine: 'When the target hits or misses you or shifts, the target provokes an opportunity attack from you (save ends).' });
    assert.deepEqual(b.def.effect.find(e => e.kind === 'condition'), { kind: 'condition', condition: 'provokes', duration: 'saveEnds', who: 'target', data: { provokes: { acts: ['attackSource', 'shift'], from: 'source' } } });
  });
  it('Disorienting Strike: the target provokes when shifting or teleporting until the end of your next turn; the spread stays by hand', () => {
    const d = card({ name: 'Disorienting Strike', attackLine: 'Dexterity or Strength vs. Reflex', hitLine: '2[W] + Dexterity or Strength modifier damage. The target and any enemy who starts its turn adjacent to the target provoke opportunity attacks from you when shifting or teleporting. This effect lasts until the end of your next turn.' }, 11);
    assert.deepEqual(d.def.hit.find(e => e.kind === 'condition'), { kind: 'condition', condition: 'provokes', duration: 'eont', who: 'target', data: { provokes: { acts: ['shift', 'teleport'], from: 'source' } } });
    assert.ok(d.notes.some(n => /any enemy who starts its turn adjacent to the target.*by hand/.test(n)), d.notes.join(' | '));
  });
  it("Thug's Trick: on the user — the enemies it flanks provoke from it when they shift", () => {
    const t = card({ name: "Thug's Trick", actionType: 'Move Action', attackType: 'Personal', rangeLine: 'Personal', target: null, attackLine: null, keywords: [], effectLine: 'You can shift 1 square. Until the end of your next turn, enemies you flank provoke opportunity attacks from you if they shift.' });
    assert.deepEqual(t.def.effect.find(e => e.kind === 'condition'), { kind: 'condition', condition: 'provokes', duration: 'eont', who: 'self', data: { provokes: { acts: ['shift'], from: 'source', holder: 'flanked' } } });
    assert.equal(t.notes.length, 0);
  });
  it('Fell the Foe: your own opportunity attack that hits and deals damage; prone; the stand-up provokes from you if adjacent', () => {
    const f = card({ name: 'Fell the Foe', actionType: 'Free Action', attackType: 'Personal', rangeLine: 'Personal', target: null, attackLine: null, keywords: [], triggerLine: 'You hit and deal damage with an opportunity attack.', effectLine: 'The attack knocks the foe prone, in addition to its normal effects. Until the end of your next turn, if the opponent attempts to stand, it provokes an opportunity attack from you if you are adjacent to the target.' } as never);
    assert.deepEqual(f.def.trigger?.when, 'hit');
    assert.deepEqual(f.def.trigger?.who, 'self');
    assert.deepEqual(f.def.trigger?.filter, { opportunity: true, dealtDamage: true });
    assert.deepEqual(f.def.trigger?.then.effects, [{ kind: 'knockProne', who: 'target' }, { kind: 'condition', condition: 'provokes', duration: 'eont', who: 'target', data: { provokes: { acts: ['standUp'], from: 'source', adjacentOnly: true } } }]);
    assert.equal(f.notes.length, 0, f.notes.join(' | '));
  });
  it('Sly Gambit: the either/or is a choice — +4 AC or the target provokes on shifts and melee attacks (no longer both, no longer a note)', () => {
    const s = card({ name: 'Sly Gambit', usage: 'At-Will', attackType: 'Melee or Ranged weapon', attackLine: 'Primary ability vs. AC', hitLine: '1[W] + ability modifier damage, and the target makes a melee basic attack against a creature of your choice as a free action. Until the end of your next turn, either you gain a +4 power bonus to AC, or the target provokes opportunity attacks when shifting or making melee attacks. Increase damage to 2[W] + ability modifier at 17th level. Increase damage to 3[W] + ability modifier at 27th level.' });
    const choose = s.def.hit.find(e => e.kind === 'choose') as Extract<PowerDef['hit'][number], { kind: 'choose' }>;
    assert.ok(choose && choose.options?.length === 2);
    assert.equal(choose.options![0].then[0].kind, 'defenseBonus');
    assert.deepEqual((choose.options![1].then[0] as { data?: unknown }).data, { provokes: { acts: ['shift', 'meleeAttack'], from: 'any' } });
    assert.ok(!s.def.hit.some(e => e.kind === 'defenseBonus'), 'the +4 AC is no longer applied outright');
    assert.equal(s.notes.length, 0, s.notes.join(' | '));
  });
  it("Realm of Battle: the 5 radiant is the ENEMIES' at the start of their turns (it had hit the allies), and their shifts provoke", () => {
    const z = card({ name: 'Realm of Battle', usage: 'Daily', hitLine: '3[W] + Strength modifier radiant damage.', missLine: 'Half damage.', effectLine: 'The attack creates a zone of angelic soldiers in a close burst 3. The zone lasts until the end of the encounter. While within the zone, you and your allies gain a +1 power bonus to AC and attack rolls. While within the zone, any enemy takes 5 radiant damage at the start of its turn and provokes opportunity attacks when it shifts.' }, 15);
    const zone = z.def.effect.find(e => e.kind === 'zone') as Extract<PowerDef['effect'][number], { kind: 'zone' }>;
    assert.equal(zone.effects.filters?.onStartTurn, 'enemy');
    assert.equal(zone.effects.filters?.whileInside, 'allyOrSelf');
    assert.equal(zone.effects.shiftProvokes, 'enemy');
  });
  it('the Reaving Axe feats: a crit with the one-handed axe knocks prone, and the first stand-up provokes', () => {
    const c = compileFeature({ id: 'rab', name: 'Reaving Axe Brute', kind: 'feat', text: 'When you are attacking with a one-handed axe and you have proficiency with that weapon, you gain the following two benefits. Whenever you score a critical hit against an enemy, you also knock that enemy prone, and the first time it stands up before the end of your next turn, it provokes an opportunity attack. You can use a power associated with this feat in place of a melee basic attack when making an opportunity attack.', associatedPowers: ['Reaping Strike'] } as never, { level: 11, abilities: AB as never, weaponGroups: ['axe'] });
    const t = c.triggers.find(x => x.when === 'crit');
    assert.ok(t, JSON.stringify(c.lines));
    assert.ok(t!.filter?.ownerIs, 'held to the axe scope');
    assert.deepEqual(t!.then.effects, [{ kind: 'knockProne', who: 'target' }, { kind: 'condition', condition: 'provokes', duration: 'eont', who: 'target', data: { provokes: { acts: ['standUp'], from: 'any', once: true } } }]);
    assert.equal(c.notAutomated.length, 0, c.notAutomated.join(' | '));
  });
  it("monster sentences: Ghesh's and Gharash Vren's Viper's Strike, Dragotha's Curse, Blackstar Charge", () => {
    assert.deepEqual(readProvokesSentence1106("If the target shifts before the start of Ghesh's next turn, it provokes an opportunity attack from an ally of Ghesh's choice.", 'Ghesh'), { acts: ['shift'], from: 'allyOfChoice', duration: 'sont' });
    assert.deepEqual(readProvokesSentence1106("If the target shifts before the end of Gharash Vren's next turn, it provokes an opportunity attack from an ally of Vren's choice.", 'Gharash Vren'), { acts: ['shift'], from: 'allyOfChoice', duration: 'eont' });
    assert.deepEqual(readProvokesSentence1106('When the target stands up, it provokes opportunity attacks from adjacent blackstar prowlers.', 'Blackstar Prowler'), { acts: ['standUp'], from: 'adjacentNamed', named: 'blackstar prowler', duration: 'encounter', once: true });
    const drag = compileMonster(statblock('Dragotha, Ancient Dracolich', [{ name: "Dragotha's Curse", actionType: 'minor', range: 'Ranged 10', hitEffect: 'the target provokes opportunity attacks when it shifts (save ends)', targets: 'one creature' } as never]));
    const curse = drag.powers.find(p => p.name === "Dragotha's Curse")!;
    assert.ok([...curse.hit, ...curse.effect].some(e => e.kind === 'condition' && e.condition === 'provokes'), JSON.stringify(curse));
  });
  it('monster traits: Fanatical Aura and Swarming Wretches', () => {
    assert.deepEqual(provokeTrait1106('Fanatical Aura', 'Aura 1 Any enemy that starts its turn adjacent to the cultist provokes opportunity attacks if it moves or shifts out of this aura.'), { kind: 'shiftOutOfAura', radius: 1, label: 'Fanatical Aura' });
    assert.deepEqual(provokeTrait1106('Swarming Wretches', 'While two or more creatures with swarming wretches are adjacent to the same enemy, that enemy provokes opportunity attacks from adjacent creatures when it stands.'), { kind: 'standsAmong', count: 2, label: 'Swarming Wretches' });
  });
});

describe('O-MOVE-HEADS — the provocations on the board', () => {
  /** orc (first) beside the warlord (5,5), the fighter (7,5) and the rogue (6,4); the orc shifts to (6,6). */
  const vipersBoard = (seats: boolean): Runner => {
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 300, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
      pc('warlord', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 200 }),
      pc('fighter', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 4, maxHp: 200 }),
      pc('rogue', { pos: { x: 6, y: 4, elev: 0 }, initiativeBonus: 3, maxHp: 200 }),
    ], options: { autoPlayerReactions: !seats } }));
    r.start();
    provokes(r, 'orc', 'warlord', { acts: ['shift'], from: 'allyOfChoice' }, "Viper's Strike");
    return r;
  };
  it("Viper's Strike, automatic seats: one ally's opportunity attack (the engine's pick), none from the warlord", () => {
    const r = vipersBoard(false);
    const res = r.do({ type: 'Move', actorId: 'orc', path: [cell(6, 6)], mode: 'shift' } as Command);
    assert.equal(oaBy(res, 'warlord'), 0);
    assert.equal(oaBy(res, 'fighter') + oaBy(res, 'rogue'), 1);
  });
  it("Viper's Strike, a seat warlord: the shift waits on the warlord's pick; the rogue picked gets the window, the fighter none", () => {
    const r = vipersBoard(true);
    r.do({ type: 'Move', actorId: 'orc', path: [cell(6, 6)], mode: 'shift' } as Command);
    const pick = r.state.pendingDecisions.find(d => d.kind === 'chooseTarget') as Extract<Decision, { kind: 'chooseTarget' }> | undefined;
    assert.ok(pick, 'a choose window for the warlord');
    assert.equal(pick!.forId, 'warlord');
    assert.deepEqual([...pick!.candidates].sort(), ['fighter', 'rogue']);
    assert.deepEqual([r.at('orc').pos.x, r.at('orc').pos.y], [6, 5], 'the shift waits');
    r.do({ type: 'ChooseTarget', actorId: 'warlord', decisionId: pick!.id, targetId: 'rogue' } as Command);
    const oa = r.state.pendingDecisions.filter(d => d.kind === 'opportunityAttack');
    assert.deepEqual(oa.map(d => d.forId), ['rogue']);
    r.do({ type: 'TakeOA', actorId: 'rogue', decisionId: oa[0].id } as Command);
    assert.equal(oaBy(r.log, 'rogue'), 1);
    assert.equal(oaBy(r.log, 'fighter'), 0);
    assert.deepEqual([r.at('orc').pos.x, r.at('orc').pos.y], [6, 6], 'then the shift goes on');
  });
  it("Viper's Strike, a seat warlord's window answered 'Engine picks' (or lapsed): the nearest ally gets it and the shift goes on", () => {
    const r = vipersBoard(true);
    r.do({ type: 'Move', actorId: 'orc', path: [cell(6, 6)], mode: 'shift' } as Command);
    const pick = r.state.pendingDecisions.find(d => d.kind === 'chooseTarget')!;
    r.do({ type: 'ResolveDecision', actorId: 'warlord', decisionId: pick.id, choice: 'default' } as Command);
    const oa = r.state.pendingDecisions.filter(d => d.kind === 'opportunityAttack');
    assert.equal(oa.length, 1, 'one ally asked');
    r.do({ type: 'DeclineOA', actorId: oa[0].forId, decisionId: oa[0].id } as Command);
    assert.deepEqual([r.at('orc').pos.x, r.at('orc').pos.y], [6, 6]);
    assert.equal(r.state.suspended, null, 'nothing left parked');
  });
  it('Bond of Foresight: an attack on the avenger provokes from it; an attack on the fighter does not', () => {
    const build = () => {
      const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
        monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 300 }),
        pc('avenger', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 200 }),
        pc('fighter', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 4, maxHp: 200 }),
      ] }));
      r.start();
      provokes(r, 'orc', 'avenger', { acts: ['attackSource', 'shift'], from: 'source' }, 'Bond of Foresight');
      return r;
    };
    const r = build();
    r.d20(15, 5);
    const res = r.do({ type: 'UsePower', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['avenger'] } as Command);
    assert.equal(oaBy(res, 'avenger'), 1);
    const r2 = build();
    r2.d20(15, 5);
    const res2 = r2.do({ type: 'UsePower', actorId: 'orc', powerId: r2.at('orc').powers[0].def.id, targetIds: ['fighter'] } as Command);
    assert.equal(oaBy(res2, 'avenger'), 0);
  });
  it('Disorienting Strike: the orc teleports away from beside the hero — the hero\'s opportunity attack first; from afar, nothing', () => {
    const build = (orcAt: { x: number; y: number }) => {
      const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
        monster('orc', { pos: { ...orcAt, elev: 0 }, initiativeBonus: 20, maxHp: 300, speeds: { teleport: 6 } } as never),
        pc('herald', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 200 }),
      ] }));
      r.start();
      provokes(r, 'orc', 'herald', { acts: ['shift', 'teleport'], from: 'source' }, 'Disorienting Strike');
      return r;
    };
    const r = build({ x: 6, y: 5 });
    const res = r.do({ type: 'Move', actorId: 'orc', path: [cell(10, 5)], mode: 'teleport' } as Command);
    assert.equal(oaBy(res, 'herald'), 1);
    const r2 = build({ x: 9, y: 5 });
    const res2 = r2.do({ type: 'Move', actorId: 'orc', path: [cell(12, 5)], mode: 'teleport' } as Command);
    assert.equal(oaBy(res2, 'herald'), 0);
  });
  it("Thug's Trick: the orc the rogue flanks with the fighter shifts — the rogue's opportunity attack, the fighter's none; unflanked — none", () => {
    const build = (fighterAt: { x: number; y: number }) => {
      const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
        monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 300 }),
        pc('rogue', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 200 }),
        pc('fighter', { pos: fighterAt as never, initiativeBonus: 4, maxHp: 200 }),
      ] }));
      r.start();
      r.state.combatants.rogue.conditions.push({ id: 'fx-thug', kind: 'provokes', sourceId: 'rogue', sourceLabel: "Thug's Trick", duration: { kind: 'untilEndOfEncounter' }, data: { provokes: { acts: ['shift'], from: 'source', holder: 'flanked' } } } as never);
      return r;
    };
    const r = build({ x: 7, y: 5, elev: 0 } as never);
    const res = r.do({ type: 'Move', actorId: 'orc', path: [cell(6, 6)], mode: 'shift' } as Command);
    assert.equal(oaBy(res, 'rogue'), 1);
    assert.equal(oaBy(res, 'fighter'), 0);
    const r2 = build({ x: 7, y: 6, elev: 0 } as never);
    const res2 = r2.do({ type: 'Move', actorId: 'orc', path: [cell(6, 4)], mode: 'shift' } as Command);
    assert.equal(oaBy(res2, 'rogue'), 0);
  });
  it("Blackstar Charge: the prone hero stands up beside two prowlers and an orc — the prowlers' attacks, not the orc's; the next stand-up nothing", () => {
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 300 }),
      monster('p1', { name: 'Blackstar Prowler', pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 1, maxHp: 300 }),
      monster('p2', { name: 'Blackstar Prowler', pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 1, maxHp: 300 }),
      monster('orc', { pos: { x: 5, y: 6, elev: 0 }, initiativeBonus: 1, maxHp: 300 }),
    ] }));
    r.start();
    provokes(r, 'hero', 'p1', { acts: ['standUp'], from: 'adjacentNamed', named: 'blackstar prowler', once: true }, 'Blackstar Charge');
    r.state.combatants.hero.conditions.push({ id: 'fx-prone', kind: 'prone', sourceId: 'p1', duration: { kind: 'untilEndOfEncounter' } } as never);
    const res = r.do({ type: 'StandUp', actorId: 'hero' } as Command);
    assert.equal(oaBy(res, 'p1') + oaBy(res, 'p2'), 2);
    assert.equal(oaBy(res, 'orc'), 0);
    assert.ok(!r.at('hero').conditions.some(x => x.kind === 'provokes'), 'once: it ends as it stands');
  });
  it('Fanatical Aura: the hero started its turn beside the cultist and shifts out of the aura — the cultist attacks; a shift still beside it does not', () => {
    const cult = statblock('Broken Builder Cultist', [{ name: 'Short Sword', actionType: 'standard', attackBonus: 7, defense: 'AC', hitDamage: '1d6+3', range: 'Melee 1', isBasicAttack: true } as never], [{ name: 'Fanatical Aura', description: 'Aura 1 Any enemy that starts its turn adjacent to the cultist provokes opportunity attacks if it moves or shifts out of this aura.' }]);
    const r = withStatblock(cult, { x: 3, y: 2 }, { x: 2, y: 2 });
    r.state.combatants.hero.history.turnStartPos = { x: 2, y: 2 };
    const res = r.do({ type: 'Move', actorId: 'hero', path: [cell(1, 2)], mode: 'shift' } as Command);
    assert.equal(oaBy(res, 'mon'), 1);
    const r2 = withStatblock(cult, { x: 3, y: 2 }, { x: 2, y: 2 });
    r2.state.combatants.hero.history.turnStartPos = { x: 2, y: 2 };
    const res2 = r2.do({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'shift' } as Command);
    assert.equal(oaBy(res2, 'mon'), 0);
  });
  it('Swarming Wretches: standing up between two wretches provokes from both', () => {
    const wretch = (id: string, x: number) => ({ ...monsterSetupFrom(statblock('Sunwarped Wretch', [{ name: 'Spear', actionType: 'standard', attackBonus: 8, defense: 'AC', hitDamage: '2d6+2', range: 'Melee 1', isBasicAttack: true } as never], [{ name: 'Swarming Wretches', description: 'While two or more creatures with swarming wretches are adjacent to the same enemy, that enemy provokes opportunity attacks from adjacent creatures when it stands.' }]), { id, pos: { x, y: 5, elev: 0 }, alerted: true }), initiativeBonus: 1 });
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 300 }), wretch('w1', 4) as never, wretch('w2', 6) as never,
    ] }));
    r.start();
    r.state.combatants.hero.conditions.push({ id: 'fx-prone', kind: 'prone', sourceId: 'w1', duration: { kind: 'untilEndOfEncounter' } } as never);
    const res = r.do({ type: 'StandUp', actorId: 'hero' } as Command);
    assert.equal(oaBy(res, 'w1') + oaBy(res, 'w2'), 2);
  });
});

describe('O-MOVE-HEADS — a shift is a move (RC p.314)', () => {
  const braxat = statblock('Braxat Juvenile', [triggered('Telekinetic Barrier', 'interrupt', 'An enemy marked by the juvenile and within 3 squares of it moves away from it.')]);
  it('Braxat Juvenile: the marked hero SHIFTS away — answered (a shift had let it by)', () => {
    const r = withStatblock(braxat, { x: 3, y: 2 }, { x: 2, y: 2 });
    r.state.combatants.hero.marks.markedBy = 'mon';
    const res = r.do({ type: 'Move', actorId: 'hero', path: [cell(1, 2)], mode: 'shift' } as Command);
    assert.equal(fired(res, 'Telekinetic Barrier'), 1);
  });
  it('an opportunity action on "leaves a square adjacent" is not set off by a shift (RC p.249: shifting triggers no opportunity actions)', () => {
    const m = statblock('Grabber', [triggered('Snag', 'opportunity', 'An enemy leaves a square adjacent to the grabber.')]);
    const r = withStatblock(m, { x: 3, y: 2 }, { x: 2, y: 2 });
    const res = r.do({ type: 'Move', actorId: 'hero', path: [cell(1, 2)], mode: 'shift' } as Command);
    assert.equal(fired(res, 'Snag'), 0);
    const r2 = withStatblock(m, { x: 3, y: 2 }, { x: 2, y: 2 });
    const res2 = r2.do({ type: 'Move', actorId: 'hero', path: [cell(1, 2)], mode: 'walk' } as Command);
    assert.equal(fired(res2, 'Snag'), 1, 'a walk still answers it');
  });
  it('a reaction on "leaves a square adjacent" answers a shift; "without shifting" does not', () => {
    const m = statblock('Watcher', [triggered('Lash', 'reaction', 'An enemy leaves a square adjacent to the watcher.')]);
    const r = withStatblock(m, { x: 3, y: 2 }, { x: 2, y: 2 });
    assert.equal(fired(r.do({ type: 'Move', actorId: 'hero', path: [cell(1, 2)], mode: 'shift' } as Command), 'Lash'), 1);
    assert.equal(head('Watcher', 'An enemy leaves a square adjacent to the watcher without shifting.')?.filter?.notShift, true);
  });
  it('a card that names the shift as its own head ("moves or shifts") answers a shift once', () => {
    const m = statblock('Duelist', [triggered('Riposte', 'reaction', 'An enemy adjacent to the duelist moves or shifts away from it.')]);
    const r = withStatblock(m, { x: 3, y: 2 }, { x: 2, y: 2 });
    assert.equal(fired(r.do({ type: 'Move', actorId: 'hero', path: [cell(1, 2)], mode: 'shift' } as Command), 'Riposte'), 1);
  });
});

describe('O-MOVE-HEADS — the brain plans around a shift that provokes', () => {
  it('an orc under Viper\'s Strike beside the warlord and the fighter: its one-square step provokes; without the card it does not', () => {
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 300, alerted: true } as never),
      pc('warlord', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 200, powers: [mba(6)] }),
      pc('fighter', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 4, maxHp: 200, powers: [mba(6)] }),
    ] }));
    r.start();
    for (const id of ['warlord', 'fighter']) r.state.combatants[id].status.alerted = true;
    const sit = () => _brainInternal.buildSituation(r.state, r.at('orc'), monsterPlaybook('soldier'), true);
    assert.equal(_brainInternal.moveProvokes(sit(), cell(6, 6)), false, 'a plain shift is safe');
    provokes(r, 'orc', 'warlord', { acts: ['shift'], from: 'allyOfChoice' }, "Viper's Strike");
    assert.equal(_brainInternal.moveProvokes(sit(), cell(6, 6)), true, "under Viper's Strike it is not");
  });
});

describe('O-MOVE-HEADS — the monster heads read (prod statblock lines)', () => {
  it('flank heads', () => {
    for (const [owner, text] of [
      ['Kirre', 'An enemy moves to a square where it flanks the kirre.'],
      ['Adult Copper Dragon', 'when an enemy moves to a space where it flanks the adult copper dragon'],
      ['Adult Red Dragon', 'when an enemy moves to a position where it flanks the red dragon'],
      ['Centaur Hunter', 'when a creature moves into a space where it flanks the centaur hunter'],
      ['Ettin Marauder', 'An enemy enters a square where it flanks the ettin.'],
      ['Mindressa', 'An enemy moves into position to flank Mindressa.'],
      ['Fettered Dracolich', 'when an enemy moves into a position that flanks the fettered dracolich'],
      ['Xirakis, Adult Pact Dragon', 'when an enemy moves to flank xirakis'],
    ]) assert.deepEqual(head(owner, text), { when: 'enemyMovesAdjacent', who: 'enemy', filter: { flanksOwner: true } }, text);
  });
  it('within-N heads', () => {
    assert.deepEqual(head('Elder Red Dragon', 'An enemy leaves a square within 3 squares of the dragon.'), { when: 'enemyLeavesAdjacent', who: 'enemy', filter: { leaveWithin: 3 } });
    assert.deepEqual(head('Banderhobb Shadow Raider', 'An enemy willingly leaves a square within 5 squares of the banderhobb.'), { when: 'enemyLeavesAdjacent', who: 'enemy', filter: { leaveWithin: 5, willingOnly: true } });
    assert.deepEqual(head('Elder Hook Horror', 'An enemy willingly moves while within 2 squares of the hook horror.'), { when: 'enemyLeavesAdjacent', who: 'enemy', filter: { leaveWithin: 2, willingOnly: true } });
    assert.deepEqual(head('Flamespiker', 'when an enemy within 2 squares of the flamespiker shifts'), { when: 'enemyShiftsFrom', who: 'enemy', filter: { leaveWithin: 2 } });
    assert.deepEqual(head('Elder Green Dragon', 'An enemy shifts to a square within 2 squares of the dragon.'), { when: 'moved', who: 'enemy', filter: { moveMode: ['shift'], endWithin: 2 } });
    assert.deepEqual(head('Salamander Swordbearer', 'when an enemy moves within 2 squares of the salamander swordbearer'), { when: 'enemyMovesAdjacent', who: 'enemy', filter: { enterWithin: 2 } });
    assert.deepEqual(head('Foul Gibberer', 'when a creature moves or shifts within 2 squares of the foul gibberer'), { when: 'enemyMovesAdjacent', who: 'enemy', filter: { enterWithin: 2 } });
    assert.deepEqual(head('Nightmare Beast Spawn', "An enemy enters a square within the spawn's reach."), { when: 'enemyMovesAdjacent', who: 'enemy', filter: { enterWithinReach: true } });
    assert.deepEqual(head('Ezevon, Adult Adamantine Dragon', 'An enemy willingly enters or leaves a square within 2 squares to Ezevon.'), { when: 'enemyMovesAdjacent', who: 'enemy', filter: { enterWithin: 2, willingOnly: true }, also: [{ when: 'enemyLeavesAdjacent', who: 'enemy', filter: { leaveWithin: 2, willingOnly: true } }] });
    assert.deepEqual(head('Adult Brass Dragon', 'when an enemy enters or leaves an adjacent square'), { when: 'enemyMovesAdjacent', who: 'enemy', filter: {}, also: [{ when: 'enemyLeavesAdjacent', who: 'enemy', filter: {} }] });
  });
  it('away, marked and named heads', () => {
    assert.deepEqual(head('Duergar Blackguard', 'when an enemy adjacent to the duergar blackguard moves or shifts away from it'), { when: 'enemyLeavesAdjacent', who: 'enemy', filter: { stepAway: 'farther' } });
    assert.deepEqual(head('Hunting Lightdrinker', 'An enemy adjacent to and marked by the lightdrinker moves to a square that is not adjacent to the lightdrinker.'), { when: 'enemyLeavesAdjacent', who: 'enemy', filter: { onlyIfMarkedByMe: true, stepAway: 'notAdjacent' } });
    assert.deepEqual(head('Ruin Scarab Dreadnought', 'An enemy adjacent to the scarab moves more than 2 squares away from the scarab.'), { when: 'moved', who: 'enemy', filter: { adjacent: true, endBeyond: 2 } });
    assert.deepEqual(head('Pit Fiend', 'An enemy marked by and within 2 squares of the pit fiend shifts'), { when: 'enemyShiftsFrom', who: 'enemy', filter: { onlyIfMarkedByMe: true, leaveWithin: 2 } });
    assert.deepEqual(head('Pit Fiend', "An enemy marked by and within 2 squares of the pit fiend makes an attack that doesn't include it as a target."), { when: 'enemyAttacksOther', who: 'enemy', filter: { onlyIfMarkedByMe: true, range: 2 } });
    assert.deepEqual(head('Kathrik Mel, the Blasphemer', 'when an adjacent marked target leaves a square or makes an attack that does not include kathrik mel'), { when: 'enemyLeavesAdjacent', who: 'enemy', filter: { onlyIfMarkedByMe: true }, also: [{ when: 'enemyAttacksOther', who: 'enemy', filter: { onlyIfMarkedByMe: true, adjacent: true } }] });
    assert.deepEqual(head('Spiked Blademaster', 'An adjacent enemy the blademaster has marked would move or shift.'), { when: 'markedEnemyMoves', who: 'enemy', filter: { adjacent: true } });
    assert.deepEqual(head('Pennel', 'when a target pennel has marked leaves a square adjacent to pennel or enters a square adjacent to telicanthus'), { when: 'enemyLeavesAdjacent', who: 'enemy', filter: { onlyIfMarkedByMe: true }, also: [{ when: 'enemyMovesAdjacent', who: 'enemy', filter: { onlyIfMarkedByMe: true, nearNamedAlly: 'telicanthus' } }] });
    assert.deepEqual(head('Grayspawn Fleshtearer', 'when an adjacent marked enemy shifts'), { when: 'enemyShiftsFrom', who: 'enemy', filter: { subjectMarked: true } });
    assert.equal(head('Turaglas', "when an enemy leaves turaglas' space")?.filter?.leaveWithin, 0);
    assert.deepEqual(head('Orc Sergeant', 'when orc ally within 5 squares is forcibly moved'), { when: 'forcedMoved', who: 'ally', filter: { range: 5, subjectNamed: 'orc' } });
    assert.deepEqual(head('Cyan Bloodbane, Elder Green Dragon', 'when an adjacent enemy does not move on its turn'), { when: 'endOfTurn', who: 'enemy', filter: { adjacent: true, noMoveThisTurn: true } });
  });
  it("Mahin'drazal Guard: any guard of the name, not this one only (the card's own words)", () => {
    const kit = compileMonster(statblock("Mahin'drazal Guard", [triggered('Coordinated Fighting', 'interrupt', "An enemy adjacent to the guard shifts or uses an attack power that does not include a Mahin'drazal guard as a target.")]));
    const t = kit.powers.map(p => p.trigger).filter(Boolean);
    assert.ok(t.some(x => x!.when === 'enemyAttacksOther' && x!.filter?.notIncludingNamed === "mahin'drazal guard"), JSON.stringify(t));
    assert.ok(!kit.powers.some(p => (p.notAutomated ?? []).some(n => /only part of the trigger/.test(n))));
  });
  it('Fist of the Stone Tyrant: "leaves the rotting earth aura" takes the aura\'s radius from the statblock', () => {
    const kit = compileMonster(statblock('Fist of the Stone Tyrant', [triggered("Stone Tyrant's Grasp", 'reaction', 'An enemy marked by the fist leaves the rotting earth aura.')], [{ name: 'Rotting Earth', description: 'Aura 1 Any enemy that starts its turn within the aura is slowed until the start of its next turn.' }]));
    const t = kit.powers.find(p => p.trigger)?.trigger;
    assert.deepEqual(t?.filter, { onlyIfMarkedByMe: true, leavesAura: 1 });
  });
});

describe('O-MOVE-HEADS — the monster heads on the board', () => {
  it('Kirre: the hero steps where it flanks the kirre with its ally — answered; beside it alone — not', () => {
    const kirre = statblock('Kirre', [triggered('Barbed Tail', 'reaction', 'An enemy moves to a square where it flanks the kirre.')]);
    const ally = pc('ally', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200 });
    const r = withStatblock(kirre, { x: 5, y: 5 }, { x: 4, y: 3 }, [ally]);
    const res = r.do({ type: 'Move', actorId: 'hero', path: [cell(4, 4), cell(4, 5)], mode: 'walk' } as Command);
    assert.equal(fired(res, 'Barbed Tail'), 1);
    const r2 = withStatblock(kirre, { x: 5, y: 5 }, { x: 4, y: 2 }, [pc('ally', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 })]);
    const res2 = r2.do({ type: 'Move', actorId: 'hero', path: [cell(4, 3), cell(4, 4)], mode: 'walk' } as Command);
    assert.equal(fired(res2, 'Barbed Tail'), 0);
  });
  it('Elder Red Dragon: leaving a square within 3 is answered; walking about 5 squares off is not', () => {
    const dragon = statblock('Elder Red Dragon', [triggered('Tail Strike', 'reaction', 'An enemy leaves a square within 3 squares of the dragon.')]);
    const r = withStatblock(dragon, { x: 6, y: 2 }, { x: 3, y: 2 });
    assert.equal(fired(r.do({ type: 'Move', actorId: 'hero', path: [cell(2, 2)], mode: 'walk' } as Command), 'Tail Strike'), 1);
    const r2 = withStatblock(dragon, { x: 8, y: 2 }, { x: 2, y: 2 });
    assert.equal(fired(r2.do({ type: 'Move', actorId: 'hero', path: [cell(1, 2)], mode: 'walk' } as Command), 'Tail Strike'), 0);
  });
  it('Pennel: a hero Pennel marked walks next to Telicanthus — answered', () => {
    const pennel = statblock('Pennel', [triggered('Cut Off', 'interrupt', 'when a target pennel has marked leaves a square adjacent to pennel or enters a square adjacent to telicanthus')]);
    const tel = plain('tel', 8, 2, { name: 'Telicanthus' });
    const r = withStatblock(pennel, { x: 2, y: 6 }, { x: 4, y: 2 }, [tel]);
    r.state.combatants.hero.marks.markedBy = 'mon';
    const res = r.do({ type: 'Move', actorId: 'hero', path: [cell(5, 2), cell(6, 2), cell(7, 2)], mode: 'walk' } as Command);
    assert.equal(fired(res, 'Cut Off'), 1);
    assert.equal(r.at('hero').pos.x, 7, 'immobilized beside Telicanthus');
  });
  it('Cyan Bloodbane: an adjacent hero that ends its turn without moving — answered; one that moved — not', () => {
    const cyan = statblock('Cyan Bloodbane, Elder Green Dragon', [triggered('Tail Sweep', 'reaction', 'when an adjacent enemy does not move on its turn', 'The triggering enemy is knocked prone.')]);
    const r = withStatblock(cyan, { x: 3, y: 2 }, { x: 2, y: 2 });
    assert.equal(fired(r.do({ type: 'EndTurn', actorId: 'hero' } as Command), 'Tail Sweep'), 1);
    const r2 = withStatblock(cyan, { x: 3, y: 2 }, { x: 2, y: 3 });
    r2.do({ type: 'Move', actorId: 'hero', path: [cell(2, 2)], mode: 'walk' } as Command);
    assert.equal(fired(r2.do({ type: 'EndTurn', actorId: 'hero' } as Command), 'Tail Sweep'), 0);
  });
});
