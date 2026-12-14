/**
 * 0.8.306 — a user's monk, two reports.
 *
 *  B. Salamander Charge (tracker Oc4JTw6rASaiO4p2uNQq, L15, room 1 round 2):
 *     "While using the attack, it first asks for a target within melee range with a +0 to the attack, then it
 *     lets you pick a square to move to, and then the attack ends without dealing damage."
 *     Record: seq 178 `PowerUsed targetIds [orc]`, seq 179 `ZoneCreated cells ["15,22"]` (ONE square, the one
 *     the monk was standing in, before a step was taken), seq 190-195 the move, then three `NotAutomated`
 *     lines and no attack at all — no `AttackDeclared`, no `RollMade`, no `DamageApplied`.
 *
 *     Printed (Heroes of the Elemental Chaos, Monk Attack 5; Standard action, Melee touch, Daily, Elemental /
 *     Fire / Implement / Psionic / Zone):
 *       Effect: "You move up to your speed. The squares you leave become a zone that lasts until the end of
 *               your next turn. Any creature that enters the zone or starts its turn there takes fire damage
 *               equal to your Dexterity modifier. A creature can take this damage only once per turn.
 *               At the end of the move, make the following attack."
 *       Attack: "Dexterity vs. Reflex"   Target: "One creature"
 *       Hit: "4d6 fire damage."          Miss: "Half damage."
 *
 *     Three defects, each fixed generally:
 *       1. The card's only attack is printed as an indented stage, and `promoteLoneStage` decided WHO makes it
 *          from a list of the spellings "you make" takes. "At the end of the move, make the following attack"
 *          was in none of them, so the stage was reported as the zone's and never compiled.
 *       2. "The squares you leave become a zone" compiled to an ordinary `zone` effect placed around the actor
 *          where the move STARTS — hence the single cell in the record. It is now the move's own trail.
 *       3. The sheet resolves an attack bonus from the card's `Attack` field only, so a card that prints its
 *          attack under the indented key had none and the compiled attack was left at +0 — the reporter's
 *          "+0 to the attack".
 *
 *  Beside it: a retaliation sentence the trigger reader cannot take ("any enemy that hits you takes fire damage
 *  equal to 5 + your Wisdom modifier" — Steps of Grasping Fire, the same monk's movement technique, and 16 more
 *  cards) bound the "you" as the damage's SUBJECT and burned the card's own user on every use.
 *
 * Contract: ENGINE-SEMANTICS.md (S8a attack.secondaryProse; S6 zones; S5 move.shiftBeforeAfter).
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.306-salamander-charge.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, encounter, ev, evs, mba, monster, pathTo, pc, runner, type Runner,
} from './harness.js';
import type { Decision, Effect, PowerDef } from '../../src/combat/index.js';
import { compilePcPower, stageLinesFrom, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { parseEffectText } from '../../src/combat/effectText.js';

const MONK = { str: 12, con: 14, dex: 22, int: 10, wis: 18, cha: 10 };

/** The printed card exactly as the compendium carries it (`/api/builder/power-details`, ID_FMP_POWER_16159). */
const SALAMANDER_FIELDS: Record<string, string> = {
  'Effect': 'You move up to your speed. The squares you leave become a zone that lasts until the end of your next turn. Any creature that enters the zone or starts its turn there takes fire damage equal to your Dexterity modifier. A creature can take this damage only once per turn.\r\tAt the end of the move, make the following attack.',
  ' Attack': 'Dexterity vs. Reflex',
  ' Target': 'One creature',
  ' Hit': '4d6 fire damage.',
  ' Miss': 'Half damage.',
};

