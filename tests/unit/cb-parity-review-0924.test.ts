/**
 * The .dnd4e round trip after the 0.8.317 review of the CB-parity lane: a wizard's cantrips come across as the
 * Cantrips feature's answers (they were being dropped), a skill slot whose category the API cannot list takes
 * any skill (it was taking none), a background's class skill fits a class slot, a feature's own feat select
 * keeps its default and leaves the character's feats alone, and a refused read waits for the rate-limit
 * window instead of retrying into it.
 *
 * Run: node --import tsx --test tests/unit/cb-parity-review-0924.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { answerGrantsSelects, buildImportPayload, isInlinePowerCategory, parseDnd4eFile, type Dnd4eTreeChoice } from '../../packages/client/src/utils/importDnd4e.ts';
import { layoutElement, layoutLines, planTrainings, type BundleEntry, type LayoutConsumed, type LayoutInput } from '../../packages/client/src/export/dnd4eLayout.ts';
import { addSelectDefaults, resolveSkillCategories } from '../../packages/client/src/export/skillCategories.ts';
import { backoffWait, fetchWithBackoff } from '../../packages/client/src/utils/fetchBackoff.ts';
import { needsFiles } from './helpers/needs-files.ts';

const req = createRequire(import.meta.url);
const { DOMParser } = req('@xmldom/xmldom');
(globalThis as { DOMParser?: unknown }).DOMParser = DOMParser;

const child = (parentInternalId: string, internalId: string, name: string, parentType = 'Class Feature'): Dnd4eTreeChoice =>
  ({ type: 'Power', internalId, parentType, parentInternalId, index: 0, name, parentName: '' });

// ── Import: cantrips answer the Cantrips select ────────────────────────────────────────────────────────

test('a power select whose category is a tag takes the powers nested under its element when it is the only one', () => {
  const kids = [
    child('ID_FMP_CLASS_FEATURE_130', 'ID_FMP_POWER_1217', 'Ghost Sound'),
    child('ID_FMP_CLASS_FEATURE_130', 'ID_FMP_POWER_1225', 'Light'),
    child('ID_FMP_CLASS_FEATURE_130', 'ID_FMP_POWER_1227', 'Mage Hand'),
    child('ID_FMP_CLASS_FEATURE_130', 'ID_FMP_POWER_1930', 'Prestidigitation'),
  ];
  const open = [{ selectionType: 'Power', sourceEntryId: 'ID_FMP_CLASS_FEATURE_130', category: 'ID_FMP_CLASS_FEATURE_2870', count: 4 }];
  assert.deepEqual(answerGrantsSelects(kids, open), {
    'Power:ID_FMP_CLASS_FEATURE_130:0': 'ID_FMP_POWER_1217',
    'Power:ID_FMP_CLASS_FEATURE_130:1': 'ID_FMP_POWER_1225',
    'Power:ID_FMP_CLASS_FEATURE_130:2': 'ID_FMP_POWER_1227',
    'Power:ID_FMP_CLASS_FEATURE_130:3': 'ID_FMP_POWER_1930',
  });
  // Two power selects on one element: nesting cannot say which one a power answers, so neither is guessed.
  const two = [...open, { selectionType: 'Power', sourceEntryId: 'ID_FMP_CLASS_FEATURE_130', category: 'ID_OTHER_LIST', count: 1 }];
  assert.deepEqual(answerGrantsSelects(kids, two), {});
  // More powers than the select takes: nothing is answered.
  assert.deepEqual(answerGrantsSelects(kids, [{ ...open[0], count: 3 }]), {});
  // A Powers-step slot select is never answered here.
  assert.deepEqual(answerGrantsSelects(kids.slice(0, 1), [{ selectionType: 'Power', sourceEntryId: 'ID_FMP_CLASS_FEATURE_130', category: '$$CLASS,daily,1', count: 1 }]), {});
});

test('two single-pick selects of one type on one element are keyed by category, as InlineChoices keys them', () => {
  const kids = [child('ID_F', 'ID_P1', 'One'), child('ID_F', 'ID_P2', 'Two')];
  const open = [
    { selectionType: 'Power', sourceEntryId: 'ID_F', category: 'ID_P1|ID_P3', count: 1 },
    { selectionType: 'Power', sourceEntryId: 'ID_F', category: 'ID_P2|ID_P4', count: 1 },
  ];
  assert.deepEqual(answerGrantsSelects(kids, open), { 'Power:ID_F:ID_P1|ID_P3': 'ID_P1', 'Power:ID_F:ID_P2|ID_P4': 'ID_P2' });
});

test('isInlinePowerCategory follows InlineChoices: list and tag selects are inline, class usage slots are not', () => {
  assert.equal(isInlinePowerCategory('ID_FMP_CLASS_FEATURE_2870'), true);
  assert.equal(isInlinePowerCategory('ID_FMP_POWER_1|ID_FMP_POWER_2'), true);
  assert.equal(isInlinePowerCategory('$$NOT_CLASS,at-will,1'), true);
  assert.equal(isInlinePowerCategory('$$CLASS,at-will,1'), false);
  assert.equal(isInlinePowerCategory('$$CLASS,ID_INTERNAL_CATEGORY_UTILITY,2'), false);
  assert.equal(isInlinePowerCategory('ID_FMP_CLASS_4,at-will,1'), false);
  assert.equal(isInlinePowerCategory(''), false);
});

/** The live compendium's rules for the parents the Shadar-kai wizard's tree nests powers under. */
const PARENT_RULES: Record<string, Array<{ tag: string; attrs: Record<string, string> }>> = {
  ID_FMP_CLASS_FEATURE_130: [{ tag: 'select', attrs: { type: 'Power', number: '4', Category: 'ID_FMP_CLASS_FEATURE_2870' } }],
  ID_FMP_CLASS_FEATURE_771: [{ tag: 'grant', attrs: { name: 'ID_FMP_POWER_5596', type: 'Power' } }],
};

