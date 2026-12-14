/**
 * 0.8.351 — O-LEADERS: Resourceful Presence's temporary hit points (+ Improved Resources' +2), and Instant Planning's
 * Resourceful Presence line ("a different bonus to each target") — the D-LEADERS / D-RUNS A2 leftovers.
 *
 * PRINTED TEXT (prod compendium, read 2026-11-05)
 *   Resourceful Presence (warlord class feature, cb733f16-f016-4eb6-b98a-fbc6be40ab42): "When an ally who can see you spends
 *     an action point to take an extra action and uses the action to make an attack, that attack gains a bonus to damage
 *     equal to one-half your level + your Intelligence modifier. If the attack hits no target, the ally gains temporary hit
 *     points equal to one-half your level + your Charisma modifier."
 *   Improved Resources (feat, e7c930e9-37ce-4cc9-8807-425a4e377593): "Add 2 to the damage bonus and the temporary hit points
 *     granted by your Resourceful Presence."
 *   Instant Planning (Warlord Utility 10): Effect "Until the end of your next turn, every target gains your choice of a
 *     power bonus to attack rolls equal to your Charisma modifier, a power bonus to speed equal to your Charisma modifier,
 *     or a power bonus to all defenses equal to your Intelligence modifier." — " Resourceful Presence: You can grant a
 *     different bonus to each target." (the seat places the keyed line on the Effect when the warlord has the feature).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-leaders-1105-presence.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { applyTriggerRewrites, compileFeature, triggerRewritesFrom } from '../../src/combat/compileFeature.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import type { AbilityKey, TriggerDef } from '../../src/combat/types.js';
import { encounter, evs, mba, monster, pc, runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 16, con: 12, dex: 10, int: 16, wis: 10, cha: 16 };
const RP = 'When an ally who can see you spends an action point to take an extra action and uses the action to make an attack, that attack gains a bonus to damage equal to one-half your level + your Intelligence modifier. If the attack hits no target, the ally gains temporary hit points equal to one-half your level + your Charisma modifier.';
const IMPROVED = 'Add 2 to the damage bonus and the temporary hit points granted by your Resourceful Presence.';
const presence = (improved: boolean): TriggerDef[] => {
  const c = compileFeature({ id: 'Resourceful Presence', name: 'Resourceful Presence', kind: 'classFeature', text: RP, level: 10 } as never, { level: 10, abilities: AB, className: 'warlord' } as never);
  const triggers = structuredClone(c.triggers);
  if (improved) for (const t of triggers) applyTriggerRewrites(t, triggerRewritesFrom([{ name: 'Improved Resources', text: IMPROVED }]), AB);
  return triggers;
};

describe('O-LEADERS — Resourceful Presence: temporary hit points when the action-point attack hits no target', () => {
  it('compiles: the damage half and a granted no-target-hit trigger worth half level + Cha (5 + 3 = 8); nothing noted', () => {
    const c = compileFeature({ id: 'Resourceful Presence', name: 'Resourceful Presence', kind: 'classFeature', text: RP, level: 10 } as never, { level: 10, abilities: AB, className: 'warlord' } as never);
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    const grant = c.triggers[0].then.effects!.find(e => e.kind === 'grantTrigger') as { trigger: TriggerDef } | undefined;
    assert.equal(grant?.trigger.when, 'missedAll');
    assert.deepEqual(grant?.trigger.then.effects, [{ kind: 'heal', tempHp: 8, who: 'self' }]);
  });
  it('Improved Resources adds 2 to both halves: damage 8 → 10, temporary hit points 8 → 10', () => {
    const t = presence(true)[0];
    const mod = t.then.effects!.find(e => e.kind === 'modifier') as { modifier: { value: number } };
    assert.equal(mod.modifier.value, 10);
    const grant = t.then.effects!.find(e => e.kind === 'grantTrigger') as { trigger: TriggerDef };
    assert.deepEqual(grant.trigger.then.effects, [{ kind: 'heal', tempHp: 10, who: 'self' }]);
  });

  const play = (improved: boolean, roll: number) => {
    const r = runner(encounter({ combatants: [
      pc('lord', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 1, level: 10, abilities: AB, className: 'warlord', triggers: presence(improved) }),
      pc('fighter', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, level: 10, powers: [mba(10, '10', { id: 'f-mba' })] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 300, defenses: { ac: 20, fort: 15, ref: 15, will: 15 } }),
    ] }));
    r.start();
    r.d20(10);
    r.do({ type: 'Attack', actorId: 'fighter', powerId: 'f-mba', targetIds: ['orc'] });
    r.do({ type: 'SpendActionPoint', actorId: 'fighter' });
    r.d20(roll);
    const ev = r.do({ type: 'Attack', actorId: 'fighter', powerId: 'f-mba', targetIds: ['orc'] });
    return { r, ev };
  };
  it('in play: the fighter spends an action point and misses — he gains 8 temporary hit points (10 with Improved Resources)', () => {
    assert.equal(play(false, 2).r.at('fighter').tempHp, 8);
    assert.equal(play(true, 2).r.at('fighter').tempHp, 10);
  });
  it('in play: a hit gets the damage bonus and no temporary hit points', () => {
    const { r, ev } = play(true, 19);
    assert.equal(r.at('fighter').tempHp, 0);
    const dmg = evs(ev, 'DamageApplied').filter(d => d.targetId === 'orc').reduce((n, d) => n + d.amount, 0);
    assert.equal(dmg, 20, '10 + Resourceful Presence 10');
  });
  it('a miss with an ordinary (not action-point) attack gives nothing', () => {
    const r = runner(encounter({ combatants: [
      pc('lord', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 1, level: 10, abilities: AB, className: 'warlord', triggers: presence(false) }),
      pc('fighter', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, level: 10, powers: [mba(10, '10', { id: 'f-mba' })] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 300, defenses: { ac: 20, fort: 15, ref: 15, will: 15 } }),
    ] }));
    r.start();
    r.d20(2);
    r.do({ type: 'Attack', actorId: 'fighter', powerId: 'f-mba', targetIds: ['orc'] });
    assert.equal(r.at('fighter').tempHp, 0);
  });
});

describe('O-LEADERS — Instant Planning with Resourceful Presence: a different bonus to each target', () => {
  const EFFECT = 'Until the end of your next turn, every target gains your choice of a power bonus to attack rolls equal to your Charisma modifier, a power bonus to speed equal to your Charisma modifier, or a power bonus to all defenses equal to your Intelligence modifier.';
  const card = (withPresence: boolean) => compilePcPower({
    id: 'instant-planning', name: 'Instant Planning', usage: 'Daily', actionType: 'Minor Action', attackType: 'Close burst 5', rangeLine: 'Close burst 5',
    keywords: ['Martial'], className: 'Warlord', target: 'You and each ally in burst', attackLine: null, hitLine: null, missLine: null,
    effectLine: withPresence ? `${EFFECT} You can grant a different bonus to each target.` : EFFECT,
    computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: 'Utility', level: 10,
  } as unknown as PcPowerInput, { level: 10, abilities: AB } as never);
  it('compiles to the one pick marked per-target, nothing noted; without the feature line, one pick for all (as 0.8.348)', () => {
    const c = card(true);
    assert.deepEqual(c.notAutomated, []);
    const ch = c.def.effect.find(e => e.kind === 'choose') as { perTarget?: boolean; options?: unknown[] };
    assert.equal(ch.perTarget, true);
    assert.equal(ch.options?.length, 3);
    assert.equal((card(false).def.effect.find(e => e.kind === 'choose') as { perTarget?: boolean }).perTarget, undefined);
  });
  it('in play: the seat is asked once per target, and each target carries its own bonus', () => {
    const ip = card(true).def;
    const r = runner(encounter({
      combatants: [
        pc('lord', { level: 10, controller: 'player:u1', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, abilities: AB, powers: [ip] }),
        pc('ally', { level: 10, controller: 'player:u2', pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 1 }),
        monster('orc', { level: 10, pos: { x: 12, y: 10, elev: 0 }, initiativeBonus: 0 }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'lord', powerId: ip.id, targetIds: ['lord', 'ally'] });
    const first = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect' && x.forId === 'lord') as unknown as { id: string; options: Array<{ label: string }> };
    assert.ok(first, JSON.stringify(r.state.pendingDecisions.map(x => x.kind)));
    const firstId = /^(\w+): /.exec(first.options[0].label)![1];
    assert.ok(firstId === 'lord' || firstId === 'ally', first.options[0].label);
    const secondId = firstId === 'lord' ? 'ally' : 'lord';
    r.do({ type: 'ChooseEffect', actorId: 'lord', decisionId: first.id, option: '0' });
    const second = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect' && x.forId === 'lord') as unknown as { id: string; options: Array<{ label: string }> };
    assert.ok(second, 'a second window, for the other target');
    assert.ok(second.options[0].label.startsWith(`${secondId}: `), second.options[0].label);
    r.do({ type: 'ChooseEffect', actorId: 'lord', decisionId: second.id, option: '1' });
    const attackOf = (id: string) => r.at(id).conditions.some(c => c.kind === 'attackBonus' && c.sourceId === 'lord');
    assert.ok(attackOf(firstId), JSON.stringify(r.at(firstId).conditions));
    assert.ok(!attackOf(secondId), 'the second target took speed, not attack');
    assert.ok(r.at(secondId).conditions.some(c => c.sourceId === 'lord' && /speed/i.test(JSON.stringify(c))), JSON.stringify(r.at(secondId).conditions));
    assert.equal(r.state.pendingDecisions.filter(x => x.kind === 'chooseEffect').length, 0, 'two windows, no more');
  });
  it('automatic paths: every target takes the first printed bonus, one pick each', () => {
    const ip = card(true).def;
    const r = runner(encounter({ combatants: [
      pc('lord', { level: 10, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, abilities: AB, powers: [ip] }),
      pc('ally', { level: 10, pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 1 }),
      monster('orc', { level: 10, pos: { x: 12, y: 10, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'lord', powerId: ip.id, targetIds: ['lord', 'ally'] });
    for (const id of ['lord', 'ally']) assert.equal(r.at(id).conditions.filter(c => c.kind === 'attackBonus' && c.sourceId === 'lord').length, 1, id);
  });
});
