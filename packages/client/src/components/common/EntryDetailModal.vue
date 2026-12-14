<script setup lang="ts">
import { ref, watch, computed, onMounted, onUnmounted, nextTick } from 'vue';
import { useRouter } from 'vue-router';
import { api, type EntryDetail, type RelatedEntry } from '../../api/client.js';
import { grantedByFor } from '../../utils/grantedBy.js';
import { orderedPowerStatLines, withStoredOrder } from '../powercards/types.js';
import PortraitIcon from '../PortraitIcon.vue';
import GrantedContent from './GrantedContent.vue';
import { fixRunOnText } from '../../utils/textFix.js';
import { applyKeywordHighlights } from '../../utils/keywordHighlight.js';
import { copyEntryText } from '../../utils/entryClipboard.js';
import { breakItemStatblock } from '../../utils/itemStatblockBreak.js';
import { safeHtml } from '../../utils/safeHtml.js';
import { useWishlist, canWishlist } from '../../composables/useWishlist.js';

const props = defineProps<{
  entryId: string | null;
  entryName?: string;
  entryType?: 'race' | 'class';
  showSelect?: boolean;
  showBack?: boolean;
  /** Render inline (compendium split pane) instead of as a modal: no
   *  teleport, no backdrop, no scroll lock, no own Escape handling. */
  embed?: boolean;
  /** Active search terms — occurrences get <mark>ed inside the rendered
   *  detail, matching the result list's snippet highlighting (
   *  highlighted in the list but not in the opened description). */
  highlightQuery?: string;
}>();

const emit = defineEmits<{
  close: [];
  select: [];
  navigate: [id: string];
  back: [];
}>();

