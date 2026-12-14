/**
 * 0.8.325 — a user's delve report (tracker Gt4Cjwz1G5IBGKistBng):
 *   1. Blood Drinker "should ask before triggering": a NO-ACTION encounter/daily card is offered to its seat (take it
 *      now, or save it for a later hit), where it used to fire on the first qualifying hit because it cost no action.
 *   2. Blood Is Life: a vampire can hold more healing surges than its daily number (Blood Drinker's "you gain a healing
 *      surge"); the end of a short rest trims the excess and restores every hit point.
 *   3. Rain of Hammers Ki Focus: "Make an at-will attack against an enemy that you already hit with an attack during
 *      this turn" picks an enemy the user hit this turn and swings one of the user's own at-will attacks at it (it was
 *      a note, and the daily was spent on nothing). Its property's "ONE enemy adjacent to you takes damage" is one
 *      creature, not every adjacent enemy, and the line no longer reads "3 damage damage".
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.325-vampire-ki-focus.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { compileItem } from '../../src/combat/compileItemPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import type { AbilityKey, PowerDef } from '../../src/combat/types.js';
import { encounter, evs, mba, monster, pc, power, runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 12, con: 12, dex: 18, int: 10, wis: 14, cha: 16 };

function card(over: Partial<PcPowerInput> & { name: string }): PcPowerInput {
  return {
    id: over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), usage: 'At-Will', actionType: 'Standard Action', attackType: null, keywords: [],
    className: null, target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null,
    computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: 'Attack', level: 1, ...over,
  };
}

const bloodDrinker = (level = 5): PowerDef => compilePcPower(card({
  name: 'Blood Drinker', usage: 'Encounter', actionType: 'No Action', attackType: 'Personal', keywords: ['Shadow'], className: 'Vampire',
  target: 'The triggering enemy', triggerLine: 'You hit an enemy with a vampire melee at-will attack power.',
  effectLine: 'The target takes 1d10 extra damage from the triggering attack, and you gain a healing surge.\r\tLevel 17: 2d10 extra damage.\r\tLevel 27: 3d10 extra damage.',
}), { level, abilities: AB }).def;

/** A vampire melee at-will (Vampire Slam's shape: the class name is what the trigger's filter reads). */
const slam = (): PowerDef => power({
  id: 'pw-slam', name: 'Vampire Slam', className: 'vampire', keywords: ['shadow', 'implement'],
  area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ac', bonus: 20, kind: 'melee' },
  hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }],
});

