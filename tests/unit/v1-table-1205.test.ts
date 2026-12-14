/**
 * 0.8.363 (lane V1) — the merged campaign table: source pins for the regression pass and the last gaps. The browser
 * probes that drive them are under scripts/qa-tmp/r363/.
 *
 * Run: node --import tsx --test tests/unit/v1-table-1205.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel: string): string =>
  readFileSync(new URL(`../../packages/client/src/${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const page = read('pages/VttPage.vue');
const template = page.slice(page.indexOf('<template>\n  <div\n    class="vtt-page"'), page.indexOf('<style scoped>'));

test('the Your turn row follows the encounter, not the session state (paused / preparing hid End my turn)', () => {
  const hud = template.slice(template.indexOf('<PlayerHud'), template.indexOf('/>', template.indexOf('<PlayerHud')));
  assert.match(hud, /:is-in-combat="!!initiative\.encounter\.value\?\.active"/);
  assert.doesNotMatch(hud, /sessionState/);
});

// ── Delay and Ready an action (Rules Compendium 241, 247) ──────────────────────────────────────────────────────────────
import {
  holdTurnPatch, returnFromDelayPatch, actOnReadiedPatch, startsReturnedTurn, boundaryClaimPatch, advanceTurnPatch,
  readiedTriggerText, type TableEncounterState,
} from '../../packages/client/src/utils/encounterLifecycle.js';

const row = (id: string, initiative: number, o: Record<string, unknown> = {}) => ({
  id, name: id, type: 'pc' as const, initiative, initiativeModifier: 0, charId: null, tokenId: null, hp: 10, maxHp: 10,
  conditions: [], isDelayed: false, isReadied: false, isHidden: false, isDefeated: false, immediateUsedThisRound: false,
  ownerId: 'dm', ...o,
});
const fight = (turnIndex: number, rows = [row('A', 20), row('B', 15), row('C', 10), row('D', 5)], o: Partial<TableEncounterState> = {}): TableEncounterState =>
  ({ active: true, round: 1, turnIndex, combatants: rows, turnSeq: 7, turnEnds: [], boundarySeq: 7, groupInitiative: false, ...o } as unknown as TableEncounterState);
const others = (rows: Array<{ id: string }>, id: string) => JSON.stringify(rows.filter(r => r.id !== id));

test('Delay on your turn: the row is marked, the turn passes as End my turn passes it, the boundary says it was held', () => {
  const cur = fight(1);
  const p = holdTurnPatch(cur, 'delay', 'u1', null, 1000)!;
  const plain = advanceTurnPatch(cur, 'u1', 1000)!;
  assert.equal(p.turnIndex, plain.turnIndex);
  assert.equal(p.turnSeq, 8);
  assert.equal(p.combatants![1].isDelayed, true);
  assert.equal(p.turnEnds!.at(-1)!.held, 'delay');
  assert.equal(p.turnEnds!.at(-1)!.endedId, 'B');
  assert.equal(others(p.combatants!, 'B'), others(cur.combatants, 'B'), 'the rest of the order is untouched');
});

test('Ready on your turn: the row is marked readied with its trigger (trimmed, at most 200 characters)', () => {
  const p = holdTurnPatch(fight(0), 'ready', 'u1', '  when the orc   moves ', 1000)!;
  assert.equal(p.combatants![0].isReadied, true);
  assert.equal(p.combatants![0].readiedTrigger, 'when the orc moves');
  assert.equal(p.turnIndex, 1);
  assert.equal(p.turnEnds!.at(-1)!.held, 'ready');
  assert.equal(readiedTriggerText('x'.repeat(300))!.length, 200);
  assert.equal(readiedTriggerText('   '), null);
  assert.equal(holdTurnPatch({ ...fight(0), active: false } as TableEncounterState, 'delay', 'u1'), null);
});

test('Take my turn: the delayed row goes directly after the creature whose turn it is, with its initiative; the turn stays', () => {
  const rows = [row('A', 20, { isDelayed: true }), row('B', 15), row('C', 10), row('D', 5)];
  const p = returnFromDelayPatch(fight(2, rows), 'A')!;
  assert.deepEqual(p.combatants!.map(c => c.id), ['B', 'C', 'A', 'D']);
  assert.equal(p.combatants![p.turnIndex!].id, 'C', 'C keeps its turn');
  assert.equal(p.combatants![2].isDelayed, false);
  assert.equal(p.combatants![2].initiative, 10);
  assert.deepEqual(p.heldMove, { id: 'A', kind: 'return', from: 0, to: 2, atSeq: 7 });
  // The next advance starts A's turn, and that boundary is the returned turn (its start came when it delayed).
  const after = { ...fight(2, rows), ...p } as TableEncounterState;
  const adv = advanceTurnPatch(after, 'u1')!;
  assert.equal(after.combatants[adv.turnIndex!].id, 'A');
  assert.equal(startsReturnedTurn(adv.turnEnds!.at(-1)!, after), true);
  assert.equal(startsReturnedTurn({ seq: 9, startedId: 'A' }, after), false, 'only the boundary right after the press');
  // Not delayed, or its own turn: nothing.
  assert.equal(returnFromDelayPatch(fight(2), 'A'), null);
  assert.equal(returnFromDelayPatch(fight(0, rows), 'A'), null);
});

test('Act now: the readied row moves directly before the creature whose turn it is; that turn goes on; the mark is gone', () => {
  const rows = [row('A', 20), row('B', 15), row('C', 10), row('D', 5, { isReadied: true, readiedTrigger: 'when B moves' })];
  const p = actOnReadiedPatch(fight(1, rows), 'D')!;
  assert.deepEqual(p.combatants!.map(c => c.id), ['A', 'D', 'B', 'C']);
  assert.equal(p.combatants![p.turnIndex!].id, 'B');
  assert.equal(p.combatants![1].isReadied, false);
  assert.equal(p.combatants![1].readiedTrigger, null);
  assert.equal(p.combatants![1].initiative, 15);
  assert.deepEqual(p.heldMove, { id: 'D', kind: 'act', from: 3, to: 1, atSeq: 7 });
  assert.equal(actOnReadiedPatch(fight(1), 'D'), null, 'not readied');
});

test('a readied action unused by the creature\'s next turn is gone ("takes its next turn as normal")', () => {
  const rows = [row('A', 20, { isReadied: true, readiedTrigger: 't' }), row('B', 15)];
  // A readied at seq 8 (its own turn ended, held); the claim of that boundary keeps the mark.
  const readied = fight(1, rows, { turnSeq: 8, boundarySeq: 7, turnEnds: [{ seq: 8, endedId: 'A', endedRound: 1, startedId: 'B', round: 1, by: 'u', held: 'ready' }] });
  assert.equal(boundaryClaimPatch(readied)!.patch.combatants, undefined);
  // Its next turn starts (seq 9): the claim takes the mark off.
  const next = fight(0, rows, { turnSeq: 9, boundarySeq: 8, turnEnds: [...(readied.turnEnds ?? []), { seq: 9, endedId: 'B', endedRound: 1, startedId: 'A', round: 2, by: 'u' }] });
  const claim = boundaryClaimPatch(next)!;
  assert.equal(claim.patch.combatants![0].isReadied, false);
  assert.equal(claim.patch.combatants![0].readiedTrigger, null);
  // Both boundaries claimed at once by a DM tab that opened late: A started at seq 5 before it readied at 8 — kept.
  const late = fight(1, rows, { turnSeq: 8, boundarySeq: 4, turnEnds: [{ seq: 5, endedId: 'B', endedRound: 0, startedId: 'A', round: 1, by: 'u' }, ...(readied.turnEnds ?? [])] });
  assert.notEqual(boundaryClaimPatch(late)!.patch.combatants?.[0]?.isReadied, false);
});

test('the table wires Delay / Ready / Take my turn / Act now to the one-write paths, and the boundary workers split a delay', () => {
  const script = page.slice(0, page.indexOf('<template>\n  <div\n    class="vtt-page"'));
  assert.match(script, /initiative\.holdTurn\(kind, seatOwnsRow, trigger\)/);
  assert.match(script, /const delaying = entry\.held === 'delay';/);
  assert.match(script, /startsReturnedTurn\(entry, e as TableEncounterState\) \? undefined : tokenFor\(cur\)/);
  assert.match(script, /mine\.has\(prev\.id\) && entry\.held !== 'delay'/);
  const tracker = read('components/campaign/InitiativeTracker.vue');
  assert.match(tracker, /data-testid="row-take-turn"[\s\S]*?onMoveHeld\('return', c\.id\)/);
  assert.match(tracker, /data-testid="row-act-now"[\s\S]*?onMoveHeld\('act', c\.id\)/);
  const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
  assert.match(rules, /allow update: if isCampaignMember\(\) && \(endsOwnTurnOnly\(\) \|\| holdsOwnTurnOnly\(\) \|\| movesOwnHeldRow\(\)\);/);
});

test('a hero the DM runs: the Your turn row on its turn, and its feature prompts on the DM\'s screen (not a monster\'s turn)', () => {
  assert.match(template, /<PlayerHud\s+v-if="\(!isDm \|\| dmRunsSelected\) && !isProving"\s+:is-my-turn="hudHeroUp"/);
  assert.match(page, /else if \(dmRunsSelected\.value\) for \(const entry of fresh\) dmHeroFeatureBoundary\(entry\);/);
  const fn = page.slice(page.indexOf('function dmHeroFeatureBoundary'), page.indexOf('function seatTurnBoundary'));
  assert.match(fn, /c\.charId === selectedCharId\.value/, 'the hero\'s own rows, not every row the DM owns');
  assert.match(fn, /featureTurnPrompts\('startOfTurn'\)/);
  assert.match(fn, /featureTurnPrompts\('endOfTurn'\)/);
  const up = page.slice(page.indexOf('const hudHeroUp = computed'), page.indexOf('const hudHeroUp = computed') + 500);
  assert.match(up, /cur\.charId === selectedCharId\.value/);
});

test('a player\'s initiative roll goes to the DM team and one DM tab claims it', () => {
  const send = page.slice(page.indexOf('async function onSelfRollInitiative'), page.indexOf('async function onSelfRollInitiative') + 1600);
  assert.match(send, /kind: 'join-initiative',\s+toUid: TABLE_DMS,/);
  assert.match(page, /if \(p\.kind === 'join-initiative'\) \{ void claimVttPrompt\(campaignId, p\.id\)\.then\(c => \{ if \(c\) joinInitiativeRow\(c\); \}\); continue; \}/);
  const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
  assert.match(rules, /function validJoinInitiativeRelay\(d\)/);
  assert.match(rules, /\|\| validJoinInitiativeRelay\(d\)\);/);
});

test('small visible fixes: the move picker\'s space, banners over a phone\'s sheet, the phone toolbar, the pick ends with the turn, the heal in the toast', () => {
  const toolbar = read('components/vtt/VttToolbar.vue');
  assert.match(toolbar, /\.toolbar-move-subject \{ margin-left: 0\.3em;/);
  assert.match(toolbar, /@media \(max-width: 430px\) and \(pointer: coarse\) \{\s+\.tool-btn, \.vtt-toolbar :deep\(\.tool-btn\) \{ min-width: 38px;/);
  // after the touch rule that sets 44px, or it is undone
  assert.ok(toolbar.indexOf('@media (max-width: 430px) and (pointer: coarse)') > toolbar.indexOf('@media (pointer: coarse) {'));
  assert.match(page, /\.vtt-layout > \[data-top-stack\] \{ z-index: 95; \}/);
  assert.match(page, /watch\(\(\) => \(initiative\.encounter\.value as TableEncounterState \| null\)\?\.turnSeq \?\? null, \(seq, prev\) => \{\s+if \(seq === prev \|\| prev == null \|\| !tokenPick\.value\) return;\s+tokenPick\.value = null;/);
  assert.match(page, /its temporary hit points and its healing are in the log/);
  assert.match(page, /healed = applyHealRiders\(/);
});

test('a DM running a hero has its power bar: the left rail\'s Powers and the hero\'s Features group', () => {
  assert.match(page, /const powerBarVisible = computed\(\(\) => \(isProving\.value \|\| !isDm\.value \|\| dmRunsSelected\.value\) && powerUsage\.powers\.value\.length > 0\);/);
  // declared before it is read
  assert.ok(page.indexOf('const dmRunsSelected = computed') < page.indexOf('const powerBarVisible = computed'));
});

// ── Item 5: a custom effect on a player's character shows on the sheet's Conditions, with its duration ──
import { tableConditionLines } from '../../packages/client/src/utils/tableTokenConditions.js';

test('the sheet lists what the token carries: a custom effect and a condition with numbers, in words', () => {
  const lines = tableConditionLines([{
    id: 'tok-kael', name: 'Kael Brightshield',
    activeConditions: [
      { conditionId: 'custom:abc', label: "Hunter's Mark", note: '+1d6 from Ilsa', duration: { type: 'encounter' }, source: 'Ilsa' },
      { conditionId: 'slowed', duration: { type: 'untilEndOfNextTurn', whose: 'tok-kael' }, source: 'DM' },
      { conditionId: 'dazed', duration: { type: 'saveEnds' }, source: 'DM' },
      { conditionId: 'bloodied', duration: null },
    ],
  }], ['dazed']);
  assert.deepEqual(lines.map(l => l.line), [
    "Hunter's Mark (until the end of the encounter)",
    "Slowed (until the end of Kael Brightshield's next turn)",
  ]);
  assert.equal(lines[0].note, '+1d6 from Ilsa');
  // The same token read by both queries (own and shown) is listed once.
  const tok = { id: 't', name: 'K', activeConditions: [{ conditionId: 'custom:x', label: 'Bless', duration: { type: 'encounter' } }] };
  assert.equal(tableConditionLines([tok, tok], []).length, 1);
});

test('the sheet\'s Conditions mount the table list (read only)', () => {
  const sc = read('components/session/SessionControls.vue');
  assert.match(sc, /useTableTokenConditions\(computed\(\(\) => live\.activeCharId\.value\)\)/);
  assert.match(sc, /data-testid="sheet-table-condition"/);
  assert.match(sc, /v-if="state\.conditions\.length === 0 && tableConditions\.length === 0" class="sc-empty"/);
});

// ── Lane V2's End my turn finds (delve) ──
import { turnStartKey, endTurnTooSoon } from '../../packages/client/src/components/proving/engineUi.js';

test('the End my turn guard re-arms when a hero\'s turn comes straight back in the next round', () => {
  assert.notEqual(turnStartKey({ turnId: 'hero', round: 2 }), turnStartKey({ turnId: 'hero', round: 3 }));
  assert.equal(turnStartKey({ turnId: 'hero', round: 2 }), turnStartKey({ turnId: 'hero', round: 2 }));
  assert.equal(turnStartKey({ turnId: null, round: 2 }), null);
  assert.equal(endTurnTooSoon(1000, 1150), true, 'a press 150 ms into the turn is the double tap');
  const vtt = page.replace(/\r\n/g, '\n');
  assert.match(vtt, /watch\(\(\) => turnStartKey\(engineClient\.view\.value\), \(key\) => \{/);
  assert.doesNotMatch(vtt, /watch\(\(\) => engineClient\.view\.value\?\.turnId \?\? null, \(turnId\) => \{\n  if \(!turnId \|\| !isProving\.value\) return;/);
});

test('the "turn has just begun" message carries its own End my turn (it covers the phone\'s button)', () => {
  assert.match(page, /toast\.info\(`\$\{me\.name\}'s turn has just begun\.`, \{ label: 'End my turn', handler: \(\) => \{ provingTurnReachedAt = null; void provingActorAction\('endTurn', button\); \} \}\);/);
});
