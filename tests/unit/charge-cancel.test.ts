/**
 * An armed charge can be called off. (Discord, 2026-09-23): "Is it possible to cancel a charge? I
 * clicked the button and now I can't do any other action until I charge." Pressing Charge armed the move mode
 * and every drag after it was a charge attempt; the only way back was the Movement-mode select on the status
 * strip, which a phone's strip scrolls out of sight. The verb now toggles, Esc disarms it, and it ends once the standard action is spent on something else.
 *
 * Run: node --import tsx --test tests/unit/charge-cancel.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chargeButton, chargeSpent, CHARGE_WAY_OUT } from '../../packages/client/src/components/proving/engineUi.ts';

test('the Charge verb toggles, and an armed charge always shows its way back', () => {
  assert.equal(chargeButton(false, true)?.label, 'Charge');
  assert.match(chargeButton(false, true)!.hint, /Cancel charge \(or Esc\)/);
  assert.equal(chargeButton(false, false), null, 'no one to charge: no button');
  assert.equal(chargeButton(true, true)?.label, 'Cancel charge');
  assert.equal(chargeButton(true, false)?.label, 'Cancel charge', 'armed with no one left to charge: still a way back');
  assert.match(CHARGE_WAY_OUT, /Cancel charge \(or Esc\)/);
});

test('an armed charge ends once the standard action is gone or the charge landed', () => {
  assert.equal(chargeSpent({ standard: 1, charged: false }), false);
  assert.equal(chargeSpent({ standard: 0, charged: false }), true, 'a power took the standard action');
  assert.equal(chargeSpent({ standard: 1, charged: true }), true);
  assert.equal(chargeSpent(null), false, 'out of combat there is no economy to spend');
});

test('the table wires the toggle, Esc and the refusal hint (VttPage source)', () => {
  const src = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  assert.match(src, /case 'charge':\s*\n\s*if \(moveMode\.value === 'charge'\) \{ disarmCharge\(\); return; \}/);
  assert.match(src, /e\.key === 'Escape' && isProving\.value && moveMode\.value === 'charge'/);
  assert.match(src, /watch\(\(\) => chargeSpent\(provingMe\.value\?\.actions\), \(spent\) => \{\s*if \(spent && moveMode\.value === 'charge'\) moveMode\.value = 'walk';/);
  // provingSend stays the bare guard the send-guard tests lift out of the SFC.
  const at = src.indexOf('async function provingSend(');
  const send = src.slice(at, src.indexOf('\n}', at));
  assert.doesNotMatch(send, /moveMode/);
  assert.equal((src.match(/CHARGE_WAY_OUT/g) ?? []).length >= 4, true, 'import + three refusal toasts');
});

// ── a user (Discord, 2026-09-23): "how do you perform a shift?" ──

test('Shift sits beside Charge and toggles the same way', async () => {
  const { shiftButton } = await import('../../packages/client/src/components/proving/engineUi.ts');
  assert.equal(shiftButton(false, true)?.label, 'Shift');
  assert.match(shiftButton(false, true)!.hint, /without provoking/);
  assert.equal(shiftButton(false, false), null, 'prone, immobilized or restrained: no shift');
  assert.equal(shiftButton(true, false)?.label, 'Cancel shift');
});

test('a one-square walk that provokes offers the shift; anything else does not', async () => {
  const { offerShiftInstead } = await import('../../packages/client/src/components/proving/engineUi.ts');
  assert.equal(offerShiftInstead('walk', 1, 1, true), true);
  assert.equal(offerShiftInstead(undefined, 1, 2, true), true, 'no mode is a walk');
  assert.equal(offerShiftInstead('walk', 2, 1, true), false, 'a longer walk is a walk');
  assert.equal(offerShiftInstead('walk', 1, 0, true), false, 'nothing to provoke');
  assert.equal(offerShiftInstead('walk', 1, 1, false), false, 'a prone hero cannot shift');
  assert.equal(offerShiftInstead('run', 1, 1, true), false);
});

test('the table wires the Shift verb, the offer and the help text (source)', () => {
  const src = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  assert.match(src, /add\('shift', shiftBtn\.label, null/);
  assert.match(src, /case 'shift':\s*\n\s*if \(moveMode\.value === 'shift'\) \{ moveMode\.value = 'walk';/);
  assert.match(src, /offerShiftInstead\(cmd\.mode, steps\.length, leg2\.provokes\.length,/);
  assert.match(src, /await provingConfirm\('Shift instead\?'/);
  assert.match(src, /else if \(cmd\.mode === 'shift' && moveMode\.value === 'shift'\) moveMode\.value = 'walk';/);
  const help = readFileSync('packages/client/src/components/vtt/KeybindingsModal.vue', 'utf8');
  assert.doesNotMatch(help, /a move of exactly one square is a <b>shift<\/b>/, 'the old claim was not true: a one-square walk provokes');
  assert.match(help, /press Shift on your action list/);
});
