/**
 * Update 2 (W1-PENALTY; 25U2YC6U, owed from 0.8.354): a character's conditional defense bonuses at the by-hand
 * table (packages/shared/src/rules/conditionalDefenses.ts).
 *
 * RULES: PHB p.203, Defensive Advantage — "When you have combat advantage against an enemy, you gain a +2 bonus to AC
 * against that enemy's attacks." In the data (prod, read 2026-11-11): statadd AC +2, condition "when you have combat
 * advantage".
 *
 * Run: node --import tsx --test tests/unit/u2-conditional-defenses.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  conditionalDefenseFor, conditionalDefensesStamp, readDefenseCondition, type ConditionalDefenseStamp,
} from '../../packages/shared/src/rules/conditionalDefenses.js';

const DEFENSIVE_ADVANTAGE = { value: 2, type: 'untyped', source: 'Defensive Advantage', conditional: 'when you have combat advantage' };
const facts = (ca: boolean, bloodied = false) => {
  const asked = { ca: 0, bloodied: 0 };
  return { asked, caAgainstAttacker: () => { asked.ca += 1; return ca; }, bloodied: () => { asked.bloodied += 1; return bloodied; } };
};

describe('Update 2 — the stamp carries the build\'s conditional defense bonuses', () => {
  it('Defensive Advantage, as the data gives it', () => {
    const stamp = conditionalDefensesStamp(new Map([['AC', [{ value: 10, type: 'untyped', source: '10', conditional: null }, DEFENSIVE_ADVANTAGE]]]));
    assert.deepEqual(stamp, [{ defense: 'ac', value: 2, source: 'Defensive Advantage', condition: 'when you have combat advantage' }]);
  });
  it('all four defenses, by the builder\'s stat names; a named type is kept', () => {
    const stamp = conditionalDefensesStamp(new Map([
      ['Fortitude Defense', [{ value: 1, type: 'Feat', source: 'A', conditional: 'while bloodied' }]],
      ['Reflex Defense', [{ value: 1, type: 'feat', source: 'B', conditional: 'while bloodied' }]],
      ['Will Defense', [{ value: 3, source: 'C', conditional: 'against fear effects' }]],
      ['Speed', [{ value: 1, source: 'D', conditional: 'while bloodied' }]],
    ]));
    assert.deepEqual(stamp.map(s => `${s.defense}:${s.source}:${s.type ?? '-'}`), ['fortitude:A:feat', 'reflex:B:feat', 'will:C:-']);
  });
  it('an unconditional bonus is the sheet\'s own and never stamped; nor one the builder resolves by what is worn', () => {
    const stamp = conditionalDefensesStamp(new Map([['AC', [
      { value: 2, source: 'Shield', conditional: null },
      { value: 1, source: 'Armor Specialization', conditional: 'wearing:Plate' },
      { value: 1, source: 'Two halves', conditional: 'wearing:Hide; while bloodied' },
      { value: 0, source: 'Nothing', conditional: 'while bloodied' },
    ]]]));
    assert.deepEqual(stamp, []);
  });
  it('no build, no stamp', () => assert.deepEqual(conditionalDefensesStamp(null), []));
});

describe('Update 2 — the conditions the table can judge', () => {
  it('combat advantage, in the wordings a rule may use', () => {
    for (const s of ['when you have combat advantage', 'When you have combat advantage.', 'while you have combat advantage against the attacker', 'if you have combat advantage against that enemy', 'whenever you have combat advantage against it']) {
      assert.equal(readDefenseCondition(s), 'caAgainstAttacker', s);
    }
  });
  it('bloodied', () => {
    for (const s of ['while bloodied', 'when you are bloodied', 'while you’re bloodied']) assert.equal(readDefenseCondition(s), 'bloodied', s);
  });
  it('anything else is not guessed', () => {
    for (const s of ['against opportunity attacks', 'when you have combat advantage and are raging', 'while an ally is bloodied', 'when you grant combat advantage', '', null]) {
      assert.equal(readDefenseCondition(s), null, String(s));
    }
  });
});

describe('Update 2 — what an attack is compared against', () => {
  const stamp: ConditionalDefenseStamp[] = [{ defense: 'ac', value: 2, source: 'Defensive Advantage', condition: 'when you have combat advantage' }];
  it('the report: with combat advantage against the attacker, +2 AC — and the line names the feat', () => {
    assert.deepEqual(conditionalDefenseFor(stamp, 'ac', facts(true)), { total: 2, note: 'Defensive Advantage +2 AC' });
  });
  it('without it, nothing', () => assert.deepEqual(conditionalDefenseFor(stamp, 'ac', facts(false)), { total: 0, note: '' }));
  it('AC only: an attack against Reflex is untouched, and the table is not even asked', () => {
    const f = facts(true);
    assert.deepEqual(conditionalDefenseFor(stamp, 'reflex', f), { total: 0, note: '' });
    assert.equal(f.asked.ca, 0);
  });
  it('a condition the table cannot judge adds nothing', () => {
    assert.deepEqual(conditionalDefenseFor([{ defense: 'ac', value: 4, source: 'Mystery', condition: 'against opportunity attacks' }], 'ac', facts(true, true)), { total: 0, note: '' });
  });
  it('untyped bonuses add; of two bonuses of one type the larger counts; each fact is asked once', () => {
    const f = facts(true, true);
    const many: ConditionalDefenseStamp[] = [
      ...stamp,
      { defense: 'ac', value: 1, type: 'feat', source: 'Small Feat', condition: 'while bloodied' },
      { defense: 'ac', value: 2, type: 'feat', source: 'Large Feat', condition: 'while bloodied' },
      { defense: 'ac', value: 1, source: 'Plain', condition: 'while bloodied' },
    ];
    assert.deepEqual(conditionalDefenseFor(many, 'ac', f), { total: 5, note: 'Defensive Advantage +2 AC, Plain +1 AC, Large Feat +2 AC' });
    assert.deepEqual(f.asked, { ca: 1, bloodied: 1 });
  });
  it('a penalty that holds is counted whatever its type', () => {
    assert.deepEqual(conditionalDefenseFor([{ defense: 'will', value: -2, type: 'feat', source: 'Reckless', condition: 'while bloodied' }], 'will', facts(false, true)), { total: -2, note: 'Reckless −2 Will' });
  });
  it('no stamp (a character saved before this), nothing', () => assert.deepEqual(conditionalDefenseFor(undefined, 'ac', facts(true)), { total: 0, note: '' }));
});
