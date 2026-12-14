/**
 * The delve's result flash carries the roll's named terms.
 *
 * `AttackResolved` has always carried `terms` — the engine's own account of
 * how the total was reached — and the inline feed threw them away, so a player
 * read "MISS" with no way to learn which −2 decided it. The feed now keeps one
 * roll record per target and the banner opens it as a breakdown.
 *
 * This drives the real `case 'AttackResolved':` arm out of `VttPage.vue` and
 * checks the banner template renders what it produces.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { attackRollBreakdown } from '../../packages/client/src/utils/statBreakdowns.ts';
import { newFeedResult, payRow, relineRoll, rowForDamage, type FeedResult } from '../../packages/client/src/components/proving/engineUi.ts';

const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const script = vtt.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

/** The text of one `case '<kind>':` arm, up to the next case label. */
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

const NAMES: Record<string, string> = { 'pc-1': 'Ssarik', 'm-1': 'Bandit Archer 1', 'm-2': 'Fire Beetle' };
const SIDES: Record<string, string> = { 'pc-1': 'party', 'm-1': 'enemy', 'm-2': 'enemy' };

/** The feed's gathering helpers — the real ones, from engineUi.ts. */
export function feedHelpers(results: Map<string, FeedResult>) {
  const groupFor = (key: string, title: string): FeedResult => {
    const found = results.get(key);
    if (found) return found;
    const fresh = newFeedResult(title);
    results.set(key, fresh);
    return fresh;
  };
  const sideOf = (id: string | null | undefined): string | null => SIDES[id as string] ?? null;
  return { groupFor, sideOf, payRow, relineRoll, rowForDamage };
}

/** Run the real arm over one AttackResolved body. */
function resolve(bodies: Array<Record<string, unknown>>) {
  const arm = caseArm(script, 'AttackResolved', 'const provingSeenAttacks');
  const run = new Function('b', 'results', 'provingSeenAttacks', 'nameOf', 'DEFENCE_WORD', 'attackRollBreakdown',
    'groupFor', 'payRow', 'relineRoll', 'rowForDamage', 'sideOf',
    // The arm ends in `break;`, which is only legal inside a switch.
    `switch (1) { case 1: {${arm}} }`);
  const results = new Map<string, FeedResult>();
  const h = feedHelpers(results);
  const seen = new Map([['atk-1', { attacker: 'pc-1', power: 'Dragon Breath (Blast 5)', targets: ['m-1', 'm-2'] }]]);
  const nameOf = (id: string) => NAMES[id] ?? id;
  for (const b of bodies) run(b, results, seen, nameOf, DEFENCE_WORD, attackRollBreakdown, h.groupFor, h.payRow, h.relineRoll, h.rowForDamage, h.sideOf);
  return results;
}

const hitBody = {
  type: 'AttackResolved', attackId: 'atk-1', attackerId: 'pc-1', targetId: 'm-1',
  natural: 14, total: 23, vsDefense: 'ac', defenseValue: 16, outcome: 'hit',
  terms: [
    { label: 'Strength', value: 4, type: 'ability' },
    { label: '½ level', value: 1, type: 'halfLevel' },
    { label: 'proficiency (longsword)', value: 3, type: 'proficiency' },
    { label: 'cover', value: -2, type: 'cover' },
  ],
};

test('an AttackResolved keeps its roll, its terms and the defence it was measured against', () => {
  const r = resolve([hitBody]).get('atk-1');
  assert.ok(r, 'the attack produced a result entry');
  assert.equal(r.lines[0], 'Bandit Archer 1: HIT');
  assert.equal(r.hit, true);
  assert.equal(r.rolls.length, 1, 'one roll record per resolution');

  const roll = r.rolls[0];
  assert.equal(roll.target, 'Bandit Archer 1');
  assert.equal(roll.natural, 14);
  assert.equal(roll.total, 23);
  assert.equal(roll.vs, 'AC', 'the defence key is rendered as the word a player reads');
  assert.equal(roll.defenceValue, 16);

  // Every engine term survives into the breakdown, by name and by value —
  // including the cover penalty that decided the number.
  const labels = roll.data.terms.map((t: { label: string }) => t.label);
  for (const t of hitBody.terms) assert.ok(labels.includes(t.label), `the breakdown kept "${t.label}"`);
  const cover = roll.data.terms.find((t: { label: string }) => t.label === 'cover');
  assert.equal(cover.value, -2, 'a penalty stays a penalty');
  assert.match(String(roll.data.caption ?? ''), /natural 14/, 'the natural is stated rather than faked as a term');
});

