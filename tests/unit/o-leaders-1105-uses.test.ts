/**
 * 0.8.351 — O-LEADERS: the "uses per encounter" line, checked for every leader feature that changes a card's count (the
 * D-LEADERS leftover — only Fight On had been checked; mavtiEcJfwvCZE5RbUQH). The audit (local corpus, every feat / class
 * feature / path / destiny / item text that adds or narrows per-encounter uses of a leader card; see the lane report)
 * found two standing shapes the line did not count:
 *   - the hybrid healers' limit ("The power functions as normal, except that you can use it only once per encounter":
 *     Inspiring Word (Hybrid), Healing Word (Hybrid), …) — the delve has used it since 0.8.348, the SHEET still printed
 *     the card's "twice per encounter";
 *   - Mending Spirit (feat, Primal Power, 0b443eae-c0a0-451a-9aa8-638b66300616): "You gain the shaman power healing
 *     spirit, but you can use it only once per encounter." — read by neither the seat nor the sheet (the delve gave the
 *     multiclass shaman the card's two uses: wrong automation).
 * And one interplay: a hybrid with Fight On had its +1 overwritten by the hybrid limit in the delve.
 *
 * Run: node --import tsx --test tests/unit/o-leaders-1105-uses.test.ts
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { encounterUsesLine } from '../../packages/client/src/utils/encounterUses.ts';
import { grantedPowerLimit } from '../../packages/shared/src/combat/grantedPowerLimits.ts';
import { buildHeroSetup } from '../../packages/client/src/proving/heroSetup.ts';

const IW_SPECIAL = 'You can use this power twice per encounter, but only once per round. At 16th level, you can use inspiring word three times per encounter.';
const HYBRID_IW = { name: 'Inspiring Word (Hybrid)', text: 'You gain the warlord power inspiring word. The power functions as normal, except that you can use it only once per encounter.' };
const MENDING = { name: 'Mending Spirit', text: 'You gain the shaman power healing spirit, but you can use it only once per encounter.' };
const FIGHT_ON = { name: 'Fight On', text: 'You can use your inspiring word one additional time per encounter.' };
const HS_SPECIAL = 'You can use this power twice per encounter, but only once per round. At 16th level, you can use this power three times per encounter.';

describe('O-LEADERS — the uses-per-encounter line on the sheet', () => {
  it('Mending Spirit\'s same-sentence limit is read (the seat\'s reader)', () => {
    assert.deepEqual(grantedPowerLimit(MENDING.text), { power: 'healing spirit', per: 'encounter', uses: 1 });
    assert.deepEqual(grantedPowerLimit(HYBRID_IW.text), { power: 'inspiring word', per: 'encounter', uses: 1 });
  });
  it('a hybrid warlord\'s Inspiring Word: 1 per encounter, named the feature that limits it (was no line: the card said twice)', () => {
    const l = encounterUsesLine('Inspiring Word', IW_SPECIAL, 11, [], [HYBRID_IW]);
    assert.match(l!.text, /^1 \(Inspiring Word \(Hybrid\) limits it to once; the card prints 2 at level 11\), only once per round\.$/);
  });
  it('Mending Spirit on Healing Spirit: 1; a hybrid with Fight On: 2 (the feat adds to the limit)', () => {
    assert.match(encounterUsesLine('Healing Spirit', HS_SPECIAL, 4, [MENDING])!.text, /^1 \(Mending Spirit limits it to once/);
    assert.match(encounterUsesLine('Inspiring Word', IW_SPECIAL, 16, [FIGHT_ON], [HYBRID_IW])!.text, /^2 \(Inspiring Word \(Hybrid\) limits it to once; the card prints 3 at level 16; \+1 Fight On\)/);
  });
  it('a full warlord: unchanged (no line without a feat; Fight On 3/4)', () => {
    assert.equal(encounterUsesLine('Inspiring Word', IW_SPECIAL, 11, [], []), null);
    assert.match(encounterUsesLine('Inspiring Word', IW_SPECIAL, 15, [FIGHT_ON], [])!.text, /^3 /);
  });
});

const seat = { id: 'tok', characterId: 'c', ownerUid: 'u1', pos: { x: 3, y: 3, elev: 0 }, controller: 'host' as const };
const ABIL = { Str: 12, Con: 14, Dex: 10, Int: 10, Wis: 18, Cha: 14 };
const HEALING_SPIRIT = {
  'Power Usage': 'Encounter', 'Action Type': 'Minor Action', 'Attack Type': 'Close burst 5', Keywords: 'Healing, Primal', Class: 'Shaman', 'Power Type': 'Utility',
  Target: 'You or one ally in the burst', Effect: 'The target can spend a healing surge. If the target does so, one ally adjacent to your spirit companion, other than the target, regains 1d6 hit points.', Special: HS_SPECIAL,
};
const IW = { 'Power Usage': 'Encounter', 'Action Type': 'Minor Action', 'Attack Type': 'Close burst 5', Keywords: 'Healing, Martial', Class: 'Warlord', 'Power Type': 'Utility',
  Target: 'You or one ally in burst', Effect: 'The target can spend a healing surge and regain an additional 1d6 hit points.', Special: IW_SPECIAL };
const hero = (powerId: string, name: string, fields: Record<string, string>, features: Array<{ name: string; text: string; kind?: 'feat' | 'classFeature' }>, level = 11) =>
  buildHeroSetup({ name: 'H', level, className: 'Hybrid', payload: { version: 3, level, selectedPowers: { 'Encounter:0': { id: powerId, name } } } },
    { maxHp: 90, surgesPerDay: 9, surgeValue: 22, speed: 5, abilities: ABIL, defenses: { ac: 24, fortitude: 24, reflex: 22, will: 26 } } as never,
    new Map([[powerId, { fields }]]) as never, seat,
    { features: features.map((f, i) => ({ id: `f${i}`, kind: f.kind ?? 'classFeature', hasBuilderRules: true, name: f.name, text: f.text })), items: [] } as never);

describe('O-LEADERS — the delve seat agrees with the line', () => {
  it('Mending Spirit: the multiclass shaman\'s Healing Spirit is once per encounter (was the card\'s twice)', () => {
    const b = hero('hs', 'Healing Spirit', HEALING_SPIRIT, [{ ...MENDING, kind: 'feat' }]);
    assert.deepEqual(b.setup.powers.find(p => p.name === 'Healing Spirit')!.usage, { kind: 'encounter' });
  });
  it('a hybrid warlord with Fight On: two uses (the limit + the feat), not one', () => {
    const b = hero('iw', 'Inspiring Word', IW, [HYBRID_IW, { ...FIGHT_ON, kind: 'feat' }]);
    assert.deepEqual(b.setup.powers.find(p => p.name === 'Inspiring Word')!.usage, { kind: 'encounter', uses: 2 });
  });
});

describe('O-LEADERS — Dark Menace (Hybrid): "a paladin class or paragon path weapon attack" (the D-RUNS A4 half)', () => {
  const DM = 'Whenever you make a paladin class or paragaon path weapon attack against an enemy granting combat advantage to you, that enemy takes extra damage equal to your Charisma modifier.';
  const SC = { 'Power Usage': 'Encounter', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon', Keywords: 'Shadow, Weapon', Class: 'ID_FMP_PARAGON_PATH_224', 'Power Type': 'Attack', Target: 'One creature', Attack: 'Strength vs. AC', Hit: '2[W] + Strength modifier damage.', Display: 'Shadow Captain Attack 11' };
  it('the hit trigger names the paladin class AND the character\'s own paragon path powers (Shadow Captain)', () => {
    const b = buildHeroSetup({ name: 'H', level: 11, className: 'Hybrid', payload: { version: 3, level: 11, selectedPowers: { 'Encounter:0': { id: 'sc', name: 'Shadow Strike', className: 'Shadow Captain' } } } } as never,
      { maxHp: 90, surgesPerDay: 9, surgeValue: 22, speed: 5, abilities: ABIL, defenses: { ac: 24, fortitude: 24, reflex: 22, will: 26 } } as never,
      new Map([['sc', { fields: SC }]]) as never, seat,
      { features: [{ id: 'dm', name: 'Dark Menace (Hybrid)', kind: 'classFeature', hasBuilderRules: false, text: DM }], items: [] } as never);
    const t = b.setup.triggers!.find(x => x.label?.startsWith('Dark Menace'))!;
    assert.deepEqual(t.filter?.powerClass, ['paladin', 'shadow captain']);
    assert.equal(t.filter?.requiresCA, true);
  });
});
