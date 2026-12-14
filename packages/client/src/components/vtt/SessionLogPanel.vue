<script setup lang="ts">
/**
 * SessionLogPanel — the session's event timeline, distinct from chat.
 *
 * Merges the campaign log (damage, heals, conditions, saves, traps, doors,
 * rounds, joins, DM notes) with the dice log into one filterable timeline.
 * Respects viewer privacy: whispers show only to sender/recipient/DM,
 * private rolls only to roller/DM, DM notes (/note) only to the DM.
 *
 * Export: downloads the CURRENT VIEWER'S timeline as Markdown — a player
 * export contains what that player could see; the DM export has everything.
 */
import { ref, computed, onMounted } from 'vue';
import type { FirestoreCampaignLogEntry, FirestoreDiceRoll, CombatLogEntry, CombatLogDmPrivate, CombatLogTarget } from '@heroic4e/shared';
import { combatEntrySummary, combatEntryVisible, combatRollFor, combatTargetName } from '../../utils/combatLogLine.js';
import { useCampaignWiki } from '../../composables/useCampaignWiki.js';
import { useWikiOpen } from '../../composables/useWikiOpen.js';
import WikiText from '../common/WikiText.vue';
import EntryDetailModal from '../common/EntryDetailModal.vue';
import StatBreakdown from '../common/StatBreakdown.vue';
import { attackRollBreakdown, intakeBreakdown } from '../../utils/statBreakdowns.js';
import { foldedTotal, groupLogRows, riderLine, rowGroupIds } from '../../utils/delveLogRows.js';
import { echoOfRest, isRestEcho } from '../proving/flowUx1105.js';
import { diceLine } from '../../utils/diceLine.js';
import { siteLabel } from '../../site.js';

const props = defineProps<{
  entries: FirestoreCampaignLogEntry[];
  diceLog: FirestoreDiceRoll[];
  isDm: boolean;
  currentUserId: string;
  currentUserName: string;
  campaignName: string;
  campaignId: string;
  /** Structured combat-log entries (plans/combat-log). */
  combatEntries?: CombatLogEntry[];
  /** DM/co-DM: lazy-fetch the private math for one entry. */
  fetchPrivate?: (entryId: string) => Promise<CombatLogDmPrivate | null>;
  /** DM or co-DM — sees full math (defense values, monster intake). */
  canSeeMath?: boolean;
  hasMoreCombat?: boolean;
  loadMoreCombat?: () => Promise<void>;
  /** 0.8.363 (Discord Dec 1 — "no way to clear the log or remove a line"): the DM may remove a line or
   *  clear the log. Lines only the DM can read are marked (utils/logAudience). */
  canEdit?: boolean;
}>();

const emit = defineEmits<{
  (e: 'delete-line', source: 'log' | 'dmLog' | 'dice' | 'combatLog' | 'dmCombatLog', id: string, groupIds?: string[]): void;
  (e: 'clear-log'): void;
}>();

// ── Structured combat entries (dropdown trees) ────────────────
const expandedEntries = ref<Set<string>>(new Set());
const expandedTargets = ref<Set<string>>(new Set());
const privateCache = ref<Record<string, CombatLogDmPrivate | null>>({});

function toggleEntry(id: string): void {
  const next = new Set(expandedEntries.value);
  if (next.has(id)) next.delete(id); else next.add(id);
  expandedEntries.value = next;
}
async function toggleTarget(entryId: string, idx: number, fetchId?: string): Promise<void> {
  const key = `${entryId}:${idx}`;
  const next = new Set(expandedTargets.value);
  if (next.has(key)) next.delete(key);
  else {
    next.add(key);
    // DM math loads on first expand only — players never fetch it. A row merged from two entries (U-FLOW,
    // utils/delveLogRows.ts) files each target's math under the entry it came from.
    const id = fetchId || entryId;
    if (props.canSeeMath && props.fetchPrivate && !(id in privateCache.value)) {
      privateCache.value = { ...privateCache.value, [id]: await props.fetchPrivate(id) };
    }
  }
  expandedTargets.value = next;
}
/** The roll's own terms, already carried on the logged attack (logEntries
 *  writes them and nothing rendered them until now) — so "23 vs Reflex 18"
 *  can say WHICH +2 it was. */
function attackBd(entry: CombatLogEntry, t: CombatLogTarget, ti: number) {
  const ar = privForRow(entry, t, ti)?.attackRoll;
  if (!ar) return null;
  return attackRollBreakdown(ar.terms ?? null, {
    total: ar.total,
    natural: ar.d20 ?? null,
    vsDefense: ar.vsDefense,
    defenceValue: ar.defenseValue,
    // The engine seeds the base row as "<power> +<bonus>"; the entry knows
    // which power, so the row can shed the repeat it already shows.
    powerName: entry.power?.name ?? null,
  });
}

