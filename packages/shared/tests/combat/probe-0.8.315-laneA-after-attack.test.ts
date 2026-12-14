/**
 * Lane A adversarial probes, 0.8.315 item 1 — `afterAttack` (Guardian's Counter's "After the attack is
 * resolved, …" clause). Extends fix-0.8.315-after-attack.test.ts, which already covers: the compiler wrapper,
 * the untouched sibling cards, an automatic seat's full take, a manual seat's decline (queue empties), and the
 * out-of-reach withholding. This file goes after what that one does not: taking the offer through a SEAT
 * (not auto), a LAPSED window, a burst that also hits a second ally, the attacker dying to someone else's
 * interrupt before the clause runs, the encounter ending from the clause's own kill, and three of the other
 * ten cards pulled from prod.
 *
 * Run: npx tsx --test packages/shared/tests/combat/probe-0.8.315-laneA-after-attack.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, evs, mba, monster, pc, power, runner } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import type { Command, EncounterEvent, PowerDef, TriggerDef } from '../../src/combat/index.js';

function compile(name: string, fields: Record<string, string>, level: number, className: string): PowerDef {
  const input = {
    id: `pw-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name,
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
  return (compilePcPower(input, { level, abilities: { str: 16, con: 12, dex: 16, int: 10, wis: 14, cha: 10 }, className } as never) as { def: PowerDef }).def;
}

/** The prod card, verbatim (https://heroic4e.com/api/entries/464a3849-8270-45e4-b361-a851f3d0f048). */
const GUARDIANS_COUNTER: Record<string, string> = {
  Level: '1',
  Effect: 'You and the ally shift up to 2 squares as a free action, swapping positions. You become the target of the triggering attack, in place of the ally. After the attack is resolved, you can make a basic attack against the attacker.',
  Trigger: 'An ally within 2 squares of you is hit by an attack and you are not included in the attack.',
  Keywords: 'Martial', 'Power Type': 'Attack', 'Action Type': 'Immediate Interrupt',
  'Attack Type': 'Close burst 2', 'Power Usage': 'Encounter',
};

function firstAt(events: EncounterEvent[], pred: (e: EncounterEvent) => boolean): number {
  return events.findIndex(pred);
}

// ── (a) a SEAT takes the offer ───────────────────────────────────────────────────────────────────────────

