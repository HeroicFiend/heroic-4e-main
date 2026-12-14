/**
 * 0.8.330 — bugs the other lanes found outside their scope, verified first (each test failed before its fix) and fixed
 * or made loud. Card text as the compendium prints it.
 *
 * 1. `concealmentOf` ignored a condition's `data.vsId`: "you are invisible to the target" (Eyebite), "you gain
 *    concealment against the target" (Veiled Missile), "partial concealment from the target" (Beguiling Flash) hid the
 *    hero from EVERY attacker. The same unscoped question sat in combat advantage ("you are unseen"), opportunity
 *    attacks, "an enemy you can see" triggers and the hidden-check's clear view.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { cell, encounter, evs, longbow, mba, minion, monster, monsterAttack, pc, power, runner } from './harness.js';
import { applyCondition, concealmentOf } from '../../src/combat/conditions.js';
import { combatAdvantage } from '../../src/combat/modifiers.js';
import { buildTerrain } from '../../src/combat/geometry.js';
import type { PowerDef } from '../../src/combat/types.js';
import { readFileSync } from 'node:fs';
import { parseCompendiumMonster } from '../../../client/src/utils/compendiumMonster.js';
import { compileMonster, monsterPlayedForm, monsterRequirement } from '../../src/combat/compileMonster.js';
import { parseDamageLine, restoreModifierWord } from '../../src/powerMath.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { augmentVariantBaseId } from '../../../client/src/utils/powerDetails.js';

const abilities = { str: 10, con: 12, dex: 18, int: 10, wis: 12, cha: 18 };
const ctx = { level: 5, abilities, weaponDieExpr: '1d10' };

type Card = { name: string; usage: string; keywords: string[]; className: string; range: string; target: string; attack: string; hit: string; miss?: string; effect?: string; special?: string; trigger?: string; action?: string; tiers?: Record<number, Record<string, string>> };
function compile(card: Card, stamp: string | null = null, input: Partial<PcPowerInput> = {}) {
  return compilePcPower({
    id: card.name.toLowerCase().replace(/[^a-z]+/g, '-'), name: card.name, usage: card.usage, actionType: card.action ?? 'Standard action',
    attackType: card.range, rangeLine: card.range, keywords: card.keywords, className: card.className, level: 5,
    target: card.target, attackLine: card.attack, hitLine: card.hit, missLine: card.miss ?? null, effectLine: card.effect ?? null,
    specialLine: card.special ?? null, triggerLine: card.trigger ?? null, computedAttackBonus: 8, computedDamageExpression: stamp, targetDefense: /vs\.? (\w+)/.exec(card.attack)?.[1] ?? null,
    ...(card.tiers ? { augmentLines: Object.entries(card.tiers).map(([cost, fields]) => ({ cost: Number(cost), fields })) } : {}),
    ...input,
  }, ctx);
}

// ── 1. A condition scoped to one creature answers that creature alone ──────────────────────────────────────────────

const EYEBITE: Card = {
  name: 'Eyebite', usage: 'At-Will', keywords: ['Arcane', 'Charm', 'Implement', 'Psychic'], className: 'Warlock', range: 'Ranged 10', target: 'One creature',
  attack: 'Charisma vs. Will', hit: '1d6 + Charisma modifier psychic damage, and you are invisible to the target until the start of your next turn. Increase damage to 2d6 + Charisma modifier at 21st level.',
};
const VEILED: Card = {
  name: 'Veiled Missile', usage: 'Encounter', keywords: ['Martial', 'Weapon'], className: 'Rogue', range: 'Ranged weapon', target: 'One creature',
  attack: 'Dexterity vs. Reflex', hit: '3[W] + Dexterity modifier damage. You gain concealment against the target until the end of your next turn.',
};
const BEGUILING: Card = {
  name: 'Beguiling Flash', usage: 'Encounter', keywords: ['Arcane', 'Illusion', 'Implement'], className: 'Beguiler', range: 'Ranged 10', target: 'One creature',
  attack: 'Highest ability modifier vs. Will', hit: 'You slide the target up to 3 squares. Until the end of your next turn, you have partial concealment from the target.', action: 'Minor Action',
};
const bolt = (id: string) => monsterAttack('Bolt', 8, 'ac', '1d6', { id, area: { kind: 'ranged', range: 10 } });

/** The hero hits `near` with the card, then both goblins shoot it: the target's roll and the bystander's roll. */
function twoShooters(card: PowerDef, heroOver: Parameters<typeof pc>[1] = {}) {
  const r = runner(encounter({
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, abilities, powers: [card], ...heroOver }),
      monster('target', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 5, maxHp: 200, controller: 'host', powers: [bolt('pw-bolt-t')] }),
      monster('bystander', { pos: { x: 2, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 200, controller: 'host', powers: [bolt('pw-bolt-b')] }),
    ],
  }));
  r.start();
  r.d20(18).die(6, 3).die(10, 5, 5, 5);
  r.do({ type: 'Attack', actorId: 'hero', powerId: card.id, targetIds: ['target'] });
  r.endTurn();
  r.untilTurn('target');
  r.d20(15);
  const t = evs(r.do({ type: 'Attack', actorId: 'target', powerId: 'pw-bolt-t', targetIds: ['hero'] }), 'AttackResolved').find(e => e.attackerId === 'target');
  r.endTurn();
  r.untilTurn('bystander');
  r.d20(15);
  const b = evs(r.do({ type: 'Attack', actorId: 'bystander', powerId: 'pw-bolt-b', targetIds: ['hero'] }), 'AttackResolved').find(e => e.attackerId === 'bystander');
  return { r, t, b };
}

