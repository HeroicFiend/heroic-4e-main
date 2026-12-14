/**
 * 0.8.309 — a hand-written CBLoader .part, run through the importer for real.
 *
 * A user's "dream" (their races pack): write the pack in CBLoader's own grammar, import it, and have the race's
 * ability select, its racial traits, its granted racial power and its feats' prerequisites all work.
 *
 * tests/fixtures/races-pack-sample.part is a made-up pack shaped like that file, written the way they would write it:
 *   - a Race with <statadd name="Strength" value="2"/>, a
 *     <select type="Race Ability Bonus" number="1" Category="Intelligence|Wisdom"/>, skill/speed statadds
 *     and <grant> of two RacialTrait elements by internal id
 *   - those two RacialTrait elements as separate RulesElements
 *   - a Racial Utility power the first trait grants by id
 *   - feats whose <Prereqs> name the race by id and whose <print-prereqs> name it in English
 *   - a feat with a <modify … Field="Added Text"> on the race's power
 *
 * The DOM shim below is the point of the portability pass in partFile.ts: the importer now runs on any XML
 * DOM, so this test exercises the REAL parser rather than hand-built ParsedRulesElement fixtures.
 *
 * Run: node --import tsx --test tests/unit/part-import-races-pack.test.ts
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DOMParser as XmlDOMParser } from '@xmldom/xmldom';
import type { PartParseResult, PartImportPlanItem } from '../../packages/client/src/utils/partFile.js';
import {
  parsePartFileXml, buildImportPlan, rawToHomebrewEntry,
} from '../../packages/client/src/utils/partFile.js';
import { importedRaceGapRules } from '../../packages/client/src/utils/homebrewResolve.js';
import { collectPowerTextAdditions, powerTextAdditionsFor } from '../../packages/shared/src/rules/powerTextAdditions.js';
import { evaluatePrintedPrereqs } from '../../packages/shared/src/rules/prereqText.js';
import type { RuleNode } from '../../packages/shared/src/types.js';

(globalThis as unknown as Record<string, unknown>).DOMParser = XmlDOMParser;

let parsed: PartParseResult;
let plan: PartImportPlanItem[];

before(() => {
  const xml = readFileSync(new URL('../fixtures/races-pack-sample.part', import.meta.url), 'utf8');
  parsed = parsePartFileXml(xml);
  plan = buildImportPlan(parsed.elements, new Set<string>());
});

const byId = (id: string) => parsed.elements.find(e => e.internalId === id)!;
const draftFor = (id: string) => plan.find(p => p.draft.sourceInternalId === id)!.draft;

// ── 1. Everything in the file lands, with its id ──────────────────────────

test('all seven elements import, none skipped, nothing unsupported', () => {
  assert.deepEqual(parsed.warnings, []);
  assert.deepEqual(parsed.unsupported, {});
  assert.deepEqual(parsed.elements.map(e => e.internalId), [
    'ID_SAMPLE_RACE_1', 'ID_SAMPLE_TRAIT_1', 'ID_SAMPLE_TRAIT_2',
    'ID_SAMPLE_POWER_1', 'ID_SAMPLE_FEAT_1', 'ID_SAMPLE_FEAT_2', 'ID_SAMPLE_FEAT_3',
  ]);
});

test("each entry keeps its CBLoader internal id — that is what cross-references resolve through", () => {
  for (const p of plan) {
    assert.ok(p.draft.sourceInternalId?.startsWith('ID_SAMPLE_'), `${p.draft.name} kept its id`);
    assert.equal(p.status, 'new');
  }
});

test('the categories: a race, a power, three feats, and the traits as components', () => {
  assert.equal(draftFor('ID_SAMPLE_RACE_1').category, 'race');
  assert.equal(draftFor('ID_SAMPLE_POWER_1').category, 'power');
  assert.equal(draftFor('ID_SAMPLE_FEAT_1').category, 'feat');
  // A Racial Trait is granted by the race, never picked from a list, so it files as a component with its
  // original element type kept for the pack page.
  assert.equal(draftFor('ID_SAMPLE_TRAIT_1').category, 'component');
  assert.equal(draftFor('ID_SAMPLE_TRAIT_1').fields['Element Type'], 'Racial Trait');
});

// ── 2. The race: ability select, traits, statadds ─────────────────────────

test("the race's ability SELECT survives with its Category alternatives", () => {
  const sel = byId('ID_SAMPLE_RACE_1').rules.find(r => r.tag === 'select')!;
  assert.deepEqual(sel.attrs, { type: 'Race Ability Bonus', number: '1', Category: 'Intelligence|Wisdom' });
});

test("the race's fixed +2 and its two trait grants survive", () => {
  const rules = byId('ID_SAMPLE_RACE_1').rules;
  assert.ok(rules.some(r => r.tag === 'statadd' && r.attrs.name === 'Strength' && r.attrs.value === '2'));
  assert.deepEqual(
    rules.filter(r => r.tag === 'grant').map(r => r.attrs.name),
    ['ID_SAMPLE_TRAIT_1', 'ID_SAMPLE_TRAIT_2'],
  );
  assert.equal(rules.length, 7, 'every authored node, in order');
});

test('Size, Vision and Languages are read out of <specific> for an imported race', () => {
  // The gap this fixes: field synthesis is OFF for .part imports (their rule set is the source of truth),
  // so a hand-written file that puts these in <specific> and not in <rules> lost all four — no size, no
  // low-light vision, no languages. They are filled in ONLY where the import's own rules are silent.
  const draft = draftFor('ID_SAMPLE_RACE_1');
  const gaps = importedRaceGapRules(draft.fields, draft.rules ?? []);
  assert.deepEqual(gaps, [
    { tag: 'textstring', attrs: { name: 'Size', value: 'Medium' } },
    { tag: 'grant', attrs: { name: 'ID_INTERNAL_SIZE_MEDIUM', type: 'Size' } },
    { tag: 'grant', attrs: { name: 'ID_INTERNAL_VISION_LOW-LIGHT', type: 'Vision' } },
    { tag: 'textstring', attrs: { name: 'Languages', value: 'Common, Draconic' } },
  ]);
});

test('the Speed the file DOES write as a rule is not written twice', () => {
  const draft = draftFor('ID_SAMPLE_RACE_1');
  const gaps = importedRaceGapRules(draft.fields, draft.rules ?? []);
  assert.equal(gaps.filter(g => g.attrs.name === 'Speed').length, 0);
});

test('an import that grants its own size keeps it — the gap filler never overrides', () => {
  const own: RuleNode[] = [{ tag: 'grant', attrs: { name: 'ID_INTERNAL_SIZE_SMALL', type: 'Size' } }];
  const gaps = importedRaceGapRules({ Size: 'Medium', Vision: 'Normal' }, own);
  assert.deepEqual(gaps, []);
});

test('the ability and skill bonuses are NOT re-read from the prose — that is how a race gets +4 Str', () => {
  const draft = draftFor('ID_SAMPLE_RACE_1');
  assert.equal(draft.fields['Ability Scores'], '+2 Strength, +2 Intelligence or Wisdom');
  const gaps = importedRaceGapRules(draft.fields, draft.rules ?? []);
  assert.equal(gaps.filter(g => g.attrs.name === 'Strength').length, 0);
  assert.equal(gaps.filter(g => g.tag === 'select').length, 0);
});

// ── 3. Traits and the granted power ───────────────────────────────────────

test('the trait grants the racial power by internal id, and the power is in the pack', () => {
  assert.deepEqual(byId('ID_SAMPLE_TRAIT_1').rules,
    [{ tag: 'grant', attrs: { name: 'ID_SAMPLE_POWER_1', type: 'Racial Power' } }]);
  const power = draftFor('ID_SAMPLE_POWER_1');
  assert.equal(power.name, 'Quill Mending');
  assert.equal(power.powerUsage, 'Encounter');
  assert.equal(power.powerType, 'Utility');
  assert.equal(power.actionType, 'Minor Action');
  assert.equal(power.attackType, 'Ranged 5');
  assert.deepEqual(power.keywords, ['Healing', 'Radiant']);
  assert.equal(power.fields['Effect'], 'The target can spend a healing surge.');
  assert.equal(power.displayText, 'Quillfolk Racial Utility');
});

test("the second trait's statadd keeps its bonus type", () => {
  assert.deepEqual(byId('ID_SAMPLE_TRAIT_2').rules,
    [{ tag: 'statadd', attrs: { name: 'Saving Throws', value: '1', type: 'Racial' } }]);
});

test('narrative text between the tags becomes the description', () => {
  assert.equal(draftFor('ID_SAMPLE_RACE_1').description,
    'Quillfolk are tall, unhurried hill dwellers who wear their quills like a cloak.');
  assert.equal(draftFor('ID_SAMPLE_RACE_1').flavor, 'Patient hill folk with a crest of soft quills.');
});

// ── 4. Feat prerequisites ─────────────────────────────────────────────────

test('both the printed prerequisite and the machine one are kept', () => {
  const feat = draftFor('ID_SAMPLE_FEAT_1');
  assert.equal(feat.printPrereqs, 'Upland Quillfolk');
  // Before, only the printed line survived and the ids were dropped, so nothing inside the pack could be
  // resolved by id. `<Prereqs>` now rides in the fields beside it.
  assert.equal(feat.fields['_Prereqs'], 'ID_SAMPLE_RACE_1');
});

test("the feats are takeable on the Quillfolk and greyed on a dwarf — by name", () => {
  const vocab = { races: ['Upland Quillfolk'], features: ['ID_SAMPLE_RACE_1'] };
  const quillfolk = {
    level: 11, raceNames: ['Upland Quillfolk'], classNames: ['Paladin'],
    abilities: { Str: 16, Con: 14 }, trainedSkills: ['Endurance', 'Religion'],
    featureNames: ['ID_SAMPLE_RACE_1', 'Quill Mending'],
  };
  const dwarf = {
    level: 11, raceNames: ['Dwarf'], classNames: ['Fighter'],
    abilities: { Str: 18, Con: 16 }, trainedSkills: ['Endurance'], featureNames: [],
  };
  for (const id of ['ID_SAMPLE_FEAT_1', 'ID_SAMPLE_FEAT_2', 'ID_SAMPLE_FEAT_3']) {
    const printed = draftFor(id).printPrereqs;
    assert.equal(evaluatePrintedPrereqs(printed, quillfolk, vocab).eligible, true, `${id} takeable on the Quillfolk`);
    const no = evaluatePrintedPrereqs(printed, dwarf, vocab);
    assert.equal(no.eligible, false, `${id} greyed on the dwarf`);
    assert.ok(no.reasons[0].includes('Upland Quillfolk'), `${id} says why`);
  }
});

test('the machine prerequisite resolves by id too, once the pack vocabulary knows the id', () => {
  const vocab = { features: ['ID_SAMPLE_RACE_1'] };
  const held = { level: 1, featureNames: ['ID_SAMPLE_RACE_1'] };
  const notHeld = { level: 1, featureNames: [] as string[] };
  assert.equal(evaluatePrintedPrereqs('ID_SAMPLE_RACE_1', held, vocab).eligible, true);
  assert.equal(evaluatePrintedPrereqs('ID_SAMPLE_RACE_1', notHeld, vocab).eligible, false);
  // An id from outside the pack is unreadable, not a block — this checker must never refuse a feat over an
  // id it has never heard of.
  const blind = evaluatePrintedPrereqs('ID_FMP_FEAT_9999', notHeld);
  assert.equal(blind.eligible, true);
  assert.equal(blind.confidence, 'partial');
});

test("the level and skill clauses of Upland Endurance are real gates", () => {
  const printed = draftFor('ID_SAMPLE_FEAT_3').printPrereqs;
  const vocab = { races: ['Upland Quillfolk'] };
  const base = { raceNames: ['Upland Quillfolk'], classNames: ['Paladin'], trainedSkills: ['Endurance'] };
  assert.equal(evaluatePrintedPrereqs(printed, { ...base, level: 11 }, vocab).eligible, true);
  assert.deepEqual(evaluatePrintedPrereqs(printed, { ...base, level: 10 }, vocab).reasons, ['Requires 11th level']);
  assert.deepEqual(
    evaluatePrintedPrereqs(printed, { ...base, level: 11, trainedSkills: [] }, vocab).reasons,
    ['Requires Trained in Endurance'],
  );
});

// ── 5. The feat that adds a line to the race's power ──────────────────────

test("the <modify> feat's line reaches the racial power's card, labelled with the feat", () => {
  const rows = collectPowerTextAdditions(
    plan.map(p => ({ name: p.draft.name, rules: p.draft.rules ?? [] })));
  const hit = powerTextAdditionsFor(rows, { name: 'Quill Mending', id: 'ID_SAMPLE_POWER_1' });
  assert.equal(hit.length, 1);
  assert.equal(hit[0].label, 'Mending Stride');
  assert.equal(hit[0].text, 'The target can also shift 1 square as a free action.');
});

// ── 6. Round-trip: parse → draft is stable ────────────────────────────────

test('the draft is a pure function of the parsed element', () => {
  for (const el of parsed.elements) {
    assert.deepEqual(rawToHomebrewEntry(el), rawToHomebrewEntry(el));
  }
});

test('the verbatim XML is retained per element, for a future parser fix', () => {
  for (const el of parsed.elements) {
    assert.ok((el.sourceXml ?? '').includes(el.internalId), `${el.internalId} kept its source XML`);
  }
});
