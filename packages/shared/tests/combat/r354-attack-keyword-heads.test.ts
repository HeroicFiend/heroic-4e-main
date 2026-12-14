/**
 * 0.8.354 (tracker A0vY2cyiTKUGCiujHNzC — "Demos Magen Sentinel got Magic Absorption when hit by Dragon's
 * Tail. I thought it would only trigger on a power with the Arcane tag."): the words that qualify an attack in a head
 * whose subject is the attack itself are read, not read past.
 *
 * PROD (stat blocks, the cached compendium rows of data/cache/monster-outliers, read 2026-11-10):
 *   Demos Magen Sentinel / Demos Magen Bolter / Caldron Magen / Galvan Magen / Hypnos Magen — "Magic Absorption ✦
 *     Encounter. Trigger: An arcane attack hits the sentinel. Effect (Immediate Reaction): The sentinel gains 10 temporary
 *     hit points."
 *   Volcanic dragons (wyrmling, young, adult, ancient) — "Sudden Flare. Trigger: The dragon is hit by a fire attack."
 *   Blizzard dragons — "Trigger: The dragon is hit by a cold attack."
 *   Dusanu — "Trigger: A weapon attack hits the dusanu."   Crested Felldrake — "The felldrake is hit by an opportunity attack."
 * RUN (0.8.353): the sentinel's trigger had compiled to { when: 'hit', who: 'enemy' } with no filter;
 *   Adrian Monk's Dragon's Tail (keywords full discipline, implement, psionic) hit it and it gained the 10 temporary hit
 *   points.
 * RULES: RC p.115 — a power's keywords include its power source; "an arcane attack" is an attack power with the arcane
 *   keyword. A triggered action is taken only when its trigger occurs (RC p.268).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/r354-attack-keyword-heads.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, pc, power, runner, type Runner } from './harness.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { compileMonster, monsterSetupFrom } from '../../src/combat/compileMonster.js';
import type { Command, Decision } from '../../src/combat/types.js';
import type { Monster, MonsterPower, MonsterTrait } from '../../src/monsterTypes.js';

const ownerHead = (owner: string, text: string) => parseTriggerText(text, undefined, owner);

function statblock(name: string, powers: Array<Partial<MonsterPower> & { name: string }>, traits: Array<Partial<MonsterTrait> & { name: string }> = []): Monster {
  return {
    id: 'test', name, level: 4, role: 'soldier', groupRole: 'standard',
    origin: 'natural', type: 'animate', size: 'medium', keywords: ['construct'],
    abilities: { str: 18, con: 14, dex: 14, int: 6, wis: 10, cha: 6 },
    hp: 200, bloodiedValue: 100, ac: 12, fortitude: 12, reflex: 12, will: 12,
    speed: 6, speedModifiers: [], initiative: 5, actionPoints: 0, savingThrows: 0,
    resistances: [], immunities: [], vulnerabilities: [],
    perception: 2, senses: [], languages: [], skills: {},
    equipment: [], alignment: 'unaligned', xp: 175, tags: [],
    createdBy: 'test', createdAt: 0, updatedAt: 0,
    powers: powers.map((p, i) => ({ id: `power-${i}`, actionType: 'standard', usage: 'at-will', keywords: [], sortOrder: i, ...p })) as MonsterPower[],
    traits: traits.map((t, i) => ({ id: `trait-${i}`, ...t })) as MonsterTrait[],
  } as Monster;
}
const halberd = { name: 'Halberd', actionType: 'standard', keywords: ['weapon'], attackType: 'melee', range: 'Melee 2', attackBonus: 7, defense: 'AC', attackText: '+7 vs AC; 1d10+5 damage.', hitDamage: '1d10+5 damage', isBasicAttack: true } as Partial<MonsterPower> & { name: string };
/** The Demos Magen Sentinel's two lines that matter here, as the converter reads the prod stat block. */
const sentinel = (): Monster => statblock('Demos Magen Sentinel', [
  halberd,
  { name: 'Magic Absorption', actionType: 'triggered', triggerResponse: 'reaction', usage: 'encounter', effect: 'The sentinel gains 10 temporary hit points.', triggerCondition: 'An arcane attack hits the sentinel.' },
]);

