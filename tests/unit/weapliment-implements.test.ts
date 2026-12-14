/**
 * Weapliments — items whose own text says they count as an implement
 * (GAP-3, tracker JHhqTb2p83JS511SnInX: "I have a Bard character … the
 * implement powers on the sheet do not use it for to-hit or damage").
 *
 * The corpus already marks most of them: 170 rows carry `_ImplementEquiv`,
 * 154 a `_ImplementForPower` modify node, 51 a `_ImplementForClass` one — and
 * 226 item rows state it in free-text `Property`, 52 of which carry no marker
 * at all. Two things then lost the declaration on the way to the sheet:
 *
 *   1. `selectHeldImplement` matched an item only against the character's
 *      implement PROFICIENCIES, so neither `_ImplementEquiv` nor a
 *      class-scoped weapliment marker could ever make an item the implement.
 *   2. A weapliment composed on a base weapon through the enchant flow
 *      ("Longsword" + "Harsh Songblade +2") persists only the enchantment's
 *      `rawRules`, so its `_ImplementEquiv` specific never left the server.
 *
 * The equipment-details service now normalises the Property sentence into the
 * corpus's own marker shape, which rides `rawRules` — the one field both the
 * base item and the attached enchantment keep.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  parseWeaplimentProperty, weaplimentRules, hasAuthoredImplementMarker, isNegatedImplementSentence,
} from '../../packages/server/src/services/weapliment.ts';
import { selectHeldImplement } from '../../packages/client/src/composables/usePowerUsage.ts';

/** The class rows the sentences below can name, as the compendium spells them. */
const CLASSES = new Map([
  ['Bard', 'ID_FMP_CLASS_104'],
  ['Shaman', 'ID_FMP_CLASS_147'],
  ['Avenger', 'ID_FMP_CLASS_22'],
  ['Paladin', 'ID_FMP_CLASS_9'],
  ['Wizard', 'ID_FMP_CLASS_12'],
  ['Fighter', 'ID_FMP_CLASS_3'],
]);

describe('the Property sentence shapes the corpus actually prints', () => {
  it('"Bards can use this blade as an implement for bard powers" scopes to the Bard', () => {
    const d = parseWeaplimentProperty(
      'Bards can use this blade as an implement for bard powers and bard paragon path powers.', CLASSES);
    assert.ok(d);
    assert.deepEqual(d.implementFor, ['Bard']);
    assert.equal(d.implementEquiv, null, '"blade" is not an implement type');
  });

  it('a two-class sentence scopes to both', () => {
    const d = parseWeaplimentProperty(
      'Paladins and avengers can use this weapon as an implement for paladin or avenger powers.', CLASSES);
    assert.deepEqual(d?.implementFor.sort(), ['Avenger', 'Paladin']);
  });

  it('"You can use this holy symbol as an implement for any arcane power" yields a TYPE, not a class', () => {
    const d = parseWeaplimentProperty('You can use this holy symbol as an implement for any arcane power.', CLASSES);
    assert.ok(d);
    assert.deepEqual(d.implementFor, [], 'an unscoped sentence grants no class entitlement');
    assert.equal(d.implementEquiv, 'Holy Symbol', 'the implement proficiency still gates it');
  });

  it('"Classes that use totems can use this spear as an implement" yields the totem type', () => {
    const d = parseWeaplimentProperty(
      "Classes that use totems can use this spear as an implement for their powers.", CLASSES);
    assert.equal(d?.implementEquiv, 'Totem');
    assert.deepEqual(d?.implementFor, []);
  });

  it('prose that merely mentions an implement declares nothing', () => {
    assert.equal(parseWeaplimentProperty('You gain an item bonus to Nature checks equal to the spear’s enhancement bonus.', CLASSES), null);
    assert.equal(parseWeaplimentProperty(null, CLASSES), null);
    assert.equal(parseWeaplimentProperty('', CLASSES), null);
  });

  it('a DENIAL is never read as a grant', () => {
    // The review's case: the scope regex on its own would have matched "bard
    // powers" and written a Bard entitlement out of a sentence that refuses one.
    assert.equal(parseWeaplimentProperty(
      'This weapon cannot be used as an implement for bard powers unless retrained.', CLASSES), null);
    assert.equal(parseWeaplimentProperty(
      'Bards can not use this blade as an implement for bard powers.', CLASSES), null);
    assert.equal(parseWeaplimentProperty(
      'Your unarmed strike no longer can be enchanted, nor does it function as an implement.', CLASSES), null);
    assert.equal(parseWeaplimentProperty(
      'Wizards can use this fan as an implement for wizard powers unless they are polymorphed.', CLASSES), null,
      'a trailing condition makes the grant conditional, and the parser fails closed');
  });

  it('the guard reads the clause, not the whole paragraph', () => {
    // A negation that has nothing to do with the implement mention must not
    // cost the row its declaration.
    const d = parseWeaplimentProperty(
      'Bards can use this blade as an implement for bard powers. You do not gain your weapon '
      + 'proficiency bonus to an attack roll when using the blade that way.', CLASSES);
    assert.deepEqual(d?.implementFor, ['Bard']);
    assert.equal(isNegatedImplementSentence('Bards can use this blade as an implement for bard powers.'), false);
    assert.equal(isNegatedImplementSentence('You do not gain your weapon proficiency to an attack roll when using a disrupting weapon as an implement.'), true);
    assert.equal(isNegatedImplementSentence('A sentence with no implement mention at all cannot be negated.'), false);
  });

  it('a class named outside the implement sentence is not scooped up', () => {
    const d = parseWeaplimentProperty(
      'A fighter who finds this blade usually sells it. Bards can use this blade as an implement for bard powers.', CLASSES);
    assert.deepEqual(d?.implementFor, ['Bard']);
  });
});

