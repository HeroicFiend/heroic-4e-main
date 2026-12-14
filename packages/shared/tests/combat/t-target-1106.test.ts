/**
 * 0.8.353 (lane T-TARGET) — 3Nz2LHGDRanB1AD3kLCs (room 2, round 2): "Rainjar's Split
 * the Tree attacked everyone, including my fighter and a goblin on the far side of the room, instead of the Fell Taint
 * Lasher and Brass Dragon Wyrmling I meant to attack."
 *
 * The seat picked the two (the command named them); the compiled card was `count: 'each'` — the old count test found
 * "each" in "within 3 squares of EACH other" — and planTargets' "each" branch took every creature in range and sight,
 * allies included. The "Make two attack rolls, take the higher result, and apply it to both targets" sentence was dropped
 * without a note (one roll per target).
 *
 * CARD (prod, 27a45477-91ca-4bd6-ae0d-85fb0fe56223, PHB Ranger Attack 1): Target: Two creatures within 3 squares of each
 * other. Attack: Dexterity vs. AC. Make two attack rolls, take the higher result, and apply it to both targets. Hit: 2[W] +
 * Dexterity modifier damage.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/t-target-1106.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, longbow, monster, pc, runner, type Runner } from './harness.js';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { readAttackRolls, readCountedTargetLine, mutualPickProblem } from '../../src/combat/readers/targetCount-1106.js';
import { _brainInternal, attackCandidates, monsterPlaybook } from '../../src/proving/brain.js';
import { predicateFrom } from '../../src/combat/effectText.js';
import type { PowerDef } from '../../src/combat/types.js';


const SPLIT = {
  id: 'split-the-tree', name: 'Split the Tree', level: 1, usage: 'Daily', actionType: 'Standard action',
  attackType: 'Ranged', rangeLine: 'Ranged weapon', keywords: ['Martial', 'Weapon'], className: 'Ranger',
  target: 'Two creatures within 3 squares of each other',
  attackLine: 'Dexterity vs. AC. Make two attack rolls, take the higher result, and apply it to both targets.',
  hitLine: '2[W] + Dexterity modifier damage.', missLine: null, effectLine: null,
  computedAttackBonus: 6, computedDamageExpression: null, targetDefense: 'AC',
};
const ABILITIES = { str: 12, con: 12, dex: 18, int: 10, wis: 14, cha: 10 };
const compiled = (over: Record<string, unknown> = {}) =>
  compilePcPower({ ...SPLIT, ...over } as never, { level: 1, abilities: ABILITIES, weaponDieExpr: '1d10' } as never);

describe('T-TARGET — the target-line count reader (the family, not the card)', () => {
  const read = (s: string) => readCountedTargetLine(s.toLowerCase());
  it('"two creatures within N squares of each other" is two picks with a mutual distance — not "each"', () => {
    assert.deepEqual(read('Two creatures within 3 squares of each other'), { count: 'two', mutual: { within: 3 }, notes: [] });
    assert.deepEqual(read('Two enemies within 3 squares of each other'), { count: 'two', mutual: { within: 3 }, notes: [] });
  });
  it('"adjacent to each other", "no more than N squares apart", "adjacent to at least one other target"', () => {
    assert.deepEqual(read('Two creatures adjacent to each other'), { count: 'two', mutual: { within: 1 }, notes: [] });
    assert.deepEqual(read('One creature or two creatures adjacent to each other'), { count: 'two', mutual: { within: 1 }, notes: [] });
    assert.deepEqual(read('One creature, or two creatures no more than 5 squares apart from each other'), { count: 'two', mutual: { within: 5 }, notes: [] });
    assert.deepEqual(read('One creature, or two or three creatures that are adjacent to at least one other target.'), { count: 'three', mutual: { within: 1, chain: true }, notes: [] });
  });
  it('plain counts: one / one or two / one, two, or three / four / five / up to four', () => {
    assert.equal(read('One creature')?.count, 'one');
    assert.equal(read('Two creatures')?.count, 'two');
    assert.equal(read('One or two creatures')?.count, 'two');
    assert.equal(read('One, two, or three creatures')?.count, 'three');
    assert.equal(read('One, two, three, or four creatures')?.count, 4, 'was read as three');
    assert.equal(read('One, two, three, four, or five creatures')?.count, 5);
    assert.equal(read('Up to four creatures in burst')?.count, 4, 'was read as each');
    assert.equal(read('One, two, or three squares')?.count, 'three');
  });
  it('numbers that are not target counts do not count', () => {
    assert.equal(read('One nonhostile creature that has Intelligence 5 or higher')?.count, 'one');
    assert.equal(read('One enemy that has four of your shrouds on it')?.count, 'one');
    assert.equal(read('One ally who died during this encounter as a result of failing three death saving throws.')?.count, 'one');
    assert.equal(read('One or two allies who each have two healing surges or fewer')?.count, 'two', '"who each have" is no count');
  });
  it('a counted line with an "each" alternative keeps the counted pick and reports the rest', () => {
    const r = read('One ally in burst, or each ally in burst if you have reduced an enemy to 0 hit points during this turn');
    assert.equal(r?.count, 'one');
    assert.equal(r?.notes.length, 1);
    assert.equal(read('One creature and each enemy whose space you move through')?.count, 'one');
  });
  it('a line that does not open with a count is left to the caller', () => {
    assert.equal(read('Each creature in burst'), null);
    assert.equal(read('You and each ally in burst'), null);
  });
});

describe('T-TARGET — the "two attack rolls" reader', () => {
  const rolls = (s: string) => readAttackRolls(s, p => predicateFrom(p));
  it('Split the Tree: two dice, the higher, applied to both targets', () => {
    assert.deepEqual(rolls('Dexterity vs. AC. Make two attack rolls, take the higher result, and apply it to both targets.'), { rolls: { dice: 2, keep: 'higher', shared: true } });
  });
  it('use the higher / use either / the attack roll twice / the lower', () => {
    assert.deepEqual(rolls('Dexterity vs. AC. Make two attack rolls and use the higher result.'), { rolls: { dice: 2, keep: 'higher' } });
    assert.deepEqual(rolls('Strength vs. AC. You make two attack rolls and use either result.'), { rolls: { dice: 2, keep: 'higher' } });
    assert.deepEqual(rolls('Strength vs. AC. Make the attack roll twice and use either result.'), { rolls: { dice: 2, keep: 'higher' } });
    assert.deepEqual(rolls('Wisdom vs. Will. Make two attack rolls and use the lower result.'), { rolls: { dice: 2, keep: 'lower' } });
    assert.deepEqual(rolls('Charisma vs. Reflex. Make two attack rolls. If either of them hits, resolve them as a single hit, and both of them must miss for the attack to miss.'), { rolls: { dice: 2, keep: 'higher' } });
  });
  it('shapes it cannot make are returned unread (a weapon per roll; three rolls with damage by count)', () => {
    assert.ok(rolls('Strength vs. Reflex (main weapon and off-hand weapon). Make two attack rolls—one with each weapon— and use the higher result.').unread);
    assert.ok(rolls('Dexterity vs. Reflex. Make three attack rolls. If any of them hit, resolve them as a single hit, and all of them must miss for the attack to miss.').unread);
    assert.ok(rolls('Dexterity vs. AC. Make two attack rolls.').unread);
    assert.deepEqual(rolls('Strength vs. AC'), {});
  });
});

describe('T-TARGET — Split the Tree compiles to its card', () => {
  it('two targets within 3 squares of each other, two dice kept higher and shared, nothing left by hand', () => {
    const c = compiled();
    assert.equal(c.def.targets.count, 'two');
    assert.deepEqual(c.def.targets.mutual, { within: 3 });
    assert.deepEqual(c.def.attack?.rolls, { dice: 2, keep: 'higher', shared: true });
    assert.equal(c.def.targets.unread, undefined);
    assert.deepEqual(c.notAutomated, []);
  });
  it('a ranged card whose line can only be read as "each creature" is reported and refused, never everyone', () => {
    const c = compiled({ name: 'Unreadable Volley', target: 'Each creature in burst' });
    assert.equal(c.def.targets.count, 'each');
    assert.ok(c.def.targets.unread, 'marked unread');
    assert.ok(c.notAutomated.some(n => /could not be read for a ranged attack/.test(n)));
    // …while a ranged line that says where stays an "each" card.
    assert.equal(compiled({ name: 'Each In Range', target: 'Each creature you can see' }).def.targets.unread, undefined);
  });
});

/** The reporter's board, reduced: Rainjar shoots west; the wyrmling and the lasher stand 2 apart, the fighter beside
 *  them, the warlord next to Rainjar, a goblin sniper far to the west (in range and sight, 10 from the wyrmling). */
