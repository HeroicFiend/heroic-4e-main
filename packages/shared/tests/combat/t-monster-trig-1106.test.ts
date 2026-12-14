/**
 * 0.8.353 (lane T-MONSTER-TRIG — tracker 9f8eAwcBLb0J1AOV6Jnr): a monster's trigger head that names its OWN
 * attack ("when the fell taint lasher makes an opportunity attack") answers the monster's own attack — never an enemy's
 * attack on the monster, which is what the trigger grammar's catch-all made of the word "attack".
 *
 * PROD (compendium, fetched 2026-11-06):
 *   Fell Taint Lasher (sheepy_monster_monster2939, MM2) — "Flowing Tendrils (free, when the fell taint lasher makes an
 *     opportunity attack; at-will) The lasher shifts 1 square." One run (0.8.351): the card had compiled to
 *     `attacked` (who enemy); a hero's Tide of Iron was declared on the lasher, the lasher shifted away and the attack was
 *     lost ("out of reach"); in round 2 a Split the Tree swing the same way.
 *   Iron Defender — Pursue and Attack (trait): "When the iron defender makes an opportunity attack, it shifts 1 square
 *     before and after the attack."
 *   Helmed Horror — "Tactical Step (free, when the helmed horror hits with an opportunity attack; at-will) The helmed horror
 *     shifts 2 squares."
 *   Snaketongue Beastlord — "Kindred Ferocity (free, when the beastlord makes a melee attack; at-will) One giant lizard
 *     adjacent to that target can make a melee basic attack against the same target."
 *   Mud Lasher — Amorphous Body: "Trigger: The mud lasher is hit by a melee attack. Effect (Immediate Reaction): The mud
 *     lasher shifts up to 3 squares."
 * RULES: RC p.268 (triggered actions) — a free action with a trigger is taken when its trigger occurs; "makes an opportunity
 *   attack" is the monster's own opportunity attack (RC p.290).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/t-monster-trig-1106.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, evs, pathTo, pc, runner, type Runner } from './harness.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { compileMonster, monsterSetupFrom } from '../../src/combat/compileMonster.js';
import type { Command, Decision } from '../../src/combat/types.js';
import type { Monster, MonsterPower, MonsterTrait } from '../../src/monsterTypes.js';

const ownerHead = (owner: string, text: string) => parseTriggerText(text, undefined, owner);

/** A statblock in the converter's shape (utils/compendiumMonster.ts). */
function statblock(name: string, powers: Array<Partial<MonsterPower> & { name: string }>, traits: Array<Partial<MonsterTrait> & { name: string }> = [], over: Partial<Monster> = {}): Monster {
  return {
    id: 'test', name, level: 1, role: 'soldier', groupRole: 'standard',
    origin: 'aberrant', type: 'magical beast', size: 'small', keywords: [],
    abilities: { str: 11, con: 13, dex: 12, int: 4, wis: 16, cha: 10 },
    hp: 200, bloodiedValue: 100, ac: 15, fortitude: 12, reflex: 12, will: 14,
    speed: 6, speedModifiers: [], initiative: 3, actionPoints: 0, savingThrows: 0,
    resistances: [], immunities: [], vulnerabilities: [],
    perception: 8, senses: [], languages: [], skills: {},
    equipment: [], alignment: 'unaligned', xp: 100, tags: [],
    createdBy: 'test', createdAt: 0, updatedAt: 0,
    powers: powers.map((p, i) => ({ id: `power-${i}`, actionType: 'standard', usage: 'at-will', keywords: [], sortOrder: i, ...p })) as MonsterPower[],
    traits: traits.map((t, i) => ({ id: `trait-${i}`, ...t })) as MonsterTrait[],
    ...over,
  } as Monster;
}
const caress = { name: 'Tendril Caress', actionType: 'standard', keywords: ['psychic'], attackType: 'melee', range: 'Melee 1', attackBonus: 5, defense: 'Reflex', attackText: '+5 vs Reflex; 1d6+4 psychic damage.', hitDamage: '1d6+4 psychic damage', isBasicAttack: true } as Partial<MonsterPower> & { name: string };
/** The Fell Taint Lasher as the converter reads its prod statblock (hit points raised so a test fight lasts). */
const lasher = (): Monster => statblock('Fell Taint Lasher', [
  caress,
  { name: 'Tendrils of Stasis', actionType: 'standard', keywords: ['psychic'], attackType: 'melee', range: 'Melee 1', attackBonus: 5, defense: 'Will', attackText: "+5 vs Will; 1d4+4 psychic damage, and the target is immobilized until the end of the fell taint lasher's next turn.", hitDamage: '1d4+4 psychic damage', hitEffect: "the target is immobilized until the end of the fell taint lasher's next turn." },
  { name: 'Flowing Tendrils', actionType: 'free', usage: 'at-will', effect: 'The lasher shifts 1 square.', triggerCondition: 'when the fell taint lasher makes an opportunity attack' },
]);

