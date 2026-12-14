import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isHomebrewId,
  makeHomebrewId,
  parseHomebrewId,
  parseAbilityBonuses,
  parseSkillBonuses,
  parseSpeed,
  parseLeadingNumber,
  parseFeatureBlocks,
  parseClassSkillIds,
  parseDefenseBonuses,
  parseProficiencyIds,
  parseFeatBonuses,
  parseTraitRules,
  homebrewEntryToBundle,
  seedHomebrewCache,
  getCachedHomebrewEntries,
  registerOverlayEntries,
  getOverlaysForId,
  applyHomebrewOverlays,
  isElementSuppressed,
  getElementSuppression,
  getOverrideSummary,
  __clearHomebrewCache,
  HOMEBREW_MARKER,
} from '../../packages/client/src/utils/homebrewResolve.ts';

function raceEntry(fields: Record<string, string>) {
  return {
    id: 'e1',
    packId: 'p1',
    name: 'Stormborn',
    category: 'race',
    level: null, tier: null, keywords: [], actionType: null, powerUsage: null,
    powerType: null, attackType: null, className: null, displayText: null,
    magicItemType: null, rarity: null, itemSlot: null, goldCost: null,
    shortDescription: null, printPrereqs: null, flavor: 'Children of the tempest',
    fields, description: '', rulesText: null,
    createdAt: null, updatedAt: null,
  } as any;
}

test('id scheme round-trips and rejects junk', () => {
  const id = makeHomebrewId('pack1', 'entry9');
  assert.equal(id, 'homebrew:pack1:entry9');
  assert.ok(isHomebrewId(id));
  assert.ok(!isHomebrewId('ID_FMP_RACE_2'));
  assert.ok(!isHomebrewId(null));
  assert.deepEqual(parseHomebrewId(id), { packId: 'pack1', entryId: 'entry9' });
  // Synthetic child ids strip the hash suffix
  assert.deepEqual(parseHomebrewId('homebrew:pack1:entry9#trait0'), { packId: 'pack1', entryId: 'entry9' });
  assert.equal(parseHomebrewId('homebrew:broken'), null);
});

test('fixed ability bonuses become statadds', () => {
  const nodes = parseAbilityBonuses('+2 Dexterity, +2 Intelligence');
  assert.equal(nodes.length, 2);
  assert.deepEqual(nodes[0], { tag: 'statadd', attrs: { name: 'Dexterity', value: '+2' } });
  assert.deepEqual(nodes[1], { tag: 'statadd', attrs: { name: 'Intelligence', value: '+2' } });
});

test('"or" ability bonus becomes the official select idiom', () => {
  const nodes = parseAbilityBonuses('+2 Constitution, +2 Strength or +2 Wisdom');
  assert.equal(nodes.length, 2);
  assert.equal(nodes[0].tag, 'statadd');
  assert.equal(nodes[1].tag, 'select');
  assert.equal(nodes[1].attrs.type, 'Race Ability Bonus');
  assert.equal(nodes[1].attrs.Category, 'Strength|Wisdom');
});

test('skill bonuses use the "<Skill> Misc" racial idiom', () => {
  const nodes = parseSkillBonuses('+2 Acrobatics, +2 Stealth');
  assert.deepEqual(nodes[0], { tag: 'statadd', attrs: { name: 'Acrobatics Misc', type: 'Racial', value: '+2' } });
  assert.equal(nodes.length, 2);
});

test('speed and leading-number parsers', () => {
  assert.equal(parseSpeed('6 squares'), 6);
  assert.equal(parseSpeed('Speed 7'), 7);
  assert.equal(parseSpeed('fast'), null);
  assert.equal(parseLeadingNumber('15 + Constitution score'), 15);
  assert.equal(parseLeadingNumber('Constitution + 15'), null);
});

