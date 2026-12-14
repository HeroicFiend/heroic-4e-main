/**
 * 0.8.353 — lane T-WEAPONLINE: a power card's "Weapon:" line, read or NOTED (bUzuAMIr7LobPZU4Lo8V: Storm of Blows
 * rolled 2d4+9 with the reporter's Glaive where the card says 2d4+11).
 *
 * PRINTED TEXT (prod compendium, https://heroic4e.com/api/entries/<id>, read 2026-11-06)
 *   Storm of Blows (4c5369af-…, Fighter Attack 13) " Weapon": "If you're wielding a heavy blade or a light blade, you gain a
 *     bonus to the damage roll equal to your Dexterity modifier."
 *   Crushing Blow (1474d67e-…, Fighter Attack 3) " Weapon": "If you're wielding an axe, a hammer, or a mace, you gain a bonus to
 *     the damage roll equal to your Constitution modifier."
 *   Anvil of Doom (a22ee0d9-…, Fighter Attack 13) Hit "2[W] + Strength modifier damage, and the target is dazed until the end of
 *     your next turn." " Weapon": "If you're wielding a hammer or a mace, the target is stunned instead of dazed."
 *   Unerring Blow (1e331494-…, Fighter Attack 15) "Weapon": "If you're wielding a light blade, heavy blade or a spear, you gain a
 *     bonus to the attack roll equal to your Dexterity modifier."
 *   Earthquake Smash (d40f88c5-…, Fighter Attack 25) " Weapon": "If you're wielding an axe, a hammer, or a mace, the primary
 *     attack deals extra damage equal to your Constitution modifier."
 *   Fangs of Steel (4bf2f78f-…, Fighter Attack 23) " Weapon" and "  Weapon": the same Dexterity damage sentence, once per stage.
 *   Warning Strike (721926ba-…, Cleric Attack 7) " Weapon": "If you're wielding a simple weapon, the attack deals 1d6 extra damage."
 *   Cage of Chains (f36a48d7-…, Fighter Attack 23) " Weapon": "If you're wielding a flail and are adjacent to the target at the
 *     end of your turn, the target is restrained until the start of your next turn."
 *   Glaive (113b8d4b-…): Group "Heavy Blade, Polearm". Halberd: Group "Axe, Polearm".
 *
 * Run: node --import tsx --test packages/shared/tests/combat/t-weaponline-1106.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, stageLinesFrom, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import type { AbilityKey, EncounterSetup, MonsterSetup, PcSetup, PowerDef, WeaponInfo } from '../../src/combat/types.js';
import { arena, evs, longsword, mba, monster, pc, runner, type Runner } from './harness.js';

const FIGHTER: Record<AbilityKey, number> = { str: 21, con: 16, dex: 14, int: 12, wis: 16, cha: 11 }; // Dex +2, Con +3
const ctx = { level: 15, abilities: FIGHTER, weaponDieExpr: '2d4' };
const GLAIVE: WeaponInfo = { name: 'Glaive', dieExpr: '2d4', groups: ['heavy blade', 'polearm'], highCrit: true, twoHanded: true, properties: ['reach'], enhancement: 4, proficiency: 2 } as WeaponInfo;
const HALBERD: WeaponInfo = { name: 'Halberd', dieExpr: '1d10', groups: ['axe', 'polearm'], twoHanded: true, properties: ['reach'], enhancement: 0, proficiency: 2 } as WeaponInfo;
const WARHAMMER: WeaponInfo = { name: 'Warhammer', dieExpr: '1d10', groups: ['hammer'], properties: ['versatile'], enhancement: 0, proficiency: 2 } as WeaponInfo;

function card(over: Partial<PcPowerInput> & { name: string }): PcPowerInput {
  return {
    id: over.id ?? over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: over.name, usage: over.usage ?? 'Encounter', usageRaw: null, actionType: 'Standard Action',
    attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: ['Martial', 'Weapon'], className: 'Fighter', level: over.level ?? 1,
    target: 'One creature', attackLine: 'Strength vs. AC', hitLine: over.hitLine ?? '2[W] + Strength modifier damage.', missLine: null, effectLine: null,
    triggerLine: null, specialLine: null, requirementLine: null, sustainLine: null,
    secondaryAttackLine: null, secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null,
    computedAttackBonus: 25, computedDamageExpression: null, targetDefense: 'AC', type: 'Attack',
    ...over,
  } as PcPowerInput;
}
const STORM_WEAPON = "If you're wielding a heavy blade or a light blade, you gain a bonus to the damage roll equal to your Dexterity modifier.";
const CRUSHING_WEAPON = "If you're wielding an axe, a hammer, or a mace, you gain a bonus to the damage roll equal to your Constitution modifier.";
// Storm of Blows without its Effect line (the shift/repeat chain is T-FIGHTER15's, pinned there): the Weapon line is what is tested.
/** Only the Weapon lines of a card's fields (a whole `stageLinesFrom` spread would blank the stage lines a test sets). */
const wl = (f: Record<string, string>) => { const s = stageLinesFrom(f); return { weaponLine: s.weaponLine, secondaryWeaponLine: s.secondaryWeaponLine }; };
const storm = (usage = 'Encounter') => compilePcPower(card({ id: 'storm', name: 'Storm of Blows', level: 13, usage, hitLine: '1[W] + Strength modifier damage.', ...wl({ ' Weapon': STORM_WEAPON }) }), ctx);
const crushing = (usage = 'Encounter') => compilePcPower(card({ id: 'crushing', name: 'Crushing Blow', level: 3, usage, hitLine: '2[W] + Strength modifier damage', ...wl({ ' Weapon': CRUSHING_WEAPON }) }), ctx);
const anvil = () => compilePcPower(card({ id: 'anvil', name: 'Anvil of Doom', level: 13, hitLine: '2[W] + Strength modifier damage, and the target is dazed until the end of your next turn.',
  ...wl({ ' Weapon': "If you're wielding a hammer or a mace, the target is stunned instead of dazed." }) }), ctx);

