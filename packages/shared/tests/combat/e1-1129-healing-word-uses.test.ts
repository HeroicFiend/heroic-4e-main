/**
 * Lane E1 (after 0.8.361) — tracker UtnQLLbf item 3 ("Stamp", hybrid druid/fighter
 * half-elf L25): "it's showing i have 3 uses of healing word. i think it knows i have only 1? but it's showing 3."
 *
 * The run's seated card: Healing Word (ID_FMP_POWER_1455) usage { encounter, uses: 3 }, its Special still the cleric's
 * "You can use this power twice per encounter, but only once per round. At 16th level, you can use this power three times
 * per encounter." A non-cleric has healing word from a multiclass feat — Initiate of the Faith (ID_FMP_FEAT_333) and
 * Sentinel Initiate (ID_FMP_FEAT_3628) both print, in the mirror's rule nodes:
 *   modify ID_FMP_POWER_1455 Field="Power Usage" value="Daily"; modify ID_FMP_POWER_1455 Field="Special" value=""
 * ("Once per day, you can use the cleric's healing word power."). The seat dropped both: a replacement value was not read
 * and an empty one was skipped. (The reporter's character was not attached and its document could not be read; the census
 * shows these two feats are the only grants of this card with a usage modify.)
 *
 * Run: node --import tsx --test packages/shared/tests/combat/e1-1129-healing-word-uses.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { applyPowerFieldModifications, compilePcPower, type PcPowerInput, type PowerFieldModification } from '../../src/combat/compilePcPower.js';

const FIELDS: Record<string, string> = {
  'Power Usage': 'Encounter (Special)', 'Action Type': 'Minor Action', 'Attack Type': 'Close burst 5 (10 at 11th level, 15 at 21st level)',
  Target: 'You or one ally in the burst', Keywords: 'Divine, Healing',
  Effect: 'The target can spend a healing surge and regain 1d6 additional hit points.\rLevel 21: 5d6 additional hit points.',
  Special: 'You can use this power twice per encounter, but only once per round. At 16th level, you can use this power three times per encounter.',
};
// The two rows the seat now makes of Initiate of the Faith's modifies (client proving/powerModifyRow.ts).
const INITIATE: PowerFieldModification[] = [
  { field: 'Power Usage', value: 'Daily', usageOverride: true, source: 'ID_FMP_FEAT_333' },
  { field: 'Special', clearsSpecial: true, source: 'ID_FMP_FEAT_333' },
];

function compile(fields: Record<string, string>) {
  return compilePcPower({
    id: 'ID_FMP_POWER_1455', name: 'Healing Word', usage: /daily/i.test(fields['Power Usage']) ? 'Daily' : 'Encounter', usageRaw: fields['Power Usage'],
    actionType: 'Minor Action', attackType: 'Close', rangeLine: fields['Attack Type'], keywords: ['Divine', 'Healing'], className: 'Cleric', level: 1,
    target: fields.Target, attackLine: null, hitLine: null, missLine: null, effectLine: fields.Effect, triggerLine: null, specialLine: fields.Special ?? null,
    requirementLine: null, sustainLine: null, computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: 'Utility',
  } as PcPowerInput, { level: 25, abilities: { str: 10, con: 12, dex: 10, int: 10, wis: 18, cha: 10 } } as never).def;
}

describe('E1 — healing word granted once per day', () => {
  it('the modifies make the card Daily with no Special', () => {
    const out = applyPowerFieldModifications(FIELDS, INITIATE);
    assert.equal(out['Power Usage'], 'Daily');
    assert.equal('Special' in out, false);
    assert.equal(FIELDS.Special.length > 0, true, 'the printed fields are not mutated');
  });

  it('compiled: one use a day, not three an encounter', () => {
    const def = compile(applyPowerFieldModifications(FIELDS, INITIATE));
    assert.equal(def.usage.kind, 'daily');
    assert.equal((def.usage as { uses?: number }).uses ?? 1, 1);
  });

  it("the cleric's own card (no modify) keeps three uses an encounter at 25th level", () => {
    const def = compile(FIELDS);
    assert.equal(def.usage.kind, 'encounter');
    assert.equal((def.usage as { uses?: number }).uses, 3);
  });

  it('an erased Special still takes a usage sentence another rule appends after it', () => {
    const out = applyPowerFieldModifications(FIELDS, [...INITIATE, { field: 'Special', value: 'You can use this power twice per day.', usageSpecial: true, source: 'x' }]);
    assert.equal(out.Special, 'You can use this power twice per day.');
  });
});
