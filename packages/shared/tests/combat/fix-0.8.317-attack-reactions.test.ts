/**
 * 0.8.317 (round 2) — which `attacked`-family reactions answer per swing, and which answer once per attack.
 *
 * 0.8.307 moved `enemyAttacksOther` ("makes an attack that doesn't include it as a target") to fire ONCE from the
 * tail of the attack. The audit of what still fires inside the per-target loop:
 *
 *  - `attacked` / `allyAttacked` / `targetedByRanged` interrupts, the hit and miss passes, `afterAttack`: per SWING,
 *    and correctly so. RC p.195 (Immediate Action): "An immediate reaction waits for its trigger to finish, not
 *    necessarily for the action that contains the trigger to finish" — the elder dragon's two claw rolls, where the
 *    fighter answers the FIRST hit. That is the documented Schema 18 decision and it stands.
 *  - "An enemy attacks your ally" had no reaction pass at all (the interrupt pass only), so an immediate REACTION on
 *    it could never be taken — it answers the same swing now.
 *  - The prints that are about the WHOLE attack — "An enemy within 5 squares of you makes an attack" (Chastisement),
 *    "… attacks one or more of your allies" (Call for Vigilance) — read as `attacked`, i.e. per swing and only when
 *    the owner was a target. They are `attackMade` now: once per use, after every target, whoever was targeted.
 *  - The two whole-attack events (`attackMade`, `enemyAttacksOther`) fired only at the tail, in the reaction phase,
 *    where an immediate INTERRUPT cannot be taken — so "An enemy adjacent to you makes an attack" (Calm Before the
 *    Storm, an interrupt) and "… an attack that does not include you as a target" (Demand Respect, Price of
 *    Cowardice) never fired. Their interrupts answer once before the first roll now, as the mark's interrupt does.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.317-attack-reactions.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { arena, encounter, evs, monster, pc, power, runner, type PowerDef } from './harness.js';
import type { EncounterEvent, TriggerDef } from '../../src/combat/types.js';

/** A reaction card whose response is a harmless, visible note-free effect: +1 temp hp on its owner. */
function reactionCard(name: string, trigger: Omit<TriggerDef, 'then' | 'actionCost' | 'label' | 'auto'>): PowerDef {
  return power({
    id: `pw-${name.toLowerCase().replace(/[^a-z]+/g, '-')}`, name, kind: 'utility', action: 'immediateReaction',
    usage: { kind: 'atWill' }, area: { kind: 'personal' } as never, targets: { count: 'one', filter: 'self' },
    effect: [{ kind: 'heal', tempHp: 1, who: 'self' }],
    trigger: { ...trigger, then: { effects: [{ kind: 'heal', tempHp: 1, who: 'self' }] }, actionCost: 'immediateReaction', label: name, auto: true },
  });
}

/** An enemy burst that attacks everyone around it. */
const burst: PowerDef = power({
  id: 'pw-burst', name: 'Stomp', area: { kind: 'closeBurst', size: 2 }, targets: { count: 'each', filter: 'enemy' },
  attack: { vs: 'ref', bonus: 5, kind: 'close' }, hit: [{ kind: 'damage', damage: { flat: 2, type: [] } }],
});
/** An enemy card that rolls twice against one creature (the claw example). */
const claws: PowerDef = power({
  id: 'pw-claws', name: 'Claws', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy', attacksPerTarget: 2 },
  attack: { vs: 'ac', bonus: 5, kind: 'melee' }, hit: [{ kind: 'damage', damage: { flat: 2, type: [] } }],
});

const firedLabels = (events: EncounterEvent[], label: string) => evs(events, 'TriggerFired').filter(e => e.label === label).length;
const seqOf = (events: EncounterEvent[], pred: (e: EncounterEvent) => boolean): number[] => events.filter(pred).map(e => e.seq);

