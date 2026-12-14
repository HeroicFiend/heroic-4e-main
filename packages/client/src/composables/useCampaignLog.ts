/**
 * useCampaignLog — real-time campaign activity feed and chat.
 */

import { ref, readonly, computed } from 'vue';
import type { FirestoreCampaignLogEntry, CampaignLogType } from '@heroic4e/shared';
import { watchCampaignLog, watchDmLog, addLogEntry } from '../firebaseCampaigns.js';
import { useAuthStore } from '../stores/auth.js';
import { mergeAudienceLog } from '../utils/logAudience.js';

export type CampaignLogLine = FirestoreCampaignLogEntry & { replaces?: string | null; audience?: 'dm' | 'pair' };

export function useCampaignLog(campaignId: string) {
  const auth = useAuthStore();
  const publicEntries = ref<FirestoreCampaignLogEntry[]>([]);
  // 0.8.363 (lane T1, the gap lane D left): the DM team's own lines (`dmLog` — DM-side setup, anything about a hidden
  // creature, the full form of a line players read masked). The table merged them for the DM; the campaign page's log
  // did not, so a DM reading the session back there saw neither their own lines nor the full form of a masked one.
  // Watched only for the DM team (firestore.rules lets nobody else read them; a player's page never asks).
  const dmEntries = ref<Array<FirestoreCampaignLogEntry & { replaces?: string | null }>>([]);
  const entries = computed<CampaignLogLine[]>(() => (dmEntries.value.length
    ? mergeAudienceLog(publicEntries.value, dmEntries.value)
    : publicEntries.value));
  let unsub: (() => void) | null = null;
  let unsubDm: (() => void) | null = null;
  let max = 50;

  function start(maxEntries = 50) {
    max = maxEntries;
    unsub?.();
    unsub = watchCampaignLog(campaignId, maxEntries, (e) => {
      publicEntries.value = e;
    });
  }

  /** Read the DM team's lines too (on), or stop (off). */
  function setDmLines(on: boolean) {
    if (on && !unsubDm) unsubDm = watchDmLog(campaignId, max, (e) => { dmEntries.value = e; });
    else if (!on && unsubDm) { unsubDm(); unsubDm = null; dmEntries.value = []; }
  }

  function stop() {
    unsub?.();
    unsub = null;
    setDmLines(false);
  }

  async function log(
    type: CampaignLogType,
    message: string,
    targetCharId?: string | null,
    targetName?: string | null,
  ) {
    const uid = auth.currentUser?.uid;
    const name = auth.userProfile?.username ?? auth.userProfile?.displayName ?? 'Unknown';
    if (!uid) return;

    await addLogEntry(campaignId, {
      type,
      actorUid: uid,
      actorName: name,
      targetCharId: targetCharId ?? null,
      targetName: targetName ?? null,
      message,
      timestamp: null, // server sets this
    });
  }

  async function chat(message: string) {
    return log('chat', message);
  }

  // Partial: only common types get colors; consumers fall back to a default.
  const LOG_COLORS: Partial<Record<CampaignLogType, string>> = {
    join: 'var(--power-at-will)',
    leave: 'var(--text-muted)',
    damage: '#e05252',
    heal: 'var(--power-at-will)',
    condition: 'var(--accent-amber)',
    rest: 'var(--accent-blue)',
    initiative: 'var(--accent-purple)',
    'level-up': 'var(--accent-gold)',
    note: 'var(--text-secondary)',
    chat: 'var(--text-primary)',
  };

  return {
    entries: readonly(entries),
    start,
    stop,
    setDmLines,
    log,
    chat,
    LOG_COLORS,
  };
}
