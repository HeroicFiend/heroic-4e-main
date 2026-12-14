/**
 * 0.8.351 — lane O-GRAMMAR-C item 4: the 21 table rows O-GRAMMAR-A left by hand.
 *
 * Prod text (heroic4e.com/api/entries/<id>, read Nov 5):
 * - ID_FMP_POWER_16397 Seed of Chaos (Encounter, Free): Trigger "You or an ally you can see spends an action point to make an
 *   attack."; Effect "After the attack is resolved, roll a d6. The triggering character gains the resulting benefit. 1. The
 *   character gains a +2 power bonus to attack rolls until the end of your next turn. 2. Until the end of your next turn, the
 *   target of the attack takes 2 extra damage each time it is hit with an attack. 3. The creature gains a +2 power bonus to speed
 *   until the end of your next turn. 4. Until the end of your next turn, the target of the attack grants combat advantage. 5. The
 *   character can make a basic attack as a free action. 6. Until the end of your next turn, the target of the attack cannot
 *   shift." (the corpus counts its six rows twice: the Effect line and the trigger's response.)
 * - ID_FMP_POWER_16334 Elemental Transformation Secondary Power: Effect "Before the attack, roll a d10 to determine the attack's
 *   damage type: 1-2, acid; 3-4, cold; 5-6, fire; 7-8, lightning; or 9-10, thunder."; Hit "The effect is determined by the attack's
 *   damage type. Acid: 10 acid damage, and the target takes a -2 penalty to attack rolls until the end of your next turn. Cold: 10
 *   cold damage, and the target is immobilized until the end of your next turn. Fire: 10 fire damage, and ongoing 5 fire damage
 *   (save ends). Lightning: 10 lightning damage, and the target grants combat advantage until the end of your next turn. Thunder:
 *   10 thunder damage, and you push the target up to 3 squares." — WRONG before: every branch's rider on every hit, no damage.
 * - ID_FMP_POWER_4254 Caiphon's Hungry Mercy: Effect "You and each ally in burst can spend a healing surge to recover a power.
 *   Each of you choosing to do so rolls a d6. On a roll of 1–5, the power recovered is an encounter power. On a roll of 6, the
 *   power recovered is a daily power." — WRONG before: everyone in the burst HEALED a surge's worth.
 * - ID_TIV_POWER_DRAGON_MAGAZINE_414-10-1 Modron Toy Utility 1: "After the portal closes, the DM rolls a d20. On a roll of 15 or
 *   higher, time flows quickly …" — the DM's roll about a pocket dimension's time, not a combat result.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-grammar-c-1105-rows.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, mba, monster, pc, power, runner, type Runner } from './harness.js';
import type { Effect, PowerDef } from '../../src/combat/index.js';
import { compileCard } from './d-grammar-1103-kit.js';

const SEED = compileCard({
  id: 'ID_FMP_POWER_16397', name: 'Seed of Chaos', usage: 'Encounter', action: 'Free Action', attackType: 'Ranged sight', keywords: 'Elemental',
  Trigger: 'You or an ally you can see spends an action point to make an attack.',
  Effect: 'After the attack is resolved, roll a d6. The triggering character gains the resulting benefit. 1. The character gains a +2 power bonus to attack rolls until the end of your next turn. 2. Until the end of your next turn, the target of the attack takes 2 extra damage each time it is hit with an attack. 3. The creature gains a +2 power bonus to speed until the end of your next turn. 4. Until the end of your next turn, the target of the attack grants combat advantage. 5. The character can make a basic attack as a free action. 6. Until the end of your next turn, the target of the attack cannot shift.',
});
const ELEMENTAL = compileCard({
  id: 'ID_FMP_POWER_16334', name: 'Elemental Transformation Secondary Power', usage: 'At-Will', action: 'Minor Action', attackType: 'Close burst 1', keywords: 'Arcane, Elemental, Implement, Varies',
  Target: 'Each creature in the burst', Attack: 'Charisma vs. Fortitude',
  Hit: "The effect is determined by the attack's damage type.\r\tAcid: 10 acid damage, and the target takes a -2 penalty to attack rolls until the end of your next turn.\r\tCold: 10 cold damage, and the target is immobilized until the end of your next turn.\r\tFire: 10 fire damage, and ongoing 5 fire damage (save ends).\r\tLightning: 10 lightning damage, and the target grants combat advantage until the end of your next turn.\r\tThunder: 10 thunder damage, and you push the target up to 3 squares.",
  Effect: "Before the attack, roll a d10 to determine the attack's damage type: 1-2, acid; 3-4, cold; 5-6, fire; 7-8, lightning; or 9-10, thunder.",
});
const MERCY = compileCard({
  id: 'ID_FMP_POWER_4254', name: "Caiphon's Hungry Mercy", usage: 'Daily', action: 'Minor Action', attackType: 'Close burst 5', keywords: 'Arcane',
  Target: 'You and all allies in burst',
  Effect: 'You and each ally in burst can spend a healing surge to recover a power. Each of you choosing to do so rolls a d6. On a roll of 1–5, the power recovered is an encounter power. On a roll of 6, the power recovered is a daily power.',
});
const MODRON = compileCard({
  id: 'ID_TIV_POWER_DRAGON_MAGAZINE_414-10-1', name: 'Modron Toy Utility 1', usage: 'Daily', action: 'Standard Action', attackType: 'Personal', keywords: '',
  Effect: 'You open a portal in an unoccupied square adjacent to you. This portal leads to a pocket dimension bounded by interlocked gears, about 100 feet on a side. The portal remains open until the end of your next turn. After the portal closes, the DM rolls a d20. On a roll of 15 or higher, time flows quickly, and 8 hours within the pocket dimension are equivalent to 4 hours outside it. On a roll of 5 or lower, time flows slowly, and 8 hours within the pocket dimension are equivalent to 16 hours outside it.',
});

const tableIn = (list: Effect[]): Extract<Effect, { kind: 'rollTable' }> | undefined => {
  for (const e of list) {
    if (e.kind === 'rollTable') return e;
    if (e.kind === 'grantTrigger') { const t = tableIn(e.trigger.then.effects ?? []); if (t) return t; }
  }
  return undefined;
};

describe('O-GRAMMAR-C #4 — Seed of Chaos', () => {
  it('compile: every row reads, rolled after the AP attack for the character who spent it; nothing noted', () => {
    assert.deepEqual(SEED.notAutomated, []);
    const g = SEED.def.trigger!.then.effects![0] as Extract<Effect, { kind: 'grantTrigger' }>;
    assert.equal(g.kind, 'grantTrigger');
    assert.equal(g.who, 'youOrTriggeringAlly');
    assert.equal(g.trigger.when, 'afterAttack');
    const t = tableIn([g])!;
    assert.equal(t.rows.length, 6);
    assert.ok(t.rows.every(r => r.effects?.length), JSON.stringify(t.rows));
    assert.deepEqual(t.rows.map(r => r.effects![0].kind), ['attackBonus', 'vulnerable', 'modifier', 'grantCA', 'usePower', 'condition']);
  });

  function apBoard(): Runner {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 50, powers: [SEED.def, mba(5, '1d8', { id: 'mba-h' })] }),
      pc('ally', { pos: { x: 5, y: 3, elev: 0 }, initiativeBonus: 25, maxHp: 40, powers: [mba(8, '1d8', { id: 'mba-a' })] }),
      monster('orc', { pos: { x: 6, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 300, controller: 'host' }),
    ] }));
    r.start();
    return r;
  }

  it('in play: the ally spends an action point and attacks; after that attack a 6 leaves the orc unable to shift, on the card owner\'s clock', () => {
    const r = apBoard();
    r.untilTurn('ally');
    r.do({ type: 'SpendActionPoint', actorId: 'ally' });
    r.d20(15);
    r.die(6, 6);
    r.do({ type: 'UsePower', actorId: 'ally', powerId: 'mba-a', targetIds: ['orc'] });
    const no = r.at('orc').conditions.find(c => c.kind === 'cannotShift');
    assert.ok(no, JSON.stringify(r.log.map(e => e.body).filter(b => b.type === 'NotAutomated' || b.type === 'TriggerFired')));
    assert.deepEqual(no!.duration, { kind: 'untilEndOfOwnerNextTurn', ownerId: 'hero' }, 'until the end of the card owner\'s next turn');
  });

  it('in play: a 1 gives the attacker (not the card owner) +2 to attack rolls — only after the AP attack', () => {
    const r = apBoard();
    r.untilTurn('ally');
    r.do({ type: 'SpendActionPoint', actorId: 'ally' });
    r.d20(15);
    r.die(6, 1);
    r.do({ type: 'UsePower', actorId: 'ally', powerId: 'mba-a', targetIds: ['orc'] });
    const res = r.log.map(e => e.body).filter(b => b.type === 'AttackResolved').pop() as { terms?: Array<{ label: string }> };
    assert.ok(!(res.terms ?? []).some(t => /Seed of Chaos|\+2/.test(t.label) && /power/i.test(t.label)), 'the AP attack itself is not boosted');
    assert.ok(r.at('ally').conditions.some(c => c.kind === 'attackBonus'), JSON.stringify(r.at('ally').conditions.map(c => c.kind)));
    assert.ok(!r.at('hero').conditions.some(c => c.kind === 'attackBonus'));
  });
});

describe('O-GRAMMAR-C #4 — Elemental Transformation Secondary Power', () => {
  it('compile: 10 damage typed by the d10, each row its own rider; nothing noted', () => {
    assert.deepEqual(ELEMENTAL.notAutomated, []);
    assert.deepEqual(ELEMENTAL.def.hit[0], { kind: 'damage', damage: { dice: '10', type: [] } });
    const t = ELEMENTAL.def.hit[1] as Extract<Effect, { kind: 'rollTable' }>;
    assert.equal(t.typesAttack, true);
    assert.equal(t.perAttack, true);
    assert.deepEqual(t.rows.map(r => r.damageType?.[0]), ['acid', 'cold', 'fire', 'lightning', 'thunder']);
    assert.ok(!ELEMENTAL.def.effect.some(e => e.kind === 'rollTable'), 'no second d10 on the Effect line');
  });

  it('in play: one d10 for the whole burst — a 4 deals 10 cold to both targets and only immobilizes them', () => {
    const def = { ...ELEMENTAL.def, attack: { ...ELEMENTAL.def.attack!, bonus: 40 }, requirement: undefined, requires: undefined } as PowerDef;
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 50, powers: [def] }),
      monster('a', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 100, controller: 'host' }),
      monster('b', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 100, controller: 'host' }),
    ] }));
    r.start();
    r.d20(15, 15);
    r.die(10, 4);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: def.id });
    for (const id of ['a', 'b']) {
      assert.equal(r.at(id).hp, 90, `${id}: 10 damage`);
      const kinds = r.at(id).conditions.map(c => c.kind);
      assert.ok(kinds.includes('immobilized'), `${id}: ${JSON.stringify(kinds)}`);
      assert.ok(!kinds.includes('ongoing') && !kinds.includes('attackPenalty') && !kinds.includes('grantingAdvantage'), `${id}: only the cold row: ${JSON.stringify(kinds)}`);
    }
    const typed = r.log.map(e => e.body).filter(b => b.type === 'RollMade' && /damage type/.test((b as { label?: string }).label ?? ''));
    assert.equal(typed.length, 1, 'one roll for the attack');
  });
});

describe('O-GRAMMAR-C #4 — Caiphon\'s Hungry Mercy and Modron Toy', () => {
  it('Caiphon\'s Hungry Mercy compiles to a per-creature d6 after a surge — no heal; nothing noted', () => {
    assert.deepEqual(MERCY.notAutomated, []);
    assert.ok(!MERCY.def.effect.some(e => e.kind === 'heal'), JSON.stringify(MERCY.def.effect));
    const t = MERCY.def.effect.find(e => e.kind === 'rollTable') as Extract<Effect, { kind: 'rollTable' }>;
    assert.deepEqual(t.perSubject, { who: 'target', costSurge: true });
  });

  it('in play: each creature with a spent encounter power spends a surge, rolls, and gets it back; one with nothing spent keeps its surge', () => {
    const spentPower = (id: string) => power({ name: `Spent ${id}`, id, usage: { kind: 'encounter' }, action: 'standard' });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 50, surges: 5, powers: [MERCY.def, spentPower('hero-enc')] }),
      pc('ally', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 25, maxHp: 40, surges: 5, powers: [spentPower('ally-enc')] }),
      pc('idle', { pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: 20, maxHp: 40, surges: 5 }),
      monster('orc', { pos: { x: 12, y: 12, elev: 0 }, initiativeBonus: 0, maxHp: 60, controller: 'host' }),
    ] }));
    r.start();
    r.at('hero').powers.find(p => p.def.id === 'hero-enc')!.expended = true;
    r.at('ally').powers.find(p => p.def.id === 'ally-enc')!.expended = true;
    const hp = { hero: r.at('hero').hp, ally: r.at('ally').hp };
    r.die(6, 3, 2);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: MERCY.def.id });
    assert.equal(r.at('hero').powers.find(p => p.def.id === 'hero-enc')!.expended, false);
    assert.equal(r.at('ally').powers.find(p => p.def.id === 'ally-enc')!.expended, false);
    assert.equal(r.at('hero').surges, 4);
    assert.equal(r.at('ally').surges, 4);
    assert.equal(r.at('idle').surges, 5, 'nothing to recover: no surge spent');
    assert.equal(r.at('hero').hp, hp.hero, 'no hit points regained');
    assert.equal(r.at('ally').hp, hp.ally);
  });

  it('Modron Toy: the DM\'s roll is not rolled in the fight; it is said', () => {
    assert.ok(!MODRON.def.effect.some(e => e.kind === 'rollTable'));
    assert.ok(MODRON.notAutomated.some(n => /the DM rolls a d20 .*out of combat/.test(n)), JSON.stringify(MODRON.notAutomated));
  });
});
