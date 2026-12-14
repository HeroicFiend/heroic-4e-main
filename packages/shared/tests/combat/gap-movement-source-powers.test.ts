/**
 * GAP HUNT (pass69) — forced movement from SOURCE-BACKED power text.
 *
 * Three printed heroic-tier cards a level 1–5 Proving Grounds hero commonly
 * holds are compiled through `compilePcPower` and then fired at a live
 * encounter, so each probe covers the compiler AND the engine:
 *   Tide of Iron  (Fighter At-Will 1, PHB) — push 1 + shift into the vacated square
 *   Thunderwave   (Wizard At-Will 1, PHB) — close blast 3, push = Wisdom modifier
 *   Command       (Cleric Encounter 3, PHB) — dazed + slide 3 + Charisma modifier
 *
 * Source rows are the read-only production snapshot rows retained in
 * fixtures/gap-movement-sources.json with their snapshot hashes.
 * Contract: ENGINE-SEMANTICS.md + RC p.211. Findings:
 * rules-compiler/pass69-gaps-movement.md.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-movement-source-powers.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { compilePcPower, stageLinesFrom } from '../../src/combat/compilePcPower.js';
import {
  arena, cell, encounter, ev, evs, has, longsword, monster, pc, runner, type Runner,
} from './harness.js';
import type { PowerDef } from '../../src/combat/index.js';
import { createEncounter } from '../../src/combat/index.js';
import { replayEvents } from '../../src/combat/replay.js';

interface SourceRow { id: string; sourceHash: string; source: { name: string; keywords: string[]; className?: string | null; fields: Record<string, string> } }
const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/gap-movement-sources.json', import.meta.url), 'utf8')) as { entries: Record<string, SourceRow> };

function rowOf(id: string, hash: string): SourceRow {
  const row = FIXTURE.entries[id];
  assert.ok(row, `retained source ${id} absent`);
  assert.equal(row.sourceHash, hash, `${id} snapshot hash`);
  return row;
}

const TIDE_OF_IRON = 'ID_FMP_POWER_1000';
const THUNDERWAVE = 'ID_FMP_POWER_1169';
const COMMAND = 'ID_FMP_POWER_490';
const MOUNTAINS_STATURE = 'ID_FMP_POWER_5519';

/** Compile one retained row the way heroSetup does. */
function compile(row: SourceRow, opts: {
  level: number; abilities: Record<string, number>; attackBonus: number; damage: string; defense: string; weaponDie?: string;
}): PowerDef {
  const f = row.source.fields;
  const result = compilePcPower({
    id: row.id, name: row.source.name, level: opts.level,
    usage: f['Power Usage'], actionType: f['Action Type'], attackType: f['Attack Type'], rangeLine: f['Attack Type'],
    keywords: row.source.keywords, className: row.source.className ?? null, target: f.Target,
    attackLine: f.Attack ?? f['Primary Attack'], hitLine: f.Hit, missLine: f.Miss ?? null,
    effectLine: f.Effect ?? null, triggerLine: null, ...stageLinesFrom(f),
    computedAttackBonus: opts.attackBonus, computedDamageExpression: opts.damage, targetDefense: opts.defense,
  }, {
    level: opts.level,
    abilities: opts.abilities as never,
    ...(opts.weaponDie ? { weaponDieExpr: opts.weaponDie } : {}),
  });
  assert.deepEqual(result.notAutomated, [], `${row.source.name} compiled with notes: ${result.notAutomated.join(' | ')}`);
  return result.def;
}

// ── Tide of Iron (Fighter At-Will 1) ─────────────────────────────────────
// "Hit: 1[W] + Strength modifier damage, and you can push the target 1 square
//  if it is no larger than one size category larger than you. You can shift 1
//  square into the space that the target left."

function tideOfIron(): PowerDef {
  return compile(rowOf(TIDE_OF_IRON, '53c36e4721023b70d84a2cf8636cf3a0799cea3adf5af8d1b4fbfbc7d0b586de'), {
    level: 1, abilities: { str: 18, con: 14, dex: 12, int: 10, wis: 12, cha: 8 },
    attackBonus: 8, damage: '1d8+4', defense: 'AC', weaponDie: '1d8',
  });
}

/** Fighter at (5,5) with Tide of Iron; orc adjacent east at (6,5). */
function tideField(extra: Parameters<typeof arena>[2] = {}): Runner {
  const r = runner(encounter({
    battlefield: arena(14, 14, extra),
    combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, speed: 5, powers: [tideOfIron()], weapon: longsword,
        abilities: { str: 18, con: 14, dex: 12, int: 10, wis: 12, cha: 8 } }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ],
  }));
  r.start();
  return r;
}