/** The input the sheet builds (`usePowerUsage.buildVttPower` → `heroSetup`) for a printed card. */
function input(over: Partial<PcPowerInput> & { name: string; fields: Record<string, string> }): PcPowerInput {
  const { fields, ...rest } = over;
  const pick = (...ns: string[]): string | null => {
    for (const n of ns) { const v = fields[n]; if (typeof v === 'string' && v.trim()) return v; }
    return null;
  };
  const attackLine = pick('Attack', 'Primary Attack');
  return {
    id: 'pw-probe', usage: 'Daily', usageRaw: 'Daily', actionType: 'Standard Action',
    attackType: 'Melee', rangeLine: 'Melee touch', keywords: [], className: 'Monk', level: 5,
    target: pick('Target', 'Targets', 'Primary Target'),
    attackLine, hitLine: pick('Hit'), missLine: pick('Miss'), effectLine: pick('Effect'),
    triggerLine: null, specialLine: null, requirementLine: null, sustainLine: null,
    computedAttackBonus: attackLine ? 0 : null, computedDamageExpression: null,
    targetDefense: null, type: 'Attack',
    ...stageLinesFrom(fields),
    ...rest,
  } as PcPowerInput;
}

function compile(over: Partial<PcPowerInput> & { name: string; fields: Record<string, string> }) {
  return compilePcPower(input(over), { level: 15, abilities: MONK, className: 'monk' });
}

const salamander = (computedAttackBonus: number | null = 16): PowerDef => compile({
  name: 'Salamander Charge', fields: SALAMANDER_FIELDS,
  keywords: ['Elemental', 'Fire', 'Implement', 'Psionic', 'Zone'],
  computedAttackBonus,
}).def;

// ── B1. the card's only attack is the actor's to make ────────────────────

