/**
 * 0.8.365 lane TB — the table on a second device, a user's phone layout and Vitals tickets, and the
 * 0.8.363 / lane TA leftovers. One test per rule changed.
 *
 * Run: npx tsx --test tests/unit/r365-tb-table.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shouldReconnect, RECONNECT_AFTER_HIDDEN_MS, RECONNECT_AFTER_STALE_MS } from '../../packages/client/src/utils/tableFreshness.ts';
import { advanceTurnPatch, delayLapsed, holdTurnPatch, TURN_ENDS_KEPT, type TableEncounterState } from '../../packages/client/src/utils/encounterLifecycle.ts';
import { advanceTurnPatch as serverAdvance, delayLapsed as serverDelayLapsed } from '../../packages/server/src/services/tableTurn.ts';
import { currentRollModifier, numberWithParts } from '../../packages/client/src/utils/currentDefenses.ts';
import { toastAreaTop } from '../../packages/client/src/utils/tableQol.ts';

const read = (p: string): string => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

// ── qa8hyEIR: a second device never works the fight from an old board ──────────────────────────────────────────────
test('qa8hyEIR: the DM side waits for the server\'s board; a woken host lets its engine go; resume reads the server', () => {
  const vtt = read('packages/client/src/pages/VttPage.vue');
  // The board is live only when the tokens AND the encounter came from the server.
  assert.match(vtt, /const tableLive = computed\(\(\) => tokenSync\.live\.value && initiative\.live\.value\);/);
  // Turn boundaries are claimed and worked only from it; the hit point mirrors copy only between live values.
  assert.match(vtt, /if \(!tableLive\.value\) return;\s*claimingBoundaries = true;/);
  assert.equal((vtt.match(/if \(!tableLive\.value\) return;/g) ?? []).length, 3);
  assert.match(vtt, /if \(cached\.has\(charId\)\) continue;/);
  // Engine writes ask this moment's clock; a lapsed own lease releases the engine before it is taken back.
  assert.equal((vtt.match(/hasLease: \(\) => provingHoldsLeaseNow\(\),/g) ?? []).length, 4);
  assert.match(vtt, /provingOwnBeatAt\.value = null;\s*provingLeaseNow\.value = Date\.now\(\);\s*engineHost\.leaseChanged\(\);/);
  const host = read('packages/client/src/composables/useEncounterHost.ts');
  assert.match(host, /getDocFromServer\(engineDoc\('state'\)\), getDocFromServer\(engineDoc\('setup'\)\)/);
  assert.doesNotMatch(host, /\bgetDoc\(/);
  // Listeners hear cache → server and come back after ending.
  const sync = read('packages/client/src/composables/useTokenSync.ts');
  assert.match(sync, /onSnapshot\(q, \{ includeMetadataChanges: true \}/);
  assert.match(sync, /relisten\(wantedMode\(\)\)/);
  assert.match(read('packages/client/src/composables/useInitiative.ts'), /onSource: \(fromCache\) => \{ live\.value = !fromCache; \}/);
  // Reconnect: after a long hide or a long stale spell while online, never twice within the gap, never offline.
  const base = { now: 100_000, online: true, hiddenForMs: null, staleSince: null, lastReconnectAt: null };
  assert.equal(shouldReconnect(base), false);
  assert.equal(shouldReconnect({ ...base, hiddenForMs: RECONNECT_AFTER_HIDDEN_MS }), true);
  assert.equal(shouldReconnect({ ...base, hiddenForMs: 5_000 }), false);
  assert.equal(shouldReconnect({ ...base, staleSince: base.now - RECONNECT_AFTER_STALE_MS }), true);
  assert.equal(shouldReconnect({ ...base, staleSince: base.now - 2_000 }), false);
  assert.equal(shouldReconnect({ ...base, hiddenForMs: 60_000, online: false }), false);
  assert.equal(shouldReconnect({ ...base, hiddenForMs: 60_000, lastReconnectAt: base.now - 10_000 }), false);
});

// ── item 10: a lost delayed turn stays lost past the record's window ────────────────────────────────────────────────
test('item 10: the lapse is restated on every boundary, so a stale Delayed does not come back after 12 (client and server)', () => {
  // A fight bigger than the record's window: 14 goblins after Wharton, so 12 boundaries pass before his turn is back.
  const rows = [{ id: 'a', name: 'Wharton', type: 'pc', initiative: 30 },
    ...Array.from({ length: 14 }, (_, i) => ({ id: `g${i}`, name: `Goblin ${i}`, type: 'monster', initiative: 20 - i }))] as never[];
  for (const [advance, lapsed] of [[advanceTurnPatch, delayLapsed], [serverAdvance, serverDelayLapsed]] as const) {
    const step = (c: TableEncounterState, now: number): TableEncounterState => ({ ...c, ...(advance as typeof advanceTurnPatch)(c, 'u2', now)! });
    let cur = { active: true, round: 1, turnIndex: 0, turnSeq: 1, combatants: rows, turnEnds: [] } as never as TableEncounterState;
    cur = { ...cur, ...holdTurnPatch(cur, 'delay', 'u1', null, 1)! };
    let now = 2;
    while (!cur.turnEnds!.some(e => e.lostDelay)) cur = step(cur, now++);   // his initiative comes round: the delay is lost
    assert.equal(lapsed(cur.combatants[0], cur as never), true);
    // No DM tab takes the mark off; the goblins' turns go by, more than the window holds.
    for (let i = 0; i < TURN_ENDS_KEPT + 1; i += 1) cur = step(cur, now++);
    assert.equal(cur.turnEnds!.some(e => e.lostDelay), false, 'the lostDelay entry has left the window');
    assert.equal(lapsed(cur.combatants[0], cur as never), true, 'still lost: the newest entries restate it');
  }
});

// ── item 9: Stats shows the attack and saving-throw modifiers laid on the hero ─────────────────────────────────────
test('item 9: current attack and save modifiers from laid effects, with their reasons', () => {
  const effects = [
    { label: 'Divine Fortune', bonuses: { attack: 1, save: 1 } },
    { label: 'Hex', bonuses: { attack: -2 } },
  ] as never[];
  const atk = currentRollModifier('attack', effects);
  assert.equal(atk.total, -1);
  assert.equal(numberWithParts(atk), '-1 (0 +1 Divine Fortune −2 Hex)');
  assert.equal(currentRollModifier('save', effects, 2).total, 3);
  const drawer = read('packages/client/src/components/vtt/CharacterDrawer.vue');
  assert.match(drawer, /data-testid="stats-attack"/);
  assert.match(drawer, /data-testid="stats-save"/);
  assert.match(read('packages/client/src/pages/VttPage.vue'), /attack: currentRollModifier\('attack', effects\),\s*save: currentRollModifier\('save', effects\)/);
});

// ── item 8: the non-attack moves follow the action filter ───────────────────────────────────────────────────────────
test('item 8: Basic Actions\' moves are filtered by their own action type', () => {
  const bar = read('packages/client/src/components/vtt/PowerBar.vue');
  assert.match(bar, /const shownMoves = computed\(\(\) => props\.basicMoves\.filter\(m => matchesAction\(\{ actionType: m\.action \} as VttPower\)\)\);/);
  assert.match(bar, /v-for="m in shownMoves"/);
  assert.doesNotMatch(bar, /v-for="m in basicMoves"/);
});

// ── NG0ojI7L: one box, three buttons, the same row for the hero and the DM ─────────────────────────────────────────
test('NG0ojI7L: [-Dmg] [box] [+HP] [+THP]; waits while empty; clears and keeps focus; Enter does nothing; used twice', () => {
  const row = read('packages/client/src/components/vtt/HpAdjustRow.vue');
  const order = ['hp-adjust-damage', 'hp-adjust-box', 'hp-adjust-heal', 'hp-adjust-temp'].map(id => row.indexOf(`data-testid="${id}"`));
  assert.ok(order.every((n, i) => n > 0 && (i === 0 || n > order[i - 1])));
  assert.match(row, /:disabled="!canHurtOrHeal"[^>]*data-testid="hp-adjust-damage"/);
  assert.match(row, /:disabled="value == null"[^>]*data-testid="hp-adjust-temp"/);
  assert.match(row, /raw\.value = '';\s*box\.value\?\.focus\(\);/);
  assert.match(row, /@keydown\.enter\.prevent/);
  assert.match(read('packages/client/src/components/vtt/HpTracker.vue'), /<HpAdjustRow testid="vitals-adjust" @apply="onAdjust" \/>/);
  assert.match(read('packages/client/src/components/vtt/TokenEffectsPanel.vue'), /<HpAdjustRow class="tep-one"/);
});

// ── NnqkYsRn: the HP and THP bars read as one ───────────────────────────────────────────────────────────────────────
test('NnqkYsRn: a straight join where the temporary bar meets the hit point bar, everywhere a bar is drawn', () => {
  assert.match(read('packages/client/src/components/vtt/HpTracker.vue'), /'hp-bar--joined': tempHp > 0/);
  for (const f of ['PlayerStatusStrip.vue', 'TokenInfoPopup.vue']) assert.match(read(`packages/client/src/components/vtt/${f}`), /--joined/);
});

// ── brDdpwux + 7VWqDsgl + hHWfoIdr: one Vitals panel, short names, the phone's bottom bar ──────────────────────────────
test('brDdpwux / 7VWqDsgl / hHWfoIdr: Stats is part of Vitals; the bar is Turns, Vitals, Chat, Log; no long names', () => {
  const vtt = read('packages/client/src/pages/VttPage.vue');
  const defs = vtt.slice(vtt.indexOf('const mobileTabDefs'), vtt.indexOf('const tableMenuEntries'));
  assert.match(defs, /return \[turns, \.\.\.vitals, chat, log, dice, cards, \.\.\.seat, \.\.\.msgs, files\];/);
  assert.match(defs, /const vitals = seatDockOn\.value && playerBuild\.value \? \[\{ id: 'vitals', label: 'Vitals', icon: 'vitals' \}\] : \[\];/);
  assert.doesNotMatch(defs, /id: 'stats'|Vitals —/);
  assert.match(vtt, /const SEAT_PANELS: readonly SeatPanel\[\] = \['powers', 'vitals', 'skills', 'gear'\];/);
  assert.match(vtt, /if \(v === 'stats'\) return 'vitals';/);
  const drawer = read('packages/client/src/components/vtt/CharacterDrawer.vue');
  // Vitals first, then the stats.
  const v = drawer.indexOf('<slot v-if="hasVitals" name="vitals" />'), d = drawer.indexOf('data-testid="stats-attack"');
  assert.ok(v > 0 && d > v);
});

// ── 9siOEVMi: the conditions fold on a phone ────────────────────────────────────────────────────────────────────────
test('9siOEVMi: a phone folds the conditions line to one chip and back, remembered; a wider screen has no fold', () => {
  const strip = read('packages/client/src/components/vtt/PlayerStatusStrip.vue');
  assert.match(strip, /data-testid="strip-cond-fold"/);
  assert.match(strip, /localStorage\.setItem\(CONDS_FOLDED_KEY/);
  assert.match(strip, /\.strip-cond-fold \{\s*display: none;/);
  assert.match(strip, /\.strip-cond-fold \{ display: inline-flex; \}\s*\.strip-conditions--folded \.strip-cond, \.strip-conditions--folded \.strip-cond-more \{ display: none; \}/);
});

// ── izyMnKSI: every group heading one height ────────────────────────────────────────────────────────────────────────
test('izyMnKSI: the Basic Actions button and the AT-WILL line are the same height', () => {
  const bar = read('packages/client/src/components/vtt/PowerBar.vue');
  assert.match(bar, /\.group-label \{[^}]*display: flex; align-items: center; height: 20px; box-sizing: border-box;/);
  assert.match(bar, /\.group-toggle \{[^}]*min-height: 0;/);
});

// ── item 5: the turn message does not cover End my turn; the Area sheet on a phone ───────────────────────────────────
test('item 5: messages start under an End my turn at the top of the map; a phone\'s Area panel is a short folding sheet', () => {
  assert.equal(toastAreaTop(100, [{ top: 110, bottom: 150 }]), 150);
  assert.equal(toastAreaTop(100, [{ top: 500, bottom: 540 }]), 100, 'far down the map: left alone');
  assert.equal(toastAreaTop(100, [{ top: 0, bottom: 0 }]), 100, 'not on screen');
  assert.equal(toastAreaTop(null, [{ top: 110, bottom: 150 }]), null);
  const vtt = read('packages/client/src/pages/VttPage.vue');
  assert.match(vtt, /watch\(\(\) => toast\.toasts\.value\.length, \(n, o\) => \{ if \(n > \(o \?\? 0\)\) syncToastTopNow\?\.\(\); \}\);/);
  const hud = read('packages/client/src/components/proving/ProvingRunHud.vue');
  assert.equal((hud.match(/data-toast-avoid/g) ?? []).length, 2);
  assert.match(vtt, /\.vtt-template-config \{ top: auto; bottom: 52px; left: 8px; right: 8px; width: auto; max-height: 34%; \}/);
  assert.match(vtt, /data-testid="area-panel-fold"/);
});

// ── item 6 + item 7: Undo used on the Your turn row; a right click unmarks, in a delve too ──────────────────────────
test('item 6 / item 7: the Your turn row has Undo used while Second Wind is spent; right click unmarks a marked creature', () => {
  const hud = read('packages/client/src/components/vtt/PlayerHud.vue');
  assert.match(hud, /v-if="secondWindUsed && canUndoSecondWind"[\s\S]{0,300}@click="emit\('undo-second-wind'\)"/);
  const vtt = read('packages/client/src/pages/VttPage.vue');
  assert.match(vtt, /:can-undo-second-wind="!isProving"\s*@second-wind="onSeatSecondWind"\s*@undo-second-wind="onUndoSecondWind"/);
  assert.match(vtt, /if \(marked\.length\) setTokenSelection\(\[\.\.\.selectedTokenIds\.value\]\.filter\(id => !marked\.includes\(id\)\)\);/);
  assert.match(vtt, /function clearTokenSelection\(\): boolean \{\s*if \(selectedTokenIds\.value\.size === 0\) return false;/);
});