test('feature blocks parse "Name: text" lines and paragraphs', () => {
  const blocks = parseFeatureBlocks('Storm Soul: Resist 5 lightning.\nFlight: Fly speed equal to speed.');
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].name, 'Storm Soul');
  assert.match(blocks[0].text, /Resist 5 lightning/);
});

test('race entry synthesizes a full interpreter bundle', () => {
  const bundle = homebrewEntryToBundle(raceEntry({
    Size: 'Medium',
    Speed: '7',
    Languages: 'Common, Primordial',
    'Ability Bonuses': '+2 Dexterity, +2 Strength or +2 Wisdom',
    'Skill Bonuses': '+2 Acrobatics, +2 Nature',
    Vision: 'Low-light vision',
    'Racial Traits': 'Storm Soul: Resist 5 lightning.',
  }), 'Tempest Pack');

  const root = bundle[0];
  assert.equal(root.internalId, 'homebrew:p1:e1');
  assert.equal(root.elementType, 'Race');
  assert.equal(root.specifics?.[HOMEBREW_MARKER], 'Tempest Pack');

  const tags = root.rules.map(r => `${r.tag}:${(r.attrs as any).name ?? (r.attrs as any).type}`);
  assert.ok(tags.includes('statadd:Speed'), 'speed statadd');
  assert.ok(tags.includes('grant:ID_INTERNAL_SIZE_MEDIUM'), 'size grant');
  assert.ok(tags.includes('grant:ID_INTERNAL_VISION_LOW-LIGHT'), 'vision grant');
  assert.ok(tags.includes('statadd:Dexterity'), 'fixed ability');
  assert.ok(root.rules.some(r => r.tag === 'select'), 'flexible ability select');
  assert.ok(tags.includes('statadd:Acrobatics Misc'), 'skill bonus');

  // Trait becomes a granted synthetic child entry
  const trait = bundle.find(e => e.internalId.includes('#trait0'));
  assert.ok(trait, 'trait child exists');
  assert.equal(trait!.name, 'Storm Soul');
  assert.ok(root.rules.some(r => r.tag === 'grant' && (r.attrs as any).name === trait!.internalId));
});

test('authored rules merge with synthesis instead of replacing it', () => {
  // Adding one hand-authored row used to switch OFF every field-derived
  // rule, so a race that grew a single Grant lost its speed, size, ability
  // bonuses, languages and traits (a user's races pack).
  const entry = raceEntry({ Speed: '6', 'Ability Bonuses': '+2 Strength' });
  entry.rules = [{ tag: 'grant', attrs: { name: 'ID_FMP_POWER_1', type: 'Power' } }];
  const bundle = homebrewEntryToBundle(entry, 'P');
  const names = bundle[0].rules.map(r => `${r.tag}:${(r.attrs as any).name}`);
  assert.ok(names.includes('statadd:Speed'), 'field speed survives an authored rule');
  assert.ok(names.includes('statadd:Strength'), 'field ability bonus survives');
  assert.ok(names.includes('grant:ID_FMP_POWER_1'), 'authored grant is kept');
});

test('an authored row replaces the synthesized node for the same stat', () => {
  const entry = raceEntry({ Speed: '6' });
  entry.rules = [{ tag: 'statadd', attrs: { name: 'Speed', value: '+7' } }];
  const bundle = homebrewEntryToBundle(entry, 'P');
  const speeds = bundle[0].rules.filter(r => (r.attrs as any).name === 'Speed');
  assert.equal(speeds.length, 1, 'no double speed');
  assert.equal((speeds[0].attrs as any).value, '+7');
});