describe('GAP69 — Tide of Iron (Fighter At-Will 1, PHB)', () => {
  it('the printed push is 1 square and the shift takes the vacated square', () => {
    // RULE (printed text): "you can push the target 1 square... You can shift 1
    // square into the space that the target left." RC p.211 governs the push.
    // GIVEN
    const r = tideField();
    const power = r.at('hero').powers[0].def;
    // WHEN the fighter hits
    r.d20(18);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: power.id, targetIds: ['orc'] });
    // THEN the orc is pushed exactly 1 east and the fighter takes (6,5)
    const moved = ev(events, 'ForcedMoved');
    assert.equal(moved.move, 'push');
    assert.equal(moved.squares, 1);
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: 7, y: 5 });
    // 0.8.309: the card says "you CAN shift 1 square into the space that the target left", so the shift is the
    // seat's to take or decline and it is offered rather than walked. Taking it lands on the vacated square,
    // which is what this row has always certified; the window is the new step in front of it.
    const window = r.state.pendingDecisions.find(d => d.kind === 'moveDestination');
    assert.ok(window && window.kind === 'moveDestination', 'the optional shift is offered');
    const vacated = window.candidates.find(c => c.x === 6 && c.y === 5);
    assert.ok(vacated, 'the square the target left is on offer');
    r.do({ type: 'ChooseMoveDestination', actorId: window.forId, decisionId: window.id, cell: vacated });
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 6, y: 5 });
  });

  it('a push into a wall stops, and the fighter does not shift past the vacated square', () => {
    // RULE (RC p.211): the push stops at the last square the target can occupy.
    // With nothing vacated, the printed shift has nowhere to go.
    // GIVEN a wall immediately behind the orc
    const r = tideField({ blocked: ['7,5'] });
    const power = r.at('hero').powers[0].def;
    // WHEN the fighter hits
    r.d20(18);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: power.id, targetIds: ['orc'] });
    // THEN nothing was pushed and the fighter stayed put
    assert.equal(evs(events, 'ForcedMoved').length, 0);
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: 6, y: 5 });
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 5, y: 5 });
  });

  it('the shift that follows the push provokes nothing', () => {
    // RULE (RC p.210): shifting never provokes.
    // GIVEN a second orc adjacent to the fighter
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, speed: 5, powers: [tideOfIron()], weapon: longsword,
        abilities: { str: 18, con: 14, dex: 12, int: 10, wis: 12, cha: 8 } }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
      monster('mate', { pos: { x: 5, y: 6, elev: 0 }, initiativeBonus: -5 }),
    ] }));
    r.start();
    // WHEN
    r.d20(18);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    // THEN
    assert.equal(evs(events, 'OAProvoked').length, 0);
  });
});

// ── Thunderwave (Wizard At-Will 1) ───────────────────────────────────────
// "Close blast 3. Hit: 1d6 + Intelligence modifier thunder damage, and you push
//  the target a number of squares equal to your Wisdom modifier."

function thunderwave(): PowerDef {
  return compile(rowOf(THUNDERWAVE, '639505b0970734a5b3dac8582f584591296835de59497d3f5caa9d0e53a9305e'), {
    level: 1, abilities: { str: 10, con: 14, dex: 14, int: 18, wis: 16, cha: 10 },
    attackBonus: 6, damage: '1d6+4', defense: 'Fortitude',
  });
}

describe('GAP69 — Thunderwave (Wizard At-Will 1, PHB)', () => {
  it('the push distance reads the printed Wisdom modifier, not the attack ability', () => {
    // RULE (printed text): "you push the target a number of squares equal to
    // your Wisdom modifier" — while the attack is Intelligence vs Fortitude.
    // A wizard with Wis 16 pushes 3, not the Int 18 modifier of 4.
    // GIVEN a wizard at (5,5) blasting east; the orc at (7,5)
    const power = thunderwave();
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, className: 'wizard', powers: [power],
        abilities: { str: 10, con: 14, dex: 14, int: 18, wis: 16, cha: 10 }, weapon: null }),
      monster('orc', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ] }));
    r.start();
    // WHEN the blast origin is the 3x3 square east of the wizard (top-left (6,4))
    r.d20(18);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: power.id, origin: cell(6, 4) });
    // THEN the push is 3 squares — the Wisdom modifier
    const moved = ev(events, 'ForcedMoved');
    assert.equal(moved.move, 'push');
    assert.equal(moved.squares, 3, 'Wis 16 gives +3; Int 18 would give +4');
  });

  it('the push drives the target straight away from the caster', () => {
    // RULE (RC p.211): each square of a push must take the target farther from
    // "the source of the forced movement" — for a close blast that is the
    // creature using it, whose space is the blast's origin square (RC p.216:
    // "a close blast's origin square is a square in your space").
    // GIVEN the wizard at (5,5), the orc due east at (7,5)
    const power = thunderwave();
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, className: 'wizard', powers: [power],
        abilities: { str: 10, con: 14, dex: 14, int: 18, wis: 16, cha: 10 }, weapon: null }),
      monster('orc', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ] }));
    r.start();
    // WHEN the blast is thrown east (its top-left cell is (6,4))
    r.d20(18);
    r.do({ type: 'Attack', actorId: 'hero', powerId: power.id, origin: cell(6, 4) });
    // THEN the orc is driven straight east, staying on the caster's line
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: 10, y: 5 });
  });

  it('every creature in the blast is pushed, allies included when the card says so', () => {
    // RULE (printed text): "Target: Each creature in blast" — Thunderwave hits
    // allies too.
    // GIVEN an ally standing inside the blast
    const power = thunderwave();
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, className: 'wizard', powers: [power],
        abilities: { str: 10, con: 14, dex: 14, int: 18, wis: 16, cha: 10 }, weapon: null }),
      pc('ally', { pos: { x: 6, y: 4, elev: 0 }, initiativeBonus: 8 }),
      monster('orc', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ] }));
    r.start();
    // WHEN
    r.d20(18, 18);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: power.id, origin: cell(6, 4) });
    // THEN both are shoved
    const ids = evs(events, 'ForcedMoved').map(m => m.targetId).sort();
    assert.deepEqual(ids, ['ally', 'orc']);
  });
});

