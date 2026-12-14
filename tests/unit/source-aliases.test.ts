/**
 * Source-book aliases (4e Discord 2026-09-22): the DMG poisons are
 * filed under the bare source name "DMG", which has no book type and so sat
 * in the Sources modal's "Other" group — they only showed with "Other" on.
 * Shorthand rows now follow the book they name.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { aliasTargets, aliasesByBook, expandDisabledSources, sourceBookExcluded } from '../../packages/client/src/utils/sourceAliases.ts';

// 0.8.323 (Discord): the client-side backstop of the Sources filter — the server's rule again, on a list
// already in hand. An entry printed in several books goes only when every one of them is off.
test('sourceBookExcluded: every printed book off hides the entry; any one on keeps it; no filter keeps everything', () => {
  const off = new Set(['Dragon Magazine 366', 'Dragon Magazine 372']);
  assert.equal(sourceBookExcluded('Dragon Magazine 372', off), true);
  assert.equal(sourceBookExcluded('Dragon Magazine Annual 2009,Dragon Magazine 366', off), false, 'the Annual is still on');
  assert.equal(sourceBookExcluded('Dragon Magazine 366, Dragon Magazine 372', off), true, 'spaces after the comma do not matter');
  assert.equal(sourceBookExcluded("Player's Handbook", off), false);
  assert.equal(sourceBookExcluded('', off), false, 'an entry with no source is never hidden by the filter');
  assert.equal(sourceBookExcluded(null, off), false);
  assert.equal(sourceBookExcluded('Dragon Magazine 372', new Set()), false);
});

const SOURCES = [
  { name: "Dungeon Master's Guide", abbreviation: 'DMG', bookType: 'core' },
  { name: 'Heroes of Shadow', abbreviation: 'HoS', bookType: 'supplement' },
  { name: 'Player Essentials: Heroes of Shadow', abbreviation: 'HoS', bookType: 'supplement' },
  { name: 'Dragon Magazine 371', abbreviation: 'Dra371', bookType: 'magazine' },
  { name: 'Dragon 427', abbreviation: 'Dragon 427', bookType: 'supplement' },
  { name: 'H1 Keep on the Shadowfell', abbreviation: 'H1 Keep on the Shadowfell', bookType: 'supplement' },
  { name: "Dungeon Master's Kit", abbreviation: null, bookType: 'supplement' },
  { name: 'Open Grave: Secrets of the Undead', abbreviation: null, bookType: 'supplement' },
  // untyped shorthand rows
  { name: 'DMG', abbreviation: null, bookType: null },
  { name: 'HoS', abbreviation: null, bookType: null },
  { name: 'Dra371', abbreviation: null, bookType: null },
  { name: 'Dra427', abbreviation: null, bookType: null },
  { name: 'H1', abbreviation: null, bookType: null },
  { name: 'DMK', abbreviation: null, bookType: null },
  { name: 'Open Grave', abbreviation: null, bookType: null },
  // untyped with no book to follow: stays in Other
  { name: 'Elder Evils', abbreviation: null, bookType: null },
  { name: 'MM3', abbreviation: null, bookType: null },
  { name: 'Dun157', abbreviation: null, bookType: null },
  // homebrew never aliases
  { name: 'DMG', abbreviation: null, bookType: null, isHomebrew: true },
];

test('shorthand rows map to the books they name', () => {
  const t = aliasTargets(SOURCES);
  assert.deepEqual(t.get('DMG'), ["Dungeon Master's Guide"]);
  assert.deepEqual(t.get('HoS'), ['Heroes of Shadow', 'Player Essentials: Heroes of Shadow']);
  assert.deepEqual(t.get('Dra371'), ['Dragon Magazine 371']);
  assert.deepEqual(t.get('Dra427'), ['Dragon 427']);
  assert.deepEqual(t.get('H1'), ['H1 Keep on the Shadowfell']);
  assert.deepEqual(t.get('DMK'), ["Dungeon Master's Kit"]);
  assert.deepEqual(t.get('Open Grave'), ['Open Grave: Secrets of the Undead']);
  for (const n of ['Elder Evils', 'MM3', 'Dun157']) assert.equal(t.has(n), false, `${n} stays in Other`);
  assert.equal(t.has("Dungeon Master's Guide"), false, 'typed books are never aliases');
});

test('aliasesByBook inverts the map', () => {
  const byBook = aliasesByBook(aliasTargets(SOURCES));
  assert.deepEqual(byBook.get("Dungeon Master's Guide"), ['DMG']);
  assert.deepEqual(byBook.get('Player Essentials: Heroes of Shadow'), ['HoS']);
});

test('a disabled book also excludes its shorthand rows', () => {
  const t = aliasTargets(SOURCES);
  assert.deepEqual(expandDisabledSources(["Dungeon Master's Guide"], t).sort(), ['DMG', "Dungeon Master's Guide"].sort());
  assert.deepEqual(expandDisabledSources([], t), []);
});

test('an alias shared by two printings stays while either is on', () => {
  const t = aliasTargets(SOURCES);
  assert.equal(expandDisabledSources(['Heroes of Shadow'], t).includes('HoS'), false);
  assert.equal(expandDisabledSources(['Heroes of Shadow', 'Player Essentials: Heroes of Shadow'], t).includes('HoS'), true);
});

test('a shorthand row switched off directly (old "Other" box) now follows its book', () => {
  const t = aliasTargets(SOURCES);
  // A user's case: Other off, DMG on → the DMG poisons show
  assert.deepEqual(expandDisabledSources(['DMG', 'HoS', 'Elder Evils'], t), ['Elder Evils']);
});
