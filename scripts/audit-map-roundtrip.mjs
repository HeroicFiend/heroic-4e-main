/**
 * Map editor persistence round-trip audit (quality-sweep W6b).
 *
 * The migrateV1toV2 bug class: map state that survives the editor session
 * but corrupts through serialize → store → restore. Drives the REAL store
 * in a dev-server page: paints tiles, a wall, and a token, then asserts
 * three round-trips are lossless (meta timestamps excluded):
 *   1. native:      serialize → deserialize → serialize
 *   2. idempotence: deserialize twice → identical serialization
 *   3. autosave:    serialize → localStorage (app key) → reload → restore
 *
 * Run with the dev client up:  node scripts/audit-map-roundtrip.mjs
 * Exits non-zero on any lossy leg — safe for a release checklist.
 */
import { chromium } from 'playwright';

const AUTOSAVE_KEY = 'heroic4e_map_editor_autosave';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1720, height: 980 } });
const errors = [];
page.on('pageerror', e => errors.push(String(e.stack ?? e).split(String.fromCharCode(10)).slice(0, 4).join(' <| ').slice(0, 600)));

await page.goto('http://localhost:5173/dm-tools/map-editor', { waitUntil: 'load' });
await page.waitForTimeout(6000);

const first = await page.evaluate(async (KEY) => {
  localStorage.removeItem(KEY);
  const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
  const store = pinia._s.get('mapEditor');
  if (!store) return { error: 'no mapEditor store' };
  const { serializeMapState } = await import('/src/api/editorMaps.ts');
  const tree = pinia._s.get('mapTree') ?? pinia._s.get('map-tree');
  for (let x = 2; x < 12; x++) store.setTile(x, 3, 'floor-stone');
  store.setTile(5, 5, 'wall-stone');
  store.addToken({ id: 'audit-token-1', x: 4, y: 3, name: 'Audit Goblin', color: '#22aa44', size: 1 });
  const s1 = serializeMapState(store, tree?.nodes ?? []);
  localStorage.setItem(KEY, JSON.stringify(s1));
  return { s1: JSON.stringify(s1) };
}, AUTOSAVE_KEY);
if (first.error) { console.log('FAIL:', first.error); process.exit(1); }

const pure = await page.evaluate(async (s1json) => {
  const { serializeMapState, deserializeMapState } = await import('/src/api/editorMaps.ts');
  const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
  const store = pinia._s.get('mapEditor');
  const tree = pinia._s.get('mapTree') ?? pinia._s.get('map-tree');
  const hooks = tree ? { setNodes: (n) => { tree.nodes = n; } } : undefined;
  deserializeMapState(store, JSON.parse(s1json), hooks);
  const s3 = serializeMapState(store, tree?.nodes ?? []);
  deserializeMapState(store, JSON.parse(s1json), hooks);
  const s4 = serializeMapState(store, tree?.nodes ?? []);
  return { s3: JSON.stringify(s3), s4: JSON.stringify(s4) };
}, first.s1);

await page.reload({ waitUntil: 'load' });
await page.waitForTimeout(6000);
const second = await page.evaluate(async () => {
  const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
  const store = pinia._s.get('mapEditor');
  const { serializeMapState } = await import('/src/api/editorMaps.ts');
  const tree = pinia._s.get('mapTree') ?? pinia._s.get('map-tree');
  return { s2: JSON.stringify(serializeMapState(store, tree?.nodes ?? [])) };
});

// Meta timestamps churn by design; everything else must survive.
const norm = (s) => {
  const o = JSON.parse(s);
  if (o.meta) o.meta = { ...o.meta, createdAt: 0, updatedAt: 0 };
  delete o.savedAt; delete o.mapId;
  return JSON.stringify(o);
};
const legs = [
  ['native round-trip   ', norm(first.s1), norm(pure.s3)],
  ['idempotent restore  ', norm(pure.s3), norm(pure.s4)],
  ['autosave reload     ', norm(first.s1), norm(second.s2)],
];
let failed = 0;
for (const [label, a, b] of legs) {
  const ok = a === b;
  if (!ok) failed++;
  console.log(`${ok ? ' ok ' : 'FAIL'} ${label}${ok ? '' : ' — ' + [...new Set([...Object.keys(JSON.parse(a)), ...Object.keys(JSON.parse(b))])].filter(k => JSON.stringify(JSON.parse(a)[k]) !== JSON.stringify(JSON.parse(b)[k])).join(', ')}`);
}
console.log(errors.length ? 'JS ERRORS: ' + errors.join(' | ') : 'no JS errors');
await browser.close();
process.exit(failed === 0 && errors.length === 0 ? 0 : 1);
