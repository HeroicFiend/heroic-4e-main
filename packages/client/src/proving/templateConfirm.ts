/**
 * 0.8.351 (lane T-WALLS — owed by U-VERIFY-VTT item 12): the targeting bar's confirm button once a template is placed.
 *
 * It read "Roll vs 0 targets" and was disabled whenever no creature stood in the template, so a wall or zone attack card
 * could not be placed on empty squares — the common case, a wall across a corridor (Harken's Heart Druid's Wall of
 * Thorns at an engine table). By the card the Effect happens with nobody in the area; the engine already accepts the
 * use (an "each creature" area attack with no one inside lays its zone). When the compiled card says its Effect lays a
 * zone, a wall or a conjuration (`ViewPowerRow.laysArea`, readers/laysArea-1105.ts) and nobody is picked, the button
 * reads "Place" and is enabled. A card whose target line COUNTS creatures ("one creature in the wall") still needs its
 * pick — the engine refuses that use without one.
 */

export interface TemplateConfirmInput {
  /** Squares placed (the burst / blast / wall). */
  cells: number;
  /** Creatures picked in the bar. */
  selected: number;
  /** The card rolls an attack (an attack line, or the engine's own attack). */
  attack: boolean;
  /** The compiled card's Effect lays a zone, a wall or a conjuration. */
  laysArea: boolean;
  /** The card's target line counts creatures (not "each creature in …"). */
  counted: boolean;
  /** 0.8.353 (T-WALLS2): the creatures in the template the card may target (the bar's chips). Absent = not known. */
  eligible?: number;
  /** 0.8.353 (T-WALLS2): how many a counted line takes ("one creature" = 1). Absent = no cap is shown. */
  max?: number;
}

export function templateConfirm(i: TemplateConfirmInput): { label: string; disabled: boolean } {
  if (!i.attack) return { label: 'Confirm', disabled: i.cells === 0 };
  if (i.selected === 0 && i.laysArea && !i.counted) return { label: 'Place', disabled: i.cells === 0 };
  // 0.8.353 (T-WALLS2): a counted line ("One creature in burst", "one creature in the wall") with NOBODY it could target in
  // the squares lays its Effect with no target — the engine takes that use (attack.ts `emptyPlacement`).
  if (i.selected === 0 && i.laysArea && i.counted && i.eligible === 0) return { label: 'Place', disabled: i.cells === 0 };
  // 0.8.353 (T-WALLS2): the chips preselect everyone the template covers; a counted line takes only its count — say so on
  // the button rather than letting the engine refuse the whole use.
  if (i.counted && i.max != null && i.selected > i.max) return { label: `Pick ${i.max} of ${i.selected}`, disabled: true };
  return { label: `Roll vs ${i.selected} target${i.selected === 1 ? '' : 's'}`, disabled: i.cells === 0 || i.selected === 0 };
}

/** 0.8.353 (T-WALLS2): how many creatures a counted engine target line takes (the seat's `cap` rule). */
export function countCap(targets: { count: number | string } | null | undefined): number | undefined {
  const cnt = targets?.count;
  if (cnt == null || cnt === 'each') return undefined;
  return typeof cnt === 'number' ? cnt : cnt === 'three' ? 3 : cnt === 'two' ? 2 : 1;
}

/**
 * 0.8.353 (T-WALLS2 — item 2: the by-hand table keeps the old empty-placement rule): a by-hand (non-engine) table has no
 * compiled card, so whether the use LAYS something is read from the printed card — a wall card (its range line is a wall:
 * the use makes the wall), the Zone keyword, or an Effect that creates a zone, a wall or a conjuration ("The burst creates
 * a zone …", "conjures a wall of …", "the zone lasts …"). Hit and Miss lines are not read (they need a creature).
 */
export function printedLaysArea(p: { keywords?: readonly string[] | null; effectLine?: string | null }, form: string | null | undefined): boolean {
  if (form === 'wall') return true;
  if ((p.keywords ?? []).some(k => /^zone$/i.test(k.trim()))) return true;
  return LAYS_TEXT.test(p.effectLine ?? '');
}
const LAYS_TEXT = /\b(?:creates?|conjures?|fills?|makes?)\s+(?:an?\s+)?(?:[a-z'-]+\s+){0,4}(?:zone|wall|barrier)\b|\bthe\s+zone\b/i;

/** 0.8.353 (T-WALLS2): the printed target line counts creatures ("One creature in burst", "up to two enemies"). */
export function printedCounted(targetLine: string | null | undefined): boolean {
  const t = (targetLine ?? '').trim();
  if (!t || /\b(?:each|every|all)\b/i.test(t)) return false;
  return /^(?:one|two|three|four|five|up\s+to\s+\w+|a|an)\b/i.test(t);
}

/** The engine's target line counts creatures (the seat's own `counted` rule in `provingConfirmTemplate`). */
export function countsTargets(targets: { count: number | string; filter?: string } | null | undefined): boolean {
  return !!targets && targets.count !== 'each' && targets.filter !== 'self';
}
