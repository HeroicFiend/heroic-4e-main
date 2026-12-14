/**
 * 0.8.363 (lane E) — a user's "can't end turn" (ticket SVo3WfPAS2vobqSyCydB, seed
 * 1207340585). The run holds no EndTurn, no refusal and no telemetry after the player's last command (Divine Fortune, 02:14:37;
 * report 02:17:00), and the rebuilt state accepts EndTurn: the press never reached the engine, and the page did not say
 * why. These pin the hardening: every press settles to an answer, End my turn is pinned on the hero card, and the report
 * carries the seat's line.
 *
 * Run: node --import tsx --test tests/unit/e-1205-end-turn-answer.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { seatReportLine, settledSend } from '../../packages/client/src/components/proving/engineUi.ts';

describe('settledSend: a press always comes back with an answer', () => {
  it('an accepted send passes through', async () => {
    assert.deepEqual(await settledSend(async () => ({ accepted: true, reasons: [] }), 50), { accepted: true, reasons: [] });
  });
  it('a send that throws (an intent write refused) is a reason, not an unhandled rejection', async () => {
    const r = await settledSend(async () => { throw new Error('Missing or insufficient permissions.'); }, 50);
    assert.equal(r.accepted, false);
    assert.match(r.reasons[0], /could not be sent \(Missing or insufficient permissions\.\)/);
  });
  it('a send that never settles (an intent held offline) is answered after the wait', async () => {
    const r = await settledSend(() => new Promise(() => {}), 30);
    assert.equal(r.accepted, false);
    assert.match(r.reasons[0], /no answer from the engine/);
  });
});

describe('seatReportLine', () => {
  it('says whose turn, where the engine runs, and how the last End my turn press ended', () => {
    const line = seatReportLine({ turnName: 'Amar Alisea sea half-elf focus', myTurn: true, local: true, inFlight: false, pendingDecisions: 0, lastEndTurn: { at: 1000, outcome: 'refused: not your turn' }, now: 4000 });
    assert.equal(line, 'Seat: turn Amar Alisea sea half-elf focus (mine) · engine here · End my turn: refused: not your turn 3s ago');
    assert.equal(seatReportLine({ turnName: null, myTurn: false, local: false, inFlight: true, pendingDecisions: 1, lastEndTurn: null, now: 0 }),
      'Seat: turn ? · via host · a command is out · 1 window open · End my turn: not pressed');
  });
});

describe('the page (source anchors)', () => {
  const vue = readFileSync(new URL('../../packages/client/src/components/proving/EngineActorPanel.vue', import.meta.url), 'utf8');
  const page = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  const host = readFileSync(new URL('../../packages/client/src/composables/useEncounterHost.ts', import.meta.url), 'utf8');
  it('End my turn is pinned under the name (sticky), out of the scrolling list, with the refusal reason', () => {
    assert.match(vue, /<div v-if="pinnedButtons\.length" class="eap-pinned">/);
    assert.match(vue, /\.eap-pinned \{ position: sticky;/);
    assert.match(vue, /v-for="b in listButtons"/);
    assert.ok(vue.indexOf('class="eap-pinned"') < vue.indexOf('<!-- ── Health ── -->'), 'pinned above the health bar');
  });
  it('no silent return on a press: no hero, a command out, the turn just begun, a refusal — each says so', () => {
    const fn = page.slice(page.indexOf('async function provingActorAction('), page.indexOf('async function provingEndEffect('));
    assert.doesNotMatch(fn, /if \(!me\) return;/);
    assert.doesNotMatch(fn, /if \(provingInFlight\.value\) return;/);
    assert.match(fn, /Your turn did not end: /);
    assert.match(page, /return await settledSend\(\(\) => engineClient\.send\(cmd\)\);/);
    assert.match(page, /seatReportLine\(\{/);
  });
  it("the host's dispatch reports an engine throw and a delve gate's refusal", () => {
    assert.match(host, /deps\.telemetry\?\.\('engine_threw'/);
    assert.match(host, /deps\.telemetry\?\.\('engine_blocked'/);
  });
});
