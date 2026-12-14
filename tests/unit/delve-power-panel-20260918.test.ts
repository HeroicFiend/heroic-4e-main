/**
 * Three delve reports from the tracker, pinned here.
 *
 *  - De4GBW2I8OoXDqqe2PVm: Inspiring Word "could not be used". Close burst 5, "You or one ally in
 *    the burst" — the burst locks its template the moment the card is pressed and the bar offers a chip per
 *    creature inside it. The reporter switched every chip off but the paladin's and pressed Confirm, and
 *    nothing happened: the confirm read the MAP's token selection rather than the chips, found nothing
 *    there, then looked for a lone ENEMY in the burst to fall back on, found several, and returned. The
 *    run's record bears that out — 571 events, three rejections (two doors and a move), and no
 *    UsePower for ID_FMP_POWER_1590 at all. The picking is sliced out of VttPage.vue and run here.
 *
 *  - KJyp48kzhJss2sSwdXRO: the short-rest prompt's third button was cut off the end of the
 *    banner. The banner stacks its options under the title once the row is too long to sit beside it, and
 *    that test counted neither Hold nor a decision's own sentence-long labels.
 *
 *  - 47U38IGSYpRuvmkmXK2J: the Powers surface can be docked down the left instead of along
 *    the bottom. The rule this file guards is the one that matters for other people's tables: bottom is the
 *    default, the choice survives a browser with no storage, and a phone is always the bottom strip.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

/** Line endings are the editor's business, not the assertions'. */
const read = (rel: string): string =>
  readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const vttSrc = read('../../packages/client/src/pages/VttPage.vue');
const vttScript = vttSrc.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];
const bannerSrc = read('../../packages/client/src/components/proving/ProvingActionBanner.vue');
const powerBarSrc = read('../../packages/client/src/components/vtt/PowerBar.vue');

/** The source from `from` through the statement whose braces it opens, balanced. */
function block(source: string, from: string, opensAt: string): string {
  const start = source.indexOf(from);
  assert.ok(start > 0, `anchor ${from} not found`);
  const open = source.indexOf(opensAt, start);
  assert.ok(open > 0, `opener ${opensAt} not found`);
  let depth = 0;
  for (let i = source.indexOf('{', open); i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`unbalanced block from ${from}`);
}

const js = (ts: string): string => transformSync(ts, { loader: 'ts' }).code;

// ── De4GBW2I8OoXDqqe2PVm — which creatures a confirmed template resolves against ──

/** The live picking out of `provingConfirmTemplate`, with the page's collaborators handed in. */
function pickTargets(input: {
  vp: unknown; combatants: unknown[]; meId: string; meSide: string;
  cells: Array<{ x: number; y: number }>; chips: string[]; mapSelection: string[];
}): { targetIds: string[] | undefined; refused: string | null } {
  const body = js(block(vttScript, 'const counted = !!vp.targets', 'if (counted && v && meView)'));
  const refusals: string[] = [];
  const toast = { info: (m: string) => { refusals.push(m); } };
  const run = new Function('vp', 'v', 'meView', 'me', 'cells', 's', 'effectsTokens', 'toast', 'power',
    `let targetIds; ${body} return targetIds;`);
  const me = { id: input.meId };
  const meView = { id: input.meId, side: input.meSide };
  const targetIds = run(
    input.vp, { combatants: input.combatants }, meView, me, input.cells,
    { selectedIds: input.chips }, { value: input.mapSelection.map(id => ({ id })) },
    toast, { name: 'Inspiring Word' },
  ) as string[] | undefined;
  return { targetIds, refused: refusals[0] ?? null };
}

/** The Warlord at (5,5) with the party around him; three kobolds share the burst. */
const burst = { cells: [] as Array<{ x: number; y: number }>, ids: {} as Record<string, string> };
for (let y = 0; y <= 10; y += 1) for (let x = 0; x <= 10; x += 1) burst.cells.push({ x, y });
const at = (id: string, side: string, x: number, y: number, wound = 'healthy') =>
  ({ id, side, wound, pos: { x, y }, sizeCells: 1 });