const FOE = { maxHp: 400, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } };
function board(heroOver: Partial<PcSetup>): { r: Runner; setup: EncounterSetup } {
  const combatants: Array<PcSetup | MonsterSetup> = [
    pc('hero', { pos: { x: 5, y: 5, elev: 0 }, level: 15, maxHp: 100, abilities: FIGHTER, initiativeBonus: 10, ...heroOver, powers: [...(heroOver.powers ?? []), mba(25, '2d4+9')] }),
    monster('m', { ...FOE, initiativeBonus: -5, pos: { x: 6, y: 5, elev: 0 }, controller: 'host' }),
  ];
  const setup: EncounterSetup = {
    seed: 42, battlefield: arena(12, 12), combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
  };
  return { r: runner(createEncounter(structuredClone(setup))), setup };
}
function replayOk(b: { r: Runner; setup: EncounterSetup }): void {
  const rep = replayEvents(b.setup, b.r.log, b.r.state.rngLog);
  assert.deepEqual(rep.state, b.r.state);
}
/** The Weapon-line term on the hero's damage bonuses since log index `from`. */
const weaponTerms = (r: Runner, from = 0) => evs(r.log.slice(from), 'RollMade').filter(x => x.combatantId === 'hero' && (x.kind === 'damageBonus' || x.kind === 'd20'))
  .flatMap(x => x.breakdown.filter(t => /\(Weapon\)$/.test(t.label)).map(t => [x.kind, t.label, t.value]));
function swing(r: Runner, powerId: string): number {
  const from = r.log.length;
  r.d20(15);
  r.do({ type: 'Attack', actorId: 'hero', powerId, targetIds: ['m'] });
  return from;
}

// ── 1. the line reaches the compiler ──────────────────────────────────────────────────────────────────────────────────────

describe('T-WEAPONLINE 1 — the compendium\'s " Weapon" key reaches the compiler', () => {
  it('stageLinesFrom picks "Weapon", " Weapon" and the secondary stage\'s "  Weapon"', () => {
    assert.equal(stageLinesFrom({ ' Weapon': STORM_WEAPON }).weaponLine, STORM_WEAPON);
    assert.equal(stageLinesFrom({ Weapon: STORM_WEAPON }).weaponLine, STORM_WEAPON);
    const both = stageLinesFrom({ ' Weapon': 'a', '  Weapon': 'b' });
    assert.deepEqual([both.weaponLine, both.secondaryWeaponLine], ['a', 'b']);
  });

  it('Storm of Blows compiles a Dexterity damage bonus gated on this power and a heavy or light blade in hand — nothing noted', () => {
    const c = storm();
    assert.deepEqual(c.notAutomated.filter(n => /^Weapon:/.test(n)), []);
    assert.deepEqual(c.modifiers, [{
      id: 'weaponLine:storm:primary:0', source: 'Storm of Blows (Weapon)', applies: 'damage', type: 'untyped', value: 2,
      predicate: { kind: 'and', all: [{ kind: 'power.name', any: ['storm of blows'] }, { kind: 'weaponGroup', any: ['heavy blade', 'light blade'] }] },
    }]);
  });
});

// ── 2. Storm of Blows at the roll ─────────────────────────────────────────────────────────────────────────────────────────

