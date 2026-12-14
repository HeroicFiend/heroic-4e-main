/**
 * Every attack the engine resolves reaches the log, once (release 0.8.317 round 2).
 *
 * (Discord, 0.8.311): "attacks not showing up in the log at all." Never reproduced — the run dump the report
 * could be matched to showed every attack. So instead of one reproduction, the paths an attack can take are
 * driven through the real engine here, batch by batch, and each applied batch is projected exactly the way
 * the host's mirror projects it (`holdOpenAttacks` + `combatLogFromEventsSafely`, useEngineMirrors.ts).
 * The invariant is the same for every path: each `AttackResolved` has exactly one log row, carrying its
 * `<attackId>#<swing>` ref, and each attack is ONE entry however many batches it spanned.
 *
 * Paths: an ordinary swing; a two-swing card with a reroll window on either swing (the 0.8.309 residual —
 * it came out as two entries, or as an empty entry and a full one); a defender's interrupt that is not an
 * attack (Shield); an interrupt that IS an attack; an immediate reaction attack; an opportunity attack; a
 * zone's attack at the start of a turn; an aura's attack at the end of one; a secondary attack; and ongoing
 * damage, which is not an attack but must still be a line.
 *
 * Two gaps were found on the way and are pinned below: the mirror dropped a WHOLE batch when one event in it
 * could not be projected, and an attack paused on a window was split into two entries. The review of that fix
 * pinned the ORDER too: an attack's entry stands at its first resolved swing, so an interrupt that resolved
 * first reads first, and a death the first swing caused is not logged ahead of the attack (held with it); an
 * unseen attacker's damage dice stay in the DM math.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  cell, encounter, ev, evs, mba, monster, pc, power, runner,
  type Runner,
} from './harness.js';
import {
  combatLogFromEvents, combatLogFromEventsSafely, holdOpenAttacks, openAttackIds,
  type CombatLogDraft,
} from '../../src/combat/logEntries.js';
import type { Command, EncounterEvent, EncounterEventBody, EncounterState, PowerDef, TriggerDef, ZoneEffects } from '../../src/combat/types.js';

// ── The host's mirror, as a test double ─────────────────────────────────────────────

function hostMirror() {
  const attackFacts = new Map<string, { opportunity?: boolean; powerName?: string; swings?: number }>();
  const held: EncounterEvent[] = [];
  const drafts: CombatLogDraft[] = [];
  const all: EncounterEvent[] = [];
  return {
    drafts, held, all,
    apply(state: EncounterState, events: EncounterEvent[]): CombatLogDraft[] {
      all.push(...events);
      const now = holdOpenAttacks(state, events, held);
      const out = combatLogFromEventsSafely(state, now, { side: 'party', attackFacts });
      drafts.push(...out);
      return out;
    },
  };
}
type Mirror = ReturnType<typeof hostMirror>;

function step(r: Runner, m: Mirror, cmd: Command): EncounterEvent[] {
  const events = r.do(cmd);
  m.apply(r.state, events);
  return events;
}
function stepEnd(r: Runner, m: Mirror): EncounterEvent[] {
  const events = r.endTurn();
  m.apply(r.state, events);
  return events;
}
function stepUntil(r: Runner, m: Mirror, id: string): void {
  for (let i = 0; i < 20 && r.turn() !== id; i++) stepEnd(r, m);
  assert.equal(r.turn(), id, `never reached ${id}'s turn`);
}

/** Each resolution has exactly one log row with its ref; each attack is one entry. */
function assertEveryResolutionLogged(m: Mirror): void {
  const privRefs = new Map<string, number>();
  const pubRefs = new Set<string>();
  for (const d of m.drafts) {
    for (const t of d.dmPrivate?.targets ?? []) if (t.ref) privRefs.set(t.ref, (privRefs.get(t.ref) ?? 0) + 1);
    for (const t of d.entry.targets ?? []) if (t.ref) pubRefs.add(t.ref);
  }
  const swings = new Map<string, number>();
  let resolved = 0;
  for (const e of m.all) {
    if (e.body.type !== 'AttackResolved') continue;
    resolved += 1;
    const n = swings.get(e.body.attackId) ?? 0;
    swings.set(e.body.attackId, n + 1);
    const ref = `${e.body.attackId}#${n}`;
    assert.equal(privRefs.get(ref), 1, `resolution ${ref} (${e.body.attackerId} → ${e.body.targetId}) has exactly one row`);
    assert.ok(pubRefs.has(ref), `resolution ${ref} is on the table's public entry`);
  }
  assert.ok(resolved > 0, 'the scenario resolved at least one attack');
  for (const id of swings.keys()) {
    const entries = m.drafts.filter(d => d.entry.kind === 'power' && (d.dmPrivate?.targets ?? []).some(t => t.ref?.startsWith(`${id}#`)));
    assert.equal(entries.length, 1, `attack ${id} is one entry, not ${entries.length}`);
  }
  assert.equal(m.held.length, 0, 'nothing is left waiting once the attacks have finished');
}