describe('the sentence is read wherever curation printed it', () => {
  it('a row that states it only in its DESCRIPTION declares the same thing', () => {
    const d = parseWeaplimentProperty({
      Property: 'You gain a +1 item bonus to Diplomacy checks.',
      Description: 'Shamans can use this blade as an implement for shaman powers.',
    }, CLASSES);
    assert.deepEqual(d?.implementFor, ['Shaman']);
    assert.deepEqual(d?.sources, ['Description'], 'the field it was read from is recorded');
    assert.equal(weaplimentRules([], d, CLASSES)[0].attrs?.derivedFrom, 'Description');
  });

  it('a row stating it in BOTH keeps the union and names both fields', () => {
    const d = parseWeaplimentProperty({
      Property: 'Bards can use this blade as an implement for bard powers.',
      Description: 'Avengers can use this blade as an implement for avenger powers.',
    }, CLASSES);
    assert.deepEqual([...(d?.implementFor ?? [])].sort(), ['Avenger', 'Bard']);
    assert.deepEqual(d?.sources, ['Property', 'Description']);
    const rules = weaplimentRules([], d, CLASSES);
    assert.equal(rules.length, 1, 'one node, not one per field');
    assert.equal(rules[0].attrs?.derivedFrom, 'Property+Description');
    assert.equal(rules[0].attrs?.value,
      'ID_FMP_CLASS_104,PP ID_FMP_CLASS_104(Bard),ID_FMP_CLASS_22,PP ID_FMP_CLASS_22(Avenger)');
  });

  it('the same negation guard applies to the description', () => {
    assert.equal(parseWeaplimentProperty({
      Property: null,
      Description: 'Bards can not use this blade as an implement for bard powers.',
    }, CLASSES), null);
    assert.equal(parseWeaplimentProperty({
      Property: null,
      Description: 'Wizards can use this fan as an implement for wizard powers unless they are polymorphed.',
    }, CLASSES), null, 'a trailing condition fails closed in description too');
  });

  it('artifact prose that merely mentions an implement still declares nothing', () => {
    // The six item rows whose description mentions an implement are all
    // artifact goal/roleplaying text — the parser must keep refusing them.
    assert.equal(parseWeaplimentProperty({
      Property: 'You gain a +5 item bonus to Athletics and Endurance checks.',
      Description: 'Goals of the Dreamheart\r\t• Suborn wielders to take up the star pact to serve the Eldest.'
        + ' If it is displeased it might shatter before the character tries to use it as a weapon or implement.',
    }, CLASSES), null);
  });

  it('a bare string is still read as the Property field', () => {
    const d = parseWeaplimentProperty('Bards can use this blade as an implement for bard powers.', CLASSES);
    assert.deepEqual(d?.sources, ['Property']);
  });
});

