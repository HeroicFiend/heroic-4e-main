/**
 * Ghost template powers → studio cards (2026-08-01: "ghost does not
 * have cards in power studio"). The blocks are not compendium entries, so conversion —
 * not API hydration — produces the cards. Filter must match the sheet's:
 * powers of the character's level or lower, plus the cause-of-death power.
 * Since 0.8.369 the blocks are site content; this uses made-up content of the same shape.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { ghostCardsFor, ghostPowerCard } from '../../packages/client/src/components/powercards/ghostCards.js';
import type { CharacterTemplatesContent, GhostPowerBlock } from '../../packages/client/src/data/characterTemplates.js';

const CHILL: GhostPowerBlock = {
  level: 1, name: 'Chill Brush', flavor: 'A made-up flavor line.', usage: 'At-Will', keywords: ['Cold'],
  action: 'Standard Action', range: 'Melee 1',
  lines: ['Target: One creature', 'Attack: Level + 3 vs. Reflex', 'Hit: 1d6 cold damage.', 'Special: Counts as a melee basic attack.'],
};
const FADE: GhostPowerBlock = {
  level: 1, name: 'Fade Away', flavor: 'Another made-up line.', usage: 'Encounter', keywords: [],
  action: 'Immediate Reaction', range: 'Personal',
  lines: ['Trigger: An enemy hits you with chill brush', 'Effect: You become invisible until the end of your next turn.'],
};
const WAIL: GhostPowerBlock = {
  level: 11, name: 'Hollow Wail', flavor: 'A third made-up line.', usage: 'Encounter', keywords: ['Thunder'],
  action: 'Standard Action', range: 'Close burst 2',
  lines: ['Target: Each enemy in the burst', 'Attack: Level + 5 vs. Will', 'Hit: 2d6 thunder damage.', 'A plain line with no label.'],
};
const STARE: GhostPowerBlock = {
  level: 1, name: 'Empty Stare', flavor: 'A cause-of-death power.', usage: 'At-Will', keywords: [],
  action: 'Minor Action', range: 'Ranged 5', lines: ['Effect: The target is slowed.'],
};
const CONTENT: CharacterTemplatesContent = {
  meta: { id: 'ghost', name: 'Ghost', source: 'Stand-in source', summary: 'Made-up summary.', note: 'Made-up note.' },
  traits: [{ name: 'Made-up Trait', text: 'Made-up text.' }],
  powers: [CHILL, FADE, WAIL],
  causesOfDeath: [
    { id: 'stared-down', name: 'Stared Down', requirement: 'Made up.', benefit: 'You gain empty stare.', power: STARE },
    { id: 'plain', name: 'Plain', requirement: 'Made up.', benefit: 'Nothing extra.' },
  ],
};

test('no template or no content → no cards; ghost template → level-filtered cards', () => {
  assert.deepEqual(ghostCardsFor(null, 30, CONTENT), []);
  assert.deepEqual(ghostCardsFor({ id: 'vampire' } as any, 30, CONTENT), []);
  assert.deepEqual(ghostCardsFor({ id: 'ghost' }, 30, null), [], 'content not loaded: nothing, no throw');

  const l1 = ghostCardsFor({ id: 'ghost' }, 1, CONTENT);
  assert.deepEqual(l1.map(c => c.name), ['Chill Brush', 'Fade Away']);
  assert.ok(!l1.some(c => c.level && c.level > 1), 'no higher-level powers at L1');

  const l30 = ghostCardsFor({ id: 'ghost' }, 30, CONTENT);
  assert.equal(l30.length, CONTENT.powers.length, 'all powers at L30 (no cause)');
});

test('cause-of-death power rides along when leveled; a cause without a power adds nothing', () => {
  const withCause = ghostCardsFor({ id: 'ghost', causeOfDeath: 'stared-down' }, 30, CONTENT);
  assert.deepEqual(withCause.map(c => c.name), ['Chill Brush', 'Fade Away', 'Hollow Wail', 'Empty Stare']);
  assert.equal(ghostCardsFor({ id: 'ghost', causeOfDeath: 'plain' }, 30, CONTENT).length, 3);
  assert.equal(ghostCardsFor({ id: 'ghost', causeOfDeath: 'unknown' }, 30, CONTENT).length, 3);
});

test('block lines map to card fields, extras preserved', () => {
  const card = ghostPowerCard(CHILL);
  assert.equal(card.usage, 'At-Will');
  assert.equal(card.actionType, 'Standard Action');
  assert.equal(card.attackType, 'Melee 1');
  assert.equal(card.attack, 'Level + 3 vs. Reflex');
  assert.equal(card.hit, '1d6 cold damage.');
  assert.equal(card.special, 'Counts as a melee basic attack.');
  assert.equal(card.target, 'One creature');
  assert.equal(card.sourceBook, 'Dragon 420');
  assert.equal(card.powerType, 'Attack');
  assert.equal(card.typeLine, 'Ghost');

  const card2 = ghostPowerCard(FADE);
  assert.equal(card2.usage, 'Encounter');
  assert.match(card2.trigger ?? '', /chill brush/);
  assert.equal(card2.powerType, 'Utility');

  const card3 = ghostPowerCard(WAIL);
  assert.equal(card3.typeLine, 'Ghost Level 11');
  assert.deepEqual(card3.extraLines, [{ key: 'Effect', label: '', text: 'A plain line with no label.' }]);
});