test('through the importer: the wizard save\'s cantrips are held for the Cantrips select, not dropped or slotted', needsFiles('tests/parity/files/ShadarKai_Wizard6.dnd4e'), async () => {
  const xml = readFileSync('tests/parity/files/ShadarKai_Wizard6.dnd4e', 'utf8');
  const names = new Map<string, string>();
  for (const m of xml.matchAll(/<RulesElement name="([^"]*)" type="([^"]*)" internal-id="([^"]*)"/g)) names.set(m[3], m[1]);
  const realFetch = globalThis.fetch;
  (globalThis as { fetch: unknown }).fetch = async (url: string, init?: { body?: string }) => {
    const u = String(url);
    if (u.includes('/api/interpreter/entry-bundles')) {
      const ids: string[] = JSON.parse(init?.body ?? '{}').ids ?? [];
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ entries: ids.map(id => ({ internalId: id, name: names.get(id) ?? id, rules: PARENT_RULES[id] ?? [] })) }) };
    }
    const m = /\/api\/entries\/([^/?]+)/.exec(u);
    if (m) {
      const id = decodeURIComponent(m[1]);
      if (!names.has(id)) return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) };
      const isPower = /_POWER_/.test(id);
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ entry: { id: `uuid-${id}`, internalId: id, name: names.get(id), className: 'Wizard', powerType: isPower ? 'Attack' : null, powerUsage: isPower ? 'At-Will' : null, level: isPower ? 1 : null, fields: {} } }) };
    }
    return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) };
  };
  try {
    const result = await buildImportPayload(parseDnd4eFile(xml));
    const cantrips = ['ID_FMP_POWER_1217', 'ID_FMP_POWER_1225', 'ID_FMP_POWER_1227', 'ID_FMP_POWER_1930'];
    const slotted = Object.values(result.payload.selectedPowers as Record<string, { internalId: string }>).map(p => p.internalId);
    for (const id of cantrips) assert.equal(slotted.includes(id), false, `${names.get(id)} is not a slot pick`);
    assert.deepEqual((result.heldAnswers ?? []).map(h => h.internalId).sort(), [...cantrips].sort());
    // The granted Wand of Accuracy power is neither a pick nor a candidate answer.
    assert.equal(slotted.includes('ID_FMP_POWER_5596'), false);
    assert.equal(result.grantsChildren.some(c => c.internalId === 'ID_FMP_POWER_5596'), false);
    // Once the builder emits the Cantrips select, the held powers are its answers.
    const answers = answerGrantsSelects(result.grantsChildren, [{ selectionType: 'Power', sourceEntryId: 'ID_FMP_CLASS_FEATURE_130', category: 'ID_FMP_CLASS_FEATURE_2870', count: 4 }]);
    assert.deepEqual(Object.values(answers).sort(), [...cantrips].sort());
  } finally {
    (globalThis as { fetch: unknown }).fetch = realFetch;
  }
});

