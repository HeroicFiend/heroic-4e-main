/**
 * 0.8.366 (lane A) — the campaign table locked its DM out for the length of a fight the table ran (Discord
 * Dec 10–11: the turn moved on by itself with the timer off; no token could be touched off its turn; the Monsters and
 * "Fog" windows could not be moved or closed; the Decks picker emptied; "Most of my VTT controls are just gone").
 *
 * One rule (utils/tableAuthority): the DM of a campaign table keeps every DM tool and every token at every moment; a
 * delve has no DM. These pins fail if a gate goes back to `isProving`, the delve's word, for a DM control.
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { dmDropKind, dmRunsTheTable, idleBackstopSeconds, seatDropKind, seatPlaceBlock } from '../../packages/client/src/utils/tableAuthority.ts';

const read = (p: string): string => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('the rule: a campaign table\'s DM, never a delve\'s host', () => {
  assert.equal(dmRunsTheTable({ isDm: true, isDelve: false }), true);
  assert.equal(dmRunsTheTable({ isDm: true, isDelve: true }), false);
  assert.equal(dmRunsTheTable({ isDm: false, isDelve: false }), false);
});

test('the idle backstop: the Turn Timer where set; with none, a delve moves on and a campaign table never does', () => {
  const base = { members: 6, timerSeconds: null, delveBackstop: 600 };
  assert.equal(idleBackstopSeconds({ ...base, isDelve: false }), null, '"I have the timer turned off"');
  assert.equal(idleBackstopSeconds({ ...base, timerSeconds: 0, isDelve: false }), null);
  assert.equal(idleBackstopSeconds({ ...base, isDelve: true }), 600);
  assert.equal(idleBackstopSeconds({ ...base, timerSeconds: 120, isDelve: false }), 120);
  assert.equal(idleBackstopSeconds({ ...base, timerSeconds: 5, isDelve: false }), 30);
  assert.equal(idleBackstopSeconds({ ...base, members: 1, isDelve: true }), null, 'a table of one has nobody to wait for');
});

test('the DM\'s drop in a fight the table runs: the rules\' Move only for its own creature on its own turn', () => {
  assert.equal(dmDropKind({ seated: true, dmPlaysIt: true, itsTurn: true }), 'engineMove');
  assert.equal(dmDropKind({ seated: true, dmPlaysIt: true, itsTurn: false }), 'place');
  assert.equal(dmDropKind({ seated: true, dmPlaysIt: false, itsTurn: true }), 'place', 'a hero, on its turn too');
  assert.equal(dmDropKind({ seated: false, dmPlaysIt: false, itsTurn: false }), 'token');
});

test('a player\'s own token off its turn follows the DM\'s Lock to turn; a delve never places', () => {
  assert.equal(seatDropKind({ itsTurn: true, lockToTurn: true }), 'move');
  assert.equal(seatDropKind({ itsTurn: false, lockToTurn: false }), 'place');
  assert.equal(seatDropKind({ itsTurn: false, lockToTurn: true }), 'locked');
  assert.equal(seatPlaceBlock({ isDelve: false, lockToTurn: false }), null);
  assert.ok(seatPlaceBlock({ isDelve: false, lockToTurn: true }));
  assert.ok(seatPlaceBlock({ isDelve: true, lockToTurn: false }));
});

test('VttPage: the DM\'s controls read the rule, not the delve\'s `isProving`', () => {
  const vtt = read('packages/client/src/pages/VttPage.vue');
  assert.match(vtt, /const dmTable = computed\(\(\) => dmRunsTheTable\(\{ isDm: isDm\.value, isDelve: isDelve\.value \}\)\);/);
  assert.match(vtt, /<div v-if="dmTable" class="topbar-maps">/, 'Maps');
  assert.match(vtt, /<template v-if="dmTable && activeMapId">/, 'Add to the map / Start a fight');
  assert.match(vtt, /:is-proving="isDelve"/, 'the toolbar\'s DM tools (fog, light, names, view, session)');
  assert.match(vtt, /:show-dm-tools="dmTable"/, 'the party panel\'s DM tools');
  assert.match(vtt, /v-if="dmTable && showEffectsPanel && effectsTokens\.length > 0"/, 'the Targets panel');
  assert.match(vtt, /const canDrag = \(dmTable\.value \|\| token\.ownerId === currentUserId\.value/, 'the drag of any token');
  assert.match(vtt, /const isDmMenu = dmTable\.value;/, 'the token menu');
  assert.match(vtt, /if \(!engine \|\| !fogSync \|\| !dmTable\.value\) return;/, 'the fog brush');
  assert.match(vtt, /afkSeconds: \(\) => idleBackstopSeconds\(\{/, 'the idle backstop');
  assert.doesNotMatch(vtt, /return isProving\.value \? DELVE_IDLE_BACKSTOP_S : null;/);
  assert.match(vtt, /cmd\.type === 'Place'\s*\? seatPlaceBlock\(/, 'the host gate on a seat\'s Place');
  assert.match(vtt, /void tableEngine\.placeCreature\(token\.id, to\)/, 'the DM\'s drop of a seated creature');
  assert.match(vtt, /tableEngineForget\(tokenId\);/, 'a removed token leaves the fight');
  assert.doesNotMatch(vtt, /class="vtt-seeas"/, 'the pinned "Fog" box is gone (it is in the Fog menu)');
});

test('the Monsters panel moves and closes; the Decks picker keeps its characters; Start a fight recommends nothing', () => {
  const tep = read('packages/client/src/components/vtt/TableEnginePanel.vue');
  assert.match(tep, /data-testid="table-engine-grip"/);
  assert.match(tep, /data-testid="table-engine-close"/);
  assert.match(tep, /data-testid="table-engine-free-move"/);
  assert.match(tep, /data-testid="table-engine-end-here"/, 'a DM tab that does not run the fight can still end it');
  const pcp = read('packages/client/src/components/vtt/PowerCardsPanel.vue');
  assert.match(pcp, /<template v-if="listCharacters">/);
  assert.doesNotMatch(pcp, /<template v-if="!decksOnly && listCharacters">/);
  assert.match(pcp, /n === 1 && \(decksOnly\.value \|\| /, 'decks-only, one character still stays in the list');
  const sf = read('packages/client/src/components/vtt/StartFightDialog.vue');
  assert.doesNotMatch(sf, /badge="Recommended"/);
  const tb = read('packages/client/src/components/vtt/VttToolbar.vue');
  assert.match(tb, /heading: 'See the fight as'/);
});

test('0.8.367 (lane C): the DEV-only idle override shortens a delve\'s backstop and nothing else; production ignores it', async () => {
  const { devIdleBackstopOverride } = await import('../../packages/client/src/utils/tableAuthority.ts');
  const w = { __h4eIdleBackstopSeconds: 20 };
  assert.equal(devIdleBackstopOverride(false, w), null, 'a production build (DEV false) never reads the window value');
  assert.equal(devIdleBackstopOverride(true, w), 20);
  assert.equal(devIdleBackstopOverride(true, { __h4eIdleBackstopSeconds: 0 }), null);
  assert.equal(devIdleBackstopOverride(true, { __h4eIdleBackstopSeconds: '20' }), null);
  assert.equal(devIdleBackstopOverride(true, undefined), null);
  // Under node there is no Vite env: the default path is the production one, even with the window value set.
  const g = globalThis as { window?: unknown };
  const had = 'window' in g; const prev = g.window;
  g.window = w;
  try {
    assert.equal(devIdleBackstopOverride(), null, 'no import.meta.env.DEV: ignored');
    assert.equal(idleBackstopSeconds({ members: 6, timerSeconds: null, isDelve: true, delveBackstop: 600 }), 600);
    assert.equal(idleBackstopSeconds({ members: 6, timerSeconds: null, isDelve: false, delveBackstop: 600 }), null);
  } finally { if (had) g.window = prev; else delete g.window; }
  const src = read('packages/client/src/utils/tableAuthority.ts');
  assert.match(src, /return import\.meta\.env\?\.DEV === true;/, 'the override is gated on Vite\'s DEV flag');
});
