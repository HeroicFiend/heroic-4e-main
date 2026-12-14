/**
 * Lane 2 adversarial probe — 0.8.314 claim 2 ("a space adjacent to one of your allies" — the anchor is the
 * ATTACKER's allies, never the mover's own).
 *
 * Run: npx tsx --test packages/shared/tests/combat/probe-0.8.314-lane2-adjacent-ally.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, mba, monster, pc, power, runner } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import type { Command, PowerDef } from '../../src/combat/index.js';

const BARD = { str: 10, con: 13, dex: 12, int: 14, wis: 11, cha: 20 };

function compile(id: string, name: string, fields: Record<string, string>, level: number, className = 'bard'): PowerDef {
  const input = {
    id, name,
    usage: fields['Power Usage'], usageRaw: fields['Power Usage'],
    actionType: fields['Action Type'], attackType: fields['Attack Type'], rangeLine: fields['Attack Type'],
    keywords: (fields.Keywords ?? '').split(',').map(s => s.trim()).filter(Boolean),
    className, level,
    target: fields.Target ?? null,
    attackLine: fields.Attack ?? null, hitLine: fields.Hit ?? null, missLine: null,
    effectLine: fields.Effect ?? null,
    triggerLine: fields.Trigger ?? null, specialLine: fields.Special ?? null,
    requirementLine: null, sustainLine: null,
    computedAttackBonus: null, computedDamageExpression: null,
    targetDefense: null, type: fields['Power Type'],
  } as unknown as PcPowerInput;
  return (compilePcPower(input, { level, abilities: BARD, className } as never) as { def: PowerDef }).def;
}

/** Impelling Force, ID_FMP_POWER_4993 — prod card. */
const IMPELLING_FORCE: Record<string, string> = {
  Hit: '1d10 + Charisma modifier force damage, and you slide the target 5 squares to a space adjacent to one of your allies.',
  Level: '3', Attack: 'Charisma vs. Fortitude', Target: 'One creature',
  Keywords: 'Arcane, Force, Implement', 'Power Type': 'Attack',
  'Action Type': 'Standard action', 'Attack Type': 'Ranged 10', 'Power Usage': 'Encounter',
};

// ── 2(a): two PC allies at different distances — every offered square is adjacent to a PC, never a monster ─

describe('0.8.314 claim 2(a) — the candidates are adjacent to a PC ally, never the monster\'s own friend', () => {
  it('a second, independent scenario from the pinned one: two allies, two enemies at different distances', () => {
    const def = compile('pw-if', 'Impelling Force', IMPELLING_FORCE, 3);
    const bard = pc('bard', { name: 'Rest', level: 3, abilities: BARD, controller: 'player:host1', powers: [mba(7), def], pos: cell(2, 2) });
    const near = pc('near', { name: 'Near Ally', level: 3, powers: [mba(7)], pos: cell(6, 2) });
    const far = pc('far', { name: 'Far Ally', level: 3, powers: [mba(7)], pos: cell(16, 16) });
    const jar = monster('jar', { name: 'Target', pos: cell(6, 6), defenses: { ac: 17, fort: 5, ref: 13, will: 12 } });
    const goon = monster('goon', { name: 'Monster Friend', pos: cell(7, 6) }); // adjacent to the target
    const r = runner(encounter({
      battlefield: arena(20, 20), combatants: [bard, near, far, jar, goon],
      options: { mode: 'delve', autoPlayerReactions: false },
    }));
    r.start(); r.untilTurn('bard');
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'bard', powerId: def.id, targetIds: ['jar'] } as Command);
    const d = r.state.pendingDecisions.find(x => x.kind === 'forcedMoveDestination');
    assert.ok(d && d.kind === 'forcedMoveDestination');
    assert.ok(d.candidates.length > 0, 'at least one square within 5 is adjacent to the near ally');
    for (const c of d.candidates) {
      const toNear = Math.max(Math.abs(c.x - 6), Math.abs(c.y - 2));
      assert.equal(toNear, 1, `${c.x},${c.y} is adjacent to the near PC ally (never the monster friend)`);
    }
  });
});

// ── 2(b): a leader power sliding an ALLY "to a square adjacent to you" — the anchor is the caster ─────────

