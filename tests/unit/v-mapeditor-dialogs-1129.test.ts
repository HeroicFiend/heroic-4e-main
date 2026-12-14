/**
 * lane V (Discord) — two Map Builder dialog bugs:
 *  - the image import box ran off the top and bottom of a maximised 1080p window: it is now capped to the window, the
 *    steps scroll between a fixed header and fixed buttons;
 *  - deleting a saved map from the Load list (z-index 2000) dimmed the screen and nothing could be clicked: the shared
 *    confirm box drew at the modal layer (1000), behind the list. It now sits above every dialog it can be opened from.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIRM_DIALOG_Z } from '../../packages/client/src/composables/useConfirmDialog.ts';

const src = (p: string) => readFileSync(new URL(`../../packages/client/src/${p}`, import.meta.url), 'utf8');

test('the import box is capped to the window; the body scrolls; header and buttons stay in view', () => {
  const s = src('components/mapeditor/AutoWallModal.vue');
  const css = s.slice(s.indexOf('<style'));
  assert.match(css, /\.autowall-modal \{[^}]*max-height: calc\(100dvh - 24px\);[^}]*display: flex; flex-direction: column;/);
  assert.match(css, /\.modal-body \{[^}]*min-height: 0; overflow-y: auto;/);
  assert.match(css, /\.modal-header \{\s*flex-shrink: 0;/);
  assert.match(css, /\.modal-actions \{\s*flex-shrink: 0; flex-wrap: wrap;/);
});

test('the confirm box sits above every fixed layer in the app', () => {
  const root = fileURLToPath(new URL('../../packages/client/src/', import.meta.url));
  let highest = 0;
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) { walk(full); continue; }
      if (!/\.(vue|css)$/.test(name)) continue;
      for (const m of readFileSync(full, 'utf8').matchAll(/z-index:\s*(\d+)/g)) highest = Math.max(highest, Number(m[1]));
    }
  };
  walk(root);
  assert.ok(CONFIRM_DIALOG_Z > highest, `confirm ${CONFIRM_DIALOG_Z} must beat the highest z-index ${highest}`);
  assert.match(src('components/ui/ConfirmDialog.vue'), /:z-index="CONFIRM_LAYER"/);
  const modal = src('components/ui/ModalBase.vue');
  assert.match(modal, /class="modal-overlay" :style="zIndex \? \{ zIndex: zIndex - 1 \} : undefined"/);
  assert.match(modal, /\.\.\.\(zIndex \? \{ zIndex \} : \{\}\)/);
  // The Load list still asks through the shared box.
  assert.match(src('components/mapeditor/MapLoadModal.vue'), /await confirmDialog\(\{ title: `Delete "\$\{name\}"\?`/);
});
