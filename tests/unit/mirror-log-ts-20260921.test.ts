/**
 * 0.8.314 — (Discord): "the last attack that cleared a room could be the rest of the
 * missing log entries."
 *
 * The engine and the log projection put the swing before the room-cleared row
 * (packages/shared/tests/combat/fix-0.8.314-room-clearing-attack-row.test.ts). The Firestore STAMP did not:
 * `useCombatLog.record()` stamped every row with its own `Date.now()` and `mirrorLog` writes a whole batch
 * in one synchronous loop, so the killing swing, the deaths, "Room cleared!" and "Encounter cleared!" all
 * carried the same millisecond. The feed reads `orderBy('ts','desc')` with a page limit and Firestore
 * auto-ids are random, so ties come back in arbitrary order — and a tie straddling the page boundary loses
 * rows outright.
 *
 * `mirrorLog` is lifted out of `useEngineMirrors.ts` as source and run over a fake recorder with a frozen
 * clock: within a batch and across two batches in the same millisecond, `ts` must strictly increase.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../packages/client/src/composables/useEngineMirrors.ts', import.meta.url), 'utf8');

/**
 * NOTE: `mirrorLog` is EVALUATED as source with a fixed parameter list. Anything new it references — a
 * helper, an import, another mirror — is a ReferenceError here, not a readable failure. Add the name to the
 * `new Function(...)` list below and pass a stub.
 */
function mirrorLogHarness(now: () => number) {
  const start = src.indexOf('let lastLogTs = 0;');
  assert.ok(start > 0, 'the batch stamp base is gone — re-read this test');
  const end = src.indexOf('/** The host calls this with every applied result. */');
  assert.ok(end > start, 'mirrorLog no longer sits where this test slices it');
  // `new Function` parses JavaScript, so the two type annotations in the slice come off first. Both are
  // asserted: if the signature changes shape this test says so rather than failing as a SyntaxError.
  let body = src.slice(start, end);
  for (const [ts, js] of [
    ['function mirrorLog(state: EncounterState, events: EncounterEvent[]): void {', 'function mirrorLog(state, events) {'],
  ] as const) {
    assert.ok(body.includes(ts), `mirrorLog's "${ts}" is gone — re-read this test`);
    body = body.replace(ts, js);
  }
  const written: Array<{ ts: number; note: string }> = [];
  const deps = { recordLog: async (entry: { ts: number; note: string }) => { written.push(entry); } };
  // 0.8.317: the batch goes through `holdOpenAttacks` (an attack paused on a window waits for the batch that
  // finishes it) and `combatLogFromEventsSafely` (a throw costs only what threw). Stubbed as pass-throughs:
  // this test is about the stamps.
  const make = new Function('combatLogFromEventsSafely', 'holdOpenAttacks', 'heldEvents', 'lastLogState', 'attackFacts', 'deps', 'console', 'Date',
    `${body}\nreturn mirrorLog;`);
  const drafts = (n: number) => Array.from({ length: n }, (_, i) => ({ entry: { note: `row ${i}` }, dmPrivate: null }));
  let count = 1;
  const mirrorLog = make(
    () => drafts(count), (_s: unknown, events: unknown[]) => events, [], null, new Map(), deps, console,
    { ...Date, now },
  ) as (state: unknown, events: unknown[]) => void;
  return { written, run: (rows: number) => { count = rows; mirrorLog({}, [{}]); } };
}

test('every row of one batch gets its own, increasing stamp', () => {
  const h = mirrorLogHarness(() => 1_000_000);
  h.run(5);
  assert.equal(h.written.length, 5);
  const ts = h.written.map(r => r.ts);
  assert.deepEqual(ts, [1_000_000, 1_000_001, 1_000_002, 1_000_003, 1_000_004], ts.join(','));
  for (let i = 1; i < ts.length; i += 1) assert.ok(ts[i] > ts[i - 1], `row ${i} did not advance`);
});

test('two batches in the same millisecond do not collide', () => {
  const h = mirrorLogHarness(() => 1_000_000);   // a frozen clock: the worst case
  h.run(3);
  h.run(3);
  const ts = h.written.map(r => r.ts);
  assert.equal(new Set(ts).size, 6, `duplicate stamps: ${ts.join(',')}`);
  for (let i = 1; i < ts.length; i += 1) assert.ok(ts[i] > ts[i - 1], `batch 2 row ${i} went backwards: ${ts.join(',')}`);
});

test('a clock that has moved on is used, rather than counting up from the old base', () => {
  let clock = 1_000_000;
  const h = mirrorLogHarness(() => clock);
  h.run(2);
  clock = 2_000_000;
  h.run(2);
  const ts = h.written.map(r => r.ts);
  assert.deepEqual(ts, [1_000_000, 1_000_001, 2_000_000, 2_000_001], ts.join(','));
});

test('an empty batch writes nothing and does not move the base', () => {
  const h = mirrorLogHarness(() => 1_000_000);
  h.run(0);
  assert.equal(h.written.length, 0);
  h.run(1);
  assert.deepEqual(h.written.map(r => r.ts), [1_000_000]);
});
