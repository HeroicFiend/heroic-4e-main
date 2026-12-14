<script setup lang="ts">
/**
 * NewConversationDialog — "New message": pick recipients from the campaign's members. Only the people you may
 * message are selectable; everyone else is listed disabled with the reason (the shared D1–D5 matrix, which the
 * rules enforce too). One person opens (or finds) your direct conversation with them; several start a titled group
 * — the DM team always may, a player only when the DM has turned on player messaging.
 * Without a campaign (the /messages page) it first asks which campaign.
 */
import { ref, computed, watch, useId } from 'vue';
import {
  GROUP_MAX_PARTICIPANTS, GROUP_TITLE_MAX, MESSAGING_BLOCK_TEXT, canStartGroup,
  type CampaignRole, type FirestoreCampaign,
} from '@heroic4e/shared';
import ModalBase from '../ui/ModalBase.vue';
import { useAuthStore } from '../../stores/auth.js';
import { useCampaignMessaging, DmTeamNotReadyError } from '../../composables/useCampaignMessaging.js';
import { listMyCampaigns } from '../../firebaseCampaigns.js';

const props = defineProps<{
  open: boolean;
  /** The campaign to message in; null = ask (the /messages page). */
  campaignId: string | null;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
  opened: [thread: { cid: string; tid: string }];
}>();

const auth = useAuthStore();
const uid = useId();
const campaigns = ref<FirestoreCampaign[]>([]);
const campaignsLoading = ref(false);
const pickedCid = ref<string>(props.campaignId ?? '');

watch(() => props.campaignId, (c) => { if (c) pickedCid.value = c; });

watch(() => [props.open, props.campaignId] as const, async ([open, cid]) => {
  if (!open || cid || campaigns.value.length) return;
  const me = auth.currentUser?.uid;
  if (!me) return;
  campaignsLoading.value = true;
  try {
    campaigns.value = await listMyCampaigns(me);
    if (!pickedCid.value && campaigns.value[0]) pickedCid.value = campaigns.value[0].id;
  } catch {
    campaigns.value = [];
  } finally {
    campaignsLoading.value = false;
  }
}, { immediate: true });

const ctx = useCampaignMessaging(pickedCid);

const selected = ref<string[]>([]);
const title = ref('');
const filter = ref('');
const busy = ref(false);
const errorText = ref('');

watch(pickedCid, () => { selected.value = []; title.value = ''; errorText.value = ''; });
watch(() => props.open, (o) => { if (o) { selected.value = []; title.value = ''; filter.value = ''; errorText.value = ''; } });

const groupAllowed = computed(() => canStartGroup({
  role: ctx.myRole.value, canChat: ctx.myCanChat.value, playerMessaging: ctx.playerMessaging.value,
}));

const people = computed(() => {
  const q = filter.value.trim().toLowerCase();
  return ctx.recipients.value
    .filter(r => !q || r.name.toLowerCase().includes(q))
    .sort((a, b) => Number(!!a.block) - Number(!!b.block) || a.name.localeCompare(b.name));
});
const anyAllowed = computed(() => ctx.recipients.value.some(r => !r.block));

function roleLabel(role: CampaignRole): string {
  return role === 'dm' ? 'DM' : role === 'co-dm' ? 'Co-DM' : role === 'spectator' ? 'Spectator' : '';
}

function toggle(uidToToggle: string): void {
  if (selected.value.includes(uidToToggle)) {
    selected.value = selected.value.filter(u => u !== uidToToggle);
    return;
  }
  // without group rights, a pick replaces the last one (one person = a direct conversation)
  if (!groupAllowed.value) { selected.value = [uidToToggle]; return; }
  if (selected.value.length >= GROUP_MAX_PARTICIPANTS - 1) return;
  selected.value = [...selected.value, uidToToggle];
}

const isGroup = computed(() => selected.value.length > 1);
const canSubmit = computed(() => !busy.value && !!pickedCid.value && selected.value.length > 0
  && (!isGroup.value || (groupAllowed.value && title.value.trim().length > 0 && title.value.trim().length <= GROUP_TITLE_MAX)));

