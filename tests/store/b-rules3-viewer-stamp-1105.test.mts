/**
 * 0.8.351 (B-RULES3, B-RULES2's leftover — "other viewers keep the old numbers until the owner opens the character"):
 * a reader who is not the owner re-derives an outdated stamp IN MEMORY for display (utils/viewerStamp) and never
 * writes it.
 *
 * Scenario (B-RULES2's): a wizard in chainmail saved before 0.8.349 — the stamp's Reflex has no non-proficiency -2 and
 * no `stampVersion`. A DM's table / the party panel reads the doc: displayStampFor runs the delve's headless derivation
 * (deriveCharacterSnapshot, equipment rows drained) and returns the -2 Reflex and today's version; the doc is not
 * touched. A current stamp is not re-derived; one derivation per character version, shared; a derivation that resolved
 * with an enrichment warning (an equipment read failed) or did not resolve shows the saved stamp.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/b-rules3-viewer-stamp-1105.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert';

type Any = any;
const WIZARD = 'ID_FMP_CLASS_9';
const realWarn = console.warn;
console.warn = (...args: unknown[]) => {
  const line = args.map(String).join(' ');
  if (line.includes('Failed to fetch item sets') || line.includes('[stamp]')) return;
  realWarn(...args);
};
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
  version: 3, level: 5, classInternalId: WIZARD,
  baseAbilities: { Str: 10, Con: 14, Dex: 14, Int: 18, Wis: 12, Cha: 10 },
  resolvedChoices: {}, trainedSkills: [], selectedFeats: [], selectedPowers: {}, selectedEquipment: [CHAIN],
};

test("a reader's view of an outdated stamp: re-derived in memory with today's numbers, the doc untouched", async () => {
  (globalThis as Any).__APP_VERSION__ = '0.8.351';
  try {
    const { displayStampFor, clearDisplayStamps } = await import('../../packages/client/src/utils/viewerStamp.js');
    const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
    const { stampIsOutdated } = await import('../../packages/client/src/utils/stampVersion.js');
    clearDisplayStamps();
    const today: Any = await deriveCharacterSnapshot(structuredClone(PAYLOAD));
    assert.equal(today.status, 'resolved');
    assert.equal(today.stamp.stampVersion, '0.8.351');
    // The doc as another player's client reads it: the pre-0.8.349 stamp (Reflex without the -2, no version).
    const old: Any = { ...today.stamp, defenses: { ...today.stamp.defenses, reflex: today.stamp.defenses.reflex + 2 } };
    delete old.stampVersion;
    const doc: Any = { id: 'char-1', ownerUid: 'the-owner', payload: structuredClone(PAYLOAD), cachedStats: old, updatedAt: { seconds: 1730000000 } };
    const before = JSON.stringify(doc);
    assert.equal(stampIsOutdated(doc.cachedStats), true);

    const shown: Any = await displayStampFor(doc);
    assert.ok(shown, 're-derived');
    assert.equal(shown.defenses.reflex, old.defenses.reflex - 2, 'the viewer sees the -2 Reflex the owner has not saved yet');
    assert.equal(shown.stampVersion, '0.8.351');
    assert.equal(JSON.stringify(doc), before, 'the doc (and its saved stamp) is not touched — nothing is written');

    // A current stamp is shown as saved (no derivation).
    let calls = 0;
    const derive = async () => { calls++; return { status: 'resolved', stamp: today.stamp }; };
    assert.equal(await displayStampFor({ ...doc, id: 'char-2', cachedStats: today.stamp }, { derive }), null);
    assert.equal(calls, 0);
  } finally {
    delete (globalThis as Any).__APP_VERSION__;
  }
});

test('one derivation per character version, shared by every reader; a warning or an unresolved derivation keeps the saved stamp', async () => {
  const { displayStampFor, clearDisplayStamps } = await import('../../packages/client/src/utils/viewerStamp.js');
  clearDisplayStamps();
  const old = { defenses: { ac: 17, fortitude: 14, reflex: 16, will: 15 } };
  const doc = (id: string, at = 1) => ({ id, payload: { version: 3 }, cachedStats: old, updatedAt: at });
  let calls = 0;
  let inFlight = 0;
  let maxInFlight = 0;
  const fresh = { defenses: { ac: 17, fortitude: 14, reflex: 14, will: 15 }, stampVersion: '0.8.351' };
  const derive = async () => {
    calls++; inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise(r => setTimeout(r, 30));
    inFlight--;
    return { status: 'resolved', stamp: fresh };
  };
  const opts = { derive, current: '0.8.351' };
  const [a, b] = await Promise.all([displayStampFor(doc('x'), opts), displayStampFor(doc('x'), opts)]);
  assert.deepEqual(a, fresh);
  assert.equal(b, a);
  assert.equal(calls, 1, 'two readers, one derivation');
  // A newer save of the same character is a new version: derived again.
  await displayStampFor(doc('x', 2), opts);
  assert.equal(calls, 2);
  // Six characters at once: never more than two builders running.
  await Promise.all(['a', 'b', 'c', 'd', 'e', 'f'].map(id => displayStampFor(doc(id), opts)));
  assert.ok(maxInFlight <= 2, `at most two at a time (saw ${maxInFlight})`);

  const warned = await displayStampFor(doc('w'), { current: '0.8.351', derive: async () => ({ status: 'resolved', stamp: fresh, warnings: [{ stage: 'equipment', message: 'x' }] }) });
  assert.equal(warned, null, 'an equipment read failed: the saved stamp stays');
  const unresolved = await displayStampFor(doc('u'), { current: '0.8.351', derive: async () => ({ status: 'unresolved' }) });
  assert.equal(unresolved, null);
  const slow = await displayStampFor(doc('s'), { current: '0.8.351', timeoutMs: 10, derive: async () => { await new Promise(r => setTimeout(r, 200)); return { status: 'resolved', stamp: fresh }; } });
  assert.equal(slow, null, 'past the bound: the saved stamp for now');
  assert.deepEqual(await displayStampFor(doc('s'), { current: '0.8.351' }), fresh, '…and the next read gets the derivation that kept going');
});