test('part imports keep rules-only synthesis off — except the four race gap facts', () => {
  // A .part's rule set is the source of truth, so field synthesis stays off for imports: its fields are CB
  // bookkeeping, not editor input. 0.8.309 narrows that to four facts a hand-written file routinely leaves
  // in <specific> and never writes as a rule — Size, Vision, Speed and Languages — because losing them
  // meant an imported race had no size, no vision, no speed and no languages at all (a user's races pack).
  // Nothing else is synthesized for an import: ability and skill bonuses are still read only from its rules.
  // 0.8.347: the IMPORT is the exception, not the Internal ID — the importer's kept xml is the marker. An entry whose
  // rules already state an ability bonus never has the prose read on top (importedRaceGapRules reads it only when
  // the rules say nothing of that kind).
  const entry = raceEntry({ Speed: '6', 'Ability Scores': '+2 Strength, +2 Intelligence or +2 Wisdom' });
  entry.sourceInternalId = 'ID_CUSTOM_RACE_1';
  (entry as { sourceXml?: string }).sourceXml = '<RulesElement name="X" type="Race" internal-id="ID_CUSTOM_RACE_1" />';
  entry.rules = [{ tag: 'statadd', attrs: { name: 'Strength', value: '+4' } }];
  const bundle = homebrewEntryToBundle(entry, 'P');
  const rules = bundle[0].rules;
  assert.ok(rules.some(r => (r.attrs as any).name === 'Speed'), 'the Speed its rules never stated is filled in');
  assert.ok(!rules.some(r => r.tag === 'select'), 'the ability prose is NOT re-read for an import whose rules state an ability bonus');
  assert.equal(rules.filter(r => (r.attrs as any).name === 'Strength').length, 1,
    'the authored +4 stands alone — no second Strength from the prose');
  assert.equal((rules.find(r => (r.attrs as any).name === 'Strength')!.attrs as any).value, '+4');
  // The same entry WITHOUT the importer's xml is one written in the editor with an Internal ID typed in: its fields
  // apply (0.8.347, the id alone had switched them off), the authored row still winning its collision.
  const authored = raceEntry({ Speed: '6', 'Ability Scores': '+2 Strength, +2 Intelligence or +2 Wisdom' });
  authored.sourceInternalId = 'ID_CUSTOM_RACE_1';
  authored.rules = [{ tag: 'statadd', attrs: { name: 'Strength', value: '+4' } }];
  const authoredRules = homebrewEntryToBundle(authored, 'P')[0].rules;
  assert.ok(authoredRules.some(r => r.tag === 'select'), 'the editor entry’s either/or choice is offered');
  assert.equal((authoredRules.find(r => (r.attrs as any).name === 'Strength')!.attrs as any).value, '+4');
});

test('an imported race that states its OWN speed is not given a second one', () => {
  const entry = raceEntry({ Speed: '6' });
  entry.sourceInternalId = 'ID_CUSTOM_RACE_1';
  entry.rules = [{ tag: 'statadd', attrs: { name: 'Speed', value: '+7' } }];
  const speeds = homebrewEntryToBundle(entry, 'P')[0].rules.filter(r => (r.attrs as any).name === 'Speed');
  assert.equal(speeds.length, 1);
  assert.equal((speeds[0].attrs as any).value, '+7', 'the import wins over its own field');
});

test('compendium-style "Ability Scores" key drives synthesis too', () => {
  const bundle = homebrewEntryToBundle(
    raceEntry({ 'Ability Scores': '+2 Strength, +2 Intelligence or +2 Wisdom' }), 'P');
  const rules = bundle[0].rules;
  assert.ok(rules.some(r => r.tag === 'statadd' && (r.attrs as any).name === 'Strength'));
  const sel = rules.find(r => r.tag === 'select');
  assert.ok(sel, 'choice select');
  assert.equal((sel!.attrs as any).Category, 'Intelligence|Wisdom');
});

test('"one ability score of your choice" becomes an any-ability select', () => {
  const nodes = parseAbilityBonuses('+2 to one ability score of your choice');
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0].tag, 'select');
  assert.equal((nodes[0].attrs as any).type, 'Race Ability Bonus');
  assert.equal((nodes[0].attrs as any).Category, undefined, 'no Category = any ability');
});

