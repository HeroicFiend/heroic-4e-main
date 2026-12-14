/**
 * Update 2 — Track G, G-d … G-f: what a miss dealt, what the die showed, and what an attack did to the owner.
 *
 * G-d: the owner's MISS says how much damage it dealt after all (half damage, a Miss line, a rider's dice), so "if you
 * miss with a melee attack with a hammer or a mace and you wouldn't otherwise still deal damage on the miss" (Hammer
 * Rhythm) can be judged; the damage such an answer deals to the creature that was missed is a missed attack's damage
 * (a minion takes none).
 *
 * Sentences are from the live compendium's trigger census (tests/fixtures/trigger-census-20261111.json) and the
 * entries they come from.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/u2-track-g3-miss-roll-incoming.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import type { AbilityKey, Command, PowerDef, TriggerDef } from '../../src/combat/index.js';
import { encounter, evs, mba, monster, pc, runner } from './harness.js';

const read = (head: string) => parseTriggerText(head, 'you');
const AB = { str: 18, con: 15, dex: 13, int: 10, wis: 12, cha: 8 } as Record<AbilityKey, number>;
/** A feat's sentence through the feature compiler, as a sheet carries it. */
const featTriggers = (name: string, text: string): TriggerDef[] => compileFeature(
  { id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name, kind: 'feat', text, hasBuilderRules: false, level: null } as never,
  { level: 11, abilities: AB, className: 'fighter' } as never).triggers;
const fired = (events: ReturnType<ReturnType<typeof runner>['do']>, label: string): number => evs(events, 'TriggerFired').filter(e => e.label === label).length;

// ── G-d: a miss that dealt nothing ─────────────────────────────────────────────────────────────────────────────

describe('G-d — a miss that dealt nothing: the heads, as read', () => {
  const CASES: Array<[string, unknown]> = [
    ['if you miss with a melee attack with a hammer or a mace and you wouldn\'t otherwise still deal damage on the miss', { when: 'missed', who: 'self', filter: { attackKind: ['melee'], weaponGroups: ['hammer', 'mace'], weaponOnly: true, noMissDamage: true } }],
    ['if you miss with a melee attack with a scimitar and you wouldn\'t otherwise still deal damage on the miss', { when: 'missed', who: 'self', filter: { attackKind: ['melee'], weaponName: ['scimitar'], weaponOnly: true, noMissDamage: true } }],
    ['if you miss with a ranged basic attack that doesn\'t deal damage on a miss', { when: 'missed', who: 'self', filter: { basic: 'ranged', noMissDamage: true } }],
    ['if you miss a cursed enemy with an attack and deal no damage to it', { when: 'missed', who: 'self', filter: { designated: 'curse', noMissDamage: true } }],
    ['with an attack you miss a target and deal no damage to it.', { when: 'missed', who: 'self', filter: { noMissDamage: true } }],
    // A weapon by its own name, on a hit too.
    ['when you hit with a melee attack with a rapier', { when: 'hit', who: 'self', filter: { attackKind: ['melee'], weaponName: ['rapier'], weaponOnly: true } }],
    ['when you hit with a weapon attack using a longsword or a bastard sword', { when: 'hit', who: 'self', filter: { weaponOnly: true, weaponName: ['longsword', 'bastard sword'] } }],
  ];
  for (const [head, want] of CASES) it(head, () => assert.deepEqual(read(head), want));
  it('the plain miss is what it was; the whole use missing has no one creature to ask about', () => {
    assert.deepEqual(read('when you miss with an attack'), { when: 'missed', who: 'self' });
    assert.equal(read('if you miss every target with a daily attack power and deal no damage'), null);
  });
});

describe('G-d — Hammer Rhythm, Scimitar Dance and Grazing Shot through the feature compiler', () => {
  it('each is one automatic trigger on the miss, dealing the ability\'s modifier to the creature missed', () => {
    const hr = featTriggers('Hammer Rhythm', 'If you miss with a melee attack with a hammer or a mace and you wouldn\'t otherwise still deal damage on the miss, you deal damage to your original target equal to your Constitution modifier. This damage receives no modifiers or other benefits you normally gain to weapon damage.');
    assert.equal(hr.length, 1);
    assert.equal(hr[0].when, 'missed');
    assert.equal(hr[0].filter?.noMissDamage, true);
    assert.deepEqual(hr[0].then.effects, [{ kind: 'damage', damage: { ability: 'con', type: [], auto: true }, who: 'target' }]);
    const sd = featTriggers('Scimitar Dance', 'If you miss with a melee attack with a scimitar and you wouldn\'t otherwise still deal damage on the miss, you deal damage to your original target equal to your Dexterity modifier. This damage receives no modifiers or other benefits you normally gain on weapon damage.');
    assert.deepEqual(sd[0]?.then.effects, [{ kind: 'damage', damage: { ability: 'dex', type: [], auto: true }, who: 'target' }]);
    const gs = featTriggers('Grazing Shot', 'If you miss with a ranged basic attack that doesn\'t deal damage on a miss, the target takes damage equal to your Dexterity modifier.');
    assert.equal(gs[0]?.filter?.basic, 'ranged');
    assert.deepEqual(gs[0]?.then.effects, [{ kind: 'damage', damage: { ability: 'dex', type: [], auto: true }, who: 'target' }]);
  });
});

