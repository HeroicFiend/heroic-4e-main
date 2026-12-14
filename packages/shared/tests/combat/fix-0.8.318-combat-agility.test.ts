/**
 * 0.8.318 (lane R's 0.8.317 round-2 work, finished in 0.8.318) — (tracker Oewa6G0T6FF1iWSvIv3J): "Delve: Combat Agility doesn't trigger on
 * opportunity attacks. Combat Agility is a reaction ability when an enemy provokes an opportunity attack. When an enemy
 * provokes an opportunity attack, Combat Agility cannot be used to respond."
 *
 * Printed (ID_FMP_POWER_10469, granted by the Fighter's Combat Agility class feature, which replaces Combat
 * Superiority; At-Will, Opportunity Action, Melee weapon; Martial, Weapon):
 *   Trigger: "An enemy adjacent to you takes an action that provokes an opportunity attack"
 *   Effect:  "After the triggering enemy completes the action, you shift a number of squares equal to your Dexterity
 *             modifier. You must end the shift closer to the target than you were when you began the shift. Then make
 *             the following attack."
 *   (stage) Attack: Strength vs. AC   Target: The triggering enemy
 *           Hit: 1[W] + Strength modifier damage, and you knock the target prone. Level 21: 2[W] + Strength modifier damage.
 *
 * ROOT CAUSE. (1) The trigger head fell to the grammar's generic "attacks" catch-all and compiled to `attacked` — the
 * card waited for an enemy to attack the fighter; (2) nothing offered an opportunity-action card at the moment an
 * opportunity attack is provoked: the window offered the melee basic attack and its stand-ins only; (3) "After the
 * triggering enemy completes the action" was reported as not automated, and the shift compiled AFTER the attack.
 * (4, 0.8.318) The queued card was made with no command behind it, so its use could not pause: the shift's
 * destination window never opened and the engine walked the fighter itself before the attack.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.318-combat-agility.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, encounter, ev, evs, longsword, mba, monster, monsterAttack, pc, power, runner, type Runner,
} from './harness.js';
import type { Command, Decision, PowerDef } from '../../src/combat/index.js';
import { compilePcPower, stageLinesFrom, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';

const FIGHTER = { str: 18, con: 12, dex: 18, int: 10, wis: 12, cha: 8 };

/** The printed card exactly as the compendium carries it (prod entry af84e350-…, `/api/entries`). */
const FIELDS: Record<string, string> = {
  ' Hit': '1[W] + Strength modifier damage, and you knock the target prone.\rLevel 21: 2[W] + Strength modifier damage.',
  'Effect': 'After the triggering enemy completes the action, you shift a number of squares equal to your Dexterity modifier. You must end the shift closer to the target than you were when you began the shift. Then make the following attack.',
  ' Attack': 'Strength vs. AC',
  ' Target': 'The triggering enemy',
  'Trigger': 'An enemy adjacent to you takes an action that provokes an opportunity attack',
};

function compileCa(): ReturnType<typeof compilePcPower> {
  const input: PcPowerInput = {
    id: 'pw-ca', name: 'Combat Agility', usage: 'At-Will', usageRaw: 'At-Will', actionType: 'Opportunity Action',
    attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['Martial', 'Weapon'], className: 'Fighter', level: 1,
    target: null, attackLine: null, hitLine: null, missLine: null, effectLine: FIELDS['Effect'], triggerLine: FIELDS['Trigger'],
    specialLine: null, requirementLine: null, sustainLine: null,
    computedAttackBonus: 8, computedDamageExpression: null, targetDefense: null, type: 'Attack',
    ...stageLinesFrom(FIELDS),
  } as PcPowerInput;
  return compilePcPower(input, { level: 1, abilities: FIGHTER, weaponDieExpr: '1d8' });
}

// ── 1. the grammar ────────────────────────────────────────────────────────