test('Eyebite: invisible to the target — its attack takes total concealment, a bystander\'s does not (it was hidden from every goblin)', () => {
  const card = compile(EYEBITE, '1d6+4').def;
  const { t, b } = twoShooters(card);
  assert.ok(t?.terms.some(x => x.label === 'total concealment' && x.value === -5), JSON.stringify(t?.terms));
  assert.ok(b && !b.terms.some(x => /concealment/.test(x.label)), JSON.stringify(b?.terms));
});

test('Veiled Missile: concealment against the target only', () => {
  const card = compile(VEILED, '3d10+4').def;
  const { t, b } = twoShooters(card, { weapon: longbow });
  assert.ok(t?.terms.some(x => x.label === 'concealment' && x.value === -2), JSON.stringify(t?.terms));
  assert.ok(b && !b.terms.some(x => /concealment/.test(x.label)), JSON.stringify(b?.terms));
});

test('Beguiling Flash: "partial concealment FROM the target" is the same scope', () => {
  const card = compile(BEGUILING).def;
  const { t, b } = twoShooters(card);
  assert.ok(t?.terms.some(x => x.label === 'concealment' && x.value === -2), JSON.stringify(t?.terms));
  assert.ok(b && !b.terms.some(x => /concealment/.test(x.label)), JSON.stringify(b?.terms));
});

test('Eyebite: combat advantage for being unseen is against the target alone', () => {
  const card = compile(EYEBITE, '1d6+4').def;
  const r = runner(encounter({
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, abilities, powers: [card] }),
      monster('target', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 5, maxHp: 200, controller: 'host' }),
      monster('bystander', { pos: { x: 2, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 200, controller: 'host' }),
    ],
  }));
  r.start();
  r.d20(18).die(6, 3);
  r.do({ type: 'Attack', actorId: 'hero', powerId: card.id, targetIds: ['target'] });
  assert.ok(r.at('hero').conditions.some(c => c.kind === 'invisible' && c.data?.vsId === 'target'), 'the invisibility names its creature');
  const ca = (id: string) => combatAdvantage({ state: r.state, terrain: buildTerrain(r.state.battlefield, r.state.zones), attacker: r.at('hero'), target: r.at(id), power: card, attackKind: 'ranged', weapon: null, charging: false, isOpportunityAttack: false });
  assert.ok(ca('target').reasons.includes('you are unseen'));
  assert.ok(!ca('bystander').reasons.includes('you are unseen'), ca('bystander').reasons.join(', '));
});

test('two scoped concealments against two creatures are two effects; an unscoped one is never narrowed to one creature', () => {
  const r = runner(encounter({ combatants: [pc('hero'), monster('a'), monster('b', { pos: { x: 5, y: 5, elev: 0 } })] }));
  const hero = r.at('hero');
  const eont = { kind: 'untilEndOfOwnerNextTurn' as const, ownerId: 'hero' };
  applyCondition(hero, { id: 'c1', kind: 'concealed', sourceId: 'hero', duration: eont, data: { vsId: 'a' }, appliedRound: 1, armed: false });
  applyCondition(hero, { id: 'c2', kind: 'concealed', sourceId: 'hero', duration: eont, data: { vsId: 'b' }, appliedRound: 1, armed: false });
  assert.deepEqual(hero.conditions.filter(c => c.kind === 'concealed').map(c => c.data?.vsId), ['a', 'b']);
  assert.equal(concealmentOf(hero, r.at('a')), 'partial');
  assert.equal(concealmentOf(hero, r.at('b')), 'partial');
  const other = r.at('b');
  applyCondition(other, { id: 'c3', kind: 'concealed', sourceId: 'b', duration: { kind: 'untilEndOfThisTurn' }, appliedRound: 1, armed: false });
  applyCondition(other, { id: 'c4', kind: 'concealed', sourceId: 'hero', duration: { kind: 'untilEndOfEncounter' }, data: { vsId: 'hero' }, appliedRound: 1, armed: false });
  assert.equal(concealmentOf(other, r.at('a')), 'partial', 'the unscoped concealment still answers everybody');
});

// ── 2. "pull each enemy within 2 squares of you 1 square": the count after "of" is the object's radius ──────────────

const LURING: Card = {
  name: 'Luring Steel', usage: 'At-Will', keywords: ['Augmentable', 'Psionic', 'Psychic', 'Weapon'], className: 'Battlemind', range: 'Melee weapon', target: 'One creature',
  attack: 'Constitution vs. AC', hit: '1[W] + Constitution modifier damage. As a free action, you can use your battlemind\'s demand power against the target.',
  effect: 'Until the end of your next turn, whenever an enemy hits any ally who is adjacent to you with a melee attack, that enemy takes psychic damage equal to your Charisma modifier.',
  tiers: { 4: { Hit: '2[W] + Constitution modifier damage, and you pull each enemy within 2 squares of you 1 square. As a free action, you can use your battlemind\'s demand power against each enemy adjacent to you.' } },
};
const moveOf = (list: import('../../src/combat/types.js').Effect[] | undefined) => list?.filter(e => e.kind === 'forcedMove');

