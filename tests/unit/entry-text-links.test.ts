import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLinkIndex, linkText, linkDescription, phrasesFor, isPlainTextDescription,
} from '../../packages/client/src/utils/entryTextLinks.ts';

/**
 * In-text entry links (Discord #site-help).
 *
 * The fixture is the live Fey Beast Tamer Starting Feature
 * (/api/entries/7230b29c-4d8f-42b1-ae7d-df56f37d8675) with its real
 * relationship list: the four companion class features, plus the theme that
 * grants the feature. The guard these tests exist for is the NEGATIVE one —
 * nothing outside the relationship set may ever become a link.
 */

const FBT_TEXT =
  'Choose one of the following creatures: blink dog, displacer beast, fey panther, '
  + 'or young owlbear. You gain it as your fey beast companion.';

const FBT_RELS = [
  { id: 'c-blink', name: 'Fey Beast Tamer Companion (Blink Dog)', category: 'class-feature' },
  { id: 'c-displacer', name: 'Fey Beast Tamer Companion (Displacer Beast)', category: 'class-feature' },
  { id: 'c-panther', name: 'Fey Beast Tamer Companion (Fey Panther)', category: 'class-feature' },
  { id: 'c-owlbear', name: 'Fey Beast Tamer Companion (Young Owlbear)', category: 'class-feature' },
  { id: 'theme-915', name: 'Fey Beast Tamer', category: 'theme' },
];

function linked(segments: ReturnType<typeof linkText>) {
  return segments.filter(s => s.target).map(s => [s.text, s.target!.id]);
}

test('the four creature names in the Fey Beast Tamer text become links', () => {
  const index = buildLinkIndex(FBT_RELS);
  const segs = linkText(FBT_TEXT, index);
  assert.deepEqual(linked(segs), [
    ['blink dog', 'c-blink'],
    ['displacer beast', 'c-displacer'],
    ['fey panther', 'c-panther'],
    ['young owlbear', 'c-owlbear'],
  ]);
  // Nothing is lost or duplicated in the rebuild.
  assert.equal(segs.map(s => s.text).join(''), FBT_TEXT);
});

test('a parenthetical qualifier is what the sentence actually says', () => {
  // The entry is "Fey Beast Tamer Companion (Blink Dog)"; the text says
  // "blink dog". Both the full name and the qualifier index to it.
  const p = phrasesFor('Fey Beast Tamer Companion (Blink Dog)');
  assert.ok(p.includes('blink dog'));
  assert.ok(p.includes('fey beast tamer companion (blink dog)'));
});

test('a levelled companion name reduces to the creature', () => {
  const p = phrasesFor('Fey Beast Companion: Blink Dog 12');
  assert.ok(p.includes('blink dog'), 'level suffix not stripped');
  assert.ok(p.includes('blink dog 12'));
});

test('nothing outside the relationship set is linked', () => {
  const index = buildLinkIndex(FBT_RELS);
  const text = 'Your companion shares your healing surge total. A displacer beast is a fey panther\'s rival.';
  const segs = linkText(text, index);
  // "healing surge", "companion", "total" are rules words with entries of
  // their own in the corpus — none of them is related to THIS entry.
  const ids = linked(segs).map(([, id]) => id);
  assert.deepEqual(ids.sort(), ['c-displacer', 'c-panther']);
});

test('an ambiguous phrase links to neither entry', () => {
  // Two related entries both answering to "blink dog": no way to be right.
  const index = buildLinkIndex([
    { id: 'a', name: 'Fey Beast Tamer Companion (Blink Dog)', category: 'class-feature' },
    { id: 'b', name: 'Something Else (Blink Dog)', category: 'companion' },
  ]);
  assert.equal(index.get('blink dog'), null);
  assert.deepEqual(linked(linkText('a blink dog appears', index)), []);
});

test('the same entry claiming a phrase twice is not ambiguous', () => {
  const index = buildLinkIndex([
    { id: 'a', name: 'Blink Dog 1', category: 'companion' },
    { id: 'a', name: 'Blink Dog 1', category: 'companion' },
  ]);
  assert.equal(index.get('blink dog')?.id, 'a');
});

test('a one-word qualifier never becomes a link', () => {
  // "Dog (Insight)", "Earth Elementalist (Fire)", "Shield Proficiency
  // (Heavy)", "Armor Proficiency (Hide)" — a corpus run found these were
  // 5% of all links. A DERIVED phrase now has to be at least two words;
  // the entry's own name may still be one.
  const index = buildLinkIndex([
    { id: 'dog', name: 'Dog (Insight)', category: 'companion' },
    { id: 'ee', name: 'Earth Elementalist (Fire)', category: 'class-feature' },
    { id: 'sp', name: 'Shield Proficiency (Heavy)', category: 'feat' },
    { id: 'ap', name: 'Armor Proficiency (Hide)', category: 'feat' },
  ]);
  const text = 'Make an Insight check, take fire damage, wear a heavy shield or hide armor.';
  assert.deepEqual(linked(linkText(text, index)), []);
  // The full names are still indexed and still link.
  assert.deepEqual(
    linked(linkText('Take Shield Proficiency (Heavy) at level 1.', index)),
    [['Shield Proficiency (Heavy)', 'sp']],
  );
});

