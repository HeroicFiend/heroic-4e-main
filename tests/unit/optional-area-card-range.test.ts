/**
 * An optional-area power (Enlarged Dragon Breath: "Close blast 3 or 5") becomes
 * TWO cards on the engine sheet sharing one encounter use. The second card is
 * synthetic — it exists only in the compiled setup, so it has no row in the
 * sheet's power-detail map and no printed range line. Targeting used to read
 * the range from that map alone, so the Blast 5 card reported "no targetable
 * area (unknown range)" and the attack reached the engine with no origin
 * ("blast needs an origin"): the card could not be used at all
 * (rules-compiler/pass68-two-seat-journey.md, step 4).
 *
 * The range a card is aimed from now falls back to — and for a template form
 * prefers — the COMPILED area, which is the geometry the engine resolves.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  rangeLineFromArea, resolveTargetingRange,
} from '../../packages/client/src/composables/useVttTargeting.ts';
import { parseRangeLine } from '../../packages/shared/src/rules/rangeLine.ts';
import { buildHeroSetup, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';
import type { AreaSpec } from '../../packages/shared/src/combat/types.ts';

// ── The pure resolution ──────────────────────────────────────────────────

describe('card range resolution', () => {
  it('aims from the compiled area when the card has no sheet range line', () => {
    const area: AreaSpec = { kind: 'closeBlast', size: 5 };
    const line = resolveTargetingRange({ sheetRange: null, area });
    assert.equal(line, 'Close blast 5');
    // and it is a line the one range parser can aim.
    assert.deepEqual(parseRangeLine(line), { form: 'closeBlast', size: 5 });
  });

  it('is unaffected by an empty or whitespace sheet line', () => {
    const area: AreaSpec = { kind: 'closeBlast', size: 5 };
    assert.equal(resolveTargetingRange({ sheetRange: '', area }), 'Close blast 5');
    assert.equal(resolveTargetingRange({ sheetRange: '   ', area }), 'Close blast 5');
    assert.equal(resolveTargetingRange({ sheetRange: undefined, area }), 'Close blast 5');
  });

  it('prefers the compiled area when the sheet line agrees with it', () => {
    const area: AreaSpec = { kind: 'closeBlast', size: 3 };
    const line = resolveTargetingRange({ sheetRange: 'Close blast 3', area });
    assert.equal(line, 'Close blast 3');
    assert.deepEqual(parseRangeLine(line), parseRangeLine('Close blast 3'));
  });

  it('prefers the compiled area over a disagreeing sheet line for a template form', () => {
    // The engine recomputes a blast/burst/area from its own compiled size and
    // takes only the origin from the template, so the painted picture must be
    // the engine's area or the player aims at a lie.
    assert.equal(
      resolveTargetingRange({ sheetRange: 'Close blast 3', area: { kind: 'closeBlast', size: 5 } }),
      'Close blast 5',
    );
    assert.equal(
      resolveTargetingRange({ sheetRange: 'Area burst 1 within 10', area: { kind: 'areaBurst', size: 2, within: 10 } }),
      'Area burst 2 within 10',
    );
  });

  it('leaves a disagreeing non-template sheet line in charge (its qualifiers survive)', () => {
    // "Melee weapon" carries a reach the compiled spec has already flattened.
    assert.equal(
      resolveTargetingRange({ sheetRange: 'Melee weapon', area: { kind: 'melee', reach: 1 } }),
      'Melee weapon',
    );
    assert.equal(
      resolveTargetingRange({ sheetRange: 'Ranged 10', area: { kind: 'ranged', range: 5 } }),
      'Ranged 10',
    );
    // "Ranged 5/10" (thrown) parses to its NEAR range, which is what the
    // compiled area carries — the two agree, so the compiled line is used and
    // the template is identical either way.
    assert.equal(
      resolveTargetingRange({ sheetRange: 'Ranged 5/10', area: { kind: 'ranged', range: 5 } }),
      'Ranged 5',
    );
    assert.deepEqual(parseRangeLine('Ranged 5'), parseRangeLine('Ranged 5/10'));
  });

  it('keeps a qualifier the compiled spec has no room for', () => {
    // "Melee spirit 1" originates from the SPIRIT companion's square, not the
    // hero's; the compiled area flattens that to a plain melee reach. Same
    // form, same size, same range — and not the same line, so the sheet's
    // wording must survive.
    assert.equal(
      resolveTargetingRange({ sheetRange: 'Melee spirit 1', area: { kind: 'melee', reach: 1 } }),
      'Melee spirit 1',
    );
    assert.equal(parseRangeLine('Melee spirit 1')!.qualifier, 'spirit');
    assert.equal(parseRangeLine('Melee 1')!.qualifier, undefined);
    // A close burst from a spirit is the same story, and IS a template form —
    // the qualifier still decides, because the origin is not the hero.
    assert.equal(
      resolveTargetingRange({ sheetRange: 'Close burst spirit 2', area: { kind: 'closeBurst', size: 2 } }),
      'Close burst 2',
      'a template form still prefers the compiled area when they disagree — the engine resolves that one',
    );
    // And two lines that agree qualifier and all still collapse to one string.
    assert.equal(
      resolveTargetingRange({ sheetRange: 'Melee weapon', area: { kind: 'melee', reach: 1, weapon: true } }),
      'Melee weapon',
    );
  });

  it('lets a range the player explicitly picked win over both', () => {
    assert.equal(
      resolveTargetingRange({ chosen: 'Close blast 5', sheetRange: 'Close blast 3', area: { kind: 'closeBlast', size: 3 } }),
      'Close blast 5',
    );
  });

  it('changes nothing where there is no compiled area (the ordinary VTT)', () => {
    assert.equal(resolveTargetingRange({ sheetRange: 'Close burst 5', area: null }), 'Close burst 5');
    assert.equal(resolveTargetingRange({ sheetRange: null, area: null }), null);
    assert.equal(resolveTargetingRange({ sheetRange: null, area: { kind: 'personal' } }), null);
    assert.equal(resolveTargetingRange({ sheetRange: 'Melee weapon', area: { kind: 'personal' } }), 'Melee weapon');
  });

  it('round-trips every compiled area form through the range parser', () => {
    const cases: Array<[AreaSpec, string]> = [
      [{ kind: 'melee', reach: 2 }, 'Melee 2'],
      [{ kind: 'melee', reach: 1, weapon: true }, 'Melee weapon'],
      [{ kind: 'ranged', range: 10 }, 'Ranged 10'],
      [{ kind: 'ranged', range: 20, weapon: true }, 'Ranged weapon'],
      [{ kind: 'closeBurst', size: 5 }, 'Close burst 5'],
      [{ kind: 'closeBlast', size: 3 }, 'Close blast 3'],
      [{ kind: 'areaBurst', size: 1, within: 10 }, 'Area burst 1 within 10'],
      [{ kind: 'wall', length: 5, within: 10 }, 'Area wall 5 within 10'],
    ];
    for (const [area, line] of cases) {
      assert.equal(rangeLineFromArea(area), line, `${area.kind} prints its line`);
      const parsed = parseRangeLine(line);
      assert.ok(parsed, `${line} parses`);
      if (area.kind === 'closeBlast' || area.kind === 'closeBurst' || area.kind === 'areaBurst') {
        assert.equal(parsed!.size, area.size, `${line} keeps its size`);
      }
      if (area.kind === 'wall') assert.equal(parsed!.size, area.length);
    }
    assert.equal(rangeLineFromArea({ kind: 'personal' }), null);
    assert.equal(rangeLineFromArea(null), null);
    assert.equal(rangeLineFromArea(undefined), null);
  });
});

// ── The real optional-area card, end to end ──────────────────────────────

const stamp: HeroStamp = {
  maxHp: 29, surgesPerDay: 10, surgeValue: 7, speed: 5,
  abilities: { Str: 18, Con: 16, Dex: 11, Int: 10, Wis: 12, Cha: 13 },
  trainedSkills: ['Athletics', 'Endurance'],
  initiative: 0,
  grantedPowers: [{ id: 'ID_FMP_POWER_1448', name: 'Dragon Breath' }],
  defenses: { ac: 18, fortitude: 16, reflex: 13, will: 13 },
  savingThrowBonus: 0,
  skillMods: { Athletics: 9 },
  attackRiders: [],
};

const payload = {
  version: 3,
  level: 1,
  selectedPowers: { 'atwill-1': { id: 'p-cleave', name: 'Cleave' } },
  selectedFeats: { 'feat-1': { id: 'ID_FMP_FEAT_287', internalId: 'ID_FMP_FEAT_287', name: 'Enlarged Dragon Breath' } },
  selectedEquipment: [{ id: 'eq-1', name: 'Longsword', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade' }],
  trainedSkills: ['Athletics', 'Endurance'],
};

const details = new Map([
  ['p-cleave', { fields: { 'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Melee weapon', Keywords: 'Martial, Weapon', Target: 'One creature', Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage.' } }],
  ['ID_FMP_POWER_1448', { fields: {
    'Power Usage': 'Encounter', 'Action Type': 'Minor Action', 'Attack Type': 'Close blast 3',
    Keywords: 'Fire', Target: 'All creatures in blast', Attack: 'Strength + 2 vs. Reflex',
    Hit: '1d6 + 4 fire damage.', Class: 'Dragonborn',
  } }],
]);

describe('the optional-area card the Enlarged Dragon Breath feat adds', () => {
  const seat = { id: 'tok-ally', characterId: 'char-2', ownerUid: 'u2', pos: { x: 5, y: 5, elev: 0 }, controller: 'host' as const };
  const built = buildHeroSetup(
    { name: 'Ssarik', level: 1, className: 'Fighter', payload }, stamp, details as never, seat,
    {
      features: [], items: [],
      powerModifications: new Map([['dragon breath', [
        { field: 'Attack Type', value: 'Close blast 3 or 5', source: 'ID_FMP_FEAT_287' },
      ]]]),
    },
  );
  const printed = built.setup.powers.find(p => p.name === 'Dragon Breath');
  const synthetic = built.setup.powers.find(p => p.name === 'Dragon Breath (Blast 5)');

  it('compiles both sizes as cards sharing one encounter use', () => {
    assert.ok(printed, 'the printed Blast 3 card');
    assert.ok(synthetic, 'the synthetic Blast 5 card');
    assert.deepEqual(printed!.usage, { kind: 'encounter', pool: 'optional-area:ID_FMP_POWER_1448', uses: 1 });
    assert.deepEqual(synthetic!.usage, { kind: 'encounter', pool: 'optional-area:ID_FMP_POWER_1448', uses: 1 });
    assert.deepEqual(printed!.area, { kind: 'closeBlast', size: 3 });
    assert.deepEqual(synthetic!.area, { kind: 'closeBlast', size: 5 });
  });

  it('the synthetic card has no sheet range line, and is aimed from its compiled area', () => {
    // The defect: the detail map is keyed by the SHEET power id, so the
    // synthetic card's id finds nothing and its sheet text is null.
    assert.equal(details.get(synthetic!.id), undefined, 'no power-detail row for the synthetic id');
    const line = resolveTargetingRange({ sheetRange: null, area: synthetic!.area });
    assert.equal(line, 'Close blast 5');
    assert.deepEqual(parseRangeLine(line), { form: 'closeBlast', size: 5 });
  });

  it('the printed card still aims from the size its sheet and its compilation agree on', () => {
    const sheetRange = details.get('ID_FMP_POWER_1448')!.fields['Attack Type'];
    assert.equal(sheetRange, 'Close blast 3');
    const line = resolveTargetingRange({ sheetRange, area: printed!.area });
    assert.equal(line, 'Close blast 3');
    assert.deepEqual(parseRangeLine(line), { form: 'closeBlast', size: 3 });
  });
});