// ── 1. Blood Drinker is offered ───────────────────────────────────────────
describe('0.8.325 — Blood Drinker asks before it fires', () => {
  it('the card compiles to an OFFERED no-action trigger; an at-will no-action card still fires on its own', () => {
    const t = bloodDrinker().trigger!;
    assert.equal(t.actionCost, 'none');
    assert.equal(t.offer, true);
    assert.equal(t.auto, false);
    const atWill = compilePcPower(card({ name: 'Quick Rider', usage: 'At-Will', actionType: 'No Action', attackType: 'Personal',
      triggerLine: 'You hit an enemy with a melee attack.', effectLine: 'The target takes 2 extra damage from the triggering attack.' }),
      { level: 5, abilities: AB }).def.trigger!;
    assert.equal(atWill.offer, undefined, 'an at-will no-action rider is not asked about');
  });

  const board = () => {
    const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      pc('vamp', { pos: { x: 4, y: 4, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, level: 5, abilities: AB, className: 'vampire',
        maxHp: 40, surges: 2, surgeValue: 10, features: ['bloodIsLife'], powers: [slam(), bloodDrinker()] }),
      monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    assert.equal(r.turn(), 'vamp');
    return r;
  };

  it('a vampire at-will hit opens a window and nothing lands before the answer', () => {
    const r = board();
    r.d20(19);
    const hit = r.do({ type: 'Attack', actorId: 'vamp', powerId: 'pw-slam', targetIds: ['orc'] });
    const win = evs(hit, 'DecisionOpened').map(e => e.decision).find(d => d.forId === 'vamp');
    assert.ok(win, `Blood Drinker was offered: ${JSON.stringify(hit.map(e => e.body.type))}`);
    assert.equal(evs(hit, 'DamageApplied').filter(e => e.label === 'Blood Drinker').length, 0);
    assert.equal(r.at('vamp').surges, 2, 'no surge before the answer');
  });

  it('declining keeps the encounter use; the next hit offers it again', () => {
    const r = board();
    r.d20(19);
    const first = r.do({ type: 'Attack', actorId: 'vamp', powerId: 'pw-slam', targetIds: ['orc'] });
    const win = evs(first, 'DecisionOpened').map(e => e.decision).find(d => d.forId === 'vamp')!;
    const held = r.do({ type: 'DeclineReaction', actorId: 'vamp', decisionId: win.id });
    assert.equal(evs(held, 'DamageApplied').filter(e => e.label === 'Blood Drinker').length, 0);
    const bd = r.at('vamp').powers.find(p => p.def.name === 'Blood Drinker')!;
    assert.equal(bd.expended, false, 'the encounter power is still there');
    r.endTurn();
    while (r.turn() !== 'vamp') r.endTurn();
    r.d20(19);
    const second = r.do({ type: 'Attack', actorId: 'vamp', powerId: 'pw-slam', targetIds: ['orc'] });
    assert.ok(evs(second, 'DecisionOpened').some(e => e.decision.forId === 'vamp'), 'offered again on the next hit');
  });

  it('taking it adds the 1d10 to the hit and a healing surge beyond the daily two', () => {
    const r = board();
    const hpBefore = r.at('orc').hp;
    r.d20(19);
    const hit = r.do({ type: 'Attack', actorId: 'vamp', powerId: 'pw-slam', targetIds: ['orc'] });
    const win = evs(hit, 'DecisionOpened').map(e => e.decision).find(d => d.forId === 'vamp')!;
    assert.equal(win.kind, 'reaction');
    assert.equal((win as { declineLabel?: string }).declineLabel, 'Save it for later');
    assert.equal((win as { timeoutUses?: string }).timeoutUses, undefined, 'a lapsed window never spends the encounter power');
    const used = r.do({ type: 'React', actorId: 'vamp', decisionId: win.id, powerId: bloodDrinker().id });
    const lost = hpBefore - r.at('orc').hp;
    assert.ok(lost >= 6 && lost <= 15, `5 from the slam plus 1d10 (got ${lost}): ${JSON.stringify(used.map(e => e.body.type))}`);
    assert.equal(r.at('vamp').surges, 3, 'Blood Is Life: the vampire holds a third surge');
    assert.equal(r.at('vamp').powers.find(p => p.def.name === 'Blood Drinker')!.expended, true);
  });
});

// ── 2. Blood Is Life at the short rest ────────────────────────────────────
describe('0.8.325 — Blood Is Life: the excess surges go at the end of a short rest, and every hit point comes back', () => {
  it('the class feature compiles to the bloodIsLife flag; the ally-surge sentence is automated (0.8.351 O-TRAITS)', () => {
    const c = compileFeature({ id: 'ID_FMP_CLASS_FEATURE_3612', name: 'Blood Is Life', kind: 'classFeature',
      text: 'Once during a short rest, an ally adjacent to you can willingly lose one healing surge to allow you to regain hit points equal to your bloodied value. You regain hit points equal to your bloodied value. If you end a short rest with more healing surges than your usual number of healing surges for the day, you lose any healing surges beyond that number but regain all your hit points.' },
      { level: 5, abilities: AB, className: 'vampire' });
    assert.deepEqual(c.features, ['bloodIsLife']);
    assert.equal(c.overrideKey, 'bloodIsLife');
    const ally = c.lines.find(l => /ally adjacent to you can willingly lose/.test(l.text));
    assert.ok(ally, 'the ally\'s willing surge stays on the sheet');
    // 0.8.351 (O-TRAITS): asked at the end of the delve's short rest (engine/bloodIsLife.ts) — was 'none.outOfCombat'.
    assert.equal(ally!.verdict, 'automated');
  });

  it('a short rest with 3 of 2 surges: 2 left, full hit points, nothing spent', () => {
    const r = runner(encounter({ combatants: [
      pc('vamp', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, level: 5, className: 'vampire', maxHp: 40, hp: 12, surges: 2, surgeValue: 10, features: ['bloodIsLife'] }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.state.combatants['vamp'].surges = 3;
    r.do({ type: 'EndEncounter', actorId: 'host' } as never);
    r.do({ type: 'ShortRest', actorId: 'host' });
    assert.equal(r.at('vamp').surges, 2);
    assert.equal(r.at('vamp').hp, 40);
  });

  it('a vampire at its daily number rests as anyone does; a non-vampire never holds extra', () => {
    const r = runner(encounter({ combatants: [
      pc('vamp', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, className: 'vampire', maxHp: 40, hp: 12, surges: 2, surgeValue: 10, features: ['bloodIsLife'] }),
      pc('fighter', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 10, maxHp: 40, hp: 12, surges: 2, surgeValue: 10 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'EndEncounter', actorId: 'host' } as never);
    r.do({ type: 'ShortRest', actorId: 'host' });
    assert.equal(r.at('vamp').surges, 2, 'no trim at the daily number');
    assert.equal(r.at('vamp').hp, 12, 'and no free heal (the caller spends surges after a seatless rest)');
    const gain = runner(encounter({ combatants: [
      pc('fighter', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, maxHp: 40, surges: 2, surgeValue: 10,
        powers: [mba(8), power({ id: 'pw-gain', name: 'Second Breath', kind: 'utility', action: 'minor', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect: [{ kind: 'gainSurge', who: 'self' }] })] }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    gain.start();
    gain.do({ type: 'UsePower', actorId: 'fighter', powerId: 'pw-gain' });
    assert.equal(gain.at('fighter').surges, 2, 'a gained surge never lifts a non-vampire past its daily number');
  });
});

// ── 3. Rain of Hammers Ki Focus ───────────────────────────────────────────
describe('0.8.325 — Rain of Hammers Ki Focus', () => {
  const FIELDS = {
    Enhancement: '+1 attack rolls and damage rolls', Critical: '+1d6 damage',
    Property: 'Whenever you reduce an enemy to 0 hit points or fewer, one enemy adjacent to you takes damage equal to 2 + this focus\'s enhancement bonus damage.',
    Power: 'Power (Daily): Minor Action. Make an at-will attack against an enemy that you already hit with an attack during this turn.',
    'Item Slot': 'Ki Focus', 'Magic Item Type': 'Ki Focus',
  };
  const focus = () => compileItem({ id: 'ID_FMP_MAGIC_ITEM_8432', name: 'Rain of Hammers Ki Focus +1', fields: FIELDS, enhancement: 1, level: 3, slot: 'Ki Focus', category: 'item' },
    { level: 5, abilities: AB });

  it('the property reads ONE adjacent enemy and no doubled word; the power is automated', () => {
    const c = focus();
    const prop = c.lines.find(l => /reduce an enemy to 0/.test(l.text))!;
    assert.match(prop.text, /takes 3 damage\.$/);
    const t = c.property!.triggers[0];
    assert.equal((t.then.effects![0] as { who?: string }).who, 'oneEnemyWithin1');
    const pw = c.powers[0].def;
    assert.equal(c.lines.find(l => l.kind === 'itemPower')!.verdict, 'automated');
    assert.deepEqual(pw.effect, [{ kind: 'choose', who: 'oneEnemyHitThisTurn', then: [{ kind: 'usePower', power: '$atWill', who: 'target' }] }]);
  });

  it('"one enemy adjacent to you" is one creature everywhere, and the target itself may be it', () => {
    const one = parseEffectText('One enemy adjacent to you takes 5 fire damage.', { keywords: [], who: 'effect', abilities: AB });
    assert.equal((one.effects[0] as { who?: string }).who, 'oneEnemyWithin1');
    const cleave = parseEffectText('An enemy adjacent to you other than the target takes damage equal to your Strength modifier.', { keywords: [], who: 'hit', abilities: AB });
    assert.equal((cleave.effects[0] as { who?: string }).who, 'oneAdjacentEnemy', 'Cleave keeps its target exclusion');
    const each = parseEffectText('Each enemy adjacent to you takes 5 fire damage.', { keywords: [], who: 'effect', abilities: AB });
    assert.equal((each.effects[0] as { who?: string }).who, 'eachAdjacentEnemy');
  });

  const board = (auto = false) => {
    const kiPower = focus().powers[0].def;
    const jab: PowerDef = power({ id: 'pw-jab', name: 'Five Storms', keywords: ['implement'], area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ref', bonus: 20, kind: 'melee' }, hit: [{ kind: 'damage', damage: { flat: 4, type: [] } }] });
    const r = runner(encounter({ options: { autoPlayerReactions: auto }, combatants: [
      pc('monk', { pos: { x: 4, y: 4, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, level: 5, abilities: AB, className: 'monk',
        powers: [mba(20, '1d8+4', { id: 'pw-mba' }), jab, kiPower] }),
      monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
      monster('gob', { pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    assert.equal(r.turn(), 'monk');
    return { r, kiId: kiPower.id };
  };

  it('with no enemy hit this turn there is nobody to attack and no swing', () => {
    const { r, kiId } = board();
    const used = r.do({ type: 'UsePower', actorId: 'monk', powerId: kiId });
    assert.equal(evs(used, 'AttackDeclared').length, 0);
  });

  it('after a hit the seat picks one of its at-will attacks and swings it at the creature it hit', () => {
    const { r, kiId } = board();
    r.d20(19);
    r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-mba', targetIds: ['orc'] });
    assert.deepEqual(r.at('monk').history.hitThisTurn, ['orc']);
    const used = r.do({ type: 'UsePower', actorId: 'monk', powerId: kiId });
    const pick = evs(used, 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'chooseEffect');
    assert.ok(pick, `the seat chooses the at-will: ${JSON.stringify(used.map(e => e.body.type))}`);
    assert.deepEqual((pick as { options: Array<{ label: string }> }).options.map(o => o.label), ['Five Storms', 'Melee Basic Attack'], 'a class at-will first, then the basic attack');
    r.d20(19);
    const swung = r.do({ type: 'ChooseEffect', actorId: 'monk', decisionId: pick!.id, option: '0' });
    const declared = evs(swung, 'AttackDeclared');
    assert.equal(declared.length, 1);
    assert.equal(declared[0].powerName, 'Five Storms');
    assert.deepEqual(declared[0].targetIds, ['orc'], 'at the enemy it already hit, not the goblin beside it');
  });

  it('an automatic seat swings the first at-will at the enemy it hit', () => {
    const { r, kiId } = board(true);
    r.d20(19);
    r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-mba', targetIds: ['gob'] });
    r.d20(19);
    const used = r.do({ type: 'UsePower', actorId: 'monk', powerId: kiId });
    const declared = evs(used, 'AttackDeclared');
    assert.equal(declared.length, 1);
    assert.deepEqual(declared[0].targetIds, ['gob']);
  });

  it('Firewind Blade (the 0.8.318 owed item): a fire power hitting three creatures fires the property ONCE, at one adjacent enemy', () => {
    const blade = compileItem({ id: 'ID_FMP_MAGIC_ITEM_149887.4', name: 'Firewind Blade +1', enhancement: 1, level: 5, category: 'item', fields: {
      Enhancement: '+1 attack rolls and damage rolls', Critical: '+1d6 fire damage, and you can slide the target 1 square',
      Property: 'Whenever you hit one or more targets with a fire power using this weapon, one enemy adjacent to you takes fire damage equal to 1 + the weapon\'s enhancement bonus.',
    } }, { level: 5, abilities: AB });
    const t = blade.property!.triggers[0];
    assert.equal(t.filter?.oncePerAttack, true);
    assert.equal((t.then.effects![0] as { who?: string }).who, 'oneEnemyWithin1');
    const sweep = power({ id: 'pw-sweep', name: 'Flame Sweep', keywords: ['fire', 'weapon'], area: { kind: 'closeBurst', size: 1 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'ref', bonus: 20, kind: 'close', weapon: true }, hit: [{ kind: 'damage', damage: { flat: 3, type: ['fire'] } }] });
    const r = runner(encounter({ options: { autoPlayerReactions: true }, combatants: [
      // 0.8.330 (lane pn-wrong-auto-3): "using this weapon" is the weapon the enchantment rides — seated on the sword.
      pc('fighter', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, level: 5, abilities: AB, powers: [mba(20, '1d8+4', { id: 'pw-mba' }), sweep], triggers: blade.property!.triggers, weapon: { name: 'Longsword', dieExpr: '1d8', groups: ['heavy blade'], properties: ['versatile'], enhancement: 1, enchantmentName: 'Firewind Blade +1' } }),
      monster('a', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
      monster('b', { pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
      monster('c', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    r.d20(19, 19, 19);
    const used = r.do({ type: 'Attack', actorId: 'fighter', powerId: 'pw-sweep', origin: { x: 4, y: 4 } } as never);
    assert.equal(evs(used, 'AttackResolved').filter(e => e.outcome === 'hit' || e.outcome === 'crit').length, 3, 'three hits');
    const rider = evs(used, 'DamageApplied').filter(e => /Firewind Blade/.test(e.label ?? ''));
    assert.equal(rider.length, 1, `once per use: ${JSON.stringify(rider.map(x => x.targetId))}`);
    assert.equal(rider[0].amount, 2);
  });

  it('the kill rider damages one adjacent enemy, not both', () => {
    const prop = focus().property!;
    const r = runner(encounter({ options: { autoPlayerReactions: true }, combatants: [
      pc('monk', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, level: 5, abilities: AB, className: 'monk', powers: [mba(20, '1d8+40', { id: 'pw-mba' })], triggers: prop.triggers }),
      monster('weak', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 5 }),
      monster('orc', { pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
      monster('gob', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    r.d20(19);
    const kill = r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-mba', targetIds: ['weak'] });
    const rider = evs(kill, 'DamageApplied').filter(e => /Rain of Hammers/.test(e.label ?? ''));
    assert.equal(rider.length, 1, `one enemy takes the rider: ${JSON.stringify(rider)}`);
    assert.equal(rider[0].amount, 3);
  });
});