// ── Command (Cleric Encounter 3) ─────────────────────────────────────────
// "Hit: The target is dazed until the end of your next turn. In addition, you
//  can either slide the target a number of squares up to 3 + your Charisma
//  modifier or knock the target prone."

function command(): PowerDef {
  return compile(rowOf(COMMAND, '19fe4be597fa65de72c335adce3f35aa1aa95ad9a02d0dca0d04dee705c2934a'), {
    level: 3, abilities: { str: 12, con: 14, dex: 10, int: 10, wis: 18, cha: 16 },
    attackBonus: 7, damage: '0', defense: 'Will',
  });
}

describe('GAP69 — Command (Cleric Encounter 3, PHB): slide plus a condition', () => {
  it('the hit applies the daze and a slide of 3 + the printed Charisma modifier', () => {
    // RULE (printed text): dazed until the end of your next turn, and "either
    // slide the target a number of squares up to 3 + your Charisma modifier or
    // knock the target prone". Cha 16 gives +3, so up to 6 squares.
    // GIVEN a cleric at (3,5) and an enemy at (8,5), well inside range 10
    const power = command();
    const r = runner(encounter({ battlefield: arena(20, 20), combatants: [
      pc('hero', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 10, className: 'cleric', level: 3, powers: [power],
        abilities: { str: 12, con: 14, dex: 10, int: 10, wis: 18, cha: 16 }, weapon: null }),
      monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ] }));
    r.start();
    // WHEN the cleric hits
    r.d20(18);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: power.id, targetIds: ['orc'] });
    // THEN the daze lands
    assert.ok(has(r.at('orc'), 'dazed'), 'the printed daze landed');
    // AND when the slide branch is taken it is capped at 3 + Cha mod = 6
    const slides = evs(events, 'ForcedMoved').filter(m => m.move === 'slide');
    for (const s of slides) assert.ok(s.squares <= 6, `a slide of ${s.squares} exceeds 3 + Cha mod`);
  });

  it('the power offers the printed either/or rather than doing both', () => {
    // RULE (printed text): "you can EITHER slide the target... OR knock the
    // target prone" — never both.
    // GIVEN
    const power = command();
    const r = runner(encounter({ battlefield: arena(20, 20), combatants: [
      pc('hero', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 10, className: 'cleric', level: 3, powers: [power],
        abilities: { str: 12, con: 14, dex: 10, int: 10, wis: 18, cha: 16 }, weapon: null }),
      monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ] }));
    r.start();
    // WHEN
    r.d20(18);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: power.id, targetIds: ['orc'] });
    // THEN at most one of the two branches happened
    const slid = evs(events, 'ForcedMoved').some(m => m.targetId === 'orc' && m.move === 'slide');
    const prone = has(r.at('orc'), 'prone');
    assert.ok(!(slid && prone), 'the card is either/or, not both');
    // AND the compiled hit list carries at most one of the two riders
    const riders = r.at('hero').powers[0].def.hit.filter(e => e.kind === 'forcedMove' || e.kind === 'knockProne');
    assert.ok(riders.length <= 1, `both riders compiled unconditionally: ${JSON.stringify(riders)}`);
  });
});

// ── Mountain's Stature (Warden Encounter 7) ──────────────────────────────
// "Hit: 1[W] + Strength modifier damage, and you can either pull the target 1
//  square or knock it prone."
//
// pass69 GAP-7's second source-backed card: a DIFFERENT class, a different
// level, a different pair of branches and a different sentence frame (no "In
// addition,", the either/or riding straight off the damage clause), so the
// either/or shape is proven general rather than fitted to Command.