test('trait prose: "5 + one-half your level" uses the accumulator idiom', () => {
  // Rule-node values have no arithmetic — the compendium encodes this as two
  // statadds into a private stat plus a reference into resist:<type>
  // (Deva, ID_FMP_RACIAL_TRAIT_1138).
  const nodes = parseTraitRules('t0',
    'You have resistance to psychic damage equal to 5 + one-half your level.');
  const acc = nodes.filter(n => (n.attrs as any).name === '_HB t0 Resist');
  assert.equal(acc.length, 2);
  assert.deepEqual(acc.map(n => (n.attrs as any).value).sort(), ['+5', '+HALF-LEVEL']);
  const resist = nodes.find(n => (n.attrs as any).name === 'resist:psychic');
  assert.ok(resist, 'resist bucket');
  assert.equal((resist!.attrs as any).value, '+_HB t0 Resist');
  assert.equal((resist!.attrs as any).type, 'resist');
});

test('trait prose: flat resist, skill list and power grant', () => {
  const flat = parseTraitRules('t1', 'Storm Soul: You have resist 5 lightning.');
  assert.deepEqual(flat[0], {
    tag: 'statadd',
    attrs: { name: 'resist:lightning', type: 'resist', value: '+5' },
  });

  const skills = parseTraitRules('t2', 'You gain a +2 Religion and +2 Heal bonus.');
  assert.deepEqual(skills.map(n => (n.attrs as any).name), ['Religion Misc', 'Heal Misc']);
  // The longhand the books use
  const longhand = parseTraitRules('t2b', 'You gain a +2 bonus to your Religion checks.');
  assert.deepEqual(longhand.map(n => (n.attrs as any).name), ['Religion Misc']);
  assert.equal(parseTraitRules('t2c', 'You gain a +2 bonus to all defenses.').length, 0);
  // "+1 to attack rolls" must NOT invent a stat
  assert.equal(parseTraitRules('t3', 'You gain +1 to attack rolls.').length, 0);
  // Off when the entry has a dedicated skill field — otherwise it doubles
  assert.equal(parseTraitRules('t4', '+2 Religion', { skills: false }).length, 0);

  const power = parseTraitRules('t5', 'You can use Quill Mending as an encounter power.');
  assert.equal(power.length, 1);
  assert.equal(power[0].tag, 'grant');
  assert.equal((power[0].attrs as any).name, '$$BYNAME:Quill Mending');
  assert.equal((power[0].attrs as any).type, 'Power');
});

test('racial trait children carry their synthesized rules', () => {
  const bundle = homebrewEntryToBundle(raceEntry({
    'Racial Traits':
      'Quillfolk Calm: You have resistance to psychic damage equal to 5 + one-half your level.\n'
      + 'Quill Mending: You can use Quill Mending as an encounter power.',
  }), 'P');
  const resistTrait = bundle.find(e => e.name === 'Quillfolk Calm');
  assert.ok(resistTrait, 'trait child');
  assert.ok(resistTrait!.rules.some(r => (r.attrs as any).name === 'resist:psychic'));
  const powerTrait = bundle.find(e => e.name === 'Quill Mending');
  assert.ok(powerTrait!.rules.some(r => (r.attrs as any).name?.startsWith('$$BYNAME:')));
});

test('a feat Benefit synthesizes a level-scaled resistance', () => {
  const entry = raceEntry({
    Benefit: 'You gain resistance to Radiant equal to 5 + one-half your level.',
  });
  entry.category = 'feat';
  const rules = homebrewEntryToBundle(entry, 'P')[0].rules;
  assert.ok(rules.some(r => (r.attrs as any).name === 'resist:radiant'));
  assert.equal(rules.filter(r => (r.attrs as any).value === '+HALF-LEVEL').length, 1);
});