describe('the derived rule node uses the corpus’s own marker shape', () => {
  it('writes id + paragon-path + display-name, like the 154 authored rows', () => {
    const d = parseWeaplimentProperty('Bards can use this blade as an implement for bard powers.', CLASSES);
    const rules = weaplimentRules([], d, CLASSES);
    assert.equal(rules.length, 1);
    assert.equal(rules[0].tag, 'modify');
    assert.equal(rules[0].attrs?.Field, '_ImplementForPower');
    assert.equal(rules[0].attrs?.name, 'this');
    assert.equal(rules[0].attrs?.value, 'ID_FMP_CLASS_104,PP ID_FMP_CLASS_104(Bard)');
    assert.equal(rules[0].attrs?.derivedFrom, 'Property', 'derived nodes stay distinguishable from authored ones');
  });

  it('never duplicates a marker the row already authored', () => {
    const authored = [{ tag: 'modify', attrs: { name: 'this', Field: '_ImplementForPower', value: 'ID_FMP_CLASS_147(Shaman)' } }];
    assert.equal(hasAuthoredImplementMarker(authored), true);
    const d = parseWeaplimentProperty('Shamans can use this weapon as an implement for shaman powers.', CLASSES);
    assert.deepEqual(weaplimentRules(authored, d, CLASSES), authored);
  });

  it('a class with hybrid halves names them beside the base class id', () => {
    // A hybrid character's payload stores only the HALF's id, so a marker
    // naming the base class alone is invisible to an id-based scope check.
    const HYBRIDS = new Map([['ID_FMP_CLASS_104', ['ID_FMP_HYBRID_CLASS_441']]]);
    const d = parseWeaplimentProperty('Bards can use this blade as an implement for bard powers.', CLASSES);
    const rules = weaplimentRules([], d, CLASSES, HYBRIDS);
    assert.equal(rules[0].attrs?.value, 'ID_FMP_CLASS_104,ID_FMP_HYBRID_CLASS_441,PP ID_FMP_CLASS_104(Bard)');
    // With no hybrid index the value is exactly what it was before.
    assert.equal(weaplimentRules([], d, CLASSES)[0].attrs?.value, 'ID_FMP_CLASS_104,PP ID_FMP_CLASS_104(Bard)');
  });

  it('adds nothing when the sentence names no class', () => {
    const d = parseWeaplimentProperty('You can use this holy symbol as an implement for any arcane power.', CLASSES);
    assert.deepEqual(weaplimentRules([], d, CLASSES), []);
    assert.deepEqual(weaplimentRules([], null, CLASSES), []);
  });
});

// ── the sheet's implement resolver ────────────────────────────────────────

const SONGBLADE_MARKER = {
  tag: 'modify',
  attrs: { name: 'this', Field: '_ImplementForPower', value: 'ID_FMP_CLASS_104,PP ID_FMP_CLASS_104(Bard)', derivedFrom: 'Property' },
};

/** A bard holding a Longsword with a Harsh Songblade +2 enchantment on it. */
const bardBuild = (over: Record<string, unknown> = {}) => ({
  version: 3, level: 10, classInternalId: 'ID_FMP_CLASS_104', resolvedChoices: {},
  selectedEquipment: [{
    id: 'eq-1', internalId: 'ID_FMP_WEAPON_19', name: 'Longsword', equippedSlot: 'mainHand',
    weaponGroup: 'Heavy Blade', rawRules: [],
    enchantment: { id: 'en-1', internalId: 'ID_FMP_MAGIC_ITEM_4769', name: 'Harsh Songblade +2', enhancement: 2, rawRules: [SONGBLADE_MARKER] },
  }],
  ...over,
});

