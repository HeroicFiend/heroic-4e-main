/**
 * Layer-tree rename persistence audit (Discord 2026-08-09:
 * a user renamed their lights "NW"/"NE"; after wall edits "the names reset back
 * to default").
 *
 * Legs:
 *   1. rename a light → edit walls (tree resync) → name survives
 *   2. serialize → deserialize + restore (save/load cycle) → name survives
 *   3. token rename writes through to token.name (same clobber family)
 *
 * Run with the dev client up:  node scripts/audit-light-rename.mjs
 */
import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1720, height: 980 } });
const errors = [];
page.on('pageerror', e => errors.push(String(e).slice(0, 140)));

let failed = false;
const ok = (label) => console.log(` ok  ${label}`);
const fail = (label, detail) => { failed = true; console.log(` FAIL ${label}${detail ? ` — ${detail}` : ''}`); };

try {
  await page.goto('http://localhost:5173/dm-tools/map-editor', { waitUntil: 'load' });
  await page.waitForTimeout(6000);

  const res = await page.evaluate(async () => {
    const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
    const store = pinia._s.get('mapEditor');
    const tree = pinia._s.get('layerTree');
    if (!store || !tree) return { err: `stores missing: mapEditor=${!!store} layerTree=${!!tree}` };
    const { serializeMapState, deserializeMapState } = await import('/src/api/editorMaps.ts');

    // Leg 1: light + rename + wall edits
    store.addLight({ id: 'audit-light-1', x: 3, y: 3, radius: 6, color: '#ffaa00', intensity: 0.8 });
    tree.rebuildFromStore();
    tree.renameNode('item:audit-light-1', 'NW');
    // Wall edits — the resync that clobbered a user's names
    store.walls.push({ id: 'audit-wall-1', x1: 0, y1: 0, x2: 5, y2: 0, type: 'normal' });
    tree.rebuildFromStore();
    const afterWalls = tree.nodes.get('item:audit-light-1')?.label;

    // Leg 2: save/load cycle
    const snapshot = serializeMapState(store, tree.nodes);
    deserializeMapState(store, JSON.parse(JSON.stringify(snapshot)));
    tree.rebuildFromStore();
    tree.restoreGroups(
      snapshot.layerTreeGroups ?? undefined,
      snapshot.layerTreeItemGroups ?? undefined,
      snapshot.layerTreeItemLabels ?? undefined,
    );
    const afterLoad = tree.nodes.get('item:audit-light-1')?.label;
    const serializedLabels = snapshot.layerTreeItemLabels;

    // Leg 3: token rename writes through
    store.addToken({ id: 'audit-token-9', x: 4, y: 4, name: 'Goblin', color: '#22aa44', size: 1 });
    tree.rebuildFromStore();
    tree.renameNode('item:audit-token-9', 'Boss Goblin');
    tree.rebuildFromStore();
    const tokenName = store.tokens.find(t => t.id === 'audit-token-9')?.name;
    const tokenLabel = tree.nodes.get('item:audit-token-9')?.label;

    return { afterWalls, afterLoad, serializedLabels, tokenName, tokenLabel };
  });

  if (res.err) fail('setup', res.err);
  else {
    if (res.afterWalls === 'NW') ok('light rename survives wall edits');
    else fail('light rename clobbered by resync', `label = ${res.afterWalls}`);
    if (res.afterLoad === 'NW') ok('light rename survives save/load');
    else fail('light rename lost on save/load', `label = ${res.afterLoad}, serialized = ${JSON.stringify(res.serializedLabels)}`);
    if (res.tokenName === 'Boss Goblin' && res.tokenLabel === 'Boss Goblin') ok('token rename writes through to token.name');
    else fail('token rename write-through', `name = ${res.tokenName}, label = ${res.tokenLabel}`);
  }
  if (errors.length) fail('page errors', errors.join(' | '));
} catch (e) {
  fail('probe crashed', String(e).slice(0, 200));
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
