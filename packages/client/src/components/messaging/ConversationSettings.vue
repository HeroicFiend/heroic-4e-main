<script setup lang="ts">
/**
 * ConversationSettings — one conversation's settings.
 *   - groups: rename, add and remove people (the group's creator or the DM team, from inside it), leave (anyone),
 *     delete (the creator or the DM team). The Cloud Functions write the "renamed / joined / left" system lines.
 *   - every conversation: mute (no bell notifications, not counted in the header; @mentions still come through;
 *     the unread dot stays in the list), no device alerts (0.8.351: web push off for this conversation only, even for
 *     an @mention; the bell is unchanged) and hide (off your list until a new message arrives).
 * Direct conversations can't be left (there's one per pair); hide one instead. The DM team conversation follows
 * the campaign's DM and co-DMs.
 */
import { ref, computed, watch, useId } from 'vue';
import {
  GROUP_MAX_PARTICIPANTS, GROUP_TITLE_MAX, MESSAGING_BLOCK_TEXT,
  type CampaignRole, type FirestoreMessageThread,
} from '@heroic4e/shared';
import ModalBase from '../ui/ModalBase.vue';
import { useCampaignMessaging } from '../../composables/useCampaignMessaging.js';
import { useMessagingStore } from '../../stores/messaging.js';
import { renameGroup, setGroupParticipants, leaveGroup, deleteGroup } from '../../firebaseMessaging.js';
import { confirmDialog } from '../../composables/useConfirmDialog.js';
import { useToast } from '../../composables/useToast.js';

const props = defineProps<{
  open: boolean;
  cid: string;
  tid: string;
  thread: FirestoreMessageThread;
  title: string;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
  /** You left, deleted or hid it: close the conversation. */
  closed: [];
}>();

const ctx = useCampaignMessaging(() => props.cid);
const store = useMessagingStore();
const toast = useToast();
const uid = useId();

const row = computed(() => store.rowFor(props.cid, props.tid));
const isGroup = computed(() => props.thread.kind === 'group');
const canManage = computed(() => ctx.canManageGroup(props.thread));
const busy = ref(false);

const nameDraft = ref('');
watch(() => [props.open, props.thread.title] as const, () => { nameDraft.value = props.thread.title ?? ''; }, { immediate: true });
const canRename = computed(() => {
  const t = nameDraft.value.trim();
  return canManage.value && !busy.value && t.length > 0 && t.length <= GROUP_TITLE_MAX && t !== (props.thread.title ?? '');
});

function roleLabel(role: CampaignRole): string {
  return role === 'dm' ? 'DM' : role === 'co-dm' ? 'Co-DM' : role === 'spectator' ? 'Spectator' : '';
}

const people = computed(() => props.thread.participantUids.map(u => ({
  uid: u, name: u === ctx.myUid.value ? `${ctx.nameOf(u)} (you)` : ctx.nameOf(u), role: ctx.roleOf(u),
})));

/** Members you could add: in the campaign, not in the group, and people you may message. */
const addable = computed(() => ctx.recipients.value.filter(r => !props.thread.participantUids.includes(r.uid)));
const addPick = ref('');

async function run(what: () => Promise<void>, failText: string): Promise<boolean> {
  busy.value = true;
  try {
    await what();
    return true;
  } catch (e) {
    const code = (e as { code?: string })?.code;
    toast.error(code === 'permission-denied' ? `${failText} — you may not be allowed to any more.` : `${failText}. Check your connection.`);
    return false;
  } finally {
    busy.value = false;
  }
}

async function rename(): Promise<void> {
  if (!canRename.value) return;
  if (await run(() => renameGroup(props.cid, props.tid, nameDraft.value.trim(), ctx.myUid.value), "Couldn't rename it")) toast.success('Renamed.');
}

async function add(): Promise<void> {
  const who = addPick.value;
  if (!who || !canManage.value) return;
  if (props.thread.participantUids.length >= GROUP_MAX_PARTICIPANTS) { toast.warn(`A group holds ${GROUP_MAX_PARTICIPANTS} people at most.`); return; }
  if (await run(() => setGroupParticipants(props.cid, props.tid, [...props.thread.participantUids, who], ctx.myUid.value), "Couldn't add them")) addPick.value = '';
}

