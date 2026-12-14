/**
 * 0.8.314 — the two-player delve.
 *
 *  - GApIPzRcZfoYiKwtETve: the guest's Avenger "kept having his turn prematurely ended automatically kinda
 *    randomly … as if there were some sort of timer that ran out". There was one: the host's AFK guard.
 *    `turnTimerSeconds: null` is the campaign setting's own word for "no timer", and VttPage turned it into
 *    a hard 90 seconds that only a non-host seat ever paid; `armAfk`'s key did not move while the seat
 *    played, so it was a total turn budget rather than an idle clock.
 *  - EGKysUogBIiqltiAmDmk: "I could not use any interrupts … I do not know what 'on the banner' meant … I
 *    did see the buttons, they just didn't do anything." The banner never named the seat being asked.
 *
 * Both halves are read straight out of the sources, evaluated rather than grepped.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { idleBackstopSeconds } from '../../packages/client/src/utils/tableAuthority.ts';

const vue = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const script = vue.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];
const hostSrc = readFileSync(new URL('../../packages/client/src/composables/useEncounterHost.ts', import.meta.url), 'utf8');

/** The text of one `case '<kind>':` arm, up to the next case label. */
function caseArm(source: string, kind: string, after: string): string {
  const from = source.indexOf(after);
  assert.ok(from > 0, `anchor ${after} not found`);
  const start = source.indexOf(`case '${kind}':`, from);
  assert.ok(start > 0, `case '${kind}' not found after ${after}`);
  const rest = source.slice(start + `case '${kind}':`.length);
  const end = rest.search(/\n\s*(case '|default:)/);
  assert.ok(end > 0, `end of case '${kind}' not found`);
  return rest.slice(0, end);
}

// ── The AFK guard's own arithmetic, lifted from VttPage's host deps ──────────

/** VttPage's host deps hand the guard `idleBackstopSeconds({...})` (0.8.366, lane A: utils/tableAuthority, so the
 *  rule has one home and a campaign table's engine fight no longer borrows the delve backstop — Dec 10,
 *  "Wharton's seat has been idle 10 minutes" with no timer set). The call is read out of VttPage, then the rule run. */
const AFK_BODY = /afkSeconds: \(\) => idleBackstopSeconds\(\{([\s\S]*?)\n {2}\}\),/;

/** `afkSeconds` as VttPage supplies it, over a fake campaign; `proving` means a DELVE (the only thing with a backstop). */
function afkSeconds(campaign: unknown, opts: { proving?: boolean } = {}): number | null {
  const body = script.match(AFK_BODY);
  assert.ok(body, 'afkSeconds no longer calls idleBackstopSeconds — re-read this test');
  assert.match(body![1], /isDelve: isDelve\.value,/, 'the backstop is keyed on a delve, never on isProving');
  const backstop = script.match(/const DELVE_IDLE_BACKSTOP_S = (\d+);/);
  assert.ok(backstop, 'DELVE_IDLE_BACKSTOP_S is gone — re-read this test');
  const fn = new Function('campaign', 'isDelve', 'DELVE_IDLE_BACKSTOP_S', 'idleBackstopSeconds', `return idleBackstopSeconds({${body![1]}});`);
  return fn({ value: campaign }, { value: opts.proving ?? false }, Number(backstop![1]), idleBackstopSeconds);
}

const BACKSTOP = 600;
const two = (settings: Record<string, unknown> = {}) => ({ memberUids: ['dm', 'guest'], settings });

test('an unset Turn Timer is no 90-second cap — a human seat does not time out while it is playing', () => {
  assert.equal(afkSeconds(two()), null, 'an ordinary campaign gets no guard at all');
  assert.equal(afkSeconds(two({ turnTimerSeconds: null })), null);
});

test('a delve cannot set a Turn Timer, so it falls back to a long IDLE backstop', () => {
  // `useProvingRun` creates a proving campaign with `turnTimerSeconds: null` and delves are filtered out of
  // the campaign list the settings panel edits, so "opt-in only" would mean a closed guest tab holds the
  // host for ever. Ten minutes of genuine idleness, re-armed by anything the seat does.
  assert.equal(afkSeconds(two(), { proving: true }), BACKSTOP);
  assert.equal(afkSeconds(two({ turnTimerSeconds: null }), { proving: true }), BACKSTOP);
});

test('a Turn Timer the DM set is honoured, with a floor, and only with a partner at the table', () => {
  assert.equal(afkSeconds(two({ turnTimerSeconds: 120 })), 120);
  assert.equal(afkSeconds(two({ turnTimerSeconds: 5 })), 30, 'floored at 30s');
  assert.equal(afkSeconds({ memberUids: ['dm'], settings: { turnTimerSeconds: 120 } }), null, 'solo: nobody to wait for');
  assert.equal(afkSeconds({ memberUids: ['dm'], settings: {} }, { proving: true }), null, 'a solo delve has no backstop either');
});

test('zero (and anything below it) reads as unset, not as the tightest possible guard', () => {
  // The panel's field is a number input: `Math.max(30, 0)` would have turned an explicit 0 into 30 seconds.
  assert.equal(afkSeconds(two({ turnTimerSeconds: 0 })), null);
  assert.equal(afkSeconds(two({ turnTimerSeconds: 0 }), { proving: true }), BACKSTOP);
  assert.equal(afkSeconds(two({ turnTimerSeconds: -5 })), null);
});

test("the guard does not read the HOST's private view pace", () => {
  // `delvePace` is this tab's own display preference (its tooltip says so); it has no business deciding
  // how long somebody ELSE's seat may sit. The guest's own pace reaches the host through `setSeatPrefs`.
  assert.equal(/delvePace/.test(script.match(AFK_BODY)![1]), false);
});

test('the Turn Timer setting describes what it really does', () => {
  const panel = readFileSync(new URL('../../packages/client/src/components/campaign/CampaignSettingsPanel.vue', import.meta.url), 'utf8');
  const row = panel.match(/key: 'turnTimerSeconds'.*/)![0];
  assert.equal(/countdown timer per turn/.test(row), false, 'nothing anywhere draws a countdown');
  assert.match(row, /idle/i);
  assert.match(row, /your own turns are never cut off/i);
});

test('the idle skip writes a line for the table, not only telemetry', () => {
  const body = hostSrc.slice(hostSrc.indexOf('function armAfk('), hostSrc.indexOf('function clearAfk('));
  assert.match(body, /deps\.announce\?\.\(/, 'a turn that ends itself must say why');
  assert.match(body, /has been idle/);
});

// ── armAfk is an IDLE clock, not a turn budget ───────────────────────────────

test('armAfk re-arms whenever the seat does something (the key follows lastSeq)', () => {
  const key = hostSrc.match(/const key = s \? `([^`]*)` : '';/);
  assert.ok(key, 'armAfk no longer builds its key from a template literal');
  assert.match(key![1], /\$\{s\.lastSeq\}/, 'the key must move with the engine, or the guard is a turn budget');
});

test('a seat that is being asked something is not away', () => {
  const body = hostSrc.slice(hostSrc.indexOf('function armAfk('), hostSrc.indexOf('function clearAfk('));
  assert.match(body, /pendingDecisions\.some\(d => d\.forId === actorId\)/,
    'the AFK timeout must stand down while the seat has a window open');
});

// ── An intent is retried, never dropped on the floor ─────────────────────────

test('an intent that arrives before the host has state is retried and finally answered', () => {
  const body = hostSrc.slice(hostSrc.indexOf('async function handleIntent('), hostSrc.indexOf('async function handleIntent(') + 2500);
  assert.match(body, /INTENT_RETRIES/, 'the drop is now a retry');
  assert.match(body, /the host was not ready — try again/, 'and it is answered rather than left hanging');
  assert.match(body, /if \(stopped\)/, 'a stopped host must not keep retrying');
  assert.match(body, /intentRetryTimers\.add\(timer\)/, 'the retry timer is tracked so stop() can clear it');
});

test('only a decision answer is worth replaying; an ordinary command is refused after one try', () => {
  // A hold, a prefs push, a preview and a decision answer are all things the seat is still looking at. An
  // Attack or a Move replayed eight seconds late lands on a board that has moved on, which is worse than
  // refusing it — so those get `INTENT_RETRIES_PLAIN`.
  assert.match(hostSrc, /const INTENT_RETRIES_PLAIN = 1;/);
  const fn = hostSrc.slice(hostSrc.indexOf('function intentWaitsForHost('), hostSrc.indexOf('async function handleIntent('));
  assert.match(fn, /intent\.hold \|\| intent\.prefs \|\| intent\.preview/);
  assert.match(fn, /'decisionId' in cmd/);
  const body = hostSrc.slice(hostSrc.indexOf('async function handleIntent('), hostSrc.indexOf('async function handleIntent(') + 2500);
  assert.match(body, /intentWaitsForHost\(intent\) \? INTENT_RETRIES : INTENT_RETRIES_PLAIN/);
});

test('stop() clears the retry timers it left behind', () => {
  const body = hostSrc.slice(hostSrc.indexOf('function stop(): void {'), hostSrc.indexOf('function stop(): void {') + 700);
  assert.match(body, /for \(const t of intentRetryTimers\) clearTimeout\(t\);/);
  assert.match(body, /intentRetryTimers\.clear\(\);/);
});

// ── The banner says whose call it is and what the buttons do ─────────────────

const reactionDecision = {
  id: 'dc-1', kind: 'reaction', forId: 'avenger-1',
  trigger: { kind: 'attacked' },
  options: [{ powerId: 'pw-gc', label: "Guardian's Counter", actionCost: 'immediateInterrupt' }],
};

test("a one-card interrupt names the seat, the cost and the card", () => {
  // NOTE: the arm below is EVALUATED as source with a fixed parameter list. Anything new it references —
  // a helper, a constant, a store — is a ReferenceError here, not a test failure you can read. Add the name
  // to the `new Function(...)` list and pass a stub, or keep the new work in a helper called outside the arm.
  const arm = caseArm(script, 'reaction', 'const provingDecisionBeat');
  const model = new Function('d', 'base', 'me', 'describeTrigger', 'describeActionCost',
    `switch (d.kind) { case 'reaction':${arm}
 }`);
  const beat = model(reactionDecision, { kind: 'decision', id: 'dc-1' },
    { name: 'Kaevaris' }, () => 'An enemy attacks you.', () => 'Interrupt');
  assert.equal(beat.title, "Kaevaris's interrupt: Guardian's Counter", beat.title);
  assert.match(beat.sub, /Press Guardian's Counter to use it, or Let it go\./, beat.sub);
  assert.deepEqual(beat.options.map((o: { key: string }) => o.key), ['pw-gc', 'decline']);
});

test('an interrupt offered against an incoming hit names the seat too', () => {
  // NOTE: the arm below is EVALUATED as source with a fixed parameter list. Anything new it references —
  // a helper, a constant, a store — is a ReferenceError here, not a test failure you can read. Add the name
  // to the `new Function(...)` list and pass a stub, or keep the new work in a helper called outside the arm.
  const arm = caseArm(script, 'attackHit', 'const provingDecisionBeat');
  const model = new Function('d', 'base', 'me', 'nameOf', 'describeActionCost', 'DEF_WORD',
    `switch (d.kind) { case 'attackHit':${arm}
 }`);
  const beat = model({
    id: 'dc-2', kind: 'attackHit', forId: 'avenger-1', side: 'defender',
    attackerId: 'orc-1', targetId: 'avenger-1', triggeringAllyId: null,
    natural: 17, total: 24, vs: 'ac', defense: 18, damage: 11, damageTypes: [], outcome: 'hit',
    options: [{ powerId: 'pw-gc', label: "Guardian's Counter", actionCost: 'immediateInterrupt' }],
  }, { kind: 'decision', id: 'dc-2' }, { name: 'Kaevaris' },
    (id: string) => (id === 'orc-1' ? 'Orc Raider' : 'Kaevaris'), () => 'Interrupt',
    { ac: 'AC', fort: 'Fortitude', ref: 'Reflex', will: 'Will' });
  assert.match(beat.title, /^Kaevaris's interrupt — Orc Raider hits you for 11/, beat.title);
  assert.match(beat.sub, /Press Guardian's Counter to use it \(Interrupt\), or Take it\./, beat.sub);
});

test('an opportunity attack names the creature whose swing it is', () => {
  // NOTE: the arm below is EVALUATED as source with a fixed parameter list. Anything new it references —
  // a helper, a constant, a store — is a ReferenceError here, not a test failure you can read. Add the name
  // to the `new Function(...)` list and pass a stub, or keep the new work in a helper called outside the arm.
  const arm = caseArm(script, 'opportunityAttack', 'const provingDecisionBeat');
  const model = new Function('d', 'base', 'nameOf', 'describeActionCost',
    `switch (d.kind) { case 'opportunityAttack':${arm}
 }`);
  const beat = model({ id: 'dc-3', kind: 'opportunityAttack', forId: 'avenger-1', againstId: 'orc-1', provokedBy: 'move', commandCost: null, options: [] },
    { kind: 'decision', id: 'dc-3' }, (id: string) => (id === 'orc-1' ? 'Orc Raider' : 'Kaevaris'), () => 'Opportunity');
  assert.equal(beat.title, 'Kaevaris: opportunity attack on Orc Raider?', beat.title);
  assert.match(beat.sub, /Press a card to swing, or Let it go\./, beat.sub);
});
