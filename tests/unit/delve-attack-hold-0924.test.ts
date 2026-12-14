/**
 * The 0.8.309 residual: "two swings split by a reroll window show as two flashes / two log lines."
 *
 * The delve's result flash was gathered once per applied batch. A two-swing card whose second swing opened a
 * reroll window (an elf's Elven Accuracy) resolved swing one in one batch and swing two in the next — two
 * flashes, one row each — and a flurry offered after the hit came as a flash of its own. The engine marks the
 * pause (`AttackPaused` / `AttackResumed`); the feed now holds an open attack's result and flashes it once,
 * whole. (The log side is in packages/shared/tests/combat/log-every-attack-0924.test.ts.)
 *
 * This drives the REAL `case 'AttackResolved'` and `case 'DamageApplied'` arms out of VttPage.vue, batch by
 * batch, with the real `noteAttackPause` / `settleFeedResults` in between.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { attackRollBreakdown } from '../../packages/client/src/utils/statBreakdowns.ts';
import {
  damageFate, newFeedResult, payRow, relineRoll, rowForDamage, noteAttackPause, settleFeedResults, resultSubLine,
  newFeedOrder, noteFeedOrder, forgetFeedOrder, planFeedFlashes, type FeedResult, type AfterBeat, type BannerBeat,
} from '../../packages/client/src/components/proving/engineUi.ts';

const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const script = vtt.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

function caseArm(source: string, kind: string, after: string): string {
  const from = source.indexOf(after);
  assert.ok(from > 0, `anchor ${after} not found`);
  const start = source.indexOf(`case '${kind}': {`, from);
  assert.ok(start > 0, `case '${kind}' not found after ${after}`);
  const rest = source.slice(start + `case '${kind}': {`.length);
  const end = rest.indexOf('\n      }');
  assert.ok(end > 0, `end of case '${kind}' not found`);
  return rest.slice(0, end);
}

const DEFENCE_WORD: Record<string, string> = { ac: 'AC', fort: 'Fortitude', ref: 'Reflex', will: 'Will' };
const NAMES: Record<string, string> = { 'pc-1': 'Aelar', 'm-1': 'Goblin Cutter' };
const SIDES: Record<string, string> = { 'pc-1': 'party', 'm-1': 'enemy' };
const nameOf = (id: string | null | undefined) => NAMES[id as string] ?? String(id);

const resolvedArm = caseArm(script, 'AttackResolved', 'const provingSeenAttacks');
const damageArm = caseArm(script, 'DamageApplied', 'const provingSeenAttacks');
const runResolved = new Function('b', 'results', 'provingSeenAttacks', 'nameOf', 'DEFENCE_WORD', 'attackRollBreakdown',
  'groupFor', 'payRow', 'relineRoll', 'rowForDamage', 'sideOf', `switch (1) { case 1: {${resolvedArm}} }`);
const runDamage = new Function('b', 'results', 'nameOf', 'provingSeenAttacks', 'groupFor', 'payRow', 'relineRoll', 'rowForDamage',
  'damageFate', 'sideOf', `switch (1) { case 1: {${damageArm}} }`);

/** One seat's feed across batches: the arms plus the page's hold and order, exactly as wired in VttPage.vue.
 *  The answering beats ("You are dying!", "Room cleared!") are pushed where the page's own arms push them. */