/** Index of the first draft matching, for order assertions. */
const at = (m: Mirror, pred: (d: CombatLogDraft) => boolean): number => m.drafts.findIndex(pred);

const powerIdOf = (r: Runner, id: string, i = 0): string => r.at(id).powers[i].def.id;

/** Elven Accuracy as the compiler shapes it (reactions-v2.test.ts). */
function elvenAccuracy(): PowerDef {
  return power({
    id: 'pw-elven-accuracy', name: 'Elven Accuracy', action: 'free', usage: { kind: 'encounter' }, kind: 'utility',
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    trigger: { when: 'madeAttackRoll', who: 'self', actionCost: 'free', interruptEffect: 'rerollAttack', then: { effects: [{ kind: 'rerollAttack' }] }, label: 'Elven Accuracy' },
  });
}
/** Twin Strike's shape: one creature, two attacks. */
function twinStrike(): PowerDef {
  return power({
    id: 'pw-twin', name: 'Twin Strike', keywords: ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true },
    targets: { count: 'one', filter: 'creature', attacksPerTarget: 2 },
    attack: { vs: 'ac', bonus: 7, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { dice: '1d8+4', type: [] } }],
  });
}
const SHIELD: TriggerDef = {
  when: 'hit', who: 'enemy', actionCost: 'immediateInterrupt', label: 'Shield', interruptEffect: 'none',
  then: { effects: [{ kind: 'defenseBonus', value: 4, which: ['ac', 'ref'], duration: 'eont', who: 'self' }] },
};

/** A seated hero (+7 vs AC) and an orc (AC 17, +6 vs AC). Seats answer their own windows. */
function table(heroOver: Parameters<typeof pc>[1] = {}, orcOver: Parameters<typeof monster>[1] = {}): Runner {
  const r = runner(encounter({
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, controller: 'player:u1', maxHp: 60, powers: [mba(7, '1d8+4')], ...heroOver }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 80, ...orcOver }),
    ],
    options: { autoPlayerReactions: false },
  }));
  r.start();
  return r;
}

// ── The 0.8.309 residual: one attack across a reroll window is one entry ──────────────

