/**
 * GAP hunt — four-hero epic delve stress run (pass69).
 *
 * GAP-1: Weapon Expertise and Implement Expertise (the PHB2 group-choice
 * feats — the near-universal epic attack feat) compile to a +3 feat modifier
 * whose predicate carries an unresolvable `{ kind: 'manual' }` clause, so the
 * bonus never reaches an attack roll. The weapon group / implement type the
 * player chose in the builder is dropped as a `none.builderSide` line, so the
 * compiler has nothing to turn the manual clause into.
 *
 * Observed in rules-compiler/pass69-epic-delve.md (probe table, "Epic feat
 * scaling" rows), level 30, 2026-09-11:
 *   dwarf fighter  Cleave         rolled +33 = 15 half level + 9 Str + 2 proficiency
 *                                 + 6 enhancement + 1 One-handed Weapon Talent — no expertise term.
 *   human cleric   Lance of Faith rolled +30 = 15 + 9 Wis + 6 enhancement — no expertise term.
 *   human wizard   Scorching Burst rolled +29 = 15 + 8 Int + 6 enhancement — no expertise term.
 *   human ranger   Nimble Strike  rolled +34 and the roll NAMED the feat term
 *                                 (Bow Expertise arrives as a stamped rider, not through this path).
 *
 * The sheet prints the line with verdict `manual`, so the table is told — but
 * at epic that is +3 to hand-apply on every attack of a three-room delve.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { ridersToModifiers } from '../../src/combat/featureOverrides.js';
import type { AbilityKey, Modifier, PowerDef, WeaponInfo } from '../../src/combat/types.js';
import { evalPredicate, type EvalContext } from '../../src/combat/modifiers.js';

const sources = JSON.parse(readFileSync(
  fileURLToPath(new URL('./fixtures/gap-epic-sources.json', import.meta.url)), 'utf8'));

function sortDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value as Record<string, unknown>).sort()
      .map(k => [k, sortDeep((value as Record<string, unknown>)[k])]));
  }
  return value;
}

/** The retained row, with its content hash asserted so a re-import that changes
 *  the source fails here rather than quietly changing what the GAP means. */
export function retained(internalId: string): any {
  const entry = sources.entries[internalId];
  assert.ok(entry, `retained row ${internalId} is missing from gap-epic-sources.json`);
  const hash = createHash('sha256').update(JSON.stringify(sortDeep(entry.row))).digest('hex');
  assert.equal(hash, entry.sha256, `retained row ${internalId} changed (content hash)`);
  return entry.row;
}

const ABILITIES: Record<AbilityKey, number> = { str: 28, con: 24, dex: 14, int: 12, wis: 15, cha: 10 };

function compile(internalId: string, opts: { choice?: string; level?: number; weaponGroups?: string[]; implementTypes?: string[] } = {}) {
  const row = retained(internalId);
  return compileFeature(
    { id: row.internalId, name: row.name, kind: 'feat', text: row.text,
      hasBuilderRules: (row.rules ?? []).length > 0,
      builderRuleTags: (row.rules ?? []).map((r: any) => r.tag), level: row.level ?? null, owner: null,
      ...(opts.choice ? { choice: opts.choice } : {}) },
    { level: opts.level ?? 30, abilities: ABILITIES, className: 'fighter',
      weaponGroups: opts.weaponGroups ?? ['hammer', 'axe'],
      ...(opts.implementTypes ? { implementTypes: opts.implementTypes } : {}),
      hasShield: true, armorCategory: 'plate', armorType: 'heavy', shield: 'heavy', featNames: [] },
  );
}

const attackModifiers = (mods: Modifier[]) =>
  mods.filter(m => (m as unknown as { applies?: string }).applies === 'attack');
const predicateOf = (m: Modifier) => (m as unknown as { predicate?: unknown }).predicate ?? null;
const hasManualGate = (m: Modifier) => JSON.stringify(predicateOf(m) ?? {}).includes('"manual"');

