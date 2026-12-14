/**
 * 0.8.349 (lane D-ITEMS) — the named item lines owed since 0.8.330/0.8.331: Rod of Ulban, Symbol of Victory, Ring of the
 * Radiant Storm, Eladrin Boots, Shield of Deflection's report, Feybread Biscuit, Diamond Wand, Rod of Resurgent Valor.
 * Card text as production prints it (https://heroic4e.com/api/entries/<id>, checked 2026-11-03).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-items-1103-lines.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileItem, type ItemInput } from '../../src/combat/compileItemPower.js';
import type { PowerDef } from '../../src/combat/index.js';
import { arena, encounter, evs, mba, monster, pc, power, runner } from './harness.js';

const CTX = { level: 16, abilities: { str: 10, con: 16, dex: 12, int: 12, wis: 12, cha: 20 }, weaponDieExpr: '1d8', className: 'warlock' };
const item = (name: string, enhancement: number, fields: Record<string, string>): ItemInput => ({
  id: `it-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name, enhancement, level: 16, fields, hasBuilderRules: true,
});

// ID_FMP_MAGIC_ITEM_7359
const ROD_OF_ULBAN = item('Rod of Ulban', 5, {
  Critical: '+1d12 psychic damage per plus', Enhancement: '+5 attack rolls and damage rolls',
  Property: "While an enemy is affected by your Warlock's Curse, it gains vulnerable 10 psychic.",
});
// ID_FMP_MAGIC_ITEM_824
const SYMBOL_OF_VICTORY = item('Symbol of Victory', 2, {
  Critical: '+2d8 damage', Enhancement: '+2 attack rolls and damage rolls',
  Power: 'Power (Daily): Free Action. You can use this power when you or an ally within 5 squares of you scores a critical hit. That character gains an action point.',
});
// ID_FMP_MAGIC_ITEM_7601
const RADIANT_STORM = item('Ring of the Radiant Storm', 0, {
  Power: "Power (Daily): Free Action. Trigger: You attack an enemy with an encounter lightning or radiant power and miss every target. Effect: You regain the use of the power. If you've reached at least one milestone today, a daily lightning or radiant power can trigger this power instead.",
  Property: 'When you hit an enemy with a lightning or radiant power and deal damage to it, you can roll the damage twice and use either result.',
});
// ID_FMP_MAGIC_ITEM_994
const ELADRIN_BOOTS = item('Eladrin Boots', 0, {
  Power: "Power (Daily • Teleportation): Move Action. Teleport up to 5 squares (or up to 10 if you're an eladrin).",
  Property: 'Add 2 to the maximum range of any teleport you make (other than that provided by these boots).',
});
// ID_FMP_MAGIC_ITEM_979
const SHIELD_OF_DEFLECTION = item('Shield of Deflection', 0, { Property: 'You gain resist 10 to all damage from ranged attacks and area attacks.' });
// ID_FMP_MAGIC_ITEM_4036
const FEYBREAD = item('Feybread Biscuit', 0, {
  Power: "Power (Consumable • Healing): Standard Action. You eat a feybread biscuit. For the next 12 hours, you gain a +1 power bonus on Endurance checks and regain an extra 1 hit point whenever you spend a healing surge.",
});
// ID_FMP_MAGIC_ITEM_5798
const DIAMOND_WAND = item('Diamond Wand', 1, {
  Critical: '+1d6 damage per plus', Enhancement: '+1 attack rolls and damage rolls',
  Property: 'When you hit an enemy with an arcane force power using this wand, the next attack that hits that enemy deals 1 extra force damage.',
});
// ID_FMP_MAGIC_ITEM_4821
const RESURGENT_VALOR = item('Rod of Resurgent Valor', 2, {
  Critical: '+2d6 damage', Enhancement: '+2 attack rolls and damage rolls',
  Property: 'When any creature attacks you, you gain a +1 item bonus to attack rolls with this rod against that creature until the end of your next turn.',
});

const notes = (i: ItemInput, ctx = CTX) => compileItem(i, ctx).notAutomated;

test('Rod of Ulban: the property is the owner\'s standing flag, nothing noted', () => {
  const c = compileItem(ROD_OF_ULBAN, CTX);
  assert.deepEqual(c.notAutomated, []);
  assert.deepEqual(c.property?.features, ['designationVulnerable:curse:psychic:10:Rod of Ulban']);
});

test('in play: a creature under the rod-holder\'s curse takes 10 more psychic damage; another creature does not', () => {
  const curse = power({ id: 'curse', name: "Warlock's Curse", usage: { kind: 'atWill' }, action: 'minor', kind: 'utility', area: { kind: 'ranged', range: 20 }, targets: { count: 'one', filter: 'enemy' }, effect: [{ kind: 'designate', which: 'curse', who: 'target' }] });
  const r = runner(encounter({ battlefield: arena(14, 10), combatants: [
    pc('lock', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(10), curse], features: compileItem(ROD_OF_ULBAN, CTX).property!.features }),
    monster('orcA', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    monster('orcB', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
  ] }));
  r.start(); r.untilTurn('lock');
  r.do({ type: 'UsePower', actorId: 'lock', powerId: 'curse', targetIds: ['orcA'] });
  assert.ok(r.at('orcA').designations.cursedBy.includes('lock'));
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orcA', effect: { kind: 'damage', damage: { flat: 5, type: ['psychic'] } } });
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orcB', effect: { kind: 'damage', damage: { flat: 5, type: ['psychic'] } } });
  assert.equal(r.at('orcA').hp, 80 - 15);
  assert.equal(r.at('orcB').hp, 80 - 5);
});

test('Symbol of Victory: a free-action trigger on your or an ally\'s critical hit within 5 squares; that character gains an action point', () => {
  const def = compileItem(SYMBOL_OF_VICTORY, CTX).powers[0].def;
  assert.deepEqual(notes(SYMBOL_OF_VICTORY), []);
  assert.equal(def.trigger?.when, 'crit');
  assert.deepEqual(def.trigger?.filter, { rollBy: 'selfOrAlly', range: 5 });
  assert.deepEqual(def.trigger?.then.effects, [{ kind: 'gainActionPoint', who: 'triggeringAlly', elseSelf: true }]);
});

function victoryRun(allyAt: number) {
  const symbol = compileItem(SYMBOL_OF_VICTORY, CTX).powers[0].def;
  const r = runner(encounter({ battlefield: arena(16, 10), options: { autoPlayerReactions: false }, combatants: [
    pc('cleric', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 1, controller: 'player:c', powers: [mba(10), symbol] }),
    pc('ally', { pos: { x: allyAt, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(10)] }),
    monster('orc', { pos: { x: allyAt + 1, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
  ] }));
  r.start(); r.untilTurn('ally');
  return { r, symbol };
}

test('in play: the ally beside you crits — the symbol is offered, and taking it gives the ally an action point', () => {
  const { r, symbol } = victoryRun(4);
  const before = r.at('ally').actions.actionPoints;
  r.d20(20);
  r.do({ type: 'UsePower', actorId: 'ally', powerId: r.at('ally').powers[0].def.id, targetIds: ['orc'] });
  const win = r.state.pendingDecisions.find(d => d.forId === 'cleric' && 'options' in d) as { id: string; options: Array<{ powerId: string }> } | undefined;
  assert.ok(win?.options.some(o => o.powerId === symbol.id), `offered: ${JSON.stringify(r.state.pendingDecisions.map(d => d.kind))}`);
  r.do({ type: 'React', actorId: 'cleric', decisionId: win!.id, powerId: symbol.id });
  assert.equal(r.at('ally').actions.actionPoints, before + 1);
  assert.equal(r.at('cleric').powers.find(p => p.def.id === symbol.id)?.expended, true);
});

test('in play: an ally 9 squares away crits — not offered', () => {
  const { r, symbol } = victoryRun(11);
  r.d20(20);
  r.do({ type: 'UsePower', actorId: 'ally', powerId: r.at('ally').powers[0].def.id, targetIds: ['orc'] });
  const win = r.state.pendingDecisions.find(d => d.forId === 'cleric' && 'options' in d) as { options: Array<{ powerId: string }> } | undefined;
  assert.ok(!win?.options.some(o => o.powerId === symbol.id));
});

test('Ring of the Radiant Storm: missing every target with an encounter lightning or radiant power regains it; dailies after a milestone; the property rolls damage twice', () => {
  const c = compileItem(RADIANT_STORM, CTX);
  assert.deepEqual(c.notAutomated, []);
  const t = c.powers[0].def.trigger!;
  assert.equal(t.when, 'missedAll');
  assert.deepEqual(t.filter?.usage, ['encounter', 'daily']);
  assert.equal(t.filter?.dailyNeedsMilestone, true);
  assert.deepEqual(t.filter?.keyword, ['lightning', 'radiant']);
  assert.deepEqual(t.then.effects, [{ kind: 'regainPower', which: 'triggering', who: 'self' }]);
  assert.deepEqual(c.property?.modifiers.map(m => [m.applies, m.predicate]), [['damageRollTwice', { kind: 'keyword', any: ['lightning', 'radiant'] }]]);
});

const radiantBolt = (usage: PowerDef['usage']): PowerDef => power({ id: `bolt-${usage.kind}`, name: `Radiant Bolt (${usage.kind})`, usage, action: 'standard', kind: 'attack', keywords: ['radiant', 'implement'],
  area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ref', bonus: 8, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { dice: '2d6', type: ['radiant'] } }] });

function stormRun(extra: Partial<Parameters<typeof pc>[1]> = {}) {
  const c = compileItem(RADIANT_STORM, CTX);
  const ring = c.powers[0].def;
  const enc = radiantBolt({ kind: 'encounter' });
  const daily = radiantBolt({ kind: 'daily' });
  const r = runner(encounter({ battlefield: arena(14, 10), options: { autoPlayerReactions: false }, combatants: [
    pc('inv', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, controller: 'player:i', powers: [mba(10), enc, daily, ring], modifiers: c.property!.modifiers, ...extra }),
    monster('orc', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 120, defenses: { ac: 20, fort: 20, ref: 20, will: 20 } }),
  ] }));
  r.start(); r.untilTurn('inv');
  return { r, ring, enc, daily };
}

test('in play: the encounter radiant power misses — the ring is offered, and taking it brings the power back', () => {
  const { r, ring, enc } = stormRun();
  r.d20(2);
  r.do({ type: 'UsePower', actorId: 'inv', powerId: enc.id, targetIds: ['orc'] });
  assert.equal(r.at('inv').powers.find(p => p.def.id === enc.id)?.expended, true);
  const win = r.state.pendingDecisions.find(d => d.forId === 'inv' && 'options' in d) as { id: string; options: Array<{ powerId: string }> } | undefined;
  assert.ok(win?.options.some(o => o.powerId === ring.id), JSON.stringify(r.state.pendingDecisions));
  r.do({ type: 'React', actorId: 'inv', decisionId: win!.id, powerId: ring.id });
  assert.equal(r.at('inv').powers.find(p => p.def.id === enc.id)?.expended, false, 'the encounter power came back');
});

test('in play: a daily radiant power that misses is answered only after a milestone', () => {
  const none = stormRun();
  none.r.d20(2);
  none.r.do({ type: 'UsePower', actorId: 'inv', powerId: none.daily.id, targetIds: ['orc'] });
  const w0 = none.r.state.pendingDecisions.find(d => d.forId === 'inv' && 'options' in d) as { options: Array<{ powerId: string }> } | undefined;
  assert.ok(!w0?.options.some(o => o.powerId === none.ring.id));
  const one = stormRun({ milestones: 1 });
  one.r.d20(2);
  one.r.do({ type: 'UsePower', actorId: 'inv', powerId: one.daily.id, targetIds: ['orc'] });
  const w1 = one.r.state.pendingDecisions.find(d => d.forId === 'inv' && 'options' in d) as { options: Array<{ powerId: string }> } | undefined;
  assert.ok(w1?.options.some(o => o.powerId === one.ring.id), JSON.stringify(one.r.state.pendingDecisions));
});

test('in play: a radiant hit rolls its damage twice and keeps the higher', () => {
  const { r, enc } = stormRun();
  r.d20(15);
  r.die(6, 1, 1, 6, 6);
  r.do({ type: 'UsePower', actorId: 'inv', powerId: enc.id, targetIds: ['orc'] });
  const dmg = evs(r.log, 'DamageApplied').find(d => d.targetId === 'orc');
  assert.equal(dmg?.amount, 12, JSON.stringify(dmg));
  assert.ok(r.log.some(e => e.body.type === 'Note' && /rolls the damage twice/.test(JSON.stringify(e.body))), 'the log says so');
});

test('Eladrin Boots: 10 squares for an eladrin, 5 for anyone else; without a race the parenthesis stays noted; +2 to other teleports', () => {
  const sq = (race?: string) => { const d = compileItem(ELADRIN_BOOTS, { ...CTX, race }).powers[0].def; return d.effect.find(e => e.kind === 'teleport'); };
  assert.equal((sq('Eladrin') as { squares: number }).squares, 10);
  assert.equal((sq('Human') as { squares: number }).squares, 5);
  assert.ok(notes(ELADRIN_BOOTS, { ...CTX, race: 'Eladrin' }).every(n => !/if you're an eladrin/.test(n)));
  assert.ok(notes(ELADRIN_BOOTS).some(n => /if you're an eladrin/.test(n)));
  assert.deepEqual(notes(ELADRIN_BOOTS, { ...CTX, race: 'Eladrin' }), []);
  const c = compileItem(ELADRIN_BOOTS, { ...CTX, race: 'Eladrin' });
  assert.deepEqual(c.property?.modifiers.map(m => [m.applies, m.value, m.source]), [['teleportDistance', 2, 'Eladrin Boots']]);
  assert.equal((c.powers[0].def.effect.find(e => e.kind === 'teleport') as { ownItem?: string }).ownItem, 'Eladrin Boots');
});

test('in play: the boots add 2 to another teleport the wearer makes, not to their own', () => {
  const c = compileItem(ELADRIN_BOOTS, { ...CTX, race: 'Eladrin' });
  const boots = c.powers[0].def;
  const step = power({ id: 'step', name: 'Fey Step', usage: { kind: 'encounter' }, action: 'move', kind: 'utility', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect: [{ kind: 'teleport', squares: 5, who: 'self' }] });
  const range = (powerId: string) => {
    const r = runner(encounter({ battlefield: arena(30, 10), options: { autoPlayerReactions: false, reactionWindowMs: 0 }, combatants: [
      pc('elf', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, controller: 'player:e', powers: [mba(10), step, boots], modifiers: c.property!.modifiers }),
      monster('orc', { pos: { x: 25, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start(); r.untilTurn('elf');
    r.do({ type: 'UsePower', actorId: 'elf', powerId });
    const d = r.state.pendingDecisions.find(x => x.kind === 'moveDestination') as { squares?: number } | undefined;
    return d?.squares;
  };
  assert.equal(range('step'), 7);
  assert.equal(range(boots.id), 10);
});

test('Shield of Deflection: the resistance the stamp carries is reported as the stamp\'s, not noted', () => {
  const c = compileItem(SHIELD_OF_DEFLECTION, CTX);
  assert.deepEqual(c.notAutomated, []);
  assert.ok(c.lines.some(l => l.verdict === 'automated' && l.via === 'stamp' && /resist 10/.test(l.text)));
});

test('Feybread Biscuit: eating it spends no surge; +1 Endurance and +1 hit point per surge until the extended rest', () => {
  const c = compileItem(FEYBREAD, CTX);
  const def = c.powers[0].def;
  assert.ok(!def.effect.some(e => e.kind === 'heal'), JSON.stringify(def.effect));
  assert.deepEqual(def.effect.filter(e => e.kind === 'modifier').map(e => e.kind === 'modifier' ? [e.modifier.applies, e.modifier.value, e.duration] : null),
    [['skill', 1, 'untilExtendedRest'], ['surgeHealing', 1, 'untilExtendedRest']]);
  assert.ok(!c.lines.some(l => l.verdict === 'noted' && /12 hours|healing surge/.test(l.note ?? '')), JSON.stringify(c.lines));
});

test('in play: after the biscuit, second wind heals one more', () => {
  const def = compileItem(FEYBREAD, CTX).powers[0].def;
  const run = (eat: boolean) => {
    const r = runner(encounter({ battlefield: arena(12, 8), combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 60, surgeValue: 15, powers: [mba(10), def] }),
      monster('orc', { pos: { x: 9, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start(); r.untilTurn('hero');
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 40, type: [] } } });
    if (eat) r.do({ type: 'UseItemPower', actorId: 'hero', powerId: def.id, targetIds: ['hero'] });
    if (eat) { r.endTurn(); r.untilTurn('hero'); }
    r.do({ type: 'SecondWind', actorId: 'hero' });
    return r.at('hero').hp;
  };
  assert.equal(run(true), run(false) + 1);
});

test('Diamond Wand: the hit lays a one-hit vulnerability on the enemy instead of dealing the 1 now', () => {
  const c = compileItem(DIAMOND_WAND, CTX);
  const t = c.property!.triggers[0];
  assert.deepEqual(t.then.effects, [{ kind: 'vulnerable', value: 1, type: 'all', duration: 'encounter', who: 'target', scope: { nextHit: true } }]);
  assert.ok(!c.notAutomated.some(n => /next attack that hits/.test(n)));
});

test('in play: the one-hit vulnerability adds to the next attack that hits, then ends', () => {
  const r = runner(encounter({ battlefield: arena(12, 8), combatants: [
    pc('wiz', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(30, '1d4')] }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
  ] }));
  r.start(); r.untilTurn('wiz');
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'vulnerable', value: 3, type: 'all', duration: 'encounter', scope: { nextHit: true } } });
  r.d20(15); r.die(4, 2);
  r.do({ type: 'Attack', actorId: 'wiz', powerId: r.at('wiz').powers[0].def.id, targetIds: ['orc'] });
  const first = evs(r.log, 'DamageApplied').filter(d => d.targetId === 'orc');
  assert.equal(first[0]?.intake.vulnerable, 3, JSON.stringify(first));
  assert.ok(!r.at('orc').conditions.some(x => x.kind === 'vulnerable'), 'spent');
});

test('Rod of Resurgent Valor: the +1 is held to implement attacks against the creature that attacked', () => {
  const t = compileItem(RESURGENT_VALOR, CTX).property!.triggers[0];
  assert.equal(t.when, 'attacked');
  assert.equal(t.who, 'any');
  assert.deepEqual(t.then.effects, [{ kind: 'modifier', modifier: { source: 'Rod of Resurgent Valor', applies: 'attack', type: 'item', value: 1, predicate: { kind: 'implement' }, against: { vsCreature: 'triggering' } }, duration: 'eont', who: 'self' }]);
});
