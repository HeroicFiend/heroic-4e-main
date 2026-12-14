/**
 * The power picker's compact row.
 *
 * A user (D&D Discord, 0.8.314 wave): "when making power selection, showing
 * the entire cards should be an option rather than mandatory. It should also
 * list an option to just show on utilities usage."
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { oneLine, powerRowModel, shortAction, showsCard } from '../../packages/client/src/utils/powerRow.js';

const LANCE_OF_FAITH = {
  name: 'Lance of Faith',
  level: 1,
  powerUsage: 'At-Will',
  actionType: 'Standard action',
  attackType: 'Ranged',
  fullAttackType: 'Ranged 5',
  keywords: ['Divine', 'Implement', 'Radiant'],
  shortDescription: 'A ray of light streaks toward your foe.',
  fields: {
    Hit: '1d8 + Wisdom modifier radiant damage, and one ally you can see gains a +2 power bonus to his or her next attack roll against the target.',
    Attack: 'Wisdom vs. Reflex',
    'Action Type': 'Standard action',
    'Attack Type': 'Ranged 5',
  },
};

test('the row carries what a scan needs', () => {
  const row = powerRowModel(LANCE_OF_FAITH);
  assert.equal(row.name, 'Lance of Faith');
  assert.equal(row.level, 'Lvl 1');
  assert.equal(row.usage, 'At-Will');
  assert.equal(row.action, 'Standard', 'the word without "action"');
  assert.equal(row.range, 'Ranged 5', 'the FULL range, never the bare "Ranged"');
  assert.equal(row.keywords, 'Divine, Implement, Radiant');
  assert.equal(row.lineLabel, 'Hit');
  assert.ok(row.line.startsWith('1d8 + Wisdom modifier radiant damage'));
});

test('a power with no Hit falls to Effect, then Trigger, then the blurb', () => {
  assert.equal(powerRowModel({ name: 'A', fields: { Effect: 'You shift 2.' } }).lineLabel, 'Effect');
  assert.equal(powerRowModel({ name: 'A', fields: { Trigger: 'An enemy hits you.' } }).lineLabel, 'Trigger');
  const blurb = powerRowModel({ name: 'A', shortDescription: 'You feel better.' });
  assert.equal(blurb.lineLabel, '');
  assert.equal(blurb.line, 'You feel better.');
});

test('a long rules paragraph becomes one line, cut on a word', () => {
  const long = oneLine('a'.repeat(40) + ' ' + 'b'.repeat(200), 60);
  assert.ok(long.endsWith('…'));
  assert.ok(long.length <= 61);
  assert.equal(oneLine('  spaced   out  '), 'spaced out');
  assert.equal(oneLine(null), '');
});

test('action words lose the trailing "action"', () => {
  assert.equal(shortAction('Minor action'), 'Minor');
  assert.equal(shortAction('Immediate Interrupt'), 'Immediate Interrupt');
  assert.equal(shortAction(null), '');
  // 0.8.317: "Reaction" ends in "action" — the old `\s*` cut printed "Immediate Re"; "No Action" printed "No".
  assert.equal(shortAction('Immediate Reaction'), 'Immediate Reaction');
  assert.equal(shortAction('No Action'), 'No action');
  assert.equal(shortAction('Standard Actions'), 'Standard');
});

test('the Cards view still shows every card', () => {
  assert.equal(showsCard(LANCE_OF_FAITH, 'cards', false), true);
  assert.equal(showsCard(LANCE_OF_FAITH, 'cards', true), true);
});

test('compact for attacks, cards for the utilities', () => {
  assert.equal(showsCard(LANCE_OF_FAITH, 'compact', false), false, 'plain compact: no card');
  assert.equal(showsCard(LANCE_OF_FAITH, 'compact', true, 'At-Will'), false, 'an attack stays a row');
  // A class utility prints its usage as Encounter — the SLOT is what says
  // "utility", so the picker's tab answers for it.
  assert.equal(showsCard({ name: 'Shield of Faith', powerUsage: 'Encounter' } as never, 'compact', true, 'Utility'), true);
  assert.equal(showsCard({ name: 'X', powerUsage: 'Utility' } as never, 'compact', true), true);
  assert.equal(showsCard({ name: 'X', powerUsage: 'Daily', powerType: 'Utility' } as never, 'compact', true), true);
});