/** The public intake ledger behind a target's damage number. */
function damageBd(t: { damage?: { total: number } | null; intake?: Array<{ label: string; delta: number; after: number }> | null }) {
  return intakeBreakdown(t.intake ?? null, t.damage?.total ?? 0);
}

/**
 * The DM math for one row.
 *
 * `ref` is the row's own resolution ("<attackId>#<swing>", logEntries.ts) and the
 * private row carries the same string, so a two-swing card's rows and two monsters
 * that share a NAME both land on their own numbers. Entries written before that —
 * and anything a human table writer logged — have no ref, so the old token/name
 * lookup stays as the fallback.
 */
function privateFor(entryId: string, tokenId?: string | null, name?: string, nth = 0, ref?: string | null) {
  const p = privateCache.value[entryId];
  if (!p) return null;
  if (ref) {
    const exact = p.targets.find(t => t.ref === ref);
    if (exact) return exact;
  }
  const mine = p.targets.filter(t => (tokenId && t.tokenId === tokenId) || (name && t.name === name));
  return mine[nth] ?? mine[0] ?? null;
}

/**
 * The DM math for ONE row of an entry, by which swing it is.
 *
 * A card that attacks twice now writes one row per swing (logEntries.ts,
 * OqyqL5Df6erPDxmD7xON), so two rows can name the same creature — and a lookup by
 * token id alone put the FIRST swing's roll under both of them. Count how many earlier
 * rows named this creature and take that many steps into its private rows; the two
 * arrays are built from the same list in the same order.
 */
function sameTargetsBefore(e: CombatLogEntry, t: CombatLogTarget, ti: number): number {
  return (e.targets ?? []).slice(0, ti)
    .filter(x => (t.tokenId && x.tokenId === t.tokenId) || (!t.tokenId && x.name === t.name)).length;
}
/** U-FLOW: the entry each target of a merged row came from (utils/delveLogRows.ts `sourceIds`). */
const mergedSources = new WeakMap<CombatLogEntry, string[]>();
function sourceOf(e: CombatLogEntry, ti: number): string {
  return mergedSources.get(e)?.[ti] || (e.id ?? '');
}
function privForRow(e: CombatLogEntry, t: CombatLogTarget, ti: number) {
  return privateFor(sourceOf(e, ti), t.tokenId, t.name, sameTargetsBefore(e, t, ti), t.ref ?? null);
}

/** "Roman hits Goblin Cutter with Twin Strike — 11 damage" · "Roman uses Twin Strike → Blast 3 (2 hits, 1 miss) — 20 damage".
 *  S9 (C5, ZZyFbmlO): the top line carries the outcome and the damage — they hid behind the expander.
 *  0.8.317: a note-only line prints its note instead of the actor's bare name (utils/combatLogLine.ts). */
function combatSummary(e: CombatLogEntry): string {
  return combatEntrySummary(e, !!props.canSeeMath);
}
function targetName(e: CombatLogEntry, t: { name: string; side?: string }): string {
  return combatTargetName(e, { name: t.name, side: t.side as CombatLogTarget['side'] }, !!props.canSeeMath);
}
/** The damage dice under a row: masked for players when the attacker is hidden (utils/combatLogLine.ts). */
function rollFor(e: CombatLogEntry, t: CombatLogTarget, ti: number): string | null {
  return combatRollFor(e, t, !!props.canSeeMath, props.canSeeMath ? privForRow(e, t, ti) : null);
}
function hasDetail(e: CombatLogEntry): boolean {
  return (e.targets?.length ?? 0) > 0;
}
const COMBAT_ICON: Record<string, string> = {
  power: '⚔', damage: '💥', heal: '💚', condition: '🌀', save: '🛡',
  'death-save': '💀', ongoing: '🩸', move: '👣', skill: '🎯',
  challenge: '🏔', rest: '🏕', xp: '🏆', roll: '🎲', note: '📝',
};

// [[Wiki links]] in chat/note lines — same vocabulary as the journal
// (wiki pages, subscribed homebrew, compendium terms).
const wiki = useCampaignWiki(props.campaignId, props.isDm);
const { compendiumEntryId, onWikiOpen } = useWikiOpen();
onMounted(() => { void wiki.ensureLoaded(); });

type Filter = 'all' | 'combat' | 'rolls' | 'chat' | 'events';
const filter = ref<Filter>('all');

const COMBAT_TYPES = new Set(['damage', 'heal', 'condition', 'attack', 'power', 'round', 'encounter-start', 'encounter-end', 'initiative']);
const EVENT_TYPES = new Set(['join', 'leave', 'rest', 'level-up', 'note', 'xp']);