test('a defence the seat may not see leaves the breakdown honest rather than inventing one', () => {
  // The engine withholds `defenseValue` for an enemy whose numbers this seat
  // is not allowed to read.
  const r = resolve([{ ...hitBody, defenseValue: undefined }]).get('atk-1');
  assert.equal(r.rolls[0].defenceValue, null, 'no defence value is carried as null, not 0');
  assert.equal(r.rolls[0].total, 23, 'the roll itself is unaffected');
});

test('a multi-target attack keeps one roll per target', () => {
  const r = resolve([
    hitBody,
    { ...hitBody, targetId: 'm-2', natural: 3, total: 12, defenseValue: 15, outcome: 'miss' },
  ]).get('atk-1');
  assert.equal(r.rolls.length, 2);
  assert.deepEqual(r.rolls.map((x: { target: string; total: number }) => [x.target, x.total]),
    [['Bandit Archer 1', 23], ['Fire Beetle', 12]]);
  assert.equal(r.hit, true, 'one hit among misses still reads as a hit');
  assert.deepEqual(r.lines, ['Bandit Archer 1: HIT', 'Fire Beetle: MISS']);
});

test('an attack that reports no modifiers still shows the die it rolled', () => {
  // `attackRollBreakdown` puts the d20 back BEFORE it decides whether there is
  // anything to show, so a producer with no modifiers at all but a real natural
  // and total still has a die worth showing. The feed keeps the roll and its
  // breakdown is exactly that one row.
  const r = resolve([{ ...hitBody, terms: [] }]).get('atk-1');
  assert.equal(r.rolls.length, 1, 'the roll is still recorded');
  const data = r.rolls[0].data;
  assert.equal(data.terms.length, 1, 'exactly one row — the die, and no invented modifiers');
  assert.equal(data.terms[0].label, 'd20');
  assert.equal(data.terms[0].type, 'dice');
  assert.equal(data.terms[0].dice, 'd20');
  assert.equal(data.terms[0].note, 'rolled 14', 'the natural is on the die row');
  // The die is a roll, not a modifier: its VALUE stays zero so the rows cannot
  // pretend to sum to the engine's total, and the natural is said in the caption.
  assert.equal(data.terms[0].value, 0);
  assert.equal(data.total, 23);
  assert.match(String(data.caption ?? ''), /natural 14/);
});

test('an effect with no roll at all still has no breakdown to show', () => {
  // The negative case the empty-terms check used to cover: nothing rolled, so
  // there is no die to put back and nothing to decompose. The component renders
  // its honest blank rather than a lone empty row.
  const noRoll = attackRollBreakdown([], {});
  assert.equal(noRoll.terms.length, 0, 'no natural, no terms — no breakdown');
  assert.equal(attackRollBreakdown(null, {}).terms.length, 0, 'and the same for absent terms');
});

test('the banner renders the result rolls, with the total as the breakdown handle', () => {
  const banner = readFileSync(
    new URL('../../packages/client/src/components/proving/ProvingActionBanner.vue', import.meta.url), 'utf8');
  assert.match(banner, /import StatBreakdown from '\.\.\/common\/StatBreakdown\.vue'/);
  const block = banner.match(/<div\s+v-for="\(roll, i\)[\s\S]*?<\/div>/)?.[0] ?? '';
  assert.ok(block, 'the result-roll block exists');
  assert.match(block, /v-for="\(roll, i\) in \(resultBeat\?\.rolls \?\? \[\]\)"/, 'one row per roll');
  assert.match(block, /<StatBreakdown[\s\S]*:data="roll\.data"/, 'the row opens the roll\'s own breakdown');
  assert.match(block, /<StatBreakdown[\s\S]*roll\.total[\s\S]*<\/StatBreakdown>/,
    'the total is inside the breakdown trigger — that is what the reader taps');
  assert.match(block, /roll\.natural/, 'the natural die is shown beside it');
});
