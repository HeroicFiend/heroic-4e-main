/**
 * 0.8.365: a practice delve started in one quick go (scripts/qa-tmp/live-start-probe.mjs, on
 * the live site) sat at "Starting…" for 150 s with the hero strip reading "tester 0/0": the run itself stayed in the
 * lobby with no `starting` marker and no `startError`, so the Start's preparation was waiting on a read that never
 * came back. The guards (proving/startGuards.ts): every preparation step is time-limited and ends in the
 * "Could not prepare the party" toast with the button back; the lobby reads a new run back and refuses one whose seat
 * does not hold its hero; the lobby's pick must be a loaded character of the chosen level.
 *
 * Run: node --import tsx --test tests/unit/delve-start-guards-1206.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { boundedStep, runSeatProblem } from '../../packages/client/src/proving/startGuards.ts';

const read = (rel: string) => fs.readFileSync(new URL(`../../packages/client/src/${rel}`, import.meta.url), 'utf8');

test('a preparation step that never answers ends with its name; one that answers passes its value through', async () => {
  await assert.rejects(boundedStep(new Promise(() => { /* never */ }), 'reading the party', 20), /reading the party took longer than 0 seconds/);
  assert.equal(await boundedStep(Promise.resolve(7), 'x', 20), 7);
  assert.equal(await boundedStep(undefined, 'no refresh hook', 20), undefined);
  await assert.rejects(boundedStep(Promise.reject(new Error('A linked character is unavailable.')), 'x', 1000), /unavailable/);
});

test('a new run is handed to the table only with its hero seated, built and stamped', () => {
  const clone = { id: 'c1', payload: { level: 1 }, cachedStats: { maxHp: 25 } };
  assert.equal(runSeatProblem({ characterIds: ['c1'] }, ['c1'], [clone]), null);
  assert.equal(runSeatProblem({ characterIds: [] }, ['c1'], [clone]), 'your hero was not linked to the run');
  assert.equal(runSeatProblem(null, ['c1'], [clone]), 'your seat was not saved');
  assert.equal(runSeatProblem({ characterIds: ['c1'] }, ['c1'], [null]), 'your hero\'s copy was not saved');
  assert.equal(runSeatProblem({ characterIds: ['c1'] }, ['c1'], [{ id: 'c1', payload: { level: 1 } }]), 'your hero\'s copy has no stats');
  assert.equal(runSeatProblem({ characterIds: ['c1', 'c2'] }, ['c1', 'c2'], [clone, { id: 'c2', cachedStats: {} }]), 'your hero\'s copy has no build');
  assert.equal(runSeatProblem({ characterIds: ['c1'] }, [], []), 'no hero was picked');
});

test('wiring: the Start bounds every step before its first write; the lobby confirms the seat and its pick', () => {
  const run = read('composables/useDelveRun.ts');
  const start = run.slice(run.indexOf('async function start(): Promise<void>'), run.indexOf('await markDelveStarting('));
  for (const step of ["boundedStep(deps.refreshParty?.({ requireComplete: true }), 'reading the party')", "boundedStep(sourceVersions(seats), 'reading the characters')",
    "'building the dungeon')", "boundedStep(loadHeroSetup(hs), 'preparing a hero sheet')", "'reading the party again')", "'reading the characters again')"]) {
    assert.ok(start.includes(step), step);
  }
  assert.doesNotMatch(start, /await (deps\.refreshParty|sourceVersions|buildDelve|loadHeroSetup)\(/, 'no unbounded wait before the first write');
  const create = read('composables/useProvingRun.ts');
  const body = create.slice(create.indexOf('export async function createProvingRun'), create.indexOf('export function delvePatch'));
  assert.ok(body.indexOf('await confirmRunSeated(') > body.indexOf('await updateMemberCharacters('), 'read back after the link');
  assert.ok(body.indexOf('await confirmRunSeated(') < body.indexOf('return { campaignId: campRef.id }'));
  const lobby = read('pages/ProvingGroundsPage.vue');
  assert.match(lobby, /if \(!practiceChars\.value\.some\(c => c\.id === practiceCharId\.value\)\)/);
  assert.match(lobby, /watch\(practiceChars, \(list\) => \{ if \(practiceCharId\.value && !list\.some/);
  assert.match(lobby, /:disabled="!practiceCharId \|\| busy !== '' \|\| loading"/);
});
