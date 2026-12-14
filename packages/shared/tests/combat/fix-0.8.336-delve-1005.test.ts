/**
 * 0.8.336 — a user's mWMj14RNZCGmueRR87X3 (Legend L15, party of four): the engine halves.
 *
 * PRINTED TEXT (prod compendium, 2026-10-05)
 *   Low Slash (Rogue Attack 3), Requirement: "You must be wielding a light blade." Melee weapon, Dex vs. Reflex.
 *   Sudden Bite (Druid Utility 2), Trigger: "An enemy provokes an opportunity attack from you." Effect: "You use wild
 *     shape to change into beast form. You then make the opportunity attack."
 *   Savage Rend (Druid Attack 1), Special: "This power can be used as a melee basic attack." Beast Form, Implement.
 *   Hamanu's Terrible Roar (Sorcerer-King's Boon), Property: "Whenever you hit a target with a power that pushes the
 *     target, you can push the target 1 extra square." A boon has no item slot (DMG2 p.138).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.336-delve-1005.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import type { Command, Effect, PowerDef, WeaponInfo } from '../../src/combat/types.js';
import { arena, encounter, evs, monster, pc, power, runner, type Runner } from './harness.js';

const handCrossbow = (): WeaponInfo => ({ name: 'Hand Crossbow', dieExpr: '1d6', groups: ['crossbow'], reach: 1, ranged: { normal: 10, long: 20 }, properties: ['load free'], enhancement: 3, proficiency: 2 });
const dagger = (): WeaponInfo => ({ name: 'Dagger', dieExpr: '1d4', groups: ['light blade'], reach: 1, ranged: { normal: 5, long: 10 }, properties: ['light thrown', 'off-hand'], enhancement: 2, proficiency: 3 });

const lowSlash = (): PowerDef => power({
  id: 'low-slash', name: 'Low Slash', usage: { kind: 'encounter' }, keywords: ['martial', 'weapon'],
  area: { kind: 'melee', reach: 1, weapon: true }, attack: { vs: 'ref', bonus: 9, kind: 'melee', weapon: true },
  requires: { kind: 'self.wielding', what: 'lightBlade' }, requirement: 'You must be wielding a light blade.',
  hit: [{ kind: 'damage', damage: { dice: '1d4+9', type: [], weaponHead: true } }, { kind: 'forcedMove', move: 'slide', squares: 1, who: 'target' }],
});

// ── 7. Low Slash beside a hand crossbow ─────────────────────────────────────────────────────────────────────────────
describe('0.8.336 #7 a melee weapon power the main hand cannot make is swung with the off-hand weapon', () => {
  const board = (offHand: WeaponInfo | null) => {
    const r = runner(encounter({
      battlefield: arena(12, 12),
      combatants: [
        pc('rogue', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, level: 15, className: 'rogue', weapon: handCrossbow(), offHand, powers: [lowSlash()] }),
        monster('ogre', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
      ],
    }));
    r.start();
    return r;
  };
  it('with the dagger in the off hand the card is legal and rolls the dagger (its die, its +2)', () => {
    const r = board(dagger());
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'rogue', powerId: 'low-slash', targetIds: ['ogre'] });
    const atk = evs(events, 'AttackResolved').find(a => a.attackerId === 'rogue');
    assert.ok(atk, JSON.stringify(evs(events, 'Note').map(n => n.text)));
    const rolls = evs(events, 'RollMade').filter(x => x.combatantId === 'rogue');
    assert.ok(rolls.some(x => /1d4/.test(x.expr)), `the dagger's die: ${rolls.map(x => x.expr).join(', ')}`);
    assert.ok(!rolls.some(x => /1d6/.test(x.expr)), 'never the crossbow');
  });
  it('with nothing in the off hand the requirement still refuses, naming what is in hand', () => {
    const r = board(null);
    assert.throws(() => r.do({ type: 'Attack', actorId: 'rogue', powerId: 'low-slash', targetIds: ['ogre'] }), /light blade/);
  });
});

// ── 1. A directed basic attack with two weapons in hand ─────────────────────────────────────────────────────────────
describe('0.8.336 #1 a directed basic attack offers each weapon that reaches the creature', () => {
  const mba = (): PowerDef => power({ id: 'mba', name: 'Melee Basic Attack', keywords: ['weapon'], area: { kind: 'melee', reach: 1, weapon: true }, attack: { vs: 'ac', bonus: 15, kind: 'melee', weapon: true }, basic: 'melee', hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: 'dex', type: [] } }] });
  const rba = (): PowerDef => power({ id: 'rba', name: 'Ranged Basic Attack', keywords: ['weapon'], area: { kind: 'ranged', range: 10, weapon: true }, attack: { vs: 'ac', bonus: 15, kind: 'ranged', weapon: true }, basic: 'ranged', hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: 'dex', type: [] } }] });
  const direct = (): PowerDef => power({
    id: 'direct', name: 'Direct the Strike', kind: 'utility', usage: { kind: 'atWill' }, keywords: ['martial'], area: { kind: 'ranged', range: 5 }, targets: { count: 'one', filter: 'ally' },
    effect: [{ kind: 'usePower', power: '$mba', who: 'newTarget', by: 'target', pick: { side: 'enemy', within: 10, seen: true, anyBasic: true } } as Effect],
  });
  it('the warlord\'s window lists the adjacent ogre twice — melee basic with the dagger, ranged basic with the crossbow', () => {
    const r = runner(encounter({
      battlefield: arena(14, 12),
      combatants: [
        pc('lord', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 20, level: 15, className: 'warlord', controller: 'player:u', powers: [direct()] }),
        pc('rogue', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, level: 15, className: 'rogue', controller: 'player:u', weapon: handCrossbow(), offHand: dagger(), powers: [mba(), rba()] }),
        monster('ogre', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    const events = r.do({ type: 'Attack', actorId: 'lord', powerId: 'direct', targetIds: ['rogue'] });
    const win = r.state.pendingDecisions.find(d => d.kind === 'chooseEffect') as Extract<import('../../src/combat/types.js').Decision, { kind: 'chooseEffect' }> | undefined;
    assert.ok(win, `a window: ${JSON.stringify(r.state.pendingDecisions.map(d => d.kind))} ${JSON.stringify(evs(events, 'Note').map(n => n.text))}`);
    const labels = win!.options.map(o => o.label);
    assert.ok(labels.some(l => /melee basic attack with Dagger/.test(l)), labels.join(' | '));
    assert.ok(labels.some(l => /ranged basic attack with Hand Crossbow/.test(l)), labels.join(' | '));
    // Taking the dagger: the melee basic is swung, with the dagger's die.
    const idx = labels.findIndex(l => /with Dagger/.test(l));
    r.d20(15);
    const after = r.do({ type: 'ChooseEffect', actorId: 'lord', decisionId: win!.id, option: String(idx) });
    const atk = evs(after, 'AttackResolved').find(a => a.attackerId === 'rogue');
    assert.ok(atk, JSON.stringify(evs(after, 'Note').map(n => n.text)));
    assert.equal(atk!.powerId, 'mba');
    assert.ok(evs(after, 'RollMade').some(x => x.combatantId === 'rogue' && /1d4/.test(x.expr)), 'the dagger rolled');
  });
});

// ── 6. Sudden Bite in beast form ────────────────────────────────────────────────────────────────────────────────────
describe('0.8.336 #6 Sudden Bite used in beast form keeps the form and swings the beast-form stand-in', () => {
  const wildShape = (): PowerDef => power({
    id: 'wild', name: 'Wild Shape', kind: 'utility', action: 'minor', usage: { kind: 'atWill' }, keywords: ['polymorph', 'primal'],
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    effect: [{ kind: 'stance', label: 'beast', modifiers: [], form: 'form', beastForm: true, toggle: true } as Effect],
  });
  const rend = (): PowerDef => power({
    id: 'rend', name: 'Savage Rend', keywords: ['beast form', 'implement', 'primal'], area: { kind: 'melee', reach: 1 },
    attack: { vs: 'ref', bonus: 15, kind: 'melee', implement: true }, basicSubstitute: { kind: 'melee', when: 'any' },
    hit: [{ kind: 'damage', damage: { dice: '1d8+9', type: [] } }, { kind: 'forcedMove', move: 'slide', squares: 1, who: 'target' }],
  });
  /** Sudden Bite as the compiler makes it (the setup of the run): a trigger card whose effects enter the form and make the OA. */
  const biteEffects = (): Effect[] => [{ kind: 'stance', label: 'beast', modifiers: [], form: 'form', sourcePower: 'Wild Shape' } as Effect, { kind: 'usePower', power: '$mba', who: 'triggering', opportunity: true } as Effect];
  const suddenBite = (): PowerDef => power({
    id: 'bite', name: 'Sudden Bite', kind: 'utility', action: 'opportunity', usage: { kind: 'encounter' }, keywords: ['primal'],
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    effect: biteEffects(),
    // The opportunity-action reaction card as the compiler makes it: the provocation is its trigger (`provokeResponses`).
    trigger: { when: 'enemyProvokes', who: 'enemy', actionCost: 'opportunity', then: { effects: biteEffects() } } as never,
  });
  const board = () => {
    const r = runner(encounter({
      battlefield: arena(12, 12),
      combatants: [
        pc('druid', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, level: 15, className: 'druid', controller: 'player:u', powers: [wildShape(), rend(), suddenBite()] }),
        monster('wolf', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    r.do({ type: 'Attack', actorId: 'druid', powerId: 'wild', targetIds: ['druid'] });
    return r;
  };
  const beastConds = (r: Runner) => r.at('druid').conditions.filter(c => c.kind === 'stance').map(c => c.sourceLabel);

  it('entering the form again from a card changes nothing: no exit, no re-entry, the same condition', () => {
    const r = board();
    const before = r.at('druid').conditions.find(c => c.kind === 'stance')!.id;
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'druid', effect: { kind: 'stance', label: 'beast', modifiers: [], form: 'form', sourcePower: 'Wild Shape' } as Effect, sourceId: 'druid' });
    assert.deepEqual(beastConds(r), ['beast']);
    assert.equal(r.at('druid').conditions.find(c => c.kind === 'stance')!.id, before, 'the very same condition');
    assert.equal(evs(events, 'StanceEnded').length, 0, JSON.stringify(evs(events, 'Note').map(n => n.text)));
    assert.ok(evs(events, 'Note').some(n => /already in beast form/.test(n.text)));
  });

  it('the wolf provokes, the druid answers with Sudden Bite: still in beast form, and Savage Rend is the opportunity attack', () => {
    const r = board();
    r.endTurn();
    assert.equal(r.turn(), 'wolf');
    // The wolf walks away from the druid: it provokes.
    const events = r.do({ type: 'Move', actorId: 'wolf', path: [{ x: 7, y: 5 }, { x: 8, y: 5 }], mode: 'walk' });
    const win = r.state.pendingDecisions.find(d => d.kind === 'opportunityAttack');
    assert.ok(win, `an opportunity window: ${JSON.stringify(r.state.pendingDecisions.map(d => d.kind))} ${JSON.stringify(evs(events, 'Note').map(n => n.text))}`);
    const opts = (win as { options?: Array<{ powerId: string; label: string }> }).options ?? [];
    const bite = opts.find(o => /Sudden Bite/.test(o.label) || o.powerId === 'bite');
    assert.ok(bite, `Sudden Bite offered: ${JSON.stringify(opts)}`);
    r.d20(15);
    const after = r.do({ type: 'TakeOA', actorId: 'druid', decisionId: win!.id, powerId: bite!.powerId } as Command);
    const notes = evs(after, 'Note').map(n => n.text);
    assert.deepEqual(beastConds(r), ['beast'], notes.join(' | '));
    assert.equal(evs(after, 'StanceEnded').length, 0, notes.join(' | '));
    const atk = evs(after, 'AttackResolved').find(a => a.attackerId === 'druid' && a.targetId === 'wolf');
    assert.ok(atk, `Savage Rend swung as the OA: ${notes.join(' | ')}`);
    assert.equal(atk!.powerId, 'rend');
  });
});
