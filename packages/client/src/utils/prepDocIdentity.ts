/**
 * Which saved prep doc (encounter, skill challenge, trap) the DM Prep Tools are editing, across a reload.
 *
 * (B6DEiPSb): "Updating an encounter makes a new copy in the Campaign Manager." The builder autosaves its
 * working encounter to localStorage and restores it on every visit, but the saved doc's id lived only in a page ref —
 * so coming back to the builder (from the campaign page, or after a reload) showed the saved encounter with no id,
 * the button read "Save to Cloud", and saving made a second doc. The id is now kept beside the draft (its own key, so it
 * never reaches the saved payload or the Encounter Tracker's draft import) and confirmed against the owner's saved
 * list once that loads.
 */

export type PrepKind = 'encounter' | 'skillChallenge' | 'trap';

/** localStorage slots for the id of the doc each draft belongs to. */
export const PREP_DRAFT_ID_KEYS: Record<PrepKind, string> = {
  encounter: 'heroic4e_encounter_draft_doc',
  skillChallenge: 'heroic4e_skillchallenge_draft_doc',
  trap: 'heroic4e_trap_draft_doc',
};

/** A stored id, or null for none / junk. Firestore auto-ids are 20 characters of [A-Za-z0-9]. */
export function readDraftDocId(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const id = raw.trim();
  return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null;
}

/** Keep the restored id only while it names one of the signed-in user's saved docs (deleted elsewhere, or another
 *  account on this browser → the draft becomes a new encounter again). */
export function confirmDraftDocId(id: string | null, saved: ReadonlyArray<{ id: string }>): string | null {
  if (!id) return null;
  return saved.some(d => d.id === id) ? id : null;
}

/** Deep-link query for opening one saved doc in the builder: `?open=encounter:<id>`. */
export function prepOpenQuery(kind: PrepKind, id: string): string {
  return `${kind}:${id}`;
}
export function parsePrepOpenQuery(q: unknown): { kind: PrepKind; id: string } | null {
  if (typeof q !== 'string') return null;
  const m = /^(encounter|skillChallenge|trap):([A-Za-z0-9_-]{1,64})$/.exec(q);
  return m ? { kind: m[1] as PrepKind, id: m[2] } : null;
}

interface DatedDoc { id: string; name: string; updatedAt?: unknown }

export function prepDocMillis(v: unknown): number {
  if (v && typeof v === 'object') {
    const o = v as { toMillis?: () => number; seconds?: number };
    if (typeof o.toMillis === 'function') return o.toMillis();
    if (typeof o.seconds === 'number') return o.seconds * 1000;
  }
  if (typeof v === 'number') return v;
  return 0;
}

function nameKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Docs that share a name — what the bug left behind (the re-save kept the name). Each group is newest first.
 * Nothing is deleted here: the library marks them and offers to remove the older copies after asking.
 */
export function duplicateGroups<T extends DatedDoc>(docs: ReadonlyArray<T>): T[][] {
  const by = new Map<string, T[]>();
  for (const d of docs) {
    const k = nameKey(d.name || '');
    if (!k) continue;
    const list = by.get(k);
    if (list) list.push(d); else by.set(k, [d]);
  }
  return [...by.values()]
    .filter(g => g.length > 1)
    .map(g => [...g].sort((a, b) => prepDocMillis(b.updatedAt) - prepDocMillis(a.updatedAt)));
}

/** Ids of docs that have a newer namesake (the copies "Keep newest" would remove). */
export function olderCopyIds<T extends DatedDoc>(docs: ReadonlyArray<T>): Set<string> {
  const out = new Set<string>();
  for (const g of duplicateGroups(docs)) for (const d of g.slice(1)) out.add(d.id);
  return out;
}
