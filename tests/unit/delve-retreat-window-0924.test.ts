/**
 * 0.8.317 review: Retreat pressed while a window is open.
 *
 * The engine refuses a Retreat while a decision is pending ("a decision is pending; answer it first"), and
 * `useDelveRun.retreat()` then ended the run PAST that refusal — no engine batch closed the paused attack, so
 * the log mirror never heard the rest of it (and the lease clock stops with the run, so no flush fired either).
 *
 * The choice made: the button WAITS FOR the window rather than refusing — the open windows lapse first,
 * through the engine, exactly as their own clocks would let them (each takes its default), then the party
 * retreats through the engine. If the engine still refuses, the button refuses out loud and the run goes on;
 * it is never ended past a refusal. Setup (nothing to retreat from) and an engine that already ended keep
 * their direct exits.
 *
 * Drives the real `retreat()` body out of useDelveRun.ts with a stubbed engine host.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../packages/client/src/composables/useDelveRun.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

function retreatSource(): string {
  const start = src.indexOf('async function retreat(): Promise<void> {');
  assert.ok(start > 0, 'retreat() not found');
  let depth = 0;
  let i = src.indexOf('{', start);
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) break;
  }
  return src.slice(start, i + 1)
    .replace('async function retreat(): Promise<void> {', 'async function retreat() {')
    .replace('const result: ProvingResultSummary = {', 'const result = {');
}

interface Sim { suspended: unknown; pendingDecisions: Array<{ id: string }>; phase: string; outcome?: string | null }

function harness(state: Sim, engine: (cmd: { type: string; decisionId?: string }, s: { value: Sim }) => { legal: boolean; reasons?: string[] }) {
  const dispatched: string[] = [];
  const logs: string[] = [];
  const toasts: string[] = [];
  const finishes: Array<{ outcome: string; phase: string }> = [];
  const hostState = { value: state };
  const deps = {
    isHost: () => true,
    proving: { value: { state: 'active', rooms: [] } },
    host: {
      state: hostState,
      dispatch: async (cmd: { type: string; decisionId?: string }) => {
        dispatched.push(cmd.type);
        const r = engine(cmd, hostState);
        return { legality: { legal: r.legal, reasons: r.reasons ?? [] } };
      },
    },
    log: (t: string) => { logs.push(t); },
    toast: { info: (t: string) => { toasts.push(t); }, error: () => {}, success: () => {} },
    track: () => {},
    campaignId: 'c1',
  };
  const finish = async (s: Sim, outcome: string) => { finishes.push({ outcome, phase: s.phase }); };
  const make = new Function('deps', 'finished', 'finish', 'markRunEnded', `${retreatSource()}\nreturn retreat;`);
  const retreat = make(deps, false, finish, async () => {}) as () => Promise<void>;
  return { retreat, dispatched, logs, toasts, finishes, hostState };
}

test('an open window lapses through the engine, then the party retreats through the engine', async () => {
  const h = harness(
    { suspended: { kind: 'attack' }, pendingDecisions: [{ id: 'dc-1' }], phase: 'combat' },
    (cmd, s) => {
      if (cmd.type === 'ResolveDecision') { s.value = { suspended: null, pendingDecisions: [], phase: 'combat' }; return { legal: true }; }
      if (cmd.type === 'Retreat') return s.value.suspended ? { legal: false, reasons: ['a decision is pending; answer it first'] } : { legal: true };
      return { legal: false };
    },
  );
  await h.retreat();
  assert.deepEqual(h.dispatched, ['ResolveDecision', 'Retreat'], 'the window first, then the Retreat — both through the engine');
  assert.deepEqual(h.finishes, [], 'the run is not ended past the engine: the Retreat batch ends it');
  assert.ok(h.logs.some(l => /open window lapses/.test(l)), 'the table is told the window lapsed');
  assert.deepEqual(h.toasts, []);
});

test('a lapse that opens the next window lapses that one too (bounded)', async () => {
  let left = 2;
  const h = harness(
    { suspended: { kind: 'attack' }, pendingDecisions: [{ id: 'dc-1' }], phase: 'combat' },
    (cmd, s) => {
      if (cmd.type === 'ResolveDecision') {
        left -= 1;
        s.value = left > 0 ? { suspended: { kind: 'attack' }, pendingDecisions: [{ id: `dc-${3 - left}` }], phase: 'combat' } : { suspended: null, pendingDecisions: [], phase: 'combat' };
        return { legal: true };
      }
      return { legal: !s.value.suspended };
    },
  );
  await h.retreat();
  assert.deepEqual(h.dispatched, ['ResolveDecision', 'ResolveDecision', 'Retreat']);
});

test('if the engine still refuses, the button says so and the run goes on — never ended past the refusal', async () => {
  const h = harness(
    { suspended: { kind: 'attack' }, pendingDecisions: [{ id: 'dc-1' }], phase: 'combat' },
    () => ({ legal: false, reasons: ['a decision is pending; answer it first'] }),
  );
  await h.retreat();
  assert.deepEqual(h.finishes, [], 'the old path ended the run here');
  assert.equal(h.toasts.length, 1);
  assert.match(h.toasts[0], /Can't retreat yet: a decision is pending/);
});

test('setup has nothing to retreat from, so it still ends directly', async () => {
  const h = harness({ suspended: null, pendingDecisions: [], phase: 'setup' }, () => ({ legal: false, reasons: ['nothing to retreat from'] }));
  await h.retreat();
  assert.deepEqual(h.finishes, [{ outcome: 'retreat', phase: 'setup' }]);
});

test('an engine that already ended with the run still open closes on the engine\'s own outcome', async () => {
  const h = harness({ suspended: null, pendingDecisions: [], phase: 'ended', outcome: 'wipe' }, () => ({ legal: false, reasons: ['the encounter has ended'] }));
  await h.retreat();
  assert.deepEqual(h.dispatched, [], 'no Retreat to refuse');
  assert.deepEqual(h.finishes, [{ outcome: 'wipe', phase: 'ended' }]);
});