test('Luring Steel augment 4 pulls each enemy within 2 squares 1 square (it pulled the target 2)', () => {
  const tier = compile(LURING, '1d8+3').def.augments?.find(a => a.cost === 4);
  assert.deepEqual(moveOf(tier?.hit), [{ kind: 'forcedMove', move: 'pull', squares: 1, who: 'eachEnemyWithin2' }]);
});

test('the same shape across the corpus: the radius is the object, the last count the distance (Grasping Winds, Reaper in Black, Blaze of Ulban)', () => {
  const hit = (text: string) => moveOf(compile({ ...LURING, name: 'Probe', tiers: undefined, effect: undefined, hit: text }).def.hit);
  assert.deepEqual(hit('1[W] + Strength modifier damage, and you pull each enemy within 3 squares of you 2 squares.'), [{ kind: 'forcedMove', move: 'pull', squares: 2, who: 'eachEnemyWithin3' }]);
  assert.deepEqual(hit('In addition, you slide each enemy within 5 squares of the target 1 square.'), [{ kind: 'forcedMove', move: 'slide', squares: 1, who: 'eachEnemyWithin5OfTarget' }]);
  assert.deepEqual(hit('2d8 + Charisma modifier radiant damage, and slide one enemy within 5 squares of the target 2 squares.'), [{ kind: 'forcedMove', move: 'slide', squares: 2, who: 'oneEnemyWithin5OfTarget' }]);
  // "other than the target" leaves the target out of a one-creature pick as it did of an each-subject (Warding Blade).
  assert.deepEqual(hit('2[W] + Wisdom modifier thunder damage, and you push any enemy within 2 squares of you, other than the target, 2 squares.'), [{ kind: 'forcedMove', move: 'push', squares: 2, who: 'oneEnemyWithin2', except: 'target' }]);
  assert.deepEqual(hit('2[W] + Strength modifier damage, and you push each enemy within 3 squares of you, other than the target, 1 square.'), [{ kind: 'forcedMove', move: 'push', squares: 1, who: 'eachEnemyWithin3', except: 'target' }]);
});

test('a within-N object with a filter the who grammar cannot carry stays loud (Windy Assault: "… that is marked by you")', () => {
  const c = compile({ ...LURING, name: 'Windy Assault', tiers: undefined, effect: undefined, hit: 'You then pull each enemy within 5 squares of you that is marked by you 2 squares.' });
  assert.deepEqual(moveOf(c.def.hit), []);
  assert.ok(c.notAutomated.some(n => /marked by you/.test(n)), c.notAutomated.join(' | '));
});

test('in play: augment 4 pulls the enemies within 2 squares 1 square each, the far one stays', () => {
  const card = compile(LURING, '1d8+3').def;
  const r = runner(encounter({
    combatants: [
      pc('mind', { className: 'battlemind', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, abilities, powerPoints: 6, powers: [card] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200, controller: 'host' }),
      monster('near', { pos: { x: 5, y: 7, elev: 0 }, initiativeBonus: 0, maxHp: 200, controller: 'host' }),
      monster('far', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200, controller: 'host' }),
    ],
  }));
  r.start();
  r.d20(18).die(8, 4, 4);
  r.do({ type: 'Attack', actorId: 'mind', powerId: card.id, targetIds: ['orc'], options: { augment: 4 } });
  assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: 6, y: 5 }, 'already adjacent: nowhere nearer to go');
  assert.deepEqual({ x: r.at('near').pos.x, y: r.at('near').pos.y }, { x: 5, y: 6 }, 'pulled 1 square');
  assert.deepEqual({ x: r.at('far').pos.x, y: r.at('far').pos.y }, { x: 9, y: 5 }, 'outside 2 squares');
});

// ── 3. A trigger that answers with its own card spends that card once ───────────────────────────────────────────────

function warCry(usage: PowerDef['usage'] = { kind: 'encounter' }): PowerDef {
  const base = power({
    id: 'pw-war-cry', name: 'War Cry', kind: 'utility', action: 'free', usage,
    area: { kind: 'closeBlast', size: 3 }, targets: { count: 'each', filter: 'enemy' },
    effect: [{ kind: 'forcedMove', move: 'push', squares: 1, who: 'target' }],
  });
  return { ...base, trigger: { when: 'selfKills', who: 'self', actionCost: 'free', label: 'War Cry', then: { power: base } } };
}
function killOne(card: PowerDef, over: Parameters<typeof pc>[1] = {}) {
  const r = runner(encounter({ combatants: [
    pc('barb', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(10, '1d8+4', { id: 'pw-mba' }), card], ...over }),
    minion('goblin', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    minion('goblin2', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0 }),
    monster('orc', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
  ] }));
  r.start();
  r.d20(19);
  const events = r.do({ type: 'Attack', actorId: 'barb', powerId: 'pw-mba', targetIds: ['goblin'] });
  assert.ok(evs(events, 'TriggerFired').some(t => t.label === 'War Cry'), 'War Cry fires on the kill');
  return { r, events };
}

test('War Cry (an encounter card answering with itself) is expended once — one PowerExpended, not two', () => {
  const { r, events } = killOne(warCry());
  assert.equal(evs(events, 'PowerExpended').filter(e => e.powerId === 'pw-war-cry').length, 1);
  assert.equal(r.at('barb').powers.find(p => p.def.id === 'pw-war-cry')?.expended, true);
});