/** A hero with one psionic and one arcane attack (the keywords a sheet's powers carry), acting first, beside the monster. */
function field(m: Monster): Runner {
  const dragonsTail = power({ name: "Dragon's Tail", keywords: ['full discipline', 'implement', 'psionic'], area: { kind: 'melee', reach: 1 }, attack: { vs: 'fort', bonus: 30, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d6', type: [] } }] } as never);
  const magicMissile = power({ name: 'Arc Lightning', keywords: ['arcane', 'implement', 'lightning'], area: { kind: 'ranged', range: 10 }, attack: { vs: 'ref', bonus: 30, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { dice: '1d6', type: ['lightning'] } }] } as never);
  const r = runner(encounter({ battlefield: arena(12, 8), combatants: [
    pc('hero', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 40, maxHp: 300, powers: [dragonsTail, magicMissile] } as never),
    { ...monsterSetupFrom(m, { id: 'mon', pos: { x: 5, y: 3, elev: 0 }, alerted: true }), initiativeBonus: 1 } as never,
  ], options: { autoPlayerReactions: true } }));
  r.start();
  return r;
}
function settle(r: Runner): void {
  for (let g = 0; g < 12 && r.state.pendingDecisions.length; g++) {
    const d = r.state.pendingDecisions[0] as Decision;
    if (d.kind === 'opportunityAttack') r.do({ type: 'DeclineOA', actorId: d.forId, decisionId: d.id } as Command);
    else if (d.kind === 'reaction') r.do({ type: 'DeclineReaction', actorId: d.forId, decisionId: d.id } as Command);
    else r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' } as Command);
  }
}
const fired = (log: Runner['log'], label: string) => evs(log, 'TriggerFired').filter(e => e.label === label);
const heroPower = (r: Runner, name: string) => r.at('hero').powers.map(p => (p as unknown as { def: { id: string; name: string } }).def).find(d => d.name === name)!;

describe('0.8.354 — the grammar: an attack named by its keyword', () => {
  it('"An arcane attack hits the sentinel" is a hit by an attack with the arcane keyword (it was any hit)', () => {
    assert.deepEqual(ownerHead('Demos Magen Sentinel', 'An arcane attack hits the sentinel.'), { when: 'hit', who: 'enemy', filter: { keyword: ['arcane'] } });
    assert.deepEqual(ownerHead('Caldron Magen', 'An arcane attack hits the magen.'), { when: 'hit', who: 'enemy', filter: { keyword: ['arcane'] } });
  });

  it('the passive spelling and damage-type keywords: "The dragon is hit by a fire attack" / "… a cold attack"', () => {
    assert.deepEqual(ownerHead('Young Volcanic Dragon', 'The dragon is hit by a fire attack.'), { when: 'hit', who: 'enemy', filter: { keyword: ['fire'] } });
    assert.deepEqual(ownerHead('Blizzard Dragon Wyrmling', 'The dragon is hit by a cold attack.'), { when: 'hit', who: 'enemy', filter: { keyword: ['cold'] } });
    assert.deepEqual(ownerHead('Frost Hound', 'A fire or cold attack hits the hound.'), { when: 'hit', who: 'enemy', filter: { keyword: ['fire', 'cold'] } });
    assert.deepEqual(ownerHead('Frost Hound', 'The hound is hit by a thunder or lightning attack.'), { when: 'hit', who: 'enemy', filter: { keyword: ['thunder', 'lightning'] } });
  });

  it('a weapon attack and an opportunity attack have filters of their own', () => {
    assert.deepEqual(ownerHead('Dusanu', 'A weapon attack hits the dusanu.'), { when: 'hit', who: 'enemy', filter: { weaponOnly: true } });
    assert.deepEqual(ownerHead('Crested Felldrake', 'The felldrake is hit by an opportunity attack.'), { when: 'hit', who: 'enemy', filter: { opportunity: true } });
  });

  it('a word no filter checks refuses the head (noted), never the plain hit', () => {
    assert.equal(ownerHead('Ooze', 'A frightening attack hits the ooze.'), null);
    assert.equal(ownerHead('Ooze', 'The ooze is hit by a charge attack.'), null);
  });

  it('heads without such a word read as before: a bare attack, the attack kinds, a creature\'s attack', () => {
    assert.deepEqual(ownerHead('Demos Magen Sentinel', 'An attack hits the sentinel.'), { when: 'hit', who: 'enemy' });
    assert.deepEqual(ownerHead('Demos Magen Sentinel', 'A melee attack hits the sentinel.'), { when: 'hit', who: 'enemy', filter: { attackKind: ['melee'] } });
    assert.deepEqual(ownerHead('Young Volcanic Dragon', 'The dragon is hit by a melee or ranged attack.'), { when: 'hit', who: 'enemy', filter: { attackKind: ['melee', 'ranged'] } });
    assert.deepEqual(ownerHead('Cavern Choker', 'The choker is hit by a melee or a ranged attack.'), { when: 'hit', who: 'enemy', filter: { attackKind: ['melee', 'ranged'] } });
    assert.deepEqual(ownerHead('Kobold Slinger', 'An enemy hits the kobold.'), { when: 'hit', who: 'enemy' });
    assert.deepEqual(ownerHead('Darkthane', 'An enemy adjacent to the darkthane hits the darkthane.'), { when: 'hit', who: 'enemy', filter: { adjacent: true } });
    assert.deepEqual(ownerHead('Black Pudding', 'An enemy hits the pudding with a weapon attack.'), { when: 'hit', who: 'enemy', filter: { weaponOnly: true } });
    assert.deepEqual(ownerHead('Mud Lasher', 'The mud lasher is hit by a melee attack.'), { when: 'hit', who: 'enemy', filter: { attackKind: ['melee'] } });
  });

  it('a hero\'s card that says it the same way reads the keyword too', () => {
    assert.deepEqual(parseTriggerText('An arcane attack hits you', 'you'), { when: 'hit', who: 'enemy', filter: { keyword: ['arcane'] } });
    // …and the heads the hero readers already took are unchanged.
    assert.deepEqual(parseTriggerText('an enemy hits you with a melee attack', 'you'), { when: 'hit', who: 'enemy', filter: { attackKind: ['melee'] } });
  });
});

describe('0.8.354 — the compiled stat block and the engine: Magic Absorption answers an arcane hit only', () => {
  it('the sentinel compiles with the keyword on its trigger', () => {
    const k = compileMonster(sentinel());
    const ma = k.powers.find(p => p.name === 'Magic Absorption')!;
    assert.deepEqual({ when: ma.trigger?.when, who: ma.trigger?.who, filter: ma.trigger?.filter }, { when: 'hit', who: 'enemy', filter: { keyword: ['arcane'] } });
    assert.equal(ma.usage.kind, 'encounter');
  });

  it('a psionic hit (Dragon\'s Tail) does not give it temporary hit points — a user\'s report', () => {
    const r = field(sentinel());
    assert.equal(r.turn(), 'hero');
    r.d20(15);
    const res = r.do({ type: 'Attack', actorId: 'hero', powerId: heroPower(r, "Dragon's Tail").id, targetIds: ['mon'] } as Command);
    settle(r);
    assert.equal(evs(res, 'AttackResolved').filter(e => e.targetId === 'mon' && e.outcome !== 'miss').length, 1, 'the attack hit');
    assert.equal(fired(r.log, 'Magic Absorption').length, 0);
    assert.equal(r.at('mon').tempHp, 0);
  });

  it('an arcane hit does: 10 temporary hit points, once per encounter', () => {
    const r = field(sentinel());
    r.d20(15);
    const res = r.do({ type: 'Attack', actorId: 'hero', powerId: heroPower(r, 'Arc Lightning').id, targetIds: ['mon'] } as Command);
    settle(r);
    assert.equal(evs(res, 'AttackResolved').filter(e => e.targetId === 'mon' && e.outcome !== 'miss').length, 1, 'the attack hit');
    assert.equal(fired(r.log, 'Magic Absorption').length, 1);
    assert.equal(r.at('mon').tempHp, 10);
  });
});
