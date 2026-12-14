/**
 * (98srOdwm): "Campaign Summary — Show Character Portraits." The campaign page's party overview drew each
 * member as a circle with their initials. A member with exactly one character in the party, and a portrait on it, is
 * now drawn with that portrait; everyone else keeps the initials.
 *
 * Run: node --import tsx --test tests/unit/campaign-member-portrait-1205.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { memberPortrait } from '../../packages/client/src/utils/memberPortrait.ts';

const roster = [
  { charId: 'a', name: 'Arwen', portraitUrl: 'https://x/a.png' },
  { charId: 'b', name: 'Borin', portraitUrl: null },
  { charId: 'c', name: 'Cass', portraitUrl: 'https://x/c.png' },
  { charId: 'r', name: 'Retired', portraitUrl: 'https://x/r.png', benched: true },
];

test('one character with a portrait → that portrait', () => {
  assert.deepEqual(memberPortrait(['a'], roster), { url: 'https://x/a.png', name: 'Arwen' });
});

test('one character without a portrait, none, or several → the initials', () => {
  assert.equal(memberPortrait(['b'], roster), null);
  assert.equal(memberPortrait([], roster), null);
  assert.equal(memberPortrait(['a', 'c'], roster), null);
  assert.equal(memberPortrait(['gone'], roster), null, 'an unreadable character is not on the roster');
});

test('a benched character does not count', () => {
  assert.deepEqual(memberPortrait(['a', 'r'], roster), { url: 'https://x/a.png', name: 'Arwen' });
  assert.equal(memberPortrait(['r'], roster), null);
});

test('the roster carries portraitUrl and the party overview draws it', () => {
  const party = fs.readFileSync(new URL('../../packages/client/src/composables/usePartyState.ts', import.meta.url), 'utf8');
  assert.match(party, /portraitUrl: typeof meta\.portraitUrl === 'string'/);
  const view = fs.readFileSync(new URL('../../packages/client/src/components/campaign/PartyOverview.vue', import.meta.url), 'utf8');
  // The address is a member's own stored value: it passes the site's picture rule (utils/safeUrl.ts) on the way in.
  assert.match(view, /<img :src="safeImageUrl\(portraitOf\(member\)!\.url\) \?\? undefined"/);
  assert.match(view, /v-else class="member-avatar"/);
});
