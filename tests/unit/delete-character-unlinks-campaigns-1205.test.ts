/**
 * 0.8.363 verify lane (98srOdwm): "Party state: failed to read character …: Missing or insufficient
 * permissions" on the campaign page. Not a rules gap: a DM, a co-DM and a player all read characters linked the app's
 * way (member row + the character's campaignIds) without it. It came from member rows naming a character that no
 * longer exists — deleting a character never took it off its owner's campaign rows, and a read of a missing document
 * is refused by the rule (it has no ownerUid to compare). deleteCharacter now removes the id from the owner's row in
 * every linked campaign first (a write the members rule allows the owner), then deletes.
 * The headless probe scripts/qa-tmp/r363/v2-item10-portraits.mjs deletes a character from the app and reads the
 * campaign page as the DM.
 *
 * Run: node --import tsx --test tests/unit/delete-character-unlinks-campaigns-1205.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync('packages/client/src/firebase.ts', 'utf8');
const rules = fs.readFileSync('firestore.rules', 'utf8');

test('deleteCharacter takes the id off the owner\'s campaign rows before deleting', () => {
  const body = src.slice(src.indexOf('export async function deleteCharacter'), src.indexOf('// ── Power Card Decks'));
  assert.match(body, /updateDoc\(doc\(getDb\(\), 'campaigns', cid, 'members', owner\), \{ characterIds: arrayRemove\(charId\) \}\)/);
  assert.ok(body.indexOf('arrayRemove(charId)') < body.indexOf("await deleteDoc(doc(getDb(), 'characters', charId))"), 'unlink first, then delete');
  assert.match(body, /\.catch\(\(\) => \{/, 'a row that refuses never blocks the delete');
});

test('the members rule lets a player write only characterIds on their own row', () => {
  assert.match(rules, /function onlyOwnCharacterIds\(\) \{\s*return request\.resource\.data\.diff\(resource\.data\)\.affectedKeys\(\)\.hasOnly\(\['characterIds'\]\)/);
});