async function removePerson(who: string): Promise<void> {
  if (!canManage.value || who === ctx.myUid.value) return;
  const ok = await confirmDialog({
    title: `Remove ${ctx.nameOf(who)}?`,
    message: 'They leave this group and can no longer read it. You can add them back later.',
    confirmLabel: 'Remove',
  });
  if (!ok) return;
  await run(() => setGroupParticipants(props.cid, props.tid, props.thread.participantUids.filter(u => u !== who), ctx.myUid.value), "Couldn't remove them");
}

async function setMuted(muted: boolean): Promise<void> {
  await run(() => store.setMuted(props.cid, props.tid, muted), muted ? "Couldn't mute it" : "Couldn't unmute it");
}

async function setPushMuted(off: boolean): Promise<void> {
  await run(() => store.setPushMuted(props.cid, props.tid, off), "Couldn't change device alerts");
}

async function hide(): Promise<void> {
  if (await run(() => store.setHidden(props.cid, props.tid, true), "Couldn't hide it")) {
    toast.info('Hidden. It comes back to your list when a new message arrives.');
    emit('update:open', false);
    emit('closed');
  }
}

async function leave(): Promise<void> {
  const ok = await confirmDialog({
    title: `Leave “${props.title}”?`,
    message: "You stop getting its messages and can't read it any more. Someone who manages the group can add you back.",
    confirmLabel: 'Leave',
  });
  if (!ok) return;
  if (await run(() => leaveGroup(props.cid, props.tid, ctx.myUid.value), "Couldn't leave it")) {
    emit('update:open', false);
    emit('closed');
  }
}

async function remove(): Promise<void> {
  const ok = await confirmDialog({
    title: `Delete “${props.title}” for everyone?`,
    message: 'Every message and attachment in it is deleted for all its members. This cannot be undone.',
    confirmLabel: 'Delete',
  });
  if (!ok) return;
  if (await run(() => deleteGroup(props.cid, props.tid), "Couldn't delete it")) {
    emit('update:open', false);
    emit('closed');
  }
}
</script>

<template>
  <ModalBase
    :open="open"
    :title="title"
    description="Conversation settings"
    size="md"
    @update:open="v => emit('update:open', v)"
  >
    <div class="cs">
      <!-- Group name -->
      <section v-if="isGroup" class="cs-section">
        <h3 class="cs-h">Group name</h3>
        <div v-if="canManage" class="cs-row">
          <label class="sr-only" :for="`${uid}-name`">Group name</label>
          <input :id="`${uid}-name`" v-model="nameDraft" class="cs-input" :maxlength="GROUP_TITLE_MAX" @keydown.enter.prevent="rename" />
          <button type="button" class="btn btn--secondary" :disabled="!canRename" @click="rename">Rename</button>
        </div>
        <p v-else class="cs-note">{{ thread.title }} · only the person who started it or the DM team can rename it.</p>
      </section>

      <!-- People -->
      <section class="cs-section">
        <h3 class="cs-h">People ({{ thread.participantUids.length }})</h3>
        <ul class="cs-people">
          <li v-for="p in people" :key="p.uid" class="cs-person">
            <span class="cs-person-name">{{ p.name }}</span>
            <span v-if="roleLabel(p.role)" class="cs-role">{{ roleLabel(p.role) }}</span>
            <button
              v-if="isGroup && canManage && p.uid !== ctx.myUid.value"
              type="button"
              class="cs-mini"
              :disabled="busy"
              :aria-label="`Remove ${p.name}`"
              @click="removePerson(p.uid)"
            >Remove</button>
          </li>
        </ul>
        <div v-if="isGroup && canManage" class="cs-row">
          <label class="sr-only" :for="`${uid}-add`">Add someone</label>
          <select :id="`${uid}-add`" v-model="addPick" class="cs-input">
            <option value="">Add someone…</option>
            <option v-for="r in addable" :key="r.uid" :value="r.uid" :disabled="!!r.block">
              {{ r.name }}{{ r.block ? ` — ${MESSAGING_BLOCK_TEXT[r.block]}` : '' }}
            </option>
          </select>
          <button type="button" class="btn btn--secondary" :disabled="!addPick || busy" @click="add">Add</button>
        </div>
        <p v-if="thread.kind === 'dmteam'" class="cs-note">The DM team conversation always holds the campaign's DM and co-DMs.</p>
      </section>

      <!-- Notifications and the list -->
      <section class="cs-section">
        <h3 class="cs-h">For you</h3>
        <label class="cs-toggle" :class="{ 'cs-toggle--off': !row }">
          <input type="checkbox" :checked="row?.muted === true" :disabled="!row || busy" @change="setMuted(($event.target as HTMLInputElement).checked)" />
          <span>
            <strong>Mute</strong>
            <span class="cs-note">No bell notifications and it isn't counted in the header. @mentions still come through; the unread dot stays in the list.</span>
          </span>
        </label>
        <label class="cs-toggle" :class="{ 'cs-toggle--off': !row }">
          <input type="checkbox" data-test="push-mute" :checked="row?.pushMuted === true" :disabled="!row || busy" @change="setPushMuted(($event.target as HTMLInputElement).checked)" />
          <span>
            <strong>No device alerts</strong>
            <span class="cs-note">This conversation never sends an alert to your phone or computer, not even for an @mention. The bell and the unread count are unchanged. Turn alerts on for a device under the conversation list on the Messages page.</span>
          </span>
        </label>
        <div class="cs-row cs-row--top">
          <button type="button" class="btn btn--secondary" :disabled="!row || busy" @click="hide">Hide from my list</button>
          <span class="cs-note">It comes back when a new message arrives.</span>
        </div>
        <p v-if="!row" class="cs-note">Mute and hide work once the conversation has its first message.</p>
      </section>

      <!-- Leave / delete -->
      <section v-if="isGroup" class="cs-section cs-danger">
        <div class="cs-row cs-row--wrap">
          <button type="button" class="btn btn--secondary" :disabled="busy" @click="leave">Leave group</button>
          <button v-if="canManage" type="button" class="btn btn--danger" :disabled="busy" @click="remove">Delete group</button>
        </div>
      </section>
      <p v-else-if="thread.kind === 'direct'" class="cs-note">A direct conversation can't be left or deleted — hide it instead.</p>
    </div>
  </ModalBase>