// Intercept clicks on internal entry links inside v-html content
function onHtmlClick(e: MouseEvent) {
  const a = (e.target as Element).closest('a');
  if (!a) return;
  const href = a.getAttribute('href') || '';
  const m = href.match(/\/(?:compendium\/entry|entry)\/([^/?#\s]+)/);
  if (m) {
    e.preventDefault();
    emit('navigate', m[1]);
  }
}

const entry = ref<EntryDetail | null>(null);
const relationships = ref<RelatedEntry[]>([]);

/** Same "Granted by …" the full entry page shows (utils/grantedBy). Plain
 *  text here: the quick-view's navigation is the host's to wire, and half its
 *  hosts don't listen for @navigate, so a link would be a dead one. */
const grantedBy = computed(() => grantedByFor(entry.value?.category, relationships.value, entry.value?.name));

// Copy-as-text (corpus ask)
const copied = ref(false);
async function copyStatblock() {
  if (!entry.value) return;
  if (await copyEntryText(entry.value)) {
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 1500);
  }
}
const loading = ref(false);
const error = ref<string | null>(null);

// "Add to Character" straight from the quick-view — same deep link as the
// full entry page's button, one click sooner (2026-07-30).
const router = useRouter();
const EQUIPPABLE_CATEGORIES = new Set(['weapon', 'armor', 'gear', 'item', 'magic-item', 'superior-implement']);
const canAddToBuilder = computed(() =>
  entry.value && EQUIPPABLE_CATEGORIES.has(entry.value.category));
function addToBuilder() {
  if (!entry.value) return;
  emit('close');
  router.push({ path: '/builder', query: { addEquip: entry.value.id } });
}

// 0.8.363 (KEHaSnwt): the wishlist button in the quick view too (composables/useWishlist).
const wishlist = useWishlist();
const canWish = computed(() => !!entry.value && wishlist.signedIn.value && canWishlist(entry.value.category)
  && !String(entry.value.id).startsWith('homebrew:'));
const wished = computed(() => !!entry.value && wishlist.isWishlisted(entry.value.id));
function toggleWish(): void {
  const e = entry.value;
  if (!e) return;
  void wishlist.toggle({
    id: e.id, internalId: e.internalId ?? e.id, name: e.name, category: e.category,
    level: e.level ?? null, goldCost: (e as { goldCost?: number | null }).goldCost ?? null,
  });
}

// Monsters get the full page's two actions right in the pane — the embed
// had everything EXCEPT these, forcing a pointless full-page hop.
const isMonster = computed(() => entry.value?.category === 'monster');
function openInMonsterBuilder() {
  if (!entry.value) return;
  emit('close');
  router.push({ path: '/monster-builder', query: { compendium: entry.value.id } });
}
function addToEncounter() {
  if (!entry.value) return;
  emit('close');
  router.push({ path: '/dm-tools/encounter-builder', query: { addMonster: entry.value.id } });
}

// Same tier-colored chips as the full page header ("just a box
// of text with no indication of tier").
function tierClass(t: string | null | undefined) { return t ? `tier-${t}` : ''; }
const catLabel = computed(() => {
  const c = entry.value?.category ?? '';
  return c.replace(/-/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase());
});

watch(() => props.entryId, async (id) => {
  entry.value = null;
  relationships.value = [];
  error.value = null;
  if (!id) return;
  loading.value = true;
  try {
    const data = await api.getEntry(id);
    entry.value = data.entry;
    relationships.value = data.relationships ?? [];
  } catch {
    error.value = 'Failed to load entry.';
  } finally {
    loading.value = false;
  }
}, { immediate: true });

// ── Search-term highlighting in the rendered detail ──────────
// Walks TEXT nodes only (never attributes/markup, so v-html content and
// links stay intact) and wraps matches in <mark class="kw-hl">. Substring
// matching on purpose: the list's ts_headline marks "minions" for a
// "minion" query and the detail should agree. Late-loading sections
// (GrantedContent) aren't re-walked — the primary ask is the entry body.
const bodyEl = ref<HTMLElement | null>(null);

function applyHighlights(): void {
  const root = bodyEl.value;
  if (!root) return;
  applyKeywordHighlights(root, props.highlightQuery ?? '');
}

watch([entry, () => props.highlightQuery], async () => {
  await nextTick();
  applyHighlights();
});

// Lock body scroll while open (modal mode only — an embedded pane is part
// of the page and must not hijack its scroll)
watch(() => props.entryId, (id) => {
  if (props.embed) return;
  document.body.style.overflow = id ? 'hidden' : '';
});
onUnmounted(() => { if (!props.embed) document.body.style.overflow = ''; });

function onKeydown(e: KeyboardEvent) {
  if (props.embed) return; // host page owns the keyboard in embed mode
  if (e.key === 'Escape') emit('close');
}
onMounted(() => window.addEventListener('keydown', onKeydown));
onUnmounted(() => window.removeEventListener('keydown', onKeydown));

const portraitType = computed((): 'race' | 'class' => {
  if (entry.value?.category === 'class') return 'class';
  if (entry.value?.category === 'race') return 'race';
  return props.entryType ?? 'race';
});

const displayName = computed(() => entry.value?.name ?? props.entryName ?? '');

// Keywords render as their own chips — they were on the hidden-fields
// list as "metadata" and simply vanished (Crushing Surge's
// Invigorating is build-critical for a fighter and the delve card
// omitted it while the compendium page showed it).
const keywordChips = computed(() => {
  const raw = entry.value?.fields?.['Keywords'] ?? entry.value?.fields?.['Keyword'] ?? '';
  return raw.split(',').map(s => s.trim()).filter(Boolean);
});

// Strip raw "Grant: ID_…" clauses from the rules dump (resolved names are
// in the entry's Related lists); hide the section when that was all of it.
const displayRules = computed(() => {
  const t = entry.value?.rulesText;
  if (!t) return '';
  return t.replace(/Grant:\s*ID_[A-Z0-9_]+\s*(\([^)]*\))?\s*;?\s*/g, '').trim();
});

const displayFields = computed(() => {
  if (!entry.value) return [];
  const skip = new Set([
    'Level', 'Short Description', 'Tier', 'Power Usage', 'Power Type',
    'Action Type', 'Attack Type', 'Keywords', 'Keyword', 'Class', 'Display', 'Gold',
    'Rarity', 'Magic Item Type', 'Item Slot', 'Name', 'ID', 'SourceBook',
    'CombatRole', 'GroupRole', 'Size', 'CreatureType',
  ]);
  // Pure internal-id lists (paragon path "Powers: ID_FMP_POWER_…") read as
  // errors — suppressed here like on the full entry page.
  // S11 (E8): any id prefix — a published homebrew race lists its traits as
  // ID_LAD_… and an unpublished one as homebrew:pack:entry#trait0; both read
  // as errors when printed raw (a user's Dragon Touched).
  const isInternalIdList = (v: unknown) =>
    typeof v === 'string' && /^\s*(?:ID_[A-Z0-9_]+|homebrew:[^\s,]+)(?:\s*,\s*(?:ID_[A-Z0-9_]+|homebrew:[^\s,]+))*\s*,?\s*$/.test(v);
  // Powers: book-ordered, augment-labeled stat lines (matches the entry page).
  if (entry.value.category === 'power') {
    return orderedPowerStatLines(withStoredOrder(entry.value.fields, entry.value.fieldOrder))
      .filter(ln => !skip.has(ln.key.trim()) && !isInternalIdList(ln.text))
      .map(ln => [ln.label, ln.text] as [string, string]);
  }
  return Object.entries(entry.value.fields)
    .filter(([k, v]) => v && !skip.has(k) && !isInternalIdList(v))
    // Fused subheadings ("Living the DestinyAlthough…") get their lost
    // paragraph breaks back (a user's ED audit).
    .map(([k, v]) => [k, breakItemStatblock(k, fixRunOnText(v))] as [string, string])
    .sort(([a], [b]) => a.localeCompare(b));
});
// Item 'Full Text' statblocks get a line per label — `breakItemStatblock` (utils/itemStatblockBreak.ts).
</script>

<template>
  <Teleport to="body" :disabled="embed">
    <div v-if="entryId" :class="embed ? 'embed-host' : 'modal-backdrop'" @click="embed ? undefined : emit('close')">
      <div class="modal-panel" :class="{ 'modal-panel--embed': embed }" @click.stop :role="embed ? undefined : 'dialog'" :aria-modal="embed ? undefined : 'true'">

        <!-- Header -->
        <div class="modal-header">
          <PortraitIcon :name="displayName" :type="portraitType" :size="52" />
          <div class="modal-header-text">
            <h2 class="modal-title">{{ displayName || '...' }}</h2>
            <div v-if="entry" class="modal-header-chips">
              <span class="chip chip--gold">{{ catLabel }}</span>
              <span v-if="entry.level !== null && entry.level !== undefined" class="chip" :class="tierClass(entry.tier)">Lvl {{ entry.level }}</span>
              <span v-if="entry.tier" class="chip" :class="tierClass(entry.tier)">{{ entry.tier }}</span>
              <span v-if="entry.sourceBook" class="chip chip--muted">{{ entry.sourceBook }}</span>
              <span v-for="kw in keywordChips" :key="kw" class="chip chip--keyword">{{ kw }}</span>
            </div>
          </div>
          <button
            v-if="entry"
            class="modal-close-btn modal-copy-btn"
            :title="copied ? 'Copied!' : 'Copy statblock as text'"
            aria-label="Copy statblock as text"
            @click="copyStatblock"
          >{{ copied ? '✓' : '⧉' }}</button>
          <button class="modal-close-btn" @click="emit('close')" aria-label="Close">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M3 3l10 10M13 3L3 13" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
            </svg>
          </button>
        </div>

        <!-- Body -->
        <div ref="bodyEl" class="modal-body">
          <div v-if="loading" class="modal-state">
            <div class="skeleton-line" style="width:60%;height:14px;margin-bottom:8px"></div>
            <div class="skeleton-line" style="width:100%;height:80px;margin-bottom:8px"></div>
            <div class="skeleton-line" style="width:80%;height:14px"></div>
          </div>
          <div v-else-if="error" class="modal-state modal-error">{{ error }}</div>

          <template v-else-if="entry">
            <!-- Flavor -->
            <blockquote v-if="entry.flavor" class="modal-flavor">{{ entry.flavor }}</blockquote>

            <!-- Short description / display text -->
            <p v-if="entry.displayText" class="modal-display-text">{{ entry.displayText }}</p>

            <!-- A pact spell or racial power is GRANTED, not picked. -->
            <p v-if="grantedBy" class="modal-granted-by">
              Granted by {{ grantedBy.features.map(f => f.name).join(' and ') }} —
              {{ grantedBy.owner ? grantedBy.owner + ' ' : grantedBy.features.length > 1 ? '' : 'a ' }}{{ grantedBy.noun }}.
            </p>

            <!-- Prerequisites -->
            <section v-if="entry.printPrereqs" class="modal-section">
              <h3 class="modal-section-heading">Prerequisites</h3>
              <p class="modal-text">{{ entry.printPrereqs }}</p>
            </section>

            <!-- Key fields -->
            <section v-if="displayFields.length" class="modal-section">
              <h3 class="modal-section-heading">Details</h3>
              <dl class="modal-fields">
                <template v-for="[key, value] in displayFields" :key="key">
                  <dt>{{ key }}</dt>
                  <dd>{{ value }}</dd>
                </template>
              </dl>
            </section>

            <!-- HTML content (iws entries) -->
            <section v-if="entry.description" class="modal-section">
              <div class="modal-html-content" v-html="safeHtml(entry.description)" @click.capture="onHtmlClick"></div>
            </section>

            <!-- Granted features & powers, inline (paths/destinies/themes) -->
            <GrantedContent
              :entry-id="props.entryId"
              :category="entry.category"
              link-mode="emit"
              @navigate="id => emit('navigate', id)"
            />

            <!-- dd is styled pre-line so the restored paragraph breaks show -->

            <!-- Rules text -->
            <section v-if="displayRules" class="modal-section">
              <h3 class="modal-section-heading">Rules</h3>
              <pre class="modal-rules">{{ displayRules }}</pre>
            </section>
          </template>
        </div>

        <!-- Footer -->
        <div class="modal-footer">
          <div class="modal-footer-left">
            <button v-if="showBack" class="modal-back-btn" @click="emit('back')">← Back</button>
            <!-- In the split pane we're already in the compendium — go to the
                 full page in THIS tab (it carries the prev/next browse bar).
                 Modal contexts (journals, chat, VTT) keep the new tab so the
                 user doesn't lose their session. -->
            <router-link
              v-if="entry && embed"
              :to="`/entry/${entry.id}`"
              class="modal-compendium-link"
            >Open full page →</router-link>
            <a
              v-else-if="entry"
              :href="`/entry/${entry.id}`"
              target="_blank"
              rel="noopener"
              class="modal-compendium-link"
            >Open in Compendium <UiGlyph name="arrow-up-right" /></a>
            <button
              v-if="canAddToBuilder"
              class="modal-add-btn"
              title="Add this item to your active character's equipment"
              @click="addToBuilder"
            >+ Add to Character</button>
            <button
              v-if="canWish"
              class="modal-add-btn"
              :class="{ 'modal-wish--on': wished }"
              :aria-pressed="wished"
              :title="wished ? 'On your wishlist: your DM can see the party\'s lists. Click to take it off' : 'Add to your wishlist: your DM sees the party\'s lists when planning treasure'"
              @click="toggleWish"
            ><UiGlyph name="gift" /> {{ wished ? 'On wishlist' : 'Wishlist' }}</button>
            <button
              v-if="isMonster"
              class="modal-add-btn"
              title="Open this monster in the Monster Builder to customize it"
              @click="openInMonsterBuilder"
            ><UiGlyph name="hammer" /> Monster Builder</button>
            <button
              v-if="isMonster"
              class="modal-add-btn"
              title="Add this monster to the Encounter Builder"
              @click="addToEncounter"
            >+ Add to Encounter</button>
          </div>
          <button v-if="showSelect !== false" class="modal-select-btn" @click="emit('select')">
            Select {{ displayName }}
          </button>
        </div>

      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.65);
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-4);
}