describe('0.8.318 CA1 — the card reads as the printed words say', () => {
  it('the trigger is the provocation itself, timed after the triggering action; the shift comes before the attack', () => {
    const { def, notAutomated } = compileCa();
    assert.equal(def.action, 'opportunity');
    assert.equal(def.trigger?.when, 'enemyProvokes', 'not `attacked`');
    assert.equal(def.trigger?.who, 'enemy');
    assert.deepEqual(def.trigger?.filter, { adjacent: true });
    assert.equal(def.trigger?.actionCost, 'opportunity');
    assert.equal(def.trigger?.afterTriggeringAction, true);
    assert.deepEqual(def.before, [{ kind: 'shift', squares: 4, who: 'self', timing: 'before', destination: 'towardTarget' }],
      'Dexterity 18: four squares, ending closer to the target — BEFORE the attack');
    assert.deepEqual(def.effect, []);
    assert.equal(def.attack?.vs, 'ac');
    assert.equal(def.targets.text, 'The triggering enemy');
    assert.ok(def.hit.some(e => e.kind === 'knockProne'));
    assert.deepEqual(notAutomated, [], 'the "after the triggering enemy completes the action" words are read, not reported');
  });

  it('the sibling spellings: "provokes an opportunity attack from you" is the same event; one from an ALLY is not', () => {
    // Sudden Bite (Druid 2, Opportunity Action).
    assert.deepEqual(parseTriggerText('An enemy provokes an opportunity attack from you', 'you'), { when: 'enemyProvokes', who: 'enemy' });
    // A monster's own copy names itself.
    assert.deepEqual(parseTriggerText('An enemy adjacent to the ogre takes an action that provokes an opportunity attack', 'Ogre Bludgeoneer'),
      { when: 'enemyProvokes', who: 'enemy', filter: { adjacent: true } });
    // Opportunistic Enchantment (Artificer 22): another creature's opportunity attack — no event, so it fails loud.
    assert.equal(parseTriggerText('A creature provokes an opportunity attack from one of your allies within range', 'you'), null);
  });
});

// ── 2. the engine ─────────────────────────────────────────────────────────

const ca = (): PowerDef => ({ ...compileCa().def, id: 'pw-ca' });
const javelin = (): PowerDef => power({
  id: 'pw-jav', name: 'Javelin', area: { kind: 'ranged', range: 10, long: 20, weapon: true },
  targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 6, kind: 'ranged', weapon: true },
  hit: [{ kind: 'damage', damage: { dice: '1d6', type: [] } }],
});

/** The fighter's seat (answers its own windows) at (5,5); the orc beside it at (6,5), and it acts first. */
function table(opts: { auto?: boolean; orcPowers?: PowerDef[] } = {}): Runner {
  const r = runner(encounter({
    battlefield: arena(14, 12),
    combatants: [
      monster('orc', {
        name: 'Orc', pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 120, speed: 6,
        defenses: { ac: 10, fort: 12, ref: 12, will: 12 },
        ...(opts.orcPowers ? { powers: opts.orcPowers } : {}),
      }),
      pc('hero', {
        name: 'Hero', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0, controller: 'player:u1', speed: 6, abilities: FIGHTER,
        powers: [mba(8, '1d8+4', { id: 'pw-mba' }), ca()], weapon: longsword,
      }),
    ],
    options: { autoPlayerReactions: opts.auto ?? false },
  }));
  r.start();
  assert.equal(r.turn(), 'orc');
  return r;
}
const WALK_AWAY: Command = { type: 'Move', actorId: 'orc', path: [cell(7, 5), cell(8, 5), cell(9, 5)], mode: 'walk' };
const opened = (events: ReturnType<Runner['do']>): Decision => ev(events, 'DecisionOpened').decision;

