import { test } from 'node:test';
import assert from 'node:assert';
import { resolveDamageIntake, applicableEntries } from '../../packages/shared/src/rules/damageIntake.js';

// A user's druid example (Discord 2026-08-14), RAW mode: overlapping
// resistances don't stack — highest (Primal Swarm 4) applies, then the
// Scattered Form halving, then temp HP.
test('druid example — RAW non-stacking resistances', () => {
  const r = resolveDamageIntake(20, {
    resistances: [
      { label: 'Resist all 2', value: 2 },
      { label: 'Primal Swarm 4', value: 4 },
    ],
    vulnerabilities: [],
    halvings: [{ label: 'Scattered Form' }],
    tempHp: 2,
  });
  // 20 − 4 = 16 → half = 8 → temp 2 → 6 to HP
  assert.equal(r.final, 6);
  assert.equal(r.tempHpConsumed, 2);
  assert.match(r.steps[0].label, /Primal Swarm 4 \(highest applies/);
});

// Same numbers with the resistAllStacks house rule ON — a user's worked
// order: 20 − 2 − 4 = 14 → half = 7 → temp 2 → 5.
test('druid example — resistAllStacks house rule', () => {
  const r = resolveDamageIntake(20, {
    resistances: [
      { label: 'Resist all 2', value: 2 },
      { label: 'Primal Swarm 4', value: 4 },
    ],
    vulnerabilities: [],
    halvings: [{ label: 'Scattered Form' }],
    tempHp: 2,
    houseRules: { resistAllStacks: true },
  });
  assert.equal(r.final, 5);
  assert.equal(r.tempHpConsumed, 2);
});

// RC "Half Damage" example: Albanon (weakened) ice storm 16 cold vs a
// fire giant with vulnerable 5 cold → 21 → halved → 10.
test('Albanon example — vulnerability before halving', () => {
  const r = resolveDamageIntake(16, {
    resistances: [],
    vulnerabilities: [{ label: 'Vulnerable 5 cold', value: 5 }],
    halvings: [{ label: 'Weakened (attacker)' }],
    tempHp: 0,
  });
  assert.equal(r.final, 10);
});

// Double halving stacks multiplicatively with per-step floor.
test('Scattered Form + Insubstantial halve twice', () => {
  const r = resolveDamageIntake(15, {
    resistances: [],
    vulnerabilities: [],
    halvings: [{ label: 'Scattered Form' }, { label: 'Insubstantial' }],
    tempHp: 0,
  });
  // 15 → 7 → 3
  assert.equal(r.final, 3);
});

test('temp HP absorbs and reports consumption; damage never negative', () => {
  const r = resolveDamageIntake(5, {
    resistances: [{ label: 'Resist all 10', value: 10 }],
    vulnerabilities: [],
    halvings: [],
    tempHp: 8,
  });
  assert.equal(r.final, 0);
  assert.equal(r.tempHpConsumed, 0);
});

test('applicableEntries matches typed + all, skips other types', () => {
  const out = applicableEntries(
    [
      { type: 'fire', value: 5 },
      { type: 'all', value: 2 },
      { type: 'cold', value: 10 },
    ],
    'fire',
  );
  assert.deepEqual(out.map(o => o.value), [5, 2]);
});
