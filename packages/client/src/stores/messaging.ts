/**
 * Messaging store — the signed-in user's conversation list across every campaign (users/{uid}/inbox, written by
 * the Cloud Functions) and the unread totals the header button, the campaign cards, the dashboard tab and the
 * VTT badge read. One live listener per signed-in user, for the life of the app.
 *
 * Counting (plans/messaging/MESSAGING-PLAN.md, "Reading and presence"): a row counts toward a badge when it has
 * unread messages and is not muted — a muted row still counts when someone mentioned you. Hidden rows don't count
 * (the function un-hides a row when a new message arrives).
 */
import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import type { Unsubscribe } from 'firebase/firestore';
import type { FirestoreInboxRow } from '@heroic4e/shared';
import { useAuthStore } from './auth.js';
import { watchInbox, markThreadRead, setInboxFlags } from '../firebaseMessaging.js';
import { resetPendingSends } from '../composables/useConversation.js';

/** Does this row count toward unread badges? */
export function countsTowardUnread(r: Pick<FirestoreInboxRow, 'unread' | 'muted' | 'mentioned' | 'hidden'>): boolean {
  return r.unread > 0 && !r.hidden && (!r.muted || r.mentioned);
}

export const useMessagingStore = defineStore('messaging', () => {
  const auth = useAuthStore();
  const rows = ref<FirestoreInboxRow[]>([]);
  const ready = ref(false);
  const error = ref<string | null>(null);
  let unsub: Unsubscribe | null = null;

  watch(() => auth.currentUser?.uid ?? null, (uid) => {
    unsub?.();
    unsub = null;
    rows.value = [];
    ready.value = false;
    error.value = null;
    // unsent messages belong to the account that typed them
    resetPendingSends(uid);
    if (!uid) return;
    unsub = watchInbox(uid, (r) => { rows.value = r; ready.value = true; }, (e) => { error.value = e.message; ready.value = true; });
  }, { immediate: true });

  /** Rows shown in lists (hidden ones stay out until a new message un-hides them). */
  const visibleRows = computed(() => rows.value.filter(r => !r.hidden));

  /** Rows the user hid (the list's "Hidden" section, where they can be unhidden). */
  const hiddenRows = computed(() => rows.value.filter(r => r.hidden));

  /** The header total: unread messages in rows that count (not muted unless mentioned, not hidden). */
  const totalUnread = computed(() => rows.value.filter(countsTowardUnread).reduce((s, r) => s + r.unread, 0));

  /** Unread per campaign (same counting rule), for the campaign cards, the dashboard tab and the VTT badge. */
  const unreadByCampaign = computed(() => {
    const out: Record<string, number> = {};
    for (const r of rows.value) {
      if (!countsTowardUnread(r)) continue;
      out[r.campaignId] = (out[r.campaignId] ?? 0) + r.unread;
    }
    return out;
  });

  function rowFor(campaignId: string, threadId: string): FirestoreInboxRow | null {
    return rows.value.find(r => r.campaignId === campaignId && r.threadId === threadId) ?? null;
  }

  function unreadFor(campaignId: string, threadId: string): number {
    return rowFor(campaignId, threadId)?.unread ?? 0;
  }

  /** Mark a conversation read (receipt + inbox row + bell doc). Optimistic on the local row. */
  async function markRead(campaignId: string, threadId: string, lastMessageId: string | null): Promise<void> {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    const row = rowFor(campaignId, threadId);
    if (row) { row.unread = 0; row.mentioned = false; }
    await markThreadRead(campaignId, threadId, uid, lastMessageId);
  }

  async function setMuted(campaignId: string, threadId: string, muted: boolean): Promise<void> {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    const row = rowFor(campaignId, threadId);
    const was = row?.muted;
    if (row) row.muted = muted;
    try { await setInboxFlags(uid, campaignId, threadId, { muted }); } catch (e) { if (row && was !== undefined) row.muted = was; throw e; }
  }

  /** 0.8.351: no device alerts for this conversation (the bell and the unread count are unchanged). */
  async function setPushMuted(campaignId: string, threadId: string, pushMuted: boolean): Promise<void> {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    const row = rowFor(campaignId, threadId);
    const was = row?.pushMuted;
    if (row) row.pushMuted = pushMuted;
    try { await setInboxFlags(uid, campaignId, threadId, { pushMuted }); } catch (e) { if (row) row.pushMuted = was; throw e; }
  }

  async function setHidden(campaignId: string, threadId: string, hidden: boolean): Promise<void> {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    const row = rowFor(campaignId, threadId);
    const was = row?.hidden;
    if (row) row.hidden = hidden;
    try { await setInboxFlags(uid, campaignId, threadId, { hidden }); } catch (e) { if (row && was !== undefined) row.hidden = was; throw e; }
  }

  /** The header dropdown's recent conversations across campaigns (rows arrive newest first). */
  function recentRows(max = 8): FirestoreInboxRow[] {
    return visibleRows.value.slice(0, max);
  }

  return {
    rows, visibleRows, hiddenRows, ready, error, totalUnread, unreadByCampaign, rowFor, unreadFor, markRead, setMuted,
    setPushMuted, setHidden, recentRows,
  };
});