describe('G-d — in play', () => {
  const HAMMER = { name: 'Warhammer', dieExpr: '1d10', groups: ['hammer'], properties: ['versatile'], proficiency: 2 };
  const HR = 'If you miss with a melee attack with a hammer or a mace and you wouldn\'t otherwise still deal damage on the miss, you deal damage to your original target equal to your Constitution modifier.';
  const swing = (id: string, extra: Partial<PowerDef> = {}): PowerDef => mba(0, '6', { id, name: id, ...extra } as Partial<PowerDef>);
  const arena = (weapon: unknown, orc: Record<string, unknown> = {}) => runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, abilities: AB, weapon: weapon as never,
      triggers: featTriggers('Hammer Rhythm', HR).map(t => ({ ...t, label: 'Hammer Rhythm' })) as never,
      powers: [swing('plain-swing'), swing('reaping-swing', { hit: [{ kind: 'damage', damage: { dice: '6', type: [], halfOnMiss: true } }] })] }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 100, defenses: { ac: 40, fort: 40, ref: 40, will: 40 }, ...orc }),
  ] }));
  const miss = (r: ReturnType<typeof runner>, powerId: string) => { r.d20(10); return r.do({ type: 'Attack', actorId: 'hero', powerId, targetIds: ['orc'] } as Command); };

  it('a miss with a hammer that deals nothing: the Constitution modifier lands on the creature missed', () => {
    const r = arena(HAMMER);
    r.start();
    const e = miss(r, 'plain-swing');
    assert.equal(evs(e, 'AttackResolved').some(x => x.outcome === 'miss'), true, 'the swing missed');
    assert.equal(fired(e, 'Hammer Rhythm'), 1);
    assert.equal(r.at('orc').hp, 100 - 2, 'Constitution 15: +2');
  });

  it('a power that already deals half damage on a miss does not pay it; neither does a miss with a longsword', () => {
    const half = arena(HAMMER);
    half.start();
    const a = miss(half, 'reaping-swing');
    assert.equal(fired(a, 'Hammer Rhythm'), 0, 'the miss dealt its half');
    assert.equal(half.at('orc').hp, 100 - 3, 'half of 6');
    const sword = arena(undefined);
    sword.start();
    const b = miss(sword, 'plain-swing');
    assert.equal(fired(b, 'Hammer Rhythm'), 0, 'a longsword is a heavy blade');
    assert.equal(sword.at('orc').hp, 100);
  });

  it('a minion takes nothing from it: a missed attack never damages a minion', () => {
    const r = arena(HAMMER, { groupRole: 'minion', maxHp: 1 });
    r.start();
    miss(r, 'plain-swing');
    assert.equal(r.at('orc').status.dead, false);
    assert.equal(r.at('orc').hp, 1);
  });
});

// ── G-e: the first attack roll of a use, held to the die ───────────────────────────────────────────────────────

describe('G-e — the first attack roll of a use: the heads, as read', () => {
  const CASES: Array<[string, unknown]> = [
    ['when your first attack roll with an attack power is a natural 20', { when: 'afterAttack', who: 'self', filter: { naturalAtLeast: 20, firstRoll: true } }],
    ['if you roll an 18 or higher on the d20 when making the first attack roll for an encounter or daily attack power', { when: 'afterAttack', who: 'self', filter: { usage: ['encounter', 'daily'], naturalAtLeast: 18, firstRoll: true } }],
  ];
  for (const [head, want] of CASES) it(head, () => assert.deepEqual(read(head), want));
  it('a head that names the first roll with no attack of its own continues the sentence before it: not read alone', () => {
    assert.equal(read('if you roll an even number on the first attack roll'), null);
    assert.equal(read('if your attack roll is an odd number'), null);
  });
});

