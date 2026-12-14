/**
 * What the session log panel prints for one structured combat-log entry, and
 * whether a reader sees it at all — kept out of SessionLogPanel.vue so the two
 * rules are testable (tests/unit/combat-log-line-0924.test.ts).
 *
 * 0.8.317 ("attacks not showing up in the log at all"): two ways an entry
 * the engine DID write never read as anything at the table.
 *
 *   1. An entry whose actor is hidden — an attacker nobody at the table has
 *      seen, "Something in the dark" — was dropped whole for every reader
 *      without the DM's math: a co-op guest, a player at a DM's table. So a
 *      guest took 7 damage from the dark and the log said nothing at all. An
 *      attack or damage that LANDED ON THE PARTY is something the table hears,
 *      so it shows, with the actor masked as "???" (the combat-log plan:
 *      hidden actors are masked for players). Everything else a hidden actor
 *      does — a DM's secret Stealth roll, a hidden monster's save, its attack
 *      on another monster — stays off a player's log, as before.
 *   2. A `power` entry with no power and no targets — "Borin uses Second
 *      Wind.", "The orc provokes an opportunity attack from Borin." — went
 *      through the attack headline, which has nothing to say without them, and
 *      printed the actor's bare name. Those lines print their note.
 */
import type { CombatLogEntry, CombatLogTarget } from '@heroic4e/shared';
import { combatLogHeadline } from '@heroic4e/shared/combat/logEntries.js';

/** Does this reader see the entry at all? See the file header, point 1. */
export function combatEntryVisible(e: CombatLogEntry, canSeeMath: boolean): boolean {
  if (!e.actor.hidden || canSeeMath || e.kind === 'note') return true;
  // A hidden actor's attack or damage is heard by the table when it lands on the party.
  return (e.kind === 'power' || e.kind === 'damage')
    && (e.targets ?? []).some(t => t.side === 'pc' || t.side === 'ally');
}

/** The actor's name as this reader may hear it. */
export function combatActorName(e: CombatLogEntry, canSeeMath: boolean): string {
  return e.actor.hidden && !canSeeMath ? '???' : e.actor.name;
}

/**
 * The damage dice behind a row's number, as this reader may see them. A hidden actor's dice and bonus labels
 * are withheld from players, the way the live feed withholds that roll (redact.ts): the damage TOTAL stays on
 * the row, the "1d8+3 → [1] = 4" does not. Since 0.8.317 the projection files an unseen attacker's dice with
 * the DM math (`priv.roll`); entries written before that carry them on the public row, and are masked here.
 */
export function combatRollFor(
  e: CombatLogEntry, t: Pick<CombatLogTarget, 'roll'>, canSeeMath: boolean, priv?: { roll?: string | null } | null,
): string | null {
  if (e.actor.hidden && !canSeeMath) return null;
  return t.roll ?? (canSeeMath ? priv?.roll ?? null : null);
}

/** A target's name as this reader may hear it: an enemy of a hidden actor's attack stays masked. */
export function combatTargetName(e: CombatLogEntry, t: Pick<CombatLogTarget, 'name' | 'side'>, canSeeMath: boolean): string {
  return e.actor.hidden && !canSeeMath && t.side === 'enemy' ? '???' : t.name;
}

/**
 * The one-line summary. An attack reads as its headline ("Roman hits Goblin
 * Cutter with Twin Strike — 11 damage"); a `power` or `damage` entry that
 * names no power and no target is a sentence the engine already wrote, and
 * prints that.
 */
export function combatEntrySummary(e: CombatLogEntry, canSeeMath: boolean): string {
  const actor = combatActorName(e, canSeeMath);
  if ((e.kind === 'power' || e.kind === 'damage') && (e.power || (e.targets?.length ?? 0) > 0)) {
    return combatLogHeadline(e, { actorName: actor, targetName: (t) => combatTargetName(e, t, canSeeMath) });
  }
  if (e.kind === 'skill' && e.check) {
    const dc = e.check.dc != null ? ` vs DC ${e.check.dc}` : '';
    const res = e.check.success == null ? '' : e.check.success ? ' — success' : ' — failure';
    const total = e.check.total != null ? ` (${e.check.total})` : '';
    return `${actor} rolls ${e.check.skill}${total}${dc}${res}`;
  }
  if (e.kind === 'challenge' && e.check) {
    return `${actor}: ${e.check.skill} — ${e.check.tally ?? ''}`;
  }
  if ((e.kind === 'save' || e.kind === 'death-save') && e.check) {
    const res = e.note ?? (e.check.success == null ? '' : e.check.success ? 'saves' : 'fails');
    return `${actor} — ${e.check.skill}: ${e.check.total ?? '?'} — ${res}`;
  }
  // A note-only line: the engine's sentence, which already names (or masks) who did it.
  return e.note ?? `${actor} — ${e.kind}`;
}
