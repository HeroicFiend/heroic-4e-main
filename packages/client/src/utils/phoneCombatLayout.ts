/**
 * 0.8.353 (T-TOUCH2, plan decision 5; 85114FjKwyEp3VtD4ouQ): the phone's combat layout rules, pure.
 *
 * On a phone in a fight the run's cards took most of the map: the room card at the top (folded to one line since
 * 0.8.351), and at the bottom a stack of up to four rows — the hero strip, the folded "Not automated" line, the folded
 * Targets line and the action banner above them all. Decision 5: the bottom stack is at most two rows, the hero strip
 * and ONE more. Which one:
 *   1. the action banner, when it sits at the bottom (a result, a declaration, a window not answered on the map) — it
 *      is the thing happening now; the lines under it come back when it goes;
 *   2. else the Targets line (a card is primed: its Roll button is the next tap), with the notes folded to a chip at
 *      that row's right end;
 *   3. else the notes line.
 * A map pick docked at the top edge is not in the bottom stack.
 *
 * Desktop is untouched: its Center is the pre-0.8.351 one (the hero at the map's middle, never a zoom-out) and its
 * panels keep their places.
 */

export type BottomRow = 'banner' | 'targets' | 'notes';

export interface BottomStackIn {
  /** A phone viewport (VttPage's isPhoneViewport, max-width 767px). */
  phone: boolean;
  /** The engine's phase is a fight (combat or surprise). */
  combat: boolean;
  /** An action banner is up and sits at the bottom (not a map pick docked at the top edge). */
  bannerBottom: boolean;
  /** The folded Targets line is up (a card primed, phone). */
  targetsLine: boolean;
  /** The notes are up and folded to their line. An opened notes panel is the player's choice and is left alone. */
  notesLine: boolean;
}

export interface BottomStack {
  /** The rule applies (a phone in a fight); false = the 0.8.351 stacking, unchanged. */
  on: boolean;
  /** The row above the hero strip. */
  second: BottomRow | null;
  /** Rows that are up but yield their place to `second` (hidden until it goes). */
  yielded: BottomRow[];
  /** The notes ride as a chip at the right end of the Targets line. */
  notesChip: boolean;
}

export function phoneBottomStack(i: BottomStackIn): BottomStack {
  if (!i.phone || !i.combat) return { on: false, second: null, yielded: [], notesChip: false };
  if (i.bannerBottom) {
    const yielded: BottomRow[] = [];
    if (i.targetsLine) yielded.push('targets');
    if (i.notesLine) yielded.push('notes');
    return { on: true, second: 'banner', yielded, notesChip: false };
  }
  if (i.targetsLine) return { on: true, second: 'targets', yielded: [], notesChip: i.notesLine };
  if (i.notesLine) return { on: true, second: 'notes', yielded: [], notesChip: false };
  return { on: true, second: null, yielded: [], notesChip: false };
}

/** Rows the stack shows above the canvas's foot (the hero strip counts as one). */
export function bottomRowCount(s: BottomStack, i: BottomStackIn): number {
  if (!s.on) return 1 + (i.notesLine ? 1 : 0) + (i.targetsLine ? 1 : 0) + (i.bannerBottom ? 1 : 0);
  return 1 + (s.second ? 1 : 0);
}

/** Center frames the hero and the foes in sight inside the open strip only on a phone; a desktop keeps the old Center. */
export function centerFramesFoes(phone: boolean): boolean {
  return phone;
}
