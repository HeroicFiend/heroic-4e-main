/**
 * The construction-tree layout (packages/client/src/export/dnd4eLayout.ts) against a save the offline
 * Character Builder wrote itself: tests/parity/files/CB_Gold_L25_Witch.dnd4e (Quick Character → Auto Build,
 * Human Witch 25, saved by the builder on 2026-09-21). The fixtures under tests/data/cb/ are the interpreter
 * bundles for the same race/class/path/destiny and the choices the real "Matrix witch auto L25" character
 * carries — the character whose export the builder half-loaded (race and class dropped, HP 21) before this.
 *
 * The contract: an element's children are its Grants block and then ONE CHILD PER SELECT RULE in rule
 * order — the chosen element or a placeholder — and a chosen option nests under the element that offered
 * it. Names of the picks differ between the auto-built golden and our character; the SHAPE (types in
 * order, placeholder counts, nesting) must not.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { layoutElement, layoutLines, type BundleEntry, type LayoutInput } from '../../packages/client/src/export/dnd4eLayout.ts';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const bundle = JSON.parse(readFileSync(here('../data/cb/witch25-bundle.json'), 'utf8')) as Record<string, BundleEntry>;
const choicesFile = JSON.parse(readFileSync(here('../data/cb/witch25-choices.json'), 'utf8')) as {
  resolvedChoices: Record<string, { v: string }>;
  activePowerSelectionKeys: Array<[string, string]>;
  trainedSkillNames: string[];
};
const golden = readFileSync(here('../parity/files/CB_Gold_L25_Witch.dnd4e'), 'utf8');

function input(): LayoutInput {
  const choices: Record<string, string> = {};
  for (const [k, { v }] of Object.entries(choicesFile.resolvedChoices)) choices[k] = v;
  const atWills = choicesFile.activePowerSelectionKeys
    .filter(([k]) => k.startsWith('At-Will:'))
    .sort((a, b) => Number(a[0].split(':')[1]) - Number(b[0].split(':')[1]))
    .map(([, name], i) => ({ name, internalId: `ID_FMP_POWER_${1000 + i}` }));
  return {
    entries: new Map(Object.entries(bundle)),
    choices,
    nameOf: (id) => bundle[id]?.name,
    atWills,
    // Arcana is granted by the class (not a pick); the three the class asks for plus the Human bonus one.
    chosenTrainings: ['Nature', 'Insight', 'Bluff', 'Intimidate'],
    feats: [{ name: 'Aberrant Mark of Contagion', internalId: 'ID_FMP_FEAT_1367' }, { name: 'Aberrant Mark of Madness', internalId: 'ID_FMP_FEAT_1368' }],
    extraLanguages: [],
    raceAbilityBonuses: ['Intelligence'],
    classBuild: null,
    className: 'Witch',
  };
}

/** `type: name` lines of one element's subtree out of a real save, same rendering as layoutLines. */
function goldenLines(type: string): string[] {
  // The construction tree follows </CharacterSheet>; the tally before it lists the same elements flat.
  const s = golden.slice(golden.indexOf('</CharacterSheet>'));
  const re = /<(\/?)RulesElement([^>]*?)(\/?)>/g;
  const out: string[] = [];
  let depth = 0, on = false, base = 0;
  for (const m of s.matchAll(re)) {
    const [, close, attrs, selfc] = m;
    if (close) { depth--; if (on && depth <= base) return out; continue; }
    const name = /name="([^"]*)"/.exec(attrs)?.[1] ?? '';
    const t = /type="([^"]*)"/.exec(attrs)?.[1] ?? '';
    if (!on && t === type) { on = true; base = depth; }
    else if (on && t !== 'Proficiency') out.push('  '.repeat(depth - base - 1) + (t || name ? `${t}: ${name}` : '(placeholder)'));
    if (!selfc) depth++;
  }
  return out;
}

/** Shape only: the type of each line and its depth, names dropped. */
const shape = (lines: string[]) => lines.map(l => l.replace(/: .*$/, ''));

test('the Witch class lays out as the builder wrote it: Grants, then two at-wills, then three trainings, no Build', () => {
  const node = layoutElement('ID_FMP_CLASS_908', input());
  const kids = node.children.map(c => c.type || '(placeholder)');
  assert.deepEqual(kids, ['Grants', 'Power', 'Power', 'Skill Training', 'Skill Training', 'Skill Training']);
  assert.equal(node.children[1].name, 'Arc Lightning');
  assert.equal(node.children[2].name, 'Beast Switch');
  // The third at-will is the Human's bonus, and it must NOT take a class slot.
  assert.ok(!node.children.some(c => c.name === 'Beguiling Strands'));
});