.modal-panel {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  width: 100%;
  max-width: 560px;
  max-height: 85vh;
  display: flex;
  flex-direction: column;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
  overflow: hidden;
}

/* Embed (split pane): part of the page, sized by the host, no chrome
 * beyond the card border. */
.embed-host { display: flex; flex-direction: column; min-height: 0; height: 100%; }
.modal-panel--embed {
  max-width: none;
  max-height: none;
  flex: 1;
  min-height: 0;
  box-shadow: none;
}

/* Header */
.modal-header {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-4);
  border-bottom: 1px solid var(--border-subtle);
  flex-shrink: 0;
}
.modal-header-text { flex: 1; min-width: 0; }
.modal-title {
  font-size: var(--text-xl);
  font-weight: 700;
  line-height: 1.2;
  margin-bottom: var(--space-1);
}
.modal-header-chips { display: flex; gap: var(--space-1); flex-wrap: wrap; }
.chip--muted { opacity: 0.6; }
.modal-header-chips .chip--keyword {
  background: rgba(96, 156, 236, 0.14);
  color: #7fb2f0;
}

.modal-close-btn {
  flex-shrink: 0;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  border: none;
  background: var(--bg-active);
  color: var(--text-muted);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.15s, color 0.15s;
}
.modal-close-btn:hover { background: var(--bg-hover); color: var(--text-primary); }

