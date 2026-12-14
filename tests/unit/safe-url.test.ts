/**
 * The site's one rule for addresses written by users (packages/client/src/utils/safeUrl.ts): links are http(s) or
 * a path on this site, pictures are https, this site or a raster data: image, and a redirect never leaves the site.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  httpUrlOrNull, isSameSitePath, safeImageUrl, safeLinkUrl, safePictureLinks, safeRedirectPath, isExternalUrl,
} from '../../packages/client/src/utils/safeUrl.js';
import { isSafeInAppLink } from '../../packages/client/src/utils/pushNotifications.js';
import { httpUrlOrNull as httpUrlOrNullFromMessaging } from '../../packages/client/src/utils/messagingFiles.js';
import { policyTextParts } from '../../packages/client/src/data/contentPolicy.js';

/** Addresses that must never become a link, a picture or a redirect, in the spellings browsers accept. */
const SCRIPT_ADDRESSES = [
  'javascript:alert(1)', 'JavaScript:alert(1)', ' javascript:alert(1)', 'java\tscript:alert(1)',
  'java\nscript:alert(1)', '\u0001javascript:alert(1)', 'jav&#x09;ascript:alert(1)', 'vbscript:msgbox(1)',
  'data:text/html,<script>alert(1)</script>', 'data:text/html;base64,PHNjcmlwdD4=',
  'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', 'data:application/javascript,alert(1)', 'file:///etc/passwd',
];

test('safeLinkUrl: http(s), site paths and fragments pass; every other scheme is refused', () => {
  assert.equal(safeLinkUrl('https://example.com/a?b=1#c'), 'https://example.com/a?b=1#c');
  assert.equal(safeLinkUrl(' http://example.com '), 'http://example.com/');
  assert.equal(safeLinkUrl('/entry/abc'), '/entry/abc');
  assert.equal(safeLinkUrl('/compendium?q=blink dog'), '/compendium?q=blink dog');
  assert.equal(safeLinkUrl('#section'), '#section');
  for (const bad of [...SCRIPT_ADDRESSES, '', '   ', null, undefined, 42, {}, 'mailto:x@example.com', 'relative/path']) {
    assert.equal(safeLinkUrl(bad), null, JSON.stringify(bad));
  }
  // A protocol-relative address leaves the site under a scheme the page chose for it: not a site path.
  assert.equal(safeLinkUrl('//evil.example/x'), null);
  assert.equal(safeLinkUrl('/\\evil.example/x'), null);
});

test('isExternalUrl marks the links that leave the site', () => {
  assert.equal(isExternalUrl('https://example.com'), true);
  assert.equal(isExternalUrl('/entry/x'), false);
  assert.equal(isExternalUrl('#x'), false);
});

test('safeImageUrl: https, site paths, raster data: images and local blob: previews only', () => {
  assert.equal(safeImageUrl('https://firebasestorage.googleapis.com/v0/b/x/o/a.png?alt=media'),
    'https://firebasestorage.googleapis.com/v0/b/x/o/a.png?alt=media');
  assert.equal(safeImageUrl('/portraits/og-default.png'), '/portraits/og-default.png');
  assert.equal(safeImageUrl('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(safeImageUrl('data:image/jpeg;base64,/9j/4AAQ'), 'data:image/jpeg;base64,/9j/4AAQ');
  assert.equal(safeImageUrl('data:image/webp;base64,UklGR'), 'data:image/webp;base64,UklGR');
  assert.equal(safeImageUrl('blob:https://heroic4e.com/0b6a'), 'blob:https://heroic4e.com/0b6a');
  for (const bad of [...SCRIPT_ADDRESSES, 'http://example.com/a.png', 'data:image/png,notbase64<', '//evil/x.png', '', null]) {
    assert.equal(safeImageUrl(bad), null, JSON.stringify(bad));
  }
});

test('safePictureLinks keeps the pictures that pass and links only the web addresses among them', () => {
  assert.deepEqual(safePictureLinks([
    'https://firebasestorage.googleapis.com/a.png', 'javascript:alert(1)', 'data:image/png;base64,AAAA', 7,
    'blob:https://heroic4e.com/x',
  ]), [
    { src: 'https://firebasestorage.googleapis.com/a.png', href: 'https://firebasestorage.googleapis.com/a.png' },
    { src: 'data:image/png;base64,AAAA', href: null },
  ]);
  assert.deepEqual(safePictureLinks('https://x.example/a.png'), []);
  assert.deepEqual(safePictureLinks(undefined), []);
});

test('safeRedirectPath: a path on this site, or the fallback — never another site', () => {
  assert.equal(safeRedirectPath('/campaign/abc?tab=messages'), '/campaign/abc?tab=messages');
  assert.equal(safeRedirectPath(' /builder '), '/builder');
  for (const bad of [...SCRIPT_ADDRESSES, 'https://evil.example/', '//evil.example', '/\\evil.example', '/\t/evil.example',
    'evil.example', '', null, undefined]) {
    assert.equal(safeRedirectPath(bad), '/', JSON.stringify(bad));
    assert.equal(safeRedirectPath(bad, '/home'), '/home');
  }
});

test('isSameSitePath and the notification-link check agree', () => {
  for (const v of ['/x', '/campaign/c?tab=messages&thread=g1', '/entry/ID_FMP_POWER_1 (x)']) {
    assert.equal(isSameSitePath(v), true, v);
    assert.equal(isSafeInAppLink(v), true, v);
  }
  for (const v of ['//x', '/\\x', '/\n/x', 'x', 'https://heroic4e.com/x', '', null]) {
    assert.equal(isSameSitePath(v), false, String(v));
    assert.equal(isSafeInAppLink(v), false, String(v));
  }
});

test('httpUrlOrNull is one function, whichever module a caller imports it from', () => {
  assert.equal(httpUrlOrNullFromMessaging, httpUrlOrNull);
  assert.equal(httpUrlOrNull('https://a.example/x'), 'https://a.example/x');
  assert.equal(httpUrlOrNull('javascript:alert(1)'), null);
});

test('policy text: DnDungeon addresses become link runs, the rest stays text (no markup involved)', () => {
  const parts = policyTextParts('Assets by DnDungeon (https://dndungeon.com). Terms: https://dndungeon.com/pages/x');
  assert.deepEqual(parts, [
    { text: 'Assets by DnDungeon (' },
    { text: 'https://dndungeon.com', href: 'https://dndungeon.com' },
    { text: '). Terms: ' },
    { text: 'https://dndungeon.com/pages/x', href: 'https://dndungeon.com/pages/x' },
  ]);
  assert.deepEqual(policyTextParts('<b>no links</b>'), [{ text: '<b>no links</b>' }]);
});
