/**
 * 0.8.342 (lane attack-flow-1016; Deft Strike: "let me designate the square I move
 * to with the special rule, then determine LoS to enemy from there"): the delve's targets panel offers the halves of a
 * "Melee or Ranged weapon" card when the card has both in hand (`ViewPower.attackModes`), and the seat's pick rides every
 * command the panel sends (`AttackOptions.mode`, plus the hand of a ranged half). Nothing picked sends nothing new.
 *
 * Run: node --import tsx --test tests/unit/vtt-attack-mode-0842.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

const source = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');

/** The body of a top-level `function name(…) {…}` in the page's script (up to the first line that is just `}`). */
function fnText(name: string): string {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `function ${name} not found`);
  const end = source.indexOf('\n}\n', start);
  // The page's script is TypeScript: strip the types before evaluating the function on its own.
  return transformSync(source.slice(start, end + 2), { loader: 'ts' }).code;
}

describe('0.8.342 — the seat names the half of a "Melee or Ranged weapon" card in the targets panel', () => {
  it('every command the panel builds with the hand pick carries the named half too', () => {
    // 0.8.348 (F-CONJ): the conjuration-origin pick rides the same three builders. 0.8.351 (F-MISC): and the table's
    // misc numbers for the next roll after it. 0.8.351 (O-WEAPONS): and the seat's damage-type pick.
    assert.equal(source.split('...provingWeaponOpt(), ...provingModeOpt(), ...provingDamageTypeOpt(), ...provingFromConjOpt(), ...provingMiscOpt() } }').length - 1, 3);
    assert.equal(source.split('...provingWeaponOpt() } }').length - 1, 0, 'no builder left without it');
  });

  it('the control shows only for a card with both halves (the view lists them), and resets with the card', () => {
    assert.ok(source.includes('v-if="isProving && provingModeChoices.length" class="proving-mode-pick"'));
    assert.ok(source.includes('provingViewPower(provingPower.value.id)?.attackModes ?? []'));
    assert.ok(source.includes('watch(() => provingPower.value?.id ?? null, () => { provingAttackMode.value = null; });'));
  });

  it('the pick becomes the command options: nothing picked adds nothing; a ranged half names its hand', () => {
    const make = new Function('provingAttackMode', `${fnText('provingModeOpt')}; return provingModeOpt();`);
    assert.deepEqual(make({ value: null }), {});
    assert.deepEqual(make({ value: { mode: 'melee' } }), { mode: 'melee' });
    assert.deepEqual(make({ value: { mode: 'ranged', hand: 'offHand' } }), { mode: 'ranged', weapon: 'offHand' });
  });

  it('picking the same half again clears it (back to the engine\'s choice)', () => {
    const run = new Function('provingAttackMode', `${fnText('provingModeOn')}\n${fnText('provingPickMode')}; return { provingPickMode, provingAttackMode };`);
    const state = { value: null as null | { mode: string; hand?: string } };
    const { provingPickMode } = run(state);
    provingPickMode({ mode: 'ranged' });
    assert.deepEqual(state.value, { mode: 'ranged' });
    provingPickMode({ mode: 'ranged' });
    assert.equal(state.value, null);
    provingPickMode({ mode: 'ranged', hand: 'offHand' });
    assert.deepEqual(state.value, { mode: 'ranged', hand: 'offHand' });
  });
});
