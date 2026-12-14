/**
 * useThreadList — the conversation list (plans/messaging/MESSAGING-PLAN.md, "Sources of truth").
 *
 * With a campaign: the live threads query for that campaign (participantUids array-contains you, newest activity
 * first — the rules refuse any other list) joined with your inbox rows for unread, mute, hide and mentions. The
 * query is the truth for WHICH conversations you're in (a conversation with no messages yet has no inbox row).
 * Without a campaign (/messages, the header dropdown): every conversation across your campaigns, straight from the
 * inbox rows the messaging store already listens to.
 */
import { ref, shallowRef, computed, watch, toValue, onScopeDispose, type MaybeRefOrGetter } from 'vue';
import type { Unsubscribe } from 'firebase/firestore';
import type { FirestoreMessageThread } from '@heroic4e/shared';
import { useAuthStore } from '../stores/auth.js';
import { useMessagingStore } from '../stores/messaging.js';
import { watchMyThreads } from '../firebaseMessaging.js';
import {
  itemsFromThreads, itemsFromInbox, sortItems, groupByCampaign, type NameOf, type ThreadListItem,
} from '../utils/messagingView.js';

export function useThreadList(
  campaignId: MaybeRefOrGetter<string | null | undefined>,
  opts: {
    /** The name shown for a uid in this campaign, given the thread's departedNames (useCampaignMessaging().nameFor). */
    nameOf: NameOf;
    /** The campaign's name, for rows that have no inbox row yet. */
    campaignName?: () => string;
  },
) {
  const auth = useAuthStore();
  const store = useMessagingStore();
  const threads = shallowRef<FirestoreMessageThread[]>([]);
  const threadsLoaded = ref(false);
  const error = ref<string | null>(null);
  let unsub: Unsubscribe | null = null;

  function stop() { unsub?.(); unsub = null; }

  watch(() => [toValue(campaignId) ?? null, auth.currentUser?.uid ?? null] as const, ([cid, uid]) => {
    stop();
    threads.value = [];
    threadsLoaded.value = false;
    error.value = null;
    if (!cid || !uid) return;
    unsub = watchMyThreads(cid, uid, (t) => { threads.value = t; threadsLoaded.value = true; }, (e) => {
      error.value = e.code === 'failed-precondition'
        ? 'Conversations are still being set up on the server. Try again in a few minutes.'
        : e.code === 'permission-denied'
          ? "You can't see this campaign's conversations."
          : "Couldn't load your conversations. Check your connection.";
    });
  }, { immediate: true });
  onScopeDispose(stop);

  const items = computed<ThreadListItem[]>(() => {
    const cid = toValue(campaignId);
    const uid = auth.currentUser?.uid ?? '';
    if (cid) {
      return sortItems(itemsFromThreads(threads.value, tid => store.rowFor(cid, tid), uid, opts.nameOf, opts.campaignName?.() ?? ''));
    }
    return sortItems(itemsFromInbox(store.rows, uid));
  });

  const loading = computed(() => (toValue(campaignId) ? !threadsLoaded.value && !error.value : !store.ready));
  /** Why the list couldn't load (null = fine). */
  const listError = computed(() => (toValue(campaignId)
    ? error.value
    : store.error ? "Couldn't load your conversations. Check your connection." : null));
  /** The list (hidden conversations left out until a new message un-hides them). */
  const visible = computed(() => items.value.filter(i => !i.hidden));
  const hidden = computed(() => items.value.filter(i => i.hidden));
  /** /messages: grouped by campaign. */
  const groups = computed(() => groupByCampaign(visible.value));

  return { threads, items, visible, hidden, groups, loading, error: listError };
}