describe('0.8.315 probe — a seat TAKES the offered counter (not the lane\'s own decline)', () => {
  function table(): ReturnType<typeof runner> {
    const def = compile("Guardian's Counter", GUARDIANS_COUNTER, 3, 'fighter');
    const glint = pc('glint', {
      name: 'Glint', level: 3, powers: [mba(8, '1d8+3'), def], pos: cell(3, 3),
      controller: 'player:p1', defenses: { ac: 14, fort: 16, ref: 13, will: 12 },
    });
    const vultryx = pc('vultryx', { name: 'Vultryx', level: 3, powers: [mba(8)], pos: cell(4, 3), controller: 'host', defenses: { ac: 14, fort: 14, ref: 13, will: 12 } });
    const barulg = monster('barulg', {
      name: 'Barulg', pos: cell(5, 3), maxHp: 60,
      powers: [power({
        name: 'Quills', kind: 'attack', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
        attack: { vs: 'ac', bonus: 5, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }],
      })],
    });
    const r = runner(encounter({
      battlefield: arena(14, 14), combatants: [glint, vultryx, barulg],
      options: { autoPlayerReactions: false },
    }));
    r.start(); r.untilTurn('barulg');
    return r;
  }

  it('take it: the guardian\'s MBA is declared against the attacker, after the triggering swing resolves', () => {
    const r = table();
    r.d20(15, 18); r.die(8, 5, 5);
    const opened = evs(r.do({ type: 'UsePower', actorId: 'barulg', powerId: r.at('barulg').powers[0].def.id, targetIds: ['vultryx'] } as Command), 'DecisionOpened').map(x => x.decision);
    const reaction = opened.find(d => (d.kind === 'reaction' || d.kind === 'attackHit') && d.forId === 'glint')!;
    const cardId = r.at('glint').powers[1].def.id;
    const after = r.do({ type: 'Interrupt', actorId: 'glint', decisionId: reaction.id, powerId: cardId } as Command);
    const resolvedAt = firstAt(after, e => e.body.type === 'AttackResolved');
    assert.ok(resolvedAt >= 0, 'the triggering swing resolved as part of taking the interrupt');
    const offer = evs(after, 'DecisionOpened').map(x => x.decision).find(d => d.kind === 'chooseEffect' && d.forId === 'glint');
    assert.ok(offer && offer.kind === 'chooseEffect', 'the counter is offered, not auto-taken, for a seated guardian');
    const barulgHpBefore = r.at('barulg').hp;
    const taken = r.do({ type: 'ChooseEffect', actorId: 'glint', decisionId: offer!.id, option: '0' } as Command);
    const counter = evs(taken, 'AttackDeclared').find(x => x.attackerId === 'glint');
    assert.ok(counter, `expected glint's MBA to be declared: ${JSON.stringify(evs(taken, 'AttackDeclared'))}`);
    assert.deepEqual(counter!.targetIds, ['barulg']);
    assert.ok(r.at('barulg').hp < barulgHpBefore, 'and it landed on the attacker');
  });

  it('a lapsed window TAKES the offer — matches the printed defaultChoice \'first\' (the first branch is the swing, not Decline)', () => {
    const r = table();
    r.d20(15, 18); r.die(8, 5, 5);
    const opened = evs(r.do({ type: 'UsePower', actorId: 'barulg', powerId: r.at('barulg').powers[0].def.id, targetIds: ['vultryx'] } as Command), 'DecisionOpened').map(x => x.decision);
    const reaction = opened.find(d => (d.kind === 'reaction' || d.kind === 'attackHit') && d.forId === 'glint')!;
    const cardId = r.at('glint').powers[1].def.id;
    const after = r.do({ type: 'Interrupt', actorId: 'glint', decisionId: reaction.id, powerId: cardId } as Command);
    const offer = evs(after, 'DecisionOpened').map(x => x.decision).find(d => d.kind === 'chooseEffect' && d.forId === 'glint')!;
    assert.equal((offer as { defaultChoice?: string }).defaultChoice, 'first', 'the window itself carries the printed default');
    const barulgHpBefore = r.at('barulg').hp;
    // The harness's own way to simulate a lapsed window: `ResolveDecision` as the host, same as `armDeadline` fires.
    const lapsed = r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: offer.id } as Command);
    const resolved = evs(lapsed, 'DecisionResolved').find(x => x.decisionId === offer.id)!;
    assert.equal((resolved as { byTimeout?: boolean }).byTimeout, true);
    const counter = evs(lapsed, 'AttackDeclared').find(x => x.attackerId === 'glint');
    assert.ok(counter, `a lapsed 'first' should TAKE the swing, not decline it: ${JSON.stringify(evs(lapsed, 'AttackDeclared'))}`);
    assert.ok(r.at('barulg').hp < barulgHpBefore, 'and the attacker actually took it');
  });
});

// ── (d) a burst that also hits a second PC ──────────────────────────────────────────────────────────────

