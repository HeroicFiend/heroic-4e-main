<script setup lang="ts">
/**
 * 0.8.363 (Discord Nov 30): how this member hears their turn when the campaign is linked to the DM's
 * Discord server — by name only (the default), a mention, or a direct message. Shown only while the campaign is
 * linked. A mention or a direct message needs the member's own Discord account linked on the profile page; without
 * one the turn channel names the character and nobody is mentioned. For the DM team the same choice covers the
 * creatures they run (functions/discordTableCore.js planTurnPing).
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import UiGlyph from '../ui/UiGlyph.vue';
import { useToast } from '../../composables/useToast.js';
import {
  DELIVERY_TEXT, PING_MODES, readMyDiscordLink, setMyTurnPing, watchDiscordPublic, watchMyDiscordPref,
  type DiscordPref, type DiscordPublic, type TurnPingMode,
} from '../../utils/discordTable.js';

const props = defineProps<{ campaignId: string; uid: string; isDmTeam: boolean }>();
const toast = useToast();

const pub = ref<DiscordPublic | null>(null);
const pref = ref<DiscordPref | null>(null);
const prefLoaded = ref(false);
const myLink = ref<{ username?: string; globalName?: string | null } | null>(null);
const saving = ref(false);
const stops: Array<() => void> = [];

onMounted(async () => {
  stops.push(watchDiscordPublic(props.campaignId, (p) => { pub.value = p; }));
  stops.push(watchMyDiscordPref(props.campaignId, props.uid, (p) => { pref.value = p; prefLoaded.value = true; }));
  myLink.value = await readMyDiscordLink(props.uid);
});
onBeforeUnmount(() => { for (const s of stops) s(); });

const shown = computed(() => pub.value?.connected === true);
const mode = computed<TurnPingMode>(() => pref.value?.turnPing ?? 'name');
const deliveryNote = computed(() => {
  const s = pref.value?.delivery?.state;
  return s && s !== 'ok' ? (DELIVERY_TEXT[s] ?? DELIVERY_TEXT.error) : '';
});
const status = computed(() => {
  if (!pub.value?.enabled) return 'The DM has linked this campaign to Discord but posting is off for now.';
  if (!pub.value?.turnPings) return 'The DM has turn pings off for now.';
  return `Turn pings go to ${pub.value.turnsChannelName ? `#${pub.value.turnsChannelName}` : 'the DM\'s turn channel'}.`;
});

async function choose(m: TurnPingMode): Promise<void> {
  if (m === mode.value || saving.value) return;
  saving.value = true;
  try {
    await setMyTurnPing(props.campaignId, props.uid, m, !!pref.value);
  } catch {
    toast.error("Couldn't save your choice. Check your connection and try again.");
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div v-if="shown" class="info-card discord-ping" data-testid="discord-turn-ping">
    <div class="card-label"><UiGlyph name="message-circle" /> Discord turn pings</div>
    <p class="card-hint">{{ status }} {{ isDmTeam ? 'For the DM, this also covers the creatures you run.' : '' }}</p>
    <div class="ping-modes" role="radiogroup" aria-label="How you hear your turn">
      <label v-for="p in PING_MODES" :key="p.key" class="ping-mode" :class="{ 'is-on': mode === p.key }">
        <input type="radio" name="discord-turn-ping" :value="p.key" :checked="mode === p.key" :disabled="saving || !prefLoaded" @change="choose(p.key)" />
        <span>
          <span class="ping-label">{{ p.label }}</span>
          <span class="card-hint ping-hint">{{ p.hint }}</span>
        </span>
      </label>
    </div>
    <p v-if="myLink" class="card-hint"><UiGlyph name="check" /> Your Discord: {{ myLink.globalName || myLink.username }}</p>
    <p v-else class="card-hint">
      <UiGlyph name="circle-alert" /> Your Discord account isn't linked, so nobody can mention or message you, and
      <code>/heroic</code> won't answer you. <RouterLink to="/profile">Link it on your profile</RouterLink>.
    </p>
    <p v-if="deliveryNote" class="card-hint ping-problem" role="alert">Last time: {{ deliveryNote }}</p>
  </div>
</template>

<style scoped>
.info-card { padding: 14px; background: var(--bg-secondary); border: 1px solid var(--border-primary); border-radius: var(--border-radius-md); }
.card-label { display: flex; align-items: center; gap: 6px; font-size: var(--text-2xs); font-weight: 700; text-transform: uppercase; color: var(--text-muted); margin-bottom: 6px; }
.card-hint { font-size: var(--text-2xs); color: var(--text-muted); margin: 6px 0 0; line-height: 1.4; }
.ping-modes { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; }
.ping-mode { display: flex; gap: 8px; align-items: flex-start; padding: 6px 8px; border-radius: var(--border-radius-sm); border: 1px solid transparent; cursor: pointer; }
.ping-mode.is-on { border-color: var(--border-primary); background: var(--bg-active, rgba(255, 255, 255, 0.04)); }
.ping-mode input { margin-top: 3px; }
.ping-label { display: block; font-size: var(--text-sm); font-weight: 600; color: var(--text-primary); }
.ping-hint { display: block; margin-top: 1px; }
.ping-problem { color: var(--accent-red); }
</style>