describe('0.8.306 B1 — a lone stage is the user\'s attack unless the Effect line hands it to somebody else', () => {
  it('Salamander Charge compiles to its printed attack instead of a targetless utility', () => {
    const { def } = compile({
      name: 'Salamander Charge', fields: SALAMANDER_FIELDS,
      keywords: ['Elemental', 'Fire', 'Implement', 'Psionic', 'Zone'], computedAttackBonus: 16,
    });
    // RECORD: the card compiled `kind: 'utility'` with a `secondary` nobody ran, and a note calling the stage
    // the zone's. PRINTED: "At the end of the move, make the following attack." — the monk makes it.
    assert.equal(def.kind, 'attack');
    assert.equal(def.attack?.vs, 'ref');
    assert.equal(def.attack?.implement, true);
    assert.equal(def.targets.text, 'One creature');
    assert.deepEqual(def.hit, [{ kind: 'damage', damage: { dice: '4d6', type: ['fire'], halfOnMiss: true } }]);
    assert.equal(def.secondary, undefined, 'the stage is the card\'s own attack now, not a stage nobody runs');
    assert.deepEqual(def.notAutomated ?? [], []);
  });

  it('the sheet resolves the stage\'s own attack bonus, so the attack is not made at +0', () => {
    // REPORT: "it first asks for a target within melee range with a +0 to the attack".
    // RECORD: every other card on the sheet was +16; Salamander Charge's stage was +0.
    assert.equal(salamander(16).attack?.bonus, 16);
    // The compiler still invents nothing: with no number from the sheet the attack stays at 0, which is what
    // the record shows and what the sheet half of this fix removes.
    assert.equal(salamander(null).attack?.bonus, 0);
  });

  it('the walk happens BEFORE the attack, because the card times it there', () => {
    // PRINTED: "You move up to your speed. … At the end of the move, make the following attack."
    const def = salamander();
    const before = (def.before ?? []) as Effect[];
    assert.equal(before.length, 1, JSON.stringify(def.before));
    assert.equal(before[0].kind, 'move');
    assert.deepEqual(def.effect, [], 'the move is not ALSO left in the ordinary effect list');
  });

  it('a stage the Effect line hands to a conjuration, a zone or another creature is still reported, never run', () => {
    // Ball Lightning (Wizard): "…and the ball makes the following attack, which is a close burst 1."
    const ball = compile({
      name: 'Ball Lightning', keywords: ['Arcane', 'Implement', 'Lightning'],
      fields: {
        'Effect': 'You conjure a Medium ball of lightning that occupies 1 square within range, and the ball makes the following attack.',
        ' Attack': 'Intelligence vs. Reflex', ' Target': 'One creature', ' Hit': '1d6 lightning damage.',
      },
    }).def;
    assert.notEqual(ball.kind, 'attack');
    assert.ok((ball.notAutomated ?? []).some(n => /is made by the zone or the creature/.test(n)), JSON.stringify(ball.notAutomated));

    // Clockwork Soldiers: "…any enemy that starts its turn within the zone is subject to an attack."
    const clockwork = compile({
      name: 'Clockwork Soldiers', keywords: ['Zone'],
      fields: {
        'Effect': 'The burst creates a zone of miniature clockwork soldiers. The zone is difficult terrain, and any enemy that starts its turn within the zone is subject to an attack.',
        ' Attack': 'Intelligence vs. AC', ' Hit': '1d10 damage.',
      },
    }).def;
    assert.notEqual(clockwork.kind, 'attack');
    assert.ok((clockwork.notAutomated ?? []).some(n => /is made by the zone or the creature/.test(n)));

    // Elemental Justice: the stage is a LATER standard action, not part of using the card.
    const elemental = compile({
      name: 'Elemental Justice', keywords: ['Conjuration', 'Implement', 'Primal'],
      fields: {
        'Effect': 'You conjure an elemental that lasts until the end of your next turn. As a standard action, you can make a melee 1 attack from the elemental\'s square.',
        ' Attack': 'Wisdom vs. Will', ' Target': 'One creature', ' Hit': '2d8 damage.',
      },
    }).def;
    assert.notEqual(elemental.kind, 'attack');
    assert.ok((elemental.notAutomated ?? []).some(n => /as a standard action/i.test(n)), JSON.stringify(elemental.notAutomated));
  });

  it('what stood BEFORE the hand-off in its own sentence survives, and what stood after it is reported', () => {
    // Knightly Intercession (Paladin): "You pull the target to a square adjacent to you and then make the
    // following attack against it." — dropping the whole sentence would lose the pull.
    const pull = compile({
      name: 'Knightly Intercession', keywords: ['Divine', 'Weapon'],
      attackType: 'Close', rangeLine: 'Close burst 10', actionType: 'Immediate Interrupt',
      fields: {
        'Effect': 'The triggering attack hits you instead of the ally. You pull the target to a square adjacent to you and then make the following attack against it.',
        'Trigger': 'An enemy within 10 squares of you hits your ally with a melee or a ranged attack',
        ' Attack': 'Strength vs. AC', ' Hit': '2[W] damage.',
      },
      target: 'The triggering enemy',
    }).def;
    assert.ok((pull.effect ?? []).some(e => e.kind === 'forcedMove' && e.move === 'pull'), JSON.stringify(pull.effect));

    // Blazing Offensive (Battlemind): the shift survives, and "against one, two, or three creatures" — which
    // the engine does not do — is reported rather than quietly dropped.
    const blazing = compile({
      name: 'Blazing Offensive', keywords: ['Psionic', 'Weapon'],
      fields: {
        'Effect': 'You shift three times your speed and make the following attack against one, two, or three creatures during this movement.',
        ' Attack': 'Constitution vs. Reflex', ' Target': 'One creature', ' Hit': '2[W] damage.',
      },
    }).def;
    // "three times your speed" is beyond the move grammar, so the head is REPORTED — it is no longer swallowed
    // whole with the hand-off, which is what left the card with neither its attack nor its shift.
    assert.ok((blazing.notAutomated ?? []).some(n => /You shift three times your speed/.test(n)), JSON.stringify(blazing.notAutomated));
    assert.ok((blazing.notAutomated ?? []).some(n => /one, two, or three creatures/.test(n)), JSON.stringify(blazing.notAutomated));
  });
});

// ── B2. the zone the move lays behind it ─────────────────────────────────

