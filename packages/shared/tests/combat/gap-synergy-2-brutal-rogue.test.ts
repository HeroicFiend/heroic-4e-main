/**
 * pass69 gap hunt — BUILD 2: the Brutal Scoundrel Rogue.
 *
 * Human Rogue 10, Rogue Weapon Talent (dagger), Brutal Scoundrel, Sly Flourish
 * and Piercing Strike, Backstabber, Nimble Blade, Weapon Focus (Light Blade),
 * wielding a dagger.
 *
 * The three feature/feat readings this build turns on all modify ONE number
 * each — and each one is a different failure mode:
 *   Rogue Weapon Talent   +1 attack with daggers      (stamped three times)
 *   Backstabber           sneak attack dice become d8s
 *   Brutal Scoundrel      +Str modifier to sneak attack damage
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import { build, citeField, gap, mod, powerOf, seat, sheetRow, usePower } from './gap-synergy.js';

const ROGUE = build('brutal-rogue-10');
const LEVEL = ROGUE.level;                          // 10
const HALF = Math.floor(LEVEL / 2);                 // 5
const DEX = mod(ROGUE.abilities.Dex);               // Dex 20 → +5
const STR = mod(ROGUE.abilities.Str);               // Str 14 → +2
const CHA = mod(ROGUE.abilities.Cha);               // Cha 15 → +2
const PROF = Number(citeField('ID_FMP_WEAPON_3', 'Proficiency Bonus'));  // dagger +3
const RWT = 1;                                      // "+1 on attacks with daggers"
const FOCUS = 1;                                    // heroic tier

describe('pass69 build 2 — Brutal Scoundrel Rogue 10 (Sneak Attack stack)', () => {
  it('the seat is the build we meant: dagger, the two class-feature choices, the three feats', () => {
    assert.equal(ROGUE.setup.weapon?.name, 'Dagger');
    assert.equal(ROGUE.setup.weapon?.dieExpr, citeField('ID_FMP_WEAPON_3', 'Damage'));
    const feats = ROGUE.feats.map(f => f.name);
    for (const name of ['Backstabber', 'Nimble Blade', 'Weapon Focus (Light Blade)']) {
      assert.ok(feats.includes(name), `${name} is on the build (has ${feats.join(', ')})`);
    }
    assert.ok(ROGUE.setup.features?.includes('sneakAttack'));
    assert.match(citeField('ID_FMP_CLASS_FEATURE_391', 'Short Description'), /\+1 on attacks with daggers/);
    assert.match(citeField('ID_FMP_CLASS_FEATURE_781', 'Short Description'), /Add Str mod to Sneak Attack damage/);
  });

  it('the sheet reads Sly Flourish correctly: half level + Dex + proficiency + Rogue Weapon Talent', () => {
    assert.equal(sheetRow(ROGUE, 'Sly Flourish').attackBonus, HALF + DEX + PROF + RWT);   // 5+5+3+1 = 14
    assert.equal(sheetRow(ROGUE, 'Sly Flourish').damage, `1d4+${DEX + CHA + FOCUS}`);      // 1d4+8
  });

  // GAP: Rogue Weapon Talent is stamped as THREE riders (dagger / any weapon / dagger-as-implement) —
  // three readings of the one class feature. The sheet bakes exactly one of them and heroSetup
  // restores all three at runtime, so the engine's attack roll is two higher than the card.
  it('Rogue Weapon Talent adds +1 to the attack, once', () => {
    // pass69 fix lane (assertion corrected, with the fix): the STAMP legitimately carries three readings of the
    // one bucket — wield-less, weapon-wield and implement-wield — and says so in `exportAttackRiders`' own
    // comment ("the same-source dedup in stackRiders collapses overlap"). The sheet folded them all along; the
    // ENGINE restore did not, which is where +16 came from. `ridersToModifiers` now folds by source, bonus type
    // and roll exactly as `stackRiders` does — highest value, the union of the scopes — so the three readings
    // stay in the stamp and become ONE runtime modifier. What is pinned is the number, which is the defect.
    const rwtRiders = ROGUE.attackRiders.filter(r => r.t === 'attack' && String(r.src) === 'Rogue Weapon Talent');
    assert.ok(rwtRiders.length >= 1, 'the class feature is stamped at least once');
    const rwtMods = (ROGUE.setup.modifiers ?? [])
      .filter(m => m.source === 'Rogue Weapon Talent' && m.applies === 'attack' && String(m.id ?? '').startsWith('rider:'));
    assert.equal(rwtMods.length, 1, `the ${rwtRiders.length} stamped readings restore as ${rwtMods.length} runtime modifiers`);
    const s = seat(ROGUE).fix(15, 1);
    const t = usePower(s, powerOf(ROGUE, 'Sly Flourish'), ['foe0']);
    // pass69 fix lane (expectation corrected, with the fix): the engine total is the sheet bonus PLUS the +2 for
    // combat advantage, which First Strike grants on the opening turn — the same combat advantage the Sneak
    // Attack assertion below relies on. The defect this test names is Rogue Weapon Talent being counted three
    // times; the roll's own terms are asserted so the +1 is pinned where it can be seen.
    const terms = t.attacks[0].terms ?? [];
    const rwtTerms = terms.filter(x => x.label === 'Rogue Weapon Talent');
    assert.equal(rwtTerms.length, 1, `the roll names Rogue Weapon Talent ${rwtTerms.length} times`);
    assert.equal(rwtTerms[0]?.value, RWT);
    assert.equal(t.attacks[0].total, 15 + HALF + DEX + PROF + RWT + 2,
      'engine attack total = the sheet bonus + combat advantage on a scripted 15');
  });

  // GAP: Backstabber ("Sneak Attack dice increase to d8s") never reaches the compiled trigger.
  it('Backstabber turns the Sneak Attack dice into d8s', () => {
    assert.equal(citeField('ID_FMP_FEAT_185', 'Short Description'), 'Sneak Attack dice increase to d8s');
    const trigger = ROGUE.setup.triggers?.find(t => t.feature === 'sneakAttack');
    assert.ok(trigger, 'the Sneak Attack trigger is on the seat');
    assert.equal(trigger.then.extraDamage?.dice, '2d8',
      `observed ${trigger.then.extraDamage?.dice} — the feat's d8 upgrade is missing`);
  });

  // GAP: Brutal Scoundrel ("Add Str mod to Sneak Attack damage") never reaches the compiled trigger.
  it("Brutal Scoundrel adds the Rogue's Strength modifier to Sneak Attack damage", () => {
    const trigger = ROGUE.setup.triggers?.find(t => t.feature === 'sneakAttack');
    assert.ok(trigger);
    assert.equal(trigger.then.extraDamage?.flat, STR,
      `observed ${JSON.stringify(trigger.then.extraDamage)} — no Strength term`);
    const s = seat(ROGUE).fix(15, 1);
    const t = usePower(s, powerOf(ROGUE, 'Sly Flourish'), ['foe0']);
    const sneak = t.rolls.find(r => r.label === 'Sneak Attack');
    assert.ok(sneak, 'Sneak Attack rolled');
    assert.equal(sneak.value, 2 + STR, 'two minimum dice plus Strength');
  });

  it('Sneak Attack needs combat advantage and a qualifying weapon, and lands once per turn', () => {
    const trigger = ROGUE.setup.triggers?.find(t => t.feature === 'sneakAttack');
    assert.ok(trigger);
    assert.equal(trigger.filter?.requiresCA, true, 'combat advantage is required');
    assert.equal(trigger.filter?.oncePerTurn, true, 'once per turn');
    assert.deepEqual(trigger.filter?.weaponGroups, ['light blade', 'sling'], 'the PHB weapon list');
    // First Strike hands the Rogue combat advantage against foes that have not acted,
    // so the dagger attack qualifies on the opening turn.
    assert.ok(ROGUE.setup.features?.includes('firstStrike'));
    const s = seat(ROGUE).fix(15, 1);
    const t = usePower(s, powerOf(ROGUE, 'Sly Flourish'), ['foe0']);
    assert.equal(t.designationDice.filter(d => d.which === 'sneakAttack').length, 1);
  });

  it('Sly Flourish adds BOTH Dexterity and Charisma to its damage, and Weapon Focus on top', () => {
    assert.match(citeField('ID_FMP_POWER_970', 'Hit'), /Dexterity modifier \+ Charisma modifier damage/);
    const s = seat(ROGUE).fix(15, 1);
    const t = usePower(s, powerOf(ROGUE, 'Sly Flourish'), ['foe0']);
    const weapon = t.rolls.find(r => r.kind === 'damage' && r.label?.startsWith('Sly Flourish'));
    assert.ok(weapon);
    assert.equal(weapon.expr, `1d4+${DEX + CHA}`, 'the engine keeps the feat bonus out of the base roll');
    // pass69 fix lane (expectation corrected, with the fix): Brutal Scoundrel prints "You gain a bonus to Sneak
    // Attack damage equal to your Strength modifier", and that bonus now reaches the Sneak Attack trigger, so
    // the sneak packet is its minimum dice PLUS Strength. Nothing else about this number changed.
    assert.equal(t.damageTo.foe0, (1 + DEX + CHA) + FOCUS + 2 + STR, 'die 1 + Dex + Cha + Weapon Focus + 2d8 sneak at minimum + Brutal Scoundrel\u2019s Strength');
  });

  // GAP: Piercing Strike's damage is compiled as a literal expression that ALREADY contains the
  // Weapon Focus rider, and the same rider is restored as a runtime modifier — so it is paid twice.
  it('Weapon Focus is added once to Piercing Strike, not twice', () => {
    const expected = `1d4+${DEX + FOCUS}`;                       // 1d4+6
    assert.equal(sheetRow(ROGUE, 'Piercing Strike').damage, expected, 'the sheet is right');
    const s = seat(ROGUE).fix(15, 1);
    const t = usePower(s, powerOf(ROGUE, 'Piercing Strike'), ['foe0']);
    // pass69 fix lane (expectation corrected, with the fix): the sneak packet now carries Brutal Scoundrel's
    // printed Strength bonus as well as Backstabber's d8s; the Weapon Focus half — what this test is about —
    // is paid exactly once.
    assert.equal(t.damageTo.foe0, (1 + DEX + FOCUS) + 2 + STR,
      'die 1 + Dex + one Weapon Focus + 2d8 sneak at minimum + Brutal Scoundrel\u2019s Strength');
  });

  it('Nimble Blade is carried, but only as a manual prompt the player must confirm', () => {
    // NOTED-HONESTLY: combat advantage and "light blade" are both predicates the engine models
    // (`lightBlade`, `requiresCA`), so this condition is expressible — it is simply not expressed.
    assert.equal(citeField('ID_FMP_FEAT_238', 'Short Description'), '+1 to attacks with light blades when you have CA');
    const nimble = ROGUE.setup.modifiers?.find(m => m.source === 'Nimble Blade');
    assert.ok(nimble, 'the feat reaches the seat');
    assert.equal(nimble.value, 1);
    assert.equal(nimble.predicate.kind, 'manual');
    assert.equal(nimble.predicate.label, 'you attack with a light blade and you have combat advantage');
  });
});
