/**
 * 0.8.312 (schema 75) — the items 0.8.311 left owed:
 *   1. Centered Flurry of Blows: "you slide it 1 square to a square adjacent to you, OR 1 square in any direction
 *      if the target wasn't targeted by the triggering attack" — the destination binds only the triggering attack's
 *      own target; a flurry pick the attack did not target slides anywhere (`forcedMove.destinationOnlyIfTargeted`).
 *   2. Iron Resurgence: "The target loses a healing surge and can then spend one or two healing surges" — a branch
 *      the TARGET's seat answers (`choose.decider: 'target'`); two surges heal twice the value and leave the sheet.
 *   3. Nature's Wrath: a free-action feature card the warden presses at any point of its own turn
 *      (`PowerDef.ownTurnOnly`), refused on anyone else's; the end-of-turn mark stays.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.312-owed.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { classFeaturesFor } from '../../src/combat/featureOverrides.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import type { AbilityKey, Effect, PowerDef } from '../../src/combat/types.js';
import { encounter, evs, mba, monster, pc, power, runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 18, con: 18, dex: 14, int: 10, wis: 18, cha: 16 };

function card(over: Partial<PcPowerInput> & { name: string }): PcPowerInput {
  return {
    id: over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), usage: 'At-Will', actionType: 'Standard Action', attackType: null, keywords: [],
    className: null, target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null,
    computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: 'Attack', level: 1, ...over,
  };
}

// ── 1. Centered Flurry: any direction when the pick was not a target ───────
describe('0.8.312 — Centered Flurry slides a non-target in any direction', () => {
  const flurryCard = () => compilePcPower(card({ name: 'Centered Flurry of Blows', type: 'Feature', usage: 'At-Will', actionType: 'No Action', attackType: 'Melee 1', keywords: ['Psionic'], className: 'Monk',
    target: 'One creature', triggerLine: 'You hit with an attack during your turn', specialLine: 'You can use this power only once per round.',
    effectLine: 'The target takes damage equal to 2 + your Wisdom modifier, and you slide it 1 square to a square adjacent to you, or 1 square in any direction if the target wasn\'t targeted by the triggering attack.' }),
    { level: 5, abilities: AB });
  it('the source card compiles the alternative as a flag on the slide, with nothing left noted', () => {
    const c = flurryCard();
    const slide = c.def.effect.find(e => e.kind === 'forcedMove') as Extract<Effect, { kind: 'forcedMove' }>;
    assert.ok(slide);
    assert.equal(slide.destination, 'adjacentToSelf');
    assert.equal(slide.destinationOnlyIfTargeted, true);
    assert.equal(c.notAutomated.length, 0, c.notAutomated.join(' | '));
  });
  it('the class-feature override carries the same flag', () => {
    const data = classFeaturesFor('monk', 5, ['Centered Flurry of Blows'], { abilities: AB });
    const t = (data.triggers ?? []).find(x => x.feature === 'flurry');
    assert.ok(t);
    const packet = t!.then.effects?.[0] as Extract<Effect, { kind: 'choose' }>;
    const slide = packet.then.find(e => e.kind === 'forcedMove') as Extract<Effect, { kind: 'forcedMove' }>;
    assert.equal(slide.destination, 'adjacentToSelf');
    assert.equal(slide.destinationOnlyIfTargeted, true);
    assert.ok(!(data.notAutomated ?? []).some(n => /destination constraint/.test(n)));
  });
  const board = () => {
    const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      pc('monk', { pos: { x: 4, y: 4, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, level: 5, abilities: AB, className: 'monk', powers: [mba(12, '1d8+6', { id: 'pw-mba' }), flurryCard().def] }),
      monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
      monster('goblin', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    assert.equal(r.turn(), 'monk');
    r.d20(19);
    const hit = r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-mba', targetIds: ['orc'] });
    const win = evs(hit, 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'reaction')!;
    const used = r.do({ type: 'React', actorId: 'monk', decisionId: win.id, powerId: 'centered-flurry-of-blows' });
    const pick = evs(used, 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'chooseTarget')!;
    assert.ok(pick, 'two adjacent enemies: the seat picks');
    return { r, pick };
  };
  it('the attack\'s own target still slides only to squares adjacent to the monk', () => {
    const { r, pick } = board();
    const done = r.do({ type: 'ChooseTarget', actorId: 'monk', decisionId: pick.id, targetId: 'orc' });
    const slide = evs(done, 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'forcedMoveDestination') as { candidates: Array<{ x: number; y: number }> };
    assert.ok(slide);
    for (const c of slide.candidates) assert.equal(Math.max(Math.abs(c.x - 4), Math.abs(c.y - 4)), 1, `${c.x},${c.y} adjacent`);
  });
  it('a pick the attack did not target may slide away from the monk', () => {
    const { r, pick } = board();
    const done = r.do({ type: 'ChooseTarget', actorId: 'monk', decisionId: pick.id, targetId: 'goblin' });
    assert.ok(evs(done, 'DamageApplied').some(e => e.targetId === 'goblin' && e.label === 'Centered Flurry of Blows'));
    const slide = evs(done, 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'forcedMoveDestination') as { candidates: Array<{ x: number; y: number }> };
    assert.ok(slide, 'the seat aims the slide');
    assert.ok(slide.candidates.some(c => Math.max(Math.abs(c.x - 4), Math.abs(c.y - 4)) === 2), 'a square two away from the monk is offered');
    assert.ok(evs(done, 'Note').some(n => /any direction/.test(n.text)), 'the log says why');
  });
});

// ── 1b. The window keeps the attack's target list (Stone Fist's +2 came back) ──
describe('0.8.312 — an offered flurry answered by the seat still knows who the attack targeted', () => {
  it('Stone Fist deals its not-targeted bonus to a pick the attack did not target', () => {
    const stone = compilePcPower(card({ name: 'Stone Fist Flurry of Blows', type: 'Feature', usage: 'At-Will', actionType: 'No Action', attackType: 'Melee 1', keywords: ['Psionic'], className: 'Monk',
      target: 'One creature', triggerLine: 'You hit with an attack during your turn', specialLine: 'You can use this power only once per round.',
      effectLine: 'The target takes 3 + your Strength modifier damage. If the target wasn\'t targeted by the triggering attack, the damage increases by 2 (4 at 11th level and 6 at 21st level).' }),
      { level: 5, abilities: AB }).def;
    const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      pc('monk', { pos: { x: 4, y: 4, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, level: 5, abilities: AB, className: 'monk', powers: [mba(12, '1d8+6', { id: 'pw-mba' }), stone] }),
      monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
      monster('goblin', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    r.d20(19);
    const hit = r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-mba', targetIds: ['orc'] });
    const win = evs(hit, 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'reaction')!;
    assert.deepEqual((win as { targetIds?: string[] }).targetIds, ['orc'], 'the window carries the attack\'s targets');
    const used = r.do({ type: 'React', actorId: 'monk', decisionId: win.id, powerId: 'stone-fist-flurry-of-blows' });
    const pick = evs(used, 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'chooseTarget')!;
    const done = r.do({ type: 'ChooseTarget', actorId: 'monk', decisionId: pick.id, targetId: 'goblin' });
    const dmg = evs(done, 'DamageApplied').find(e => e.targetId === 'goblin' && e.label === 'Stone Fist Flurry of Blows');
    assert.ok(dmg);
    assert.equal(dmg!.amount, 3 + 4 + 2, '3 + Str, plus 2 for a creature the attack did not target');
  });
});

// ── 2. Iron Resurgence: one or two surges, the target's call ──────────────
describe('0.8.312 — Iron Resurgence lets the target spend one or two surges', () => {
  it('compiles as a branch the target decides, with nothing left noted', () => {
    const c = compilePcPower(card({ name: 'Iron Resurgence', type: 'Utility', usage: 'Encounter', actionType: 'Minor Action', attackType: 'Melee 1', keywords: ['Healing'],
      target: 'You or one ally; must be bloodied and have at least two healing surges remaining',
      effectLine: 'The target loses a healing surge and can then spend one or two healing surges. The target also gains temporary hit points equal to half his or her healing surge value.' }),
      { level: 3, abilities: AB });
    assert.equal(c.notAutomated.length, 0, c.notAutomated.join(' | '));
    const choose = c.def.effect.find(e => e.kind === 'choose') as Extract<Effect, { kind: 'choose' }>;
    assert.ok(choose);
    assert.equal(choose.decider, 'target');
    assert.equal(choose.options?.length, 2);
    const two = choose.options![1].then[0] as Extract<Effect, { kind: 'heal' }>;
    assert.equal(two.surge, true);
    assert.equal(two.surgeCount, 2);
  });
  it('in play: the window opens for the ally\'s seat; two surges heal twice the value and three leave the sheet', () => {
    const iron = power({
      id: 'pw-iron', name: 'Iron Resurgence', kind: 'utility', action: 'minor', usage: { kind: 'encounter' }, keywords: ['healing'],
      area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'allyOrSelf' },
      effect: [
        { kind: 'loseSurge', who: 'target' },
        { kind: 'choose', who: 'target', then: [], decider: 'target', options: [
          { label: 'Spend one healing surge', then: [{ kind: 'heal', surge: true, who: 'target' }] },
          { label: 'Spend two healing surges', then: [{ kind: 'heal', surge: true, surgeCount: 2, who: 'target' }] },
        ] },
        { kind: 'heal', asTempHp: true, abilityFactor: 0.5, surge: true, noSurgeSpent: true, who: 'target' },
      ] as Effect[],
    });
    const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      pc('medic', { pos: { x: 4, y: 4, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, level: 3, abilities: AB, powers: [mba(8), iron] }),
      pc('hurt', { pos: { x: 5, y: 4, elev: 0 }, controller: 'player:u2', initiativeBonus: 10, maxHp: 40, surges: 5 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.at('hurt').hp = 10;
    const use = r.do({ type: 'UsePower', actorId: 'medic', powerId: 'pw-iron', targetIds: ['hurt'] });
    const win = evs(use, 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'chooseEffect')!;
    assert.ok(win, 'the branch is asked');
    assert.equal(win.forId, 'hurt', 'the target decides, not the healer');
    assert.equal(r.check({ type: 'ChooseEffect', actorId: 'medic', decisionId: win.id, option: '1' }).legal, false);
    const surgeValue = r.at('hurt').surgeValue;
    const done = r.do({ type: 'ChooseEffect', actorId: 'hurt', decisionId: win.id, option: '1' });
    assert.ok(evs(done, 'Healed').length >= 1);
    assert.equal(r.at('hurt').surges, 2, 'lost one, spent two');
    assert.equal(r.at('hurt').hp, Math.min(40, 10 + surgeValue * 2), 'two surge values healed');
  });
  it('an engine-run seat takes the first branch (one surge)', () => {
    const iron = power({
      id: 'pw-iron', name: 'Iron Resurgence', kind: 'utility', action: 'minor', usage: { kind: 'encounter' }, keywords: ['healing'],
      area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'allyOrSelf' },
      effect: [
        { kind: 'loseSurge', who: 'target' },
        { kind: 'choose', who: 'target', then: [], decider: 'target', options: [
          { label: 'Spend one healing surge', then: [{ kind: 'heal', surge: true, who: 'target' }] },
          { label: 'Spend two healing surges', then: [{ kind: 'heal', surge: true, surgeCount: 2, who: 'target' }] },
        ] },
      ] as Effect[],
    });
    const r = runner(encounter({ combatants: [
      pc('medic', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, level: 3, abilities: AB, powers: [mba(8), iron] }),
      pc('hurt', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 10, maxHp: 40, surges: 5 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.at('hurt').hp = 10;
    r.do({ type: 'UsePower', actorId: 'medic', powerId: 'pw-iron', targetIds: ['hurt'] });
    assert.equal(r.at('hurt').surges, 3, 'lost one, spent one');
  });
});

// ── 3. Nature's Wrath: a button, on the warden's turn only ────────────────
describe('0.8.312 — Nature\'s Wrath is a free-action card on the warden\'s own turn', () => {
  it('the override adds a personal free-action feature card flagged ownTurnOnly, and keeps the end-of-turn mark', () => {
    const data = classFeaturesFor('warden', 3, ["Nature's Wrath"], { abilities: AB });
    const p = (data.powers ?? []).find(x => x.id === 'cf-natures-wrath') as PowerDef;
    assert.ok(p);
    assert.equal(p.action, 'free');
    assert.equal(p.ownTurnOnly, true);
    assert.deepEqual(p.effect[0], { kind: 'mark', duration: 'eont', feature: 'naturesWrath', who: 'eachAdjacentEnemy' });
    assert.ok((data.triggers ?? []).some(t => t.when === 'endOfTurn' && t.feature === 'naturesWrath'));
  });
  it('in play: pressed mid-turn it marks the adjacent enemy now; on the orc\'s turn it is refused', () => {
    const data = classFeaturesFor('warden', 3, ["Nature's Wrath"], { abilities: AB });
    const wrath = (data.powers ?? []).find(x => x.id === 'cf-natures-wrath') as PowerDef;
    const r = runner(encounter({ combatants: [
      pc('warden', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, level: 3, abilities: AB, className: 'warden', powers: [mba(8), wrath], triggers: data.triggers, features: data.features }),
      monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 40 }),
      monster('far', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: -5, maxHp: 40 }),
    ] }));
    r.start();
    assert.equal(r.turn(), 'warden');
    assert.equal(r.check({ type: 'UsePower', actorId: 'warden', powerId: 'cf-natures-wrath', targetIds: ['warden'] }).legal, true);
    const used = r.do({ type: 'UsePower', actorId: 'warden', powerId: 'cf-natures-wrath', targetIds: ['warden'] });
    const marks = evs(used, 'MarkApplied').filter(e => e.feature === 'naturesWrath');
    assert.deepEqual(marks.map(m => m.targetId), ['orc'], 'only the adjacent enemy');
    assert.equal(r.at('warden').actions.standard, 1, 'a free action spends nothing');
    r.endTurn();
    assert.equal(r.turn(), 'orc');
    const off = r.check({ type: 'UsePower', actorId: 'warden', powerId: 'cf-natures-wrath', targetIds: ['warden'] });
    assert.equal(off.legal, false);
    assert.ok(off.reasons.some(x => /only on warden's turn/.test(x)), off.reasons.join('; '));
  });
});