describe('a two-swing card split by a reroll window is ONE log entry', () => {
  it('the window on the SECOND swing: one entry, two rows, not two entries of one row each', () => {
    const r = table({ powers: [twinStrike(), elvenAccuracy()] });
    const m = hostMirror();
    // Swing one hits (15 + 7 = 22 vs 17); swing two would miss (5 + 7 = 12) and the window opens.
    r.d20(15, 5);
    const first = step(r, m, { type: 'Attack', actorId: 'hero', powerId: 'pw-twin', targetIds: ['orc'] });
    assert.equal(ev(first, 'DecisionOpened').decision.kind, 'attackRoll');
    assert.equal(evs(first, 'AttackResolved').length, 1, 'swing one resolved in the first batch');
    assert.deepEqual([...openAttackIds(r.state)], [ev(first, 'AttackDeclared').attackId], 'the attack is open while the window is');
    assert.equal(m.drafts.filter(d => d.entry.kind === 'power').length, 0, 'nothing is written while the attack waits');
    // The reroll comes up 18: swing two hits too.
    const d = ev(first, 'DecisionOpened').decision;
    r.d20(18);
    step(r, m, { type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'pw-elven-accuracy' });
    const power = m.drafts.filter(x => x.entry.kind === 'power');
    assert.equal(power.length, 1, 'one attack, one entry');
    assert.deepEqual(power[0].entry.targets!.map(t => t.outcome), ['hit', 'hit']);
    assert.equal(power[0].entry.power!.name, 'Twin Strike');
    assertEveryResolutionLogged(m);
  });

  it('the window on the FIRST swing: no empty entry ahead of the real one', () => {
    const r = table({ powers: [twinStrike(), elvenAccuracy()] });
    const m = hostMirror();
    r.d20(5);
    const first = step(r, m, { type: 'Attack', actorId: 'hero', powerId: 'pw-twin', targetIds: ['orc'] });
    const d = ev(first, 'DecisionOpened').decision;
    r.d20(18, 16);
    step(r, m, { type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'pw-elven-accuracy' });
    const power = m.drafts.filter(x => x.entry.kind === 'power');
    assert.equal(power.length, 1, 'the declaration-only entry ("uses Twin Strike", no targets) is gone');
    assert.equal(power[0].entry.targets!.length, 2);
    assertEveryResolutionLogged(m);
  });

  it('keeping the roll folds in the same way', () => {
    const r = table({ powers: [twinStrike(), elvenAccuracy()] });
    const m = hostMirror();
    r.d20(15, 5);
    const d = ev(step(r, m, { type: 'Attack', actorId: 'hero', powerId: 'pw-twin', targetIds: ['orc'] }), 'DecisionOpened').decision;
    step(r, m, { type: 'DeclineReaction', actorId: 'hero', decisionId: d.id });
    const power = m.drafts.filter(x => x.entry.kind === 'power');
    assert.equal(power.length, 1);
    assert.deepEqual(power[0].entry.targets!.map(t => t.outcome), ['hit', 'miss']);
    assertEveryResolutionLogged(m);
  });

  it('the window\'s own note keeps its causal place: after the swing it followed, before the swing it paused', () => {
    const isNote = (x: CombatLogDraft) => x.entry.kind === 'note' && /may reroll/.test(x.entry.note ?? '');
    const isAttack = (x: CombatLogDraft) => x.entry.kind === 'power' && !!x.entry.power;
    // The window on swing TWO: swing one had landed, and the attack's entry stands at swing one.
    const r = table({ powers: [twinStrike(), elvenAccuracy()] });
    const m = hostMirror();
    r.d20(15, 5);
    const d = ev(step(r, m, { type: 'Attack', actorId: 'hero', powerId: 'pw-twin', targetIds: ['orc'] }), 'DecisionOpened').decision;
    assert.equal(m.drafts.length, 0, 'the note waits too — it came after a swing the log has not written yet');
    step(r, m, { type: 'DeclineReaction', actorId: 'hero', decisionId: d.id });
    assert.ok(at(m, isNote) > at(m, isAttack), 'after the attack whose first swing it followed');
    // The window on swing ONE: nothing had landed yet, so the note is logged at once, ahead of the attack.
    const r2 = table({ powers: [twinStrike(), elvenAccuracy()] });
    const m2 = hostMirror();
    r2.d20(5);
    const d2 = ev(step(r2, m2, { type: 'Attack', actorId: 'hero', powerId: 'pw-twin', targetIds: ['orc'] }), 'DecisionOpened').decision;
    assert.ok(at(m2, isNote) >= 0, 'written straight away');
    r2.d20(18, 16);
    step(r2, m2, { type: 'Interrupt', actorId: 'hero', decisionId: d2.id, powerId: 'pw-elven-accuracy' });
    assert.ok(at(m2, isNote) < at(m2, isAttack), 'before the attack that landed after it');
  });

  it('a kill by the first swing is logged AFTER the attack that made it, not ahead of it (review, Split Strike)', () => {
    // Two targets, one swing each; the first kills orc1, the second opens Elven Accuracy.
    const split = power({
      id: 'pw-split', name: 'Split Strike', keywords: ['weapon'], area: { kind: 'melee', reach: 1, weapon: true },
      targets: { count: 'two', filter: 'creature' }, attack: { vs: 'ac', bonus: 7, kind: 'melee', weapon: true },
      hit: [{ kind: 'damage', damage: { dice: '1d8+4', type: [] } }],
    });
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, controller: 'player:u1', maxHp: 60, powers: [split, elvenAccuracy()] }),
        monster('orc1', { name: 'Orc One', pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 3 }),
        monster('orc2', { name: 'Orc Two', pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    const m = hostMirror();
    r.d20(15, 5);
    const first = step(r, m, { type: 'Attack', actorId: 'hero', powerId: 'pw-split', targetIds: ['orc1', 'orc2'] });
    assert.ok(evs(first, 'Died').some(x => x.combatantId === 'orc1'), 'the first swing killed orc1 in this batch');
    assert.equal(ev(first, 'DecisionOpened').decision.kind, 'attackRoll', 'and the second opened the window');
    assert.equal(m.drafts.some(x => /Orc One dies/.test(x.entry.note ?? '')), false,
      'the death does not reach the log ahead of the attack that caused it');
    const d = ev(first, 'DecisionOpened').decision;
    r.d20(18);
    step(r, m, { type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'pw-elven-accuracy' });
    const attack = at(m, x => x.entry.kind === 'power' && x.entry.power?.name === 'Split Strike');
    const death = at(m, x => /Orc One dies/.test(x.entry.note ?? ''));
    assert.ok(attack >= 0 && death >= 0);
    assert.ok(attack < death, 'the attack, then the death it caused');
    assertEveryResolutionLogged(m);
  });
});

