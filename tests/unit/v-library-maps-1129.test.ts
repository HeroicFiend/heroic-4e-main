/**
 * lane V (ET5feUeG): "Maps added to a campaign cannot be selected and only show random text" — the
 * Library's Maps tab printed the first eight characters of each map's id under a blank glyph, and the cards did
 * nothing. A card now shows the map's name and thumbnail and opens that map on the table (`?map=`).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mapCardView, tableMapCandidates } from '../../packages/client/src/utils/campaignMapCards.ts';

const THUMB = 'data:image/jpeg;base64,AAAA';

test('a loaded map card: its name, its thumbnail, and a link to the table with that map', () => {
  const v = mapCardView('camp1', 'Kr5svqziXYZ', { name: 'Goblin Warren', thumbnailDataUrl: THUMB });
  assert.equal(v.title, 'Goblin Warren');
  assert.equal(v.thumb, THUMB);
  assert.deepEqual(v.to, { path: '/campaign/camp1/vtt', query: { map: 'Kr5svqziXYZ' } });
  assert.ok(!v.title.includes('Kr5svqzi'), 'never the id');
});

test('no name, no thumbnail, deleted, unreadable, loading — never the id', () => {
  assert.equal(mapCardView('c', 'abc12345zz', { name: '  ', thumbnailDataUrl: null }).title, 'Untitled map');
  assert.equal(mapCardView('c', 'abc12345zz', { name: 'X', thumbnailDataUrl: 'javascript:alert(1)' }).thumb, null);
  const gone = mapCardView('c', 'abc12345zz', null);
  assert.ok(gone.missing && gone.to === null && /not found/.test(gone.title));
  const refused = mapCardView('c', 'abc12345zz', { name: null, thumbnailDataUrl: null, unreadable: true });
  assert.ok(refused.missing && refused.to === null);
  assert.equal(mapCardView('c', 'abc12345zz', undefined).title, 'Loading…');
});

test('the table opens on the asked map first, only when it is one of the campaign\'s maps', () => {
  assert.deepEqual(tableMapCandidates('m2', 'm1', ['m1', 'm2', 'm3']), ['m2', 'm1', 'm3']);
  assert.deepEqual(tableMapCandidates('stranger', 'm1', ['m1', 'm2']), ['m1', 'm2']);
  assert.deepEqual(tableMapCandidates(undefined, null, ['m1', 'm2']), ['m1', 'm2']);
  assert.deepEqual(tableMapCandidates(['m2'], null, ['m1', 'm2']), ['m1', 'm2'], 'a repeated query is ignored');
});

test('CampaignLibrary and VttPage use them', () => {
  const lib = readFileSync(new URL('../../packages/client/src/components/campaign/CampaignLibrary.vue', import.meta.url), 'utf8');
  assert.doesNotMatch(lib, /mapId\.slice\(0, 8\)/);
  assert.match(lib, /getEditorMapCard\(props\.campaign\.dmUid, id\)/);
  assert.match(lib, /:is="m\.to \? 'router-link' : 'div'"/);
  const page = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(page, /const askedMap = isDm\.value && !isProving\.value \? route\.query\.map : null;\s+const candidates = tableMapCandidates\(askedMap, sessionMapId, sharedMapIds\.value\);/);
});
