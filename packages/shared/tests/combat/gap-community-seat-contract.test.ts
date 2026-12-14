/**
 * pass69 gap hunt — what the community's saves do to the SEAT: which
 * features Hero Setup thinks it must find text for, and which power picks
 * reach the delve.
 *
 * Both fixtures are minimised reductions of real exported rows (hashed ids
 * only). Neither test touches a database, a live compendium or an emulator.
 *
 *   npx tsx --test packages/shared/tests/combat/gap-community-seat-contract.test.ts
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { buildHeroSetup, grantedFeatures, type HeroStamp } from '../../../client/src/proving/heroSetup.js';
import { normalizeBuild } from '../../../client/src/utils/normalizeBuild.js';
import type { EntryWithRules } from '../../src/interpreter/index.js';

const fixtures = JSON.parse(readFileSync(new URL('./fixtures/gap-community-sources.json', import.meta.url), 'utf8'));

const seat = { id: 'hero', characterId: 'pass69', ownerUid: 'pass69', controller: 'host' as const, pos: { x: 2, y: 2, elev: 0 } };

describe('pass69 — granted features and the compendium-text warning', () => {
  const fixture = fixtures.countsAsFeatureMarker;
  const bundle = fixture.bundle as EntryWithRules[];
  const roots = fixture.roots as Array<{ id: string; type: string }>;

  it('the real class feature is reported as a granted feature', () => {
    const granted = grantedFeatures(bundle, roots, 1);
    assert.ok(
      granted.some(g => g.id === 'ID_FMP_CLASS_FEATURE_322'),
      'Sneak Attack itself must be a granted feature of the seat',
    );
  });

  // GAP-3 (attempted fix): `ID_INTERNAL_COUNTSASFEATURE_*` carries elementType
  // 'CountsAsFeature'. grantedFeatures admitted anything matching
  // /feature|trait/i, so the marker was reported as a feature of its own;
  // loadHeroSources then found no compendium row for it (entry-details has no
  // such id) and warned "Sneak Attack: no compendium text found — its rules are
  // not in this Start" while the real Sneak Attack compiled `automated` in the
  // same seat.
  it('a counts-as marker is not reported as a feature needing compendium text', () => {
    const granted = grantedFeatures(bundle, roots, 1);
    const markers = granted.filter(g => g.id.startsWith('ID_INTERNAL_COUNTSASFEATURE_'));
    assert.deepEqual(
      markers.map(m => m.id), [],
      'the marker reaches the compendium-text lookup and produces a warning that tells the player a core class feature '
      + 'is missing from the delve, while the same seat compiles it — observed on 13 of 60 probed community saves for '
      + 'Sneak Attack, Combat Challenge, Healing Word, Hunter\'s Quarry, Beast Mastery, Companion Spirit, Child of the Night '
      + 'and Eladrin Education (packages/client/src/proving/heroSetup.ts, grantedFeatures / loadHeroSources)',
    );
  });

  it('the real feature keeps its own identity and owner beside the dropped marker', () => {
    const granted = grantedFeatures(bundle, roots, 1);
    const sneak = granted.find(g => g.id === 'ID_FMP_CLASS_FEATURE_322');
    assert.ok(sneak, 'Sneak Attack is still a granted feature');
    assert.equal(sneak.owner, 'Rogue', 'and still names the class that granted it');
    assert.equal(granted.filter(g => g.id.startsWith('ID_INTERNAL_')).length, 0,
      `no internal marker reaches the compendium-text lookup; saw ${JSON.stringify(granted.map(g => g.id))}`);
  });

  it('a marker that grants something real is still walked through', () => {
    // The marker itself is never a feature, but a chain that passes THROUGH one
    // must not be cut: the feature on its far side is a real card.
    const chained = [
      ...bundle.map(e => e.internalId !== 'ID_FMP_CLASS_FEATURE_322' ? e : {
        ...e, rules: [...(e.rules ?? []), { tag: 'grant', attrs: { name: 'ID_INTERNAL_COUNTSASFEATURE_CHAIN', type: 'CountsAsFeature' } }],
      }),
      { internalId: 'ID_INTERNAL_COUNTSASFEATURE_CHAIN', name: 'Marker', elementType: 'CountsAsFeature',
        rules: [{ tag: 'grant', attrs: { name: 'ID_FMP_CLASS_FEATURE_999', type: 'Grants' } }] },
      { internalId: 'ID_FMP_CLASS_FEATURE_999', name: 'Far Side', elementType: 'Class Feature', rules: [] },
    ] as unknown as EntryWithRules[];
    const granted = grantedFeatures(chained, roots, 1);
    assert.ok(granted.some(g => g.id === 'ID_FMP_CLASS_FEATURE_999'), 'the feature past the marker is still found');
    assert.equal(granted.some(g => g.id === 'ID_INTERNAL_COUNTSASFEATURE_CHAIN'), false, 'the marker itself is not');
  });
});

describe('pass69 — power picks outside an earned slot', () => {
  const fixture = fixtures.orphanSlotPower;
  const details = new Map<string, { fields: Record<string, string> }>(Object.entries(fixture.details));

  function seated() {
    return buildHeroSetup(
      { name: 'pass69', level: fixture.level, className: fixture.className, payload: fixture.payload },
      fixture.stamp as HeroStamp, details, seat, { features: [], items: [] },
    );
  }

  it('the powers the build did earn are seated', () => {
    const names = seated().setup.powers.map(p => p.name);
    assert.ok(names.includes('Acid Orb'), 'the level-1 at-will must be on the seat');
  });

  // GAP-4 (addressed): a level-1 build earns At-Will x2, Encounter x1, Daily x1
  // and NO utility slot, yet a pick parked at `Utility:0` survived restore and
  // serialization and was seated as a usable delve power. 60 of 940 exported
  // saves carry at least one pick outside an earned slot, and the builder showed
  // no advisory for it (buildAdvisories only spoke for hybrid at-wills).
  // builder-v3 serializePayload now writes the schedule the build earns
  // (`earnedPowerSlots`) and normalizeBuild — the payload reader every non-builder
  // consumer goes through, the delve seat included — leaves the extras out. The
  // pick itself is NOT removed from the payload.
  it('a pick in a slot the build has not earned is not seated', () => {
    const names = seated().setup.powers.map(p => p.name);
    assert.equal(
      names.includes('Sorcerous Sirocco'), false,
      'a level-1 Sorcerer has no Utility slot, but the saved Utility:0 pick reaches the delve as a usable power — '
      + 'nothing between the builder and the seat compares picks to earned slots '
      + '(packages/client/src/stores/builder-v3.ts restoreFromPayload/serializePayload is where the comparison belongs)',
    );
  });

  it('the unearned pick is kept in the payload — it is excluded, not discarded', () => {
    assert.equal(
      (fixture.payload.selectedPowers as Record<string, unknown>)['Utility:0'] !== undefined, true,
      'the saved pick survives; only the seat leaves it out',
    );
  });

  // A10: 30 of 940 saves carry more feats than feat slots (Bard 7 with 5 in 4,
  // Rogue 24 with 17 in 16, Swordmage 30 with 20 in 19), and none of them sets
  // featPrereqOverride — they are over-limit builds the builder restored without
  // complaint, not deliberate overrides. The same schedule field answers for
  // feats: normalizeBuild, which loadHeroSources falls back to and every other
  // payload consumer reads, stops at the earned count.
  it('feats beyond the feat-slot count are not read off the build', () => {
    const overLimit = {
      ...fixture.payload,
      earnedFeatSlots: 2,
      selectedFeats: [
        { id: 'f0', internalId: 'ID_FMP_FEAT_1', name: 'Toughness' },
        { id: 'f1', internalId: 'ID_FMP_FEAT_2', name: 'Improved Initiative' },
        { id: 'f2', internalId: 'ID_FMP_FEAT_3', name: 'Weapon Focus' },
      ],
    };
    const read = normalizeBuild(overLimit);
    assert.deepEqual(
      read?.feats.map(f => f.name), ['Toughness', 'Improved Initiative'],
      'a build with two feat slots reads two feats; the third is over the limit',
    );
    assert.equal(
      (overLimit.selectedFeats as Array<{ name: string }>).length, 3,
      'and the third is still on the character — excluded, never discarded',
    );

    // No schedule (every save made before the field): nothing is excluded.
    const legacy = { ...overLimit };
    delete (legacy as Record<string, unknown>).earnedFeatSlots;
    assert.equal(normalizeBuild(legacy)?.feats.length, 3,
      'an older save with no recorded schedule keeps the behaviour it always had');
  });

  it('an unrecognised slot-key shape is never judged illegal', () => {
    // The 13 legacy `power:N` keys in the corpus carry no usage word, so there
    // is no schedule to compare them against and nothing is dropped on a guess.
    const legacyKeys = {
      ...fixture.payload,
      selectedPowers: { 'power:0': { id: 'lp0', internalId: 'ID_FMP_POWER_LP0', name: 'Legacy Pick' } },
    };
    assert.deepEqual(normalizeBuild(legacyKeys)?.powers.map(p => p.name), ['Legacy Pick']);
  });
});