// ── Reactions and interrupts ──────────────────────────────────────────────────────────

describe('attacks around a window each keep their line', () => {
  it('a defender\'s interrupt that is not an attack (Shield): the monster\'s swing is one entry', () => {
    const r = table({ defenses: { ac: 18, fort: 16, ref: 13, will: 12 }, triggers: [SHIELD] }, { initiativeBonus: 20 });
    const m = hostMirror();
    r.d20(19);
    const d = ev(step(r, m, { type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['hero'] }), 'DecisionOpened').decision;
    assert.equal(d.kind, 'attackHit');
    step(r, m, { type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: 'Shield' });
    assertEveryResolutionLogged(m);
  });

  it('an interrupt that IS an attack: the monster\'s swing and the hero\'s both land, one entry each', () => {
    const riposte: TriggerDef = { when: 'attacked', who: 'enemy', actionCost: 'immediateInterrupt', label: 'Riposte Strike', then: { usePower: '$mba' } };
    const r = table({ triggers: [riposte] }, { initiativeBonus: 20 });
    const m = hostMirror();
    r.d20(15, 15, 15);
    const opened = step(r, m, { type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['hero'] });
    const d = evs(opened, 'DecisionOpened').map(x => x.decision).find(x => x.forId === 'hero');
    assert.ok(d, 'the hero is offered its interrupt');
    step(r, m, { type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: d.kind === 'reaction' ? d.options[0].powerId : 'Riposte Strike' });
    const attackers = new Set(m.all.filter(e => e.body.type === 'AttackResolved').map(e => (e.body as Extract<EncounterEventBody, { type: 'AttackResolved' }>).attackerId));
    assert.deepEqual([...attackers].sort(), ['hero', 'orc']);
    assertEveryResolutionLogged(m);
    // The interrupt resolved before the attack it interrupted, and reads first (review: it read second).
    const heroLine = at(m, x => x.entry.kind === 'power' && x.entry.actor.name === 'hero');
    const orcLine = at(m, x => x.entry.kind === 'power' && x.entry.actor.name === 'orc');
    assert.ok(heroLine >= 0 && orcLine >= 0);
    assert.ok(heroLine < orcLine, 'the interrupt, then the attack it interrupted');
  });

  it('an immediate reaction attack after the hit: both attacks land, one entry each', () => {
    const payback: TriggerDef = { when: 'hit', who: 'enemy', actionCost: 'immediateReaction', label: 'Payback Strike', then: { usePower: '$mba' } };
    const r = table({ triggers: [payback] }, { initiativeBonus: 20 });
    const m = hostMirror();
    r.d20(15, 15);
    let events = step(r, m, { type: 'Attack', actorId: 'orc', powerId: powerIdOf(r, 'orc'), targetIds: ['hero'] });
    for (let i = 0; i < 4; i++) {
      const d = r.state.pendingDecisions.find(x => x.forId === 'hero');
      if (!d) break;
      events = step(r, m, d.kind === 'reaction'
        ? { type: 'Interrupt', actorId: 'hero', decisionId: d.id, powerId: d.options[0].powerId }
        : { type: 'DeclineReaction', actorId: 'hero', decisionId: d.id });
    }
    void events;
    assert.equal(m.all.filter(e => e.body.type === 'AttackResolved').length, 2, 'the orc swung, and the hero paid it back');
    assertEveryResolutionLogged(m);
  });

  it('an opportunity attack, taken from its window mid-move', () => {
    const r = table({}, { initiativeBonus: 20, speed: 6 });
    const m = hostMirror();
    // The orc walks away from the hero without shifting.
    r.d20(15);
    step(r, m, { type: 'Move', actorId: 'orc', path: [cell(4, 2), cell(5, 2)], mode: 'walk' });
    const d = r.state.pendingDecisions.find(x => x.kind === 'opportunityAttack' && x.forId === 'hero');
    assert.ok(d, 'the hero is offered the opportunity attack');
    step(r, m, { type: 'TakeOA', actorId: 'hero', decisionId: d.id });
    assertEveryResolutionLogged(m);
    const entry = m.drafts.find(x => x.entry.kind === 'power' && x.entry.power)!;
    assert.match(entry.entry.power!.name, /^Opportunity attack: /);
    // The provoke itself is a `power` line with a sentence and nothing else — the log panel printed it as the
    // actor's bare name until 0.8.317 (utils/combatLogLine.ts prints the sentence).
    const provoke = m.drafts.find(x => x.entry.kind === 'power' && !x.entry.power && /provokes an opportunity attack/.test(x.entry.note ?? ''));
    assert.ok(provoke, 'the provoke is on the log as a sentence');
    assert.equal(provoke.entry.targets, undefined);
  });
});

