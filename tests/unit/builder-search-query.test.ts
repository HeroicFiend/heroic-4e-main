/**
 * Builder search grammar (4e Discord 2026-09-21):
 * words match independently, -word excludes, "quoted" is a phrase,
 * a OR b is either; highlight ranges for the shown cards.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import {
  parseSearch, matchesSearch, highlightTerms, findHighlightRanges, isEmptySearch, stripTags,
} from '../../packages/client/src/utils/searchQuery.ts';

const twinStrike = ['Twin Strike', ['Martial', 'Weapon'], 'Standard Action', 'At-Will',
  'Hit: 1[W] damage. Effect: the target is dazed until the end of your next turn.'];
const beastStrike = ['Beast Strike', ['Beast', 'Martial'], 'Encounter',
  'Hit: your beast companion deals damage until the end of the encounter.'];
const encounterPower = ['Disruptive Strike', ['Martial'], 'Encounter',
  'Effect: the enemy takes a -4 penalty until the end of your next turn.'];

test('multiple words match independently across fields (AND)', () => {
  assert.equal(matchesSearch('encounter end', encounterPower), true);
  assert.equal(matchesSearch('end encounter', encounterPower), true);
  assert.equal(matchesSearch('encounter end', twinStrike), false, 'no "encounter" on an at-will');
  assert.equal(matchesSearch('ENCOUNTER   End', beastStrike), true);
});

test('a leading minus excludes entries that mention the word anywhere', () => {
  assert.equal(matchesSearch('-beast', beastStrike), false);
  assert.equal(matchesSearch('-beast', twinStrike), true);
  assert.equal(matchesSearch('strike -beast', twinStrike), true);
  assert.equal(matchesSearch('strike -beast', beastStrike), false);
  assert.equal(matchesSearch('-"beast companion"', beastStrike), false);
  assert.equal(matchesSearch('-"beast rider"', beastStrike), true);
});

test('a quoted phrase still matches as a phrase', () => {
  assert.equal(matchesSearch('"end of your next turn"', twinStrike), true);
  assert.equal(matchesSearch('"your end"', twinStrike), false);
  assert.equal(matchesSearch('"strike martial"', twinStrike), false, 'phrases never span two fields');
  assert.equal(matchesSearch('“end of the encounter”', beastStrike), true, 'curly quotes');
  assert.equal(matchesSearch('"end of the', beastStrike), true, 'unterminated quote runs to the end');
});

test('OR (capitals, between two terms) matches either; binds tighter than AND', () => {
  assert.equal(matchesSearch('dazed OR penalty', twinStrike), true);
  assert.equal(matchesSearch('dazed OR penalty', encounterPower), true);
  assert.equal(matchesSearch('dazed OR penalty', beastStrike), false);
  assert.equal(matchesSearch('dazed OR penalty encounter', twinStrike), false);
  assert.equal(matchesSearch('dazed OR penalty encounter', encounterPower), true);
  // lowercase "or" is just a word
  assert.deepEqual(parseSearch('fire or cold').groups.length, 3);
  // a dangling OR is the word "or"
  assert.deepEqual(parseSearch('OR fire').groups.map(g => g.map(t => t.text)), [['or'], ['fire']]);
  assert.deepEqual(parseSearch('fire OR -cold').groups.map(g => g.map(t => t.text)), [['fire'], ['or']]);
});

test('empty and degenerate queries match everything / behave sanely', () => {
  assert.equal(isEmptySearch(parseSearch('   ')), true);
  assert.equal(matchesSearch('', twinStrike), true);
  assert.equal(matchesSearch('half-elf', ['Half-Elf Versatility']), true, 'inner hyphen is not a minus');
  assert.equal(matchesSearch('-', ['a - b']), true, 'a bare minus is a literal');
  assert.equal(matchesSearch('dazed', [null, undefined, '', 'Dazed']), true);
});

test('stripTags drops markup before matching', () => {
  assert.equal(matchesSearch('"dazed until"', [stripTags('the target is <b>dazed</b>\n until')]), true,
    'whitespace runs fold so a phrase spans a stripped tag');
  assert.equal(matchesSearch('dazed until', [stripTags('the target is <b>dazed</b> until')]), true);
});

test('highlight terms are the positive words and phrases, longest first', () => {
  assert.deepEqual(highlightTerms('dazed -beast "end of your"'), ['end of your', 'dazed']);
  assert.deepEqual(highlightTerms('fire OR cold'), ['fire', 'cold']);
  assert.deepEqual(highlightTerms('-beast'), []);
});

test('highlight ranges are case-insensitive and non-overlapping', () => {
  assert.deepEqual(findHighlightRanges('Dazed and dazed', ['dazed']), [[0, 5], [10, 15]]);
  assert.deepEqual(findHighlightRanges('end of your turn', ['end of your', 'end']), [[0, 11]]);
  assert.deepEqual(findHighlightRanges('nothing', ['dazed']), []);
  assert.deepEqual(findHighlightRanges('', ['x']), []);
});

test('a minus before a digit is a number, not an exclusion', () => {
  assert.equal(matchesSearch('-4', encounterPower), true);
  assert.equal(matchesSearch('-4 penalty', encounterPower), true);
  assert.equal(matchesSearch('-4 penalty', twinStrike), false);
  assert.deepEqual(parseSearch('-2 penalty').exclude, []);
});

test('one-character terms filter but are never painted', () => {
  assert.deepEqual(highlightTerms('a'), []);
  assert.deepEqual(highlightTerms('a dazed'), ['dazed']);
});