describe('0.8.315 probe — the triggering attack is a burst catching TWO allies', () => {
  it('the counter fires between the two targets\' slots, not after the whole burst', () => {
    // Barulg's burst (size 1) centered on itself catches vultryx and kestrel; glint stands outside the burst
    // (distance 3) but within 2 squares of vultryx, so Guardian's Counter's own range filter is satisfied and
    // glint is never itself a target — exactly the trigger's requirement.
    const def = compile("Guardian's Counter", GUARDIANS_COUNTER, 3, 'fighter');
    const glint = pc('glint', {
      name: 'Glint', level: 3, powers: [mba(30, '1d8+3'), def], pos: cell(3, 3),
      controller: 'host', defenses: { ac: 30, fort: 16, ref: 13, will: 12 },
    });
    const vultryx = pc('vultryx', { name: 'Vultryx', level: 3, powers: [mba(8)], pos: cell(5, 3), controller: 'host', defenses: { ac: 5, fort: 14, ref: 13, will: 12 } });
    const kestrel = pc('kestrel', { name: 'Kestrel', level: 3, powers: [mba(8)], pos: cell(7, 3), controller: 'host', defenses: { ac: 5, fort: 14, ref: 13, will: 12 } });
    const barulg = monster('barulg', {
      name: 'Barulg', pos: cell(6, 3), maxHp: 60,
      powers: [power({
        name: 'Quills Burst', kind: 'attack', area: { kind: 'closeBurst', size: 1 }, targets: { count: 'each', filter: 'enemy' },
        attack: { vs: 'ac', bonus: 30, kind: 'close' }, hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }],
      })],
    });
    const r = runner(encounter({
      battlefield: arena(14, 14), combatants: [glint, vultryx, kestrel, barulg],
      options: { autoPlayerReactions: true },
    }));
    r.start(); r.untilTurn('barulg');
    r.d20(15, 15, 18); r.die(8, 5, 5, 5, 5);
    const events = r.do({ type: 'Attack', actorId: 'barulg', powerId: r.at('barulg').powers[0].def.id } as Command);
    const redirected = evs(events, 'AttackRedirected');
    assert.equal(redirected.length, 1, 'exactly one of the two hit slots was redirected (vultryx\'s)');
    assert.equal(redirected[0].toId, 'glint');
    // Only the BURST's own two slots (attackerId barulg) — glint's nested counter-attack (a separate attackId)
    // emits its own AttackResolved too, so filtering by type alone over-counts.
    const resolvedIdx = events.map((e, i) => ({ e, i }))
      .filter(x => x.e.body.type === 'AttackResolved' && (x.e.body as { attackerId: string }).attackerId === 'barulg')
      .map(x => x.i);
    assert.equal(resolvedIdx.length, 2, `expected two AttackResolved from the burst itself: ${JSON.stringify(evs(events, 'AttackResolved'))}`);
    const counterIdx = firstAt(events, e => e.body.type === 'AttackDeclared' && e.body.attackerId === 'glint');
    assert.ok(counterIdx >= 0, 'the guardian\'s counter MBA was declared');
    // The finding: the deferred clause runs inside the per-target loop's own 'reaction' stage, so it lands
    // AFTER the first (redirected) target's AttackResolved but BEFORE the second target's — not after the
    // whole multi-target use finishes, which "after the attack is resolved" could also plausibly mean.
    assert.ok(counterIdx > resolvedIdx[0], `expected the counter after the first AttackResolved (#${resolvedIdx[0]}), got #${counterIdx}`);
    assert.ok(counterIdx < resolvedIdx[1], `expected the counter BEFORE the second target's AttackResolved (#${resolvedIdx[1]}), got #${counterIdx} — ` +
      'if this fails, the queue is now drained once per USE rather than once per per-target reaction stage');
    assert.ok(r.at('kestrel').hp < r.at('kestrel').maxHp, 'and kestrel still took its own hit from the same burst');
  });
});

// ── (e) the attacker dies to a DIFFERENT interrupt before the deferred clause runs ─────────────────────

