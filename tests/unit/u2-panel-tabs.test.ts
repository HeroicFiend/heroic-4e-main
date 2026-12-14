/**
 * Update 2 (A1–A4): the table's chrome in words — the panel tabs' names and how many fit
 * (packages/client/src/utils/panelTabs.ts), and source pins for the top bar, the toolbar and the one way to move the
 * view (the browser probe is scripts/qa-tmp/u2-chrome.mjs).
 *
 * Run: node --import tsx --test tests/unit/u2-panel-tabs.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { PANEL_TABS, fitCount, panelTabsFor, splitTabs } from '../../packages/client/src/utils/panelTabs.js';

const read = (p: string): string => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

describe('Update 2 — every panel has a full name', () => {
  it('no abbreviation is a tab\'s name', () => {
    for (const t of PANEL_TABS) assert.doesNotMatch(t.label, /^(Enc|Init|SC|p42|Msgs)$/, t.id);
    assert.deepEqual(PANEL_TABS.filter(t => ['encounter', 'initiative', 'challenge', 'page42', 'messages'].includes(t.id)).map(t => t.label).sort(),
      ['Encounters', 'Improvise', 'Initiative', 'Messages', 'Skill challenge']);
  });
  it('each has an icon key, a group and a line of what it is for', () => {
    for (const t of PANEL_TABS) { assert.ok(t.icon && t.hint.length > 8, t.id); assert.ok(['run', 'talk', 'prepare'].includes(t.group), t.id); }
    assert.equal(new Set(PANEL_TABS.map(t => t.id)).size, PANEL_TABS.length);
  });
  it('a seat gets its own panels, in the row\'s order, most used first', () => {
    assert.deepEqual(panelTabsFor(['log', 'dice', 'initiative', 'party', 'powercards', 'chat']).map(t => t.label), ['Initiative', 'Party', 'Cards', 'Dice', 'Chat', 'Log']);
  });
  it('Cards reads "Decks" beside the power bar', () => {
    assert.equal(panelTabsFor(['powercards'], { powercards: 'Decks' })[0].label, 'Decks');
  });
  it('a panel the seat does not have is not offered (a player has no Encounters)', () => {
    assert.ok(!panelTabsFor(['initiative', 'dice']).some(t => t.id === 'encounter'));
  });
});

describe('Update 2 — what does not fit goes under More', () => {
  const W = [90, 70, 70, 60, 60, 100, 55, 105, 80, 60];
  it('everything fits: no More', () => assert.equal(fitCount(W, 2000, 90), W.length));
  it('exactly enough room for all is all', () => {
    const total = W.reduce((a, b) => a + b, 0) + 4 * (W.length - 1);
    assert.equal(fitCount(W, total, 90), W.length);
    assert.ok(fitCount(W, total - 1, 90) < W.length, 'one pixel short: More appears and takes its own room');
  });
  it('the row holds as many as fit beside the More button', () => {
    // 90 (More) + 4 + 90 + 4 + 70 + 4 + 70 + 4 + 60 = 396 → four tabs in 400 px
    assert.equal(fitCount(W, 400, 90), 4);
    assert.equal(fitCount(W, 395, 90), 3);
  });
  it('no room for any tab: none, and the menu is the list', () => assert.equal(fitCount(W, 120, 90), 0));
  it('no tabs, nothing', () => assert.equal(fitCount([], 500, 90), 0));
});

describe('Update 2 — an open panel is never hidden under More', () => {
  const tabs = ['a', 'b', 'c', 'd', 'e', 'f'].map(id => ({ id }));
  const ids = (l: Array<{ id: string }>) => l.map(t => t.id).join('');
  it('nothing open: the first N show', () => {
    const s = splitTabs(tabs, 3, new Set());
    assert.equal(ids(s.row), 'abc'); assert.equal(ids(s.more), 'def');
  });
  it('an open panel from the overflow takes the last closed slot in the row', () => {
    const s = splitTabs(tabs, 3, new Set(['e']));
    assert.equal(ids(s.row), 'abe'); assert.equal(ids(s.more), 'cdf');
  });
  it('two open ones take two slots; open tabs already in the row keep theirs', () => {
    const s = splitTabs(tabs, 3, new Set(['a', 'e', 'f']));
    assert.equal(ids(s.row), 'aef'); assert.equal(ids(s.more), 'bcd');
  });
  it('more open panels than slots: the row is full of open ones, the rest stay under More', () => {
    const s = splitTabs(tabs, 2, new Set(['a', 'b', 'e']));
    assert.equal(ids(s.row), 'ab'); assert.equal(ids(s.more), 'cdef');
  });
  it('no slots at all: everything is under More, in order', () => {
    const s = splitTabs(tabs, 0, new Set(['c']));
    assert.equal(ids(s.row), ''); assert.equal(ids(s.more), 'abcdef');
  });
  it('the lists it is given are not changed', () => { splitTabs(tabs, 3, new Set(['f'])); assert.equal(ids(tabs), 'abcdef'); });
});

describe('Update 2 — the table\'s bars (source pins)', () => {
  const page = read('packages/client/src/pages/VttPage.vue');
  const toolbar = read('packages/client/src/components/vtt/VttToolbar.vue');
  const bar = page.slice(page.indexOf('class="vtt-topbar">'), page.indexOf('<!-- Toolbar (DM gets full, players get minimal) -->'));
  it('the top bar holds no emoji and no icon-only button without a name', () => {
    assert.doesNotMatch(bar, /\p{Extended_Pictographic}/u);
    // Every button has a name a tooltip or a reader can say — or is a row of the Maps menu, which is its own words.
    for (const m of bar.matchAll(/<button[^>]*>/g)) assert.match(m[0], /title=|aria-label=|class="map-/, m[0].slice(0, 120));
  });
  it('the icon buttons are one Table menu, with the rests first', () => {
    assert.match(bar, /<UiMenu\s+label="Table"/);
    const entries = page.slice(page.indexOf('const tableMenuEntries'), page.indexOf('function onTableMenu'));
    assert.ok(entries.indexOf("id: 'rest-short'") > 0 && entries.indexOf("id: 'rest-short'") < entries.indexOf("id: 'xp'"));
    for (const id of ['rest-short', 'rest-extended', 'xp', 'items', 'tv', 'ambience', 'weather', 'ambient', 'pace', 'legend', 'help']) {
      assert.match(page, new RegExp(`case '${id}':`), `the menu's ${id} does something`);
    }
  });
  it('the panel tabs are the PanelTabs rail down the right edge, fed the seat\'s own panels', () => {
    // 0.8.363 (YbaNIY5m): out of the top bar, down the right edge beside the panels they open.
    assert.doesNotMatch(bar, /<PanelTabs/);
    assert.match(page, /<PanelTabs\s+class="vtt-panel-rail"\s+vertical\s+label="Panels"\s+:tabs="panelTabDefs"\s+:open="openPanels"/);
    assert.ok(page.indexOf('class="vtt-panel-rail"') > page.indexOf('class="vtt-sidebar"'), 'the rail is the layout\'s last column, after the panels');
    assert.doesNotMatch(page, /initiative: 'Init'|encounter: 'Enc'|challenge: 'SC'/);
  });
  it('the toolbar: three tools with words, no emoji, no dead Place Token, no second Add button', () => {
    assert.doesNotMatch(toolbar.slice(toolbar.indexOf('<template>')), /\p{Extended_Pictographic}/u);
    assert.doesNotMatch(toolbar, /id: 'place-token'/);
    assert.doesNotMatch(toolbar, /emit\('addToken'\)/);
    assert.match(toolbar, /\{ id: 'select', word: 'Select'/);
    assert.match(toolbar, /<UiMenu\s+label="Fog"/);
  });
  it('one way to move the view: Select and the hand pan, every other tool does not', () => {
    assert.match(page, /if \(t === 'pan' \|\| t === 'select'\) engine\.enablePanMode\(\);\s*else engine\.disablePanMode\(\);/);
    assert.match(page, /if \(activeTool\.value === 'select' \|\| activeTool\.value === 'pan'\) engine\.enablePanMode\(\);/, 'and it is on from the moment the canvas starts');
  });
  it('a token\'s stroke pauses the view\'s drag at every table, and a floor press waits for its release', () => {
    assert.match(page, /engine\.pauseViewportDrag\(\); provingPausedPan = true;/);
    assert.doesNotMatch(page, /if \(isProving\.value\) \{ engine\.pauseViewportDrag\(\)/);
    assert.match(page, /if \(pending && isTap\(pending\.at, \{ x: e\.clientX, y: e\.clientY, at: Date\.now\(\) \}\)\) void provingSettleTap\(pending\);/);
    assert.match(page, /if \(!isProving\.value\) \{ tryToggleDoor\(tap\.world\.x, tap\.world\.y\); return; \}/);
  });
  it('a phone\'s bar holds at most five, by Lucide icons', () => {
    const m = read('packages/client/src/components/vtt/MobileBottomTabs.vue');
    assert.match(m, /slots\?: number;/);
    assert.match(m, /\{ slots: 5 \}/);
    assert.doesNotMatch(m.slice(m.indexOf('<template>')), /\p{Extended_Pictographic}/u);
  });
});
