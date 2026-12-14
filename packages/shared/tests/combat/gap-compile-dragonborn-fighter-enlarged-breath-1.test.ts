/**
 * GAP HUNT (pass69 — compiler verdict audit): dragonborn-fighter-enlarged-breath-1.
 *
 * Fixture: `pass67-character-panel-fixtures.json`'s
 * `dragonborn-fighter-enlarged-breath-1` (Dragonborn Fighter, level 1) seats
 * Dragon Breath (a granted racial power, ID_FMP_POWER_1448) with the
 * "Dragon Breath Fire" element choice (ID_INTERNAL_RACIAL_TRAIT_DRAGON_
 * BREATH_FIRE, resolvedChoices "...Element Choice": "...FIRE"). This
 * fixture also seats Covering Attack (ID_FMP_POWER_1427, same Fighter card
 * as dwarf-fighter-1 — see gap-compile-dwarf-fighter-1.test.ts for GAP-1,
 * which applies here too). Full findings:
 * rules-compiler/pass69-compile-audit-panel.md.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-compile-dragonborn-fighter-enlarged-breath-1.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileSourceFeature, compileSourcePower, printed } from './gap-compile-source.js';
import { applyPowerFieldModifications } from '../../src/combat/compilePcPower.js';

/** dragonborn-fighter-enlarged-breath-1's derived ability spread (Str 16 base + the subrace's Strength -> 18). */
const DRAGONBORN = { str: 18, con: 14, dex: 12, int: 10, wis: 13, cha: 8 };
const DRAGON_BREATH = 'ID_FMP_POWER_1448';
const DRAGON_BREATH_HASH = '79a608406237a99d902e340c872af9811e42d47ff564f2f09c55b66f55326ad3';
const DRAGON_BREATH_FIRE_HASH = 'c4b8cf3cb3690b20840573f4937a1cb282758fc77f8d79e2008eea42431eecd0';