test('a two-word qualifier still links — the four creatures', () => {
  const index = buildLinkIndex(FBT_RELS);
  assert.equal(linked(linkText(FBT_TEXT, index)).length, 4);
});

test('a qualifier repeating the page\'s own name is a provenance tag', () => {
  // On the Avenger class page, "Heaven's Favor (Avenger)" tags the power
  // as an avenger power — it does not make every "avenger" in the text
  // that power. Same shape as "Trance (Drow)" on Drow and "Hidden
  // Reserves (Arena Champion)" on Arena Champion.
  const rels = [
    { id: 'hf', name: "Heaven's Favor (Avenger)", category: 'power' },
    { id: 'blink', name: 'Fey Beast Tamer Companion (Blink Dog)', category: 'class-feature' },
  ];
  const index = buildLinkIndex(rels, 'self', 'Avenger');
  assert.deepEqual(linked(linkText('An avenger strikes with a blink dog.', index)),
    [['blink dog', 'blink']]);
  // Two words is not enough on its own.
  const arena = buildLinkIndex(
    [{ id: 'hr', name: 'Hidden Reserves (Arena Champion)', category: 'power' }],
    'self', 'Arena Champion',
  );
  assert.deepEqual(linked(linkText('Every arena champion knows this.', arena)), []);
  // Without the page's name there is nothing to compare against.
  assert.equal(phrasesFor("Heaven's Favor (Avenger)").includes('avenger'), false,
    'one-word qualifier leaked in regardless');
});

test('rules vocabulary never links, however it is related', () => {
  const index = buildLinkIndex([
    { id: 'shield', name: 'Shield', category: 'power' },
    { id: 'ap', name: 'Action', category: 'glossary' },
    { id: 'hs', name: 'Healing Surge', category: 'glossary' },
  ]);
  const segs = linkText('You gain a shield bonus, take an action, and spend a healing surge.', index);
  assert.deepEqual(linked(segs), []);
});

test('the entry never links to itself', () => {
  const index = buildLinkIndex(
    [{ id: 'self', name: 'Displacer Beast', category: 'companion' }, ...FBT_RELS],
    'self',
  );
  assert.deepEqual(linked(linkText('the displacer beast blinks', index)).map(([, id]) => id), ['c-displacer']);
});

test('only the first occurrence of a target is linked', () => {
  const index = buildLinkIndex(FBT_RELS);
  const segs = linkText('A blink dog blinks; the blink dog blinks again.', index);
  assert.equal(linked(segs).length, 1);
});

test('the longest matching phrase wins', () => {
  const index = buildLinkIndex([
    { id: 'young', name: 'Fey Beast Tamer Companion (Young Owlbear)', category: 'class-feature' },
    { id: 'old', name: 'Owlbear Rage', category: 'power' },
  ]);
  const segs = linkText('choose a young owlbear', index);
  assert.deepEqual(linked(segs), [['young owlbear', 'young']]);
});

test('word boundaries keep a phrase out of the middle of a word', () => {
  const index = buildLinkIndex([{ id: 'dog', name: 'Blink Dogma', category: 'power' }]);
  assert.deepEqual(linked(linkText('the blink dogmatic approach', index)), []);
});

test('the CR-separated description comes back as paragraphs', () => {
  // The same run-on cause as the companion blocks: paragraphs separated by
  // a bare CR (and sometimes a tab) that HTML collapses to one space.
  const desc = FBT_TEXT + '\r\tYour fey beast companion is considered an ally.'
    + '\r\tIf you die, your blink dog retreats into the Feywild.';
  const paras = linkDescription(desc, buildLinkIndex(FBT_RELS));
  assert.equal(paras.length, 3);
  assert.equal(paras[1].map(s => s.text).join(''), 'Your fey beast companion is considered an ally.');
  // First-occurrence-only is per paragraph call, so the later mention in a
  // different paragraph still links.
  assert.equal(linked(paras[2]).length, 1);
});

test('entities decode — interpolated text does not do it for you', () => {
  const paras = linkDescription('Sting &amp; Slash &nbsp;works&#39;.', buildLinkIndex([]));
  assert.equal(paras[0].map(s => s.text).join(''), "Sting & Slash  works'.");
});

test('descriptions carrying markup are left to v-html', () => {
  assert.equal(isPlainTextDescription('Choose one of the following creatures.'), true);
  assert.equal(isPlainTextDescription('<h1 class="monster">Orc</h1>'), false);
  assert.equal(isPlainTextDescription(null), false);
  assert.equal(isPlainTextDescription(''), false);
});

test('an empty relationship set leaves the text untouched', () => {
  const segs = linkText(FBT_TEXT, buildLinkIndex([]));
  assert.deepEqual(segs, [{ text: FBT_TEXT }]);
});
