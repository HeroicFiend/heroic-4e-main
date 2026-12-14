/**
 * 0.8.348 (lane P-PRINT; 0.8.322, kwyWAabTjX4exMs1g7E9's second complaint — "rider lines vs folded totals
 * differ between swings"): a two-swing card with a once-per-turn rider (Two-Fanged Strike + Hunter's Quarry). The
 * engine pays the rider on the swing that earns it; the delve feed has to show the same thing — each swing's row
 * folds exactly the damage that swing dealt, the rider named, the base damage first, and the two rows read in the
 * same order whichever way the engine's events arrive.
 *
 * Drives the REAL `case 'AttackResolved':` and `case 'DamageApplied':` arms out of VttPage.vue (the way
 * delve-feed-roll-breakdown.test.ts and delve-feed-unattributed-damage.test.ts do) over the events the REAL engine
 * recorded for the attack, then the real `settleFeedResults`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  damageFate, damagePartsText, newFeedResult, noteDamageRoll, payRow, relineRoll, rowForDamage, settleFeedResults, type DamageRollPart, type FeedResult,
} from '../../packages/client/src/components/proving/engineUi.ts';
import { attackRollBreakdown } from '../../packages/client/src/utils/statBreakdowns.ts';
import type { PowerDef, TriggerDef } from '../../packages/shared/src/combat/types.ts';
import { encounter, evs, monster, pc, power, runner } from '../../packages/shared/tests/combat/harness.ts';

const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const script = vtt.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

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

const RESOLVED = caseArm(script, 'AttackResolved', 'const provingSeenAttacks');
const DAMAGE = caseArm(script, 'DamageApplied', 'const provingSeenAttacks');
const DEFENCE_WORD: Record<string, string> = { ac: 'AC', fort: 'Fortitude', ref: 'Reflex', will: 'Will' };
const NAMES: Record<string, string> = { ranger: 'Ranger', croc: 'Crocodile' };
const nameOf = (id: string) => NAMES[id] ?? id;

/** The feed over a batch of engine event bodies (AttackResolved + DamageApplied; everything else is not these arms'). */
function fold(bodies: Array<Record<string, unknown>>, power: string): Map<string, FeedResult> {
  const resolved = new Function('b', 'results', 'provingSeenAttacks', 'nameOf', 'DEFENCE_WORD', 'attackRollBreakdown',
    'groupFor', 'payRow', 'relineRoll', 'rowForDamage', 'sideOf', `switch (1) { case 1: {${RESOLVED}} }`);
  const damage = new Function('b', 'results', 'nameOf', 'provingSeenAttacks', 'groupFor', 'payRow', 'relineRoll', 'rowForDamage',
    'damageFate', 'sideOf', `switch (1) { case 1: {${DAMAGE}} }`);
  const results = new Map<string, FeedResult>();
  const groupFor = (key: string, title: string): FeedResult => results.get(key) ?? (results.set(key, newFeedResult(title)), results.get(key)!);
  const sideOf = (id: string) => (id === 'ranger' ? 'party' : 'foes');
  const seen = new Map<string, { attacker: string; power: string; targets: string[]; rolls?: DamageRollPart[] }>();
  for (const b of bodies) {
    // The RollMade arm's first line (asserted against the source below): a damage roll rides its swing.
    if (b.type === 'AttackDeclared') seen.set(b.attackId as string, { attacker: b.attackerId as string, power, targets: b.targetIds as string[] });
    if (b.type === 'RollMade' && b.kind === 'damage' && b.attackId) noteDamageRoll(seen.get(b.attackId as string), b.value as number, (b.label as string) ?? null);
    if (b.type === 'AttackResolved') {
      resolved(b, results, seen, nameOf, DEFENCE_WORD, attackRollBreakdown, groupFor, payRow, relineRoll, rowForDamage, sideOf);
    } else if (b.type === 'DamageApplied') {
      damage(b, results, nameOf, seen, groupFor, payRow, relineRoll, rowForDamage, damageFate, sideOf);
    }
  }
  return results;
}

const QUARRY: TriggerDef = { when: 'hit', filter: { oncePerTurn: true }, then: { extraDamage: { dice: '1d6', perTier: true } }, actionCost: 'none', auto: true, label: "Hunter's Quarry damage", feature: 'quarry' };
const twoFanged = (): PowerDef => power({
  id: 'two-fanged', name: 'Two-Fanged Strike', usage: { kind: 'encounter' }, keywords: ['martial', 'weapon'],
  area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy', attacksPerTarget: 2 },
  attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
  hit: [{ kind: 'damage', damage: { dice: '5', type: [] } }],
});

