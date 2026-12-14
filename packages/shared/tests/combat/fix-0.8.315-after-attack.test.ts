/**
 * 0.8.315 lane A, item 1 — an interrupt's "After the attack is resolved, …" clause.
 *
 * Guardian's Counter (ID_FMP_POWER_14149) prints three things on one Effect line: the swap, the redirect, and
 * "After the attack is resolved, you can make a basic attack against the attacker." An immediate interrupt
 * resolves BEFORE its triggering action (RC p.236), so until now the granted swing happened first — from the
 * square the guardian was about to leave, against an attacker whose own swing had not landed yet.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.315-after-attack.test.ts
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

// ── the compiler ──────────────────────────────────────────────────────────────────────────────────────────

describe('0.8.315 — the deferred clause compiles to an `afterTriggeringAttack` wrapper', () => {
  it("Guardian's Counter: the swap stays in the window, the basic attack waits, and the 'can' is carried", () => {
    const def = compile("Guardian's Counter", GUARDIANS_COUNTER, 3, 'fighter');
    assert.equal(def.effect[0].kind, 'swapPlaces');
    const wrap = def.effect.find(e => e.kind === 'afterTriggeringAttack');
    assert.ok(wrap && wrap.kind === 'afterTriggeringAttack', `expected an afterTriggeringAttack wrapper: ${JSON.stringify(def.effect)}`);
    assert.equal(wrap.optional, true, 'the printed "you can" is the owner\'s call');
    // 0.8.351 (T-WARLORD-B): "a basic attack" with no melee/ranged is either — `anyBasic`.
    assert.deepEqual(wrap.then, [{ kind: 'usePower', power: '$mba', anyBasic: true }]);
    assert.equal(def.trigger?.interruptEffect, 'redirectToMe', 'the redirect is still lifted onto the trigger');
  });

  it('a card that does NOT print the clause is untouched (no wrapper on an ordinary interrupt)', () => {
    const def = compile('Shield Wall', {
      ...GUARDIANS_COUNTER,
      Effect: 'You gain a +2 bonus to all defenses until the end of your next turn.',
    }, 3, 'fighter');
    assert.ok(!def.effect.some(e => e.kind === 'afterTriggeringAttack'));
  });

  it('the same words on a STANDARD action are left alone — the engine already runs the line in order', () => {
    const def = compile("Skirmisher's Volley", {
      Level: '1', 'Power Usage': 'Encounter', 'Action Type': 'Standard action',
      'Attack Type': 'Ranged weapon', 'Power Type': 'Attack', Keywords: 'Martial, Weapon',
      Effect: 'After the attack is resolved, you shift 1 square.',
    }, 3, 'ranger');
    assert.ok(!def.effect.some(e => e.kind === 'afterTriggeringAttack'), 'no deferral outside an interrupt');
    assert.ok(def.effect.some(e => e.kind === 'shift'), 'the shift itself still compiles');
  });
});

// ── the engine ────────────────────────────────────────────────────────────────────────────────────────────

function table(opts: { auto: boolean; guardianAc?: number; barulgAt?: ReturnType<typeof cell> }) {
  const def = compile("Guardian's Counter", GUARDIANS_COUNTER, 3, 'fighter');
  const glint = pc('glint', {
    name: 'Glint', level: 3, powers: [mba(8, '1d8+3'), def], pos: cell(3, 3),
    controller: opts.auto ? 'host' : 'player:p1',
    defenses: { ac: opts.guardianAc ?? 14, fort: 16, ref: 13, will: 12 },
  });
  const vultryx = pc('vultryx', { name: 'Vultryx', level: 3, powers: [mba(8)], pos: cell(4, 3), controller: 'host', defenses: { ac: 14, fort: 14, ref: 13, will: 12 } });
  const barulg = monster('barulg', {
    name: 'Barulg', pos: opts.barulgAt ?? cell(5, 3), maxHp: 60,
    powers: [power({
      name: 'Quills', kind: 'attack', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 5, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }],
    })],
  });
  const r = runner(encounter({
    battlefield: arena(14, 14), combatants: [glint, vultryx, barulg],
    options: { autoPlayerReactions: opts.auto },
  }));
  r.start(); r.untilTurn('barulg');
  return r;
}

function quills(r: ReturnType<typeof runner>): Command {
  return { type: 'UsePower', actorId: 'barulg', powerId: r.at('barulg').powers[0].def.id, targetIds: ['vultryx'] } as Command;
}

/** The index of the first event of a type (−1 when there is none). */
function firstAt(events: EncounterEvent[], pred: (e: EncounterEvent) => boolean): number {
  return events.findIndex(pred);
}

