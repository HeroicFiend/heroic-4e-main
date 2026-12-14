/**
 * U-FLOW (everything release 1103): how the log PANEL groups the combat entries it shows. Display only — the
 * projection (shared/combat/logEntries.ts) and what is written stay as they are; the P-PRINT and D-REROLL lanes own
 * those. This makes the panel tolerant of what reaches it:
 *
 *  1. One attack, one row (0.8.309's "two swings split by a reroll window show as two log lines"). The projection
 *     holds an attack open across batches since 0.8.317, but an attack can still arrive in two entries — a table
 *     that changed hands mid-window flushes what it held (useEngineMirrors.flushHeld), and the reroll window D-REROLL
 *     is reworking. Entries whose rows name the same attack (`ref` = "<attackId>#<swing>") are one row here.
 *  2. A swing's rider lines sit under it (ZZyFbmlO, the 0.8.311 rider split): a flurry's 6, a curse's dice, a
 *     mark's punishment are written as their own `damage` entries right after the attack (same actor, the next few
 *     milliseconds of the same batch). They read as unrelated top-level lines; under the attack, with the folded
 *     total beside them, the headline and its riders agree.
 *  3. A rest is one row (Session G: "a partner's rest logs twice"): the same actor's same rest line inside a short
 *     span is the same rest.
 */
import type { CombatLogEntry } from '@heroic4e/shared';

export interface LogRow {
  entry: CombatLogEntry;
  /** Rider damage entries that belong to this attack, in order. */
  riders: CombatLogEntry[];
  /** For a row merged from several entries: the entry id each of `entry.targets` came from (the DM math is filed
   *  under that id). Absent when the row is one entry. */
  sourceIds?: string[];
}

/** A rider follows its attack in the same batch: stamped within this many ms of the line before it. */
export const RIDER_GAP_MS = 5;
/** The same rest line from the same actor inside this span is one rest. */
export const REST_DEDUPE_MS = 120_000;

/** The attack an entry's rows belong to: the stem of their `ref` ("<attackId>#<swing>"). */
export function attackIdOfEntry(e: CombatLogEntry): string | null {
  for (const t of e.targets ?? []) {
    const ref = t.ref ?? null;
    if (ref && ref.includes('#')) return ref.slice(0, ref.lastIndexOf('#'));
  }
  return null;
}

function sameAttack(a: CombatLogEntry, b: CombatLogEntry): boolean {
  if (a.kind !== 'power' || b.kind !== 'power') return false;
  const id = attackIdOfEntry(a);
  return !!id && id === attackIdOfEntry(b) && a.actor.name === b.actor.name && (a.power?.name ?? '') === (b.power?.name ?? '');
}

function isRiderOf(row: LogRow, e: CombatLogEntry, lastTs: number): boolean {
  const a = row.entry;
  if (a.kind !== 'power' || e.kind !== 'damage') return false;
  if (e.actor.name !== a.actor.name || !e.power?.name || e.power.name === a.power?.name) return false;
  if (e.ts - lastTs < 0 || e.ts - lastTs > RIDER_GAP_MS) return false;
  const named = new Set((a.targets ?? []).map(t => t.tokenId ?? t.name));
  return (e.targets ?? []).some(t => named.has(t.tokenId ?? t.name));
}

function restKey(e: CombatLogEntry): string {
  return `${e.actor.name}|${e.note ?? ''}|${e.round ?? ''}`;
}

/** Entries in any order → rows oldest first. */
export function groupLogRows(entries: CombatLogEntry[]): LogRow[] {
  const sorted = [...entries].sort((a, b) => a.ts - b.ts);
  const rows: LogRow[] = [];
  const restSeen = new Map<string, number>();
  let last: { row: LogRow; ts: number } | null = null;
  for (const e of sorted) {
    if (e.kind === 'rest') {
      const k = restKey(e);
      const at = restSeen.get(k);
      if (at != null && e.ts - at <= REST_DEDUPE_MS) continue;
      restSeen.set(k, e.ts);
    }
    if (last && isRiderOf(last.row, e, last.ts)) {
      last.row.riders.push(e);
      last = { row: last.row, ts: e.ts };
      continue;
    }
    // A later part of an attack already on the board joins its row (the nearest earlier power row of that attack).
    const owner = e.kind === 'power' ? [...rows].reverse().find(r => sameAttack(r.entry, e)) : undefined;
    if (owner) {
      const before = owner.entry.targets ?? [];
      const firstIds = owner.sourceIds ?? before.map(() => owner.entry.id ?? '');
      owner.entry = { ...owner.entry, targets: [...before, ...(e.targets ?? [])] };
      owner.sourceIds = [...firstIds, ...(e.targets ?? []).map(() => e.id ?? '')];
      last = { row: owner, ts: e.ts };
      continue;
    }
    const row: LogRow = { entry: e, riders: [] };
    rows.push(row);
    last = { row, ts: e.ts };
  }
  return rows;
}

/** "Flurry of Blows — 6 damage to Goblin Cutter": a rider line under its attack. */
export function riderLine(e: CombatLogEntry, targetName: (t: { name: string; side?: string }) => string): string {
  const t = e.targets?.[0];
  const dmg = t?.damage ? `${t.damage.total}${t.damage.type ? ` ${t.damage.type}` : ''} damage` : 'no damage';
  return `${e.power?.name ?? 'Rider'} — ${dmg}${t ? ` to ${targetName(t)}` : ''}`;
}

/** The swing's damage and its riders' together, when there are riders ("17 damage in all"). Null without riders. */
export function foldedTotal(row: LogRow): number | null {
  if (!row.riders.length) return null;
  const own = (row.entry.targets ?? []).reduce((s, t) => s + (t.damage?.total ?? 0), 0);
  return own + row.riders.reduce((s, r) => s + (r.targets ?? []).reduce((x, t) => x + (t.damage?.total ?? 0), 0), 0);
}

/** 0.8.363 (lane T1): every entry id a grouped row stands for besides its head entry's — the later swings folded into it
 *  and its riders — so the DM's remove takes the whole row (it removed only the head entry, and the rest came back as
 *  rows of their own). */
export function rowGroupIds(row: LogRow): string[] {
  const head = row.entry.id ?? '';
  return [...new Set([...(row.sourceIds ?? []), ...row.riders.map(r => r.id ?? '')])].filter(id => !!id && id !== head);
}