function mountainsStature(): PowerDef {
  return compile(rowOf(MOUNTAINS_STATURE, '7c5a367512b7e0a9591aec203513dedcb18aea3653786846e34f54747efe6605'), {
    level: 7, abilities: { str: 20, con: 16, dex: 12, int: 10, wis: 14, cha: 8 },
    attackBonus: 12, damage: '1d10+5', defense: 'AC', weaponDie: '1d10',
  });
}

/** Warden at (5,5) with Mountain's Stature; orc at (6,5). */
function statureField(): Runner {
  const power = mountainsStature();
  const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
    pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, className: 'warden', level: 7, powers: [power], weapon: longsword,
      abilities: { str: 20, con: 16, dex: 12, int: 10, wis: 14, cha: 8 } }),
    monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80, defenses: { ac: 14, fort: 14, ref: 14, will: 14 } }),
  ] }));
  r.start();
  return r;
}

describe("GAP69 — Mountain's Stature (Warden Encounter 7, PHB/Primal Power)", () => {
  it('compiles the printed either/or to one branch, not two riders', () => {
    // RULE (printed text): "you can either pull the target 1 square OR knock it
    // prone" — one of the two, never both.
    const def = mountainsStature();
    const riders = def.hit.filter(e => e.kind === 'forcedMove' || e.kind === 'knockProne');
    assert.equal(riders.length, 0, `the alternatives compiled as unconditional siblings: ${JSON.stringify(riders)}`);
    const chooser = def.hit.find(e => e.kind === 'choose');
    assert.ok(chooser && chooser.kind === 'choose', 'the sentence reached the choose shape');
    assert.equal(chooser.options?.length, 2, JSON.stringify(chooser));
    assert.equal(chooser.options?.[0].then[0].kind, 'forcedMove');
    assert.equal(chooser.options?.[1].then[0].kind, 'knockProne');
  });

  it('a hit takes the printed pull and leaves the prone alternative alone', () => {
    // RULE (printed text): "you can either pull the target 1 square OR knock it
    // prone" — one of the two, never both. The engine takes the FIRST printed
    // branch and says in the log which branch it did not take (the adjudication
    // recorded in ENGINE-SEMANTICS.md); before pass69 GAP-7 both landed with
    // nothing in the log. An already-adjacent target cannot be pulled closer,
    // so the pull is a legal no-op here — what matters is that the ALTERNATIVE
    // did not also happen.
    // GIVEN the orc adjacent at (6,5)
    const r = statureField();
    // WHEN the warden hits
    r.d20(18);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    assert.ok(evs(events, 'AttackResolved').some(a => a.outcome === 'hit' || a.outcome === 'crit'), 'the attack hit');
    // THEN the prone branch did not ride along with the pull
    assert.equal(has(r.at('orc'), 'prone'), false, 'the card is either/or, not both');
    assert.equal(evs(events, 'ForcedMoved').filter(m => m.targetId === 'orc' && m.move !== 'pull').length, 0);
    // AND the log names the branch that was not taken, so nothing is silent
    assert.ok(evs(events, 'Note').some(n => /knock it prone/i.test(n.text)), JSON.stringify(evs(events, 'Note')));
  });

  it('a miss applies neither branch', () => {
    // RULE (printed text): both alternatives ride the Hit line, so a miss
    // applies neither — the choose must not leak onto the miss path.
    // GIVEN
    const r = statureField();
    // WHEN the warden misses (a natural 1 against AC 14 with +12 still misses)
    r.d20(1);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    // THEN neither branch happened
    assert.equal(evs(events, 'ForcedMoved').filter(m => m.targetId === 'orc').length, 0);
    assert.equal(has(r.at('orc'), 'prone'), false);
  });
});

// ── pass69 GAP-7, second pass: the seat picks the branch ──────────────────
//
// The engine's first answer to GAP-7 was "take the first printed branch and
// say so in the log". The rule is that the OWNER chooses, so a seat that can
// be asked now gets a `chooseEffect` window carrying the printed branch
// labels. Every automatic path still takes the first branch, so simulated and
// single-seat play are byte-identical to before.

