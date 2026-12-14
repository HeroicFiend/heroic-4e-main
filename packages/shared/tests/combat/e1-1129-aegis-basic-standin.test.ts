/**
 * Lane E1 (after 0.8.361) — tracker 9roZh1E4 (L15): "Aegis of assault doesn't give the
 * option to use eldritch strike (which can be used as a MBA)."
 *
 * Prod text (heroic4e.com/api/entries, read Nov 29):
 *  - ID_FMP_POWER_3322 Aegis of Assault: "… you can use an immediate reaction to teleport to a square adjacent to the target
 *    and make a melee basic attack against it."
 *  - ID_FMP_POWER_7402 Eldritch Strike, Special: "This power counts as a melee basic attack." — compiled as a stand-in on any
 *    occasion (`basicSubstitute { melee, any }`).
 * Before: a trigger whose response is "a melee basic attack" (`then.usePower '$mba'` — Aegis of Assault, Combat Challenge, …)
 * always swung the printed melee basic attack; the opportunity attack's window and a granted basic attack's chooser offered
 * stand-ins, this one did not. Now the reaction window carries one more option per stand-in ("— with Eldritch Strike"), and
 * the answer makes the attack with that card.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/e1-1129-aegis-basic-standin.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, evs, mba, monster, monsterAttack, pc, runner, type Runner } from './harness.js';
import { classFeaturesFor } from '../../src/combat/featureOverrides.js';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import type { AbilityKey, Decision, PowerDef } from '../../src/combat/index.js';
import { basicStandIns } from '../../src/combat/engine/triggers.js';

const AB = { str: 12, con: 14, dex: 12, int: 18, wis: 10, cha: 16 } as Record<AbilityKey, number>;
const ELDRITCH_STRIKE: PowerDef = compilePcPower({
  id: 'ID_FMP_POWER_7402', name: 'Eldritch Strike', usage: 'At-Will', usageRaw: 'At-Will', actionType: 'Standard action', attackType: 'Melee weapon',
  rangeLine: 'Melee weapon', keywords: ['Arcane', 'Weapon'], className: 'Warlock', level: 1, target: 'One creature', attackLine: 'Charisma vs. AC',
  hitLine: '1[W] + Charisma modifier damage, and you slide the target 1 square.',
  specialLine: "When you take this power, you determine whether you use Charisma or Constitution for the power's attack roll and damage roll. This choice remains throughout the character's life. This power counts as a melee basic attack. You can choose this power instead of eldritch blast as the power associated with your Eldritch Blast class feature.",
  computedAttackBonus: 30, computedDamageExpression: '1d8+100', targetDefense: 'AC', type: 'Attack',
} as never, { level: 15, abilities: AB } as never).def;

function table(withStrike = true): Runner {
  const d = classFeaturesFor('swordmage', 15, ['Aegis of Assault'], { abilities: AB });
  const r = runner(encounter({ combatants: [
    pc('sm', { name: 'Aelric', className: 'swordmage', level: 15, abilities: AB, controller: 'player:u1', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, maxHp: 90,
      powers: [mba(30, '1d8+3', { id: 'mba-sm' }), ...(withStrike ? [ELDRITCH_STRIKE] : []), ...(d.powers ?? [])], triggers: d.triggers ?? [], features: d.features ?? [] }),
    pc('ftr', { name: 'Ally', pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 90, controller: 'player:u2' }),
    monster('orc', { name: 'Orc', pos: { x: 9, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 400, powers: [monsterAttack('Orc Axe', 40, 'ac', '1d6', { id: 'pw-orc' })] }),
  ], options: { autoPlayerReactions: false } }));
  r.start();
  assert.equal(r.turn(), 'sm');
  // The mark, set as the Aegis would set it (the card's own use is covered in phase3-marks).
  const orc = r.at('orc');
  orc.marks = { markedBy: 'sm', feature: 'aegisAssault', effectId: null };
  r.endTurn(); r.untilTurn('orc');
  return r;
}

function aegisWindow(r: Runner): Extract<Decision, { kind: 'reaction' }> {
  r.d20(19);
  r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orc', targetIds: ['ftr'] });
  const w = r.state.pendingDecisions.find(d => d.forId === 'sm' && d.kind === 'reaction') as Extract<Decision, { kind: 'reaction' }> | undefined;
  assert.ok(w, `a reaction window for the swordmage; pending: ${JSON.stringify(r.state.pendingDecisions.map(d => d.kind))}`);
  return w!;
}

describe('E1 — a trigger\'s "melee basic attack" may be made with a stand-in', () => {
  it('Eldritch Strike is a stand-in for the Aegis response; a card that is not one is not', () => {
    const d = classFeaturesFor('swordmage', 15, ['Aegis of Assault'], { abilities: AB });
    const trigger = d.triggers![0];
    assert.equal(trigger.then.usePower, '$mba');
    const r = table();
    assert.deepEqual(basicStandIns(r.at('sm'), trigger).map(p => p.name), ['Eldritch Strike']);
    const plain = table(false);
    assert.deepEqual(basicStandIns(plain.at('sm'), trigger), []);
  });

  it('the window offers the basic attack and "— with Eldritch Strike"', () => {
    const r = table();
    const w = aegisWindow(r);
    const aegis = w.options.filter(o => /Aegis of Assault/.test(o.label));
    assert.equal(aegis.length, 2, JSON.stringify(w.options));
    assert.equal(aegis[0].basicWith, undefined);
    assert.equal(aegis[1].basicWith, ELDRITCH_STRIKE.id);
    assert.match(aegis[1].label, /with Eldritch Strike$/);
  });

  it('answered "with Eldritch Strike": the swordmage teleports beside the orc and swings Eldritch Strike, not the basic attack', () => {
    const r = table();
    const w = aegisWindow(r);
    const opt = w.options.find(o => o.basicWith === ELDRITCH_STRIKE.id)!;
    r.d20(19);
    const events = r.do({ type: 'React', actorId: 'sm', decisionId: w.id, powerId: opt.powerId, basicWith: ELDRITCH_STRIKE.id });
    const sm = r.at('sm').pos; const orc = r.at('orc').pos;
    assert.equal(Math.max(Math.abs(sm.x - orc.x), Math.abs(sm.y - orc.y)) <= 1 || evs(events, 'ForcedMoved').length > 0, true, 'adjacent (or the strike slid the orc)');
    const used = evs(events, 'PowerUsed').filter(e => e.combatantId === 'sm').map(e => e.powerName);
    assert.ok(used.includes('Eldritch Strike'), used.join(', '));
    assert.ok(!used.includes('Melee Basic Attack'), used.join(', '));
  });

  it('answered plainly: the melee basic attack, as before', () => {
    const r = table();
    const w = aegisWindow(r);
    const opt = w.options.find(o => /Aegis of Assault/.test(o.label) && !o.basicWith)!;
    r.d20(19);
    const events = r.do({ type: 'React', actorId: 'sm', decisionId: w.id, powerId: opt.powerId });
    const used = evs(events, 'PowerUsed').filter(e => e.combatantId === 'sm').map(e => e.powerName);
    assert.ok(used.includes('Melee Basic Attack'), used.join(', '));
    assert.ok(!used.includes('Eldritch Strike'));
  });

  it('a window left unanswered makes the basic attack, as the automatic response always did', () => {
    const r = table();
    const w = aegisWindow(r);
    assert.equal(w.timeoutUses, w.options[0].powerId);
    r.d20(19);
    r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: w.id, choice: 'default' });
    assert.equal(r.state.pendingDecisions.some(d => d.id === w.id), false);
    assert.ok(r.at('orc').hp < 400, 'the basic attack was made');
  });

  it('with no stand-in on the bar the Aegis answers on its own, as before (no window)', () => {
    const r = table(false);
    r.d20(19);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orc', targetIds: ['ftr'] });
    assert.equal(r.state.pendingDecisions.length, 0);
    assert.ok(evs(events, 'PowerUsed').some(e => e.combatantId === 'sm' && e.powerName === 'Melee Basic Attack'));
  });

  it('a stand-in the window did not offer is not taken (the basic attack is)', () => {
    const r = table();
    const w = aegisWindow(r);
    const opt = w.options.find(o => /Aegis of Assault/.test(o.label) && !o.basicWith)!;
    r.d20(19);
    const events = r.do({ type: 'React', actorId: 'sm', decisionId: w.id, powerId: opt.powerId, basicWith: 'pw-nonesuch' });
    const used = evs(events, 'PowerUsed').filter(e => e.combatantId === 'sm').map(e => e.powerName);
    assert.ok(used.includes('Melee Basic Attack'), used.join(', '));
  });
});