function feed() {
  const open = new Set<string>();
  let held = new Map<string, FeedResult>();
  let heldAfter: AfterBeat[] = [];
  const order = newFeedOrder();
  const flashes: FeedResult[] = [];
  /** Everything that flashed, in order: a result's title, or a beat's. */
  const sequence: string[] = [];
  const seen = new Map([
    ['atk-1', { attacker: 'pc-1', power: 'Twin Strike', targets: ['m-1'] }],
    ['atk-2', { attacker: 'm-1', power: 'Riposte Strike', targets: ['pc-1'] }],
  ]);
  let seq = 0;
  return {
    flashes, open, sequence,
    batch(bodies: Array<Record<string, unknown>>) {
      const results = held; held = new Map();
      const groupFor = (key: string, title: string): FeedResult => {
        const found = results.get(key);
        if (found) return found;
        const fresh = newFeedResult(title);
        results.set(key, fresh);
        return fresh;
      };
      const sideOf = (id: string | null | undefined) => SIDES[id as string] ?? null;
      const afterBeats: BannerBeat[] = [];
      const afterSeqs: number[] = [];
      for (const b of bodies) {
        seq += 1;
        noteAttackPause(open, b as { type: string; attackId?: string });
        const resultsBefore = results.size;
        const afterBefore = afterBeats.length;
        if (b.type === 'AttackResolved') runResolved(b, results, seen, nameOf, DEFENCE_WORD, attackRollBreakdown, groupFor, payRow, relineRoll, rowForDamage, sideOf);
        else if (b.type === 'DamageApplied') runDamage(b, results, nameOf, seen, groupFor, payRow, relineRoll, rowForDamage, damageFate, sideOf);
        else if (b.type === 'Dying') afterBeats.push({ kind: 'result', id: `dy-${seq}`, title: 'You are dying!', sub: null, tone: 'bad', holdMs: 1 });
        else if (b.type === 'RoomCleared') afterBeats.push({ kind: 'result', id: `rc-${seq}`, title: 'Room cleared!', sub: null, tone: 'good', holdMs: 1 });
        noteFeedOrder(order, results, resultsBefore, b as { type: string; attackId?: string }, seq);
        for (let i = afterBefore; i < afterBeats.length; i++) afterSeqs[i] = seq;
      }
      const settled = settleFeedResults(results, open, id => nameOf(id));
      held = settled.hold;
      const plan = planFeedFlashes(settled, [...heldAfter, ...afterBeats.map((beat, i) => ({ beat, seq: afterSeqs[i] }))], order);
      heldAfter = plan.waitAfter;
      for (const [id, r] of plan.waitResults) held.set(id, r);
      for (const item of plan.now) {
        if (item.beat) { sequence.push(item.beat.title); continue; }
        forgetFeedOrder(order, item.key);
        flashes.push(item.result!);
        sequence.push(item.result!.title);
      }
    },
  };
}

const swing = (over: Record<string, unknown> = {}) => ({
  type: 'AttackResolved', attackId: 'atk-1', attackerId: 'pc-1', targetId: 'm-1',
  natural: 15, total: 22, vsDefense: 'ac', defenseValue: 17, outcome: 'hit', terms: [], ...over,
});
const damage = (amount: number, over: Record<string, unknown> = {}) => ({
  type: 'DamageApplied', attackId: 'atk-1', targetId: 'm-1', sourceId: 'pc-1', amount, damageType: [],
  killed: false, bloodied: false, ...over,
});
const paused = { type: 'AttackPaused', attackId: 'atk-1', attackerId: 'pc-1', targetId: 'm-1', stage: 'roll', decisionIds: ['dc-1'] };
const resumed = { type: 'AttackResumed', attackId: 'atk-1', attackerId: 'pc-1', stage: 'roll' };

test('a reroll window between two swings: ONE flash with both rows, not two flashes of one', () => {
  const f = feed();
  // Batch one: swing one hits for 9, swing two misses as it stands and the window opens.
  f.batch([swing(), damage(9), paused]);
  assert.equal(f.flashes.length, 0, 'nothing flashes while the attack waits on the window');
  // Batch two: the reroll lands and swing two hits for 7.
  f.batch([resumed, swing({ natural: 18, total: 25 }), damage(7)]);
  assert.equal(f.flashes.length, 1, 'one attack, one flash');
  const r = f.flashes[0];
  assert.deepEqual(r.rolls.map(x => [x.outcome, x.damage]), [['hit', 9], ['hit', 7]]);
  assert.deepEqual(r.lines, ['Goblin Cutter: HIT — 9 dmg', 'Goblin Cutter: HIT — 7 dmg']);
});