describe('GAP69 — Command: the owner chooses the printed branch (chooseEffect)', () => {
  /** Two seats: the cleric belongs to player:alice, a second hero to player:bob. */
  function seated(): Runner {
    const power = command();
    return runner(encounter({
      battlefield: arena(20, 20),
      options: { autoPlayerReactions: false },
      combatants: [
        pc('hero', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 10, className: 'cleric', level: 3, powers: [power],
          abilities: { str: 12, con: 14, dex: 10, int: 10, wis: 18, cha: 16 }, weapon: null, controller: 'player:alice' }),
        pc('other', { pos: { x: 3, y: 7, elev: 0 }, initiativeBonus: 1, controller: 'player:bob' }),
        monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
      ],
    }));
  }

  function fire(r: Runner): ReturnType<Runner['do']> {
    r.start();
    r.d20(18);
    return r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
  }

  it('the owner of the acting creature is offered the printed branches, and the other seat is not', () => {
    const r = seated();
    const events = fire(r);
    const opened = evs(events, 'DecisionOpened').map(e => e.decision).filter(d => d.kind === 'chooseEffect');
    assert.equal(opened.length, 1, `one window; saw ${JSON.stringify(evs(events, 'DecisionOpened').map(e => e.decision.kind))}`);
    const d = opened[0];
    assert.equal(d.kind, 'chooseEffect');
    if (d.kind !== 'chooseEffect') return;
    assert.equal(d.forId, 'hero', 'the cleric is the acting creature, so its seat picks');
    assert.equal(d.defaultChoice, 'first');
    assert.deepEqual(d.options.map(o => o.key), ['0', '1']);
    assert.match(d.options[0].label, /slide the target/i);
    assert.match(d.options[1].label, /knock the target prone/i);
    assert.match(d.reason, /Command/i);
    // The window is on the pending list the view hands the client.
    assert.ok(r.state.pendingDecisions.some(x => x.id === d.id));
    // Nothing has been applied yet — the branch waits for the answer.
    assert.equal(has(r.at('orc'), 'prone'), false);
    assert.equal(evs(events, 'ForcedMoved').length, 0);
  });

  it('the wrong seat is refused', () => {
    const r = seated();
    fire(r);
    const d = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect')!;
    const wrong = r.check({ type: 'ChooseEffect', actorId: 'other', decisionId: d.id, option: '0' });
    assert.equal(wrong.legal, false);
    assert.ok(wrong.reasons.some(x => /not yours/.test(x)), wrong.reasons.join('; '));
    const bogus = r.check({ type: 'ChooseEffect', actorId: 'hero', decisionId: d.id, option: '7' });
    assert.equal(bogus.legal, false);
    assert.ok(bogus.reasons.some(x => /printed choices/.test(x)), bogus.reasons.join('; '));
    assert.equal(r.check({ type: 'ChooseEffect', actorId: 'hero', decisionId: d.id, option: '1' }).legal, true);
  });

  it('the chosen branch is applied and the other is not — the prone branch', () => {
    const r = seated();
    fire(r);
    const d = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect')!;
    const events = r.do({ type: 'ChooseEffect', actorId: 'hero', decisionId: d.id, option: '1' });
    assert.equal(has(r.at('orc'), 'prone'), true, 'the branch the seat picked');
    assert.equal(evs(events, 'ForcedMoved').filter(m => m.targetId === 'orc').length, 0, 'and not the other one');
    const resolved = ev(events, 'DecisionResolved');
    assert.equal(resolved.kind, 'chooseEffect');
    assert.equal(resolved.choice, '1');
    assert.equal(r.state.pendingDecisions.length, 0);
  });

  it('the chosen branch is applied and the other is not — the slide branch', () => {
    const r = seated();
    fire(r);
    const d = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect')!;
    const chosen = r.do({ type: 'ChooseEffect', actorId: 'hero', decisionId: d.id, option: '0' });
    // 0.8.295: a delve seat now chooses the slide's square too — the branch opens that window; the engine's pick lands it.
    const where = r.state.pendingDecisions.find(x => x.kind === 'forcedMoveDestination');
    assert.ok(where, `the slide asks where; saw ${[...new Set(chosen.map(e => e.type))].join(',')}`);
    const events = r.do({ type: 'ResolveDecision', actorId: 'hero', decisionId: where!.id, choice: 'default' });
    assert.equal(evs(events, 'ForcedMoved').filter(m => m.targetId === 'orc' && m.move === 'slide').length, 1);
    assert.equal(has(r.at('orc'), 'prone'), false, 'the alternative did not ride along');
  });

  it('the seat\'s answer replays: the same commands and dice reproduce the branch', () => {
    const setup = {
      seed: 7, battlefield: arena(20, 20),
      options: { mode: 'delve' as const, exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill' as const, reactionWindowMs: 0, autoPlayerReactions: false },
      combatants: [
        pc('hero', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 10, className: 'cleric', level: 3, powers: [command()],
          abilities: { str: 12, con: 14, dex: 10, int: 10, wis: 18, cha: 16 }, weapon: null, controller: 'player:alice' }),
        monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
      ],
    };
    const r = runner(createEncounter(structuredClone(setup)));
    r.start();
    r.d20(18);
    r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    const d = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect')!;
    r.do({ type: 'ChooseEffect', actorId: 'hero', decisionId: d.id, option: '1' });
    assert.equal(has(r.at('orc'), 'prone'), true);
    const rep = replayEvents(setup, JSON.parse(JSON.stringify(r.log)), r.state.rngLog);
    assert.deepEqual(rep.rejected, []);
    assert.deepEqual(rep.state, r.state, 'the replayed state is the same state');
  });

  it('every automatic path still takes the first printed branch', () => {
    // (a) autoPlayerReactions — the delve's seats and every simulated run: no
    // window at all, the first branch, exactly as before this window existed.
    const auto = runner(encounter({
      battlefield: arena(20, 20),
      combatants: [
        pc('hero', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 10, className: 'cleric', level: 3, powers: [command()],
          abilities: { str: 12, con: 14, dex: 10, int: 10, wis: 18, cha: 16 }, weapon: null }),
        monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
      ],
    }));
    auto.start();
    auto.d20(18);
    const events = auto.do({ type: 'Attack', actorId: 'hero', powerId: auto.at('hero').powers[0].def.id, targetIds: ['orc'] });
    assert.equal(evs(events, 'DecisionOpened').filter(e => e.decision.kind === 'chooseEffect').length, 0, 'no window is opened');
    assert.equal(evs(events, 'ForcedMoved').filter(m => m.targetId === 'orc' && m.move === 'slide').length, 1, 'the first printed branch');
    assert.equal(has(auto.at('orc'), 'prone'), false);

    // (b) ResolveDecision / a timeout on a seated window: the same first branch.
    const seat = seated();
    fire(seat);
    const d = seat.state.pendingDecisions.find(x => x.kind === 'chooseEffect')!;
    const byDefault = seat.do({ type: 'ResolveDecision', actorId: 'hero', decisionId: d.id, choice: 'default' });
    assert.equal(ev(byDefault, 'DecisionResolved').choice, 'first');
    // 0.8.295: the first branch's slide asks the seat where (a delve seat chooses its forced-move square); defaulted, the engine picks.
    const where = seat.state.pendingDecisions.find(x => x.kind === 'forcedMoveDestination');
    assert.ok(where, `the slide asks where; saw ${[...new Set(byDefault.map(e => e.type))].join(',')}`);
    const landed = seat.do({ type: 'ResolveDecision', actorId: 'hero', decisionId: where!.id, choice: 'default' });
    assert.equal(evs(landed, 'ForcedMoved').filter(m => m.targetId === 'orc' && m.move === 'slide').length, 1);
    assert.equal(has(seat.at('orc'), 'prone'), false);
  });
});

