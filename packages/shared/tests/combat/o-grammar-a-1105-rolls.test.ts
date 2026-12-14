/**
 * 0.8.351 — lane O-GRAMMAR-A items 6 and 7: the silent roll cards, and rows of tables inside granted triggers.
 *
 * Prod text (heroic4e.com/api/entries/<id> and the 5433 mirror, read Nov 5):
 * - ID_FMP_POWER_5161 Form of the Displacer Beast (Warden Attack 25): "… While you are in this form, roll a d20 whenever a melee
 *   attack hits you. On a roll of 10 or higher, you take half damage from the attack." — an empty d20 table, by hand.
 * - ID_TIV_POWER_DRAGON_414-3-2 The Die Is Cast: Trigger "You roll a d20 and dislike the result."; Effect "Add 1d10 to the roll,
 *   and then subtract 1d4 from the roll." — two notes, the roll never named.
 * - ID_FMP_POWER_5685 Arrow of Ill Omen, ID_FMP_POWER_9809 Inevitable Winter, ID_FMP_POWER_13880 Shade Twin, ID_FMP_POWER_13896
 *   Shadow Mire — their roll sentence was never said (the rest was notes).
 * - ID_FMP_POWER_13967 Dark Invocation: "… when any enemy targets you with a melee or a ranged attack, roll a d20. On a 10 or
 *   higher, you gain total concealment against that attack. On a 1 or 2, the enemy gains a +10 power bonus … and you are
 *   weakened until the end of your next turn. Otherwise, the attack is resolved as normal." — WRONG before: the weakened
 *   landed on the user at once, on the use; the table had no rows.
 * - ID_FMP_POWER_2990 Words of Protective Fate: "If you roll a 10 or higher, the attack hits but is not a critical hit." — a note.
 * - ID_FMP_POWER_2971 Satire of Fortune: "… you roll a d20 and replace the ally's attack roll with yours." — a rowless table.
 * - ID_FMP_POWER_2946 Prophesied Strike: "… the attacker rolls a d20 twice and uses either result." — three grants rolling a d20
 *   into "no row covers"; now the sentence is said by hand.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-grammar-a-1105-rolls.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, monster, pc, runner, monsterAttack } from './harness.js';
import type { Effect } from '../../src/combat/index.js';
import { compileCard } from './d-grammar-1103-kit.js';

const FORM = compileCard({
  id: 'ID_FMP_POWER_5161', name: 'Form of the Displacer Beast', usage: 'Daily', action: 'Minor Action', attackType: 'Personal', keywords: 'Polymorph, Primal',
  Effect: 'You assume the guardian form of the displacer beast until the end of the encounter. While you are in this form, roll a d20 whenever a melee attack hits you. On a roll of 10 or higher, you take half damage from the attack.',
});
const DIE = compileCard({
  id: 'ID_TIV_POWER_DRAGON_414-3-2', name: 'The Die Is Cast', usage: 'Encounter', action: 'Free Action', attackType: 'Personal', keywords: '',
  Trigger: 'You roll a d20 and dislike the result.', Effect: 'Add 1d10 to the roll, and then subtract 1d4 from the roll.',
});
const DARK = compileCard({
  id: 'ID_FMP_POWER_13967', name: 'Dark Invocation', usage: 'Daily', action: 'Minor Action', attackType: 'Personal', keywords: 'Arcane, Shadow',
  Effect: "Until the end of the encounter, when any enemy targets you with a melee or a ranged attack, roll a d20. On a 10 or higher, you gain total concealment against that attack. On a 1 or 2, the enemy gains a +10 power bonus to the attack's damage roll (if any) against you, and you are weakened until the end of your next turn. Otherwise, the attack is resolved as normal.",
});
const WORDS = compileCard({
  id: 'ID_FMP_POWER_2990', name: 'Words of Protective Fate', usage: 'Daily', action: 'Minor Action', attackType: 'Close burst 10', keywords: 'Arcane', Target: 'You and each ally in burst',
  Effect: 'Until the end of the encounter, whenever a critical hit is scored on the target, you roll a d20. If you roll a 10 or higher, the attack hits but is not a critical hit.',
});
const SATIRE = compileCard({
  id: 'ID_FMP_POWER_2971', name: 'Satire of Fortune', usage: 'Daily', action: 'Standard action', attackType: 'Ranged 10', keywords: 'Arcane, Implement, Psychic',
  Target: 'One creature', Attack: 'Charisma vs. Will', Hit: '2d8 + Charisma modifier psychic damage.', Miss: 'Half damage.',
  Effect: "The next time an ally misses the target with an attack during this encounter, you roll a d20 and replace the ally's attack roll with yours.",
});
const PROPHESIED = compileCard({
  id: 'ID_FMP_POWER_2946', name: 'Prophesied Strike', usage: 'Encounter', action: 'Standard action', attackType: 'Ranged weapon', keywords: 'Arcane, Weapon',
  Target: 'One creature', Attack: 'Charisma vs. AC', Hit: '1[W] + Charisma modifier damage. The next time you or an ally attacks the target before the end of your next turn, the attacker rolls a d20 twice and uses either result.',
});
const SILENT = [
  compileCard({ id: 'ID_FMP_POWER_5685', name: 'Arrow of Ill Omen', usage: 'Daily', action: 'Standard action', attackType: 'Ranged weapon', keywords: 'Arcane, Weapon', Target: 'One creature', Attack: 'Charisma vs. AC', Hit: '2[W] + Charisma modifier damage.', Miss: 'Half damage.',
    Effect: 'Choose an ally within 10 squares of you. Until the end of the encounter, when that ally hits the target but does not score a critical hit, you roll a d20. If you roll a 15 or higher, that attack becomes a critical hit, and this effect ends.' }),
  compileCard({ id: 'ID_FMP_POWER_9809', name: 'Inevitable Winter', usage: 'Daily', action: 'Standard action', attackType: 'Ranged 10', keywords: 'Implement, Primal', Target: 'One creature', Attack: 'Wisdom vs. Will', Hit: '3d10 + Wisdom modifier damage.', Miss: 'Half damage.',
    Effect: "When the target saves against any effect, you can roll a d20. If your roll is higher than the target's save, the target instead fails the saving throw (save ends)." }),
  compileCard({ id: 'ID_FMP_POWER_13896', name: 'Shadow Mire', usage: 'Daily', action: 'Standard Action', attackType: 'Area burst 2 within 20 squares', keywords: 'Arcane, Implement, Necrotic, Shadow, Zone', Target: 'Each enemy in the burst', Attack: 'Charisma vs. Reflex',
    Hit: '3d8 + Charisma modifier necrotic damage, and the target is slowed (save ends).', Miss: 'Half damage, and the target is slowed (save ends).',
    Effect: 'The burst creates a zone that lasts until the end of the encounter. Any creature that tries to leave the zone must roll a d20. On a 10 or higher, it cannot leave the zone during its current turn and its movement ends. Any creature that ends its turn in the zone takes 10 necrotic damage.' }),
];
const grantOf = (list: Effect[]) => list.find(e => e.kind === 'grantTrigger') as Extract<Effect, { kind: 'grantTrigger' }>;
const tableIn = (g: Extract<Effect, { kind: 'grantTrigger' }>) => g.trigger.then.effects!.find(e => e.kind === 'rollTable') as Extract<Effect, { kind: 'rollTable' }>;

describe('O-GRAMMAR-A #6 — the silent roll cards roll and log', () => {
  it('Form of the Displacer Beast: a d20 on each melee hit, half damage on 10+, for as long as the form lasts', () => {
    const g = grantOf(FORM.def.effect);
    assert.equal(g.duration, 'stance');
    assert.deepEqual(g.trigger.chance, { die: 'd20', min: 10, text: 'you take half damage from the attack' });
    assert.equal(g.trigger.then.halveDamage, true);
    assert.deepEqual(FORM.notAutomated, []);
  });

  it('Form of the Displacer Beast in play: a 14 halves the hit, a 3 does not; both rolls are logged', () => {
    const r = runner(encounter({ combatants: [
      pc('warden', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 200, powers: [FORM.def] }),
      monster('ogre', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200, powers: [monsterAttack('Club', 40, 'ac' as never, '20', { id: 'club' })] }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'warden', powerId: FORM.def.id });
    r.endTurn();
    const hp0 = r.at('warden').hp;
    r.d20(15).die(20, 14);
    r.do({ type: 'UsePower', actorId: 'ogre', powerId: 'club', targetIds: ['warden'] });
    assert.equal(hp0 - r.at('warden').hp, 10, 'half of 20');
    r.endTurn(); r.endTurn();
    const hp1 = r.at('warden').hp;
    r.d20(15).die(20, 3);
    r.do({ type: 'UsePower', actorId: 'ogre', powerId: 'club', targetIds: ['warden'] });
    assert.equal(hp1 - r.at('warden').hp, 20);
    const notes = r.log.flatMap(e => e.body.type === 'Note' ? [(e.body as { text: string }).text] : []);
    assert.ok(notes.some(t => /d20 rolled 14: you take half damage/.test(t)) && notes.some(t => /d20 rolled 3: nothing happens/.test(t)), JSON.stringify(notes));
  });

  it('The Die Is Cast: 1d10 − 1d4 added to the attack roll in its window; the other rolls are said', () => {
    assert.equal(DIE.def.trigger?.when, 'madeAttackRoll');
    assert.equal(DIE.def.trigger?.then.addToRollDice, '1d10-1d4');
    assert.deepEqual(DIE.notAutomated, ['a saving throw, a skill check or an ability check you dislike: add 1d10 and subtract 1d4 by hand (an attack roll is done for you)']);
  });

  // 0.8.351 (O-GRAMMAR-C item 3) — moved by design: Arrow of Ill Omen and Inevitable Winter are now rolled by the engine
  // (a `chanceMark` on the target — o-grammar-c-1105-rolled.test.ts); Shadow Mire's roll is still said by hand.
  it('Arrow of Ill Omen, Inevitable Winter, Shadow Mire: the roll is made by the engine or said with its sentence', () => {
    for (const c of SILENT) {
      // 0.8.353 (O-GRAMMAR-E item 3) — moved by design: Shadow Mire's roll is its zone's (`leaveHold`), made by the engine.
      const marked = [...c.def.effect, ...c.def.hit].some(e => (e.kind === 'affectedBy' && !!e.chanceMark) || (e.kind === 'choose' && e.then.some(x => x.kind === 'affectedBy' && !!x.chanceMark))
        || (e.kind === 'zone' && !!e.effects.leaveHold));
      assert.ok(marked || c.notAutomated.some(n => /\broll a d20\b.*by hand/i.test(n)), `${c.def.name}: ${JSON.stringify(c.notAutomated)}`);
    }
  });
});

describe('O-GRAMMAR-A #7 — rows of a table inside a granted trigger', () => {
  it('Dark Invocation: nothing lands on the use (the weakened was applied at once); both rows join the trigger\'s d20 table', () => {
    assert.ok(!DARK.def.effect.some(e => e.kind === 'condition'), JSON.stringify(DARK.def.effect));
    const t = tableIn(grantOf(DARK.def.effect));
    assert.deepEqual(t.rows.map(r => [r.min, r.max]), [[1, 2], [10, 20]]);
    assert.equal(t.elseNothing, true);
    // 0.8.353 (O-GRAMMAR-E item 1) — moved by design: both rows answer the attack (total concealment, +10 damage; the
    // weakened is the 1–2 row's own effect), so nothing is said by hand.
    assert.deepEqual(t.rows.map(r => r.answer), [{ damageBonus: 10 }, { totalConcealment: true }]);
    assert.equal(DARK.notAutomated.length, 0, JSON.stringify(DARK.notAutomated));
  });

  it('Dark Invocation in play: the enemy\'s attack rolls the d20 and the log says the row; nothing is applied by itself', () => {
    const r = runner(encounter({ combatants: [
      pc('hex', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 200, powers: [DARK.def] }),
      monster('ogre', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200, powers: [monsterAttack('Club', 40, 'ac' as never, '5', { id: 'club' })] }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hex', powerId: DARK.def.id });
    assert.ok(!r.at('hex').conditions.some(c => c.kind === 'weakened'));
    r.endTurn();
    r.die(20, 1).d20(15);
    r.do({ type: 'UsePower', actorId: 'ogre', powerId: 'club', targetIds: ['hex'] });
    const said = r.log.flatMap(e => e.body.type === 'Note' || e.body.type === 'NotAutomated' ? [(e.body as { text: string }).text] : []);
    assert.ok(said.some(t => /Dark Invocation — d20 rolled 1: the enemy gains a \+10/.test(t)), JSON.stringify(said));
  });

  it('Words of Protective Fate: "If you roll a 10 or higher, …" is the row of the critical-hit trigger\'s table', () => {
    const t = tableIn(grantOf(WORDS.def.effect));
    // 0.8.353 (O-GRAMMAR-E item 1) — moved by design: the row turns the crit into a normal hit (`answer.critToHit`).
    assert.deepEqual(t.rows, [{ min: 10, max: 20, text: 'the attack hits but is not a critical hit', answer: { critToHit: true } }]);
  });

  // 0.8.353 (O-GRAMMAR-E item 1) — moved by design: the user's d20 in place of the ally's die is a reroll of that roll.
  it("Satire of Fortune: the replacement is a reroll of the ally's missed roll; nothing said", () => {
    assert.deepEqual(grantOf(SATIRE.def.effect).trigger.then.effects, [{ kind: 'rerollAttack' }]);
    assert.deepEqual(SATIRE.notAutomated, []);
  });

  // 0.8.351 (O-GRAMMAR-C item 3) — moved by design: the sentence is read (`rollTwiceVs` on the target), nothing said.
  it('Prophesied Strike: no grant rolls a d20 into nothing; the next attack on the target rolls twice', () => {
    assert.ok(!PROPHESIED.def.hit.some(e => e.kind === 'grantTrigger'), JSON.stringify(PROPHESIED.def.hit));
    assert.ok(PROPHESIED.def.hit.some(e => e.kind === 'affectedBy' && !!e.chanceMark?.rollTwiceVs), JSON.stringify(PROPHESIED.def.hit));
    assert.deepEqual(PROPHESIED.notAutomated, []);
  });
});
