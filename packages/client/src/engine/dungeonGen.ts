/**
 * Dungeon Forge — layout generation. S10 (D8, Session H): the generator lives in shared so the server can
 * regenerate a delve's layout from its seed at submit; this module re-exports it for the client's importers.
 */
export * from '@heroic4e/shared/proving/dungeonGen.js';
