/**
 * Lane 2 adversarial probe — 0.8.314 claim 1 (forced-move decline, RC p.211: "up to" the printed distance).
 *
 * Run: npx tsx --test packages/shared/tests/combat/probe-0.8.314-lane2-forced-move.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, ev, mba, monster, pc, power, runner, type Runner } from './harness.js';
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

/** Majestic Word's Effect line — prod card ID_FMP_POWER_2339. */
const MAJESTIC_WORD: Record<string, string> = {
  'Power Usage': 'Encounter', 'Action Type': 'Minor Action', 'Attack Type': 'Close burst 5',
  'Power Type': 'Feature', Keywords: 'Arcane, Healing', Target: 'You or one ally in burst',
  Effect: 'The target can spend a healing surge and regain additional hit points equal to your Charisma modifier. You also slide the target 1 square.',
};

// ── 1(a): Majestic Word's slide declined — healing still lands, target stays put ─────────────────────────

describe('0.8.314 claim 1(a) — Majestic Word: decline the slide, keep the heal', () => {
  it('a FRESH scenario (own numbers, not the pinned one): decline leaves the target where it was, heal still applied', () => {
    const bard = pc('bard', {
      name: 'Rest', level: 3, abilities: BARD, controller: 'player:host1',
      maxHp: 50, surges: 8, surgeValue: 12, powers: [mba(7), compile('pw-mw', 'Majestic Word', MAJESTIC_WORD, 3)],
      pos: cell(5, 5),
    });
    const ally = pc('ally', { name: 'Kass', level: 3, maxHp: 44, surges: 6, surgeValue: 11, powers: [mba(7)], pos: cell(6, 6) });
    const orc = monster('orc', { name: 'Orc', pos: cell(12, 12), defenses: { ac: 17, fort: 15, ref: 13, will: 12 } });
    const r = runner(encounter({
      battlefield: arena(14, 14), combatants: [bard, ally, orc],
      options: { mode: 'delve', autoPlayerReactions: false },
    }));
    r.start(); r.untilTurn('bard');
    r.at('ally').hp = 10;
    const def = r.at('bard').powers.find(p => p.def.name === 'Majestic Word')!.def;
    r.do({ type: 'UsePower', actorId: 'bard', powerId: def.id, targetIds: ['ally'] } as Command);
    const d = r.state.pendingDecisions.find(x => x.kind === 'forcedMoveDestination');
    assert.ok(d && d.kind === 'forcedMoveDestination', 'a decision opened for the slide');
    assert.equal(d.canDecline, true);
    const hpAfterHeal = r.at('ally').hp;
    assert.ok(hpAfterHeal > 10, 'the surge and the Charisma bonus already landed before the slide window');
    const before = { x: r.at('ally').pos.x, y: r.at('ally').pos.y };
    const res = r.tryDo({ type: 'ChooseForcedMoveDestination', actorId: 'bard', decisionId: d.id, decline: true } as Command);
    assert.equal(res.legality.legal, true, res.legality.reasons.join('; '));
    assert.deepEqual({ x: r.at('ally').pos.x, y: r.at('ally').pos.y }, before, 'Kass never moved');
    assert.equal(r.at('ally').hp, hpAfterHeal, 'the heal was not undone by declining the slide');
  });
});

// ── 1(b): a window that never belonged to the mover's own side ───────────────────────────────────────────

