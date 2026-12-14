/**
 * 0.8.362 (C1KXpVa5): "all weapon and implement powers should get the attack bonus from Ki Focus Expertise."
 * The feat's two buckets are "Ki Focuses implement,implement:attack" and "Ki Focuses implement,weapon:attack". The
 * sheet's bucket test read "<type> implement" as "an implement power through that implement", which no weapon power
 * is — so the weapon half never paid on the builder's cards, while the table's and the delve's stamped rider
 * (attackRiders: `requires: 'weapon'`, `it: ['ki focus']`) paid it. A weapon attack made with an attuned ki focus
 * (usePowerMath marks the weapon context `withImplementTypes: ['ki focus']`) now passes the weapon half.
 *
 * Run: node --import tsx --test tests/unit/ki-focus-expertise-weapon-1129.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bucketApplies, computePowerWorkup, type WeaponContext, type PowerMathInput } from '../../packages/shared/src/powerMath.ts';

const VIRTUOUS_STRIKE = {
  name: 'Virtuous Strike', className: 'Paladin', keywords: ['divine', 'radiant', 'weapon'],
  attackType: 'melee', usage: 'At-Will',
  attackLine: 'Charisma vs. AC', hitLine: '1[W] + Charisma modifier radiant damage',
} as Parameters<typeof computePowerWorkup>[1];

const RAPIER: WeaponContext = {
  name: 'Rapier (ki focus: Soul Siphon Ki Focus (Lvl 13))', baseName: 'Rapier', groups: ['light blade'],
  proficiencyBonus: 3, proficient: true, damageDice: '1d8', enhancement: 3, handsRequired: 'One-Handed',
};
const WITH_KI: WeaponContext = { ...RAPIER, withImplementTypes: ['ki focus'] };

test('the weapon half passes a weapon attack made using the ki focus, and only that', () => {
  const conds = ['Ki Focuses implement', 'weapon'];
  assert.equal(bucketApplies(conds, VIRTUOUS_STRIKE as never, WITH_KI), true);
  assert.equal(bucketApplies(conds, VIRTUOUS_STRIKE as never, RAPIER), false, 'a weapon on its own does not use the focus');
  // The implement half still wants an implement power through the focus.
  assert.equal(bucketApplies(['Ki Focuses implement', 'implement'], VIRTUOUS_STRIKE as never, WITH_KI), false);
  // Another implement type is not the ki focus.
  assert.equal(bucketApplies(['Wands implement', 'weapon'], VIRTUOUS_STRIKE as never, WITH_KI), false);
});

test('Virtuous Strike with the attuned focus: +3 enhancement and +2 Ki Focus Expertise on the attack', () => {
  const input: PowerMathInput = {
    level: 12,
    abilityMods: { str: 1, con: 2, dex: 5, int: -1, wis: 0, cha: 5 },
    statBonuses: new Map([
      ['Ki Focuses implement,weapon:attack', [{ value: 2, type: 'feat', source: 'Ki Focus Expertise', conditional: null }]],
      ['Ki Focuses implement,implement:attack', [{ value: 2, type: 'feat', source: 'Ki Focus Expertise', conditional: null }]],
    ]) as PowerMathInput['statBonuses'],
    stats: new Map(),
    weapon: WITH_KI,
    implement: null,
  };
  const wu = computePowerWorkup(input, VIRTUOUS_STRIKE);
  const labels = (wu.attack?.terms ?? []).map(t => `${t.label}=${t.value}`);
  assert.ok(labels.some(l => /Ki Focus Expertise/.test(l) && l.endsWith('=2')), labels.join(', '));
  assert.ok(labels.some(l => /^enhancement/.test(l) && l.endsWith('=3')), labels.join(', '));
  // Cha 5 + ½ level 6 + proficiency 3 + enhancement 3 + expertise 2.
  assert.equal(wu.attack?.total, 19);
  const off = computePowerWorkup({ ...input, weapon: RAPIER }, VIRTUOUS_STRIKE);
  assert.equal(off.attack?.total, 17, 'without the focus in use, no expertise');
});
