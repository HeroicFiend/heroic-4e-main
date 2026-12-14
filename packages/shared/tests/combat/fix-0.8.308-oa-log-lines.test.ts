/**
 * The delve's event log, for the bug wave of 2026-09-19.
 *
 * f50b6FAzLoPcBgOxRjCN: "an enemy will do
 * something that provokes an attack of opportunity. I take it and do damage but they
 * also do damage back and die. None of those attacks show up in the session log."
 *
 * Three things were wrong in that record, and none of them was a dropped event:
 *
 *   1. `OATaken` minted `oa:<taker>:<mover>` while the attack it announced took the
 *      next `atk-N`, so the two never shared a group. The log's "Opportunity attack: "
 *      prefix (`attackNamePrefix`, ticket mvcMSbNp) has therefore never fired for a real
 *      opportunity attack — every one read as an ordinary attack, with a loose
 *      "takes an opportunity attack on X" note beside it.
 *   2. The attacker's own rider drawback (Vicious Assault costs its user hit points)
 *      arrived inside the attack's group and became a second "TARGET" of the swing. On
 *      screen that is the enemy hitting back, which is exactly how the reporter read it.
 *   3. A 3-point necrotic lifesteal rider put its damage TYPE on the 24 points it rode
 *      along with.
 *
 * OqyqL5Df6erPDxmD7xON (same reporter): "the last attack (including the second attack of
 * twin strike) that clears a room doesn't write to combat log". Two swings at one target
 * folded into ONE row that kept the FIRST outcome and the SUM of the damage, so a
 * miss-then-hit read "misses ... — 9 damage" and the swing that finished the room had no
 * line of its own. One row per resolution now.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { combatLogFromEvents, attackNamePrefix, combatLogHeadline } from '../../src/combat/logEntries.js';
import type { EncounterEvent, EncounterEventBody, EncounterState } from '../../src/combat/types.js';

// ── A two-creature state, hand-built: this file tests the PROJECTION, not the engine ──

function combatant(id: string, name: string, side: 'party' | 'enemy', kind: 'pc' | 'monster') {
  return {
    id, name, side, kind,
    status: { seenBy: ['party', 'enemy'], hidden: false, dead: false, removed: false, dying: false, stable: false, deathFailures: 0, alerted: true },
    powers: [], marks: {}, conditions: [], history: {}, usage: {}, actions: {},
  } as unknown as EncounterState['combatants'][string];
}

const state = {
  combatants: {
    hero: combatant('hero', 'Thri-Kreen Barbarian', 'party', 'pc'),
    foe: combatant('foe', 'Captain Ralfine Tancred', 'enemy', 'monster'),
    foe2: combatant('foe2', 'Human Prowler', 'enemy', 'monster'),
  },
  objects: {},
  conjurations: [],
} as unknown as EncounterState;

let seq = 0;
const ev = (body: EncounterEventBody): EncounterEvent => ({ seq: ++seq, round: 2, body } as EncounterEvent);

const intake = { initial: 0, tempAbsorbed: 0, resisted: 0, vulnerable: 0, halved: 0 };
const damage = (over: Record<string, unknown>): EncounterEventBody => ({
  type: 'DamageApplied', attackId: 'atk-o', targetId: 'foe', sourceId: 'hero', amount: 3, damageType: [],
  intake: { ...intake }, hpAfter: 10, tempAfter: 0, bloodied: false, dropped: false,
  ...over,
} as unknown as EncounterEventBody);

const resolved = (over: Record<string, unknown>): EncounterEventBody => ({
  type: 'AttackResolved', attackId: 'atk-o', attackerId: 'hero', targetId: 'foe', powerId: 'mba',
  natural: 8, total: 20, vsDefense: 'ac', defenseValue: 19, outcome: 'hit', ca: false,
  terms: [{ label: 'Melee Basic Attack', value: 11, type: 'base' }], defenseTerms: [],
  ...over,
} as unknown as EncounterEventBody);

// ── 1. the opportunity-attack prefix ────────────────────────────────────────────────

test('an OATaken that shares the attack id names the entry an opportunity attack', () => {
  const drafts = combatLogFromEvents(state, [
    ev({ type: 'OATaken', attackerId: 'hero', targetId: 'foe', attackId: 'atk-o' } as EncounterEventBody),
    ev({ type: 'AttackDeclared', attackId: 'atk-o', attackerId: 'hero', powerId: 'mba', powerName: 'Melee Basic Attack', targetIds: ['foe'], kind: 'melee', vs: 'ac' } as unknown as EncounterEventBody),
    ev(resolved({})),
    ev(damage({ amount: 18, killed: true, dropped: true, hpAfter: -8, label: 'Melee Basic Attack' })),
  ]);
  const power = drafts.filter(d => d.entry.kind === 'power');
  assert.equal(power.length, 1, 'the OA is one entry, not an entry plus a loose note');
  assert.equal(power[0].entry.power!.name, 'Opportunity attack: Melee Basic Attack');
  assert.equal(power[0].entry.targets![0].outcome, 'hit');
  assert.equal(power[0].entry.targets![0].damage!.total, 18);
});

test('the prefix rule itself is unchanged for a card whose own action is immediate', () => {
  assert.equal(attackNamePrefix([{ type: 'OATaken' } as EncounterEventBody], null), 'Opportunity attack: ');
  assert.equal(attackNamePrefix([], { action: 'immediateInterrupt' } as never), 'Immediate interrupt: ');
  assert.equal(attackNamePrefix([], { action: 'standard' } as never), '');
});

// ── 2. the attacker is not a target of its own attack ───────────────────────────────

test('a rider that costs the attacker hit points gets its own line, not a target row', () => {
  const drafts = combatLogFromEvents(state, [
    ev({ type: 'AttackDeclared', attackId: 'atk-o', attackerId: 'hero', powerId: 'mba', powerName: 'Melee Basic Attack', targetIds: ['foe'], kind: 'melee', vs: 'ac' } as unknown as EncounterEventBody),
    // Vicious Assault: the rage drawback lands before the swing resolves.
    ev(damage({ targetId: 'hero', amount: 11, label: 'Vicious Assault', hpAfter: 39 })),
    ev(resolved({})),
    ev(damage({ amount: 18, killed: true, dropped: true, hpAfter: -8, label: 'Melee Basic Attack' })),
  ]);
  const power = drafts.find(d => d.entry.kind === 'power')!;
  const names = (power.entry.targets ?? []).map(t => t.name);
  assert.deepEqual(names, ['Captain Ralfine Tancred'], 'the attacker is not a target of its own swing');
  const own = drafts.find(d => d.entry.kind === 'damage' || d.entry.power?.name === 'Vicious Assault');
  assert.ok(own, 'the drawback is still in the log — under its own name');
  assert.equal(own!.entry.targets![0].name, 'Thri-Kreen Barbarian');
  assert.equal(own!.entry.targets![0].damage!.total, 11);
});

// ── 3. a rider does not name the damage it rode along with ──────────────────────────

test('a row whose damage is mixed names no type at all', () => {
  const drafts = combatLogFromEvents(state, [
    ev({ type: 'AttackDeclared', attackId: 'atk-o', attackerId: 'hero', powerId: 'mba', powerName: 'Melee Basic Attack', targetIds: ['foe'], kind: 'melee', vs: 'ac' } as unknown as EncounterEventBody),
    ev(damage({ amount: 3, damageType: ['necrotic'], label: 'Lifestealer Weapon +1' })),
    ev(resolved({})),
    ev(damage({ amount: 18, killed: true, dropped: true, hpAfter: -8 })),
  ]);
  const t = drafts.find(d => d.entry.kind === 'power')!.entry.targets![0];
  assert.equal(t.damage!.total, 21, 'every point still counts');
  assert.equal(t.damage!.type, null, '18 untyped + 3 necrotic is not "necrotic"');
});

test('a row whose damage is all one type keeps it', () => {
  const drafts = combatLogFromEvents(state, [
    ev({ type: 'AttackDeclared', attackId: 'atk-f', attackerId: 'hero', powerId: 'mba', powerName: 'Flame Blade', targetIds: ['foe'], kind: 'melee', vs: 'ac' } as unknown as EncounterEventBody),
    ev(resolved({ attackId: 'atk-f' })),
    ev(damage({ attackId: 'atk-f', amount: 9, damageType: ['fire'] })),
    ev(damage({ attackId: 'atk-f', amount: 2, damageType: ['fire'] })),
  ]);
  const t = drafts.find(d => d.entry.kind === 'power')!.entry.targets![0];
  assert.equal(t.damage!.total, 11);
  assert.equal(t.damage!.type, 'fire');
});

// ── 4. one row per resolution (twin strike) ─────────────────────────────────────────

test('two swings at one target are two rows, each with its own verdict and damage', () => {
  const drafts = combatLogFromEvents(state, [
    ev({ type: 'AttackDeclared', attackId: 'atk-t', attackerId: 'hero', powerId: 'twin', powerName: 'Twin Strike', targetIds: ['foe'], kind: 'ranged', vs: 'ac' } as unknown as EncounterEventBody),
    ev(resolved({ attackId: 'atk-t', outcome: 'miss', natural: 3, total: 12 })),
    ev(resolved({ attackId: 'atk-t', outcome: 'hit', natural: 17, total: 26 })),
    ev(damage({ attackId: 'atk-t', amount: 9, killed: true, dropped: true, hpAfter: -2 })),
  ]);
  const entry = drafts.find(d => d.entry.kind === 'power')!.entry;
  assert.equal(entry.targets!.length, 2, 'one row per swing, not one row per creature');
  assert.equal(entry.targets![0].outcome, 'miss');
  assert.equal(entry.targets![0].damage, null, 'the swing that missed carries nothing');
  assert.equal(entry.targets![1].outcome, 'hit');
  assert.equal(entry.targets![1].damage!.total, 9, 'the swing that finished the room carries its own damage');
  // The headline counts CREATURES, not rows, so the name does not fall off it.
  assert.equal(combatLogHeadline(entry),
    'Thri-Kreen Barbarian uses Twin Strike → Captain Ralfine Tancred (1 hit, 1 miss) — 9 damage');
});

test('two targets still get one row each', () => {
  const drafts = combatLogFromEvents(state, [
    ev({ type: 'AttackDeclared', attackId: 'atk-b', attackerId: 'hero', powerId: 'burst', powerName: 'Sweeping Blow', targetIds: ['foe', 'foe2'], kind: 'melee', vs: 'ac' } as unknown as EncounterEventBody),
    ev(resolved({ attackId: 'atk-b', targetId: 'foe' })),
    ev(resolved({ attackId: 'atk-b', targetId: 'foe2', outcome: 'miss' })),
    ev(damage({ attackId: 'atk-b', targetId: 'foe', amount: 7 })),
  ]);
  const entry = drafts.find(d => d.entry.kind === 'power')!.entry;
  assert.deepEqual(entry.targets!.map(t => [t.name, t.outcome, t.damage?.total ?? null]), [
    ['Captain Ralfine Tancred', 'hit', 7],
    ['Human Prowler', 'miss', null],
  ]);
});
