/**
 * 0.8.330 — lane pn-review-fixes-2: the runtime defects the read-only engine review of the merged 0.8.330 wave found.
 *
 *  1. A seat's answer to the miss's half-damage window keeps the triggering damage (its amount and its types).
 *  2. Two answers to one failed roll (a save, an attack roll) settle in a fixed order, and an answer that changed nothing
 *     is handed back.
 *  3. Triggered cards seated as `variantGroup` twins are one power; one owner's candidates re-check what they can pay.
 *  4. Automatic owners (and seats) are not offered a roll adder that cannot change the roll.
 *  5. No locale-dependent tie-break remains in the engine or the brain.
 *  6. A monster's printed Requirement wins over a grab its rider text implied.
 *  7. Smaller: aura receipts per turn, exploration's per-round/turn records, TakeOA augment refund.
 *
 * Every play test is replay-checked.
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.330-review-fixes-2.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { arena, encounter, ev, evs, has, mba, monster, monsterAttack, pc, runner, type PowerDef } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { compileMonster } from '../../src/combat/compileMonster.js';
import { byCodePoint } from '../../src/combat/compare.js';
import { parseCompendiumMonster } from '../../../client/src/utils/compendiumMonster.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import type { AbilityKey, EncounterSetup, MonsterSetup, PcSetup } from '../../src/combat/types.js';

const ABIL: Record<AbilityKey, number> = { str: 12, con: 14, dex: 14, int: 16, wis: 18, cha: 12 };

function card(over: Partial<PcPowerInput> & { name: string }, level = 10): { def: PowerDef; notes: string[] } {
  const input = {
    id: over.id ?? over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: over.name,
    usage: over.usage ?? 'Encounter', usageRaw: over.usage ?? 'Encounter', actionType: over.actionType ?? 'Immediate Interrupt',
    attackType: over.attackType ?? 'Personal', rangeLine: over.rangeLine ?? over.attackType ?? 'Personal', keywords: over.keywords ?? [],
    className: over.className ?? null, level: over.level ?? level, target: over.target ?? null,
    attackLine: over.attackLine ?? null, hitLine: over.hitLine ?? null, missLine: over.missLine ?? null,
    effectLine: over.effectLine ?? null, triggerLine: over.triggerLine ?? null, specialLine: over.specialLine ?? null,
    requirementLine: null, sustainLine: null, computedAttackBonus: over.attackLine ? 8 : null, computedDamageExpression: null,
    targetDefense: over.targetDefense ?? null, type: over.type ?? 'Utility',
  } as PcPowerInput;
  const c = compilePcPower(input, { level, abilities: ABIL, weaponDieExpr: '1d8' } as never);
  return { def: c.def, notes: c.notAutomated };
}

interface Fight { r: ReturnType<typeof runner>; setup: EncounterSetup }
function replayed(f: Fight): void {
  const rep = replayEvents(f.setup, f.r.log, f.r.state.rngLog);
  assert.deepEqual(rep.rejected, []);
  assert.deepEqual(rep.state, f.r.state);
  assert.equal(rep.rolls.used, rep.rolls.recorded);
}
const expended = (f: Fight, who: string, name: string): boolean => !!f.r.at(who).powers.find(p => p.def.name === name)?.expended;

// ── 1. the miss's half damage: the seat's answer keeps the damage it answers ───────────────────────────────────────
const ELEMENTAL_RESILIENCE = card({ name: 'Elemental Resilience', keywords: ['Elemental', 'Psionic'], className: 'Monk', triggerLine: 'You take acid, cold, fire, lightning, or thunder damage.', effectLine: 'You gain resist 5 to the triggering damage type until the start of your next turn.' });
const CLUB = monsterAttack('Club', 9, 'ac', '1d8+3', { basic: 'melee' });
const FIRE_BREATH: PowerDef = {
  ...monsterAttack('Fire Breath', 9, 'ref', '2d6+5', { area: { kind: 'closeBurst', size: 1 }, targets: { count: 'each', filter: 'enemy' }, keywords: ['fire'] }),
  hit: [{ kind: 'damage', damage: { dice: '2d6+5', type: ['fire'], halfOnMiss: true } }],
} as PowerDef;

function breathFight(opts: { powers: PowerDef[]; seat: boolean }): Fight {
  const setup: EncounterSetup = {
    seed: 3302, battlefield: arena(),
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: !opts.seat },
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, level: 10, maxHp: 60, surgeValue: 15, abilities: ABIL, controller: opts.seat ? 'player:u1' : 'host', powers: [mba(12, '1d8+4', { id: 'hero-mba' }), ...opts.powers] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 120, powers: [CLUB, FIRE_BREATH] }),
    ],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  r.untilTurn('orc');
  return { r, setup };
}

describe('1 — a seat\'s answer to the miss\'s half-damage window keeps the triggering damage', () => {
  it('Elemental Resilience on a missed Fire Breath: resist 5 fire is on the monk when the half lands', () => {
    const f = breathFight({ powers: [ELEMENTAL_RESILIENCE.def], seat: true });
    f.r.d20(2).die(6, 4, 4);
    f.r.do({ type: 'Attack', actorId: 'orc', powerId: FIRE_BREATH.id, targetIds: ['hero'] });
    const d = f.r.state.pendingDecisions.find(x => x.forId === 'hero');
    assert.ok(d && d.kind === 'reaction' && d.trigger === 'takesDamage', 'the window on the miss');
    assert.deepEqual(d.pendingDamage, { amount: 6, types: ['fire'] }, 'the window carries what the half would deal');
    const after = f.r.do({ type: 'React', actorId: 'hero', decisionId: d.id, powerId: ELEMENTAL_RESILIENCE.def.id });
    assert.ok(!evs(after, 'NotAutomated').some(n => /no type to resist/.test(n.text)), JSON.stringify(evs(after, 'NotAutomated')));
    assert.ok(f.r.at('hero').conditions.some(c => c.kind === 'resist' && c.data?.damageType === 'fire' && c.data?.value === 5));
    assert.equal(f.r.at('hero').hp, 56, 'the intake: 13, resist 5 fire, halved — 4 (unresisted it was 6)');
    assert.equal(expended(f, 'hero', 'Elemental Resilience'), true);
    replayed(f);
  });

  it('control: the same card at the hit window (13 − 5 = 8)', () => {
    const f = breathFight({ powers: [ELEMENTAL_RESILIENCE.def], seat: true });
    f.r.d20(15).die(6, 4, 4);
    f.r.do({ type: 'Attack', actorId: 'orc', powerId: FIRE_BREATH.id, targetIds: ['hero'] });
    const d = f.r.state.pendingDecisions.find(x => x.forId === 'hero')!;
    assert.equal(d.kind, 'attackHit');
    f.r.do({ type: 'React', actorId: 'hero', decisionId: d.id, powerId: ELEMENTAL_RESILIENCE.def.id });
    assert.equal(f.r.at('hero').hp, 52);
    replayed(f);
  });

  it('an automatic owner on the miss: the same 4', () => {
    const f = breathFight({ powers: [ELEMENTAL_RESILIENCE.def], seat: false });
    f.r.d20(2).die(6, 4, 4);
    f.r.do({ type: 'Attack', actorId: 'orc', powerId: FIRE_BREATH.id, targetIds: ['hero'] });
    assert.equal(f.r.at('hero').hp, 56);
    replayed(f);
  });
});

// ── 2 + 4. answers to one failed roll ────────────────────────────────────────────────────────────────────────────────
const HEROIC_EFFORT = card({ name: 'Heroic Effort', actionType: 'No Action', className: 'Human', triggerLine: 'You miss with an attack or fail a saving throw.', effectLine: 'You gain a +4 racial bonus to the attack roll or the saving throw.' });
const CHAUNTEA = card({ name: "Chauntea's Blessing", actionType: 'No Action', attackType: 'Close burst 10', rangeLine: 'Close burst 10', keywords: ['Channel Divinity', 'Divine'], target: 'The triggering ally', triggerLine: 'An ally within 10 squares fails a saving throw', effectLine: 'The target rerolls the failed saving throw with a +4 power bonus.' });
const ELVEN_ACCURACY = card({ name: 'Elven Accuracy', actionType: 'Free Action', className: 'Elf', triggerLine: 'You make an attack roll and dislike the result.', effectLine: 'Reroll the attack roll. Use the second roll, even if it is lower.' });
const LUCKY_CHARM = card({ name: 'Lucky Charm', actionType: 'No Action', usage: 'Daily', triggerLine: 'You miss with an attack roll.', effectLine: 'Roll a d6 twice and add either result to the attack roll.' });

/** The hero (seat u1 when `seat`) acts first, dazed (save ends) when `dazed`; the ally (seat u2) stands two squares
 *  away; the orc (AC 20) stands adjacent to the hero. */
