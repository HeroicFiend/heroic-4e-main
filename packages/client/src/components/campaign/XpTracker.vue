<script setup lang="ts">
/**
 * XpTracker — the party's advancement at a glance (roadmap A1).
 * Campaign XP totals live in campaigns/{id}/characterState (awarded from
 * the VTT or right here for quest XP); this card turns them into
 * "level N, M to next" bars and a LEVEL UP flag whenever earned level
 * outruns the built level. Award history with DM undo below.
 */
import { ref, computed, onMounted, onUnmounted } from 'vue';
import type { DeepReadonly } from 'vue';
import { rules } from '@heroic4e/shared';
import type { CampaignCharacterState, FirestoreXpAward } from '@heroic4e/shared';
import {
  watchCampaignCharacterStates, listXpAwards, awardXp, revokeXpAward,
} from '../../firebaseCampaigns.js';
import type { PartyCharacter } from '../../composables/usePartyState.js';
import XpAwardDialog from '../vtt/XpAwardDialog.vue';
import { confirmDialog } from '../../composables/useConfirmDialog.js';
import { useToast } from '../../composables/useToast.js';

const props = defineProps<{
  campaignId: string;
  partyChars: readonly DeepReadonly<PartyCharacter>[];
  isDm: boolean;
  dmUid: string;
  myUid: string;
  myName: string;
}>();

const toast = useToast();
const states = ref<Map<string, CampaignCharacterState>>(new Map());
const awards = ref<FirestoreXpAward[]>([]);
const showHistory = ref(false);
const showAward = ref(false);
const awardBusy = ref(false);
let unsub: (() => void) | null = null;

onMounted(() => {
  unsub = watchCampaignCharacterStates(props.campaignId, (m) => { states.value = m; });
  void refreshHistory();
});
onUnmounted(() => { unsub?.(); });

async function refreshHistory(): Promise<void> {
  try {
    awards.value = await listXpAwards(props.campaignId, 25);
  } catch { /* non-member race on mount — the watcher will error visibly if real */ }
}

interface Row {
  charId: string;
  name: string;
  mine: boolean;
  xp: number;
  earnedLevel: number;
  builtLevel: number | null;
  next: { nextLevel: number; needed: number } | null;
  progressPct: number;
  levelUpReady: boolean;
}

const rows = computed<Row[]>(() =>
  props.partyChars.map(c => {
    const xp = states.value.get(c.charId)?.xp ?? 0;
    const earnedLevel = rules.levelForXp(xp);
    const next = rules.xpToNextLevel(xp);
    const floor = rules.xpForLevel(earnedLevel);
    const span = next ? (rules.xpForLevel(next.nextLevel) - floor) : 1;
    return {
      charId: c.charId,
      name: c.name,
      mine: c.ownerUid === props.myUid,
      xp,
      earnedLevel,
      builtLevel: c.level,
      next,
      progressPct: next ? Math.min(100, Math.round(((xp - floor) / span) * 100)) : 100,
      levelUpReady: c.level != null && earnedLevel > c.level,
    };
  }));

const anyXp = computed(() => rows.value.some(r => r.xp > 0));

async function confirmAward(v: { label: string; totalXp: number; perCharacter: Record<string, number> }): Promise<void> {
  if (awardBusy.value) return;
  awardBusy.value = true;
  try {
    await awardXp(props.campaignId, v, props.myUid, props.myName);
    showAward.value = false;
    toast.success(`Awarded ${v.totalXp} XP.`);
    void refreshHistory();
  } catch (err) {
    toast.error(`Award failed: ${(err as Error).message}`);
  } finally {
    awardBusy.value = false;
  }
}

async function undoAward(a: FirestoreXpAward): Promise<void> {
  const ok = await confirmDialog({
    title: `Undo "${a.label}"?`,
    message: `Removes the award and walks ${a.totalXp} XP back out of the affected characters' totals.`,
    confirmLabel: 'Undo award',
  });
  if (!ok) return;
  try {
    await revokeXpAward(props.campaignId, a);
    toast.info(`Undid "${a.label}" (−${a.totalXp} XP).`);
    void refreshHistory();
  } catch (err) {
    toast.error(`Undo failed: ${(err as Error).message}`);
  }
}

function awardDate(a: FirestoreXpAward): string {
  const ts = a.createdAt as { toDate?: () => Date } | null;
  const d = ts?.toDate?.();
  return d ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
}
</script>