describe('0.8.315 probe — the attacker dies mid-resolution, before the deferred clause is due', () => {
  it('no crash, no swing at a corpse, the queue empties with a refusal note', () => {
    const def = compile("Guardian's Counter", GUARDIANS_COUNTER, 3, 'fighter');
    const glint = pc('glint', {
      name: 'Glint', level: 3, powers: [mba(8, '1d8+3'), def], pos: cell(3, 3),
      controller: 'host', defenses: { ac: 14, fort: 16, ref: 13, will: 12 },
    });
    const vultryx = pc('vultryx', { name: 'Vultryx', level: 3, powers: [mba(8)], pos: cell(4, 3), controller: 'host', defenses: { ac: 14, fort: 14, ref: 13, will: 12 } });
    // A third ally with a Vengeful-Curse-style retaliation ("When an enemy hits an ally, that enemy takes 60
    // damage") — a real, compiled shape (compile-feature-triggers.test.ts: "When an enemy hits you, that enemy
    // takes 5 damage" → `{ kind: 'damage', ..., who: 'triggering' }`), here on 'allyHit' instead of 'hit' so it
    // fires from the SAME `fireTriggers` batch as Guardian's Counter's own redirect, before barulg's damage to
    // glint is even applied. Barulg's hp is set low enough that this alone kills it.
    const retaliate: TriggerDef = {
      when: 'allyHit', actionCost: 'immediateInterrupt', label: 'Vengeful Ward',
      then: { effects: [{ kind: 'damage', damage: { dice: '60', type: [], auto: true } }] },
    };
    const sentinel = pc('sentinel', { name: 'Sentinel', level: 3, powers: [mba(8)], pos: cell(6, 4), controller: 'host', triggers: [retaliate] } as never);
    const barulg = monster('barulg', {
      name: 'Barulg', pos: cell(5, 3), maxHp: 10,
      powers: [power({
        name: 'Quills', kind: 'attack', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
        attack: { vs: 'ac', bonus: 5, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }],
      })],
    });
    const r = runner(encounter({
      battlefield: arena(14, 14), combatants: [glint, vultryx, sentinel, barulg],
      options: { autoPlayerReactions: true },
    }));
    r.start(); r.untilTurn('barulg');
    r.d20(15); r.die(8, 5);
    const events = r.do({ type: 'UsePower', actorId: 'barulg', powerId: r.at('barulg').powers[0].def.id, targetIds: ['vultryx'] } as Command);
    assert.ok(r.at('barulg').hp <= 0, `the retaliation killed the attacker mid-resolution (hp ${r.at('barulg').hp})`);
    assert.ok(r.at('barulg').status.dead, 'and it is flagged dead');
    assert.equal(evs(events, 'AttackRedirected').length, 1, 'the redirect (Guardian\'s Counter\'s own half) still happened');
    assert.ok(!evs(events, 'AttackDeclared').some(x => x.attackerId === 'glint'), 'no swing was made at the now-dead attacker');
    assert.equal(r.state.pendingAfterAttack, undefined, 'the queue is empty, not left holding a dead target');
    const refusalNote = evs(events, 'Note').find(n => /gone|dead/i.test(n.text));
    assert.ok(refusalNote, `expected a refusal note explaining the withheld swing: ${JSON.stringify(evs(events, 'Note').map(n => n.text))}`);
  });
});

// ── (h) the encounter ends from the deferred clause's own kill ─────────────────────────────────────────

describe('0.8.315 probe — the deferred clause itself ends the encounter', () => {
  it('pendingAfterAttack is empty once the last enemy falls to the granted counter', () => {
    const def = compile("Guardian's Counter", GUARDIANS_COUNTER, 3, 'fighter');
    const glint = pc('glint', {
      name: 'Glint', level: 3, powers: [mba(30, '9d8+30'), def], pos: cell(3, 3),
      controller: 'host', defenses: { ac: 14, fort: 16, ref: 13, will: 12 },
    });
    const vultryx = pc('vultryx', { name: 'Vultryx', level: 3, powers: [mba(8)], pos: cell(4, 3), controller: 'host', defenses: { ac: 14, fort: 14, ref: 13, will: 12 } });
    // The sole enemy: low enough hp that the counter's own swing (guaranteed hit, forced max damage) finishes it.
    const barulg = monster('barulg', {
      name: 'Barulg', pos: cell(5, 3), maxHp: 5,
      powers: [power({
        name: 'Quills', kind: 'attack', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
        attack: { vs: 'ac', bonus: 5, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }],
      })],
    });
    const r = runner(encounter({
      battlefield: arena(14, 14), combatants: [glint, vultryx, barulg],
      options: { autoPlayerReactions: true },
    }));
    r.start(); r.untilTurn('barulg');
    r.d20(15, 18); r.die(8, 5, 8);
    const events = r.do({ type: 'UsePower', actorId: 'barulg', powerId: r.at('barulg').powers[0].def.id, targetIds: ['vultryx'] } as Command);
    assert.ok(r.at('barulg').status.dead, 'the counter killed the sole enemy');
    const ended = evs(events, 'EncounterEnded');
    assert.equal(ended.length, 1, `expected the encounter to end: ${JSON.stringify(events.map(e => e.body.type))}`);
    assert.equal(ended[0].outcome, 'victory');
    assert.equal(r.state.pendingAfterAttack, undefined, 'the queue is empty when the encounter ends via the clause\'s own kill');
  });
});