test('class entry synthesizes HP math and identity', () => {
  const entry = raceEntry({
    Role: 'Striker',
    'Power Source': 'Shadow',
    'HP at 1st Level': '12 + Constitution score',
    'HP per Level': '5',
    'Healing Surges': '7 + Con modifier',
    'Class Features': 'Shade Form: Become insubstantial.',
  });
  entry.category = 'class';
  const bundle = homebrewEntryToBundle(entry, 'P');
  const byName = Object.fromEntries(
    bundle[0].rules.filter(r => r.tag === 'statadd').map(r => [(r.attrs as any).name, (r.attrs as any).value]),
  );
  assert.equal(byName['_LEVEL-ONE-HPS'], '+12');
  assert.equal(byName['_PER-LEVEL-HPS'], '+5');
  assert.equal(byName['Healing Surges'], '+7');
  assert.ok(bundle.some(e => e.elementType === 'Class Feature'));
});

test('class skills, defenses, proficiencies parse to official idioms', () => {
  assert.deepEqual(parseClassSkillIds('Athletics, Endurance, bogus, Heal'), [
    'ID_INTERNAL_SKILL_TRAINING_ATHLETICS',
    'ID_INTERNAL_SKILL_TRAINING_ENDURANCE',
    'ID_INTERNAL_SKILL_TRAINING_HEAL',
  ]);
  const defs = parseDefenseBonuses('+2 Fortitude, +1 will');
  assert.deepEqual(defs[0], { tag: 'statadd', attrs: { name: 'Fortitude Defense Class Bonus', value: '+2' } });
  assert.deepEqual(defs[1], { tag: 'statadd', attrs: { name: 'Will Defense Class Bonus', value: '+1' } });
  const profs = parseProficiencyIds('Cloth, leather, hide; light shield; simple melee, military melee');
  assert.ok(profs.includes('ID_INTERNAL_PROFICIENCY_ARMOR_PROFICIENCY_(CLOTH)'));
  assert.ok(profs.includes('ID_INTERNAL_PROFICIENCY_SHIELD_PROFICIENCY_(LIGHT)'));
  assert.ok(profs.includes('ID_INTERNAL_PROFICIENCY_SIMPLE_MELEE'));
  assert.ok(profs.includes('ID_INTERNAL_PROFICIENCY_MILITARY_MELEE'));
});

test('full class synthesis: at-will select, skill training, defenses, proficiencies', () => {
  const entry = raceEntry({
    Role: 'Striker',
    'Power Source': 'Shadow',
    'HP at 1st Level': '12 + Constitution score',
    'HP per Level': '5',
    'Defense Bonuses': '+1 Reflex, +1 Will',
    'Class Skills': 'Acrobatics, Stealth, Thievery, Bluff',
    'Skill Choices': '3',
    'Proficiencies': 'Cloth, leather; simple melee',
    'Class Features': 'Shade Form: Become insubstantial once per encounter.',
  });
  entry.category = 'class';
  const bundle = homebrewEntryToBundle(entry, 'P');
  const root = bundle[0];
  const selects = root.rules.filter(r => r.tag === 'select');
  const atWill = selects.find(s => (s.attrs as any).Category === '$$CLASS,at-will,1');
  assert.ok(atWill, 'at-will power select');
  assert.equal((atWill!.attrs as any).number, '2');
  const skills = selects.find(s => (s.attrs as any).type === 'Skill Training');
  assert.ok(skills, 'skill training select');
  assert.equal((skills!.attrs as any).number, '3');
  assert.match((skills!.attrs as any).Category, /^ID_INTERNAL_SKILL_TRAINING_ACROBATICS\|/);
  const profGrants = root.rules.filter(r => r.tag === 'grant' && (r.attrs as any).type === 'Proficiency');
  assert.equal(profGrants.length, 3);
  assert.ok(root.rules.some(r => r.tag === 'statadd' && (r.attrs as any).name === 'Reflex Defense Class Bonus'));
});

