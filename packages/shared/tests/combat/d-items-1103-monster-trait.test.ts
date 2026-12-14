/**
 * 0.8.349 (lane D-ITEMS — rIfnIlKMjK16hZ7r8Y0A): the Monster Builder's Variable Resistance trait (0.8.340's three
 * templates, as a homebrew monster saves them) compiles to the compendium fiend's triggered power: a free action on
 * taking acid, cold, fire, lightning or thunder damage, resist N to that type until the end of the encounter or until it
 * uses variable resistance again; 2/encounter at paragon, 3 at epic.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-items-1103-monster-trait.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileMonster } from '../../src/combat/compileMonster.js';
import { variableResistanceTraitPower } from '../../src/combat/readers/monster-traits-1103.js';
import { arena, encounter, mba, monster, pc, runner } from './harness.js';

// packages/client/src/data/monsterTraitLibrary.ts (0.8.340)
const HEROIC = 'Encounter (Free Action). The creature gains resist 5 to acid, cold, fire, lightning, or thunder until the end of the encounter or until it uses variable resistance again.';
const PARAGON = 'Encounter (Free Action). The creature gains resist 10 to acid, cold, fire, lightning, or thunder until the end of the encounter or until it uses variable resistance again. (2/Encounter at paragon tier.)';
const EPIC = 'Encounter (Free Action). The creature gains resist 15 to acid, cold, fire, lightning, or thunder until the end of the encounter or until it uses variable resistance again. (3/Encounter at epic tier.)';

const fiend = (desc: string, name = 'Variable Resistance (paragon)') => ({
  id: 'hb-fiend', name: 'Bone Imp', level: 12, role: 'skirmisher', groupRole: 'standard', size: 'medium', hp: 120,
  ac: 26, fortitude: 24, reflex: 24, will: 22, speed: 6, traits: [{ id: 't1', name, description: desc }], powers: [],
}) as never;

test('the three templates read; the uses per encounter come from the tier note', () => {
  assert.equal(variableResistanceTraitPower({ name: 'Variable Resistance (heroic)', description: HEROIC })?.uses, 1);
  assert.equal(variableResistanceTraitPower({ name: 'Variable Resistance (paragon)', description: PARAGON })?.uses, 2);
  assert.equal(variableResistanceTraitPower({ name: 'Variable Resistance (epic)', description: EPIC })?.uses, 3);
  assert.equal(variableResistanceTraitPower({ name: 'Tough Hide', description: 'This creature has resist 5 fire.' }), null);
});

test('compiled: a free-action takesDamage trigger, resist 10 to the triggering type until the end of the encounter or the next use; nothing missed', () => {
  const c = compileMonster(fiend(PARAGON));
  assert.deepEqual(c.coverage.misses, []);
  const p = c.powers.find(x => x.name === 'Variable Resistance')!;
  assert.deepEqual(p.usage, { kind: 'encounter', uses: 2 });
  assert.equal(p.trigger?.when, 'takesDamage');
  assert.equal(p.trigger?.actionCost, 'free');
  assert.deepEqual(p.trigger?.filter?.damageType, ['acid', 'cold', 'fire', 'lightning', 'thunder']);
  const resist = p.trigger?.then.effects?.[0];
  assert.equal(resist?.kind, 'resist');
  assert.equal(resist?.kind === 'resist' ? resist.type : null, 'triggering');
  assert.equal(resist?.kind === 'resist' ? resist.value : null, 10);
  assert.deepEqual(resist?.kind === 'resist' ? resist.duration : null, { kind: 'untilEvent', event: 'usesPowerAgain', who: 'owner', powerName: 'variable resistance', also: 'encounter' });
});

test('the compendium spelling reads the same clock: "or until it uses variable resistance again" is no longer missed', () => {
  const m = { id: 'abyssal', name: 'Abyssal Eviscerator', level: 18, role: 'brute', groupRole: 'standard', size: 'large', hp: 200, ac: 30, fortitude: 31, reflex: 28, will: 27, speed: 6, traits: [],
    powers: [{ id: 'vr', name: 'Variable Resistance', actionType: 'triggered', usage: 'encounter', keywords: [], sortOrder: 1,
      triggerCondition: 'The eviscerator takes acid, cold, fire, lightning, or thunder damage.', triggerAction: 'free',
      effect: 'The eviscerator gains resist 15 to the triggering damage type until the end of the encounter or until it uses variable resistance again.' }] } as never;
  assert.deepEqual(compileMonster(m).coverage.misses, []);
});

test('in play: fire damage sets resist 10 fire; cold damage later switches it to cold (the fire resistance ends)', () => {
  const c = compileMonster(fiend(PARAGON));
  const r = runner(encounter({ battlefield: arena(12, 8), combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(10)] }),
    monster('imp', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 120, powers: c.powers }),
  ] }));
  r.start(); r.untilTurn('hero');
  const resists = () => r.at('imp').conditions.filter(x => x.kind === 'resist').map(x => `${x.data?.damageType}:${x.data?.value}`);
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'imp', effect: { kind: 'damage', damage: { flat: 20, type: ['fire'] } } });
  assert.deepEqual(resists(), ['fire:10']);
  const hp1 = r.at('imp').hp;
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'imp', effect: { kind: 'damage', damage: { flat: 20, type: ['fire'] } } });
  assert.equal(r.at('imp').hp, hp1 - 10, 'the second fire hit is resisted');
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'imp', effect: { kind: 'damage', damage: { flat: 20, type: ['cold'] } } });
  assert.deepEqual(resists(), ['cold:10'], 'the second use replaces the first');
});