function rollFight(opts: { hero: PowerDef[]; ally?: PowerDef[]; seat: boolean; dazed?: boolean; ac?: number }): Fight {
  const setup: EncounterSetup = {
    seed: 3304, battlefield: arena(),
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: !opts.seat },
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, level: 10, maxHp: 60, surgeValue: 15, abilities: ABIL, controller: opts.seat ? 'player:u1' : 'host', powers: [mba(12, '1d8+4', { id: 'hero-mba' }), ...opts.hero] }),
      pc('ally', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 20, level: 10, maxHp: 60, abilities: ABIL, controller: opts.seat ? 'player:u2' : 'host', powers: [mba(8), ...(opts.ally ?? [])] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: opts.ac ?? 20, fort: 18, ref: 16, will: 16 }, powers: [CLUB] }),
    ],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  if (opts.dazed) r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', sourceId: 'orc', label: 'hex', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
  return { r, setup };
}
const channel = (f: Fight): number | undefined => f.r.at('ally').usage.pools?.['channel divinity'];
const heroAttack = (f: Fight) => f.r.do({ type: 'Attack', actorId: 'hero', powerId: 'hero-mba', targetIds: ['orc'] });

describe('2 — two answers to one failed save settle in one order; an answer that changed nothing is handed back', () => {
  it('seats: Heroic Effort (7 + 4 = 11) and an ally\'s Chauntea\'s Blessing both answered — the save succeeds on the roll as made; the Blessing is not spent', () => {
    const f = rollFight({ hero: [HEROIC_EFFORT.def], ally: [CHAUNTEA.def], seat: true, dazed: true });
    assert.equal(channel(f), 1);
    f.r.d20(7, 1);
    f.r.endTurn();
    const mine = f.r.state.pendingDecisions.find(x => x.forId === 'hero');
    const theirs = f.r.state.pendingDecisions.find(x => x.forId === 'ally');
    assert.ok(mine && theirs, `both windows: ${JSON.stringify(f.r.state.pendingDecisions.map(d => d.forId))}`);
    f.r.do({ type: 'React', actorId: 'ally', decisionId: theirs.id, powerId: (theirs as { options: Array<{ powerId: string }> }).options[0].powerId });
    const after = f.r.do({ type: 'React', actorId: 'hero', decisionId: mine.id, powerId: (mine as { options: Array<{ powerId: string }> }).options[0].powerId });
    const save = ev(after, 'SaveRolled');
    assert.deepEqual([save.natural, save.total, save.success], [7, 11, true], 'the roll as made, +4 — no reroll die (the 1 is not drawn)');
    assert.equal(has(f.r.at('hero'), 'dazed'), false);
    assert.equal(expended(f, 'hero', 'Heroic Effort'), true);
    assert.equal(channel(f), 1, 'Channel Divinity handed back');
    assert.ok(evs(after, 'Note').some(n => /Chauntea's Blessing: not needed/.test(n.text)), JSON.stringify(evs(after, 'Note').map(n => n.text)));
    replayed(f);
  });

  it('automatic owners: the same two fire; the save succeeds on 7 + 4 and the Blessing is handed back', () => {
    const f = rollFight({ hero: [HEROIC_EFFORT.def], ally: [CHAUNTEA.def], seat: false, dazed: true });
    f.r.d20(7, 1);
    const events = f.r.endTurn();
    assert.deepEqual([ev(events, 'SaveRolled').total, ev(events, 'SaveRolled').success], [11, true]);
    assert.equal(channel(f), 1);
    assert.equal(expended(f, 'hero', 'Heroic Effort'), true);
    replayed(f);
  });

  it('a save the bonus cannot make (2 + 4): only the reroll answers, and it stands', () => {
    const f = rollFight({ hero: [HEROIC_EFFORT.def], ally: [CHAUNTEA.def], seat: false, dazed: true });
    f.r.d20(2, 9);
    const events = f.r.endTurn();
    assert.deepEqual([ev(events, 'SaveRolled').natural, ev(events, 'SaveRolled').total, ev(events, 'SaveRolled').success], [9, 13, true]);
    assert.equal(expended(f, 'hero', 'Heroic Effort'), false);
    assert.equal(channel(f), 0);
    replayed(f);
  });
});

describe('2 — the attack roll\'s twin: a reroll beside a bonus that already hits is handed back', () => {
  it('automatic: Elven Accuracy and Heroic Effort on a 5 (17 vs AC 20) — +4 hits on the die as rolled; Elven Accuracy is not spent', () => {
    const f = rollFight({ hero: [HEROIC_EFFORT.def, ELVEN_ACCURACY.def], seat: false });
    f.r.d20(5, 1).die(8, 4);
    const events = heroAttack(f);
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit');
    assert.equal(expended(f, 'hero', 'Heroic Effort'), true);
    assert.equal(expended(f, 'hero', 'Elven Accuracy'), false, 'handed back');
    assert.ok(!evs(events, 'RollMade').some(m => /reroll/.test(m.label ?? '')), 'no reroll die');
    replayed(f);
  });

  it('a reroll alone still rerolls (Elven Accuracy on a natural 1)', () => {
    const f = rollFight({ hero: [ELVEN_ACCURACY.def], seat: false });
    f.r.d20(1, 15).die(8, 4);
    const events = heroAttack(f);
    assert.ok(evs(events, 'RollMade').some(m => /reroll/.test(m.label ?? '')));
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit');
    assert.equal(expended(f, 'hero', 'Elven Accuracy'), true);
    replayed(f);
  });
});

describe('4 — a bonus that cannot change the attack roll is neither taken nor offered', () => {
  for (const [natural, why] of [[1, 'a natural 1 is an automatic miss'], [2, '14 + 4 is short of AC 20']] as const) {
    it(`automatic Heroic Effort on a ${natural}: not taken (${why})`, () => {
      const f = rollFight({ hero: [HEROIC_EFFORT.def], seat: false });
      f.r.d20(natural);
      const events = heroAttack(f);
      assert.match(ev(events, 'AttackResolved').outcome, /miss/i);
      assert.equal(expended(f, 'hero', 'Heroic Effort'), false);
      replayed(f);
    });
  }

  it('automatic Heroic Effort on a 5 (17 + 4 = 21): taken, and the swing hits', () => {
    const f = rollFight({ hero: [HEROIC_EFFORT.def], seat: false });
    f.r.d20(5).die(8, 4);
    const events = heroAttack(f);
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit');
    assert.equal(expended(f, 'hero', 'Heroic Effort'), true);
    replayed(f);
  });

  it('Lucky Charm (best of 2d6 — at most 6): not taken 8 short (14 vs 22); taken 4 short (16 vs 20)', () => {
    const short = rollFight({ hero: [LUCKY_CHARM.def], seat: false, ac: 22 });
    short.r.d20(2);
    heroAttack(short);
    assert.equal(expended(short, 'hero', 'Lucky Charm'), false);
    const near = rollFight({ hero: [LUCKY_CHARM.def], seat: false });
    near.r.d20(4).die(6, 5, 2).die(8, 4);
    const events = heroAttack(near);
    assert.equal(expended(near, 'hero', 'Lucky Charm'), true);
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit', '16 + 5 = 21');
    replayed(near);
  });

  it('a seat is not offered Heroic Effort on a natural 1; it is on a 5', () => {
    const one = rollFight({ hero: [HEROIC_EFFORT.def], seat: true });
    one.r.d20(1);
    heroAttack(one);
    assert.equal(one.r.state.pendingDecisions.filter(d => d.forId === 'hero').length, 0);
    assert.equal(expended(one, 'hero', 'Heroic Effort'), false);
    const five = rollFight({ hero: [HEROIC_EFFORT.def], seat: true });
    five.r.d20(5);
    heroAttack(five);
    const d = five.r.state.pendingDecisions.find(x => x.forId === 'hero');
    assert.ok(d && d.kind === 'attackRoll');
  });
});

// ── 5. no locale-dependent tie-break in the engine or the brain ─────────────────────────────────────────────────────
describe('5 — every id and name tie-break compares code units, whatever the runtime\'s locale', () => {
  it('no localeCompare is left in the engine, the brain, the hero bot or the host loop', () => {
    const dir = new URL('../../src/', import.meta.url);
    const files = ['combat/engine/attack.ts', 'combat/engine/commands.ts', 'combat/engine/dominated.ts', 'combat/engine/effects.ts', 'combat/engine/movement.ts',
      'combat/engine/triggers.ts', 'combat/engine/turns.ts', 'combat/engine/altitude.ts', 'combat/engine/ctx.ts', 'combat/engine/opportunity.ts',
      'combat/geometry.ts', 'combat/conditions.ts', 'combat/modifiers.ts', 'combat/setup.ts', 'combat/replay.ts', 'combat/companions.ts', 'combat/view.ts',
      'proving/brain.ts', 'proving/heroBot.ts', 'proving/hostLoop.ts'];
    for (const f of files) {
      const src = readFileSync(new URL(f, dir), 'utf8');
      assert.ok(!/\.localeCompare\(/.test(src), `${f} still sorts by the runtime's locale`);
    }
  });

  it('byCodePoint orders ids the same everywhere (where Danish and English collations disagree)', () => {
    const ids = ['m-9ix-0', 'M-a', 'm-a', 'aa-1', 'ab-1', 'm_1', 'm1', 'Z-2'];
    const sorted = [...ids].sort(byCodePoint);
    assert.deepEqual(sorted, ['M-a', 'Z-2', 'aa-1', 'ab-1', 'm-9ix-0', 'm-a', 'm1', 'm_1']);
    // The bug this replaces: the same list under two runtime locales (Danish sorts "aa" after "z").
    const da = [...ids].sort(new Intl.Collator('da').compare);
    const en = [...ids].sort(new Intl.Collator('en').compare);
    assert.notDeepEqual(da, en, 'the collations disagree on these ids — a locale-dependent tie-break could diverge a replay');
  });
});

// ── 6. a monster's printed Requirement wins over a grab its rider text implied ─────────────────────────────────────
// Stat blocks as the prod API serves them (fetched 2026-10-02, /api/entries/<id>).
const CUBE = JSON.parse(readFileSync(new URL('./fixtures/review2-gelatinous-cube.json', import.meta.url), 'utf8'));
const CLOUD_RAY = JSON.parse(readFileSync(new URL('./fixtures/review2-cloud-ray-adult.json', import.meta.url), 'utf8'));

describe('6 — a printed Requirement wins over the grab the rider text implied', () => {
  it('Gelatinous Cube: Engulf ("no more than two creatures grabbed") needs no grab, and the cube engulfs from a fresh start', () => {
    const m = parseCompendiumMonster(CUBE)!;
    assert.equal(m.powers.find(p => p.name === 'Engulf')?.requirement, 'The cube must have no more than two creatures grabbed');
    const engulf = compileMonster(m).powers.find(p => p.name === 'Engulf')!;
    assert.equal(engulf.requires, undefined, JSON.stringify(engulf.requires));
    assert.ok((engulf.notAutomated ?? []).some(n => /requirement not checked: The cube must have no more than two creatures grabbed/.test(n)), 'the cap is still reported');
    const setup: EncounterSetup = {
      seed: 3306, battlefield: arena(),
      options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, level: 5, maxHp: 60 }),
        monster('cube', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 30, level: 5, maxHp: 76, controller: 'host', powers: [engulf] }),
      ],
    };
    const f: Fight = { r: runner(createEncounter(structuredClone(setup))), setup };
    f.r.start();
    assert.equal(f.r.turn(), 'cube');
    assert.equal(f.r.check({ type: 'Attack', actorId: 'cube', powerId: engulf.id, targetIds: ['hero'] }).legal, true, 'a cube holding nobody may engulf');
    f.r.d20(18);
    const events = f.r.do({ type: 'Attack', actorId: 'cube', powerId: engulf.id, targetIds: ['hero'] });
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit');
    assert.ok(has(f.r.at('hero'), 'grabbed'), 'the target is grabbed');
    replayed(f);
  });

  it('Cloud Ray Adult: Dream Flight requires only what it prints (bloodied)', () => {
    const m = parseCompendiumMonster(CLOUD_RAY)!;
    const flight = compileMonster(m).powers.find(p => p.name === 'Dream Flight')!;
    assert.deepEqual(flight.requires, { kind: 'self.bloodied' });
  });

  it('Engulf\'s own grab, ongoing acid and the rest land on the creature it hits (they had been re-addressed to one already held)', () => {
    const engulf = compileMonster(parseCompendiumMonster(CUBE)!).powers.find(p => p.name === 'Engulf')!;
    assert.ok(engulf.hit.some(e => e.kind === 'grab' && e.who === 'target'));
    assert.ok(engulf.hit.some(e => e.kind === 'ongoing' && e.who === 'target'));
    assert.ok(!engulf.hit.some(e => (e as { who?: string }).who === 'grabbed'), JSON.stringify(engulf.hit));
  });

  it('kept: with no printed Requirement the rider\'s grab is still required (Dream Flight\'s "any creature grabbed by it"); an unread line that asks for one keeps it; "cannot be grabbing" still wins', () => {
    const m = parseCompendiumMonster(CLOUD_RAY)!;
    const flight = m.powers.find(p => p.name === 'Dream Flight')!;
    const one = (requirement: string | undefined) => compileMonster({ ...m, powers: [{ ...flight, requirement }] }).powers[0].requires;
    assert.deepEqual(one(undefined), { kind: 'self.grabbing' });
    assert.deepEqual(one('The cloud ray must have at least one creature grabbed in its jaws.'), { kind: 'self.grabbing' });
    assert.deepEqual(one('The cloud ray cannot be grabbing a creature.'), { kind: 'not', p: { kind: 'self.grabbing' } });
  });
});