describe("0.8.314 claim 1(b) — an enemy's forced move on a PC opens no window the PC can decline", () => {
  it('a brain-controlled monster push on a PC never creates a forcedMoveDestination decision at all', () => {
    const push = power({
      name: 'Shove', kind: 'attack',
      area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 12, kind: 'melee' },
      hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }, { kind: 'forcedMove', move: 'push', squares: 3, who: 'target' }],
    });
    const orc = monster('orc', { name: 'Orc', pos: cell(4, 3), powers: [push] }); // controller defaults to 'brain'
    const hero = pc('hero', { name: 'Hero', pos: cell(3, 3), defenses: { ac: 10, fort: 14, ref: 13, will: 12 } });
    const r = runner(encounter({
      battlefield: arena(14, 14), combatants: [hero, orc],
      options: { mode: 'delve', autoPlayerReactions: false },
    }));
    r.start(); r.untilTurn('orc');
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'orc', powerId: push.id, targetIds: ['hero'] } as Command);
    assert.ok(!r.state.pendingDecisions.some(x => x.kind === 'forcedMoveDestination'),
      'the push resolved through the engine immediately — no window was ever offered to anybody');
    const heroAfterPush = { x: r.at('hero').pos.x, y: r.at('hero').pos.y };
    assert.notDeepEqual(heroAfterPush, { x: 3, y: 3 }, 'the push still moved the hero (up to 3 squares)');
    // The hero (or any client acting on their behalf) cannot manufacture a decline for a window that does not
    // exist: a decisionId that was never opened is refused, and nothing further moves.
    const res = r.tryDo({ type: 'ChooseForcedMoveDestination', actorId: 'hero', decisionId: 'dc-never-opened', decline: true } as Command);
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join('; '), /no such decision/);
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, heroAfterPush, 'nothing moved from the refused decline');
  });
});

// ── 1(c): a pull of 4 stopped at 3 — the seat may take any distance up to the printed one ────────────────

describe('0.8.314 claim 1(c) — a pull of 4 can stop at 3 (a different distance/move than the pinned push-of-3 case)', () => {
  it('every distance from 1 to 4 is offered, and stopping at 3 moves exactly 3', () => {
    const pull4 = power({
      name: 'Drag In', kind: 'attack',
      area: { kind: 'ranged', range: 10, weapon: false }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 12, kind: 'ranged' },
      hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }, { kind: 'forcedMove', move: 'pull', squares: 4, who: 'target' }],
    });
    const hero = pc('hero', { controller: 'player:host1', powers: [pull4], pos: cell(10, 3) });
    const orc = monster('orc', { pos: cell(2, 3), defenses: { ac: 10, fort: 15, ref: 13, will: 12 } }); // 8 squares off — room to pull 4
    const r = runner(encounter({
      battlefield: arena(20, 14), combatants: [hero, orc],
      options: { mode: 'delve', autoPlayerReactions: false },
    }));
    r.start(); r.untilTurn('hero');
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: pull4.id, targetIds: ['orc'] } as Command);
    const d = r.state.pendingDecisions.find(x => x.kind === 'forcedMoveDestination');
    assert.ok(d && d.kind === 'forcedMoveDestination');
    assert.equal(d.squares, 4);
    // The orc starts at x=2, the hero at x=10: a pull moves it toward the hero (increasing x).
    for (const dist of [1, 2, 3, 4]) {
      assert.ok(d.candidates.some(c => c.x === 2 + dist && c.y === 3), `distance ${dist} of the pull is offered`);
    }
    r.do({ type: 'ChooseForcedMoveDestination', actorId: 'hero', decisionId: d.id, cell: { x: 5, y: 3 } } as Command);
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: 5, y: 3 }, 'pulled 3 of the printed 4, not the full distance');
  });
});

// ── 1(d): a pull "to a square adjacent to you" declined — the target stays where it is ───────────────────