</template>

<style scoped>
.cs { display: flex; flex-direction: column; gap: 16px; }
.cs-section { display: flex; flex-direction: column; gap: 8px; }
.cs-h { margin: 0; font-size: var(--text-xs); font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; color: var(--text-muted); }
.cs-row { display: flex; align-items: center; gap: 8px; }
.cs-row--top { align-items: center; flex-wrap: wrap; }
.cs-row--wrap { flex-wrap: wrap; }
.cs-input {
  flex: 1; min-width: 0; min-height: 36px; padding: 0 10px;
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  background: var(--bg-primary); color: var(--text-primary);
  font: inherit; font-size: var(--text-sm);
}
.cs-note { margin: 0; font-size: var(--text-xs); color: var(--text-muted); }
.cs-people { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; max-height: 30vh; overflow-y: auto; }
.cs-person { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: var(--border-radius); background: var(--bg-secondary); }
.cs-person-name { flex: 1; min-width: 0; font-size: var(--text-sm); color: var(--text-primary); overflow-wrap: anywhere; }
.cs-role {
  padding: 1px 6px; border-radius: var(--border-radius-sm);
  font-size: var(--text-3xs); font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase;
  color: var(--accent-gold); border: 1px solid color-mix(in srgb, var(--accent-gold) 40%, transparent);
}
.cs-mini {
  min-height: 28px; padding: 0 10px;
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  background: var(--bg-surface); color: var(--text-primary);
  font-size: var(--text-2xs); font-weight: 600; font-family: inherit; cursor: pointer;
}
.cs-mini:hover:not(:disabled) { background: var(--bg-hover); color: var(--accent-red); }
.cs-toggle { display: flex; align-items: flex-start; gap: 10px; cursor: pointer; }
.cs-toggle input { margin-top: 3px; width: 18px; height: 18px; accent-color: var(--accent-gold); flex-shrink: 0; }
.cs-toggle > span { display: flex; flex-direction: column; gap: 2px; font-size: var(--text-sm); color: var(--text-primary); }
.cs-toggle--off { opacity: 0.6; cursor: default; }
.cs-danger { padding-top: 12px; border-top: 1px solid var(--border-primary); }
@media (pointer: coarse) {
  .cs-input { min-height: 44px; font-size: var(--text-lg); }
  .cs-mini { min-height: 44px; min-width: 44px; }
}
</style>
