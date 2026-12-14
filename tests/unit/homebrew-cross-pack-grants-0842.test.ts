/**
 * 0.8.342 (a user's Forgotten Heroes: Scythe and Shroud .part): the Necromancer's grants element names two class features
 * (ID_EOF_CLASS_FEATURE_11006_001/_002) that a separate fan .part file defines. Each import is its own pack, and a
 * part-imported bundle attached only its own pack's siblings, so the grants found nothing. The bridge now registers
 * every loaded pack's part-imported entries by original id, and a bundle's grants attach them from the other pack.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  registerPartSources,
  beginPartSourcesLoad,
  attachCrossPackGrants,
  resolveHomebrewBundle,
  seedHomebrewCache,
  __clearHomebrewCache,
} from '../../packages/client/src/utils/homebrewResolve.ts';

type Rule = { tag: string; attrs: Record<string, string> };
const grant = (name: string, type = 'Class Feature'): Rule => ({ tag: 'grant', attrs: { name, type } });

function partEntry(packId: string, id: string, sourceInternalId: string, name: string, rules: Rule[], category = 'classFeature') {
  return {
    id, packId, name, category, sourceInternalId, rules,
    level: null, tier: null, keywords: [], actionType: null, powerUsage: null, powerType: null, attackType: null,
    className: null, displayText: null, magicItemType: null, rarity: null, itemSlot: null, goldCost: null,
    shortDescription: null, printPrereqs: null, flavor: null, fields: { 'Element Type': 'Class Feature' },
    description: '', rulesText: null,
  } as never;
}

// The EOF pack: two class features, the first granting a power the same pack defines.
const eofPack = [
  partEntry('eof', 'f1', 'ID_EOF_CLASS_FEATURE_11006_001', 'Grave Lore', [grant('ID_EOF_POWER_7', 'Power')]),
  partEntry('eof', 'f2', 'ID_EOF_CLASS_FEATURE_11006_002', 'Bone Ward', []),
  partEntry('eof', 'p7', 'ID_EOF_POWER_7', 'Call the Dead', [], 'power'),
  partEntry('eof', 'ov', 'ID_FMP_CLASS_FEATURE_1', 'Overlay', [], 'overlay'),
];

function necromancerBundle() {
  return [
    { internalId: 'homebrew:ss:nec', name: 'Necromancer', elementType: 'Class', specifics: {},
      rules: [{ tag: 'grant', attrs: { name: 'ID_TIV_CLASS_FH-SS_100_2', type: 'Alias' } }, grant('ID_INTERNAL_GRANTS_NECROMANCER', 'Grants')] },
    { internalId: 'ID_INTERNAL_GRANTS_NECROMANCER', name: 'Necromancer', elementType: 'Grants', specifics: {},
      rules: [grant('ID_EOF_CLASS_FEATURE_11006_001'), grant('ID_EOF_CLASS_FEATURE_11006_002'), grant('ID_FMP_CLASS_FEATURE_9')] },
  ] as never[];
}

beforeEach(() => __clearHomebrewCache());

test('a grant naming another pack\'s element attaches it under its original id, with what it grants in turn', () => {
  registerPartSources('eof', 'Forgotten Heroes EOF', eofPack);
  const bundle = necromancerBundle() as Array<{ internalId: string; name: string }>;
  attachCrossPackGrants(bundle as never, 'ss');
  const ids = bundle.map(e => e.internalId);
  assert.ok(ids.includes('ID_EOF_CLASS_FEATURE_11006_001'));
  assert.ok(ids.includes('ID_EOF_CLASS_FEATURE_11006_002'));
  assert.ok(ids.includes('ID_EOF_POWER_7'), 'the feature\'s own grant came along');
  assert.equal(bundle.find(e => e.internalId === 'ID_EOF_CLASS_FEATURE_11006_001')?.name, 'Grave Lore');
  assert.ok(!ids.includes('ID_FMP_CLASS_FEATURE_9'), 'official ids are the compendium\'s to supply');
  assert.ok(!ids.includes('ID_FMP_CLASS_FEATURE_1'), 'overlays never attach as entries');
  // Calling again adds nothing twice.
  const n = bundle.length;
  attachCrossPackGrants(bundle as never, 'ss');
  assert.equal(bundle.length, n);
});

test('the bundle\'s own pack wins: an id the bundle already holds is left alone', () => {
  registerPartSources('eof', 'EOF', eofPack);
  const bundle = necromancerBundle() as Array<{ internalId: string; name: string }>;
  bundle.push({ internalId: 'ID_EOF_CLASS_FEATURE_11006_002', name: 'Own Copy', elementType: 'Class Feature', specifics: {}, rules: [] } as never);
  attachCrossPackGrants(bundle as never, 'ss');
  assert.equal(bundle.filter(e => e.internalId === 'ID_EOF_CLASS_FEATURE_11006_002').length, 1);
  assert.equal(bundle.find(e => e.internalId === 'ID_EOF_CLASS_FEATURE_11006_002')?.name, 'Own Copy');
});

test('a pack never supplies its own bundle twice, and nothing attaches with no other pack loaded', () => {
  registerPartSources('ss', 'Scythe and Shroud', eofPack);
  const bundle = necromancerBundle();
  attachCrossPackGrants(bundle as never, 'ss');
  assert.equal(bundle.length, 2);
});

// A cached bundle whose root itself names the fan features (seeding keys each entry by its own root id).
function seededRoot() {
  return [{ internalId: 'homebrew:ss:nec', name: 'Necromancer', elementType: 'Class', specifics: {},
    rules: [grant('ID_EOF_CLASS_FEATURE_11006_001'), grant('ID_EOF_CLASS_FEATURE_11006_002')] }] as never[];
}

test('a cached bundle picks up a pack imported after it was built; dropping the pack stops new attachments', async () => {
  seedHomebrewCache(seededRoot());
  const before = await resolveHomebrewBundle('homebrew:ss:nec');
  assert.equal(before.length, 1);
  registerPartSources('eof', 'EOF', eofPack);
  const after = await resolveHomebrewBundle('homebrew:ss:nec');
  assert.ok(after.some(e => e.internalId === 'ID_EOF_CLASS_FEATURE_11006_001'));

  __clearHomebrewCache();
  seedHomebrewCache(seededRoot());
  registerPartSources('eof', 'EOF', eofPack);
  beginPartSourcesLoad(['ss'])(); // the user no longer has the EOF pack loaded
  const pruned = await resolveHomebrewBundle('homebrew:ss:nec');
  assert.equal(pruned.length, 1);
});

test('a resolve waits for a pack load in progress when its bundle names a fan-content id', async () => {
  seedHomebrewCache(seededRoot());
  const done = beginPartSourcesLoad(['ss', 'eof']);
  const pending = resolveHomebrewBundle('homebrew:ss:nec');
  registerPartSources('eof', 'EOF', eofPack);
  done();
  const bundle = await pending;
  assert.ok(bundle.some(e => e.internalId === 'ID_EOF_CLASS_FEATURE_11006_002'));
});