// ── 3. variant twins and one owner's two immediates ──────────────────────────────────────────────────────────────
const REBUKE = card({ name: 'Rebuke', actionType: 'Immediate Interrupt', className: 'Fighter', triggerLine: 'An enemy hits you', effectLine: 'The triggering enemy takes 5 damage.' });
const twin = (name: string, group?: string): PowerDef => ({ ...REBUKE.def, id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name, trigger: { ...REBUKE.def.trigger!, label: name }, ...(group ? { variantGroup: group } : {}) });
const REBUKE_A = twin('Rebuke', 'rebuke');
const REBUKE_POISON = twin('Rebuke (Poison)', 'rebuke');

describe('3 — a triggered power seated as twins is one power; one owner\'s answers re-check what they can pay', () => {
  it('automatic: one hit fires one twin — one immediate, 5 damage once', () => {
    const f = rollFight({ hero: [REBUKE_A, REBUKE_POISON], seat: false });
    f.r.untilTurn('orc');
    f.r.d20(15).die(8, 4);
    const events = f.r.do({ type: 'Attack', actorId: 'orc', powerId: CLUB.id, targetIds: ['hero'] });
    assert.equal(evs(events, 'TriggerFired').filter(t => /Rebuke/.test(t.label)).length, 1, JSON.stringify(evs(events, 'TriggerFired')));
    assert.equal(f.r.at('orc').hp, 195);
    assert.equal([REBUKE_A, REBUKE_POISON].filter(p => expended(f, 'hero', p.name)).length, 1);
    replayed(f);
  });

  it('automatic: two different immediates of one owner on one hit — the second is not made (one immediate action)', () => {
    const other = twin('Riposte');
    const f = rollFight({ hero: [REBUKE_A, other], seat: false });
    f.r.untilTurn('orc');
    f.r.d20(15).die(8, 4);
    const events = f.r.do({ type: 'Attack', actorId: 'orc', powerId: CLUB.id, targetIds: ['hero'] });
    assert.equal(evs(events, 'TriggerFired').length, 1, JSON.stringify(evs(events, 'TriggerFired')));
    assert.equal(evs(events, 'ActionSpent').filter(a => a.combatantId === 'hero' && a.action === 'immediate').length, 1);
    assert.equal(expended(f, 'hero', 'Riposte'), false);
    replayed(f);
  });

  it('seat: after "Rebuke" is used, the next round offers no "Rebuke (Poison)"', () => {
    const f = rollFight({ hero: [REBUKE_A, REBUKE_POISON], seat: true });
    f.r.untilTurn('orc');
    f.r.d20(15).die(8, 4);
    f.r.do({ type: 'Attack', actorId: 'orc', powerId: CLUB.id, targetIds: ['hero'] });
    const d = f.r.state.pendingDecisions.find(x => x.forId === 'hero') as { id: string; options: Array<{ label: string; powerId: string }> };
    assert.deepEqual(d.options.map(o => o.label).sort(), ['Rebuke', 'Rebuke (Poison)'], 'one power offered two ways');
    f.r.do({ type: 'React', actorId: 'hero', decisionId: d.id, powerId: REBUKE_A.id });
    f.r.endTurn();
    f.r.untilTurn('orc');
    f.r.d20(15).die(8, 4);
    f.r.do({ type: 'Attack', actorId: 'orc', powerId: CLUB.id, targetIds: ['hero'] });
    assert.equal(f.r.state.pendingDecisions.filter(x => x.forId === 'hero').length, 0, JSON.stringify(f.r.state.pendingDecisions));
    replayed(f);
  });
});