test('a two-use encounter card answering with itself spends ONE use (the trigger expended the whole card and the use took a second)', () => {
  const { r, events } = killOne(warCry({ kind: 'encounter', uses: 2 }));
  const inst = r.at('barb').powers.find(p => p.def.id === 'pw-war-cry')!;
  assert.equal(inst.usesLeft, 1);
  assert.equal(inst.expended, false);
  assert.equal(evs(events, 'PowerExpended').length, 0);
});

test('a pooled card answering with itself draws one use from the pool and is announced once when the pool empties', () => {
  const { r, events } = killOne(warCry({ kind: 'encounter', pool: 'channel divinity' }));
  assert.equal(r.at('barb').usage.pools?.['channel divinity'], 0);
  assert.equal(evs(events, 'PowerExpended').length, 1);
});

test('a pooled card answers only while its pool can pay (a sibling\'s draw had left it firing for nothing)', () => {
  const sibling = power({ id: 'pw-sibling', name: 'Sibling', kind: 'utility', action: 'minor', usage: { kind: 'encounter', pool: 'channel divinity' }, area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' } });
  const r = runner(encounter({ combatants: [
    pc('barb', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(10, '1d8+4', { id: 'pw-mba' }), warCry({ kind: 'encounter', pool: 'channel divinity' }), sibling] }),
    minion('goblin', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    monster('orc', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
  ] }));
  r.start();
  r.do({ type: 'UsePower', actorId: 'barb', powerId: 'pw-sibling' } as never);
  assert.equal(r.at('barb').usage.pools?.['channel divinity'], 0);
  r.d20(19);
  const events = r.do({ type: 'Attack', actorId: 'barb', powerId: 'pw-mba', targetIds: ['goblin'] });
  assert.ok(!evs(events, 'TriggerFired').some(t => t.label === 'War Cry'), 'the pool is dry');
});

// ── 4. A zone's "enters" receipt is once per TURN, not once per round ───────────────────────────────────────────────

test('a creature that entered a zone on its own turn takes the enter effect again when pulled back in on an ally\'s turn of the same round', () => {
  const field = power({
    id: 'pw-field', name: 'Flame Field', usage: { kind: 'daily' }, keywords: ['zone', 'fire'],
    area: { kind: 'areaBurst', size: 1, within: 10 }, targets: { count: 'each', filter: 'enemy' },
    effect: [{ kind: 'zone', label: 'Flame Field', shape: { kind: 'areaBurst', size: 1, within: 10 }, duration: 'encounter', effects: { onEnter: [{ kind: 'damage', damage: { flat: 5, type: ['fire'] } }], filter: 'enemy' } }],
  });
  const tug = power({ id: 'pw-tug', name: 'Tug', kind: 'utility', usage: { kind: 'atWill' }, area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' },
    effect: [{ kind: 'forcedMove', move: 'pull', squares: 2, who: 'target' }] });
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, powers: [field] }),
    monster('orc', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 10, speed: 8, maxHp: 60, controller: 'host' }),
    pc('ally', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0, powers: [tug] }),
  ] }));
  r.start();
  r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-field', origin: cell(6, 5) });
  r.endTurn();
  assert.equal(r.turn(), 'orc');
  const round = r.state.round;
  r.do({ type: 'Move', actorId: 'orc', path: [cell(8, 5), cell(7, 5), cell(8, 5)], mode: 'walk' });
  assert.equal(r.at('orc').hp, 55, 'entered once on its own turn');
  r.endTurn();
  assert.equal(r.turn(), 'ally');
  assert.equal(r.state.round, round, 'the same round');
  const pulled = r.do({ type: 'UsePower', actorId: 'ally', powerId: 'pw-tug', targetIds: ['orc'] });
  assert.ok(evs(pulled, 'ZoneEntered').some(e => e.combatantId === 'orc'), JSON.stringify(r.at('orc').pos));
  assert.equal(r.at('orc').hp, 50, 'a new turn: the enter effect again');
});

// ── 5. "any enemy that ends its turn adjacent to you" is that enemy's END OF TURN, not the end of a move ────────────

const CONFLICTED: Card = {
  name: 'Conflicted Emotions', usage: 'At-Will', keywords: ['Augmentable', 'Psionic', 'Psychic', 'Weapon'], className: 'Ardent', range: 'Melee weapon', target: 'One creature',
  attack: 'Charisma vs. AC', hit: '1[W] + Charisma modifier damage. The target takes psychic damage equal to your Wisdom modifier if it ends its next turn adjacent to one of its allies.',
  tiers: { 4: { Hit: '2[W] + Charisma modifier damage.', Effect: 'Until the start of your next turn, any enemy that ends its turn adjacent to you takes 5 psychic damage and grants combat advantage until the end of your next turn.', Target: 'Each enemy in burst', 'Attack Type': 'Close burst 1' } },
};
const grantOf4 = (d: PowerDef) => d.augments?.find(a => a.cost === 4)?.effect?.find((e): e is Extract<import('../../src/combat/types.js').Effect, { kind: 'grantTrigger' }> => e.kind === 'grantTrigger');

test('Conflicted Emotions augment 4 answers the enemy\'s end of turn beside you (it was the end of a move, any side)', () => {
  const g = grantOf4(compile(CONFLICTED, '1d8+1').def);
  assert.equal(g?.trigger.when, 'endOfTurn');
  assert.equal(g?.trigger.who, 'enemy');
  assert.deepEqual(g?.trigger.filter, { adjacent: true });
});