describe('T-WEAPONLINE 2 — Storm of Blows adds the Dexterity modifier to its damage with a heavy or light blade', () => {
  const run = (weapon: WeaponInfo) => {
    const c = storm();
    const b = board({ weapon, powers: [c.def], modifiers: c.modifiers });
    b.r.start();
    const from = swing(b.r, 'storm');
    return { b, terms: weaponTerms(b.r, from) };
  };
  it('a longsword (heavy blade): +2', () => {
    const { b, terms } = run(longsword);
    assert.deepEqual(terms, [['damageBonus', 'Storm of Blows (Weapon)', 2]]);
    replayOk(b);
  });
  it('the Glaive from the report: +2 — the Glaive is a heavy blade as well as a polearm (prod Group "Heavy Blade, Polearm")', () => {
    assert.deepEqual(run(GLAIVE).terms, [['damageBonus', 'Storm of Blows (Weapon)', 2]]);
  });
  it('a halberd (axe, polearm): no bonus, and nothing noted — the line was read, the weapon does not qualify', () => {
    assert.deepEqual(run(HALBERD).terms, []);
    assert.deepEqual(storm().notAutomated.filter(n => /^Weapon:/.test(n)), []);
  });
});

// ── 3. a hammer rider ─────────────────────────────────────────────────────────────────────────────────────────────────────

describe('T-WEAPONLINE 3 — hammer riders: Anvil of Doom stuns instead of dazing; Crushing Blow adds Constitution', () => {
  const conditionOn = (weapon: WeaponInfo) => {
    const c = anvil();
    const b = board({ weapon, powers: [c.def] });
    b.r.start();
    swing(b.r, 'anvil');
    return evs(b.r.log, 'ConditionApplied').filter(x => x.targetId === 'm').map(x => x.kind);
  };
  it('compiles the Hit line\'s daze as a `when` on a hammer or mace (stunned), else dazed', () => {
    const c = anvil();
    assert.deepEqual(c.notAutomated.filter(n => /^Weapon:/.test(n)), []);
    assert.deepEqual(c.def.hit[1], { kind: 'when', predicate: { kind: 'weaponGroup', any: ['hammer', 'mace'] },
      then: [{ kind: 'condition', condition: 'stunned', duration: 'eont', who: 'target' }], else: [{ kind: 'condition', condition: 'dazed', duration: 'eont', who: 'target' }] });
  });
  it('with a warhammer the target is stunned, not dazed', () => { assert.deepEqual(conditionOn(WARHAMMER), ['stunned']); });
  it('with a longsword the target is dazed', () => { assert.deepEqual(conditionOn(longsword), ['dazed']); });
  it('Crushing Blow with a warhammer: +3 (Constitution) on the damage', () => {
    const c = crushing();
    const b = board({ weapon: WARHAMMER, powers: [c.def], modifiers: c.modifiers });
    b.r.start();
    assert.deepEqual(weaponTerms(b.r, swing(b.r, 'crushing')), [['damageBonus', 'Crushing Blow (Weapon)', 3]]);
  });
});

// ── 4. a swap mid-fight ───────────────────────────────────────────────────────────────────────────────────────────────────

describe('T-WEAPONLINE 4 — the weapon in hand is read at each roll: a swap mid-fight takes the bonus away and brings it back', () => {
  it('Crushing Blow (as an at-will here, to swing it three turns running): longsword none → warhammer +3 → longsword none', () => {
    const c = crushing('At-Will');
    const b = board({ weapon: longsword, powers: [c.def], modifiers: c.modifiers });
    const r = b.r;
    r.start();
    assert.deepEqual(weaponTerms(r, swing(r, 'crushing')), [], 'longsword: no bonus');
    r.endTurn(); r.untilTurn('hero');
    r.do({ type: 'SwapWeapon', actorId: 'hero', weapon: WARHAMMER, offHand: null });
    assert.deepEqual(weaponTerms(r, swing(r, 'crushing')), [['damageBonus', 'Crushing Blow (Weapon)', 3]], 'warhammer: +3');
    r.endTurn(); r.untilTurn('hero');
    r.do({ type: 'SwapWeapon', actorId: 'hero', weapon: longsword, offHand: null });
    assert.deepEqual(weaponTerms(r, swing(r, 'crushing')), [], 'back to the longsword: no bonus');
    replayOk(b);
  });
});

// ── 5. the rest of the family, and what stays NOTED ─────────────────────────────────────────────────────────────────────