interface TimelineItem {
  at: number;
  kind: 'log' | 'dice' | 'combat';
  icon: string;
  who: string;
  text: string;
  whisper?: boolean;
  private?: boolean;
  /** Chat/note lines render through WikiText so [[links]] work at the
   *  table; combat/dice lines stay plain (engine-generated text). */
  wiki?: boolean;
  /** Structured entry behind a 'combat' item (dropdown tree). */
  entry?: CombatLogEntry;
  /** Outcome tint (SHT-3): attack lines read hit/miss/crit at a glance,
   *  matching the 3D result card's colors. */
  tone?: 'hit' | 'miss' | 'crit';
  /** U-FLOW (ZZyFbmlO): the swing's rider lines, shown under the headline without expanding. */
  riders?: string[];
  /** The swing's damage and its riders' together, when it has riders. */
  folded?: number | null;
  /** 0.8.363: where the line is kept, for the DM's remove; and who reads it ('dm' = the DM team only, 'pair' = the
   *  players read it with a creature's label in place of its name). */
  source?: 'log' | 'dmLog' | 'dice' | 'combatLog' | 'dmCombatLog';
  id?: string;
  audience?: 'dm' | 'pair';
  /** 0.8.363 (lane T1): the other entries this one row stands for — the later swings of one attack folded into it and
   *  its rider lines — so removing the row removes all of them (it removed only the head entry before). */
  groupIds?: string[];
}

/** Volley tint for a structured entry's summary row: crit > hit > miss. */
function combatTone(e: CombatLogEntry): 'hit' | 'miss' | 'crit' | undefined {
  if (e.kind !== 'power' && e.kind !== 'damage') return undefined;
  const outcomes = (e.targets ?? []).map(t => t.outcome).filter(Boolean);
  if (outcomes.includes('crit')) return 'crit';
  if (outcomes.includes('hit')) return 'hit';
  if (outcomes.includes('miss')) return 'miss';
  return undefined;
}

function ts(v: unknown): number {
  const t = v as { seconds?: number; toMillis?: () => number } | null;
  if (!t) return 0;
  if (typeof t.toMillis === 'function') return t.toMillis();
  if (typeof t.seconds === 'number') return t.seconds * 1000;
  return 0;
}

function iconFor(type: string): string {
  switch (type) {
    case 'damage': return '💥';
    case 'heal': return '💚';
    case 'condition': return '🌀';
    case 'round': return '🔄';
    case 'encounter-start': return '⚔';
    case 'encounter-end': return '🏁';
    case 'initiative': return '⚡';
    case 'join': return '👋';
    case 'leave': return '🚪';
    case 'rest': return '🏕';
    case 'note': return '📝';
    case 'xp': return '🏆';
    case 'chat': return '💬';
    default: return '•';
  }
}

/** Can the current viewer see this log entry?
 *  The whisper and DM-note rules below are for OLD entries only: since campaign messaging, /w and /note post into
 *  private conversations and the rules refuse new ones in the log. The step-9 migration moves the old ones out of
 *  the log right after the deploy; until then they stay filtered here (and private dice docs below the same way). */
function visible(e: FirestoreCampaignLogEntry): boolean {
  const isWhisper = typeof e.message === 'string' && e.message.startsWith('[Whisper to ');
  if (isWhisper) {
    return props.isDm || e.actorUid === props.currentUserId || e.targetName === props.currentUserName;
  }
  // /note entries are the DM's private session notes
  if (e.type === 'note' && e.actorName === 'DM') return props.isDm;
  return true;
}

/** 0.8.363: a session-log line's collection and audience (the DM's merged log marks its own lines). */
function lineSource(e: FirestoreCampaignLogEntry & { audience?: 'dm' | 'pair' }): Pick<TimelineItem, 'source' | 'id' | 'audience'> {
  return { source: e.audience ? 'dmLog' : 'log', id: e.id, audience: e.audience };
}
function combatSource(e: CombatLogEntry & { audience?: 'dm' | 'pair' }): Pick<TimelineItem, 'source' | 'id' | 'audience'> {
  return { source: e.audience ? 'dmCombatLog' : 'combatLog', id: e.id, audience: e.audience };
}