/** The DERIVED marker's value: base class, its hybrid rows, then the
 *  paragon-path segment — what the equipment-details service writes. */
const HYBRID_MARKER = {
  tag: 'modify',
  attrs: {
    name: 'this', Field: '_ImplementForPower',
    value: 'ID_FMP_CLASS_104,ID_FMP_HYBRID_CLASS_441,PP ID_FMP_CLASS_104(Bard)',
    derivedFrom: 'Property',
  },
};

/** A Bard|Warlord hybrid: `classInternalId` is the generic hybrid row and
 *  the two halves live only in `Hybrid Class:` choices. */
const hybridBuild = (halves: [string, string], marker: Record<string, unknown> = HYBRID_MARKER) => ({
  version: 3, level: 10, classInternalId: 'ID_INTERNAL_CLASS_HYBRID',
  resolvedChoices: {
    'Hybrid Class:ID_INTERNAL_CLASS_HYBRID:0': halves[0],
    'Hybrid Class:ID_INTERNAL_CLASS_HYBRID:1': halves[1],
  },
  selectedEquipment: [{
    id: 'eq-1', internalId: 'ID_FMP_WEAPON_19', name: 'Longsword', equippedSlot: 'mainHand',
    weaponGroup: 'Heavy Blade', rawRules: [],
    enchantment: { id: 'en-1', internalId: 'ID_FMP_MAGIC_ITEM_4769', name: 'Harsh Songblade +2', enhancement: 2, rawRules: [marker] },
  }],
});

