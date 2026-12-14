/**
 * A tab that is no longer running the engine must stop reading its own copy of it.
 *
 * `useEncounterClient` decides whether this tab IS the engine with
 * `local = !!host && hasLease() && !!host.state.value` — so the host's `state`
 * is what makes a tab authoritative. `stop()` and `leaseChanged()` tore down the
 * listeners, the deadlines and the AFK timer when the lease went, but left
 * `state.value` in place. The tab therefore still reported itself local: it
 * ruled on `propose()` from a board that had stopped advancing, projected its
 * `view` from that board, and answered reads like `passives` and `actions` with
 * whatever they had been at the moment the lease changed hands.
 *
 * Releasing the state is what puts such a tab back on the published view, which
 * is what every seat reads.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { useEncounterHost } from '../../packages/client/src/composables/useEncounterHost.ts';

/** Enough of an EncounterState to tell "mine" from "gone". */
const boardAt = (round: number) => ({
  round, turnIndex: 0, order: ['pc-1'], phase: 'combat',
  combatants: { 'pc-1': { id: 'pc-1', actions: { standard: 1, move: 1, minor: 1 }, passives: { secondWindAction: 'minor' } } },
  pendingDecisions: [], zones: [], conjurations: [], objects: {}, seed: 1, lastCmd: 0,
} as never);

/** A host whose lease the test controls. */
function hostWithLease() {
  let lease = true;
  const host = useEncounterHost({
    campaignId: 'c1', uid: () => 'u1', clientId: () => 'tab-1',
    hasLease: () => lease,
    holdMs: (ms: number) => ms,
    beat: async () => {},
    onApplied: () => {},
  });
  return { host, setLease: (v: boolean) => { lease = v; }, hasLease: () => lease };
}

test('a host holds its engine while it holds the lease', () => {
  const { host } = hostWithLease();
  host.adopt(boardAt(3));
  assert.ok(host.state.value, 'the lease holder is the engine');
  assert.equal(host.running.value, true);
});

test('losing the lease releases the engine instead of freezing it', () => {
  const { host, setLease } = hostWithLease();
  host.adopt(boardAt(3));
  setLease(false);
  host.leaseChanged();
  assert.equal(host.state.value, null, 'a demoted tab must not keep reading a board it no longer drives');
  assert.equal(host.setup.value, null, 'and not its setup either');
});

test('the demoted tab answers propose() with null, the way a seat does', () => {
  // `useEncounterClient.propose` is `local && host ? host.propose(cmd) : null`,
  // and a null answer is what tells the UI "the engine rules on the intent".
  // While the state stayed behind, this ruled from the frozen board instead.
  const { host, setLease } = hostWithLease();
  host.adopt(boardAt(3));
  setLease(false);
  host.leaseChanged();
  assert.equal(host.propose({ type: 'EndTurn', actorId: 'pc-1' } as never), null);
});

test('`local` follows it, so the client falls back to the published view', () => {
  // The real expression out of useEncounterClient, evaluated against the host.
  const { host, setLease, hasLease } = hostWithLease();
  const local = () => !!host && hasLease() && !!host.state.value;
  host.adopt(boardAt(3));
  assert.equal(local(), true, 'the lease holder projects the view itself');
  setLease(false);
  host.leaseChanged();
  assert.equal(local(), false, 'a demoted tab reads the published view like any seat');
});

test('keeping the lease keeps the engine', () => {
  const { host } = hostWithLease();
  host.adopt(boardAt(3));
  // The keep-the-lease branch re-attaches the intents listener, which wants a
  // real Firestore; headless that throws. The invariant under test is the other
  // half of the same branch — a tab that still holds the lease keeps its engine.
  try { host.leaseChanged(); } catch { /* no Firestore in a unit test */ }
  assert.ok(host.state.value, 'a lease-holding tab is untouched by the handover path');
  assert.equal(host.state.value.round, 3, 'and it is the same board, not a re-read');
});

test('leaseChanged with no engine yet is a no-op, not a crash', () => {
  // The ordering in VttPage is resume() then leaseChanged(); on the first pass
  // there may be no state at all.
  const { host } = hostWithLease();
  host.leaseChanged();
  assert.equal(host.state.value, null);
});

test('stop() releases it too — an unmounted tab is not an engine', () => {
  const { host } = hostWithLease();
  host.adopt(boardAt(3));
  host.stop();
  assert.equal(host.state.value, null);
  assert.equal(host.running.value, false);
});

test('a re-promoted tab can resume: the once-per-tab latch lifts with the lease', () => {
  // VttPage resumes at most once per tab (`provingResumeTried`). Now that losing
  // the lease drops the state, that latch has to lift too — otherwise a tab
  // demoted and promoted again finds `state` null, is short-circuited by its own
  // latch, and never reads the run back.
  const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(vtt, /if \(!\(host && lease\)\) provingResumeTried = null;/,
    'the resume latch must clear whenever this tab is not the lease-holding host');
  const at = vtt.indexOf('if (!(host && lease)) provingResumeTried = null;');
  const after = vtt.indexOf("if (host && lease && state === 'active' && !engineHost.state.value)");
  assert.ok(at > 0 && after > at, 'and it must clear BEFORE the resume guard reads it');
});

test('every consumer of engineHost.state in the page tolerates null', () => {
  const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  const script = vtt.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];
  for (const line of script.split('\n')) {
    if (!line.includes('engineHost.state.value')) continue;
    if (line.trim().startsWith('//') || line.trim().startsWith('*')) continue;
    const guarded = line.includes('engineHost.state.value?.')      // optional chaining
      || line.includes('!engineHost.state.value')                   // an explicit guard
      || /const s = engineHost\.state\.value;/.test(line)           // read then checked
      || /=> engineHost\.state\.value/.test(line)                   // handed out as a getter
      || /\(\) => engineHost\.state\.value\)/.test(line);           // a watch source
    assert.ok(guarded, `unguarded read of a state that can now be null:\n  ${line.trim()}`);
  }
});
