/**
 * 0.8.330 — the psionic lines real play still handed to the table (telemetry since 0.8.321, Battlemind and Ardent heroes)
 * and two resistance misreads. Card text as the compendium prints it.
 *
 * 1. Battlemind aspects (Aspect of Living Stone, Elevated Harmony, Disembodiment and their family): "While in this
 *    aspect, you can use the following augmentation with your battlemind at-will attack powers that are augmentable."
 *    The compendium prints that augmentation as the DAILY's own "Effect (Augment 1)" key, and the compiler read it as a
 *    tier of the daily. It is a grant: while the aspect lasts, each augmentable battlemind at-will gains one more
 *    augmentation, taken INSTEAD of the at-will's own tiers (PHB3 "One at a Time") and ADDED to its printed lines ("This
 *    augmentation is in addition to the effects that an at-will power might have; this augmentation doesn't supersede
 *    them").
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import { encounter, evs, monster, monsterAttack, pc, runner } from './harness.js';
import { view } from '../../src/combat/view.js';
import type { Effect, GrantedAugment, PowerDef } from '../../src/combat/types.js';

const abilities = { str: 10, con: 16, dex: 10, int: 10, wis: 14, cha: 12 };
const ctx = { level: 5, abilities, weaponDieExpr: '1d8' };

type Card = { name: string; usage: string; keywords: string[]; className: string; range: string; target: string; attack: string; hit: string; miss?: string; effect?: string; tiers?: Record<number, Record<string, string>> };
function compile(card: Card, stamp: string | null = null, input: Partial<PcPowerInput> = {}) {
  return compilePcPower({
    id: card.name.toLowerCase().replace(/[^a-z]+/g, '-'), name: card.name, usage: card.usage, actionType: 'Standard action',
    attackType: card.range, rangeLine: card.range, keywords: card.keywords, className: card.className, level: 5,
    target: card.target, attackLine: card.attack, hitLine: card.hit, missLine: card.miss ?? null, effectLine: card.effect ?? null,
    specialLine: null, computedAttackBonus: 8, computedDamageExpression: stamp, targetDefense: 'AC',
    ...(card.tiers ? { augmentLines: Object.entries(card.tiers).map(([cost, fields]) => ({ cost: Number(cost), fields })) } : {}),
    ...input,
  }, ctx);
}
const GRANT = 'While in this aspect, you can use the following augmentation with your battlemind at-will attack powers that are augmentable. This augmentation is in addition to the effects that an at-will power might have; this augmentation doesn\'t supersede them.';
const aspect = (name: string, effect: string, tier: Record<string, string>, cost = 1, lead = `You assume the aspect of ${name.replace(/^Aspect of (the )?/, '').toLowerCase()} until the end of the encounter.`): Card => ({
  name, usage: 'Daily', keywords: ['Polymorph', 'Psionic', 'Weapon'], className: 'Battlemind', range: 'Close burst 1', target: 'Each enemy you can see in burst',
  attack: 'Constitution vs. AC', hit: '1[W] + Constitution modifier damage, and you knock the target prone.', miss: 'Half damage.',
  effect: effect || `${lead} ${GRANT}`, tiers: { [cost]: tier },
});
const LIVING_STONE = aspect('Aspect of Living Stone', '', { Effect: 'You gain resist 5 to all damage until the end of your next turn. In addition, choose a single creature hit by the at-will attack. That creature takes extra damage equal to your Wisdom modifier.' });
const BITTER_ICE = aspect('Aspect of Bitter Ice', 'You assume the aspect of bitter ice until the end of the encounter. While in this aspect, you gain resist 5 cold and you can use the following augmentation with your battlemind at-will attack powers that are augmentable. This augmentation is in addition to the effects that an at-will power might have; this augmentation doesn\'t supersede them.',
  { Effect: 'Until the start of your next turn, any enemy that starts its turn adjacent to you is slowed until the end of its turn.' });
const DISEMBODIMENT = aspect('Aspect of Disembodiment', '', { Effect: 'You shift half your speed before or after the attack. You can move through enemies\' spaces during this shift. In addition, choose a single creature hit by the at-will attack. That creature takes extra damage equal to your Wisdom modifier.' });
const IRON_GUARDIAN = aspect('Aspect of the Iron Guardian', '', { Effect: 'Until the start of your next turn, you gain a +2 power bonus to AC, and any enemy adjacent to you that falls prone or starts its turn prone takes damage equal to your Constitution modifier. In addition, choose a single creature hit by the at-will attack. That creature takes extra damage equal to your Wisdom modifier.' });
const RAGING_TEMPEST = aspect('Aspect of the Raging Tempest', 'You assume the aspect of the raging tempest until the end of the encounter. While in this aspect, you can use the following augmentation with your battlemind atwill attack powers that are augmentable. This augmentation is in addition to the effects that an at-will power might have; this augmentation doesn\'t supersede them.',
  { Effect: 'When you hit with the at-will attack, you slide one enemy marked by you 1 square. That enemy then takes thunder damage equal to your Wisdom modifier.', Keyword: 'Thunder' });
const STOLEN_IDENTITY = aspect('Aspect of Stolen Identity', '', { Effect: 'Choose a single creature hit by the at-will attack, and choose a melee basic attack of that creature. The creature then hits itself with that melee basic attack as a free action.' }, 2);
const IRON_FIST: Card = {
  name: 'Iron Fist', usage: 'At-Will', keywords: ['Augmentable', 'Psionic', 'Weapon'], className: 'Battlemind', range: 'Melee weapon', target: 'One creature',
  attack: 'Constitution vs. AC', hit: '1[W] + Constitution modifier damage.',
  effect: 'Until the end of your next turn, you gain resistance to all damage equal to your Wisdom modifier.',
  tiers: { 1: { Effect: 'Until the end of your next turn, you gain fire resistance equal to 5 + your Wisdom modifier.' }, 2: { Hit: '2[W] + Constitution modifier damage.' } },
};
const COBRA: Card = {
  name: 'Vicious Cobra Strike', usage: 'At-Will', keywords: ['Augmentable', 'Psionic', 'Psychic', 'Weapon'], className: 'Battlemind', range: 'Melee weapon', target: 'One or two creatures',
  attack: 'Constitution vs. AC', hit: 'Constitution modifier psychic damage, and you mark the target until the end of your next turn.',
};

const stanceOf = (d: PowerDef) => d.effect.find((e): e is Extract<Effect, { kind: 'stance' }> => e.kind === 'stance');
const grantOf = (d: PowerDef, cost = 1): GrantedAugment | undefined => stanceOf(d)?.grantAugments?.find(g => g.cost === cost);

test('an aspect daily is not augmentable: its "(Augment 1)" key is a grant riding the aspect (Aspect of Living Stone)', () => {
  const c = compile(LIVING_STONE);
  assert.equal(c.def.augments, undefined, 'the daily offers no tier of its own');
  const g = grantOf(c.def);
  assert.ok(g, 'the aspect carries the augmentation');
  assert.equal(g.from, 'Aspect of Living Stone');
  assert.equal(g.className, 'battlemind');
  assert.deepEqual(g.effect, [{ kind: 'resist', value: 5, type: 'all', duration: 'eont', who: 'self' }]);
  assert.deepEqual(g.hitOne, [{ kind: 'damage', damage: { ability: 'wis', type: [], auto: true, extra: true }, who: 'target' }]);
  assert.deepEqual(c.notAutomated, [], c.notAutomated.join(' | '));
  assert.match(c.def.text?.effect ?? '', /you can use the following augmentation/, 'the card still shows its printed Effect');
});

test('a rider printed beside the grant stays on the aspect\'s clock (Aspect of Bitter Ice: resist 5 cold while in the aspect)', () => {
  const c = compile(BITTER_ICE);
  assert.ok(c.def.effect.some(e => e.kind === 'resist' && e.type === 'cold' && e.value === 5 && e.duration === 'stance'), JSON.stringify(c.def.effect));
  assert.equal(grantOf(c.def)?.effect?.[0]?.kind, 'grantTrigger');
  assert.deepEqual(c.notAutomated, []);
});

test('what the grammar reads only in part is reported whole and applies nothing', () => {
  // Disembodiment: the shift is read; "You can move through enemies' spaces during this shift" is not.
  const dis = compile(DISEMBODIMENT);
  assert.deepEqual(grantOf(dis.def)?.effect, [{ kind: 'shift', squares: 'halfSpeed', who: 'self', timing: 'either' }]);
  assert.deepEqual(dis.notAutomated, ['augment 1: You can move through enemies\' spaces during this shift']);
  // Iron Guardian: "any enemy adjacent to you that falls prone … takes damage" is an event, not everyone adjacent now.
  const ig = compile(IRON_GUARDIAN);
  assert.equal(grantOf(ig.def)?.effect, undefined, JSON.stringify(grantOf(ig.def)?.effect));
  assert.ok(ig.notAutomated.some(n => /falls prone or starts its turn prone/.test(n)), ig.notAutomated.join(' | '));
  assert.equal(grantOf(ig.def)?.hitOne?.length, 1, 'the one-creature extra damage is still read');
  // Raging Tempest: the sentence after an unread one ("That enemy then takes thunder damage") is not dealt to the target.
  const rt = compile(RAGING_TEMPEST);
  assert.equal(grantOf(rt.def)?.effect, undefined, JSON.stringify(grantOf(rt.def)?.effect));
  assert.deepEqual(grantOf(rt.def)?.keywords, ['Thunder']);
  assert.equal(rt.notAutomated.length, 2, rt.notAutomated.join(' | '));
  // Stolen Identity: a pick the grammar cannot follow stays loud with the sentence that continues it.
  const si = compile(STOLEN_IDENTITY);
  assert.equal(grantOf(si.def, 2)?.hitOne, undefined);
  assert.equal(si.notAutomated.length, 2, si.notAutomated.join(' | '));
});

test('the event-subject guard reaches the same shape outside the aspects (Guardian Blades, Discipline the Unruly, Song of Conquest)', () => {
  const card = (effect: string): Card => ({ name: 'Probe', usage: 'Daily', keywords: ['Arcane', 'Force'], className: 'Swordmage', range: 'Personal', target: '', attack: '', hit: '', effect });
  for (const text of [
    'Until the end of the encounter or until you become unconscious, each enemy adjacent to you that makes an attack roll takes force damage equal to your Intelligence modifier.',
    'Until the end of your next turn, any enemy within 5 squares of you that hits or misses any ally takes 4d6 radiant damage and is blinded until the end of your next turn.',
    'Until the end of your next turn, any ally within 5 squares of you who hits an enemy gains temporary hit points equal to 3 + your Constitution modifier.',
  ]) {
    const c = compile(card(text), null, { attackLine: null, hitLine: null, target: null });
    assert.deepEqual(c.def.effect, [], `${text} → ${JSON.stringify(c.def.effect)}`);
    assert.equal(c.notAutomated.length > 0, true, text);
  }
});

// ── The engine: the grant offered, picked, paid for and added ────────────────────────────────────────────────────

function table(powerPoints = 4, extra: PowerDef[] = []) {
  const daily = compile(LIVING_STONE, '1d8+3').def;
  const fist = compile(IRON_FIST, '1d8+3').def;
  const r = runner(encounter({
    combatants: [
      pc('mind', { className: 'battlemind', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, abilities: { ...abilities, str: 10, dex: 10, int: 10 }, powerPoints, powers: [daily, fist, ...extra] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, controller: 'host' }),
      monster('gob', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200, controller: 'host' }),
    ],
  }));
  r.start();
  return { r, daily, fist };
}
function enterAspect(r: ReturnType<typeof table>['r'], daily: PowerDef) {
  r.d20(2, 2);
  r.do({ type: 'Attack', actorId: 'mind', powerId: daily.id, targetIds: ['orc', 'gob'] });
  assert.ok(r.at('mind').conditions.some(c => c.kind === 'stance' && c.data?.grantAugments?.length), 'the aspect is entered');
  r.endTurn();
  r.untilTurn('mind');
}

test('the daily cannot be spent at "augment 1" any more', () => {
  const { r, daily } = table();
  assert.equal(r.check({ type: 'Attack', actorId: 'mind', powerId: daily.id, targetIds: ['orc'], options: { augment: 1 } }).legal, false);
});

test('outside the aspect the grant is neither offered nor accepted', () => {
  const { r, fist } = table();
  const vp = view(r.state, 'party').combatants.find(c => c.id === 'mind')!.powers!.find(p => p.id === fist.id)!;
  assert.deepEqual(vp.augments, [{ cost: 1 }, { cost: 2 }]);
  const leg = r.check({ type: 'Attack', actorId: 'mind', powerId: fist.id, targetIds: ['orc'], options: { augment: 1, augmentFrom: 'Aspect of Living Stone' } });
  assert.equal(leg.legal, false);
  assert.match(leg.reasons.join(' '), /Aspect of Living Stone/);
});

test('in the aspect the at-will offers the grant beside its own tiers; taking it adds the aspect to the card AS PRINTED (Iron Fist)', () => {
  const { r, daily, fist } = table();
  enterAspect(r, daily);
  const vp = view(r.state, 'party').combatants.find(c => c.id === 'mind')!.powers!.find(p => p.id === fist.id)!;
  assert.deepEqual(vp.augments, [{ cost: 1 }, { cost: 2 }, { cost: 1, from: 'Aspect of Living Stone' }]);
  const dailyView = view(r.state, 'party').combatants.find(c => c.id === 'mind')!.powers!.find(p => p.id === daily.id)!;
  assert.equal(dailyView.augments, undefined, 'the daily itself offers nothing');
  r.d20(15).die(8, 5);
  const events = r.do({ type: 'Attack', actorId: 'mind', powerId: fist.id, targetIds: ['orc'], options: { augment: 1, augmentFrom: 'Aspect of Living Stone' } });
  const hit = evs(events, 'DamageApplied').find(e => e.targetId === 'orc');
  assert.equal(hit?.amount, 5 + 3 + 2, 'the card\'s 1d8+3 and the aspect\'s Wisdom modifier, one roll');
  const resists = r.at('mind').conditions.filter(c => c.kind === 'resist').map(c => `${c.data?.value} ${c.data?.damageType}`).sort();
  assert.deepEqual(resists, ['2 all', '5 all'], 'Iron Fist\'s own Effect (Wisdom, all) AND the aspect\'s resist 5 — never the at-will\'s own augment 1 (fire)');
  assert.equal(r.at('mind').usage.pools?.pp, 3, 'one power point, out of the at-will\'s pool');
});

test('with no power point the grant is refused like any tier', () => {
  const { r, daily, fist } = table(0);
  enterAspect(r, daily);
  assert.equal(r.check({ type: 'Attack', actorId: 'mind', powerId: fist.id, targetIds: ['orc'], options: { augment: 1, augmentFrom: 'Aspect of Living Stone' } }).legal, false);
});

test('an at-will that can target more than one creature does not guess the one creature hit: said, not applied', () => {
  const cobra = compile(COBRA, '3').def;
  const { r, daily } = table(4, [cobra]);
  enterAspect(r, daily);
  r.d20(15, 15);
  const events = r.do({ type: 'Attack', actorId: 'mind', powerId: cobra.id, targetIds: ['orc', 'gob'], options: { augment: 1, augmentFrom: 'Aspect of Living Stone' } });
  for (const id of ['orc', 'gob']) assert.equal(evs(events, 'DamageApplied').find(e => e.targetId === id)?.amount, 3, `${id}: the card's own 3, no Wisdom`);
  assert.ok(evs(events, 'NotAutomated').some(e => /one creature hit/.test(e.text)), JSON.stringify(evs(events, 'NotAutomated')));
  assert.ok(r.at('mind').conditions.some(c => c.kind === 'resist' && c.data?.value === 5), 'the rest of the augmentation still lands');
});

test('the grant is for the class it names: another class\'s augmentable at-will is not offered it', () => {
  const ardent = compile({ ...IRON_FIST, name: 'Ardent Probe', className: 'Ardent' }, '1d8+3').def;
  const { r, daily } = table(4, [ardent]);
  enterAspect(r, daily);
  const vp = view(r.state, 'party').combatants.find(c => c.id === 'mind')!.powers!.find(p => p.id === ardent.id)!;
  assert.ok(!vp.augments?.some(a => a.from), JSON.stringify(vp.augments));
});

// ── 2. "As above, but the target takes the psychic damage if …" — a base sentence restated with one part changed ──────

const CONFLICTED: Card = {
  name: 'Conflicted Emotions', usage: 'At-Will', keywords: ['Augmentable', 'Psionic', 'Psychic', 'Weapon'], className: 'Ardent', range: 'Melee weapon', target: 'One creature',
  attack: 'Charisma vs. AC', hit: '1[W] + Charisma modifier damage. The target takes psychic damage equal to your Wisdom modifier if it ends its next turn adjacent to one of its allies.',
  tiers: { 1: { Hit: 'As above, but the target takes the psychic damage if it ends its next turn adjacent to any creature.' }, 4: { Hit: '2[W] + Charisma modifier damage.' } },
};
const pendingOf = (list: Effect[] | undefined) => list?.find((e): e is Extract<Effect, { kind: 'condition' }> => e.kind === 'condition' && !!e.data?.pendingEffect);

test('Conflicted Emotions: the base rider waits for the end of the target\'s next turn (it was dealt on the hit, the condition read past)', () => {
  const c = compile(CONFLICTED, '1d8+1');
  const pending = pendingOf(c.def.hit);
  assert.equal(pending?.duration, 'eotnt');
  assert.deepEqual(pending?.aftereffect, [{ kind: 'when', predicate: { kind: 'target.near', side: 'enemy', squares: 1 }, then: [{ kind: 'damage', damage: { ability: 'wis', type: ['psychic'], auto: true }, who: 'target' }] }]);
  assert.ok(!c.def.hit.some(e => e.kind === 'damage' && e.damage.ability === 'wis'), 'no Wisdom damage on the hit itself');
});

test('Conflicted Emotions augment 1 restates the sentence with "any creature" — read, no note', () => {
  const c = compile(CONFLICTED, '1d8+1');
  assert.deepEqual(c.notAutomated, [], c.notAutomated.join(' | '));
  const tier = c.def.augments?.find(a => a.cost === 1);
  const pending = pendingOf(tier?.hit);
  assert.equal((pending?.aftereffect?.[0] as { predicate?: unknown } | undefined)?.predicate && JSON.stringify((pending!.aftereffect![0] as { predicate: unknown }).predicate), JSON.stringify({ kind: 'target.near', side: 'creature', squares: 1 }));
  assert.ok(tier?.hit?.some(e => e.kind === 'damage' && e.damage.dice === '1d8+1' && !e.damage.auto), 'the base line\'s own damage stays, on the sheet\'s number');
});

test('the same reader restates a SUBJECT (Matter Dissipation 1: "any enemy that ends its turn within the zone takes the damage")', () => {
  const md: Card = {
    name: 'Matter Dissipation', usage: 'At-Will', keywords: ['Augmentable', 'Implement', 'Psionic', 'Zone'], className: 'Psion', range: 'Area burst 1 within 10 squares', target: 'Each creature in burst',
    attack: 'Intelligence vs. Fortitude', hit: '1d8 + Intelligence modifier damage.',
    effect: 'The burst creates a zone that lasts until the end of your next turn. Any creature that ends its turn within the zone takes damage equal to your Charisma modifier.',
    tiers: { 1: { Effect: 'As above, but any enemy that ends its turn within the zone takes the damage.' } },
  };
  const c = compile(md, '1d8+4');
  assert.deepEqual(c.notAutomated, [], c.notAutomated.join(' | '));
  const zone = c.def.augments?.[0]?.effect?.find(e => e.kind === 'zone');
  assert.equal(zone?.kind === 'zone' ? zone.effects.filter : null, 'enemy');
});

test('a clause that ADDS or restates what the base does not print stays loud (Insidious Doubt, Luring Steel)', () => {
  const doubt: Card = {
    name: 'Insidious Doubt', usage: 'At-Will', keywords: ['Augmentable', 'Implement', 'Psionic', 'Psychic'], className: 'Psion', range: 'Ranged 10', target: 'One creature',
    attack: 'Intelligence vs. Will', hit: '1d8 + Intelligence modifier psychic damage. Until the end of your next turn, the target takes psychic damage equal to your Charisma modifier the first time it uses an opportunity or immediate action.',
    tiers: { 1: { Hit: 'As above, but the target also takes the damage if it uses a move action.' } },
  };
  assert.ok(compile(doubt, '1d8+4').notAutomated.some(n => /augment 1: .*cannot name what it replaces/.test(n)));
  const luring: Card = {
    name: 'Luring Steel', usage: 'At-Will', keywords: ['Augmentable', 'Psionic', 'Psychic', 'Weapon'], className: 'Battlemind', range: 'Melee weapon', target: 'One creature',
    attack: 'Constitution vs. Will', hit: '1[W] + Constitution modifier psychic damage.',
    effect: 'Until the end of your next turn, whenever an enemy hits any ally who is adjacent to you with a melee attack, that enemy takes psychic damage equal to your Charisma modifier.',
    tiers: { 1: { Effect: 'As above, but the enemy takes the damage when it hits or misses.' } },
  };
  const ls = compile(luring, '1d8+3');
  assert.ok(ls.notAutomated.includes('augment 1: the enemy takes the damage when it hits or misses'), ls.notAutomated.join(' | '));
  assert.equal(ls.def.augments?.[0]?.effect, undefined, 'the tier keeps the base line');
});

function ardentTable(gob = { x: 8, y: 8, elev: 0 }) {
  const card = compile(CONFLICTED, '1d8+1').def;
  const r = runner(encounter({
    combatants: [
      pc('ardent', { className: 'ardent', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, abilities: { ...abilities }, powerPoints: 4, powers: [card] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, controller: 'host' }),
      monster('gob', { pos: gob, initiativeBonus: 0, maxHp: 200, controller: 'host' }),
    ],
  }));
  r.start();
  return { r, card };
}
const psychicTo = (events: ReturnType<ReturnType<typeof runner>['do']>, id: string) => evs(events, 'DamageApplied').filter(e => e.targetId === id && e.damageType.includes('psychic'));

test('in play: as printed, a target beside only the ardent takes nothing at its turn\'s end; at augment 1 ("any creature") it takes the Wisdom modifier', () => {
  for (const augment of [0, 1]) {
    const { r, card } = ardentTable();
    r.d20(15).die(8, 4);
    r.do({ type: 'Attack', actorId: 'ardent', powerId: card.id, targetIds: ['orc'], ...(augment ? { options: { augment } } : {}) });
    const onHit = evs(r.log, 'DamageApplied').filter(e => e.targetId === 'orc');
    assert.equal(onHit.length, 1, 'one packet on the hit');
    r.endTurn();
    r.untilTurn('orc');
    const events = r.endTurn();
    const hurt = psychicTo(events, 'orc');
    if (augment) assert.deepEqual(hurt.map(e => e.amount), [2], 'augment 1: beside the ardent is beside a creature');
    else assert.deepEqual(hurt, [], 'as printed: none of its allies is beside it');
  }
  // …and as printed, with one of its allies beside it, it does.
  const { r, card } = ardentTable({ x: 4, y: 2, elev: 0 });
  r.d20(15).die(8, 4);
  r.do({ type: 'Attack', actorId: 'ardent', powerId: card.id, targetIds: ['orc'] });
  r.endTurn();
  r.untilTurn('orc');
  assert.deepEqual(psychicTo(r.endTurn(), 'orc').map(e => e.amount), [2]);
});

// ── 3. Dimensional Scramble: "to a square adjacent to the burst" / "to another square in or adjacent to the burst" ──

const SCRAMBLE: Card = {
  name: 'Dimensional Scramble', usage: 'At-Will', keywords: ['Augmentable', 'Implement', 'Psionic', 'Teleportation'], className: 'Psion', range: 'Area burst 1 within 10 squares', target: 'Each creature in burst',
  attack: 'Intelligence vs. Fortitude', hit: '1d6 + Intelligence modifier damage, and you teleport the target to a square adjacent to the burst.',
  tiers: { 1: { Target: 'Each enemy in burst' }, 2: { Hit: '2d6 + Intelligence modifier damage, and you teleport the target to another square in or adjacent to the burst.', Target: 'Each enemy in burst' } },
};

test('Dimensional Scramble reads both destinations; no note', () => {
  const c = compile(SCRAMBLE, '1d6+4');
  assert.deepEqual(c.notAutomated, [], c.notAutomated.join(' | '));
  assert.deepEqual(c.def.hit.find(e => e.kind === 'teleport'), { kind: 'teleport', squares: 'any', destination: 'adjacentToArea', who: 'target' });
  assert.deepEqual(c.def.augments?.find(a => a.cost === 2)?.hit?.find(e => e.kind === 'teleport'), { kind: 'teleport', squares: 'any', destination: 'anotherInOrAdjacentToArea', who: 'target' });
});

test('the ring-of-the-area destination binds self-moves too (Steel Avalanche, Open the Floodgates); a forced move to it stays a note', () => {
  const shift = (effect: string) => compile({ name: 'Probe', usage: 'Daily', keywords: ['Martial', 'Weapon'], className: 'Ranger', range: 'Close blast 5', target: 'Each enemy in blast', attack: 'Dexterity vs. AC', hit: '3d8 + Dexterity modifier damage.', effect }).def.effect;
  assert.deepEqual(shift('You shift 4 squares to any square adjacent to the blast.'), [{ kind: 'shift', squares: 4, destination: 'adjacentToArea', who: 'self' }]);
  assert.deepEqual(shift('You shift up to 4 squares to a square in or adjacent to the blast.'), [{ kind: 'shift', squares: 4, destination: 'inOrAdjacentToArea', who: 'self' }]);
  const pushed = compile({ name: 'Probe', usage: 'Daily', keywords: ['Arcane'], className: 'Wizard', range: 'Close blast 3', target: 'Each creature in blast', attack: 'Intelligence vs. Fortitude', hit: '2d6 + Intelligence modifier damage.', effect: 'You push each target to a square adjacent to the blast.' });
  // 0.8.351 (O-GRAMMAR-B item 4): moved by design — a forced move to the ring is read now; the engine picks among the squares
  // in reach that qualify (`squareSetOk`), as it does for a shift.
  assert.ok(pushed.def.effect.some(e => e.kind === 'forcedMove' && e.destination === 'adjacentToArea'), JSON.stringify(pushed.def.effect));
  assert.ok(!pushed.notAutomated.some(n => /adjacent to the blast/.test(n)), pushed.notAutomated.join(' | '));
});

function psionTable(autoPlayerReactions = true) {
  const card = compile(SCRAMBLE, '1d6+4').def;
  const r = runner(encounter({
    combatants: [
      pc('psion', { className: 'psion', pos: { x: 1, y: 5, elev: 0 }, initiativeBonus: 20, abilities: { ...abilities, int: 18 }, powerPoints: 4, powers: [card] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200, controller: 'host' }),
    ],
    options: { autoPlayerReactions },
  }));
  r.start();
  return { r, card };
}
const burst = (x: number, y: number) => ({ inside: (c: { x: number; y: number }) => Math.abs(c.x - x) <= 1 && Math.abs(c.y - y) <= 1, ring: (c: { x: number; y: number }) => Math.max(Math.abs(c.x - x), Math.abs(c.y - y)) === 2 });

test('in play: the engine lands the target on the ring around the burst; the seat is offered only ring squares', () => {
  const b = burst(6, 5);
  {
    const { r, card } = psionTable();
    r.d20(15).die(6, 3);
    r.do({ type: 'Attack', actorId: 'psion', powerId: card.id, targetIds: ['orc'], origin: { x: 6, y: 5 }, cells: [{ x: 6, y: 5 }] });
    const at = r.at('orc').pos;
    assert.ok(b.ring(at), `the orc stands on the ring: ${JSON.stringify(at)}`);
  }
  {
    const { r, card } = psionTable(false);
    r.d20(15).die(6, 3);
    const events = r.do({ type: 'Attack', actorId: 'psion', powerId: card.id, targetIds: ['orc'], origin: { x: 6, y: 5 }, cells: [{ x: 6, y: 5 }] });
    const d = evs(events, 'DecisionOpened').map(e => e.decision).find(x => x.kind === 'moveDestination');
    assert.ok(d && d.kind === 'moveDestination', JSON.stringify(evs(events, 'DecisionOpened')));
    assert.ok(d.candidates.length > 0 && d.candidates.every(c => b.ring(c)), JSON.stringify(d.candidates));
  }
});

test('in play, augment 2: the seat may pick a square IN the burst or on its ring, but not the one the target stands in', () => {
  const b = burst(6, 5);
  const { r, card } = psionTable(false);
  r.d20(15).die(6, 3, 3);
  const events = r.do({ type: 'Attack', actorId: 'psion', powerId: card.id, targetIds: ['orc'], origin: { x: 6, y: 5 }, cells: [{ x: 6, y: 5 }], options: { augment: 2 } });
  const d = evs(events, 'DecisionOpened').map(e => e.decision).find(x => x.kind === 'moveDestination');
  assert.ok(d && d.kind === 'moveDestination');
  assert.ok(d.candidates.every(c => b.inside(c) || b.ring(c)), JSON.stringify(d.candidates));
  assert.ok(d.candidates.some(c => b.inside(c)) && d.candidates.some(c => b.ring(c)));
  assert.ok(!d.candidates.some(c => c.x === 6 && c.y === 5), 'never where it stands');
});

// ── 4. Brilliant Thought: "creatures more than 2 squares away from the target have concealment against the target" ──

const BRILLIANT: Card = {
  name: 'Brilliant Thought', usage: 'At-Will', keywords: ['Augmentable', 'Implement', 'Psionic', 'Radiant'], className: 'Psion', range: 'Ranged 10', target: 'One creature',
  attack: 'Intelligence vs. Fortitude', hit: '1d8 + Intelligence modifier radiant damage. Until the end of your next turn, creatures more than 2 squares away from the target have concealment against the target.',
  tiers: { 1: { Hit: 'As above, but creatures also have concealment against any enemy adjacent to the target.' } },
};

test('Brilliant Thought: the concealment is against the TARGET\'s attacks (it made the target concealed — the party took the penalty)', () => {
  const c = compile(BRILLIANT, '1d8+4');
  assert.deepEqual(c.def.hit.filter(e => e.kind === 'condition'), [{ kind: 'condition', condition: 'attacksConcealed', duration: 'eont', who: 'target', data: { concealedBeyond: 2 } }]);
  // Augment 1 stays loud: which creatures ("also" — the same far ones, or any?) and when "adjacent to the target" is
  // judged (at the hit, or at each attack) are not said.
  assert.ok(c.notAutomated.some(n => /^augment 1: .*cannot name what it replaces/.test(n)), c.notAutomated.join(' | '));
});

test('the same shape on its siblings: "all creatures that are not adjacent to it", "any ally more than 1 square away", "the target is slowed and all creatures …"', () => {
  const hit = (line: string) => compile({ ...BRILLIANT, name: 'Probe', hit: line, tiers: undefined }, '1d8+4');
  assert.deepEqual(hit('1d8 + Intelligence modifier damage, and the target is restrained (save ends). Until the target saves, all creatures that are not adjacent to it have concealment against it.').def.hit.find(e => e.kind === 'condition' && e.condition === 'attacksConcealed'),
    { kind: 'condition', condition: 'attacksConcealed', duration: 'saveEnds', who: 'target', data: { concealedBeyond: 1 } });
  assert.deepEqual(hit('1d8 + Intelligence modifier damage. Until the end of your next turn, any ally more than 1 square away from the target has concealment against it.').def.hit.find(e => e.kind === 'condition'),
    { kind: 'condition', condition: 'attacksConcealed', duration: 'eont', who: 'target', data: { concealedBeyond: 1, concealedSide: 'allies' } });
  const webs = hit('1d8 + Intelligence modifier damage. Until the end of your next turn, the target is slowed and all creatures have concealment against the target.');
  assert.ok(webs.def.hit.some(e => e.kind === 'condition' && e.condition === 'attacksConcealed'));
  assert.ok(!webs.def.hit.some(e => e.kind === 'condition' && e.condition === 'concealed'));
  // 0.8.330 (found-bugs lane): the slow the old reading swallowed is read now (it had been said, not applied).
  assert.ok(webs.def.hit.some(e => e.kind === 'condition' && e.condition === 'slowed' && e.duration === 'eont' && e.who === 'target'), JSON.stringify(webs.def.hit));
  assert.deepEqual(webs.notAutomated, []);
  // "You gain concealment against the target" is still yours (Veiled Missile).
  assert.ok(hit('1d8 + Intelligence modifier damage. You gain concealment against the target until the end of your next turn.').def.hit.some(e => e.kind === 'condition' && e.condition === 'concealed' && e.who === 'self'));
});

test('in play: the target\'s ranged attack on a far creature takes the concealment penalty, a near one does not, and the party\'s attacks on it none', () => {
  const card = compile(BRILLIANT, '1d8+4').def;
  const bolt = monsterAttack('Bolt', 8, 'ac', '1d6', { id: 'pw-bolt', area: { kind: 'ranged', range: 10 } });
  const r = runner(encounter({
    combatants: [
      pc('psion', { className: 'psion', pos: { x: 1, y: 2, elev: 0 }, initiativeBonus: 20, abilities: { ...abilities, int: 18 }, powerPoints: 2, powers: [card] }),
      pc('fighter', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, controller: 'host', powers: [bolt] }),
    ],
  }));
  r.start();
  r.d20(15).die(8, 4);
  r.do({ type: 'Attack', actorId: 'psion', powerId: card.id, targetIds: ['orc'] });
  assert.ok(r.at('orc').conditions.some(c => c.kind === 'attacksConcealed'));
  r.endTurn();
  assert.equal(r.turn(), 'fighter');
  r.d20(15);
  const theirs = r.do({ type: 'Attack', actorId: 'fighter', powerId: r.at('fighter').powers[0].def.id, targetIds: ['orc'] });
  assert.ok(!evs(theirs, 'AttackResolved').find(e => e.attackerId === 'fighter')?.terms.some(t => t.label === 'concealment'), 'the orc is not concealed from the party');
  r.endTurn();
  r.untilTurn('orc');
  r.d20(15);
  const far = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-bolt', targetIds: ['psion'] });
  const orcRoll = evs(far, 'AttackResolved').find(e => e.attackerId === 'orc');
  assert.ok(orcRoll?.terms.some(t => t.label === 'concealment' && t.value === -2), JSON.stringify(orcRoll?.terms));
});

test('in play: a creature within 2 squares of the target is not concealed from it', () => {
  const card = compile(BRILLIANT, '1d8+4').def;
  const bolt = monsterAttack('Bolt', 8, 'ac', '1d6', { id: 'pw-bolt', area: { kind: 'ranged', range: 10 } });
  const r = runner(encounter({
    combatants: [
      pc('psion', { className: 'psion', pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 20, abilities: { ...abilities, int: 18 }, powerPoints: 2, powers: [card] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, controller: 'host', powers: [bolt] }),
    ],
  }));
  r.start();
  r.d20(15).die(8, 4);
  r.do({ type: 'Attack', actorId: 'psion', powerId: card.id, targetIds: ['orc'] });
  r.endTurn();
  r.untilTurn('orc');
  r.d20(15);
  const near = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-bolt', targetIds: ['psion'] });
  const nearRoll = evs(near, 'AttackResolved').find(e => e.attackerId === 'orc');
  assert.ok(nearRoll && !nearRoll.terms.some(t => t.label === 'concealment'), JSON.stringify(nearRoll?.terms));
});

// ── 5. Type-first resistance lists: "X resistance and Y resistance equal to", "X, Y, or Z resistance equal to" ──────

const resistsOf = (list: Effect[]) => list.filter((e): e is Extract<Effect, { kind: 'resist' }> => e.kind === 'resist').map(e => `${e.type} ${e.value}${e.ability ? `+${e.ability}` : ''} ${String(e.duration)} ${e.who}`);

test('Theologian\'s Shield: "necrotic resistance and radiant resistance equal to 5 + your Intelligence modifier" is both (it was radiant only)', () => {
  const c = compile({ name: 'Theologian\'s Shield', usage: 'Encounter', keywords: ['Arcane'], className: 'Wizard', range: 'Personal', target: '', attack: '', hit: '',
    effect: 'Until the end of your next turn, you gain necrotic resistance and radiant resistance equal to 5 + your Intelligence modifier.' }, null, { attackLine: null, hitLine: null, target: null });
  assert.deepEqual(resistsOf(c.def.effect), ['necrotic 5+int eont self', 'radiant 5+int eont self']);
  assert.deepEqual(c.notAutomated, []);
});

test('Illuminating Strike augment 1: "necrotic, psychic, or radiant resistance" is the user\'s CHOICE for one ally (it gave the enemy radiant)', () => {
  const c = compile({ name: 'Illuminating Strike', usage: 'At-Will', keywords: ['Augmentable', 'Psionic', 'Radiant', 'Weapon'], className: 'Ardent', range: 'Melee weapon', target: 'One creature',
    attack: 'Charisma vs. AC', hit: '1[W] + Charisma modifier radiant damage. One ally adjacent to you or the target gains resistance to all damage equal to your Wisdom modifier until the start of your next turn.',
    tiers: { 1: { Hit: '1[W] + Charisma modifier radiant damage. One ally within 5 squares of you gains necrotic, psychic, or radiant resistance equal to 3 + your Wisdom modifier until the start of your next turn.' } } }, '1d8+3');
  assert.deepEqual(c.notAutomated, [], c.notAutomated.join(' | '));
  const pick = c.def.augments?.[0]?.hit?.find((e): e is Extract<Effect, { kind: 'choose' }> => e.kind === 'choose');
  assert.deepEqual(pick?.options?.map(o => o.label), ['necrotic resistance', 'psychic resistance', 'radiant resistance']);
  assert.deepEqual(pick?.options?.map(o => resistsOf(o.then)[0]), ['necrotic 3+wis sont oneAllyWithin5', 'psychic 3+wis sont oneAllyWithin5', 'radiant 3+wis sont oneAllyWithin5']);
  assert.ok(!c.def.augments?.[0]?.hit?.some(e => e.kind === 'resist'), 'no fixed resistance on anyone');
});

test('two nouns under one amount are reported whole, never half-read (Shallow Grave Armor)', () => {
  const r = parseEffectText('Until the end of the encounter, you gain necrotic resistance and radiant vulnerability equal to 5 + this armor\'s enhancement bonus.', { who: 'effect' });
  assert.deepEqual(r.effects, []);
  assert.deepEqual(r.notAutomated, ['Until the end of the encounter, you gain necrotic resistance and radiant vulnerability equal to 5 + this armor\'s enhancement bonus']);
});

test('the number-first choice reads the same way (Frostburn Armor, No More Secrets); a single type-first resistance is unchanged', () => {
  const frost = parseEffectText('You or that ally gains resist 10 cold or resist 10 fire (your choice) until the start of your next turn.', { who: 'effect' });
  const pick = frost.effects[0];
  assert.equal(pick?.kind, 'choose');
  assert.deepEqual(pick?.kind === 'choose' ? pick.options?.map(o => resistsOf(o.then)[0]) : null, ['cold 10 sont self', 'fire 10 sont self']);
  assert.deepEqual(frost.notAutomated, []);
  const secrets = parseEffectText('The target gains vulnerable 10 cold, vulnerable 10 fire, vulnerable 10 lightning, or vulnerable 10 thunder (your choice) until the end of your next turn.', { who: 'hit' });
  assert.equal(secrets.effects[0]?.kind === 'choose' ? secrets.effects[0].options?.length : 0, 4);
  assert.deepEqual(resistsOf(parseEffectText('You gain psychic resistance equal to 5 until the end of your next turn.', { who: 'effect' }).effects), ['psychic 5 eont self']);
});

test('in play: the seat picks the type and the ALLY gets it; on an automatic path the first printed type', () => {
  const card = compile({ name: 'Illuminating Strike', usage: 'At-Will', keywords: ['Augmentable', 'Psionic', 'Radiant', 'Weapon'], className: 'Ardent', range: 'Melee weapon', target: 'One creature',
    attack: 'Charisma vs. AC', hit: '1[W] + Charisma modifier radiant damage.',
    tiers: { 1: { Hit: '1[W] + Charisma modifier radiant damage. One ally within 5 squares of you gains necrotic, psychic, or radiant resistance equal to 3 + your Wisdom modifier until the start of your next turn.' } } }, '1d8+3').def;
  for (const auto of [true, false]) {
    const r = runner(encounter({
      combatants: [
        pc('ardent', { className: 'ardent', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, abilities: { ...abilities }, powerPoints: 2, powers: [card] }),
        pc('friend', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 5 }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, controller: 'host' }),
      ],
      options: { autoPlayerReactions: auto },
    }));
    r.start();
    r.d20(15).die(8, 4);
    r.do({ type: 'Attack', actorId: 'ardent', powerId: card.id, targetIds: ['orc'], options: { augment: 1 } });
    if (!auto) {
      const d = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect');
      assert.ok(d && d.kind === 'chooseEffect', 'the seat is asked which type');
      assert.deepEqual(d.options.map(o => o.label), ['necrotic resistance', 'psychic resistance', 'radiant resistance']);
      r.do({ type: 'ChooseEffect', actorId: 'ardent', decisionId: d.id, option: '1' });
    }
    const res = r.at('friend').conditions.filter(c => c.kind === 'resist').map(c => `${c.data?.damageType} ${c.data?.value}`);
    assert.deepEqual(res, [auto ? 'necrotic 5' : 'psychic 5'], `3 + Wisdom 2 (${auto ? 'automatic' : 'seat'})`);
    assert.deepEqual(r.at('orc').conditions.filter(c => c.kind === 'resist'), [], 'the enemy gains nothing');
  }
});