const party = [
  at('warlord', 'party', 5, 5), at('paladin', 'party', 6, 5),
  at('barbarian', 'party', 4, 5), at('wizard', 'party', 5, 4),
];
const kobolds = [at('k1', 'enemy', 7, 7), at('k2', 'enemy', 8, 7), at('k3', 'enemy', 7, 8)];
/** Inspiring Word as the engine compiles it: minor, encounter x2, heal, no attack. */
const inspiringWord = {
  id: 'ID_FMP_POWER_1590', kind: 'feature',
  area: { kind: 'closeBurst', size: 5 },
  targets: { count: 'one', filter: 'allyOrSelf', text: 'You or one ally in burst' },
};

test('the chips are the pick: one ally left on resolves against that ally', () => {
  const { targetIds, refused } = pickTargets({
    vp: inspiringWord, combatants: [...party, ...kobolds], meId: 'warlord', meSide: 'party',
    cells: burst.cells, chips: ['paladin'], mapSelection: [],
  });
  assert.equal(refused, null, 'the confirm must not bail — this is the whole report');
  assert.deepEqual(targetIds, ['paladin']);
});

test('"You or one ally" admits the warlord himself', () => {
  const { targetIds, refused } = pickTargets({
    vp: inspiringWord, combatants: [...party, ...kobolds], meId: 'warlord', meSide: 'party',
    cells: burst.cells, chips: ['warlord'], mapSelection: [],
  });
  assert.equal(refused, null);
  assert.deepEqual(targetIds, ['warlord']);
});

test('with no chips left on, the map selection still answers', () => {
  const { targetIds } = pickTargets({
    vp: inspiringWord, combatants: [...party, ...kobolds], meId: 'warlord', meSide: 'party',
    cells: burst.cells, chips: [], mapSelection: ['barbarian'],
  });
  assert.deepEqual(targetIds, ['barbarian']);
});

test('the last resort reads the card\'s own side: a lone ally, never a lone enemy', () => {
  const alone = [at('warlord', 'party', 5, 5), at('paladin', 'party', 6, 5), ...kobolds];
  const { targetIds } = pickTargets({
    vp: { ...inspiringWord, targets: { count: 'one', filter: 'ally', text: 'One ally in burst' } },
    combatants: alone, meId: 'warlord', meSide: 'party',
    cells: burst.cells, chips: [], mapSelection: [],
  });
  assert.deepEqual(targetIds, ['paladin'], 'the one ally in the burst, not one of the three kobolds');
});

test('an enemy-side template is unchanged: the lone enemy inside is still the fallback', () => {
  const oath = { id: 'oath', kind: 'attack', area: { kind: 'closeBurst', size: 10 },
    targets: { count: 'one', filter: 'enemy', text: 'One enemy in the burst' } };
  const { targetIds } = pickTargets({
    vp: oath, combatants: [...party, at('k1', 'enemy', 7, 7)], meId: 'warlord', meSide: 'party',
    cells: burst.cells, chips: [], mapSelection: [],
  });
  assert.deepEqual(targetIds, ['k1']);
});

test('a one-target card with every chip still on says which way to go, and sends nothing', () => {
  const { targetIds, refused } = pickTargets({
    vp: inspiringWord, combatants: [...party, ...kobolds], meId: 'warlord', meSide: 'party',
    cells: burst.cells, chips: ['warlord', 'paladin', 'barbarian', 'wizard'], mapSelection: [],
  });
  assert.equal(targetIds, undefined);
  assert.match(refused ?? '', /takes 1 target/);
});

test('"each creature" lines never reach the picking at all — the template is the target', () => {
  const body = block(vttScript, 'const counted = !!vp.targets', 'if (counted && v && meView)');
  assert.match(body, /vp\.targets\.count !== 'each'/);
});