/** The hero at `heroAt` (acting first) and the compiled statblock at `monAt`. */
function field(m: Monster, monAt: { x: number; y: number }, heroAt = { x: 3, y: 3 }): Runner {
  const r = runner(encounter({ battlefield: arena(12, 8), combatants: [
    pc('hero', { pos: { ...heroAt, elev: 0 }, initiativeBonus: 40, maxHp: 300, speed: 6 } as never),
    { ...monsterSetupFrom(m, { id: 'mon', pos: { x: monAt.x, y: monAt.y, elev: 0 }, alerted: true }), initiativeBonus: 1 } as never,
  ], options: { autoPlayerReactions: true } }));
  r.start();
  return r;
}
const fired = (log: Runner['log'], label: string) => evs(log, 'TriggerFired').filter(e => e.label === label);
/** Answer what is left open (an opportunity attack the hero's side is asked about, a reaction) the default way. */
function settle(r: Runner): void {
  for (let g = 0; g < 12 && r.state.pendingDecisions.length; g++) {
    const d = r.state.pendingDecisions[0] as Decision;
    if (d.kind === 'opportunityAttack') r.do({ type: 'DeclineOA', actorId: d.forId, decisionId: d.id } as Command);
    else if (d.kind === 'reaction') r.do({ type: 'DeclineReaction', actorId: d.forId, decisionId: d.id } as Command);
    else r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' } as Command);
  }
}
const pos = (r: Runner, id: string) => [r.at(id).pos.x, r.at(id).pos.y];
const heroBasic = (r: Runner) => r.at('hero').powers.map(p => (p as unknown as { def: { id: string; basic?: string; area?: { kind: string } } }).def)
  .find(d => d.basic === 'melee' || d.area?.kind === 'melee')!;