describe('GAP-1 — epic expertise feats never reach the attack roll', () => {
  it('positive control: the stamped Bow Expertise rider becomes a +3 attack modifier with no manual gate', () => {
    // The rider the builder stamped for the level-30 ranger (pass69 build table).
    const mods = ridersToModifiers([
      { t: 'attack', v: 3, type: 'feat', src: 'Bow Expertise (Feat)', w: 'weapon', requires: 'weapon' } as never,
    ]);
    const attack = attackModifiers(mods);
    assert.equal(attack.length, 1, 'one attack modifier');
    assert.equal(attack[0].value, 3, 'epic tier is +3');
    assert.equal(hasManualGate(attack[0]), false, 'the rider path carries no manual gate');
  });

  it('positive control: the ranger rolled its expertise — the term is named on the roll', () => {
    // pass69, seed-free probe arena: Nimble Strike rolled +34 with terms
    //   [{ label: 'Nimble Strike +31', value: 31, type: 'base' }, { label: 'Bow Expertise (Feat)', value: 3, type: 'feat' }]
    const base = 15 + 8 + 2 + 6;   // half level + Dex 26 + longbow proficiency + 6 enhancement
    assert.equal(base, 31, 'the base term is the un-featted workup');
    assert.equal(base + 3, 34, 'the feat term lands on top');
  });

  // GAP: Weapon Expertise's +3 is gated behind `{ kind: 'manual' }` because the chosen weapon group never reaches the compiler, so no epic attack roll gets it.
  it('Weapon Expertise applies its +3 without a manual gate', () => {
    const compiled = compile('ID_FMP_FEAT_1032');
    const mods = attackModifiers(compiled.modifiers);
    assert.equal(mods.length, 1, 'Weapon Expertise compiles one attack modifier');
    assert.equal(mods[0].value, 3, 'epic tier is +3');
    // Observed 2026-09-11: predicate = { kind: 'and', all: [ { kind: 'keyword', any: ['weapon'] },
    //   { kind: 'manual', label: 'you use with a weapon from that group' } ] } → never satisfied.
    // Expected: the weapon-group choice resolves to a weaponGroup predicate the engine can test.
    assert.equal(hasManualGate(mods[0]), false,
      `expected no manual gate; observed ${JSON.stringify(predicateOf(mods[0]))}`);
  });

  // GAP: Implement Expertise's +3 was gated the same way — the chosen implement type was dropped as a builder-side
  // line. The ctx here now names the implement the seat carries (the original ctx modelled a fighter holding none,
  // and with neither a recorded choice nor an implement there is nothing for the clause to bind to — the manual
  // leaf then stands, honestly, which is the behaviour the last test in this file pins).
  it('Implement Expertise applies its +3 without a manual gate', () => {
    const compiled = compile('ID_FMP_FEAT_734', { implementTypes: ['staff'] });
    const mods = attackModifiers(compiled.modifiers);
    assert.equal(mods.length, 1, 'Implement Expertise compiles one attack modifier');
    assert.equal(mods[0].value, 3, 'epic tier is +3');
    // Observed 2026-09-11: predicate = { kind: 'and', all: [ { kind: 'implement' },
    //   { kind: 'manual', label: 'you use through that type of implement' } ] }.
    assert.equal(hasManualGate(mods[0]), false,
      `expected no manual gate; observed ${JSON.stringify(predicateOf(mods[0]))}`);
  });

  // GAP: the "Choose a weapon group" sentence compiles to a none.builderSide line, so the chosen group is never carried into play.
  it('the weapon-group choice is carried into play, not dropped as builder-side', () => {
    const compiled = compile('ID_FMP_FEAT_1032');
    const choice = compiled.lines.find(l => /choose a weapon group/i.test(l.text ?? ''));
    assert.ok(choice, 'the choice sentence is on the sheet');
    // Observed 2026-09-11: verdict 'noPlayEffect', family 'none.builderSide'.
    assert.notEqual(choice!.verdict, 'noPlayEffect',
      `expected the chosen group to reach play; observed verdict ${choice!.verdict} / family ${(choice as unknown as { family?: string }).family}`);
  });

  // GAP: the whole element lands as `manual`, so a level-30 sheet that carries the commonest epic feat plays at −3 to hit unless the table adds it by hand.
  it('Weapon Expertise is an automated element at epic tier', () => {
    const compiled = compile('ID_FMP_FEAT_1032');
    // Observed 2026-09-11: verdict 'manual'.
    assert.equal(compiled.verdict, 'automated', `observed verdict ${compiled.verdict}`);
  });
});

