/**
 * The delve seat's attack flow (Update 1, S9 — Phase 9): the verb on every
 * power button, the one firing gate on the Targets panel, the room card's
 * End my turn, the map legend. Every model is computed from the engine's
 * spoiler-safe view — never from a card's name — so a row here reads what
 * the seat would see.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';

type ViewPower = import('../../packages/client/src/components/proving/engineUi.js').ViewPower;

const ui = () => import('../../packages/client/src/components/proving/engineUi.js');

function vp(over: Partial<ViewPower> & { id: string; name: string }): ViewPower {
  return {
    usage: { kind: 'atWill' },
    expended: false,
    action: 'standard',
    kind: 'attack',
    usable: true,
    keywords: [],
    ...over,
  } as ViewPower;
}

// ── The verb on the card (C1: nxVdq4LT, zgAdnloJ, ibHSVUm4) ──────────────

test('an attack with targets says Choose targets; a self-only card says Use; a blast says Place template', async () => {
  const { powerButtonLabel } = await ui();
  const cleave = vp({ id: 'pw-cleave', name: 'Cleave', area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' } } as Partial<ViewPower> & { id: string; name: string });
  const stance = vp({ id: 'pw-stance', name: 'Battle Fury Stance', kind: 'utility', action: 'minor', area: { kind: 'personal' } } as Partial<ViewPower> & { id: string; name: string });
  const stride = vp({ id: 'pw-stride', name: 'Invigorating Stride', kind: 'utility', action: 'move' } as Partial<ViewPower> & { id: string; name: string });
  const blast = vp({ id: 'pw-blast', name: 'Sweeping Blow', area: { kind: 'closeBurst', size: 2 }, targets: { count: 'each', filter: 'enemy' } } as Partial<ViewPower> & { id: string; name: string });
  const heal = vp({ id: 'pw-heal', name: 'Healing Word', kind: 'utility', action: 'minor', targets: { count: 'one', filter: 'allyOrSelf' } } as Partial<ViewPower> & { id: string; name: string });
  assert.equal(powerButtonLabel(cleave).label, 'Choose targets');
  assert.equal(powerButtonLabel(cleave).enabled, true);
  assert.equal(powerButtonLabel(stance).label, 'Use');
  assert.equal(powerButtonLabel(stride).label, 'Use');
  assert.equal(powerButtonLabel(blast).label, 'Place template');
  // A targeted utility (a heal to one ally) picks its target like an attack does.
  assert.equal(powerButtonLabel(heal).label, 'Choose targets');
});

test('a spent card reads Used, an immediate card lives on the banner, an uncompiled card says so', async () => {
  const { powerButtonLabel } = await ui();
  const spent = vp({ id: 'pw-brute', name: 'Brute Strike', usage: { kind: 'daily' }, expended: true, usable: false, whyNot: 'expended' });
  const interrupt = vp({ id: 'pw-shield', name: 'Shield', kind: 'utility', action: 'immediateInterrupt' });
  assert.deepEqual([powerButtonLabel(spent).label, powerButtonLabel(spent).enabled], ['Used', false]);
  assert.deepEqual([powerButtonLabel(interrupt).label, powerButtonLabel(interrupt).enabled], ['On the banner', false]);
  assert.deepEqual([powerButtonLabel(null).label, powerButtonLabel(null).enabled], ['Not on the sheet', false]);
  // A counted encounter power with a use left is still live; with none it is Used.
  const twice = vp({ id: 'pw-twice', name: 'Twin Strike', usage: { kind: 'encounter' }, usesLeft: 1, targets: { count: 'two', filter: 'enemy' } } as Partial<ViewPower> & { id: string; name: string });
  assert.equal(powerButtonLabel(twice).label, 'Choose targets');
  assert.equal(powerButtonLabel({ ...twice, usesLeft: 0 }).label, 'Used');
});

// ── The one firing point (C3) ────────────────────────────────────────────

test('the Roll button is off with the reason until the target set is legal, and names the count', async () => {
  const { fireGate } = await ui();
  const base = { power: { kind: 'attack' as const, usable: true, whyNot: null }, inCombat: true, isTurn: true, targetCount: 0, maxTargets: 1, needsTemplate: false, illegalWhy: null };
  // Nothing marked: off, and the reason says what to do.
  // U-FLOW (1103): with nothing marked the button names the step still owed.
  assert.deepEqual(fireGate(base), { canRoll: false, whyNot: 'Tap a target on the map.', rollLabel: 'Choose targets' });
  // One marked, legal: on.
  assert.deepEqual(fireGate({ ...base, targetCount: 1 }), { canRoll: true, whyNot: null, rollLabel: 'Roll vs 1 target' });
  // Two marked on a one-target power: off, with the cap.
  assert.equal(fireGate({ ...base, targetCount: 2 }).whyNot, 'This power takes 1 target.');
  // A marked target the engine refuses: its reason wins.
  assert.equal(fireGate({ ...base, targetCount: 1, illegalWhy: 'Out of range or sight' }).whyNot, 'Out of range or sight');
  // Not my turn: refused before anything else.
  assert.equal(fireGate({ ...base, targetCount: 1, isTurn: false }).whyNot, "It isn't your turn.");
});

test('a utility fires as Use; a self-targeted one needs no marked target; nothing chosen asks for a power', async () => {
  const { fireGate } = await ui();
  const heal = { power: { kind: 'utility' as const, usable: true, whyNot: null }, inCombat: true, isTurn: true, targetCount: 1, maxTargets: 1, needsTemplate: false, illegalWhy: null };
  assert.deepEqual(fireGate(heal), { canRoll: true, whyNot: null, rollLabel: 'Use on 1 target' });
  const self = { ...heal, targetCount: 0, power: { ...heal.power, selfTargets: true } };
  assert.deepEqual(fireGate(self), { canRoll: true, whyNot: null, rollLabel: 'Use' });
  assert.deepEqual(fireGate({ ...heal, power: null }), { canRoll: false, whyNot: 'Choose a power first.', rollLabel: 'Roll' });
  // Out of combat an attack has nothing to hit; a utility still works.
  assert.equal(fireGate({ ...heal, inCombat: false, power: { kind: 'attack', usable: true, whyNot: null } }).whyNot, 'Nothing to fight — find the next room.');
  assert.equal(fireGate({ ...heal, inCombat: false }).canRoll, true);
});

// ── Once per layout (C4), the legend (C9), the template test ─────────────

test('End my turn sits on the room card only on a phone, where the Actor panel is a strip', async () => {
  const { hudShowsEndTurn } = await ui();
  assert.equal(hudShowsEndTurn({ phone: true, myTurn: true, inCombat: true }), true);
  assert.equal(hudShowsEndTurn({ phone: false, myTurn: true, inCombat: true }), false);
  assert.equal(hudShowsEndTurn({ phone: true, myTurn: false, inCombat: true }), false);
});

test('the legend names every terrain marking the map draws, in the map\'s own colours', async () => {
  const { MAP_LEGEND, needsTemplate } = await ui();
  const labels = MAP_LEGEND.map(l => l.label);
  for (const want of ['Difficult', 'Blocking', 'Hindering', 'Challenging', 'Cover', 'Concealment', 'Squeeze']) assert.ok(labels.includes(want), want);
  assert.ok(MAP_LEGEND.every(l => /^#[0-9a-f]{6}$/.test(l.swatch) && l.meaning.length > 0));
  // A burst 1 is gathered by the engine; a burst 2, a blast, an area burst and a wall are placed.
  assert.equal(needsTemplate({ kind: 'closeBurst', size: 1 }), false);
  assert.equal(needsTemplate({ kind: 'closeBurst', size: 2 }), true);
  assert.equal(needsTemplate({ kind: 'closeBlast', size: 3 }), true);
  assert.equal(needsTemplate({ kind: 'areaBurst', size: 1, within: 10 }), true);
  assert.equal(needsTemplate({ kind: 'melee', reach: 1, weapon: true }), false);
  assert.equal(needsTemplate(undefined), false);
});

// ── 0.8.285: a counted target line needs its tap even under a template ────────────────────────────

test('a close-burst power that names ONE creature still needs a tapped target (Oath of Enmity)', async () => {
  // (tracker cvY2wGSYcfAm8n0c22xk): Oath of Enmity — "Close burst 10; Target: one enemy you can
  // see in the burst" — is a template power, and the gate let a template power fire with nothing marked. The
  // engine accepted the empty set, and the oath designated nobody.
  const { fireGate } = await ui();
  const oath = { power: { kind: 'utility' as const, usable: true, whyNot: null }, inCombat: true, isTurn: true, targetCount: 0, maxTargets: 1, needsTemplate: true, illegalWhy: null };
  assert.deepEqual(fireGate(oath), { canRoll: false, whyNot: 'Tap a target on the map.', rollLabel: 'Choose targets' });
  assert.deepEqual(fireGate({ ...oath, targetCount: 1 }), { canRoll: true, whyNot: null, rollLabel: 'Use on 1 target' });
  // "Each creature in the burst" (no count) is the template alone.
  assert.equal(fireGate({ ...oath, maxTargets: null }).canRoll, true);
  // A blast attack at each creature likewise.
  assert.equal(fireGate({ ...oath, maxTargets: null, power: { kind: 'attack', usable: true, whyNot: null } }).canRoll, true);
});