describe('T-MONSTER-TRIG — the grammar: the monster\'s own attack, read with the monster as the attacker', () => {
  it('Flowing Tendrils: "when the fell taint lasher makes an opportunity attack" is the lasher\'s own opportunity attack', () => {
    assert.deepEqual(ownerHead('Fell Taint Lasher', 'when the fell taint lasher makes an opportunity attack'),
      { when: 'attackMade', who: 'self', filter: { opportunity: true } });
    // It had been `attacked` (who enemy): any attack ON the lasher.
    assert.notEqual(ownerHead('Fell Taint Lasher', 'when the fell taint lasher makes an opportunity attack')?.when, 'attacked');
    // A trait sentence reads the head with the monster's name as the actor — the same reading.
    assert.deepEqual(parseTriggerText('the iron defender makes an opportunity attack', 'Iron Defender'),
      { when: 'attackMade', who: 'self', filter: { opportunity: true } });
    assert.deepEqual(ownerHead('Ogre Brute', 'when it makes an opportunity attack'), { when: 'attackMade', who: 'self', filter: { opportunity: true } });
  });

  it('the rest of the family: "hits with an opportunity attack", "makes a melee attack", "attacks"', () => {
    assert.deepEqual(ownerHead('Helmed Horror', 'when the helmed horror hits with an opportunity attack'), { when: 'hit', who: 'self', filter: { opportunity: true } });
    assert.deepEqual(ownerHead('Ogre Brute', 'when the ogre misses with an opportunity attack'), { when: 'missed', who: 'self', filter: { opportunity: true } });
    assert.deepEqual(ownerHead('Snaketongue Beastlord', 'when the beastlord makes a melee attack'), { when: 'attackMade', who: 'self', filter: { attackKind: ['melee'] } });
    assert.deepEqual(ownerHead('Ogre Brute', 'when the ogre makes a melee basic attack'), { when: 'attackMade', who: 'self', filter: { basic: 'melee' } });
    assert.deepEqual(ownerHead('Ogre Brute', 'when the ogre makes a charge attack'), { when: 'charged', who: 'self' });
    assert.deepEqual(parseTriggerText('it attacks', 'Conniption Bug'), { when: 'attackMade', who: 'self' });
  });

  it('a word no filter checks is refused (noted), never read as the monster being attacked', () => {
    assert.equal(ownerHead('Cackling Marauder', 'when the marauder makes a successful claw attack'), null);
    assert.equal(parseTriggerText('the assassin imp attacks a sleeping or helpless target', 'Assassin imp'), null);
    assert.equal(ownerHead('Giant Skeletal Bat', 'when the giant skeletal bat attacks a creature with swoop and claw'), null);
    assert.equal(parseTriggerText('the pegasus uses flyby attack', 'Pegasus Scion'), null);
    assert.equal(ownerHead('Ogre Brute', 'when the ogre makes an attack against a prone enemy'), null);
  });

  it('the other side is unchanged: the monster hit, attacked or missed; another creature\'s attack; a hero\'s own heads', () => {
    assert.deepEqual(ownerHead('Mud Lasher', 'The mud lasher is hit by a melee attack.'), { when: 'hit', who: 'enemy', filter: { attackKind: ['melee'] } });
    assert.deepEqual(ownerHead('Ogre Brute', 'when an enemy attacks the ogre'), { when: 'attacked', who: 'enemy' });
    assert.deepEqual(ownerHead('Ogre Brute', 'when the ogre hits an enemy'), { when: 'hit', who: 'self' });
    assert.deepEqual(ownerHead('Ogre Brute', 'when the ogre is bloodied'), { when: 'bloodied', who: 'self' });
    // Another creature's opportunity attack on the monster has no event that says so: still refused.
    assert.equal(ownerHead('Ogre Brute', 'an enemy makes an opportunity attack against the ogre'), null);
    // A hero's own heads are the hero readers' (unchanged): "you make an opportunity attack" stays noted.
    assert.equal(parseTriggerText('you make an opportunity attack', 'you'), null);
    assert.deepEqual(parseTriggerText('an enemy attacks you', 'you'), { when: 'attacked', who: 'enemy' });
  });
});