const timeline = computed<TimelineItem[]>(() => {
  const items: TimelineItem[] = [];
  // 0.8.351 (O-FLOW-UX, "a partner's rest writes two different sentences"): the engine's Rested entry is the record of
  // a rest; the host's campaign-log line and the engine's own note for the same rest are its echoes (flowUx1105.ts).
  const restTimes = (props.combatEntries ?? []).filter(c => c.kind === 'rest').map(c => c.ts);
  for (const e of props.entries) {
    if (!visible(e)) continue;
    if (restTimes.length && isRestEcho(e.message) && echoOfRest(ts(e.timestamp), restTimes)) continue;
    const inFilter =
      filter.value === 'all'
      || (filter.value === 'combat' && COMBAT_TYPES.has(e.type))
      || (filter.value === 'chat' && e.type === 'chat')
      || (filter.value === 'events' && EVENT_TYPES.has(e.type));
    if (!inFilter) continue;
    items.push({
      at: ts(e.timestamp),
      kind: 'log',
      icon: iconFor(e.type),
      who: e.actorName ?? '',
      text: e.message ?? '',
      whisper: typeof e.message === 'string' && e.message.startsWith('[Whisper to '),
      wiki: e.type === 'chat' || e.type === 'note',
      tone: e.tone ?? undefined,
      ...lineSource(e),
    });
  }
  // Structured combat entries — the dropdown trees. 'note' kinds are the
  // logDoorEvent migration shim; skip any note whose text ALSO exists in
  // the legacy campaign log (double-write era) by keying on text+minute.
  const legacyKeys = new Set(props.entries.map(e => `${e.message ?? ''}|${Math.floor(ts(e.timestamp) / 60000)}`));
  // U-FLOW: one row per attack (split swings joined), its riders under it, a rest once (utils/delveLogRows.ts).
  for (const row of groupLogRows(props.combatEntries ?? [])) {
    const e = row.entry;
    if (row.sourceIds) mergedSources.set(e, row.sourceIds);
    // 0.8.317: an unseen attacker's hit on the party shows, masked — it used to vanish for every player.
    if (!combatEntryVisible(e, !!props.canSeeMath)) continue;
    const riders = row.riders.filter(r => combatEntryVisible(r, !!props.canSeeMath));
    if (e.kind === 'note' && legacyKeys.has(`${e.note ?? ''}|${Math.floor(e.ts / 60000)}`)) continue;
    if (e.kind === 'note' && restTimes.length && isRestEcho(e.note) && echoOfRest(e.ts, restTimes)) continue;
    const inFilter =
      filter.value === 'all'
      || (filter.value === 'combat' && e.kind !== 'note' && e.kind !== 'roll')
      || (filter.value === 'rolls' && (e.kind === 'roll' || e.kind === 'skill'))
      || (filter.value === 'events' && ['rest', 'xp', 'note'].includes(e.kind));
    if (!inFilter) continue;
    items.push({
      at: e.ts,
      kind: e.kind === 'note' ? 'log' : 'combat',
      icon: COMBAT_ICON[e.kind] ?? '•',
      who: '',
      text: combatSummary(e),
      entry: e.kind === 'note' ? undefined : e,
      tone: combatTone(e),
      ...combatSource(e),
      groupIds: rowGroupIds(row),
      ...(riders.length ? { riders: riders.map(r => riderLine(r, t => targetName(r, t))), folded: foldedTotal({ ...row, riders }) } : {}),
    });
  }
  if (filter.value === 'all' || filter.value === 'rolls') {
    for (const r of props.diceLog) {
      // Legacy private dice docs (Roll to DM now posts into a conversation, never the dice log).
      if (r.isPrivate && !props.isDm && r.rollerUid !== props.currentUserId) continue;
      items.push({
        at: ts(r.timestamp),
        kind: 'dice',
        icon: '🎲',
        who: r.rollerName ?? '',
        text: `${r.label ? r.label + ': ' : ''}${diceLine(r.expression, r.results, r.total)}`,
        private: r.isPrivate,
        source: 'dice',
        id: r.id,
      });
    }
  }
  return items.sort((a, b) => b.at - a.at);
});

