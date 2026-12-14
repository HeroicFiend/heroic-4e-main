/**
 * Firestore transport per browser — a user (iPad, 4e Discord): a typed URL
 * left characters and My Content empty for the session on Safari, Chrome and
 * Firefox for iPad (all WebKit). WebKit-only browsers now force long polling;
 * Blink and Gecko keep the default streaming channel.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { isWebKitOnlyBrowser, firestoreTransportSettings } from '../../packages/client/src/utils/firestoreTransport.js';

const UA = {
  ipadSafariDesktopMode: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15',
  ipadChrome: 'Mozilla/5.0 (iPad; CPU OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/138.0.7204.119 Mobile/15E148 Safari/604.1',
  ipadFirefox: 'Mozilla/5.0 (iPad; CPU OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/141.0 Mobile/15E148 Safari/605.1.15',
  iphoneSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
  playwrightWebkit: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.4 Safari/605.1.15',
  desktopChrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  macChrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0',
  androidChrome: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
  firefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:142.0) Gecko/20100101 Firefox/142.0',
};

test('every iPad/iPhone browser and desktop Safari is WebKit-only', () => {
  assert.equal(isWebKitOnlyBrowser(UA.ipadSafariDesktopMode, 5), true);
  assert.equal(isWebKitOnlyBrowser(UA.ipadChrome), true);
  assert.equal(isWebKitOnlyBrowser(UA.ipadFirefox), true);
  assert.equal(isWebKitOnlyBrowser(UA.iphoneSafari), true);
  assert.equal(isWebKitOnlyBrowser(UA.playwrightWebkit), true);
  // Mac Safari (no touch) is WebKit too.
  assert.equal(isWebKitOnlyBrowser(UA.ipadSafariDesktopMode, 0), true);
});

test('Blink and Gecko browsers keep the streaming channel', () => {
  for (const ua of [UA.desktopChrome, UA.macChrome, UA.edge, UA.androidChrome, UA.firefox]) {
    assert.equal(isWebKitOnlyBrowser(ua, 5), false, ua);
    assert.deepEqual(firestoreTransportSettings(ua, 5), {}, ua);
  }
});

test('WebKit-only browsers force long polling', () => {
  assert.deepEqual(firestoreTransportSettings(UA.ipadChrome), { experimentalForceLongPolling: true });
  assert.deepEqual(firestoreTransportSettings(UA.ipadSafariDesktopMode, 5), { experimentalForceLongPolling: true });
});
