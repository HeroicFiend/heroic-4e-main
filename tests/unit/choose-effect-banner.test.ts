/**
 * GAP-7: a card that prints "either … or" — Command's "you can either slide the
 * target … or knock the target prone" — asks its OWNER which branch to take.
 * The engine opens a `chooseEffect` decision carrying the printed branches; the
 * delve banner has to render them and send the answer back.
 *
 * This pins the two halves of that wiring straight out of `VttPage.vue`'s own
 * source: the banner model's `chooseEffect` arm, and the arm of the choose
 * handler that turns a pressed button into a command. Both are evaluated, not
 * merely grepped, so a change of shape fails here rather than in a delve.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const text = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const script = text.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

/** The text of one `case '<kind>':` arm, up to the next case label. */
function caseArm(source: string, kind: string, after: string): string {
  const from = source.indexOf(after);
  assert.ok(from > 0, `anchor ${after} not found`);
  const start = source.indexOf(`case '${kind}':`, from);
  assert.ok(start > 0, `case '${kind}' not found after ${after}`);
  const rest = source.slice(start + `case '${kind}':`.length);
  const end = rest.search(/\n\s*(case '|default:)/);
  assert.ok(end > 0, `end of case '${kind}' not found`);
  return rest.slice(0, end);
}

// The decision that stands in for Command's rider, exactly as the engine sends
// it (shared/src/combat/types.ts, kind 'chooseEffect').
const decision = {
  id: 'dc-a',
  kind: 'chooseEffect',
  forId: 'cleric-1',
  reason: 'Command',
  options: [
    { key: '0', label: 'slide the target a number of squares up to 3 + your Charisma modifier' },
    { key: '1', label: 'knock the target prone' },
  ],
  defaultChoice: 'first',
};

test('the banner offers both printed branches, whole, plus an engine fallback', () => {
  const arm = caseArm(script, 'chooseEffect', 'const provingDecisionBeat');
  const model = new Function('d', 'base', `switch (d.kind) { case 'chooseEffect':${arm} }`);
  const beat = model(decision, { kind: 'decision', id: decision.id });

  assert.equal(beat.title, 'Command', 'the banner title is the power name the engine sent');
  assert.equal(beat.canHold, false);
  // The printed branches come first, in the engine's order, verbatim.
  assert.deepEqual(beat.options.slice(0, 2).map((o: { key: string; label: string }) => [o.key, o.label]), [
    ['0', 'slide the target a number of squares up to 3 + your Charisma modifier'],
    ['1', 'knock the target prone'],
  ]);
  // Every printed branch is marked to wrap: these labels are sentences the CARD
  // prints, and `.pab-btn` is `white-space: nowrap` by default.
  for (const o of beat.options.slice(0, 2)) assert.equal(o.wrap, true, `${o.label} must wrap`);
  // …then the fallback, which is not a printed branch and does not wrap.
  const last = beat.options[beat.options.length - 1];
  assert.equal(beat.options.length, 3);
  assert.equal(last.key, 'engine');
  assert.equal(last.label, 'Engine picks');
  assert.ok(!last.wrap);
  // Nothing is truncated or re-worded on the way through.
  for (const printed of decision.options) {
    assert.ok(beat.options.some((o: { label: string }) => o.label === printed.label),
      `the banner dropped or altered "${printed.label}"`);
  }
});

test('pressing a branch sends ChooseEffect; "Engine picks" resolves to the default', () => {
  const arm = caseArm(script, 'chooseEffect', 'async function provingBannerChoose');
  const choose = new Function('d', 'key', 'actorId',
    `let cmd; switch (d.kind) { case 'chooseEffect':${arm} } return cmd;`);

  assert.deepEqual(choose(decision, '1', 'cleric-1'),
    { type: 'ChooseEffect', actorId: 'cleric-1', decisionId: 'dc-a', option: '1' });
  assert.deepEqual(choose(decision, '0', 'cleric-1'),
    { type: 'ChooseEffect', actorId: 'cleric-1', decisionId: 'dc-a', option: '0' });
  // The fallback is the engine's own default ('first'), not a branch key.
  assert.deepEqual(choose(decision, 'engine', 'cleric-1'),
    { type: 'ResolveDecision', actorId: 'cleric-1', decisionId: 'dc-a', choice: 'default' });
});

test('the banner button style lets a printed branch wrap instead of clipping', () => {
  const banner = readFileSync(
    new URL('../../packages/client/src/components/proving/ProvingActionBanner.vue', import.meta.url), 'utf8');
  // Both option rows (decision and confirm beats) carry the modifier…
  const bound = banner.match(/'pab-btn--wrap': o\.wrap/g) ?? [];
  assert.equal(bound.length, 2, 'both banner option rows must honour the wrap flag');
  // …and the modifier must actually undo `white-space: nowrap` without clipping.
  const rule = banner.match(/\.pab-btn--wrap\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.match(rule, /white-space:\s*normal/);
  assert.doesNotMatch(rule, /text-overflow|-webkit-line-clamp/,
    'a printed branch must never be shortened — the player has to read it to choose it');
});