test('feature with | options synthesizes a choice select + option entries', () => {
  const entry = raceEntry({
    Role: 'Defender', 'Power Source': 'Martial',
    'HP at 1st Level': '15', 'HP per Level': '6',
    'Class Features': 'Fighting Style: Sword Talent: +1 to hit with swords | Axe Talent: +1 damage with axes',
  });
  entry.category = 'class';
  const bundle = homebrewEntryToBundle(entry, 'P');
  const feature = bundle.find(e => e.name === 'Fighting Style');
  assert.ok(feature, 'feature entry exists');
  const sel = feature!.rules.find(r => r.tag === 'select');
  assert.ok(sel, 'feature carries a select');
  assert.equal((sel!.attrs as any).type, 'Class Feature');
  const optIds = ((sel!.attrs as any).Category as string).split('|');
  assert.equal(optIds.length, 2);
  const opt1 = bundle.find(e => e.internalId === optIds[0]);
  const opt2 = bundle.find(e => e.internalId === optIds[1]);
  assert.equal(opt1!.name, 'Sword Talent');
  assert.equal(opt2!.name, 'Axe Talent');
  assert.match(opt2!.specifics!.Description, /\+1 damage with axes/);
  // Plain features (no |) still work alongside
  const root = bundle[0];
  assert.ok(root.rules.some(r => r.tag === 'grant' && (r.attrs as any).name === feature!.internalId));
});

test('feat bonuses parse to typed feat statadds', () => {
  const nodes = parseFeatBonuses('+2 Fortitude, +1 Athletics, +1 initiative, +1 speed, +1 healing surge, +3 bogus');
  const byName = Object.fromEntries(nodes.map(n => [(n.attrs as any).name, (n.attrs as any).value]));
  assert.equal(byName['Fortitude Defense'], '+2');
  assert.equal(byName['Athletics Misc'], '+1');
  assert.equal(byName['Initiative Misc'], '+1');
  assert.equal(byName['Speed'], '+1');
  assert.equal(byName['Healing Surges'], '+1');
  assert.equal(nodes.length, 5, 'bogus target skipped');
  assert.ok(nodes.every(n => (n.attrs as any).type === 'Feat'));
});

test('feat entry synthesizes bonuses from the Bonuses field', () => {
  const entry = raceEntry({ Benefit: 'You are hardy.', Bonuses: '+2 Fortitude' });
  entry.category = 'feat';
  const bundle = homebrewEntryToBundle(entry, 'P');
  assert.ok(bundle[0].rules.some(r => r.tag === 'statadd' && (r.attrs as any).name === 'Fortitude Defense'));
});

test('feature "(Level N)" suffix becomes a level-gated grant', () => {
  const blocks = parseFeatureBlocks('Storm Ascension (Level 16): You gain a fly speed.');
  assert.equal(blocks[0].name, 'Storm Ascension');
  assert.equal(blocks[0].level, 16);

  const entry = raceEntry({
    'Class Features': 'Path Start (Level 11): Something.\nLater Gift (Level 16): More.',
  });
  entry.category = 'paragonPath';
  const bundle = homebrewEntryToBundle(entry, 'P');
  const grants = bundle[0].rules.filter(r => r.tag === 'grant');
  assert.equal((grants[0].attrs as any).Level, '11');
  assert.equal((grants[1].attrs as any).Level, '16');
  assert.equal((grants[0].attrs as any).type, 'Class Feature');
  assert.equal(bundle.find(e => e.internalId.includes('#feature1'))!.name, 'Later Gift');
});

test('snapshot seed + readback round-trip', () => {
  __clearHomebrewCache();
  const bundle = homebrewEntryToBundle(raceEntry({ Speed: '6', Size: 'Small' }), 'P');
  seedHomebrewCache(bundle);
  const back = getCachedHomebrewEntries(['homebrew:p1:e1']);
  assert.equal(back.length, bundle.length);
  assert.equal(back[0].internalId, 'homebrew:p1:e1');
  // Child ids also resolve to the same root group without duplication
  const viaChild = getCachedHomebrewEntries(['homebrew:p1:e1#trait0', 'homebrew:p1:e1']);
  assert.equal(viaChild.length, bundle.length);
  __clearHomebrewCache();
});

