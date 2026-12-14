/**
 * 0.8.354 (6k5P60cCY90pkU01YYWc): a monster's card in the delve links to its compendium entry.
 * Run: node --import tsx --test tests/unit/r354-monster-entry-link.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { monsterEntryHref } from '../../packages/client/src/utils/monsterEntryLink.ts';

test('the link is the entry page of the stat block the token was built from', () => {
  // A live delve token's block (read 2026-11-10): id + entryUuid lead the object.
  const block = JSON.stringify({ id: 'compendium:sheepy_monster_monster5443', entryUuid: '245a85f1-6a3a-4c5f-afdd-0f6c25ce4d5a', name: 'Kobold Tunneler', level: 1 });
  assert.equal(monsterEntryHref(block), '/entry/245a85f1-6a3a-4c5f-afdd-0f6c25ce4d5a');
  assert.equal(monsterEntryHref(block), '/entry/245a85f1-6a3a-4c5f-afdd-0f6c25ce4d5a', 'and again (remembered)');
});

test('no compendium page, no link: a hand-built block, a bad uuid, broken or missing data', () => {
  assert.equal(monsterEntryHref(JSON.stringify({ id: 'homebrew-1', name: 'My Ogre' })), null);
  assert.equal(monsterEntryHref(JSON.stringify({ entryUuid: 'javascript:alert(1)' })), null);
  assert.equal(monsterEntryHref(JSON.stringify({ entryUuid: '../admin' })), null);
  assert.equal(monsterEntryHref('{not json'), null);
  assert.equal(monsterEntryHref(''), null);
  assert.equal(monsterEntryHref(null), null);
  assert.equal(monsterEntryHref(undefined), null);
});

test('the card shows it in a new tab, and the page offers it in a delve or to a DM only (source anchors)', () => {
  const card = readFileSync('packages/client/src/components/proving/CreatureNowCard.vue', 'utf8');
  assert.match(card, /v-if="creature\.entryHref"/);
  assert.match(card, /:href="creature\.entryHref" target="_blank" rel="noopener"/);
  const page = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  assert.match(page, /if \(!\(isDelve\.value \|\| isDm\.value\) \|\| now\.side === 'party'\) return now;/);
  assert.equal((page.match(/provingNowWithEntry\(/g) ?? []).length, 2, 'both card builders (the target cards and the look card) go through it');
});
