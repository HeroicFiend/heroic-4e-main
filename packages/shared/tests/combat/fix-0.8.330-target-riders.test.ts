/**
 * 0.8.330 — riders the power's TARGET carries (real-play telemetry since 0.8.321: the delve's most-hit "needs a hand"
 * lines after the augment tiers). Each block reads one sentence SHAPE and proves it twice: the compiled card, and the
 * engine playing it. Card text as the local compendium mirror prints it.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.330-target-riders.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import type { Command, Effect, PowerDef } from '../../src/combat/index.js';
import { dagger, encounter, evs, mba, monster, pc, runner } from './harness.js';

interface Card { name: string; level?: number; usage?: string; action?: string; attack?: string | null; target?: string; range?: string; hit?: string; miss?: string; effect?: string; keywords?: string[]; className?: string | null; requirement?: string }
const ABILITIES = { str: 16, con: 18, dex: 18, int: 16, wis: 16, cha: 16 };
function compile(c: Card, level = c.level ?? 1): { def: PowerDef; notes: string[] } {
  const r = compilePcPower({
    id: `pw-${c.name.toLowerCase().replace(/[^a-z]+/g, '-')}`, name: c.name, level, usage: c.usage ?? 'At-Will', usageRaw: c.usage ?? 'At-Will',
    actionType: c.action ?? 'Standard action', attackType: c.range ?? 'Melee weapon', rangeLine: c.range ?? 'Melee weapon', keywords: c.keywords ?? ['Weapon'],
    className: c.className ?? null, target: c.target ?? 'One creature', attackLine: c.attack === undefined ? 'Strength vs. AC' : c.attack, hitLine: c.hit ?? null, missLine: c.miss ?? null,
    effectLine: c.effect ?? null, requirementLine: c.requirement ?? null, computedAttackBonus: c.attack === null ? null : 8, computedDamageExpression: null,
    targetDefense: c.attack === null ? null : (/vs\.?\s+(AC|Fortitude|Reflex|Will)/i.exec(c.attack ?? 'vs. AC')?.[1] ?? 'AC'),
  } as never, { level, abilities: ABILITIES, weaponDieExpr: '1d8' } as never);
  return { def: r.def, notes: r.notAutomated };
}
const grants = (list: Effect[]): Array<Extract<Effect, { kind: 'grantTrigger' }>> => list.filter((e): e is Extract<Effect, { kind: 'grantTrigger' }> => e.kind === 'grantTrigger');
const fired = (events: ReturnType<ReturnType<typeof runner>['do']>, label: string): number => evs(events, 'TriggerFired').filter(e => e.label === label).length;
const tough = { maxHp: 200, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } };

// ── 1. Conductive Defense (8 hits): a timed retaliation the target carries, printed in the trailing word order ─────────

const CONDUCTIVE: Card = { name: 'Conductive Defense', attack: 'Constitution vs. Reflex', keywords: ['Augmentable', 'Lightning', 'Psionic', 'Weapon'], className: 'Battlemind',
  hit: '1[W] + Constitution modifier lightning damage. Until the start of your next turn, the target takes lightning damage equal to your Constitution modifier whenever it hits one of your allies.' };
const CHILLING: Card = { name: 'Chilling Blow', attack: 'Intelligence vs. AC', keywords: ['Arcane', 'Cold', 'Weapon'], className: 'Swordmage',
  hit: '1[W] + Intelligence modifier cold damage, and the target takes cold damage equal to your Constitution modifier each time it attacks until the start of your next turn.' };
const WORM: Card = { name: 'Cerebral Worm', level: 9, usage: 'Daily', attack: 'Charisma vs. Will', keywords: ['Psionic', 'Psychic', 'Weapon'], className: 'Ardent',
  hit: '2[W] + Charisma modifier psychic damage.', miss: 'Half damage, and the target takes 10 damage the next time it makes an attack roll before the end of your next turn.' };

describe('0.8.330 — the target\'s own attack, answered (trailing word order)', () => {
  it('Conductive Defense compiles to an ally-hit answer bound to the target, on the start-of-next-turn clock, and nothing is noted', () => {
    const { def, notes } = compile(CONDUCTIVE);
    assert.deepEqual(notes, []);
    const [g] = grants(def.hit);
    assert.equal(g.duration, 'sont');
    assert.equal(g.who, 'self');
    assert.equal(g.trigger.when, 'allyHit');
    assert.deepEqual(g.trigger.filter, { onlyActor: 'target' });
    assert.equal(g.trigger.actionCost, 'none');
    assert.deepEqual(g.trigger.then.effects, [{ kind: 'damage', damage: { ability: 'con', type: ['lightning'], auto: true }, who: 'target' }]);
  });

  it('Conductive Defense\'s 1-point tier ("As above, and, until …"): the ally-hit answer is kept; the shift clause after it is reported whole', () => {
    const r = compilePcPower({
      id: 'pw-cd', name: 'Conductive Defense', level: 1, usage: 'At-Will', actionType: 'Standard action', attackType: 'Melee weapon', rangeLine: 'Melee weapon',
      keywords: CONDUCTIVE.keywords, className: 'Battlemind', target: 'One creature', attackLine: CONDUCTIVE.attack, hitLine: CONDUCTIVE.hit, missLine: null, effectLine: null,
      computedAttackBonus: 8, computedDamageExpression: '1d8+4', targetDefense: 'Reflex',
      augmentLines: [{ cost: 1, fields: { Hit: 'As above, and, until the start of your next turn, the target also takes the lightning damage whenever it shifts to a square adjacent to one of your allies.' } }],
    } as never, { level: 1, abilities: ABILITIES, weaponDieExpr: '1d8' } as never);
    const tier = r.def.augments!.find(a => a.cost === 1)!;
    assert.equal(grants(tier.hit ?? []).length, 1);
    assert.equal(grants(tier.hit ?? [])[0].trigger.when, 'allyHit');
    assert.deepEqual(r.notAutomated, ['augment 1: until the start of your next turn, the target also takes the lightning damage whenever it shifts to a square adjacent to one of your allies']);
  });

  it('Chilling Blow no longer deals its cold damage on the hit: the target\'s attacks (any of them) are answered until the clock ends', () => {
    const { def, notes } = compile(CHILLING);
    assert.deepEqual(notes, []);
    assert.equal(def.hit.filter(e => e.kind === 'damage').length, 1, 'the weapon damage only — the rider waits for the target to attack');
    const [g] = grants(def.hit);
    assert.equal(g.trigger.when, 'attackMade');
    assert.deepEqual(g.trigger.filter, { onlyActor: 'target' });
    assert.equal(g.duration, 'sont');
  });

  it('Cerebral Worm\'s miss: the next attack roll, once — not 10 damage on the miss', () => {
    const { def } = compile(WORM, 9);
    assert.ok(!def.miss.some(e => e.kind === 'damage'), 'no damage lands on the miss itself');
    const [g] = grants(def.miss);
    assert.equal(g.trigger.when, 'attackMade');
    assert.deepEqual(g.trigger.filter, { onlyActor: 'target', oncePerGrant: true });
    assert.equal(g.duration, 'eont');
  });

  it('fail loud: a victim or event outside the shape keeps the reading it had (Shepherd\'s Aegis\'s "you or an ally within 2 squares")', () => {
    const { def, notes } = compile({ name: "Shepherd's Aegis", level: 11, usage: 'Encounter', attack: 'Wisdom vs. AC', keywords: ['Divine', 'Radiant', 'Weapon'],
      hit: '2[W] + Wisdom modifier radiant damage. Until the end of your next turn, the target takes 2d10 radiant damage the first time it attacks you or an ally within 2 squares of you.' }, 11);
    assert.equal(grants(def.hit).length, 0);
    assert.ok(notes.some(n => /the first time it attacks you or an ally within 2 squares of you/.test(n)), notes.join(' | '));
  });

  it('Conductive Defense (engine): the target\'s hit on an ally costs it Con lightning; its hit on the battlemind, another enemy\'s hit and a hit after the clock do not', () => {
    const cd = { ...compile(CONDUCTIVE).def, id: 'pw-cd' };
    const r = runner(encounter({ combatants: [
      pc('bm', { level: 1, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 80, className: 'battlemind', abilities: ABILITIES, powers: [cd] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, ...tough, powers: [mba(20, '1d6', { id: 'orc-slam' })] }),
      monster('gob', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 5, ...tough, powers: [mba(20, '1d6', { id: 'gob-slam' })] }),
      pc('ally', { level: 1, pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'bm', powerId: 'pw-cd', targetIds: ['orc'] } as Command);
    r.endTurn();                                          // the orc
    const orc0 = r.at('orc').hp;
    r.d20(15);
    const onAlly = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['ally'] } as Command);
    assert.equal(fired(onAlly, 'Conductive Defense'), 1, 'the target hit an ally');
    assert.equal(orc0 - r.at('orc').hp, 4, 'Constitution modifier 4, lightning');
    r.at('orc').actions.standard = 1;
    r.d20(15);
    const onMe = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['bm'] } as Command);
    assert.equal(fired(onMe, 'Conductive Defense'), 0, 'the battlemind is not "one of your allies"');
    r.at('orc').actions.standard = 1;
    r.d20(1);                                             // a natural 1
    const miss = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['ally'] } as Command);
    assert.equal(fired(miss, 'Conductive Defense'), 0, 'a miss is not a hit');
    r.endTurn();                                          // the goblin
    r.d20(15);
    const other = r.do({ type: 'Attack', actorId: 'gob', powerId: 'gob-slam', targetIds: ['ally'] } as Command);
    assert.equal(fired(other, 'Conductive Defense'), 0, 'another enemy\'s hit');
    r.untilTurn('bm');                                    // the clock ends at the start of the battlemind's next turn
    r.untilTurn('orc');
    r.d20(15);
    const late = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['ally'] } as Command);
    assert.equal(fired(late, 'Conductive Defense'), 0, 'after the clock');
  });

  it('Chilling Blow (engine): each attack the target makes — at anyone — costs it Con cold, once per attack', () => {
    const cb = { ...compile(CHILLING).def, id: 'pw-cb' };
    const r = runner(encounter({ combatants: [
      pc('sm', { level: 1, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 80, className: 'swordmage', abilities: ABILITIES, powers: [cb] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, ...tough, powers: [mba(20, '1d6', { id: 'orc-slam' })] }),
      pc('ally', { level: 1, pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    r.d20(15);
    const use = r.do({ type: 'Attack', actorId: 'sm', powerId: 'pw-cb', targetIds: ['orc'] } as Command);
    assert.equal(fired(use, 'Chilling Blow'), 0);
    r.endTurn();                                          // the orc
    const orc0 = r.at('orc').hp;
    r.d20(1);                                             // even a miss (a natural 1) is an attack
    const a1 = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['ally'] } as Command);
    assert.equal(fired(a1, 'Chilling Blow'), 1);
    assert.equal(orc0 - r.at('orc').hp, 4, 'Constitution modifier 4, cold');
    r.at('orc').actions.standard = 1;
    r.d20(15);
    const a2 = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['sm'] } as Command);
    assert.equal(fired(a2, 'Chilling Blow'), 1, 'each time');
  });
});

// ── 3. Riposte Strike, Dragon Tail Strike (6 hits): the counterattack a hit sets up against the target's own attack ─────

const RIPOSTE: Card = { name: 'Riposte Strike', attack: 'Dexterity vs. AC', keywords: ['Martial', 'Weapon'], className: 'Rogue', requirement: 'You must be wielding a light blade.',
  hit: '1[W] + Dexterity modifier damage. If the target attacks you before the start of your next turn and it is within reach, you can make a Strength vs. AC attack against It as an Immediate Interrupt. On a hit, the target takes 1[W] + Strength modifier damage. Level 21: 2[W] + Dexterity modifier damage and 2[W] + Strength modifier damage.' };
const DRAGON_TAIL: Card = { name: 'Dragon Tail Strike', level: 17, usage: 'Encounter', attack: 'Dexterity vs. Fortitude', range: 'Melee weapon', keywords: ['Martial', 'Weapon'], className: 'Rogue',
  hit: '3[W] + Dexterity modifier damage. If the target attacks you before the start of your next turn, you can attack it again as an immediate interrupt and deal 2[W] + Dexterity modifier damage if you hit.' };
const damages = (list: Effect[]): unknown[] => list.filter(e => e.kind === 'damage').map(e => (e as Extract<Effect, { kind: 'damage' }>).damage);

describe('0.8.330 — the counterattack a hit sets up (Riposte Strike, Dragon Tail Strike)', () => {
  it('Riposte Strike: one weapon die on the hit (the riposte\'s 1[W] + Str had been dealt on every hit), and an interrupt granted until the start of your next turn', () => {
    const { def, notes } = compile(RIPOSTE);
    assert.deepEqual(notes, []);
    assert.deepEqual(damages(def.hit), [{ weaponDice: 1, ability: 'dex', type: [] }]);
    const [g] = grants(def.hit);
    assert.equal(g.duration, 'sont');
    assert.equal(g.trigger.when, 'attacked');
    assert.equal(g.trigger.actionCost, 'immediateInterrupt');
    assert.deepEqual(g.trigger.filter, { onlyActor: 'target', withinOwnerReach: true });
    const counter = g.trigger.then.power!;
    assert.equal(counter.attack?.vs, 'ac');
    assert.equal(counter.attack?.bonus, 8 + 3 - 4, 'the sheet\'s Dexterity total, rebased on Strength (16: +3, against Dexterity 18: +4)');
    assert.deepEqual(counter.hit, [{ kind: 'damage', damage: { weaponDice: 1, ability: 'str', type: [] } }]);
  });

  it('Riposte Strike at 21st level: 2[W] + Dexterity on the hit, 2[W] + Strength on the riposte (the level line had replaced the whole Hit line)', () => {
    const { def } = compile(RIPOSTE, 21);
    assert.deepEqual(damages(def.hit), [{ weaponDice: 2, ability: 'dex', type: [] }]);
    assert.deepEqual(grants(def.hit)[0].trigger.then.power!.hit, [{ kind: 'damage', damage: { weaponDice: 2, ability: 'str', type: [] } }]);
  });

  it('Dragon Tail Strike: "attack it again" is the card\'s own attack line, with the printed 2[W] + Dexterity', () => {
    const { def, notes } = compile(DRAGON_TAIL, 17);
    assert.deepEqual(notes, []);
    const [g] = grants(def.hit);
    assert.deepEqual(g.trigger.filter, { onlyActor: 'target' });
    assert.equal(g.trigger.then.power!.attack?.vs, 'fort');
    assert.equal(g.trigger.then.power!.attack?.bonus, 8);
    assert.deepEqual(g.trigger.then.power!.hit, [{ kind: 'damage', damage: { weaponDice: 2, ability: 'dex', type: [] } }]);
  });

  it('Dragon Tail Strike with the Brutal Scoundrel rider (the sheet folds it onto the Effect line): the bonus is the counterattack\'s, not the next attack\'s this turn', () => {
    const { def, notes } = compile({ ...DRAGON_TAIL, effect: 'The attack you make as an immediate interrupt gains a bonus to the attack roll equal to your Strength modifier.' }, 17);
    assert.deepEqual(notes, []);
    assert.equal(grants(def.hit)[0].trigger.then.power!.attack?.bonus, 8 + 3, 'Strength 16: +3');
    assert.deepEqual(def.effect, [], 'no one-use bonus left on the rogue');
  });

  it('Riposte Strike (engine): the target\'s attack on the rogue is answered first; its attack on an ally is not', () => {
    const riposte = { ...compile(RIPOSTE).def, id: 'pw-riposte' };
    const r = runner(encounter({ combatants: [
      pc('rog', { level: 1, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 80, className: 'rogue', abilities: ABILITIES, weapon: dagger, powers: [riposte] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, ...tough, powers: [mba(20, '1d6', { id: 'orc-slam' })] }),
      pc('ally', { level: 1, pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'rog', powerId: 'pw-riposte', targetIds: ['orc'] } as Command);
    r.endTurn();                                          // the orc
    r.d20(15);
    const onAlly = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['ally'] } as Command);
    assert.equal(fired(onAlly, 'Riposte Strike'), 0, 'the ally was attacked, not the rogue');
    r.at('orc').actions.standard = 1;
    const orc0 = r.at('orc').hp;
    r.d20(15, 15);                                        // the riposte's roll, then the orc's
    const onMe = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['rog'] } as Command);
    assert.equal(fired(onMe, 'Riposte Strike'), 1);
    const resolved = evs(onMe, 'AttackResolved');
    assert.equal(resolved[0]?.attackerId, 'rog', 'the interrupt swings before the orc\'s roll');
    assert.equal(resolved[0]?.powerId, 'pw-riposte-strike-counterattack', 'the card\'s counterattack stage');
    assert.ok(r.at('orc').hp < orc0, 'the riposte hit');
    assert.equal(resolved[1]?.attackerId, 'orc', 'then the orc\'s attack resolves');
  });

  it('Riposte Strike (engine): "and it is within reach" — the target shooting from 3 squares away is not answered', () => {
    const riposte = { ...compile(RIPOSTE).def, id: 'pw-riposte' };
    const r = runner(encounter({ combatants: [
      pc('rog', { level: 1, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 80, className: 'rogue', abilities: ABILITIES, weapon: dagger, powers: [riposte] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, ...tough, powers: [mba(20, '1d6', { id: 'orc-bow', area: { kind: 'ranged', range: 10 }, attack: { vs: 'ac', bonus: 20, kind: 'ranged' } })] }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'rog', powerId: 'pw-riposte', targetIds: ['orc'] } as Command);
    r.endTurn();
    r.at('orc').pos = { x: 5, y: 2, elev: 0 };
    r.d20(15);
    const far = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-bow', targetIds: ['rog'] } as Command);
    assert.equal(fired(far, 'Riposte Strike'), 0);
  });

  it('Riposte Strike (engine): the clock ends at the start of the rogue\'s next turn', () => {
    const riposte = { ...compile(RIPOSTE).def, id: 'pw-riposte' };
    const r = runner(encounter({ combatants: [
      pc('rog', { level: 1, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 80, className: 'rogue', abilities: ABILITIES, weapon: dagger, powers: [riposte] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, ...tough, powers: [mba(20, '1d6', { id: 'orc-slam' })] }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'rog', powerId: 'pw-riposte', targetIds: ['orc'] } as Command);
    r.untilTurn('orc');
    r.untilTurn('rog');
    r.untilTurn('orc');
    r.d20(15);
    const late = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['rog'] } as Command);
    assert.equal(fired(late, 'Riposte Strike'), 0);
  });
});

// ── 2. Sonnlinor's Hammer, Static Shock (6 hits): a penalty on the target's NEXT attack ─────────────────────────────────

const SONNLINOR: Card = { name: "Sonnlinor's Hammer", attack: 'Wisdom vs. AC', keywords: ['Divine', 'Weapon'], className: 'Cleric',
  hit: '1[W] + Wisdom modifier damage. The next attack the target makes before the end of your next turn takes a penalty to the damage roll equal to your Charisma modifier. Level 21: 2[W] + Wisdom modifier damage.' };
const STATIC_SHOCK: Card = { name: 'Static Shock', attack: 'Intelligence vs. Reflex', range: 'Ranged 10', keywords: ['Arcane', 'Implement', 'Lightning'], className: 'Artificer',
  hit: '1d8 + Intelligence modifier lightning damage. The next attack the target makes before the end of your next turn takes a penalty to the damage roll equal your Constitution modifier. Level 21: 2d8 + Intelligence modifier lightning damage.' };
const penalties = (list: Effect[]): Array<Extract<Effect, { kind: 'modifier' }>> => list.filter((e): e is Extract<Effect, { kind: 'modifier' }> => e.kind === 'modifier');

describe('0.8.330 — a penalty on the target\'s next attack', () => {
  it('Sonnlinor\'s Hammer: the damage penalty is spent by ONE attack (it had held on every attack until the clock ended)', () => {
    const { def, notes } = compile(SONNLINOR);
    assert.deepEqual(notes, []);
    const [m] = penalties(def.hit);
    assert.deepEqual(m, { kind: 'modifier', modifier: { source: "Sonnlinor's Hammer", applies: 'damage', type: 'untyped', value: -3 }, duration: 'eont', who: 'target', oneUse: true });
  });

  it('Static Shock: "equal your Constitution modifier" (the card drops the "to") is read — it had been noted whole', () => {
    const { def, notes } = compile(STATIC_SHOCK);
    assert.deepEqual(notes, []);
    const [m] = penalties(def.hit);
    assert.equal(m.modifier.value, -4);
    assert.equal(m.oneUse, true);
    assert.equal(m.who, 'target');
  });

  it('Sonnlinor\'s Hammer (engine): the target\'s next attack deals 3 less; the one after it deals full damage', () => {
    const hammer = { ...compile(SONNLINOR).def, id: 'pw-hammer' };
    const r = runner(encounter({ combatants: [
      pc('clr', { level: 1, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 80, className: 'cleric', abilities: ABILITIES, powers: [hammer] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, ...tough, powers: [mba(20, '1d6', { id: 'orc-slam' })] }),
      pc('ally', { level: 1, pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'clr', powerId: 'pw-hammer', targetIds: ['orc'] } as Command);
    r.endTurn();                                          // the orc
    const hp0 = r.at('ally').hp;
    r.d20(15).die(6, 6);
    r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['ally'] } as Command);
    assert.equal(hp0 - r.at('ally').hp, 3, '6 less Charisma modifier 3');
    r.at('orc').actions.standard = 1;
    const hp1 = r.at('ally').hp;
    r.d20(15).die(6, 6);
    r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['ally'] } as Command);
    assert.equal(hp1 - r.at('ally').hp, 6, 'the penalty was spent');
  });
});

// ── 5. Twisted Eye (5 hits): a penalty counted at the roll — "equal to the number of your allies adjacent to it" ────────

const TWISTED_EYE: Card = { name: 'Twisted Eye', attack: 'Constitution vs. AC', keywords: ['Augmentable', 'Psionic', 'Weapon'], className: 'Battlemind',
  hit: '1[W] + Constitution modifier damage. Until the end of your next turn, the target takes a penalty to attack rolls equal to the number of your allies adjacent to it.' };

describe('0.8.330 — a penalty counted when the target rolls (Twisted Eye)', () => {
  it('Twisted Eye compiles to a per-ally penalty on the target\'s attack rolls, and nothing is noted', () => {
    const { def, notes } = compile(TWISTED_EYE);
    assert.deepEqual(notes, []);
    assert.deepEqual(penalties(def.hit), [{ kind: 'modifier', modifier: { source: 'Twisted Eye', applies: 'attack', type: 'untyped', value: -1, per: 'sourceAllies' }, duration: 'eont', who: 'target' }]);
  });

  it('the same count in the other spellings: "when it attacks" (Word of Alliance), "when the target makes any attack roll, … that attack roll" (Fearsome Fury), "within 3 squares of it" (Tide of Victory)', () => {
    const alliance = compile({ name: 'Word of Alliance', hit: '1[W] + Strength modifier damage.', effect: 'Until the end of your next turn, the target takes a penalty to attack rolls equal to the number of your allies adjacent to it when it attacks.' });
    assert.deepEqual(alliance.notes, []);
    assert.equal(penalties(alliance.def.effect)[0]?.modifier.per, 'sourceAllies');
    const fury = compile({ name: 'Fearsome Fury', level: 23, usage: 'Daily', attack: 'Wisdom vs. AC', hit: '4[W] + Wisdom modifier damage. Until the end of your next turn, when the target makes any attack roll, it takes a penalty to that attack roll equal to the number of your allies adjacent to it.' }, 23);
    assert.deepEqual(fury.notes, []);
    assert.equal(penalties(fury.def.hit)[0]?.modifier.per, 'sourceAllies');
    const tide = compile({ name: 'Tide of Victory', level: 23, hit: '3[W] + Strength modifier damage.', effect: 'Until the end of your next turn, whenever the target makes an attack roll, it takes a penalty to that roll equal to the number of your allies within 3 squares of it.' }, 23);
    assert.deepEqual(tide.notes, []);
    assert.deepEqual(penalties(tide.def.effect)[0]?.modifier, { source: 'Tide of Victory', applies: 'attack', type: 'untyped', value: -1, per: 'sourceAllies', perRange: 3 });
  });

  it('Twisted Eye (engine): -2 with two of the battlemind\'s allies beside the orc (the battlemind itself not counted), -1 once one steps away, nothing after the clock', () => {
    const eye = { ...compile(TWISTED_EYE).def, id: 'pw-eye' };
    const r = runner(encounter({ combatants: [
      pc('bm', { level: 1, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 80, className: 'battlemind', abilities: ABILITIES, powers: [eye] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, ...tough, powers: [mba(10, '1d6', { id: 'orc-slam' })] }),
      pc('a1', { level: 1, pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 200 }),
      pc('a2', { level: 1, pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'bm', powerId: 'pw-eye', targetIds: ['orc'] } as Command);
    r.endTurn();                                          // the orc
    r.d20(10);
    const two = evs(r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['a1'] } as Command), 'AttackResolved')[0];
    assert.equal(two.total, 10 + 10 - 2, 'a1 and a2 are adjacent; the battlemind is not "your ally"');
    r.at('orc').actions.standard = 1;
    r.at('a2').pos = { x: 6, y: 6, elev: 0 };
    r.d20(10);
    const one = evs(r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['a1'] } as Command), 'AttackResolved')[0];
    assert.equal(one.total, 10 + 10 - 1, 'counted at the roll');
    r.untilTurn('bm');
    r.untilTurn('orc');                                   // the end of the battlemind's next turn has passed
    r.d20(10);
    const after = evs(r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['a1'] } as Command), 'AttackResolved')[0];
    assert.equal(after.total, 10 + 10);
  });
});

// ── 4. Booming Blade (5 hits): adjacent at the start of its next turn, and moves away during that turn ──────────────────

const BOOMING: Card = { name: 'Booming Blade', attack: 'Intelligence vs. AC', range: 'Melee 1', keywords: ['Arcane', 'Thunder', 'Weapon'], className: 'Swordmage',
  hit: '1[W] + Intelligence modifier damage, and if the target is adjacent to you at the start of its next turn and moves away during that turn, it takes 1d6 + Constitution modifier thunder damage. Increase damage to 2[W] + Intelligence modifier at 21st level.' };
const STORM: Card = { name: 'Free the Storm Within', level: 15, usage: 'Daily', action: 'Minor action', attack: null, range: 'Personal', target: '', keywords: ['Arcane', 'Lightning', 'Stance', 'Thunder'], className: 'Swordmage',
  effect: 'An enemy that starts its turn adjacent to you and moves away takes 2d8 lightning and thunder damage.' };

describe('0.8.330 — "adjacent to you at the start of its turn and moves away" (Booming Blade, Free the Storm Within)', () => {
  it('Booming Blade compiles to the target\'s own move on its next turn, from a turn begun adjacent to a square away from you, once', () => {
    const { def, notes } = compile(BOOMING);
    assert.deepEqual(notes, []);
    const [g] = grants(def.hit);
    assert.equal(g.duration, 'eotnt');
    assert.equal(g.trigger.when, 'moved');
    assert.deepEqual(g.trigger.filter, { onlySubject: 'target', subjectTurn: true, startedTurnAdjacent: true, endNotAdjacent: true, oncePerGrant: true });
    assert.deepEqual(g.trigger.then.effects, [{ kind: 'damage', damage: { dice: '1d6', ability: 'con', type: ['thunder'], auto: true }, who: 'target' }]);
  });

  it('Free the Storm Within no longer deals its damage to every enemy that merely starts its turn beside you', () => {
    const { def, notes } = compile(STORM, 15);
    assert.deepEqual(notes, []);
    const [g] = grants(def.effect);
    assert.equal(g.trigger.when, 'moved');
    assert.deepEqual(g.trigger.filter, { subjectTurn: true, startedTurnAdjacent: true, endNotAdjacent: true, oncePerAnyTurn: true });
    assert.equal(g.duration, 'stance');
  });

  const setup = (orcPos = { x: 3, y: 2, elev: 0 }) => {
    const blade = { ...compile(BOOMING).def, id: 'pw-boom' };
    const r = runner(encounter({ combatants: [
      pc('sm', { level: 1, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 80, className: 'swordmage', abilities: ABILITIES, powers: [blade] }),
      monster('orc', { pos: orcPos, initiativeBonus: 10, ...tough, powers: [mba(20, '1d6', { id: 'orc-slam' })] }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'sm', powerId: 'pw-boom', targetIds: ['orc'] } as Command);
    return r;
  };

  it('Booming Blade (engine): the orc that began its turn beside the swordmage shifts away — 1d6 + 4 thunder, once', () => {
    const r = setup();
    r.endTurn();                                          // the orc, adjacent at the start of its turn
    const hp0 = r.at('orc').hp;
    r.die(6, 3);
    const away = r.do({ type: 'Move', actorId: 'orc', path: [{ x: 4, y: 2 }], mode: 'shift' } as Command);
    assert.equal(fired(away, 'Booming Blade'), 1);
    assert.equal(hp0 - r.at('orc').hp, 3 + 4, '1d6 (3) + Constitution modifier 4');
    r.at('orc').actions.move = 1;
    const again = r.do({ type: 'Move', actorId: 'orc', path: [{ x: 5, y: 2 }], mode: 'walk' } as Command);
    assert.equal(fired(again, 'Booming Blade'), 0, 'once');
  });

  it('Booming Blade (engine): a step to another square beside the swordmage is not "away"; the step off after it is', () => {
    const r = setup();
    r.endTurn();
    const beside = r.do({ type: 'Move', actorId: 'orc', path: [{ x: 3, y: 3 }], mode: 'shift' } as Command);
    assert.equal(fired(beside, 'Booming Blade'), 0);
    r.at('orc').actions.move = 1;
    const off = r.do({ type: 'Move', actorId: 'orc', path: [{ x: 4, y: 4 }], mode: 'shift' } as Command);
    assert.equal(fired(off, 'Booming Blade'), 1);
  });

  it('Booming Blade (engine): not adjacent when its turn began — nothing; and the clock ends with the target\'s next turn', () => {
    const r = setup();
    r.at('orc').pos = { x: 5, y: 2, elev: 0 };            // knocked clear before its turn
    r.endTurn();
    const far = r.do({ type: 'Move', actorId: 'orc', path: [{ x: 6, y: 2 }], mode: 'walk' } as Command);
    assert.equal(fired(far, 'Booming Blade'), 0, 'it did not start its turn beside the swordmage');
    const r2 = setup();
    r2.endTurn();                                         // the orc stays put on its next turn
    r2.untilTurn('sm');
    r2.untilTurn('orc');
    const late = r2.do({ type: 'Move', actorId: 'orc', path: [{ x: 4, y: 2 }], mode: 'shift' } as Command);
    assert.equal(fired(late, 'Booming Blade'), 0, 'the turn after the next one');
  });

  it('Free the Storm Within (engine): an enemy that starts beside the swordmage and stays takes nothing; one that walks away takes 2d8', () => {
    const storm = { ...compile(STORM, 15).def, id: 'pw-storm' };
    const r = runner(encounter({ combatants: [
      pc('sm', { level: 15, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 150, className: 'swordmage', abilities: ABILITIES, powers: [storm] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, ...tough, powers: [mba(20, '1d6', { id: 'orc-slam' })] }),
      monster('gob', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 5, ...tough, powers: [mba(20, '1d6', { id: 'gob-slam' })] }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'sm', powerId: 'pw-storm' } as Command);
    const orcStart = r.endTurn();                         // the orc's turn begins beside the swordmage
    assert.equal(fired(orcStart, 'Free the Storm Within'), 0, 'starting beside you is not the event');
    const orc0 = r.at('orc').hp;
    r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['sm'] } as Command);
    r.endTurn();                                          // the goblin
    assert.equal(r.at('orc').hp, orc0, 'the orc stayed: no damage');
    const gob0 = r.at('gob').hp;
    r.die(8, 4, 5);
    const away = r.do({ type: 'Move', actorId: 'gob', path: [{ x: 2, y: 4 }], mode: 'shift' } as Command);
    assert.equal(fired(away, 'Free the Storm Within'), 1);
    assert.equal(gob0 - r.at('gob').hp, 9, '2d8 (4 + 5)');
  });
});

// ── 6. Dancing Cobra (4 hits): "If the target has made an opportunity attack against you during this turn" ─────────────

const COBRA: Card = { name: 'Dancing Cobra', attack: 'Dexterity vs. Reflex', range: 'Melee touch', keywords: ['Full Discipline', 'Implement', 'Psionic'], className: 'Monk',
  hit: '1d10 + Dexterity modifier damage. If the target has made an opportunity attack against you during this turn, the target takes extra damage equal to your Wisdom modifier. Level 21: 2d10 + Dexterity modifier damage.' };

describe('0.8.330 — an opportunity attack the target made against you this turn (Dancing Cobra)', () => {
  it('Dancing Cobra compiles the extra damage under the new predicate, and nothing is noted', () => {
    const { def, notes } = compile(COBRA);
    assert.deepEqual(notes, []);
    const when = def.hit.find(e => e.kind === 'when') as Extract<Effect, { kind: 'when' }>;
    assert.deepEqual(when.predicate, { kind: 'target.oaAgainstMeThisTurn' });
    assert.deepEqual(when.then, [{ kind: 'damage', damage: { ability: 'wis', type: [], auto: true, extra: true }, who: 'target' }]);
  });

  it('Dancing Cobra (engine): Wisdom extra damage after the orc\'s opportunity attack this turn; none without one, none for last turn\'s', () => {
    const cobra = { ...compile(COBRA).def, id: 'pw-cobra' };
    const r = runner(encounter({ combatants: [
      pc('monk', { level: 1, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 200, className: 'monk', abilities: ABILITIES, defenses: { ac: 30, fort: 16, ref: 16, will: 16 }, powers: [cobra] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, ...tough, powers: [mba(5, '1d6', { id: 'orc-slam', basic: 'melee' })] }),
    ] }));
    r.start();
    r.d20(10);                                            // the orc's opportunity attack (a miss against AC 30)
    const step = r.do({ type: 'Move', actorId: 'monk', path: [{ x: 2, y: 3 }], mode: 'walk' } as Command);
    assert.equal(evs(step, 'OATaken').length, 1, 'leaving the orc\'s side provokes');
    const orc0 = r.at('orc').hp;
    r.d20(15).die(10, 5);
    r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-cobra', targetIds: ['orc'] } as Command);
    assert.equal(orc0 - r.at('orc').hp, 5 + 4 + 3, '1d10 (5) + Dexterity 4 + Wisdom 3');
    r.untilTurn('orc');
    r.untilTurn('monk');                                  // a new turn: last turn's opportunity attack no longer counts
    const orc1 = r.at('orc').hp;
    r.d20(15).die(10, 5);
    r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-cobra', targetIds: ['orc'] } as Command);
    assert.equal(orc1 - r.at('orc').hp, 5 + 4);
  });
});

// ── 7. Word of Diminishment (4 hits): "vulnerable 2 to all damage, but vulnerable 5 against opportunity attacks" ─────────

// The Rune of Destruction line, as the sheet folds the rune's field onto the Effect line.
const DIMINISHMENT: Card = { name: 'Word of Diminishment', attack: 'Strength vs. AC', keywords: ['Divine', 'Runic', 'Weapon'], className: 'Runepriest',
  hit: '1[W] + Strength modifier damage.',
  effect: 'Until the end of your next turn, the target has vulnerable 2 to all damage, but vulnerable 5 against opportunity attacks. Level 11: Vulnerable 4, but 7 against opportunity attacks. Level 21: Vulnerable 6, but 10 against opportunity attacks.' };
const vulns = (list: Effect[]): unknown[] => list.filter(e => e.kind === 'vulnerable').map(e => { const { kind: _k, ...rest } = e as Extract<Effect, { kind: 'vulnerable' }>; return rest; });

describe('0.8.330 — a vulnerability against opportunity attacks (Word of Diminishment)', () => {
  it('compiles to the all-damage vulnerability and an opportunity-attack one beside it, and nothing is noted', () => {
    const { def, notes } = compile(DIMINISHMENT);
    assert.deepEqual(notes, []);
    assert.deepEqual(vulns(def.effect), [
      { value: 2, type: 'all', duration: 'eont', who: 'target' },
      { value: 5, type: 'all', scope: { opportunity: true }, duration: 'eont', who: 'target' },
    ]);
  });

  it('the level lines swap both numbers (from 11th level the rune had compiled to nothing: the tier replaced the whole line)', () => {
    assert.deepEqual(vulns(compile(DIMINISHMENT, 11).def.effect).map(v => (v as { value: number }).value), [4, 7]);
    assert.deepEqual(vulns(compile(DIMINISHMENT, 21).def.effect).map(v => (v as { value: number }).value), [6, 10]);
  });

  it('(engine): the fighter\'s opportunity attack on the target deals 5 more; its ordinary attack deals 2 more — the two never add', () => {
    const word = { ...compile(DIMINISHMENT).def, id: 'pw-word' };
    const r = runner(encounter({ combatants: [
      pc('rp', { level: 1, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 80, className: 'runepriest', abilities: ABILITIES, powers: [word, mba(6, '1d8', { id: 'rp-mba' })] }), // 0.8.331: a hero's opportunity attack is its basic attack card
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, ...tough, powers: [mba(5, '1d6', { id: 'orc-slam', basic: 'melee' })] }),
      pc('ftr', { level: 1, pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 5, maxHp: 80, powers: [mba(10, '1d8+4', { id: 'ftr-mba' })] }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'rp', powerId: 'pw-word', targetIds: ['orc'] } as Command);
    r.endTurn();                                          // the orc walks off: both heroes' opportunity attacks
    r.d20(15, 15);
    const walk = r.do({ type: 'Move', actorId: 'orc', path: [{ x: 3, y: 3 }, { x: 3, y: 4 }, { x: 3, y: 5 }], mode: 'walk' } as Command);
    const oas = evs(walk, 'DamageApplied').filter(d => d.targetId === 'orc');
    assert.equal(evs(walk, 'OATaken').length, 2);
    assert.deepEqual(oas.map(d => d.intake.vulnerable), [5, 5], 'vulnerable 5 against each opportunity attack, not 2 + 5');
    r.endTurn();                                          // the fighter
    r.at('orc').pos = { x: 5, y: 2, elev: 0 };
    r.d20(15);
    const plain = r.do({ type: 'Attack', actorId: 'ftr', powerId: 'ftr-mba', targetIds: ['orc'] } as Command);
    assert.deepEqual(evs(plain, 'DamageApplied').filter(d => d.targetId === 'orc').map(d => d.intake.vulnerable), [2], 'vulnerable 2 to an ordinary attack');
  });
});