describe('0.8.318 CA2 — the opportunity-attack window offers Combat Agility beside the attack', () => {
  it('an adjacent enemy walking away opens the window with the card in it, marked as made after the move', () => {
    const r = table();
    const d = opened(r.do(WALK_AWAY));
    assert.equal(d.kind, 'opportunityAttack');
    assert.deepEqual((d as Extract<Decision, { kind: 'opportunityAttack' }>).options, [{ powerId: 'pw-ca', label: 'Combat Agility', afterAction: true }]);
    assert.equal(r.state.suspended?.kind, 'move', 'the move waits on the fighter');
  });

  it('taken, the move finishes first; then the fighter shifts toward the orc (its own pick) and attacks', () => {
    const r = table();
    const d = opened(r.do(WALK_AWAY));
    const after = r.do({ type: 'TakeOA', actorId: 'hero', decisionId: d.id, powerId: 'pw-ca' } as Command);
    // No swing inside the move: the orc completes its action.
    assert.equal(evs(after, 'AttackDeclared').length, 0, 'nothing is swung while the orc is still moving');
    const moved = evs(after, 'Moved').find(m => m.combatantId === 'orc');
    assert.ok(moved, 'the orc finished its move');
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: 9, y: 5 });
    // The opportunity action is spent: Combat Agility took it.
    assert.ok(evs(after, 'ActionSpent').some(a => a.combatantId === 'hero' && a.action === 'opportunity' && a.powerId === 'pw-ca'));
    // Then the card: the shift is the seat's to aim.
    const pick = ev(after, 'DecisionOpened').decision;
    assert.equal(pick.kind, 'moveDestination');
    const md = pick as Extract<Decision, { kind: 'moveDestination' }>;
    assert.equal(md.forId, 'hero');
    assert.equal(md.mode, 'shift');
    assert.ok(md.candidates.some(c => c.x === 8 && c.y === 5), `the square beside the orc is offered: ${JSON.stringify(md.candidates)}`);
    assert.ok(md.candidates.every(c => Math.max(Math.abs(c.x - 9), Math.abs(c.y - 5)) < 4), 'every square ends closer to the orc');
    assert.ok(evs(after, 'Moved').findIndex(m => m.combatantId === 'orc') >= 0);
    r.d20(15);
    const swing = r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: md.id, cell: cell(8, 5) } as Command);
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 8, y: 5 });
    const decl = ev(swing, 'AttackDeclared');
    assert.equal(decl.powerName, 'Combat Agility');
    assert.deepEqual(decl.targetIds, ['orc']);
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'prone'), 'the hit knocks it prone');
    assert.equal(r.state.pendingAfterAction, undefined, 'nothing is left queued');
  });

  it('0.8.318: a shift window that lapses (host / timeout) lands on the engine\'s pick beside the orc, then the attack', () => {
    const r = table();
    const d = opened(r.do(WALK_AWAY));
    const after = r.do({ type: 'TakeOA', actorId: 'hero', decisionId: d.id, powerId: 'pw-ca' } as Command);
    const md = ev(after, 'DecisionOpened').decision;
    assert.equal(md.kind, 'moveDestination');
    r.d20(15);
    const swing = r.do({ type: 'ResolveDecision', actorId: 'hero', decisionId: md.id } as Command);
    const hp = r.at('hero').pos;
    assert.equal(Math.max(Math.abs(hp.x - 9), Math.abs(hp.y - 5)), 1, `Dexterity 18: four squares reach a square beside the orc (${hp.x},${hp.y})`);
    assert.equal(ev(swing, 'AttackDeclared').powerName, 'Combat Agility');
    assert.equal(r.state.pendingAfterAction, undefined);
  });

  it('the plain opportunity attack still works — and it closes the window on Combat Agility', () => {
    const r = table();
    const d = opened(r.do(WALK_AWAY));
    r.d20(15);
    const events = r.do({ type: 'TakeOA', actorId: 'hero', decisionId: d.id } as Command);
    const swings = evs(events, 'AttackDeclared').filter(a => a.attackerId === 'hero');
    assert.deepEqual(swings.map(s => s.powerName), ['Melee Basic Attack']);
    assert.equal(r.state.pendingAfterAction, undefined);
    assert.equal(evs(events, 'DecisionOpened').length, 0, 'no second window: the opportunity action is spent');
  });

  it('declined, nothing is made', () => {
    const r = table();
    const d = opened(r.do(WALK_AWAY));
    const events = r.do({ type: 'DeclineOA', actorId: 'hero', decisionId: d.id } as Command);
    assert.equal(evs(events, 'AttackDeclared').length, 0);
    assert.equal(r.state.pendingAfterAction, undefined);
  });

  it('an adjacent enemy\'s ranged attack provokes it too; the card waits for that attack to resolve', () => {
    const r = table({ orcPowers: [monsterAttack('Slam', 6, 'ac', '1d8+3', { basic: 'melee' }), javelin()] });
    const d = opened(r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-jav', targetIds: ['hero'] } as Command));
    assert.equal(d.kind, 'opportunityAttack');
    assert.equal((d as Extract<Decision, { kind: 'opportunityAttack' }>).provokedBy, 'ranged');
    assert.deepEqual((d as Extract<Decision, { kind: 'opportunityAttack' }>).options?.map(o => o.powerId), ['pw-ca']);
    r.d20(5, 15); // the javelin misses; then Combat Agility's attack hits
    const events = r.do({ type: 'TakeOA', actorId: 'hero', decisionId: d.id, powerId: 'pw-ca' } as Command);
    const decls = evs(events, 'AttackDeclared');
    assert.deepEqual(decls.map(a => a.powerName), ['Javelin', 'Combat Agility'], 'the javelin resolves first, then the card');
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'prone'));
  });

  it('an enemy two squares off is not "adjacent to you": no Combat Agility in the window (Threatening Reach)', () => {
    const r = table();
    r.at('orc').pos = { x: 7, y: 5, elev: 0 };
    r.at('hero').passives.features.push('threateningReach');
    const events = r.do({ type: 'Move', actorId: 'orc', path: [cell(8, 5), cell(9, 5)], mode: 'walk' });
    const d = evs(events, 'DecisionOpened')[0]?.decision as Extract<Decision, { kind: 'opportunityAttack' }> | undefined;
    if (d) assert.equal((d.options ?? []).some(o => o.powerId === 'pw-ca'), false);
  });

  it('a seat that answers automatically keeps the opportunity attack it always made', () => {
    const r = table({ auto: true });
    r.d20(15);
    const events = r.do(WALK_AWAY);
    assert.deepEqual(evs(events, 'AttackDeclared').filter(a => a.attackerId === 'hero').map(a => a.powerName), ['Melee Basic Attack']);
    assert.equal(r.state.pendingAfterAction, undefined);
  });

  it('if the orc is gone before its action completes, the queued card is dropped with a note', () => {
    // 0.8.318: the orc falls LATER IN THE SAME MOVE — leaving (7,5) provokes the brain-run ally at (8,4), whose
    // opportunity attack drops it — so the card was taken while the orc stood, and is dropped once the move ends.
    const r = runner(encounter({
      battlefield: arena(14, 12),
      combatants: [
        monster('orc', { name: 'Orc', pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 120, speed: 6, defenses: { ac: 10, fort: 12, ref: 12, will: 12 } }),
        pc('hero', { name: 'Hero', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0, controller: 'player:u1', speed: 6, abilities: FIGHTER, powers: [mba(8, '1d8+4', { id: 'pw-mba' }), ca()], weapon: longsword }),
        pc('ally', { name: 'Ally', pos: { x: 8, y: 4, elev: 0 }, initiativeBonus: 0, controller: 'brain', powers: [mba(8, '1d8+4', { id: 'pw-mba2' })], weapon: longsword }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    assert.equal(r.turn(), 'orc');
    r.at('orc').hp = 1;
    const d = opened(r.do(WALK_AWAY));
    assert.equal(d.forId, 'hero', 'the fighter is asked first (the square it threatens is left first)');
    r.d20(15); // the ally's opportunity attack hits
    const events = r.do({ type: 'TakeOA', actorId: 'hero', decisionId: d.id, powerId: 'pw-ca' } as Command);
    assert.ok(r.at('orc').status.dead || r.at('orc').hp <= 0, 'the ally dropped the orc mid-move');
    assert.ok(evs(events, 'Note').some(n => /Combat Agility: Orc is gone/.test(n.text)), JSON.stringify(evs(events, 'Note')));
    assert.deepEqual(evs(events, 'AttackDeclared').map(a => a.attackerId), ['ally'], 'only the ally swung');
    assert.equal(r.state.pendingAfterAction, undefined);
  });
});