function board(def: PowerDef): Runner {
  const r = runner(encounter({ battlefield: arena(24, 8), combatants: [
    pc('rainjar', { name: 'Rainjar', pos: { x: 19, y: 4, elev: 0 }, initiativeBonus: 30, className: 'ranger', role: 'striker', abilities: ABILITIES, weapon: longbow, powers: [def] }),
    pc('fighter', { name: 'Core Shield Fighter', pos: { x: 12, y: 5, elev: 0 }, maxHp: 30 }),
    pc('warlord', { name: 'Core Warlord', pos: { x: 17, y: 4, elev: 0 }, maxHp: 30 }),
    monster('wyrm', { name: 'Brass Dragon Wyrmling', pos: { x: 12, y: 3, elev: 0 }, maxHp: 60, defenses: { ac: 16, fort: 15, ref: 14, will: 13 } }),
    monster('lasher', { name: 'Fell Taint Lasher', pos: { x: 10, y: 3, elev: 0 }, maxHp: 60, defenses: { ac: 15, fort: 14, ref: 14, will: 13 } }),
    monster('goblin', { name: 'Goblin Sniper', pos: { x: 2, y: 5, elev: 0 }, maxHp: 30, defenses: { ac: 13, fort: 12, ref: 14, will: 12 } }),
  ] }));
  r.start();
  for (const c of Object.values(r.state.combatants)) c.status.alerted = true;
  assert.equal(r.turn(), 'rainjar');
  return r;
}