test('a chosen class-feature option nests under the feature that offered it (Moon Coven → Dark Moon Coven)', () => {
  const node = layoutElement('ID_FMP_CLASS_908', input());
  const grants = node.children[0];
  const coven = grants.children.find(c => c.name === 'Moon Coven')!;
  assert.ok(coven, 'Moon Coven is a granted class feature');
  assert.equal(coven.children.length, 1);
  assert.equal(coven.children[0].name, 'Dark Moon Coven');
  assert.equal(coven.children[0].type, 'Class Feature');
});

test("the Human lays out as the builder wrote it: the bonus at-will under Human Power Selection → Bonus At-Will Power, the bonus skill and feat under their traits, six-slot Bonus Skill with placeholders", () => {
  const inp = input();
  const consumed = { atWills: new Set<never>(), trainings: new Set<string>(), feats: new Set<never>() } as unknown as Parameters<typeof layoutElement>[2];
  layoutElement('ID_FMP_CLASS_908', inp, consumed); // the class claims its picks first, as the exporter does
  const node = layoutElement('ID_FMP_RACE_7', inp, consumed);
  assert.deepEqual(node.children.map(c => c.type || '(placeholder)'), ['Grants', 'Race Ability Bonus', '(placeholder)']);
  const grants = node.children[0];
  const byName = (n: string) => grants.children.find(c => c.name === n)!;
  const sel = byName('Human Power Selection');
  assert.equal(sel.children.length, 1);
  assert.equal(sel.children[0].name, 'Bonus At-Will Power');
  assert.equal(sel.children[0].children[0]?.name, 'Beguiling Strands', 'the third at-will sits under the bonus trait');
  const bonusSkill = byName('Bonus Skill');
  assert.equal(bonusSkill.children.length, 6, 'six gated selects → six slots');
  assert.equal(bonusSkill.children.filter(c => !c.type).length, 5, 'five placeholders, as in the golden save');
  const bonusFeat = byName('Bonus Feat');
  assert.equal(bonusFeat.children[0]?.type, 'Feat');
  assert.equal(node.children[1].name, 'Intelligence');
});

test('shape parity with the golden save: Class subtree', () => {
  const ours = shape(layoutLines(layoutElement('ID_FMP_CLASS_908', input())));
  const theirs = shape(goldenLines('Class'));
  // The golden character's picks differ (a Full Moon Coven whose grants the builder wrote out, Witch's
  // Familiar's feat, the cantrips' three powers); compare the class's OWN slot sequence after Grants.
  const afterGrants = (lines: string[]) => lines.filter(l => !l.startsWith('  '));
  assert.deepEqual(afterGrants(ours), afterGrants(theirs));
});

test('shape parity with the golden save: Race subtree', () => {
  const inp = input();
  const consumed = { atWills: new Set<never>(), trainings: new Set<string>(), feats: new Set<never>() } as unknown as Parameters<typeof layoutElement>[2];
  layoutElement('ID_FMP_CLASS_908', inp, consumed);
  const ours = shape(layoutLines(layoutElement('ID_FMP_RACE_7', inp, consumed)));
  const theirs = shape(goldenLines('Race'));
  const top = (lines: string[]) => lines.filter(l => !l.startsWith('  '));
  // Golden: Grants, Race Ability Bonus, Language (the auto-build picked one); ours has no extra language,
  // so its select is a placeholder. Both are a select answer in the same slot.
  assert.deepEqual(top(ours).map(l => l === '(placeholder)' ? 'Language' : l), top(theirs));
  const traitsOf = (lines: string[]) => lines.filter(l => /^  Racial Trait/.test(l));
  assert.deepEqual(traitsOf(ours), traitsOf(theirs));
});

test('a select we cannot answer is a placeholder, never an invented element', () => {
  const inp = input();
  inp.atWills = [];
  inp.chosenTrainings = [];
  inp.feats = [];
  const node = layoutElement('ID_FMP_CLASS_908', inp);
  assert.deepEqual(node.children.slice(1).map(c => c.type), ['', '', '', '', '']);
});
