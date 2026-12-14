/**
 * lane/delve-log-0919b — what a browser showed, and the residuals listed under
 * "Bug wave 2026-09-19" in plans/proving-grounds/ENGINE-SEMANTICS.md.
 *
 * The banner the previous lane built had never been LOOKED at. Driven at 1440x900 and
 * 390x844 over real Practice Delves (scripts/qa-tmp/vision-watch.mjs), the tones were
 * right, the per-roll verdicts were right and nothing clipped at phone width — but every
 * roll of every delve printed two words run together:
 *
 *     HIT   d20 16   +9  = 25   vs AC14   8 ✝          (wanted: vs AC 14 — 8 ✝)
 *     HIT   d20 18   +8  = 26   vs AC15   5poison       (wanted: vs AC 15 — 5 poison)
 *
 * Both came from the same thing: inside a `<template>` Vue's whitespace condensing
 * strips the leading space of the first text node, so the " " written before
 * `{{ roll.defenceValue }}` and before `{{ roll.damageType }}` never reached the DOM.
 * The spaces are part of the interpolation now. The dash is the other half — a bare
 * number sitting after the defence reads as part of it.
 *
 * Then the listed residuals, client side:
 *   B4  the Adventurer tier's tagline and the HUD's rest tooltip promised "a rest in
 *       every break between rooms" while the break count ignored the side chamber, so a
 *       delve with one was told it had two breaks when it had three.
 *   B5  `fireGate` said "Tap a target on the map." for a "You or one ally" card, which
 *       is the one card where the target is neither a target nor on the other side.
 *
 * Run: node --import tsx --test tests/unit/delve-log-residuals-20260919b.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fireGate, primedCardRefusal, restBreaksLeft, restChipFor, restsUsableFor, tapHintFor } from '../../packages/client/src/components/proving/engineUi.ts';

const banner = readFileSync(
  new URL('../../packages/client/src/components/proving/ProvingActionBanner.vue', import.meta.url), 'utf8');
const rollBlock = banner.match(/<div\s+v-for="\(roll, i\)[\s\S]*?<\/div>/)?.[0] ?? '';

// ── the two jammed strings, seen in a browser ───────────────────────────────

test('the defence value is spaced from its defence, not glued to it', () => {
  assert.ok(rollBlock, 'the result-roll block exists');
  assert.match(rollBlock, /vs \{\{ roll\.vs \}\}\{\{ roll\.defenceValue != null \? ' ' \+ roll\.defenceValue : '' \}\}/,
    'the space is inside the interpolation — a `<template>` ate the one written before it');
  assert.doesNotMatch(rollBlock, /<template v-if="roll\.defenceValue != null"> \{\{/,
    'and the shape that produced "vs AC15" is gone');
});

test('the damage type is spaced from the number', () => {
  assert.match(rollBlock, /\{\{ roll\.damageType \? ' ' \+ roll\.damageType : '' \}\}/,
    '"5poison" on every poison hit');
  assert.doesNotMatch(rollBlock, /<template v-if="roll\.damageType"> \{\{/);
});

test('the damage is introduced, so it cannot read as part of the defence', () => {
  assert.match(rollBlock, /\{\{ '— ' \}\}/, '"vs AC 15  5" was one number to a reader');
  // The sum the previous lane added is untouched (0.8.323: printed through `damagePartsText`, which names a
  // rider's payment where the engine named it).
  assert.match(rollBlock, /roll\.damageParts\.length > 1/);
  assert.match(rollBlock, /damagePartsText\(roll\.damageParts, roll\.damageLabels/);
});

test('the tone classes still come after .pab-die, which is what makes the die follow the row', () => {
  // Measured in the browser, not assumed: the computed colour of `.pab-die` on a party
  // hit was rgb(140, 210, 120) — `.pab-v--good`, not the #ffd257 gold.
  const css = banner.match(/<style scoped>[\s\S]*<\/style>/)![0];
  assert.ok(css.indexOf('.pab-die {') < css.indexOf('.pab-v--good {'),
    'same specificity, so source order decides');
});

// ── B4: a side chamber's clear is a break ───────────────────────────────────

test('a side chamber still to fall adds a break', () => {
  const none = null;
  assert.equal(restBreaksLeft(0, 3, none), 2, 'no side chamber: unchanged');
  assert.equal(restBreaksLeft(0, 3, { exists: true, cleared: false }), 3,
    'room 1, the side chamber, room 2 — the three an Adventurer has rests for');
  assert.equal(restBreaksLeft(1, 3, { exists: true, cleared: false }), 3,
    'standing in room 1\'s break, with the side chamber and room 2 still to come');
  assert.equal(restBreaksLeft(2, 3, { exists: true, cleared: false }), 2,
    'the break the party is in, and the side chamber\'s');
  assert.equal(restBreaksLeft(2, 3, { exists: true, cleared: true }), 1,
    'once it has fallen it is behind them');
  assert.equal(restBreaksLeft(3, 3, { exists: true, cleared: false }), 0,
    'the last main room ENDS the delve whatever else is unopened');
});

test('a side chamber cleared before any main room is a break of its own', () => {
  assert.equal(restBreaksLeft(0, 3, { exists: true, cleared: true }), 3,
    'the break it opened, plus the two still to come');
  assert.equal(restsUsableFor(0, 3, 3, { exists: true, cleared: true }), 3,
    'and all three Adventurer rests have somewhere to go');
});

test('the old two-argument arithmetic is unchanged', () => {
  assert.equal(restBreaksLeft(0, 3), 2);
  assert.equal(restBreaksLeft(1, 3), 2);
  assert.equal(restBreaksLeft(2, 3), 1);
  assert.equal(restBreaksLeft(3, 3), 0);
  assert.equal(restsUsableFor(3, 3, 1), 0);
});

test('the rest tooltip says a side chamber counts', () => {
  for (const chip of [
    restChipFor({ restsRemaining: 1, restsUsable: 0 }),
    restChipFor({ restsRemaining: 2, restsUsable: 1 }),
    restChipFor({ restsRemaining: 2, restsUsable: 2 }),
  ]) {
    assert.match(chip.title, /side chamber counts/, `"${chip.text}" never mentioned it`);
  }
  // …and the sentence it replaced is still the same promise about the last room.
  assert.match(restChipFor({ restsRemaining: 1, restsUsable: 0 }).title,
    /the delve ends when the last room falls/);
});

test('the lobby tier line says it too, and the Adventurer tier keeps its three rests', () => {
  const budget = readFileSync(
    new URL('../../packages/shared/src/proving/budget.ts', import.meta.url), 'utf8');
  const adventurer = budget.match(/adventurer: \{[\s\S]*?\n  \},/)![0];
  assert.match(adventurer, /side chamber/, 'the tagline names the third break');
  assert.match(adventurer, /shortRests: 3/, 'the count stays — three breaks can be had');
});

test('the HUD keeps one copy of the wording', () => {
  const hud = readFileSync(
    new URL('../../packages/client/src/components/proving/ProvingRunHud.vue', import.meta.url), 'utf8');
  assert.match(hud, /restChipFor\(props\.model\)/, 'it calls the tested one');
  assert.doesNotMatch(hud, /unspent, and no break left/,
    'the second, hand-copied version is gone — it would have had to be edited twice');
});

test('the delve counts its own breaks with the same function', () => {
  const run = readFileSync(
    new URL('../../packages/client/src/composables/useDelveRun.ts', import.meta.url), 'utf8');
  assert.match(run, /const breaksLeft = restBreaksLeft\(cleared, roomTotal, sideChamber\)/,
    'not a second copy of the arithmetic, and not blind to the side chamber');
  // 0.8.330 (GgBlDr76eyOysT8CuW8B): the line moved into `breakHint` (it says when no rest is left); the count still drives it.
  assert.match(run, /phase === 'cleared' \? breakHint\(\{ phase, breaksLeft,/,
    '"this is the last break" is a count now: a side chamber still to fall has one behind it');
  const flow = readFileSync(
    new URL('../../packages/client/src/components/proving/delveFlowUi.ts', import.meta.url), 'utf8');
  assert.match(flow, /s\.breaksLeft <= 1 \? 'this is the last break;/);
});

// ── B5: the tap hint names who the card takes ───────────────────────────────

test('the tap hint says who, for the cards where it is not the enemy', () => {
  assert.equal(tapHintFor('allyOrSelf'), 'Tap an ally or yourself on the map.');
  assert.equal(tapHintFor('ally'), 'Tap an ally on the map.');
  assert.equal(tapHintFor('creature'), 'Tap any creature on the map.');
  assert.equal(tapHintFor('enemy'), 'Tap a target on the map.', 'unchanged for an attack');
  assert.equal(tapHintFor(null), 'Tap a target on the map.');
});

test('fireGate asks a "you or one ally" card for an ally or yourself', () => {
  const base = { inCombat: true, isTurn: true, targetCount: 0, maxTargets: 1, needsTemplate: false, illegalWhy: null };
  const majestic = fireGate({ ...base, power: { kind: 'feature', usable: true, selfTargets: false, targetFilter: 'allyOrSelf' } });
  assert.equal(majestic.canRoll, false, 'it still wants a tap — the card takes one creature');
  assert.equal(majestic.whyNot, 'Tap an ally or yourself on the map.');

  const attack = fireGate({ ...base, power: { kind: 'attack', usable: true, selfTargets: false, targetFilter: 'enemy' } });
  assert.equal(attack.whyNot, 'Tap a target on the map.');

  const onSelf = fireGate({ ...base, power: { kind: 'utility', usable: true, selfTargets: true, targetFilter: 'self' } });
  assert.equal(onSelf.canRoll, true, 'a card that targets only its user never needed a tap');
});

test('the card whose filter nobody passed still gets the old sentence', () => {
  const gate = fireGate({
    power: { kind: 'attack', usable: true },
    inCombat: true, isTurn: true, targetCount: 0, maxTargets: 1, needsTemplate: false, illegalWhy: null,
  });
  assert.equal(gate.whyNot, 'Tap a target on the map.');
});

// ── B3, the panel half ──────────────────────────────────────────────────────

test('the log panel pairs a row with its math by the resolution, name clashes and all', () => {
  const panel = readFileSync(
    new URL('../../packages/client/src/components/vtt/SessionLogPanel.vue', import.meta.url), 'utf8');
  const fn = panel.match(/function privateFor[\s\S]*?\n}/)![0];
  assert.match(fn, /if \(ref\) \{/, 'the ref is tried first');
  assert.match(fn, /t\.ref === ref/);
  assert.match(fn, /mine\[nth\] \?\? mine\[0\] \?\? null/,
    'and an entry logged before the ref existed still resolves the old way');
  // U-FLOW (1103): a row merged from two entries files each target's math under the entry it came from (sourceOf).
  assert.match(panel, /privateFor\(sourceOf\(e, ti\), t\.tokenId, t\.name, sameTargetsBefore\(e, t, ti\), t\.ref \?\? null\)/);
  assert.match(panel, /mergedSources\.get\(e\)\?\.\[ti\] \|\| \(e\.id \?\? ''\)/, 'a one-entry row still reads its own id');
  assert.match(panel, /attackBd\(item\.entry, t, ti\)/,
    'the template hands the row over rather than re-deriving its index');
});

// ── the follow-up: a primed card the acting creature does not carry ──────────
//
// Found while driving the delve with a companion in the party (lane/delve-log-0919b) and
// fixed here. `provingViewPower` looks the primed card up on the ACTING creature, and the
// panel printed `whyNot: vp ? gate.whyNot : null` — so on the companion's turn every card
// on the hero's own bar gave a disabled button labelled a bare "Roll", no header name and
// no reason at all. Measured before the fix:
//     {"label":"Roll","disabled":true,"foot":null,
//      "etp":"TARGETS | ⠿ | ✕ | Decrepit Skeleton | ✕ | Roll | Clear"}

test('a card that belongs to another creature says so, and names it', () => {
  const said = primedCardRefusal({ name: 'Majestic Word' }, { id: 'c-1', name: 'Shield Sister' }, { id: 'h-1', name: 'Lyric' });
  assert.match(said!, /Majestic Word/, 'the card is named — the header had none either');
  assert.match(said!, /Lyric/, 'whose card it is');
  assert.match(said!, /Shield Sister/, 'and who is acting instead');
});

test('a card the engine never compiled says THAT, in the wording the bar already uses', () => {
  const said = primedCardRefusal({ name: 'Aimed Shot' }, { id: 'h-1', name: 'Kaeltor' }, null);
  assert.match(said!, /not on Kaeltor's engine sheet/);
  assert.match(said!, /⚑/, 'the same "report it" out the power bar offers');
});

test('the owner being the actor is not a refusal at all', () => {
  const said = primedCardRefusal({ name: 'Twin Strike' }, { id: 'h-1', name: 'Kaeltor' }, { id: 'h-1', name: 'Kaeltor' });
  assert.match(said!, /not on Kaeltor's engine sheet/,
    'no card behind it either way — but never "it is your own card, and you are acting"');
});

test('nothing primed, nothing said: the panel has its own empty line', () => {
  assert.equal(primedCardRefusal(null, { id: 'h-1', name: 'Kaeltor' }, null), null);
  assert.equal(primedCardRefusal({ name: 'Twin Strike' }, null, null), null);
});

test('the panel prints the reason and names the card even with no engine card behind it', () => {
  const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(vtt, /whyNot: vp \? gate\.whyNot : \(primedCardRefusal\(power, me, cardOwner\) \?\? gate\.whyNot\)/,
    'the `vp ? … : null` that swallowed it is gone, and the gate still answers when nothing is primed');
  assert.match(vtt, /const cardOwner = !vp && power/, 'and the owner is looked up to be named');
  assert.match(vtt, /: power \? \{ id: power\.id, name: power\.name/,
    'the header falls back to the sheet card, so the panel says WHICH card is refused');
});

test('with nothing primed at all the gate still speaks', () => {
  const gate = fireGate({
    power: null, inCombat: true, isTurn: true, targetCount: 1, maxTargets: 1,
    needsTemplate: false, illegalWhy: null,
  });
  assert.equal(gate.canRoll, false);
  assert.equal(gate.whyNot, 'Choose a power first.',
    'marking a target with no card primed gave a dead button and no reason');
});