describe('T-TARGET — Split the Tree in the engine', () => {
  it('the seat\'s two picks are the only targets: one kept roll (the higher of two) against both; the fighter, the warlord and the far goblin untouched', () => {
    const def = compiled().def;
    const r = board(def);
    const hp = (id: string) => r.at(id).hp;
    const before = { fighter: hp('fighter'), warlord: hp('warlord'), goblin: hp('goblin') };
    r.d20(6, 15);
    const out = r.do({ type: 'Attack', actorId: 'rainjar', powerId: def.id, targetIds: ['wyrm', 'lasher'] });
    assert.deepEqual(evs(out, 'PowerUsed')[0].targetIds, ['wyrm', 'lasher']);
    assert.deepEqual(evs(out, 'AttackDeclared')[0].targetIds, ['wyrm', 'lasher']);
    const resolved = evs(out, 'AttackResolved');
    assert.deepEqual(resolved.map(x => x.targetId), ['wyrm', 'lasher']);
    assert.deepEqual(resolved.map(x => x.natural), [15, 15], 'the higher of 6 and 15, applied to both');
    const d20s = evs(out, 'RollMade').filter(x => x.kind === 'd20');
    assert.equal(d20s.length, 2);
    assert.match(String(d20s[0].breakdown[0].label), /higher of 6, 15/);
    assert.match(String(d20s[1].breakdown[0].label), /applied to every target/);
    assert.deepEqual({ fighter: hp('fighter'), warlord: hp('warlord'), goblin: hp('goblin') }, before);
    // Two d20s rolled in all (not two per target): the scripted queue is spent.
    assert.equal(r.rng.queued(), 0);
  });

  it('a third pick is refused, with the count in the reason', () => {
    const def = compiled().def;
    const r = board(def);
    const res = r.tryDo({ type: 'Attack', actorId: 'rainjar', powerId: def.id, targetIds: ['wyrm', 'lasher', 'fighter'] });
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' '), /up to 2 creatures, not 3/);
  });

  it('a pair farther than 3 squares apart is refused (the far goblin is never a partner)', () => {
    const def = compiled().def;
    const r = board(def);
    const res = r.tryDo({ type: 'Attack', actorId: 'rainjar', powerId: def.id, targetIds: ['wyrm', 'goblin'] });
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' '), /within 3 squares of each other — Brass Dragon Wyrmling and Goblin Sniper are 10 squares apart/);
    assert.equal(r.at('goblin').hp, 30);
  });

  it('one target alone is a legal use (the line allows fewer)', () => {
    const def = compiled().def;
    const r = board(def);
    r.d20(2, 18);
    const out = r.do({ type: 'Attack', actorId: 'rainjar', powerId: def.id, targetIds: ['goblin'] });
    assert.deepEqual(evs(out, 'AttackResolved').map(x => [x.targetId, x.natural]), [['goblin', 18]]);
  });

  it('the old compile (count "each") is what the record replays: every creature in range and sight, allies included', () => {
    const def = { ...compiled().def, targets: { count: 'each' as const, filter: 'creature' as const, text: SPLIT.target } };
    delete (def.attack as { rolls?: unknown }).rolls;
    const r = board(def);
    r.d20(10, 10, 10, 10, 10);
    const out = r.do({ type: 'Attack', actorId: 'rainjar', powerId: def.id, targetIds: ['wyrm', 'lasher'] });
    assert.deepEqual([...evs(out, 'PowerUsed')[0].targetIds].sort(), ['fighter', 'goblin', 'lasher', 'warlord', 'wyrm']);
  });

  it('an unread target line refuses the use with its reason', () => {
    const def = compiled({ name: 'Unreadable Volley', target: 'Each creature in burst' }).def;
    const r = board(def);
    const res = r.tryDo({ type: 'Attack', actorId: 'rainjar', powerId: def.id, targetIds: ['wyrm'] });
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' '), /could not be read for a ranged attack/);
    for (const id of ['fighter', 'warlord', 'goblin', 'wyrm', 'lasher']) assert.equal(r.at(id).hp, r.at(id).maxHp);
  });

  it('the distance rule in words: mutualPickProblem', () => {
    const at = (id: string, x: number, y: number) => ({ id, name: id, pos: { x, y } });
    assert.equal(mutualPickProblem([at('a', 0, 0), at('b', 3, 0)], { within: 3 }, 'X'), null);
    assert.match(String(mutualPickProblem([at('a', 0, 0), at('b', 4, 0)], { within: 3 }, 'X')), /4 squares apart/);
    // chain: each within 1 of at least one other
    assert.equal(mutualPickProblem([at('a', 0, 0), at('b', 1, 0), at('c', 2, 0)], { within: 1, chain: true }, 'X'), null);
    assert.ok(mutualPickProblem([at('a', 0, 0), at('b', 1, 0), at('c', 3, 0)], { within: 1, chain: true }, 'X'));
  });
});