test('in play: the enemy that walks up and away takes nothing; the one that ends its turn beside the ardent takes 5 psychic and grants CA', () => {
  const card = compile(CONFLICTED, '1d8+1').def;
  const r = runner(encounter({ combatants: [
    pc('ardent', { className: 'ardent', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, abilities, powerPoints: 6, powers: [card] }),
    monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 200, controller: 'host', speed: 6 }),
    monster('gob', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 5, maxHp: 200, controller: 'host', speed: 6 }),
  ] }));
  r.start();
  r.d20(1).die(8, 1, 1);
  r.do({ type: 'Attack', actorId: 'ardent', powerId: card.id, targetIds: ['orc'], options: { augment: 4 } });
  r.endTurn();
  assert.equal(r.turn(), 'orc');
  const orcHp = r.at('orc').hp;
  const stays = r.endTurn(); // the orc ends its turn where it stands, beside the ardent
  assert.equal(r.at('orc').hp, orcHp - 5, JSON.stringify(evs(stays, 'NotAutomated')));
  assert.ok(r.at('orc').conditions.some(c => c.kind === 'grantingAdvantage'), 'grants combat advantage');
  assert.equal(r.turn(), 'gob');
  const gobHp = r.at('gob').hp;
  r.do({ type: 'Move', actorId: 'gob', path: [cell(8, 8), cell(7, 7), cell(6, 6)], mode: 'walk' });
  assert.equal(r.at('gob').hp, gobHp, 'ending a MOVE beside the ardent is not the end of its turn');
  r.do({ type: 'Move', actorId: 'gob', path: [cell(7, 7)], mode: 'walk' });
  r.endTurn();
  assert.equal(r.at('gob').hp, gobHp, 'it walked away before its turn ended');
});

test('a boundary head with a second event joined on is reported whole, never dealt to the user (Avenging Echo, Ring of Shadow Guard)', () => {
  const hit = (text: string) => compile({ ...CONFLICTED, name: 'Probe', tiers: undefined, hit: text });
  const echo = hit('1[W] + Wisdom modifier damage. Until the end of your next turn, any enemy that ends its turn adjacent to you or that hits or misses you takes 5 radiant damage.');
  assert.ok(!echo.def.hit.some(e => e.kind === 'grantTrigger'), JSON.stringify(echo.def.hit));
  assert.ok(echo.notAutomated.some(n => /or that hits or misses you/.test(n)));
  const ring = compile({ ...CONFLICTED, name: 'Probe', tiers: undefined, hit: '1[W] + Charisma modifier damage.', effect: 'Until the end of your next turn, any enemy that starts its turn or moves adjacent to you takes 2d10 cold and necrotic damage.' });
  assert.ok(!ring.def.effect.some(e => e.kind === 'grantTrigger'), JSON.stringify(ring.def.effect));
  assert.ok(ring.notAutomated.some(n => /starts its turn or moves adjacent/.test(n)));
});

// ── 6. An offered attack window aimed at a creature that has already dropped is not offered ─────────────────────────

test('"your attack reduces an enemy to 0 hit points" → an attack at that enemy: not offered (it was offered, then refused when used)', () => {
  const base = power({ id: 'pw-follow', name: 'Follow-Through Strike', usage: { kind: 'encounter' }, action: 'free', keywords: ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 10, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }] });
  const card: PowerDef = { ...base, trigger: { when: 'selfKills', who: 'self', actionCost: 'free', label: 'Follow-Through Strike', then: { power: base } } };
  const r = runner(encounter({
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, controller: 'player:u1', powers: [mba(10, '1d8+4', { id: 'pw-mba' }), card] }),
      minion('goblin', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
      monster('orc', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ],
    options: { autoPlayerReactions: false },
  }));
  r.start();
  r.d20(19);
  const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-mba', targetIds: ['goblin'] });
  assert.ok(evs(events, 'Died').some(d => d.combatantId === 'goblin'));
  assert.ok(!r.state.pendingDecisions.some(d => d.kind === 'reaction'), JSON.stringify(r.state.pendingDecisions.map(d => d.kind)));
  assert.ok(evs(events, 'Note').some(n => /Follow-Through Strike: not offered — goblin has already dropped/.test(n.text)), JSON.stringify(evs(events, 'Note').map(n => n.text)));
  assert.equal(r.at('hero').powers.find(p => p.def.id === 'pw-follow')?.expended, false, 'nothing spent');
});

// ── 7. A monster power's printed Requirement is read: checked, met by the one form it is played in, or reported ──────


const HENGEYOKAI = JSON.parse(readFileSync(new URL('./fixtures/found-bugs-hengeyokai.json', import.meta.url), 'utf8'));

test('the MM3 "Requirement:" line reaches the parsed power (Badger Hengeyokai Chanshi: it was dropped by the parser)', () => {
  const m = parseCompendiumMonster(HENGEYOKAI)!;
  assert.equal(m.powers.find(p => p.name === 'Savage Demise')?.requirement, 'The hengeyokai must be in badger or hybrid form.');
  assert.equal(m.powers.find(p => p.name === 'Guan Dao')?.requirement, 'The hengeyokai must be in human or hybrid form.');
});

test('one form meets every form requirement (hybrid): the hengeyokai is played in it, its powers stay usable and unnoted', () => {
  const m = parseCompendiumMonster(HENGEYOKAI)!;
  assert.equal(monsterPlayedForm(m), 'hybrid');
  const c = compileMonster(m);
  for (const name of ['Guan Dao', 'Slashing Arc', 'Trip Up', 'Savage Demise']) {
    const p = c.powers.find(x => x.name === name)!;
    assert.ok(!(p.notAutomated ?? []).some(n => /requirement/.test(n)), `${name}: ${JSON.stringify(p.notAutomated)}`);
    assert.equal(p.requires, undefined);
  }
});

