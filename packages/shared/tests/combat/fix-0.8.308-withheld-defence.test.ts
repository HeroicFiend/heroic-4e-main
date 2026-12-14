/**
 * x0AMu1rdl0YRm3GoLaqX: "the target AC says 0 on the toast despite
 * being fully revealed in the log."
 *
 * The seats' feed withholds a monster's defence — that part is the rule (§3.16). It
 * withheld it by writing `defenseValue: 0`, and 0 is a number no reader can tell from a
 * real defence, so the delve's attack banner printed "vs AC 0" while the session log,
 * which reads the UNREDACTED stream, showed the true 19. The marker is negative now,
 * the same way this file already marks a hit-point total a seat may not read
 * (`hpAfter: -1`).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redactEventForSide, DEFENSE_WITHHELD } from '../../src/combat/redact.js';
import type { EncounterEvent, EncounterEventBody, EncounterState } from '../../src/combat/types.js';

function combatant(id: string, side: 'party' | 'enemy') {
  return {
    id, name: id, side, kind: side === 'party' ? 'pc' : 'monster',
    status: { seenBy: ['party', 'enemy'], hidden: false, dead: false, removed: false },
  } as unknown as EncounterState['combatants'][string];
}

const state = {
  combatants: { hero: combatant('hero', 'party'), foe: combatant('foe', 'enemy') },
  objects: {},
} as unknown as EncounterState;

const resolved = (targetId: string): EncounterEvent => ({
  seq: 1, round: 2,
  body: {
    type: 'AttackResolved', attackId: 'atk-1', attackerId: targetId === 'foe' ? 'hero' : 'foe',
    targetId, powerId: 'mba', natural: 8, total: 20, vsDefense: 'ac', defenseValue: 19,
    outcome: 'hit', ca: false, terms: [{ label: 'Melee Basic Attack', value: 12, type: 'base' }],
    defenseTerms: [{ label: 'AC', value: 19, type: 'base' }],
  } as unknown as EncounterEventBody,
} as EncounterEvent);

test('a monster defence is withheld from the party feed as a negative marker, never as 0', () => {
  const out = redactEventForSide(state, resolved('foe'), 'party')!;
  const b = out.body as Extract<EncounterEventBody, { type: 'AttackResolved' }>;
  assert.equal(b.defenseValue, DEFENSE_WITHHELD, 'the marker says "withheld", not "AC 0"');
  assert.ok(DEFENSE_WITHHELD < 0, 'and no creature in 4e defends on a number a reader could confuse with it');
  assert.deepEqual(b.defenseTerms, [], 'the terms behind it go too');
  assert.equal(b.total, 20, 'the roll itself is untouched — the table hears that');
  assert.equal(b.outcome, 'hit');
});

test("the party's own defence is not withheld from the party", () => {
  const out = redactEventForSide(state, resolved('hero'), 'party')!;
  const b = out.body as Extract<EncounterEventBody, { type: 'AttackResolved' }>;
  assert.equal(b.defenseValue, 19, 'a hero knows its own AC');
  assert.equal(b.defenseTerms.length, 1);
});

test('the DM side keeps the number it is entitled to', () => {
  const out = redactEventForSide(state, resolved('foe'), 'enemy')!;
  const b = out.body as Extract<EncounterEventBody, { type: 'AttackResolved' }>;
  assert.equal(b.defenseValue, 19);
});
