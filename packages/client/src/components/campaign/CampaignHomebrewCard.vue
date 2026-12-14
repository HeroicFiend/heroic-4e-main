<script setup lang="ts">
/**
 * Campaign homebrew card (dashboard Overview).
 *
 * Everyone sees which homebrew packs the DM has attached to the campaign,
 * with one-click "Enable all" (subscribes to every attached pack so they
 * appear in the character builder). The DM additionally gets a manager to
 * attach/detach their own or subscribed packs.
 */
import { ref, computed, watch, onMounted } from 'vue';
import type { FirestoreHomebrewPack } from '@heroic4e/shared';
import {
  getHomebrewPack, listMyPacks, listSubscribedPacks,
  getSubscribedPackIds, subscribeToHomebrewPack,
} from '../../firebaseHomebrew.js';
import { attachHomebrewPack, detachHomebrewPack } from '../../firebaseCampaigns.js';
import { useAuthStore } from '../../stores/auth.js';

const props = defineProps<{
  campaignId: string;
  isDm: boolean;
  allowedPackIds: readonly string[];
  homebrewAllowed: boolean;
  memberUids: readonly string[];
}>();

const auth = useAuthStore();

// Attached packs (resolved docs; unreadable ones show as placeholders)
const attached = ref<Array<{ id: string; pack: FirestoreHomebrewPack | null }>>([]);
const mySubscribedIds = ref<string[]>([]);
const loading = ref(false);

async function loadAttached() {
  loading.value = true;
  try {
    const results = await Promise.all(props.allowedPackIds.map(async (id) => ({
      id,
      pack: await getHomebrewPack(id).catch(() => null),
    })));
    attached.value = results;
    if (auth.currentUser?.uid) {
      mySubscribedIds.value = await getSubscribedPackIds(auth.currentUser.uid).catch(() => []);
    }
  } finally {
    loading.value = false;
  }
}

onMounted(loadAttached);
watch(() => props.allowedPackIds.join(','), loadAttached);

// Own packs are always active in the builder — only foreign, unsubscribed
// packs need enabling.
const notYetEnabled = computed(() =>
  attached.value.filter(a =>
    a.pack
    && a.pack.ownerUid !== auth.currentUser?.uid
    && !mySubscribedIds.value.includes(a.id),
  ),
);

const enabling = ref(false);
const enabledFlash = ref(false);
async function enableAll() {
  if (!auth.currentUser?.uid) return;
  enabling.value = true;
  try {
    for (const a of notYetEnabled.value) {
      await subscribeToHomebrewPack(auth.currentUser.uid, a.id);
    }
    mySubscribedIds.value = await getSubscribedPackIds(auth.currentUser.uid);
    enabledFlash.value = true;
    setTimeout(() => { enabledFlash.value = false; }, 2500);
  } finally {
    enabling.value = false;
  }
}

// ── DM manager ────────────────────────────────────────────────
const managing = ref(false);
const managePacks = ref<FirestoreHomebrewPack[]>([]);
const manageLoading = ref(false);
const busyPackId = ref<string | null>(null);
const attachError = ref<string | null>(null);

async function openManager() {
  managing.value = !managing.value;
  if (!managing.value || managePacks.value.length > 0) return;
  if (!auth.currentUser?.uid) return;
  manageLoading.value = true;
  try {
    const own = await listMyPacks(auth.currentUser.uid);
    const subIds = (await getSubscribedPackIds(auth.currentUser.uid)).filter(
      id => !own.some(p => p.id === id),
    );
    const subs = subIds.length > 0 ? await listSubscribedPacks(subIds) : [];
    managePacks.value = [...own, ...subs];
  } finally {
    manageLoading.value = false;
  }
}

function isAttached(packId: string): boolean {
  return props.allowedPackIds.includes(packId);
}

async function toggleAttach(pack: FirestoreHomebrewPack) {
  attachError.value = null;
  busyPackId.value = pack.id;
  try {
    if (isAttached(pack.id)) {
      await detachHomebrewPack(props.campaignId, pack.id);
    } else {
      const ownedByMe = pack.ownerUid === auth.currentUser?.uid;
      const linkReadable = pack.visibility === 'public' || pack.visibility === 'unlisted';
      if (!ownedByMe && !linkReadable) {
        attachError.value = `"${pack.name}" is a private pack you don't own — ask its creator to make it public or unlisted first.`;
        return;
      }
      await attachHomebrewPack(props.campaignId, pack.id, [...props.memberUids]);
    }
    // The allowedPackIds watcher reloads the attached list from the campaign doc.
  } finally {
    busyPackId.value = null;
  }
}
</script>

