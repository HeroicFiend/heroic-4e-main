/**
 * 0.8.353 (B-HBW3; B-HBW2's "the practice delve's Ranged Basic Attack card on the copied druid is synthesized (re-save
 * in the builder to get the real card)"): not the copy. No saved character carries the basic attack cards — the
 * stamp's grantedPowers has left out the ID_INTERNAL_ basic attacks since 0.8.203 — so a fresh save, a copy and a run
 * clone all seat the same built cards (every hero in the three Nov 6 reporter runs has synth-mba and synth-rba). What
 * was wrong: the "re-save" advice (it can never work), and the built cards rolled 1[W] at every level where the PHB
 * card is 2[W] from 21st level. The cards now carry the compendium card's text and the seat rolls 2[W] at 21+.
 *
 * Run: node --import tsx --test tests/unit/b-hbw3-basic-attacks-1106.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHeroSetup, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';
import { scaleHitLineForLevel } from '../../packages/shared/src/powerMath.ts';

const stamp = (level: number): HeroStamp => ({
  maxHp: 30 + level * 5, surgesPerDay: 8, surgeValue: 10, speed: 6,
  abilities: { Str: 16, Con: 12, Dex: 18, Int: 10, Wis: 14, Cha: 8 },
  trainedSkills: [], initiative: 4,
  grantedPowers: [], // what every save stamps: no basic attack card
  defenses: { ac: 18, fortitude: 14, reflex: 17, will: 14 },
  savingThrowBonus: 0, skillMods: {}, attackRiders: [],
});
const seat = { id: 'tok-ana', characterId: 'char-ana', ownerUid: 'u1', pos: { x: 2, y: 2, elev: 0 }, controller: 'host' as const };
function hero(level: number) {
  const payload = { version: 3, level, selectedPowers: {}, selectedFeats: [], trainedSkills: [],
    selectedEquipment: [{ id: 'eq-j', name: 'Javelin', equippedSlot: 'mainHand', weaponGroup: 'Spear' }] };
  return buildHeroSetup({ name: 'Ana', level, className: 'Ranger', payload }, stamp(level), new Map(), seat, {
    features: [],
    items: [{ id: 'eq-j', name: 'Javelin', slot: 'mainHand', enhancement: 0, category: 'weapon', hasBuilderRules: false,
      fields: { Group: 'Spear', Range: '10/20', Damage: '1d6', Properties: 'Heavy Thrown', 'Hands Required': 'One-Handed' } }],
  });
}
/** [W] count of each damage line: the seat's own card keeps `weaponDice`; the sheet's card arrives resolved for the
 *  weapon in hand ("2d6+3", `weaponHead`), so its die count is the [W] count (a javelin is 1d6). */
const dice = (p: { hit: Array<{ kind: string; damage?: { weaponDice?: number; dice?: string; weaponHead?: boolean } }> } | undefined) =>
  p?.hit.filter(e => e.kind === 'damage').map(e => e.damage?.weaponDice
    ?? (e.damage?.weaponHead ? Number(/^(\d+)d6\b/.exec(e.damage.dice ?? '')?.[1] ?? NaN) : null));

test('the built basic attacks roll 1[W] below 21st level and 2[W] from 21st (PHB)', () => {
  for (const [level, w] of [[5, 1], [20, 1], [21, 2], [26, 2]] as const) {
    const built = hero(level);
    const mba = built.setup.powers.find(p => p.basic === 'melee');
    const rba = built.setup.powers.find(p => p.basic === 'ranged');
    assert.ok(mba?.synthesized && rba?.synthesized, `level ${level}: both built (no save carries them)`);
    assert.deepEqual(dice(mba), [w], `level ${level}: melee basic ${w}[W]`);
    assert.deepEqual(dice(rba), [w], `level ${level}: ranged basic ${w}[W]`);
  }
});

test('no "re-save" advice on the card or in the Start warnings', () => {
  const built = hero(22);
  const all = [...built.warnings, ...built.lines.map(l => l.text)].join('\n');
  assert.doesNotMatch(all, /re-save/i);
  assert.match(built.lines.find(l => l.source === 'Ranged Basic Attack')?.text ?? built.lines.find(l => l.source === 'Melee Basic Attack')?.text ?? '', /2\[W\]|Basic Attack/);
});

test('the card text the table reads scales to 2[W] at 21st level (the quick math path)', () => {
  const hit = '1[W] + Strength modifier damage.\rIncrease damage to 2[W] + Strength modifier damage at 21st level.';
  assert.match(scaleHitLineForLevel(hit, 21), /^2\[W\]/);
  assert.match(scaleHitLineForLevel(hit, 20), /^1\[W\]/);
});
