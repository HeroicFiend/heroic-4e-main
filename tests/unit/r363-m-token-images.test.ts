/**
 * 0.8.363 (lane M) — Discord D-1: "My PCs can have token images … I just can't find a way to give
 * *enemies* images."
 *
 * Run: node --import tsx --test tests/unit/r363-m-token-images.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  baseMonsterName, isImageMaterial, isRememberableImageUrl, monsterImageKey, monsterImageKeys, placementImage,
  rememberedImageFor, tokenMonsterSource, tokensOfSameMonster,
} from '../../packages/client/src/utils/tokenImages.ts';

const grunt = { id: 'm-1042', name: 'Hobgoblin Grunt', portraitUrl: null };
const URL_A = 'https://firebasestorage.googleapis.com/v0/b/x/o/campaign-materials%2Fc1%2Fm1%2Ftoken-grunt.png?alt=media&token=t';

test('a monster is remembered by its id; a token with no stat block by its name without the trailing number', () => {
  assert.equal(monsterImageKey(grunt), 'id:m-1042');
  assert.deepEqual(monsterImageKeys({ name: 'Hobgoblin Grunt 3' }), { idKey: null, nameKey: 'name:hobgoblin grunt' });
  assert.equal(baseMonsterName('  Kobold Slinger 12 '), 'kobold slinger');
  assert.equal(monsterImageKey({ id: 'pack/7', name: 'X' }), 'id:pack_7', 'a "/" cannot be in a document id');
  assert.equal(monsterImageKey({ name: '' }), null);
});

test('a placed monster wears the campaign image, else its own portrait, else none', () => {
  const images = { 'id:m-1042': URL_A };
  assert.equal(placementImage(images, grunt), URL_A);
  assert.equal(placementImage({}, { ...grunt, portraitUrl: 'https://p/own.png' }), 'https://p/own.png');
  assert.equal(placementImage({}, grunt), undefined);
  // A choice made on a plain token (by name) reaches the compendium monster of that name.
  assert.equal(rememberedImageFor({ 'name:hobgoblin grunt': URL_A }, grunt), URL_A);
});

test('"every Hobgoblin Grunt": the same id when both have one (flavoured names included), else the same name', () => {
  const sb = (id: string, name: string) => JSON.stringify({ id, name });
  const tokens = [
    { id: 't1', name: 'Hobgoblin Grunt 1', monsterData: sb('m-1042', 'Hobgoblin Grunt') },
    { id: 't2', name: 'Angry Hobgoblin Grunt', monsterData: sb('m-1042', 'Hobgoblin Grunt') },
    { id: 't3', name: 'Hobgoblin Grunt 3' },
    { id: 't4', name: 'Hobgoblin Archer 1', monsterData: sb('m-2000', 'Hobgoblin Archer') },
    { id: 't5', name: 'Hobgoblin Grunt', characterId: 'c1' },
    { id: 't6', name: 'Hobgoblin Grunt', trapData: {} },
  ];
  assert.deepEqual(tokensOfSameMonster(tokens, grunt).map(t => t.id), ['t1', 't2', 't3'], 'a pre-placed token with no stat block matches by name');
  assert.deepEqual(tokensOfSameMonster(tokens, { name: 'Hobgoblin Grunt 3' }).map(t => t.id), ['t1', 't2', 't3']);
  assert.deepEqual(tokensOfSameMonster(tokens, { id: 'm-9999', name: 'Hobgoblin Grunt' }).map(t => t.id), ['t3'], 'another monster that shares the name is not the same monster');
  assert.equal(tokenMonsterSource(tokens[4]), null, 'a character token is not a monster');
  assert.deepEqual(tokenMonsterSource({ id: 'x', name: 'Ogre 2', monsterData: '{oops' }), { id: null, name: 'Ogre 2' });
});

test('only an https image (or the local emulators) is remembered; only image materials are offered', () => {
  assert.ok(isRememberableImageUrl(URL_A));
  assert.ok(isRememberableImageUrl('http://127.0.0.1:9199/v0/b/x/o/a.png'));
  assert.ok(!isRememberableImageUrl('http://evil.example/a.png'));
  assert.ok(!isRememberableImageUrl('data:image/png;base64,AAAA'));
  assert.ok(!isRememberableImageUrl(`https://a/${'x'.repeat(2100)}`));
  assert.ok(isImageMaterial({ contentType: 'image/webp', fileName: 'a.webp' }));
  assert.ok(isImageMaterial({ contentType: '', fileName: 'Map.JPG' }));
  assert.ok(!isImageMaterial({ contentType: 'application/pdf', fileName: 'handout.pdf' }));
});

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('source: every encounter placement reads the campaign image; the roster and the Tokens panel open the picker', () => {
  const vtt = read('packages/client/src/pages/VttPage.vue');
  assert.match(vtt, /if \(!adopt\.imageUrl\) adopt\.imageUrl = placementImage\(campaignTokenImages\.value, em\.monster\);/);
  assert.match(vtt, /imageUrl: placementImage\(campaignTokenImages\.value, em\.monster\),/);
  assert.doesNotMatch(vtt, /imageUrl: em\.monster\.portraitUrl \?\? undefined/);
  assert.match(vtt, /@choose-token-image="openTokenImageForMonster"/);
  assert.match(vtt, /@choose-image="openTokenImageForToken"/);
  const rules = read('firestore.rules');
  const block = rules.slice(rules.indexOf('match /tokenImages/{monsterKey}'), rules.indexOf('// Session recaps'));
  assert.match(block, /allow read, delete: if isDMorCoDM\(\);/);
  assert.match(block, /hasOnly\(\['url', 'monsterName', 'setBy', 'updatedAt'\]\)/);
  assert.match(block, /request\.resource\.data\.setBy == request\.auth\.uid/);
});
