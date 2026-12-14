/**
 * Power-card extra-line reconstruction (Discord 2026-08-08):
 * monk stance powers keep their granted attack in bare leading-space keys
 * — the whole block must render in book order, never as an orphaned Hit
 * with its Attack dumped at the bottom.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { collectExtraLines } from '../../packages/client/src/components/powercards/types.js';

test('bare leading-space block (Whirling Mantis Step shape): full attack, book order', () => {
  const fields = {
    Effect: 'You assume the whirling mantis stance.',
    ' Target': 'One or two creatures',
    ' Attack': 'Dexterity vs. Reflex',
    ' Hit': '1d8 + Dexterity modifier damage.',
    ' Miss': 'Half damage.',
  };
  const lines = collectExtraLines(fields, new Set(['Effect'])) ?? [];
  const labels = lines.map(l => l.label);
  assert.deepEqual(labels, ['Target', 'Attack', 'Hit', 'Miss'],
    `stance attack renders complete and in book order (got ${labels.join(' → ')})`);
});

test('range line keyed by its own text lands with the secondary attack (Tsunami Throw)', () => {
  const fields = {
    'Primary Target': 'The triggering enemy',
    'Primary Attack': 'Dexterity vs. Fortitude',
    Hit: '1d8 + Dexterity modifier damage.',
    Effect: 'You push the primary target up to 5 squares.',
    ' Secondary Target': 'Each creature other than the primary target in the burst',
    ' Close burst 1': 'centered on the primary target',
    ' Secondary Attack': 'Dexterity vs. Fortitude',
    ' Hit': '1d8 + Dexterity modifier damage, and the secondary target falls prone.',
  };
  const lines = collectExtraLines(fields, new Set(['Primary Target', 'Primary Attack', 'Hit', 'Effect'])) ?? [];
  const labels = lines.map(l => l.label);
  assert.deepEqual(labels, ['Secondary Target', 'Close burst 1', 'Secondary Attack', 'Hit'],
    `range line rides with the secondary attack (got ${labels.join(' → ')})`);
});

test('secondary-attack powers keep their ordering', () => {
  const fields = {
    ' Secondary Target': 'The same creature',
    ' Secondary Attack': 'Strength vs. Fortitude',
    ' Hit': 'The target is knocked prone.',
  };
  const lines = collectExtraLines(fields, new Set()) ?? [];
  const labels = lines.map(l => l.label);
  assert.deepEqual(labels, ['Secondary Target', 'Secondary Attack', 'Hit'],
    `secondary block precedes its Hit (got ${labels.join(' → ')})`);
});

test('augment powers unchanged: spaced keys label as augment overrides', () => {
  const fields = {
    Augment: '2',
    ' Attack': 'Charisma vs. Will',
    ' Hit': '2d8 + Charisma modifier psychic damage.',
  };
  const lines = collectExtraLines(fields, new Set()) ?? [];
  assert.ok(lines.every(l => l.label.includes('(Augment 2)')),
    `augment labels preserved (got ${lines.map(l => l.label).join(' | ')})`);
});
