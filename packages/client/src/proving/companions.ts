/**
 * Proving Grounds — companions.
 *
 * The definitions moved to the shared package (Session C) so the engine,
 * the sim and the lobby read one roster; this module keeps the client's
 * import path.
 */

export {
  COMPANIONS, companionByKey, companionSetup, type CompanionDef,
} from '@heroic4e/shared/proving/companions.js';