describe('0.8.314 claim 2(b) — sliding an ally to a square adjacent to YOU anchors on the caster, not the ally\'s own allies', () => {
  // No exact "slide one ally … to a square adjacent to you" prod Warlord/Cleric card turned up in a quick
  // search (Rousing Words heals with no slide; Invitational Assault/Coordinated Offensive slide an ally
  // adjacent to the TARGET or "away from enemies", not to the caster) — this mirrors Rousing Words' shape
  // (minor, close burst, "you or one ally in burst") with a slide substituted for the heal, to probe the
  // `destinationAnchor` 'adjacentToSelf' branch directly rather than leaving it untested.
  it('the ally lands adjacent to the CASTER, even with a second, closer ally of the mover\'s own nearby', () => {
    const rally = power({
      name: 'Rally to Me', kind: 'utility',
      area: { kind: 'closeBurst', size: 5 }, targets: { count: 'one', filter: 'ally' },
      effect: [{ kind: 'forcedMove', move: 'slide', squares: 4, destination: 'adjacentToSelf', who: 'target' }],
    });
    const warlord = pc('warlord', { name: 'Warlord', controller: 'player:host1', pos: cell(3, 3), powers: [mba(7), rally] });
    // A THIRD ally sits right next to the mover already — if the anchor were ever the mover's own allies
    // instead of the caster, the slide would stop there instead of reaching the warlord.
    const decoy = pc('decoy', { name: 'Decoy Ally', pos: cell(7, 4) });
    const mover = pc('mover', { name: 'Mover', pos: cell(7, 3) }); // adjacent to the decoy, within burst 5 of the warlord
    const orc = monster('orc', { name: 'Orc', pos: cell(19, 19), defenses: { ac: 17, fort: 15, ref: 13, will: 12 } });
    const r = runner(encounter({
      battlefield: arena(20, 20), combatants: [warlord, decoy, mover, orc],
      options: { mode: 'delve', autoPlayerReactions: false },
    }));
    r.start(); r.untilTurn('warlord');
    r.do({ type: 'UsePower', actorId: 'warlord', powerId: rally.id, targetIds: ['mover'] } as Command);
    const d = r.state.pendingDecisions.find(x => x.kind === 'forcedMoveDestination');
    assert.ok(d && d.kind === 'forcedMoveDestination');
    for (const c of d.candidates) {
      const toWarlord = Math.max(Math.abs(c.x - 3), Math.abs(c.y - 3));
      assert.equal(toWarlord, 1, `${c.x},${c.y} is adjacent to the WARLORD (the caster), not the decoy ally`);
    }
  });
});

// ── 2(c): an automatic (brain) monster seat — nearest qualifying square, no window at all ────────────────

describe("0.8.314 claim 2(c) — a monster's own slide-to-adjacent-to-its-ally resolves through the engine with no window", () => {
  it('the target lands next to the monster\'s ally, chosen by the engine, with nothing pending', () => {
    const herd = power({
      name: 'Herd', kind: 'attack',
      area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 8, kind: 'melee' },
      hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }, { kind: 'forcedMove', move: 'slide', squares: 5, destination: 'adjacentToAlly', who: 'target' }],
    });
    const orc = monster('orc', { name: 'Orc', pos: cell(3, 3), powers: [herd] }); // controller: 'brain'
    const friend = monster('friend', { name: 'Friend', pos: cell(9, 3) });
    const hero = pc('hero', { name: 'Hero', pos: cell(4, 3), defenses: { ac: 10, fort: 15, ref: 13, will: 12 } });
    const r = runner(encounter({
      battlefield: arena(20, 20), combatants: [orc, friend, hero],
      options: { mode: 'delve', autoPlayerReactions: false },
    }));
    r.start(); r.untilTurn('orc');
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'orc', powerId: herd.id, targetIds: ['hero'] } as Command);
    assert.ok(!r.state.pendingDecisions.some(x => x.kind === 'forcedMoveDestination'), 'a brain-controlled seat never opens the window');
    const toFriend = Math.max(Math.abs(r.at('hero').pos.x - 9), Math.abs(r.at('hero').pos.y - 3));
    assert.equal(toFriend, 1, 'the engine landed the hero adjacent to the orc\'s own ally, the nearest qualifying square');
  });
});

// ── 2(d): no qualifying square within the printed distance — RC's "as close as possible" fallback ────────

describe('0.8.314 claim 2(d) — no square within the printed distance reaches an ally: the slide still goes', () => {
  // 0.8.314 fix round (coordinator item 7): the note this used to assert was NOISE. It fired on every
  // seat-owned adjacentTo* slide whose target started farther than the printed distance from the anchor —
  // Centered Flurry at three squares — while the slide still carried the creature toward the ally exactly as
  // RC's "as close as possible" reading wants. A line is only printed when the slide moves nobody at all.
  it('an out-of-reach ally: the slide still moves the target up to the printed distance toward the ally, and ' +
    'says nothing — the failure it used to announce had not happened', () => {
    const herd = power({
      name: 'Herd', kind: 'attack',
      area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 8, kind: 'melee' },
      hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }, { kind: 'forcedMove', move: 'slide', squares: 2, destination: 'adjacentToAlly', who: 'target' }],
    });
    const bard = pc('bard', { name: 'Rest', controller: 'player:host1', pos: cell(3, 3), powers: [mba(7), herd] });
    const ally = pc('ally', { name: 'Rahk', pos: cell(17, 17) }); // far enough that no square within 2 of the orc reaches adjacency
    const orc = monster('orc', { name: 'Orc', pos: cell(4, 3), defenses: { ac: 17, fort: 15, ref: 13, will: 12 } });
    const r = runner(encounter({
      battlefield: arena(20, 20), combatants: [bard, ally, orc],
      options: { mode: 'delve', autoPlayerReactions: false },
    }));
    r.start(); r.untilTurn('bard');
    r.d20(15);
    const before = { ...r.at('orc').pos };
    const events = r.do({ type: 'UsePower', actorId: 'bard', powerId: herd.id, targetIds: ['orc'] } as Command);
    assert.ok(!r.state.pendingDecisions.some(x => x.kind === 'forcedMoveDestination'), 'no window — there was nothing legal to offer');
    const notes = events.map(e => JSON.stringify(e.body)).filter(s => /no square within/i.test(s));
    assert.equal(notes.length, 0, 'a slide that still moves the creature announces no failure');
    const moved = Math.max(Math.abs(r.at('orc').pos.x - before.x), Math.abs(r.at('orc').pos.y - before.y));
    assert.ok(moved > 0 && moved <= 2, `the orc still slid up to the printed 2 squares toward the ally's direction (moved ${moved})`);
  });
});
