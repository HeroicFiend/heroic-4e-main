/**
 * The links have to be on the card, not only on the feature's own page.
 *
 * Discord #site-help, after 0.8.314: the four creature names in
 * "Fey Beast Tamer Starting Feature — Choose one of the following creatures:
 * blink dog, displacer beast, fey panther, or young owlbear" were STILL
 * plain. The screenshot is the FEATURES & POWERS card list on the THEME's
 * page (components/common/GrantedContent.vue), and 0.8.314 only wired the
 * linker into the feature's own entry page.
 *
 * The thing that makes it work is the fence: the index for a card must be
 * built from THAT granted feature's relationships, never from the host
 * page's. The theme relates to three features and to no creature at all, so
 * a theme-built index links nothing — which is exactly what the user saw. These
 * pin both halves: the feature's own set links, the host's set does not.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLinkIndex, linkDescription, isPlainTextDescription,
} from '../../packages/client/src/utils/entryTextLinks.ts';
import { fixRunOnText } from '../../packages/client/src/utils/textFix.ts';

/** The live /api/entries/<theme> relationship list (2026-09-21). */
const THEME_RELS = [
  { id: '6c48a69d-4265-49e9-a7eb-bfa4a0e9f617', name: 'Fey Beast Tamer Level 10 Feature', category: 'class-feature' },
  { id: 'bf698992-12cb-4791-b135-b5905397311a', name: 'Fey Beast Tamer Level 5 Features', category: 'class-feature' },
  { id: '7230b29c-4d8f-42b1-ae7d-df56f37d8675', name: 'Fey Beast Tamer Starting Feature', category: 'class-feature' },
];

/** The live /api/entries/<starting feature> relationship list. */
const FEATURE_ID = '7230b29c-4d8f-42b1-ae7d-df56f37d8675';
const FEATURE_NAME = 'Fey Beast Tamer Starting Feature';
const FEATURE_RELS = [
  { id: '2cd1073f-374e-48c7-884b-e257528cc4be', name: 'Fey Beast Tamer Companion (Blink Dog)', category: 'class-feature' },
  { id: 'ad62fdd3-03b9-41fb-90ab-ba697705af69', name: 'Fey Beast Tamer Companion (Displacer Beast)', category: 'class-feature' },
  { id: '60aded4b-0ce3-443f-b2ee-d0d305e0bcef', name: 'Fey Beast Tamer Companion (Fey Panther)', category: 'class-feature' },
  { id: 'e45ba716-a9d4-427c-b3e7-0e9c052d4264', name: 'Fey Beast Tamer Companion (Young Owlbear)', category: 'class-feature' },
  { id: '9afbfaf9-36d3-46a0-b57d-90d58d3e0e6a', name: 'Fey Beast Tamer', category: 'theme' },
];

/** The live description, CR separators and all. */
const FEATURE_DESC =
  'Choose one of the following creatures: blink dog, displacer beast, fey panther, or young owlbear. '
  + 'You gain it as your fey beast companion.\r\tYour fey beast companion is considered an ally of you '
  + 'and your allies.\r\tYour fey beast companion’s level is equal to yours.';

/** What GrantedContent.vue and EntryDetailDrawer.vue both do per card. */
function cardParas(
  body: string,
  rels: Array<{ id: string; name: string; category: string }>,
  selfId: string,
  selfName: string,
) {
  const text = fixRunOnText(body);
  if (!text || !isPlainTextDescription(text)) return null;
  const index = buildLinkIndex(rels, selfId, selfName);
  const paras = linkDescription(text, index);
  return paras.length > 0 ? paras : null;
}

const targets = (paras: ReturnType<typeof cardParas>) =>
  (paras ?? []).flat().filter(s => s.target).map(s => [s.text, s.target!.id]);

test('a card built from the feature\'s own relationships links all four creatures', () => {
  const paras = cardParas(FEATURE_DESC, FEATURE_RELS, FEATURE_ID, FEATURE_NAME);
  assert.deepEqual(targets(paras), [
    ['blink dog', '2cd1073f-374e-48c7-884b-e257528cc4be'],
    ['displacer beast', 'ad62fdd3-03b9-41fb-90ab-ba697705af69'],
    ['fey panther', '60aded4b-0ce3-443f-b2ee-d0d305e0bcef'],
    ['young owlbear', 'e45ba716-a9d4-427c-b3e7-0e9c052d4264'],
  ]);
});

test('the HOST page\'s relationships link nothing — this is the 0.8.314 bug', () => {
  // The theme knows about three features and no creature. Building the index
  // from the page you are on is why the card came out plain.
  const paras = cardParas(FEATURE_DESC, THEME_RELS, FEATURE_ID, FEATURE_NAME);
  assert.deepEqual(targets(paras), []);
});

test('the granting theme does not turn its own name into a link in the card', () => {
  const paras = cardParas(FEATURE_DESC, FEATURE_RELS, FEATURE_ID, FEATURE_NAME);
  const ids = targets(paras).map(t => t[1]);
  assert.ok(!ids.includes('9afbfaf9-36d3-46a0-b57d-90d58d3e0e6a'),
    'the theme is a relationship but "fey beast" is not its name');
});

test('the card gets its paragraphs back, not one run-on block', () => {
  const paras = cardParas(FEATURE_DESC, FEATURE_RELS, FEATURE_ID, FEATURE_NAME);
  assert.equal(paras?.length, 3, 'the bare CRs separate paragraphs HTML would have eaten');
  assert.ok(paras![0].some(s => s.target), 'the choice sentence is the one with the links');
  assert.ok(paras![2].every(s => !s.target), 'later paragraphs do not re-link the same entries');
});

test('a card whose body is stored markup keeps the plain path', () => {
  assert.equal(cardParas('<p>Rules <b>text</b></p>', FEATURE_RELS, FEATURE_ID, FEATURE_NAME), null);
  assert.equal(cardParas('', FEATURE_RELS, FEATURE_ID, FEATURE_NAME), null);
});

test('a card with no relationships at all renders as one plain paragraph set', () => {
  const paras = cardParas(FEATURE_DESC, [], FEATURE_ID, FEATURE_NAME);
  assert.equal(targets(paras).length, 0);
  assert.equal(paras?.length, 3, 'the text is still there, still split');
});