// ── Zones, auras, secondaries, ongoing ────────────────────────────────────────────────

const flameLash = (): PowerDef => power({
  id: 'pw-lash', name: 'Flame Lash', keywords: ['fire'],
  area: { kind: 'melee', reach: 10 }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ref', bonus: 20, kind: 'melee' },
  hit: [{ kind: 'damage', damage: { flat: 6, type: ['fire'] } }],
});

describe('attacks that come from an area, a follow-up or a turn tick', () => {
  it('a zone that attacks whoever starts its turn inside', () => {
    const zoneEffects: ZoneEffects = { onStartTurn: [{ kind: 'secondaryAttack', power: flameLash(), who: 'target' }], filter: 'enemy' };
    const zone = power({
      id: 'pw-zone', name: 'Burning Ground', usage: { kind: 'daily' }, keywords: ['zone', 'fire'],
      area: { kind: 'areaBurst', size: 1, within: 10 }, targets: { count: 'each', filter: 'enemy' },
      effect: [{ kind: 'zone', label: 'Burning Ground', shape: { kind: 'areaBurst', size: 1, within: 10 }, duration: 'encounter', effects: zoneEffects }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 60, powers: [zone] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ] }));
    r.start();
    const m = hostMirror();
    step(r, m, { type: 'UsePower', actorId: 'hero', powerId: 'pw-zone', origin: cell(6, 5) });
    r.d20(15);
    stepEnd(r, m); // the orc's turn starts inside the zone
    assert.ok(m.all.some(e => e.body.type === 'AttackResolved'), 'the zone attacked');
    assertEveryResolutionLogged(m);
  });

  it('an aura that attacks whoever ends its turn inside', () => {
    const aura = power({
      id: 'pw-aura', name: 'Searing Presence', kind: 'utility', action: 'minor', usage: { kind: 'daily' },
      area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [{ kind: 'aura', radius: 2, duration: 'encounter', label: 'Searing Presence', effects: { onEndTurn: [{ kind: 'secondaryAttack', power: flameLash(), who: 'target' }], filter: 'enemy' } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 60, powers: [aura] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ] }));
    r.start();
    const m = hostMirror();
    step(r, m, { type: 'UsePower', actorId: 'hero', powerId: 'pw-aura' });
    stepUntil(r, m, 'orc');
    r.d20(15);
    stepEnd(r, m); // the orc's turn ends inside the aura
    assert.ok(m.all.some(e => e.body.type === 'AttackResolved'), 'the aura attacked');
    assertEveryResolutionLogged(m);
  });

  it('a secondary attack rides the same power', () => {
    const second = power({
      id: 'pw-second', name: 'Follow-Through', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'fort', bonus: 7, kind: 'melee' }, hit: [{ kind: 'damage', damage: { flat: 4, type: [] } }],
    });
    const card = power({
      id: 'pw-card', name: 'Driving Blow', keywords: ['weapon'], area: { kind: 'melee', reach: 1, weapon: true },
      targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus: 7, kind: 'melee', weapon: true },
      hit: [{ kind: 'damage', damage: { dice: '1d8+4', type: [] } }], secondary: second,
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 60, powers: [card] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    const m = hostMirror();
    r.d20(15, 15);
    step(r, m, { type: 'Attack', actorId: 'hero', powerId: 'pw-card', targetIds: ['orc'] });
    assert.equal(m.all.filter(e => e.body.type === 'AttackResolved').length, 2, 'the primary and the secondary both rolled');
    const refs = new Set<string>();
    for (const d of m.drafts) for (const t of d.dmPrivate?.targets ?? []) if (t.ref) refs.add(t.ref);
    for (const e of m.all) {
      if (e.body.type === 'AttackResolved') assert.ok([...refs].some(x => x.startsWith(`${e.body.attackId}#`)), 'each roll has a row');
    }
  });

  it('ongoing damage is not an attack, but it is still a line', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 60 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ] }));
    r.start();
    const m = hostMirror();
    step(r, m, { type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'ongoing', amount: 5, damageType: 'fire', duration: 'saveEnds' }, sourceId: 'hero' });
    stepEnd(r, m); // the orc's turn starts: the tick
    const tick = m.all.find(e => e.body.type === 'OngoingTicked');
    assert.ok(tick, 'the ongoing damage ticked');
    assert.ok(m.drafts.some(d => d.entry.kind === 'ongoing' || (d.entry.targets ?? []).some(t => t.damage?.total === 5)),
      'the tick is on the log');
  });
});

