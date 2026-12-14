/**
 * cJ1ROyht1CSkeFJl4pOY + 8G95fyWI83Fpfxx2OvNQ: the attack and damage
 * toasts "move fast and are hard to parse".
 *
 * Five concrete asks, and what each one is checked against here:
 *
 *   1. HIT / MISS large and colour-coded — green for the party's hits, red when the
 *      party is the one hit, muted for a miss. The banner grew a `pab-hitword` chip and
 *      a `verdictTone` that reads the beat's `byParty`.
 *   2. The roll's whole arithmetic — "d20 10 +7 = 17 vs AC 18". Only the gold d20 and
 *      the total were shown; the modifier was nowhere.
 *   3. A multi-attack card shows hit or miss PER ROLL, not one summary over all of them.
 *      That is the `rolls` array, one row per `AttackResolved` (the projection half of
 *      this is in fix-0.8.308-oa-log-lines.test.ts).
 *   4. Several damage rolls read as "7 + 9 = 16", and a result carrying damage holds
 *      longer on screen.
 *   5. The d20 takes the row's tone too.
 *
 * The banner is a template, so this reads the template — the arithmetic underneath it is
 * `payRow` / `relineRoll`, unit-tested directly.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newFeedResult, payRow, relineRoll, type FeedRoll } from '../../packages/client/src/components/proving/engineUi.ts';

const banner = readFileSync(
  new URL('../../packages/client/src/components/proving/ProvingActionBanner.vue', import.meta.url), 'utf8');
const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');

const rollBlock = banner.match(/<div\s+v-for="\(roll, i\)[\s\S]*?<\/div>/)?.[0] ?? '';

function roll(over: Partial<FeedRoll> = {}): FeedRoll {
  return {
    target: 'Goblin Cutter', targetId: 'm-1', natural: 10, total: 17, vs: 'AC',
    defenceValue: 18, outcome: 'hit', damage: null, damageParts: [], damageType: null, fate: '',
    data: { terms: [], total: 17 } as unknown as FeedRoll['data'],
    ...over,
  };
}

// ── 1 + 5: the verdict and the die are toned by whose swing it was ───────────

test('the banner prints a verdict word per roll, toned', () => {
  assert.ok(rollBlock, 'the result-roll block exists');
  assert.match(rollBlock, /class="pab-hitword" :class="verdictTone\(roll\.outcome\)"/,
    'the verdict chip takes the row tone');
  assert.match(rollBlock, /verdictWord\(roll\.outcome\)/, 'HIT / CRIT / MISS is spelled out');
  assert.match(rollBlock, /class="pab-die" :class="verdictTone\(roll\.outcome\)"/,
    'ask 5 — the d20 is coloured by hit or miss, not always gold');
});

test('the tone rule is green for our hits, red for theirs, muted for a miss', () => {
  const fn = banner.match(/function verdictTone[\s\S]*?\n}/)![0];
  assert.match(fn, /outcome === 'miss'[\s\S]*pab-v--miss/, 'a miss is muted whoever swung');
  assert.match(fn, /mine \? 'pab-v--good' : 'pab-v--bad'/, 'green for ours, red for theirs');
  assert.match(fn, /mine == null/, 'a beat with no side stated stays neutral rather than guessing');
  const css = banner.match(/<style scoped>[\s\S]*<\/style>/)![0];
  assert.match(css, /\.pab-v--good \{ color: #8cd278/, 'good is green');
  assert.match(css, /\.pab-v--bad \{ color: #e8917c/, 'bad is red');
  // 0.8.357: sizes are steps of the type scale now (the chip was 1.05rem, the row 0.82rem) — 16px over 13px.
  assert.match(css, /\.pab-hitword \{[\s\S]*?font-size: var\(--text-lg\)/, 'and it is bigger than the row around it');
  assert.match(css, /\.pab-roll \{[^}]*font-size: var\(--text-sm\)/, 'the row around it is the smaller step');
});

test('the beat itself is toned by side, not by hit alone', () => {
  const tone = vtt.match(/const tone: Extract<BannerBeat[\s\S]*?;\n/)![0];
  assert.match(tone, /!r\.hit \? 'miss'/, 'a miss stays muted');
  assert.match(tone, /r\.byParty \? \(r\.crit \? 'crit' : 'good'\) : 'bad'/,
    "our hit reads as good news, theirs as bad — one tone used to mean both");
});

// ── 2: the arithmetic ────────────────────────────────────────────────────────

test('the row shows the modifier as well as the die and the total', () => {
  assert.match(rollBlock, /signed\(roll\.total - roll\.natural\)/, 'the missing "+7"');
  assert.match(rollBlock, /d20 \{\{ roll\.natural \}\}/);
  assert.match(rollBlock, /= \{\{ roll\.total \}\}/);
  assert.match(rollBlock, /vs \{\{ roll\.vs \}\}/);
  assert.match(rollBlock, /roll\.defenceValue != null/,
    'and a defence the seat may not read prints nothing rather than 0 (x0AMu1rdl0YRm3GoLaqX)');
  const signedFn = banner.match(/function signed[\s\S]*?\n}/)![0];
  assert.match(signedFn, /n >= 0 \? '\+'/, 'a bonus reads +7 and a penalty −2');
});

// ── 4: several damage rolls read as an addition ──────────────────────────────

test('a row keeps the payments that made its total, and prints them as a sum', () => {
  const r = newFeedResult('Ranger — Twin Strike');
  const row = roll();
  r.rolls.push(row);
  r.lines.push('Goblin Cutter: HIT');
  payRow(row, 7, null, '');
  payRow(row, 9, null, ' ✝');
  relineRoll(r, row);
  assert.equal(row.damage, 16);
  assert.deepEqual(row.damageParts, [7, 9]);
  assert.equal(r.lines[0], 'Goblin Cutter: HIT — 7 + 9 = 16 dmg ✝');
  assert.match(rollBlock, /roll\.damageParts\.length > 1/, 'and the banner prints the sum too');
  // 0.8.323 (kwyWAabTjX4exMs1g7E9): the banner prints the parts through the same formatter the feed
  // line uses, so a rider paid on its own is named in both places.
  assert.match(rollBlock, /damagePartsText\(roll\.damageParts, roll\.damageLabels/);
});

test('a payment the engine labelled names itself in the sum; the power\'s own name stays implicit', () => {
  const r = newFeedResult('Ranger — Twin Strike');
  const row = roll();
  r.rolls.push(row);
  r.lines.push('Goblin Cutter: HIT');
  payRow(row, 7, null, '', 'Twin Strike');
  payRow(row, 3, null, '', "Hunter's Quarry");
  payRow(row, 3, null, ' (bloodied)', "Hunter's Quarry");
  relineRoll(r, row);
  assert.equal(row.damage, 13);
  assert.deepEqual(row.damageLabels, ['Twin Strike', "Hunter's Quarry", "Hunter's Quarry"]);
  assert.equal(r.lines[0], "Goblin Cutter: HIT — 7 + 3 Hunter's Quarry + 3 Hunter's Quarry = 13 dmg (bloodied)",
    'the reporter could not tell what the threes were');
});

test('one payment is just the number', () => {
  const r = newFeedResult('Fighter — Cleave');
  const row = roll();
  r.rolls.push(row);
  r.lines.push('Goblin Cutter: HIT');
  payRow(row, 11, 'fire', '');
  relineRoll(r, row);
  assert.equal(r.lines[0], 'Goblin Cutter: HIT — 11 fire dmg', 'no "11 = 11"');
});

test('a miss carries no damage clause at all', () => {
  const r = newFeedResult('Ranger — Twin Strike');
  const row = roll({ outcome: 'miss', natural: 3, total: 10 });
  r.rolls.push(row);
  r.lines.push('Goblin Cutter: MISS');
  relineRoll(r, row);
  assert.equal(r.lines[0], 'Goblin Cutter: MISS');
});

test('a result carrying damage stays on screen longer than a bare one', () => {
  const hold = vtt.match(/const hold = r\.rolls\.some[^\n]*/)![0];
  assert.match(hold, /4200/, 'ask 4 — "the damage toast is very fast"');
  assert.match(hold, /2800/, 'a result with nothing to read keeps the old pace');
});

// ── the phone ────────────────────────────────────────────────────────────────

test('a result with rolls gets the height it needs on a phone', () => {
  const css = banner.match(/@media \(max-width: 767px\)[\s\S]*$/)![0];
  assert.match(css, /\.pab--rolls \{ max-height/,
    'two swings with their damage do not hide behind the 112px band');
  assert.match(css, /\.pab-roll--result \{ font-size/, 'and the row is sized for a narrow screen');
  const root = banner.match(/<div v-if="beat" class="pab".*/)![0];
  assert.match(root, /'pab--rolls': \(resultBeat\?\.rolls\?\.length \?\? 0\) > 0/);
});