// ── Export: skill categories ───────────────────────────────────────────────────────────────────────────

const HUMAN_BONUS_SKILL: BundleEntry = { internalId: 'ID_FMP_RACE_7', name: 'Human', elementType: 'Race', rules: [{ tag: 'select', attrs: { type: 'Skill Training', number: '1', Category: '$$CLASS' } }] };
const RANGER_CHOICE: BundleEntry = { internalId: 'ID_FMP_CLASS_5', name: 'Ranger', elementType: 'Class', rules: [
  { tag: 'select', attrs: { type: 'Skill Training', number: '1', Category: 'ID_FMP_CLASS_5 Choice' } },
  { tag: 'select', attrs: { type: 'Skill Training', number: '4', Category: 'ID_FMP_CLASS_5' } },
] };
const MULTICLASS_FEAT: BundleEntry = { internalId: 'ID_FMP_FEAT_X', name: 'Initiate', elementType: 'Feat', rules: [{ tag: 'select', attrs: { type: 'Skill Training', number: '1', Category: 'Rogue class' } }] };

function api(routes: Record<string, unknown>) {
  const asked: string[] = [];
  return { asked, getJson: async (path: string) => { asked.push(path); return path in routes ? routes[path] : null; } };
}

test('an empty class list is "any skill", not "no skill"; a Ranger\'s either-or reads the class pair', async () => {
  const { getJson } = api({
    '/api/interpreter/skill-options/ID_FMP_CLASS_908': { options: [], count: 0 },
    '/api/interpreter/skill-options/ID_FMP_CLASS_5': { options: ['Acrobatics', 'Athletics', 'Dungeoneering', 'Endurance', 'Heal', 'Nature', 'Perception', 'Stealth'].map(name => ({ name })), mandatoryPair: ['Dungeoneering', 'Nature'] },
  });
  const witch = await resolveSkillCategories(new Map([[HUMAN_BONUS_SKILL.internalId, HUMAN_BONUS_SKILL]]), { resolvedChoices: {}, classInternalId: 'ID_FMP_CLASS_908', getJson });
  assert.equal('$$CLASS' in witch, false, 'a Witch\'s $$CLASS stays unresolved (any skill)');
  const ranger = await resolveSkillCategories(new Map([[RANGER_CHOICE.internalId, RANGER_CHOICE]]), { resolvedChoices: {}, classInternalId: 'ID_FMP_CLASS_5', getJson });
  assert.deepEqual(ranger['ID_FMP_CLASS_5 Choice'], ['Dungeoneering', 'Nature']);
  // The plan puts Stealth in a class slot and Nature in the either-or slot.
  const plan = planTrainings([
    { key: 'r#0:0', category: 'ID_FMP_CLASS_5 Choice' },
    { key: 'r#1:0', category: 'ID_FMP_CLASS_5' }, { key: 'r#1:1', category: 'ID_FMP_CLASS_5' },
    { key: 'r#1:2', category: 'ID_FMP_CLASS_5' }, { key: 'r#1:3', category: 'ID_FMP_CLASS_5' },
  ], ['Stealth', 'Perception', 'Nature', 'Athletics', 'Heal'], ranger);
  assert.equal(plan.get('r#0:0'), 'Nature');
  assert.deepEqual([...plan.values()].sort(), ['Athletics', 'Heal', 'Nature', 'Perception', 'Stealth']);
});

