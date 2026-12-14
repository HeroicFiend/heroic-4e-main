/**
 * 0.8.351 — lane O-WEAPONS (OWED-1105 item 14, the D-WEAPONS leftovers), items 1–3. Card texts are prod's
 * (https://heroic4e.com/api/entries/<id>, read 2026-11-05):
 *   Master's Blade +1 (ID_FMP_MAGIC_ITEM_6079): "Power (Daily): Minor. Until the end of the encounter, while you wield this
 *     weapon, you can have two stances active at the same time."
 *   Blazing Arc Ki Focus +1 (ID_FMP_MAGIC_ITEM_8696): "Power (At-Will • Fire): Free Action. Trigger: You make a melee attack
 *     using this ki focus. Effect: The attack deals fire damage instead of any other damage type."
 *   Orb of Psychic Conversion +1 (ID_FMP_MAGIC_ITEM_8775): "Power (Encounter • Psychic): Free Action. Trigger: You make an
 *     attack using this orb. Effect: The attack deals psychic damage instead of any other damage type."
 *   Frost Gauntlets (epic tier): "Power (Daily • Cold): Free Action. Use this power when you make a melee attack. Change the
 *     damage type dealt by that attack to cold. On a hit, the target is also immobilized … Also, you deal an extra 5 cold
 *     damage on successful melee attacks until the end of the encounter."
 *   Taulmaril the Heartseeker +5: "All damage dealt by Taulmaril is force and lightning damage. Another free action returns
 *     the damage to normal."
 *   Sunwrath +3: "Power (Encounter • Fire): Minor Action. All damage dealt by this weapon is fire and radiant damage until the
 *     end of your current turn."
 *   Symbol of Divine Reach +1 (ID_FMP_MAGIC_ITEM_2572): "On a critical hit you deal +1d10 damage instead of +1d6 with ranged
 *     and area attacks."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-weapons-1105-items.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileItem } from '../../src/combat/compileItemPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import type { AbilityKey, EncounterSetup, MonsterSetup, PcSetup, PowerDef, WeaponInfo } from '../../src/combat/types.js';
import { arena, evs, monster, pc, power, runner, type Runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 16, con: 12, dex: 16, int: 10, wis: 16, cha: 10 };
const item = (name: string, fields: Record<string, string>, level = 5) => compileItem({ id: name, name, level, category: 'item', hasBuilderRules: false, fields } as never, { level, abilities: AB } as never);
const noted = (c: ReturnType<typeof item>) => c.lines.filter(l => l.verdict === 'noted').map(l => l.note ?? l.text);

const MASTERS_BLADE = () => item("Master's Blade +1", {
  Power: 'Power (Daily): Minor. Until the end of the encounter, while you wield this weapon, you can have two stances active at the same time.',
  Property: "While you're using a stance power, you gain a +1 bonus to attack rolls on melee basic attacks and at-will attacks with this weapon.",
  Weapon: 'Heavy Blade, Light Blade', Critical: '+1d6 damage per plus', Enhancement: '+1 attack rolls and damage rolls', 'Magic Item Type': 'Weapon',
});
const BLAZING_ARC = () => item('Blazing Arc Ki Focus +1', {
  Power: 'Power (At-Will • Fire): Free Action. Trigger: You make a melee attack using this ki focus. Effect: The attack deals fire damage instead of any other damage type.',
  Critical: '+1d6 fire damage', Enhancement: '+1 attack rolls and damage rolls', 'Magic Item Type': 'Ki Focus',
});
const ORB = () => item('Orb of Psychic Conversion +1', {
  Power: 'Power (Encounter • Psychic): Free Action. Trigger: You make an attack using this orb. Effect: The attack deals psychic damage instead of any other damage type. \rPower (Daily • Psychic): Immediate Reaction. Trigger: You take psychic damage from an attack. Effect: Each enemy that is affected by one of your effects that a save can end takes 5 psychic damage.',
  Critical: '+1d6 damage per plus', Enhancement: '+1 attack rolls and damage rolls', 'Magic Item Type': 'Orb',
});
const FROST_GAUNTLETS = () => item('Frost Gauntlets', {
  Power: "Power (Daily • Cold): Free Action. Use this power when you make a melee attack. Change the damage type dealt by that attack to cold. On a hit, the target is also immobilized until the end of your next turn (save ends). Also, you deal an extra 5 cold damage on successful melee attacks until the end of the encounter. \rIf you've reached at least one milestone today, instead gain an extra 6 cold damage on successful melee attacks until the end of the encounter.",
  'Magic Item Type': 'Hands Slot Item', 'Item Slot': 'Hands',
}, 22);
const TAULMARIL = () => item('Taulmaril the Heartseeker +5', {
  Power: 'Power (At-Will • Force, Lightning): Free Action. All damage dealt by Taulmaril is force and lightning damage. Another free action returns the damage to normal.',
  Weapon: 'Bow', Critical: '+5d6 damage', Enhancement: '+5 attack rolls and damage rolls', 'Magic Item Type': 'Weapon',
}, 28);
const SUNWRATH = () => item('Sunwrath +3', {
  Power: 'Power (Encounter • Fire): Minor Action. All damage dealt by this weapon is fire and radiant damage until the end of your current turn.',
  Weapon: 'Heavy Blade', Critical: '+3d6 damage', Enhancement: '+3 attack rolls and damage rolls', 'Magic Item Type': 'Weapon',
}, 15);
const DIVINE_REACH = () => item('Symbol of Divine Reach +1', {
  Property: 'When using this holy symbol to deliver a ranged or area prayer, add the symbol\'s enhancement bonus to the range. For example, a +3 symbol of divine reach would increase “area burst 5 within 10 squares” to “area burst 5 within 13 squares.”\nOn a critical hit you deal +1d10 damage instead of +1d6 with ranged and area attacks.',
  Critical: '+1d6 damage per plus', Enhancement: '+1 attack rolls and damage rolls', 'Magic Item Type': 'Holy Symbol',
});

function board(over: Partial<PcSetup>, monsterOver: Partial<MonsterSetup> = {}): Runner {
  const combatants: Array<PcSetup | MonsterSetup> = [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, abilities: AB, ...over }),
    monster('foe', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 400, ...monsterOver }),
  ];
  const setup: EncounterSetup = {
    seed: 42, battlefield: arena(12, 8), combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  r.untilTurn('hero');
  return r;
}

// ── 1. Master's Blade ──────────────────────────────────────────────────────────────────────────────────────────────

const BLADE: WeaponInfo = { name: 'Longsword', dieExpr: '1d8', groups: ['heavy blade'], properties: [], enhancement: 1, reach: 1, ranged: null, enchantmentName: "Master's Blade +1" };
const DAGGER: WeaponInfo = { name: 'Dagger', dieExpr: '1d4', groups: ['light blade'], properties: ['off-hand'], enhancement: 0, reach: 1, ranged: { normal: 5, long: 10 } };

const stanceCard = (id: string, label: string, ac: number): PowerDef => power({
  id, name: label, kind: 'utility', action: 'free', usage: { kind: 'atWill' }, keywords: ['martial', 'stance'],
  area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  effect: [{ kind: 'stance', label, modifiers: [] }, { kind: 'defenseBonus', value: ac, which: ['ac'], duration: 'stance', who: 'self' }],
});
const stancesUp = (r: Runner) => r.at('hero').conditions.filter(c => c.kind === 'stance').map(c => c.sourceLabel);
const acRiders = (r: Runner) => r.at('hero').conditions.filter(c => c.kind === 'defenseBonus').map(c => c.data?.value).sort();
const use = (r: Runner, powerId: string) => r.do({ type: 'UsePower', actorId: 'hero', powerId, targetIds: [] } as never);

function bladeBoard(): Runner {
  const daily = { ...MASTERS_BLADE().powers[0].def, id: 'mb-daily' };
  return board({ weapon: BLADE, powers: [daily, stanceCard('st-a', 'Alpha Stance', 1), stanceCard('st-b', 'Beta Stance', 2), stanceCard('st-c', 'Gamma Stance', 4)] });
}

describe("O-WEAPONS 1 — Master's Blade: two stances at once", () => {
  it('the daily compiles whole to the stance-slot grant bound to the item (no noted line left)', () => {
    const c = MASTERS_BLADE();
    assert.deepEqual(c.powers[0].def.effect, [{ kind: 'stanceSlots', slots: 2, item: "Master's Blade +1" }]);
    assert.deepEqual(noted(c), []);
  });

  it('without the daily a stance still ends the one before it (unchanged)', () => {
    const r = bladeBoard();
    use(r, 'st-a'); use(r, 'st-b');
    assert.deepEqual(stancesUp(r), ['Beta Stance']);
    assert.deepEqual(acRiders(r), [2], "Alpha's rider ended with Alpha");
  });

  it('after the daily two stances stay up, each with its own rider; a third ends the oldest', () => {
    const r = bladeBoard();
    use(r, 'mb-daily');
    use(r, 'st-a'); use(r, 'st-b');
    assert.deepEqual(stancesUp(r), ['Alpha Stance', 'Beta Stance']);
    assert.deepEqual(acRiders(r), [1, 2]);
    use(r, 'st-c');
    assert.deepEqual(stancesUp(r), ['Beta Stance', 'Gamma Stance'], 'Alpha (the oldest) ended');
    assert.deepEqual(acRiders(r), [2, 4], "only Alpha's rider ended");
    use(r, 'st-b');
    assert.deepEqual(stancesUp(r).sort(), ['Beta Stance', 'Gamma Stance'], 're-entering Beta leaves Beta as it is (S6), and Gamma stays');
  });

  it('putting the blade away drops back to one stance (the older ends, the newer and its rider stay)', () => {
    const r = bladeBoard();
    use(r, 'mb-daily');
    use(r, 'st-a'); use(r, 'st-b');
    r.do({ type: 'SwapWeapon', actorId: 'hero', weapon: DAGGER, offHand: null });
    assert.deepEqual(stancesUp(r), ['Beta Stance']);
    assert.deepEqual(acRiders(r), [2]);
    // With the dagger, a new stance ends Beta again (the cap is one while the blade is not held).
    use(r, 'st-c');
    assert.deepEqual(stancesUp(r), ['Gamma Stance']);
  });
});

// ── 2. Damage retyping with a scope ────────────────────────────────────────────────────────────────────────────────

const KI_FOCUS: WeaponInfo = { name: 'Ki Focus', dieExpr: '1d8', groups: [], properties: [], enhancement: 1, reach: 1, ranged: null, enchantmentName: 'Blazing Arc Ki Focus +1' };
const ORB_INFO: WeaponInfo = { name: 'Orb', dieExpr: '1d8', groups: [], properties: [], enhancement: 1, reach: 1, ranged: null, enchantmentName: 'Orb of Psychic Conversion +1' };
const meleeImpl = () => power({ id: 'm-impl', name: 'Five Storms', keywords: ['psionic', 'implement'], area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ref', bonus: 30, kind: 'melee', implement: true }, hit: [{ kind: 'damage', damage: { dice: '1d8', flat: 3, type: [] } }] });
const rangedImpl = () => power({ id: 'r-impl', name: 'Force Bolt', keywords: ['arcane', 'implement', 'force'], area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ref', bonus: 30, kind: 'ranged', implement: true }, hit: [{ kind: 'damage', damage: { dice: '1d8', flat: 3, type: ['force'] } }] });
const swing = () => power({ id: 'swing', name: 'Steel Strike', keywords: ['weapon'], area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ac', bonus: 30, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { weaponDice: 1, flat: 3, type: [] } }] });

function strike(r: Runner, powerId: string) {
  r.d20(15); r.die(8, 5);
  const ev = r.do({ type: 'UsePower', actorId: 'hero', powerId, targetIds: ['foe'] });
  return evs(ev, 'DamageApplied').find(d => d.targetId === 'foe')!;
}

describe('O-WEAPONS 2 — elemental ki focus: the at-will switch reaches the focus\'s melee attacks only', () => {
  it('compiles to a melee-scoped switch bound to the focus; the trigger is the switch, not a noted line', () => {
    const c = BLAZING_ARC();
    assert.deepEqual(c.powers[0].def.effect, [{ kind: 'damageRetype', to: 'fire', item: 'Blazing Arc Ki Focus +1', toggle: true, scope: { kinds: ['melee'] } }]);
    assert.equal(c.powers[0].def.trigger, undefined);
    assert.deepEqual(noted(c), []);
  });

  it('on: a melee implement attack through the focus is fire (the target resists 5 fire); a ranged one is not; off again', () => {
    const toggle = { ...BLAZING_ARC().powers[0].def, id: 'arc' };
    const r = board({ implement: KI_FOCUS, implementResolved: true, powers: [meleeImpl(), rangedImpl(), toggle] }, { powers: [], passives: { resist: [{ type: 'fire', value: 5 }] } } as never);
    use(r, 'arc');
    const melee = strike(r, 'm-impl');
    assert.deepEqual(melee.damageType, ['fire']);
    assert.equal(melee.intake.resisted, 5);
    r.endTurn(); r.untilTurn('hero');
    assert.deepEqual(strike(r, 'r-impl').damageType, ['force'], 'a ranged attack keeps its type');
    use(r, 'arc');
    r.endTurn(); r.untilTurn('hero');
    assert.deepEqual(strike(r, 'm-impl').damageType, [], 'switched off');
  });
});

describe('O-WEAPONS 2 — next-attack retypes (Orb of Psychic Conversion, Frost Gauntlets)', () => {
  it('the orb\'s encounter card covers the next attack through the orb only', () => {
    const c = ORB();
    assert.deepEqual(c.powers[0].def.effect, [{ kind: 'damageRetype', to: 'psychic', item: 'Orb of Psychic Conversion +1', scope: { next: true } }]);
    const card = { ...c.powers[0].def, id: 'orb' };
    const r = board({ implement: ORB_INFO, implementResolved: true, powers: [rangedImpl(), card] }, { powers: [] });
    use(r, 'orb');
    assert.deepEqual(strike(r, 'r-impl').damageType, ['psychic']);
    assert.equal(r.at('hero').conditions.some(x => x.data?.retype), true, 'spent when the next attack begins, not before');
    r.endTurn(); r.untilTurn('hero');
    assert.deepEqual(strike(r, 'r-impl').damageType, ['force'], 'the attack after it is untouched');
    assert.equal(r.at('hero').conditions.some(x => x.data?.retype), false);
  });

  it('Frost Gauntlets: the next melee attack (any weapon) is cold; the card\'s riders never land on the user', () => {
    const c = FROST_GAUNTLETS();
    const def = c.powers[0].def;
    // 0.8.353 (O-GEAR2): the riders are read now (the immobilize rides the attack; the extra cold is a standing bonus with
    // its milestone upgrade) — tests/combat/o-gear2-1106.test.ts walks them; here the 0.8.351 pins that still hold.
    const retype = def.effect.find(e => e.kind === 'damageRetype');
    assert.deepEqual(retype && { ...retype, scope: { ...retype.scope, onHit: undefined } }, { kind: 'damageRetype', to: 'cold', item: 'Frost Gauntlets', scope: { kinds: ['melee'], anyItem: true, next: true, onHit: undefined } });
    assert.equal(def.trigger, undefined);
    assert.deepEqual(noted(c), []);
    const r = board({ weapon: { name: 'Longsword', dieExpr: '1d8', groups: ['heavy blade'], properties: [], enhancement: 0, reach: 1, ranged: null }, powers: [swing(), { ...def, id: 'frost' }] });
    const hpBefore = r.at('hero').hp;
    use(r, 'frost');
    assert.equal(r.at('hero').hp, hpBefore, 'nothing lands on the user');
    assert.deepEqual(strike(r, 'swing').damageType, ['cold']);
    r.endTurn(); r.untilTurn('hero');
    // The retype was the one attack's; the next swing still carries the encounter's extra 5 cold (milestone: none today).
    const next = strike(r, 'swing');
    assert.equal(next.amount, 13, "1d8 (5) + 3, and the encounter's extra 5 cold");
  });
});

describe('O-WEAPONS 2 — the switches 0.8.348 did not read', () => {
  it('Taulmaril: a named weapon, two types', () => {
    assert.deepEqual(TAULMARIL().powers[0].def.effect, [{ kind: 'damageRetype', to: 'force', item: 'Taulmaril the Heartseeker +5', toggle: true, scope: { also: ['lightning'] } }]);
  });

  it('Sunwrath: fire and radiant until the end of the turn, then normal', () => {
    const def = { ...SUNWRATH().powers[0].def, id: 'sun' };
    assert.deepEqual(def.effect, [{ kind: 'damageRetype', to: 'fire', item: 'Sunwrath +3', scope: { also: ['radiant'], clock: 'turn' } }]);
    const sword: WeaponInfo = { name: 'Bastard Sword', dieExpr: '1d10', groups: ['heavy blade'], properties: [], enhancement: 3, reach: 1, ranged: null, enchantmentName: 'Sunwrath +3' };
    const r = board({ weapon: sword, powers: [swing(), def] });
    use(r, 'sun');
    assert.deepEqual(strike(r, 'swing').damageType.sort(), ['fire', 'radiant']);
    r.endTurn(); r.untilTurn('hero');
    assert.deepEqual(strike(r, 'swing').damageType, [], 'the turn is over');
  });
});

// ── 3. Symbol of Divine Reach: the crit clause; the range after a mid-fight swap ───────────────────────────────────

describe('O-WEAPONS 3 — Symbol of Divine Reach', () => {
  it('the crit clause compiles ("with ranged and area attacks" = an attack of either kind); nothing noted', () => {
    const c = DIVINE_REACH();
    assert.deepEqual(c.critAlternates, [{ expr: '1d10', when: { kind: 'attackType', any: ['ranged', 'area'] } }]);
    assert.deepEqual(noted(c), []);
  });

  it('a ranged prayer through the symbol crits for +1d10, a melee one for the printed +1d6', () => {
    const c = DIVINE_REACH();
    const symbol: WeaponInfo = { name: 'Holy Symbol', dieExpr: '1d8', groups: [], properties: [], enhancement: 1, reach: 1, ranged: null, enchantmentName: 'Symbol of Divine Reach +1', critDieExpr: c.critDieExpr ?? '1d6', critAlternates: c.critAlternates };
    const lance = power({ id: 'lance', name: 'Lance of Faith', keywords: ['divine', 'implement', 'radiant'], area: { kind: 'ranged', range: 5 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ref', bonus: 8, kind: 'ranged', implement: true }, hit: [{ kind: 'damage', damage: { dice: '1d8', flat: 2, type: ['radiant'] } }] });
    const smite = power({ id: 'smite', name: 'Sacred Flame Burst', keywords: ['divine', 'implement', 'radiant'], area: { kind: 'closeBurst', size: 3 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'ref', bonus: 8, kind: 'close', implement: true }, hit: [{ kind: 'damage', damage: { dice: '1d8', flat: 2, type: ['radiant'] } }] });
    // The foe stands 2 squares off: the ranged prayer provokes nothing.
    const r = board({ implement: symbol, implementResolved: true, powers: [lance, smite] }, { pos: { x: 4, y: 2, elev: 0 } });
    const critRoll = (powerId: string) => {
      r.d20(20);
      const ev = r.do({ type: 'UsePower', actorId: 'hero', powerId, targetIds: ['foe'] });
      return evs(ev, 'RollMade').map(x => x.expr).join(' | ');
    };
    const ranged = critRoll('lance');
    assert.match(ranged, /1d10/, `ranged: the alternate — ${ranged}`);
    r.endTurn(); r.untilTurn('hero');
    const close = critRoll('smite');
    assert.doesNotMatch(close, /1d10/, `a close burst is neither ranged nor area — ${close}`);
    assert.match(close, /1d6/, close);
  });

  it('a prayer stamped with its printed range follows the symbol through a mid-fight swap (both ways)', () => {
    const flags = ['implementRange:divine:3:Symbol of Divine Reach +3'];
    const area = { kind: 'ranged', range: 5 } as const;
    const lance = power({ id: 'lance', name: 'Lance of Faith', keywords: ['divine', 'implement', 'radiant'], area, heldAreaBase: area, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ref', bonus: 8, kind: 'ranged', implement: true }, hit: [{ kind: 'damage', damage: { dice: '1d8', type: ['radiant'] } }] });
    const plain: WeaponInfo = { name: 'Holy Symbol', dieExpr: '1d8', groups: [], properties: [], enhancement: 0, reach: 1, ranged: null };
    const reach3: WeaponInfo = { ...plain, enhancement: 3, enchantmentName: 'Symbol of Divine Reach +3' };
    const r = board({ implement: plain, implementResolved: true, powers: [lance], features: flags });
    const range = () => { const a = r.at('hero').powers.find(p => p.def.id === 'lance')!.def.area; return a.kind === 'ranged' ? a.range : -1; };
    assert.equal(range(), 5);
    r.do({ type: 'SwapWeapon', actorId: 'hero', weapon: r.at('hero').weapon, offHand: null, implement: reach3 });
    assert.equal(range(), 8, 'the symbol in hand: +3');
    r.do({ type: 'SwapWeapon', actorId: 'hero', weapon: r.at('hero').weapon, offHand: null, implement: plain });
    assert.equal(range(), 5, 'put away: printed range again');
  });

  it('Totemic Spear: a stamped "Melee spirit" card reaches 2 once the spear is drawn mid-fight', () => {
    const area = { kind: 'melee', reach: 1, origin: 'spirit' } as const;
    const card = power({ id: 'spirits', name: 'Haunting Spirits', keywords: ['primal', 'implement'], area, heldAreaBase: area, targets: { count: 'one', filter: 'creature' } });
    const spear: WeaponInfo = { name: 'Spear', dieExpr: '1d8', groups: ['spear'], properties: [], enhancement: 1, reach: 1, ranged: null, enchantmentName: 'Totemic Spear +1' };
    const r = board({ weapon: null, powers: [card], features: ['spiritReach:2:Totemic Spear +1'] });
    const reach = () => { const a = r.at('hero').powers.find(p => p.def.id === 'spirits')!.def.area; return a.kind === 'melee' ? a.reach : -1; };
    assert.equal(reach(), 1);
    r.do({ type: 'SwapWeapon', actorId: 'hero', weapon: spear, offHand: null });
    assert.equal(reach(), 2);
  });
});

// ── 2. The seat picks the type: a card's printed choice, an item's switch (the drawer) ─────────────────────────────

describe('O-WEAPONS 2 — the seat picks the damage type', () => {
  const breath = () => power({ id: 'breath', name: 'Dragon Breath', keywords: ['racial', 'implement'], area: { kind: 'closeBurst', size: 3 }, targets: { count: 'each', filter: 'enemy' },
    attack: { vs: 'ref', bonus: 30, kind: 'close' }, hit: [{ kind: 'damage', damage: { dice: '1d6', flat: 3, type: [] } }], effect: [{ kind: 'chooseDamageType', any: ['acid', 'cold', 'fire', 'lightning', 'poison'] }] });

  it('the view lists the choice; the pick sets the type; no pick = the first listed (as before)', async () => {
    const { view } = await import('../../src/combat/view.js');
    const r = board({ powers: [breath()] }, { powers: [] });
    const vp = view(r.state, 'party').combatants.find(c => c.id === 'hero')!.powers!.find(p => p.id === 'breath')!;
    assert.deepEqual(vp.damageTypes, ['acid', 'cold', 'fire', 'lightning', 'poison']);
    r.d20(15);
    const picked = r.do({ type: 'Attack', actorId: 'hero', powerId: 'breath', targetIds: ['foe'], options: { damageType: 'cold' } } as never);
    assert.deepEqual(evs(picked, 'DamageApplied').find(d => d.targetId === 'foe')!.damageType, ['cold']);
    r.endTurn(); r.untilTurn('hero');
    r.d20(15);
    const plain = r.do({ type: 'Attack', actorId: 'hero', powerId: 'breath', targetIds: ['foe'] } as never);
    assert.deepEqual(evs(plain, 'DamageApplied').find(d => d.targetId === 'foe')!.damageType, ['acid']);
  });

  it("an item's switch is on the card's view, and reads on once pressed", async () => {
    const { view } = await import('../../src/combat/view.js');
    const toggle = { ...BLAZING_ARC().powers[0].def, id: 'arc' };
    const r = board({ implement: KI_FOCUS, implementResolved: true, powers: [toggle] }, { powers: [] });
    const sw = () => view(r.state, 'party').combatants.find(c => c.id === 'hero')!.powers!.find(p => p.id === 'arc')!.retype;
    assert.deepEqual(sw(), { item: 'Blazing Arc Ki Focus +1', to: ['fire'], on: false });
    use(r, 'arc');
    assert.equal(sw()?.on, true);
  });
});
