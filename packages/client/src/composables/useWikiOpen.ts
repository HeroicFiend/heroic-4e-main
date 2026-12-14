/**
 * Shared [[wiki link]] click handling for surfaces that aren't the journal:
 * chat bubbles, VTT session log, and future WikiText hosts. Journal clicks
 * are surface-specific (scroll/expand) and ride the optional callback;
 * homebrew opens the pack entry write-up; compendium (pre-resolved or
 * click-time typeahead on stubs) opens the stat-block modal the host
 * renders from `compendiumEntryId`.
 */
import { ref } from 'vue';
import { api } from '../api/client.js';
import type { WikiLinkResolution } from '../utils/wikiText.js';

export function useWikiOpen(opts?: { onJournal?: (id: string) => void }) {
  const compendiumEntryId = ref<string | null>(null);

  async function onWikiOpen(target: string, res: WikiLinkResolution): Promise<void> {
    if (res.kind === 'journal') {
      opts?.onJournal?.(res.id);
      return;
    }
    if (res.kind === 'homebrew') {
      window.open(`/homebrew/${encodeURIComponent(res.packId)}/entry/${encodeURIComponent(res.entryId)}`, '_blank');
      return;
    }
    if (res.kind === 'compendium') {
      compendiumEntryId.value = res.id;
      return;
    }
    // Stub: maybe it's a real compendium thing — [[Deathcut Armor]] in chat
    // should open the actual stat block (same fallback as the journal).
    try {
      const data = await api.search(target, { mode: 'typeahead', limit: 5 });
      const hit = (data.items ?? []).map((i: any) => i.entry)
        .find((e: any) => e.name.toLowerCase() === target.toLowerCase());
      if (hit) compendiumEntryId.value = hit.id;
    } catch { /* offline — the link just doesn't open */ }
  }

  return { compendiumEntryId, onWikiOpen };
}
