/**
 * Campaign messaging attachments (plans/messaging/MESSAGING-PLAN.md, D8) — the pure half
 * (packages/client/src/utils/messagingFiles.ts): which files attach, the resize size, the stored name, and how a
 * pick is sorted into staged files and refusals. The limits mirror storage.rules and firestore.rules.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  attachmentTypeOf, attachmentSizeError, fitWithin, uploadPlan, displayNameFor, safeObjectName, sortAttachmentPick,
  formatBytes, isImageType, httpUrlOrNull,
} from '../../packages/client/src/utils/messagingFiles.js';

const MB = 1024 * 1024;
const file = (name: string, type: string, size = 1000) => ({ name, type, size }) as unknown as File;

test('attachable types: JPEG/PNG/WebP/GIF/PDF by MIME, by extension when the browser gives none', () => {
  assert.equal(attachmentTypeOf({ name: 'a.jpg', type: 'image/jpeg' }), 'image/jpeg');
  assert.equal(attachmentTypeOf({ name: 'a.jpg', type: 'image/jpg' }), 'image/jpeg');
  assert.equal(attachmentTypeOf({ name: 'scan.PDF', type: '' }), 'application/pdf');
  assert.equal(attachmentTypeOf({ name: 'x.webp', type: 'application/octet-stream' }), 'image/webp');
  assert.equal(attachmentTypeOf({ name: 'a.heic', type: 'image/heic' }), null);
  assert.equal(attachmentTypeOf({ name: 'evil.svg', type: 'image/svg+xml' }), null, 'SVG can carry script: refused');
  assert.equal(attachmentTypeOf({ name: 'a.png', type: 'text/html' }), null, 'a declared type wins over the extension');
  assert.equal(attachmentTypeOf({ name: 'notes.txt', type: '' }), null);
  assert.equal(isImageType('image/gif'), true);
  assert.equal(isImageType('application/pdf'), false);
});

test('size: 10 MB each, empty refused', () => {
  assert.equal(attachmentSizeError(10 * MB), null);
  assert.match(attachmentSizeError(10 * MB + 1) ?? '', /limit is 10 MB/);
  assert.equal(attachmentSizeError(0), 'The file is empty.');
  assert.equal(formatBytes(1536), '2 KB');
  assert.equal(formatBytes(3.2 * MB), '3.2 MB');
  assert.equal(formatBytes(12 * MB), '12 MB');
});

test('resize: 2,048 px on the long side, aspect kept, never scaled up', () => {
  assert.deepEqual(fitWithin(4032, 3024), { width: 2048, height: 1536, scaled: true });
  assert.deepEqual(fitWithin(1000, 6000), { width: 341, height: 2048, scaled: true });
  assert.deepEqual(fitWithin(800, 600), { width: 800, height: 600, scaled: false });
  assert.deepEqual(fitWithin(2048, 2048), { width: 2048, height: 2048, scaled: false });
  assert.deepEqual(fitWithin(5000, 1, 2048), { width: 2048, height: 1, scaled: true }, 'never below 1 px');
});

test('GIFs and PDFs pass through; JPEG/PNG/WebP are re-encoded (which also strips metadata)', () => {
  assert.equal(uploadPlan('image/gif'), 'passthrough');
  assert.equal(uploadPlan('application/pdf'), 'passthrough');
  assert.equal(uploadPlan('image/jpeg'), 'reencode');
  assert.equal(uploadPlan('image/png'), 'reencode');
  assert.equal(uploadPlan('image/webp'), 'reencode');
});

test('names: the display name gets the stored type\'s extension; the object name is one safe path segment', () => {
  assert.equal(displayNameFor('Holiday.WEBP', 'image/png'), 'Holiday.png', 'a browser without WebP encoding made PNG');
  assert.equal(displayNameFor('map', 'image/jpeg'), 'map.jpg');
  assert.equal(displayNameFor('', 'application/pdf'), 'document.pdf');
  assert.ok(displayNameFor('a'.repeat(400) + '.pdf', 'application/pdf').length <= 200);
  const odd = safeObjectName('../../etc/pa ss#wd?[1].JPG', 'image/jpeg');
  assert.ok(!odd.includes('/'), odd);
  assert.ok(!/[#?[\]*]/.test(odd), odd);
  assert.ok(odd.endsWith('.jpg'), odd);
  assert.equal(safeObjectName('Carte du Pays.png', 'image/png'), 'Carte du Pays.png');
  assert.equal(safeObjectName('Élan vital.pdf', 'application/pdf'), 'Élan vital.pdf', 'letters in any script are kept');
  assert.equal(safeObjectName('###.gif', 'image/gif'), 'image.gif');
  assert.ok(safeObjectName('b'.repeat(500), 'application/pdf').length <= 104);
});

test('a pick is sorted: wrong types and over-limit files get a line, at most 4 per message', () => {
  const pick = [
    file('a.png', 'image/png'), file('b.txt', 'text/plain'), file('c.pdf', 'application/pdf', 11 * MB),
    file('d.jpg', 'image/jpeg', 30 * MB), file('e.gif', 'image/gif'), file('f.png', 'image/png'),
  ];
  const r = sortAttachmentPick(pick, 1);
  assert.deepEqual(r.accepted.map(a => a.file.name), ['a.png', 'd.jpg', 'e.gif'],
    'a 30 MB JPEG is accepted: it is checked after the resize');
  assert.equal(r.rejected.length, 3);
  assert.match(r.rejected[0], /^b\.txt: only JPEG/);
  assert.match(r.rejected[1], /^c\.pdf: It is 11 MB/);
  assert.match(r.rejected[2], /^f\.png: a message can carry 4/);
  assert.equal(sortAttachmentPick([file('a.png', 'image/png')], 4).accepted.length, 0);
});

test('a shared handout opens only through an http(s) link (never javascript:, data: or a relative path)', () => {
  assert.equal(httpUrlOrNull('https://firebasestorage.googleapis.com/v0/b/x/o/a.pdf?alt=media'), 'https://firebasestorage.googleapis.com/v0/b/x/o/a.pdf?alt=media');
  assert.equal(httpUrlOrNull(' http://example.com/map.png '), 'http://example.com/map.png');
  assert.equal(httpUrlOrNull('javascript:alert(1)'), null);
  assert.equal(httpUrlOrNull('JavaScript:alert(1)'), null);
  assert.equal(httpUrlOrNull('data:text/html,<b>hi</b>'), null);
  assert.equal(httpUrlOrNull('/campaign/x'), null);
  assert.equal(httpUrlOrNull(''), null);
  assert.equal(httpUrlOrNull(null), null);
  assert.equal(httpUrlOrNull(42), null);
  // the card binds the checked link, not the stored url
  const card = readFileSync(new URL('../../packages/client/src/components/messaging/ShareCard.vue', import.meta.url), 'utf8');
  assert.doesNotMatch(card, /:href="material\.url"/);
  assert.match(card, /:href="materialHref"/);
});
