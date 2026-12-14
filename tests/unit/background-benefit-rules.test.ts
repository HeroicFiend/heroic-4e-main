import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backgroundBenefitRules } from '../../scripts/background-benefit-rules.mjs';
import { readFileSync } from 'node:fs';
const sql = readFileSync(new URL('../../scripts/repair-aglarond-background.sql', import.meta.url), 'utf8');
const benefit = sql.split('$benefit$')[1];
const oldRules = JSON.parse(sql.split('$old$')[1]);
const fixedRules = JSON.parse(sql.split('$fixed$')[1]);

test('Aglarond: fixed Elven grant, class skill, and exactly one +1 bonus', () => {
  assert.deepEqual(fixedRules, [
    { tag: 'grant', attrs: { name: 'ID_FMP_LANGUAGE_4', type: 'Language' } },
    { tag: 'modify', attrs: { name: 'Perception', type: 'Skill Training', Field: 'UniversalClassSkill', value: 'true' } },
    ...oldRules,
  ]);
  assert.deepEqual(backgroundBenefitRules(benefit, { Elven: 'ID_FMP_LANGUAGE_4' }), fixedRules);
  assert.equal(backgroundBenefitRules(benefit).filter(r => r.tag === 'grant').length, 0);
});

test('same sentence: language preceding multiple class skills does not swallow them', () => {
  const rules = backgroundBenefitRules('You add Dwarven and Elven to your list of languages known, you add Athletics and Nature to your class skill list, and you gain a +1 bonus to Athletics checks and Nature checks.', { Dwarven: 'd', Elven: 'e' });
  assert.deepEqual(rules.map(r => r.attrs.name), ['d', 'e', 'Athletics', 'Nature', 'Athletics Misc', 'Nature Misc']);
});

test('existing standalone skill clauses and Oxford lists remain supported', () => {
  const rules = backgroundBenefitRules('You add Arcana, History, and Religion to your class skill list. You gain a +2 bonus to Religion checks.');
  assert.deepEqual(rules.map(r => r.attrs.name), ['Arcana', 'History', 'Religion', 'Religion Misc']);
});

test('optional, conditional, unknown, and alternative grants remain prose', () => {
  for (const text of [
    'You may add Elven to your list of languages known.',
    'If you are an elf, you add Elven to your list of languages known.',
    'You add Elven or Dwarven to your list of languages known.',
    'You add Unknown to your list of languages known.',
    'You add Perception or Nature to your class skill list.',
    'You add Perception to your class skill list if you are an elf.',
  ]) assert.deepEqual(backgroundBenefitRules(text, { Elven: 'e', Dwarven: 'd' }), [], text);
});