describe('G-e — in play', () => {
  const TWO: Partial<PowerDef> = { area: { kind: 'closeBurst', size: 1 }, targets: { count: 'all', filter: 'enemy' }, attack: { vs: 'ac', bonus: 40, kind: 'close' } } as Partial<PowerDef>;
  const arena = (triggers: TriggerDef[], label: string) => runner(encounter({ combatants: [
    pc('hero', { level: 11, maxHp: 80, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, abilities: AB, triggers: triggers.map(t => ({ ...t, label })) as never, powers: [
      mba(40, '4', { id: 'sweep', name: 'sweep', basic: undefined, ...TWO } as Partial<PowerDef>),
      mba(40, '4', { id: 'big-one', name: 'big-one', basic: undefined, usage: { kind: 'encounter' } } as Partial<PowerDef>),
    ] }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 100, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
    monster('elk', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 100, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
  ] }));
  const LUCK = 'When your first attack roll with an attack power is a natural 20, you regain hit points equal to your level.';
  const CONTROL = 'If you roll an 18 or higher on the d20 when making the first attack roll for an encounter or daily attack power, that power is not expended.';

  it('Astral Luck: a natural 20 on the FIRST roll heals; a natural 20 on a later roll of the same use does not', () => {
    const first = arena(featTriggers('Astral Luck', LUCK), 'Astral Luck');
    first.start();
    first.state.combatants.hero.hp = 40;
    first.d20(20, 10);
    const a = first.do({ type: 'Attack', actorId: 'hero', powerId: 'sweep', targetIds: ['orc', 'elk'] } as Command);
    assert.equal(evs(a, 'AttackResolved').length, 2, 'two rolls');
    assert.equal(fired(a, 'Astral Luck'), 1);
    assert.equal(first.at('hero').hp, 40 + 11, 'level 11');
    const later = arena(featTriggers('Astral Luck', LUCK), 'Astral Luck');
    later.start();
    later.state.combatants.hero.hp = 40;
    later.d20(10, 20);
    const b = later.do({ type: 'Attack', actorId: 'hero', powerId: 'sweep', targetIds: ['orc', 'elk'] } as Command);
    assert.equal(fired(b, 'Astral Luck'), 0, 'the 20 was the second roll');
    assert.equal(later.at('hero').hp, 40);
  });

  it('Trickster\'s Control: an 18 on the first roll of an encounter power gives the power back; a 17 does not; an at-will is not asked', () => {
    const kept = arena(featTriggers('Trickster\'s Control', CONTROL), 'Trickster\'s Control');
    kept.start();
    kept.d20(18);
    const a = kept.do({ type: 'Attack', actorId: 'hero', powerId: 'big-one', targetIds: ['orc'] } as Command);
    assert.equal(fired(a, 'Trickster\'s Control'), 1);
    assert.equal(kept.at('hero').powers.find(p => p.def.id === 'big-one')?.expended, false, 'not expended');
    const spent = arena(featTriggers('Trickster\'s Control', CONTROL), 'Trickster\'s Control');
    spent.start();
    spent.d20(17);
    const b = spent.do({ type: 'Attack', actorId: 'hero', powerId: 'big-one', targetIds: ['orc'] } as Command);
    assert.equal(fired(b, 'Trickster\'s Control'), 0);
    assert.equal(spent.at('hero').powers.find(p => p.def.id === 'big-one')?.expended, true);
    const atWill = arena(featTriggers('Trickster\'s Control', CONTROL), 'Trickster\'s Control');
    atWill.start();
    atWill.d20(19, 10);
    assert.equal(fired(atWill.do({ type: 'Attack', actorId: 'hero', powerId: 'sweep', targetIds: ['orc', 'elk'] } as Command), 'Trickster\'s Control'), 0);
  });
});

// ── Found on the way (0.8.357): "equal to your level" was read and never added ─────────────────────────────────

describe('a heal or temporary hit points "equal to your level" lands (it had been read and never added)', () => {
  const warlock = () => runner(encounter({ combatants: [
    pc('hero', { level: 7, maxHp: 60, initiativeBonus: 20, className: 'warlock',
      triggers: compileFeature({ id: 'dark-ones-blessing', name: "Dark One's Blessing", kind: 'classFeature', hasBuilderRules: false, level: null,
        text: "When an enemy under your Warlock's Curse is reduced to 0 hit points or fewer, you immediately gain temporary hit points equal to your level." } as never,
        { level: 7, abilities: AB, className: 'warlock' } as never).triggers as never,
      powers: [mba(40, '50', { id: 'blast', name: 'blast' } as Partial<PowerDef>)] }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 30, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
  ] }));
  it("Dark One's Blessing: the cursed enemy drops, the warlock gains temporary hit points equal to its level", () => {
    const r = warlock();
    r.start();
    r.state.combatants.orc.designations.cursedBy = ['hero'];
    r.d20(10);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'blast', targetIds: ['orc'] } as Command);
    assert.equal(r.at('orc').status.dead, true);
    assert.equal(r.at('hero').tempHp, 7);
  });
  it('the factor: "one-half your level" beside a number', () => {
    const r = warlock();
    r.start();
    r.state.combatants.hero.hp = 20;
    r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'hero', targetId: 'hero', effect: { kind: 'heal', level: 0.5, amount: 3, who: 'self' } } as never);
    assert.equal(r.at('hero').hp, 20 + 3 + 3, '3 + half of 7, rounded down');
  });
});

