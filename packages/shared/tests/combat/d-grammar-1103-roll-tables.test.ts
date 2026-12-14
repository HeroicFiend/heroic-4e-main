/**
 * 0.8.348 — lane D-GRAMMAR item 7: the silent "roll a d…" cards.
 *
 * Prod ID_FMP_POWER_4861 (Persistent Frenzy, Frenzied Berserker, Encounter, Close burst 1): Special "If you use this power
 *   while you are raging, roll a d20. On a 10 or higher, you retain the use of this power." — compiled to nothing, said nothing.
 * Prod ID_FMP_POWER_16263 (Tentacles of Cryonax, Warlock Daily): "Sustain Minor: Roll a d6. On a 1, remove one tentacle. …"
 *   — a sustain line's roll, which the engine has no effect list for: said now.
 * Prod ID_FMP_POWER_13737 (Tangled Fate, Dark Star Daily): Effect "Roll a d6. The next time the target makes an attack roll …,
 *   you can add or subtract the number …" — a rowless table that was not said.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-grammar-1103-roll-tables.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, monster, pc, power, runner } from './harness.js';
import type { Effect } from '../../src/combat/index.js';
import { compileCard } from './d-grammar-1103-kit.js';

const FRENZY = compileCard({
  id: 'ID_FMP_POWER_4861', name: 'Persistent Frenzy', usage: 'Encounter', action: 'Standard action', attackType: 'Close burst 1', keywords: 'Primal, Weapon', className: 'Frenzied Berserker',
  Target: 'Each creature in burst you can see', Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage.',
  Special: 'If you use this power while you are raging, roll a d20. On a 10 or higher, you retain the use of this power.',
}).def;
const TENTACLES = compileCard({
  id: 'ID_FMP_POWER_16263', name: 'Tentacles of Cryonax', usage: 'Daily', action: 'Standard Action', attackType: 'Close burst 10', keywords: 'Arcane, Cold, Conjuration, Elemental', className: 'Warlock',
  Effect: 'You conjure two icy tentacles, each in an unoccupied square in the burst. The tentacles persist until the end of your next turn. Each creature other than you that starts its turn adjacent to a tentacle takes 5 cold damage, and it is slowed until the end of its next turn. While a tentacle persists, you can use the secondary power through it.',
  'Sustain Minor': 'Sustain Minor: Roll a d6. On a 1, remove one tentacle. On a 6, add one tentacle to an unoccupied square within 10 squares of you. If you have one or more tentacles remaining, the effect persists until the end of your next turn. Otherwise, the effect ends.',
});
const TANGLED = compileCard({
  id: 'ID_FMP_POWER_13737', name: 'Tangled Fate', usage: 'Daily', action: 'No Action', attackType: 'Ranged 5', keywords: 'Conjuration', className: 'Dark Star',
  Target: 'One creature', Trigger: 'You use your memory of a thousand lifetimes power.',
  Effect: 'Roll a d6. The next time the target makes an attack roll, ability check, skill check, or saving throw, you can add or subtract the number to or from the result as a free action.',
});

const RAGE = power({ id: 'pw-rage', name: 'Test Rage', kind: 'utility', action: 'minor', usage: { kind: 'atWill' }, keywords: ['rage'], area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  effect: [{ kind: 'stance', label: 'test rage', modifiers: [], form: 'rage' }] });

function fight() {
  const r = runner(encounter({ combatants: [
    pc('zerk', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [FRENZY, RAGE], level: 11 }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 300 }),
  ] }));
  r.start();
  return r;
}
const rollsOf = (r: ReturnType<typeof fight>, label: string) => r.log.filter(e => e.body.type === 'RollMade' && (e.body as { label?: string }).label === label);
const notes = (r: ReturnType<typeof fight>) => r.log.flatMap(e => e.body.type === 'NotAutomated' ? [e.body.text] : e.body.type === 'Note' ? [(e.body as { text: string }).text] : []);

describe('D-GRAMMAR #7 — a roll on a line the grammar did not walk is made or said', () => {
  it('Persistent Frenzy: the raging Special is a d20 table behind the rage; nothing noted', () => {
    const gate = FRENZY.effect.find(e => e.kind === 'when') as Extract<Effect, { kind: 'when' }>;
    assert.deepEqual(gate.predicate, { kind: 'self.stance', form: 'rage' });
    const table = gate.then[0] as Extract<Effect, { kind: 'rollTable' }>;
    assert.equal(table.die, 'd20');
    // 0.8.351 (O-GRAMMAR-A item 9): the row keeps the use (it was said by hand in 0.8.348).
    assert.deepEqual(table.rows, [{ min: 10, max: 20, text: 'you retain the use of this power', effects: [{ kind: 'regainPower', which: 'this', who: 'self' }] }]);
    assert.equal(table.elseNothing, true);
    assert.ok(!(FRENZY.notAutomated ?? []).some(n => /roll a d20/i.test(n)));
  });

  it('used while raging, the d20 is rolled and the log says what it means; not raging, no roll', () => {
    const calm = fight();
    calm.d20(15);
    calm.do({ type: 'UsePower', actorId: 'zerk', powerId: FRENZY.id });
    assert.equal(rollsOf(calm, 'Persistent Frenzy').filter(e => (e.body as { expr?: string }).expr === 'd20').length, 0, 'no rage, no roll');

    const r = fight();
    r.do({ type: 'UsePower', actorId: 'zerk', powerId: RAGE.id });
    r.d20(15).die(20, 12);
    r.do({ type: 'UsePower', actorId: 'zerk', powerId: FRENZY.id });
    assert.ok(notes(r).some(t => /Persistent Frenzy — d20 rolled 12: you retain the use of this power/.test(t)), JSON.stringify(notes(r)));
    // 0.8.351 (O-GRAMMAR-A item 9): the use is kept — the encounter power is not spent.
    assert.equal(r.state.combatants.zerk.powers.find(p => p.def.id === FRENZY.id)!.expended, false);
    assert.ok(r.log.some(e => e.body.type === 'PowerRecharged'));
  });

  it('a threshold table says "nothing happens" below its row', () => {
    const r = fight();
    r.do({ type: 'UsePower', actorId: 'zerk', powerId: RAGE.id });
    r.d20(15).die(20, 4);
    r.do({ type: 'UsePower', actorId: 'zerk', powerId: FRENZY.id });
    assert.ok(notes(r).some(t => /d20 rolled 4: nothing happens/.test(t)), JSON.stringify(notes(r)));
  });

  it('a Sustain line\'s roll is said (Tentacles of Cryonax); a rowless table is said (Tangled Fate)', () => {
    // 0.8.351 (O-CONJ-B): the Tentacles' d6 sustain is the engine's now (`sustainRoll`: a 1 removes a tentacle, a 6 adds
    // one), so it no longer stands as a note.
    assert.ok(!TENTACLES.notAutomated.some(n => /^Sustain: .*Roll a d6/.test(n)), JSON.stringify(TENTACLES.notAutomated));
    const cj = TENTACLES.def.effect.find(e => e.kind === 'conjure') as { sustainRoll?: unknown } | undefined;
    assert.deepEqual(cj?.sustainRoll, { die: 6, removeOn: [1], addOn: [6], addRange: 10 });
    assert.ok(TANGLED.notAutomated.some(n => /a d6 is rolled here/.test(n)), JSON.stringify(TANGLED.notAutomated));
  });
});