// ── The mirror never loses a batch to one event it cannot read ────────────────────────

describe('a projection that throws costs only what threw', () => {
  it('one unreadable event does not take the batch\'s attack with it', () => {
    const r = table();
    const m = hostMirror();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: powerIdOf(r, 'hero'), targetIds: ['orc'] });
    // A poisoned event: a condition whose kind lookup throws when described.
    const poisoned = {
      seq: 99_999, round: 1,
      body: { type: 'ConditionApplied', targetId: 'orc', sourceId: 'hero', get kind(): string { throw new Error('unreadable'); }, label: 'x', duration: { kind: 'saveEnds' } },
    } as unknown as EncounterEvent;
    assert.throws(() => combatLogFromEvents(r.state, [...events, poisoned], { side: 'party' }), 'the plain projection throws on the whole batch');
    const errors: unknown[] = [];
    const drafts = combatLogFromEventsSafely(r.state, [...events, poisoned], { side: 'party' }, e => errors.push(e));
    assert.ok(errors.length >= 1, 'the throw is reported');
    const entry = drafts.find(d => d.entry.kind === 'power');
    assert.ok(entry, 'the attack in the same batch still reaches the log');
    assert.equal(entry.entry.targets![0].outcome, 'hit');
  });

  it('a retry does not count a swing twice', () => {
    const r = table({ powers: [twinStrike()] });
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-twin', targetIds: ['orc'] });
    const poisoned = { seq: 99_998, round: 1, body: { type: 'Healed', get targetId(): string { throw new Error('unreadable'); } } } as unknown as EncounterEvent;
    const facts = new Map<string, { opportunity?: boolean; powerName?: string; swings?: number }>();
    const drafts = combatLogFromEventsSafely(r.state, [...events, poisoned], { side: 'party', attackFacts: facts });
    const entry = drafts.find(d => d.entry.kind === 'power')!;
    const id = ev(events, 'AttackDeclared').attackId;
    assert.deepEqual(entry.entry.targets!.map(t => t.ref), [`${id}#0`, `${id}#1`], 'the refs start at #0 on the retry too');
    assert.equal(facts.get(id)?.swings, 2);
  });
});