<template>
  <div class="xp-tracker">
    <div class="xp-head">
      <h3 class="section-title">XP &amp; Advancement</h3>
      <button v-if="isDm && partyChars.length" class="xp-award-btn" @click="showAward = true">
        + Award XP
      </button>
    </div>

    <p v-if="!partyChars.length" class="xp-empty">Link characters to the campaign to track their advancement.</p>
    <p v-else-if="!anyXp" class="xp-empty">
      No XP awarded yet{{ isDm ? ' — use the 🏆 button in the VTT after a fight, or + Award XP here for quest rewards.' : '.' }}
    </p>

    <div v-else class="xp-rows">
      <div v-for="r in rows" :key="r.charId" class="xp-row">
        <div class="xp-row-top">
          <span class="xp-name">{{ r.name }}</span>
          <router-link
            v-if="r.levelUpReady && r.mine"
            class="xp-levelup"
            :to="{ path: '/builder', query: { char: r.charId, levelUp: String(r.earnedLevel) } }"
            title="Open the builder with a checklist of everything this level grants"
          ><UiGlyph name="arrow-up" /> Level up to {{ r.earnedLevel }} →</router-link>
          <span v-else-if="r.levelUpReady" class="xp-levelup"><UiGlyph name="arrow-up" /> Level up! Rebuild at {{ r.earnedLevel }}</span>
          <span class="xp-total">{{ r.xp.toLocaleString() }} XP</span>
        </div>
        <div class="xp-bar-wrap" :title="r.next ? `${r.next.needed.toLocaleString()} XP to level ${r.next.nextLevel}` : 'Max level'">
          <div class="xp-bar" :style="{ width: r.progressPct + '%' }"></div>
        </div>
        <div class="xp-row-sub">
          <span>Level {{ r.earnedLevel }}<template v-if="r.builtLevel != null && r.builtLevel !== r.earnedLevel"> (sheet: {{ r.builtLevel }})</template></span>
          <span v-if="r.next">{{ r.next.needed.toLocaleString() }} to {{ r.next.nextLevel }}</span>
          <span v-else>Max level</span>
        </div>
      </div>
    </div>

    <button v-if="awards.length" class="xp-history-toggle" @click="showHistory = !showHistory">
      {{ showHistory ? '▾' : '▸' }} Award history ({{ awards.length }})
    </button>
    <ul v-if="showHistory" class="xp-history">
      <li v-for="a in awards" :key="a.id" class="xp-history-row">
        <span class="xp-history-date">{{ awardDate(a) }}</span>
        <span class="xp-history-label">{{ a.label }}</span>
        <span class="xp-history-xp">+{{ a.totalXp.toLocaleString() }}</span>
        <button v-if="isDm" class="xp-undo" title="Undo this award" @click="undoAward(a)"><UiGlyph name="undo-2" /></button>
      </li>
    </ul>

    <XpAwardDialog
      v-if="showAward"
      :party="partyChars.map(c => ({ charId: c.charId, name: c.name }))"
      :seed-xp="null"
      :seed-label="null"
      :busy="awardBusy"
      @confirm="confirmAward"
      @cancel="showAward = false"
    />
  </div>
</template>

<style scoped>
.xp-tracker { margin-top: var(--space-4); }

.xp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.xp-award-btn {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  padding: var(--space-1) var(--space-3);
  font-size: var(--text-sm);
  cursor: pointer;
}

.xp-award-btn:hover { border-color: var(--accent); }

.xp-empty {
  color: var(--text-muted, #a2a2a0);
  font-size: var(--text-base);
}

.xp-rows {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.xp-row-top {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
}

.xp-name { font-weight: 600; flex: 1; }

.xp-levelup {
  color: var(--accent-green);
  font-size: var(--text-xs);
  font-weight: 700;
  animation: xp-pulse 2s ease-in-out infinite;
  text-decoration: none;
}

a.xp-levelup:hover { text-decoration: underline; }

@keyframes xp-pulse {
  50% { opacity: 0.6; }
}

.xp-total {
  color: var(--text-secondary);
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
}

.xp-bar-wrap {
  height: 6px;
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  overflow: hidden;
  margin-top: 4px;
}

.xp-bar {
  height: 100%;
  background: var(--accent);
  transition: width 0.4s ease;
}

.xp-row-sub {
  display: flex;
  justify-content: space-between;
  font-size: var(--text-xs);
  color: var(--text-muted, #a2a2a0);
  margin-top: 2px;
}

.xp-history-toggle {
  margin-top: var(--space-3);
  background: none;
  border: none;
  color: var(--text-secondary);
  font-size: var(--text-sm);
  cursor: pointer;
  padding: 0;
}

.xp-history {
  list-style: none;
  margin: var(--space-2) 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.xp-history-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-sm);
  padding: var(--space-1) var(--space-2);
  background: var(--bg-secondary);
  border-radius: var(--border-radius-sm);
}

.xp-history-date {
  color: var(--text-muted, #a2a2a0);
  min-width: 3.2rem;
}

.xp-history-label { flex: 1; }

.xp-history-xp {
  color: var(--accent-green);
  font-variant-numeric: tabular-nums;
}

.xp-undo {
  background: none;
  border: none;
  color: var(--text-secondary);
  cursor: pointer;
  padding: 0 var(--space-1);
}

.xp-undo:hover { color: var(--text-primary); }
</style>
