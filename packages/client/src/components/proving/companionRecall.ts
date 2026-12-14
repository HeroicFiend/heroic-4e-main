/**
 * pass69 — the recall button for a dismissed animal companion.
 *
 * A Sentinel's animal companion that drops to 0 hit points "disappears as the
 * primal magic that sustains it dissipates" (Player Essentials: Heroes of the
 * Forgotten Kingdoms, Animal Companion) — so it is off the board, has no view
 * row of its own, and nothing in the seat's bar could bring it back. Its owner
 * carries the row instead: `ViewCombatant.dismissedCompanions`, published by
 * the engine view from the same predicate the `RecallCompanion` command's
 * legality uses.
 *
 * This module is the button's model only — the label, the enabled state and the
 * reason it is greyed. Dispatch goes through the seat's ordinary command path,
 * the one Second Wind uses, so a non-host seat works.
 */

import type { PlayerView } from '@heroic4e/shared/combat/types.js';

export interface CompanionRecallButton {
  /** The dismissed companion's combatant id — the command's `companionId`. */
  companionId: string;
  /** "Recall Bear Companion" */
  label: string;
  /** "Recall companion — minor action, 1 surge" */
  title: string;
  enabled: boolean;
  /** Why it is greyed, when it is. */
  whyNot: string | null;
}

/**
 * The recall buttons this seat should show, in the order the view published
 * them. Empty whenever nothing of the seat's is dismissed — the row appears
 * only when there is something to call back.
 */
export function companionRecallButtons(
  view: Pick<PlayerView, 'combatants'> | null | undefined,
  meId: string | null | undefined,
  opts: { inFlight?: boolean } = {},
): CompanionRecallButton[] {
  if (!view || !meId) return [];
  const me = view.combatants.find(c => c.id === meId);
  const rows = me?.dismissedCompanions ?? [];
  return rows.map(row => {
    const whyNot = opts.inFlight ? 'a command is already in flight' : row.whyNot ?? null;
    return {
      companionId: row.id,
      label: `Recall ${row.label}`,
      title: `Recall companion — ${row.costLabel}`,
      enabled: row.canRecall && !opts.inFlight,
      whyNot: row.canRecall && !opts.inFlight ? null : whyNot ?? 'not available now',
    };
  });
}