<template>
  <div v-if="isDm || allowedPackIds.length > 0" class="info-card hb-card">
    <div class="card-label hb-head">
      <span>Campaign Homebrew</span>
      <button v-if="isDm" class="hb-manage-btn" @click="openManager">
        {{ managing ? 'Done' : 'Manage' }}
      </button>
    </div>

    <p v-if="!homebrewAllowed" class="hb-off">Homebrew is turned off for this campaign (Settings).</p>

    <template v-else>
      <p v-if="allowedPackIds.length === 0" class="hb-empty">
        {{ isDm ? 'Attach homebrew packs so your players can build with them.' : 'No homebrew packs attached.' }}
      </p>

      <div v-for="a in attached" :key="a.id" class="hb-pack">
        <template v-if="a.pack">
          <router-link :to="`/pack/${a.id}`" class="hb-pack-name">{{ a.pack.name }}</router-link>
          <span class="hb-pack-meta">{{ a.pack.entryCount }} entries · by {{ a.pack.ownerUsername }}</span>
          <span v-if="a.pack.ownerUid === auth.currentUser?.uid" class="hb-enabled">✓ yours</span>
          <span v-else-if="mySubscribedIds.includes(a.id)" class="hb-enabled">✓ enabled</span>
        </template>
        <template v-else>
          <span class="hb-pack-name hb-pack-name--missing">Unavailable pack</span>
          <span class="hb-pack-meta">deleted or not shared with you</span>
        </template>
      </div>

      <button
        v-if="notYetEnabled.length > 0"
        class="hb-enable-all"
        :disabled="enabling"
        @click="enableAll"
      >
        {{ enabling ? 'Enabling…' : `Enable ${notYetEnabled.length === attached.length ? 'all' : notYetEnabled.length} for my characters` }}
      </button>
      <p v-else-if="enabledFlash" class="hb-flash">✓ Enabled — these packs now show up in your character builder.</p>
    </template>

    <!-- DM manager -->
    <div v-if="managing" class="hb-manager">
      <p v-if="manageLoading" class="hb-empty">Loading your packs…</p>
      <p v-else-if="managePacks.length === 0" class="hb-empty">
        You have no homebrew packs yet — create one on the <router-link to="/homebrew">Homebrew page</router-link>.
      </p>
      <label v-for="p in managePacks" :key="p.id" class="hb-manage-row">
        <input
          type="checkbox"
          :checked="isAttached(p.id)"
          :disabled="busyPackId === p.id"
          @change="toggleAttach(p)"
        />
        <span class="hb-manage-name">{{ p.name }}</span>
        <span class="hb-manage-vis">{{ p.visibility }}</span>
      </label>
      <p v-if="attachError" class="hb-error">{{ attachError }}</p>
      <p class="hb-hint">Players get a notification and can enable attached packs in one click. Private packs you own are shared with current members automatically; new members get access when they join.</p>
    </div>
  </div>
</template>

<style scoped>
.hb-card { display: flex; flex-direction: column; gap: 8px; }
.hb-head { display: flex; align-items: center; justify-content: space-between; }
.hb-manage-btn {
  padding: 2px 10px; background: none; font-size: var(--text-xs); cursor: pointer;
  border: 1px solid var(--accent-gold, #c9a227); border-radius: var(--border-radius);
  color: var(--accent-gold, #c9a227);
}
.hb-off, .hb-empty { font-size: var(--text-sm); color: var(--text-muted, #999); margin: 0; }
.hb-empty a { color: var(--accent-gold, #c9a227); }
.hb-pack { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; font-size: var(--text-base); }
.hb-pack-name { color: var(--text-primary, #e8e6e1); font-weight: 600; text-decoration: none; }
.hb-pack-name:hover { color: var(--accent-gold, #c9a227); }
.hb-pack-name--missing { color: var(--text-muted, #888); font-style: italic; }
.hb-pack-meta { font-size: var(--text-xs); color: var(--text-muted, #999); }
.hb-enabled { font-size: var(--text-2xs); color: var(--accent-green); font-weight: 600; }
.hb-enable-all {
  align-self: flex-start; padding: 5px 14px; cursor: pointer;
  background: var(--accent-gold, #c9a227); border: none; border-radius: var(--border-radius);
  color: var(--accent-ink); font-size: var(--text-sm); font-weight: 700;
}
.hb-enable-all:disabled { opacity: 0.6; }
.hb-flash { font-size: var(--text-sm); color: var(--accent-green); margin: 0; }
.hb-manager {
  display: flex; flex-direction: column; gap: 6px;
  border-top: 1px solid var(--border-primary, #2a2a2e); padding-top: 8px;
}
.hb-manage-row { display: flex; align-items: center; gap: 8px; font-size: var(--text-sm); cursor: pointer; }
.hb-manage-row input { accent-color: var(--accent-gold, #c9a227); }
.hb-manage-name { color: var(--text-primary, #e8e6e1); }
.hb-manage-vis { font-size: var(--text-2xs); color: var(--text-muted, #888); }
.hb-error { font-size: var(--text-xs); color: var(--accent-red); margin: 0; }
.hb-hint { font-size: var(--text-2xs); color: var(--text-muted, #888); margin: 0; }
</style>