test('a background\'s class skill and a racial trait\'s widen the character\'s own class list, not another class\'s', async () => {
  const { getJson } = api({
    '/api/interpreter/skill-options/ID_FMP_CLASS_4': { options: ['Athletics', 'Endurance', 'Heal', 'Intimidate', 'Streetwise'].map(name => ({ name })) },
    '/api/interpreter/skill-options/ID_FMP_CLASS_7': { options: ['Acrobatics', 'Stealth', 'Thievery'].map(name => ({ name })) },
    '/api/builder/classes': [{ internalId: 'ID_FMP_CLASS_7', name: 'Rogue' }],
  });
  const fighter: BundleEntry = { internalId: 'ID_FMP_CLASS_4', name: 'Fighter', elementType: 'Class', rules: [{ tag: 'select', attrs: { type: 'Skill Training', number: '3', Category: 'ID_FMP_CLASS_4' } }] };
  const cats = await resolveSkillCategories(new Map([[fighter.internalId, fighter], [MULTICLASS_FEAT.internalId, MULTICLASS_FEAT], [HUMAN_BONUS_SKILL.internalId, HUMAN_BONUS_SKILL]]), {
    resolvedChoices: { 'Background Skill:Perception': 'class', 'Background Skill:History': 'bonus' },
    classInternalId: 'ID_FMP_CLASS_4', universalClassSkills: new Set(['Dungeoneering']), getJson,
  });
  assert.ok(cats.ID_FMP_CLASS_4!.includes('Perception'), 'the background widened the class list');
  assert.ok(cats.ID_FMP_CLASS_4!.includes('Dungeoneering'), 'the racial trait widened it too');
  assert.equal(cats.ID_FMP_CLASS_4!.includes('History'), false, 'a +2 bonus background skill is not a class skill');
  assert.ok(cats.$$CLASS!.includes('Perception'));
  assert.deepEqual(cats['Rogue class'], ['Acrobatics', 'Stealth', 'Thievery']);
});

test('a classes read that is not a list (the rate-limit JSON) leaves the category open instead of throwing', async () => {
  const { getJson } = api({ '/api/builder/classes': { statusCode: 429, error: 'Too Many Requests' } });
  const cats = await resolveSkillCategories(new Map([[MULTICLASS_FEAT.internalId, MULTICLASS_FEAT]]), { resolvedChoices: {}, classInternalId: null, getJson });
  assert.equal('Rogue class' in cats, false);
  const throwing = await resolveSkillCategories(new Map([[MULTICLASS_FEAT.internalId, MULTICLASS_FEAT]]), { resolvedChoices: {}, classInternalId: null, getJson: async () => { throw new Error('offline'); } });
  assert.deepEqual(throwing, {});
});

// ── Export: the layout ────────────────────────────────────────────────────────────────────────────────

function input(entries: BundleEntry[], extra: Partial<LayoutInput> = {}): LayoutInput {
  return {
    entries: new Map(entries.map(e => [e.internalId, e])), choices: {}, nameOf: () => undefined,
    atWills: [], chosenTrainings: [], feats: [], extraLanguages: [], raceAbilityBonuses: [], classBuild: null, ...extra,
  };
}

