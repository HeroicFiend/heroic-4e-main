/**
 * 0.8.353 (B-RULES4 items 2 and 6; owed from B-RULES2 item 3 and B-RULES3 item 4): the remaining readers of a saved
 * stamp read the re-derived one, and a viewer who does not own the character is told why.
 *
 *   - utils/stampAdvisory: the foreign viewer's note ("Saved before the current rules; the owner's next save updates
 *     it."), never for the owner, a current stamp or a signed-out reader;
 *   - the Encounter Tracker's own-character add: refreshedStampFor (owner: derived + written back) → the row's numbers;
 *   - the delve lobby's party initiative: initiativeFromStamp on the re-derived stamp (VttPage refreshPartyInitiative);
 *   - the wiring (source anchors): campaign party panel, the table's engine start, the DM's party panel passives, the
 *     sheet's read-only banner.
 *
 * Scenario: B-RULES2's wizard in chainmail saved before 0.8.349 (its stamp's Reflex lacks the non-proficiency -2, no
 * stampVersion), derived for real (deriveCharacterSnapshot, equipment rows from fixtures).
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/b-rules4-stamp-readers-1106.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

type Any = any;
const realWarn = console.warn;
console.warn = (...args: unknown[]) => {
  const line = args.map(String).join(' ');
  if (line.includes('Failed to fetch item sets') || line.includes('[stamp]')) return;
  realWarn(...args);
};
const src = (rel: string) => readFileSync(new URL(`../../packages/client/src/${rel}`, import.meta.url), 'utf8');

const statadd = (attrs: Record<string, string>) => ({ tag: 'statadd', attrs, children: [] });
const CHAIN = {
  id: '9e47a6e0-07d2-487f-88f2-14b8d919030f', internalId: 'ID_FMP_ARMOR_4', name: 'Chainmail',
  armorType: 'Heavy', armorCategory: 'Chain', armorBonus: 6, checkPenalty: -1, speedPenalty: -1, equippedSlot: 'armor',
  rawRules: [
    statadd({ name: 'Armor Class', type: 'Armor', value: '6' }),
    statadd({ name: 'Armor Penalty', type: 'Chain', value: '-1' }),
    statadd({ name: 'Speed', type: 'Armor', value: '-1' }),
    statadd({ name: 'attack rolls', value: '-2', requires: '!Armor Proficiency (Chainmail)' }),
    statadd({ name: 'Reflex Defense', value: '-2', requires: '!Armor Proficiency (Chainmail)' }),
  ],
};
const PAYLOAD = {
  version: 3, level: 5, classInternalId: 'ID_FMP_CLASS_9',
  baseAbilities: { Str: 10, Con: 14, Dex: 14, Int: 18, Wis: 12, Cha: 10 },
  resolvedChoices: {}, trainedSkills: [], selectedFeats: [], selectedPowers: {}, selectedEquipment: [CHAIN],
};

test('the foreign viewer note: someone else\'s outdated stamp only', async () => {
  const { foreignStampAdvisory, FOREIGN_STAMP_ADVISORY, FOREIGN_STAMP_REDERIVED } = await import('../../packages/client/src/utils/stampAdvisory.js');
  const old = { defenses: { ac: 12, fortitude: 13, reflex: 15, will: 14 } };
  const cur = { ...old, stampVersion: '0.8.353' };
  assert.equal(foreignStampAdvisory(old, 'owner', 'dm', false, '0.8.353'), FOREIGN_STAMP_ADVISORY);
  assert.equal(FOREIGN_STAMP_ADVISORY, "Saved before the current rules; the owner's next save updates it.");
  assert.equal(foreignStampAdvisory(old, 'owner', 'dm', true, '0.8.353'), FOREIGN_STAMP_REDERIVED);
  assert.equal(foreignStampAdvisory(old, 'owner', 'owner', false, '0.8.353'), null, 'the owner: their load rewrites it');
  assert.equal(foreignStampAdvisory(cur, 'owner', 'dm', false, '0.8.353'), null, 'a current stamp');
  assert.equal(foreignStampAdvisory({ ...old, stampVersion: '0.8.351' }, 'owner', 'dm', false, '0.8.353'), FOREIGN_STAMP_ADVISORY, 'an older version');
  assert.equal(foreignStampAdvisory(null, 'owner', 'dm', false, '0.8.353'), null, 'no stamp at all (the ⟳ re-save marker covers it)');
  assert.equal(foreignStampAdvisory(old, 'owner', null, false, '0.8.353'), null, 'signed out');
  assert.equal(foreignStampAdvisory(old, 'owner', 'dm', false, null), null, 'a build with no version (dev) never calls a stamp outdated');
});

test('initiative and tracker numbers from a stamp', async () => {
  const { initiativeFromStamp, trackerNumbersFromStamp } = await import('../../packages/client/src/utils/stampAdvisory.js');
  assert.equal(initiativeFromStamp({ initiative: 7 }, 5), 7);
  assert.equal(initiativeFromStamp({ abilities: { Dex: 16 } }, 5), 5, 'pre-stamp estimate: Dex +3, half level 2');
  assert.equal(initiativeFromStamp(undefined, 5), null);
  assert.deepEqual(trackerNumbersFromStamp({ maxHp: 40, initiative: 3, surgesPerDay: 7, surgeValue: 10, defenses: { ac: 17, fortitude: 14, reflex: 15, will: 16 } }),
    { maxHp: 40, initiative: 3, surges: 7, surgeValue: 10, ac: 17, fortitude: 14, reflex: 15, will: 16 });
  assert.deepEqual(trackerNumbersFromStamp(null), { maxHp: 0, initiative: 0, surges: 0, surgeValue: 0, ac: null, fortitude: null, reflex: null, will: null });
});

test('the tracker add and the lobby initiative read the re-derived stamp (real derivation of the pre-0.8.349 wizard)', async () => {
  (globalThis as Any).__APP_VERSION__ = '0.8.353';
  try {
    const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
    const { refreshedStampFor } = await import('../../packages/client/src/utils/refreshStamp.js');
    const { displayStampFor, clearDisplayStamps } = await import('../../packages/client/src/utils/viewerStamp.js');
    const { trackerNumbersFromStamp, initiativeFromStamp } = await import('../../packages/client/src/utils/stampAdvisory.js');
    clearDisplayStamps();
    const today: Any = await deriveCharacterSnapshot(structuredClone(PAYLOAD));
    assert.equal(today.status, 'resolved');
    const old: Any = { ...today.stamp, defenses: { ...today.stamp.defenses, reflex: today.stamp.defenses.reflex + 2 }, initiative: (today.stamp.initiative ?? 0) + 4 };
    delete old.stampVersion;
    const doc: Any = { id: 'w1', ownerUid: 'me', payload: structuredClone(PAYLOAD), cachedStats: old, updatedAt: { seconds: 1730000000 } };

    // Tracker (owner): derived, written back, the row takes today's numbers.
    const writes: Array<[string, Any]> = [];
    const fresh: Any = await refreshedStampFor(doc, 'me', { timeoutMs: 20000, write: async (id, s) => { writes.push([id, s]); } });
    assert.ok(fresh);
    const row = trackerNumbersFromStamp(fresh);
    assert.equal(row.reflex, old.defenses.reflex - 2, 'the row carries the -2 Reflex the save did not have');
    assert.equal(row.initiative, today.stamp.initiative);
    assert.equal(writes.length, 1, 'the owner\'s stamp is written back');
    assert.equal(writes[0][1].stampVersion, '0.8.353');
    assert.equal(await refreshedStampFor(doc, 'someone-else', { timeoutMs: 100, write: async () => { throw new Error('never'); } }), null, 'never for a non-owner');

    // Lobby (any reader): in memory, the initiative the save had is replaced.
    const shown: Any = await displayStampFor(doc);
    assert.equal(initiativeFromStamp(old, 5), old.initiative);
    assert.equal(initiativeFromStamp(shown, 5), today.stamp.initiative);
  } finally {
    delete (globalThis as Any).__APP_VERSION__;
  }
});

test('wiring: every reader named in the owed list goes through the re-derived stamp', () => {
  const vtt = src('pages/VttPage.vue');
  // Lobby party initiative (chars.push in loadPartyCharacters).
  assert.match(vtt, /const initMod = initiativeFromStamp\(cs, c\.level\);\s*\/\/[^\n]*\n\s*refreshPartyInitiative\(chars, charId, c\);\s*chars\.push\(\{/);
  assert.match(vtt, /function refreshPartyInitiative\([\s\S]{0,400}displayStampFor\(/);
  // Foreign selection: the note.
  assert.match(vtt, /noteForeignStamp\(charId, savedStamp, char\.ownerUid, !!shown\);/);
  // The table's engine start plays the re-derived maxima.
  const engine = src('composables/useTableEngine.ts');
  assert.match(engine, /const shownStamp = savedChar\s*\?\s*await displayStampFor\(/);
  assert.match(engine, /savedVitals\(\(shownStamp as SavedStamp \| null\) \?\?/);
  // Campaign party panel: the note on every roster row, refreshed when the derivation lands.
  const party = src('composables/usePartyState.ts');
  assert.match(party, /stampNote: foreignStampAdvisory\(cachedStats, meta\.ownerUid \?\? uid, view\.viewerUid, false\)/);
  assert.match(party, /stampNote: foreignStampAdvisory\(saved, [^)]*, view\.viewerUid, true\)/);
  assert.match(src('components/campaign/PartyReadiness.vue'), /data-testid="stamp-note"/);
  // DM party panel passives.
  assert.match(src('components/vtt/PartyPanel.vue'), /displayStampFor\(char[\s\S]{0,200}setPassives\(fresh/);
  // Encounter Tracker own characters.
  const tracker = src('pages/EncounterTrackerPage.vue');
  assert.match(tracker, /refreshedStampFor\(myCharDocs\.get\(row\.id\), auth\.currentUser\?\.uid \?\? null, \{ timeoutMs: 8000 \}\)/);
  // Sheet read-only banner.
  assert.match(src('stores/builder-v3.ts'), /if \(ok && foreign\) foreignStampNote\.value = foreignStampAdvisory\(savedStamp, character\.ownerUid, viewerUid, true\);/);
  assert.match(src('pages/SheetPage.vue'), /data-testid="foreign-stamp-note"/);
});
