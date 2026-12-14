/**
 * 0.8.314 — "'charge' is expecting me to end next to exactly 1 enemy, won't let me charge an enemy
 * with another one adjacent to it."
 *
 * The rule never existed. The seat inferred the charge's target from the end square and refused the whole
 * charge when the guess was ambiguous — a standard action lost to two goblins standing shoulder to shoulder.
 * The engine rules against the target the command NAMES (pinned in
 * packages/shared/tests/combat/fix-0.8.314-charge-two-enemies.test.ts), so the seat now nominates every enemy
 * the end square could attack, proposes the charge against each, and asks when more than one is legal.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chargeTargetsBeside, offeredCharges } from '../../packages/client/src/components/proving/engineUi.js';

const read = (rel: string): string =>
  readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const vttScript = read('../../packages/client/src/pages/VttPage.vue').match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

const foe = (id: string, x: number, y: number, sizeCells = 1) => ({ id, name: id, pos: { x, y }, sizeCells });

test('every enemy the end square touches is a candidate, not just a lone one', () => {
  const foes = [foe('a', 8, 5), foe('b', 8, 6), foe('far', 8, 9)];
  const beside = chargeTargetsBeside({ x: 7, y: 5 }, foes, 1);
  assert.deepEqual(beside.map(f => f.id), ['a', 'b'], 'both neighbours survive; the distant one does not');
});

test('a lone enemy still comes back alone, and an empty landing comes back empty', () => {
  assert.deepEqual(chargeTargetsBeside({ x: 7, y: 5 }, [foe('a', 8, 5), foe('far', 2, 2)], 1).map(f => f.id), ['a']);
  assert.deepEqual(chargeTargetsBeside({ x: 0, y: 0 }, [foe('a', 8, 5)], 1), []);
});

test('a Large enemy is measured by its footprint, and reach offers the square beyond', () => {
  // A 2x2 ogre anchored at (8,5) fills (8,5)-(9,6); (7,6) is adjacent to it.
  assert.deepEqual(chargeTargetsBeside({ x: 7, y: 6 }, [foe('ogre', 8, 5, 2)], 1).map(f => f.id), ['ogre']);
  // Reach 2 (a longspear): an enemy one square further out is offered and the engine rules on it.
  const reachy = chargeTargetsBeside({ x: 6, y: 5 }, [foe('near', 7, 5), foe('spearRange', 8, 5)], 2);
  assert.deepEqual(reachy.map(f => f.id), ['near', 'spearRange'], 'adjacent first — a normal weapon only reaches it');
  assert.deepEqual(chargeTargetsBeside({ x: 6, y: 5 }, [foe('spearRange', 8, 5)], 1), [],
    'reach 1 never nominates the far square');
});

test('0.8.317: a ruling decides where there is one; an unanswered candidate keeps to adjacency', () => {
  const adj = new Set(['a', 'b']);
  const legal = { legal: true };
  const refused = { legal: false };
  // The host's engine (its own propose, or its answer to a guest's preview): legality alone decides — the reach-2
  // candidate the landing square is not next to is offered when the engine takes it.
  assert.deepEqual(offeredCharges([
    { foe: { id: 'a' }, leg: legal }, { foe: { id: 'b' }, leg: refused }, { foe: { id: 'spear' }, leg: legal },
  ], adj).map(t => t.foe.id), ['a', 'spear']);
  // A guest whose host did not answer: the seat keeps to the enemies it can judge itself.
  assert.deepEqual(offeredCharges([
    { foe: { id: 'a' }, leg: null }, { foe: { id: 'b' }, leg: null }, { foe: { id: 'spear' }, leg: null },
  ], adj).map(t => t.foe.id), ['a', 'b']);
  // Mixed: each candidate by its own answer.
  assert.deepEqual(offeredCharges([
    { foe: { id: 'a' }, leg: refused }, { foe: { id: 'b' }, leg: null },
  ], adj).map(t => t.foe.id), ['b']);
});

test('the seat proposes the charge against each candidate and asks between the legal ones', () => {
  const branch = vttScript.slice(vttScript.indexOf("if (moveMode.value === 'charge')"));
  const charge = branch.slice(0, branch.indexOf('return resC.accepted;'));
  // The "exactly one enemy" refusal is gone.
  assert.doesNotMatch(charge, /exactly one enemy/, 'no such rule: the engine judges the named target');
  assert.match(charge, /const foes = chargeTargetsBeside\(end,/);
  assert.match(charge, /if \(foes\.length === 0\) \{ toast\.warn\(`A charge must end next to an enemy\.\$\{CHARGE_WAY_OUT\}`\)/);
  // Each candidate is put to the engine; only the legal ones are offered. 0.8.317 (round 2): through
  // `previewRemote`, so a GUEST seat asks the host's engine instead of getting null from `propose` (the local
  // propose on the host) — the choosers run on the acting player's seat, not only the host's.
  assert.match(charge, /await engineClient\.previewRemote\(\{ type: 'Charge', actorId: me\.id, targetId: f\.id, path: steps \}\)/);
  assert.match(charge, /const ruled = tried\.some\(t => t\.leg !== null\)/);
  assert.match(charge, /let viable = offeredCharges\(tried, adjacent\);/,
    'a candidate the host did not answer for keeps to what the seat can judge itself');
  // 0.8.330 (rVbW4vGDYo5ojsYDCW32): a charge refused only for a hazard asks, and is proposed again accepted.
  assert.match(charge, /await provingConfirm\('Charge through the hazard\?'/);
  assert.match(charge, /path: steps, acceptHazard: true \}\)/);
  assert.match(charge, /\.\.\.\(acceptHazard \? \{ acceptHazard: true \} : \{\}\)/);
  assert.match(charge, /const adjacent = new Set\(chargeTargetsBeside\(end, foes, 1\)\.map\(f => f\.id\)\)/);
  assert.match(charge, /toast\.warn\(\(ruled \? chargeRefusal\(tried\.find\(t => t\.leg\)\?\.leg\?\.reasons\) : 'A charge must end next to an enemy\.'\) \+ CHARGE_WAY_OUT\)/,
    'when the host ruled, the engine says why in its own words; with no ruling the seat says the one thing it knows');
  assert.match(charge, /const legC = armedCard \|\| viable\.length > 1 \|\| teleportLeg \? await engineClient\.previewRemote\(charge\) : viable\[0\]\.leg;/,
    'the attack chooser reads the same ruling, asked again only after the target chooser was up (or for a Fey Charge, 0.8.362)');
  // 0.8.367 (lane C): the chooser moved to proving/chargePick.ts (the DM's charge of a creature asks the same).
  assert.match(charge, /const aimed = await chooseChargeTarget\(viable, me\.pos, provingConfirm\);/);
  assert.match(charge, /if \(!aimed\) return false;/, 'cancelling sends nothing');
  const pick = readFileSync('packages/client/src/proving/chargePick.ts', 'utf8');
  assert.match(pick, /await choose\('Charge which enemy\?'/);
  // Two of a kind are told apart by where they lie.
  assert.match(pick, /label: `\$\{t\.foe\.name\} \(\$\{cellBearing\(from, t\.foe\.pos\)\}\)`/);
  assert.match(charge, /targetId: aim\.id/, 'the named target is the one the seat picked');
  // And the attack chooser that 0.8.305 added still runs after it, on its own pick.
  assert.match(charge, /const options = legC\?\.preview\?\.chargeOptions \?\? \[\]/);
  assert.match(charge, /charge\.powerId = att\.powerId;/);
});