describe('0.8.315 — the granted basic attack lands AFTER the triggering swing, not inside the interrupt', () => {
  it('automatic seat: swap, redirect, the swing resolves on the guardian, THEN the basic attack', () => {
    const r = table({ auto: true });
    r.d20(15, 18); // the triggering swing (15+5 = 20 vs AC 14), then Glint's basic attack
    r.die(8, 5, 5);
    const events = r.do(quills(r));
    const redirected = evs(events, 'AttackRedirected');
    assert.equal(redirected.length, 1, 'the swing was re-aimed at the guardian');
    const mainId = evs(events, 'AttackDeclared').find(x => x.targetIds.includes('vultryx'))!.attackId;
    const resolvedAt = firstAt(events, e => e.body.type === 'AttackResolved' && e.body.attackId === mainId);
    const counterAt = firstAt(events, e => e.body.type === 'AttackDeclared' && e.body.attackerId === 'glint');
    assert.ok(resolvedAt >= 0, 'the triggering swing resolved');
    assert.ok(counterAt >= 0, "the guardian's basic attack was made");
    assert.ok(counterAt > resolvedAt, `the counter (${counterAt}) must follow the swing's resolution (${resolvedAt})`);
    // And it aims at the attacker, from the square the swap left the guardian in.
    const counter = evs(events, 'AttackDeclared').find(x => x.attackerId === 'glint')!;
    assert.deepEqual(counter.targetIds, ['barulg']);
  });

  it('the guardian took the swing and the ally took nothing (0.8.314 still holds)', () => {
    const r = table({ auto: true });
    r.d20(15, 18); r.die(8, 5, 5);
    r.do(quills(r));
    assert.ok(r.at('glint').hp < r.at('glint').maxHp, 'the guardian took the damage');
    assert.equal(r.at('vultryx').hp, r.at('vultryx').maxHp, 'the ally took none');
    assert.ok(r.at('barulg').hp < r.at('barulg').maxHp, 'and the attacker took the counter');
  });

  it('a seat is OFFERED the counter, and a decline leaves nothing spent', () => {
    const r = table({ auto: false });
    r.d20(15); r.die(8, 5);
    // 1. The interrupt window itself.
    const opened = evs(r.do(quills(r)), 'DecisionOpened').map(x => x.decision);
    // The ally-hit interrupt rides the hit window (`attackHit`), which is where an interrupt on a hit lives.
    const reaction = opened.find(d => (d.kind === 'reaction' || d.kind === 'attackHit') && d.forId === 'glint');
    assert.ok(reaction, `expected the interrupt window: ${JSON.stringify(opened.map(d => d.kind))}`);
    const cardId = r.at('glint').powers[1].def.id;
    // 2. Take it: the swap and the redirect happen, the swing resolves on the guardian.
    const after = r.do({ type: 'Interrupt', actorId: 'glint', decisionId: reaction!.id, powerId: cardId } as Command);
    assert.equal(evs(after, 'AttackRedirected').length, 1, 'the swing was re-aimed');
    assert.ok(r.at('glint').hp < r.at('glint').maxHp, 'the guardian took it');
    // 3. The counter is OFFERED, not taken: the window names the printed clause.
    const offer = evs(after, 'DecisionOpened').map(x => x.decision).find(d => d.kind === 'chooseEffect' && d.forId === 'glint');
    assert.ok(offer && offer.kind === 'chooseEffect', `expected the counter's offer: ${JSON.stringify(evs(after, 'DecisionOpened').map(x => x.decision.kind))}`);
    assert.equal(offer.options.length, 2);
    assert.match(offer.options[0].label, /basic attack/i);
    assert.equal(offer.options[1].label, 'Decline');
    assert.ok(!evs(after, 'AttackDeclared').some(x => x.attackerId === 'glint'), 'nothing swung while the seat is being asked');
    // 4. Decline: no swing, and the guardian's own turn is untouched — no action, no attack, nothing expended
    //    beyond the card the interrupt itself spent.
    const hpBefore = r.at('barulg').hp;
    const declined = r.do({ type: 'ChooseEffect', actorId: 'glint', decisionId: offer.id, option: '1' } as Command);
    assert.ok(!evs(declined, 'AttackDeclared').some(x => x.attackerId === 'glint'), 'the declined counter never swung');
    assert.equal(r.at('barulg').hp, hpBefore, 'the attacker took nothing');
    const mbaInst = r.at('glint').powers[0];
    assert.equal(mbaInst.expended, false, 'an at-will basic attack is not expended by a declined offer');
    assert.equal(r.state.pendingAfterAttack, undefined, 'the queue is empty again');
  });

  it('the counter is withheld when the rules would refuse it — the attacker is out of reach', () => {
    // Barulg swings from 2 squares away (reach 2), so the post-swap guardian cannot reach it with a melee basic.
    const r = table({ auto: true, barulgAt: cell(6, 3) });
    const barulg = r.state.combatants['barulg'];
    barulg.reach = 2;
    barulg.powers[0].def.area = { kind: 'melee', reach: 2 };
    r.d20(15); r.die(8, 5);
    const events = r.do(quills(r));
    assert.equal(evs(events, 'AttackRedirected').length, 1, 'the redirect still happened');
    assert.ok(!evs(events, 'AttackDeclared').some(x => x.attackerId === 'glint'), 'no counter was swung from out of reach');
    assert.equal(r.state.pendingAfterAttack, undefined, 'and the clause was not left queued');
  });
});

