/**
 * 0.8.331 (lane items-owed-1003) — the 0.8.330 lanes' "not reached" lists: Sonic Burst, Expeditious Retreat,
 * Restorative Infusion, Inspiring Presence, Hidden Strike, Skald's Armor, the item lines, Blood Apricot, and the
 * implement's own "with this implement" scope. Card text as production prints it (https://heroic4e.com/api/entries/<id>);
 * each rule reads a sentence SHAPE, and the corpus count for the shape is in the comment beside the rule.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.331-items-owed.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { compileItem, type ItemInput } from '../../src/combat/compileItemPower.js';
import type { PowerDef } from '../../src/combat/index.js';
import { arena, encounter, evs, mba, monster, pc, runner } from './harness.js';

const ctx = { level: 15, abilities: { str: 18, con: 18, dex: 16, int: 16, wis: 16, cha: 14 }, weaponDieExpr: '1d8' };

const ITEM_CTX = { level: 10, abilities: { str: 16, con: 12, dex: 18, int: 10, wis: 12, cha: 16 }, weaponDieExpr: '1d8', className: 'bard' };
const item = (over: Partial<ItemInput> & { name: string; fields: Record<string, string> }): ItemInput => ({
  id: `it-${over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, enhancement: null, level: 10, hasBuilderRules: true, ...over,
});

function compile(input: Partial<PcPowerInput> & { name: string }, change: Partial<typeof ctx> = {}) {
  return compilePcPower({
    id: input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), usage: 'Encounter', actionType: 'Standard action',
    attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: [], className: null,
    target: 'One creature', attackLine: null, hitLine: null, missLine: null, effectLine: null,
    specialLine: null, computedAttackBonus: 7, computedDamageExpression: null, targetDefense: 'AC',
    ...input,
  }, { ...ctx, ...change });
}

// ── 1. "twice your speed" (Expeditious Retreat, Sonic Burst; 12 corpus cards shift or move it) ──────────────────

const EXPEDITIOUS_RETREAT = {
  name: 'Expeditious Retreat', className: 'Wizard', keywords: ['Arcane'], usage: 'Daily', actionType: 'Move Action',
  attackType: 'Personal', rangeLine: 'Personal', target: null, computedAttackBonus: null, targetDefense: null,
  effectLine: 'You shift up to twice your speed.',
};
const SONIC_BURST = {
  name: 'Sonic Burst', className: 'Battlemind', keywords: ['Psionic', 'Thunder', 'Weapon'], usage: 'Daily', attackType: 'Close burst 1', rangeLine: 'Close burst 1',
  target: 'Each creature in burst', attackLine: 'Constitution vs. Fortitude', targetDefense: 'Fortitude',
  hitLine: '3[W] + Constitution modifier thunder damage, you push the target 3 squares, and the target is deafened (save ends).',
  missLine: 'Half damage, and you push the target 1 square.',
  effectLine: 'You shift twice your speed and make the following attack at any point during this movement.',
};

test('"You shift up to twice your speed" is a shift of the speed times two; nothing is left noted', () => {
  const c = compile(EXPEDITIOUS_RETREAT);
  assert.deepEqual(c.notAutomated, []);
  assert.deepEqual(c.def.effect, [{ kind: 'shift', squares: 'speed', times: 2, who: 'self' }]);
});

test('Sonic Burst: the shift before the burst is twice the speed; only the "move on after the attack" half stays said', () => {
  const c = compile(SONIC_BURST);
  assert.deepEqual(c.def.before, [{ kind: 'shift', squares: 'speed', times: 2, who: 'self', timing: 'before' }]);
  // 0.8.351 (O-ITEMS): the rest of the shift after the attack is the card's Effect line now; nothing is said.
  assert.deepEqual(c.notAutomated, []);
  assert.deepEqual(c.def.effect, [{ kind: 'shift', squares: 'speed', times: 2, who: 'self', remainder: true }]);
});

test('the siblings: "You move twice your speed" (Racing Fire of Ulban) and "a number of squares equal to twice your speed"', () => {
  const move = compile({ ...EXPEDITIOUS_RETREAT, name: 'Racing Fire of Ulban', effectLine: 'You move twice your speed.' });
  assert.deepEqual(move.def.effect, [{ kind: 'move', squares: 'speed', times: 2, who: 'self' }]);
  const eq = compile({ ...EXPEDITIOUS_RETREAT, name: 'Probe Stride', effectLine: 'You shift a number of squares equal to twice your speed.' });
  assert.deepEqual(eq.def.effect, [{ kind: 'shift', squares: 'speed', times: 2, who: 'self' }]);
});

test('a forced move has no multiplier: "slide the target twice its speed" is reported, not slid once', () => {
  const c = compile({ name: 'Probe Hurl', attackLine: 'Strength vs. Fortitude', hitLine: 'You slide the target twice its speed.' });
  assert.equal(c.def.hit?.effects?.some(e => e.kind === 'forcedMove') ?? false, false, JSON.stringify(c.def.hit));
  assert.ok(c.notAutomated.some(n => /twice its speed/.test(n)), c.notAutomated.join(' | '));
});

function retreat(slowed = false) {
  const def = compile(EXPEDITIOUS_RETREAT).def;
  const r = runner(encounter({
    battlefield: arena(20, 12),
    combatants: [
      pc('wiz', { pos: { x: 1, y: 5, elev: 0 }, speed: 6, initiativeBonus: 30, maxHp: 60, controller: 'player:u', powers: [def] }),
      monster('orc', { pos: { x: 11, y: 11, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
    ],
    options: { autoPlayerReactions: false, reactionWindowMs: 0 },
  }));
  r.start();
  if (slowed) r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'wiz', effect: { kind: 'condition', condition: 'slowed', duration: 'encounter' } });
  r.do({ type: 'UsePower', actorId: 'wiz', powerId: def.id });
  const d = r.state.pendingDecisions.find(x => x.kind === 'moveDestination' && x.forId === 'wiz');
  assert.ok(d && d.kind === 'moveDestination', `the destination window opened: ${r.state.pendingDecisions.map(x => x.kind).join(',')}`);
  return { r, d };
}

test('in play: speed 6 shifts up to 12 squares, and the wizard lands where the seat picks', () => {
  const { r, d } = retreat();
  assert.equal(d.squares, 12);
  const far = d.candidates.reduce((a, c) => Math.max(a, Math.max(Math.abs(c.x - 1), Math.abs(c.y - 5))), 0);
  assert.equal(far, 12, 'the farthest square offered is 12 away');
  r.do({ type: 'ChooseMoveDestination', actorId: 'wiz', decisionId: d.id, cell: { x: 13, y: 5 } });
  assert.deepEqual({ x: r.at('wiz').pos.x, y: r.at('wiz').pos.y }, { x: 13, y: 5 });
  assert.equal(evs(r.log, 'AttackDeclared').length, 0, 'a shift provokes nothing');
});

test('in play, slowed: twice the slowed speed of 2 — a power that moves farther than the speed, as the run does', () => {
  const { d } = retreat(true);
  assert.equal(d.squares, 4);
});

// ── 2. Inspiring Presence: two warlords, one heal ("from only one of them (the ally's choice)") ──────────────────

const INSPIRING_PRESENCE = 'When an ally who can see you spends an action point to take an extra action, that ally also regains hit points equal to one-half your level + your Charisma modifier.\rIf the ally can see multiple warlord allies who have this class feature, the ally regains hit points from only one of them (the ally\'s choice).';
const presence = (level: number, cha: number) => compileFeature(
  { id: 'ID_FMP_CLASS_FEATURE_INSPIRING_PRESENCE', name: 'Inspiring Presence', kind: 'classFeature', text: INSPIRING_PRESENCE, hasBuilderRules: false, level: 1, owner: null },
  { level, abilities: { str: 14, con: 12, dex: 10, int: 12, wis: 10, cha }, className: 'warlord' },
);

test('Inspiring Presence: the stacking sentence is read onto the heal trigger; nothing is left noted', () => {
  const c = presence(6, 18);
  assert.deepEqual(c.notAutomated, []);
  assert.equal(c.triggers.length, 1);
  assert.equal(c.triggers[0].when, 'spendActionPoint');
  assert.equal(c.triggers[0].filter?.oneAmongOwners, true);
  assert.deepEqual(c.triggers[0].then.effects, [{ kind: 'heal', amount: 3 + 4, who: 'triggeringAlly' }]);
});

test('the hybrid variant (no stacking sentence) is not bound; a card whose sentence has no trigger to bind says so', () => {
  const hybrid = compileFeature({ id: 'h', name: 'Inspiring Presence (Hybrid)', kind: 'classFeature', text: INSPIRING_PRESENCE.split('\r')[0], hasBuilderRules: false, level: 1, owner: null }, { level: 6, abilities: { str: 14, con: 12, dex: 10, int: 12, wis: 10, cha: 18 }, className: 'warlord' });
  assert.equal(hybrid.triggers[0].filter?.oneAmongOwners, undefined);
  const lone = compileFeature({ id: 'l', name: 'Probe Presence', kind: 'classFeature', text: 'If the ally can see multiple warlord allies who have this class feature, the ally regains hit points from only one of them (the ally\'s choice).', hasBuilderRules: false, level: 1, owner: null }, { level: 6, abilities: { str: 14, con: 12, dex: 10, int: 12, wis: 10, cha: 18 }, className: 'warlord' });
  assert.equal(lone.notAutomated.length, 1);
});

test('in play: an ally spending an action point beside two warlords regains the larger of the two heals, once', () => {
  const r = runner(encounter({
    combatants: [
      pc('ally', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, actionPoints: 1, maxHp: 60 }),
      pc('wl1', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 5, className: 'warlord', triggers: presence(6, 14).triggers }),
      pc('wl2', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 4, className: 'warlord', triggers: presence(6, 20).triggers }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 1 }),
    ],
  }));
  r.start();
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'ally', effect: { kind: 'damage', damage: { flat: 30, type: [] } } });
  const events = r.do({ type: 'SpendActionPoint', actorId: 'ally' });
  const heals = evs(events, 'Healed').filter(h => h.targetId === 'ally');
  assert.equal(heals.length, 1, JSON.stringify(heals));
  assert.equal(r.at('ally').hp, 30 + 3 + 5, "wl2's heal (one-half 6 + Cha 20's +5), not wl1's +2, and not both");
});

test('in play: one warlord alone still heals (the binding only chooses among copies)', () => {
  const r = runner(encounter({
    combatants: [
      pc('ally', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, actionPoints: 1, maxHp: 60 }),
      pc('wl1', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 5, className: 'warlord', triggers: presence(6, 14).triggers }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 1 }),
    ],
  }));
  r.start();
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'ally', effect: { kind: 'damage', damage: { flat: 30, type: [] } } });
  r.do({ type: 'SpendActionPoint', actorId: 'ally' });
  assert.equal(r.at('ally').hp, 30 + 3 + 2);
});

// ── 3. Restorative Infusion: the temporary hit points the target can pass on ─────────────────────────────────────

const RESTORATIVE_INFUSION = {
  name: 'Restorative Infusion', className: 'Artificer', keywords: ['Arcane'], usage: 'Daily', actionType: 'Minor Action',
  attackType: 'Ranged 5', rangeLine: 'Ranged 5', target: 'You or one ally', computedAttackBonus: null, targetDefense: null,
  effectLine: 'The target gains 20 temporary hit points. As a minor action, the target can transfer any number of these temporary hit points to an ally within 5 squares of him or her.',
};

test('Restorative Infusion: the 20 temporary hit points and a one-use minor action that passes them on; nothing noted', () => {
  const c = compile(RESTORATIVE_INFUSION);
  assert.deepEqual(c.notAutomated, []);
  assert.deepEqual(c.def.effect, [
    { kind: 'heal', tempHp: 20, who: 'target' },
    { kind: 'grantedAction', action: 'minor', once: true, duration: 'encounter', effects: [{ kind: 'choose', who: 'oneAllyWithin5', then: [{ kind: 'transferTempHp', max: 20, who: 'oneAllyWithin5' }] }], who: 'target' },
  ]);
});

test('the transfer with no temporary hit points granted before it is reported, not granted', () => {
  const c = compile({ ...RESTORATIVE_INFUSION, name: 'Probe Transfer', effectLine: 'As a minor action, the target can transfer any number of these temporary hit points to an ally within 5 squares of him or her.' });
  assert.equal(c.def.effect?.some(e => e.kind === 'grantedAction') ?? false, false);
  assert.equal(c.notAutomated.length, 1);
});

function infusion() {
  const def = compile(RESTORATIVE_INFUSION).def;
  const r = runner(encounter({
    combatants: [
      pc('art', { pos: { x: 1, y: 1, elev: 0 }, initiativeBonus: 30, className: 'artificer', powers: [def] }),
      pc('fig', { pos: { x: 5, y: 1, elev: 0 }, initiativeBonus: 20, maxHp: 50, controller: 'player:u' }),
      pc('rog', { pos: { x: 9, y: 1, elev: 0 }, initiativeBonus: 10, maxHp: 40 }),
      monster('orc', { pos: { x: 11, y: 11, elev: 0 }, initiativeBonus: 1 }),
    ],
    options: { autoPlayerReactions: false, reactionWindowMs: 0 },
  }));
  r.start();
  r.do({ type: 'UsePower', actorId: 'art', powerId: def.id, targetIds: ['fig'] });
  return r;
}

test('in play: the fighter takes the 20, then on its turn passes them to the rogue 4 squares away with a minor action', () => {
  const r = infusion();
  assert.equal(r.at('fig').tempHp, 20);
  const card = r.at('fig').powers.find(p => p.def.granted && p.def.action === 'minor');
  assert.ok(card, r.at('fig').powers.map(p => p.def.name).join(', '));
  r.do({ type: 'EndTurn', actorId: 'art' });
  r.do({ type: 'UsePower', actorId: 'fig', powerId: card.def.id });
  const pick = r.state.pendingDecisions.find(x => x.kind === 'chooseTarget' && x.forId === 'fig');
  assert.ok(pick && pick.kind === 'chooseTarget', r.state.pendingDecisions.map(x => x.kind).join(','));
  assert.deepEqual([...pick.candidates].sort(), ['art', 'rog'], 'the seat picks among the allies within 5 of the fighter');
  r.do({ type: 'ChooseTarget', actorId: 'fig', decisionId: pick.id, targetId: 'rog' });
  // 0.8.351 (O-ITEMS): "any number" — the seat is asked how many; the first option passes them all.
  { const howMany = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect' && x.forId === 'fig'); if (howMany) r.do({ type: 'ChooseEffect', actorId: 'fig', decisionId: howMany.id, option: '0' }); }
  assert.equal(r.at('fig').tempHp, 0);
  assert.equal(r.at('rog').tempHp, 20);
  assert.equal(r.at('fig').actions.minor, 0, 'a minor action spent');
  assert.equal(r.check({ type: 'UsePower', actorId: 'fig', powerId: card.def.id }).legal, false, 'one use');
});

test('in play: damage took some first — only what is left moves, and the rogue keeps its own higher temporary hit points', () => {
  const r = infusion();
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'fig', effect: { kind: 'damage', damage: { flat: 12, type: [] } } });
  assert.equal(r.at('fig').tempHp, 8);
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'rog', effect: { kind: 'heal', tempHp: 10 } });
  r.do({ type: 'EndTurn', actorId: 'art' });
  const card = r.at('fig').powers.find(p => p.def.granted && p.def.action === 'minor')!;
  r.do({ type: 'UsePower', actorId: 'fig', powerId: card.def.id });
  const pick = r.state.pendingDecisions.find(x => x.kind === 'chooseTarget' && x.forId === 'fig')!;
  r.do({ type: 'ChooseTarget', actorId: 'fig', decisionId: pick.id, targetId: 'rog' });
  // 0.8.351 (O-ITEMS): "any number" — the seat is asked how many; the first option passes them all.
  { const howMany = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect' && x.forId === 'fig'); if (howMany) r.do({ type: 'ChooseEffect', actorId: 'fig', decisionId: howMany.id, option: '0' }); }
  assert.equal(r.at('fig').tempHp, 0);
  assert.equal(r.at('rog').tempHp, 10, 'temporary hit points do not stack: the higher stays');
});

// ── 4. Skald's Armor: the melee attack re-aimed at another creature beside the wearer ─────────────────────────────

const SKALDS_ARMOR = item({
  name: "Skald's Armor +1", enhancement: 1, level: 3,
  fields: {
    Power: 'Power (Daily): Immediate Interrupt. Trigger: An enemy targets you with a melee attack. Effect: The triggering enemy instead targets a creature of your choice adjacent to you.',
    Property: 'You gain a +2 item bonus to Bluff checks and Diplomacy checks.', Enhancement: '+1 AC', Armor: 'Leather, chain',
  },
});

test("Skald's Armor: an interrupt on a melee attack that re-aims it (redirect, a creature of the wearer's choice); nothing noted", () => {
  const c = compileItem(SKALDS_ARMOR, ITEM_CTX);
  assert.deepEqual(c.notAutomated, []);
  const t = c.powers[0].def.trigger!;
  assert.equal(t.when, 'attacked');
  assert.deepEqual(t.filter?.attackKind, ['melee']);
  assert.equal(t.actionCost, 'immediateInterrupt');
  assert.equal(t.interruptEffect, 'redirect');
  assert.equal(t.redirectPick, 'creature');
  assert.deepEqual(t.then.effects, []);
});

test('the sibling "You redirect the attack to another creature adjacent to you, other than the attacker" (Torture Reality)', () => {
  const c = compile({ name: 'Torture Reality', usage: 'Daily', actionType: 'Immediate Interrupt', attackType: 'Personal', rangeLine: 'Personal', target: null,
    computedAttackBonus: null, targetDefense: null, triggerLine: 'An enemy targets you with a melee attack.', effectLine: 'You redirect the attack to another creature adjacent to you, other than the attacker.' });
  assert.equal(c.def.trigger?.interruptEffect, 'redirect');
  assert.equal(c.def.trigger?.redirectPick, 'creature');
  assert.ok(!c.notAutomated.some(n => /redirect/i.test(n)), c.notAutomated.join(' | '));
});

function skald(over: { second?: boolean } = {}) {
  const armor = compileItem(SKALDS_ARMOR, ITEM_CTX).powers[0].def;
  const r = runner(encounter({
    combatants: [
      pc('bard', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 40, powers: [mba(8), armor], defenses: { ac: 14, fort: 14, ref: 14, will: 14 } }),
      monster('orcA', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 20, maxHp: 40, defenses: { ac: 14, fort: 14, ref: 14, will: 14 } }),
      ...(over.second ? [monster('orcB', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 40, defenses: { ac: 14, fort: 14, ref: 14, will: 14 } })] : []),
    ],
  }));
  r.start();
  r.untilTurn('orcA');
  return { r, armor };
}

test("in play: orc A's swing at the bard lands on orc B, the other enemy beside her; the armor's daily is spent", () => {
  const { r, armor } = skald({ second: true });
  r.d20(15);
  const events = r.do({ type: 'UsePower', actorId: 'orcA', powerId: r.at('orcA').powers[0].def.id, targetIds: ['bard'] });
  const redirect = evs(events, 'AttackRedirected');
  assert.equal(redirect.length, 1, JSON.stringify(events.map(e => e.body.type)));
  assert.equal(redirect[0].toId, 'orcB');
  assert.equal(r.at('bard').hp, 40, 'the bard takes nothing');
  assert.ok(r.at('orcB').hp < 40, 'the orc beside her takes the hit');
  assert.equal(r.at('bard').powers.find(p => p.def.id === armor.id)?.expended, true);
});

test('in play: with no other enemy beside her the armor is not spent (the attacker is never the new target)', () => {
  const { r, armor } = skald();
  r.d20(15);
  const events = r.do({ type: 'UsePower', actorId: 'orcA', powerId: r.at('orcA').powers[0].def.id, targetIds: ['bard'] });
  assert.equal(evs(events, 'AttackRedirected').length, 0);
  assert.ok(r.at('bard').hp < 40);
  assert.equal(r.at('bard').powers.find(p => p.def.id === armor.id)?.expended, false);
});

// ── 5. Hidden Strike: one Bluff check against each observer's passive Insight; invisible to those it fools ──────────

const HIDDEN_STRIKE = {
  name: 'Hidden Strike', className: 'Escaped Slave', keywords: ['Martial'], usage: 'Encounter', actionType: 'Free Action',
  attackType: 'Personal', rangeLine: 'Personal', target: null, computedAttackBonus: null, targetDefense: null,
  triggerLine: 'You make an attack',
  effectLine: 'Make a Bluff check. If your result exceeds the passive Insight of creatures observing you, they believe something or someone else was the source of the triggering attack and treat you as invisible until the start of your next turn.',
};

test('Hidden Strike: the trigger is the hero\'s OWN attack (it had answered every enemy attack on the hero)', () => {
  const c = compile(HIDDEN_STRIKE);
  assert.deepEqual(c.notAutomated, []);
  assert.equal(c.def.trigger?.when, 'attackMade');
  assert.equal(c.def.trigger?.who, 'self');
  const check = c.def.trigger?.then.effects?.[0];
  assert.ok(check && check.kind === 'skillCheck');
  assert.deepEqual(check.opposedBy, { skill: 'Insight', passive: true, who: 'eachEnemyObserving', each: true, exceeds: true });
  assert.deepEqual(check.success, [{ kind: 'condition', condition: 'invisible', duration: 'sont', data: { vsWho: 'target' }, who: 'self' }]);
});

test('the same reading takes the other side\'s spelling of a scoped invisibility; a save-ends one stays reported', () => {
  const timed = compile({ name: 'Probe Veil', attackLine: 'Charisma vs. Will', hitLine: 'The target treats you as invisible until the end of your next turn.' });
  assert.deepEqual(timed.def.hit?.filter(e => e.kind === 'condition'), [{ kind: 'condition', condition: 'invisible', duration: 'eont', data: { vsWho: 'target' }, who: 'self' }]);
  const saved = compile({ name: 'Everywhere and Nowhere', attackLine: 'Charisma vs. Will', hitLine: '2d12 + Charisma modifier psychic damage, and the target treats you as invisible (save ends).' });
  assert.equal(saved.def.hit?.some(e => e.kind === 'condition' && e.condition === 'invisible') ?? false, false);
  assert.ok(saved.notAutomated.some(n => /invisible/.test(n)), saved.notAutomated.join(' | '));
});

test('"You make a melee weapon attack roll" and "You attack an enemy … and miss every target" no longer read as an enemy attacking the hero', () => {
  const inevitable = compile({ name: 'Inevitable Strike', usage: 'Encounter', actionType: 'Free Action', attackType: 'Personal', rangeLine: 'Personal', target: null, computedAttackBonus: null, targetDefense: null,
    triggerLine: 'You make a melee weapon attack roll.', effectLine: 'Make the attack roll twice. If both attack rolls hit, the target takes 1d8 extra damage.' });
  assert.notEqual(inevitable.def.trigger?.when, 'attacked');
});

test('in play: the Bluff fools the orc with the lower passive Insight only; the hero is invisible to that orc alone', () => {
  const hs = compile(HIDDEN_STRIKE).def;
  const r = runner(encounter({
    combatants: [
      pc('rog', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, powers: [mba(8), hs], skills: { Bluff: 5 } } as never),
      monster('orcA', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 2, maxHp: 60, skills: { Insight: 2 } } as never),
      monster('orcB', { pos: { x: 8, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 60, skills: { Insight: 10 } } as never),
    ],
  }));
  r.start();
  r.d20(15).d20(10);
  const events = r.do({ type: 'UsePower', actorId: 'rog', powerId: r.at('rog').powers[0].def.id, targetIds: ['orcA'] });
  const checks = evs(events, 'SkillChecked');
  assert.deepEqual(checks.map(c => [c.purpose.replace(/^.* vs /, ''), c.total, c.dc, c.success]).sort(), [['orcA', 15, 12, true], ['orcB', 15, 20, false]]);
  const inv = r.at('rog').conditions.filter(c => c.kind === 'invisible');
  assert.deepEqual(inv.map(c => c.data?.vsId), ['orcA']);
  assert.equal(r.at('rog').powers.find(p => p.def.id === hs.id)?.expended, true);
});

test('in play: an attack ON the hero does not set it off', () => {
  const hs = compile(HIDDEN_STRIKE).def;
  const r = runner(encounter({
    combatants: [
      pc('rog', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 1, powers: [mba(8), hs] }),
      monster('orcA', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 30, maxHp: 60 }),
    ],
  }));
  r.start();
  r.d20(15);
  const events = r.do({ type: 'UsePower', actorId: 'orcA', powerId: r.at('orcA').powers[0].def.id, targetIds: ['rog'] });
  assert.equal(evs(events, 'SkillChecked').length, 0);
  assert.equal(r.at('rog').powers.find(p => p.def.id === hs.id)?.expended, false);
});

// ── 6. An implement's "using this staff / rod / holy symbol" is the attack made THROUGH that implement ─────────────────

const STAFF_OF_WITHERING = item({
  name: 'Staff of Withering +1', enhancement: 1, level: 3,
  fields: {
    Power: 'Power (Daily): No Action. Trigger: You hit a target with an attack using this staff. Effect: The target is weakened (save ends).',
    Critical: '+1d6 necrotic damage', Enhancement: '+1 attack rolls and damage rolls', 'Magic Item Type': 'Staff',
  },
});
const DEVILRY = item({
  name: 'Rod of Devilry +2', enhancement: 2, level: 8,
  fields: { Property: "When you hit a bloodied enemy affected by your Warlock's Curse with an attack power using this rod, it takes extra fire damage equal to this rod's enhancement bonus.", Enhancement: '+2 attack rolls and damage rolls', 'Magic Item Type': 'Rod' },
});

test('the implement item\'s trigger names its own implement (it had answered any attack); a power-use head too', () => {
  const staff = compileItem(STAFF_OF_WITHERING, ITEM_CTX).powers[0].def.trigger!;
  assert.equal(staff.when, 'hit');
  assert.deepEqual(staff.filter?.weaponName, ['Staff of Withering']);
  assert.equal(staff.filter?.weaponOnly, undefined, 'an implement attack is not a weapon attack');
  const rod = compileItem(DEVILRY, ITEM_CTX).property!.triggers[0];
  assert.deepEqual(rod.filter?.weaponName, ['Rod of Devilry'], 'a Property trigger is bound the same way');
  const blasting = compileItem(item({ name: 'Rod of Blasting +1', enhancement: 1, fields: { Power: 'Power (Daily): Free Action. Use this power when you use eldritch blast with this implement. Target one or two creatures with the attack.' } }), ITEM_CTX).powers[0].def.trigger;
  assert.equal(blasting?.when, 'usedPower');
  assert.deepEqual(blasting?.filter?.weaponName, ['Rod of Blasting']);
});

test('"an attack made with this implement hits" is the owner\'s hit (it had read as an enemy hitting the owner)', () => {
  const fey = compileItem(item({ name: 'Feyswarm Staff +1', enhancement: 1, fields: { Power: 'Power (Daily): Free Action. Use this power when an attack made with this implement hits. The target is dazed until the end of your next turn.' } }), ITEM_CTX).powers[0].def.trigger;
  assert.equal(fey?.when, 'hit');
  assert.equal(fey?.who, 'self');
  assert.deepEqual(fey?.filter?.weaponName, ['Feyswarm Staff']);
});

// 0.8.331: the kill carried no facts of its attack, so this head was reported rather than answered by every kill.
// Update 2 (Track G, G-a): the kill carries them now (engine/attackFacts.ts) — the head is read, bound to the item's own
// implement, and a kill made with anything else does not answer it.
test('a kill "with an attack using this holy symbol" names the item\'s own implement (it had been reported: the kill carried no facts)', () => {
  const feather = compileItem(item({ name: 'Black Feather of the Raven Queen +2', enhancement: 2, fields: { Property: 'Once per encounter, when you reduce a target to 0 hit points or fewer with an attack using this holy symbol, you gain a +2 bonus to all defenses until the end of your next turn.' } }), ITEM_CTX);
  const t = feather.property?.triggers[0];
  assert.equal(feather.property?.triggers.length, 1);
  assert.equal(t?.when, 'selfKills');
  assert.deepEqual(t?.filter?.weaponName, ['Black Feather of the Raven Queen']);
  assert.equal(t?.filter?.fromAttack, true);
});

const bolt = (id: string) => ({ id, name: 'Star Bolt', action: 'standard', usage: { kind: 'atWill' }, keywords: ['arcane', 'implement'], kind: 'attack',
  area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'will', bonus: 30, kind: 'ranged', implement: true },
  hit: [{ kind: 'damage', damage: { dice: '1d6', type: [] } }], miss: [], effect: [] }) as unknown as PowerDef;

function withering(implementName: string, enchantmentName?: string) {
  const staffPower = compileItem(STAFF_OF_WITHERING, ITEM_CTX).powers[0].def;
  const r = runner(encounter({ combatants: [
    pc('wiz', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [bolt('zap'), mba(30, '1d6', { id: 'pw-mba' }), staffPower],
      implement: { name: implementName, ...(enchantmentName ? { enchantmentName } : {}), dieExpr: '1d6', groups: ['staff'], properties: [], enhancement: 1 } }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 500, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
  ] }));
  r.start();
  return { r, staffPower };
}
const weakened = (r: ReturnType<typeof runner>) => r.at('orc').conditions.some(c => c.kind === 'weakened');

test('in play: the bolt through the Staff of Withering weakens the orc and spends the daily', () => {
  const { r, staffPower } = withering('Quarterstaff', 'Staff of Withering +1');
  r.d20(15);
  r.do({ type: 'Attack', actorId: 'wiz', powerId: 'zap', targetIds: ['orc'] });
  assert.equal(weakened(r), true);
  assert.equal(r.at('wiz').powers.find(p => p.def.id === staffPower.id)?.expended, true);
});

test('in play: the same bolt through another staff does not set it off (two implements, one enchanted)', () => {
  const { r, staffPower } = withering('Quarterstaff');
  r.d20(15);
  r.do({ type: 'Attack', actorId: 'wiz', powerId: 'zap', targetIds: ['orc'] });
  assert.equal(weakened(r), false);
  assert.equal(r.at('wiz').powers.find(p => p.def.id === staffPower.id)?.expended, false);
});

test('in play: a melee basic attack with the sword in hand does not use the staff', () => {
  const { r, staffPower } = withering('Quarterstaff', 'Staff of Withering +1');
  r.d20(15);
  r.do({ type: 'Attack', actorId: 'wiz', powerId: 'pw-mba', targetIds: ['orc'] });
  assert.equal(weakened(r), false);
  assert.equal(r.at('wiz').powers.find(p => p.def.id === staffPower.id)?.expended, false);
});

// ── 7. Blood Apricot (Dragon 429): the surge it absorbs, and the two ways of eating it ────────────────────────────────
// "In the past 12 hours" is ruled as until the next extended rest (the delve's day): the absorbed state outlasts the
// fight and a short rest, and the extended rest ends it.

const BLOOD_APRICOT = item({
  name: 'Blood Apricot', level: 5, category: 'item',
  fields: {
    Power: 'Utility Power (Daily): Standard Action. Effect: You lose a healing surge, bleeding onto the apricot, which absorbs your blood and the healing surge.\rUtility Power (Consumable • Healing): Minor Action. Effect: You eat the apricot. Unless the apricot has absorbed a healing surge in the past 12 hours, you lose a healing surge, and when you do, you regain only 2d8 hit points. If the apricot has absorbed a healing surge in the past 12 hours, you can instead spend a healing surge and regain an additional 2d8 hit points.',
    'Magic Item Type': 'Consumable',
  },
});
const ABSORBED = { kind: 'self.affectedBy', label: 'absorbed healing surge' } as const;

test('Blood Apricot: the daily loses a surge into the apricot; the eat power is one gate with both printed branches; nothing noted', () => {
  const c = compileItem(BLOOD_APRICOT, ITEM_CTX);
  assert.deepEqual(c.notAutomated, []);
  const [absorb, eat] = c.powers.map(p => p.def);
  assert.deepEqual(absorb.effect, [
    { kind: 'loseSurge', who: 'self' },
    { kind: 'condition', condition: 'custom', duration: 'untilExtendedRest', who: 'self', data: { label: 'absorbed healing surge', text: 'a healing surge absorbed by the apricot' } },
  ]);
  assert.deepEqual(eat.usage, { kind: 'consumable', charges: 1, consume: 'use' });
  assert.deepEqual(eat.effect, [
    { kind: 'consume', what: 'other', who: 'self' },
    { kind: 'when', predicate: ABSORBED,
      // 0.8.348 (D-TRAITS): the absorbed surge is the one spent (`noSurgeSpent`), not another from the user's pool.
      then: [{ kind: 'heal', surge: true, dice: '2d8', who: 'self', noSurgeSpent: true }],
      else: [{ kind: 'loseSurge', who: 'self' }, { kind: 'heal', dice: '2d8', who: 'self' }] },
  ]);
});

function apricotTable() {
  const [absorb, eat] = compileItem(BLOOD_APRICOT, ITEM_CTX).powers.map((p, i) => ({ ...p.def, id: `apricot-${i}` }));
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, maxHp: 60, surges: 6, surgeValue: 15, powers: [mba(8), absorb, eat] }),
    monster('orc', { pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: 1 }),
  ] }));
  r.start();
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 50, type: [] } } });
  return { r, absorb, eat };
}

test('in play, not absorbed: eating loses a surge and restores only the 2d8', () => {
  const { r, eat } = apricotTable();
  r.die(8, 3, 5);
  r.do({ type: 'UsePower', actorId: 'hero', powerId: eat.id });
  assert.equal(r.at('hero').surges, 5);
  assert.equal(r.at('hero').hp, 10 + 3 + 5, 'no surge value, only the 2d8');
  assert.equal(r.at('hero').powers.find(p => p.def.id === eat.id)?.expended, true, 'the apricot is eaten');
});

test('in play, absorbed: the daily takes a surge; eating then spends the absorbed one for its value plus the 2d8 (0.8.348)', () => {
  const { r, absorb, eat } = apricotTable();
  r.do({ type: 'UsePower', actorId: 'hero', powerId: absorb.id });
  assert.equal(r.at('hero').surges, 5, 'the absorbed surge is lost');
  r.do({ type: 'EndTurn', actorId: 'hero' });
  r.untilTurn('hero');
  r.die(8, 3, 5);
  r.do({ type: 'UsePower', actorId: 'hero', powerId: eat.id });
  assert.equal(r.at('hero').surges, 5, '0.8.348 (D-TRAITS): the absorbed surge pays — no second surge leaves the pool');
  assert.equal(r.at('hero').hp, 10 + 15 + 3 + 5, 'the surge value and the additional 2d8');
});

test('the absorbed state outlasts the fight and a short rest, and ends at the extended rest', () => {
  const { r, absorb } = apricotTable();
  r.do({ type: 'UsePower', actorId: 'hero', powerId: absorb.id });
  const held = () => r.at('hero').conditions.some(c => c.kind === 'custom' && c.data?.label === 'absorbed healing surge');
  r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'manual' });
  assert.equal(held(), true, 'past the fight');
  r.do({ type: 'ShortRest', actorId: 'host' });
  assert.equal(held(), true, 'past a short rest');
  r.do({ type: 'ExtendedRest', actorId: 'host' });
  assert.equal(held(), false, 'the day is over');
});

// ── 8. Trollskin Armor: acid or fire damage suppresses the armor's regeneration at the next turn start ─────────────────

const TROLLSKIN = item({
  name: 'Trollskin Armor +3', enhancement: 3, level: 15,
  fields: {
    Power: 'Power (Daily • Healing): Standard Action. Gain regeneration 5 until the end of the encounter or until you drop to 0 hit points or fewer.\r\tIf you take acid or fire damage, the regeneration is suppressed until the end of your next turn.',
    Enhancement: '+3 AC', Armor: 'Hide, Scale', 'Magic Item Type': 'Armor',
  },
});

test('Trollskin Armor: the regeneration carries the damage types that suppress it; nothing noted', () => {
  const c = compileItem(TROLLSKIN, ITEM_CTX);
  assert.deepEqual(c.notAutomated, []);
  const regen = c.powers[0].def.effect.find(e => e.kind === 'regeneration');
  assert.ok(regen && regen.kind === 'regeneration');
  assert.equal(regen.amount, 5);
  assert.deepEqual(regen.unlessDamageType, ['acid', 'fire']);
});

function trollskin() {
  const armor = { ...compileItem(TROLLSKIN, ITEM_CTX).powers[0].def, id: 'trollskin' };
  const r = runner(encounter({ combatants: [
    pc('war', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, maxHp: 80, powers: [mba(8), armor] }),
    monster('orc', { pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: 1 }),
  ] }));
  r.start();
  r.do({ type: 'UsePower', actorId: 'war', powerId: armor.id });
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'war', effect: { kind: 'damage', damage: { flat: 30, type: [] } } });
  r.do({ type: 'EndTurn', actorId: 'war' });
  return r;
}

test('in play: untyped damage — the regeneration heals 5 at the next turn start', () => {
  const r = trollskin();
  r.do({ type: 'EndTurn', actorId: 'orc' });
  assert.equal(r.at('war').hp, 80 - 30 + 5);
});

test('in play: fire damage — the next tick is skipped, the one after heals again', () => {
  const r = trollskin();
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'war', effect: { kind: 'damage', damage: { flat: 4, type: ['fire'] } } });
  r.do({ type: 'EndTurn', actorId: 'orc' });
  assert.equal(r.at('war').hp, 80 - 30 - 4, 'suppressed until the end of this turn');
  r.do({ type: 'EndTurn', actorId: 'war' });
  r.do({ type: 'EndTurn', actorId: 'orc' });
  assert.equal(r.at('war').hp, 80 - 30 - 4 + 5);
});

// ── 9. "In addition to the power's normal effect, …" — the rider is added to the triggering attack ─────────────────────

test('Ring of Giants: the primal hit pushes 2 and knocks prone; the crit-damage property is read (0.8.344)', () => {
  const ring = compileItem(item({ name: 'Ring of Giants (paragon tier)', level: 13, fields: {
    Power: "Power (Daily): Free Action. Use this power when you hit with a primal attack power. In addition to the power's normal effect, you also push the target 2 squares and knock it prone.",
    Property: 'Gain a +2 bonus to critical hit damage per enhancement bonus of the weapon you wield.', 'Item Slot': 'Ring',
  } }), ITEM_CTX);
  const t = ring.powers[0].def.trigger!;
  assert.equal(t.when, 'hit');
  assert.deepEqual(t.filter, { keyword: ['primal'] });
  assert.deepEqual(t.then.effects, [{ kind: 'forcedMove', move: 'push', squares: 2, who: 'target' }, { kind: 'knockProne', who: 'target' }]);
  // 0.8.344 (SsOeLwRvZhOICiNhVotn #4): the property was a note; it is a bonus to critical hits only, per plus
  // of the wielded weapon (`critDamage`, fix-0.8.344-ssoe.test.ts plays it).
  assert.deepEqual(ring.notAutomated, []);
  assert.ok(ring.property?.modifiers.some(m => m.applies === 'critDamage' && m.value === 2 && m.perEnhancement));
});

test('the sibling spellings: "In addition to the normal effects of the attack, …" (Wicked Fang)', () => {
  const fang = compileItem(item({ name: 'Wicked Fang +3', enhancement: 3, fields: { Power: 'Power (Daily): Free action. Use this power when you hit with an attack with the weapon keyword. In addition to the normal effects of the attack, the target takes ongoing 10 damage (save ends).' } }), ITEM_CTX);
  assert.ok(!fang.notAutomated.some(n => /normal effects/i.test(n)), fang.notAutomated.join(' | '));
  assert.ok(fang.powers[0].def.trigger?.then.effects?.some(e => e.kind === 'ongoing'));
});

// ── 10. Bloodiron Weapon: "1d10 damage per enhancement bonus of this weapon at the start of your next turn" ────────────

const BLOODIRON = item({
  name: 'Bloodiron Weapon +3', enhancement: 3, level: 13,
  fields: { Property: 'When you score a critical hit with this weapon, the target of the attack takes 1d10 damage per enhancement bonus of this weapon at the start of your next turn.', Critical: '+3d10 damage', Enhancement: '+3 attack rolls and damage rolls', Weapon: 'Any', 'Magic Item Type': 'Weapon' },
});

test('Bloodiron Weapon: the dice per plus, the crit held to this weapon, the damage held to the start of the next turn', () => {
  const c = compileItem(BLOODIRON, ITEM_CTX);
  assert.deepEqual(c.notAutomated, []);
  const t = c.property!.triggers[0];
  assert.equal(t.when, 'crit');
  assert.deepEqual(t.filter, { weaponOnly: true, weaponName: ['Bloodiron Weapon'] });
  const marker = t.then.effects?.[0];
  assert.ok(marker && marker.kind === 'condition' && marker.duration === 'sont', JSON.stringify(t.then));
  assert.deepEqual(marker.aftereffect, [{ kind: 'damage', damage: { dice: '3d10', type: [], auto: true }, who: 'target' }]);
});

function bloodiron(enchanted: boolean) {
  const triggers = compileItem(BLOODIRON, ITEM_CTX).property!.triggers;
  const r = runner(encounter({ combatants: [
    pc('fig', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, triggers, powers: [mba(8, '1d8+4', { id: 'pw-mba' })],
      weapon: { name: 'Longsword', ...(enchanted ? { enchantmentName: 'Bloodiron Weapon +3' } : {}), dieExpr: '1d8', groups: ['heavy blade'], properties: [], enhancement: 3 } }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 300 }),
  ] }));
  r.start();
  r.d20(20);
  r.do({ type: 'Attack', actorId: 'fig', powerId: 'pw-mba', targetIds: ['orc'] });
  const afterCrit = r.at('orc').hp;
  r.do({ type: 'EndTurn', actorId: 'fig' });
  r.do({ type: 'EndTurn', actorId: 'orc' });
  return { r, afterCrit };
}

test('in play: the critical hit with the Bloodiron blade costs the orc 3d10 more at the start of the fighter\'s next turn', () => {
  const { r, afterCrit } = bloodiron(true);
  const later = afterCrit - r.at('orc').hp;
  assert.ok(later >= 3 && later <= 30, `3d10 landed at the turn start: ${later}`);
});

test('in play: a critical hit with another blade does not', () => {
  const { r, afterCrit } = bloodiron(false);
  assert.equal(r.at('orc').hp, afterCrit);
});