// AppendNodes overlay entry as the .part importer stores it (category
// 'overlay', target id in sourceInternalId, appended nodes in rules/fields).
function overlayEntry(
  id: string,
  targetId: string,
  rules: Array<{ tag: string; attrs: Record<string, string> }>,
  fields: Record<string, string> = {},
) {
  return {
    id, packId: 'p1', name: `Modifies ${targetId}`, category: 'overlay',
    level: null, tier: null, keywords: [], actionType: null, powerUsage: null,
    powerType: null, attackType: null, className: null, displayText: null,
    magicItemType: null, rarity: null, itemSlot: null, goldCost: null,
    shortDescription: null, printPrereqs: null, flavor: null,
    fields: { ...fields, '_Overlay Target': targetId },
    description: '', rulesText: null, rules, sourceInternalId: targetId,
    createdAt: null, updatedAt: null,
  } as any;
}

test('overlay rules merge into the target bundle entry without mutating it', () => {
  __clearHomebrewCache();
  registerOverlayEntries('packA', [
    overlayEntry('o1', 'ID_FMP_CLASS_1',
      [{ tag: 'grant', attrs: { name: 'ID_FMP_POWER_9', type: 'Power' } }],
      { 'Extra': 'appended', 'Short Description': 'Fixed text' }),
  ]);
  assert.deepEqual(getOverlaysForId('ID_FMP_CLASS_1'),
    [{ tag: 'grant', attrs: { name: 'ID_FMP_POWER_9', type: 'Power' } }]);
  assert.deepEqual(getOverlaysForId('ID_ELSEWHERE'), []);

  const target = {
    internalId: 'ID_FMP_CLASS_1', name: 'Ardent', elementType: 'Class',
    rules: [{ tag: 'statadd', attrs: { name: 'Speed', value: '+6' } }],
    specifics: { Extra: 'original' },
  };
  const untouched = { internalId: 'ID_ELSEWHERE', name: 'X', elementType: 'Feat', rules: [], specifics: {} };
  const merged = applyHomebrewOverlays([target, untouched] as any);
  assert.equal(merged[0].rules.length, 2);
  assert.equal((merged[0].rules[1].attrs as any).name, 'ID_FMP_POWER_9');
  // New overlay specifics land; the entry's own keys win; bookkeeping keys never merge
  assert.equal(merged[0].specifics['Short Description'], 'Fixed text');
  assert.equal(merged[0].specifics.Extra, 'original');
  assert.equal(merged[0].specifics['_Overlay Target'], undefined);
  // Cached input objects are never mutated; untouched entries pass by reference
  assert.equal(target.rules.length, 1);
  assert.equal(merged[1], untouched);

  // Re-registering a pack replaces its overlays wholesale
  registerOverlayEntries('packA', []);
  assert.deepEqual(getOverlaysForId('ID_FMP_CLASS_1'), []);
  const same = [target] as any;
  assert.equal(applyHomebrewOverlays(same), same);
  __clearHomebrewCache();
});

// Destructive-directive overlay with a kind (RemoveNodes/DeleteElement/Obsolete).
function kindedOverlay(
  id: string,
  targetId: string,
  kind: 'remove' | 'delete' | 'obsolete',
  rules: Array<{ tag: string; attrs: Record<string, string> }> = [],
  fields: Record<string, string> = {},
) {
  const o = overlayEntry(id, targetId, rules, { ...fields, '_Overlay Kind': kind });
  return o;
}