describe('T-WEAPONLINE 5 — attack bonuses, stages, and the lines that stay NOTED', () => {
  it('Unerring Blow ("Weapon" key): +2 to the attack roll with a longsword', () => {
    const c = compilePcPower(card({ id: 'unerring', name: 'Unerring Blow', level: 15, usage: 'Daily', attackLine: 'Strength vs. Reflex', targetDefense: 'Reflex', hitLine: '3[W] + Strength modifier damage.',
      ...wl({ Weapon: "If you're wielding a light blade, heavy blade or a spear, you gain a bonus to the attack roll equal to your Dexterity modifier." }) }), ctx);
    const b = board({ weapon: longsword, powers: [c.def], modifiers: c.modifiers });
    b.r.start();
    assert.deepEqual(weaponTerms(b.r, swing(b.r, 'unerring')), [['d20', 'Unerring Blow (Weapon)', 2]]);
  });

  it('Earthquake Smash: "the primary attack" — the bonus is kept off the secondary stage', () => {
    const c = compilePcPower(card({ id: 'quake', name: 'Earthquake Smash', level: 25, usage: 'Daily', hitLine: '3[W] + Strength modifier damage, and the target is knocked prone and dazed until the end of your next turn. Make a secondary attack.',
      secondaryAttackLine: 'Strength vs. Fortitude', secondaryTargetLine: 'Each enemy within 2 squares of the primary target', secondaryHitLine: 'Strength modifier damage, and you knock the secondary target prone.',
      ...wl({ ' Weapon': "If you're wielding an axe, a hammer, or a mace, the primary attack deals extra damage equal to your Constitution modifier." }) }), ctx);
    assert.deepEqual(c.modifiers?.map(m => [m.applies, m.value, m.predicate]), [['damage', 3, { kind: 'and', all: [
      { kind: 'and', all: [{ kind: 'power.name', any: ['earthquake smash'] }, { kind: 'not', p: { kind: 'keyword', any: ['earthquake smash (secondary)'] } }] },
      { kind: 'weaponGroup', any: ['axe', 'hammer', 'mace'] }] }]]);
  });

  it('Fangs of Steel prints the sentence once per stage: one bonus on every stage, not two', () => {
    const line = "If you're wielding a light blade or a heavy blade, you gain a bonus to the damage roll equal to your Dexterity modifier.";
    const c = compilePcPower(card({ id: 'fangs', name: 'Fangs of Steel', level: 23, secondaryAttackLine: 'Strength vs. AC', secondaryTargetLine: 'One creature adjacent to the primary target and within reach', secondaryHitLine: '2[W] + Strength modifier damage',
      hitLine: '3[W] + Strength modifier damage. Make the secondary attack.', ...wl({ ' Weapon': line, '  Weapon': line }) }), ctx);
    assert.deepEqual(c.modifiers?.map(m => [m.value, m.predicate]), [[2, { kind: 'and', all: [{ kind: 'power.name', any: ['fangs of steel'] }, { kind: 'weaponGroup', any: ['light blade', 'heavy blade'] }] }]]);
  });

  it('what the reader cannot do is NOTED on the Start summary, never dropped: a simple weapon; a flail AND adjacency at the end of the turn', () => {
    const warning = compilePcPower(card({ id: 'warning', name: 'Warning Strike', className: 'Cleric', level: 7, ...wl({ ' Weapon': "If you're wielding a simple weapon, the attack deals 1d6 extra damage." }) }), ctx);
    assert.ok(warning.notAutomated.includes("Weapon: If you're wielding a simple weapon, the attack deals 1d6 extra damage"), warning.notAutomated.join(' | '));
    assert.ok(warning.def.notAutomated?.includes("Weapon: If you're wielding a simple weapon, the attack deals 1d6 extra damage"));
    assert.equal(warning.modifiers, undefined);
    const cage = compilePcPower(card({ id: 'cage', name: 'Cage of Chains', level: 23, hitLine: '4[W] + Strength modifier damage.',
      ...wl({ ' Weapon': "If you're wielding a flail and are adjacent to the target at the end of your turn, the target is restrained until the start of your next turn." }) }), ctx);
    assert.ok(cage.notAutomated.some(n => /^Weapon: If you're wielding a flail and are adjacent/.test(n)));
    assert.equal(JSON.stringify(cage.def.hit).includes('restrained'), false, 'nothing half-applied');
  });

  it('Rain of Blows\' extra attack stays extraAttacksFrom\'s — not read twice, not noted', () => {
    const c = compilePcPower(card({ id: 'rain', name: 'Rain of Blows', usage: 'At-Will', attackLine: 'Strength vs. AC. Make the attack twice against the target.',
      ...wl({ Weapon: "If you're wielding a flail, a light blade, or a spear and have Dexterity 15 or higher, make the attack a third time against either the target or a different creature." }) }), ctx);
    assert.deepEqual(c.notAutomated.filter(n => /^Weapon:/.test(n)), []);
    assert.equal(c.modifiers, undefined);
    assert.equal((c.def.targets as { extraAttacks?: unknown[] }).extraAttacks?.length, 1);
  });
});
