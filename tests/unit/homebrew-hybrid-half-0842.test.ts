/**
 * 0.8.342 (a user's Forgotten Heroes: Scythe and Shroud .part): a CBLoader "Hybrid Class" element imports as a homebrew
 * class, and it is only ever picked as one half of the Hybrid class — never on its own from the class list. The importer
 * marks it, and packs imported before the mark are known by the name and id every hybrid half carries.
 * (The picker, skills and powers were checked in the browser with the real file; see the release notes.)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser as XmlDOMParser } from '@xmldom/xmldom';
import { parsePartFileXml, rawToHomebrewEntry } from '../../packages/client/src/utils/partFile.js';
import { isHomebrewHybridHalf } from '../../packages/client/src/composables/useBuilderHomebrew.js';

(globalThis as unknown as Record<string, unknown>).DOMParser = XmlDOMParser;

const PART = `<?xml version="1.0" encoding="UTF-8"?>
<D20Rules game-system="D&amp;D4E">
<RulesElement name="Deathwarden" type="Class" internal-id="ID_TIV_CLASS_FH-SS_100_1" source="Test"><rules><select type="Build" number="1" Category="$$CLASS" optional="true"/></rules></RulesElement>
<RulesElement name="Hybrid Deathwarden" type="Hybrid Class" internal-id="ID_TIV_HYBRID_CLASS_FH-SS_100_1-1" source="Test"><rules><select type="Class Feature" number="1" Category="ID_TIV_HYBRID_CLASS_100_1-1 Defense"/></rules></RulesElement>
</D20Rules>`;

test('the importer marks a Hybrid Class element as a hybrid half, and only that one', () => {
  const [cls, half] = parsePartFileXml(PART).elements.map(rawToHomebrewEntry);
  assert.equal(cls.category, 'class');
  assert.equal(cls.fields['Element Type'], undefined);
  assert.equal(half.category, 'class');
  assert.equal(half.fields['Element Type'], 'Hybrid Class');
});

test('a hybrid half is recognised by its mark, or for older imports by its name and hybrid id', () => {
  const item = (o: Record<string, unknown>) => ({ internalId: 'homebrew:p:e', name: 'Hybrid Deathwarden', ...o });
  assert.equal(isHomebrewHybridHalf(item({ fields: { 'Element Type': 'Hybrid Class' } })), true);
  assert.equal(isHomebrewHybridHalf(item({ sourceInternalId: 'ID_TIV_HYBRID_CLASS_FH-SS_100_1-1' })), true, 'imported before the mark');
  assert.equal(isHomebrewHybridHalf(item({ name: 'Deathwarden', sourceInternalId: 'ID_TIV_CLASS_FH-SS_100_1' })), false);
  assert.equal(isHomebrewHybridHalf(item({})), false, 'a hand-made class merely named "Hybrid …" stays a class');
  assert.equal(isHomebrewHybridHalf({ internalId: 'ID_FMP_HYBRID_CLASS_353', name: 'Hybrid Fighter' }), false, 'official halves are the server\'s');
});
