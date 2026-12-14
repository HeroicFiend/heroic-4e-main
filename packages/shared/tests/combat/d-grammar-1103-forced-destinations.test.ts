/**
 * 0.8.348 — lane D-GRAMMAR item 12: forced-move destinations printed in effect text are the move's constraint.
 *
 * Prod ID_FMP_POWER_8233 (Betrayal, Psion At-Will, Ranged 10): Hit "You slide the target 1 square to a square adjacent to an
 *   enemy. …"
 * Prod ID_FMP_POWER_5708 (Saga of the Harrying Foe, Bard Daily, Ranged weapon): Hit "2[W] + Charisma modifier damage, and you
 *   slide the target 5 squares to a space that must be adjacent to an ally. …"
 * Prod ID_FMP_POWER_5157 (Nature's Ally, Warden Encounter, Close burst 3): Hit "You pull the target 2 squares to a space that
 *   must be adjacent to you. …"
 * Before: the spelling "that must be adjacent to", "an adjacent space", "at least one of your allies" and "adjacent to an
 * enemy / one of its allies" compiled no destination — the attacker put the creature anywhere within the distance.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-grammar-1103-forced-destinations.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, mba, monster, pc, runner } from './harness.js';
import type { EncounterSetup, Effect } from '../../src/combat/index.js';
import { createEncounter } from '../../src/combat/setup.js';
import { chebyshev } from '../../src/combat/geometry.js';
import { compileCard } from './d-grammar-1103-kit.js';

const BETRAYAL = compileCard({
  id: 'ID_FMP_POWER_8233', name: 'Betrayal', usage: 'At-Will', action: 'Standard action', attackType: 'Ranged 10', keywords: 'Augmentable, Charm, Implement, Psionic', className: 'Psion',
  Target: 'One enemy', Attack: 'Intelligence vs. Will',
  Hit: 'You slide the target 1 square to a square adjacent to an enemy. The target then makes a melee basic attack as a free action against that enemy, with a bonus to the attack roll equal to your Charisma modifier.',
}).def;
const SAGA = compileCard({
  id: 'ID_FMP_POWER_5708', name: 'Saga of the Harrying Foe', usage: 'Daily', action: 'Standard action', attackType: 'Ranged weapon', keywords: 'Arcane, Psychic, Weapon', className: 'Bard',
  Target: 'One creature', Attack: 'Charisma vs. Will',
  Hit: '2[W] + Charisma modifier damage, and you slide the target 5 squares to a space that must be adjacent to an ally. That ally gains a +2 power bonus to attack rolls against the target until the end of the encounter. In addition, the target takes 10 psychic damage at the end of its turn if it is not adjacent to that ally (save ends).',
}).def;
const NATURES_ALLY = compileCard({
  id: 'ID_FMP_POWER_5157', name: "Nature's Ally", usage: 'Encounter', action: 'Standard action', attackType: 'Close burst 3', keywords: 'Primal, Weapon', className: 'Warden',
  Target: 'One creature in burst', 'Primary Attack': 'Strength vs. Reflex',
  Hit: 'You pull the target 2 squares to a space that must be adjacent to you. Make a secondary attack that is a melee attack against the target.',
}).def;

const forced = (list: Effect[]) => list.find((e): e is Extract<Effect, { kind: 'forcedMove' }> => e.kind === 'forcedMove');

function board(powers: typeof BETRAYAL[], extra: EncounterSetup['combatants'] = []) {
  const setup: EncounterSetup = {
    seed: 3, battlefield: arena(16, 16), objects: [],
    options: { mode: 'delve', exploration: false, autoPlayerReactions: true, autoRolls: { initiative: false } },
    combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 30, powers: [...powers.map(p => ({ ...p, attack: p.attack ? { ...p.attack, bonus: 40 } : p.attack })), mba(3, '1d8', { id: 'mba' })] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
      ...extra,
    ],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return r;
}

describe('D-GRAMMAR #12 — printed forced-move destinations are read', () => {
  it('compiles the three spellings', () => {
    assert.equal(forced(BETRAYAL.hit)?.destination, 'adjacentToEnemy');
    assert.equal(forced(SAGA.hit)?.destination, 'adjacentToAlly');
    assert.equal(forced(SAGA.miss)?.destination, undefined, 'the Miss line was not given (not pasted)');
    assert.equal(forced(NATURES_ALLY.hit)?.destination, 'adjacentToSelf');
  });

  it('Betrayal slides the orc to a square beside the goblin (an enemy of the psion), not anywhere', () => {
    const r = board([BETRAYAL], [monster('goblin', { pos: { x: 6, y: 7, elev: 0 }, initiativeBonus: 0, maxHp: 200 })]);
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: BETRAYAL.id, targetIds: ['orc'] });
    assert.equal(chebyshev(r.at('orc').pos, r.at('goblin').pos), 1, 'the orc ends adjacent to the goblin');
  });

  it('Saga of the Harrying Foe slides its target to a square beside an ally of the bard', () => {
    const r = board([SAGA], [pc('ally', { pos: { x: 6, y: 10, elev: 0 }, initiativeBonus: 0 })]);
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: SAGA.id, targetIds: ['orc'] });
    assert.equal(chebyshev(r.at('orc').pos, r.at('ally').pos), 1, 'the orc ends adjacent to the ally');
  });
});