// ── 7. smaller: aura receipts per turn, exploration's round/turn records, a provoke response taken by default ────
describe('7a — an aura\'s once-per-turn receipt names the turn under way', () => {
  const AURA = { id: 'reek', label: 'Reeking Aura', radius: 1, effects: {
    filter: 'enemy' as const, oncePerTurn: true,
    onEnter: [{ kind: 'damage' as const, damage: { flat: 3, type: [], auto: true } }],
    onStartTurn: [{ kind: 'damage' as const, damage: { flat: 3, type: [], auto: true } }],
  } };
  it('a hero that took the start tick on its own turn takes the enter tick when pulled back in on another creature\'s turn', () => {
    const setup: EncounterSetup = {
      seed: 3307, battlefield: arena(),
      options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
      combatants: [
        pc('hero', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 30, level: 10, maxHp: 60, powers: [mba(12, '1d8+4', { id: 'hero-mba' })] }),
        pc('ally', { pos: { x: 2, y: 8, elev: 0 }, initiativeBonus: 20, level: 10, maxHp: 60, powers: [mba(8)] }),
        monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, powers: [], passives: { auras: [AURA] } }),
      ],
    };
    const f: Fight = { r: runner(createEncounter(structuredClone(setup))), setup };
    f.r.start();
    assert.equal(f.r.turn(), 'hero');
    assert.equal(f.r.at('hero').hp, 57, 'the start tick on its own turn');
    f.r.do({ type: 'Move', actorId: 'hero', path: [{ x: 3, y: 2 }], mode: 'walk' } as never);
    f.r.endTurn();
    assert.equal(f.r.turn(), 'ally');
    const events = f.r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', sourceId: 'orc', label: 'pull', effect: { kind: 'forcedMove', move: 'pull', squares: 1, who: 'target' } });
    assert.deepEqual([f.r.at('hero').pos.x, f.r.at('hero').pos.y], [4, 2], 'pulled back beside the orc');
    assert.ok(evs(events, 'AuraTicked').some(t => t.combatantId === 'hero' && t.when === 'enter'), JSON.stringify(events.map(e => e.body.type)));
    assert.equal(f.r.at('hero').hp, 54, 'another turn, another helping');
    replayed(f);
  });
});