describe('0.8.306 B2 — "the squares you leave become a zone" is the move\'s trail', () => {
  it('the zone hangs on the move, not beside it', () => {
    const move = ((salamander().before ?? []) as Effect[])[0] as Extract<Effect, { kind: 'move' }>;
    assert.ok(move.trail, 'the move carries the trail');
    assert.equal(move.trail?.duration, 'eont');
    assert.deepEqual(move.trail?.effects.onEnter, [{ kind: 'damage', damage: { ability: 'dex', type: ['fire'], auto: true } }]);
    assert.deepEqual(move.trail?.effects.onStartTurn, [{ kind: 'damage', damage: { ability: 'dex', type: ['fire'], auto: true } }]);
    // RECORD seq 179: a `zone` effect placed around the actor before the move — one cell, the one it stood in.
    assert.equal((salamander().effect ?? []).some(e => e.kind === 'zone'), false);
  });

  it('the same shape is read on the other cards that print it', () => {
    // Fire Walk (Firestarter): "Each square you leave during that movement becomes a zone that lasts until the
    // start of your next turn. Any creature that enters the zone takes 5 fire damage."
    const fireWalk = compile({
      name: 'Fire Walk', keywords: ['Fire', 'Psionic', 'Zone'], attackType: 'Personal', rangeLine: 'Personal',
      fields: { 'Effect': 'You move your speed + 4. Each square you leave during that movement becomes a zone that lasts until the start of your next turn. Any creature that enters the zone takes 5 fire damage.' },
    }).def;
    const fwMove = (fireWalk.effect ?? []).find(e => e.kind === 'move') as Extract<Effect, { kind: 'move' }> | undefined;
    assert.ok(fwMove?.trail, JSON.stringify(fireWalk.effect));
    assert.equal(fwMove?.trail?.duration, 'sont');
    assert.deepEqual(fireWalk.notAutomated ?? [], []);

    // Steps of Grasping Fire (the same monk's movement technique): "each square you leave is filled with fire
    // until the end of your next turn" — no Zone keyword and no word "zone".
    const steps = compile({
      name: 'Steps of Grasping Fire', keywords: ['Fire', 'Full Discipline', 'Psionic'],
      attackType: 'Personal', rangeLine: 'Personal',
      fields: { 'Effect': 'You move your speed. During this movement, any enemy that hits you takes fire damage equal to 5 + your Wisdom modifier, and each square you leave is filled with fire until the end of your next turn. Any creature that enters a fire square or starts its turn there takes fire damage equal to 5 + your Wisdom modifier.' },
    }).def;
    const stMove = (steps.effect ?? []).find(e => e.kind === 'move') as Extract<Effect, { kind: 'move' }> | undefined;
    assert.ok(stMove?.trail, JSON.stringify(steps.effect));
    assert.equal(stMove?.trail?.duration, 'eont');
  });
});

// ── B3. the use, end to end ──────────────────────────────────────────────

/** The monk at (2,5) with speed 6; an orc six squares east at (8,5), a second one north at (2,2). */
function field(over: { autoPlayerReactions?: boolean } = {}): Runner {
  const r = runner(encounter({
    battlefield: arena(14, 14),
    options: { autoPlayerReactions: over.autoPlayerReactions ?? true },
    combatants: [
      pc('monk', {
        pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, speed: 6, level: 15,
        className: 'monk', role: 'striker', abilities: MONK, maxHp: 100,
        powers: [mba(12, '1d8+3'), salamander()],
      }),
      monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200, level: 15, defenses: { ac: 29, fort: 27, ref: 25, will: 25 } }),
      monster('gob', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: -5, maxHp: 200, level: 15, speed: 6, defenses: { ac: 29, fort: 27, ref: 25, will: 25 } }),
    ],
  }));
  r.start();
  return r;
}