test('damage paid after the window (a flurry offered on the hit) lands on the same row: "7 + 9 = 16"', () => {
  const f = feed();
  f.batch([swing(), damage(7), { ...paused, stage: 'onHit' }]);
  f.batch([{ ...resumed, stage: 'onHit' }, damage(9)]);
  assert.equal(f.flashes.length, 1);
  const row = f.flashes[0].rolls[0];
  assert.deepEqual(row.damageParts, [7, 9]);
  assert.equal(row.damage, 16);
  assert.equal(f.flashes[0].lines[0], 'Goblin Cutter: HIT — 7 + 9 = 16 dmg');
});

test('an attack that never pauses flashes in its own batch, as before', () => {
  const f = feed();
  f.batch([swing(), damage(9), swing({ natural: 3, total: 10, outcome: 'miss' })]);
  assert.equal(f.flashes.length, 1);
  assert.equal(f.flashes[0].rolls.length, 2);
});

test('a result held across a missed batch is released when the next turn starts', () => {
  const f = feed();
  f.batch([swing(), damage(9), paused]);
  assert.equal(f.flashes.length, 0);
  // This seat never saw the resume (a dropped listener); the next turn is news enough.
  f.batch([{ type: 'TurnStarted', combatantId: 'm-1' }]);
  assert.equal(f.flashes.length, 1, 'held, not lost');
});

test('pending damage on a paused attack waits for its swing instead of printing as a loose line', () => {
  const f = feed();
  // A rider's damage lands BEFORE the swing that carries it, and then the attack pauses.
  f.batch([damage(3), paused]);
  f.batch([resumed, swing(), damage(8)]);
  assert.equal(f.flashes.length, 1);
  assert.deepEqual(f.flashes[0].rolls[0].damageParts, [3, 8], 'the early 3 rode the swing it belonged to');
  assert.equal(f.flashes[0].lines.length, 1, 'no "3 damage to …" line of its own');
});

// ── the order things happened in (0.8.317 review) ──

test('"You are dying!" waits for the held attack whose swing dropped the hero', () => {
  const f = feed();
  const onHero = { attackerId: 'm-1', targetId: 'pc-1' };
  // Batch one: the monster's first swing drops the hero, then its second swing waits on a window.
  f.batch([swing(onHero), damage(12, { targetId: 'pc-1', sourceId: 'm-1' }), { type: 'Dying', combatantId: 'pc-1' }, { ...paused, attackerId: 'm-1' }]);
  assert.deepEqual(f.sequence, [], 'nothing flashes ahead of the attack — the dying beat included');
  f.batch([{ ...resumed, attackerId: 'm-1' }, swing({ ...onHero, natural: 4, total: 11, outcome: 'miss' })]);
  assert.deepEqual(f.sequence, ['Goblin Cutter — Twin Strike', 'You are dying!'], 'the swing, then what it did');
  assert.equal(f.flashes[0].rolls.length, 2, 'both swings in the one flash');
});

test('an interrupt that resolves before the held attack flashes before it', () => {
  const f = feed();
  // The attack pays a rider before its swing (its result exists, so it is carried into the next batch FIRST),
  // then pauses on the hero's interrupt window before any swing lands.
  f.batch([damage(3), paused]);
  // The interrupt (atk-2) resolves first; then the paused attack resumes and lands.
  f.batch([
    swing({ attackId: 'atk-2', attackerId: 'm-1', targetId: 'pc-1', natural: 12, total: 18 }),
    damage(5, { attackId: 'atk-2', targetId: 'pc-1', sourceId: 'm-1' }),
    resumed, swing(), damage(9),
  ]);
  assert.deepEqual(f.sequence, ['Goblin Cutter — Riposte Strike', 'Aelar — Twin Strike']);
});

test('a room still falls after the swing that felled it, whatever the order the results were made in', () => {
  const f = feed();
  f.batch([swing(), damage(30, { killed: true }), { type: 'RoomCleared', roomId: 'r1', xp: 100, combatantIds: [] }]);
  assert.deepEqual(f.sequence, ['Aelar — Twin Strike', 'Room cleared!']);
});

