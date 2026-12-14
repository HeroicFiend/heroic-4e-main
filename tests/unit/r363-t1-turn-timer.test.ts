/**
 * 0.8.363 (lane T1, the gap lane D left): the campaign's Turn Timer at a by-hand table. The old countdown
 * (composables/useTurnTimer) was never started at a by-hand table, so the setting showed nothing anywhere. Every turn
 * advance now stamps `turnStartedAt` (utils/encounterLifecycle — the Discord bot's turn pings read the same stamp), and
 * every seat reads the time left from it (utils/turnClock): long limits as hours, a seconds countdown only at the end.
 *
 * Run: node --import tsx --test tests/unit/r363-t1-turn-timer.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { turnClock, turnClockLabel, turnClockTickMs, turnStartedMs } from '../../packages/client/src/utils/turnClock.ts';
import { advanceTurnPatch, fightStartTurn, type TableEncounterState } from '../../packages/client/src/utils/encounterLifecycle.ts';

const H = 3600;

test('long limits read as hours, the last hours in minutes, the last two minutes as a countdown', () => {
  assert.equal(turnClockLabel(22 * H), '22 h left');
  assert.equal(turnClockLabel(24 * H - 1), '24 h left', 'a day-long turn reads 24 h as it starts');
  assert.equal(turnClockLabel(22 * H + 1800), '23 h left');
  assert.equal(turnClockLabel(10 * H), '10 h left');
  assert.equal(turnClockLabel(H + 30 * 60), '1 h 30 min left');
  assert.equal(turnClockLabel(2 * H), '2 h left');
  assert.equal(turnClockLabel(12 * 60 + 10), '13 min left');
  assert.equal(turnClockLabel(120), '2 min left');
  assert.equal(turnClockLabel(119), '1:59 left');
  assert.equal(turnClockLabel(45), '45 s left');
  assert.equal(turnClockLabel(0), "Time's up");
  assert.equal(turnClockLabel(-30), "Time's up");
});

test('the clock counts from the turn\'s start; no stamp or no limit is no clock', () => {
  const start = 1_000_000_000_000;
  const day = turnClock(start, 24 * H, start + 2 * H * 1000)!;
  assert.equal(day.label, '22 h left');
  assert.equal(day.warning, false);
  assert.ok(Math.abs(day.progress - 22 / 24) < 1e-9);
  const late = turnClock(start, 24 * H, start + 22 * H * 1000)!;
  assert.equal(late.warning, true, 'the last tenth of a day is a warning');
  const done = turnClock(start, 60, start + 61_000)!;
  assert.equal(done.expired, true);
  assert.equal(done.label, "Time's up");
  assert.equal(done.progress, 0);
  const short = turnClock(start, 60, start + 49_000)!;
  assert.equal(short.label, '11 s left');
  assert.equal(short.warning, false, 'a minute-long turn warns in its last 10 seconds');
  assert.equal(turnClock(start, 60, start + 51_000)!.warning, true);
  assert.equal(turnClock(null, 60, start), null, 'a turn record with no stamp (an older tab advanced it)');
  assert.equal(turnClock(start, null, start), null);
  assert.equal(turnClock(start, 0, start), null);
  assert.equal(turnStartedMs({ toMillis: () => start }), start, 'a Timestamp-like reads too');
  assert.equal(turnStartedMs('soon'), null);
});

test('it re-renders only as often as the label changes', () => {
  assert.equal(turnClockTickMs(20 * H), 30_000);
  assert.equal(turnClockTickMs(30 * 60), 5_000);
  assert.equal(turnClockTickMs(90), 1_000);
});

const row = (o: Record<string, unknown>) => ({ id: 'x', name: 'X', type: 'pc', initiative: 10, initiativeModifier: 0, hp: 10, maxHp: 10, conditions: [], ...o }) as any;
const fight = (): TableEncounterState => ({ active: true, round: 1, turnIndex: 0, combatants: [row({ id: 'a' }), row({ id: 'b' })], groupInitiative: false, interruptingCombatantId: null, surpriseRound: false, turnSeq: 3, turnStartedAt: 5 } as any);

test('every advance and the start of a fight stamp the turn\'s start; the list is still untouched', () => {
  const p = advanceTurnPatch(fight(), 'p1', 12345)!;
  assert.equal(p.turnStartedAt, 12345);
  assert.equal('combatants' in p, false);
  const now = Date.now();
  const q = advanceTurnPatch(fight(), 'p1')!;
  assert.ok(q.turnStartedAt! >= now && q.turnStartedAt! <= Date.now(), 'defaults to now');
  const s = fightStartTurn(null, { combatants: fight().combatants, turnIndex: 0, round: 1 }, 'dm', 777);
  assert.equal(s.turnStartedAt, 777);
});

test('wiring: the rules let a player stamp it within a minute of the server; every seat shows it; the setting offers a day', () => {
  const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
  assert.match(rules, /'turnSeq', 'turnEnds', 'turnStartedAt', 'updatedAt', 'updatedBy'\]\)/);
  // The start is the server's time of the write (a device with a wrong clock must still be able to end its turn).
  assert.match(rules, /hasAny\(\['turnStartedAt'\]\) \|\| a\.turnStartedAt == request\.time\)/);
  const writer = readFileSync(new URL('../../packages/client/src/firebaseCampaigns.ts', import.meta.url), 'utf8');
  assert.match(writer, /turnStartedAt === 'number' \? \{ turnStartedAt: serverTimestamp\(\) \} : \{\}/);
  const init = readFileSync(new URL('../../packages/client/src/composables/useInitiative.ts', import.meta.url), 'utf8');
  assert.match(init, /turnStartedAt: Date\.now\(\),\s*\} as Partial<EncounterState>;/, 'going back a turn restarts its clock');
  const page = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(page, /startedAt: \(initiative\.encounter\.value as TableEncounterState \| null\)\?\.turnStartedAt \?\? null,/);
  assert.match(page, /on: !!initiative\.encounter\.value\?\.active && !isProving\.value && !tableEngine\.active\.value,/);
  assert.match(page, /:turn-clock="turnTimer\.clock\.value"/);
  assert.match(page, /:timer-progress="turnTimer\.progress\.value"/);
  const script = page.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];
  assert.ok(script.indexOf('const tableEngine = useTableEngine(') < script.indexOf('const turnTimer = useTurnTimer('), 'the timer reads tableEngine as it is set up');
  const tracker = readFileSync(new URL('../../packages/client/src/components/campaign/InitiativeTracker.vue', import.meta.url), 'utf8');
  assert.match(tracker, /<span v-if="turnClock" class="tracker-clock"[^>]*data-testid="turn-clock"/);
  const panel = readFileSync(new URL('../../packages/client/src/components/campaign/CampaignSettingsPanel.vue', import.meta.url), 'utf8');
  assert.match(panel, /<option value="86400">24 hours<\/option>/);
});
