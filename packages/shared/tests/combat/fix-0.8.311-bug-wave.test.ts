/**
 * 0.8.311 (schema 74) — the Sep 19 bug wave, one release:
 *   1. Crippling Crush: "When you immobilize or slow an enemy with a weapon attack using a hammer or a mace" is
 *      the OWNER inflicting a condition (conditionApplied, causedByMe), not "an enemy attacks you"; a sheet
 *      wielding neither group does not get the feat at all.
 *   2. Iron Resurgence: "You or one ally; must be bloodied and have at least two healing surges remaining" is a
 *      predicate over one target (bloodied AND surges ≥ 2), not a manual leaf and not two targets.
 *   3. Flame Seed: "the squares adjacent to the target become a fiery zone" is a burst 1 around the target where
 *      it stands, minus its own square.
 *   4. Predator's Flurry: "You shift 2 squares and then make a secondary attack" swings the secondary AFTER the
 *      shift, where the pick can reach what the shift reached.
 *   5. Centered Flurry of Blows: the seat is ASKED (use now / hold for a later hit); holding keeps the once-per-round
 *      budget; using it slides the target to another square adjacent to the monk (the seat picks).
 *   6. Draconic Challenge: dragon breath's targets get the paladin's divine sanction until the start of its next turn.
 *   7. Circle of Shelter / "except you": a zone's difficult terrain is judged per mover.
 *   8. Staff of the Faithful Arcanist: "As the cleric's healing word power" compiles as Healing Word.
 *   9. The log: a rider's damage (the flurry, a curse) is its own line, and every swing carries its damage roll.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.311-bug-wave.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { compileFeature, weaponGroupsNamed } from '../../src/combat/compileFeature.js';
import { classFeaturesFor } from '../../src/combat/featureOverrides.js';
import { targetPredicateFrom } from '../../src/combat/targetText.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { compileItemPower, parseItemPowerBlock } from '../../src/combat/compileItemPower.js';
import { buildTerrain, zoneDifficultFor, entryCost } from '../../src/combat/geometry.js';
import { combatLogFromEvents } from '../../src/combat/logEntries.js';
import type { AbilityKey, Effect, PowerDef, TriggerDef, Zone } from '../../src/combat/types.js';
import { arena, cell, encounter, evs, mba, monster, pc, power, runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 18, con: 18, dex: 14, int: 10, wis: 18, cha: 16 };

function card(over: Partial<PcPowerInput> & { name: string }): PcPowerInput {
  return {
    id: over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), usage: 'At-Will', actionType: 'Standard Action', attackType: null, keywords: [],
    className: null, target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null,
    computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: 'Attack', level: 1, ...over,
  };
}

// ── 1. Crippling Crush ────────────────────────────────────────────────────
describe('0.8.311 — Crippling Crush is "you inflict a condition", not "an enemy attacks you"', () => {
  const TEXT = 'When you immobilize or slow an enemy with a weapon attack using a hammer or a mace, that enemy takes extra damage equal to your Constitution modifier.';
  it('the head parses as conditionApplied on an enemy, caused by the owner', () => {
    const t = parseTriggerText('When you immobilize or slow an enemy with a weapon attack using a hammer or a mace', 'you');
    assert.ok(t);
    assert.equal(t!.when, 'conditionApplied');
    assert.equal(t!.who, 'enemy');
    assert.deepEqual(t!.filter?.condition, ['immobilized', 'slowed']);
    assert.equal(t!.filter?.causedByMe, true);
  });
  it('a hammer wielder gets the trigger; an axe wielder gets a note, no trigger', () => {
    const feat = { id: 'f', name: 'Crippling Crush', kind: 'feat' as const, text: TEXT };
    const hammer = compileFeature(feat, { level: 7, abilities: AB, weaponGroups: ['hammer'] });
    assert.equal(hammer.triggers?.length, 1);
    assert.equal(hammer.triggers![0].when, 'conditionApplied');
    const axe = compileFeature(feat, { level: 7, abilities: AB, weaponGroups: ['axe'] });
    assert.equal(axe.triggers?.length ?? 0, 0);
    assert.ok(axe.lines.some(l => /requires hammer or mace/.test(l.note ?? '')), JSON.stringify(axe.lines));
    assert.deepEqual(weaponGroupsNamed('with an axe, a hammer, or a pick'), ['axe', 'hammer', 'pick']);
    assert.deepEqual(weaponGroupsNamed('when you hit with a melee attack'), []);
  });
  it('in play: the warden slows with a hit and the extra damage lands; an enemy hitting the warden deals nothing back', () => {
    const feat = compileFeature({ id: 'f', name: 'Crippling Crush', kind: 'feat', text: TEXT }, { level: 7, abilities: AB, weaponGroups: ['hammer'] });
    const slowing = power({
      id: 'pw-weight', name: 'Weight of Earth', keywords: ['weapon', 'primal'],
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
      hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }, { kind: 'condition', condition: 'slowed', duration: 'eont', who: 'target' }],
    });
    // 0.8.357 (Track G, G-h): the head's own words are judged in play now — "with a weapon attack using a hammer or a
    // mace" is the attack that laid the condition — so the warden holds the hammer its feat was compiled for (the seat had
    // the harness's longsword, which the compile-time gate alone never looked at).
    const r = runner(encounter({ combatants: [
      pc('warden', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, level: 7, abilities: AB, powers: [mba(12, '1d8+6', { id: 'pw-mba' }), slowing], triggers: feat.triggers,
        weapon: { name: 'Warhammer', dieExpr: '1d10', groups: ['hammer'], properties: ['versatile'], proficiency: 2 } as never }),
      monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    assert.equal(r.turn(), 'warden');
    r.d20(15);
    const hit = r.do({ type: 'Attack', actorId: 'warden', powerId: 'pw-weight', targetIds: ['orc'] });
    const crush = evs(hit, 'DamageApplied').filter(e => e.label === 'Crippling Crush');
    assert.equal(crush.length, 1, 'the feat dealt its damage once');
    assert.equal(crush[0].targetId, 'orc');
    assert.equal(crush[0].amount, 4, 'Constitution modifier');
    r.endTurn();
    assert.equal(r.turn(), 'orc');
    r.d20(19);
    const swing = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['warden'] });
    assert.equal(evs(swing, 'DamageApplied').filter(e => e.label === 'Crippling Crush').length, 0, 'an enemy attacking the warden is not the feat\'s event');
  });
});

// ── 2. Iron Resurgence ────────────────────────────────────────────────────
describe('0.8.311 — Iron Resurgence targets one bloodied ally with two surges left', () => {
  it('the target line is a predicate, and its "two" is not a target count', () => {
    const p = targetPredicateFrom('You or one ally; must be bloodied and have at least two healing surges remaining');
    assert.deepEqual(p, { kind: 'and', all: [{ kind: 'target.isBloodied' }, { kind: 'target.surgesAtLeast', count: 2 }] });
    const c = compilePcPower(card({ name: 'Iron Resurgence', type: 'Utility', usage: 'Encounter', actionType: 'Minor Action', attackType: 'Melee 1', keywords: ['Healing'],
      target: 'You or one ally; must be bloodied and have at least two healing surges remaining',
      effectLine: 'The target loses a healing surge and can then spend one or two healing surges. The target also gains temporary hit points equal to half his or her healing surge value.' }),
      { level: 3, abilities: AB });
    assert.equal(c.def.targets.count, 'one');
    assert.equal(c.def.targets.filter, 'allyOrSelf');
    assert.equal(c.def.targets.predicate?.kind, 'and');
  });
  it('in play: a bloodied ally with surges is legal; one at full hit points is not; one with a single surge is not', () => {
    const iron = power({
      id: 'pw-iron', name: 'Iron Resurgence', kind: 'utility', action: 'minor', usage: { kind: 'encounter' }, keywords: ['healing'],
      area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'allyOrSelf', predicate: { kind: 'and', all: [{ kind: 'target.isBloodied' }, { kind: 'target.surgesAtLeast', count: 2 }] } },
      effect: [{ kind: 'heal', asTempHp: true, abilityFactor: 0.5, surge: true, noSurgeSpent: true, who: 'target', allowUnconscious: true } as Effect],
    });
    const r = runner(encounter({ combatants: [
      pc('medic', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, level: 3, abilities: AB, powers: [mba(8), iron] }),
      pc('hurt', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 10, maxHp: 30, surges: 4 }),
      pc('fresh', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 30, surges: 4 }),
      pc('spent', { pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 30, surges: 1 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.at('hurt').hp = 10;
    r.at('spent').hp = 10;
    assert.equal(r.check({ type: 'UsePower', actorId: 'medic', powerId: 'pw-iron', targetIds: ['hurt'] }).legal, true, 'bloodied, four surges');
    assert.equal(r.check({ type: 'UsePower', actorId: 'medic', powerId: 'pw-iron', targetIds: ['fresh'] }).legal, false, 'not bloodied');
    assert.equal(r.check({ type: 'UsePower', actorId: 'medic', powerId: 'pw-iron', targetIds: ['spent'] }).legal, false, 'one surge');
  });
});

// ── 3. Flame Seed ─────────────────────────────────────────────────────────
describe('0.8.311 — Flame Seed\'s zone is the squares around the target', () => {
  const seed = () => compilePcPower(card({ name: 'Flame Seed', attackType: 'Ranged 10', rangeLine: 'Ranged 10', keywords: ['Fire', 'Implement', 'Primal', 'Zone'], target: 'One creature',
    attackLine: 'Wisdom vs. Reflex', computedAttackBonus: 20, targetDefense: 'Reflex',
    hitLine: '1d6 fire damage, and the squares adjacent to the target become a fiery zone that lasts until the end of your next turn. Any enemy that enters the zone or starts its turn there takes fire damage equal to your Wisdom modifier.' }),
    { level: 1, abilities: AB });
  it('compiles as a burst 1 anchored on the target without its own square, enemies hurt on entry and at turn start', () => {
    const c = seed();
    const z = c.def.hit.find(e => e.kind === 'zone') as Extract<Effect, { kind: 'zone' }>;
    assert.ok(z, 'a zone rides the hit');
    assert.deepEqual(z.shape, { kind: 'closeBurst', size: 1 });
    assert.equal(z.anchor, 'target');
    assert.equal(z.excludeCenter, true);
    assert.equal(z.effects.filter, 'enemy');
    assert.ok(z.effects.onEnter?.length && z.effects.onStartTurn?.length);
    assert.deepEqual(c.notAutomated, []);
  });
  it('in play: the zone covers the eight squares around the target', () => {
    const r = runner(encounter({ combatants: [
      pc('druid', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, level: 1, abilities: AB, className: 'druid', powers: [mba(8), seed().def] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 40 }),
    ] }));
    r.start();
    r.d20(19);
    const legal = r.check({ type: 'Attack', actorId: 'druid', powerId: 'flame-seed', targetIds: ['orc'] });
    assert.ok(legal.legal, legal.reasons.join('; '));
    const use = r.do({ type: 'Attack', actorId: 'druid', powerId: 'flame-seed', targetIds: ['orc'] });
    const zone = evs(use, 'ZoneCreated')[0];
    assert.ok(zone, 'the zone was created');
    assert.equal(zone.cells.length, 8);
    assert.ok(!zone.cells.includes('6,5'), 'the target\'s own square is not in it');
    assert.ok(zone.cells.includes('5,5') && zone.cells.includes('7,6'));
  });
});

// ── 4. Predator's Flurry ──────────────────────────────────────────────────
describe('0.8.311 — "shift and then make a secondary attack" swings after the shift', () => {
  it('the compiler flags the ordering', () => {
    const c = compilePcPower(card({ name: "Predator's Flurry", usage: 'Encounter', attackType: 'Melee touch', keywords: ['Beast Form', 'Implement', 'Primal'], className: 'Druid', level: 3,
      target: 'One creature', attackLine: 'Wisdom vs. Reflex', hitLine: '1d6 + Wisdom modifier damage, and the primary target is dazed until the end of your next turn.',
      effectLine: 'You shift 2 squares and then make a secondary attack.',
      secondaryAttackLine: 'Wisdom vs. Reflex', secondaryTargetLine: 'One creature other than the primary target', secondaryHitLine: '1d6 + Wisdom modifier damage, and the secondary target is dazed until the end of your next turn.' }),
      { level: 3, abilities: AB });
    assert.equal(c.def.secondaryAlways, true);
    assert.equal(c.def.secondaryAfterEffect, true);
  });
  it('in play: the shift lands before the secondary attack is rolled', () => {
    const secondary: PowerDef = power({
      id: 'pw-flurry-2', name: "Predator's Flurry (secondary)", action: 'none', area: { kind: 'melee', reach: 1 },
      targets: { count: 'one', filter: 'creature', exclude: 'primaryTarget' }, attack: { vs: 'ref', bonus: 20, kind: 'melee' },
      hit: [{ kind: 'damage', damage: { flat: 7, type: [] } }],
    });
    const flurry: PowerDef = power({
      id: 'pw-flurry', name: "Predator's Flurry", usage: { kind: 'encounter' }, area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ref', bonus: 20, kind: 'melee' }, hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }],
      effect: [{ kind: 'shift', squares: 2, who: 'self' } as Effect], secondary, secondaryAlways: true, secondaryAfterEffect: true,
    });
    // The seat chooses the shift (a player seat, windows open): it walks to (6,5), beside the far orc, and the
    // secondary — "one creature other than the primary target" — is the far orc, rolled only once it is there.
    const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      pc('druid', { pos: { x: 4, y: 4, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, level: 3, abilities: AB, className: 'druid', powers: [mba(8), flurry] }),
      monster('near', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 40 }),
      monster('far', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 40 }),
    ] }));
    r.start();
    r.d20(15, 15);
    const use = r.do({ type: 'Attack', actorId: 'druid', powerId: 'pw-flurry', targetIds: ['near'] });
    assert.equal(evs(use, 'AttackResolved').length, 1, 'only the primary has rolled before the shift is chosen');
    const move = evs(use, 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'moveDestination');
    assert.ok(move, 'the shift asks the seat where');
    const after = r.do({ type: 'ChooseMoveDestination', actorId: 'druid', decisionId: move!.id, cell: { x: 6, y: 5 } });
    const types = after.map(e => e.body.type);
    const shifted = types.indexOf('Shifted');
    const resolved = after.filter(e => e.body.type === 'AttackResolved');
    assert.ok(shifted >= 0, 'the druid shifted');
    assert.equal(resolved.length, 1, 'the secondary rolled once the shift was made');
    assert.ok(after.indexOf(resolved[0]) > shifted, 'the secondary attack came after the shift');
    assert.equal((resolved[0].body as { targetId: string }).targetId, 'far', 'and reached the creature the shift brought into reach');
  });
});

// ── 5. Centered Flurry of Blows: offered, holdable, and the slide ─────────
describe('0.8.311 — the flurry is offered to the seat; holding keeps it; using it slides', () => {
  const flurryCard = () => compilePcPower(card({ name: 'Centered Flurry of Blows', type: 'Feature', usage: 'At-Will', actionType: 'No Action', attackType: 'Melee 1', keywords: ['Psionic'], className: 'Monk',
    target: 'One creature', triggerLine: 'You hit with an attack during your turn', specialLine: 'You can use this power only once per round.',
    effectLine: 'The target takes damage equal to 2 + your Wisdom modifier, and you slide it 1 square to a square adjacent to you, or 1 square in any direction if the target wasn\'t targeted by the triggering attack.' }),
    { level: 5, abilities: AB }).def;
  const board = () => {
    const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      pc('monk', { pos: { x: 4, y: 4, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, level: 5, abilities: AB, className: 'monk', powers: [mba(12, '1d8+6', { id: 'pw-mba' }), mba(12, '1d8+6', { id: 'pw-minor', name: 'Quick Jab', action: 'minor' }), flurryCard()] }),
      monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
      monster('far', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    assert.equal(r.turn(), 'monk');
    return r;
  };
  it('a hit opens a window that lapses into use and names its hold', () => {
    const r = board();
    r.d20(19);
    const hit = r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-mba', targetIds: ['orc'] });
    const win = evs(hit, 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'reaction');
    assert.ok(win, 'the flurry was offered');
    assert.equal((win as { timeoutUses?: string }).timeoutUses, 'centered-flurry-of-blows');
    assert.equal((win as { declineLabel?: string }).declineLabel, 'Save it for a later hit');
    assert.equal(evs(hit, 'DamageApplied').filter(e => e.label === 'Centered Flurry of Blows').length, 0, 'nothing landed before the answer');
  });
  it('holding keeps the once-per-round budget: the next hit this turn offers it again', () => {
    const r = board();
    r.d20(19);
    const first = r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-mba', targetIds: ['orc'] });
    const win = evs(first, 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'reaction')!;
    const held = r.do({ type: 'DeclineReaction', actorId: 'monk', decisionId: win.id });
    assert.equal(evs(held, 'DamageApplied').length, 0);
    r.d20(19);
    const second = r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-minor', targetIds: ['orc'] });
    assert.ok(evs(second, 'DecisionOpened').some(e => e.decision.kind === 'reaction'), 'offered again on the second hit');
  });
  it('using it deals the damage and asks where the target slides — squares that stay adjacent, not its own', () => {
    const r = board();
    r.d20(19);
    const hit = r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-mba', targetIds: ['orc'] });
    const win = evs(hit, 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'reaction')!;
    const used = r.do({ type: 'React', actorId: 'monk', decisionId: win.id, powerId: 'centered-flurry-of-blows' });
    const dmg = evs(used, 'DamageApplied').filter(e => e.label === 'Centered Flurry of Blows');
    assert.equal(dmg.length, 1);
    assert.equal(dmg[0].amount, 6, '2 + Wisdom modifier');
    const slide = evs(used, 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'forcedMoveDestination') as { candidates: Array<{ x: number; y: number }> } | undefined;
    assert.ok(slide, 'the seat picks the slide');
    assert.ok(slide!.candidates.length > 0);
    for (const c of slide!.candidates) {
      assert.ok(Math.max(Math.abs(c.x - 4), Math.abs(c.y - 4)) === 1, `${c.x},${c.y} stays adjacent to the monk`);
      assert.ok(!(c.x === 5 && c.y === 4), 'not the square it already stands in');
    }
  });
});

// ── 6. Draconic Challenge ─────────────────────────────────────────────────
describe('0.8.311 — Draconic Challenge sanctions every enemy the breath targeted', () => {
  it('the override is a usedPower trigger on dragon breath marking each targeted enemy', () => {
    const data = classFeaturesFor('paladin', 5, ['Draconic Challenge'], { abilities: AB });
    const t = (data.triggers ?? []).find(x => x.feature === 'draconicChallenge') as TriggerDef;
    assert.ok(t);
    assert.equal(t.when, 'usedPower');
    assert.deepEqual(t.filter?.powerName, ['dragon breath']);
    assert.deepEqual(t.then.effects?.[0], { kind: 'mark', duration: 'sont', feature: 'divineSanction', who: 'eachTargetEnemy' });
  });
  it('in play: both breath targets are marked, hit or miss; the ally in the blast is not', () => {
    const data = classFeaturesFor('paladin', 5, ['Draconic Challenge', 'Divine Sanction'], { abilities: AB });
    const breath: PowerDef = power({
      id: 'pw-breath', name: 'Dragon Breath', usage: { kind: 'encounter' }, action: 'minor', area: { kind: 'closeBlast', size: 3 }, targets: { count: 'each', filter: 'creature' },
      attack: { vs: 'ref', bonus: 4, kind: 'close' }, hit: [{ kind: 'damage', damage: { dice: '1d6', type: ['fire'] } }],
    });
    const r = runner(encounter({ combatants: [
      pc('paladin', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 20, level: 5, abilities: AB, className: 'paladin', powers: [mba(10), breath], triggers: data.triggers, features: data.features }),
      pc('ally', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10 }),
      monster('a', { pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 40 }),
      monster('b', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 40 }),
    ] }));
    r.start();
    r.d20(19, 1, 1);
    const use = r.do({ type: 'Attack', actorId: 'paladin', powerId: 'pw-breath', targetIds: ['a', 'b', 'ally'], origin: { x: 3, y: 3 } });
    const marks = evs(use, 'MarkApplied').filter(e => e.feature === 'divineSanction');
    assert.deepEqual(marks.map(m => m.targetId).sort(), ['a', 'b']);
  });
});

// ── 7. Difficult terrain per mover ────────────────────────────────────────
describe('0.8.311 — a zone\'s difficult terrain is judged per mover', () => {
  const zone = (effects: Zone['effects']): Zone => ({ id: 'zn-1', label: 'Nature\'s Growth', ownerId: 'druid', cells: ['5,5', '6,5'], effects, duration: { kind: 'encounter' }, enteredThisTurn: [], createdRound: 1 } as unknown as Zone);
  const state = () => encounter({ combatants: [
    pc('druid', { pos: { x: 1, y: 1, elev: 0 } }), pc('ally', { pos: { x: 1, y: 2, elev: 0 } }), monster('orc', { pos: { x: 9, y: 9, elev: 0 } }),
  ] });
  it('"except you" exempts the maker only', () => {
    const s = state();
    const t = buildTerrain(s.battlefield, [zone({ difficult: true, exceptOwner: true })]);
    assert.equal(zoneDifficultFor(t, s, s.combatants.druid)('5,5'), false);
    assert.equal(zoneDifficultFor(t, s, s.combatants.ally)('5,5'), true);
    assert.equal(zoneDifficultFor(t, s, s.combatants.orc)('5,5'), true);
    assert.equal(zoneDifficultFor(t, s, s.combatants.orc)('7,7'), false, 'outside the zone');
  });
  it('Circle of Shelter: enemies alone pay', () => {
    const s = state();
    const t = buildTerrain(s.battlefield, [zone({ difficult: true, filters: { difficult: 'enemy' } })]);
    assert.equal(zoneDifficultFor(t, s, s.combatants.ally)('6,5'), false);
    assert.equal(zoneDifficultFor(t, s, s.combatants.druid)('6,5'), false);
    assert.equal(zoneDifficultFor(t, s, s.combatants.orc)('6,5'), true);
    assert.equal(entryCost(t, s.battlefield, cell(5, 4), cell(5, 5), 1, false, false, false, zoneDifficultFor(t, s, s.combatants.orc)).cost, 2);
    assert.equal(entryCost(t, s.battlefield, cell(5, 4), cell(5, 5), 1, false, false, false, zoneDifficultFor(t, s, s.combatants.ally)).cost, 1);
  });
  it('the override grants the standing feature and a Nature\'s Growth placed by its holder hinders enemies only', () => {
    const data = classFeaturesFor('druid', 1, ['Circle of Shelter'], { abilities: AB });
    assert.deepEqual(data.features, ['unhinderingGrowth']);
    const growth: PowerDef = power({
      id: 'pw-growth', name: "Nature's Growth", kind: 'utility', action: 'minor', usage: { kind: 'encounter' }, keywords: ['primal', 'zone'],
      area: { kind: 'areaBurst', size: 1, within: 10 }, targets: { count: 0 as unknown as 'one', filter: 'enemy' },
      effect: [{ kind: 'zone', shape: { kind: 'areaBurst', size: 1, within: 10 }, effects: { difficult: true, exceptOwner: true }, duration: 'encounter', label: "Nature's Growth" } as Effect],
    });
    const r = runner(encounter({ combatants: [
      pc('druid', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, className: 'druid', powers: [mba(8), growth], features: data.features }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 } }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'druid', powerId: 'pw-growth', targetIds: [], origin: { x: 5, y: 5 } });
    const z = r.state.zones[0];
    assert.ok(z, 'the zone stands');
    assert.equal(z.effects.filters?.difficult, 'enemy');
  });
});

// ── 8. The staff that borrows Healing Word ────────────────────────────────
describe('0.8.311 — "As the cleric\'s healing word power" compiles as Healing Word', () => {
  it('parses into a close burst 5 surge heal with the level\'s dice', () => {
    const text = 'Power (Daily • Divine, Healing): Minor. As the cleric\'s healing word power (Player\'s Handbook, page 62).';
    const { input } = parseItemPowerBlock(text, 'Staff of the Faithful Arcanist +2', 'Daily');
    assert.equal(input.target, 'You or one ally in the burst');
    assert.ok(/healing surge/.test(input.effectLine ?? ''));
    const c = compileItemPower(text, 'Staff of the Faithful Arcanist +2', 'Daily', { level: 8, abilities: AB, weaponDieExpr: '1d8' });
    const heal = c.def.effect.find(e => e.kind === 'heal') as Extract<Effect, { kind: 'heal' }> | undefined;
    assert.ok(heal, JSON.stringify(c.def.effect));
    assert.equal(heal!.surge, true);
    assert.equal(heal!.dice, '2d6', 'level 8 reads the Level 6 line');
    assert.equal(c.def.usage.kind, 'itemDaily');
    assert.deepEqual(c.notAutomated, []);
  });
});

// ── 9. The log: a rider's damage is its own line; swings carry their dice ─
describe('0.8.311 — the log names rider damage and shows the damage roll', () => {
  it('the flurry\'s 6 is a line of its own, and the swing shows "1d8+6 → [n] = total"', () => {
    const flurryTrigger: TriggerDef = {
      when: 'afterAttack', who: 'self', filter: { onlyOnHit: true, oncePerRound: true, ownTurn: true },
      then: { effects: [{ kind: 'damage', damage: { dice: '6', type: [], auto: true }, who: 'target' }] },
      actionCost: 'none', auto: true, label: 'Centered Flurry of Blows', feature: 'flurry',
    };
    const flurry = power({ id: 'pw-flurry', name: 'Centered Flurry of Blows', kind: 'feature', action: 'none', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, trigger: flurryTrigger });
    const r = runner(encounter({ combatants: [
      pc('monk', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, level: 5, abilities: AB, powers: [mba(12, '1d8+6', { id: 'pw-mba' }), flurry] }),
      monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    r.d20(19);
    r.die(8, 5);
    const hit = r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-mba', targetIds: ['orc'] });
    const drafts = combatLogFromEvents(r.state, hit);
    const swing = drafts.find(d => d.entry.kind === 'power' && d.entry.power?.name === 'Melee Basic Attack');
    assert.ok(swing, 'the swing has its entry');
    const row = swing!.entry.targets![0];
    assert.equal(row.damage?.total, 11, 'the swing\'s own damage, not the flurry\'s too');
    assert.equal(row.roll, '1d8+6 → [5] = 11');
    const rider = drafts.find(d => d.entry.kind === 'damage' && d.entry.power?.name === 'Centered Flurry of Blows');
    assert.ok(rider, 'the flurry\'s damage is its own line');
    assert.equal(rider!.entry.targets![0].damage?.total, 6);
  });
});