describe('0.8.306 B3 — the use walks, lays its fire and then attacks', () => {
  it('the monk moves, the squares it left burn, and the attack is rolled and dealt', () => {
    const r = field();
    r.d20(18);
    const events = r.do({ type: 'UsePower', actorId: 'monk', powerId: 'pw-probe', targetIds: ['orc'] });
    // THEN it walked first
    const moved = ev(events, 'Moved');
    assert.equal(moved.combatantId, 'monk');
    // AND the zone covers the squares LEFT, never the one it ended in (RECORD: one cell, the starting square)
    const zone = ev(events, 'ZoneCreated');
    assert.equal(zone.label, 'Salamander Charge');
    assert.ok(zone.cells.length > 1, `the trail is the whole walk, not one square: ${JSON.stringify(zone.cells)}`);
    assert.ok(zone.cells.includes('2,5'), 'the square it started in was left');
    assert.ok(!zone.cells.includes(`${moved.to.x},${moved.to.y}`), 'the square it ends in is not left');
    // AND the attack actually happens (RECORD: no AttackDeclared at all)
    const declared = ev(events, 'AttackDeclared');
    assert.equal(declared.powerName, 'Salamander Charge');
    assert.equal(declared.vs, 'ref');
    const resolved = ev(events, 'AttackResolved');
    assert.equal(resolved.outcome, 'hit');
    assert.ok(evs(events, 'DamageApplied').some(d => d.targetId === 'orc' && d.amount > 0), 'the target takes the 4d6 fire');
  });

  it('a creature that walks into the fire takes the monk\'s Dexterity modifier in fire damage', () => {
    const r = field();
    r.d20(18);
    const used = r.do({ type: 'UsePower', actorId: 'monk', powerId: 'pw-probe', targetIds: ['orc'] });
    const zone = ev(used, 'ZoneCreated');
    const burning = zone.cells[1] ?? zone.cells[0];
    const [bx, by] = burning.split(',').map(Number);
    r.untilTurn('gob');
    // WHEN the goblin walks through a burning square
    const before = r.at('gob').hp;
    r.do({ type: 'Move', actorId: 'gob', path: pathTo(r.at('gob').pos, cell(bx, by)) });
    // THEN it is burned once (Dex 22 → +6)
    assert.equal(before - r.at('gob').hp, 6, 'the trail deals the monk\'s Dexterity modifier in fire damage');
  });

  it('a seat aims the walk itself and the fire follows the squares it chose', () => {
    const r = field({ autoPlayerReactions: false });
    r.d20(18);
    const opened = r.do({ type: 'UsePower', actorId: 'monk', powerId: 'pw-probe', targetIds: ['orc'] });
    const d = evs(opened, 'DecisionOpened').map(e => e.decision)
      .find(x => x.kind === 'moveDestination') as Extract<Decision, { kind: 'moveDestination' }> | undefined;
    assert.ok(d, 'the seat is asked where to walk');
    const pick = cell(7, 5);
    assert.ok(d!.candidates.some(c => c.x === pick.x && c.y === pick.y), JSON.stringify(d!.candidates));
    const answered = r.do({ type: 'ChooseMoveDestination', actorId: 'monk', decisionId: d!.id, cell: pick });
    const zone = ev(answered, 'ZoneCreated');
    assert.ok(zone.cells.includes('2,5'), `left its own square: ${JSON.stringify(zone.cells)}`);
    assert.ok(!zone.cells.includes('7,5'), 'the chosen square is not one it left');
    assert.equal(ev(answered, 'AttackDeclared').powerName, 'Salamander Charge');
  });
});

// ── Beside it: the retaliation that burned its own user ──────────────────

describe('0.8.306 — "any enemy that hits you takes N damage" is reported, not dealt to the user', () => {
  it('the sentence no longer compiles to damage on the card\'s own user', () => {
    // Steps of Grasping Fire, Flameheart Rage, Vezzuvu's Armor, Cloak of Freezing Wind, Part the Seas and 12
    // more: the clause grammar bound the "you" as the damage's subject, so using the card burned the user.
    for (const sentence of [
      'Any enemy that hits you takes 5 fire damage.',
      'Each creature that hits you with a melee attack takes 1d8 cold damage.',
      'During this movement, any enemy that hits you takes fire damage equal to 5 + your Wisdom modifier.',
    ]) {
      const r = parseEffectText(sentence, { who: 'effect', sourceLabel: 'probe', abilities: MONK });
      assert.deepEqual(r.effects, [], `${sentence} → ${JSON.stringify(r.effects)}`);
      assert.equal(r.notAutomated.length, 1, `${sentence} is reported whole`);
    }
  });

  it('a clocked "whenever an enemy hits you" still compiles to its granted trigger', () => {
    const r = parseEffectText('Until the end of the encounter, whenever an enemy hits you with a melee attack, it takes 5 fire damage.', {
      who: 'effect', sourceLabel: 'probe', abilities: MONK,
    });
    assert.ok(r.effects.length > 0, `the trigger reader still owns this shape: ${JSON.stringify(r.notAutomated)}`);
  });
});
