/**
 * Update 2 (A6): toasts stay long enough to be read, at most three, and are not drawn over a dialog's buttons
 * (packages/client/src/composables/useToast.ts, components/ToastContainer.vue).
 *
 * Run: node --import tsx --test tests/unit/u2-toasts.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { MAX_VISIBLE, STICKY_OVER_CHARS, toastDuration, useToast } from '../../packages/client/src/composables/useToast.js';

describe('Update 2 — how long a toast stays', () => {
  it('a short one keeps its type\'s time', () => {
    assert.equal(toastDuration('Saved.', 'success', false), 3500);
    assert.equal(toastDuration('Saved.', 'warning', false), 4500);
    assert.equal(toastDuration('Could not save.', 'error', false), 5000);
  });
  it('a two-line message gets the time it takes to read it', () => {
    const rest = 'Short rest: encounter powers and Second Wind are back for Matrix Cleric, Matrix Paladin and Matrix Mage.';
    const ms = toastDuration(rest, 'success', false);
    assert.ok(ms > 7000 && ms <= 12000, String(ms));
  });
  it('one with a button stays at least six seconds', () => assert.equal(toastDuration('Removed.', 'info', true), 6000));
  it('a long one stays until it is closed', () => {
    assert.equal(toastDuration('x'.repeat(STICKY_OVER_CHARS + 1), 'info', false), 0);
    assert.ok(toastDuration('x'.repeat(STICKY_OVER_CHARS), 'info', false) > 0);
  });
  it('a caller may ask for longer, never for less than the reading time', () => {
    assert.equal(toastDuration('Pick a token.', 'info', false, 12000), 12000);
    const long = 'A message of a hundred and ten characters or so, which a caller once gave three seconds and nobody could read.';
    assert.ok(toastDuration(long, 'info', false, 3000) > 7000);
    assert.equal(toastDuration('Stay.', 'info', false, 0), 0, 'and 0 means until closed');
  });
});

describe('Update 2 — the queue', () => {
  it('at most three on screen: the oldest goes', () => {
    const t = useToast();
    for (const id of t.toasts.value.map(x => x.id)) t.dismiss(id);
    for (const m of ['one', 'two', 'three', 'four']) t.info(m);
    assert.equal(t.toasts.value.length, MAX_VISIBLE);
    assert.deepEqual(t.toasts.value.map(x => x.message), ['two', 'three', 'four']);
    for (const id of t.toasts.value.map(x => x.id)) t.dismiss(id);
  });
  it('the same words twice are one toast', () => {
    const t = useToast();
    t.warn('The engine is running this fight.'); t.warn('The engine is running this fight.'); t.warn('The engine is running this fight.');
    assert.equal(t.toasts.value.filter(x => x.message === 'The engine is running this fight.').length, 1);
    for (const id of t.toasts.value.map(x => x.id)) t.dismiss(id);
  });
  it('dismiss removes it at once; pausing and resuming an already-gone toast is harmless', () => {
    const t = useToast();
    t.info('gone');
    const id = t.toasts.value.find(x => x.message === 'gone')!.id;
    t.dismiss(id);
    assert.ok(!t.toasts.value.some(x => x.id === id));
    t.pause(id); t.resume(id);
  });
});

describe('Update 2 — where they are drawn (source pins)', () => {
  const c = fs.readFileSync('packages/client/src/components/ToastContainer.vue', 'utf8').replace(/\r\n/g, '\n');
  it('top centre, under the header — not the bottom-right corner where a dialog\'s buttons are', () => {
    assert.match(c, /\.toast-container \{\n  position: fixed;\n  top: var\(--toast-top, calc\(var\(--header-height, 52px\) \+ 12px\)\);\n  left: 50%;/);
    assert.doesNotMatch(c, /bottom: var\(--space-4\);\s*right: var\(--space-4\)/);
  });
  it('a toast under the pointer keeps; a sticky one has a Close button with a name', () => {
    assert.match(c, /@mouseenter="pause\(toast\.id\)"\s+@mouseleave="resume\(toast\.id\)"/);
    assert.match(c, /v-if="toast\.duration === 0"[\s\S]{0,200}aria-label="Close this message"/);
  });
  it('the table moves them under its own bars', () => {
    assert.match(fs.readFileSync('packages/client/src/pages/VttPage.vue', 'utf8'), /setProperty\('--toast-top', `\$\{toastTopUnder\(null\)\}px`\)/);
  });
});
