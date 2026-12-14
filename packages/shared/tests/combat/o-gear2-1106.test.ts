/**
 * 0.8.353 — lane O-GEAR2 (OWED-0.8.351-after.md: the O-TRAITS and O-WEAPONS leftovers). Card texts are prod's / the local
 * compendium mirror's (read 2026-11-06):
 *   Bladestorm Technique (ID_FMP_CLASS_FEATURE_1907): "While wielding a rapier and an off-hand light blade, you gain a +1
 *     bonus to attack rolls and damage rolls with your rapier, and any rapier you use gains the high crit property."
 *   Frost Gauntlets (heroic, ID_FMP_MAGIC_ITEM_3377), Storm Gauntlets (3411), Caustic Gauntlets (3369), Holy Gauntlets (3399),
 *     Coercive Gauntlet (ID_CER_MAGIC_ITEM_7053), Gauntlets of the Ram (1001) — the texts in the item builders below.
 *   Hellfire Staff +1 (ID_FMP_MAGIC_ITEM_8454), Sun Shield (8976), Ghost Mask Ki Focus +1 (9137), Scabbard of Sacred Might
 *     (3885), Battle Standard of the Fiery Legion (3904).
 *   Guardian staff (ID_FMP_SUPERIOR_IMPLEMENT_109): "Energized (force)" — +2/+3/+4 damage with Force powers through it.
 *   Well of Death (ID_FMP_POWER_6954): "An ally within 5 squares of you can lose a healing surge to allow you to deal an
 *     additional 2d8 necrotic damage."
 *   Blood Is Life (ID_FMP_CLASS_FEATURE_3612): "Once during a short rest, an ally adjacent to you can willingly lose one
 *     healing surge to allow you to regain hit points equal to your bloodied value."
 *   Master's Blade +1 (ID_FMP_MAGIC_ITEM_6079): "… while you wield this weapon, you can have two stances active …".
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-gear2-1106.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileItem } from '../../src/combat/compileItemPower.js';
import { compileSurgeVariants } from '../../src/combat/compilePcPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import { view } from '../../src/combat/view.js';
import { wieldPairSentence, unarmedPropertySentence } from '../../src/combat/oTraitSentences.js';
import { applyWeaponPropertyGrants } from '../../src/combat/traitSentences.js';
import { superiorImplementModifiers } from '../../src/combat/superiorImplement.js';
import { stanceCapacity } from '../../src/combat/engine/stanceSlots.js';
import type { AbilityKey, Combatant, Decision, EncounterSetup, MonsterSetup, PcSetup, PowerDef, WeaponInfo } from '../../src/combat/types.js';
import { arena, encounter, evs, monster, pc, power, runner, type Runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 16, con: 12, dex: 16, int: 18, wis: 16, cha: 18 };
const item = (name: string, fields: Record<string, string>, level = 5) => compileItem({ id: name, name, level, category: 'item', hasBuilderRules: false, fields } as never, { level, abilities: AB } as never);
const noted = (c: ReturnType<typeof item>) => c.lines.filter(l => l.verdict === 'noted').map(l => l.note ?? l.text);

function board(over: Partial<PcSetup>, opts: { foe?: Partial<MonsterSetup>; others?: Array<PcSetup | MonsterSetup>; auto?: boolean; exploration?: boolean } = {}): Runner {
  const combatants: Array<PcSetup | MonsterSetup> = [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, abilities: AB, ...over }),
    monster('foe', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 400, ...opts.foe }),
    ...(opts.others ?? []),
  ];
  const setup: EncounterSetup = {
    seed: 42, battlefield: arena(14, 10), combatants, objects: [],
    options: { mode: 'delve', exploration: !!opts.exploration, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: opts.auto ?? true },
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  if (!opts.exploration) r.untilTurn('hero');
  return r;
}

const use = (r: Runner, powerId: string, targetIds: string[] = []) => r.do({ type: 'UsePower', actorId: 'hero', powerId, targetIds } as never);
const dealtTo = (ev: ReturnType<Runner['do']>, id = 'foe') => evs(ev, 'DamageApplied').filter(d => d.targetId === id).reduce((s, d) => s + d.amount, 0);

const swing = (over: Partial<PowerDef> = {}) => power({ id: 'swing', name: 'Steel Strike', keywords: ['weapon'], area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ac', bonus: 30, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { weaponDice: 1, flat: 3, type: [] } }], ...over });

// ── 1. Bladestorm Technique: the high crit follows every swap ──────────────────────────────────────────────────────────

const BLADESTORM = wieldPairSentence('While wielding a rapier and an off-hand light blade, you gain a +1 bonus to attack rolls and damage rolls with your rapier, and any rapier you use gains the high crit property.', 'Bladestorm Technique')!;
const RAPIER: WeaponInfo = { name: 'Rapier', dieExpr: '1d8', groups: ['light blade'], properties: [], enhancement: 0, reach: 1, ranged: null };
const DAGGER: WeaponInfo = { name: 'Dagger', dieExpr: '1d4', groups: ['light blade'], properties: ['off-hand', 'light thrown'], enhancement: 0, reach: 1, ranged: { normal: 5, long: 10 } };
const LONGSWORD: WeaponInfo = { name: 'Longsword', dieExpr: '1d8', groups: ['heavy blade'], properties: ['versatile'], enhancement: 0, reach: 1, ranged: null };
const swap = (r: Runner, weapon: WeaponInfo | null, offHand: WeaponInfo | null, implement?: WeaponInfo | null) =>
  r.do({ type: 'SwapWeapon', actorId: 'hero', weapon, offHand, ...(implement !== undefined ? { implement } : {}) } as never);

describe('O-GEAR2 1 — Bladestorm Technique: the high crit is read from the hands on every swap', () => {
  const stamped = (w: WeaponInfo, off: WeaponInfo | null): WeaponInfo => { const c = structuredClone(w); applyWeaponPropertyGrants(c, BLADESTORM.grants!, { weapon: c, offHand: off }); return c; };

  it('the drawer-stamped rapier records what the grant changed (handsGrantBase)', () => {
    const r = stamped(RAPIER, DAGGER);
    assert.equal(r.highCrit, true);
    assert.deepEqual(r.handsGrantBase, { highCrit: null, brutal: null, reach: 1, defensive: null, versatile: null, properties: [], ranged: null });
  });

  it('a swap that reaches the engine unstamped (rapier + dagger) gets the high crit; putting the dagger away takes it off', () => {
    const r = board({ weapon: RAPIER, offHand: null, weaponGrants: BLADESTORM.grants, modifiers: BLADESTORM.modifiers });
    assert.equal(r.at('hero').weapon?.highCrit, undefined, 'rapier alone at Start');
    const ev = swap(r, RAPIER, DAGGER);
    assert.equal(r.at('hero').weapon?.highCrit, true, 'rapier + an off-hand light blade');
    assert.ok(evs(ev, 'Note').some(n => /Rapier has high crit \(Bladestorm Technique\)/.test(n.text)), JSON.stringify(evs(ev, 'Note')));
    r.endTurn(); r.untilTurn('hero');
    // The drawer's own path: the setup stamped the rapier for rapier + dagger, then the seat put the dagger away.
    swap(r, stamped(RAPIER, DAGGER), null);
    assert.equal(r.at('hero').weapon?.highCrit, undefined, 'a stamped rapier alone loses it');
    assert.deepEqual(r.at('hero').weapon?.properties, []);
    r.endTurn(); r.untilTurn('hero');
    swap(r, RAPIER, LONGSWORD);
    assert.equal(r.at('hero').weapon?.highCrit, undefined, 'a longsword is no light blade');
  });

  it('a crit with rapier + dagger rolls the high-crit die; after the dagger is put away it does not', () => {
    const r = board({ weapon: RAPIER, offHand: null, weaponGrants: BLADESTORM.grants, modifiers: BLADESTORM.modifiers, powers: [swing()] });
    swap(r, RAPIER, DAGGER);
    r.d20(20); r.die(8, 6);
    const ev = use(r, 'swing', ['foe']);
    assert.equal(evs(ev, 'RollMade').filter(x => x.kind === 'critDice' && x.label === 'high crit').length, 1);
    r.endTurn(); r.untilTurn('hero');
    swap(r, RAPIER, null);
    r.d20(20);
    const ev2 = use(r, 'swing', ['foe']);
    assert.equal(evs(ev2, 'RollMade').filter(x => x.kind === 'critDice' && x.label === 'high crit').length, 0);
  });

  it('a combatant with no weapon grants keeps the very objects it was handed (no restamp, no note)', () => {
    const r = board({ weapon: RAPIER, offHand: null });
    const ev = swap(r, RAPIER, DAGGER);
    assert.equal(evs(ev, 'Note').filter(n => /hands changed/.test(n.text)).length, 0);
    assert.equal(r.at('hero').weapon?.highCrit, undefined);
  });
});

// ── 1b. Brutal and reach on the empty hand ────────────────────────────────────────────────────────────────────────────

describe('O-GEAR2 1 — brutal and reach on the unarmed hand', () => {
  it('the sentence reads as a grant on the empty hand (brutal N, reach)', () => {
    assert.deepEqual(unarmedPropertySentence('Your unarmed attack gains the brutal 2 weapon property.', 'X')?.grants, [{ source: 'X', weapons: ['unarmed'], property: 'brutal', value: 2 }]);
    assert.deepEqual(unarmedPropertySentence('Your unarmed attacks have the reach property.', 'X')?.grants, [{ source: 'X', weapons: ['unarmed'], property: 'reach' }]);
  });

  it('unarmedBrutal 2: the empty hand\'s 1 and 2 are rolled again', () => {
    const plain = board({ weapon: null, unarmedDie: '1d4', powers: [swing()] });
    plain.d20(15); plain.die(4, 1);
    assert.equal(dealtTo(use(plain, 'swing', ['foe'])), 1 + 3);
    const brutal = board({ weapon: null, unarmedDie: '1d4', unarmedBrutal: 2, powers: [swing()] });
    brutal.d20(15); brutal.die(4, 1, 2, 4);
    assert.equal(dealtTo(use(brutal, 'swing', ['foe'])), 4 + 3);
  });

  it('unarmedReach 2: an empty-handed melee weapon attack reaches 2 squares; a held weapon\'s own reach is unchanged', () => {
    const far = { foe: { pos: { x: 4, y: 2, elev: 0 } } };
    const plain = board({ weapon: null, unarmedDie: '1d4', powers: [swing()] }, far);
    assert.equal(plain.check({ type: 'UsePower', actorId: 'hero', powerId: 'swing', targetIds: ['foe'] } as never).legal, false);
    const reach = board({ weapon: null, unarmedDie: '1d4', unarmedReach: 2, powers: [swing()] }, far);
    assert.equal(reach.check({ type: 'UsePower', actorId: 'hero', powerId: 'swing', targetIds: ['foe'] } as never).legal, true);
    const armed = board({ weapon: LONGSWORD, unarmedReach: 2, powers: [swing()] }, far);
    assert.equal(armed.check({ type: 'UsePower', actorId: 'hero', powerId: 'swing', targetIds: ['foe'] } as never).legal, false);
  });
});

// ── 3. The gauntlets' riders ──────────────────────────────────────────────────────────────────────────────────────────

const gauntlet = (name: string, pow: string, level = 7) => item(name, { Power: pow, 'Magic Item Type': 'Hands Slot Item', 'Item Slot': 'Hands' }, level);
const FROST = () => gauntlet('Frost Gauntlets', "Power (Daily • Cold): Free Action. Use this power when you make a melee attack. Change the damage type dealt by that attack to cold. On a hit, the target is also slowed until the end of your next turn. Also, you deal an extra 1 cold damage on successful melee attacks until the end of the encounter.\rIf you've reached at least one milestone today, instead gain an extra 2 cold damage on successful melee attacks until the end of the encounter.");
const STORM = () => gauntlet('Storm Gauntlets', "Power (Daily • Thunder): Free Action. Use this power when you make a melee attack. Change the damage type dealt by that attack to thunder. On a hit, deal an extra 1d6 thunder damage. Also, deal an extra 1 thunder damage on successful melee attacks until the end of your next turn.\rIf you've reached at least one milestone today, instead deal an extra 2 thunder damage on successful melee attacks until the end of your next turn.");
const CAUSTIC = () => gauntlet('Caustic Gauntlets', "Power (Daily • Acid): Free Action. Use this power when you make a ranged attack. Change the damage type dealt by that attack to acid. Hit or miss, creatures adjacent to the target of the attack take 1d6 acid damage. Also, you deal an extra 1 acid damage on successful ranged attacks until the end of the encounter. \rIf you've reached at least one milestone today, instead deal an extra 2 acid damage on successful ranged attacks with the acid keyword until the end of the encounter.");
const HOLY = () => gauntlet('Holy Gauntlets', "Power (Daily • Radiant): Free Action. Use this power to change the damage type dealt by your next divine power to radiant. On a hit, deal an extra 1d6 radiant damage. If the power doesn't normally deal damage, no extra damage is dealt. Also, you deal an extra 1 radiant damage on successful attacks with the radiant keyword until the end of the encounter.\rIf you've reached at least one milestone today, instead deal an extra 2 radiant damage on successful attacks with the radiant keyword until the end of the encounter.");
const COERCIVE = () => gauntlet('Coercive Gauntlet', 'Power (Healing Surge • Psychic): Free Action. The next implement power you use that deals damage of a particular type deals psychic damage instead. If the attack is successful, you slide the target 3 squares. If the attack roll is a 1, you are dominated by the target creature until the end of your next turn.');
const RAM = () => item('Gauntlets of the Ram', { Property: 'Add 1 square to the distance of any push effect you create.', 'Magic Item Type': 'Hands Slot Item', 'Item Slot': 'Hands' }, 3);

const cardOf = (c: ReturnType<typeof item>, id: string): PowerDef => ({ ...c.powers[0].def, id });

describe('O-GEAR2 3 — the elemental and holy gauntlets: what the card says about THAT attack', () => {
  it('Frost, Storm, Caustic and Holy compile whole: no noted line left', () => {
    for (const c of [FROST(), STORM(), CAUSTIC(), HOLY()]) assert.deepEqual(noted(c), [], c.name);
  });

  it('Frost: the retyped swing slows the target; the next swing is not retyped and slows nothing; the extra 1 cold stays', () => {
    const r = board({ weapon: LONGSWORD, powers: [swing(), cardOf(FROST(), 'frost')] });
    use(r, 'frost');
    r.d20(15); r.die(8, 5);
    const ev = use(r, 'swing', ['foe']);
    assert.ok(r.at('foe').conditions.some(c => c.kind === 'slowed'), 'slowed');
    assert.equal(dealtTo(ev), 5 + 3 + 1);
    assert.deepEqual(evs(ev, 'DamageApplied')[0].damageType, ['cold']);
    assert.ok(!r.at('hero').conditions.some(c => c.kind === 'slowed'), 'nothing on the user');
    r.endTurn(); r.untilTurn('hero');
    r.at('foe').conditions = r.at('foe').conditions.filter(c => c.kind !== 'slowed');
    r.d20(15); r.die(8, 5);
    const ev2 = use(r, 'swing', ['foe']);
    assert.ok(!r.at('foe').conditions.some(c => c.kind === 'slowed'), 'the rider was the one attack\'s');
    assert.equal(dealtTo(ev2), 5 + 3 + 1, 'the extra 1 cold lasts the encounter');
  });

  it('the milestone upgrade: with a milestone today the extra is 2, not 1', () => {
    const r = board({ weapon: LONGSWORD, milestones: 1, powers: [swing(), cardOf(FROST(), 'frost')] });
    use(r, 'frost');
    r.d20(15); r.die(8, 5);
    assert.equal(dealtTo(use(r, 'swing', ['foe'])), 5 + 3 + 2);
  });

  it('Storm: a hit adds 1d6 thunder; a miss adds nothing', () => {
    const r = board({ weapon: LONGSWORD, powers: [swing(), cardOf(STORM(), 'storm')] });
    use(r, 'storm');
    r.d20(15); r.die(8, 5); r.die(6, 4);
    const ev = use(r, 'swing', ['foe']);
    assert.equal(dealtTo(ev), 5 + 3 + 1 + 4);
    const miss = board({ weapon: LONGSWORD, powers: [swing(), cardOf(STORM(), 'storm')] });
    use(miss, 'storm');
    miss.d20(1);
    assert.equal(dealtTo(use(miss, 'swing', ['foe'])), 0);
  });

  it('Caustic: hit or miss, the creatures adjacent to the target take 1d6 acid (a miss too)', () => {
    const bow: WeaponInfo = { name: 'Longbow', dieExpr: '1d10', groups: ['bow'], properties: [], enhancement: 0, reach: 1, ranged: { normal: 20, long: 40 }, twoHanded: true };
    const shot = power({ id: 'shot', name: 'Shot', keywords: ['weapon'], area: { kind: 'ranged', range: 20, weapon: true }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 30, kind: 'ranged', weapon: true }, hit: [{ kind: 'damage', damage: { weaponDice: 1, flat: 3, type: [] } }] });
    const r = board({ weapon: bow, pos: { x: 2, y: 2, elev: 0 }, powers: [shot, cardOf(CAUSTIC(), 'caustic')] }, {
      foe: { pos: { x: 8, y: 2, elev: 0 } }, others: [monster('pal', { pos: { x: 9, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 100 })],
    });
    use(r, 'caustic');
    r.d20(1); r.die(6, 4);
    const ev = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'shot', targetIds: ['foe'] } as never);
    assert.equal(dealtTo(ev, 'foe'), 0, 'the miss deals the target nothing');
    assert.equal(dealtTo(ev, 'pal'), 4, 'the creature beside it takes 1d6 acid');
  });

  it('Holy: a divine attack power gets +1d6 radiant on a hit; a divine power with no damage gets nothing', () => {
    const smite = power({ id: 'smite', name: 'Smite', keywords: ['divine', 'weapon'], area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 30, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { weaponDice: 1, flat: 3, type: [] } }] });
    const r = board({ weapon: LONGSWORD, powers: [smite, cardOf(HOLY(), 'holy')] });
    use(r, 'holy');
    r.d20(15); r.die(8, 5); r.die(6, 6);
    assert.equal(dealtTo(use(r, 'smite', ['foe'])), 5 + 3 + 6);
    const daze = power({ id: 'daze', name: 'Daze', keywords: ['divine', 'implement'], area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'will', bonus: 30, kind: 'ranged', implement: true }, hit: [{ kind: 'condition', condition: 'dazed', duration: 'eont' }] });
    const q = board({ weapon: LONGSWORD, powers: [daze, cardOf(HOLY(), 'holy')] });
    use(q, 'holy');
    q.d20(15);
    assert.equal(dealtTo(use(q, 'daze', ['foe'])), 0, 'no extra damage on a power that deals none');
  });

  it('Coercive: a hit with the implement power slides the target 3 (the user picks the square); the roll-of-1 domination stays by hand', () => {
    const c = COERCIVE();
    assert.ok(noted(c).some(n => /dominated by the target creature/.test(n) && /by hand/.test(n)));
    const def = c.powers[0].def;
    const retype = def.effect.find(e => e.kind === 'damageRetype');
    assert.deepEqual(retype?.kind === 'damageRetype' && retype.scope?.onHit, [{ kind: 'forcedMove', move: 'slide', squares: 3, who: 'target' }]);
    const bolt = power({ id: 'bolt', name: 'Bolt', keywords: ['arcane', 'implement', 'fire'], area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ref', bonus: 30, kind: 'ranged', implement: true }, hit: [{ kind: 'damage', damage: { dice: '1d6', flat: 2, type: ['fire'] } }] });
    const r = board({ weapon: LONGSWORD, powers: [bolt, { ...def, id: 'coerce', usage: { kind: 'atWill' } }] }, { foe: { pos: { x: 6, y: 2, elev: 0 } } });
    use(r, 'coerce');
    const before = { ...r.at('foe').pos };
    r.d20(15); r.die(6, 3);
    const ev = use(r, 'bolt', ['foe']);
    assert.deepEqual(evs(ev, 'DamageApplied')[0].damageType, ['psychic']);
    const moved = Math.max(Math.abs(r.at('foe').pos.x - before.x), Math.abs(r.at('foe').pos.y - before.y));
    assert.ok(moved >= 1 && moved <= 3, `slid ${moved}`);
  });

  it('Gauntlets of the Ram: +1 square to the user\'s pushes (a standing forced-distance bonus)', () => {
    const c = RAM();
    assert.deepEqual(noted(c), []);
    const mods = c.property?.modifiers ?? [];
    assert.deepEqual(mods.map(m => ({ applies: m.applies, value: m.value, forcedMoves: (m as { forcedMoves?: string[] }).forcedMoves })), [{ applies: 'forcedDistance', value: 1, forcedMoves: ['push'] }]);
  });
});

// ── 4. The switches' own End; Ghost Mask; the Scabbard; the Battle Standard; the wield rule ─────────────────────────

const HELLFIRE = () => item('Hellfire Staff +1', { Power: 'Power (At-Will • Fire): Minor Action. The staff sheds bright light in your square and each square within 5 squares of you, and melee and close attacks with the staff deal fire damage instead of their normal damage type and have the fire keyword. You can end this effect as a free action.', Weapon: 'Staff', Enhancement: '+1 attack rolls and damage rolls', 'Magic Item Type': 'Weapon' });
const SUN_SHIELD = () => item('Sun Shield', { Power: 'Power (At-Will • Radiant): Minor Action. The shield sheds bright light within 10 squares, and melee attacks made with the shield deal radiant damage instead of other damage types. You can end this effect as a minor action.', 'Magic Item Type': 'Arms Slot Item' }, 15);
const GHOST_MASK = () => item('Ghost Mask Ki Focus +1', { Power: 'Power (Encounter • Psychic): Free Action. Trigger: You make an attack that targets AC. Effect: The attack targets Will instead. All damage from the attack is psychic damage.', Critical: '+1d8 psychic damage', Enhancement: '+1 attack rolls and damage rolls', 'Magic Item Type': 'Ki Focus' });
const SCABBARD = () => item('Scabbard of Sacred Might', { Power: 'Power (Encounter • Radiant): Free Action. Use this power when you attack with the weapon most recently sheathed in the scabbard. The next attack you make with that weapon before the end of your next turn deals radiant damage instead of its normal damage.\rThe weapon must have been sheathed in the scabbard for the full duration of your last extended rest to gain this power.', 'Magic Item Type': 'Wondrous Item' });
const STANDARD = () => item('Battle Standard of the Fiery Legion', { Power: "Power (Encounter • Fire, Zone): Standard Action. When you plant the battle standard in your space or an adjacent square, it creates a zone in a close burst 10. You and each ally in the zone gain resist 10 fire and can choose to have any attack you make deal fire damage instead of its normal damage type.\rThis effect lasts until the end of the encounter or until the battle standard is removed from the ground. Any character in or adjacent to a battle standard's square can remove it from the ground as a standard action.", 'Magic Item Type': 'Wondrous Item' }, 13);

describe('O-GEAR2 4 — Hellfire Staff and Sun Shield end at their printed price', () => {
  it('compiles the end into the switch (free / minor)', () => {
    const h = HELLFIRE().powers[0].def.effect.find(e => e.kind === 'damageRetype');
    const s = SUN_SHIELD().powers[0].def.effect.find(e => e.kind === 'damageRetype');
    assert.equal(h?.kind === 'damageRetype' && h.scope?.endAs, 'free');
    assert.equal(s?.kind === 'damageRetype' && s.scope?.endAs, 'minor');
  });

  it('the view offers End (free) to the owner; EndEffect ends it without a minor action; the staff deals its own damage again', () => {
    const staff: WeaponInfo = { name: 'Quarterstaff', dieExpr: '1d8', groups: ['staff'], properties: [], enhancement: 1, reach: 1, ranged: null, enchantmentName: 'Hellfire Staff +1' };
    const r = board({ weapon: staff, powers: [swing(), cardOf(HELLFIRE(), 'hellfire')] });
    use(r, 'hellfire');
    const on = r.at('hero').conditions.find(c => c.data?.retype);
    assert.ok(on);
    const mine = view(r.state, 'party').combatants.find(c => c.id === 'hero')!.conditions.find(c => c.id === on!.id);
    assert.equal((mine as { canEnd?: string }).canEnd, 'free');
    const theirs = view(r.state, 'enemy').combatants.find(c => c.id === 'hero')?.conditions.find(c => c.id === on!.id);
    assert.equal((theirs as { canEnd?: string } | undefined)?.canEnd, undefined, 'not the other side\'s control');
    const minorBefore = r.at('hero').actions.minor;
    r.do({ type: 'EndEffect', actorId: 'hero', effectId: on!.id } as never);
    assert.equal(r.at('hero').conditions.some(c => c.data?.retype), false);
    assert.equal(r.at('hero').actions.minor, minorBefore, 'free');
    r.d20(15); r.die(8, 5);
    assert.deepEqual(evs(use(r, 'swing', ['foe']), 'DamageApplied')[0].damageType, []);
  });
});

describe('O-GEAR2 4 — Ghost Mask Ki Focus: an attack against AC goes against Will, psychic', () => {
  it('compiles whole', () => {
    assert.deepEqual(noted(GHOST_MASK()), []);
  });

  it('the next attack against AC is rolled against Will and deals psychic; an attack against Reflex is not touched', () => {
    const r = board({ weapon: LONGSWORD, powers: [swing({ attack: { vs: 'ac', bonus: 10, kind: 'melee', weapon: true } }), cardOf(GHOST_MASK(), 'mask')] }, { foe: { defenses: { ac: 30, fort: 30, ref: 30, will: 12 } } as never });
    use(r, 'mask');
    r.d20(5); r.die(8, 5);
    const ev = use(r, 'swing', ['foe']);
    assert.equal(dealtTo(ev) > 0, true, '15 vs Will 12 hits (it would miss AC 30)');
    assert.deepEqual(evs(ev, 'DamageApplied')[0].damageType, ['psychic']);
    r.endTurn(); r.untilTurn('hero');
    r.d20(5);
    assert.equal(dealtTo(use(r, 'swing', ['foe'])), 0, 'spent: the next swing is against AC 30 again');
  });
});

describe('O-GEAR2 4 — Scabbard of Sacred Might and the Battle Standard', () => {
  it('Scabbard: the next weapon attack before the end of the next turn is radiant; which weapon is by hand', () => {
    const c = SCABBARD();
    const e = c.powers[0].def.effect.find(x => x.kind === 'damageRetype');
    assert.deepEqual(e, { kind: 'damageRetype', to: 'radiant', item: 'Scabbard of Sacred Might', scope: { keywords: ['weapon'], anyItem: true, next: true, clock: 'nextTurn' } });
    assert.ok(noted(c).some(n => /scabbard's weapon is not tracked/.test(n)));
    const r = board({ weapon: LONGSWORD, powers: [swing(), cardOf(c, 'scabbard')] });
    use(r, 'scabbard');
    r.d20(15); r.die(8, 5);
    assert.deepEqual(evs(use(r, 'swing', ['foe']), 'DamageApplied')[0].damageType, ['radiant']);
  });

  it('Battle Standard: the zone gives resist 10 fire for the encounter, and the fire damage is each creature\'s choice (by hand)', () => {
    const c = STANDARD();
    const zone = c.powers[0].def.effect.find(e => e.kind === 'zone');
    assert.equal(zone?.kind === 'zone' && zone.duration, 'encounter');
    assert.deepEqual(zone?.kind === 'zone' && zone.effects.whileInside, [{ kind: 'resist', value: 10, type: 'fire', duration: 'encounter' }]);
    assert.ok(noted(c).some(n => /may choose to have an attack deal fire damage instead — by hand/.test(n)));
  });
});

describe('O-GEAR2 4 — "while you wield": held in a hand (RC p.270, Weapons: you wield what you hold)', () => {
  const blade: WeaponInfo = { ...LONGSWORD, enchantmentName: "Master's Blade +1" };
  const withGrant = (c: Combatant): Combatant => ({ ...c, conditions: [...c.conditions, { id: 'g', kind: 'custom', sourceId: c.id, duration: { kind: 'encounter' }, data: { stanceSlots: { slots: 2, item: "Master's Blade +1" } } } as never] });
  it('in the main hand or the off hand it counts; stowed (out of both hands) it does not', () => {
    const r = board({ weapon: blade, offHand: null });
    assert.equal(stanceCapacity(withGrant(r.at('hero'))), 2, 'main hand');
    assert.equal(stanceCapacity(withGrant({ ...r.at('hero'), weapon: DAGGER, offHand: blade })), 2, 'off hand');
    assert.equal(stanceCapacity(withGrant({ ...r.at('hero'), weapon: DAGGER, offHand: null })), 1, 'stowed');
  });
});

// ── 5. A superior implement's properties follow the implement in hand ───────────────────────────────────────────────

describe('O-GEAR2 5 — Guardian staff: Energized rides implement attacks THROUGH the staff, and follows a swap', () => {
  const GUARDIAN: WeaponInfo = { name: 'Guardian staff', dieExpr: '1d8', groups: ['staff'], properties: ['energized (force)', 'shielding'], enhancement: 0, reach: 1, ranged: null };
  const ORB: WeaponInfo = { name: 'Orb Implement', dieExpr: '1d4', groups: ['orb'], properties: [], enhancement: 0, reach: 1, ranged: null };
  const orb = power({ id: 'orb', name: 'Force Orb', keywords: ['arcane', 'force', 'implement'], area: { kind: 'ranged', range: 20 }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ref', bonus: 30, kind: 'ranged', implement: true }, hit: [{ kind: 'damage', damage: { dice: '2d8+4', type: ['force'] } }] });
  const fire = power({ id: 'fire', name: 'Scorching Burst', keywords: ['arcane', 'fire', 'implement'], area: { kind: 'ranged', range: 20 }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ref', bonus: 30, kind: 'ranged', implement: true }, hit: [{ kind: 'damage', damage: { dice: '1d8+4', type: ['fire'] } }] });

  it('the modifiers mirror the sheet\'s workup (powerMath): Energized +2/+3/+4, Deadly, Accurate, Unerring', () => {
    const m = superiorImplementModifiers('Guardian staff', ['energized (force)', 'shielding'], 5);
    assert.equal(m.length, 1);
    assert.equal(m[0].value, 2);
    assert.equal(superiorImplementModifiers('Guardian staff', ['energized (force)'], 11)[0].value, 3);
    assert.equal(superiorImplementModifiers('Guardian staff', ['energized (force)'], 21)[0].value, 4);
    assert.deepEqual(superiorImplementModifiers('Deadly orb', ['deadly', 'accurate', 'unerring'], 12).map(x => [x.applies, x.value]), [['damage', 2], ['attack', 1], ['attack', 1]]);
  });

  it('+2 on a Force power through the staff; nothing on a Fire power; swapped to an orb: nothing; swapped back: +2', () => {
    const r = board({ level: 5, weapon: null, implement: GUARDIAN, implementResolved: true, modifiers: superiorImplementModifiers('Guardian staff', GUARDIAN.properties, 5), powers: [orb, fire] }, { foe: { pos: { x: 8, y: 2, elev: 0 } } });
    r.d20(15); r.die(8, 3, 3);
    assert.equal(dealtTo(use(r, 'orb', ['foe'])), 3 + 3 + 4 + 2);
    r.endTurn(); r.untilTurn('hero');
    r.d20(15); r.die(8, 3);
    assert.equal(dealtTo(use(r, 'fire', ['foe'])), 3 + 4, 'a Fire power gets nothing');
    r.endTurn(); r.untilTurn('hero');
    swap(r, null, null, ORB);
    r.d20(15); r.die(8, 3, 3);
    assert.equal(dealtTo(use(r, 'orb', ['foe'])), 3 + 3 + 4, 'through the orb: no Energized');
    r.endTurn(); r.untilTurn('hero');
    swap(r, null, null, GUARDIAN);
    r.d20(15); r.die(8, 3, 3);
    assert.equal(dealtTo(use(r, 'orb', ['foe'])), 3 + 3 + 4 + 2, 'the staff again');
  });
});

// ── 5b. Well of Death: any willing ally in range pays ────────────────────────────────────────────────────────────────

describe('O-GEAR2 5 — Well of Death: the allies in 5 with a surge are asked nearest first; a keep asks the next', () => {
  const WOD = {
    id: 'wod', name: 'Well of Death', usage: 'Encounter', usageRaw: 'Encounter', actionType: 'Standard Action', attackType: 'Ranged',
    rangeLine: 'Ranged 10', keywords: ['Arcane', 'Implement', 'Necrotic'], className: null, level: 5, target: 'One creature',
    attackLine: 'Charisma vs. Will', hitLine: '2d8 + Charisma modifier necrotic damage.', missLine: 'Half damage.', type: 'Attack',
    effectLine: 'An ally within 5 squares of you can lose a healing surge to allow you to deal an additional 2d8 necrotic damage.',
    computedAttackBonus: 30, computedDamageExpression: null, targetDefense: 'Will',
  } as never;
  const sibling = () => compileSurgeVariants(WOD, { level: 5, abilities: AB, weaponDieExpr: '1d8' } as never)[0].def;
  const windows = (r: Runner) => r.state.pendingDecisions.filter((d): d is Extract<Decision, { kind: 'chooseEffect' }> => d.kind === 'chooseEffect');
  const party = (aSurges: number, bSurges: number) => [
    pc('ana', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 0, controller: 'player:u1', surges: aSurges }),
    pc('bo', { pos: { x: 2, y: 6, elev: 0 }, initiativeBonus: 0, controller: 'player:u2', surges: bSurges }),
  ];

  it('ana (nearest) keeps; bo is asked and loses one: the 2d8 lands', () => {
    const def = sibling();
    const r = board({ powers: [def] }, { foe: { pos: { x: 6, y: 2, elev: 0 }, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } } as never, others: party(4, 3), auto: false });
    r.d20(15); r.die(8, 3, 3, 5, 5);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: def.id, targetIds: ['foe'] } as never);
    const first = windows(r)[0];
    assert.equal(first.forId, 'ana');
    r.do({ type: 'ChooseEffect', actorId: 'ana', decisionId: first.id, option: '1' } as never);
    assert.equal(r.at('ana').surges, 4, 'kept');
    const second = windows(r)[0];
    assert.equal(second?.forId, 'bo', 'the next ally is asked');
    const after = r.do({ type: 'ChooseEffect', actorId: 'bo', decisionId: second.id, option: '0' } as never);
    assert.equal(r.at('bo').surges, 2, 'bo paid');
    assert.equal(dealtTo(after), 3 + 3 + 4 + 5 + 5);
  });

  it('the nearest ally with NO surge is skipped (it is never asked); both keeping = the printed attack', () => {
    const def = sibling();
    const r = board({ powers: [def] }, { foe: { pos: { x: 6, y: 2, elev: 0 }, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } } as never, others: party(0, 3), auto: false });
    r.d20(15); r.die(8, 3, 3);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: def.id, targetIds: ['foe'] } as never);
    const w = windows(r)[0];
    assert.equal(w.forId, 'bo');
    const after = r.do({ type: 'ChooseEffect', actorId: 'bo', decisionId: w.id, option: '1' } as never);
    assert.equal(r.at('bo').surges, 3);
    assert.equal(windows(r).length, 0, 'nobody else to ask');
    assert.equal(dealtTo(after), 3 + 3 + 4);
  });
});

// ── 2. Blood Is Life: "an ally adjacent to you" ──────────────────────────────────────────────────────────────────────

describe('O-GEAR2 2 — Blood Is Life asks only an ally adjacent to the vampire', () => {
  function rest(allyAt: { x: number; y: number }, controller = 'brain'): Runner {
    const r = runner(encounter({
      battlefield: arena(14, 14),
      combatants: [
        pc('vamp', { pos: { x: 2, y: 2, elev: 0 }, className: 'vampire', maxHp: 40, hp: 10, surges: 2, surgeValue: 10, features: ['bloodIsLife'], controller: 'host' }),
        pc('bot', { pos: { ...allyAt, elev: 0 }, controller, surges: 5 }),
      ],
      options: { exploration: true, autoPlayerReactions: true },
    }));
    r.start();
    return r;
  }

  it('adjacent: the gift lands', () => {
    const r = rest({ x: 3, y: 3 });
    r.do({ type: 'ShortRest', actorId: 'host' });
    assert.equal(r.at('bot').surges, 4);
    assert.equal(r.at('vamp').hp, 30);
  });

  it('two squares away: nobody gives, and the log says who is not adjacent', () => {
    const r = rest({ x: 4, y: 2 });
    const ev = r.do({ type: 'ShortRest', actorId: 'host' });
    assert.equal(r.at('bot').surges, 5);
    assert.equal(r.at('vamp').hp, 10);
    assert.ok(evs(ev, 'Note').some(n => /no ally adjacent to vamp has a healing surge to give \(bot is not adjacent\)/.test(n.text)), JSON.stringify(evs(ev, 'Note').map(n => n.text)));
  });
});

// ── 6. The damage-type pick: a Special line that chooses at each use ───────────────────────────────────────────────

describe('O-GEAR2 6 — Elemental Spirits: "Choose cold, fire, lightning, or thunder whenever you use this power"', () => {
  const ES = {
    id: 'es', name: 'Elemental Spirits', usage: 'At-Will', usageRaw: 'At-Will', actionType: 'Standard Action', attackType: 'Ranged weapon',
    keywords: ['Primal', 'Weapon'], className: 'Seeker', level: 1, target: 'One creature', type: 'Attack',
    attackLine: 'Wisdom vs. AC', hitLine: '1[W] + Wisdom modifier damage of the chosen type.', missLine: null, effectLine: null,
    specialLine: 'Choose cold, fire, lightning, or thunder whenever you use this power. Your choice determines the power\'s damage type.',
    computedAttackBonus: 30, computedDamageExpression: null, targetDefense: 'AC',
  } as never;
  it('the card carries the choice (the Targets panel\'s pick), nothing noted for the sentence', async () => {
    const { compilePcPower } = await import('../../src/combat/compilePcPower.js');
    const { damageTypeChoiceView } = await import('../../src/combat/viewRetype.js');
    const out = compilePcPower(ES, { level: 1, abilities: AB, weaponDieExpr: '1d10' } as never);
    assert.deepEqual(damageTypeChoiceView(out.def), { damageTypes: ['cold', 'fire', 'lightning', 'thunder'] });
    assert.ok(!out.notAutomated.some(n => /choose cold/i.test(n)), JSON.stringify(out.notAutomated));
  });
});
