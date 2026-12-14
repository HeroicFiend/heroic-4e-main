/**
 * Update 2, wave 1 — source pins for the layout fixes a unit test cannot draw (the browser probes are
 * scripts/qa-tmp/u2-phone-table.mjs and r354-ux-shots.mjs):
 *
 *  W1-PHONE   On a phone the table stacks top to bottom (`.vtt-layout { flex-direction: column }` under 768px). The
 *             character drawer kept its desktop `height: 100%` there, so for anyone with a character picked at a
 *             by-hand table the drawer took the whole column and the map's wrap measured 0px high — a table with no
 *             map. Under 768px the drawer is a strip across the top: a row of tabs, its panel capped at 45% of the
 *             screen. 0.8.363: the row of tabs is gone (the bottom tab bar opens the drawer's panels) and the panel is
 *             the same bottom sheet as the right-hand panels.
 *  W1-EDITOR  The map editor is a full-screen tool: the site footer under it took 30% of a 1280x554 laptop screen.
 *  W1-DRIFT   The token watchdog is on the run clock, in a delve only, and writes only from the tab that runs the engine.
 *
 * Run: node --import tsx --test tests/unit/u2-wave1-layout-pins.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p: string): string => readFileSync(resolve(root, p), 'utf8').replace(/\r\n/g, '\n');
/** The body of the LAST `@media (max-width: 767px)` block that mentions `needle`. */
function phoneBlockWith(src: string, needle: string): string {
  const blocks = src.split('@media (max-width: 767px)').slice(1).map(b => {
    let depth = 0; let end = b.length;
    for (let i = b.indexOf('{'); i < b.length; i++) {
      if (b[i] === '{') depth += 1;
      else if (b[i] === '}') { depth -= 1; if (depth === 0) { end = i; break; } }
    }
    return b.slice(0, end);
  });
  return blocks.filter(b => b.includes(needle)).pop() ?? '';
}

describe('Update 2 wave 1 — the table on a phone keeps its map (W1-PHONE)', () => {
  const drawer = read('packages/client/src/components/vtt/CharacterDrawer.vue');
  const phone = phoneBlockWith(drawer, '.char-drawer');

  it('the drawer has a phone rule at all', () => assert.ok(phone.length > 0));
  it('the drawer no longer claims the whole column: height auto, full width, stacked', () => {
    const rule = phone.slice(phone.indexOf('.char-drawer'), phone.indexOf('}', phone.indexOf('.char-drawer')));
    assert.match(rule, /height:\s*auto/);
    assert.match(rule, /width:\s*100%/);
    assert.match(rule, /flex-direction:\s*column/);
  });
  it('its open panel is the bottom sheet, capped so the map keeps most of the screen, and its tabs are the tab bar\'s', () => {
    // 0.8.363 (etUhBrwi): the strip of drawer tabs across the top (49px on every phone) is gone; Vitals, Skills,
    // Gear and Stats are the bottom tab bar's, and the panel opens as the same sheet as the right-hand panels.
    assert.match(phone, /\.drawer-rail \{ display: none; \}/);
    assert.match(phone, /\.drawer-panel\s*\{[^}]*position:\s*fixed;[^}]*height:\s*min\(62vh, 480px\);[^}]*max-height:\s*62dvh/);
  });
  it('the desktop drawer is unchanged: full height beside the map', () => {
    const base = drawer.slice(0, drawer.lastIndexOf('@media (max-width: 767px)'));
    assert.match(base, /\.char-drawer\s*\{[^}]*height:\s*100%/);
  });
});

describe('Update 2 wave 1 — the map editor has the whole screen (W1-EDITOR)', () => {
  const layout = read('packages/client/src/layouts/AppLayout.vue');
  it('the site footer is not drawn under the map editor', () => {
    // 0.8.356 (D6): the footer moved into the scrolling column; the editor (and the builder) hide it and its spacer.
    assert.match(layout, /\.is-map-editor \.app-footer, \.is-map-editor \.page-end,[^{]*\{\s*display:\s*none;?\s*\}/);
  });
});

describe('Update 2 wave 1 — the token watchdog is wired where it is safe (W1-DRIFT)', () => {
  const page = read('packages/client/src/pages/VttPage.vue');
  const at = page.indexOf('const tokenWatch = createTokenWatchdog()');
  const block = page.slice(at, at + 2600);
  it('it exists and runs on the run clock', () => {
    assert.ok(at > 0);
    assert.match(block, /watch\(provingNow,/);
  });
  it('a delve only — a campaign table\'s DM owns the hidden flag', () => {
    assert.match(block, /if \(!isDelve\.value \|\| provingBlock\.value\?\.state !== 'active' \|\| !view\) \{ tokenWatch\.reset\(\); return; \}/);
  });
  it('a drag in progress is never judged', () => assert.match(block, /tokenWatch\.audit\(now, party, facts, dragTokenId !== null\)/));
  it('only the tab that runs the engine writes the repair', () => {
    assert.match(block, /const runsEngine = isProvingHost\.value && provingHasLease\.value;/);
    assert.match(block, /if \(runsEngine\) void tokenSync\.pushTokenUpdate\(/);
  });
  it('the report carries both positions', () => assert.match(block, /provingTrack\('token_drift', \{[\s\S]*?engine:[\s\S]*?token:/));
});
