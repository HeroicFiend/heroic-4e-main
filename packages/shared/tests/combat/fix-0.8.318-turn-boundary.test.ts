/**
 * 0.8.318 (round 3) — a body that waits for a turn boundary happens THEN, not when the power resolves.
 *
 * "At the start of the target's next turn, you slide the target 2 squares." (Maddening Whispers) slid the target the
 * moment the power hit and reported only "At the start of the target's next turn"; "At the start of your next turn,
 * …" reported nothing at all (every word of it is filler to the clause grammar), and "At the end of its next turn, …"
 * read as a clock the instant effect ignored (Echoing Threat's 10 psychic landed at once). The body is now the
 * aftereffect of a marker whose clock ends at that boundary; a body the grammar cannot read whole is reported whole,
 * and a boundary with no "next" (a tick every turn, for a clock the sentence does not state) is reported whole.
 * Card text: the production snapshot (2026-09-08).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.318-turn-boundary.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import type { Effect, PowerDef } from '../../src/combat/index.js';
import { encounter, evs, mba, monster, pc, runner } from './harness.js';

interface Card { name: string; level: number; usage?: string; attack?: string; target?: string; range?: string; hit?: string; miss?: string; effect?: string; keywords?: string[] }
function compile(c: Card): { def: PowerDef; notes: string[] } {
  const r = compilePcPower({
    id: `probe-${c.name.toLowerCase().replace(/[^a-z]+/g, '-')}`, name: c.name, level: c.level, usage: c.usage ?? 'Encounter', usageRaw: c.usage ?? 'Encounter',
    actionType: 'Standard action', attackType: c.range ?? 'Ranged 10', rangeLine: c.range ?? 'Ranged 10', keywords: c.keywords ?? ['Arcane', 'Implement'],
    className: null, target: c.target ?? 'One creature', attackLine: c.attack ?? 'Charisma vs. Will', hitLine: c.hit ?? null, missLine: c.miss ?? null,
    effectLine: c.effect ?? null, triggerLine: null, computedAttackBonus: 8, computedDamageExpression: null, targetDefense: 'Will',
  } as never, { level: c.level, abilities: { str: 16, con: 14, dex: 16, int: 14, wis: 16, cha: 18 }, weaponDieExpr: '1d8' } as never);
  return { def: r.def, notes: r.notAutomated };
}
type Marker = Extract<Effect, { kind: 'condition' }>;
const markers = (list: Effect[]): Marker[] => list.filter((e): e is Marker => e.kind === 'condition' && e.condition === 'custom' && !!e.data?.pendingEffect);

const MADDENING: Card = { name: 'Maddening Whispers', level: 23, keywords: ['Arcane', 'Fear', 'Implement', 'Psychic'],
  hit: "3d6 + Charisma modifier psychic damage, and the target is immobilized and grants combat advantage until the end of its next turn. At the start of the target's next turn, you slide the target 2 squares." };
const PRIMORDIAL: Card = { name: 'Primordial Storm', level: 13, attack: 'Charisma vs. Reflex', target: 'Each creature in burst', range: 'Area burst 1 within 10 squares',
  hit: "2d6 + Charisma modifier lightning and thunder damage. At the start of the target's next turn, it takes 5 cold and fire damage." };
const MYRMIDON: Card = { name: 'Myrmidon Formation', level: 1, attack: 'Strength vs. AC', range: 'Melee weapon', keywords: ['Martial', 'Weapon'],
  hit: '2[W] + Strength modifier damage.', effect: 'At the start of your next turn, each ally adjacent to you gains 5 temporary hit points.' };
const SERPENT: Card = { name: 'Serpent Arrow', level: 1, attack: 'Wisdom vs. AC', range: 'Ranged weapon', keywords: ['Primal', 'Weapon'],
  hit: "1[W] + 1d6 + Wisdom modifier damage. At the end of the target's next turn, you slide the target and each enemy adjacent to it 1 square." };
const ECHOING: Card = { name: 'Echoing Threat', level: 7, attack: 'Dexterity vs. Will', keywords: ['Implement', 'Psychic', 'Shadow'],
  hit: '1d10 + Dexterity modifier psychic damage. At the end of its next turn, the target takes 10 psychic damage if any creatures are within 2 squares of it.' };
const GIBBETH: Card = { name: 'Fury of Gibbeth', level: 5, usage: 'Daily', attack: 'Intelligence +2 vs. Reflex', keywords: ['Arcane', 'Fear', 'Force', 'Implement'],
  hit: '3d10 + Intelligence modifier damage, and the target must succeed on an Acrobatics check that has a DC equal to 10 + your Charisma modifier + one-half your level or fall prone. At the start of its turn, the target must succeed on another Acrobatics check (DC as above) or fall prone again (save ends).' };
const RUMBLING: Card = { name: 'Rumbling Doom', level: 13, attack: 'Strength vs. Fortitude', range: 'Melee weapon', keywords: ['Primal', 'Thunder', 'Weapon'],
  hit: '2[W] + Strength modifier thunder damage, and you slide the target 2 squares. The target is deafened and marked until the end of your next turn. At the start of your next turn, each enemy marked by you that is not adjacent to you takes 5 lightning damage.' };
const ACID_CLAW: Card = { name: 'Acid Claw', level: 3, attack: 'Charisma vs. Reflex', range: 'Melee touch', keywords: ['Acid', 'Arcane', 'Implement'],
  hit: '2d10 + Charisma modifier acid damage, and the target takes acid damage equal to your Strength modifier at the start of its next turn.' };
const AWE: Card = { name: 'Aspect of Awe', level: 19, usage: 'Daily', attack: 'Wisdom vs. Will', keywords: ['Divine', 'Implement', 'Psychic'],
  hit: '4d8 + Wisdom modifier psychic damage, and you pull the target 3 squares. At the start of each of your turns, you pull the target 3 squares (save ends).',
  miss: 'Half damage, and you pull the target 2 squares. At the start of your next turn, you pull the target 3 squares.' };

describe('0.8.318 (round 3) — turn-boundary sentences compile to a marker, or are reported whole', () => {
  it('Maddening Whispers: the slide waits for the start of the target\'s next turn', () => {
    const { def, notes } = compile(MADDENING);
    assert.deepEqual(notes, []);
    assert.ok(!def.hit.some(e => e.kind === 'forcedMove'), 'no slide when the power hits');
    const [m] = markers(def.hit);
    assert.equal(m.duration, 'sotnt');
    assert.equal(m.who, 'target');
    assert.deepEqual(m.aftereffect, [{ kind: 'forcedMove', move: 'slide', squares: 2, who: 'target' }]);
  });

  it('"At the start of your next turn, …" (all filler words) is no longer applied at once in silence', () => {
    const { def, notes } = compile(MYRMIDON);
    assert.deepEqual(notes, []);
    assert.ok(!def.effect.some(e => e.kind === 'heal'), 'no temporary hit points when the power is used');
    const [m] = markers(def.effect);
    assert.equal(m.duration, 'sont');
    assert.equal(m.who, 'self', 'the body names no target — the marker rides the user');
  });

  it('Serpent Arrow: at the end of the target\'s next turn, the target AND each enemy adjacent to it are slid', () => {
    const { def, notes } = compile(SERPENT);
    assert.deepEqual(notes, []);
    const [m] = markers(def.hit);
    assert.equal(m.duration, 'eotnt');
    assert.deepEqual((m.aftereffect ?? []).map(e => (e as { who?: string }).who), ['eachEnemyAdjacentToTarget', 'target']);
  });

  it('a trailing boundary on the last clause (Acid Claw): the head lands now, the clause at the start of the target\'s next turn', () => {
    const { def, notes } = compile(ACID_CLAW);
    assert.deepEqual(notes, []);
    assert.equal(def.hit.filter(e => e.kind === 'damage').length, 1, 'only the hit\'s own damage lands now');
    const [m] = markers(def.hit);
    assert.equal(m.duration, 'sotnt');
  });

  it('a body that hangs on a condition checks it then (coverage batch 1: Echoing Threat); a condition the grammar cannot read is reported whole, never applied', () => {
    const { def, notes } = compile(ECHOING);
    assert.equal(def.hit.filter(e => e.kind === 'damage').length, 1, 'the 10 psychic no longer lands at once');
    assert.deepEqual(notes, []);
    const [m] = markers(def.hit);
    assert.equal(m.duration, 'eotnt');
    assert.deepEqual(m.aftereffect?.[0], { kind: 'when', predicate: { kind: 'target.near', side: 'creature', squares: 2 }, then: [{ kind: 'damage', damage: { dice: '10', type: ['psychic'], auto: true }, who: 'target' }] });
    const odd = compile({ ...ECHOING, name: 'Echo Probe', hit: '1d10 + Dexterity modifier psychic damage. At the end of its next turn, the target takes 10 psychic damage if it stands in a square of rubble.' });
    assert.equal(odd.def.hit.filter(e => e.kind === 'damage').length, 1);
    assert.equal(markers(odd.def.hit).length, 0);
    assert.ok(odd.notes.some(n => /^At the end of its next turn, the target takes 10 psychic damage if it stands/.test(n)), odd.notes.join(' | '));
  });

  it('a boundary with no "next" repeats on its own clock (coverage batch 1: Fury of Gibbeth, Aspect of Awe, "(save ends)"); with no clock it is reported whole', () => {
    const g = compile(GIBBETH);
    assert.equal(g.def.hit.filter(e => e.kind === 'knockProne').length, 0, 'no prone on every hit');
    assert.deepEqual(g.notes, []);
    assert.ok(g.def.hit.some(e => e.kind === 'grantTrigger' && e.trigger.when === 'startOfTurn'), 'the check repeats at the start of the target\'s turns');
    const a = compile(AWE);
    assert.equal(a.def.hit.filter(e => e.kind === 'forcedMove').length, 1, 'the hit pulls once, now');
    assert.deepEqual(a.notes, []);
    assert.equal(markers(a.def.miss)[0]?.duration, 'sont', 'the miss\'s "next turn" pull waits for your next turn');
    const bare = compile({ ...AWE, name: 'Awe Probe', hit: '4d8 + Wisdom modifier psychic damage. At the start of each of your turns, you pull the target 3 squares.', miss: undefined });
    assert.ok(bare.notes.some(n => /^At the start of each of your turns, you pull the target 3 squares/.test(n)), 'no clock stated: reported whole');
    assert.ok(!bare.def.hit.some(e => e.kind === 'forcedMove' || e.kind === 'grantTrigger'), 'and never applied once');
  });

  it('a subject the clause grammar kept wrong is kept now (Rumbling Doom\'s marked enemies were read as you; coverage batch 1 binds them)', () => {
    const { def, notes } = compile(RUMBLING);
    assert.ok(!def.hit.some(e => e.kind === 'damage' && (e as { who?: string }).who === 'self'), 'the warden no longer takes 5 lightning');
    assert.deepEqual(notes, []);
    const [m] = markers(def.hit);
    assert.equal(m.duration, 'sont');
    assert.equal((m.aftereffect?.[0] as { who?: string }).who, 'eachEnemyMarkedBySelfNotAdjacent');
  });
});

describe('0.8.318 (round 3) — the engine runs the body at the boundary', () => {
  it('Primordial Storm: the 5 cold and fire lands at the start of the target\'s next turn, once, under the power\'s name', () => {
    const def = { ...compile(PRIMORDIAL).def, id: 'pw-storm' };
    const r = runner(encounter({ combatants: [
      pc('sorc', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'sorc', powerId: 'pw-storm', targetIds: ['orc'], originCell: { x: 6, y: 2 } } as never);
    const afterHit = r.at('orc').hp;
    assert.ok(afterHit < 200, 'the hit landed');
    const endSorc = r.endTurn();
    // The sorcerer's end of turn carries on into the orc's turn start: the marker's clock ends there and its body lands.
    const orcStarts = endSorc.findIndex(e => e.body.type === 'TurnStarted' && (e.body as { combatantId?: string }).combatantId === 'orc');
    assert.ok(orcStarts > 0, 'the orc\'s turn started');
    assert.equal(evs(endSorc.slice(0, orcStarts), 'DamageApplied').filter(d => d.targetId === 'orc').length, 0, 'nothing before the orc\'s turn starts');
    const storm = evs(endSorc.slice(orcStarts), 'DamageApplied').filter(d => d.targetId === 'orc');
    assert.equal(storm.length, 1, 'one packet at the start of the orc\'s turn');
    assert.equal(r.at('orc').hp, afterHit - 5);
    assert.match(String((storm[0] as { label?: string }).label), /Primordial Storm/);
    // It does not come back.
    r.endTurn();
    const again = r.endTurn();
    assert.equal(evs(again, 'DamageApplied').filter(d => d.targetId === 'orc').length, 0);
  });

  it('Myrmidon Formation: the adjacent ally gains 5 temporary hit points at the start of the warlord\'s next turn, not before', () => {
    const def = { ...compile(MYRMIDON).def, id: 'pw-myrmidon' };
    const r = runner(encounter({ combatants: [
      pc('warlord', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
      pc('ally', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 10, powers: [mba(5, '1d4', { id: 'ally-mba' })] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'warlord', powerId: 'pw-myrmidon', targetIds: ['orc'] });
    assert.equal(r.at('ally').tempHp ?? 0, 0, 'not yet');
    r.endTurn();
    assert.equal(r.at('ally').tempHp ?? 0, 0, 'not on the ally\'s own turn either');
    r.untilTurn('warlord');
    assert.equal(r.at('ally').tempHp, 5, 'at the start of the warlord\'s next turn');
  });

  it('Serpent Arrow: the target stays put until the end of its next turn', () => {
    const def = { ...compile(SERPENT).def, id: 'pw-serpent' };
    const r = runner(encounter({ combatants: [
      pc('seeker', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 5, fort: 5, ref: 5, will: 5 }, powers: [mba(0, '1', { id: 'orc-mba' })] }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'seeker', powerId: 'pw-serpent', targetIds: ['orc'] });
    const at = { ...r.at('orc').pos };
    r.endTurn();
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: at.x, y: at.y }, 'not slid when hit, nor at the start of its turn');
    r.endTurn();
    assert.ok(r.at('orc').pos.x !== at.x || r.at('orc').pos.y !== at.y, 'slid at the end of its turn');
  });
});
