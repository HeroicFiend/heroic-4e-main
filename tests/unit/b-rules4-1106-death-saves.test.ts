/**
 * 0.8.353 (B-RULES4 item 7): the death-save rule outside the engine, re-read against prod's glossary "Dying and Death"
 * (sheepy_glossary_glossary341, Nov 6): "9 or Lower: … If this result comes up three times before the adventurer takes
 * a short or an extended rest, he or she dies. 10–19: No change. 20 or Higher: … spend a healing surge … considered to
 * have 0 hit points …". T-RULES noted the sheet's old "three 10+ = stabilized"; B-RULES2 replaced it. This pins the rule
 * both sheet surfaces read (shared/rules/deathSaves: the session controls via useLiveState, the table's HP drawer via
 * useCombatResources.rollDeathSave) and the offline fix the browser probe found (useLiveState commit no longer awaits a
 * queued write, whose promise settles only on reconnect — the outcome line never appeared offline).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { judgeDeathSave, healCheckStabilizes, deathSaveLine } from '../../packages/shared/src/rules/deathSaves.ts';

test('9 or lower fails (third = dead), 10–19 nothing, 20+ surge; Heal DC 15 stabilizes', () => {
  assert.deepEqual(judgeDeathSave(9, 0), { total: 9, result: 'fail', failures: 1, dead: false, toDie: 3 });
  assert.deepEqual(judgeDeathSave(1, 2), { total: 1, result: 'fail', failures: 3, dead: true, toDie: 3 });
  for (const t of [10, 15, 19]) assert.deepEqual(judgeDeathSave(t, 2), { total: t, result: 'none', failures: 2, dead: false, toDie: 3 });
  for (const t of [20, 23]) assert.deepEqual(judgeDeathSave(t, 2), { total: t, result: 'surge', failures: 2, dead: false, toDie: 3 });
  assert.equal(healCheckStabilizes(14), false);
  assert.equal(healCheckStabilizes(15), true);
  assert.match(deathSaveLine('Vex', judgeDeathSave(20, 0), { surgeSpent: true }), /20 or higher, spends a healing surge and wakes/);
  assert.match(deathSaveLine('Vex', judgeDeathSave(20, 0), { surgeSpent: false }), /no healing surge left: nothing happens/);
});

test('both sheet surfaces judge with the shared rule; no success track stabilizes anyone', () => {
  const cr = readFileSync(new URL('../../packages/client/src/composables/useCombatResources.ts', import.meta.url), 'utf8');
  const fn = cr.slice(cr.indexOf('function rollDeathSave('), cr.indexOf('function stabilize('));
  assert.match(fn, /judgeDeathSave\(roll, deathSaves\.value\.failures, deathSavesToDie\.value\)/); // 0.8.360: and the character's own count
  assert.doesNotMatch(fn, /successes\s*\+\s*1|successes >= 3/);
  const live = readFileSync(new URL('../../packages/client/src/composables/useLiveState.ts', import.meta.url), 'utf8');
  assert.match(live, /deathSaveRollPatch\(s, total, deathSavesToDie\.value\)/);
});

test('offline, a queued live write is not awaited (its promise settles only on reconnect)', () => {
  const live = readFileSync(new URL('../../packages/client/src/composables/useLiveState.ts', import.meta.url), 'utf8');
  const commit = live.slice(live.indexOf('async function commit('), live.indexOf('// ── Public API'));
  assert.doesNotMatch(commit, /await writeUpdate\(/);
  assert.equal((commit.match(/void writeUpdate\(charId, patch\)\.catch\(/g) ?? []).length, 2);
});