test('the targeting bar stays up until the command is actually sent', () => {
  // The bar used to be cancelled before the confirm was resolved, so a confirm the delve could not
  // resolve left no template, no chips and no command: "nothing happens".
  const confirm = block(vttScript, 'async function confirmAoeAttack', 'if (isProving.value)');
  assert.doesNotMatch(confirm, /aoeTargeting\.cancel\(\)/,
    'confirmAoeAttack must hand the placed template on with the bar still up');
  const send = block(vttScript, 'async function provingConfirmTemplate', '{');
  assert.match(send, /aoeTargeting\.cancel\(\);\n\s*const res = await provingSend\(/,
    'provingConfirmTemplate cancels at the send, not before its checks');
});

test('the chip row offers the caster exactly when the card\'s target line admits them', () => {
  const targeting = read('../../packages/client/src/composables/useVttTargeting.ts');
  // The printed line still answers on its own — it carries the "ifInArea" nuance the compiled filter
  // flattens. 0.8.308 (m7DIroNMb1ex0zydnwWd) only ADDS the engine's compiled filter in front of it, for the
  // bar cards that carry no printed line at all; see engine-bar-target-line-20260919.test.ts.
  assert.match(targeting, /spec\.self === 'always' \|\| \(spec\.self === 'ifInArea' && areaForm\)/);
  assert.match(targeting, /engineFilter === 'allyOrSelf' \|\| engineFilter === 'self'/);
  // 0.8.317 (round 2): the row reads `eligibleIds`, which carries the same self rule (and, in a delve, the side).
  assert.match(targeting, /s\.eligibleIds = s\.affectedIds\.filter\(id => id === atkId \? s\.selfEligible :/);
  assert.match(vttSrc, /v-for="id in aoeTargeting\.state\.value\.eligibleIds"/);
});

// ── KJyp48kzhJss2sSwdXRO — every choice on the prompt is visible ──

/** The banner's own stacking rule, run against a beat. */
function stacks(beat: unknown): boolean {
  // `block` stops at the arrow body's closing brace; the computed call needs its own `);` back.
  const body = js(`${block(bannerSrc, 'const stacked = computed(', 'computed(')});`);
  const run = new Function('beat', `const props = { beat }; const computed = (f) => f(); ${body} return stacked;`);
  return run(beat) as boolean;
}

const restBeat = {
  kind: 'decision', id: 'dc-a', canHold: true, held: false,
  options: [{ key: '0', label: 'Spend nothing (45/45 hp)' }, { key: 'host', label: 'Let the delve decide' }],
};

test('the short rest stacks its options: two choices plus Hold is three buttons, not two', () => {
  assert.equal(stacks(restBeat), true);
});

test('a decision whose labels are sentences stacks even without Hold', () => {
  assert.equal(stacks({ ...restBeat, canHold: false, held: false }), true);
});

test('a short two-option decision still sits beside the title', () => {
  assert.equal(stacks({
    kind: 'decision', id: 'dc-b', canHold: false, held: false,
    options: [{ key: 'take', label: 'Longsword' }, { key: 'pass', label: 'Decline' }],
  }), false);
});

test('a declare or result beat never stacks', () => {
  assert.equal(stacks({ kind: 'declare', id: 'd', title: 'x', sub: null, intent: null, holdMs: 1 }), false);
});

test('the banner wraps rather than clipping: the action row may shrink', () => {
  assert.match(bannerSrc, /\.pab \{[\s\S]*?flex-wrap: wrap;[\s\S]*?\}/);
  assert.match(bannerSrc, /\.pab-actions \{[^}]*flex-shrink: 1[^}]*\}/);
  assert.doesNotMatch(bannerSrc, /\.pab-actions \{[^}]*flex-shrink: 0/);
  // …and the row must not shrink to nothing, or every button lands off the right edge on a phone.
  assert.doesNotMatch(bannerSrc, /\.pab-actions \{[^}]*min-width: 0/);
});

test('a stacked banner never wraps into a second column', () => {
  // A COLUMN flex container that wraps spills sideways once its height is bounded — which the phone band
  // is (`max-height`). That put every short-rest button off the right edge at 390px.
  assert.match(bannerSrc, /\.pab--stacked \{[^}]*flex-direction: column;[^}]*flex-wrap: nowrap;/);
  assert.match(bannerSrc, /\.pab--stacked \{ max-height: min\(52vh, 420px\); \}/,
    'a stacked window on a phone gets the height its choices need');
});

