/**
 * 0.8.349 D-TELE — a user's vanished enemies (85114FjKwyEp3VtD4ouQ), hidden per observer on the page, and the ki
 * focus rule the sheet and the delve now share.
 *
 *  - `hiddenFromParty` (utils/delveTokenVisibility.ts): the map and the tracker keep a creature from the party only when
 *    no party creature sees it — a hero hidden from one goblin is never masked; an enemy hidden from one hero but seen by
 *    another stays drawn; one hidden from every hero (or never seen) is kept off the map, as the view keeps it out.
 *  - the engine mirror puts back what a late session echo dragged off its last patch (an enemy back under `hidden: true`,
 *    a hero on a square it left), and a write queue that has fallen behind writes the newest patch only.
 *  - `kiFocusAttuned` / `weaponEnhancementWithKiFocus` (utils/kiFocusAttunement.ts) and the seat (`buildHeroSetup`): a
 *    proficient character is attuned by default; the builder toggle turned off is honoured by the delve too.
 *
 * Run: node --import tsx --test tests/unit/d-tele-1103.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hiddenFromParty, tokenDrift } from '../../packages/client/src/utils/delveTokenVisibility.ts';
import { kiFocusAttuned, kiFocusProficient, weaponEnhancementWithKiFocus } from '../../packages/client/src/utils/kiFocusAttunement.ts';
import { encounter, monster, pc } from '../../packages/shared/tests/combat/harness.ts';
import type { ConditionInstance, EncounterState } from '../../packages/shared/src/combat/types.ts';

function board(): EncounterState {
  const s = encounter({ combatants: [
    pc('h1', { pos: { x: 1, y: 1, elev: 0 } }),
    pc('h2', { pos: { x: 2, y: 1, elev: 0 } }),
    monster('gob', { pos: { x: 6, y: 1, elev: 0 } }),
    monster('lurker', { pos: { x: 8, y: 1, elev: 0 } }),
  ] });
  s.combatants.gob.status.seenBy = ['party'];
  s.combatants.lurker.status.seenBy = [];
  return s;
}
const hiddenVs = (vsId: string | null): ConditionInstance => ({
  id: `hid-${vsId ?? 'all'}`, kind: 'hidden', duration: { kind: 'untilEndOfEncounter' }, ...(vsId ? { data: { vsId } } : {}),
} as unknown as ConditionInstance);

test('hiddenFromParty: never seen = kept off; seen = drawn; the party\'s own creatures are never kept off', () => {
  const s = board();
  assert.equal(hiddenFromParty(s, s.combatants.lurker), true, 'never seen by the party');
  assert.equal(hiddenFromParty(s, s.combatants.gob), false, 'seen');
  // A hero hidden from one enemy (status.hidden + a per-observer condition) is still the party's own hero.
  s.combatants.h1.status.hidden = true;
  s.combatants.h1.conditions.push(hiddenVs('gob'));
  assert.equal(hiddenFromParty(s, s.combatants.h1), false, 'a hero hidden from one goblin stays named and drawn for every seat');
});

test('hiddenFromParty: an enemy hidden from ONE hero stays drawn; hidden from every hero it is kept off (per observer)', () => {
  const s = board();
  const gob = s.combatants.gob;
  gob.status.hidden = true;
  gob.conditions.push(hiddenVs('h1'));
  assert.equal(hiddenFromParty(s, gob), false, 'h2 still sees it — the side sees what any of its creatures sees');
  gob.conditions.push(hiddenVs('h2'));
  assert.equal(hiddenFromParty(s, gob), true, 'hidden from both heroes');
  // An unscoped hidden (or the bare flag with no condition) hides from everyone, as before.
  gob.conditions = [hiddenVs(null)];
  assert.equal(hiddenFromParty(s, gob), true);
  gob.conditions = [];
  assert.equal(hiddenFromParty(s, gob), true, 'status.hidden alone');
  gob.status.hidden = false;
  assert.equal(hiddenFromParty(s, gob), false);
});

test('tokenDrift: only the square and the hidden flag the mirror owns', () => {
  assert.equal(tokenDrift({ x: 3, y: 4, hidden: false }, { x: 3, y: 4, hidden: false }), null);
  assert.deepEqual(tokenDrift({ x: 3, y: 4, hidden: true }, { x: 3, y: 4, hidden: false }), { hidden: false });
  assert.deepEqual(tokenDrift({ x: 15, y: 28, hidden: false }, { x: 9, y: 26, hidden: false }), { x: 9, y: 26 });
  assert.equal(tokenDrift({ x: 1, y: 1 }, { x: 1, y: 1, hidden: false }), null, 'an absent hidden flag reads as false');
});

type Tok = { id: string; x: number; y: number; hidden?: boolean; [k: string]: unknown };
async function mirrorsFor(tokens: Tok[], opts: { slowMove?: boolean } = {}) {
  const { useEngineMirrors } = await import('../../packages/client/src/composables/useEngineMirrors.ts');
  const moves: Array<[string, number, number]> = [];
  const updates: Array<[string, Record<string, unknown>]> = [];
  const gates: Array<() => void> = [];
  const m = useEngineMirrors({
    campaignId: 'd-tele-test', uid: () => 'u1', tokens: () => tokens as never,
    pushTokenMove: (id, x, y) => {
      moves.push([id, x, y]);
      return opts.slowMove ? new Promise<void>(r => { gates.push(r); }) : Promise.resolve();
    },
    pushTokenUpdate: async (id, patch) => { updates.push([id, patch as Record<string, unknown>]); },
    rebuildTokens: () => {}, doors: () => [], setDoor: () => {}, traps: () => [], setTrap: () => {},
    persistRuntime: () => {}, recordLog: async () => {}, ownerOf: () => null,
  });
  const settle = () => new Promise(r => setTimeout(r, 10));
  return { m, moves, updates, gates, settle };
}

test('the mirror puts back an enemy a late echo hid again (three seen foes off the map, no tap reaching them)', async () => {
  const s = board();
  const tokens: Tok[] = [
    { id: 'h1', x: 1, y: 1 }, { id: 'h2', x: 2, y: 1 },
    { id: 'gob', x: 6, y: 1, hidden: true }, { id: 'lurker', x: 8, y: 1, hidden: true },
  ];
  const { m, updates, settle } = await mirrorsFor(tokens);
  m.mirrorTokens(s, new Set(['h1', 'h2', 'gob', 'lurker']));
  await settle();
  assert.equal(tokens[2].hidden, false, 'the seen goblin is drawn');
  assert.equal(tokens[3].hidden, true, 'the unseen lurker is not');
  // A stale session echo writes the goblin's old `hidden: true` back into the store. Nothing about the goblin changed in
  // the engine, so its patch signature is unchanged — the next batch (any batch: the hero's teleport) must still fix it.
  tokens[2].hidden = true;
  updates.length = 0;
  m.mirrorTokens(s, new Set(['h1']));
  await settle();
  assert.equal(tokens[2].hidden, false, 'drawn again on the next engine batch');
  assert.ok(updates.some(([id, p]) => id === 'gob' && p.hidden === false), 'and written again, so the session doc agrees');
  assert.equal(tokens[3].hidden, true, 'the lurker is untouched');
});

test('the mirror puts back a hero an echo dragged to a square of its earlier walk', async () => {
  const s = board();
  const tokens: Tok[] = [{ id: 'h1', x: 1, y: 1 }, { id: 'h2', x: 2, y: 1 }, { id: 'gob', x: 6, y: 1 }, { id: 'lurker', x: 8, y: 1 }];
  const { m, moves, settle } = await mirrorsFor(tokens);
  m.mirrorTokens(s, new Set(['h1', 'h2', 'gob', 'lurker']));
  await settle();
  tokens[2].x = 9; // an echo of an older write
  moves.length = 0;
  m.mirrorTokens(s, new Set(['h1']));
  await settle();
  assert.equal(tokens[2].x, 6);
  assert.ok(moves.some(([id, x]) => id === 'gob' && x === 6), 'the square is written again');
});

test('a write queue that fell behind writes the newest square, not every square of the walk', async () => {
  const s = board();
  const tokens: Tok[] = [{ id: 'h1', x: 1, y: 1 }, { id: 'h2', x: 2, y: 1 }, { id: 'gob', x: 6, y: 1 }, { id: 'lurker', x: 8, y: 1 }];
  const { m, moves, gates, settle } = await mirrorsFor(tokens, { slowMove: true });
  m.mirrorTokens(s, new Set(['h1']));
  await settle();
  assert.deepEqual(moves.filter(([id]) => id === 'h1'), [['h1', 1, 1]], 'the first square goes out and waits on its ack');
  // The walk goes on while that write is in flight: four more squares.
  for (const x of [2, 3, 4, 5]) {
    s.combatants.h1.pos = { x, y: 2, elev: 0 };
    m.mirrorTokens(s, new Set(['h1']));
  }
  // Acknowledge everything as it arrives.
  for (let i = 0; i < 6; i++) { gates.splice(0).forEach(r => r()); await settle(); }
  const h1 = moves.filter(([id]) => id === 'h1');
  assert.deepEqual(h1[h1.length - 1], ['h1', 5, 2], 'the last write is the engine\'s square');
  assert.ok(!h1.some(([, x]) => x === 2 || x === 3 || x === 4), `no superseded square is written after a newer one: ${JSON.stringify(h1)}`);
  assert.equal(tokens[0].x, 5);
});

test('kiFocusAttuned: on by default with ki focus proficiency; the toggle turns it on or off; a saved false is "never touched"', () => {
  assert.equal(kiFocusProficient(['Implement Proficiency (Ki Focuses)']), true);
  assert.equal(kiFocusProficient(['Weapon Proficiency (Fullblade)']), false);
  assert.equal(kiFocusProficient(undefined), true, 'an unknown list does not refuse (a save with no stamp)');
  assert.equal(kiFocusAttuned({}, true), true, 'default: proficient = attuned');
  assert.equal(kiFocusAttuned({}, false), false);
  assert.equal(kiFocusAttuned({ kiFocusAttunement: false }, true), true, 'every save wrote false for an untouched toggle');
  // 0.8.351 (B-RULES2, decision 13 — RAW): proficiency is required; a toggle turned on without it is not honoured.
  assert.equal(kiFocusAttuned({ kiFocusAttunement: true }, false), false, 'turned on without proficiency: off');
  assert.equal(kiFocusAttuned({ kiFocusAttunement: true }, true), true, 'turned on: on');
  assert.equal(kiFocusAttuned({ kiFocusAttunement: false, kiFocusDetuned: true }, true), false, 'turned off: off');
  assert.equal(kiFocusAttuned(null, true), true);
});

test('weaponEnhancementWithKiFocus: the better of the two, proficient weapons only, attuned only', () => {
  assert.equal(weaponEnhancementWithKiFocus(0, 3, true, true), 3);
  assert.equal(weaponEnhancementWithKiFocus(4, 3, true, true), 4, 'a better weapon keeps its own');
  assert.equal(weaponEnhancementWithKiFocus(0, 3, true, false), 0, 'not proficient with the weapon');
  assert.equal(weaponEnhancementWithKiFocus(0, 3, false, true), 0, 'turned off');
});

test('the seat honours the builder toggle turned OFF (a user\'s avenger: +3 ki focus, mundane fullblade)', async () => {
  const { buildHeroSetup } = await import('../../packages/client/src/proving/heroSetup.ts');
  const seat = { id: 'tok-y', characterId: 'c-y', ownerUid: 'u1', pos: { x: 2, y: 2, elev: 0 }, controller: 'host' as const };
  const OVERWHELMING = {
    'Power Usage': 'At-Will', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon', Keywords: 'Divine, Weapon', Class: 'Avenger', 'Power Type': 'Attack',
    Target: 'One creature', Attack: 'Wisdom vs. AC', Hit: '1[W] + Wisdom modifier damage. You shift 1 square and slide the target 1 square into the space you occupied.',
  };
  const KI = { 'Magic Item Type': 'Ki Focus', 'Item Slot': 'Ki Focus', Enhancement: '+3 attack rolls and damage rolls', Critical: '+3d10 necrotic damage' };
  const build = (choice: Record<string, unknown>) => buildHeroSetup({ name: 'Yuuki', level: 14, className: 'Avenger', payload: {
    version: 3, level: 14, classInternalId: 'ID_FMP_CLASS_129', ...choice,
    selectedPowers: { 'At-Will:0': { id: 'os', name: 'Overwhelming Strike' } },
    selectedEquipment: [
      { id: 'fb', internalId: 'ID_FMP_WEAPON_63', name: 'Fullblade', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade', handsRequired: 'Two-Handed', weaponProperties: 'High Crit' },
      { id: 'ki', internalId: 'ID_KI', name: 'The Ineffable Secret of Death +3', equippedSlot: 'implement', magicItemType: 'Ki Focus', enhancement: 3 },
    ],
  } }, { maxHp: 90, surgesPerDay: 9, surgeValue: 22, speed: 6, abilities: { Str: 12, Con: 12, Dex: 12, Int: 10, Wis: 20, Cha: 12 }, defenses: { ac: 31, fortitude: 23, reflex: 25, will: 27 },
    proficiencies: ['Weapon Proficiency (Fullblade)', 'Implement Proficiency (Ki Focuses)'] },
  new Map([['os', { fields: OVERWHELMING }]]) as never, seat, {
    features: [],
    items: [
      { id: 'fb', name: 'Fullblade', fields: { Damage: '1d12', 'Proficiency Bonus': '3', Group: 'Heavy Blade', Properties: 'High Crit' }, enhancement: 0, slot: 'mainHand', category: 'weapon', hasBuilderRules: false },
      { id: 'ki', name: 'The Ineffable Secret of Death +3', fields: KI, enhancement: 3, slot: 'implement', category: 'magic-item', hasBuilderRules: false },
    ],
  });
  const untouched = build({ kiFocusAttunement: false });
  const off = build({ kiFocusAttunement: false, kiFocusDetuned: true });
  const os = (b: typeof untouched) => b.setup.powers.find(p => p.name === 'Overwhelming Strike')!;
  assert.equal(untouched.setup.weapon?.enhancement, 3, 'an untouched toggle (saved false) is attuned by default');
  assert.equal(off.setup.weapon?.enhancement ?? 0, 0, 'turned off in the builder: the delve uses the weapon\'s +0');
  assert.equal(os(untouched).attack!.bonus - os(off).attack!.bonus, 3);
  assert.ok(!off.lines.some(l => /ki focus's \+3/.test(l.note ?? '')), 'and the Start summary does not claim it');
});
