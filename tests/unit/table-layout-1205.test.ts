/**
 * 0.8.363 (lane L) — the campaign table arranged as ONE pattern on a desktop and a phone. Source pins for what a unit
 * test cannot draw; the browser probe that measures and photographs it is scripts/qa-tmp/r363/l-layout-probe.mjs.
 *
 *   JJfdA6mY / sUgDlbBY  the player's own panels — Powers, Vitals, Skills, Gear, Stats — open from one rail
 *                                  down the left edge, one at a time; closing one gives the map its width back; the
 *                                  Bottom/Side switch is gone; Vitals is the status strip's old pop-up.
 *   YbaNIY5m             the right-hand panels' buttons are a rail down the right edge, beside the panels.
 *   6QNxTJV0             no Sheet link in the left rail (the strip's "Sheet ↗" and the Table menu have it).
 *   tVFjULiR             Cards/Decks is not a main phone tab unless the table uses decks.
 *   OWXRl7of             a picked power is put down by a second click, Escape or a click on empty map; no
 *                                  card on hover.
 *   etUhBrwi             a phone: one header row, the Your turn row is one row with End my turn.
 *   D-3 (Discord)     the campaign page, the campaign list and the profile each have "Open the table".
 *
 * Run: node --import tsx --test tests/unit/table-layout-1205.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel: string): string =>
  readFileSync(new URL(`../../packages/client/src/${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const page = read('pages/VttPage.vue');
const script = page.slice(0, page.indexOf('<template>\n  <div\n    class="vtt-page"'));
const template = page.slice(page.indexOf('<template>\n  <div\n    class="vtt-page"'), page.indexOf('<style scoped>'));
const drawer = read('components/vtt/CharacterDrawer.vue');
const bar = read('components/vtt/PowerBar.vue');
const hud = read('components/vtt/PlayerHud.vue');
const tabs = read('components/vtt/PanelTabs.vue');

test('the left rail is the PanelTabs component on its end, with the four panels and no link', () => {
  assert.match(drawer, /<PanelTabs\s+class="drawer-rail"\s+vertical\s+:tabs="railTabs"[\s\S]*?id-prefix="seat"/);
  // 0.8.365 (brDdpwux): Stats is part of Vitals — one panel, Vitals at the top.
  assert.match(drawer, /export type SeatPanel = 'powers' \| 'vitals' \| 'skills' \| 'gear';/);
  const drawerTemplate = drawer.slice(drawer.indexOf('<template>'), drawer.indexOf('<style'));
  assert.doesNotMatch(drawerTemplate, /<a\s[^>]*href/, 'no link in the drawer (6QNxTJV0)');
  assert.match(drawerTemplate, /<slot name="powers" \/>/);
  assert.match(drawerTemplate, /<slot v-if="hasVitals" name="vitals" \/>/);
  // One panel, and pressing the open one closes it.
  assert.match(drawer, /emit\('update:panel', tab\.value === id \? null : id as SeatPanel\);/);
  assert.match(tabs, /vertical\?: boolean;/);
  assert.match(tabs, /:data-testid="`\$\{idPrefix\}-\$\{tab\.id\}`"/);
});

test('the page hands the drawer the powers and the vitals, and remembers the open panel', () => {
  assert.match(template, /<div v-if="seatDockOn" ref="powerRailEl" class="vtt-seat-dock">\s*<CharacterDrawer/);
  assert.match(template, /:panel="seatPanelShown"\s+:has-powers="powerRailOn"\s+:has-vitals="seatHasVitals"\s+@update:panel="setSeatPanel"/);
  assert.match(template, /<template v-if="powerRailOn" #powers>\s*<PowerBar/);
  // 0.8.365 (lane F): in a delve the Vitals panel shows the engine's numbers; at a campaign table, the sheet's.
  assert.match(template, /<template v-if="seatHasVitals" #vitals>\s*(?:<!--[^]*?-->\s*)?<div v-if="isProving && provingVitals" class="delve-vitals"[^>]*>\s*<HpTracker/);
  assert.match(template, /<\/div>\s*<HpTracker\s+v-else\s+:current-hp="combatResources\.currentHp\.value"/);
  assert.match(script, /const SEAT_PANEL_KEY = 'h4e-vtt-left-panel';/);
  // The status strip opens Vitals; the pop-up over the map's corner is gone.
  assert.match(template, /@expand="toggleVitals"/);
  assert.doesNotMatch(page, /showHpDrawer|class="hp-drawer"|\.hp-drawer \{/);
  // The new state sits below everything it reads (the TDZ lesson).
  const at = script.indexOf('const SEAT_PANEL_KEY');
  for (const dep of ['const powerRailOn', 'const mobileTab', 'const playerBuild', 'const dmRunsSelected', 'const initiative', 'const isMyTurn', 'const toast', 'async function logDoorEvent']) {
    const i = script.indexOf(dep);
    assert.ok(i > 0 && i < at, `${dep} is declared above the rail state`);
  }
});

test('the right rail is the layout\'s last column; the top bar has no panel tabs', () => {
  const topbar = template.slice(template.indexOf('class="vtt-topbar">'), template.indexOf('<!-- Toolbar (DM gets full, players get minimal) -->'));
  assert.doesNotMatch(topbar, /<PanelTabs/);
  const rail = template.indexOf('class="vtt-panel-rail"');
  assert.ok(rail > template.indexOf('class="vtt-sidebar"'), 'after the panels');
  assert.ok(rail < template.indexOf('<!-- Player HUD'), 'inside the layout row');
  assert.match(page, /\.vtt-page--table \.vtt-panel-rail,/, 'the TV view hides it with the rest of the chrome');
});

test('a phone: one header row, and Decks is a main tab only for a table that uses decks', () => {
  assert.match(template, /<div class="vtt-head" :class="\{ 'vtt-head--dm': dmTable \}">\s*<!-- Top bar -->/);
  assert.match(page, /\.vtt-head--dm \{ flex-direction: column; align-items: stretch; \}/, 'a DM keeps two rows on a phone');
  assert.match(page, /\.vtt-head \{ display: contents; \}/);
  assert.match(page, /@media \(max-width: 767px\) \{ \.vtt-topbar \.topbar-btn--msgdm \{ display: none; \} \}/);
  assert.match(template, /:show-label="!isPhoneViewport"/);
  const defs = script.slice(script.indexOf('const mobileTabDefs'), script.indexOf('const tableMenuEntries'));
  // 0.8.365 (hHWfoIdr): Turns, Vitals, Chat, Log; no Powers tab; Dice and Decks under More.
  assert.match(defs, /return \[turns, \.\.\.vitals, chat, log, dice, cards, \.\.\.seat,/);
  assert.match(defs, /: \[turns, party, dice, chat, cards, enc, tokens,/);
  assert.match(template, /@update:active-tab="onMobileTabL"/);
});

test('the Your turn row: one row, End my turn, Delay and Ready say something, Second Wind saves', () => {
  assert.match(hud, /class="hud-row" role="group" aria-label="Your turn" data-testid="hud-turn-row"/);
  assert.match(hud, /data-testid="hud-end-turn"/);
  assert.match(template, /:can-end-turn="hudCanEndTurn"/);
  assert.match(template, /@end-turn="onHudEndTurn"/);
  assert.doesNotMatch(template, /@delay="\(\) => \{\}"|@ready="\(\) => \{\}"/, 'Delay and Ready did nothing');
  assert.match(template, /@second-wind="onSeatSecondWind"/);
  // 0.8.363 (lane V1): the seat's own rows (`seatOwnsRow`, shared with Delay and Ready).
  assert.match(script, /initiative\.endMyTurn\(seatOwnsRow\)/);
  // The row's Second Wind is the table's one second wind: saved, logged, and the features that ride it act.
  assert.match(script, /function onSeatSecondWind\(\): void \{ void onSecondWind\(\); \}/);
  // 0.8.365 (PFqE0mdJ): asked first (confirmSecondWind), then spent.
  assert.match(script, /async function onSecondWind\(say = true\): Promise<void> \{\s*if \(!\(await confirmSecondWind\(\)\)\) return;\s*if \(!combatResources\.secondWind\(\)\) return;\s*persistLiveState\(\);/);
});

test('a picked power is put down: a second click, Escape, a click on empty map; no card on hover', () => {
  assert.match(bar, /function deselect\(\): boolean \{/);
  assert.match(bar, /defineExpose\(\{ deselect \}\);/);
  assert.doesNotMatch(bar, /power-hover|onCardEnter|hoverPower/);
  assert.doesNotMatch(bar, /watch\(\[isSide, allPowers\]/, 'nothing picks a power by itself');
  assert.match(script, /if \(e\.key !== 'Escape' \|\| e\.defaultPrevented\) return;/);
  assert.match(script, /onMounted\(\(\) => window\.addEventListener\('keydown', onSeatEscape\)\);/);
  assert.ok(script.indexOf("window.addEventListener('keydown', onSeatEscape)") > script.indexOf("window.addEventListener('keydown', onVttKeydown)"),
    'Escape reaches the targeting and the picks first');
  assert.match(template, /class="vtt-canvas-wrap" @pointerdown="onMapPointerDown" @pointerup="onMapPointerUp"/);
  assert.equal((template.match(/ref="powerBarRef"/g) ?? []).length, 2, 'both power bars (only one is ever mounted)');
});

test('the full sheet is in the Table menu (the rail\'s link is gone, a phone hides the strip\'s)', () => {
  assert.match(script, /id: 'sheet', label: 'Your character sheet'/);
  assert.match(script, /case 'sheet': if \(selectedCharId\.value\) windowOpenSheet\(selectedCharId\.value\); break;/);
});

test('the table can be found: the campaign page, the campaign list and the profile (D-3)', () => {
  const dash = read('pages/CampaignDashboardPage.vue');
  assert.match(dash, /<router-link\s+:to="`\/campaign\/\$\{campaignId\}\/vtt`"\s+class="action-btn action-btn--primary action-btn--table"\s+data-testid="open-the-table"/);
  assert.doesNotMatch(dash, /Start VTT Session<|'Open VTT'|'Join Session'/);
  assert.match(dash, /if \(isCurrentDm\.value && vttSession\.isIdle\.value\) void vttSession\.startPreparing\(\);/);
  assert.match(read('components/campaign/CampaignCard.vue'), /:to="`\/campaign\/\$\{campaign\.id\}\/vtt`"[\s\S]*?@click\.stop\s*><UiGlyph name="map" \/> Open the table/);
  assert.match(read('pages/ProfilePage.vue'), /:to="`\/campaign\/\$\{c\.id\}\/vtt`" class="campaign-table"/);
  assert.match(read('components/campaign/EncounterLibraryCard.vue'), />Open the table →</);
});