// ── pass69 S1: GAP-6 with a caster bigger than one square ────────────────
//
// RC p.216: a close power's origin square is "a square in your space". A
// Medium caster has one; a Large or Huge one has four or nine, and the engine
// has to say WHICH, because the push is measured from it (RC p.211). The
// adjudication recorded in ENGINE-SEMANTICS.md is: the square of the caster's
// space NEAREST the target, ties broken lowest y then lowest x, so a replay is
// deterministic. These probes fire the same retained Thunderwave card from a
// 2x2 and a 3x3 caster and check the direction that falls out of that choice.

describe('GAP69 — a close blast from a Large or Huge caster (RC p.211 + RC p.216)', () => {
  function bigCaster(size: 'large' | 'huge', casterAt: { x: number; y: number }, orcAt: { x: number; y: number }): Runner {
    const power = thunderwave();
    const r = runner(encounter({ battlefield: arena(22, 22), combatants: [
      pc('hero', { pos: { ...casterAt, elev: 0 }, initiativeBonus: 10, className: 'wizard', powers: [power], size,
        abilities: { str: 10, con: 14, dex: 14, int: 18, wis: 16, cha: 10 }, weapon: null }),
      monster('orc', { pos: { ...orcAt, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ] }));
    r.start();
    return r;
  }

  it('a Large caster pushes from the square of its space NEAREST the target', () => {
    // GIVEN a 2x2 wizard whose space is (5,5)-(6,6) and an orc on its south-east
    // diagonal at (7,7). Of the four squares of that space, (6,6) is 1 away and
    // the other three are 2 away, so (6,6) is the origin without a tie-break.
    const r = bigCaster('large', { x: 5, y: 5 }, { x: 7, y: 7 });
    assert.equal(r.at('hero').sizeCells, 2, 'a Large creature occupies 2x2 (RC p.199)');
    // WHEN the blast is thrown with its top-left anchor at (7,6)
    r.d20(18);
    r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, origin: cell(7, 6) });
    // THEN the push runs straight away from (6,6) through (7,7) — the SE
    // diagonal — for the printed 3 squares: (8,8), (9,9), (10,10).
    // The template's anchor (7,6) would have pushed due SOUTH to (7,10), and a
    // Medium reading of the caster's square (5,5) would also differ, so this
    // pins the footprint cell and not just "away from the wizard".
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: 10, y: 10 });
  });

  it('a tie between two squares of the space is broken by the lowest y, then the lowest x', () => {
    // GIVEN the same 2x2 wizard at (5,5)-(6,6) and the orc due east at (8,5).
    // (6,5) and (6,6) are BOTH 2 squares away (Chebyshev), so the tie-break
    // decides: lowest y wins, so the origin is (6,5).
    const r = bigCaster('large', { x: 5, y: 5 }, { x: 8, y: 5 });
    // WHEN the blast is thrown with its top-left anchor at (7,4)
    r.d20(18);
    r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, origin: cell(7, 4) });
    // THEN the push runs due east from (6,5): (9,5), (10,5), (11,5). From (6,6)
    // it would have drifted north off the line, and from the anchor (7,4) it
    // would have gone south-east — so the row is what pins the tie-break.
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: 11, y: 5 });
  });

  it('a Huge caster reads its 3x3 space the same way', () => {
    // GIVEN a 3x3 wizard whose space is (5,5)-(7,7) and an orc at (9,9): (7,7)
    // is 2 away and every other square of the space is 3 or more.
    const r = bigCaster('huge', { x: 5, y: 5 }, { x: 9, y: 9 });
    assert.equal(r.at('hero').sizeCells, 3);
    // WHEN
    r.d20(18);
    r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, origin: cell(8, 8) });
    // THEN the push runs away from (7,7) on the SE diagonal: (10,10), (11,11), (12,12)
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: 12, y: 12 });
  });
});

