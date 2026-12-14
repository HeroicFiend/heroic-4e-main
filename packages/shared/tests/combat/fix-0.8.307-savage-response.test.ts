/**
 * 0.8.307 — "I believe a war hyena's savage response triggered despite being included in a thorn spray attack"
 * (ticket vjjYna1iRzTFUdAGm0Y4).
 *
 * War Hyena (MV p.298), prod row sheepy_monster_monster115929:
 *   Savage Response ✦ At-Will
 *   Trigger: "An enemy adjacent to the hyena makes an attack that doesn't include it as a target."
 *   Effect (Immediate Reaction): "The hyena uses bite against the triggering enemy."
 *
 * The record, seq 1252–1263: Thorn Spray `targetIds ["m-3q7anh-2","m-3q7anh-3","m-3q7anh-4"]` — m-3q7anh-2 IS
 * the hyena — misses it at seq 1255, and at seq 1257 `TriggerFired { ownerId:"m-3q7anh-2", label:"Savage
 * Response", when:"attacked" }` bites the druid for 8. Again at seq 1339 off Predator's Flurry, whose only
 * target was the hyena itself. The reporter is right both times.
 *
 * Cause: `parseTriggerText` read the sentence with the generic "…attacks…" catch-all and returned
 * `{when:'attacked', who:'enemy'}` — the printed exclusion AND the printed adjacency were both dropped. The
 * engine filter (`TriggerFilter.onlyIfNotIncludingMe`, honoured in `filterOk` against the attack's target
 * list) has existed since Update 1 but only the hand-written feature overrides ever set it. 187 prod rows
 * print "include it as a target" and 137 more the "include you" spelling.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.307-savage-response.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import type { PowerDef } from '../../src/combat/types.js';
import { cell, encounter, evs, monster, monsterAttack, pc, power, runner } from './harness.js';

/** The hyena's Bite and Savage Response exactly as the record's setup doc carries them. */
const bite: PowerDef = monsterAttack('Bite', 13, 'ac', '8', { id: 'power-0', basic: 'melee' });
const savageResponse = (): PowerDef => power({
  id: 'power-1', name: 'Savage Response', kind: 'utility', action: 'immediateReaction',
  usage: { kind: 'atWill' }, area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
  effect: [{ kind: 'usePower', power: 'Bite', who: 'triggering' }],
  trigger: {
    ...parseTriggerText("An enemy adjacent to the hyena makes an attack that doesn't include it as a target.", 'War Hyena')!,
    then: { usePower: 'Bite' }, actionCost: 'immediateReaction', label: 'Savage Response', auto: true,
  },
});

/** Thorn Spray (ID_FMP_POWER_9640): close blast 5, "Each creature in blast", Wisdom vs. Fortitude. */
const thornSpray: PowerDef = power({
  id: 'pw-thorn', name: 'Thorn Spray', keywords: ['implement', 'primal'],
  area: { kind: 'closeBlast', size: 5 }, targets: { count: 'each', filter: 'creature' },
  attack: { vs: 'fort', bonus: 8, kind: 'close', implement: true },
  hit: [{ kind: 'damage', damage: { dice: '1d6+4', type: [] } }],
});

/** A single-target melee card, for the "the attack named only the hyena" half of the report. */
const clawSwipe: PowerDef = power({
  id: 'pw-claw', name: 'Claw Swipe', keywords: ['primal'],
  area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ref', bonus: 8, kind: 'melee' },
  hit: [{ kind: 'damage', damage: { dice: '1d8+4', type: [] } }],
});

const fired = (events: ReturnType<typeof runner>['log']) =>
  evs(events, 'TriggerFired').filter(e => e.label === 'Savage Response').length;

