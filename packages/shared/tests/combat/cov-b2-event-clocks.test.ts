/**
 * Coverage batch 2 (condition.durationSpecial) — "ends when <event>" clocks.
 *
 * S6 read a handful of event clocks as words of its own ("until you attack", "until it moves", "until you use this
 * power again"). The corpus prints many more, and every one of them is an event the TRIGGER grammar already reads for
 * Trigger lines: "until you use a rage power" (Serenity of Stone), "until it takes damage from an attack" (Frozen
 * Shackles), "until you or one of your allies attacks it" (Serpentine Blade), "until you drop to 0 hit points or fewer"
 * (Soul of the Void). A clock of that shape is now `Duration.untilTrigger`: the event is the trigger grammar's reading
 * (`parseTriggerText`), judged by the engine's own `matches` / `filterOk` with the clock's anchor as the owner — the
 * user, the creature the effect sits on, or the use's target. It ends on the event's reaction pass (after the swing or
 * the damage), never on an event of the use that applied it, and a clock LIST ("until the end of the encounter, until
 * you move, or until you attack" — Shadow Cloak) keeps every event it prints. Card text: the production API, 2026-09-24.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/cov-b2-event-clocks.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import type { Command, Effect, PowerDef } from '../../src/combat/index.js';
import { encounter, evs, mba, monster, pc, power, runner } from './harness.js';
import { applyDamage } from '../../src/combat/engine/effects.js';
import { Ctx } from '../../src/combat/engine/ctx.js';

interface Card { name: string; level: number; usage?: string; action?: string; attack?: string | null; target?: string; range?: string; hit?: string; miss?: string; effect?: string; keywords?: string[] }
function compile(c: Card): { def: PowerDef; notes: string[] } {
  const r = compilePcPower({
    id: `probe-${c.name.toLowerCase().replace(/[^a-z]+/g, '-')}`, name: c.name, level: c.level, usage: c.usage ?? 'Daily', usageRaw: c.usage ?? 'Daily',
    actionType: c.action ?? 'Standard action', attackType: c.range ?? 'Ranged 10', rangeLine: c.range ?? 'Ranged 10', keywords: c.keywords ?? ['Arcane', 'Implement'],
    className: null, target: c.target ?? 'One creature', attackLine: c.attack === undefined ? 'Intelligence vs. Reflex' : c.attack, hitLine: c.hit ?? null, missLine: c.miss ?? null,
    effectLine: c.effect ?? null, triggerLine: null, computedAttackBonus: 8, computedDamageExpression: null, targetDefense: 'Reflex',
  } as never, { level: c.level, abilities: { str: 18, con: 16, dex: 14, int: 18, wis: 16, cha: 18 }, weaponDieExpr: '1d8' } as never);
  return { def: r.def, notes: r.notAutomated };
}
const durationOf = (e: Effect | undefined): unknown => (e as { duration?: unknown } | undefined)?.duration;

const SERENITY: Card = { name: 'Serenity of Stone', level: 12, usage: 'Daily', action: 'Minor Action', attack: null, range: 'Personal', target: '', keywords: ['Primal'],
  effect: 'You gain resist 10 to all damage until you use a rage power or until the end of the encounter.' };
const SHACKLES: Card = { name: 'Frozen Shackles', level: 17, usage: 'Encounter', attack: 'Strength or Charisma vs. Fortitude', keywords: ['Cold', 'Divine', 'Implement'],
  hit: '2d8 + Strength or Charisma modifier cold damage, and the target is immobilized until it takes damage from an attack. If the target is marked by you, it also grants combat advantage until the end of your next turn.' };
const SERPENTINE: Card = { name: 'Serpentine Blade', level: 12, usage: 'Encounter', action: 'Free Action', attack: null, range: 'Melee weapon', target: 'The enemy you missed', keywords: ['Martial'],
  effect: 'The target grants combat advantage until the end of your next turn or until you or one of your allies attacks it.' };
const VOID: Card = { name: 'Soul of the Void', level: 16, usage: 'Daily', action: 'Minor Action', attack: null, range: 'Personal', target: '', keywords: ['Arcane', 'Healing', 'Shadow'],
  effect: 'Until the end of the encounter or until you drop to 0 hit points or fewer, you gain a +5 power bonus to necrotic damage rolls, and you cannot regain hit points. In addition, the next time during this encounter that you start your turn at 0 hit points or fewer, you can spend a healing surge.' };
const CLOAK: Card = { name: 'Shadow Cloak', level: 6, usage: 'Encounter', action: 'Minor Action', attack: null, range: 'Personal', target: '', keywords: ['Arcane', 'Shadow'],
  effect: 'You become invisible until the end of the encounter, until you move, or until you attack.' };

describe('coverage batch 2 — an "until <event>" clock is the trigger grammar\'s event', () => {
  it('Serenity of Stone: "until you use a rage power" — the user\'s own power use, by keyword, capped by the encounter', () => {
    const { def, notes } = compile(SERENITY);
    assert.deepEqual(notes, []);
    assert.deepEqual(def.effect, [{ kind: 'resist', value: 10, type: 'all', who: 'self',
      duration: { kind: 'untilTrigger', trigger: { when: 'usedPower', who: 'self', filter: { keyword: ['rage'] } }, anchor: 'owner', also: 'encounter' } }]);
  });

  it('Frozen Shackles: "until it takes damage from an attack" — the event of the creature the effect sits on, from an attack only', () => {
    const { def, notes } = compile(SHACKLES);
    // 0.8.330: "If the target is marked by you, …" reads the user's own mark (`target.markedByMe`) — the rider compiles now.
    assert.deepEqual(notes, []);
    assert.ok(def.hit.some(e => e.kind === 'when' && e.predicate.kind === 'target.markedByMe' && e.then.some(x => x.kind === 'grantCA')), JSON.stringify(def.hit));
    const imm = def.hit.find(e => e.kind === 'condition' && e.condition === 'immobilized');
    assert.deepEqual(durationOf(imm), { kind: 'untilTrigger', trigger: { when: 'takesDamage', who: 'self', filter: { fromAttack: true } }, anchor: 'subject' });
  });

  it('Serpentine Blade: "until you or one of your allies attacks it" — the target attacked by the user\'s side, or the end of the user\'s next turn', () => {
    const { def, notes } = compile(SERPENTINE);
    assert.deepEqual(notes, []);
    assert.deepEqual(durationOf(def.effect[0]), { kind: 'untilTrigger', trigger: { when: 'attacked', who: 'any', filter: { counterpartSide: 'owner' } }, anchor: 'subject', also: 'eont' });
  });

  it('Soul of the Void: "until you drop to 0 hit points or fewer" rides both riders of the sentence', () => {
    const { def, notes } = compile(VOID);
    assert.deepEqual(notes, ['In addition the next time that you start your turn at 0 hit points or fewer'], 'the next-time surge is another shape');
    const clock = { kind: 'untilTrigger', trigger: { when: 'drops', who: 'self' }, anchor: 'owner', also: 'encounter' };
    assert.deepEqual(def.effect.slice(0, 2).map(durationOf), [clock, clock]);
  });

  it('Shadow Cloak: a clock LIST keeps every event it prints (it had kept "until you attack" alone)', () => {
    const { def, notes } = compile(CLOAK);
    assert.deepEqual(notes, []);
    assert.deepEqual(durationOf(def.effect[0]), { kind: 'untilEvent', event: 'moves', who: 'owner', also: { kind: 'untilEvent', event: 'attacks', who: 'owner', also: 'encounter' } });
  });

  it('"the target" in a clock is the use\'s target even on an effect the user takes (anchor \'target\')', () => {
    const { def } = compile({ name: 'Probe Vow', level: 5, usage: 'Encounter', action: 'Minor Action', attack: null, range: 'Ranged 10', target: 'One enemy', keywords: ['Divine'],
      effect: 'You gain a +2 power bonus to attack rolls until the target drops to 0 hit points.' });
    assert.deepEqual(durationOf(def.effect[0]), { kind: 'untilTrigger', trigger: { when: 'drops', who: 'self' }, anchor: 'target' });
  });

  it('the trigger grammar keeps "from an attack" on a Trigger line too ("You take damage from an attack" — 32 cards)', () => {
    assert.deepEqual(parseTriggerText('You take damage from an attack'), { when: 'takesDamage', who: 'self', filter: { fromAttack: true } });
    assert.deepEqual(parseTriggerText('An ally within 5 squares of you takes damage from an attack'), { when: 'takesDamage', who: 'ally', filter: { range: 5, fromAttack: true } });
    assert.deepEqual(parseTriggerText('You take fire damage'), { when: 'takesDamage', who: 'self', filter: { damageType: ['fire'] } });
  });
});

describe('coverage batch 2 — what the event clock cannot vouch for stays reported', () => {
  it('a list with a part the grammar cannot read is not a clock (Deicidal Eye\'s "or until you use the power on a new target")', () => {
    const { def, notes } = compile({ name: 'Deicidal Eye', level: 26, usage: 'Daily', action: 'Minor Action', attack: null, range: 'Ranged sight', target: 'One creature', keywords: ['Divine'],
      effect: 'Your attacks ignore any resistance or immunity possessed by the target, and the target gains vulnerable 5 to your attacks. This effect lasts until you are reduced to 0 hit points or until you use the power on a new target.' });
    assert.ok(notes.some(n => /until you are reduced to 0 hit points or until you use the power on a new target/.test(n)), notes.join(' | '));
    assert.ok(!def.effect.some(e => e.kind === 'vulnerable'), 'no vulnerability that would outlast the card');
  });

  it('a power named without the word "power" is a choice the name filter cannot see (Channel the Signature\'s Signature Spell)', () => {
    const { def, notes } = compile({ name: 'Channel the Signature', level: 26, usage: 'Daily', action: 'Minor Action', attack: null, range: 'Personal', target: '', keywords: ['Arcane'],
      effect: 'You gain resist 15 to all damage until the end of the encounter or until you use your Signature Spell.' });
    assert.ok(notes.some(n => /until you use your Signature Spell/.test(n)), notes.join(' | '));
    assert.ok(!def.effect.some(e => typeof durationOf(e) === 'object'), 'no event clock');
  });

  it('a head the trigger grammar reads as another event is not this clock ("until he or she hits or misses" is S6\'s own word)', () => {
    const { def } = compile({ name: 'Probe Veil', level: 12, usage: 'Encounter', action: 'Minor Action', attack: null, range: 'Ranged 10', target: 'One ally', keywords: ['Arcane'],
      effect: 'The target becomes invisible until the end of your next turn or until he or she hits or misses with an attack.' });
    const d = durationOf(def.effect[0]) as { kind: string };
    assert.notEqual(d.kind, 'untilTrigger', 'the trigger grammar reads "you hit or miss" as a miss; S6 reads it as the attack');
  });
});

// ── the engine ──────────────────────────────────────────────────────────────

const orcStats = { maxHp: 200, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } };
const has = (r: ReturnType<typeof runner>, id: string, kind: string): boolean => r.at(id).conditions.some(c => c.kind === kind);

describe('coverage batch 2 — the engine ends the clock on its event', () => {
  it('Serenity of Stone: the resist holds through a basic attack and ends when the barbarian uses a rage power', () => {
    const serenity = { ...compile(SERENITY).def, id: 'pw-serenity' };
    const rage = power({ id: 'pw-rage', name: 'Swift Panther Rage', action: 'minor', keywords: ['primal', 'rage'], effect: [] });
    const r = runner(encounter({ combatants: [
      pc('barb', { level: 12, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [serenity, rage, mba(15)] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'barb', powerId: 'pw-serenity' } as Command);
    assert.ok(has(r, 'barb', 'resist'), 'resist 10 all');
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'barb', powerId: r.at('barb').powers.find(p => p.def.basic === 'melee')!.def.id, targetIds: ['orc'] } as Command);
    assert.ok(has(r, 'barb', 'resist'), 'a basic attack is not a rage power');
    r.do({ type: 'UsePower', actorId: 'barb', powerId: 'pw-rage' } as Command);
    assert.ok(!has(r, 'barb', 'resist'), 'the rage power ended it');
  });

  it('Frozen Shackles: the hit\'s own damage does not end the immobilization; damage that is not an attack\'s does not; the next attack\'s does', () => {
    const shackles = { ...compile(SHACKLES).def, id: 'pw-shackles' };
    const r = runner(encounter({ combatants: [
      pc('pal', { level: 17, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [shackles, mba(20)] }),
      pc('ally', { level: 17, pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 10, powers: [mba(20)] }),
      monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.d20(15);
    const hit = r.do({ type: 'Attack', actorId: 'pal', powerId: 'pw-shackles', targetIds: ['orc'] } as Command);
    assert.ok(evs(hit, 'DamageApplied').some(d => d.targetId === 'orc'), 'the hit dealt its damage');
    assert.ok(has(r, 'orc', 'immobilized'), 'still immobilized after the hit that applied it');
    const ctx = new Ctx(r.state, (() => 1) as never, 0);
    applyDamage(ctx, ctx.c('orc'), { amount: 5, types: ['fire'], sourceId: 'pal', label: 'a zone', auto: true });
    assert.ok(has(r, 'orc', 'immobilized'), 'damage that is not an attack\'s leaves it');
    r.endTurn();                                          // the ally's turn
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'ally', powerId: r.at('ally').powers[0].def.id, targetIds: ['orc'] } as Command);
    assert.ok(!has(r, 'orc', 'immobilized'), 'the ally\'s attack damaged it: the immobilization ended');
  });

  it('Serpentine Blade: an attack by the target\'s own ally does not end it; the user\'s ally attacks WITH the advantage, and then it ends', () => {
    const serp = compile(SERPENTINE).def;
    const blade = power({ id: 'pw-serp', name: 'Serpentine Blade', action: 'minor', area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' }, effect: serp.effect });
    const r = runner(encounter({ combatants: [
      pc('ftr', { level: 12, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [blade, mba(15)] }),
      monster('gob', { pos: { x: 6, y: 3, elev: 0 }, initiativeBonus: 10, ...orcStats }),
      pc('ally', { level: 12, pos: { x: 6, y: 1, elev: 0 }, initiativeBonus: 5, powers: [mba(10)] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'ftr', powerId: 'pw-serp', targetIds: ['orc'] } as Command);
    assert.ok(has(r, 'orc', 'grantingAdvantage'), 'the orc grants combat advantage');
    r.endTurn();                                          // the goblin's turn: it swings at the orc beside it
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'gob', powerId: r.at('gob').powers[0].def.id, targetIds: ['orc'] } as Command);
    assert.ok(has(r, 'orc', 'grantingAdvantage'), 'the orc\'s own ally attacking it is not "you or one of your allies"');
    r.endTurn();                                          // the fighter's ally
    r.d20(10);
    const swing = r.do({ type: 'Attack', actorId: 'ally', powerId: r.at('ally').powers[0].def.id, targetIds: ['orc'] } as Command);
    const roll = evs(swing, 'AttackResolved').find(a => a.targetId === 'orc');
    assert.equal(roll?.ca, true, 'the attack that ends it still has the advantage (the clock ends on the reaction pass)');
    assert.ok(!has(r, 'orc', 'grantingAdvantage'), 'the ally\'s attack ended it');
  });

  it('Soul of the Void: dropping to 0 ends both riders — the heal after it lands, the necrotic bonus is gone', () => {
    const soul = { ...compile(VOID).def, id: 'pw-void' };
    const r = runner(encounter({ combatants: [
      pc('wiz', { level: 16, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [soul] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'wiz', powerId: 'pw-void' } as Command);
    const riders = () => r.at('wiz').conditions.filter(c => c.duration.kind === 'untilTrigger');
    assert.equal(riders().length, 2, 'the bonus and the no-healing');
    const ctx = new Ctx(r.state, (() => 1) as never, 0);
    applyDamage(ctx, ctx.c('wiz'), { amount: 5, types: [], sourceId: 'orc', label: 'claw', auto: true });
    assert.equal(riders().length, 2, 'hurt but standing: both hold');
    applyDamage(ctx, ctx.c('wiz'), { amount: r.at('wiz').hp, types: [], sourceId: 'orc', label: 'claw', auto: true });
    assert.ok(r.at('wiz').status.dying, 'the wizard dropped');
    assert.equal(riders().length, 0, 'the drop ended both');
  });

  it('a monster killed is a drop to the clock; a clock anchored on the use\'s target ends with it (the user\'s bonus)', () => {
    const vow = { ...compile({ name: 'Probe Vow', level: 5, usage: 'Encounter', action: 'Minor Action', attack: null, range: 'Ranged 10', target: 'One enemy', keywords: ['Divine'],
      effect: 'You gain a +2 power bonus to attack rolls until the target drops to 0 hit points.' }).def, id: 'pw-vow' };
    const r = runner(encounter({ combatants: [
      pc('clr', { level: 5, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [vow] }),
      monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
      monster('gob', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'clr', powerId: 'pw-vow', targetIds: ['orc'] } as Command);
    const bonus = () => r.at('clr').conditions.filter(c => c.duration.kind === 'untilTrigger');
    assert.equal(bonus().length, 1, 'the user holds the bonus');
    const ctx = new Ctx(r.state, (() => 1) as never, 0);
    applyDamage(ctx, ctx.c('gob'), { amount: 500, types: [], sourceId: 'clr', label: 'smite', auto: true });
    assert.equal(bonus().length, 1, 'another creature\'s death is not the target\'s');
    applyDamage(ctx, ctx.c('orc'), { amount: 500, types: [], sourceId: 'clr', label: 'smite', auto: true });
    assert.ok(r.at('orc').status.dead);
    assert.equal(bonus().length, 0, 'the target\'s death ended it');
  });

  it('Shadow Cloak: a move ends the invisibility; so, on another run, does an attack', () => {
    const build = () => {
      const cloak = { ...compile(CLOAK).def, id: 'pw-cloak' };
      const r = runner(encounter({ combatants: [
        pc('lock', { level: 6, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [cloak, mba(10)] }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
      ] }));
      r.start();
      r.do({ type: 'UsePower', actorId: 'lock', powerId: 'pw-cloak' } as Command);
      assert.ok(has(r, 'lock', 'invisible'));
      return r;
    };
    const walk = build();
    walk.do({ type: 'Move', actorId: 'lock', path: [{ x: 2, y: 3 }] } as Command);
    assert.ok(!has(walk, 'lock', 'invisible'), 'the move ended it');
    const swing = build();
    swing.d20(15);
    swing.do({ type: 'Attack', actorId: 'lock', powerId: swing.at('lock').powers.find(p => p.def.basic === 'melee')!.def.id, targetIds: ['orc'] } as Command);
    assert.ok(!has(swing, 'lock', 'invisible'), 'the attack ended it');
  });
});

// ── sub-step 3: the spellings ───────────────────────────────────────────────

describe('coverage batch 2 (sub-step 3) — clock and condition spellings', () => {
  it('Guillaume\'s Veil: "gains invisibility … until he or she hits or misses with an attack" is the invisible condition on S6\'s attack clock', () => {
    const { def, notes } = compile({ name: "Guillaume's Veil", level: 12, usage: 'Daily', action: 'Minor Action', attack: null, range: 'Close burst 2', target: 'You or one ally in the burst', keywords: ['Arcane', 'Illusion', 'Zone'],
      effect: 'The target gains invisibility until the end of your next turn or until he or she hits or misses with an attack. The burst creates a zone of invisibility that lasts until the end of your next turn. Whenever you or an ally ends his or her turn within the zone, that individual becomes invisible until the end of his or her next turn or until he or she hits or misses with an attack.' });
    assert.deepEqual(notes, []);
    const inv = def.effect.find(e => e.kind === 'condition' && e.condition === 'invisible');
    assert.deepEqual(durationOf(inv), { kind: 'untilEvent', event: 'attacks', who: 'subject', also: 'eont' });
  });

  it('Gaseous Form: "until you use a minor action to end it" is the owner\'s EndEffect, capped by the printed turn', () => {
    const { def } = compile({ name: 'Gaseous Form', level: 10, usage: 'Daily', action: 'Minor Action', attack: null, range: 'Personal', target: '', keywords: ['Arcane', 'Polymorph'],
      effect: 'You assume a gaseous form. While in this form, you are insubstantial and phasing, gain a fly speed of 8, and gain a +10 power bonus to Stealth checks. You cannot attack in this form. The form lasts until the end of your next turn or until you use a minor action to end it.' });
    const ins = def.effect.find(e => e.kind === 'condition' && e.condition === 'insubstantial');
    assert.deepEqual(durationOf(ins), { kind: 'untilEvent', event: 'ends', who: 'owner', action: 'minor', also: 'eont' });
  });

  it('"for the remainder of the encounter" is the encounter; "until it is no longer grabbed by you" is the grab\'s clock', () => {
    const a = compile({ name: 'Probe Remainder', level: 5, usage: 'Encounter', action: 'Minor Action', attack: null, range: 'Personal', target: '', keywords: ['Divine'],
      effect: 'You gain a +2 power bonus to AC for the remainder of the encounter.' });
    assert.equal(durationOf(a.def.effect[0]), 'encounter');
    const g = compile({ name: 'Probe Hold', level: 5, usage: 'Encounter', attack: 'Strength vs. Reflex', range: 'Melee 1', keywords: ['Martial'],
      hit: 'You grab the target, and it is weakened until it is no longer grabbed by you.' });
    assert.deepEqual(durationOf(g.def.hit.find(e => e.kind === 'condition')), { kind: 'while', state: 'grabbedBy', who: 'subject' });
  });
});

// ── sub-step 2: position clocks ─────────────────────────────────────────────

const BINDING: Card = { name: 'Word of Binding', level: 1, usage: 'At-Will', attack: 'Strength vs. AC', range: 'Melee weapon', keywords: ['Divine', 'Runic', 'Weapon'],
  hit: "Strength modifier damage, and the target is immobilized until the end of your next turn or until you aren't adjacent to it." };
const SHADE: Card = { name: 'Shade Strike', level: 3, usage: 'At-Will', attack: 'Constitution vs. AC', range: 'Melee weapon', keywords: ['Augmentable', 'Psionic', 'Weapon'],
  hit: '1[W] + Constitution modifier damage. Until you end your turn in a square not adjacent to the target, you have concealment against the target.' };
const INTERDICTION: Card = { name: "Marshal's Interdiction", level: 1, usage: 'Encounter', action: 'No Action', attack: null, range: 'Special', target: 'The enemy you hit', keywords: ['Fear'],
  effect: "The target is immobilized until the end of your next turn. You also mark the target until you end your turn without hitting or missing it with an attack. In addition, you designate the enemy as your marshal's quarry until the end of the encounter." };
const RUNE: Card = { name: 'Rune of Unyielding Steel', level: 6, usage: 'Encounter', attack: null, range: 'Melee 1', target: 'One ally', keywords: ['Divine'],
  effect: 'The target gains a +2 power bonus to all defenses until the end of your next turn or until he or she is no longer adjacent to you.' };

describe('coverage batch 2 (sub-step 2) — position clocks read', () => {
  it('"until you aren\'t adjacent to it" / "until he or she is no longer adjacent to you" is the adjacency state, capped by the printed turn', () => {
    const b = compile(BINDING);
    assert.deepEqual(b.notes, []);
    assert.deepEqual(durationOf(b.def.hit.find(e => e.kind === 'condition')), { kind: 'while', state: 'adjacentTo', who: 'subject', also: 'eont' });
    const r = compile(RUNE);
    assert.deepEqual(r.notes, []);
    assert.deepEqual(durationOf(r.def.effect[0]), { kind: 'while', state: 'adjacentTo', who: 'subject', also: 'eont' });
  });

  it('"until you end your turn in a square not adjacent to the target" is the user\'s turn end, unless beside the use\'s target then', () => {
    const { def, notes } = compile(SHADE);
    assert.deepEqual(notes, []);
    assert.deepEqual(durationOf(def.hit.find(e => e.kind === 'condition')), { kind: 'untilTrigger', trigger: { when: 'endOfTurn', who: 'self' }, anchor: 'owner', unless: { state: 'adjacent', of: 'target' } });
    const aug = compile({ ...SHADE, name: 'Shade Strike (Augment 2)', hit: '1[W] + Constitution modifier damage. Until you end your turn in a square not adjacent to the target, you and allies adjacent to you have concealment against the target.' });
    assert.equal((aug.def.hit.find(e => e.kind === 'condition') as { who?: string }).who, 'eachAllyOrSelfWithin1', '"you and allies adjacent to you" keeps the user');
  });

  it('"until you end your turn without hitting or missing it with an attack" checks this turn\'s attacks at the turn end', () => {
    const { def } = compile(INTERDICTION);
    const mark = def.effect.find(e => e.kind === 'mark');
    assert.deepEqual(durationOf(mark), { kind: 'untilTrigger', trigger: { when: 'endOfTurn', who: 'self' }, anchor: 'owner', unless: { state: 'attacked', of: 'subject' } });
  });
});

describe('coverage batch 2 (sub-step 2) — the engine holds a position clock', () => {
  it('Word of Binding: the immobilization holds while the warden stays beside the target and ends the moment it steps away', () => {
    const binding = { ...compile(BINDING).def, id: 'pw-binding' };
    const r = runner(encounter({ combatants: [
      pc('warden', { level: 1, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [binding] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'warden', powerId: 'pw-binding', targetIds: ['orc'] } as Command);
    assert.ok(has(r, 'orc', 'immobilized'));
    r.do({ type: 'Move', actorId: 'warden', path: [{ x: 2, y: 3 }] } as Command);
    assert.ok(has(r, 'orc', 'immobilized'), 'still beside it (diagonal)');
    r.do({ type: 'Move', actorId: 'warden', path: [{ x: 1, y: 4 }] } as Command);
    assert.ok(!has(r, 'orc', 'immobilized'), 'stepped away: it ended');
  });

  it('Rune of Unyielding Steel: the ally\'s +2 ends when the ally walks off', () => {
    const rune = { ...compile(RUNE).def, id: 'pw-rune' };
    const r = runner(encounter({ combatants: [
      pc('cleric', { level: 6, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [rune] }),
      pc('ally', { level: 6, pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'cleric', powerId: 'pw-rune', targetIds: ['ally'] } as Command);
    assert.ok(has(r, 'ally', 'defenseBonus'));
    r.endTurn();
    r.do({ type: 'Move', actorId: 'ally', path: [{ x: 4, y: 2 }, { x: 5, y: 2 }] } as Command);
    assert.ok(!has(r, 'ally', 'defenseBonus'), 'no longer adjacent: it ended');
  });

  it('Shade Strike: kept at a turn end beside the target, lost at one away from it — a delayed turn\'s end included', () => {
    const shade = { ...compile(SHADE).def, id: 'pw-shade' };
    const r = runner(encounter({ combatants: [
      pc('psion', { level: 3, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [shade] }),
      pc('ally', { level: 3, pos: { x: 2, y: 6, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'psion', powerId: 'pw-shade', targetIds: ['orc'] } as Command);
    assert.ok(has(r, 'psion', 'concealed'));
    r.endTurn();                                          // ends its turn beside the orc
    assert.ok(has(r, 'psion', 'concealed'), 'beside the target at its turn end: kept');
    r.untilTurn('psion');
    r.do({ type: 'Delay', actorId: 'psion' } as Command);
    assert.ok(has(r, 'psion', 'concealed'), 'a delay is not the end of its turn');
    r.endTurn();                                          // the ally's turn goes by
    r.do({ type: 'ResumeDelayed', actorId: 'psion' } as Command);
    r.do({ type: 'Move', actorId: 'psion', path: [{ x: 2, y: 3 }, { x: 2, y: 4 }] } as Command);
    assert.ok(has(r, 'psion', 'concealed'), 'away, but the turn has not ended');
    r.endTurn();
    assert.ok(!has(r, 'psion', 'concealed'), 'the delayed turn ended away from the target: it ended');
  });

  it('Marshal\'s Interdiction: a turn that attacked the target keeps the mark; one that did not ends it', () => {
    const interdiction = compile(INTERDICTION).def;
    const tactic = power({ id: 'pw-mi', name: "Marshal's Interdiction", action: 'free', area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' }, effect: interdiction.effect.filter(e => e.kind === 'mark') });
    const r = runner(encounter({ combatants: [
      pc('ftr', { level: 1, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [tactic, mba(10)] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'ftr', powerId: r.at('ftr').powers.find(p => p.def.basic === 'melee')!.def.id, targetIds: ['orc'] } as Command);
    r.do({ type: 'UsePower', actorId: 'ftr', powerId: 'pw-mi', targetIds: ['orc'] } as Command);
    assert.equal(r.at('orc').marks.markedBy, 'ftr');
    r.endTurn();
    assert.equal(r.at('orc').marks.markedBy, 'ftr', 'attacked it this turn: kept');
    r.untilTurn('ftr');
    r.endTurn();                                          // a turn with no attack on it
    assert.notEqual(r.at('orc').marks.markedBy, 'ftr', 'a turn without attacking it: the mark ended');
  });
});