describe('0.8.314 claim 1(d) — a printed-destination pull ("adjacent to you") can be declined outright', () => {
  it('declining leaves the target exactly where it stood, even though a qualifying square existed', () => {
    const pullToMe = power({
      name: 'Reel In', keywords: ['weapon'], kind: 'attack',
      area: { kind: 'ranged', range: 10, weapon: false }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'fort', bonus: 8, kind: 'ranged' },
      hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }, { kind: 'forcedMove', move: 'pull', squares: 4, destination: 'adjacentToSelf', who: 'target' }],
    });
    const hero = pc('hero', { controller: 'player:host1', powers: [pullToMe], pos: cell(3, 3) });
    const orc = monster('orc', { pos: cell(8, 3), defenses: { ac: 10, fort: 10, ref: 13, will: 12 } });
    const r = runner(encounter({
      battlefield: arena(20, 14), combatants: [hero, orc],
      options: { mode: 'delve', autoPlayerReactions: false },
    }));
    r.start(); r.untilTurn('hero');
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: pullToMe.id, targetIds: ['orc'] } as Command);
    const d = r.state.pendingDecisions.find(x => x.kind === 'forcedMoveDestination');
    assert.ok(d && d.kind === 'forcedMoveDestination', 'a square adjacent to the hero is reachable within 4 — the window opens');
    assert.equal(d.canDecline, true);
    const before = { x: r.at('orc').pos.x, y: r.at('orc').pos.y };
    const res = r.tryDo({ type: 'ChooseForcedMoveDestination', actorId: 'hero', decisionId: d.id, decline: true } as Command);
    assert.equal(res.legality.legal, true, res.legality.reasons.join('; '));
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, before, 'the orc was left exactly where it stood');
  });
});

// ── 1(e): the decline command, serialized the way the client actually builds it, carries no `cell` key ────

describe('0.8.314 claim 1(e) — a decline command has no undefined `cell` field anywhere', () => {
  function table(): { r: Runner; decisionId: string } {
    const push3 = power({
      name: 'Shove', kind: 'attack',
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 12, kind: 'melee' },
      hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }, { kind: 'forcedMove', move: 'push', squares: 3, who: 'target' }],
    });
    const hero = pc('hero', { controller: 'player:host1', powers: [push3], pos: cell(3, 3) });
    const orc = monster('orc', { pos: cell(4, 3), defenses: { ac: 10, fort: 15, ref: 13, will: 12 } });
    const r = runner(encounter({
      battlefield: arena(14, 14), combatants: [hero, orc],
      options: { mode: 'delve', autoPlayerReactions: false },
    }));
    r.start(); r.untilTurn('hero');
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: push3.id, targetIds: ['orc'] } as Command);
    const d = r.state.pendingDecisions.find(x => x.kind === 'forcedMoveDestination')!;
    return { r, decisionId: d.id };
  }

  it('built the way VttPage.vue builds it (no `cell` key at all): JSON round-trips with the key absent', () => {
    const { decisionId } = table();
    // Exactly the literal VttPage.vue's provingBannerChoose constructs for the "Leave it where it is" button.
    const cmd: Command = { type: 'ChooseForcedMoveDestination', actorId: 'hero', decisionId, decline: true };
    assert.equal(Object.prototype.hasOwnProperty.call(cmd, 'cell'), false, 'no cell property was ever set');
    const wire = JSON.parse(JSON.stringify(cmd));
    assert.equal(Object.prototype.hasOwnProperty.call(wire, 'cell'), false, 'and none survives a JSON round-trip');
    assert.equal(wire.decline, true);
  });

  it('a command built with `cell: undefined` explicitly set behaves identically (the engine never reads a stray key)', () => {
    const { r, decisionId } = table();
    const cmd = { type: 'ChooseForcedMoveDestination', actorId: 'hero', decisionId, cell: undefined, decline: true } as Command;
    // hasOwnProperty is true here (the key exists with an undefined value) — JSON.stringify still drops it.
    assert.equal(Object.prototype.hasOwnProperty.call(cmd, 'cell'), true);
    assert.equal(JSON.stringify(cmd).includes('"cell"'), false, 'JSON.stringify drops the undefined-valued key regardless');
    const res = r.tryDo(cmd);
    assert.equal(res.legality.legal, true, res.legality.reasons.join('; '));
    const resolved = ev(res.events, 'DecisionResolved');
    assert.equal(resolved.choice, 'decline');
  });
});