/* Body */
/* Tier-colored chips — text color rides the global .tier-* classes;
   backgrounds mirror the full entry page. */
.modal-header-chips .chip--gold {
  background: rgba(212, 175, 55, 0.18);
  color: var(--accent-gold, #d4af37);
}
.modal-header-chips .chip.tier-heroic { background: rgba(91, 189, 114, 0.15); }
.modal-header-chips .chip.tier-paragon { background: rgba(96, 156, 236, 0.15); }
.modal-header-chips .chip.tier-epic { background: rgba(177, 122, 233, 0.15); }

/* Search-term marks are injected at runtime (no scope attr) — :deep. */
.modal-body :deep(mark.kw-hl) {
  background: rgba(255, 200, 80, 0.32);
  color: inherit;
  padding: 0 1px;
  border-radius: 2px;
}

.modal-body {
  flex: 1;
  overflow-y: auto;
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.modal-state {
  padding: var(--space-4) 0;
  color: var(--text-muted);
  font-size: var(--text-sm);
}
.modal-error { color: var(--accent-red); }

.modal-flavor {
  border-left: 3px solid var(--accent-gold);
  padding: var(--space-2) var(--space-4);
  margin: 0;
  color: var(--text-secondary);
  font-style: italic;
  font-size: var(--text-sm);
  line-height: 1.6;
}

.modal-display-text {
  font-size: var(--text-sm);
  color: var(--text-secondary);
  margin: 0;
}
.modal-granted-by {
  font-size: var(--text-xs);
  color: var(--text-muted);
  margin: 0;
}

.modal-section { display: flex; flex-direction: column; gap: var(--space-2); }

.modal-section-heading {
  font-size: var(--text-3xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--text-muted);
  padding-bottom: var(--space-1);
  border-bottom: 1px solid var(--border-subtle);
}

.modal-text {
  font-size: var(--text-sm);
  color: var(--text-secondary);
  margin: 0;
}

.modal-fields {
  display: grid;
  /* Same cap as EntryDetailPage .detail-fields: long power-card field KEYS
     (divine boons) must wrap, not crush the value column. */
  /* fit-content() must be a bare track, never inside minmax() (invalid →
     whole declaration dropped; verify pass). */
  grid-template-columns: fit-content(min(16rem, 45%)) 1fr;
  gap: var(--space-1) var(--space-4);
  font-size: var(--text-sm);
}
.modal-fields dt { color: var(--text-muted); font-weight: 500; overflow-wrap: break-word; min-width: 0; }
.modal-fields dd { color: var(--text-primary); word-break: break-word; white-space: pre-line; }

.modal-html-content {
  font-size: var(--text-sm);
  line-height: 1.7;
  color: var(--text-primary);
}
.modal-html-content :deep(b) { color: var(--text-accent); }
.modal-html-content :deep(i) { color: var(--text-secondary); }
.modal-html-content :deep(p) { margin: var(--space-1) 0; }
.modal-html-content :deep(h1) {
  font-size: var(--text-base);
  font-weight: 600;
  margin: var(--space-3) 0 var(--space-1);
  color: var(--text-accent);
}
.modal-html-content :deep(table) {
  width: 100%;
  border-collapse: collapse;
  margin: var(--space-2) 0;
  font-size: var(--text-xs);
}
.modal-html-content :deep(td), .modal-html-content :deep(th) {
  padding: var(--space-1) var(--space-2);
  border: 1px solid var(--border-subtle);
  text-align: left;
}

.modal-rules {
  font-size: var(--text-xs);
  color: var(--text-muted);
  white-space: pre-wrap;
  font-family: var(--font-mono);
  background: var(--bg-surface);
  padding: var(--space-3);
  border-radius: var(--border-radius-sm);
  margin: 0;
  overflow-x: auto;
}

/* Footer */
.modal-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.modal-footer-left {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  border-top: 1px solid var(--border-subtle);
  flex-shrink: 0;
  background: var(--bg-surface);
}

.modal-compendium-link {
  font-size: var(--text-xs);
  color: var(--text-muted);
  text-decoration: none;
}
.modal-compendium-link:hover { color: var(--accent-blue); }

.modal-add-btn {
  padding: var(--space-1) var(--space-3);
  background: rgba(196,163,90,0.1);
  border: 1px solid rgba(196,163,90,0.35);
  border-radius: var(--border-radius-sm);
  color: var(--accent-gold);
  font-size: var(--text-xs);
  font-weight: 600;
  cursor: pointer;
}
.modal-add-btn:hover { background: rgba(196,163,90,0.2); }
.modal-wish--on { color: var(--accent-blue); border-color: var(--accent-blue); }

.modal-back-btn {
  padding: var(--space-1) var(--space-3);
  background: var(--bg-active);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  color: var(--text-secondary);
  font-size: var(--text-xs);
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}
.modal-back-btn:hover { background: var(--bg-hover); color: var(--text-primary); }

.modal-select-btn {
  padding: var(--space-2) var(--space-5);
  background: var(--accent-blue);
  border: none;
  border-radius: var(--border-radius);
  color: #fff;
  font-size: var(--text-sm);
  font-weight: 600;
  cursor: pointer;
  transition: opacity 0.15s;
}
.modal-select-btn:hover { opacity: 0.85; }

/* Skeleton */
.skeleton-line {
  background: var(--bg-active);
  border-radius: var(--border-radius-sm);
  display: block;
  animation: shimmer 1.5s ease-in-out infinite;
}
@keyframes shimmer { 0%, 100% { opacity: 0.4; } 50% { opacity: 0.7; } }

/* Mobile */
@media (max-width: 767px) {
  .modal-backdrop { padding: 0; align-items: flex-end; }
  .modal-panel { max-width: 100%; max-height: 90vh; border-radius: 12px 12px 0 0; }
}
</style>
