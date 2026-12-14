/**
 * 0.8.363 (WnFIAblZ — "perhaps a monster's card should include a field for what name to display on the token
 * and initiative list … check-boxes on certain parts of a monster's stat block that would make that element visible to
 * the players"): the DM reveals a creature in steps from the token popup; a player reads the ticked parts in the popup
 * and on the creature's initiative row. The model is utils/creatureView (r363-d-creature-view.test.ts).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { creatureFacts, creatureView, shownFacts, REVEAL_PARTS } from '../../packages/client/src/utils/creatureView.ts';

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('the steps offered are the ones asked for: origin/type/keywords, level and role, defenses, powers and traits', () => {
  assert.deepEqual(REVEAL_PARTS.map(p => p.key), ['origin', 'levelRole', 'defenses', 'powers']);
});

test('a player reads only what was ticked, the row and the popup alike', () => {
  const md = JSON.stringify({ origin: 'fey', type: 'humanoid', keywords: [], level: 3, role: 'lurker', resistances: [], vulnerabilities: [], immunities: [], powers: [{ name: 'Fey Step' }], traits: [] });
  const t = { id: 'x', name: 'Eladrin Twilight Incanter', label: 'Creature A', reveal: { levelRole: true } };
  const lines = shownFacts(creatureFacts(md), creatureView({ isDm: false }, t, { showMonsterNames: false }).parts);
  assert.deepEqual(lines.map(l => l.text), ['Level 3 Lurker']);
  const dm = shownFacts(creatureFacts(md), creatureView({ isDm: true }, t, { showMonsterNames: false }).parts);
  assert.equal(dm.length, 4, 'the DM reads every part, an empty defense line included');
});

test('wiring: the popup offers the DM the boxes, the alias, this kind / everyone and the DCs; the page writes them', () => {
  const popup = read('packages/client/src/components/vtt/TokenInfoPopup.vue');
  for (const id of ['popup-reveal', 'reveal-name', 'reveal-alias', 'reveal-kind-show', 'reveal-all-hide', 'reveal-hint', 'popup-known']) {
    assert.match(popup, new RegExp(`data-testid="${id}"`), id);
  }
  assert.match(popup, /v-for="p in REVEAL_PARTS"/);
  const page = read('packages/client/src/pages/VttPage.vue');
  assert.match(page, /@set-reveal="\(id: string, patch: CreatureReveal\) => setCreatureReveal\(\[id\], patch\)"/);
  assert.match(page, /@reveal-kind="revealCreatureKind"/);
  assert.match(page, /:known-facts="knownFactsByToken"/);
  const tracker = read('packages/client/src/components/campaign/InitiativeTracker.vue');
  assert.match(tracker, /data-testid="row-known"/);
});
