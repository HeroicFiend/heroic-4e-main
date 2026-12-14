import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { zonesAnchoredTo, orphanedAnchoredZones } from '../../packages/client/src/utils/anchoredZones.ts';

/**
 * 0.8.349 (Discord #site-help): "auras lingering after the token is removed … you can't remove auras,
 * only add them". At a campaign table an aura is a zone anchored to a token; removing the token left the zone,
 * the Zone Manager's dismiss never persisted, and the token menu had no remove. Pure rules + source pins.
 */
const zones = [
  { id: 'a1', anchorTokenId: 'aust', auraRadius: 1, label: 'Aust — aura 1' },
  { id: 'a2', anchorTokenId: 'aust', auraRadius: 1, label: 'Aust — aura 1' },
  { id: 's1', anchorTokenId: 'sentry', auraRadius: 1, label: 'Goblin Sentry 1 — aura 1' },
  { id: 'z9', anchorTokenId: null, auraRadius: null, label: 'Wall of Fire' },
];

test('zonesAnchoredTo lists exactly the token\'s own auras', () => {
  assert.deepEqual(zonesAnchoredTo(zones, 'aust').map(z => z.id), ['a1', 'a2']);
  assert.deepEqual(zonesAnchoredTo(zones, 'nobody'), []);
});

test('orphanedAnchoredZones: auras whose token is gone, never a free zone, never while the table has no tokens', () => {
  const tokens = [{ id: 'sentry' }, { id: 'kellosh' }];
  assert.deepEqual(orphanedAnchoredZones(zones, tokens).map(z => z.id), ['a1', 'a2']);
  assert.deepEqual(orphanedAnchoredZones(zones, []), [], 'an empty token list is a table still loading');
  assert.deepEqual(orphanedAnchoredZones(zones, [{ id: 'aust' }, { id: 'sentry' }]), []);
});

const here = path.dirname(fileURLToPath(import.meta.url));
const vtt = readFileSync(path.join(here, '../../packages/client/src/pages/VttPage.vue'), 'utf8');
const panel = readFileSync(path.join(here, '../../packages/client/src/components/mapeditor/ZoneManagerPanel.vue'), 'utf8');

test('removing a token removes its anchored auras and persists; the menu offers Remove aura; the DM prunes orphans', () => {
  const rm = vtt.slice(vtt.indexOf('function removeToken('), vtt.indexOf('function removeAurasOf('));
  assert.match(rm, /zonesAnchoredTo\(store\.effects, tokenId\)/);
  assert.match(rm, /for \(const z of auras\) store\.removeZone\(z\.id\);\s*mapRuntime\.persist\(\);/);
  assert.match(vtt, /label: ownAuras\.length === 1 \? `Remove aura \(\$\{ownAuras\[0\]\.label\}\)` : `Remove \$\{ownAuras\.length\} auras`/);
  assert.match(vtt, /const orphans = orphanedAnchoredZones\(store\.effects, store\.tokens\);/);
  // 0.8.366 (lane M): the panel is also told the fight's round.
  assert.match(vtt, /<ZoneManagerPanel :fight-round="[^"]+" @change="mapRuntime\.persist\(\)" \/>/);
});

test('the Zone Manager tells its host about every change it makes (dismiss, dismiss all, hide)', () => {
  assert.match(panel, /defineEmits<\{ change: \[\] \}>\(\)/);
  // 0.8.366 (lane M): and a sustain (it stayed on the DM's screen until the next zone change).
  assert.equal((panel.match(/emit\('change'\)/g) ?? []).length, 4);
});