/** The recorded attack: both swings hit; base 5 each; the quarry's 1d6 (scripted 4) on the swing that earns it. */
function recorded(firstMisses = false) {
  const r = runner(encounter({ combatants: [
    pc('ranger', { className: 'ranger', triggers: [QUARRY], powers: [twoFanged()] }),
    monster('croc', { pos: { x: 3, y: 2, elev: 0 }, maxHp: 60, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
  ] }));
  r.start();
  r.do({ type: 'ApplyEffect', actorId: 'ranger', targetId: 'croc', effect: { kind: 'designate', which: 'quarry' } });
  r.d20(firstMisses ? 1 : 15, 15);
  r.die(6, 4, 2);
  const events = r.do({ type: 'Attack', actorId: 'ranger', powerId: 'two-fanged', targetIds: ['croc'] });
  return { events, hpLost: 60 - r.at('croc').hp };
}

test('the RollMade arm hands each damage roll to its swing', () => {
  const arm = caseArm(script, 'RollMade', 'const provingSeenAttacks');
  assert.match(arm, /if \(b\.kind === 'damage' && b\.attackId\) noteDamageRoll\(provingSeenAttacks\.get\(b\.attackId\), b\.value, b\.label \?\? null\);/);
  assert.ok(arm.indexOf('noteDamageRoll') < arm.indexOf('if (!concernsMe) break;'), 'noted for every seat, before the dice-tumble filter');
});

test("Two-Fanged Strike + Hunter's Quarry: each swing's row is the damage that swing dealt, the rider named, base first", () => {
  const { events, hpLost } = recorded();
  const bodies = events.map(e => e.body as unknown as Record<string, unknown>);
  const results = fold(bodies, 'Two-Fanged Strike');
  const { flash } = settleFeedResults(results, new Set(), nameOf);
  assert.equal(flash.length, 1, 'one attack, one result');
  const r = flash[0][1];
  assert.equal(r.rolls.length, 2);
  const [one, two] = r.rolls;
  // The engine: the first swing paid 5 + the quarry's 4 in ONE DamageApplied (9), the second 5.
  assert.equal(one.damage, 9);
  assert.equal(two.damage, 5);
  assert.equal((one.damage ?? 0) + (two.damage ?? 0), hpLost, 'the rows add up to what the crocodile lost');
  assert.deepEqual(one.damageParts, [5, 4], 'the folded 9 shown as the rolls it was made of, in rolled order');
  assert.equal(damagePartsText(one.damageParts, one.damageLabels, 'Two-Fanged Strike'), "5 + 4 Hunter's Quarry");
  assert.deepEqual(two.damageParts, [5]);
  assert.equal(r.lines[0], "Crocodile: HIT — 5 + 4 Hunter's Quarry = 9 dmg");
  assert.equal(r.lines[1], 'Crocodile: HIT — 5 dmg');
  assert.equal(r.lines.length, 2, 'no loose rider line beside the rows');
});

test('the quarry earned on the SECOND swing (the first misses) reads the same way on that swing', () => {
  const { events, hpLost } = recorded(true);
  const results = fold(events.map(e => e.body as unknown as Record<string, unknown>), 'Two-Fanged Strike');
  const r = settleFeedResults(results, new Set(), nameOf).flash[0][1];
  assert.equal(r.rolls[0].outcome, 'miss');
  assert.equal(r.rolls[0].damage, null);
  assert.equal(r.rolls[1].damage, hpLost);
  assert.equal(r.lines[1], `Crocodile: HIT — 5 + 4 Hunter's Quarry = ${hpLost} dmg`);
});

test('a payment that is not the sum of the rolls (resisted, halved) stays whole — never a part that did not land', () => {
  const r = newFeedResult('Ranger — Two-Fanged Strike');
  r.rolls.push({ target: 'Crocodile', targetId: 'croc', natural: 15, total: 35, vs: 'AC', defenceValue: 10, outcome: 'hit', damage: null, damageParts: [], damageLabels: [], damageType: null, fate: '', data: { total: 35, terms: [] } as never });
  r.lines.push('Crocodile: HIT');
  const atk: { rolls?: DamageRollPart[] } = {};
  noteDamageRoll(atk, 5, 'Two-Fanged Strike damage');
  noteDamageRoll(atk, 4, "Hunter's Quarry damage");
  payRow(r.rolls[0], 4, null, '', 'Two-Fanged Strike', atk.rolls); // resist 5
  relineRoll(r, r.rolls[0]);
  assert.deepEqual(r.rolls[0].damageParts, [4]);
  assert.equal(r.lines[0], 'Crocodile: HIT — 4 dmg');
  assert.deepEqual(atk.rolls, [], 'the rolls are spent with the payment either way');
  // A rider paid on its own afterwards (the older shape) still adds as its own named part.
  payRow(r.rolls[0], 3, null, '', "Hunter's Quarry");
  relineRoll(r, r.rolls[0]);
  assert.equal(r.lines[0], "Crocodile: HIT — 4 + 3 Hunter's Quarry = 7 dmg");
});

test('riders paid before their swing resolves are folded in the order they landed', () => {
  const r = newFeedResult('Ranger — Twin Strike');
  r.pending.push({ targetId: 'croc', amount: 2, type: null, fate: '', label: 'First rider' }, { targetId: 'croc', amount: 3, type: null, fate: '', label: 'Second rider' });
  const results = new Map([['atk-9', r]]);
  const resolved = new Function('b', 'results', 'provingSeenAttacks', 'nameOf', 'DEFENCE_WORD', 'attackRollBreakdown',
    'groupFor', 'payRow', 'relineRoll', 'rowForDamage', 'sideOf', `switch (1) { case 1: {${RESOLVED}} }`);
  resolved({ type: 'AttackResolved', attackId: 'atk-9', attackerId: 'ranger', targetId: 'croc', natural: 12, total: 20, vsDefense: 'ac', defenseValue: 10, outcome: 'hit', terms: [] },
    results, new Map([['atk-9', { attacker: 'ranger', power: 'Twin Strike', targets: ['croc'] }]]), nameOf, DEFENCE_WORD, attackRollBreakdown,
    (k: string) => results.get(k)!, payRow, relineRoll, rowForDamage, () => 'party');
  assert.deepEqual(r.rolls[0].damageLabels, ['First rider', 'Second rider']);
  assert.equal(r.lines[0], 'Crocodile: HIT — 2 First rider + 3 Second rider = 5 dmg');
  assert.equal(r.pending.length, 0);
});
