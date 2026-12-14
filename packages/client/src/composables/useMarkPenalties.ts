/**
 * 0.8.366 (Enr252Ol): the by-hand campaign table's lookup of a marker's mark penalty (utils/markPenalty).
 *
 * Only the characters that have marked something on the table are read — the marker's saved build through the seat's
 * own loader (proving/heroSetup `loadHeroSources`), its features through the seat's compiler — once per character and
 * saved version, in the background. Until it lands (or for a monster, or a name no token carries) a mark reads the
 * printed 2. An engine-run fight's marks carry their own number and never wait on this.
 */
import { ref, watch, type Ref } from 'vue';
import type { MapToken } from '../engine/types.js';
import { markPenaltyFromSources, markerNameOf, type MarkFeatureSource } from '../utils/markPenalty.js';

interface Loaded { payload?: unknown; updatedAt?: unknown }

export function useMarkPenalties(opts: {
  tokens: Ref<MapToken[]>;
  /** The character's saved doc (payload) — the table's own loader. */
  loadCharacter: (charId: string) => Promise<Loaded | null | undefined>;
  /** The build's level. */
  levelOf: (payload: unknown) => number;
}) {
  /** characterId → penalty (absent while unread). */
  const byChar = ref<Map<string, number>>(new Map());
  const started = new Set<string>();

  /** The hero tokens named as a marker on any token now. */
  function markerCharIds(): string[] {
    const names = new Set<string>();
    for (const t of opts.tokens.value) {
      if (t.markedBy) names.add(t.markedBy.trim());
      for (const c of t.activeConditions ?? []) if (c.conditionId === 'marked') { const n = markerNameOf(c); if (n) names.add(n); }
    }
    const ids = new Set<string>();
    for (const t of opts.tokens.value) if (t.characterId && names.has((t.name ?? '').trim())) ids.add(t.characterId);
    return [...ids].sort();
  }

  async function read(charId: string): Promise<void> {
    try {
      const c = await opts.loadCharacter(charId);
      if (!c?.payload) return;
      const { loadHeroSources } = await import('../proving/heroSetup.js');
      const level = opts.levelOf(c.payload) || 1;
      const s = await loadHeroSources(c.payload, level);
      const n = markPenaltyFromSources((s.features ?? []) as MarkFeatureSource[], level);
      const next = new Map(byChar.value); next.set(charId, n); byChar.value = next;
    } catch { started.delete(charId); /* unreadable now — a later mark retries */ }
  }

  watch(() => markerCharIds().join(','), () => {
    for (const id of markerCharIds()) if (!started.has(id)) { started.add(id); void read(id); }
  }, { immediate: true });

  /** The penalty a mark laid by the creature of this name gives, when known (null: not read / not a character). */
  function byMarker(markerName: string): number | null {
    const name = markerName.trim();
    const tok = opts.tokens.value.find(t => t.characterId && (t.name ?? '').trim() === name);
    return tok?.characterId ? byChar.value.get(tok.characterId) ?? null : null;
  }

  return { byMarker };
}
