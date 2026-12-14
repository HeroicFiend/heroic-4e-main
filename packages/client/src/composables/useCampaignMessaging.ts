/**
 * useCampaignMessaging — who can message whom in ONE campaign, and the actions that start conversations there.
 *
 * Watches the campaign document and its member rows, resolves every member's messaging role (the owner is always
 * 'dm'), their effective canChat (role default + the DM's override), D1 (settings.playerMessaging) and D6 (a
 * Proving Grounds run), and wires the shared matrix (messagingBlock / needsPlayerMessaging / sendBlock) to them.
 * The messaging UI (NewConversationDialog, the composer's disabled reasons) and the VTT (/w, /note, "Roll to DM")
 * all go through this, so they offer exactly what the rules allow.
 */
import { ref, computed, watch, toValue, onScopeDispose, type MaybeRefOrGetter } from 'vue';
import type { Unsubscribe } from 'firebase/firestore';
import {
  DM_TEAM_THREAD_ID, getEffectivePermissions, isDmTeamRole, messagingBlock, messagingRole, needsPlayerMessaging,
  sendBlock, type CampaignRole, type FirestoreCampaign, type FirestoreCampaignMember, type MessageThread,
  type MessagingBlock, type SendBlock,
} from '@heroic4e/shared';
import { useAuthStore } from '../stores/auth.js';
import { watchCampaign, watchCampaignMembers } from '../firebaseCampaigns.js';
import { openDirectThread, createGroupThread, getThread } from '../firebaseMessaging.js';
import { displayName, type NameHints, type NameSource } from '../utils/messagingView.js';

export interface MessagingMember {
  uid: string;
  name: string;
  role: CampaignRole;
  canChat: boolean;
}

export interface MessagingRecipient extends MessagingMember {
  /** null = you can message them; otherwise why not (MESSAGING_BLOCK_TEXT has the line to show). */
  block: MessagingBlock | null;
}

/** "Roll to DM" / "/note" before the campaign's DM team conversation exists (the function or the migration makes it). */
export class DmTeamNotReadyError extends Error {
  constructor() {
    super('The DM team conversation is being set up. Try again in a minute.');
    this.name = 'DmTeamNotReadyError';
  }
}