test('RemoveNodes strips matching rules (attr-subset) and named specifics', () => {
  registerOverlayEntries('packR', [
    // Bare name matcher: strips EVERY "Great Fortitude" statadd; the fully
    // specified matcher strips only its exact twin.
    kindedOverlay('r1', 'ID_FMP_FEAT_145', 'remove',
      [{ tag: 'statadd', attrs: { name: 'Great Fortitude' } }],
      { 'Short Description': '' }),
  ]);
  const target = {
    internalId: 'ID_FMP_FEAT_145', name: 'Great Fortitude', elementType: 'Feat',
    rules: [
      { tag: 'statadd', attrs: { name: 'Great Fortitude', value: '+2' } },
      { tag: 'statadd', attrs: { name: 'Fortitude Defense', type: 'Feat', value: '+Great Fortitude' } },
      { tag: 'statadd', attrs: { name: 'Great Fortitude', value: '+1', requires: 'Paragon Tier' } },
    ],
    specifics: { 'Short Description': 'old text', Keep: 'me' },
  };
  const [out] = applyHomebrewOverlays([target] as any);
  assert.deepEqual(out.rules.map((r: any) => r.attrs.name), ['Fortitude Defense']);
  assert.equal(out.specifics['Short Description'], undefined); // named specific stripped
  assert.equal(out.specifics.Keep, 'me');
  assert.equal(target.rules.length, 3); // input never mutated
  registerOverlayEntries('packR', []);
});

test('DeleteElement inerts the target bundle entry and suppresses it from pickers', () => {
  registerOverlayEntries('packD', [kindedOverlay('d1', 'ID_FMP_FEAT_171', 'delete')]);
  const target = {
    internalId: 'ID_FMP_FEAT_171', name: 'Toughness', elementType: 'Feat',
    rules: [{ tag: 'statadd', attrs: { name: 'Hit Points', value: '+5' } }],
    specifics: {},
  };
  const [out] = applyHomebrewOverlays([target] as any);
  assert.deepEqual(out.rules, []);
  assert.equal(isElementSuppressed('ID_FMP_FEAT_171'), true);
  assert.equal(getElementSuppression('ID_FMP_FEAT_171'), 'delete');
  registerOverlayEntries('packD', []);
  assert.equal(isElementSuppressed('ID_FMP_FEAT_171'), false);
});

test('Obsolete suppresses pickers but leaves the bundle rules intact', () => {
  registerOverlayEntries('packO', [kindedOverlay('o9', 'ID_FMP_FEAT_150', 'obsolete')]);
  const target = {
    internalId: 'ID_FMP_FEAT_150', name: 'Old Feat', elementType: 'Feat',
    rules: [{ tag: 'statadd', attrs: { name: 'Speed', value: '+1' } }],
    specifics: {},
  };
  const [out] = applyHomebrewOverlays([target] as any);
  assert.equal(out.rules.length, 1); // still evaluates for existing characters
  assert.equal(getElementSuppression('ID_FMP_FEAT_150'), 'obsolete');
  registerOverlayEntries('packO', []);
});

test('override summary counts by kind for the Sources UI', () => {
  registerOverlayEntries('packS', [
    kindedOverlay('s1', 'ID_A', 'remove', [{ tag: 'statadd', attrs: { name: 'AC' } }]),
    kindedOverlay('s2', 'ID_B', 'delete'),
    kindedOverlay('s3', 'ID_C', 'obsolete'),
    overlayEntry('s4', 'ID_D', [{ tag: 'grant', attrs: { name: 'X' } }]), // append
  ]);
  const s = getOverrideSummary();
  assert.equal(s.removes, 1);
  assert.equal(s.deletes, 1);
  assert.equal(s.obsoletes, 1);
  assert.equal(s.appends, 1);
  assert.equal(s.destructive, 3);
  assert.deepEqual(s.packIds, ['packS']);
  assert.equal(s.enabled, true); // no Pinia in tests → gate defaults ON
  registerOverlayEntries('packS', []);
  assert.equal(getOverrideSummary().destructive, 0);
});
