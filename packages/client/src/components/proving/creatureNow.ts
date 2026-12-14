/**
 * U-FLOW (everything release 1103, a user's target pane — NrlHWRwA): what is ON a creature right now, as one plain
 * model. The delve builds it from the engine's view (`creatureNowFromView`, engineUi.ts); a DM's campaign table can
 * build it from a token (F-TABLE) — nothing here imports the engine, so the card that renders it (CreatureNowCard)
 * can sit on either table.
 */

/** One thing on the creature: the condition or effect, its clock ("save ends", "until the end of Borin's next turn")
 *  and who put it there, when the reader may know. */
export interface CreatureNowEffect {
  label: string;
  clock: string | null;
  source: string | null;
}

export interface CreatureNow {
  id: string;
  name: string;
  side: 'party' | 'enemy' | 'neutral';
  /** State, never numbers, for a creature the reader does not know the hit points of. */
  wound: 'healthy' | 'bloodied' | 'down' | 'dead';
  /** Known hit points (own side, or a DM's table). */
  hp?: number;
  maxHp?: number;
  tempHp?: number;
  /** 0.8.351 (F-MISC): the table's standing misc defense numbers, "AC +2, Will −1" (absent = none). */
  miscDefense?: string;
  markedBy: string | null;
  /** 0.8.366 (Enr252Ol): the mark's penalty when not the printed 2 (the marker's Mark of Warding: 3). */
  markPenalty?: number;
  /** "Quarry of Borin", "Cursed by Ash" … */
  designations: string[];
  effects: CreatureNowEffect[];
  /** 0.8.354 (6k5P60cC): the creature's compendium entry (`/entry/<uuid>`), where the reader may open it — a
   *  delve's monsters, or any monster for a table's DM. The card links it in a new tab. Absent = no link. */
  entryHref?: string | null;
}

/** "Slowed · save ends" — the chip's text; the source goes on the hover. */
export function effectChipText(e: CreatureNowEffect): string {
  if (!e.clock) return e.label;
  // A label that already carries its clock ("Dazed (save ends)") is not told twice.
  return e.label.toLowerCase().includes(e.clock.toLowerCase()) ? e.label : `${e.label} · ${e.clock}`;
}

/** How many things the "On it now" block lists — the card says "Nothing on it" at zero. */
export function nowCount(c: Pick<CreatureNow, 'markedBy' | 'designations' | 'effects' | 'tempHp' | 'miscDefense'>): number {
  return (c.markedBy ? 1 : 0) + c.designations.length + c.effects.length + ((c.tempHp ?? 0) > 0 ? 1 : 0) + (c.miscDefense ? 1 : 0);
}

export function woundWord(w: CreatureNow['wound']): string {
  return w === 'healthy' ? 'Unhurt' : w === 'bloodied' ? 'Bloodied' : w === 'down' ? 'Down' : 'Dead';
}