// ── (f) three of the other ten cards, pulled verbatim from prod ────────────────────────────────────────

describe('0.8.315 probe — three more of the twelve cards that print the clause', () => {
  it('Mantis Dodge (ID_FMP_POWER_16550): the deferred jump is wrapped and optional; the no-OA qualifier is a separate top-level effect', () => {
    const MANTIS_DODGE: Record<string, string> = {
      Level: '6', 'Power Usage': 'Encounter', 'Action Type': 'Immediate Interrupt', 'Attack Type': 'Personal',
      'Power Type': 'Utility', Keywords: '',
      Trigger: 'You take damage from an area attack or a ranged attack against AC or Reflex.',
      Effect: 'You take only half damage from the triggering attack. After the attack is resolved, you can jump up to half your speed. This movement does not provoke opportunity attacks.',
    };
    const def = compile('Mantis Dodge', MANTIS_DODGE, 6, 'fighter');
    const wrap = def.effect.find(e => e.kind === 'afterTriggeringAttack');
    assert.ok(wrap && wrap.kind === 'afterTriggeringAttack', `expected an afterAttack wrapper: ${JSON.stringify(def.effect)}`);
    // Unlike Guardian's Counter, the wrapper ITSELF is not marked optional here — because the "you can jump"
    // is already read as an optional MOVE by the move grammar (`{ kind: 'move', ..., optional: true }`), and
    // the compiler deliberately does not ask twice (compilePcPower.ts ~2046: "An effect that already carries
    // its own `optional` … is not asked twice: the wrapper leaves it alone"). The owner's choice still lives
    // on the inner effect, just not duplicated onto the wrapper.
    assert.ok(!wrap.optional, 'the wrapper itself is NOT separately marked optional (the inner move already is)');
    const jump = wrap.then.find(e => e.kind === 'move');
    assert.ok(jump, 'the jump itself is inside the wrapper');
    assert.equal((jump as { optional?: boolean }).optional, true, 'and the jump carries its OWN optional flag');
    // The finding: "This movement does not provoke opportunity attacks" is a SEPARATE sentence, so it compiles
    // to a top-level `noProvoke` sibling of the wrapper rather than living inside `wrap.then` beside the move
    // it describes. It still lands correctly in practice — `noProvoke` sets a `noProvokeMove` condition with
    // duration 'thisTurn', and `endsAtEndOfTurn` treats 'untilEndOfThisTurn' as ending at ANY next turn
    // boundary — so it is still armed when the deferred jump runs moments later in the same turn. But the
    // split is a real structural oddity: a decision that paused the window across a turn boundary (not
    // possible here, but not obviously impossible elsewhere) would let the flag lapse before the jump it was
    // meant to cover.
    const noProvoke = def.effect.find(e => e.kind === 'noProvoke');
    assert.ok(noProvoke, `expected a noProvoke sibling: ${JSON.stringify(def.effect)}`);
    assert.ok(!wrap.then.some(e => e.kind === 'noProvoke'), 'CONFIRMED: noProvoke is NOT co-located with the move it qualifies');
  });

  it('Watch Out! (ID_FMP_POWER_14153): the deferred healing surge wraps and is optional, and the redirect sentence compiles', () => {
    const WATCH_OUT: Record<string, string> = {
      Level: '10', 'Power Usage': 'Encounter', 'Action Type': 'Immediate Interrupt', 'Attack Type': 'Melee 1',
      'Power Type': 'Utility', Keywords: 'Healing, Martial',
      Trigger: 'An ally adjacent to you is hit by an attack that does not include you as a target',
      Effect: 'The triggering attack misses your ally and hits you instead. After the attack is resolved, you can spend a healing surge.',
    };
    const def = compile('Watch Out!', WATCH_OUT, 10, 'fighter');
    const wrap = def.effect.find(e => e.kind === 'afterTriggeringAttack');
    assert.ok(wrap && wrap.kind === 'afterTriggeringAttack', `expected an afterAttack wrapper: ${JSON.stringify(def.effect)}`);
    assert.equal(wrap.optional, true);
    assert.ok(wrap.then.some(e => e.kind === 'heal'), 'the deferred healing surge is inside the wrapper');
    // INVERTED — FIXED in the 0.8.315 review round. This probe originally pinned the gap it had found: "The
    // triggering attack misses your ally and hits you instead" is the card's actual redirect, and where
    // Guardian's Counter's equivalent sentence lifted to `trigger.interruptEffect === 'redirectToMe'`, Watch
    // Out!'s compiled to nothing at all and was reported as `notAutomated` — the deferred healing surge fired
    // while the redirect the whole card is built around did not happen at the table. The `becomeTarget`
    // reader now takes that phrasing too (effectText.ts), so the ally is protected.
    assert.equal(def.trigger?.interruptEffect, 'redirectToMe', 'the redirect is lifted onto the trigger, as Guardian\'s Counter\'s is');
    assert.ok(!def.effect.some(e => e.kind === 'becomeTarget'), 'and stripped from the effect list, as a lifted payload is');
    // The half that is still NOT modelled, and says so: the card prints an automatic hit on you, while
    // `redirectToMe` re-aims the swing and judges the SAME d20 against your own defence (RC p.236 — an
    // interrupt does not re-roll), so a roll that beat the ally's AC and not yours comes out as a miss.
    assert.ok(def.notAutomated?.some(n => /automatic hit on you is not modelled/i.test(n)),
      `the printed automatic hit is reported as a standing gap: ${JSON.stringify(def.notAutomated)}`);
  });

  it('Angelic Visage (ID_FMP_POWER_2886): "you push" (no "can") compiles WITHOUT optional — the wrapper still runs after', () => {
    const ANGELIC_VISAGE: Record<string, string> = {
      Level: '10', 'Power Usage': 'Encounter', 'Action Type': 'Immediate Interrupt', 'Attack Type': 'Close burst 5',
      'Power Type': 'Utility', Keywords: 'Divine, Fear',
      Trigger: 'An enemy within 5 squares of you makes an attack roll against you',
      Effect: 'The target takes a -2 penalty to the triggering attack roll. After the attack is resolved, you push the target 3 squares.',
      Target: 'The triggering enemy',
    };
    const def = compile('Angelic Visage', ANGELIC_VISAGE, 10, 'invoker');
    const wrap = def.effect.find(e => e.kind === 'afterTriggeringAttack');
    assert.ok(wrap && wrap.kind === 'afterTriggeringAttack', `expected an afterAttack wrapper: ${JSON.stringify(def.effect)}`);
    assert.ok(!wrap.optional, 'no printed "can" — the push is mandatory, not the owner\'s call');
    assert.ok(wrap.then.some(e => e.kind === 'forcedMove' && e.move === 'push' && e.squares === 3), 'the deferred push is inside the wrapper');
    // Coverage batch 3b (retaliation heads): "An enemy within 5 squares of you makes an attack roll AGAINST YOU" is the enemy's
    // attack on the invoker, answered before the roll (`attacked`, who 'enemy', the 5 squares measured to the attacker). It had
    // read as `madeAttackRoll` with who 'self' — the invoker's OWN attack rolls.
    assert.equal(def.trigger?.when, 'attacked');
    assert.equal(def.trigger?.who, 'enemy');
    assert.equal(def.trigger?.filter?.range, 5);
  });
});