// ── G-f: what an attack did to the owner ───────────────────────────────────────────────────────────────────────

describe('G-f — what an attack did to the owner: the heads, as read', () => {
  const CASES: Array<[string, unknown]> = [
    ['when an attack causes you to take an effect that a save can end', { when: 'saveEndsApplied', who: 'self', filter: { fromAttack: true } }],
    ['an attack applies an effect to you that a save can end', { when: 'saveEndsApplied', who: 'self', filter: { fromAttack: true } }],
    ['when an attack gives you ongoing damage', { when: 'conditionApplied', who: 'self', filter: { condition: ['ongoing'], fromAttack: true } }],
    ['whenever you take 20 or more damage from a single attack', { when: 'takesDamage', who: 'self', filter: { fromAttack: true, damageAtLeast: 20 } }],
    ['whenever you take 20 or more damage from an attack', { when: 'takesDamage', who: 'self', filter: { fromAttack: true, damageAtLeast: 20 } }],
    ['whenever a single attack deals 20 damage or more to you', { when: 'takesDamage', who: 'self', filter: { fromAttack: true, damageAtLeast: 20 } }],
    ['if an enemy reduces you to 0 or fewer hit points with an attack', { when: 'drops', who: 'self', filter: { fromAttack: true, byEnemy: true } }],
    ['an attack drops you to below 1 hit point.', { when: 'drops', who: 'self', filter: { fromAttack: true } }],
    // A Trigger line's closing full stop is punctuation.
    ['you are subjected to a push, a pull, or a slide from an attack.', { when: 'forcedMoved', who: 'self', filter: { forcedKind: ['push', 'pull', 'slide'], fromAttack: true } }],
  ];
  for (const [head, want] of CASES) it(head, () => assert.deepEqual(read(head), want));
  it('two events in one head, or a size no filter measures, stay unread', () => {
    assert.equal(read('you take falling damage or an attack knocks you prone'), null);
    assert.equal(read('if an attack deals more fire damage than 29 before your resistance is applied'), null);
  });
});

