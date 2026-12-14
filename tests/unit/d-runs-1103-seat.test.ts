/**
 * 0.8.348 D-RUNS — the seat's half of a user's Malrik Voss run (jSkQHSSBCjzTKegAJERN; 7WcnrZqHDahRkqzHIV0U,
 * WaAyQCMNDjHQzH3krCr7) and a user's hybrid healer (bDHernQwV4S8pTMGjkzF):
 *  - initiative: the stamp carries the sheet's total (utils/sheetInitiative.ts), and the Combat Leader row is the share
 *    the engine hands allies — taken out of the seat's own bonus so it is not counted twice;
 *  - a hybrid healer's "you can use it only once per encounter" beats the card's "twice per encounter".
 *
 * Run: node --import tsx --test tests/unit/d-runs-1103-seat.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHeroSetup, seatInitiative, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';
import { sheetInitiative } from '../../packages/client/src/utils/sheetInitiative.ts';
import { encounter, monster, runner } from '../../packages/shared/tests/combat/harness.ts';

const seat = { id: 'tok-m', characterId: 'c-m', ownerUid: 'u1', pos: { x: 2, y: 2, elev: 0 }, controller: 'host' as const };
const ABIL = { Str: 23, Con: 16, Dex: 15, Int: 16, Wis: 13, Cha: 22 };

test('sheetInitiative: best ability entry + half level + Initiative Misc (the stale Initiative stat is not read)', () => {
  const statBonuses = new Map([
    ['Initiative', [{ value: 5, type: 'untyped', source: '1' }, { value: 2, type: 'ability', source: '1 (Ability)' }, { value: 2, type: 'untyped', source: '1' }]],
    ['Initiative Misc', [{ value: 7, type: 'power', source: 'Combat Leader (Hybrid) (Power)' }, { value: 4, type: 'feat', source: 'Improved Initiative (Feat)' }]],
  ]);
  const init = sheetInitiative({ dexScore: 15, level: 11, initiativeMisc: 11, statBonuses });
  assert.equal(init.total, 18, 'Malrik Voss: +2 Dex, +5 half level, +11 misc — the sheet\'s +18');
  assert.equal(init.miscRows.length, 2);
  // Battle Intuition's Wisdom-for-Dexterity entry wins when it is higher.
  const wis = sheetInitiative({ dexScore: 10, level: 4, initiativeMisc: 0, statBonuses: new Map([['Initiative', [{ value: 3, type: 'ability', source: 'Battle Intuition (Ability)' }]]]) });
  assert.equal(wis.total, 5);
  assert.equal(wis.ability.source, 'Battle Intuition (Ability)');
});

function malrik(stamp: HeroStamp) {
  return buildHeroSetup({ name: 'Malrik', level: 11, className: 'Hybrid', payload: { version: 3, level: 11, selectedPowers: {} } }, stamp, new Map() as never, seat, {
    features: [
      { id: 'cl', name: 'Combat Leader (Hybrid)', kind: 'classFeature', text: 'You and each ally within 10 squares of you who can see and hear you gain a +2 power bonus to initiative.', hasBuilderRules: true },
      { id: 'cc', name: 'Combat Commander', kind: 'feat', text: 'The bonus to initiative granted by your Combat Leader class feature is now equal to your Charisma modifier or your Intelligence modifier, whichever is higher.', hasBuilderRules: true },
    ],
    items: [],
  });
}

test('initiative: the seat rolls the sheet\'s +18 and the Combat Leader share (+7) goes to allies, not twice to the warlord', () => {
  const stamp: HeroStamp = {
    maxHp: 90, surgesPerDay: 9, surgeValue: 22, speed: 5, abilities: ABIL, defenses: { ac: 28, fortitude: 24, reflex: 26, will: 26 },
    initiative: 18,
    initiativeMisc: [{ value: 7, type: 'power', source: 'Combat Leader (Hybrid) (Power)' }, { value: 4, type: 'feat', source: 'Improved Initiative (Feat)' }],
  };
  const b = malrik(stamp);
  const leader = (b.setup.modifiers ?? []).filter(m => m.applies === 'initiative');
  assert.equal(leader.length, 1, JSON.stringify(b.setup.modifiers));
  assert.equal(leader[0].value, 7);
  assert.equal(b.setup.initiativeBonus, 11);
  // Combat Commander is the Combat Leader entry's number now, not a noted line.
  assert.ok(!b.notAutomated.some(n => n.power === 'Combat Commander'), JSON.stringify(b.notAutomated));

  // In play: the warlord rolls +18, the ally +7 over its own bonus (take-10 initiative: 10 + bonus).
  const r = runner(encounter({ combatants: [
    b.setup,
    monster('sis', { side: 'party', pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 9 }),
    monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 3 }),
  ] }));
  r.start();
  assert.equal(r.state.initiative['tok-m'], 10 + 18);
  assert.equal(r.state.initiative.sis, 10 + 9 + 7);
  assert.equal(r.state.initiative.orc, 10 + 3);
});

test('seatInitiative: a stamp without the Misc rows keeps the stamp\'s number (older saves, tests)', () => {
  const mods = [{ source: 'Combat Leader', applies: 'initiative', type: 'untyped', value: 2, predicate: { kind: 'always' } }] as never;
  assert.equal(seatInitiative({ initiative: 9 }, mods, 7), 9);
  assert.equal(seatInitiative(undefined, mods, 7), 7);
});

const INSPIRING_WORD = {
  'Power Usage': 'Encounter', 'Action Type': 'Minor Action', 'Attack Type': 'Close burst 5', Keywords: 'Healing, Martial', Class: 'Warlord', 'Power Type': 'Utility',
  Target: 'You or one ally in burst',
  Effect: 'The target can spend a healing surge and regain an additional 1d6 hit points.',
  Special: 'You can use this power twice per encounter, but only once per round. At 16th level, you can use this power three times per encounter.',
};

function warlordWith(features: Array<{ name: string; text: string }>, level = 11) {
  return buildHeroSetup({ name: 'H', level, className: 'Hybrid', payload: { version: 3, level, selectedPowers: { 'Encounter:0': { id: 'iw', name: 'Inspiring Word' } } } },
    { maxHp: 90, surgesPerDay: 9, surgeValue: 22, speed: 5, abilities: ABIL, defenses: { ac: 28, fortitude: 24, reflex: 26, will: 26 } },
    new Map([['iw', { fields: INSPIRING_WORD }]]) as never, seat,
    { features: features.map((f, i) => ({ id: `f${i}`, kind: 'classFeature' as const, hasBuilderRules: true, ...f })), items: [] });
}

test('Inspiring Word (Hybrid): once per encounter, over the card\'s "twice per encounter"', () => {
  const full = warlordWith([]).setup.powers.find(p => p.name === 'Inspiring Word')!;
  assert.deepEqual(full.usage, { kind: 'encounter', uses: 2 }, 'the full class keeps two');
  const b = warlordWith([{ name: 'Inspiring Word (Hybrid)', text: 'You gain the warlord power inspiring word. The power functions as normal, except that you can use it only once per encounter.' }]);
  const iw = b.setup.powers.find(p => p.name === 'Inspiring Word')!;
  assert.deepEqual(iw.usage, { kind: 'encounter' });
  assert.equal(iw.oncePerRound, true, 'the card\'s round limit stays');
  assert.ok(b.lines.some(l => l.source === 'Inspiring Word (Hybrid)' && /once per encounter/.test(l.note ?? '')), 'the Start summary says whose limit it is');
  // …at 16th level too (the card's tier says three times).
  const b16 = warlordWith([{ name: 'Inspiring Word (Hybrid)', text: 'You gain the warlord power inspiring word. The power functions as normal, except that you can use it only once per encounter.' }], 16);
  assert.deepEqual(b16.setup.powers.find(p => p.name === 'Inspiring Word')!.usage, { kind: 'encounter' });
});

test('ki focus (R4akWkDUfminJdEed57C): a +3 ki focus in its slot gives a mundane fullblade\'s weapon attacks +3 and its crit dice', () => {
  const OVERWHELMING = {
    'Power Usage': 'At-Will', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon', Keywords: 'Divine, Weapon', Class: 'Avenger', 'Power Type': 'Attack',
    Target: 'One creature', Attack: 'Wisdom vs. AC', Hit: '1[W] + Wisdom modifier damage. You shift 1 square and slide the target 1 square into the space you occupied.',
  };
  const KI = { 'Magic Item Type': 'Ki Focus', 'Item Slot': 'Ki Focus', Enhancement: '+3 attack rolls and damage rolls', Critical: '+3d10 necrotic damage' };
  const build = (proficiencies: string[]) => buildHeroSetup({ name: 'Yuuki', level: 14, className: 'Avenger', payload: {
    version: 3, level: 14, classInternalId: 'ID_FMP_CLASS_129',
    selectedPowers: { 'At-Will:0': { id: 'os', name: 'Overwhelming Strike' } },
    selectedEquipment: [
      { id: 'fb', internalId: 'ID_FMP_WEAPON_63', name: 'Fullblade', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade', handsRequired: 'Two-Handed', weaponProperties: 'High Crit' },
      { id: 'ki', internalId: 'ID_KI', name: 'The Ineffable Secret of Death +3', equippedSlot: 'implement', magicItemType: 'Ki Focus', enhancement: 3 },
    ],
  } }, { maxHp: 90, surgesPerDay: 9, surgeValue: 22, speed: 6, abilities: { Str: 12, Con: 12, Dex: 12, Int: 10, Wis: 20, Cha: 12 }, defenses: { ac: 31, fortitude: 23, reflex: 25, will: 27 }, proficiencies },
  new Map([['os', { fields: OVERWHELMING }]]) as never, seat, {
    features: [],
    items: [
      { id: 'fb', name: 'Fullblade', fields: { Damage: '1d12', 'Proficiency Bonus': '3', Group: 'Heavy Blade', Properties: 'High Crit' }, enhancement: 0, slot: 'mainHand', category: 'weapon', hasBuilderRules: false },
      { id: 'ki', name: 'The Ineffable Secret of Death +3', fields: KI, enhancement: 3, slot: 'implement', category: 'magic-item', hasBuilderRules: false },
    ],
  });
  const withKi = build(['Weapon Proficiency (Fullblade)', 'Implement Proficiency (Ki Focuses)']);
  const without = build(['Weapon Proficiency (Fullblade)']);
  const os = (b: typeof withKi) => b.setup.powers.find(p => p.name === 'Overwhelming Strike')!;
  assert.equal(withKi.setup.weapon?.enhancement, 3);
  assert.equal(withKi.setup.weapon?.critDieExpr, '3d10');
  assert.equal(os(withKi).attack!.bonus - os(without).attack!.bonus, 3, 'the ki focus +3 on the attack roll');
  assert.ok(withKi.lines.some(l => /ki focus's \+3/.test(l.note ?? '')), 'the Start summary says so');
  assert.equal(without.setup.weapon?.enhancement ?? 0, 0, 'no ki focus proficiency, no draw');
});

test('fireGate: an "each" close burst 1 card (Word of Vigor) fires with no tap; a one-target card still asks', async () => {
  const { fireGate } = await import('../../packages/client/src/components/proving/engineUi.ts');
  const base = { inCombat: true, isTurn: true, targetCount: 0, needsTemplate: false, illegalWhy: null };
  const wov = fireGate({ ...base, maxTargets: null, power: { kind: 'utility', usable: true, selfTargets: false, targetFilter: 'allyOrSelf' } });
  assert.equal(wov.canRoll, true, String(wov.whyNot));
  const one = fireGate({ ...base, maxTargets: 1, power: { kind: 'feature', usable: true, selfTargets: false, targetFilter: 'creature' } });
  assert.equal(one.whyNot, 'Tap any creature on the map.');
});

test('Shadow Step: a teleport window is answered on the map — its banner docks up top and lists no square buttons', async () => {
  const { moveDestinationBanner, mapPickBanner } = await import('../../packages/client/src/components/proving/engineUi.ts');
  const d = { id: 'dc-1', kind: 'moveDestination', forId: 'h', moverId: 'h', mode: 'teleport', squares: 4, reason: 'Shadow Step',
    candidates: [{ x: 2, y: 2 }, { x: 4, y: 2 }, { x: 5, y: 3 }, { x: 6, y: 6 }], defaultChoice: 'engine' } as never;
  const b = moveDestinationBanner(d, { x: 2, y: 2 });
  assert.deepEqual(b.options.map(o => o.label), ['Stay put', 'Engine picks']);
  assert.equal(mapPickBanner('moveDestination'), true);
  assert.equal(mapPickBanner('forcedMoveDestination'), true);
  assert.equal(mapPickBanner('chooseEffect'), false);
  const shift = moveDestinationBanner({ ...(d as object), mode: 'shift', squares: 1 } as never, { x: 2, y: 2 });
  assert.ok(shift.options.some(o => /^square /.test(o.label)), 'a short shift keeps its square buttons');
});
