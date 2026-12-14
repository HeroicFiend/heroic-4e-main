/**
 * The builder's cloud save refuses a character with neither a race nor a class (it would load as a blank sheet,
 * "save needs repair"). (jSwkUxBA): that refusal used to be written into the store's page-level `error`,
 * which BuilderPage draws INSTEAD of the builder — and neither New (reset) nor Retry (init, a no-op once ready) cleared
 * it, so every new character met the same error until the page was reloaded. A refused save is now a sentence on its
 * own (`saveError`, shown as a toast), never the page's error.
 */
export interface SaveGuardInput {
  raceInternalId: string | null | undefined;
  classInternalId: string | null | undefined;
}

/** The sentence a save is refused with, or null when the character can be saved. */
export function emptySaveRefusal(input: SaveGuardInput): string | null {
  if (input.raceInternalId || input.classInternalId) return null;
  return 'Nothing saved: this character has no race and no class yet. Pick at least one of them (Race or Class step), then save.';
}

/**
 * What the builder page's error screen's Retry should do: a store whose data never loaded retries the load; a store
 * that is ready only has a stale message to drop (its `init()` returns at once and would leave the screen up).
 */
export function retryAction(ready: boolean): 'init' | 'clear' {
  return ready ? 'clear' : 'init';
}
