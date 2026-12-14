/**
 * 0.8.351 (lane O-REROLL-A) — the granted-trigger model (`engine/grantedTriggers.ts`): one `grantTrigger` shape with a
 * spend rule (`GrantUse`: once / standing / nextRoll), a clock, a scope and a replayable record, and the reroll families
 * wired to it (action-point grants, next-roll grants, standing forced rerolls, bonuses to another card's reroll).
 *
 * Cards are compiled from the prod text (heroic4e.com/api/entries, read 2026-11-05; ids in the lane report).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-reroll-a-1105-grants.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, ev, evs, mba, monster, pc, runner } from './harness.js';
import { createEncounter, replay } from '../../src/combat/index.js';
import type { Command, EncounterSetup } from '../../src/combat/types.js';
import { ABIL, feature, card, grantsOf, GUIDED, KEEPERS, EDUCATED, HUNTERS, PRECISE, EXCELLENCE, FATED, FELLING, RUTHLESS, SERENE_WILL, WILD_ELF_LUCK, BOWSTRING, KUKULKAN, SERPENT, ALLIED_ACCURACY_EFFECT, SECOND_CHANCES_HIT, FERAL_ACCURACY, ACCURSED_SHROUD, EYE_OF_IOUN, SIX_FINGERS, table, swing, rerolled, grantConds, granting } from './o-reroll-a-1105-fixtures.js';

// ── The generic shapes ────────────────────────────────────────────────────

describe('O-REROLL-A — the granted-trigger model: once / standing / nextRoll', () => {
  it('once: answers the first miss, is spent, and its condition ends ("spent"); the record says "used"', () => {
    const r = table({ hero: { powers: [mba(7, '1d8+4'), granting({ uses: 'once' })] } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-grant', targetIds: ['hero'] });
    const g = grantConds(r, 'hero');
    assert.equal(g.length, 1);
    assert.deepEqual({ uses: g[0].data!.grant!.uses, left: g[0].data!.grant!.left }, { uses: 'once', left: 1 });
    assert.equal(g[0].data!.trigger!.grantId, g[0].id, 'the trigger names its grant');
    r.d20(3, 15); // 3 + 7 = 10 misses; the reroll 15 + 7 = 22 hits
    const first = swing(r);
    assert.ok(rerolled(first));
    assert.equal(ev(first, 'AttackResolved').outcome, 'hit');
    assert.equal(grantConds(r, 'hero').length, 0, 'the spent grant is gone');
    const ended = evs(first, 'ConditionEnded').find(e => e.effectId === g[0].id);
    assert.equal(ended?.reason, 'spent');
  });

  it('once with a count: "one or two attack rolls" answers twice', () => {
    const r = table({ hero: { powers: [mba(7, '1d8+4'), granting({ uses: 'once', count: 2 })], abilities: { str: 18, con: 15, dex: 13, int: 10, wis: 12, cha: 8 } } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-grant', targetIds: ['hero'] });
    r.state.combatants.hero.actions.standard = 3;
    r.d20(3, 4); assert.ok(rerolled(swing(r)));
    assert.equal(grantConds(r, 'hero')[0].data!.grant!.left, 1);
    r.d20(3, 4); assert.ok(rerolled(swing(r)));
    assert.equal(grantConds(r, 'hero').length, 0);
    r.d20(3); assert.ok(!rerolled(swing(r)), 'a third miss has no reroll');
  });

  it('standing: every miss this turn is rerolled; nothing is spent; the clock ends it', () => {
    const r = table({ hero: { powers: [mba(7, '1d8+4'), granting({ uses: 'standing' })] } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-grant', targetIds: ['hero'] });
    r.state.combatants.hero.actions.standard = 3;
    r.d20(3, 4); assert.ok(rerolled(swing(r)));
    r.d20(3, 4); assert.ok(rerolled(swing(r)));
    const g = grantConds(r, 'hero')[0];
    assert.deepEqual(g.data!.grant!.log.map(x => x.how), ['used', 'used']);
    r.endTurn();
    assert.equal(grantConds(r, 'hero').length, 0, 'the end of the turn ends it');
  });

  it('nextRoll (spent by a miss): a hit does not spend it; the next miss is rerolled', () => {
    const r = table({ hero: { powers: [mba(7, '1d8+4'), granting({ uses: 'nextRoll', spentBy: 'miss' })] } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-grant', targetIds: ['hero'] });
    r.state.combatants.hero.actions.standard = 3;
    r.d20(15); assert.ok(!rerolled(swing(r)));
    assert.equal(grantConds(r, 'hero').length, 1, 'still there after a hit');
    r.d20(3, 4); assert.ok(rerolled(swing(r)));
    assert.equal(grantConds(r, 'hero').length, 0);
  });

  it('nextRoll (spent by any roll): a hit lets it pass ("passed"), and the next miss has no reroll', () => {
    const r = table({ hero: { powers: [mba(7, '1d8+4'), granting({ uses: 'nextRoll', spentBy: 'anyRoll' })] } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-grant', targetIds: ['hero'] });
    r.state.combatants.hero.actions.standard = 3;
    const id = grantConds(r, 'hero')[0].id;
    const hit = (r.d20(15), swing(r));
    assert.equal(evs(hit, 'ConditionEnded').find(e => e.effectId === id)?.reason, 'passed');
    r.d20(3); assert.ok(!rerolled(swing(r)));
  });

  it('a seat is offered a counted grant and may keep it for a later miss; declining spends nothing', () => {
    const r = table({ seats: true, hero: { powers: [mba(7, '1d8+4'), granting({ uses: 'once' }, 'thisTurn', { auto: false, offer: true, offerDefault: 'decline' })] } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-grant', targetIds: ['hero'] });
    r.state.combatants.hero.actions.standard = 3;
    r.d20(3);
    const d = ev(swing(r), 'DecisionOpened').decision;
    assert.equal(d.kind, 'attackRoll');
    r.do({ type: 'DeclineReaction', actorId: 'hero', decisionId: d.id });
    assert.equal(grantConds(r, 'hero').length, 1, 'kept');
    r.d20(3);
    const d2 = ev(swing(r), 'DecisionOpened').decision;
    r.d20(16);
    const used = r.do({ type: 'Interrupt', actorId: 'hero', decisionId: d2.id, powerId: d2.kind === 'attackRoll' ? d2.options[0].powerId : '' });
    assert.ok(rerolled(used));
    assert.equal(grantConds(r, 'hero').length, 0);
  });

  it('an answer the roll\'s settlement hands back restores the grant (a +4 made the roll hit as it stood)', () => {
    const effort: TriggerDef = { when: 'madeAttackRoll', who: 'self', actionCost: 'none', auto: true, label: 'Heroic Effort', then: { addToRoll: 4 } };
    const r = table({ hero: { triggers: [effort], powers: [mba(7, '1d8+4'), granting({ uses: 'once' })] } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-grant', targetIds: ['hero'] });
    r.d20(8); // 8 + 7 = 15, +4 = 19 hits AC 17 — the reroll is handed back
    const events = swing(r);
    assert.ok(!rerolled(events));
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit');
    const g = grantConds(r, 'hero');
    assert.equal(g.length, 1, 'the grant is still there');
    assert.deepEqual(g[0].data!.grant!.log.map(x => x.how), ['used', 'handedBack']);
    assert.equal(g[0].data!.grant!.left, 1);
  });

  it('replays bit for bit (the grant, its use and the spend are all from the commands)', () => {
    const setup: EncounterSetup = {
      seed: 42, battlefield: arena(), objects: [],
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(7, '1d8+4'), granting({ uses: 'once' })], triggers: feature('Guided Action', GUIDED).triggers }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
      ],
      options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
    };
    const r = runner(createEncounter(setup));
    const cmds: Command[] = [];
    const push = (c: Command): void => { cmds.push(c); r.do(c); };
    push({ type: 'StartEncounter', actorId: 'host' });
    push({ type: 'UsePower', actorId: 'hero', powerId: 'pw-grant', targetIds: ['hero'] });
    push({ type: 'SpendActionPoint', actorId: 'hero' });
    r.d20(3, 4, 2, 18);
    push({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    push({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    push({ type: 'EndTurn', actorId: 'hero' });
    const replayed = replay(setup, cmds, r.state.rngLog);
    assert.deepEqual(replayed.rejected, []);
    assert.deepStrictEqual(replayed.state, r.state);
    assert.equal(replayed.rolls.used, replayed.rolls.recorded);
  });
});

