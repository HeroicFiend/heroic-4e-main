/**
 * A user's charge, the seat's half (trackers WllWOhELRMlguqjGtKps + nB5bLpMSgaiqnEA2u7DE; the engine half
 * is ENGINE_SCHEMA 69, `chargeSubstitutes`).
 *
 * A charge ends with an attack, and until 0.8.305 the seat only ever sent `{type:'Charge', targetId, path}`
 * and let the engine resolve `$mba`. In beast form the synthesized melee basic attack is refused by the form
 * gate, so a druid charged three times, spent three standard actions and swung nothing. The engine now
 * publishes every card that can finish the charge from the square it lands on — `Legality.preview
 * .chargeOptions`, the printed basic attack first when it is legal — and the seat has to offer them.
 *
 * The second report is that the charge was unreachable: the only way in was the Movement-mode select on the
 * status strip, and then knowing that a drag runs it. It is a verb on the hero's action list now.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  chargeableEnemies, chargeRefusal, isPrintedBasicAttack, STANDARD_ACTION_BUTTONS,
} from '../../packages/client/src/components/proving/engineUi.js';

/** Line endings are the editor's business, not the assertions'. */
const read = (rel: string): string =>
  readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const vttSrc = read('../../packages/client/src/pages/VttPage.vue');
const vttScript = vttSrc.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];
const stripSrc = read('../../packages/client/src/components/vtt/PlayerStatusStrip.vue');

// ── WllWOhELRMlguqjGtKps — which attack ends the charge ──

test('the refusal a player needs is the one about the attack, wherever it sits in the list', () => {
  assert.equal(
    chargeRefusal(['a charge must move at least 2 squares', 'a charge ends with an attack: not in beast form']),
    'a charge ends with an attack: not in beast form',
    'the "nothing happened" case explains itself first',
  );
});

test('any other refusal is printed as the engine gave it, and silence gets a plain line', () => {
  assert.equal(chargeRefusal(['every square of a charge must bring you closer']),
    'every square of a charge must bring you closer');
  assert.equal(chargeRefusal([]), 'Cannot charge that way.');
  assert.equal(chargeRefusal(undefined), 'Cannot charge that way.');
  assert.equal(chargeRefusal(null), 'Cannot charge that way.');
});

test('a stand-in is named in the toast; the basic attack is what the player already expects', () => {
  assert.equal(isPrintedBasicAttack('Melee Basic Attack'), true);
  assert.equal(isPrintedBasicAttack('  melee basic attack '), true);
  assert.equal(isPrintedBasicAttack('Grasping Claws'), false);
  assert.equal(isPrintedBasicAttack('Ranged Basic Attack'), false, 'a charge is melee');
  assert.equal(isPrintedBasicAttack('Melee Basic Attack (Longsword)'), false);
});