test('forms that exclude one another are reported on each power (the Builder: warforged form, ooze form; a barghest: wolf, hobgoblin)', () => {
  assert.equal(monsterPlayedForm({ name: 'Builder', powers: [{ requirement: 'The Builder must be in warforged form.' }, { requirement: 'The Builder must be in ooze form.' }] as never }), null);
  assert.deepEqual(monsterRequirement('The Builder must be in warforged form.', 'Builder', null), { requires: null, unread: ['The Builder must be in warforged form'] });
  assert.deepEqual(monsterRequirement('usable only in wolf form', 'Barghest Battle Lord', null).unread, ['usable only in wolf form']);
});

test('the creature\'s own state is checked: bloodied, charging, grabbing or not, a condition it must not have; the target\'s state as the target line reads it', () => {
  const r = (t: string, form: string | null = null) => monsterRequirement(t, 'Akadala, the Yellow Fang', form).requires;
  assert.deepEqual(r('The drake must be bloodied'), { kind: 'self.bloodied' });
  assert.deepEqual(r('usable only while bloodied'), { kind: 'self.bloodied' });
  assert.deepEqual(r('usable only when charging'), { kind: 'charging' });
  assert.deepEqual(r('The ankheg cannot be grabbing a creature.'), { kind: 'not', p: { kind: 'self.grabbing' } });
  assert.deepEqual(r('The tentacle must have a creature grabbed.'), { kind: 'self.grabbing' });
  assert.deepEqual(r('usable only while the goblin mass has a creature grabbed'), { kind: 'self.grabbing' });
  assert.deepEqual(r('Akadala must not be slowed.'), { kind: 'not', p: { kind: 'self.has', condition: 'slowed' } });
  assert.deepEqual(r('Akadala must be in snake or hybrid form and not be grabbing a creature.', 'hybrid'), { kind: 'not', p: { kind: 'self.grabbing' } });
  assert.deepEqual(r('The target must be immobilized, stunned, or unconscious.'), { kind: 'or', any: [{ kind: 'target.has', condition: 'immobilized' }, { kind: 'target.has', condition: 'stunned' }, { kind: 'target.has', condition: 'unconscious' }] });
  // What the engine does not track for a monster is reported, never passed.
  for (const t of ['The decapus must be climbing.', 'The dune king must be underground.', 'usable only while wielding a battleaxe', 'The lunatic must not be grabbing more than one creature.']) {
    assert.deepEqual(monsterRequirement(t, 'X').unread.length, 1, t);
  }
});

test('in play: "must be bloodied" refuses the power above the bloodied value (it was usable at full hit points)', () => {
  const m = parseCompendiumMonster(HENGEYOKAI)!;
  const gated = { ...m, powers: m.powers.map(p => p.name === 'Guan Dao' ? { ...p, requirement: 'The hengeyokai must be bloodied.' } : p) };
  const c = compileMonster(gated);
  const guan = c.powers.find(p => p.name === 'Guan Dao')!;
  assert.deepEqual(guan.requires, { kind: 'self.bloodied' });
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0 }),
    monster('henge', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 64, controller: 'host', powers: [guan] }),
  ] }));
  r.start();
  assert.equal(r.check({ type: 'Attack', actorId: 'henge', powerId: guan.id, targetIds: ['hero'] }).legal, false);
  r.state.combatants.henge.hp = 30;
  assert.equal(r.check({ type: 'Attack', actorId: 'henge', powerId: guan.id, targetIds: ['hero'] }).legal, true);
});

test('a printed "must not be grabbing" wins over the grab the rider text implied (Azraloka\'s Sailing Grab was usable only while grabbing)', () => {
  const m = parseCompendiumMonster(HENGEYOKAI)!;
  const sailing = { ...m.powers.find(p => p.name === 'Guan Dao')!, name: 'Sailing Grab', requirement: 'The azraloka must not be grabbing a creature.',
    hitEffect: 'and the azraloka grabs the target (escape DC 18). The azraloka pulls the grabbed creature with it while it moves.' };
  const c = compileMonster({ ...m, name: 'Azraloka', powers: [sailing] });
  assert.deepEqual(c.powers[0].requires, { kind: 'not', p: { kind: 'self.grabbing' } });
});

// ── 8. "The troll is destroyed." on its own death response is the death already applied ─────────────────────────────

const TROLL = JSON.parse(readFileSync(new URL('./fixtures/found-bugs-bladerager-troll.json', import.meta.url), 'utf8'));

test('Bladerager Troll: Death Burst\'s "The troll is destroyed." is read as the death already applied — no note (it was NotAutomated on every death)', () => {
  const c = compileMonster(parseCompendiumMonster(TROLL)!);
  const burst = c.powers.find(p => p.name === 'Death Burst')!;
  assert.equal(burst.trigger?.when, 'drops');
  assert.ok(!c.coverage.misses.some(x => /destroyed/.test(x.text)), JSON.stringify(c.coverage.misses));
  assert.ok(!JSON.stringify(burst).includes('"notAutomated":["The troll is destroyed"'));
  // The attack itself still answers the drop.
  assert.equal(burst.trigger?.then.power?.attack?.vs, 'ref');
});

