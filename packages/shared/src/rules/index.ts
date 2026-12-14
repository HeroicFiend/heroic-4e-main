/**
 * D&D 4e Rules Engine — shared by client and server.
 *
 * Pure functions and types with no Vue reactivity or DB dependencies.
 * This is the single source of truth for all 4e rules calculations.
 */

// Phase 0: Types and constants
export * from './types.js';
export * from './constants.js';

// Phase 1: Core calculators
export * from './abilities.js';
export * from './bonusStacking.js';
export * from './defenses.js';
export * from './alwaysActiveItems.js';
export * from './weaponImplementMath.js';
export * from './slots.js';
export * from './skills.js';

// Phase 2: Advanced rules engines
export * from './multiclass.js';
export * from './hybrid.js';
export * from './psionic.js';
export * from './spellbook.js';
export * from './replacements.js';
export * from './choicePackages.js';
export * from './retraining.js';
export * from './validation.js';
export * from './overrides.js';
export * from './liveState.js';
export * from './damageIntake.js';
export * from './characterXp.js';
export * from './masterworkArmor.js';
