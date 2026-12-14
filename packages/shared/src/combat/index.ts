/**
 * 4e Encounter Engine — public surface.
 *
 *   createEncounter(setup) → EncounterState
 *   propose(state, command) → Legality
 *   execute(state, command, rng) → { state, events, legality }
 *   decisions(state) → Decision[]
 *   view(state, forSide | uid) → PlayerView
 *   replay(setup, commands, rngLog) → { state, events }
 *
 * Pure TypeScript: no Vue, no Firestore, no Pixi. See
 * plans/proving-grounds/ENCOUNTER-ENGINE-PLAN.md §3.
 */

export * from './types.js';
export * from './rng.js';
export * from './engine.js';
export * from './view.js';
export * from './redact.js';
export * from './replay.js';
export * from './conditions.js';
export * from './geometry.js';
export * from './modifiers.js';
export * from './durations.js';
export * from './effectText.js';
export * from './compileMonster.js';
export * from './featureOverrides.js';
export * from './compilePcPower.js';
export * from './families.js';
export * from './noteSuggestions.js';
export * from './compileFeature.js';
export * from './compileItemPower.js';
export * from './describe.js';
export * from './logEntries.js';

export * from './sourceLedger.js';
export * from './compilePowerWithLedger.js';