describe('7b — the round\'s and the turn\'s records do not outlast the fight into exploration', () => {
  const focus = (): PowerDef => ({ ...mba(0), id: 'pw-focus', name: 'Steady Focus', kind: 'utility', action: 'minor', basic: undefined, attack: undefined, hit: [],
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect: [{ kind: 'tempHp', amount: 1 }], oncePerRound: true } as PowerDef);
  function delve(): ReturnType<typeof runner> {
    const blocked: string[] = [];
    for (let y = 1; y <= 4; y++) if (y !== 2) blocked.push(`6,${y}`);
    for (let y = 5; y <= 6; y++) for (let x = 1; x <= 10; x++) if (!(x === 3 && y === 6)) blocked.push(`${x},${y}`);
    const rect = (x0: number, y0: number, x1: number, y1: number): string[] => { const out: string[] = []; for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push(`${x},${y}`); return out; };
    const battlefield = arena(12, 12, {
      blocked,
      doors: [
        { id: 'door-lair', cells: [{ x: 6, y: 2 }], state: 'open', lockDc: 15, forceDc: 18, rooms: ['hall', 'lair'] },
        { id: 'door-cellar', cells: [{ x: 3, y: 6 }], state: 'closed', lockDc: 15, forceDc: 18, rooms: ['hall', 'cellar'] },
      ],
      rooms: [
        { id: 'hall', cells: rect(1, 1, 5, 4), status: 'cleared', members: [] },
        { id: 'lair', cells: rect(7, 1, 10, 4), status: 'held', members: [] },
        { id: 'cellar', cells: rect(1, 7, 10, 10), status: 'held', members: [] },
      ],
    });
    const r = runner(encounter({
      battlefield,
      combatants: [
        pc('hero', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6, roomId: 'hall', powers: [mba(30, '1d8+40', { id: 'hero-mba' }), focus()] }),
        monster('orc', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: false }),
        monster('rat', { pos: { x: 5, y: 9, elev: 0 }, initiativeBonus: -5, roomId: 'cellar', alerted: false }),
      ],
      options: { exploration: true },
    }));
    r.start();
    return r;
  }

  it('a once-per-round power used in the fight\'s last round is usable again once the room falls; while exploring, again after a move', () => {
    const r = delve();
    r.do({ type: 'Explore', actorId: 'hero', path: [{ x: 6, y: 2 }] });
    assert.equal(r.state.phase, 'combat');
    r.untilTurn('hero');
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-focus' });
    r.d20(15).die(8, 4);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'hero-mba', targetIds: ['orc'] });
    assert.equal(r.state.phase, 'exploration', 'the lair fell; the cellar still stands');
    const again = r.check({ type: 'UsePower', actorId: 'hero', powerId: 'pw-focus' });
    assert.equal(again.legal, true, again.reasons.join('; '));
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-focus' });
    assert.equal(r.check({ type: 'UsePower', actorId: 'hero', powerId: 'pw-focus' }).legal, false, 'twice in one stand, still once');
    r.do({ type: 'Explore', actorId: 'hero', path: [{ x: 5, y: 2 }] });
    const afterMove = r.check({ type: 'UsePower', actorId: 'hero', powerId: 'pw-focus' });
    assert.equal(afterMove.legal, true, afterMove.reasons.join('; '));
  });
});

