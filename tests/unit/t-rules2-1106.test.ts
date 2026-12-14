/**
 * 0.8.353 — lane T-RULES2: the death-save rule outside the engine and the stabilized display, re-checked against prod's
 * glossary "Dying and Death" (92102ee7-…, re-read Nov 6):
 *   "Death Saving Throw: … A death saving throw works just like any other saving throw …
 *    9 or Lower: … If this result comes up three times before the adventurer takes a short or an extended rest, he or she dies.
 *    10–19: No change.
 *    20 or Higher: … able to spend a healing surge. If the adventurer has at least one surge left and now spends it, he or
 *    she is considered to have 0 hit points, and then the healing surge restores hit points as normal. …"
 *
 * Item 3 — useCombatResources.rollDeathSave (the campaign table's HP drawer) is run, not only read: the RC table, no
 *   "three 10+ = stabilized", and the two guards this lane added (a dead character, a conscious one); the drawer adds the
 *   saving-throw bonus.
 * Item 5 — the Encounter Tracker keeps failed death saves until a rest (B-RULES4 found reviveWithSurge wiping them; so did
 *   applyHealing, the surge spend on a natural 20 and typing the hit points); T-RULES' stabilized chip is on main.
 *
 * Run: node --import tsx --test tests/unit/t-rules2-1106.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ref } from 'vue';
import {
  makeCombatant, applyDamage, applyHealing, reviveWithSurge, reviveOnNaturalTwenty, spendSurge, rollDeathSave, endEncounter, isDead, isDying,
  type Combatant, type TrackerState,
} from '../../packages/client/src/utils/encounterTracker.ts';
import { useCombatResources } from '../../packages/client/src/composables/useCombatResources.ts';

const src = (rel: string): string => readFileSync(new URL(`../../packages/client/src/${rel}`, import.meta.url), 'utf8');
/** A d20 that always shows `n`. */
const d20 = (n: number) => () => (n - 1) / 20 + 0.001;
const fighter = (over: Partial<Combatant> = {}): Combatant => ({
  ...makeCombatant({ id: 'f', name: 'Boring Fighter', kind: 'pc', hp: 30, maxHp: 30 }), surges: 3, surgeValue: 7, ...over,
});

// ── Item 5: the Encounter Tracker ──────────────────────────────────────────────────────────────────────────────────────

test('tracker: waking up keeps the failed death saves — surge on a 20, a heal, the DM\'s typed surge', () => {
  const down = fighter({ hp: -4, deathSaves: { successes: 0, failures: 2 } });
  assert.deepEqual(reviveWithSurge(down, 7).deathSaves, { successes: 0, failures: 2 }, 'reviveWithSurge (B-RULES4)');
  assert.equal(reviveWithSurge(down, 7).hp, 7);
  assert.deepEqual(applyHealing(down, 10).deathSaves, { successes: 0, failures: 2 }, 'a heal');
  assert.equal(applyHealing(down, 10).hp, 10, 'still counted up from 0');
  const surge = reviveOnNaturalTwenty(down);
  assert.equal(surge.spent, true);
  assert.equal(surge.combatant.hp, 7, 'the surge value from 0');
  assert.deepEqual(surge.combatant.deathSaves, { successes: 0, failures: 2 }, 'the natural 20\'s surge');
  assert.deepEqual(spendSurge(down).combatant.deathSaves, { successes: 0, failures: 2 });
});

test('tracker: dropping again the same fight starts from the failures already rolled — one more 9 is the third', () => {
  let c = fighter({ hp: -4, deathSaves: { successes: 0, failures: 2 } });
  c = reviveWithSurge(c, 7);
  assert.equal(isDying(c), false);
  assert.equal(isDead(c), false, 'two failures and awake is alive');
  c = applyDamage(c, 9);
  assert.equal(isDying(c), true);
  const { outcome, combatant } = rollDeathSave(c, d20(9));
  assert.equal(outcome.failures, 3);
  assert.equal(outcome.dead, true);
  assert.equal(isDead(combatant), true);
});

test('tracker: End encounter (the rest point) still clears them', () => {
  const s: TrackerState = { combatants: [fighter({ hp: 5, deathSaves: { successes: 0, failures: 2 } })], round: 3, activeId: null, turnIndex: 0, started: true } as TrackerState;
  assert.deepEqual(endEncounter(s).combatants[0].deathSaves, { successes: 0, failures: 0 });
});

test('tracker page: typing hit points keeps the failures; Roll only while dying; the kept pips say "until a rest"', () => {
  const page = src('pages/EncounterTrackerPage.vue');
  const setHp = page.slice(page.indexOf('function setHp('), page.indexOf('function setDead('));
  assert.doesNotMatch(setHp, /failures: 0/);
  assert.match(page, /<button v-if="isDying\(c\)" class="etr-btn etr-btn--sm" @click="deathSave\(c\)">Roll<\/button>/);
  assert.match(page, /until a rest<\/span>/);
});