describe('T-TARGET — the brain picks a legal pair', () => {
  it('the autopilot\'s Split the Tree pairs only enemies within 3 squares of each other', () => {
    const def = compiled().def;
    const r = board(def);
    r.at('rainjar').controller = 'brain';
    const s = _brainInternal.buildSituation(r.state, r.at('rainjar'), monsterPlaybook('striker'), true);
    const cands = attackCandidates(s, false).filter(c => c.power.id === def.id);
    assert.ok(cands.length > 0);
    for (const c of cands) {
      const ids = c.targets.map(t => t.id);
      assert.ok(!ids.includes('fighter') && !ids.includes('warlord'), 'never an ally');
      if (ids.length === 2) assert.equal(mutualPickProblem(c.targets, { within: 3 }, 'Split the Tree'), null, `pair ${ids.join('+')} keeps the distance`);
      assert.ok(!(ids.includes('goblin') && ids.length > 1), 'the far goblin is never paired');
    }
    assert.ok(cands.some(c => c.targets.length === 2), 'the wyrmling and the lasher are offered as a pair');
  });
});

describe('T-TARGET — replays', () => {
  it('a use with the shared kept roll replays bit for bit from its command log and die log', () => {
    const def = compiled().def;
    const setup = {
      seed: 42, battlefield: arena(24, 8), objects: [],
      options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
      combatants: [
        pc('rainjar', { name: 'Rainjar', pos: { x: 19, y: 4, elev: 0 }, initiativeBonus: 30, abilities: ABILITIES, weapon: longbow, powers: [def] }),
        monster('wyrm', { name: 'Brass Dragon Wyrmling', pos: { x: 12, y: 3, elev: 0 }, maxHp: 60 }),
        monster('lasher', { name: 'Fell Taint Lasher', pos: { x: 10, y: 3, elev: 0 }, maxHp: 60 }),
      ],
    } as never;
    const r = runner(createEncounter(structuredClone(setup)));
    r.start();
    r.d20(4, 17);
    r.do({ type: 'Attack', actorId: 'rainjar', powerId: def.id, targetIds: ['wyrm', 'lasher'] });
    const replay = replayEvents(setup, r.log, r.state.rngLog);
    assert.deepEqual(replay.rejected, []);
    assert.deepEqual(replay.state, r.state);
  });
});