export function useCampaignMessaging(campaignId: MaybeRefOrGetter<string | null | undefined>) {
  const auth = useAuthStore();
  const campaign = ref<FirestoreCampaign | null>(null);
  const memberRows = ref<FirestoreCampaignMember[]>([]);
  const campaignLoaded = ref(false);
  const membersLoaded = ref(false);
  let unsubCampaign: Unsubscribe | null = null;
  let unsubMembers: Unsubscribe | null = null;

  function stop() {
    unsubCampaign?.(); unsubCampaign = null;
    unsubMembers?.(); unsubMembers = null;
  }

  watch(() => toValue(campaignId) ?? null, (cid) => {
    stop();
    campaign.value = null;
    memberRows.value = [];
    campaignLoaded.value = false;
    membersLoaded.value = false;
    if (!cid) return;
    unsubCampaign = watchCampaign(cid, (c) => { campaign.value = c; campaignLoaded.value = true; }, () => { campaignLoaded.value = true; });
    unsubMembers = watchCampaignMembers(cid, (rows) => { memberRows.value = rows; membersLoaded.value = true; });
  }, { immediate: true });
  onScopeDispose(stop);

  const ready = computed(() => campaignLoaded.value && membersLoaded.value);
  const myUid = computed(() => auth.currentUser?.uid ?? '');
  const dmUid = computed(() => campaign.value?.dmUid ?? '');
  /** D6: Proving Grounds runs have no messaging. */
  const proving = computed(() => (campaign.value as (FirestoreCampaign & { kind?: string }) | null)?.kind === 'proving');
  /** D1: the DM's "Players can message each other". */
  const playerMessaging = computed(() => campaign.value?.settings?.playerMessaging === true);

  /** Every current member (campaign.memberUids), with role, name and effective canChat. */
  const members = computed<MessagingMember[]>(() => {
    const c = campaign.value;
    if (!c) return [];
    return (c.memberUids ?? []).map((uid) => {
      const row = memberRows.value.find(r => r.uid === uid) ?? null;
      const role = messagingRole(uid, c.dmUid, row?.role ?? null);
      return {
        uid,
        name: row?.username ?? (uid === c.dmUid ? c.dmUsername : 'Unknown member'),
        role,
        canChat: getEffectivePermissions(role, row?.permissionOverrides ?? null).canChat,
      };
    });
  });

  const me = computed(() => members.value.find(m => m.uid === myUid.value) ?? null);
  const myRole = computed<CampaignRole>(() => me.value?.role ?? 'player');
  const myCanChat = computed(() => me.value?.canChat ?? false);
  const isDmTeam = computed(() => isDmTeamRole(myRole.value));
  const dmTeamUids = computed(() => members.value.filter(m => isDmTeamRole(m.role)).map(m => m.uid));

  function roleOf(uid: string): CampaignRole {
    return members.value.find(m => m.uid === uid)?.role ?? 'player';
  }
  /** A current member's name (their member row), or null for anyone not in the campaign now. */
  function memberName(uid: string): string | null {
    return members.value.find(m => m.uid === uid)?.name ?? null;
  }
  const nameSource: NameSource = {
    memberName,
    get ready() { return ready.value; },
  };
  /**
   * The name shown for a uid (displayName): the member row, then — once the member list has loaded — the thread's
   * departedNames as "Mira (left)", then a stored name (a message's senderName) only when nothing else knows the
   * uid, then "A former member". A message's own senderName is never the first choice: anyone can write any.
   */
  function nameFor(uid: string, hints?: NameHints): string {
    return displayName(uid, nameSource, hints);
  }
  /** nameFor without hints (current members; "A former member" for anyone else). */
  function nameOf(uid: string): string {
    return displayName(uid, nameSource);
  }

  /** Everyone else in the campaign, each with why you can't message them (null = you can). */
  const recipients = computed<MessagingRecipient[]>(() => members.value
    .filter(m => m.uid !== myUid.value)
    .map(m => ({
      ...m,
      block: proving.value ? 'cannot-chat' : messagingBlock({
        fromRole: myRole.value, toRole: m.role, playerMessaging: playerMessaging.value, fromCanChat: myCanChat.value,
      }),
    })));

  function requireCampaign(): string {
    const cid = toValue(campaignId);
    if (!cid || !myUid.value) throw new Error('Not signed in to a campaign.');
    if (proving.value) throw new Error('Messaging is off in Proving Grounds runs.');
    return cid;
  }

  /** Find or start the direct conversation with `uid`; resolves to its thread id. */
  async function openDirectWith(uid: string): Promise<string> {
    const cid = requireCampaign();
    const needs = needsPlayerMessaging('direct', { participantRoles: [myRole.value, roleOf(uid)], creatorRole: myRole.value });
    return openDirectThread(cid, myUid.value, uid, { needsPlayerMessaging: needs });
  }

  /** Start a group with a title; you're added automatically. Resolves to its thread id. */
  async function startGroup(title: string, participantUids: string[]): Promise<string> {
    const cid = requireCampaign();
    const needs = needsPlayerMessaging('group', {
      participantRoles: participantUids.map(roleOf), creatorRole: myRole.value,
    });
    return createGroupThread(cid, myUid.value, { title, participantUids, needsPlayerMessaging: needs });
  }

  /**
   * Where "Message the DM", "Roll to DM" and a DM's /note go: the DM team conversation for the DM team (D3), the
   * direct conversation with the campaign owner for everyone else. Throws DmTeamNotReadyError while the campaign
   * has no DM team conversation yet.
   */
  async function dmConversation(): Promise<string> {
    const cid = requireCampaign();
    if (isDmTeam.value) {
      const t = await getThread(cid, DM_TEAM_THREAD_ID);
      if (!t) throw new DmTeamNotReadyError();
      return DM_TEAM_THREAD_ID;
    }
    return openDirectWith(dmUid.value);
  }

  /** Why the composer is disabled in `thread` (null = you can send). */
  function sendBlockFor(thread: Pick<MessageThread, 'kind' | 'participantUids' | 'needsPlayerMessaging'>): SendBlock | null {
    return sendBlock({
      thread, uid: myUid.value, canChat: myCanChat.value, playerMessaging: playerMessaging.value, proving: proving.value,
    });
  }

  // ── Additions for the messaging UI (Lane B) ─────────────────

  /** The name your messages go out under: your member row's username, else your profile's. */
  const myName = computed(() => me.value?.name
    ?? auth.userProfile?.username ?? auth.userProfile?.displayName ?? auth.currentUser?.displayName ?? 'Someone');

  /** The campaign's "Show Other Characters" (a shared character's sheet opens for the other players). */
  const showOtherCharacters = computed(() => campaign.value?.settings?.showOtherCharacters === true);

  /** Your characters linked to this campaign (the composer's "share a character"). */
  const myCharacterIds = computed(() => memberRows.value.find(r => r.uid === myUid.value)?.characterIds ?? []);

  /** Rename / add / remove in a group: its creator or the DM team, and only from inside it (firestore.rules). */
  function canManageGroup(thread: Pick<MessageThread, 'kind' | 'participantUids' | 'createdBy'>): boolean {
    return thread.kind === 'group' && thread.participantUids.includes(myUid.value)
      && (thread.createdBy === myUid.value || isDmTeam.value);
  }

  /** A conversation's people as { uid, name } (mention autocomplete, receipts). */
  function participantsOf(thread: Pick<MessageThread, 'participantUids'> | null | undefined): Array<{ uid: string; name: string }> {
    return (thread?.participantUids ?? []).map(uid => ({ uid, name: nameOf(uid) }));
  }

  return {
    campaign, memberRows, ready, myUid, dmUid, proving, playerMessaging, members, me, myRole, myCanChat, isDmTeam,
    dmTeamUids, roleOf, memberName, nameFor, nameOf, recipients, openDirectWith, startGroup, dmConversation, sendBlockFor,
    myName, showOtherCharacters, myCharacterIds, canManageGroup, participantsOf,
  };
}