function fmtTime(at: number): string {
  if (!at) return '';
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

// ── Export ────────────────────────────────────────────────────

function download(name: string, content: string): void {
  const blob = new Blob([content], { type: 'text/markdown' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Combat entry → indented Markdown block (viewer-scoped: DM math only
 *  when the viewer canSeeMath AND it's already been fetched). */
function combatMd(e: CombatLogEntry): string[] {
  const out = [`- **${fmtTime(e.ts)}** ${combatSummary(e)}`];
  for (const [ti, t] of (e.targets ?? []).entries()) {
    const dmg = t.damage ? ` — ${t.damage.total}${t.damage.type ? ` ${t.damage.type}` : ''} dmg` : '';
    const conds = t.conditions?.length ? ` — ${t.conditions.join(', ')}` : '';
    out.push(`  - ${(t.outcome ?? 'effect').toUpperCase()} ${targetName(e, t)}${dmg}${conds}`);
    const priv = props.canSeeMath ? privForRow(e, t, ti) : null;
    if (priv?.attackRoll) out.push(`    - attack ${priv.attackRoll.total} vs ${priv.attackRoll.vsDefense} ${priv.attackRoll.defenseValue}`);
    const roll = rollFor(e, t, ti);
    if (roll) out.push(`    - damage roll ${roll}`);
    for (const s of t.intake ?? []) out.push(`    - ${s.label}: ${s.delta > 0 ? '+' : ''}${s.delta} → ${s.after}`);
    for (const s of priv?.intake ?? []) out.push(`    - ${s.label}: ${s.delta > 0 ? '+' : ''}${s.delta} → ${s.after}`);
  }
  return out;
}

type ExportKind = 'combined' | 'combat' | 'chat';
async function exportTimeline(kind: ExportKind): Promise<void> {
  const date = new Date().toLocaleDateString();
  const viewer = props.isDm ? 'DM view' : `player view (${props.currentUserName})`;
  const lines: string[] = [
    `# ${props.campaignName} — ${kind === 'chat' ? 'Chat transcript' : kind === 'combat' ? 'Combat log' : 'Combined log'} (${viewer})`,
    `_Exported ${date} from ${siteLabel()}_`,
    '',
  ];
  type Row = { at: number; md: string[] };
  const rows: Row[] = [];
  if (kind !== 'combat') {
    for (const e of props.entries) {
      if (!visible(e)) continue;
      if (kind === 'chat' && e.type !== 'chat') continue;
      rows.push({ at: ts(e.timestamp), md: [`- **${fmtTime(ts(e.timestamp))}** ${e.actorName ? `**${e.actorName}**: ` : ''}${e.message ?? ''}`] });
    }
  }
  if (kind !== 'chat') {
    for (const e of props.combatEntries ?? []) {
      // The export is the reader's own view: the same rule as the panel (utils/combatLogLine.ts).
      if (!combatEntryVisible(e, !!props.canSeeMath)) continue;
      rows.push({ at: e.ts, md: combatMd(e) });
    }
    if (kind !== 'combat') {
      for (const r of props.diceLog) {
        if (r.isPrivate && !props.isDm && r.rollerUid !== props.currentUserId) continue;
        rows.push({ at: ts(r.timestamp), md: [`- **${fmtTime(ts(r.timestamp))}** 🎲 **${r.rollerName ?? ''}** ${r.label ? r.label + ': ' : ''}${diceLine(r.expression, r.results, r.total)}`] });
      }
    }
  }
  rows.sort((a, b) => a.at - b.at);
  lines.push(...rows.flatMap(r => r.md));
  download(`${props.campaignName.replace(/[^\w-]+/g, '-')}-${kind}.md`, lines.join('\n'));
}
</script>

<template>
  <div class="log-panel">
    <div class="lp-header">
      <span class="lp-title">Session Log</span>
      <div class="lp-exports">
        <button class="lp-export" title="Download chat + combat interleaved (your view)" @click="exportTimeline('combined')"><UiGlyph name="arrow-down" /> All</button>
        <button class="lp-export" title="Download the combat log only" @click="exportTimeline('combat')"><UiGlyph name="arrow-down" /> Combat</button>
        <button class="lp-export" title="Download the chat transcript only" @click="exportTimeline('chat')"><UiGlyph name="arrow-down" /> Chat</button>
        <button v-if="canEdit" class="lp-export" data-testid="log-clear" title="Remove every line, roll and combat entry, for everyone" @click="emit('clear-log')"><UiGlyph name="trash-2" /> Clear</button>
      </div>
    </div>

    <div class="lp-filters">
      <button
        v-for="f in (['all', 'combat', 'rolls', 'chat', 'events'] as const)"
        :key="f"
        class="lp-filter"
        :class="{ active: filter === f }"
        @click="filter = f"
      >{{ f === 'all' ? 'All' : f.charAt(0).toUpperCase() + f.slice(1) }}</button>
    </div>

    <div class="lp-list">
      <div v-if="timeline.length === 0" class="lp-empty">Nothing logged yet.</div>
      <div
        v-for="(item, i) in timeline"
        :key="item.entry?.id ?? i"
        class="lp-item"
        :class="[
          { 'lp-item--private': item.whisper || item.private, 'lp-item--combat': item.kind === 'combat' },
          item.tone ? `lp-item--tone-${item.tone}` : '',
        ]"
      >
        <span class="lp-icon"><UiGlyph :glyph="item.icon" /></span>
        <div class="lp-body">
          <!-- Structured combat entry: collapsible tree -->
          <template v-if="item.kind === 'combat' && item.entry">
            <button
              class="lp-combat-head"
              :class="{ open: expandedEntries.has(item.entry.id ?? '') }"
              :aria-expanded="expandedEntries.has(item.entry.id ?? '')"
              @click="hasDetail(item.entry) && toggleEntry(item.entry.id ?? '')"
            >
              <span class="lp-text">{{ item.text }}</span>
              <span v-if="hasDetail(item.entry)" class="lp-caret">{{ expandedEntries.has(item.entry.id ?? '') ? '▾' : '▸' }}</span>
            </button>
            <!-- U-FLOW (ZZyFbmlO): the swing's riders under its headline, no expanding needed, with the total they make. -->
            <div v-if="item.riders?.length" class="lp-riders">
              <div v-for="(r, ri) in item.riders" :key="ri" class="lp-rider">↳ {{ r }}</div>
              <div v-if="item.folded != null" class="lp-rider lp-rider--total">{{ item.folded }} damage in all</div>
            </div>
            <div v-if="expandedEntries.has(item.entry.id ?? '') && item.entry.targets" class="lp-targets">
              <div v-for="(t, ti) in item.entry.targets" :key="ti" class="lp-target">
                <button
                  class="lp-target-head"
                  :aria-expanded="expandedTargets.has(`${item.entry.id}:${ti}`)"
                  @click="toggleTarget(item.entry.id ?? '', ti, sourceOf(item.entry, ti))"
                >
                  <span class="lp-outcome" :class="`lp-outcome--${t.outcome ?? 'effect'}`">
                    {{ t.outcome === 'crit' ? 'CRIT' : (t.outcome ?? 'effect').toUpperCase() }}
                  </span>
                  <span class="lp-target-name">{{ targetName(item.entry, t) }}</span>
                  <StatBreakdown v-if="t.damage" :data="damageBd(t)" label="Damage taken">
                    <span class="lp-target-dmg">{{ t.damage.total }}{{ t.damage.type ? ` ${t.damage.type}` : '' }} dmg</span>
                  </StatBreakdown>
                  <span v-for="c in (t.conditions ?? [])" :key="c" class="lp-cond">{{ c }}</span>
                  <!-- 0.8.348 (D-REROLL): "rerolled 4 → 17" on the swing's one row -->
                  <span v-if="t.reroll && !(item.entry.actor.hidden && !canSeeMath)" class="lp-cond lp-reroll">{{ t.reroll }}</span>
                  <!-- 0.8.351 (F-MISC): the table's misc number on this roll — "by hand +2" -->
                  <span v-if="t.byHand && !(item.entry.actor.hidden && !canSeeMath)" class="lp-cond lp-byhand" data-testid="log-by-hand">{{ t.byHand }}</span>
                  <span class="lp-caret">{{ expandedTargets.has(`${item.entry.id}:${ti}`) ? '▾' : '▸' }}</span>
                </button>
                <div v-if="expandedTargets.has(`${item.entry.id}:${ti}`)" class="lp-math">
                  <!-- DM/co-DM: the attack math vs the real defense -->
                  <template v-if="canSeeMath && privForRow(item.entry, t, ti)?.attackRoll">
                    <div class="lp-math-row lp-math-row--dm">
                      <span>Attack</span>
                      <StatBreakdown :data="attackBd(item.entry, t, ti)" label="Attack roll">
                        <b>{{ privForRow(item.entry, t, ti)!.attackRoll!.total }}
                          vs {{ privForRow(item.entry, t, ti)!.attackRoll!.vsDefense }}
                          {{ privForRow(item.entry, t, ti)!.attackRoll!.defenseValue }}</b>
                      </StatBreakdown>
                    </div>
                  </template>
                  <!-- Everyone: the damage dice behind the number (0.8.311) — an unseen attacker's stay with the DM -->
                  <div v-if="rollFor(item.entry, t, ti)" class="lp-math-row">
                    <span>Damage roll</span>
                    <b>{{ rollFor(item.entry, t, ti) }}</b>
                  </div>
                  <!-- Everyone: the target's public intake math (PC targets) -->
                  <template v-if="t.intake?.length">
                    <div v-for="(s, si) in t.intake" :key="si" class="lp-math-row">
                      <span>{{ s.label }}</span>
                      <b>{{ s.delta > 0 ? '+' : '' }}{{ s.delta }} → {{ s.after }}</b>
                    </div>
                  </template>
                  <!-- DM/co-DM: monster intake steps -->
                  <template v-if="canSeeMath && privForRow(item.entry, t, ti)?.intake?.length">
                    <div v-for="(s, si) in privForRow(item.entry, t, ti)!.intake!" :key="'p' + si" class="lp-math-row lp-math-row--dm">
                      <span>{{ s.label }}</span>
                      <b>{{ s.delta > 0 ? '+' : '' }}{{ s.delta }} → {{ s.after }}</b>
                    </div>
                  </template>
                  <div v-if="!rollFor(item.entry, t, ti) && !t.intake?.length && !(canSeeMath && privForRow(item.entry, t, ti))" class="lp-math-empty">
                    {{ canSeeMath ? 'No further detail recorded.' : 'Details are with the DM.' }}
                  </div>
                </div>
              </div>
            </div>
          </template>
          <!-- Plain lines (legacy log, dice, notes) -->
          <template v-else>
            <span v-if="item.who" class="lp-who">{{ item.who }}</span>
            <span v-if="item.wiki" class="lp-text">
              <WikiText :text="item.text" :resolver="wiki.resolver" :auto-rules="wiki.autoRules.value" @open="onWikiOpen" />
            </span>
            <span v-else class="lp-text">{{ item.text }}</span>
            <span v-if="item.whisper" class="lp-priv-badge">whisper</span>
            <span v-if="item.private" class="lp-priv-badge">private</span>
          </template>
        </div>
        <span v-if="canEdit && item.audience === 'dm'" class="lp-priv-badge lp-dm-badge" data-testid="log-dm-only" title="Only the DM team reads this line">DM only</span>
        <span v-else-if="canEdit && item.audience === 'pair'" class="lp-priv-badge lp-dm-badge" title="The players read this line with the creature's label in place of its name">masked for players</span>
        <span class="lp-time">{{ fmtTime(item.at) }}</span>
        <button
          v-if="canEdit && item.source && item.id"
          class="lp-del"
          data-testid="log-delete"
          :aria-label="`Remove this line: ${item.text}`"
          title="Remove this line from the log, for everyone"
          @click="emit('delete-line', item.source, item.id, item.groupIds)"
        ><UiGlyph name="x" /></button>
      </div>
      <button
        v-if="hasMoreCombat"
        class="lp-more"
        :disabled="!loadMoreCombat"
        @click="loadMoreCombat?.()"
      >Load older entries…</button>
    </div>

    <!-- [[Compendium Thing]] in a chat/note line → the real stat block -->
    <EntryDetailModal
      v-if="compendiumEntryId"
      :entry-id="compendiumEntryId"
      @close="compendiumEntryId = null"
      @navigate="id => compendiumEntryId = id"
    />
  </div>
</template>

<style scoped>
.log-panel { display: flex; flex-direction: column; height: 100%; overflow: hidden; }
.lp-header {
  display: flex; justify-content: space-between; align-items: center;
  padding: 8px 10px 4px;
}
.lp-title {
  font-size: var(--text-2xs); font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.06em; color: var(--text-secondary, #cbcbc9);
}
.lp-exports { display: flex; gap: 4px; }
.lp-export {
  background: none; border: 1px solid var(--border-color, #2e2e2e); border-radius: var(--border-radius);
  color: var(--text-secondary, #cbcbc9); font-size: var(--text-2xs); padding: 2px 8px; cursor: pointer;
}
.lp-export:hover { border-color: var(--accent, #c4a35a); color: var(--accent, #c4a35a); }

.lp-filters { display: flex; gap: 3px; padding: 4px 10px 6px; }
.lp-filter {
  flex: 1; background: none; border: 1px solid var(--border-color, #2e2e2e);
  border-radius: var(--border-radius-md); color: var(--text-muted, #a2a2a0); font-size: var(--text-3xs);
  padding: 2px 0; cursor: pointer;
}
.lp-filter.active {
  border-color: var(--accent, #c4a35a); color: var(--accent, #c4a35a); font-weight: 700;
}

.lp-list { flex: 1; overflow-y: auto; padding: 0 8px 8px; }
.lp-empty { font-size: var(--text-xs); color: var(--text-muted, #a2a2a0); padding: 8px; }
.lp-item {
  display: flex; gap: 7px; align-items: flex-start;
  padding: 5px 4px; border-bottom: 1px solid var(--border-subtle, #242424);
  font-size: var(--text-xs);
  border-left: 2px solid transparent;
}
.lp-item--private { opacity: 0.75; }
/* Outcome tints (SHT-3) — same palette as the 3D result card, so the log
   reads hit/miss at the same glance the card did. */
.lp-item--tone-hit { border-left-color: var(--accent-green); background: rgba(91, 189, 114, 0.06); }
.lp-item--tone-miss { border-left-color: var(--accent-red); background: rgba(224, 82, 82, 0.06); }
.lp-item--tone-crit { border-left-color: #ffd97a; background: rgba(255, 217, 122, 0.08); }
.lp-item--tone-hit > .lp-body .lp-text { color: #9fd89f; }
.lp-item--tone-miss > .lp-body .lp-text { color: #d89f9f; }
.lp-item--tone-crit > .lp-body .lp-text { color: #ffd97a; }
.lp-icon { flex-shrink: 0; }
.lp-body { flex: 1; min-width: 0; }
.lp-who { font-weight: 700; color: var(--text-primary, #e8e6e1); margin-right: 4px; }
.lp-text { color: var(--text-secondary, #cbcbc9); overflow-wrap: anywhere; }
/* WikiText inside a log line: inline scale, no block margins. */
.lp-text :deep(.wt) { display: inline; font-size: inherit; color: inherit; line-height: inherit; }
.lp-text :deep(.wt-block) { display: inline; margin: 0; }
.lp-priv-badge {
  margin-left: 5px; font-size: var(--text-3xs); color: var(--accent, #c4a35a);
  border: 1px solid var(--accent, #c4a35a); border-radius: var(--border-radius-md); padding: 0 5px;
}
.lp-time { flex-shrink: 0; font-size: var(--text-3xs); color: var(--text-muted, #a2a2a0); }
/* 0.8.363: the DM's own lines, and the DM's remove */
.lp-dm-badge { flex-shrink: 0; white-space: nowrap; }
.lp-del {
  flex-shrink: 0; background: none; border: none; color: var(--text-muted, #a2a2a0); cursor: pointer;
  padding: 0 2px; font-size: var(--text-2xs); opacity: 0.5;
}
.lp-item:hover .lp-del, .lp-del:focus-visible { opacity: 1; }
.lp-del:hover { color: var(--accent-red, #e05252); }
@media (pointer: coarse) { .lp-del { opacity: 0.8; min-width: 32px; min-height: 32px; } }

/* ── Structured combat entries (dropdown trees) ─────────────── */
.lp-riders { margin: 2px 0 2px 4px; font-size: var(--text-xs); opacity: 0.85; }
.lp-rider { line-height: 1.35; }
.lp-rider--total { font-weight: 600; opacity: 0.9; }
.lp-item--combat { display: flex; }
.lp-combat-head {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  width: 100%; background: none; border: none; padding: 4px 0; cursor: pointer;
  text-align: left; min-height: 32px; color: inherit; font: inherit;
}
.lp-combat-head .lp-text { color: var(--text-primary, #e8e6e1); }
.lp-caret { flex-shrink: 0; color: var(--text-muted, #a2a2a0); font-size: var(--text-2xs); }
.lp-targets { border-left: 2px solid var(--border-color, #2e2e2e); margin: 2px 0 4px 4px; padding-left: 8px; }
.lp-target { border-bottom: 1px dashed var(--border-subtle, #242424); }
.lp-target:last-child { border-bottom: none; }
.lp-target-head {
  display: flex; align-items: center; flex-wrap: wrap; gap: 6px;
  width: 100%; background: none; border: none; padding: 5px 0; cursor: pointer;
  text-align: left; min-height: 36px; color: inherit; font: inherit; font-size: var(--text-xs);
}
.lp-outcome {
  font-size: var(--text-3xs); font-weight: 800; letter-spacing: 0.05em;
  border-radius: var(--border-radius-sm); padding: 1px 5px; flex-shrink: 0;
}
.lp-outcome--hit { background: rgba(80, 160, 80, 0.25); color: #9fd89f; }
.lp-outcome--crit { background: rgba(200, 160, 40, 0.3); color: #ffd97a; }
.lp-outcome--miss { background: rgba(120, 120, 120, 0.2); color: #b5b5b3; }
.lp-outcome--effect { background: rgba(90, 120, 190, 0.25); color: #aac4f2; }
.lp-target-name { font-weight: 600; color: var(--text-primary, #e8e6e1); }
.lp-target-dmg { color: var(--text-secondary, #cbcbc9); }
.lp-cond {
  font-size: var(--text-3xs); color: var(--accent, #c4a35a);
  border: 1px solid var(--accent, #c4a35a); border-radius: var(--border-radius-md); padding: 0 5px;
}
.lp-target-head .lp-caret { margin-left: auto; }
.lp-math { padding: 2px 0 6px 6px; }
.lp-math-row {
  display: flex; justify-content: space-between; gap: 8px;
  font-size: var(--text-2xs); color: var(--text-secondary, #cbcbc9); padding: 2px 0;
}
.lp-math-row--dm b { color: var(--accent, #c4a35a); }
.lp-math-empty { font-size: var(--text-2xs); color: var(--text-muted, #a2a2a0); font-style: italic; }
.lp-more {
  display: block; width: 100%; margin: 6px 0; padding: 8px;
  background: none; border: 1px dashed var(--border-color, #2e2e2e); border-radius: var(--border-radius);
  color: var(--text-muted, #a2a2a0); font-size: var(--text-2xs); cursor: pointer;
}
.lp-more:hover { border-color: var(--accent, #c4a35a); color: var(--accent, #c4a35a); }

/* Phones: roomier tap targets, tighter chrome */
@media (max-width: 480px) {
  .lp-item { font-size: var(--text-sm); padding: 7px 2px; }
  .lp-combat-head { min-height: 40px; }
  .lp-target-head { min-height: 42px; font-size: var(--text-sm); }
  .lp-filters { flex-wrap: wrap; }
  .lp-filter { min-width: 30%; padding: 5px 0; }
  .lp-time { font-size: var(--text-3xs); }
}
</style>