test('only the creature itself, only on its own death: another thing destroyed, or the same words off a death response, stay noted', () => {
  const m = parseCompendiumMonster(TROLL)!;
  const other = { ...m, powers: m.powers.map(p => p.name === 'Death Burst' ? { ...p, effect: 'The skull totem is destroyed.' } : p) };
  assert.ok(compileMonster(other).coverage.misses.some(x => /skull totem is destroyed/.test(x.text)));
  const notDeath = { ...m, powers: m.powers.map(p => p.name === 'Death Burst' ? { ...p, triggerCondition: 'The troll is hit by a fire attack.' } : p) };
  assert.ok(compileMonster(notDeath).coverage.misses.some(x => /troll is destroyed/.test(x.text)));
});

test('in play: the troll\'s death burst goes off when it drops, and the log says nothing of "destroyed"', () => {
  const c = compileMonster(parseCompendiumMonster(TROLL)!);
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(30, '1d8+400', { id: 'pw-mba' })] }),
    monster('troll', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 20, size: 'large', powers: c.powers }),
    monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
  ] }));
  r.start();
  r.d20(19, 15);
  const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-mba', targetIds: ['troll'] });
  assert.ok(evs(events, 'Died').some(d => d.combatantId === 'troll'));
  assert.ok(evs(events, 'TriggerFired').some(t => t.label === 'Death Burst'), JSON.stringify(evs(events, 'TriggerFired')));
  assert.ok(!evs(events, 'NotAutomated').some(n => /destroyed/.test(n.text)), JSON.stringify(evs(events, 'NotAutomated')));
});

// ── 9. "+ Strength, Dexterity, or Constitution damage" — the word "modifier" left out is still the modifier ───────────

test('Venomous Bloodfang: the head keeps its ability (it was 1[W] alone) — the sheet\'s parse and the compiler\'s', () => {
  const VENOM: Card = {
    name: 'Venomous Bloodfang', usage: 'Encounter', keywords: ['Arcane', 'Necrotic', 'Weapon'], className: 'Spellscarred', range: 'Melee weapon', target: 'One creature',
    attack: 'Strength vs. AC, Dexterity vs. AC, or Constitution vs. AC', hit: '1[W] + Strength, Dexterity, or Constitution damage + 2d6 necrotic damage. You regain hit points equal to twice the necrotic damage you dealt.',
  };
  const head = compile(VENOM).def.hit.find(e => e.kind === 'damage');
  assert.equal(head?.kind === 'damage' ? head.damage.ability : null, 'dex');
  assert.deepEqual(head?.kind === 'damage' ? head.damage.abilityAny : null, ['str', 'dex', 'con']);
  assert.deepEqual(parseDamageLine(VENOM.hit)?.abilityGroups, [['str', 'dex', 'con']]);
  assert.deepEqual(parseDamageLine('5[W] + Strength damage, and you can push the target 1 square.')?.abilityGroups, [['str']]);
  assert.deepEqual(parseDamageLine('1d10 + Wisdom cold damage, and the target is immobilized until the end of your next turn.')?.abilityGroups, [['wis']]);
  // The spelled-out word is untouched, and a sentence that is not an added term is not read.
  assert.equal(restoreModifierWord('2[W] + Strength or Charisma modifier damage.'), '2[W] + Strength or Charisma modifier damage.');
  assert.equal(restoreModifierWord('You gain a bonus to damage rolls equal to your Strength.'), 'You gain a bonus to damage rolls equal to your Strength.');
});

// ── 10. Cunning Cyclone's Special: a class feature's damage rider changed by the card is reported, not dropped ───────

test('Cunning Cyclone: the Sneak Attack split on the Special line is noted (it was dropped without a word)', () => {
  const c = compile({
    name: 'Cunning Cyclone', usage: 'Encounter', keywords: ['Martial', 'Rattling', 'Weapon'], className: 'Rogue', range: 'Close burst 1', target: 'Each enemy in burst you can see',
    attack: 'Dexterity vs. AC', hit: '1[W] + Dexterity modifier damage.',
    special: 'If you have combat advantage against more than one target, you can deal one die of Sneak Attack damage to each target that you have combat advantage against, rather than dealing all your Sneak Attack damage to one target. This counts as one use of Sneak Attack, regardless of the number of targets.',
  });
  assert.ok(c.notAutomated.some(n => /one die of Sneak Attack damage to each target/.test(n)), c.notAutomated.join(' | '));
});

test('"Using this power doesn\'t provoke opportunity attacks" on the Special line is the card\'s no-provoke (Elf-Eyed Archery); "… from the target" is reported', () => {
  const card = (special: string) => compile({ name: 'Probe Shot', usage: 'At-Will', keywords: ['Martial', 'Weapon'], className: 'Ranger', range: 'Ranged weapon', target: 'One creature', attack: 'Dexterity vs. AC', hit: '1[W] + Dexterity modifier damage.', special });
  assert.equal(card('Using this power doesn\'t provoke opportunity attacks.').def.noProvoke, true);
  const scoped = card('Using this power doesn\'t provoke an opportunity attack from the target.');
  assert.ok(!scoped.def.noProvoke);
  assert.ok(scoped.notAutomated.some(n => /from the target/.test(n)));
});

// ── 11. "You make a skill check and dislike the result" is not the owner's attack roll ──────────────────────────────