// ── review round (0.8.315) ────────────────────────────────────────────────────────────────────────────────

/** An immediate interrupt that kills its attacker outright and parks an optional clause for "afterwards". */
const SUICIDE_WARD: TriggerDef = {
  when: 'attacked', who: 'enemy', actionCost: 'immediateInterrupt', auto: true, label: 'Suicide Ward',
  then: { effects: [
    { kind: 'damage', damage: { dice: '40', type: [] } },
    { kind: 'afterTriggeringAttack', optional: true, label: 'Suicide Ward', text: 'you can turn invisible',
      then: [{ kind: 'condition', condition: 'invisible', who: 'self', duration: { kind: 'untilEndOfEncounter' } }] },
  ] },
};

describe('0.8.315 review round — the abandoned swing', () => {
  it('a seat\'s deferred clause after an attack that never resolved is TAKEN, with no window left dangling', () => {
    // The interrupt fires at the `pre` stage and kills the attacker, so the swing never reaches the stage that
    // normally drains the queue. Before the fix the end-of-use sweep opened a `chooseEffect` for Glint's seat
    // with no suspension behind it: the turn moved on and the decision hung there for ever.
    const glint = pc('glint', { name: 'Glint', level: 3, powers: [mba(8)], pos: cell(3, 3), controller: 'player:p1', triggers: [SUICIDE_WARD] });
    const barulg = monster('barulg', {
      name: 'Barulg', pos: cell(4, 3), maxHp: 20,
      powers: [power({
        name: 'Quills', kind: 'attack', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
        attack: { vs: 'ac', bonus: 5, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }],
      })],
    });
    const r = runner(encounter({
      battlefield: arena(14, 14), combatants: [glint, barulg],
      options: { autoPlayerReactions: false },
    }));
    r.start(); r.untilTurn('barulg');
    r.d20(15); r.die(8, 5);
    const events = r.do({ type: 'UsePower', actorId: 'barulg', powerId: r.at('barulg').powers[0].def.id, targetIds: ['glint'] } as Command);
    assert.ok(r.at('barulg').status.dead || r.at('barulg').hp <= 0, 'the interrupt killed the attacker');
    assert.ok(!evs(events, 'AttackResolved').length, 'the swing never resolved');
    assert.equal(r.state.pendingDecisions.length, 0, 'no window was left open behind the finished use');
    assert.equal(r.state.pendingAfterAttack, undefined, 'and the queue is empty');
    // (the encounter ends with the attacker's death and sweeps the condition, so the EVENT is the witness)
    assert.ok(evs(events, 'ConditionApplied').some(x => x.targetId === 'glint' && x.kind === 'invisible'), 'the clause was taken automatically');
    assert.ok(evs(events, 'Note').some(n => /taken automatically/.test(n.text)), 'and the log says it was not asked');
  });
});