test('the page wires the order outside the arms the feed tests evaluate', () => {
  assert.equal(resolvedArm.includes('noteFeedOrder'), false);
  assert.equal(damageArm.includes('afterSeqs'), false);
  assert.ok(script.includes('noteFeedOrder(provingFeedOrder, results, resultsBefore'));
  assert.ok(script.includes('planFeedFlashes(settled, [...provingHeldAfter'));
  assert.equal(/for \(const beat of afterBeats\)/.test(script), false, 'the answering beats no longer flash as a block after every result');
});

test('the flash\'s sub-line no longer repeats what the rows already print', () => {
  const f = feed();
  f.batch([swing(), damage(7), damage(9), swing({ natural: 3, total: 10, outcome: 'miss' })]);
  const r = f.flashes[0];
  // Seen in a browser (0.8.317): "Goblin Cutter: HIT — 7 + 9 = 16 dmg · Goblin Cutter: MISS" above rows that
  // said HIT … — 7 + 9 = 16 and MISS again; on a 390px phone the repeat took two lines of the band.
  assert.equal(resultSubLine(r), null, 'every line is a row\'s own summary');
  // A loose line no row carries (the attacker's own rider drawback) stays on the sub-line.
  const loose = feed();
  loose.batch([swing(), damage(7), damage(4, { targetId: 'pc-1' })]);
  assert.equal(resultSubLine(loose.flashes[0]), '4 damage to Aelar');
  // A result with no rows (an aura's tick) keeps every line.
  assert.equal(resultSubLine({ lines: ['5 fire damage to Aelar', '5 fire damage to Borin'], rolls: [] }),
    '5 fire damage to Aelar  ·  5 fire damage to Borin');
  assert.ok(script.includes('sub: resultSubLine(r)'), 'the page builds the flash with it');
});

// ── the lease handed on mid-window (review item 4) ──