test('table/tracker show a stabilized dying hero as stabilized (T-RULES 0.8.351 — on main)', () => {
  const mirrors = src('composables/useEngineMirrors.ts');
  // The token chip right after "dying", and the tracker row's condition — both keyed on the engine's `status.stable`.
  assert.match(mirrors, /if \(c\.status\.dying && c\.status\.stable\) \{[\s\S]{0,200}conditionId: 'stabilized'/);
  assert.match(mirrors, /\.\.\.\(c\?\.status\.dying && c\.status\.stable \? \['stabilized'\] : \[\]\)/);
  // …and the HP drawer reads `stabilized` (no roll button while stable).
  assert.match(mirrors, /c\.status\.stable \? \{ stabilized: true \} : \{\}/);
  const vtt = src('pages/VttPage.vue');
  assert.match(vtt, /case 'Stabilized':[\s\S]{0,300}is stable`/);
});

// ── Item 3: the table's HP drawer (useCombatResources.rollDeathSave) ──────────────────────────────────────────────────

const drawer = (over: Record<string, unknown> = {}) => {
  const c = useCombatResources(ref(null), ref({ currentHp: -2, maxHp: 40, surgesPerDay: 8, surgesRemaining: 3, ...over } as never));
  c.initialize();
  return c;
};

test('rollDeathSave: 9 or lower is one failure; 10 and 19 change nothing; three 10+ never stabilize', () => {
  const c = drawer();
  for (const n of [10, 19, 15]) {
    const r = c.rollDeathSave(n);
    assert.equal(r.result, 'none', `a ${n}`);
    assert.equal(r.failures, 0);
  }
  assert.equal(c.isStabilized.value, false, 'no success track');
  assert.equal(c.deathSaves.value.successes, 0);
  const f = c.rollDeathSave(9);
  assert.equal(f.result, 'fail');
  assert.equal(f.failures, 1);
  assert.equal(f.dead, false);
  assert.equal(c.deathSaves.value.failures, 1);
});

test('rollDeathSave: 20 or higher spends a surge, hit points from 0, failures kept; no surge = nothing', () => {
  const c = drawer({ deathSaves: { successes: 0, failures: 1 } });
  const r = c.rollDeathSave(20);
  assert.equal(r.result, 'surge');
  assert.equal(r.surgeSpent, true);
  assert.equal(c.currentHp.value, 10, 'surge value 40/4, counted from 0 — not from −2');
  assert.equal(c.surgesRemaining.value, 2);
  assert.equal(c.deathSaves.value.failures, 1, 'failures stand until a rest');
  const totalWithBonus = drawer().rollDeathSave(21);
  assert.equal(totalWithBonus.result, 'surge', 'a total of 20+ (d20 + save bonus), not only a natural 20');
  const none = drawer({ surgesRemaining: 0 });
  const n = none.rollDeathSave(20);
  assert.equal(n.surgeSpent, false);
  assert.equal(none.currentHp.value, -2);
});

test('rollDeathSave: the third failure kills; a dead character rolls no fourth; a conscious one rolls none; a stabilized one makes none', () => {
  const c = drawer({ deathSaves: { successes: 0, failures: 2 } });
  const third = c.rollDeathSave(3);
  assert.equal(third.dead, true);
  assert.equal(c.isDead.value, true);
  const fourth = c.rollDeathSave(1);
  assert.equal(fourth.result, 'dead');
  assert.equal(c.deathSaves.value.failures, 3, 'was 4');
  const up = drawer({ currentHp: 12 });
  assert.equal(up.rollDeathSave(2).result, 'notDying');
  assert.equal(up.deathSaves.value.failures, 0, 'a conscious character took a failure before');
  const st = drawer();
  assert.equal(st.stabilize(15), true);
  assert.equal(st.rollDeathSave(1).result, 'stable');
  assert.equal(st.deathSaves.value.failures, 0);
});

test('the HP drawer\'s death save adds the saving-throw bonus ("works just like any other saving throw")', () => {
  const vtt = src('pages/VttPage.vue');
  const fn = vtt.slice(vtt.indexOf('async function onRollDeathSave('), vtt.indexOf('function deathSaveOutcomeText('));
  assert.match(fn, /dice\.rollAndSave\(mySaveBonus\.value > 0 \? `1d20\+\$\{mySaveBonus\.value\}` : '1d20'/);
  assert.match(vtt, /r\.result === 'dead'\) return `is already dead/);
});