describe('the sheet binds a weapliment as the implement', () => {
  it('a bard’s songblade is the implement even though the bard has no blade proficiency', () => {
    const held = selectHeldImplement(bardBuild(), ['Implement Proficiency (Wand)', 'Weapon Proficiency (Longsword)']);
    assert.equal(held?.name, 'Longsword');
    assert.equal(held?.enchantment?.enhancement, 2);
  });

  it('a fighter holding the same blade gains nothing — the declaration is class-scoped', () => {
    const held = selectHeldImplement(bardBuild({ classInternalId: 'ID_FMP_CLASS_3' }), ['Implement Proficiency (Wand)']);
    assert.equal(held, null);
  });

  it('a plain longsword does not become an implement', () => {
    const plain = {
      version: 3, level: 10, classInternalId: 'ID_FMP_CLASS_104', resolvedChoices: {},
      selectedEquipment: [{ id: 'eq-1', internalId: 'ID_FMP_WEAPON_19', name: 'Longsword', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade', rawRules: [] }],
    };
    assert.equal(selectHeldImplement(plain, ['Implement Proficiency (Wand)']), null);
  });

  it('_ImplementEquiv typing is matched against the character’s implement proficiency', () => {
    const songbow = {
      version: 3, level: 10, classInternalId: 'ID_FMP_CLASS_104', resolvedChoices: {},
      selectedEquipment: [{
        id: 'eq-1', internalId: 'ID_FMP_MAGIC_ITEM_9000', name: 'Shrieking Songbow +2', equippedSlot: 'mainHand',
        weaponGroup: 'Bow', implementEquiv: 'Instrument', enhancement: 2, rawRules: [],
      }],
    };
    assert.equal(selectHeldImplement(songbow, ['Implement Proficiency (Instrument)'])?.name, 'Shrieking Songbow +2');
    assert.equal(selectHeldImplement(songbow, ['Implement Proficiency (Wand)']), null,
      'a character without the matching implement proficiency still gets nothing');
  });

  it('an explicit implement in the implement slot still wins over a weapliment', () => {
    const both = bardBuild();
    (both.selectedEquipment as Array<Record<string, unknown>>).push({
      id: 'eq-2', internalId: 'ID_FMP_MAGIC_ITEM_1', name: 'Wand of Psychic Ravaging +3',
      equippedSlot: 'implement', magicItemType: 'Wand', enhancement: 3, rawRules: [],
    });
    assert.equal(selectHeldImplement(both, ['Implement Proficiency (Wand)'])?.name, 'Wand of Psychic Ravaging +3');
  });

  it('the group-proficiency path the swordmage and artificer use is untouched', () => {
    const swordmage = {
      version: 3, level: 20, classInternalId: 'ID_FMP_CLASS_SWORDMAGE', resolvedChoices: {},
      selectedEquipment: [{ id: 'eq-1', name: 'Longsword', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade', rawRules: [] }],
    };
    assert.equal(selectHeldImplement(swordmage, ['Implement Proficiency (Heavy Blade)'])?.name, 'Longsword');
    const artificer = {
      version: 3, level: 10, classInternalId: 'ID_FMP_CLASS_ARTIFICER', resolvedChoices: {},
      selectedEquipment: [{ id: 'eq-1', name: 'Quarterstaff', equippedSlot: 'mainHand', weaponGroup: 'Staff', rawRules: [] }],
    };
    assert.equal(selectHeldImplement(artificer, ['Implement Proficiency (Staff)'])?.name, 'Quarterstaff');
  });

  it('a legacy save with no proficiency stamp still honours the item’s own declaration', () => {
    assert.equal(selectHeldImplement(bardBuild(), undefined)?.name, 'Longsword');
  });

  // ── hybrids ────────────────────────────────────────────────────────────
  it('a Bard|Warlord hybrid binds the songblade through its half id', () => {
    const held = selectHeldImplement(
      hybridBuild(['ID_FMP_HYBRID_CLASS_441', 'ID_FMP_HYBRID_CLASS_359']),
      ['Implement Proficiency (Wand)']);
    assert.equal(held?.name, 'Longsword');
    assert.equal(held?.enchantment?.enhancement, 2);
  });

  it('the half in the SECOND slot binds just as well', () => {
    const held = selectHeldImplement(
      hybridBuild(['ID_FMP_HYBRID_CLASS_359', 'ID_FMP_HYBRID_CLASS_441']),
      ['Implement Proficiency (Wand)']);
    assert.equal(held?.name, 'Longsword');
  });

  it('a Fighter|Warlord hybrid holding the same blade still gains nothing', () => {
    assert.equal(selectHeldImplement(
      hybridBuild(['ID_FMP_HYBRID_CLASS_353', 'ID_FMP_HYBRID_CLASS_359']),
      ['Implement Proficiency (Wand)']), null);
  });

  // ── an AUTHORED row, which names the base class and nothing else ───────

  /** The shape the 205 hand-authored rows are actually in: a bare base class
   *  id, no hybrid id, and — for most of them — no `(Name)` segment either,
   *  so neither the sheet's id match nor the interpreter's name match could
   *  reach a hybrid holding one. */
  const AUTHORED_BARE = { tag: 'modify', attrs: { name: 'this', Field: '_ImplementForPower', value: 'ID_FMP_CLASS_104' } };
  const AUTHORED_NAMED = { tag: 'modify', attrs: { name: 'this', Field: '_ImplementForPower', value: 'ID_FMP_CLASS_104,PP ID_FMP_CLASS_104(Bard)' } };

  /** The halves' `_BaseClass`, as `loadHeroSources` reads it off the Hybrid
   *  Class entries the seat already loaded. */
  const BASES = { ID_FMP_HYBRID_CLASS_441: 'ID_FMP_CLASS_104', ID_FMP_HYBRID_CLASS_359: 'ID_FMP_CLASS_8' };

  it('a hybrid binds an AUTHORED row that names only the base class', () => {
    for (const marker of [AUTHORED_BARE, AUTHORED_NAMED]) {
      const build = { ...hybridBuild(['ID_FMP_HYBRID_CLASS_441', 'ID_FMP_HYBRID_CLASS_359'], marker), hybridBaseClassIds: BASES };
      assert.equal(selectHeldImplement(build, ['Implement Proficiency (Wand)'])?.name, 'Longsword',
        `the half's own _BaseClass resolves ${marker.attrs.value} to this character`);
    }
  });

  it('without the halves’ _BaseClass the authored row is still missed', () => {
    // Recorded, not hidden: a caller that never loaded the Hybrid Class
    // entries supplies no mapping, and the id sweep alone cannot bridge it.
    assert.equal(selectHeldImplement(
      hybridBuild(['ID_FMP_HYBRID_CLASS_441', 'ID_FMP_HYBRID_CLASS_359'], AUTHORED_BARE),
      ['Implement Proficiency (Wand)']), null);
  });

  it('the base-class resolution stays class-scoped', () => {
    // A Fighter|Warlord hybrid's halves resolve to Fighter and Warlord, so a
    // Bard-scoped authored row still gives it nothing.
    const build = {
      ...hybridBuild(['ID_FMP_HYBRID_CLASS_353', 'ID_FMP_HYBRID_CLASS_359'], AUTHORED_BARE),
      hybridBaseClassIds: { ID_FMP_HYBRID_CLASS_353: 'ID_FMP_CLASS_3', ID_FMP_HYBRID_CLASS_359: 'ID_FMP_CLASS_8' },
    };
    assert.equal(selectHeldImplement(build, ['Implement Proficiency (Wand)']), null);
  });
});

describe('the service widens an authored marker to the base class’s hybrid rows', () => {
  const HYBRIDS = new Map([['ID_FMP_CLASS_104', ['ID_FMP_HYBRID_CLASS_441']], ['ID_FMP_CLASS_125', ['ID_FMP_HYBRID_CLASS_536']]]);
  const marker = (value: string) => [{ tag: 'modify', attrs: { name: 'this', Field: '_ImplementForPower', value } }];

  it('the halves land beside the base class, in the derived node’s own shape', () => {
    assert.equal(weaplimentRules(marker('ID_FMP_CLASS_104,PP ID_FMP_CLASS_104(Bard)'), null, CLASSES, HYBRIDS)[0].attrs?.value,
      'ID_FMP_CLASS_104,ID_FMP_HYBRID_CLASS_441,PP ID_FMP_CLASS_104(Bard)');
    assert.equal(weaplimentRules(marker('ID_FMP_CLASS_104'), null, CLASSES, HYBRIDS)[0].attrs?.value,
      'ID_FMP_CLASS_104,ID_FMP_HYBRID_CLASS_441');
    // A base seen only in a PP segment still gets them.
    assert.equal(weaplimentRules(marker('PP ID_FMP_CLASS_125'), null, CLASSES, HYBRIDS)[0].attrs?.value,
      'PP ID_FMP_CLASS_125,ID_FMP_HYBRID_CLASS_536');
  });

  it('nothing is added twice, and nothing is invented', () => {
    // Already widened (the derived node's own output) — idempotent.
    const already = 'ID_FMP_CLASS_104,ID_FMP_HYBRID_CLASS_441,PP ID_FMP_CLASS_104(Bard)';
    assert.equal(weaplimentRules(marker(already), null, CLASSES, HYBRIDS)[0].attrs?.value, already);
    // A class with no hybrid rows, an unscoped value, and a non-scope field
    // all come back byte-identical.
    const untouched = [
      ...marker('ID_FMP_CLASS_3(Fighter)'),
      { tag: 'modify', attrs: { name: 'this', Field: '_ImplementForPower', value: '' } },
      { tag: 'modify', attrs: { name: 'this', Field: '_ImplementEquiv', value: 'ID_FMP_CLASS_104' } },
    ];
    assert.deepEqual(weaplimentRules(untouched, null, CLASSES, HYBRIDS), untouched);
    assert.deepEqual(weaplimentRules(untouched, null, CLASSES), untouched, 'no hybrid index, no change');
  });

  it('a widened authored marker reaches the hybrid with no per-character mapping', () => {
    const widened = weaplimentRules(marker('ID_FMP_CLASS_104'), null, CLASSES, HYBRIDS);
    const build = hybridBuild(['ID_FMP_HYBRID_CLASS_441', 'ID_FMP_HYBRID_CLASS_359'], widened[0]);
    assert.equal(selectHeldImplement(build, ['Implement Proficiency (Wand)'])?.name, 'Longsword');
  });
});