describe('7d — a taker that threatens only through a provoke response answers with it by default', () => {
  // The hero's melee basic attack is refused here (it needs the hero bloodied); its only threat is a card answering the
  // provocation itself.
  const SNAP: PowerDef = {
    ...mba(0), id: 'pw-snap', name: 'Snap Answer', kind: 'utility', action: 'opportunity' as never, basic: undefined, attack: undefined, hit: [],
    usage: { kind: 'encounter' }, area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
    effect: [{ kind: 'damage', damage: { flat: 5, type: [], auto: true }, who: 'target' }],
    trigger: { when: 'enemyProvokes', who: 'enemy', filter: { adjacent: true }, actionCost: 'opportunity', label: 'Snap Answer', then: {} },
  } as PowerDef;
  it('automatic: the orc walks away; Snap Answer is made (it used to spend the opportunity action on a refused basic attack)', () => {
    const setup: EncounterSetup = {
      seed: 3308, battlefield: arena(),
      options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, level: 10, maxHp: 60, powers: [mba(12, '1d8+4', { id: 'hero-mba', requires: { kind: 'self.bloodied' } }), SNAP] }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 30, maxHp: 200, controller: 'host', powers: [CLUB] }),
      ],
    };
    const f: Fight = { r: runner(createEncounter(structuredClone(setup))), setup };
    f.r.start();
    assert.equal(f.r.turn(), 'orc');
    const events = f.r.do({ type: 'Move', actorId: 'orc', path: [{ x: 4, y: 2 }], mode: 'walk' } as never);
    assert.equal(f.r.at('orc').hp, 195, `Snap Answer lands: ${JSON.stringify(evs(events, 'Note').map(n => n.text))}`);
    assert.equal(expended(f, 'hero', 'Snap Answer'), true);
    replayed(f);
  });
});