test('Ancestral Guidance: a skill-check head no longer answers the owner\'s attack rolls; it is reported', () => {
  const c = compile({ name: 'Ancestral Guidance', usage: 'Encounter', keywords: ['Channel Divinity', 'Divine'], className: 'Feat', range: 'Personal', target: '', attack: '', hit: '',
    effect: 'You gain a power bonus to the triggering roll equal to your Wisdom modifier.', trigger: 'You make a skill check and dislike the result', action: 'Free Action' });
  assert.notEqual(c.def.trigger?.when, 'madeAttackRoll');
  assert.ok(c.notAutomated.some(n => /skill check and dislike the result/.test(n)), c.notAutomated.join(' | '));
  // Re-pinned by 0.8.351 O-REROLL-B: "You roll initiative and dislike the result" is the start of the fight (an initiative
  // reroll answers it — Time Link Armor), and a skill check's head is the failed check (only a reroll answers it; this
  // card's bonus is by hand, said in the note above).
  assert.deepEqual(parseTriggerText('You roll initiative and dislike the result.'), { when: 'startOfEncounter', who: 'self' });
  // 0.8.348 (D-REROLL): the owner's own damage roll disliked is its hit — the attacker's hit window, where the damage is
  // shown before it lands and a `rerollDamage` answer is offered (Rageblood Armor). It is still not an attack roll.
  assert.deepEqual(parseTriggerText('You make a damage roll and dislike the result.'), { when: 'hit', who: 'self' });
  // Merged with the damage-interrupts lane: a saving throw disliked is the owner's FAILED SAVE (the failed-save window
  // answers it with a reroll or a bonus) and is read before this rule — not an attack roll, and no longer unread.
  assert.deepEqual(parseTriggerText('You make a saving throw and dislike the result.'), { when: 'saveFailed', who: 'self' });
  // A head that includes an attack roll keeps the attack-roll reading (Elven Accuracy, Fool's Luck, Stone of Good Luck).
  for (const head of ['You make an attack roll and dislike the result.', 'You roll a skill check, ability check, or attack roll and dislike the result.', 'You make an attack or a damage roll using this orb and dislike the result.']) {
    assert.equal(parseTriggerText(head)?.when, 'madeAttackRoll', head);
  }
});

// ── 12. Webs of Darkness: "the target is slowed and all creatures have concealment against the target" — both halves ─

test('Webs of Darkness: the slow is read beside the concealment (the psionic lane had made it a note)', () => {
  const c = compile({ name: 'Webs of Darkness', usage: 'Encounter', keywords: [], className: 'Feat', range: 'Close blast 3', target: 'Each creature in blast',
    attack: 'Intelligence + 4 vs. Reflex', hit: 'Until the end of your next turn, the target is slowed and all creatures have concealment against the target.' });
  assert.deepEqual(c.def.hit, [
    { kind: 'condition', condition: 'attacksConcealed', duration: 'eont', who: 'target', data: {} },
    { kind: 'condition', condition: 'slowed', duration: 'eont', who: 'target' },
  ]);
  assert.deepEqual(c.notAutomated, []);
});

// ── 13. A psionic "(Augment N)" card variant on a sheet plays as its base power ─────────────────────────────────────

test('an "(Augment N)" sub-entry resolves to its base entry by the augments relationship (Mind Lock (Augment 0) on a saved sheet)', () => {
  const variant = { entry: { name: 'Mind Lock (Augment 0)' }, relationships: [
    { relationship: 'augments', direction: 'from', entry: { id: 'base-mind-lock', category: 'power' } },
    { relationship: 'belongs_to', direction: 'from', entry: { id: 'psion', category: 'class' } },
  ] };
  assert.equal(augmentVariantBaseId(variant), 'base-mind-lock');
  assert.equal(augmentVariantBaseId({ entry: { name: 'Mind Lock' }, relationships: variant.relationships }), null, 'the base itself');
  assert.equal(augmentVariantBaseId({ entry: { name: 'Aspect of Living Stone (Augment 1)' }, relationships: [] }), null, 'no base named: the card as it is');
});

test('the base aspect daily carries the grant the "(Augment 0)" variant printed as bare notes (Aspect of Living Stone)', () => {
  const GRANT = 'While in this aspect, you can use the following augmentation with your battlemind at-will attack powers that are augmentable. This augmentation is in addition to the effects that an at-will power might have; this augmentation doesn\'t supersede them.';
  const base = { name: 'Aspect of Living Stone', usage: 'Daily', keywords: ['Polymorph', 'Psionic', 'Weapon'], className: 'Battlemind', range: 'Close burst 1', target: 'Each enemy you can see in burst',
    attack: 'Constitution vs. AC', hit: '1[W] + Constitution modifier damage, and you knock the target prone.', miss: 'Half damage.',
    effect: `You assume the aspect of living stone until the end of the encounter. ${GRANT}` };
  const variant = compile({ ...base, name: 'Aspect of Living Stone (Augment 0)' });
  const main = compile({ ...base, tiers: { 1: { Effect: 'You gain resist 5 to all damage until the end of your next turn. In addition, choose a single creature hit by the at-will attack. That creature takes extra damage equal to your Wisdom modifier.' } } });
  const grants = (d: PowerDef) => d.effect.flatMap(e => e.kind === 'stance' ? e.grantAugments ?? [] : []);
  assert.equal(grants(variant.def).length, 0, 'the variant alone grants nothing');
  assert.equal(grants(main.def).length, 1, 'the base card grants the augmentation');
});