// ── pass69 residual 4: a printed either/or HOLDS the riders printed after it ──
//
// S2 shipped without a suspension. The window opened, the effect RETURNED, and
// the rest of the rider list ran while the seat's answer was outstanding, on the
// grounds that all 20 non-homebrew power rows in the retained 2026-09-08 snapshot
// that compile to an options choose put it LAST — Command, Mountain's Stature,
// Sacred Flame, Deadly Sweep, Summons to Doom, Piquing Dare, Create Opportunity,
// Revelatory Strike (x3 augments), Inspire Resilience, Hymn of Resurgence,
// Insightful Command, Mocking Footwork, Assault Footwork, Argent Flood,
// Unequaled Command, Dramatic Finish, Form of the Chimera, Medicines of Many
// Forms — so a card that broke the invariant was REPORTED rather than held.
//
// It is held now, and by TWO different mechanisms depending on where the either/or
// is printed. Both matter, and neither covers the other:
//
//   The INDEX path, which is what a real Hit or Effect line uses. `power.hit` and
//   `power.effect` are not walked by `applyEffects` at all; `engine/attack.ts`
//   walks them with a cursor it keeps on the attack frame (`frame.hitRiders.index`,
//   `frame.effectIndex`). The `choose` effect now returns an `EffectPause`, so the
//   loop calls `pauseAttack` and returns with the cursor already advanced past it.
//   The trailing riders are held by that cursor, and the resumed frame runs them.
//   `pending.rest` stays EMPTY on this path — the test below pins that, so nobody
//   reads the parking as the thing protecting the corpus.
//
//   The PARKING path, for an either/or nested in a list `applyEffects` does walk:
//   a zone or aura body, a trigger's `then`, another branch's `then`. There is no
//   frame cursor there, so `applyEffects` parks `list.slice(i+1)` on the decision
//   and `applyPendingEffect` runs it when the answer arrives. That path is pinned
//   in `choose-decider.test.ts`.
//
// These probes keep the compile side honest: the two retained cards are checked
// directly, a card that prints a rider AFTER the either/or compiles it as its own
// rider with nothing reported, and the engine runs that card end to end.

