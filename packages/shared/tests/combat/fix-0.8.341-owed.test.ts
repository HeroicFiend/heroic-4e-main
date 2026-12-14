/**
 * 0.8.341 (ENGINE_SCHEMA 93) — the owed list, worked through in one release:
 *  - square-by-square paths: `ChooseForcedMoveDestination.path` / `ChooseMoveDestination.path` — the seat's own route,
 *    judged step by step (`forcedPathRefusal`, `movePathRefusal`) and walked as given;
 *  - Cruel Cut Style: the Cleave benefit compiles to a `hit` trigger scoped to the card with a "no other enemies adjacent
 *    to the target" gate (`Predicate 'target.noAlliesAdjacent'`); the three benefits whose shapes are not read stay noted;
 *  - Martial Vigor: "any ally that hits the same target with an attack gained from an action point can also spend a
 *    healing surge" is a standing `allyHits` grant with `apAttack` judged on the ally's own point;
 *  - Battle Inspiration: "If you have the Tactical Presence class feature, the bonus equals your Intelligence modifier"
 *    re-values the sentence before it when the sheet has the feature (`applyFeatureConditionals`);
 *  - the either-or branch label ("to gains 13 temporary hit points" → "gain 13 temporary hit points");
 *  - the Beguiler Bloodline's +3 damage against a creature granting combat advantage (pinned: it already compiled);
 *  - slotless boons: one `isAlwaysActiveItemKind` for the seat and the sheet; the category seed reads unslotted boons.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.341-owed.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, monster, pc, power, runner, type PowerDef } from './harness.js';
import type { Decision, AbilityKey } from '../../src/combat/types.js';
import { compileFeature, applyFeatureConditionals, expandNamedPowerBenefits } from '../../src/combat/compileFeature.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { isAlwaysActiveItemKind } from '../../src/rules/alwaysActiveItems.js';
import { seedEquipmentCategoryGrants } from '../../src/interpreter/equipment-rules.js';

const abilities: Record<AbilityKey, number> = { str: 16, con: 12, dex: 14, int: 18, wis: 16, cha: 20 };

const blank: PcPowerInput = {
  id: 'x', name: 'X', usage: 'encounter', usageRaw: null, actionType: 'Standard Action', attackType: null, rangeLine: null, keywords: [], className: null, level: 1,
  target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null, triggerLine: null, specialLine: null, requirementLine: null, sustainLine: null,
  secondaryAttackLine: null, secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null,
  computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: null,
} as PcPowerInput;
const card = (over: Partial<PcPowerInput> & { id: string; name: string }): PowerDef =>
  compilePcPower({ ...blank, ...over }, { level: 16, abilities, weaponDieExpr: '1d6' }).def;

const BATTLE_INSPIRATION = 'When you heal an ally with your inspiring word, the ally gains a +1 power bonus to attack rolls and a +1 bonus to speed until the end of your next turn. If you have the Tactical Presence class feature, the bonus equals your Intelligence modifier.';
const CRUEL_CUT = "You gain a benefit with any of the following powers you possess. Cleave (fighter): If no other enemies are adjacent to the target when you hit the target with this exploit, the target takes ongoing damage equal to your Wisdom modifier (save ends). Furious Smash (warlord): If your ally hits with the attack this exploit provides, the target takes ongoing damage equal to your Wisdom modifier (save ends). Predator's Strike (ranger): If your beast companion hits with this exploit against a creature granting combat advantage to it, instead of adding your Wisdom modifier to the damage roll, you can have the target take ongoing damage equal to your Wisdom modifier (save ends). Riposte Strike (rogue): If you hit with the riposte this exploit grants, the target takes ongoing damage equal to your Wisdom modifier (save ends).";
const MARTIAL_VIGOR = 'You can spend a healing surge. Until the start of your next turn, any ally that hits the same target with an attack gained from an action point can also spend a healing surge.';

describe('0.8.341 — Battle Inspiration: the Tactical Presence line', () => {
  it('with Tactical Presence on the sheet the +1s become the Intelligence modifier, and nothing is noted', () => {
    const f = compileFeature({ id: 'bi', name: 'Battle Inspiration', kind: 'classFeature', text: BATTLE_INSPIRATION }, { level: 15, abilities, className: 'warlord', featureNames: ['tactical presence', 'battle inspiration'] });
    assert.deepEqual(f.notAutomated, []);
    assert.equal(f.triggers.length, 1);
    const fx = f.triggers[0].then.effects ?? [];
    assert.deepEqual(fx.map(e => e.kind), ['attackBonus', 'modifier']);
    assert.equal((fx[0] as { value: number }).value, 4, 'Int 18 → +4 to attack rolls');
    assert.equal((fx[1] as { modifier: { value: number } }).modifier.value, 4, '…and +4 speed');
  });
  it('without it the +1s stand and the conditional sentence is dropped, not noted', () => {
    const f = compileFeature({ id: 'bi', name: 'Battle Inspiration', kind: 'classFeature', text: BATTLE_INSPIRATION }, { level: 15, abilities, className: 'warlord', featureNames: ['combat leader'] });
    assert.deepEqual(f.notAutomated, []);
    assert.equal((f.triggers[0].then.effects?.[0] as { value: number }).value, 1);
  });
  it('the pre-pass alone: the sentence before the conditional is re-valued; a feature the sheet lacks drops the sentence', () => {
    assert.equal(applyFeatureConditionals('You gain a +2 bonus to speed. If you have the Swift Step feature, the bonus equals your Dexterity modifier.', { abilities, featureNames: ['swift step'] }), 'You gain a +2 bonus to speed.');
    assert.equal(applyFeatureConditionals('You gain a +1 power bonus to Will. If you have the Iron Mind class feature, the bonus equals your Wisdom modifier.', { abilities, featureNames: ['iron mind'] }), 'You gain a +3 power bonus to Will.');
    assert.equal(applyFeatureConditionals('You gain a +1 power bonus to Will. If you have the Iron Mind class feature, the bonus equals your Wisdom modifier.', { abilities, featureNames: [] }), 'You gain a +1 power bonus to Will.');
  });
});

describe('0.8.341 — Cruel Cut Style: the Cleave benefit', () => {
  const cruel = () => compileFeature({ id: 'cc', name: 'Cruel Cut Style', kind: 'feat', text: CRUEL_CUT }, { level: 5, abilities, className: 'fighter' });
  // 0.8.342: the other three segments are automated too (fix-0.8.342-readings.test.ts #5) — Riposte Strike by the text
  // rewrite, Furious Smash and Predator's Strike as structured triggers (left out of the text).
  it('the named-power pre-pass rewrites the Cleave and Riposte Strike segments; the structured two leave the text', () => {
    const out = expandNamedPowerBenefits(CRUEL_CUT);
    assert.ok(out.startsWith('When you hit an enemy with cleave, if no other enemies are adjacent to the target, the target takes ongoing damage equal to your Wisdom modifier (save ends).'), out);
    assert.ok(!out.includes('Furious Smash (warlord):'), out);
    assert.ok(out.includes('When you hit an enemy with riposte strike (counterattack), the target takes ongoing damage'), out);
  });
  it('compiles a hit trigger scoped to Cleave, gated on no other enemy beside the target (the first of four)', () => {
    const f = cruel();
    assert.equal(f.triggers.length, 4, JSON.stringify(f.triggers));
    const t = f.triggers[0];
    assert.equal(t.when, 'hit');
    assert.deepEqual(t.filter?.powerName, ['cleave']);
    const gate = t.then.effects?.[0];
    assert.equal(gate?.kind, 'when');
    assert.deepEqual((gate as { predicate: unknown }).predicate, { kind: 'target.noAlliesAdjacent' });
    const inner = (gate as { then: Array<{ kind: string; ability?: string; who?: string }> }).then[0];
    assert.equal(inner.kind, 'ongoing');
    assert.equal(inner.ability, 'wis');
    assert.equal(inner.who, 'target');
    assert.equal(f.notAutomated.length, 0, f.notAutomated.join(' | '));
  });
  const cleave = power({
    id: 'pw-cleave', name: 'Cleave', keywords: ['martial', 'weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }],
  } as never);
  const board = (secondOrcBeside: boolean) => {
    const r = runner(encounter({
      battlefield: arena(12, 12),
      combatants: [
        pc('fighter', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, abilities: { str: 18, con: 14, dex: 12, int: 10, wis: 16, cha: 10 }, powers: [cleave], triggers: cruel().triggers }),
        monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 80 }),
        monster('orc2', { pos: secondOrcBeside ? { x: 7, y: 5, elev: 0 } : { x: 10, y: 10, elev: 0 }, initiativeBonus: 4, maxHp: 80 }),
      ],
    }));
    r.start();
    r.d20(19);
    return r;
  };
  it('in play: a Cleave hit on an orc with no other enemy beside it lays ongoing damage (save ends)', () => {
    const r = board(false);
    r.do({ type: 'Attack', actorId: 'fighter', powerId: 'pw-cleave', targetIds: ['orc'] });
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'ongoing'), JSON.stringify(r.at('orc').conditions.map(c => c.kind)));
  });
  it('in play: with another enemy adjacent to the target, Cleave lays none', () => {
    const r = board(true);
    r.do({ type: 'Attack', actorId: 'fighter', powerId: 'pw-cleave', targetIds: ['orc'] });
    assert.equal(r.at('orc').conditions.some(c => c.kind === 'ongoing'), false);
  });
});

describe('0.8.341 — Martial Vigor: the ally half', () => {
  const vigor = () => card({ id: 'pw-mv', name: 'Martial Vigor', usage: 'encounter', actionType: 'Free Action', attackType: 'Personal', keywords: ['Healing', 'Martial'], className: 'Warlord', level: 6, triggerLine: 'You hit an enemy with a martial melee or ranged attack', effectLine: MARTIAL_VIGOR });
  it('compiles the second sentence to a standing ally-hit grant, filtered to the same target and an action-point attack, until the start of the next turn', () => {
    const d = vigor();
    assert.deepEqual(d.notAutomated ?? [], []);
    const grant = (d.trigger?.then.effects ?? []).find(e => e.kind === 'grantTrigger') as Extract<PowerDef['effect'][number], { kind: 'grantTrigger' }> | undefined;
    assert.ok(grant, JSON.stringify(d.trigger));
    assert.equal(grant!.duration, 'sont');
    assert.equal(grant!.trigger.when, 'allyHits');
    assert.deepEqual(grant!.trigger.filter, { onlyOther: 'target', apAttack: true });
    assert.deepEqual(grant!.trigger.then.effects, [{ kind: 'heal', surge: true, who: 'triggeringAlly' }]);
  });
  const strike = power({
    id: 'pw-strike', name: 'Strike', keywords: ['martial', 'weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }],
  } as never);
  const board = () => {
    const r = runner(encounter({
      battlefield: arena(12, 12),
      combatants: [
        pc('warlord', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, className: 'warlord', powers: [strike, vigor()] }),
        pc('ally', { pos: { x: 5, y: 6, elev: 0 }, initiativeBonus: 20, actionPoints: 1, maxHp: 60, powers: [strike] }),
        monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 1, maxHp: 200 }),
      ],
    }));
    r.start();
    r.d20(19);
    r.do({ type: 'Attack', actorId: 'warlord', powerId: 'pw-strike', targetIds: ['orc'] });
    r.untilTurn('ally');
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'ally', effect: { kind: 'damage', damage: { flat: 30, type: [] } } });
    return r;
  };
  it("in play: the ally's action-point hit on the same orc lets it spend a surge", () => {
    const r = board();
    const before = r.at('ally').hp;
    r.do({ type: 'SpendActionPoint', actorId: 'ally' });
    r.d20(19);
    const events = r.do({ type: 'Attack', actorId: 'ally', powerId: 'pw-strike', targetIds: ['orc'] });
    assert.ok(evs(events, 'Healed').some(h => h.targetId === 'ally'), 'the ally is healed by its surge');
    assert.ok(r.at('ally').hp > before);
  });
  it('in play: the same hit with no action point behind it heals nothing', () => {
    const r = board();
    const before = r.at('ally').hp;
    r.d20(19);
    const events = r.do({ type: 'Attack', actorId: 'ally', powerId: 'pw-strike', targetIds: ['orc'] });
    assert.equal(evs(events, 'Healed').some(h => h.targetId === 'ally'), false);
    assert.equal(r.at('ally').hp, before);
  });
});

describe('0.8.341 — the either-or branch label and the Beguiler\'s +3', () => {
  it("Sacred Flame's branches read 'make a saving throw' / 'gain 13 temporary hit points'", () => {
    const d = card({ id: 'sf', name: 'Sacred Flame', usage: 'atWill', attackType: 'Ranged', rangeLine: 'Ranged 5', keywords: ['Divine', 'Implement', 'Radiant'], target: 'One creature', attackLine: 'Wisdom vs. Reflex', hitLine: '1d6 + Wisdom modifier radiant damage, and one ally you can see chooses either to make a saving throw or to gain temporary hit points equal to your Charisma modifier + one–half your level.' });
    const choose = d.hit.find(e => e.kind === 'choose') as Extract<PowerDef['hit'][number], { kind: 'choose' }> | undefined;
    assert.ok(choose);
    assert.deepEqual(choose!.options?.map(o => o.label), ['make a saving throw', 'gain 13 temporary hit points']);
  });
  it('the Beguiler Bloodline feature carries +3 damage against a creature granting combat advantage', () => {
    const f = compileFeature({ id: 'bb', name: 'Beguiler Bloodline', kind: 'classFeature', text: 'You gain a +2 bonus to Bluff checks. In addition, you can make a Bluff check to feint and gain combat advantage as a minor action. You also gain a +3 bonus to damage rolls against any creature granting combat advantage to you.' }, { level: 11, abilities, className: 'rogue' });
    assert.ok(f.modifiers.some(m => m.applies === 'damage' && m.value === 3 && m.predicate.kind === 'target.grantsCA'), JSON.stringify(f.modifiers));
    assert.deepEqual(f.notAutomated, []);
  });
});

describe('0.8.341 — square-by-square paths', () => {
  const slide = power({
    id: 'pw-slide', name: 'Sliding Blow', keywords: ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
    hit: [{ kind: 'forcedMove', move: 'slide', squares: 3, who: 'target' }],
  } as never);
  const push = power({
    id: 'pw-push', name: 'Shoving Blow', keywords: ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
    hit: [{ kind: 'forcedMove', move: 'push', squares: 3, who: 'target' }],
  } as never);
  const shift = power({ id: 'pw-shift', name: 'Quick Step', keywords: ['martial'], action: 'move', effect: [{ kind: 'shift', squares: 3, who: 'self' }] } as never);
  const table = (def: PowerDef) => {
    const r = runner(encounter({
      options: { mode: 'table' as const, exploration: false, autoRolls: { initiative: false }, autoPlayerReactions: false },
      battlefield: arena(14, 10),
      combatants: [
        pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 40, controller: 'player:a', powers: [def, shift] }),
        monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 200 }),
      ],
    }));
    r.start();
    r.d20(19);
    return r;
  };
  const forcedWindow = (r: ReturnType<typeof table>, powerId: string): Extract<Decision, { kind: 'forcedMoveDestination' }> => {
    r.do({ type: 'Attack', actorId: 'hero', powerId, targetIds: ['orc'] });
    const d = r.state.pendingDecisions.find(x => x.kind === 'forcedMoveDestination');
    assert.ok(d && d.kind === 'forcedMoveDestination', 'the slide asks the seat where');
    return d as Extract<Decision, { kind: 'forcedMoveDestination' }>;
  };
  it('a slide is walked along the route the seat names, and lands where it ends', () => {
    const r = table(slide);
    const d = forcedWindow(r, 'pw-slide');
    const path = [{ x: 7, y: 4 }, { x: 8, y: 3 }, { x: 9, y: 3 }];
    assert.equal(r.check({ type: 'ChooseForcedMoveDestination', actorId: 'hero', decisionId: d.id, path }).legal, true);
    const events = r.do({ type: 'ChooseForcedMoveDestination', actorId: 'hero', decisionId: d.id, path });
    const moved = evs(events, 'ForcedMoved').find(e => e.targetId === 'orc');
    assert.ok(moved);
    assert.deepEqual(moved!.path.map(c => ({ x: c.x, y: c.y })), path);
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: 9, y: 3 });
  });
  it('a route is refused for how it gets there: a skipped square, too many squares, crossing itself, ending on a creature, a named cell elsewhere', () => {
    const r = table(slide);
    const d = forcedWindow(r, 'pw-slide');
    const refused = (path: Array<{ x: number; y: number }>, cell?: { x: number; y: number }) => r.check({ type: 'ChooseForcedMoveDestination', actorId: 'hero', decisionId: d.id, path, ...(cell ? { cell } : {}) });
    assert.equal(refused([{ x: 8, y: 5 }]).legal, false, 'not adjacent');
    assert.equal(refused([{ x: 7, y: 5 }, { x: 8, y: 5 }, { x: 9, y: 5 }, { x: 10, y: 5 }]).legal, false, 'four squares of a slide 3');
    assert.equal(refused([{ x: 7, y: 5 }, { x: 6, y: 5 }]).legal, false, 'crosses its own start');
    assert.equal(refused([{ x: 5, y: 5 }]).legal, false, "the hero's square");
    assert.equal(refused([{ x: 7, y: 4 }], { x: 8, y: 3 }).legal, false, 'the named cell is not where the route ends');
    assert.equal(refused([{ x: 7, y: 4 }], { x: 7, y: 4 }).legal, true);
  });
  it('a push route must move away from the pusher at every step', () => {
    const r = table(push);
    const d = forcedWindow(r, 'pw-push');
    assert.equal(r.check({ type: 'ChooseForcedMoveDestination', actorId: 'hero', decisionId: d.id, path: [{ x: 6, y: 4 }] }).legal, false, 'sideways is not a push step');
    assert.equal(r.check({ type: 'ChooseForcedMoveDestination', actorId: 'hero', decisionId: d.id, path: [{ x: 7, y: 4 }, { x: 8, y: 4 }] }).legal, true);
  });
  it("the seat's own shift is walked along its route too", () => {
    const r = table(slide);
    const opened = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-shift' });
    const d = evs(opened, 'DecisionOpened').map(e => e.decision).find(x => x.kind === 'moveDestination') as Extract<Decision, { kind: 'moveDestination' }> | undefined;
    assert.ok(d, 'the shift asks the seat where');
    const path = [{ x: 5, y: 4 }, { x: 5, y: 3 }, { x: 6, y: 2 }];
    assert.equal(r.check({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d!.id, path: [{ x: 5, y: 3 }] }).legal, false, 'not adjacent');
    assert.equal(r.check({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d!.id, path: [...path, { x: 7, y: 1 }] }).legal, false, 'four squares of a shift 3');
    assert.equal(r.check({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d!.id, path }).legal, true);
    r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d!.id, path });
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 6, y: 2 });
    const walked = (r.at('hero').history.lastMovePath ?? []).map(c => ({ x: c.x, y: c.y }));
    assert.deepEqual(walked, [{ x: 5, y: 5 }, ...path], 'the record is the route as named');
  });
});

describe('0.8.341 — slotless boons', () => {
  it('one reading of the always-on kinds', () => {
    for (const k of ['Divine Boon', 'Legendary Boon', 'Wondrous Item', 'Grandmaster Training', 'Psionic Talent', 'Alternative Reward']) assert.equal(isAlwaysActiveItemKind(k), true, k);
    for (const k of ['Weapon', 'Armor', 'Neck', 'Ring', '', null, undefined]) assert.equal(isAlwaysActiveItemKind(k), false, String(k));
  });
  it('the equipment-category seed reads an unslotted boon and skips an unslotted spare weapon', () => {
    const ctx = { grantedNames: new Set<string>(), grantedIds: new Set<string>() } as never;
    const seeded = seedEquipmentCategoryGrants(ctx, [
      { equippedSlot: null, magicItemType: 'Divine Boon', rawRules: [{ tag: 'grant', attrs: { name: 'WearingBoonOfTest', type: 'Category' } }] as never },
      { equippedSlot: null, magicItemType: 'Weapon', rawRules: [{ tag: 'grant', attrs: { name: 'WearingSpare', type: 'Category' } }] as never },
    ]);
    assert.deepEqual(seeded, ['WearingBoonOfTest']);
  });
});