describe('0.8.307 — Savage Response reads its printed exclusion', () => {
  it('the trigger sentence compiles the adjacency and the exclusion', () => {
    const t = parseTriggerText("An enemy adjacent to the hyena makes an attack that doesn't include it as a target.", 'War Hyena');
    assert.equal(t?.when, 'enemyAttacksOther');
    assert.equal(t?.who, 'enemy');
    assert.equal(t?.filter?.adjacent, true, 'an enemy ADJACENT to the hyena');
    assert.equal(t?.filter?.onlyIfNotIncludingMe, true, "an attack that DOESN'T INCLUDE IT as a target");
  });

  it('the "does not include you" spelling, and a marked scope beside it', () => {
    const t = parseTriggerText('An enemy marked by you makes an attack that does not include you as a target.');
    assert.equal(t?.when, 'enemyAttacksOther');
    assert.equal(t?.filter?.onlyIfNotIncludingMe, true);
    assert.equal(t?.filter?.onlyIfMarkedByMe, true);
  });

  it('a plain "an enemy attacks you" keeps no exclusion', () => {
    const t = parseTriggerText('When an enemy attacks you.');
    assert.equal(t?.when, 'attacked');
    assert.equal(t?.filter?.onlyIfNotIncludingMe, undefined);
  });

  it('a blast that includes the hyena does not fire it; one that does not, does', () => {
    // GIVEN — the druid at (2,4) with two hyenas beside it, each carrying the compiled trigger
    const r = runner(encounter({
      combatants: [
        pc('druid', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 20, powers: [thornSpray, clawSwipe] }),
        monster('hyenaA', { name: 'War Hyena', pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 1, groupRole: 'minion', defenses: { ac: 24, fort: 21, ref: 20, will: 19 }, powers: [bite, savageResponse()] }),
        monster('hyenaB', { name: 'War Hyena', pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 1, groupRole: 'minion', defenses: { ac: 24, fort: 21, ref: 20, will: 19 }, powers: [bite, savageResponse()] }),
      ],
    }));
    r.start();
    // WHEN — the blast sweeps both of them, so both are targets of the attack
    r.d20(2, 2, 10, 10, 10, 10);
    const blast = r.do({ type: 'Attack', actorId: 'druid', powerId: 'pw-thorn', origin: cell(3, 3) });
    const targets = evs(blast, 'AttackDeclared')[0]?.targetIds ?? [];
    // THEN — both were in the target list, so neither reaction is triggered (RC: the printed trigger)
    assert.ok(targets.includes('hyenaA') && targets.includes('hyenaB'), 'the blast named both hyenas');
    assert.equal(fired(blast), 0, 'a hyena included in the attack does not answer it');
  });

  it('a swing at one of two adjacent hyenas is answered by the other one only', () => {
    // GIVEN — the same board, a single-target card
    const r = runner(encounter({
      combatants: [
        pc('druid', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 20, powers: [thornSpray, clawSwipe] }),
        monster('hyenaA', { name: 'War Hyena', pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 1, groupRole: 'minion', defenses: { ac: 24, fort: 21, ref: 20, will: 19 }, powers: [bite, savageResponse()] }),
        monster('hyenaB', { name: 'War Hyena', pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 1, groupRole: 'minion', defenses: { ac: 24, fort: 21, ref: 20, will: 19 }, powers: [bite, savageResponse()] }),
      ],
    }));
    r.start();
    // WHEN — a single-target swipe at hyenaA alone: hyenaB is adjacent and NOT a target
    r.d20(2, 10);
    const swipe = r.do({ type: 'Attack', actorId: 'druid', powerId: 'pw-claw', targetIds: ['hyenaA'] });
    // THEN — hyenaB answers, hyenaA (the target) stays silent
    const answered = evs(swipe, 'TriggerFired').filter(e => e.label === 'Savage Response');
    assert.equal(answered.length, 1, 'exactly the hyena that was not a target answers');
    assert.equal(answered[0].ownerId, 'hyenaB');
  });

  it('the reaction to a multi-target blast fires once, after the last target resolves', () => {
    // RC p.195: an immediate reaction waits for its trigger to finish. In the record (seq 1255–1263) the bite
    // landed between the blast's first and second targets, because `attacked` fires inside the per-target loop.
    // GIVEN — three orcs in the blast and one hyena beside the druid, outside it
    const r = runner(encounter({
      combatants: [
        pc('druid', { pos: { x: 2, y: 8, elev: 0 }, initiativeBonus: 20, powers: [thornSpray] }),
        monster('orcA', { pos: { x: 3, y: 7, elev: 0 }, initiativeBonus: 0, maxHp: 1, groupRole: 'minion' }),
        monster('orcB', { pos: { x: 4, y: 7, elev: 0 }, initiativeBonus: 0, maxHp: 1, groupRole: 'minion' }),
        monster('orcC', { pos: { x: 5, y: 7, elev: 0 }, initiativeBonus: 0, maxHp: 1, groupRole: 'minion' }),
        monster('hyena', { name: 'War Hyena', pos: { x: 2, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 1, groupRole: 'minion', powers: [bite, savageResponse()] }),
      ],
    }));
    r.start();
    // WHEN
    r.d20(15, 15, 15, 15, 15, 15);
    const blast = r.do({ type: 'Attack', actorId: 'druid', powerId: 'pw-thorn', origin: cell(3, 4) });
    const targets = evs(blast, 'AttackDeclared')[0]?.targetIds ?? [];
    assert.ok(targets.length >= 3 && !targets.includes('hyena'), `blast hit ${targets.join(',')}`);
    // THEN — one reaction, and it comes after every roll of the blast
    assert.equal(fired(blast), 1, 'exactly one answer for the whole attack');
    const lastBlastRoll = blast.map(e => e.body).reduce((acc, b, i) => (b.type === 'AttackResolved' && b.attackerId === 'druid' ? i : acc), -1);
    const reactionAt = blast.findIndex(e => e.body.type === 'TriggerFired' && e.body.label === 'Savage Response');
    assert.ok(reactionAt > lastBlastRoll, `the reaction (#${reactionAt}) waits for the blast to finish (#${lastBlastRoll})`);
  });

  it('a hyena out of reach of the attacker does not answer (the printed adjacency)', () => {
    // GIVEN — the druid at (2,4); hyenaB stands four squares off, still inside a blast 5
    const r = runner(encounter({
      combatants: [
        pc('druid', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 20, powers: [clawSwipe] }),
        monster('hyenaA', { name: 'War Hyena', pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 1, groupRole: 'minion', powers: [bite, savageResponse()] }),
        monster('hyenaB', { name: 'War Hyena', pos: { x: 6, y: 8, elev: 0 }, initiativeBonus: 0, maxHp: 1, groupRole: 'minion', powers: [bite, savageResponse()] }),
      ],
    }));
    r.start();
    // WHEN — the swipe hits hyenaA; hyenaB is not a target but is nowhere near the druid
    r.d20(2, 10);
    const swipe = r.do({ type: 'Attack', actorId: 'druid', powerId: 'pw-claw', targetIds: ['hyenaA'] });
    // THEN
    assert.equal(fired(swipe), 0, 'an enemy that is not adjacent triggers nothing');
  });
});
