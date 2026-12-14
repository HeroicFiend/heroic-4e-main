/**
 * 0.8.351 (V-TABLE-B, owed item 22) — "the strip showed 20/30 HP and surges 7/8 while the engine compiled 29 HP and 11
 * surges" (F-TABLE's browser probe, lanes/f-table-1103.md §3).
 *
 * Two sources, traced:
 *   1. the player's strip took `cachedStats.maxHp ?? 30` / `cachedStats.surgesPerDay ?? 8` at selection, and its live
 *      snapshot read only `surgesUsed` — never the live doc's own `maxHp` / `maxSurges` the engine mirror writes;
 *   2. the engine seat re-derives the stamp from the payload and never reads `cachedStats`.
 * Now both read the SAVED numbers (proving/savedVitals.ts): the stamp, else the live doc's maxima.
 *
 * The save is real-shaped: the human fighter payload the table probes seat (version 3, class/race internal ids, base
 * abilities), derived by the real
 * `deriveCharacterSnapshot` and seated by the real `buildHeroSetup` + `createEncounter`.
 *
 * Run: npm run test:store (fixtures: tests/data/http-fixtures.json; RECORD_HTTP=1 records missing ones from prod)
 */
import { test } from 'node:test';
import assert from 'node:assert';

type Any = any;

const fighter = (name: string): Any => ({
  version: 3, name, level: 1, classInternalId: 'ID_FMP_CLASS_3', raceInternalId: 'ID_FMP_RACE_7',
  baseAbilities: { Str: 16, Con: 14, Dex: 13, Int: 10, Wis: 12, Cha: 10 },
  // The table probes' Kael without his card and sword: hit points and surges do not read them, and the harness's golden
  // corpus serves the class and race rule bundles only.
  resolvedChoices: {}, trainedSkills: [], selectedFeats: [], selectedPowers: {}, selectedEquipment: [],
});

async function seatOf(cachedStats: Any, live: Any) {
  const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
  const { buildHeroSetup } = await import('../../packages/client/src/proving/heroSetup.js');
  const { liveToPcSetup } = await import('../../packages/client/src/proving/tableSetup.js');
  const { savedVitals, withSavedVitals, stripMaxima, stripMaximaFromLive } = await import('../../packages/client/src/proving/savedVitals.js');
  const { createEncounter } = await import('../../packages/shared/src/combat/engine.js');
  const derived: Any = await deriveCharacterSnapshot(fighter('Kael Stormborn'));
  assert.equal(derived.status, 'resolved', JSON.stringify(derived.reasons));
  const seat = { id: 'tok-kael', characterId: 'kaelChar', ownerUid: 'u1', pos: { x: 2, y: 3, elev: 0 }, controller: 'player:u1' as const };
  const built = buildHeroSetup({ name: 'Kael Stormborn', level: 1, className: 'Fighter', payload: derived.payload, cachedStats }, derived.stamp, new Map(), seat);
  // useTableEngine.start's order: the saved maxima over the derivation, then the live doc.
  const saved = withSavedVitals(built.setup, savedVitals(cachedStats, live));
  const pc = liveToPcSetup(saved.setup, live);
  const s = createEncounter({
    seed: 1, battlefield: { width: 10, height: 10, blocked: [], difficult: [], hazard: [], cover: [], superiorCover: [], doors: [], rooms: [] },
    combatants: [pc], objects: [], options: { mode: 'table', exploration: false } as Any,
  });
  const c = s.combatants['tok-kael'];
  // The live doc the engine mirror writes during the run (useEngineMirrors livePatchFor): its maxima and surges used.
  const mirrored = { currentHp: c.hp, maxHp: c.maxHp, maxSurges: c.surgesPerDay, surgesUsed: Math.max(0, c.surgesPerDay - c.surges), engine: true };
  // The strip: picked with the save's stamp, then the mirrored snapshot.
  const pick = stripMaxima(cachedStats, null);
  const fromLive = stripMaximaFromLive(mirrored, pick.fallback);
  const stripMax = fromLive?.maxHp ?? pick.maxHp;
  const stripSurges = fromLive?.surgesPerDay ?? pick.surgesPerDay;
  return { derivedStamp: derived.stamp, built: built.setup, engine: c, strip: { hp: mirrored.currentHp, maxHp: stripMax, surgesLeft: stripSurges - mirrored.surgesUsed, surgesPerDay: stripSurges }, note: saved.note };
}

test('F-TABLE\'s case: a save with no stamp, live doc 20 HP and 1 surge spent — the strip and the engine both read 20/29, surges 10/11', async () => {
  const live = { currentHp: 20, maxHp: 29, tempHp: 0, surgesUsed: 1, maxSurges: 11, surgeValue: 7 };
  const r = await seatOf(undefined, live);
  assert.equal(r.derivedStamp.maxHp, 29, 'a level 1 fighter with Con 14: 15 + 14');
  assert.equal(r.derivedStamp.surgesPerDay, 11, '9 + Con modifier 2');
  assert.deepEqual([r.engine.hp, r.engine.maxHp, r.engine.surges, r.engine.surgesPerDay], [20, 29, 10, 11]);
  assert.deepEqual(r.strip, { hp: 20, maxHp: 29, surgesLeft: 10, surgesPerDay: 11 }, 'was 20/30 and surges 7/8');
});

test('a save whose stamp the derivation disagrees with: the table plays the SAVED numbers on both, and says so', async () => {
  const cachedStats = { maxHp: 31, surgesPerDay: 9, surgeValue: 7, speed: 6 };
  const live = { currentHp: 25, maxHp: 31, surgesUsed: 2, maxSurges: 9 };
  const r = await seatOf(cachedStats, live);
  assert.equal(r.built.maxHp, 29, 'the seat derived 29');
  assert.deepEqual([r.engine.maxHp, r.engine.surgesPerDay, r.engine.surgeValue, r.engine.hp, r.engine.surges], [31, 9, 7, 25, 7]);
  assert.deepEqual(r.strip, { hp: 25, maxHp: 31, surgesLeft: 7, surgesPerDay: 9 });
  assert.match(r.note ?? '', /31 hit points \(derived 29\)/);
  assert.match(r.note ?? '', /9 healing surges \(derived 11\)/);
});

test('a save whose stamp agrees: nothing changes and no note', async () => {
  const cachedStats = { maxHp: 29, surgesPerDay: 11, surgeValue: 7 };
  const r = await seatOf(cachedStats, { currentHp: 29, surgesUsed: 0 });
  assert.equal(r.note, null);
  assert.deepEqual(r.strip, { hp: 29, maxHp: 29, surgesLeft: 11, surgesPerDay: 11 });
  assert.deepEqual([r.engine.maxHp, r.engine.surgesPerDay], [29, 11]);
});
