/**
 * 0.8.330 lane pn-wrong-auto-2 — WRONG automations the other lanes found outside their scope, each confirmed by a test that
 * failed first, then fixed or made loud. Wrong automation is worse than none: where the engine cannot do a thing
 * correctly the sentence stays a note. Card text as the compendium prints it.
 *
 *  1. Granted actions acted on their USER: "you can use a minor action … to deal 10 cold damage to the target" — the
 *     granted card targeted the user, so "the target" was the user. It is bound to the granting power's target now
 *     (`PowerDef.boundTargetId`); a permission that waits on an event or a condition, or that the grammar reads in part,
 *     is reported, never granted.
 *  2. A roll answer's price (a surge, damage, a −2 on the next save, a drawback) is read and paid, or the answer is not made.
 *  3. "You may spend an action point to …": the point is the answer's price (`TriggerDef.actionPointCost`).
 *  4. Curse of the Black Frost: the damage is the target's, on its first move each turn, until it saves.
 *  5/6. "If (When) you do so, you take N damage" is the cost of each use (Bodyguard's Stance, Bond of Protection, which now
 *     answers its ally).
 *  7. Fated Outcome rerolls the ally's failed save; an ally's missed attack cannot be rerolled after it resolved.
 *  8. Burden of Leadership spends the leader's surge.
 *  9. Robes of Defying X: the unread immunity takes the card with it.
 * 10. A teleport the engine aims never lands where it started (Keeper's Mantle).
 * 11. A zone or an aura is entered by a step from outside, once in each turn.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { compileItem } from '../../src/combat/compileItemPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { parseZoneText } from '../../src/combat/effectText.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { arena, evs, monster, monsterAttack, pc, power, runner, type Runner } from './harness.js';
import type { EncounterSetup, PowerDef } from '../../src/combat/types.js';

const abilities = { str: 10, con: 12, dex: 18, int: 10, wis: 12, cha: 18 };
const ctx = { level: 9, abilities, weaponDieExpr: '1d8' };

type Card = { name: string; usage?: string; keywords?: string[]; className?: string; range: string; target?: string; attack?: string; hit?: string; miss?: string; effect?: string; trigger?: string; action?: string; special?: string };
function compile(card: Card, input: Partial<PcPowerInput> = {}) {
  return compilePcPower({
    id: card.name.toLowerCase().replace(/[^a-z]+/g, '-'), name: card.name, usage: card.usage ?? 'Encounter', actionType: card.action ?? 'Standard action',
    attackType: card.range, rangeLine: card.range, keywords: card.keywords ?? [], className: card.className ?? 'Warlock', level: 9,
    target: card.target ?? null, attackLine: card.attack ?? null, hitLine: card.hit ?? null, missLine: card.miss ?? null, effectLine: card.effect ?? null,
    specialLine: card.special ?? null, triggerLine: card.trigger ?? null, computedAttackBonus: card.attack ? 9 : null, computedDamageExpression: null,
    targetDefense: card.attack ? /vs\.? (\w+)/.exec(card.attack)?.[1] ?? null : null,
    ...input,
  }, ctx);
}

/** A seated hero and one orc, the hero first; the setup is kept for the replay check. */
function fight(powers: PowerDef[], heroOver: Record<string, unknown> = {}, orcOver: Record<string, unknown> = {}) {
  const setup: EncounterSetup = {
    seed: 330, battlefield: arena(),
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
    combatants: [
      pc('hero', { name: 'Hero', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, abilities, maxHp: 60, level: 9, powers, ...heroOver }),
      monster('orc', { name: 'Orc', pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 120, powers: [], ...orcOver }),
    ],
    objects: [],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}
function replayed(f: { r: Runner; setup: EncounterSetup }): void {
  const rep = replayEvents(f.setup, f.r.log, f.r.state.rngLog);
  assert.deepEqual(rep.state, f.r.state);
  assert.equal(rep.rolls.used, rep.rolls.recorded);
}
const granted = (r: Runner, id: string) => r.at(id).powers.filter(p => p.def.granted).map(p => p.def);

// ── 1. Granted actions act on the granting power's target ───────────────────────────────────────────────────────────

const FROST_GRANT: Card = {
  name: 'Frost Grant', range: 'Ranged 10', target: 'One creature', attack: 'Charisma vs. Reflex', hit: '1d8 + Charisma modifier cold damage.',
  effect: 'Until the end of the encounter, you can use a minor action once per round to deal 10 cold damage to the target.', keywords: ['Arcane', 'Cold', 'Implement'],
};

test('1. "you can use a minor action … to deal 10 cold damage to the target": the granted card hurts the TARGET (it hit the warlock)', () => {
  const card = compile(FROST_GRANT).def;
  const g = card.effect.find(e => e.kind === 'grantedAction');
  assert.ok(g && g.kind === 'grantedAction' && g.who === 'self', JSON.stringify(card.effect));
  const f = fight([card]);
  f.r.d20(15).die(8, 4);
  f.r.do({ type: 'Attack', actorId: 'hero', powerId: card.id, targetIds: ['orc'] });
  const [use] = granted(f.r, 'hero');
  assert.ok(use, 'the permission is on the bar');
  assert.equal(use.boundTargetId, 'orc');
  const orcHp = f.r.at('orc').hp;
  // The seat presses a personal card for itself (powerUseIntent): targetIds is the user.
  f.r.do({ type: 'UsePower', actorId: 'hero', powerId: use.id, targetIds: ['hero'] });
  assert.equal(f.r.at('hero').hp, 60, 'the user takes nothing');
  assert.equal(f.r.at('orc').hp, orcHp - 10, 'the orc takes the 10 cold damage');
  replayed(f);
});

test('1. the bound creature gone from the fight: the card refuses, the user is never hit', () => {
  const card = compile(FROST_GRANT).def;
  const f = fight([card], {}, { maxHp: 20 });
  f.r.d20(15).die(8, 4);
  f.r.do({ type: 'Attack', actorId: 'hero', powerId: card.id, targetIds: ['orc'] });
  const [use] = granted(f.r, 'hero');
  f.r.state.combatants.orc.hp = 0;
  f.r.state.combatants.orc.status.dead = true;
  const res = f.r.tryDo({ type: 'UsePower', actorId: 'hero', powerId: use.id, targetIds: ['hero'] });
  assert.equal(res.legality.legal, false);
  assert.equal(f.r.at('hero').hp, 60);
});

test('1. no creature to bind ("the target" of a use that named none): nothing is granted and the log says so', () => {
  const card = compile({ name: 'Lone Grant', range: 'Close burst 1', target: 'Each enemy in the burst', action: 'Minor action', effect: 'Until the end of the encounter, you can pull the target 2 squares as a minor action.' }).def;
  const f = fight([card]);
  const events = f.r.do({ type: 'UsePower', actorId: 'hero', powerId: card.id, targetIds: [] });
  assert.equal(granted(f.r, 'hero').length, 0);
  assert.ok(evs(events, 'NotAutomated').some(n => /is not given the action/.test(n.text)), JSON.stringify(evs(events, 'NotAutomated')));
});

test('1. Strangling Shadow: the permission is the USER\'s (the clock\'s "the target" made the orc hold a card that pulled itself); its save clock is reported', () => {
  const c = compile({ name: 'Strangling Shadow', className: 'Assassin', range: 'Melee weapon', target: 'One creature', attack: 'Dexterity vs. Fortitude', keywords: ['Shadow', 'Weapon'],
    hit: '1[W] + Dexterity modifier damage, and the target takes ongoing 5 damage and is immobilized (save ends both).',
    effect: 'Until the target saves against this power, you can pull the target 3 squares as a free action once during each of your turns.' });
  assert.equal(c.def.effect.some(e => e.kind === 'grantedAction'), false, JSON.stringify(c.def.effect));
  assert.ok(c.notAutomated.some(n => /^Until the target saves against this power, you can pull the target 3 squares/.test(n)), JSON.stringify(c.notAutomated));
});

test('1. Lure of Gibbeth: the user pulls the TARGET 2 squares, once during its turn', () => {
  const card = compile({ name: 'Lure of Gibbeth', range: 'Ranged 10', target: 'One creature', attack: 'Charisma vs. Will', keywords: ['Arcane', 'Charm', 'Implement', 'Psychic'],
    hit: '2d10 + Charisma modifier psychic damage, and you pull the target 4 squares.', miss: 'Half damage, and you pull the target 2 squares.',
    effect: 'Until the end of the encounter, you can pull the target 2 squares as a minor action once during your turn.' });
  assert.deepEqual(card.notAutomated, []);
  const g = card.def.effect.find(e => e.kind === 'grantedAction');
  assert.ok(g && g.kind === 'grantedAction' && g.oncePerTurn === true && g.who === 'self', JSON.stringify(card.def.effect));
  const f = fight([card.def], {}, { pos: { x: 9, y: 2, elev: 0 } });
  f.r.d20(15).die(10, 3, 3);
  f.r.do({ type: 'Attack', actorId: 'hero', powerId: card.def.id, targetIds: ['orc'] });
  const at = f.r.at('orc').pos.x;
  f.r.endTurn();
  f.r.untilTurn('hero');
  const [use] = granted(f.r, 'hero');
  f.r.do({ type: 'UsePower', actorId: 'hero', powerId: use.id, targetIds: ['hero'] });
  assert.equal(f.r.at('hero').pos.x, 2, 'the user stays where it is');
  assert.equal(f.r.at('orc').pos.x, at - 2, 'the orc is pulled 2 squares');
  assert.equal(f.r.check({ type: 'UsePower', actorId: 'hero', powerId: use.id, targetIds: ['hero'] }).legal, false, 'once during the turn');
  replayed(f);
});

test('1. a permission that waits on an event or a condition, or is read in part, is reported — never a card usable at any moment', () => {
  const cases: Array<[Card, RegExp]> = [
    [{ name: 'Hand of Caution', className: 'Psion', range: 'Ranged 10', target: 'One creature', attack: 'Intelligence vs. Reflex', hit: '2d8 + Intelligence modifier force damage.',
      effect: 'Until the end of the encounter, you can use a minor action to push the target 1 square when the target is within 5 squares of you. This effect ends if you end your turn adjacent to the target.' }, /when the target is within 5 squares of you/],
    [{ name: 'Dangerous Friends', className: 'Ranger', range: 'Ranged weapon', target: 'One creature', attack: 'Dexterity vs. AC',
      hit: '3[W] + Dexterity modifier damage. When an enemy moves into a square within 2 squares of the target before the start of your next turn, you can make a ranged basic attack with a weapon against that enemy as a free action.' }, /^When an enemy moves into a square/],
    [{ name: 'Roar of the Unbowed Beast', className: 'Druid', range: 'Close blast 3', target: 'Each creature in blast', attack: 'Wisdom vs. Will',
      hit: '1d8 + Wisdom modifier thunder damage, and you mark the target until the end of your next turn. Until the mark ends, if the target makes an attack on its turn that doesn\'t include you as a target, you can slide it 3 squares as a free action at the end of its turn.' }, /if the target makes an attack/],
    [{ name: 'Inexorable Advance (epic)', className: 'Adamantine Soldier', range: 'Personal', action: 'Minor action',
      effect: 'Until the stance ends, you can shift 1 square into an adjacent enemy\'s space and then push the enemy 1 square as a move action.' }, /into an adjacent enemy's space/],
  ];
  for (const [card, note] of cases) {
    const c = compile(card);
    const all = [...c.def.hit, ...c.def.effect, ...c.def.miss];
    assert.equal(all.some(e => e.kind === 'grantedAction'), false, `${card.name}: ${JSON.stringify(all)}`);
    assert.equal(all.some(e => e.kind === 'move'), false, `${card.name}: no move made up from the event`);
    assert.ok(c.notAutomated.some(n => note.test(n)), `${card.name}: ${JSON.stringify(c.notAutomated)}`);
  }
});

test('1. Captured Shadow: "you can use a free action to teleport the target to a square adjacent to you" teleports the target', () => {
  const card = compile({ name: 'Captured Shadow', className: 'Assassin', range: 'Melee weapon', target: 'One creature', attack: 'Dexterity vs. AC', keywords: ['Shadow', 'Teleportation', 'Weapon'],
    hit: '2[W] + Dexterity modifier damage. Once before the end of your next turn, you can use a free action to teleport the target to a square adjacent to you. That square cannot be hindering terrain.' }).def;
  const f = fight([card], {}, { pos: { x: 3, y: 2, elev: 0 } });
  f.r.d20(15).die(8, 4, 4);
  f.r.do({ type: 'Attack', actorId: 'hero', powerId: card.id, targetIds: ['orc'] });
  f.r.do({ type: 'Move', actorId: 'hero', path: [{ x: 2, y: 3 }, { x: 2, y: 4 }, { x: 2, y: 5 }] });
  const [use] = granted(f.r, 'hero');
  f.r.do({ type: 'UsePower', actorId: 'hero', powerId: use.id, targetIds: ['hero'] });
  const hero = f.r.at('hero').pos, orc = f.r.at('orc').pos;
  assert.deepEqual([hero.x, hero.y], [2, 5], 'the user stays');
  assert.ok(Math.max(Math.abs(orc.x - hero.x), Math.abs(orc.y - hero.y)) === 1, `the orc lands beside the user: ${JSON.stringify(orc)}`);
  replayed(f);
});

test('1. Field of Alacrity: "allies adjacent to the target can shift" — each ally shifts itself; Spiked Shackles\' clock is the target\'s grab, held by the user', () => {
  const field = compile({ name: 'Field of Alacrity', className: 'Ardent', range: 'Melee weapon', target: 'One creature', attack: 'Charisma vs. AC',
    hit: '1[W] + Charisma modifier damage. Until the start of your next turn, allies adjacent to the target can shift as a minor action.' }).def;
  const g = field.hit.find(e => e.kind === 'grantedAction');
  assert.ok(g && g.kind === 'grantedAction', JSON.stringify(field.hit));
  assert.deepEqual(g.effects.map(e => (e as { who?: string }).who), ['self'], 'the ally\'s card moves the ally, never the enemy');
  const shackles = compile({ name: 'Spiked Shackles', className: 'Feat', range: 'Melee weapon', target: 'One creature', attack: 'Dexterity vs. Reflex',
    hit: '1[W] + Dexterity modifier damage, and the target is grabbed until it escapes.', effect: 'Until the target is no longer grabbed, you can slide the target 1 square as a minor action.' }).def;
  const s = shackles.effect.find(e => e.kind === 'grantedAction');
  assert.ok(s && s.kind === 'grantedAction' && s.who === 'self', JSON.stringify(shackles.effect));
  assert.deepEqual(s.duration, { kind: 'while', state: 'grabbedBy', who: 'target' });
});

// ── 5 / 6. "If (When) you do so, you take N damage": the cost of each use of the permission before it ─────────────

/** The hero, an ally beside it and an orc that swings at the ally. */
function guardFight(powers: PowerDef[]) {
  const setup: EncounterSetup = {
    seed: 330, battlefield: arena(),
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
    combatants: [
      pc('hero', { name: 'Hero', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, abilities, maxHp: 60, level: 9, powers }),
      pc('ally', { name: 'Ally', pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 60, powers: [] }),
      monster('orc', { name: 'Orc', pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 120, powers: [monsterAttack('Club', 12, 'ac', '12', { id: 'pw-club' })] }),
    ],
    objects: [],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}
function orcHitsAlly(r: Runner): void {
  r.untilTurn('orc');
  r.d20(15);
  r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-club', targetIds: ['ally'] });
}

test('5. Bodyguard\'s Stance: entering the stance costs nothing; each reduction moves 5 damage onto the fighter, unreducible', () => {
  const c = compile({ name: 'Bodyguard\'s Stance', className: 'Fighter', usage: 'Encounter', action: 'Minor Action', range: 'Personal', keywords: ['Martial', 'Stance'],
    effect: 'Whenever an ally adjacent to you takes damage, as a free action reduce that damage by 5. You must use this ability anytime you are able. When you do so, you take 5 damage; this damage that can\'t be reduce of redirected in any way.',
    special: 'You can end this stance as a free action during your turn.' });
  assert.equal(c.def.effect.some(e => e.kind === 'damage'), false, `no damage on entering: ${JSON.stringify(c.def.effect)}`);
  const g = c.def.effect.find(e => e.kind === 'grantTrigger');
  assert.ok(g && g.kind === 'grantTrigger', JSON.stringify(c.def.effect));
  assert.equal(g.trigger.auto, true, '"You must use this ability anytime you are able"');
  assert.deepEqual(c.notAutomated, []);
  const f = guardFight([c.def]);
  f.r.do({ type: 'UsePower', actorId: 'hero', powerId: c.def.id, targetIds: ['hero'] });
  assert.equal(f.r.at('hero').hp, 60, 'entering the stance deals the fighter nothing');
  orcHitsAlly(f.r);
  assert.equal(f.r.at('ally').hp, 60 - 7, 'the club\'s 12 is reduced by 5');
  assert.equal(f.r.at('hero').hp, 55, 'the fighter takes the 5');
  replayed(f);
});

test('6. Bond of Protection: the bond answers the ALLY\'s damage (it was scoped to enemies and never matched); the paladin takes the 5', () => {
  const c = compile({ name: 'Bond of Protection', className: 'Paladin', usage: 'Daily', action: 'Minor action', range: 'Close burst 5', target: 'One ally in the burst', keywords: ['Divine'],
    effect: 'Until the end of the encounter, the target gains a +2 power bonus to all defenses and a +5 power bonus to Endurance checks. In addition, whenever the target takes damage, you can reduce that damage by 5 as a free action. If you do so, you take 5 damage. This damage ignores your immunities and resistances.' });
  assert.deepEqual(c.notAutomated, []);
  const f = guardFight([c.def]);
  f.r.do({ type: 'UsePower', actorId: 'hero', powerId: c.def.id, targetIds: ['ally'] });
  orcHitsAlly(f.r);
  assert.equal(f.r.at('ally').hp, 60 - 7);
  assert.equal(f.r.at('hero').hp, 55);
  replayed(f);
});

test('1/5. Beacon of Penance: each use of the granted heal costs the user 10 (it healed for nothing)', () => {
  const c = compile({ name: 'Beacon of Penance', className: 'Paladin', usage: 'Daily', action: 'Minor action', range: 'Personal', keywords: ['Divine', 'Healing'],
    effect: 'Once per round until the end of the encounter, you can take a minor action to restore 10 hit points to one ally within 2 squares of you. If you do so, you take 10 damage. This damage ignores your immunities and resistances.' });
  assert.deepEqual(c.notAutomated, []);
  const f = guardFight([c.def]);
  f.r.do({ type: 'SetHp', actorId: 'host', targetId: 'ally', hp: 30 });
  f.r.do({ type: 'UsePower', actorId: 'hero', powerId: c.def.id, targetIds: ['hero'] });
  f.r.endTurn();
  f.r.untilTurn('hero');
  const [use] = granted(f.r, 'hero');
  f.r.do({ type: 'UsePower', actorId: 'hero', powerId: use.id, targetIds: ['hero'] });
  assert.equal(f.r.at('ally').hp, 40);
  assert.equal(f.r.at('hero').hp, 50);
  replayed(f);
});

// ── 4. Curse of the Black Frost: the target carries the damage on its own first move each turn, until it saves ────────

test('4. Curse of the Black Frost: no 1d8 on use; the first move on each of the target\'s turns costs it 1d8 cold, until it saves', () => {
  const c = compile({ name: 'Curse of the Black Frost', className: 'Warlock (Fey)', usage: 'Daily', range: 'Ranged 10', target: 'One creature', attack: 'Charisma vs. Reflex', keywords: ['Arcane', 'Cold', 'Implement'],
    hit: '3d8 + Charisma modifier cold damage.',
    effect: 'The first time the target moves on each of its turns it takes 1d8 cold damage (save ends). Until the effect ends, you can use a minor action once per round, starting on your next turn, to deal 10 cold damage to the target.' });
  assert.equal(c.def.effect.some(e => e.kind === 'damage'), false, JSON.stringify(c.def.effect));
  assert.ok(c.notAutomated.some(n => /^Until the effect ends, you can use a minor action once per round/.test(n)), 'the permission stays reported');
  const f = fight([c.def]);
  f.r.d20(15).die(8, 4, 4, 4);
  f.r.do({ type: 'Attack', actorId: 'hero', powerId: c.def.id, targetIds: ['orc'] });
  const afterHit = f.r.at('orc').hp;
  assert.equal(afterHit, 120 - 16, 'the hit alone: 3d8 (12) + 4');
  f.r.untilTurn('orc');
  f.r.die(8, 6);
  f.r.do({ type: 'Move', actorId: 'orc', path: [{ x: 5, y: 2 }] });
  assert.equal(f.r.at('orc').hp, afterHit - 6, 'the first move this turn: 1d8 cold');
  f.r.do({ type: 'Move', actorId: 'orc', path: [{ x: 5, y: 3 }] });
  assert.equal(f.r.at('orc').hp, afterHit - 6, 'only the first time on each of its turns');
  f.r.d20(3);
  f.r.endTurn();
  f.r.untilTurn('orc');
  f.r.die(8, 5);
  f.r.do({ type: 'Move', actorId: 'orc', path: [{ x: 5, y: 4 }] });
  assert.equal(f.r.at('orc').hp, afterHit - 11, 'a new turn, a new first move (the save failed)');
  f.r.d20(15);
  f.r.endTurn();
  f.r.untilTurn('orc');
  f.r.do({ type: 'Move', actorId: 'orc', path: [{ x: 5, y: 5 }] });
  assert.equal(f.r.at('orc').hp, afterHit - 11, 'saved: the curse is over');
  replayed(f);
});

test('4. the same shape on an event the reader does not take is reported whole, never dealt on the hit (Trio of Biting Blades, Dragon\'s Teeth)', () => {
  const trio = compile({ name: 'Trio of Biting Blades', className: 'Artificer', usage: 'Daily', range: 'Ranged 10', target: 'One creature', attack: 'Intelligence vs. Reflex',
    hit: '3d10 + Intelligence modifier damage, and the target takes 10 damage if it moves or attacks on its turn (save ends).',
    miss: 'Half damage, and the target takes 5 damage if it moves or attacks on its turn (save ends).' });
  assert.equal(trio.def.hit.filter(e => e.kind === 'damage').length, 1, JSON.stringify(trio.def.hit));
  assert.equal(trio.def.miss.some(e => e.kind === 'damage'), false, JSON.stringify(trio.def.miss));
  assert.ok(trio.notAutomated.some(n => /takes 10 damage if it moves or attacks on its turn \(save ends\)/.test(n)), JSON.stringify(trio.notAutomated));
  const teeth = compile({ name: 'Dragon\'s Teeth', className: 'Wizard', usage: 'Encounter', range: 'Ranged 10', target: 'One creature', attack: 'Intelligence vs. Reflex',
    hit: '1d8 + Intelligence modifier force damage. The target takes damage equal to your Strength modifier if it does not end its turn adjacent to you (save ends).' });
  assert.equal(teeth.def.hit.filter(e => e.kind === 'damage').length, 1, JSON.stringify(teeth.def.hit));
});

// ── 2. A roll answer's price: read and paid, or the answer is not made ─────────────────────────────────────────────────

/** The hero, dazed (save ends) by the orc, with `powers`; its end of turn makes the save. */
function dazedHero(powers: PowerDef[], heroOver: Record<string, unknown> = {}) {
  const f = fight(powers, heroOver);
  f.r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', sourceId: 'orc', label: 'hex', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
  return f;
}
const noAction = (name: string, trigger: string, effect: string, usage = 'Encounter') => compile({ name, usage, action: 'No Action', range: 'Personal', trigger, effect });

test('2. Extra Effort: the reroll is made, and its price — −2 on the next saving throw this encounter — is paid by that save', () => {
  const c = noAction('Extra Effort', 'You make a saving throw and dislike the result.', 'Reroll the saving throw with a +2 power bonus. The next saving throw you make before the end of the encounter takes a -2 penalty.');
  assert.deepEqual(c.notAutomated, []);
  const f = dazedHero([c.def]);
  f.r.d20(5, 9);
  f.r.endTurn();
  assert.equal(f.r.at('hero').conditions.some(x => x.kind === 'dazed'), false, '9 + 2 saves');
  // The next save (a new daze) takes the −2: a natural 11 fails.
  f.r.untilTurn('hero');
  f.r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', sourceId: 'orc', label: 'hex', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
  f.r.d20(11);
  const events = f.r.endTurn();
  const save = evs(events, 'SaveRolled')[0];
  assert.deepEqual([save.natural, save.total, save.success], [11, 9, false]);
  // …once: the save after it is plain.
  f.r.untilTurn('hero');
  f.r.d20(10);
  f.r.endTurn();
  assert.equal(f.r.at('hero').conditions.some(x => x.kind === 'dazed'), false);
  replayed(f);
});

test('2. a reroll whose price is left unread is not made (Infernal Respite, Good Timing, Reluctant Sacrifice, Tharizdun, Guidance of the Past, Demonic Ferocity)', () => {
  const cards = [
    noAction('Infernal Respite', 'You fail a saving throw', 'Reroll the save with a bonus equal to your Charisma or Intelligence modifier. If the new save fails, lose a healing surge (or hit points equal to your surge value, if you don\'t have any healing surges left).'),
    compile({ name: 'Good Timing', usage: 'Daily', action: 'Free Action', range: 'Personal', className: 'Sorcerer', trigger: 'You miss a target with a sorcerer attack power.', effect: 'Reroll the triggering attack roll. If you still miss the target even after the reroll, you take psychic damage equal to your Charisma modifier and regain the use of this power at the start of your next turn.' }),
    compile({ name: 'Reluctant Sacrifice', action: 'No Action', range: 'Melee 1', target: 'One ally', trigger: 'You make an attack roll and dislike the result.', effect: 'You and the target each take damage equal to your level. You then reroll the attack roll with a +2 power bonus and must use the second result.' }),
    noAction('Guidance of the Past', 'You make an attack roll, a skill check, or an ability check.', 'You roll two d20s for the triggering roll, and use either result. If you roll the same number on both dice, after you complete the action related to the triggering roll, you are dazed until the end of your next turn.'),
    noAction('Demonic Ferocity', 'You make an attack roll and miss.', 'You reroll the attack roll and can use either result. Until the end of your next turn, your allies provoke opportunity attacks from you. You must make every opportunity attack you can.'),
  ];
  for (const c of cards) {
    assert.equal(c.def.trigger, undefined, `${c.def.name}: ${JSON.stringify(c.def.trigger)}`);
    assert.equal(c.def.effect.some(e => ['rerollAttack', 'rerollSave', 'autoSave', 'rollTwice'].includes(e.kind)), false, c.def.name);
    assert.ok(c.notAutomated.some(n => /^the roll answer is not made: its price is not read/.test(n)), `${c.def.name}: ${JSON.stringify(c.notAutomated)}`);
  }
  const f = dazedHero([cards[0].def]);
  f.r.d20(5);
  f.r.endTurn();
  assert.equal(f.r.at('hero').conditions.some(x => x.kind === 'dazed'), true, 'no free reroll');
});

test('2. a surge the owner loses in its own answer is the price: with none left the answer is not made (Body over Mind)', () => {
  const c = noAction('Body over Mind', 'You fail a saving throw.', 'You lose one healing surge and instead succeed on the saving throw.');
  const f = dazedHero([c.def], { surges: 0 });
  f.r.d20(3);
  f.r.endTurn();
  assert.equal(f.r.at('hero').conditions.some(x => x.kind === 'dazed'), true, 'nothing to pay with');
  assert.equal(f.r.at('hero').powers.find(p => p.def.id === c.def.id)?.expended, false, 'and the card is not spent');
  replayed(f);
});

test('2. the Orb of Crimson Commitment spends its surge for nothing (it healed); Wild Surge\'s d6 table fires nothing (every row fired on every attack roll)', () => {
  const orb = compileItem({ id: 'orb', name: 'Orb of Crimson Commitment', enhancement: 3, level: 14, category: 'item', fields: { Power: 'Power (Daily): Free Action. Use this power when an attack with this orb misses. Spend a healing surge to reroll the attack, adding a +5 power bonus to the attack roll. You do not regain hit points by spending the healing surge.' } }, { level: 14, abilities, weaponDieExpr: '1d8' }).powers[0];
  const spent = (orb.def.trigger?.then.effects ?? []).filter(e => e.kind === 'heal');
  assert.deepEqual(spent, [{ kind: 'heal', surge: true, noHitPoints: true, who: 'self' }], 'a surge spent for no hit points');
  assert.deepEqual(orb.notAutomated, []);
  const surge = compileFeature({ id: 'ws', name: 'Wild Surge', kind: 'classFeature', level: 11,
    text: 'When you roll a natural 1 on an attack roll for an arcane power, you can take the miss result and your Unfettered Power class feature, or you can roll a d6 to substitute one of the results below.<table>d6\tWild Surge Effect1\tThe attack misses, and you and the target teleport, swapping positions after you resolve the rest of the attack.2\tThe attack misses, and you drop prone and slide 3 squares away from the target.3\tThe attack misses, and both you and the target are dazed (save ends).4\tReroll the attack roll. If you roll a natural 1 again, you take 2d10 + your Charisma modifier damage, and you can\'t use Wild Surge again during this encounter.5\tThe attack hits instead of misses, and you are stunned until the end of your next turn.6\tThe attack hits instead of misses.</table>' },
    { level: 11, abilities, className: 'sorcerer' });
  assert.deepEqual(surge.triggers, []);
  assert.ok(surge.notAutomated.some(n => /roll table is not automated/.test(n)));
});

// ── 7. Fated Outcome: the ally's failed save is rerolled; the attack and skill halves are noted ──────────────────────

test('7. Fated Outcome: the ally\'s failed saving throw is rerolled with the modifier (an ATTACK reroll in the save window did nothing)', () => {
  const c = compile({ name: 'Fated Outcome', className: 'Soul Reaper', usage: 'Encounter', action: 'Immediate Interrupt', range: 'Ranged 10', keywords: ['Divine'],
    trigger: 'One ally within range of you misses on an attack roll, fails a saving throw, or fails a skill check.',
    effect: 'The ally rerolls the attack roll, the saving throw, or the skill check, adding your Strength, Wisdom, or Charisma modifier to it.',
    special: 'When you gain this power, choose Strength, Wisdom, or Charisma as the ability you use with this power.' });
  // 0.8.348 (D-REROLL): the attack half is answered at the roll's stage one now (`allyMisses`); only the skill check is noted.
  // 0.8.353 (O-REROLL-D): the skill-check half is a head now too (the ally's failed check rerolled with the same bonus).
  assert.deepEqual(c.def.trigger?.then.effects, [{ kind: 'rerollAttack', bonus: 4 }, { kind: 'rerollSave', bonus: 4 }, { kind: 'rerollCheck', keep: 'second', bonus: 4 }]);
  assert.ok(!c.notAutomated.some(n => /failed skill check is not automated/.test(n)), JSON.stringify(c.notAutomated));
  const f = guardFight([c.def]);
  f.r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'ally', sourceId: 'orc', label: 'hex', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
  f.r.untilTurn('ally');
  f.r.d20(5, 6);
  f.r.endTurn();
  assert.equal(f.r.at('ally').conditions.some(x => x.kind === 'dazed'), false, '6 + 4 saves');
  assert.equal(f.r.at('hero').powers.find(p => p.def.id === c.def.id)?.expended, true);
  replayed(f);
});

// 0.8.348 (D-REROLL): re-pinned. An ally's miss is answered at the roll's stage one now — before the roll is judged — so
// the reroll is real and the surge is paid for it (d-reroll-1103-window.test.ts plays it).
test('2/7. Death for Death: the ally\'s missed attack is rerolled at stage one with the Wisdom bonus, and the ally pays the surge', () => {
  const c = compile({ name: 'Death for Death', className: 'Cleric', usage: 'Daily', action: 'Immediate Interrupt', range: 'Ranged 5', target: 'The triggering ally',
    trigger: 'An ally misses with an attack', effect: 'The ally loses 1 healing surge and rerolls the attack with a bonus to the attack equal to your Wisdom modifier. If the ally doesn\'t have a healing surge to lose, he or she instead loses hit points equal to his or her surge value.' });
  assert.equal(c.def.trigger?.when, 'allyMisses');
  assert.equal(c.def.trigger?.then.effects?.[0].kind, 'rerollAttack');
  assert.ok(c.def.trigger?.then.effects?.some(e => e.kind === 'loseSurge' && e.who === 'ally'));
});

// ── 8. Burden of Leadership: the leader's surge pays for the ally's heal ───────────────────────────────────────────────

const BURDEN_TEXT = 'When an enemy\'s attack bloodies an ally adjacent to you, you can spend a healing surge to allow that ally to regain hit points as if he or she had spent a healing surge.';

test('8. Burden of Leadership: an enemy\'s attack bloodying the adjacent ally spends the LEADER\'s surge and heals the ally (it fired on any attack on the leader, and spent nothing)', () => {
  const feat = compileFeature({ id: 'bol', name: 'Burden of Leadership', kind: 'classFeature', text: BURDEN_TEXT, level: 24 }, { level: 24, abilities });
  assert.deepEqual(feat.notAutomated, []);
  const [t] = feat.triggers;
  assert.equal(t.when, 'bloodied');
  assert.equal(t.offer, true, 'the seat is asked: "you can"');
  const setup: EncounterSetup = {
    seed: 330, battlefield: arena(),
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
    combatants: [
      pc('hero', { name: 'Hero', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, abilities, maxHp: 60, surges: 3, level: 24, powers: [], triggers: feat.triggers, features: feat.features }),
      pc('ally', { name: 'Ally', pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 60, surges: 5, surgeValue: 15, powers: [] }),
      monster('orc', { name: 'Orc', pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 120, powers: [monsterAttack('Club', 12, 'ac', '35', { id: 'pw-club' })] }),
    ],
    objects: [],
  };
  const f = { r: runner(createEncounter(structuredClone(setup))), setup };
  f.r.start();
  orcHitsAlly(f.r);
  assert.equal(f.r.at('ally').hp, 60 - 35 + 15, 'the ally regains a surge\'s worth');
  assert.equal(f.r.at('ally').surges, 5, 'without spending its own');
  assert.equal(f.r.at('hero').surges, 2, 'the leader\'s surge is spent');
  assert.equal(f.r.at('hero').hp, 60, 'for no hit points of its own');
  replayed(f);
});

// ── 9. Robes of Defying X: the immunity is the card's centre — unread, the card is made by hand ────────────────────────

test('9. Robe of Defying Flames: "You take no fire damage" unread — no speed bonus and no surge for a hit taken in full', () => {
  const robe = compileItem({ id: 'robe', name: 'Robe of Defying Flames', enhancement: 3, level: 13, category: 'item', fields: { Armor: 'Cloth', Property: 'Resist 10 fire.', Power: 'Power (Daily • Healing): Immediate Interrupt. Use this power when you would take fire damage. You take no fire damage, you gain a +2 power bonus to speed until the end of your next turn, and you can spend a healing surge.' } }, { level: 13, abilities, weaponDieExpr: '1d8' });
  const p = robe.powers[0];
  assert.equal(p.def.trigger, undefined);
  assert.deepEqual(p.def.effect, []);
  assert.ok(p.notAutomated.some(n => /interrupt is not made: "You take no fire damage" is not read/.test(n)), JSON.stringify(p.notAutomated));
  const destiny = compile({ name: 'Destiny Inversion', usage: 'Encounter', action: 'Immediate Interrupt', range: 'Personal', keywords: ['Arcane'], trigger: 'An attack hits you',
    effect: 'You take no damage from the triggering attack. Instead, you take ongoing damage equal to half the triggering attack\'s damage (save ends). The ongoing damage has the same damage type as the triggering attack.' });
  assert.equal(destiny.def.trigger, undefined, 'the damage does not vanish for free');
});

// ── 10. A teleport the engine aims never lands where it started ──────────────────────────────────────────────────────

test('10. Keeper\'s Mantle: the automatic owner\'s "teleport 5 squares" leaves its square (it "teleported" in place beside the orc)', () => {
  const c = compile({ name: 'Keeper\'s Mantle', className: 'Keeper of the Nine', usage: 'Daily', action: 'Immediate Interrupt', range: 'Personal', keywords: ['Divine', 'Teleportation'],
    trigger: 'You take damage from an enemy\'s attack while you are bloodied', effect: 'You teleport 5 squares. Each enemy adjacent to you when you teleport grants combat advantage until the end of your next turn.' });
  const f = fight([c.def], {}, { pos: { x: 3, y: 2, elev: 0 }, powers: [monsterAttack('Club', 12, 'ac', '5', { id: 'pw-club' })] });
  f.r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 25 });
  f.r.untilTurn('orc');
  f.r.d20(15);
  const events = f.r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-club', targetIds: ['hero'] });
  const tp = evs(events, 'Teleported').find(t => t.combatantId === 'hero');
  assert.ok(tp, 'the keeper teleports');
  assert.notDeepEqual([tp.to.x, tp.to.y], [tp.from.x, tp.from.y], 'to another square');
  assert.notDeepEqual([f.r.at('hero').pos.x, f.r.at('hero').pos.y], [2, 2]);
  replayed(f);
});

// ── 11. Entering a zone or an aura: a step from outside, once in each turn ─────────────────────────────────────────────

const FIELD: PowerDef = power({
  id: 'pw-field', name: 'Flame Field', usage: { kind: 'daily' }, keywords: ['zone', 'fire'],
  area: { kind: 'areaBurst', size: 1, within: 10 }, targets: { count: 'each', filter: 'enemy' },
  effect: [{ kind: 'zone', label: 'Flame Field', shape: { kind: 'areaBurst', size: 1, within: 10 }, duration: 'encounter', effects: { onEnter: [{ kind: 'damage', damage: { flat: 5, type: ['fire'] } }], filter: 'enemy' } }],
});

test('11. a step WITHIN a zone is not an entry (the orc laid in the field took its enter damage on its first step); out and back in is', () => {
  const f = fight([FIELD], {}, { pos: { x: 6, y: 5, elev: 0 }, speed: 8 });
  f.r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-field', origin: { x: 6, y: 5 } });
  f.r.untilTurn('orc');
  const within = f.r.do({ type: 'Move', actorId: 'orc', path: [{ x: 7, y: 5 }], mode: 'walk' });
  assert.equal(evs(within, 'ZoneEntered').length, 0, 'still inside: not an entry');
  assert.equal(f.r.at('orc').hp, 120);
  const back = f.r.do({ type: 'Move', actorId: 'orc', path: [{ x: 8, y: 5 }, { x: 7, y: 5 }], mode: 'walk' });
  assert.equal(evs(back, 'ZoneEntered').length, 1, 'out and back in: entered');
  assert.equal(f.r.at('orc').hp, 115);
  replayed(f);
});

test('11. an aura is entered once in each TURN — pushed out and back in on another creature\'s turn of the same round, the orc is entered again', () => {
  const spikes = power({ id: 'pw-spikes', name: 'Spike Ward', action: 'minor', usage: { kind: 'encounter' }, area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    effect: [{ kind: 'aura', radius: 1, label: 'Spike Ward', duration: 'encounter', who: 'self', effects: { onEnter: [{ kind: 'damage', damage: { flat: 5, type: [] } }], filter: 'enemy' } }] });
  const setup: EncounterSetup = {
    seed: 330, battlefield: arena(),
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
    combatants: [
      pc('hero', { name: 'Hero', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, abilities, maxHp: 60, powers: [spikes] }),
      monster('orc', { name: 'Orc', pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 120, powers: [] }),
      pc('ally', { name: 'Ally', pos: { x: 2, y: 8, elev: 0 }, initiativeBonus: 0, maxHp: 60, powers: [] }),
    ],
    objects: [],
  };
  const f = { r: runner(createEncounter(structuredClone(setup))), setup };
  f.r.start();
  f.r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spikes', targetIds: ['hero'] });
  f.r.untilTurn('orc');
  f.r.do({ type: 'Move', actorId: 'orc', path: [{ x: 4, y: 2 }, { x: 3, y: 2 }], mode: 'walk' });
  assert.equal(f.r.at('orc').hp, 115, 'entered on its own turn');
  f.r.untilTurn('ally');
  f.r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', sourceId: 'hero', label: 'shove', effect: { kind: 'forcedMove', move: 'push', squares: 2, who: 'target' } });
  f.r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', sourceId: 'hero', label: 'haul', effect: { kind: 'forcedMove', move: 'pull', squares: 2, who: 'target' } });
  assert.equal(f.r.at('orc').hp, 110, 'a new turn, a new entry');
  replayed(f);
});

test('11. "enters OR MOVES WITHIN the zone" (Hail of Crystals) still answers a step within', () => {
  assert.equal(parseZoneText('Any creature that enters or moves within the zone on its turn without shifting takes damage equal to your Charisma modifier.', {}).effects.movesWithin, true);
  assert.equal(parseZoneText('Any creature that enters the zone takes 5 fire damage.', {}).effects.movesWithin, undefined);
});

// ── 3. "Spend an action point to …": the point is the price ───────────────────────────────────────────────────────────

const SACRIFICIAL = 'Whenever you hit with a paladin or warlord power, you may spend an action point to allow an ally within 5 squares of you to spend a healing surge and regain hit points equal to its surge value + your Strength modifier.';

function sacrificeFight(actionPoints: number) {
  const feat = compileFeature({ id: 'sa', name: 'Sacrificial Action (Sainted General)', kind: 'classFeature', text: SACRIFICIAL, level: 11 }, { level: 11, abilities: { ...abilities, str: 18 } });
  const strike = compile({ name: 'Holy Strike', className: 'Paladin', usage: 'At-Will', range: 'Melee weapon', target: 'One creature', attack: 'Strength vs. AC', hit: '1[W] + Strength modifier radiant damage.', keywords: ['Divine', 'Radiant', 'Weapon'] }).def;
  const setup: EncounterSetup = {
    seed: 330, battlefield: arena(),
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
    combatants: [
      pc('hero', { name: 'Hero', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, abilities: { ...abilities, str: 18 }, maxHp: 60, level: 11, powers: [strike], triggers: feat.triggers, features: feat.features }),
      pc('ally', { name: 'Ally', pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 10, maxHp: 60, surges: 5, surgeValue: 15, powers: [] }),
      monster('orc', { name: 'Orc', pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, powers: [] }),
    ],
    objects: [],
  };
  const f = { r: runner(createEncounter(structuredClone(setup))), setup, feat, strike };
  f.r.start();
  // A hero starts the fight with one point; none is the state the test sets by hand (no replay is asked of it).
  if (actionPoints !== 1) f.r.state.combatants.hero.actions.actionPoints = actionPoints;
  f.r.do({ type: 'SetHp', actorId: 'host', targetId: 'ally', hp: 20 });
  return f;
}

test('3. Sacrificial Action: the hit spends the paladin\'s action point and heals the ally a surge + Strength (it healed on every hit for free)', () => {
  const f = sacrificeFight(1);
  assert.equal(f.feat.triggers[0].actionPointCost, 1);
  assert.equal(f.feat.triggers[0].offer, true, 'a seat is asked: "you may"');
  assert.deepEqual(f.feat.notAutomated, [], 'the heal reads whole now the point is charged');
  f.r.d20(15).die(8, 4);
  const events = f.r.do({ type: 'Attack', actorId: 'hero', powerId: f.strike.id, targetIds: ['orc'] });
  assert.equal(evs(events, 'ActionPointSpent').length, 1);
  assert.equal(f.r.at('hero').actions.actionPoints, 0);
  assert.equal(f.r.at('ally').hp, 20 + 15 + 4, 'surge value + Strength modifier');
  assert.equal(f.r.at('ally').surges, 4);
  // The next hit: no point left to spend, no heal.
  f.r.endTurn();
  f.r.untilTurn('hero');
  f.r.d20(15).die(8, 4);
  f.r.do({ type: 'Attack', actorId: 'hero', powerId: f.strike.id, targetIds: ['orc'] });
  assert.equal(f.r.at('ally').hp, 39);
  replayed(f);
});

test('3. without an action point the paladin\'s hit heals nobody', () => {
  const f = sacrificeFight(0);
  f.r.d20(15).die(8, 4);
  const events = f.r.do({ type: 'Attack', actorId: 'hero', powerId: f.strike.id, targetIds: ['orc'] });
  assert.equal(evs(events, 'ActionPointSpent').length, 0);
  assert.equal(f.r.at('ally').hp, 20);
});

test('3. Riposte Action costs its point; Dual-Blade Action\'s damage bonus is no longer standing; a card with an action-point price is made by hand', () => {
  const riposte = compileFeature({ id: 'ra', name: 'Riposte Action', kind: 'classFeature', level: 11, text: 'When an enemy misses you with a melee attack, you can spend an action point to make a melee basic attack against that enemy. The enemy grants combat advantage to you for this attack, and if you hit, the attack deals 1[W] extra damage. If the enemy is marked by you, the attack instead deals 2[W] extra damage.' }, { level: 11, abilities });
  assert.equal(riposte.triggers[0].actionPointCost, 1);
  const dual = compileFeature({ id: 'db', name: 'Dual-Blade Action', kind: 'classFeature', level: 11, text: 'You can spend an action point to make one melee basic attack with your primary weapon and another one with your offhand weapon, instead of taking an extra action. You gain a bonus to the damage rolls equal to your Wisdom modifier.' }, { level: 11, abilities });
  assert.deepEqual(dual.modifiers, [], 'a standing +Wisdom to every damage roll');
  const talisman = compileItem({ id: 'tf', name: 'Talisman of Fortune', level: 15, category: 'item', fields: { Power: 'Power (Daily): Minor Action. You must spend an action point to use this power. When you do, roll 1d20 and add +1 to the result for each milestone you\'ve reached today. The total result determines the power\'s effect(s): 1-9: Lose 1 healing surge. 10-19: You gain a +1 power bonus to attack rolls and all defenses until the end of your next turn.' } }, { level: 15, abilities, weaponDieExpr: '1d8' }).powers[0];
  assert.deepEqual(talisman.def.effect, [], 'every row had applied, and no point was spent');
});