test('Ritual Casting writes its default feat and leaves the character\'s first feat where it is', async () => {
  const ritualCasting: BundleEntry = { internalId: 'ID_FMP_CLASS_FEATURE_683', name: 'Ritual Casting', elementType: 'Class Feature', rules: [{ tag: 'select', attrs: { type: 'Feat', number: '1', default: 'Ritual Caster', Category: 'Ritual Casting' } }] };
  const entries = new Map([[ritualCasting.internalId, ritualCasting]]);
  await addSelectDefaults(entries, { getJson: async (p: string) => (p.includes('Ritual%20Caster') ? { items: [{ entry: { internalId: 'ID_FMP_FEAT_159', name: 'Ritual Caster' } }] } : null) });
  assert.equal(entries.get('ID_FMP_FEAT_159')?.name, 'Ritual Caster');
  const wotw = { name: 'Warrior of the Wild', internalId: 'ID_FMP_FEAT_1' };
  const inp = input([...entries.values()], { feats: [wotw] });
  const consumed: LayoutConsumed = { atWills: new Set(), trainings: new Set(), feats: new Set() };
  assert.deepEqual(layoutLines(layoutElement(ritualCasting.internalId, inp, consumed)), ['Feat: Ritual Caster']);
  assert.equal(consumed.feats.size, 0, 'the scheduled feat stays at its level');
  // Without the default in hand the slot is the builder's to fill, still not the character's feat.
  const bare = input([ritualCasting], { feats: [wotw] });
  assert.deepEqual(layoutLines(layoutElement(ritualCasting.internalId, bare)), ['(placeholder)']);
});

test('the same element laid out twice gets a slot key per appearance, so both trainings are planned', () => {
  const feat: BundleEntry = { internalId: 'ID_F', name: 'Skill Feat', elementType: 'Feat', rules: [{ tag: 'select', attrs: { type: 'Skill Training', number: '1' } }] };
  const holder: BundleEntry = { internalId: 'ID_H', name: 'Holder', elementType: 'Class', rules: [{ tag: 'grant', attrs: { name: 'ID_F', type: 'Feat' } }] };
  const inp = input([feat, holder], { chosenTrainings: ['Arcana', 'History'] });
  const dry: LayoutConsumed = { atWills: new Set(), trainings: new Set(), feats: new Set(), skillSlots: [] };
  layoutElement('ID_H', inp, dry);
  layoutElement('ID_F', inp, dry);
  const keys = (dry.skillSlots ?? []).map(s => s.key);
  assert.equal(new Set(keys).size, 2, `distinct keys: ${keys.join(', ')}`);
  inp.trainingPlan = planTrainings(dry.skillSlots ?? [], inp.chosenTrainings);
  const real: LayoutConsumed = { atWills: new Set(), trainings: new Set(), feats: new Set() };
  const lines = [...layoutLines(layoutElement('ID_H', inp, real)), ...layoutLines(layoutElement('ID_F', inp, real))];
  assert.deepEqual(lines.filter(l => l.includes('Skill Training')).map(l => l.trim()).sort(), ['Skill Training: Arcana', 'Skill Training: History']);
});

test('a power pick our data does not know is the empty slot, not a guess and not the unknown id', () => {
  const f: BundleEntry = { internalId: 'ID_F', name: 'Boon', elementType: 'Class Feature', rules: [{ tag: 'select', attrs: { type: 'Power', number: '1', Category: 'ID_P1|ID_P2' } }] };
  const inp = input([f], { choices: { 'Power:ID_F': 'ID_NOT_OURS' }, atWills: [{ name: 'Guess', internalId: 'ID_GUESS', powerType: 'Utility' }] });
  assert.deepEqual(layoutLines(layoutElement('ID_F', inp)), ['(placeholder)']);
});

// ── Backoff ───────────────────────────────────────────────────────────────────────────────────────────

const res = (status: number, retryAfter?: string) => ({ status, ok: status < 400, headers: { get: (h: string) => (h.toLowerCase() === 'retry-after' ? retryAfter ?? null : null) } }) as unknown as Response;

