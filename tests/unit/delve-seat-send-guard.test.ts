/**
 * Every seat command a player can start goes out through the one guarded path.
 *
 * `provingSend` holds `provingInFlight` for the whole round trip (with a 12 s
 * safety timeout) and refuses a second command while one is out. Several verbs
 * called `engineClient.send` directly and so skipped it: a committed drag
 * (Move / Explore / Charge / DragAlly), a power (the self-fire and the template
 * confirm), the two follow-ups a decision can chain, and a door tapped on the
 * map. Each was a double-send waiting to happen — tap twice, or tap a second
 * verb before the first answer lands, and two commands left the client.
 *
 * This drives the REAL `provingSend` out of the SFC and then pins the call
 * sites, so a tenth bypass cannot quietly appear.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { settledSend } from '../../packages/client/src/components/proving/engineUi.ts';

const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const script = vtt.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

/** The reason the guard gives, and the one the bar shows on a busy button. */
const BUSY = 'still working on the last one';

// ── the guard itself, lifted out of the SFC ─────────────────────────────
const SEND_SRC = (() => {
  const at = script.indexOf('async function provingSend(cmd: Command)');
  assert.ok(at > 0, 'provingSend was not found');
  const end = script.indexOf('\n}', at);
  assert.ok(end > at, 'the end of provingSend was not found');
  return script.slice(at, end + 2);
})();

/** Build a live `provingSend` over a fake transport. */
function guardedSender(send: (cmd: unknown) => Promise<{ accepted: boolean; reasons: string[] }>) {
  const ref = (v: boolean) => ({ value: v });
  const body = SEND_SRC
    .replace('async function provingSend(cmd: Command): Promise<{ accepted: boolean; reasons: string[] }> {', '')
    .replace(/\n\}$/, '');
  // 0.8.363 (E, SVo3WfPA): provingSend settles every send through engineUi.ts `settledSend`.
  const make = new Function('ref', 'engineClient', 'settledSend', `
    const provingInFlight = ref(false);
    let provingInFlightTimer = null;
    async function provingSend(cmd) {${body}}
    return { provingSend, provingInFlight, timer: () => provingInFlightTimer };
  `);
  return make(ref, { send }, settledSend) as {
    provingSend: (cmd: unknown) => Promise<{ accepted: boolean; reasons: string[] }>;
    provingInFlight: { value: boolean };
  };
}

/** A transport whose answer the test releases by hand. */
function deferred() {
  let release!: (r: { accepted: boolean; reasons: string[] }) => void;
  const sent: unknown[] = [];
  const send = (cmd: unknown) => { sent.push(cmd); return new Promise<{ accepted: boolean; reasons: string[] }>(r => { release = r; }); };
  return { send, sent, release: (r = { accepted: true, reasons: [] }) => release(r) };
}

test('a second command cannot leave while the first is still out', () => {
  const t = deferred();
  const g = guardedSender(t.send);
  const first = g.provingSend({ type: 'Move' });
  assert.equal(g.provingInFlight.value, true, 'the guard is HELD for the round trip, not just taken and dropped');
  return g.provingSend({ type: 'EndTurn' }).then(second => {
    assert.equal(second.accepted, false);
    assert.deepEqual(second.reasons, [BUSY], 'and it says the same thing the busy button says');
    assert.equal(t.sent.length, 1, 'ONE command reached the transport, not two');
    t.release();
    return first;
  }).then(() => {
    assert.equal(g.provingInFlight.value, false, 'the guard frees on the answer');
  });
});

test('the guard frees even when the engine refuses, so the seat is not wedged', async () => {
  const t = deferred();
  const g = guardedSender(t.send);
  const p = g.provingSend({ type: 'Move' });
  t.release({ accepted: false, reasons: ['Cannot move there.'] });
  const res = await p;
  assert.equal(res.accepted, false);
  assert.equal(g.provingInFlight.value, false);
});

test('a throwing transport frees the guard too (the finally, not the happy path)', async () => {
  const g = guardedSender(() => Promise.reject(new Error('offline')));
  // 0.8.363 (E, SVo3WfPA): and the throw comes back as a reason the press can show — it used to escape the click handler
  // as an unhandled rejection, and the player saw nothing.
  const res = await g.provingSend({ type: 'Move' });
  assert.equal(res.accepted, false);
  assert.match(res.reasons[0], /could not be sent \(offline\)/);
  assert.equal(g.provingInFlight.value, false, 'a network error must not wedge the seat for 12 s');
});

test('commands run back to back once each has answered', async () => {
  const order: string[] = [];
  const g = guardedSender(async (cmd) => { order.push((cmd as { type: string }).type); return { accepted: true, reasons: [] }; });
  for (const type of ['Move', 'Attack', 'EndTurn']) await g.provingSend({ type });
  assert.deepEqual(order, ['Move', 'Attack', 'EndTurn'], 'chaining is unaffected — only OVERLAP is refused');
});