describe('GAP69 — the printed either/or is the last rider of its list (pass69 S2)', () => {
  const lastOf = (list: readonly PowerDef['hit'][number][]): number =>
    list.findIndex(e => e.kind === 'choose' && (e as Extract<PowerDef['hit'][number], { kind: 'choose' }>).options?.length);

  it('the two retained cards put the choose last, and report nothing about it', () => {
    for (const def of [command(), mountainsStature()]) {
      const i = lastOf(def.hit);
      assert.ok(i >= 0, `${def.name} compiles an options choose`);
      assert.equal(i, def.hit.length - 1, `${def.name}: the choose is the last hit rider (${JSON.stringify(def.hit.map(e => e.kind))})`);
    }
  });

  it('a card whose either/or is followed by another rider compiles it, held, with nothing reported', () => {
    // CORRECTED for pass69 residual 4. This used to pin the S2 guard note ("the seat's choice does not yet hold
    // them back"): the window returned without pausing, so a trailing rider ran while the seat was still being
    // asked, and the compiler REPORTED the breach rather than silently losing it. The window now suspends the
    // rider list the way a move window does, so the trailing rider is HELD by the engine and there is no breach
    // left to report. A synthetic Hit line in the printed shape, with a sentence AFTER the either/or.
    const compiled = compilePcPower({
      id: 'synthetic-trailing', name: 'Trailing Rider', level: 1,
      usage: 'encounter', actionType: 'Standard Action', attackType: 'Melee weapon', rangeLine: 'Melee weapon',
      keywords: ['weapon'], className: 'Fighter', target: 'One creature',
      attackLine: 'Strength vs. AC',
      hitLine: '1[W] + Strength modifier damage, and you can either pull the target 1 square or knock it prone. The target is dazed until the end of your next turn.',
      missLine: null, effectLine: null, triggerLine: null,
      computedAttackBonus: 8, computedDamageExpression: '1d8+4', targetDefense: 'AC',
    } as never, { level: 1, abilities: { str: 18, con: 14, dex: 12, int: 10, wis: 12, cha: 8 } as never, weaponDieExpr: '1d8' });
    const i = lastOf(compiled.def.hit);
    assert.ok(i >= 0, 'the either/or still compiles to a choose');
    assert.ok(i < compiled.def.hit.length - 1, 'and something follows it, which is the case under test');
    assert.equal(
      compiled.def.hit[i + 1]?.kind, 'condition',
      `the trailing sentence compiles as a rider of its own; got ${JSON.stringify(compiled.def.hit.map(e => e.kind))}`,
    );
    assert.equal(
      compiled.notAutomated.some(n => /either\/or is followed by/.test(n)), false,
      `nothing is reported now that the window holds the remainder; got ${JSON.stringify(compiled.notAutomated)}`,
    );
    // The holding itself is engine behaviour — pinned by the probe below on this very card, and by
    // `choose-decider.test.ts` for the nested-list path.
  });

  it('the compiled card runs end to end: the trailing rider waits for the answer, then runs once (review follow-up 4)', () => {
    // The same printed Hit line, compiled and then FIRED, so the probe covers the path a real card takes:
    // `compilePcPower` → `power.hit` → the cursor loop in `engine/attack.ts`, not `applyEffects`. The riders
    // after the either/or are held by that cursor and by the pause the `choose` now returns — NOT by the
    // decision's `pending.rest`, which this probe asserts stays empty so the two paths are not confused.
    const compiled = compilePcPower({
      id: 'synthetic-trailing', name: 'Trailing Rider', level: 1,
      usage: 'encounter', actionType: 'Standard Action', attackType: 'Melee weapon', rangeLine: 'Melee weapon',
      keywords: ['weapon'], className: 'Fighter', target: 'One creature',
      attackLine: 'Strength vs. AC',
      hitLine: '1[W] + Strength modifier damage, and you can either pull the target 1 square or knock it prone. The target is dazed until the end of your next turn.',
      missLine: null, effectLine: null, triggerLine: null,
      computedAttackBonus: 60, computedDamageExpression: '1d8+4', targetDefense: 'AC',
    } as never, { level: 1, abilities: { str: 18, con: 14, dex: 12, int: 10, wis: 12, cha: 8 } as never, weaponDieExpr: '1d8' });
    const r = runner(encounter({
      options: { mode: 'table', exploration: false, autoRolls: { initiative: false }, autoPlayerReactions: false },
      battlefield: arena(14, 10),
      combatants: [
        pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 40, controller: 'player:a', powers: [compiled.def], weapon: longsword }),
        monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 200, hp: 200 }),
      ],
    }));
    r.start();
    r.d20(19).die(8, 4);
    const dazed = () => r.at('orc').conditions.filter(c => c.kind === 'dazed').length;

    r.do({ type: 'Attack', actorId: 'hero', powerId: compiled.def.id, targetIds: ['orc'] });
    const d = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect');
    assert.ok(d, 'the seat is asked which printed branch it takes');
    assert.ok(r.state.suspended, 'and the attack is suspended while it is asked');
    assert.equal(((d as { pending?: { rest?: unknown[] } }).pending?.rest ?? []).length, 0,
      'a Hit line is held by the frame cursor, NOT by parking the remainder on the decision');
    assert.equal(dazed(), 0, 'the rider printed AFTER the either/or has not run');
    assert.equal(r.check({ type: 'EndTurn', actorId: 'hero' }).legal, false, 'and the table waits on the answer');

    r.do({ type: 'ChooseEffect', actorId: 'hero', decisionId: d!.id, option: '1' });
    assert.equal(r.at('orc').conditions.some(c => c.kind === 'prone'), true, 'the branch the seat picked ran');
    assert.equal(dazed(), 1, 'and the trailing rider ran once, after it');
    assert.equal(r.state.suspended, null, 'the card is finished');
    assert.equal(r.check({ type: 'EndTurn', actorId: 'hero' }).legal, true, 'the turn can be ended');
  });
});
