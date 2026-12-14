/**
 * 0.8.363 (Discord Nov 30): "I can select any NPC or critter to see their stats and cards, but not the PCs.
 * So I can't manually heal them from the map view." A DM's press on a hero at a by-hand table now opens the Targets
 * panel on it (its vitals; damage, healing, temporary hit points, conditions — written through the character's live
 * doc by useTokenEffects, the record the hero's own sheet uses).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pressOpensHeroCard, pressOpensMonsterPanel } from '../../packages/client/src/utils/monsterPanelGate.ts';

const base = { isDm: true, isDelve: false, isProving: false, tool: 'select', isHero: true, hasStatBlock: false };

test('a DM pressing a hero at a by-hand table gets its card; a monster still gets its stat block', () => {
  assert.equal(pressOpensHeroCard(base), true);
  assert.equal(pressOpensMonsterPanel({ isDm: true, isDelve: false, tool: 'select', isPlayerControlled: true, hasStatBlock: false }), false,
    'the hero has no stat block — before 0.8.363 the press opened nothing');
  assert.equal(pressOpensHeroCard({ ...base, hasStatBlock: true }), false, 'a companion with a stat block keeps the monster panel');
  assert.equal(pressOpensHeroCard({ ...base, isHero: false }), false);
});

test('never a player, a delve, an engine-run fight or another tool', () => {
  assert.equal(pressOpensHeroCard({ ...base, isDm: false }), false);
  assert.equal(pressOpensHeroCard({ ...base, isDelve: true }), false);
  // 0.8.366 (lane A): a fight the table runs keeps the DM's card on a hero (its edits go into the fight).
  assert.equal(pressOpensHeroCard({ ...base, isProving: true }), true);
  assert.equal(pressOpensHeroCard({ ...base, tool: 'measure' }), false);
});

test('the press selects the hero into the Targets panel', () => {
  const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(vtt, /else if \(pressOpensHeroCard\(\{[^}]*\}\)\) \{\s*setTokenSelection\(\[token\.id\]\);\s*showEffectsPanel\.value = true;/);
});