describe('T-MONSTER-TRIG — the compiled statblocks', () => {
  it('the Fell Taint Lasher: Flowing Tendrils answers its own opportunity attack; its attacks and the at-will free action are as printed', () => {
    const k = compileMonster(lasher());
    const ft = k.powers.find(p => p.name === 'Flowing Tendrils')!;
    assert.deepEqual({ when: ft.trigger?.when, who: ft.trigger?.who, filter: ft.trigger?.filter, cost: ft.trigger?.actionCost },
      { when: 'attackMade', who: 'self', filter: { opportunity: true }, cost: 'free' });
    assert.deepEqual(ft.trigger?.then, { effects: [{ kind: 'shift', squares: 1, who: 'self' }] });
    assert.equal(ft.usage.kind, 'atWill', 'at-will: no budget, once per opportunity attack');
    assert.equal(ft.action, 'free');
    const caressDef = k.powers.find(p => p.name === 'Tendril Caress')!;
    assert.equal(caressDef.basic, 'melee', 'Tendril Caress is its melee basic attack (its opportunity attack)');
    assert.deepEqual(caressDef.attack, { vs: 'ref', bonus: 5, kind: 'melee' });
    const stasis = k.powers.find(p => p.name === 'Tendrils of Stasis')!;
    assert.ok(stasis.hit.some(e => e.kind === 'condition' && e.condition === 'immobilized'));
    assert.equal(k.coverage.score, 1);
  });

  it('Iron Defender: the shift AFTER its opportunity attack is made (by the defender, not the target); the one before is noted', () => {
    const k = compileMonster(statblock('Iron Defender', [caress], [{ name: 'Pursue and Attack', description: 'When the iron defender makes an opportunity attack, it shifts 1 square before and after the attack.' }]));
    const t = k.passives.triggers.find(x => x.label === 'Pursue and Attack')!;
    assert.deepEqual({ when: t.when, who: t.who, filter: t.filter }, { when: 'attackMade', who: 'self', filter: { opportunity: true } });
    assert.deepEqual(t.then.effects?.map(e => [e.kind, (e as { who?: string }).who]), [['shift', 'self']]);
    assert.ok(k.coverage.misses.some(x => x.power === 'Pursue and Attack' && /BEFORE the attack/.test(x.text)));
  });

  it('an answer that is another attack of the monster\'s own is refused (it would answer itself), and damage riders are noted', () => {
    const k = compileMonster(statblock('Snaketongue Beastlord', [caress,
      { name: 'Kindred Ferocity', actionType: 'free', triggerCondition: 'when the beastlord makes a melee attack', effect: 'One giant lizard adjacent to that target can make a melee basic attack against the same target.' }]));
    const kf = k.powers.find(p => p.name === 'Kindred Ferocity')!;
    assert.equal(kf.trigger, undefined);
    assert.ok(kf.notAutomated?.some(n => /another attack of its own/.test(n)));
    const bug = compileMonster(statblock('Conniption Bug', [caress], [{ name: 'Overwhelming', description: 'When it attacks, the bug deals 1 extra damage for each additional conniption bug adjacent to its target.' }]));
    assert.equal(bug.passives.triggers.find(x => x.label === 'Overwhelming'), undefined);
    assert.ok(bug.coverage.misses.some(x => x.power === 'Overwhelming'));
  });
});

