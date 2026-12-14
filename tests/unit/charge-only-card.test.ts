/**
 * 0.8.317 round 2, lane R — the seat's half of a user's Rhino Strike (tracker ei1pepxu7RotLWCHK53X, 2026-09-23):
 * "Rhino Strike requires a charge, is not select-able as part of a charge action but is usable without using a
 * charge." The engine now compiles such a card to `chargeOnly` (the Charge command offers it; any other use is
 * refused) and the view flags it; the power bar presses it by ARMING the charge with the card — the next drag is the
 * charge and swings that card — rather than opening the Targets panel for a use the engine would refuse.
 *
 * Run: node --import tsx --test tests/unit/charge-only-card.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  chargeCardHint, chargeCardPress, powerButtonLabel, powerUseIntent, type ViewPower,
} from '../../packages/client/src/components/proving/engineUi.ts';

const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const vttSrc = read('../../packages/client/src/pages/VttPage.vue');
const vttScript = vttSrc.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

const rhino = (over: Partial<ViewPower> = {}): ViewPower => ({
  id: 'pw-rhino', name: 'Rhino Strike', usage: { kind: 'encounter' }, expended: false, action: 'standard', kind: 'attack',
  usable: true, area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
  vs: 'ac', attackBonus: 8, keywords: ['martial', 'weapon'], chargeOnly: true, ...over,
} as ViewPower);

test('the bar says Charge on a card printed as the attack of a charge', () => {
  const b = powerButtonLabel(rhino());
  assert.equal(b.label, 'Charge');
  assert.equal(b.enabled, true);
  assert.equal(b.hint, chargeCardHint('Rhino Strike'));
  assert.match(b.hint, /drag at least 2 squares, every square closer/);
  assert.match(b.hint, /Press it again \(or Esc\) to walk instead/, 'the way back is on the card');
});

test('greyed with the engine\'s reason when no charge can be made, and Used once spent', () => {
  const prone = powerButtonLabel(rhino({ usable: false, whyNot: 'a prone creature cannot charge' }));
  assert.equal(prone.label, 'Charge');
  assert.equal(prone.enabled, false);
  assert.equal(prone.hint, 'a prone creature cannot charge');
  assert.equal(powerButtonLabel(rhino({ expended: true, usable: false, whyNot: 'expended' })).label, 'Used');
});

test('the press arms a charge; it never opens the Targets panel for a use the engine refuses', () => {
  assert.deepEqual(powerUseIntent(rhino(), 'hero'), { action: 'charge', targetIds: [] });
  // Every other card keeps its own press.
  assert.equal(powerUseIntent(rhino({ chargeOnly: undefined }), 'hero').action, 'chooseTargets');
});

test('pressed again while the charge it armed waits, it disarms; otherwise it (re)arms with itself', () => {
  assert.equal(chargeCardPress(false, null, 'pw-rhino'), 'arm');
  assert.equal(chargeCardPress(true, 'pw-rhino', 'pw-rhino'), 'disarm');
  assert.equal(chargeCardPress(true, null, 'pw-rhino'), 'arm', 'armed from the plain Charge verb: this card takes the charge');
  assert.equal(chargeCardPress(true, 'pw-cometfall', 'pw-rhino'), 'arm', 'another card armed it: this one takes over');
});

test('the table wires it: the press arms, the drag names the card, and the chooser steps aside (VttPage source)', () => {
  // The press: provingUsePower branches on the intent BEFORE the "use" path, and sends nothing.
  const use = vttScript.slice(vttScript.indexOf('async function provingUsePower'), vttScript.indexOf('async function provingRoll'));
  const at = use.indexOf("if (intent.action === 'charge')");
  assert.ok(at > 0 && at < use.indexOf("if (intent.action === 'use')"), 'the charge branch comes first');
  assert.match(use, /if \(intent\.action === 'charge'\) \{ provingActingId\.value = null; provingArmChargeCard\(vp\.id, power\.name, me\.id !== hero\.id\); return; \}/);
  // Arming: the charge mode and the card, with a toggle back and a check that there is someone to charge.
  const arm = vttScript.slice(vttScript.indexOf('function provingArmChargeCard('), vttScript.indexOf('/** Squares of movement the current mode allows. */'));
  assert.match(arm, /chargeCardPress\(moveMode\.value === 'charge', provingChargeCard\.value\?\.id \?\? null, id\) === 'disarm'\) \{ disarmCharge\(\); return; \}/);
  assert.match(arm, /chargeableEnemies\(me,/);
  assert.match(arm, /moveMode\.value = 'charge';\s*\n\s*provingChargeCard\.value = \{ id, name \};/);
  assert.doesNotMatch(arm, /provingSend\(/, 'arming sends no command');
  // The card is forgotten whenever the drag stops being a charge, and the plain Charge verb arms with none.
  assert.match(vttScript, /watch\(moveMode, \(m\) => \{ if \(m !== 'charge'\) provingChargeCard\.value = null; \}\);/);
  const verb = vttScript.slice(vttScript.indexOf("case 'charge':"), vttScript.indexOf("case 'hide':"));
  assert.match(verb, /provingChargeCard\.value = null;\s*\n\s*moveMode\.value = 'charge';/);
  // The drag: the armed card rides on the command before the engine is asked, and the chooser is skipped.
  const branch = vttScript.slice(vttScript.indexOf("if (moveMode.value === 'charge')"));
  const charge = branch.slice(0, branch.indexOf('return resC.accepted;'));
  const named = charge.indexOf('if (armedCard) charge.powerId = armedCard.id;');
  assert.ok(named > 0 && named < charge.indexOf('const legC = armedCard || viable.length > 1 || teleportLeg ? await engineClient.previewRemote(charge) : viable[0].leg;'), 'named before the engine rules on it');
  // 0.8.367 (lane C): the attack chooser is proving/chargePick.ts `chooseChargeAttack` (the DM's creature charge asks it too).
  assert.match(charge, /if \(armedCard\) toast\.info\(`Charging with \$\{armedCard\.name\}\.`\);\s*\n\s*else \{\s*\n\s*const att = await chooseChargeAttack\(options, provingConfirm\);/);
  // A readied card fires on its own: a charge-only card is not offered to Ready.
  assert.match(vttScript, /const readyable = \(me\.powers \?\? \[\]\)\.filter\(p => p\.kind === 'attack' && p\.usable && p\.action === 'standard' && !p\.chargeOnly\);/);
  assert.match(vttScript, /const powers = \(me\.powers \?\? \[\]\)\.filter\(p => p\.kind === 'attack' && p\.usable && p\.action === 'standard' && !p\.chargeOnly\)\.slice\(0, 6\);/);
});

test('nothing new reaches the send guard or the feed arms the delve-feed tests evaluate', () => {
  const at = vttScript.indexOf('async function provingSend(');
  const send = vttScript.slice(at, vttScript.indexOf('\n}', at));
  assert.doesNotMatch(send, /provingChargeCard|armedCard/);
  let from = 0;
  let arms = 0;
  for (;;) {
    const i = vttScript.indexOf("case 'AttackResolved': {", from);
    if (i < 0) break;
    const arm = vttScript.slice(i, vttScript.indexOf("\n      case '", i + 10));
    assert.doesNotMatch(arm, /provingChargeCard|armedCard|provingArmChargeCard/);
    arms += 1;
    from = i + 10;
  }
  assert.ok(arms > 0, 'the arms are still where the feed tests look');
});