test('the chooser opens on more than one option, and the pick rides on the command', () => {
  const branch = vttScript.slice(vttScript.indexOf("if (moveMode.value === 'charge')"));
  const end = branch.indexOf('return resC.accepted;');
  const charge = branch.slice(0, end);
  assert.match(charge, /const options = legC\?\.preview\?\.chargeOptions \?\? \[\]/);
  // 0.8.367 (lane C): the chooser moved to proving/chargePick.ts (the DM's charge of a creature asks the same).
  assert.match(charge, /const att = await chooseChargeAttack\(options, provingConfirm\);/);
  assert.match(charge, /if \(!att\) return false;/, 'cancelling sends nothing');
  assert.match(charge, /if \(att\.powerId\) charge\.powerId = att\.powerId;/, 'the chosen card must reach the engine');
  const pick = readFileSync('packages/client/src/proving/chargePick.ts', 'utf8');
  assert.match(pick, /if \(options\.length > 1\)/);
  assert.match(pick, /await choose\('Charge with which attack\?'/);
  assert.match(pick, /if \(pick === 'cancel'\) return null;/);
  // The engine lists the basic attack first when it is legal; the chooser keeps that order and highlights it.
  assert.match(pick, /options\.slice\(0, 6\)\.map\(\(o, i\) =>[^\n]*i === 0 \? \{ primary: true \}/);
  // One option that is not the basic attack says which card is swinging.
  assert.match(pick, /options\.length === 1 && !isPrintedBasicAttack\(options\[0\]\.label\)/);
  assert.match(pick, /Charging with \$\{options\[0\]\.label\}/);
  // Both refusal paths go through the shared reader.
  assert.match(charge, /toast\.warn\(chargeRefusal\(legC\.reasons\) \+ CHARGE_WAY_OUT\)/);
  assert.doesNotMatch(charge, /legC\.reasons\[0\] \?\? 'Cannot charge that way\.'/);
  assert.match(vttScript, /toast\.warn\(chargeRefusal\(resC\.reasons\)( \+ CHARGE_WAY_OUT)?\)/);
});

// ── nB5bLpMSgaiqnEA2u7DE — the charge is findable ──

test('a charge is a standard action, so the button is gated on one', () => {
  assert.ok(STANDARD_ACTION_BUTTONS.has('charge'));
});

test('the button lights only for an enemy a charge could actually reach', () => {
  const me = { speed: 6 };
  const foes = [
    { id: 'adjacent', distance: 1 },
    { id: 'twoAway', distance: 2 },
    { id: 'justFarEnough', distance: 3 },
    { id: 'atTheEdge', distance: 7 },
    { id: 'tooFar', distance: 8 },
  ];
  // 2 squares of movement is the minimum, so an enemy must be 3 away before a charge is possible at all;
  // the far end is the speed plus the square you stop in.
  assert.deepEqual(chargeableEnemies(me, foes), ['justFarEnough', 'atTheEdge']);
  assert.deepEqual(chargeableEnemies({ speed: 0 }, foes), [], 'nothing to reach with no speed');
  assert.deepEqual(chargeableEnemies({ speed: 5 }, [{ id: 'a', distance: 6 }]), ['a']);
  assert.deepEqual(chargeableEnemies({ speed: 5 }, [{ id: 'a', distance: 7 }]), []);
});

test('the verb arms the drag and sends no command of its own', () => {
  const arm = vttScript.slice(vttScript.indexOf("case 'charge':"), vttScript.indexOf("case 'hide':"));
  assert.match(arm, /moveMode\.value = 'charge';/);
  assert.match(arm, /Drag to a square next to an enemy; the charge attacks when you land\./);
  assert.match(arm, /return;/, 'no command: the drag is the charge');
  assert.doesNotMatch(arm, /cmd = /);
});

test('the button is built from the reachable enemies, and not while pinned down', () => {
  const build = vttScript.slice(vttScript.indexOf('const chargeTargets = chargeableEnemies('),
    vttScript.indexOf('const readyable = '));
  assert.match(build, /provingFootprintDistance\(me, c\)/, 'the engine measures footprints; so does the gate');
  assert.match(build, /!cond\('prone'\) && !cond\('immobilized'\) && !cond\('restrained'\)/);
  // 0.8.317: the label comes from chargeButton — "Charge", or "Cancel charge" while armed.
  assert.match(build, /const chargeBtn = chargeButton\(moveMode\.value === 'charge',/);
  assert.match(build, /add\('charge', chargeBtn\.label, null/, 'no command to propose — it arms a drag');
});

test('the strip keeps its Charge option: the button is a second way in, not a replacement', () => {
  assert.match(stripSrc, /<option value="charge">Charge<\/option>/);
  assert.match(stripSrc, /emit\('set-move-mode'/);
});

test('nothing still promises a bull rush or a bare basic attack', () => {
  const advisory = vttScript.slice(vttScript.indexOf("} else if (moveMode.value === 'charge') {"));
  const toastLine = advisory.slice(0, advisory.indexOf('\n      }\n'));
  assert.doesNotMatch(toastLine, /melee basic or bull rush/);
  assert.match(toastLine, /or a power that can be used as one/);
  assert.doesNotMatch(stripSrc, /\+1 basic attack/);
});
