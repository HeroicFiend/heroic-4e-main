/**
 * 0.8.363 (lane E) — a user's hybrid druid|fighter "Stamp" (ticket 95lkHNlqrQ7iKgz3YuVP).
 * Combat Challenge (Hybrid) (ID_FMP_CLASS_FEATURE_1528, prod): "Every time you attack an enemy with your fighter powers or
 * your fighter paragon path powers, whether the attack hits or misses, you can choose to mark that target. …"
 * The seat scopes the feature's own-attack triggers to the fighter class (the mark rides `afterAttack`; 0.8.291 scoped `hit`
 * only), and "fighter paragon path powers" joins the held path's powers only when the path's prerequisite names fighter
 * (Stamp's Blood Moon Stalker, ID_FMP_PARAGON_PATH_266: "Druid, wild shape power" — not a fighter path).
 *
 * Run: node --import tsx --test tests/unit/e-1205-hybrid-class-scope.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { bindClassParagonPath, scopeHybridClassTriggers } from '../../packages/client/src/proving/heroSetup.ts';

const CC_HYBRID = 'Every time you attack an enemy with your fighter powers or your fighter paragon path powers, whether the attack hits or misses, you can choose to mark that target. The mark lasts until the end of your next turn.';
/** Stamp's seated Combat Challenge triggers, as the run's setup carried them. */
const stampTriggers = () => [
  { when: 'afterAttack', filter: { primaryTargetOnly: true }, then: { effects: [{ kind: 'mark', duration: 'eont', feature: 'combatChallenge', who: 'target' }] }, actionCost: 'none', auto: true, label: 'Combat Challenge — mark', feature: 'combatChallenge' },
  { when: 'markedEnemyAttacksOther', who: 'marked', filter: { onlyIfMarkedByMe: true, onlyIfNotIncludingMe: true, adjacent: true, markFeature: 'combatChallenge' }, then: { usePower: '$mba' }, actionCost: 'immediateInterrupt', auto: true, label: 'Combat Challenge — marked enemy attacks another', feature: 'combatChallenge' },
] as Array<{ when: string; who?: string; filter?: { powerClass?: string[] } }>;

describe('scopeHybridClassTriggers + bindClassParagonPath (95lkHNlq)', () => {
  it("the mark (afterAttack) rides fighter powers only; the marked enemy's punishment is not the owner's attack and is left alone", () => {
    const t = stampTriggers();
    scopeHybridClassTriggers(t as never, 'fighter', CC_HYBRID);
    assert.deepEqual(t[0].filter?.powerClass, ['fighter', '$paragonpath:fighter']);
    assert.equal(t[1].filter?.powerClass, undefined);
  });

  it("Stamp's path (Blood Moon Stalker: \"Druid, wild shape power\") is no fighter path: the word is dropped", () => {
    const t = stampTriggers();
    scopeHybridClassTriggers(t as never, 'fighter', CC_HYBRID);
    assert.deepEqual(bindClassParagonPath(t as never, ['id_fmp_paragon_path_266'], 'Druid, wild shape power'), []);
    assert.deepEqual(t[0].filter?.powerClass, ['fighter']);
  });

  it('a fighter paragon path (prerequisite "Fighter") adds its powers', () => {
    const t = stampTriggers();
    scopeHybridClassTriggers(t as never, 'fighter', CC_HYBRID);
    assert.deepEqual(bindClassParagonPath(t as never, ['id_fmp_paragon_path_1'], 'Fighter'), ['fighter']);
    assert.deepEqual(t[0].filter?.powerClass, ['fighter', 'id_fmp_paragon_path_1']);
  });

  it('a feature that names no paragon path (Hunter\'s Quarry (Hybrid) style) gets the class alone; unknown prerequisite drops the word', () => {
    const t = stampTriggers();
    scopeHybridClassTriggers(t as never, 'ranger', 'Once per turn, when you hit your quarry with a ranger power, you deal extra damage.');
    assert.deepEqual(t[0].filter?.powerClass, ['ranger']);
    const u = stampTriggers();
    scopeHybridClassTriggers(u as never, 'fighter', CC_HYBRID);
    bindClassParagonPath(u as never, ['id_fmp_paragon_path_9'], null);
    assert.deepEqual(u[0].filter?.powerClass, ['fighter']);
  });
});