async function submit(): Promise<void> {
  if (!canSubmit.value) return;
  busy.value = true;
  errorText.value = '';
  try {
    const tid = isGroup.value
      ? await ctx.startGroup(title.value.trim(), selected.value)
      : await ctx.openDirectWith(selected.value[0]);
    emit('opened', { cid: pickedCid.value, tid });
    emit('update:open', false);
  } catch (e) {
    const code = (e as { code?: string })?.code;
    errorText.value = e instanceof DmTeamNotReadyError
      ? e.message
      : code === 'permission-denied'
        ? "That conversation can't be started — the campaign's settings or your role may have just changed."
        : (e as Error)?.message || "Couldn't start the conversation. Check your connection.";
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <ModalBase
    :open="open"
    title="New message"
    description="Pick who to message. One person opens your conversation with them; several start a group."
    size="md"
    @update:open="v => emit('update:open', v)"
  >
    <div class="nc">
      <div v-if="!campaignId" class="nc-field">
        <label class="nc-label" :for="`${uid}-camp`">Campaign</label>
        <p v-if="campaignsLoading" class="nc-note">Loading your campaigns…</p>
        <p v-else-if="campaigns.length === 0" class="nc-note">You're not in any campaigns yet.</p>
        <select v-else :id="`${uid}-camp`" v-model="pickedCid" class="nc-input">
          <option v-for="c in campaigns" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select>
      </div>

      <template v-if="pickedCid">
        <p v-if="!ctx.ready.value" class="nc-note">Loading members…</p>
        <p v-else-if="ctx.proving.value" class="nc-note nc-note--warn">Messaging is off in Proving Grounds runs.</p>
        <template v-else>
          <p v-if="!ctx.myCanChat.value" class="nc-note nc-note--warn" role="note">{{ MESSAGING_BLOCK_TEXT['cannot-chat'] }}</p>

          <div v-if="ctx.recipients.value.length > 6" class="nc-field">
            <label class="sr-only" :for="`${uid}-filter`">Find a member</label>
            <input :id="`${uid}-filter`" v-model="filter" type="search" class="nc-input" placeholder="Find a member" autocomplete="off" />
          </div>

          <p v-if="ctx.recipients.value.length === 0" class="nc-note">Nobody else is in this campaign yet.</p>
          <ul v-else class="nc-people" :aria-label="'Members'">
            <li v-for="p in people" :key="p.uid">
              <label class="nc-person" :class="{ 'nc-person--off': !!p.block, 'nc-person--on': selected.includes(p.uid) }">
                <input
                  type="checkbox"
                  class="nc-check"
                  :checked="selected.includes(p.uid)"
                  :disabled="!!p.block"
                  :aria-describedby="p.block ? `${uid}-why-${p.uid}` : undefined"
                  @change="toggle(p.uid)"
                />
                <span class="nc-person-body">
                  <span class="nc-person-name">
                    {{ p.name }}
                    <span v-if="roleLabel(p.role)" class="nc-role">{{ roleLabel(p.role) }}</span>
                  </span>
                  <span v-if="p.block" :id="`${uid}-why-${p.uid}`" class="nc-why">{{ MESSAGING_BLOCK_TEXT[p.block] }}</span>
                </span>
              </label>
            </li>
          </ul>

          <p v-if="anyAllowed && !groupAllowed" class="nc-note">
            {{ ctx.myRole.value === 'spectator'
              ? 'Spectators can message the DM team one person at a time.'
              : 'Group conversations: the DM team can start them; players can when the DM turns on "Players can message each other".' }}
          </p>

          <div v-if="isGroup" class="nc-field">
            <label class="nc-label" :for="`${uid}-title`">Group name</label>
            <input
              :id="`${uid}-title`"
              v-model="title"
              class="nc-input"
              :maxlength="GROUP_TITLE_MAX"
              placeholder="e.g. The night watch"
              @keydown.enter.prevent="submit"
            />
          </div>
        </template>
      </template>

      <p v-if="errorText" class="nc-note nc-note--warn" role="alert">{{ errorText }}</p>
    </div>

    <template #footer>
      <div class="nc-foot">
        <button type="button" class="btn btn--secondary" @click="emit('update:open', false)">Cancel</button>
        <button type="button" class="btn btn--primary" :disabled="!canSubmit" @click="submit">
          {{ busy ? 'Opening…' : isGroup ? `Start group (${selected.length + 1})` : 'Open conversation' }}
        </button>
      </div>
    </template>
  </ModalBase>
</template>

<style scoped>
.nc { display: flex; flex-direction: column; gap: 10px; }
.nc-field { display: flex; flex-direction: column; gap: 4px; }
.nc-label { font-size: var(--text-xs); font-weight: 700; color: var(--text-secondary); }
.nc-input {
  width: 100%; min-height: 36px; padding: 0 10px;
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  background: var(--bg-primary); color: var(--text-primary);
  font: inherit; font-size: var(--text-sm);
}
.nc-note { margin: 0; font-size: var(--text-xs); color: var(--text-muted); }
.nc-note--warn { color: var(--accent-red); }
.nc-people { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; max-height: 46vh; overflow-y: auto; }
.nc-person {
  display: flex; align-items: flex-start; gap: 10px;
  padding: 8px; border-radius: var(--border-radius-md); cursor: pointer;
  border: 1px solid transparent;
}
.nc-person:hover { background: var(--bg-hover); }
.nc-person--on { border-color: color-mix(in srgb, var(--accent-gold) 50%, transparent); background: color-mix(in srgb, var(--accent-gold) 8%, transparent); }
.nc-person--off { cursor: default; opacity: 0.7; }
.nc-person--off:hover { background: none; }
.nc-check { margin-top: 2px; width: 18px; height: 18px; accent-color: var(--accent-gold); flex-shrink: 0; }
.nc-person-body { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.nc-person-name { font-size: var(--text-sm); font-weight: 600; color: var(--text-primary); overflow-wrap: anywhere; }
.nc-role {
  margin-left: 6px; padding: 1px 6px; border-radius: var(--border-radius-sm);
  font-size: var(--text-3xs); font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase;
  color: var(--accent-gold); border: 1px solid color-mix(in srgb, var(--accent-gold) 40%, transparent);
}
.nc-why { font-size: var(--text-2xs); color: var(--text-muted); }
.nc-foot { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
@media (pointer: coarse) {
  .nc-person { min-height: 48px; align-items: center; }
  .nc-input { min-height: 44px; font-size: var(--text-lg); }
}
</style>
