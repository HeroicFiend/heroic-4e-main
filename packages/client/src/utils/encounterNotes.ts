/**
 * lane V (Discord): "build out an encounter the way they're presented in published adventures, with notes
 * about obstacles and interactable items and tactics, then save that entire layout for later". The Encounter Builder
 * saved one free note with the roster. An encounter now carries three notes of its own — tactics, terrain and
 * features, and the free note — saved with it (its prep document's payload and the autosaved draft), shown when it is
 * opened, and carried into the Encounter Tracker when it is imported there.
 *
 * Old saves have `notes` only: it stays the free note, so nothing already written moves.
 */

export interface EncounterNotes {
  tactics: string;
  terrain: string;
  /** The free note (the field the builder always had). */
  notes: string;
}

/** What the tracker shows above its list after an import: the encounter's name and its notes. */
export interface EncounterBriefing extends EncounterNotes { name: string }

export const ENCOUNTER_NOTE_MAX = 8000;

const text = (v: unknown): string => (typeof v === 'string' ? v.slice(0, ENCOUNTER_NOTE_MAX) : '');

/** The notes on a saved encounter's payload (or the builder's draft); missing fields are empty. */
export function readEncounterNotes(payload: unknown): EncounterNotes {
  const o = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
  return { tactics: text(o.tactics), terrain: text(o.terrain), notes: text(o.notes) };
}

export function hasEncounterNotes(n: EncounterNotes | null | undefined): boolean {
  return !!n && [n.tactics, n.terrain, n.notes].some(s => s.trim().length > 0);
}

/** The briefing an import hands the tracker, or null when the encounter has no notes. */
export function briefingFrom(name: string, payload: unknown): EncounterBriefing | null {
  const n = readEncounterNotes(payload);
  return hasEncounterNotes(n) ? { name: name.trim() || 'Encounter', ...n } : null;
}

/** A briefing read back from the tracker's own storage slot. */
export function hydrateBriefing(raw: unknown): EncounterBriefing | null {
  if (!raw || typeof raw !== 'object') return null;
  return briefingFrom(text((raw as Record<string, unknown>).name), raw);
}

/** The labelled sections a briefing shows, in reading order, empty ones left out. */
export function briefingSections(n: EncounterNotes): Array<{ label: string; text: string }> {
  return [
    { label: 'Tactics', text: n.tactics },
    { label: 'Terrain and features', text: n.terrain },
    { label: 'Notes', text: n.notes },
  ].filter(s => s.text.trim().length > 0);
}