describe('0.8.315 review round — the offer\'s branch does not open a window of its own', () => {
  it('a guardian carrying a basic-attack stand-in: the offer resolves the swing without orphaning the frame', () => {
    const def = compile("Guardian's Counter", GUARDIANS_COUNTER, 3, 'fighter');
    // An Eldritch Strike-style card: a legal stand-in for a melee basic attack on ANY occasion, which is what
    // `grantedBasicSubstitutes` offers beside a granted basic. Inside the parked frame that second window must
    // not open — the pending the offer carries is deliberately not pausable.
    const eldritch = power({
      name: 'Eldritch Strike', kind: 'attack', area: { kind: 'melee', reach: 1 },
      targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus: 8, kind: 'melee' },
      hit: [{ kind: 'damage', damage: { dice: '1d8+3', type: [] } }],
      basicSubstitute: { kind: 'melee', when: 'any' },
    });
    const glint = pc('glint', { name: 'Glint', level: 3, powers: [mba(8, '1d8+3'), def, eldritch], pos: cell(3, 3), controller: 'player:p1', defenses: { ac: 14, fort: 16, ref: 13, will: 12 } });
    const vultryx = pc('vultryx', { name: 'Vultryx', level: 3, powers: [mba(8)], pos: cell(4, 3), controller: 'host', defenses: { ac: 14, fort: 14, ref: 13, will: 12 } });
    const barulg = monster('barulg', {
      name: 'Barulg', pos: cell(5, 3), maxHp: 60,
      powers: [power({
        name: 'Quills', kind: 'attack', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
        attack: { vs: 'ac', bonus: 5, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }],
      })],
    });
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [glint, vultryx, barulg], options: { autoPlayerReactions: false } }));
    r.start(); r.untilTurn('barulg');
    r.d20(15, 18); r.die(8, 5, 5);
    const opened = evs(r.do({ type: 'UsePower', actorId: 'barulg', powerId: r.at('barulg').powers[0].def.id, targetIds: ['vultryx'] } as Command), 'DecisionOpened').map(x => x.decision);
    const reaction = opened.find(d => (d.kind === 'reaction' || d.kind === 'attackHit') && d.forId === 'glint')!;
    const after = r.do({ type: 'Interrupt', actorId: 'glint', decisionId: reaction.id, powerId: r.at('glint').powers[1].def.id } as Command);
    const offer = evs(after, 'DecisionOpened').map(x => x.decision).find(d => d.kind === 'chooseEffect' && d.forId === 'glint')!;
    assert.ok(offer, 'the counter was offered');
    // Take it: the basic attack is swung there and then, with NO second window for the stand-in.
    const taken = r.do({ type: 'ChooseEffect', actorId: 'glint', decisionId: offer.id, option: '0' } as Command);
    assert.ok(evs(taken, 'AttackDeclared').some(x => x.attackerId === 'glint'), 'the counter swung');
    assert.equal(r.state.pendingDecisions.length, 0, 'no stand-in window was opened inside the parked frame');
    assert.equal(r.state.suspended, null, 'and the triggering frame finished, not orphaned');
    assert.equal(r.state.pendingAfterAttack, undefined);
  });
});

describe('0.8.315 review round — Watch Out! redirects at the table, not just on the card', () => {
  const WATCH_OUT: Record<string, string> = {
    Level: '10', 'Power Usage': 'Encounter', 'Action Type': 'Immediate Interrupt', 'Attack Type': 'Melee 1',
    'Power Type': 'Utility', Keywords: 'Healing, Martial',
    Trigger: 'An ally adjacent to you is hit by an attack that does not include you as a target',
    Effect: 'The triggering attack misses your ally and hits you instead. After the attack is resolved, you can spend a healing surge.',
  };

  it('"misses your ally and hits you instead" takes the swing off the ally and puts it on the guardian', () => {
    const def = compile('Watch Out!', WATCH_OUT, 10, 'fighter');
    assert.equal(def.trigger?.interruptEffect, 'redirectToMe');
    const glint = pc('glint', { name: 'Glint', level: 10, powers: [mba(8, '1d8+3'), def], pos: cell(3, 3), controller: 'host', defenses: { ac: 14, fort: 16, ref: 13, will: 12 } });
    const vultryx = pc('vultryx', { name: 'Vultryx', level: 10, powers: [mba(8)], pos: cell(4, 3), controller: 'host', defenses: { ac: 14, fort: 14, ref: 13, will: 12 } });
    const barulg = monster('barulg', {
      name: 'Barulg', pos: cell(5, 3), maxHp: 60,
      powers: [power({
        name: 'Quills', kind: 'attack', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
        attack: { vs: 'ac', bonus: 5, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }],
      })],
    });
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [glint, vultryx, barulg], options: { autoPlayerReactions: true } }));
    r.start(); r.untilTurn('barulg');
    r.d20(15); r.die(8, 5, 5, 5);
    const events = r.do({ type: 'UsePower', actorId: 'barulg', powerId: r.at('barulg').powers[0].def.id, targetIds: ['vultryx'] } as Command);
    const redirected = evs(events, 'AttackRedirected');
    assert.equal(redirected.length, 1, `the swing was re-aimed: ${JSON.stringify(evs(events, 'AttackResolved'))}`);
    assert.equal(redirected[0].toId, 'glint');
    assert.equal(r.at('vultryx').hp, r.at('vultryx').maxHp, 'the ally took nothing');
    assert.ok(!evs(events, 'DamageApplied').some(x => x.targetId === 'vultryx'), 'and nothing was applied to it');
    assert.ok(evs(events, 'DamageApplied').some(x => x.targetId === 'glint'), 'the guardian took it instead');
    // And the deferred healing surge is its own clause, taken afterwards (which is why the guardian may be
    // back at full hit points by the time the dust settles — the damage EVENT is what says the swing landed).
    assert.ok(r.at('glint').surges < 11, `the surge was spent afterwards: ${r.at('glint').surges}`);
  });
});