describe('Dragon Breath (Dragonborn racial power, PHB) — the chosen element never reaches the compiled damage type', () => {
  it('[printed] "Dragon Breath Fire": "Your Dragon Breath power deals fire damage" — a modify rule on the power\'s Keywords', () => {
    assert.equal(
      printed('ID_INTERNAL_RACIAL_TRAIT_DRAGON_BREATH_FIRE', DRAGON_BREATH_FIRE_HASH, 'Short Description'),
      'Dragon breath deals fire damage',
    );
  });

  // GAP-10: the fixture's resolvedChoices selects "ID_INTERNAL_RACIAL_TRAIT_DRAGON_BREATH_FIRE", whose
  // OWN rule node (packages/shared/tests/combat/fixtures/gap-compile-sources.json,
  // ID_INTERNAL_RACIAL_TRAIT_DRAGON_BREATH_FIRE.source.rules[0]) is
  // { tag: "modify", attrs: { name: "Dragon Breath", type: "Power", Field: "Keywords",
  // "list-addition": "Fire" } } — structurally the SAME `modify` mechanism the Enlarged Dragon Breath
  // feat uses for "Attack Type" (which pass67-character-panel.test.mts exercises and confirms works).
  // But `loadHeroSources`'s modify-application loop (packages/client/src/proving/heroSetup.ts, ~line
  // 547: `if (root.id !== 'ID_FMP_FEAT_287') continue;`) is HARDCODED to the one feat id pass67 seats,
  // silently skipping every OTHER root's `modify` rules — including this racial trait every single
  // Dragonborn character carries. The "Fire" keyword is never threaded into Dragon Breath's compiled
  // card, so its damage compiles untyped. The feature's own SheetLine also misclassifies the sentence as
  // `none.builderGrant` ("You have the following...", Part 6 rule 2 — "the builder already handled it"),
  // when in fact nothing handles it: a doubly wrong verdict (per-clause AND per-feature).
  it('compiles Dragon Breath\'s damage as fire-typed once the chosen element is threaded through (what should happen)', () => {
    const { def } = compileSourcePower(DRAGON_BREATH, DRAGON_BREATH_HASH, {
      level: 1, className: 'dragonborn racial', abilities: DRAGONBORN, attackBonus: 6, weaponDieExpr: null,
      keywords: ['Fire'], // simulates the "list-addition: Fire" modify rule actually being applied
    });
    const dmg = def.hit.find(e => e.kind === 'damage') as { damage: { type?: string[] } } | undefined;
    assert.deepEqual(dmg?.damage.type, ['fire']);
  });

  it('does not compile untyped damage when the character chose Fire', () => {
    // As `loadHeroSources` ACTUALLY reads the card today: the retained row's own Keywords field is
    // empty (the base Dragon Breath card names no fixed type — real 4e leaves it to the racial choice),
    // and nothing threads the chosen "Fire" element in.
    const { def } = compileSourcePower(DRAGON_BREATH, DRAGON_BREATH_HASH, {
      level: 1, className: 'dragonborn racial', abilities: DRAGONBORN, attackBonus: 6, weaponDieExpr: null,
    });
    const dmg = def.hit.find(e => e.kind === 'damage') as { damage: { type?: string[] } } | undefined;
    assert.deepEqual(dmg?.damage.type, ['fire'], 'the seat chose Fire (ID_INTERNAL_RACIAL_TRAIT_DRAGON_BREATH_FIRE); the compiled card must carry it');
  });

  it('the chosen element reaches the card\u2019s KEYWORDS as well as its damage type', () => {
    const { def } = compileSourcePower(DRAGON_BREATH, DRAGON_BREATH_HASH, {
      level: 1, className: 'dragonborn racial', abilities: DRAGONBORN, attackBonus: 6, weaponDieExpr: null,
    });
    assert.ok(def.keywords.some(k => k.toLowerCase() === 'fire'), `expected the Fire keyword; got ${JSON.stringify(def.keywords)}`);
  });

  it('the feature line is an automated modification, not a "the builder already handled it" no-op', () => {
    const c = compileSourceFeature('ID_INTERNAL_RACIAL_TRAIT_DRAGON_BREATH_FIRE', DRAGON_BREATH_FIRE_HASH, 'racialTrait', { level: 1, abilities: DRAGONBORN });
    const line = c.lines.find(l => /deals fire damage/i.test(l.text));
    assert.ok(line, 'the sentence is on the sheet');
    assert.equal(line!.verdict, 'automated', `observed ${line!.verdict} / family ${(line as unknown as { family?: string }).family}`);
    assert.equal(line!.via, 'builder');
  });

  it('the generalisation, not one feat: any element carrying a modify rule for a power feeds that power\u2019s fields', () => {
    // The old loop read `if (root.id !== 'ID_FMP_FEAT_287') continue` — the one feat pass67 seats. Two elements
    // now reach the same card: the FEAT modifies its Attack Type (kept as a CHOICE by the optional-area reader,
    // not an overwrite) and the racial TRAIT adds to its Keywords. Neither id appears in the compiler.
    const both = applyPowerFieldModifications(
      { Keywords: 'Dragonborn', 'Attack Type': 'Close blast 3' },
      [{ field: 'Keywords', listAddition: 'Fire', source: 'ID_INTERNAL_RACIAL_TRAIT_DRAGON_BREATH_FIRE' },
        { field: 'Attack Type', value: 'Close blast 3 or 5', source: 'ID_FMP_FEAT_287' }],
    );
    assert.equal(both['Keywords'], 'Dragonborn, Fire', 'a list-addition appends and dedupes');
    assert.equal(both['Attack Type'], 'Close blast 3', 'a replacement value is NOT folded here — its own reader keeps both sizes as a choice');
    // A field the row does not print is created by the addition; a duplicate addition is idempotent.
    assert.equal(applyPowerFieldModifications({}, [{ field: 'Keywords', listAddition: 'Cold', source: 'x' }])['Keywords'], 'Cold');
    assert.equal(applyPowerFieldModifications({ Keywords: 'Fire' }, [{ field: 'keywords', listAddition: 'fire', source: 'x' }])['Keywords'], 'Fire');
  });
});