// ── 47U38IGSYpRuvmkmXK2J — where the Powers surface sits ──
// 0.8.363 (JJfdA6mY / sUgDlbBY): the Bottom/Side switch is gone. Wider than a phone the powers are the Powers
// panel of the player's left-edge rail (CharacterDrawer), opened and closed like Vitals, Skills, Gear and Stats; a
// phone keeps the strip along the bottom. These pins moved with it on purpose.

test('the Powers column is the left rail\'s Powers panel wider than a phone, with no switch, and the open panel survives a browser that refuses storage', () => {
  assert.match(vttScript, /const powerRailOn = computed\(\(\) => powerBarVisible\.value && !isPhoneViewport\.value\);/);
  assert.doesNotMatch(vttScript, /POWER_PLACEMENT_KEY|powerPlacement/, 'the placement switch and its key are gone');
  const read = block(vttScript, 'const seatPanel = ref<SeatPanel | null>', '(()');
  assert.match(read, /try \{[\s\S]*?localStorage\.getItem\(SEAT_PANEL_KEY\)[\s\S]*?\} catch \{ return 'powers'; \}/);
  assert.match(vttScript, /watch\(seatPanel, \(v\) => \{ try \{ localStorage\.setItem\(SEAT_PANEL_KEY, v \?\? 'none'\); \} catch/);
});

test('a phone is always the bottom strip, and nothing offers the old switch', () => {
  assert.doesNotMatch(vttSrc, /show-placement-toggle|@update:placement/);
  const bar = read('../../packages/client/src/components/vtt/PowerBar.vue');
  assert.doesNotMatch(bar, /showPlacementToggle|dock-place|'update:placement'/);
});

test('the rail is docked beside the map, not floated over it', () => {
  // A flex sibling of the canvas wrapper, so the map, the hero card and the banners all lose the width.
  assert.match(vttSrc, /<div v-if="seatDockOn" ref="powerRailEl" class="vtt-seat-dock">/);
  assert.ok(vttSrc.indexOf('class="vtt-seat-dock"') < vttSrc.indexOf('class="vtt-canvas-wrap"'),
    'the dock comes before the canvas in the layout row');
  assert.match(vttSrc, /<template v-if="powerRailOn" #powers>\s*<PowerBar[\s\S]*?placement="side"/, 'the side bar is the drawer\'s Powers panel');
  // …and the three viewport-centred bars recentre on what is left.
  // 0.8.366 (KXZtkC84): centred on the measured map when it is measured (the rail's half-width is the fallback).
  assert.match(vttSrc, /\.vtt-page--rail \.aoe-bar,\r?\n\.vtt-page--rail \.sel-bar,\r?\n\.vtt-page--rail \.econ-bar,\r?\n\.vtt-page--rail \.cbar \{ left: var\(--vtt-map-cx, calc\(50% \+ var\(--power-rail, 0px\) \/ 2\)\); \}/);
});

test('only one Powers surface is ever mounted', () => {
  assert.match(vttSrc, /v-if="powerRailOn"/);
  assert.match(vttSrc, /v-if="powerBarVisible && !powerRailOn"/);
});

test('the side column lists the powers until one is picked, prints its card in place, and the bottom bar is as it was', () => {
  // OWXRl7of: the column no longer picks the first power by itself — a power put down stays down.
  assert.doesNotMatch(powerBarSrc, /watch\(\[isSide, allPowers\]/);
  assert.match(powerBarSrc, /class="power-pick-hint">Pick a power or a feature for its card and its roll\./);
  // No card on hover anywhere (it moved the layout); a short tooltip names the power.
  assert.doesNotMatch(powerBarSrc, /power-hover/);
  assert.match(powerBarSrc, /:title="chipTitle\(p\)"/);
  assert.match(powerBarSrc, /\.power-bar--side \.power-detail \{[\s\S]*?position: static;/);
  // Every side rule is scoped to the modifier, so the bottom bar's own CSS is untouched.
  const styles = powerBarSrc.slice(powerBarSrc.indexOf('<style scoped>'));
  for (const rule of styles.match(/^\.power-bar--side[^{]*\{/gm) ?? []) {
    assert.match(rule, /^\.power-bar--side/);
  }
});
