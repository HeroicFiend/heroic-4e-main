/**
 * 0.8.317 round 2, lane E1 — the seat-facing halves of two engine items that live in the client.
 *
 *  - Shocking Flame (a genasi with two manifestations): each manifestation's +2 is its own stamped rider whose toggle
 *    sits INSIDE the rider's scope ("Manifesting stormsoul" AND a melee attack). The actor panel offered a toggle only
 *    for a predicate that WAS a manual leaf, so a nested one could never be switched on. `manualPredicateLabel` finds
 *    it; VttPage builds its conditionals from it.
 *  - "103 skill-check powers print no DC": a check whose success or failure the card acts on, printed with no DC,
 *    prints the moderate DC for the level on the card — the number the delve rolls against. The table the DM screen
 *    and the encounter builder read is the one the engine reads.
 *
 * Run: node --import tsx --test tests/unit/e1-manual-toggle-and-check-dc.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { manualPredicateLabel } from '../../packages/client/src/components/proving/engineUi.js';
import { DC_BY_LEVEL, dcsForLevel, moderateDc } from '../../packages/client/src/data/skillChallengeDCs.js';
import { DC_BY_LEVEL as SHARED_DC_BY_LEVEL } from '@heroic4e/shared/rules/skillDcs.js';

const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('a manual part is found at the top, inside a scope and inside an either-or; a negated one is not offered', () => {
  assert.equal(manualPredicateLabel({ kind: 'manual', label: 'wielding a dagger' }), 'wielding a dagger');
  // E1 fix round: inside a scope, only a manual part the grammar UNDERSTOOD (`toggle`) is offered — a state the seat
  // switches in play, like a genasi's manifestation.
  assert.equal(manualPredicateLabel({ kind: 'and', all: [{ kind: 'always' }, { kind: 'manual', label: 'Manifesting stormsoul', toggle: true }] }), 'Manifesting stormsoul');
  assert.equal(manualPredicateLabel({ kind: 'or', any: [{ kind: 'always' }, { kind: 'and', all: [{ kind: 'manual', label: 'Manifesting firesoul', toggle: true }] }] }), 'Manifesting firesoul');
  assert.equal(manualPredicateLabel({ kind: 'not', p: { kind: 'manual', label: 'bloodied' } }), null, 'switching it on would switch the bonus off');
  assert.equal(manualPredicateLabel({ kind: 'always' }), null);
  assert.equal(manualPredicateLabel(null), null);
});

test('a nested manual part the grammar could NOT read (a feature scope it reported) offers no toggle — the bonus stays off', () => {
  assert.equal(manualPredicateLabel({ kind: 'and', all: [{ kind: 'attackType', any: ['melee'] }, { kind: 'manual', label: 'while you are within your ally\'s aura' }] }), null);
  // As before 0.8.317: a predicate that IS a manual leaf is still the seat's toggle.
  assert.equal(manualPredicateLabel({ kind: 'manual', label: 'while you are within your ally\'s aura' }), 'while you are within your ally\'s aura');
});

test('VttPage offers a toggle for every modifier with a manual part, labelled by that part', () => {
  const script = read('../../packages/client/src/pages/VttPage.vue');
  const at = script.indexOf('const conditionals: ActorConditional[]');
  assert.ok(at > 0, 'the actor panel\'s conditionals not found');
  const block = script.slice(at, at + 400);
  assert.match(block, /filter\(m => manualPredicateLabel\(m\.predicate\) != null\)/);
  assert.match(block, /label: manualPredicateLabel\(m\.predicate\) \?\? m\.source/);
});

test('the DC table the DM screen reads is the one the engine reads', () => {
  assert.equal(DC_BY_LEVEL, SHARED_DC_BY_LEVEL, 'one table, re-exported');
  assert.deepEqual(dcsForLevel(1), { easy: 8, moderate: 12, hard: 19 });
  assert.equal(moderateDc(5), 15);
  assert.equal(moderateDc(30), 32);
  assert.equal(moderateDc(0), 12, 'clamped to level 1');
});

test('both power-card builders add the check-DC line, read by the one grammar', () => {
  const src = read('../../packages/client/src/composables/useSheetPowerCards.ts');
  assert.equal(src.split('...checkDcLines(d),').length - 1, 2, 'the full card and the compact rows both carry it');
  const fn = src.slice(src.indexOf('function checkDcLines'), src.indexOf('function conditionalFeatLines'));
  assert.match(fn, /unprintedSkillChecks\(/, 'the grammar says which checks print none');
  assert.match(fn, /moderateDc\(level\)/, 'the number is the moderate DC for the level');
});