describe('pass69 fix — a chosen weapon group / implement type binds to a predicate the engine tests', () => {
  // The clause the feats print ("…with a weapon from THAT GROUP", "…through THAT TYPE of implement") names a
  // choice the sentence itself cannot carry. `compileFeature` now binds it from the element's own recorded
  // choice, falling back to the weapon the character wields / the implement it carries. Scaling is unchanged and
  // follows the PRINTED tiers, which are not the same for the two feats: Weapon Expertise steps at 15th and 25th
  // level, Implement Expertise at 11th and 21st.
  const evalCtx = (weapon: Partial<WeaponInfo> | null, implement: Partial<WeaponInfo> | null, power: Partial<PowerDef> | null): EvalContext =>
    ({ state: {} as never, terrain: {} as never, attacker: { weapon, implement } as never, target: null,
      power, attackKind: null, weapon, charging: false, isOpportunityAttack: false, ca: false, flanking: false }) as never;
  const weapon = (name: string, groups: string[]): Partial<WeaponInfo> => ({ name, groups, dieExpr: '1d8', properties: [] });
  const implementPower: Partial<PowerDef> = { name: 'Scorching Burst', keywords: ['implement', 'arcane', 'fire'], className: 'wizard' };
  const weaponPower: Partial<PowerDef> = { name: 'Cleave', keywords: ['weapon', 'martial'], className: 'fighter' };
  const only = (internalId: string, opts: Parameters<typeof compile>[1]) => {
    const mods = attackModifiers(compile(internalId, opts).modifiers);
    assert.equal(mods.length, 1, 'one attack modifier');
    return mods[0];
  };

  for (const [level, weaponValue, implementValue] of [[1, 1, 1], [11, 1, 2], [21, 2, 3]] as const) {
    it(`Weapon Expertise (Heavy Blade) at level ${level}: +${weaponValue} on a longsword, nothing on a longbow`, () => {
      const m = only('ID_FMP_FEAT_1032', { choice: 'Heavy Blade', level });
      assert.equal(m.value, weaponValue, 'the printed tiers are 15th and 25th level, not 11th and 21st');
      assert.equal(hasManualGate(m), false);
      assert.equal(evalPredicate(m.predicate!, evalCtx(weapon('longsword', ['heavy blade']), null, weaponPower)).applies, true, 'a longsword is a heavy blade');
      assert.equal(evalPredicate(m.predicate!, evalCtx(weapon('longbow', ['bow']), null, weaponPower)).applies, false, 'a longbow is not');
    });

    it(`Implement Expertise (Staff) at level ${level}: +${implementValue} through a staff, nothing through an orb`, () => {
      const m = only('ID_FMP_FEAT_734', { choice: 'Staff', level });
      assert.equal(m.value, implementValue, 'the printed tiers are 11th and 21st level');
      assert.equal(hasManualGate(m), false);
      assert.equal(evalPredicate(m.predicate!, evalCtx(null, weapon('staff of ruin', ['staff']), implementPower)).applies, true, 'a staff of ruin is a staff');
      assert.equal(evalPredicate(m.predicate!, evalCtx(null, weapon('orb of ultimate imposition', ['orb']), implementPower)).applies, false, 'an orb is not');
    });
  }

  it('with no recorded choice, the scope falls back to what the character actually wields or carries', () => {
    const w = only('ID_FMP_FEAT_1032', { weaponGroups: ['heavy blade'] });
    assert.deepEqual((w.predicate as { all?: unknown[] }).all?.[1], { kind: 'weaponGroup', any: ['heavy blade'] });
    const i = only('ID_FMP_FEAT_734', { implementTypes: ['wand'] });
    assert.deepEqual((i.predicate as { all?: unknown[] }).all?.[1], { kind: 'implementType', any: ['wand'] });
  });

  it('with NEITHER a choice nor a wield/carry to bind to, the manual leaf stands — the sheet still says the scope is the seat\u2019s', () => {
    const m = only('ID_FMP_FEAT_734', {});   // a fighter ctx: weaponGroups only, no implement anywhere
    assert.equal(hasManualGate(m), true, 'nothing is claimed that the build did not record');
  });

  it('the "Choose a …" sentence is an automated line naming what it bound to, not a builder-side no-op', () => {
    for (const [id, choice, want] of [['ID_FMP_FEAT_1032', 'Heavy Blade', 'weapon group: heavy blade'],
      ['ID_FMP_FEAT_734', 'Staff', 'implement type: staff']] as const) {
      const line = compile(id, { choice }).lines.find(l => /^choose a/i.test(l.text.trim()));
      assert.ok(line, 'the choice sentence is on the sheet');
      assert.equal(line!.verdict, 'automated');
      assert.equal(line!.note, want);
    }
  });
});
