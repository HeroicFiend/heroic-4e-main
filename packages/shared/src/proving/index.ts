/**
 * Proving Grounds — pure sim layer over the 4e Encounter Engine.
 *
 *   budget.ts      room budgets + the small-party doctrine (§3.18), tiers
 *   brain.ts       the monster brain: nextCommand / runBrainTurn (§3.14)
 *   heroBot.ts     party archetype playbooks for sims and companions
 *   monsterKits.ts MM3-curve quick monsters (the sim's control group)
 *   heroFixtures.ts PHB1 archetype heroes as PcSetups
 *   mapToEncounter.ts Forge delve map → EncounterSetup
 *   sim.ts         the host loop headless: arena fights and whole delves
 *
 *   hostLoop.ts    the host loop's pure pieces (next step, delve policy,
 *                  exploration pathing) shared by sim.ts and the live host
 *   companions.ts  DMG2-style companions as party-side engine combatants
 *
 * The pre-engine autopilot (decide.ts, types.ts, playbooks.ts, its
 * geometry.ts) is gone (Session C): the engine resolves everything and
 * the brain plans over the engine view. parseRange.ts stays — the
 * monster compiler reads range lines with it.
 */

export * from './rng.js';
export * from './dice.js';
export * from './runTypes.js';
export * from './parseRange.js';
export * from './budget.js';
export * from './hostLoop.js';
export * from './companions.js';
export * from './brain.js';
export * from './heroBot.js';
export * from './monsterKits.js';
export * from './heroFixtures.js';
export { mapToBattlefield, mapToEncounter, mapToEncounterSetup } from './mapToEncounter.js';
export type { ForgeMapInput, MapConversion } from './mapToEncounter.js';
export * from './sim.js';