describe('0.8.317 (round 2) — the grammar reads the whole-attack prints as `attackMade`', () => {
  it('"makes an attack" and "attacks one or more of your allies" are the whole attack', () => {
    const made = parseTriggerText('An enemy within 5 squares of you makes an attack');
    assert.equal(made?.when, 'attackMade');
    assert.equal(made?.who, 'enemy');
    assert.equal(made?.filter?.range, 5);
    const allies = parseTriggerText('An enemy within 5 squares of you attacks one or more of your allies.');
    assert.equal(allies?.when, 'attackMade');
    assert.equal(allies?.filter?.range, 5);
    assert.equal(allies?.filter?.targetsIncludeAlly, true);
  });

  it('"attacks your ally" is the ally\'s event, measured to the attacker', () => {
    const t = parseTriggerText('An enemy attacks your ally');
    assert.equal(t?.when, 'allyAttacked');
    const ranged = parseTriggerText('An enemy within 3 squares of you attacks your ally.');
    assert.equal(ranged?.when, 'allyAttacked');
    assert.equal(ranged?.filter?.range, 3);
  });

  it('the per-swing prints are untouched', () => {
    assert.equal(parseTriggerText('An adjacent enemy attacks you.')?.when, 'attacked');
    assert.equal(parseTriggerText('An enemy makes a melee attack against you')?.when, 'attacked');
    assert.equal(parseTriggerText('An enemy adjacent to you attacks you or your ally with a melee or a close attack')?.when, 'attacked');
    assert.equal(parseTriggerText("An enemy adjacent to the hyena makes an attack that doesn't include it as a target.", 'War Hyena')?.when, 'enemyAttacksOther');
  });
});

