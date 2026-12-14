// 0.8.348 (lane D-TRAITS) — the delve seat (heroSetup) for the trait family: what the features compile to reaches the
// hero the engine plays. Card text: production API, 2026-11-03 (ids in packages/shared/tests/combat/d-traits-1103-*.test.ts).
//
// Run: node --import tsx --test tests/unit/d-traits-1103-seat.test.ts
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildHeroSetup, type HeroStamp, type HeroSources } from '../../packages/client/src/proving/heroSetup.ts';
import type { PowerDef } from '../../packages/shared/src/combat/types.ts';

const STAMP: HeroStamp = {
  maxHp: 40, surgesPerDay: 6, surgeValue: 10, speed: 6,
  abilities: { Str: 12, Con: 12, Dex: 14, Int: 10, Wis: 18, Cha: 8 },
  trainedSkills: [], initiative: 2,
  grantedPowers: [{ id: 'g-mba', name: 'Melee Basic Attack' }],
  defenses: { ac: 16, fortitude: 13, reflex: 15, will: 15 },
  savingThrowBonus: 0, attackRiders: [],
};
const MBA = { fields: { 'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Melee weapon', Keywords: 'Weapon', Target: 'One creature', Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage.' } };
const GRASPING_CLAWS = { fields: { 'Power Usage': 'At-Will', 'Action Type': 'Standard action', 'Attack Type': 'Melee touch', Keywords: 'Beast Form, Implement, Primal', Target: 'One creature', Attack: 'Wisdom vs. Reflex', Hit: '1d8 + Wisdom modifier damage, and the target is slowed until the end of your next turn. Level 21: 2d8 + Wisdom modifier damage.', Special: 'This power can be used as a melee basic attack.', Class: 'Druid' } };
const seat = { id: 'tok', characterId: 'char-1', ownerUid: 'u1', pos: { x: 3, y: 4, elev: 0 }, controller: 'host' as const };

function hero(opts: { className?: string; equipment?: Array<Record<string, unknown>>; powers?: Record<string, { id: string; name: string }>; details?: Array<[string, unknown]>; features: HeroSources['features']; stamp?: HeroStamp; level?: number }) {
  const level = opts.level ?? 6;
  const payload = { version: 3, level, selectedPowers: opts.powers ?? {}, selectedFeats: [], selectedEquipment: opts.equipment ?? [], trainedSkills: [] };
  const details = new Map<string, unknown>([['g-mba', MBA], ...(opts.details ?? [])]);
  return buildHeroSetup({ name: 'Hero', level, className: opts.className ?? 'Fighter', payload }, opts.stamp ?? STAMP, details as never, seat, { features: opts.features, items: [] }).setup;
}
const feat = (name: string, text: string, kind: HeroSources['features'][number]['kind'] = 'feat') => ({ id: name, name, kind, text, hasBuilderRules: false });
const damageOf = (p: PowerDef | undefined) => (p?.hit.find(e => e.kind === 'damage') as { damage?: { dice?: string } } | undefined)?.damage?.dice ?? null;

describe('D-TRAITS — the seat', () => {
  it('Unnatural Vitality: the revenant seat carries the conscious-while-dying flag', () => {
    const s = hero({ features: [feat('Unnatural Vitality', 'When you drop to 0 hit points or fewer and are subjected to the dying condition, you can choose to be dazed, instead of falling unconscious. You make death saving throws as normal, and if you fail one, you fall unconscious instead of being dazed.', 'racialTrait')] });
    assert.ok(s.features?.includes('consciousWhileDying'), JSON.stringify(s.features));
  });

  it('Improved Monk Unarmed Strike: the monk\'s strike rolls 1d10 (was 1d8)', () => {
    const monk: HeroStamp = { ...STAMP, proficiencies: ['Weapon Proficiency (Monk Unarmed Strike)'] };
    const equipment = [{ id: 'mus', name: 'Monk Unarmed Strike', equippedSlot: 'offHand', weaponGroup: 'Unarmed' }];
    const plain = hero({ className: 'Monk', equipment, stamp: monk, features: [] });
    assert.equal(damageOf(plain.powers.find(p => p.basic === 'melee')), '1d8+1');
    const s = hero({ className: 'Monk', equipment, stamp: monk, features: [feat('Improved Monk Unarmed Strike', 'The damage die of your monk unarmed strike becomes 1d10, instead of 1d8.')] });
    assert.equal(damageOf(s.powers.find(p => p.basic === 'melee')), '1d10+1');
    assert.equal(s.unarmedDie, '1d10');
  });

  it('Ruthless Killer: Grasping Claws is seated twice — the second card immobilizes (and ends when not adjacent)', () => {
    const s = hero({
      className: 'Druid', powers: { 'atwill-1': { id: 'p-gc', name: 'Grasping Claws' } }, details: [['p-gc', GRASPING_CLAWS]],
      features: [feat('Ruthless Killer', 'When you hit a target with the grasping claws power, instead of slowing the target you can instead choose for the target to be immobilized until the end of your next turn. If you are ever not adjacent to the target, the immobilized effect ends.')],
    });
    const cards = s.powers.filter(p => /^Grasping Claws/.test(p.name)).map(p => [p.name, (p.hit.find(e => e.kind === 'condition') as { condition?: string } | undefined)?.condition]);
    assert.deepEqual(cards, [['Grasping Claws', 'slowed'], ['Grasping Claws (Ruthless Killer)', 'immobilized']]);
  });

  it('Halfling Short Bow Hunter: the shortbow in hand is brutal 2 with range 20/40', () => {
    const s = hero({
      equipment: [{ id: 'sb', name: 'Shortbow', equippedSlot: 'mainHand', weaponGroup: 'Bow' }],
      features: [feat('Halfling Short Bow Hunter', 'When you use a short bow, it gains the brutal 2 property and its range increases to 20/40 squares.')],
    });
    assert.equal(s.weapon?.brutal, 2);
    assert.deepEqual(s.weapon?.ranged, { normal: 20, long: 40 });
  });
});