// ── An unseen attacker's dice stay with the DM (0.8.317 review) ─────────────────────────

describe('an attacker the table cannot see keeps its damage dice off the public row', () => {
  // A hand-built state: the lurker has not been seen by the party, the hero has.
  const combatant = (id: string, name: string, side: 'party' | 'enemy', kind: 'pc' | 'monster', seenBy: string[]) => ({
    id, name, side, kind,
    status: { seenBy, hidden: false, dead: false, removed: false, dying: false, stable: false, deathFailures: 0, alerted: true },
    powers: [], marks: {}, conditions: [], history: {}, usage: {}, actions: {},
  }) as unknown as EncounterState['combatants'][string];
  const state = {
    combatants: {
      hero: combatant('hero', 'Aelar', 'party', 'pc', ['party', 'enemy']),
      lurker: combatant('lurker', 'Dark Stalker', 'enemy', 'monster', ['enemy']),
      seen: combatant('seen', 'Goblin Cutter', 'enemy', 'monster', ['party', 'enemy']),
    },
    objects: {}, conjurations: [],
  } as unknown as EncounterState;
  let seq = 0;
  const e = (body: Record<string, unknown>): EncounterEvent => ({ seq: ++seq, round: 2, body } as unknown as EncounterEvent);
  const intake = { initial: 7, tempAbsorbed: 0, resisted: 0, vulnerable: 0, halved: 0 };
  const swing = (attackId: string, attackerId: string) => [
    e({ type: 'AttackDeclared', attackId, attackerId, powerId: 'claw', powerName: 'Claw', targetIds: ['hero'], kind: 'melee', vs: 'ac' }),
    e({ type: 'RollMade', kind: 'damage', combatantId: attackerId, expr: '1d8+3', breakdown: [], value: 7, dice: [4], attackId, label: 'Claw' }),
    e({ type: 'AttackResolved', attackId, attackerId, targetId: 'hero', powerId: 'claw', natural: 15, total: 22, vsDefense: 'ac', defenseValue: 18, outcome: 'hit', terms: [] }),
    e({ type: 'DamageApplied', attackId, targetId: 'hero', sourceId: attackerId, amount: 7, damageType: [], intake, hpAfter: 30, tempAfter: 0, bloodied: false, dropped: false }),
  ];

  it('the public row carries the total; the dice move to the DM math', () => {
    const [draft] = combatLogFromEvents(state, swing('atk-d', 'lurker'), { side: 'party' });
    assert.equal(draft.entry.actor.hidden, true);
    assert.equal(draft.entry.targets![0].damage!.total, 7, 'the table still hears the 7');
    assert.equal(draft.entry.targets![0].roll, undefined, 'but not the unseen attacker\'s "1d8+3 → [4] = 7"');
    assert.equal(draft.dmPrivate!.targets[0].roll, '1d8+3 → [4] = 7', 'the DM reads it with the rest of the math');
  });

  it('a seen attacker\'s dice stay on the public row, as before', () => {
    const [draft] = combatLogFromEvents(state, swing('atk-s', 'seen'), { side: 'party' });
    assert.equal(draft.entry.targets![0].roll, '1d8+3 → [4] = 7');
    assert.equal(draft.dmPrivate!.targets[0].roll, undefined);
  });
});