describe('0.8.317 (round 2) — when each reaction answers', () => {
  function table(watcher: PowerDef, atk: PowerDef = burst) {
    return runner(encounter({ battlefield: arena(16, 16), combatants: [
      monster('brute', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 20, maxHp: 80, powers: [atk] }),
      pc('watcher', { pos: { x: 9, y: 6, elev: 0 }, initiativeBonus: 5, maxHp: 40, powers: [watcher] }),
      pc('allyA', { pos: { x: 7, y: 6, elev: 0 }, initiativeBonus: 4, maxHp: 40 }),
      pc('allyB', { pos: { x: 5, y: 6, elev: 0 }, initiativeBonus: 3, maxHp: 40 }),
    ] }));
  }

  it('Call for Vigilance ("attacks one or more of your allies") answers ONCE, after both allies are rolled', () => {
    const vigil = reactionCard('Vigil', parseTriggerText('An enemy within 5 squares of you attacks one or more of your allies.')!);
    const r = table(vigil);
    r.start();
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'brute', powerId: 'pw-burst', targetIds: ['allyA', 'allyB'] });
    assert.equal(firedLabels(events, 'Vigil'), 1, 'once for the whole burst');
    const resolved = seqOf(events, e => e.body.type === 'AttackResolved');
    const fired = seqOf(events, e => e.body.type === 'TriggerFired' && (e.body as { label: string }).label === 'Vigil');
    assert.equal(resolved.length, 2);
    assert.ok(fired[0] > Math.max(...resolved), 'after every target has resolved');
  });

  it('"makes an attack" answers an attack that did not target the watcher at all', () => {
    const chastise = reactionCard('Chastise', parseTriggerText('An enemy within 5 squares of you makes an attack')!);
    const r = table(chastise);
    r.start();
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'brute', powerId: 'pw-burst', targetIds: ['allyA', 'allyB'] });
    assert.equal(firedLabels(events, 'Chastise'), 1);
  });

  it('an "attacks your ally" REACTION is taken now (it had no reaction pass), right after that swing', () => {
    const avenge = reactionCard('Avenge', parseTriggerText('An enemy attacks your ally')!);
    const r = table(avenge);
    r.start();
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'brute', powerId: 'pw-burst', targetIds: ['allyA', 'allyB'] });
    assert.equal(firedLabels(events, 'Avenge'), 1, 'one immediate action per round: the first ally\'s swing takes it');
    const resolved = seqOf(events, e => e.body.type === 'AttackResolved');
    const fired = seqOf(events, e => e.body.type === 'TriggerFired' && (e.body as { label: string }).label === 'Avenge');
    assert.ok(fired[0] > resolved[0] && fired[0] < resolved[1], 'it answers the swing that triggered it (RC p.195)');
  });

  it('an INTERRUPT on "makes an attack" (Calm Before the Storm) answers once, before the first roll', () => {
    // An immediate interrupt cannot be taken at the tail (the reaction phase) — without its own pass it would never
    // fire at all, where as `attacked` it had fired (only on a swing at its owner). It answers the whole attack once,
    // before anything is rolled, the way the mark's interrupt does.
    const t = parseTriggerText('An enemy adjacent to you makes an attack.')!;
    assert.equal(t.when, 'attackMade');
    const calm = power({
      id: 'pw-calm', name: 'Calm', kind: 'utility', action: 'immediateInterrupt',
      usage: { kind: 'atWill' }, area: { kind: 'personal' } as never, targets: { count: 'one', filter: 'self' },
      effect: [{ kind: 'heal', tempHp: 1, who: 'self' }],
      trigger: { ...t, then: { effects: [{ kind: 'heal', tempHp: 1, who: 'self' }] }, actionCost: 'immediateInterrupt', label: 'Calm', auto: true },
    });
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      monster('brute', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 20, maxHp: 80, powers: [burst] }),
      pc('watcher', { pos: { x: 7, y: 7, elev: 0 }, initiativeBonus: 5, maxHp: 40, powers: [calm] }),
      pc('allyA', { pos: { x: 7, y: 6, elev: 0 }, initiativeBonus: 4, maxHp: 40 }),
      pc('allyB', { pos: { x: 5, y: 6, elev: 0 }, initiativeBonus: 3, maxHp: 40 }),
    ] }));
    r.start();
    r.d20(15, 15, 15);
    const events = r.do({ type: 'Attack', actorId: 'brute', powerId: 'pw-burst' });
    const fired = seqOf(events, e => e.body.type === 'TriggerFired' && (e.body as { label: string }).label === 'Calm');
    const resolved = seqOf(events, e => e.body.type === 'AttackResolved');
    assert.equal(fired.length, 1, 'once for the whole burst');
    assert.ok(resolved.length >= 2);
    assert.ok(fired[0] < Math.min(...resolved), 'before the first roll');
  });

  it('an INTERRUPT on "an attack that does not include you" (Demand Respect) fires, before the roll', () => {
    // `enemyAttacksOther` (0.8.307) fired only at the tail, in the reaction phase: its REACTIONS (War Hyena) answered,
    // its interrupts (Demand Respect, Price of Cowardice, Judgment's Levy) never could.
    const t = parseTriggerText('An enemy makes an attack that does not include you as a target')!;
    assert.equal(t.when, 'enemyAttacksOther');
    const respect = power({
      id: 'pw-respect', name: 'Respect', kind: 'utility', action: 'immediateInterrupt',
      usage: { kind: 'atWill' }, area: { kind: 'personal' } as never, targets: { count: 'one', filter: 'self' },
      effect: [{ kind: 'heal', tempHp: 1, who: 'self' }],
      trigger: { ...t, then: { effects: [{ kind: 'heal', tempHp: 1, who: 'self' }] }, actionCost: 'immediateInterrupt', label: 'Respect', auto: true },
    });
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      monster('brute', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 20, maxHp: 80, powers: [claws] }),
      pc('watcher', { pos: { x: 9, y: 6, elev: 0 }, initiativeBonus: 5, maxHp: 40, powers: [respect] }),
      pc('allyA', { pos: { x: 7, y: 6, elev: 0 }, initiativeBonus: 4, maxHp: 40 }),
    ] }));
    r.start();
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'brute', powerId: 'pw-claws', targetIds: ['allyA'] });
    const fired = seqOf(events, e => e.body.type === 'TriggerFired' && (e.body as { label: string }).label === 'Respect');
    const resolved = seqOf(events, e => e.body.type === 'AttackResolved');
    assert.equal(fired.length, 1, 'once for the whole attack (two claw rolls)');
    assert.ok(fired[0] < Math.min(...resolved), 'before the first roll');
    // …and never when the watcher is one of the targets.
    const r2 = runner(encounter({ battlefield: arena(16, 16), combatants: [
      monster('brute', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 20, maxHp: 80, powers: [claws] }),
      pc('watcher', { pos: { x: 7, y: 6, elev: 0 }, initiativeBonus: 5, maxHp: 40, powers: [respect] }),
    ] }));
    r2.start();
    r2.d20(15, 15);
    const events2 = r2.do({ type: 'Attack', actorId: 'brute', powerId: 'pw-claws', targetIds: ['watcher'] });
    assert.equal(firedLabels(events2, 'Respect'), 0);
  });

  it('an "attacks you" reaction still answers the FIRST of two rolls, not the end of the power (Schema 18)', () => {
    const riposte = reactionCard('Riposte', parseTriggerText('An adjacent enemy attacks you.')!);
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      monster('brute', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 20, maxHp: 80, powers: [claws] }),
      pc('watcher', { pos: { x: 7, y: 6, elev: 0 }, initiativeBonus: 5, maxHp: 40, powers: [riposte] }),
    ] }));
    r.start();
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'brute', powerId: 'pw-claws', targetIds: ['watcher'] });
    const resolved = seqOf(events, e => e.body.type === 'AttackResolved');
    const fired = seqOf(events, e => e.body.type === 'TriggerFired' && (e.body as { label: string }).label === 'Riposte');
    assert.equal(fired.length, 1);
    assert.equal(resolved.length, 2, 'both claw rolls are made');
    assert.ok(fired[0] > resolved[0] && fired[0] < resolved[1], 'between the two rolls');
  });
});