test('the wait honours Retry-After up to the one-minute window and adds a little jitter', () => {
  assert.equal(backoffWait(res(429, '45'), 0, [2000], () => 0), 45_000);
  assert.equal(backoffWait(res(429, '600'), 0, [2000], () => 0), 60_000);
  assert.equal(backoffWait(res(429), 1, [2000, 6000], () => 0.5), 6_500);
  assert.equal(backoffWait(res(503), 5, [2000, 6000], () => 0), 6_000, 'past the list, the last delay');
});

test('fetchWithBackoff retries a refused read with the fetch it is given, checking in before each retry', async () => {
  const seen: number[] = [];
  let calls = 0;
  const fetchImpl = (async () => { calls++; return calls < 3 ? res(429, '0.001') : res(200); }) as unknown as typeof fetch;
  const out = await fetchWithBackoff('/x', undefined, { delaysMs: [1, 1, 1], fetchImpl, beforeRetry: () => seen.push(calls) });
  assert.equal(out.status, 200);
  assert.equal(calls, 3);
  assert.deepEqual(seen, [1, 2]);
});

// ── The merge with lane B1: the store's recorded bonus picks pin their slots ─────────────────────────────

test('a recorded bonus skill pins its slot; the plan matches the rest around it', () => {
  const plan = planTrainings([
    { key: 'race#0:0', category: '$$CLASS', pinned: 'History' },
    { key: 'class#0:0', category: 'ID_C' }, { key: 'class#0:1', category: 'ID_C' },
  ], ['Diplomacy', 'History', 'Insight'], { ID_C: ['Diplomacy', 'History', 'Insight'] });
  assert.equal(plan.get('race#0:0'), 'History');
  assert.deepEqual([plan.get('class#0:0'), plan.get('class#0:1')].sort(), ['Diplomacy', 'Insight']);
  // A pin naming a skill that is not trained is ignored.
  const stale = planTrainings([{ key: 'race#0:0', category: '$$CLASS', pinned: 'Religion' }], ['Arcana']);
  assert.equal(stale.get('race#0:0'), 'Arcana');
});

test('the layout carries the record into the plan (Human Bonus Skill = History, as the offline builder wrote it)', () => {
  const bonusSkill: BundleEntry = { internalId: 'ID_TRAIT_BONUS_SKILL', name: 'Bonus Skill', elementType: 'Racial Trait', rules: [{ tag: 'select', attrs: { type: 'Skill Training', number: '1', Category: '$$CLASS' } }] };
  const cls: BundleEntry = { internalId: 'ID_CLS', name: 'Witch', elementType: 'Class', rules: [{ tag: 'select', attrs: { type: 'Skill Training', number: '2', Category: '$$CLASS' } }] };
  const inp = input([bonusSkill, cls], { chosenTrainings: ['Diplomacy', 'Dungeoneering', 'History'], choices: { 'Skill Training:ID_TRAIT_BONUS_SKILL': 'History' } });
  const dry: LayoutConsumed = { atWills: new Set(), trainings: new Set(), feats: new Set(), skillSlots: [] };
  layoutElement('ID_CLS', inp, dry);
  layoutElement('ID_TRAIT_BONUS_SKILL', inp, dry);
  inp.trainingPlan = planTrainings(dry.skillSlots ?? [], inp.chosenTrainings);
  const real: LayoutConsumed = { atWills: new Set(), trainings: new Set(), feats: new Set() };
  const classLines = layoutLines(layoutElement('ID_CLS', inp, real));
  const traitLines = layoutLines(layoutElement('ID_TRAIT_BONUS_SKILL', inp, real));
  assert.deepEqual(traitLines, ['Skill Training: History']);
  assert.deepEqual(classLines.sort(), ['Skill Training: Diplomacy', 'Skill Training: Dungeoneering']);
});