const mirrorsSrc = readFileSync(new URL('../../packages/client/src/composables/useEngineMirrors.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
/** One function out of useEngineMirrors.ts, as source: `function <name>(): void {` to its closing brace. */
function mirrorFn(name: string): string {
  const start = mirrorsSrc.indexOf(`function ${name}(): void {`);
  assert.ok(start > 0, `${name} not found`);
  let depth = 0;
  let i = mirrorsSrc.indexOf('{', start);
  for (; i < mirrorsSrc.length; i++) {
    if (mirrorsSrc[i] === '{') depth++;
    else if (mirrorsSrc[i] === '}' && --depth === 0) break;
  }
  // The TS-only bits, taken off so `new Function` can read it: the return type and flushHeld's type guard.
  return mirrorsSrc.slice(start, i + 1)
    .replace(`function ${name}(): void {`, `function ${name}() {`)
    .replace('.filter((x): x is number => x != null)', '.filter((x) => x != null)');
}

test('what waits gets a stamp the moment it is held, and the next lines start after it', () => {
  const run = new Function('heldEvents', 'heldSlots', 'lastLogTs', 'Date',
    `${mirrorFn('reserveHeldSlots')}\nreserveHeldSlots();\nreturn lastLogTs;`);
  const slots = new Map<number, number>([[3, 900]]);
  const last = run([{ seq: 3 }, { seq: 7 }, { seq: 8 }], slots, 1_000, { now: () => 500 });
  assert.deepEqual([...slots], [[3, 900], [7, 1_001], [8, 1_002]], 'a new stamp each for the newly held; an old one kept');
  assert.equal(last, 1_002, 'the next batch starts after the stamps set aside');
  const dropped = new Map<number, number>([[3, 900], [4, 901]]);
  run([{ seq: 4 }], dropped, 1_000, { now: () => 500 });
  assert.deepEqual([...dropped.keys()], [4], 'a released event gives its stamp back');
});

test('a flush writes what waits, in order, at the moments it happened — never after later lines', () => {
  const projected: unknown[][] = [];
  const written: Array<{ ts: number }> = [];
  const held = [{ seq: 1 }, { seq: 2 }];
  const slots = new Map<number, number>([[1, 100], [2, 101]]);
  let persisted = 0;
  const run = new Function('heldEvents', 'heldSlots', 'lastLogState', 'lastLogTs', 'combatLogFromEventsSafely', 'attackFacts', 'deps', 'persistHeld', 'console', 'Date',
    `${mirrorFn('flushHeld')}\nflushHeld();\nreturn lastLogTs;`);
  // The old tab flushes LATE (a throttled background tab): the clock reads 5 000, the new host wrote at 2 000.
  const last = run(held, slots, {}, 3_000,
    (_s: unknown, events: unknown[]) => { projected.push(events); return events.map(x => ({ entry: { note: String((x as { seq: number }).seq) }, dmPrivate: null })); },
    new Map(), { recordLog: async (entry: { ts: number }) => { written.push(entry); } }, () => { persisted++; }, console, { now: () => 5_000 });
  assert.deepEqual(projected, [[{ seq: 1 }, { seq: 2 }]], 'everything held, in order, projected as it stands');
  assert.deepEqual(written.map(w => w.ts), [100, 101], 'stamped where the events happened, not at the late flush');
  assert.equal(held.length, 0, 'nothing is left waiting');
  assert.equal(slots.size, 0);
  assert.equal(persisted, 1, 'and the session copy is cleared');
  assert.equal(last, 3_000, 'the high-water mark never goes backwards');
});

test('the page flushes on every way the batch can stop landing here', () => {
  assert.ok(script.includes('watch(provingHasLease, (has, had) => { if (had && !has) engineMirrors.flushHeld(); });'), 'the lease handed on');
  assert.ok(script.includes("watch(() => provingBlock.value?.state, (now, before) => { if (before === 'active' && now !== 'active') engineMirrors.flushHeld(); });"),
    'the run leaving active — the lease clock stops with it');
  assert.ok(/onBeforeUnmount\(\(\) => \{\s*window\.removeEventListener\('pagehide', provingFlushOnPageHide\);\s*engineMirrors\.flushHeld\(\);/.test(script),
    'the table left in-app, before Vue stops the watchers');
  assert.ok(script.includes("window.addEventListener('pagehide', provingFlushOnPageHide)"), 'the tab closing (best effort)');
  assert.ok(mirrorsSrc.includes('return { apply, reset, flushHeld, mirrorTokens, mirrorEncounter, quiesce };'));
  // 0.8.366 (fix lane F1): `quiesce` drops queued token / live-doc writes before the End's write-back — it must never
  // drop the held log batch, and the End writes the held lines out before it quiesces.
  const quiesceBody = mirrorsSrc.slice(mirrorsSrc.indexOf('async function quiesce('), mirrorsSrc.indexOf('return { apply, reset, flushHeld'));
  assert.ok(quiesceBody.length > 0 && !/heldEvents|heldSlots|persistHeld/.test(quiesceBody), 'quiesce leaves the held batch alone');
  const tableEngineSrc = readFileSync(new URL('../../packages/client/src/composables/useTableEngine.ts', import.meta.url), 'utf8');
  assert.match(tableEngineSrc, /deps\.mirrors\.flushHeld\(\);\s*await deps\.mirrors\.quiesce\?\.\(\);/, 'the End flushes the held lines, then quiesces');
  assert.ok(mirrorsSrc.includes('reserveHeldSlots();\n    persistHeld();'), 'every applied batch sets its stamps aside');
});

test('the page wires the hold outside the arms the feed tests evaluate', () => {
  assert.equal(resolvedArm.includes('provingOpenAttacks'), false);
  assert.equal(damageArm.includes('provingHeldResults'), false);
  assert.ok(script.includes('const results = provingTakeHeldResults();'));
  assert.ok(script.includes('settleFeedResults(results, provingOpenAttacks, nameOf)'));
  assert.ok(script.includes('provingNoteAttackPause(b);'));
});
