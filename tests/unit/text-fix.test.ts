/**
 * fixRunOnText — imported CB field text lost its paragraph breaks two ways
 * (a user's epic-destiny audit, 2026-08-01): bare carriage returns that
 * HTML renders as spaces, and fully fused subheading boundaries
 * ("Exarch or Free Agent?One or more gods…"). The repair must restore the
 * breaks without splitting interior-caps proper nouns.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { fixRunOnText } from '../../packages/client/src/utils/textFix.js';

test('normalizes bare carriage returns to newlines', () => {
  assert.equal(
    fixRunOnText('Living the Destiny\rAlthough the primordial within you'),
    'Living the Destiny\nAlthough the primordial within you',
  );
  assert.equal(fixRunOnText('a\r\nb'), 'a\nb');
});

test('splits fused lowercase→uppercase boundaries into paragraphs', () => {
  assert.equal(
    fixRunOnText('you complete your final quest.Living the DestinyAlthough it seeks'),
    'you complete your final quest.\n\nLiving the Destiny\n\nAlthough it seeks',
  );
});

test('splits after sentence punctuation fused to a capital', () => {
  assert.equal(
    fixRunOnText('Exarch or Free Agent?One or more gods'),
    'Exarch or Free Agent?\n\nOne or more gods',
  );
});

test('leaves interior-caps names and normal prose alone', () => {
  assert.equal(fixRunOnText('the sage McMillan of the Swan Tower'), 'the sage McMillan of the Swan Tower');
  assert.equal(fixRunOnText('A normal sentence. With spacing intact.'), 'A normal sentence. With spacing intact.');
});

test('handles null/undefined/empty', () => {
  assert.equal(fixRunOnText(null), '');
  assert.equal(fixRunOnText(undefined), '');
  assert.equal(fixRunOnText(''), '');
});
