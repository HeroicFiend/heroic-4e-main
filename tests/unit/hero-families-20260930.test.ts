/**
 * 0.8.330 — noted lines on real seated heroes, second wave: what the SEAT reads (heroSetup), beside the engine pins in
 * packages/shared/tests/combat/fix-0.8.330-hero-families.test.ts.
 *
 * A stance card that names a child card ("Until the stance ends, you can use the Steel Unity Attack power" — a seated
 * Battlemind) is the child's Requirement read from the other side: the builder grants the child beside its parent, the
 * child sits on the same bar gated by `self.powerActive`, and the parent's sentence is no longer a note.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildHeroSetup, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';

const stamp: HeroStamp = {
  maxHp: 30, surgesPerDay: 12, surgeValue: 7, speed: 5,
  abilities: { Str: 12, Con: 18, Dex: 10, Int: 10, Wis: 14, Cha: 13 },
  trainedSkills: ['Endurance'], initiative: 0,
  grantedPowers: [{ id: 'g-mba', name: 'Melee Basic Attack' }, { id: 'g-sua', name: 'Steel Unity Attack' }],
  defenses: { ac: 18, fortitude: 16, reflex: 11, will: 13 }, savingThrowBonus: 0, skillMods: {}, attackRiders: [],
};
const payload = {
  version: 3, level: 1,
  selectedPowers: { 'daily-1': { id: 'p-sus', name: 'Steel Unity Strike' }, 'daily-2': { id: 'p-ech', name: 'Echoing Boom' } },
  selectedFeats: {},
  selectedEquipment: [{ id: 'eq-1', name: 'Longsword', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade' }],
  trainedSkills: ['Endurance'],
};
const fields = (f: Record<string, string>) => ({ fields: f });
const details = new Map([
  ['p-sus', fields({ 'Power Usage': 'Daily', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon', Keywords: 'Psionic, Stance, Weapon', Target: 'One creature', Attack: 'Constitution vs. AC', Hit: '3[W] + Constitution modifier damage.', Miss: 'Half damage.', Effect: 'You assume the steel unity stance. Until the stance ends, you can use the Steel Unity Attack power.' })],
  ['g-sua', fields({ 'Power Usage': 'At-Will', 'Action Type': 'Opportunity Action', 'Attack Type': 'Melee 1', Keywords: 'Psionic, Weapon', Target: 'The triggering enemy', Trigger: 'An adjacent enemy marked by you moves without shifting on its turn', Attack: 'Constitution vs. AC', Hit: '2[W] + Constitution modifier damage.', Requirement: 'The power Steel Unity Strike must be active in order to use this power.' })],
  // A parent whose child the builder did NOT put on this bar: the note stays.
  ['p-ech', fields({ 'Power Usage': 'Daily', 'Action Type': 'Standard action', 'Attack Type': 'Close blast 3', Keywords: 'Psionic, Thunder', Target: 'Each creature in the blast', Attack: 'Constitution vs. Fortitude', Hit: '2d8 + Constitution modifier thunder damage.', Effect: 'Until the end of your next turn, you can use the Echoing Boom Attack power.' })],
  ['g-mba', fields({ 'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Melee weapon', Keywords: 'Weapon', Target: 'One creature', Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage.' })],
]);

describe('0.8.330 hero families — a stance card that names its child card', () => {
  const seat = { id: 'tok-ovek', characterId: 'char-1', ownerUid: 'u1', pos: { x: 3, y: 3, elev: 0 }, controller: 'host' as const };
  const built = buildHeroSetup({ name: 'Ovek', level: 1, className: 'Battlemind', payload }, stamp, details, seat);

  it('the child is on the bar, gated by the parent', () => {
    const child = built.setup.powers.find(p => p.name === 'Steel Unity Attack');
    assert.ok(child, built.setup.powers.map(p => p.name).join(', '));
    assert.deepEqual(child.requires, { kind: 'self.powerActive', power: 'Steel Unity Strike' });
  });

  it("the parent's \"you can use the Steel Unity Attack power\" is an engine line, not a note, on the sheet and on the card", () => {
    const parent = built.setup.powers.find(p => p.name === 'Steel Unity Strike')!;
    assert.ok(!(parent.notAutomated ?? []).some(n => /Steel Unity Attack/.test(n)), JSON.stringify(parent.notAutomated));
    const line = built.lines.find(l => l.source === 'Steel Unity Strike' && /Steel Unity Attack/.test(l.text));
    assert.equal(line?.verdict, 'automated');
    assert.equal(line?.via, 'engine');
    assert.ok(!built.notAutomated.some(n => n.power === 'Steel Unity Strike' && /Steel Unity Attack/.test(n.text)));
  });

  it('a parent whose child is not on the bar keeps its note', () => {
    assert.ok(built.notAutomated.some(n => n.power === 'Echoing Boom' && /Echoing Boom Attack/.test(n.text)), JSON.stringify(built.notAutomated));
  });
});

describe('0.8.330 hero families — a grant to use one of your own powers at another action', () => {
  const seat = { id: 'tok-ovek', characterId: 'char-1', ownerUid: 'u1', pos: { x: 3, y: 3, elev: 0 }, controller: 'host' as const };
  // Demanding Action names mind spike, an immediate reaction that answers its own trigger: the use still waits for that
  // trigger, so a free-action button would be wrong. The grant is compiled; the seat says it is not honoured.
  const mindSpike = fields({ 'Power Usage': 'At-Will', 'Action Type': 'Immediate Reaction', 'Attack Type': 'Melee 1', Keywords: 'Force, Psionic, Psychic', Target: 'The triggering enemy', Trigger: "An adjacent enemy marked by you deals damage to your ally with an attack that doesn't include you as a target", Effect: 'The target takes force and psychic damage equal to the damage that its attack dealt to your ally.' });
  const withSpike = new Map([...details, ['g-ms', mindSpike]]);
  const sources = { features: [{ id: 'ID_FMP_CLASS_FEATURE_DA', name: 'Demanding Action', kind: 'classFeature' as const, text: 'When you spend an action point to take an extra action, you can use your mind spike power as a free action until the end of your next turn.', hasBuilderRules: false }], items: [] };
  const built = buildHeroSetup({ name: 'Ovek', level: 1, className: 'Battlemind', payload }, { ...stamp, grantedPowers: [...stamp.grantedPowers!, { id: 'g-ms', name: 'Mind Spike' }] }, withSpike, seat, sources);

  it('the grant is compiled on the action-point trigger', () => {
    const t = (built.setup.triggers ?? []).find(x => x.label === 'Demanding Action');
    assert.ok(t?.then.effects?.some(e => e.kind === 'grantedAction' && e.power === 'mind spike'), JSON.stringify(t));
  });

  it('mind spike answers its own trigger, so the seat notes the grant instead of calling it automated', () => {
    assert.ok(built.notAutomated.some(n => n.power === 'Demanding Action' && /Mind Spike answers a trigger of its own/.test(n.text)), JSON.stringify(built.notAutomated));
  });
});
