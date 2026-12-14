/**
 * Update 2 (A5): the table's panel column can be widened (packages/client/src/utils/sidebarWidth.ts), and a pinned
 * panel is never the one that makes room (source pin on the page's own rule).
 *
 * Run: node --import tsx --test tests/unit/u2-sidebar-width.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { clampSidebarWidth, draggedSidebarWidth, readSidebarWidth, SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN } from '../../packages/client/src/utils/sidebarWidth.js';

describe('Update 2 — the panel column\'s width', () => {
  it('dragging its left edge to the left widens it, to the right narrows it', () => {
    assert.equal(draggedSidebarWidth(280, -120, 1920), 400);
    assert.equal(draggedSidebarWidth(400, 100, 1920), 300);
  });
  it('never narrower than a stat block can be read at', () => {
    assert.equal(draggedSidebarWidth(280, 500, 1920), SIDEBAR_MIN);
  });
  it('never more than 45% of the window: the map keeps the larger share', () => {
    assert.equal(draggedSidebarWidth(280, -2000, 1280), Math.floor(1280 * 0.45));
    assert.equal(draggedSidebarWidth(280, -2000, 1920), SIDEBAR_MAX, 'and never past its own maximum on a wide screen');
  });
  it('a width chosen on a wide screen is drawn narrower on a small one, and comes back when the window does', () => {
    assert.equal(clampSidebarWidth(600, 1280), 576);
    assert.equal(clampSidebarWidth(600, 1920), 600);
  });
  it('a very small window still gets the minimum', () => assert.equal(clampSidebarWidth(400, 400), SIDEBAR_MIN));
  it('a stored value is read back only if it is a width in range', () => {
    assert.equal(readSidebarWidth('360'), 360);
    for (const bad of [null, undefined, '', 'wide', '50', '9000', 'NaN']) assert.equal(readSidebarWidth(bad), SIDEBAR_DEFAULT, String(bad));
  });
  it('garbage in is the default out', () => assert.equal(clampSidebarWidth(Number.NaN, 1920), SIDEBAR_DEFAULT));
});

describe('Update 2 — the page uses it (source pins)', () => {
  const page = fs.readFileSync('packages/client/src/pages/VttPage.vue', 'utf8').replace(/\r\n/g, '\n');
  it('the column takes its width from the handle, which the keyboard can move too', () => {
    assert.match(page, /'--sidebar-w': `\$\{sidebarWidth\}px`/);
    assert.match(page, /\.vtt-sidebar \{\n  width: var\(--sidebar-w, 280px\);/);
    assert.match(page, /class="sidebar-resize"\s+role="separator"[\s\S]{0,900}@keydown="onSidebarResizeKey"/);
  });
  it('a pinned panel is never the one that is closed to make room', () => {
    assert.match(page, /const evict = next\.find\(x => x !== p && !isPinned\(x\) && !isFloating\(x\)\);\n\s*if \(!evict\) break;/);
  });
});
