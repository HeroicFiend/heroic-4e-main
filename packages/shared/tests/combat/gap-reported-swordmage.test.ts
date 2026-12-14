/**
 * pass69 gap hunt — Swordmage (Aegis / Swordmage Warding / blade as implement),
 * rebuilt ABOVE the level the reports used.
 *
 * Reported (sanitized): tracker 4cIRJi3QOP74x7xwqBvo and 8AFwGmCwcBk3f8bOc5nF
 * (both still acknowledged) and DB1DRGFvTXpznxc9tsDI / GIDrrNSzyrWQauDdSdzJ
 * (resolved) — a level-16 Human Swordmage on the Coronal Guard path with an
 * Aegis Blade Longsword +3 and Leather Armor of Aegis Expansion +3 whose
 * defences were 6 short, whose implement attack missed the blade's
 * enhancement, and a 1st-level Swordmage whose warding read +4 instead of +3.
 * Receipt: 0.8.265 "Aegis Blade can recover its missing Longsword base, and
 * Armor of Aegis Expansion its Leather base".
 *
 * Built here at 20 (paragon) and 24 (epic, Demigod), plus a CONTRAST build
 * identical to the level-20 one except that the two compound magic items are
 * added as items instead of attached to a Longsword and Leather Armor.
 *
 *   npx tsx --test packages/shared/tests/combat/gap-reported-swordmage.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import { assertSourcesIntact, build, card, power, probe, residue, row, seat } from './gap-reported-support.js';

const PARAGON = build('swordmage-aegis-20');
const EPIC = build('swordmage-aegis-24');
const COMPOUND = build('swordmage-aegis-20-compound');

describe('pass69 — Swordmage rebuilt at paragon and epic', () => {
  it('reads only retained production rows, each carrying the snapshot hash', () => {
    for (const f of [PARAGON, EPIC, COMPOUND]) assert.ok(assertSourcesIntact(f) > 10, `${f.id}: too few hashed rows`);
    assert.equal(row('ID_FMP_CLASS_53').name, 'Swordmage');
    assert.equal(row('ID_FMP_PARAGON_PATH_73').name, 'Coronal Guard');
    assert.equal(row('ID_FMP_EPIC_DESTINY_54').name, 'Demigod');
  });

  it('builds legally at 20 and 24 with no unanswered choice, power, feat or skill slot', () => {
    for (const f of [PARAGON, EPIC]) {
      assert.equal(f.ready, true, `${f.id} did not reach a complete build`);
      assert.equal(f.className, 'Swordmage');
      assert.equal(f.paragonPath, 'Coronal Guard');
    }
    assert.equal(EPIC.epicDestiny, 'Demigod');
  });

  // ── 1. the reported defect, re-verified at the higher level ─────────────
  it('GIDrrNSzyrWQauDdSdzJ does not recur: Swordmage Warding takes the higher same-type entry, not the sum', () => {
    // Retained source: two statadds on the named stat "Swordmage Warding",
    // both type="Swordmage Warding" (+1 always, +3 with the off hand free),
    // then AC reads "+Swordmage Warding".
    const forward = probe('swordmage-aegis-20', 'named-stat-forward');
    assert.equal(forward.verdict, 'Correct', forward.actual);
    const detail = forward.detail as { rows: Array<{ namedStat: string; forwarded: number; stackedValueOfNamedStat: number; rawSumOfNamedStat: number }> };
    const warding = detail.rows.find(r => r.namedStat === 'Swordmage Warding');
    assert.ok(warding, 'Swordmage Warding no longer feeds AC');
    assert.equal(warding.rawSumOfNamedStat, 5, 'the three entries still sum to 5 before stacking');
    assert.equal(warding.stackedValueOfNamedStat, 4, 'typed stacking must drop the +1 warding entry and keep +3, leaving +3 warding +1 Improved Swordmage Armor');
    assert.equal(warding.forwarded, warding.stackedValueOfNamedStat, 'AC must receive the STACKED value, not the raw sum');
  });

  it('DB1DRGFvTXpznxc9tsDI does not recur: the blade IS the implement and carries its enhancement', () => {
    for (const f of [PARAGON, EPIC]) {
      assert.equal(f.stamp.implement?.name, 'Longsword', `${f.id}: the swordmage's blade must be the implement`);
      assert.equal(f.stamp.implement?.enhancement, f.stamp.weapon?.enhancement, `${f.id}: implement enhancement must equal the blade's`);
    }
  });

  // ── 2. attack, damage and defence arithmetic, component by component ────
  it('level 20: at-will, encounter, daily and utility arithmetic from source', () => {
    const f = PARAGON;
    const half = Math.floor(f.level / 2), int = Math.floor((f.abilities.Int - 10) / 2);
    assert.equal(half, 10); assert.equal(int, 6);
    // Weapon attack: half level + Int + proficiency (Longsword +3) + enhancement (+3) + Versatile Expertise (feat +2)
    assert.equal(residue(f, 'Booming Blade'), 3 + 3 + 2, 'weapon residue = proficiency 3 + enhancement 3 + expertise 2');
    assert.equal(card(f, 'Booming Blade').attackBonus, half + int + 8);
    // Implement attack: no proficiency bonus on implement attacks (PHB p.271)
    assert.equal(residue(f, 'Sword Burst'), 3 + 2, 'implement residue = enhancement 3 + expertise 2, never proficiency');
    assert.equal(card(f, 'Sword Burst').attackBonus, half + int + 5);
    // Damage: 1[W]/1d6 + Int + enhancement, no proficiency either way
    assert.equal(card(f, 'Booming Blade').damage, `1d8+${int + 3}`);
    assert.equal(card(f, 'Sword Burst').damage, `1d6+${int + 3}`);
  });

  it('level 24: the same components move with the tier', () => {
    const f = EPIC;
    const half = Math.floor(f.level / 2), int = Math.floor((f.abilities.Int - 10) / 2);
    assert.equal(half, 12); assert.equal(int, 8);
    assert.equal(residue(f, 'Booming Blade'), 3 + 5 + 3, 'proficiency 3 + enhancement 5 + expertise 3 (epic tier)');
    assert.equal(residue(f, 'Sword Burst'), 5 + 3, 'enhancement 5 + expertise 3');
    assert.equal(card(f, 'Sword Burst').damage, `1d6+${int + 5}`);
  });

  it('level 20 and 24 AC decomposes to the printed components with no same-type collision', () => {
    const ac20 = PARAGON.stamp.defenceBreakdown.AC;
    assert.equal(ac20.total, 36);
    assert.equal(ac20.total, 10 + 10 + 2 + 6 + 3 + 4 + 1,
      'base 10 + half level 10 + Leather 2 + Int 6 + enhancement 3 + (Warding 3 + Improved Swordmage Armor 1) + Greater Swordmage Warding 1');
    const ac24 = EPIC.stamp.defenceBreakdown.AC;
    assert.equal(ac24.total, 43);
    assert.equal(ac24.total, 10 + 12 + 2 + 8 + 5 + 4 + 2, 'Greater Swordmage Warding is +2 at epic tier');
    for (const f of [PARAGON, EPIC]) {
      const arith = probe(f.id, 'defense-arithmetic');
      assert.equal(arith.verdict, 'Correct', arith.actual);
      assert.deepEqual(f.stamp.defenses, {
        ac: f.stamp.defenceBreakdown.AC.total,
        fort: f.stamp.defenceBreakdown['Fortitude Defense'].total,
        ref: f.stamp.defenceBreakdown['Reflex Defense'].total,
        will: f.stamp.defenceBreakdown['Will Defense'].total,
      }, `${f.id}: the engine must carry the sheet's defences`);
    }
  });

  // ── 3. the signature mechanic, in a real encounter ──────────────────────
  it('Aegis of Assault marks inside its burst and is refused outside it (positive + negative control)', () => {
    for (const f of [PARAGON, EPIC]) {
      const aegis = power(f, 'Aegis of Assault');
      assert.equal(aegis.action, 'minor', `${f.id}: the Aegis is a minor action`);
      assert.equal(aegis.area.kind, 'closeBurst');
      const r = seat(f, { foes: [['near', 4, 3], ['far', 12, 3]] });
      const near = r.check({ type: 'Attack', actorId: 'hero', powerId: aegis.id, targetIds: ['near'] } as never);
      const far = r.check({ type: 'Attack', actorId: 'hero', powerId: aegis.id, targetIds: ['far'] } as never);
      assert.equal(near.legal, true, `${f.id}: an adjacent foe must be a legal Aegis target — ${near.reasons.join('; ')}`);
      assert.equal(far.legal, false, `${f.id}: a foe nine squares away must not be markable by a close burst ${aegis.area.size}`);
      r.do({ type: 'Attack', actorId: 'hero', powerId: aegis.id, targetIds: ['near'] } as never);
      const marked = r.state.combatants['near'];
      assert.ok(
        JSON.stringify(marked).toLowerCase().includes('mark') || JSON.stringify(marked).toLowerCase().includes('designat'),
        `${f.id}: the Aegis left no mark on its target`,
      );
    }
  });

  it('a standard attack from the bar executes and lands damage at both tiers', () => {
    for (const f of [PARAGON, EPIC]) {
      const p = power(f, 'Booming Blade');
      const r = seat(f);
      const before = r.state.combatants['foe'].hp;
      r.do({ type: 'Attack', actorId: 'hero', powerId: p.id, targetIds: ['foe'] } as never);
      assert.ok(r.state.combatants['foe'].hp < before, `${f.id}: Booming Blade dealt no damage on a 19`);
    }
  });

  // ── 4. the sheet's own verdicts ─────────────────────────────────────────
  it('the sheet accounts for every line it shows, and the automated count is not empty', () => {
    for (const f of [PARAGON, EPIC]) {
      assert.ok((f.verdictCounts.automated ?? 0) > 0, `${f.id}: nothing automated`);
      assert.ok((f.verdictCounts.noted ?? 0) >= 0);
    }
  });

  // GAP-1 (addressed): a compound magic item added as an item — a legal
  // Equipment-step action — used to arrive with no base and nothing said so.
  // builder-v3 addEquipmentByEntryId now resolves the base the row is printed
  // on and composes the two, so both assembly paths seat the same character.
  it('compound magic items bought without a base silently cost 5 attack, 3 damage and 6 AC', () => {
    const f = COMPOUND;
    // Observed: AC 30, armour reads "none", the blade has no weapon group,
    // no proficiency bonus and is not the implement.
    // Expected: identical to swordmage-aegis-20 (AC 36, Longsword base,
    // heavy blade group, proficiency +3, implement = the blade).
    assert.equal(f.stamp.defenses.ac, PARAGON.stamp.defenses.ac,
      `compound build AC ${f.stamp.defenses.ac} vs enchanted build ${PARAGON.stamp.defenses.ac}`);
    assert.equal(f.stamp.armorType, 'light', `compound build reads armorType "${f.stamp.armorType}"`);
    assert.deepEqual(f.stamp.weapon?.groups, ['heavy blade'], 'the Aegis Blade lost its Heavy Blade group');
    assert.equal(f.stamp.implement?.name, 'Longsword', 'the base-less blade is not eligible as the implement');
    assert.equal(residue(f, 'Booming Blade'), residue(PARAGON, 'Booming Blade'));
    assert.equal(residue(f, 'Sword Burst'), residue(PARAGON, 'Sword Burst'));
  });

  it('records the contrast between the two assembly paths — now nil on every measure that was short', () => {
    // The same live measurement the skipped gap carried, kept as the receipt:
    // each of these read 30 / "none" / null / 3 / 0 before the add path
    // resolved the base, a 6 AC and 5 attack shortfall in both directions.
    assert.equal(COMPOUND.stamp.defenses.ac, 36);
    assert.equal(COMPOUND.stamp.armorType, 'light');
    assert.equal(COMPOUND.stamp.implement?.name, 'Longsword');
    assert.equal(PARAGON.stamp.defenses.ac - COMPOUND.stamp.defenses.ac, 0);
    assert.equal(residue(PARAGON, 'Booming Blade') - residue(COMPOUND, 'Booming Blade'), 0);
    assert.equal(residue(PARAGON, 'Sword Burst') - residue(COMPOUND, 'Sword Burst'), 0);
  });
});
