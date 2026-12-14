/**
 * 0.8.353 (lane T-TARGET) — 3Nz2LHGDRanB1AD3kLCs (Split the Tree). The Targets panel's side of a counted pick:
 * a pick past the card's count, or a creature too far from the others for "two creatures within 3 squares of each
 * other", is marked with the reason before the roll (the firing gate reads the first illegal card's reason), and the lit
 * creatures narrow once the first target is chosen.
 *
 * Run: node --import tsx --test tests/unit/t-target-1106.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { litForPick, maxTargetsOf, pickRuleMarks } from '../../packages/client/src/utils/targetPickRules.ts';
import { fireGate } from '../../packages/client/src/components/proving/engineUi.ts';

const at = (id: string, x: number, y: number) => ({ id, name: id, pos: { x, y }, sizeCells: 1 });
// The reporter's room, reduced: the wyrmling (12,3) and the lasher (10,3) 2 apart; the fighter (12,5); the goblin (2,5).
const CREATURES = [at('wyrm', 12, 3), at('lasher', 10, 3), at('fighter', 12, 5), at('goblin', 2, 5), at('warlord', 17, 4)];
const SPLIT = { count: 'two' as const, mutual: { within: 3 } };

test('maxTargetsOf reads the counted forms (numbers past three included)', () => {
  assert.equal(maxTargetsOf({ count: 'one' }), 1);
  assert.equal(maxTargetsOf({ count: 'two' }), 2);
  assert.equal(maxTargetsOf({ count: 'three' }), 3);
  assert.equal(maxTargetsOf({ count: 4 }), 4);
  assert.equal(maxTargetsOf({ count: 'each' }), null);
});

test('Split the Tree: the wyrmling and the lasher are a legal pick', () => {
  assert.deepEqual(pickRuleMarks(['wyrm', 'lasher'], CREATURES, SPLIT, 'Split the Tree'), {});
});

test('a third pick is marked with the count', () => {
  const marks = pickRuleMarks(['wyrm', 'lasher', 'fighter'], CREATURES, SPLIT, 'Split the Tree');
  assert.deepEqual(Object.keys(marks), ['fighter']);
  assert.match(marks.fighter, /takes 2 targets/);
});

test('a partner farther than 3 squares is marked with the distance', () => {
  const marks = pickRuleMarks(['wyrm', 'goblin'], CREATURES, SPLIT, 'Split the Tree');
  assert.deepEqual(Object.keys(marks), ['goblin']);
  assert.match(marks.goblin, /within 3 squares of each other — wyrm and goblin are 10 squares apart/);
});

test('the lit creatures narrow to those within 3 squares of the first pick', () => {
  const legal = ['wyrm', 'lasher', 'fighter', 'goblin', 'warlord'];
  assert.deepEqual(litForPick(legal, [], CREATURES, SPLIT), legal, 'nothing picked: everything legal stays lit');
  assert.deepEqual(litForPick(legal, ['wyrm'], CREATURES, SPLIT), ['wyrm', 'lasher', 'fighter']);
  assert.deepEqual(litForPick(legal, ['goblin'], CREATURES, SPLIT), ['goblin']);
  // A card without the distance rule leaves the lit set alone.
  assert.deepEqual(litForPick(legal, ['wyrm'], CREATURES, { count: 'two' }), legal);
});

test('the firing gate refuses the over-count pick and the far pair', () => {
  const base = { power: { kind: 'attack' as const, usable: true, whyNot: null, selfTargets: false, targetFilter: 'creature' as const }, inCombat: true, isTurn: true, needsTemplate: false };
  const over = fireGate({ ...base, targetCount: 3, maxTargets: 2, illegalWhy: null });
  assert.equal(over.canRoll, false);
  const marks = pickRuleMarks(['wyrm', 'goblin'], CREATURES, SPLIT, 'Split the Tree');
  const far = fireGate({ ...base, targetCount: 2, maxTargets: 2, illegalWhy: marks.goblin });
  assert.equal(far.canRoll, false);
  assert.match(String(far.whyNot), /10 squares apart/);
  const ok = fireGate({ ...base, targetCount: 2, maxTargets: 2, illegalWhy: null });
  assert.equal(ok.canRoll, true);
});

test('source pin: the Targets panel model applies the pick rules to its target cards and lit creatures', () => {
  const src = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(src, /if \(vp\) legalTargetIds = provingApplyPickRules\(vp, selected, v\.combatants, targets, legalTargetIds\);/);
  const helper = src.slice(src.indexOf('function provingApplyPickRules('), src.indexOf('function provingApplyPickRules(') + 900);
  assert.match(helper, /pickRuleMarks\(selected, creatures, vp\.targets, vp\.name\)/);
  assert.match(helper, /t\.legal = false; t\.whyNot = marks\[t\.id\]/);
  // The pick rules run before the firing gate reads the cards' legality.
  assert.ok(src.indexOf('provingApplyPickRules(vp, selected') < src.indexOf('const gate = fireGate({'), 'applied before the gate');
});