describe('T-MONSTER-TRIG — the engine: the lasher shifts after its own opportunity attack, not when it is attacked', () => {
  it('a hero\'s attack on the lasher does not move it (the attack resolves on it)', () => {
    const r = field(lasher(), { x: 4, y: 3 });
    assert.equal(r.turn(), 'hero');
    const res = r.do({ type: 'Attack', actorId: 'hero', powerId: heroBasic(r).id, targetIds: ['mon'] } as Command);
    settle(r);
    assert.equal(fired(r.log, 'Flowing Tendrils').length, 0);
    assert.deepEqual(pos(r, 'mon'), [4, 3]);
    assert.equal(evs(res, 'AttackLost').length, 0, 'the attack is not lost');
    assert.equal(evs(res, 'AttackResolved').filter(e => e.targetId === 'mon').length, 1);
  });

  it('a hero walking away provokes the lasher\'s opportunity attack; Flowing Tendrils answers it once, after it, and the lasher shifts 1 square', () => {
    const r = field(lasher(), { x: 4, y: 3 });
    const res = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(3, 3), cell(1, 3)), mode: 'walk' } as Command);
    settle(r);
    const all = r.log;
    assert.equal(evs(all, 'OATaken').length, 1, `the lasher takes its opportunity attack (events: ${res.map(e => (e as unknown as { body: { type: string } }).body.type).join(',')})`);
    const ft = fired(all, 'Flowing Tendrils');
    assert.equal(ft.length, 1);
    assert.equal(ft[0].when, 'attackMade');
    const order = all.map(e => (e as unknown as { body: { type: string; label?: string } }).body);
    const oaAt = order.findIndex(b => b.type === 'AttackResolved');
    const ftAt = order.findIndex(b => b.type === 'TriggerFired' && b.label === 'Flowing Tendrils');
    assert.ok(oaAt >= 0 && ftAt > oaAt, 'the shift follows the opportunity attack');
    const shifted = evs(all, 'Shifted').filter(e => e.combatantId === 'mon');
    assert.equal(shifted.length, 1);
    assert.equal(shifted[0].squares, 1);
    assert.deepEqual(pos(r, 'hero'), [1, 3], 'the hero\'s walk finished');
  });

  it('its own attack on its own turn (not an opportunity attack) does not fire it', () => {
    const r = field(lasher(), { x: 4, y: 3 });
    r.endTurn();
    assert.equal(r.turn(), 'mon');
    const caressId = r.at('mon').powers.map(p => (p as unknown as { def: { id: string; name: string } }).def).find(d => d.name === 'Tendril Caress')!.id;
    r.do({ type: 'Attack', actorId: 'mon', powerId: caressId, targetIds: ['hero'] } as Command);
    settle(r);
    assert.equal(fired(r.log, 'Flowing Tendrils').length, 0);
    assert.deepEqual(pos(r, 'mon'), [4, 3]);
  });

  it('a "when it is hit" head still fires on being hit (Mud Lasher), and not on its own hit', () => {
    const mud = statblock('Mud Lasher', [caress,
      { name: 'Amorphous Body', actionType: 'triggered', triggerResponse: 'reaction', usage: 'encounter', triggerCondition: 'The mud lasher is hit by a melee attack.', effect: 'The mud lasher shifts up to 3 squares.' }]);
    const r = field(mud, { x: 4, y: 3 });
    r.d20(20);
    r.do({ type: 'Attack', actorId: 'hero', powerId: heroBasic(r).id, targetIds: ['mon'] } as Command);
    settle(r);
    assert.equal(fired(r.log, 'Amorphous Body').length, 1);
    // Its own hit on the hero does not answer it.
    const r2 = field(mud, { x: 4, y: 3 });
    r2.endTurn();
    const caressId = r2.at('mon').powers.map(p => (p as unknown as { def: { id: string; name: string } }).def).find(d => d.name === 'Tendril Caress')!.id;
    r2.d20(20);
    r2.do({ type: 'Attack', actorId: 'mon', powerId: caressId, targetIds: ['hero'] } as Command);
    settle(r2);
    assert.equal(fired(r2.log, 'Amorphous Body').length, 0);
  });

  it('Tactical Step ("hits with an opportunity attack") answers the horror\'s opportunity-attack hit, not its miss', () => {
    const horror = statblock('Helmed Horror', [caress,
      { name: 'Tactical Step', actionType: 'free', triggerCondition: 'when the helmed horror hits with an opportunity attack', effect: 'The helmed horror shifts 2 squares.' }]);
    const hit = field(horror, { x: 4, y: 3 });
    hit.d20(20);
    hit.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(3, 3), cell(1, 3)), mode: 'walk' } as Command);
    settle(hit);
    assert.equal(evs(hit.log, 'OATaken').length, 1);
    assert.equal(fired(hit.log, 'Tactical Step').length, 1);
    const miss = field(horror, { x: 4, y: 3 });
    miss.d20(1);
    miss.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(3, 3), cell(1, 3)), mode: 'walk' } as Command);
    settle(miss);
    assert.equal(evs(miss.log, 'OATaken').length, 1);
    assert.equal(fired(miss.log, 'Tactical Step').length, 0);
  });
});
