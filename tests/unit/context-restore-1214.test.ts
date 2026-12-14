/**
 * 0.8.369 (labels after a lost context): when a phone's WebGL context comes back, every text on the map must draw its
 * picture again (Pixi had handed the canvas it was drawn on to other texts), and the render textures (painted terrain,
 * lighting) must be drawn again. The walk and the reset are in packages/client/src/engine/contextRestore.ts; the
 * browser reproduction (lose and restore the context, compare the screen) is scripts/qa-tmp/r369/context-loss-probe.mjs.
 *
 * Run: node --import tsx --test tests/unit/context-restore-1214.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { collectTexts, reloadTextsAfterContextRestore, type RestoreNode } from '../../packages/client/src/engine/contextRestore.js';

interface FakeText extends RestoreNode { kind: 'text'; name: string; unloaded: number }
const text = (name: string, extra: Partial<FakeText> = {}): FakeText => {
  const t: FakeText = { kind: 'text', name, unloaded: 0, ...extra };
  t.unload = () => { t.unloaded++; };
  return t;
};
const box = (children: RestoreNode[], extra: Partial<RestoreNode> = {}): RestoreNode => ({ children, ...extra });
const isText = (n: RestoreNode): n is FakeText => (n as FakeText).kind === 'text';

describe('texts after a restored context', () => {
  it('finds every text in the tree, at any depth, hidden ones included', () => {
    const plate = text('Kaelen');
    const badge = text('↑2');
    const hiddenPlate = text('Hidden Orc');
    const zone = text('Wall of Fire');
    const root = box([
      box([box([plate, badge]), box([hiddenPlate], { visible: false } as RestoreNode)]),
      box([zone]),
      box([]),
    ]);
    const found = collectTexts(root, isText).map(t => t.name).sort();
    assert.deepEqual(found, ['Hidden Orc', 'Kaelen', 'Wall of Fire', '↑2']);
  });

  it('skips what is already destroyed, and does not look inside a text', () => {
    const gone = text('gone', { destroyed: true });
    const insideGone = text('inside a destroyed box');
    const t = text('outer', { children: [text('inner')] });
    const found = collectTexts(box([gone, box([insideGone], { destroyed: true }), t]), isText).map(x => x.name);
    assert.deepEqual(found, ['outer']);
  });

  it('resets every text exactly once — all of them, since texts with the same words share one picture', () => {
    const a1 = text('Goblin');
    const a2 = text('Goblin');
    const b = text('Orc');
    const n = reloadTextsAfterContextRestore(box([box([a1]), box([a2, b])]), isText);
    assert.equal(n, 3);
    assert.deepEqual([a1.unloaded, a2.unloaded, b.unloaded], [1, 1, 1]);
  });

  it('a tree with no text does nothing', () => {
    assert.equal(reloadTextsAfterContextRestore(box([box([]), {}]), isText), 0);
  });

  it('the engine listens for the restore on the renderer, resets the texts and draws its render textures again', () => {
    const src = readFileSync(new URL('../../packages/client/src/engine/MapEditorEngine.ts', import.meta.url), 'utf8');
    assert.match(src, /this\.app\.renderer\.runners\.contextChange\.add\(this\.contextRestoreListener\)/);
    assert.match(src, /runners\.contextChange\.remove\(this\.contextRestoreListener\)/);
    const handler = src.slice(src.indexOf('private onContextRestored('), src.indexOf('/** Draw grid lines'));
    assert.match(handler, /reloadTextsAfterContextRestore\(this\.app\.stage/);
    assert.match(handler, /this\.rebuildTerrain\(this\.latestTilesForRebuild\)/);
    assert.match(handler, /this\.lightingSystem\?\.redraw\(\)/);
    const lighting = readFileSync(new URL('../../packages/client/src/engine/lighting/LightingSystem.ts', import.meta.url), 'utf8');
    assert.match(lighting, /redraw\(\): void \{[\s\S]*?renderer\.render\(\{ container: this\.lightScene, target: this\.lightTexture/);
  });
});