test('the 12 s safety timeout is armed on every send', () => {
  assert.match(SEND_SRC, /setTimeout\([\s\S]*?12_000\)/, 'a lost answer must not wedge the seat forever');
  assert.match(SEND_SRC, /finally \{/, 'and the normal path frees it in a finally');
});

// ── the call sites ──────────────────────────────────────────────────────

/** Sends that are allowed to skip the guard, each for a stated reason. */
const ALLOWED_DIRECT = [
  // A reaction window must never wait behind a Roll that is still out.
  "const res = await engineClient.send(cmd);",
  // provingSend's own call (0.8.363: settled — a throw or no answer is a reason).
  "return await settledSend(() => engineClient.send(cmd));",
];

test('the only unguarded sends left in the shipped path are the two documented ones', () => {
  // Everything inside `if (import.meta.env.DEV)` is stripped from builds and
  // already awaits in sequence; it is not a player path.
  // Brace-match each one: the probe block is ~150 lines of nested closures, so
  // the first '\n}' after it belongs to something inside, and the file has more
  // than one DEV block.
  let shipped = script;
  for (;;) {
    const devAt = shipped.indexOf('if (import.meta.env.DEV) {');
    if (devAt < 0) break;
    let depth = 0, devEnd = -1;
    for (let i = shipped.indexOf('{', devAt); i < shipped.length; i++) {
      if (shipped[i] === '{') depth += 1;
      else if (shipped[i] === '}') { depth -= 1; if (depth === 0) { devEnd = i + 1; break; } }
    }
    assert.ok(devEnd > devAt, 'a DEV block does not close');
    shipped = shipped.slice(0, devAt) + shipped.slice(devEnd);
  }
  assert.ok(shipped.length < script.length, 'no DEV block was found to exclude');

  const direct = shipped.split('\n').filter(l => l.includes('engineClient.send('));
  for (const line of direct) {
    assert.ok(ALLOWED_DIRECT.some(a => line.includes(a)),
      `unguarded seat command — route it through provingSend:\n  ${line.trim()}`);
  }
  assert.equal(direct.length, ALLOWED_DIRECT.length,
    `expected exactly ${ALLOWED_DIRECT.length} documented direct sends, found ${direct.length}`);
});

test('each verb the review named now goes through the guard', () => {
  // The commands one committed drag can produce, the two power paths, the two
  // decision follow-ups, and a door tapped on the map.
  const wanted: Array<[string, RegExp]> = [
    ['Move', /provingSend\(cmd\);/],
    ['Explore', /provingSend\(\{ type: 'Explore', actorId: me\.id, path: steps \}\)/],
    ['Charge', /provingSend\(charge\)/],
    ['DragAlly', /provingSend\(\{ type: 'DragAlly'/],
    // The press's own targets: `[me.id]` for a card whose line IS the user, `[]` for a card that targets
    // nobody (Cloud of Darkness and the other place-only cards — vjjYna1iRzTFUdAGm0Y4).
    ['UsePower (self / no targets)', /provingSend\(\{ type: 'UsePower', actorId: me\.id, powerId: vp\.id, targetIds: intent\.targetIds \}\)/],
    ['UsePower (template confirm)', /provingSend\(\{ type, actorId: me\.id, powerId: vp\.id, origin, cells/],
    ['doubleMove follow-up', /provingSend\(\{ type: 'Move', actorId: me\.id, path: d\.path, mode: 'walk', allowDoubleMove: true \}\)/],
    ['hazardEntry follow-up', /provingSend\(\{ \.\.\.provingLastMove, acceptHazard: true \}\)/],
    ['door toggle', /provingSend\(state === 'open'/],
  ];
  for (const [name, re] of wanted) assert.match(script, re, `${name} is not routed through provingSend`);
});

test('a decision follow-up that the guard refuses is toasted, not swallowed', () => {
  // The player accepted something; if it does not happen they are owed a reason.
  // Both follow-ups used to ignore the result entirely.
  const at = script.indexOf("if (accept && d.kind === 'doubleMove')");
  assert.ok(at > 0);
  const block = script.slice(at, at + 900);
  assert.equal((block.match(/toast\.warn\(res\.reasons\[0\]/g) ?? []).length, 2,
    'both the doubleMove and the hazardEntry follow-up report a refusal');
});

test('targeting is not held: the power guard is taken at the confirm, not at priming', () => {
  // A power mid-targeting must leave the map usable — the guard belongs on the
  // one send the confirm makes.
  const at = script.indexOf('async function provingConfirmTemplate');
  assert.ok(at > 0);
  const fn = script.slice(at, script.indexOf('\n}', at));
  assert.equal((fn.match(/provingSend\(/g) ?? []).length, 1, 'exactly one send per confirm');
  const prime = script.slice(script.indexOf('async function provingUsePower'), at);
  assert.ok(!prime.includes('provingInFlight.value = true'), 'priming must not take the guard by hand');
});
