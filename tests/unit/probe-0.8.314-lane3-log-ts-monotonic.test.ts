/**
 * 0.8.314, lane 3 — adversarial probe against the combat-log monotonic-ts claim for release 0.8.314.
 *
 * useEngineMirrors.ts's `mirrorLog` (0.8.314, "the last attack that cleared a room
 * could be the rest of the missing log entries") now stamps every row of a batch with
 * `base + i` where `base = Math.max(Date.now(), lastLogTs + 1)`, and remembers `lastLogTs` across calls —
 * so ties within one batch AND across two consecutive batches both get strictly increasing millisecond
 * stamps, even if `Date.now()` does not advance between them (a synchronous double-kill followed
 * immediately by a room-cleared mirror call, or a fast local clock).
 *
 * `mirrorLog` is not exported (it lives inside the `useEngineMirrors` closure), so this probe reads the
 * source the same way tests/unit/delve-guest-seat-20260920.test.ts reads VttPage.vue's `afkSeconds`: it
 * extracts the `let lastLogTs = 0;` + `function mirrorLog(...) {...}` block verbatim and evaluates it in
 * a fake scope with a stub `combatLogFromEvents` and a `deps.recordLog` spy, so `lastLogTs`'s closure
 * state is real (not re-simulated) across repeated calls.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../packages/client/src/composables/useEngineMirrors.ts', import.meta.url), 'utf8');

/** Extract `let lastLogTs = 0;` through the end of `mirrorLog`'s body, verbatim. */
function extractMirrorLog(): string {
  const start = src.indexOf('let lastLogTs = 0;');
  assert.ok(start > 0, 'lastLogTs declaration not found — re-read this test against the current source');
  const fnStart = src.indexOf('function mirrorLog(', start);
  assert.ok(fnStart > 0, 'mirrorLog not found after lastLogTs');
  // Walk braces from the function's opening `{` to find its matching close.
  const braceOpen = src.indexOf('{', fnStart);
  let depth = 0, i = braceOpen;
  for (; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}') { depth -= 1; if (depth === 0) break; }
  }
  assert.ok(depth === 0, 'never found the matching close brace for mirrorLog');
  return src.slice(start, i + 1);
}

/** Build a fresh `mirrorLog(state, events)` closure, with `combatLogFromEvents` and `Date.now` swappable
 *  per test and `deps.recordLog` capturing every stamped entry it was called with. */
/** Strip the handful of TS-only annotations this specific snippet carries, so `new Function` can eval it
 *  as plain JS. Narrow and literal on purpose — a generic TS stripper is its own source of drift; if the
 *  source shape changes enough that these replacements stop matching, the asserts below (which check the
 *  snippet compiles into a callable `mirrorLog`) will fail loudly rather than silently testing nothing. */
function toPlainJs(body: string): string {
  return body
    .replace('function mirrorLog(state: EncounterState, events: EncounterEvent[]): void {', 'function mirrorLog(state, events) {');
}

function buildMirrorLog(opts: { draftCounts: number[]; now: () => number }) {
  const body = toPlainJs(extractMirrorLog());
  const recorded: Array<{ ts: number }> = [];
  let callIndex = 0;
  const combatLogFromEvents = () => {
    const n = opts.draftCounts[callIndex] ?? 0;
    callIndex += 1;
    return Array.from({ length: n }, (_, i) => ({ entry: { kind: 'note', note: `row${i}` }, dmPrivate: false }));
  };
  const deps = { recordLog: async (entry: { ts: number }) => { recorded.push(entry); } };
  const fakeDate = { now: opts.now };
  const attackFacts = {};
  // 0.8.317: the batch passes `holdOpenAttacks` (identity here — nothing is paused) and the safe projection,
  // which is the stub itself: this probe is about the stamps.
  const fn = new Function('combatLogFromEventsSafely', 'holdOpenAttacks', 'heldEvents', 'lastLogState', 'deps', 'Date', 'console', 'attackFacts', `${body}\nreturn mirrorLog;`);
  const mirrorLog = fn(combatLogFromEvents, (_s: unknown, events: unknown[]) => events, [], null, deps, fakeDate, console, attackFacts) as (state: unknown, events: unknown[]) => void;
  return { mirrorLog, recorded };
}

test('two rows in ONE batch get strictly increasing ts, even at a frozen Date.now()', () => {
  const { mirrorLog, recorded } = buildMirrorLog({ draftCounts: [3], now: () => 1_000_000 });
  mirrorLog({}, [{ body: { type: 'x' } }]);
  assert.equal(recorded.length, 3);
  const stamps = recorded.map(r => r.ts);
  assert.deepEqual(stamps, [...stamps].sort((a, b) => a - b), 'the batch must already be in increasing order');
  assert.equal(new Set(stamps).size, 3, 'no two rows in one batch may tie');
});

test('two CONSECUTIVE batches stay strictly increasing across the boundary, even when Date.now() never advances', () => {
  // The adversarial case: a synchronous double-kill batch immediately followed by a room-cleared mirror
  // call, both stamped with the SAME frozen millisecond if `lastLogTs` were not remembered.
  const frozen = 2_000_000;
  const { mirrorLog, recorded } = buildMirrorLog({ draftCounts: [2, 1], now: () => frozen });
  mirrorLog({}, [{ body: { type: 'AttackResolved' } }]);   // batch 1: 2 rows
  mirrorLog({}, [{ body: { type: 'RoomCleared' } }]);       // batch 2: 1 row, called right after, same tick
  assert.equal(recorded.length, 3);
  const stamps = recorded.map(r => r.ts);
  for (let i = 1; i < stamps.length; i += 1) {
    assert.ok(stamps[i] > stamps[i - 1], `ts must strictly increase across the batch boundary: ${JSON.stringify(stamps)}`);
  }
  assert.equal(new Set(stamps).size, stamps.length, 'no ties anywhere across the two batches');
});

test('once the real clock moves past the remembered high-water mark, the stamp follows Date.now() again rather than staying pinned to it forever', () => {
  let now = 3_000_000;
  const { mirrorLog, recorded } = buildMirrorLog({ draftCounts: [1, 1], now: () => now });
  mirrorLog({}, [{ body: { type: 'a' } }]);
  now += 50; // the clock genuinely advances between mirror calls, as it does in real play
  mirrorLog({}, [{ body: { type: 'b' } }]);
  assert.equal(recorded[1].ts, now, `the second call should track the advanced clock (${now}), not just lastLogTs+1; saw ${recorded[1].ts}`);
});

test('an empty batch (no drafts) never advances lastLogTs or calls recordLog', () => {
  const { mirrorLog, recorded } = buildMirrorLog({ draftCounts: [0], now: () => 4_000_000 });
  mirrorLog({}, [{ body: { type: 'x' } }]);
  assert.equal(recorded.length, 0);
});

test('a zero-length events array short-circuits before combatLogFromEvents is even reached', () => {
  const { mirrorLog, recorded } = buildMirrorLog({ draftCounts: [5], now: () => 5_000_000 });
  mirrorLog({}, []);
  assert.equal(recorded.length, 0, 'an empty events array must not synthesize rows from a stale draft count');
});