describe('G-f — in play', () => {
  const VENGEANCE = 'If an enemy reduces you to 0 or fewer hit points with an attack, it takes 10 thunder damage.';
  const RETRIBUTION = 'Whenever you take 20 or more damage from a single attack, you gain 5 temporary hit points.';
  const STEADFAST = 'When an attack causes you to take an effect that a save can end, you gain 3 temporary hit points.';
  const BURN = 'When an attack gives you ongoing damage, you gain 2 temporary hit points.';
  const arena = (name: string, text: string, heroHp = 60) => runner(encounter({ combatants: [
    pc('hero', { level: 5, maxHp: heroHp, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, abilities: AB, defenses: { ac: 5, fort: 5, ref: 5, will: 5 },
      triggers: featTriggers(name, text).map(t => ({ ...t, label: name })) as never }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 100, powers: [
      mba(40, '25', { id: 'maul', name: 'maul' } as Partial<PowerDef>),
      mba(40, '19', { id: 'cuff', name: 'cuff' } as Partial<PowerDef>),
      mba(40, '2', { id: 'venom', name: 'venom', hit: [{ kind: 'damage', damage: { dice: '2', type: [] } }, { kind: 'ongoing', amount: 5, type: 'poison', who: 'target' }] } as Partial<PowerDef>),
      mba(40, '2', { id: 'daze', name: 'daze', hit: [{ kind: 'damage', damage: { dice: '2', type: [] } }, { kind: 'condition', condition: 'dazed', duration: 'saveEnds', who: 'target' }] } as Partial<PowerDef>),
    ] as never }),
  ] }));
  const orcHits = (r: ReturnType<typeof runner>, powerId: string) => { r.d20(10); return r.do({ type: 'Attack', actorId: 'orc', powerId, targetIds: ['hero'] } as Command); };

  it('"whenever you take 20 or more damage from a single attack": 25 from one attack pays once; 19 does not; 25 that no attack dealt does not', () => {
    const r = arena('Dogged Grit', RETRIBUTION);
    r.start();
    assert.equal(fired(orcHits(r, 'cuff'), 'Dogged Grit'), 0, '19');
    const hazard = r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'orc', targetId: 'hero', effect: { kind: 'damage', damage: { dice: '25', type: [] }, who: 'target' } } as never);
    assert.equal(fired(hazard, 'Dogged Grit'), 0, 'no attack behind it');
    r.endTurn(); r.endTurn();
    const big = orcHits(r, 'maul');
    assert.equal(fired(big, 'Dogged Grit'), 1);
    assert.equal(r.at('hero').tempHp, 5);
  });

  it('"if an enemy reduces you to 0 or fewer hit points with an attack, it takes 10 thunder damage": the attacker pays', () => {
    const r = arena('Stormhawk\'s Vengeance', VENGEANCE, 20);
    r.start();
    const e = orcHits(r, 'maul');
    assert.ok(r.at('hero').hp <= 0, 'the hero dropped');
    assert.equal(fired(e, 'Stormhawk\'s Vengeance'), 1);
    assert.equal(r.at('orc').hp, 100 - 10);
  });

  it('an effect a save can end, from an attack; ongoing damage, from an attack', () => {
    const s = arena('Steadfast', STEADFAST);
    s.start();
    assert.equal(fired(orcHits(s, 'cuff'), 'Steadfast'), 0, 'damage alone');
    s.endTurn(); s.endTurn();
    assert.equal(fired(orcHits(s, 'daze'), 'Steadfast'), 1, 'dazed (save ends), from the attack');
    const byHand = arena('Steadfast', STEADFAST);
    byHand.start();
    const laid = byHand.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'orc', targetId: 'hero', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds', who: 'target' } } as never);
    assert.equal(fired(laid, 'Steadfast'), 0, 'no attack behind it');
    const b = arena('Burn', BURN);
    b.start();
    assert.equal(fired(orcHits(b, 'venom'), 'Burn'), 1);
    assert.equal(b.at('hero').tempHp, 2);
  });
});

// ── Found on the way (0.8.357): "Make a saving throw against the triggering effect" went to the attacker ───────

describe('"Make a saving throw against the triggering effect" is the user\'s own save (Divine Resistance)', () => {
  it('an attack slows the user (save ends): the reaction rolls the USER\'s save against that effect, and a success ends it', async () => {
    const { compilePcPower } = await import('../../src/combat/compilePcPower.js');
    const card = compilePcPower({
      id: 'divine-resistance', name: 'Divine Resistance', level: 26, usage: 'Encounter', usageRaw: 'Encounter', actionType: 'Immediate Reaction', attackType: 'Personal', rangeLine: 'Personal', type: 'Utility',
      keywords: [], className: 'Avatar of Io', target: null, attackLine: null, hitLine: null, missLine: null,
      effectLine: 'Make a saving throw against the triggering effect.', triggerLine: 'An attack applies an effect to you that a save can end', specialLine: null,
      computedAttackBonus: null, computedDamageExpression: null, targetDefense: null,
    } as never, { level: 26, abilities: AB, weaponDieExpr: '1d8' } as never);
    assert.equal(card.def.trigger?.when, 'saveEndsApplied');
    assert.deepEqual(card.def.trigger?.filter, { fromAttack: true });
    const r = runner(encounter({ combatants: [
      pc('hero', { level: 26, maxHp: 200, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, defenses: { ac: 5, fort: 5, ref: 5, will: 5 }, powers: [mba(10, '4'), card.def] as never }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 100, powers: [
        mba(40, '2', { id: 'chill', name: 'chill', hit: [{ kind: 'damage', damage: { dice: '2', type: [] } }, { kind: 'condition', condition: 'slowed', duration: 'saveEnds', who: 'target' }] } as Partial<PowerDef>),
      ] as never }),
    ] }));
    r.start();
    r.d20(10, 15);
    const e = r.do({ type: 'Attack', actorId: 'orc', powerId: 'chill', targetIds: ['hero'] } as Command);
    const saves = evs(e, 'SaveRolled');
    assert.equal(saves.length, 1);
    assert.equal(saves[0].combatantId, 'hero', 'the user saves, not the attacker');
    assert.equal(r.at('hero').conditions.some(c => c.kind === 'slowed'), false, '15: saved');
  });
});
