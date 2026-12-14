/**
 * Campaign wiki: one shared load of the journal per campaign, plus the
 * pieces every wiki surface needs — a [[link]] resolver (titles +
 * aliases, case-insensitive), backlinks, and autocomplete suggestions.
 * Journal + Recaps (and later VTT panels) all lean on this one cache.
 */
import { ref, computed, type Ref } from 'vue';
import { listJournal, type JournalEntry } from '../firebaseCampaigns.js';
import { extractWikiLinks, type WikiResolver, type AutoLinkRule } from '../utils/wikiText.js';
import { useBuilderHomebrew, ensureHomebrewPacksLoaded } from './useBuilderHomebrew.js';
import { parseHomebrewId } from '../utils/homebrewResolve.js';

interface WikiCache {
  entries: Ref<JournalEntry[]>;
  loading: Ref<boolean>;
  loadedFor: string; // `${campaignId}|dm` — DM sees more rows than players
}

const caches = new Map<string, WikiCache>();

export function useCampaignWiki(campaignId: string, isDm: boolean) {
  const key = `${campaignId}|${isDm ? 'dm' : 'player'}`;
  let cache = caches.get(key);
  if (!cache) {
    cache = { entries: ref([]), loading: ref(false), loadedFor: key };
    caches.set(key, cache);
  }
  const { entries, loading } = cache;

  async function reload(): Promise<void> {
    loading.value = true;
    try {
      entries.value = await listJournal(campaignId, isDm);
    } catch { /* offline — resolver just resolves less */ }
    finally { loading.value = false; }
  }
  async function ensureLoaded(): Promise<void> {
    if (entries.value.length === 0 && !loading.value) await reload();
    // Homebrew packs feed the resolver too (subscribed classes/powers/items
    // become [[linkable]]) — fire-and-forget; the resolver just resolves
    // less until they land.
    void ensureHomebrewPacksLoaded();
  }

  const homebrew = useBuilderHomebrew();
  /** lowercase homebrew entry name → homebrew:pack:entry id. First pack
   *  wins on name collisions; journal titles always shadow homebrew. */
  const homebrewIndex = computed(() => {
    const idx = new Map<string, string>();
    for (const e of homebrew.listAllHomebrew()) {
      const k = e.name.toLowerCase();
      if (!idx.has(k)) idx.set(k, e.id);
    }
    return idx;
  });

  /** lowercase name → entry (title first, aliases never shadow a title). */
  const nameIndex = computed(() => {
    const idx = new Map<string, JournalEntry>();
    for (const e of entries.value) {
      for (const alias of e.aliases ?? []) {
        const k = alias.toLowerCase();
        if (!idx.has(k)) idx.set(k, e);
      }
    }
    for (const e of entries.value) idx.set(e.title.toLowerCase(), e);
    return idx;
  });

  const resolver: WikiResolver = (target) => {
    const hit = nameIndex.value.get(target.toLowerCase());
    if (hit) return { kind: 'journal', id: hit.id };
    const hb = homebrewIndex.value.get(target.toLowerCase());
    if (hb) {
      const parsed = parseHomebrewId(hb);
      if (parsed) return { kind: 'homebrew', packId: parsed.packId, entryId: parsed.entryId };
    }
    return { kind: 'stub' };
  };

  /** Entries whose text [[links]] to this entry (by title or alias). The
   *  journal list is already visibility-scoped per viewer, so players
   *  never see hidden sources here. */
  function backlinksFor(entry: JournalEntry): JournalEntry[] {
    const names = new Set([entry.title, ...(entry.aliases ?? [])].map(n => n.toLowerCase()));
    return entries.value.filter(e =>
      e.id !== entry.id && extractWikiLinks(e.text).some(t => names.has(t.toLowerCase())));
  }

  /** [[ autocomplete: titles + aliases with their category for the icon,
   *  plus subscribed homebrew entries (linkable but never auto-linked —
   *  pack names are user-authored, plain-text matching would over-link). */
  const suggestions = computed(() => [
    ...entries.value.flatMap(e => [
      { name: e.title, category: e.category, id: e.id },
      ...(e.aliases ?? []).map(a => ({ name: a, category: e.category, id: e.id })),
    ]),
    ...homebrew.listAllHomebrew().map(h => ({ name: h.name, category: h.category, id: h.id, homebrew: true })),
  ]);

  /** Auto-link rules for wiki names — plain mentions of any known title
   *  or alias (≥3 chars) become links. Case-insensitive: the wiki's own
   *  vocabulary is small and curated, unlike compendium terms. */
  const autoRules = computed<AutoLinkRule[]>(() =>
    suggestions.value
      // Homebrew names never auto-link from plain text (explicit [[..]]
      // only) — pack vocabularies are large and user-authored, and a pack
      // power named "Rage" would link half the prose in a journal.
      .filter(s => s.name.length >= 3 && !(s as { homebrew?: boolean }).homebrew)
      .map(s => ({ name: s.name, caseSensitive: false })));

  /** Rules for one entry: wiki names (unless opted out) + its stored
   *  compendium detections (exact-case, pre-resolved). Never self-links. */
  function rulesFor(entry: JournalEntry): AutoLinkRule[] {
    const self = new Set([entry.title, ...(entry.aliases ?? [])].map(n => n.toLowerCase()));
    const wikiRules = entry.noAutoLink ? [] : autoRules.value.filter(r => !self.has(r.name.toLowerCase()));
    const termRules: AutoLinkRule[] = (entry.links ?? []).map(l => ({
      name: l.name, caseSensitive: true, fixed: { kind: 'compendium' as const, id: l.id },
    }));
    return [...wikiRules, ...termRules];
  }

  /** Per-note resolver for explicit [[links]]: journal pages first, then
   *  the note's own stored compendium detections, then stub. */
  function resolverFor(note: { links?: Array<{ name: string; id: string }> }): WikiResolver {
    return (target) => {
      const r = resolver(target);
      if (r.kind !== 'stub') return r;
      const tl = (note.links ?? []).find(l => l.name.toLowerCase() === target.toLowerCase());
      return tl ? { kind: 'compendium', id: tl.id } : { kind: 'stub' };
    };
  }

  return { entries, loading, reload, ensureLoaded, resolver, resolverFor, backlinksFor, suggestions, autoRules, rulesFor };
}
