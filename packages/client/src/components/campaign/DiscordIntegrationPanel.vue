<script setup lang="ts">
/**
 * 0.8.363 (Discord Nov 30): the campaign's link to the DM's own Discord server, in the campaign's
 * settings. Not linked: add the bot, get a one-time code, run `/heroic link` in the channel for turn pings. Linked:
 * the channels and what Discord last said about each, the switches (everything is off until the DM turns it on), the
 * reminder delay, a test message and Unlink. The posting is server-side (functions/discordTable*.js); this panel only
 * reads the binding and writes the switches the rules allow (firestore.rules, match /discord/{docId}).
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { DeepReadonly } from 'vue';
import type { FirestoreCampaign } from '@heroic4e/shared';
import UiGlyph from '../ui/UiGlyph.vue';
import { useAuthStore } from '../../stores/auth.js';
import { useConfirmDialog } from '../../composables/useConfirmDialog.js';
import { useToast } from '../../composables/useToast.js';
import { copyTextToClipboard } from '../../utils/clipboard.js';
import {
  botInviteUrl, countdown, DELIVERY_TEXT, isChannelProblem, linkCommand, MIRROR_CATEGORIES, REMINDER_HOURS,
  reminderLabel, requestDiscordTest, requestLinkCode, unlinkDiscord, updateDiscordSwitches, watchDiscordBinding,
  type ChannelKind, type DiscordBinding, type MirrorCategory,
} from '../../utils/discordTable.js';

const props = defineProps<{ campaignId: string; campaign: DeepReadonly<FirestoreCampaign> }>();
const emit = defineEmits<{ (e: 'saved'): void }>();
const auth = useAuthStore();
const toast = useToast();
const { confirmDialog } = useConfirmDialog();

const loaded = ref(false);
const binding = ref<DiscordBinding | null>(null);
const saving = ref(false);
const failed = ref('');
const code = ref<{ code: string; expiresAt: number } | null>(null);
const codeBusy = ref(false);
const codeError = ref('');
const now = ref(Date.now());
const testing = ref(false);
let clock: ReturnType<typeof setInterval> | null = null;
let stop: (() => void) | null = null;

onMounted(() => {
  stop = watchDiscordBinding(props.campaignId, (b) => { binding.value = b; loaded.value = true; });
});
onBeforeUnmount(() => { stop?.(); if (clock) clearInterval(clock); });

// A new binding (the command ran) or a fresh test result: the code is spent, the test has answered.
watch(() => binding.value?.linkedAt, (v, old) => { if (v && v !== old) code.value = null; });
watch(() => binding.value?.lastTest?.at, (v, old) => { if (v && v !== old) testing.value = false; });

const linked = computed(() => !!binding.value?.guildId);
const enabled = computed(() => binding.value?.enabled === true);
const turnPings = computed(() => binding.value?.turnPings !== false);
const reminderHours = computed(() => binding.value?.reminderHours ?? 0);
const askPlayers = computed(() => binding.value?.askPlayers === true);
const channelOf = (k: ChannelKind) => binding.value?.channels?.[k] ?? null;
const channelName = (k: ChannelKind) => { const c = channelOf(k); return c ? `#${c.name || c.id}` : null; };

const KIND_LABEL: Record<ChannelKind, string> = { turns: 'Turn pings', dice: 'Dice rolls', combat: 'Combat', events: 'Table events', chat: 'Table chat' };
const KINDS: ChannelKind[] = ['turns', 'dice', 'combat', 'events', 'chat'];
const channelRows = computed(() => KINDS.filter(k => channelOf(k)).map(k => {
  const state = binding.value?.delivery?.[k]?.state ?? null;
  return { kind: k, label: KIND_LABEL[k], name: channelName(k)!, state, text: state ? DELIVERY_TEXT[state] ?? DELIVERY_TEXT.error : 'Nothing posted yet.' };
}));
const problems = computed(() => channelRows.value.filter(r => isChannelProblem(r.state)));
const testResults = computed(() => {
  const r = binding.value?.lastTest?.results;
  if (!r) return null;
  return KINDS.filter(k => r[k]).map(k => ({ label: KIND_LABEL[k], ok: r[k] === 'ok', text: r[k] === 'ok' ? 'posted' : (DELIVERY_TEXT[r[k]!] ?? DELIVERY_TEXT.error) }));
});
const codeLeft = computed(() => (code.value ? countdown(code.value.expiresAt, now.value) : ''));
const codeExpired = computed(() => !!code.value && code.value.expiresAt <= now.value);

async function save(patch: Parameters<typeof updateDiscordSwitches>[2]): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  saving.value = true;
  failed.value = '';
  try {
    await updateDiscordSwitches(props.campaignId, uid, patch);
    emit('saved');
  } catch {
    failed.value = "Couldn't save — check your connection and that you're still this campaign's DM.";
  } finally {
    saving.value = false;
  }
}
function setMirror(k: MirrorCategory, on: boolean): void {
  const cur = binding.value?.mirror ?? {};
  void save({ mirror: { dice: !!cur.dice, combat: !!cur.combat, events: !!cur.events, chat: !!cur.chat, [k]: on } });
}

async function getCode(): Promise<void> {
  codeBusy.value = true;
  codeError.value = '';
  try {
    const r = await requestLinkCode(props.campaignId);
    if (r.ok) {
      code.value = { code: r.code, expiresAt: r.expiresAt };
      now.value = Date.now();
      if (!clock) clock = setInterval(() => { now.value = Date.now(); }, 1000);
    } else codeError.value = r.message;
  } finally {
    codeBusy.value = false;
  }
}
async function copyCommand(): Promise<void> {
  if (!code.value) return;
  if (await copyTextToClipboard(linkCommand(code.value.code))) {
    toast.success('Command copied. Paste it in your Discord channel.');
  } else {
    toast.warn('Could not copy. Select the command and copy it by hand.');
  }
}
async function sendTest(): Promise<void> {
  testing.value = true;
  try {
    await requestDiscordTest(props.campaignId);
    setTimeout(() => { testing.value = false; }, 20_000);
  } catch {
    testing.value = false;
    toast.error("Couldn't ask for a test message. Check your connection.");
  }
}
async function unlink(): Promise<void> {
  const ok = await confirmDialog({
    title: 'Unlink Discord?',
    message: 'The site stops posting to your server and /heroic stops answering for this campaign there. Your players keep their own Discord links. You can link again any time with a new code.',
    confirmLabel: 'Unlink',
  });
  if (!ok) return;
  try {
    await unlinkDiscord(props.campaignId);
    toast.success('Unlinked from Discord.');
  } catch {
    toast.error("Couldn't unlink. Check your connection and try again.");
  }
}
</script>

<template>
  <div class="setting-group discord-panel" data-testid="discord-integration">
    <div class="group-header">
      <h4><UiGlyph name="message-circle" /> Discord</h4>
      <p class="group-desc">Post turns, dice and the table's log to your own Discord server, and let players check and end their turn there with <code>/heroic</code>. Nothing is posted until you turn it on. Lines only the DM can see, hidden creatures and masked names never reach Discord.</p>
    </div>

    <p v-if="!loaded" class="setting-desc">Reading the campaign's Discord link…</p>

    <!-- Not linked -->
    <template v-else-if="!linked">
      <ol class="discord-steps">
        <li>
          <span class="setting-label">Add the bot to your server</span>
          <span class="setting-desc">You need Manage Server there. The bot asks only to see channels, send messages and embed links.</span>
          <a class="btn btn--secondary btn--sm" :href="botInviteUrl()" target="_blank" rel="noopener noreferrer" data-testid="discord-invite">
            <UiGlyph name="external-link" /> Add the bot to Discord
          </a>
        </li>
        <li>
          <span class="setting-label">Get a link code</span>
          <span class="setting-desc">It works once and lasts 15 minutes. A new code replaces the old one.</span>
          <button type="button" class="btn btn--secondary btn--sm" :class="{ 'is-busy': codeBusy }" :disabled="codeBusy" data-testid="discord-get-code" @click="getCode">
            <UiGlyph name="link" /> {{ code ? 'Get a new code' : 'Get a link code' }}
          </button>
          <div v-if="code" class="discord-code" :class="{ 'discord-code--expired': codeExpired }" data-testid="discord-code">
            <code class="discord-command">{{ linkCommand(code.code) }}</code>
            <button type="button" class="btn btn--ghost btn--sm" :disabled="codeExpired" @click="copyCommand"><UiGlyph name="copy" /> Copy</button>
            <span class="setting-desc">{{ codeExpired ? 'This code has run out. Get a new one.' : `Runs out in ${codeLeft}` }}</span>
          </div>
          <p v-if="codeError" class="setting-desc discord-error" role="alert">{{ codeError }}</p>
        </li>
        <li>
          <span class="setting-label">Run the command in Discord</span>
          <span class="setting-desc">Paste it in the channel where turn pings should go. Before you send it, Discord's menu offers <em>dice</em>, <em>combat</em>, <em>events</em> and <em>chat</em>: pick a channel for each kind of log you want mirrored. Anyone with Manage Server or Manage Channels can run it. This page updates when it works.</span>
        </li>
      </ol>
    </template>

    <!-- Linked -->
    <template v-else>
      <div v-if="problems.length" class="discord-banner" role="alert" data-testid="discord-problem">
        <UiGlyph name="triangle-alert" />
        <div>
          <strong>Discord stopped taking posts</strong>
          <span v-for="p in problems" :key="p.kind" class="setting-desc">{{ p.name }} ({{ p.label }}): {{ p.text }}</span>
        </div>
      </div>

      <div class="discord-channels" data-testid="discord-channels">
        <div v-for="r in channelRows" :key="r.kind" class="discord-channel">
          <UiGlyph :name="r.state === 'ok' ? 'check' : r.state ? 'circle-alert' : 'link'" :class="['discord-state', r.state === 'ok' ? 'is-ok' : r.state ? 'is-bad' : '']" />
          <span class="discord-channel-name">{{ r.name }}</span>
          <span class="setting-desc">{{ r.label }} — {{ r.text }}</span>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <span class="setting-label">Post to Discord</span>
          <span class="setting-desc">The master switch. Off: nothing is posted and the linked channels stay linked.</span>
        </div>
        <label class="toggle-switch">
          <input type="checkbox" :checked="enabled" :disabled="saving" data-testid="discord-enabled" @change="save({ enabled: !enabled })" />
          <span class="toggle-slider" />
        </label>
      </div>
      <div class="setting-row">
        <div class="setting-info">
          <span class="setting-label">Turn pings</span>
          <span class="setting-desc">When a turn starts, {{ channelName('turns') ?? 'the turn channel' }} says whose it is. Each player chooses on the campaign's Overview whether that names their character, mentions them, or comes as a direct message. A hidden creature's turn is never posted.</span>
        </div>
        <label class="toggle-switch">
          <input type="checkbox" :checked="turnPings" :disabled="saving || !enabled" @change="save({ turnPings: !turnPings })" />
          <span class="toggle-slider" />
        </label>
      </div>
      <div class="setting-row">
        <div class="setting-info">
          <span class="setting-label">Reminder</span>
          <span class="setting-desc">If the same turn is still going this long after it started, the bot reminds once, the way that player chose to hear their turn. Ending the turn cancels it. Meant for games played over days.</span>
        </div>
        <select class="discord-select" :value="reminderHours" :disabled="saving || !enabled || !turnPings" @change="save({ reminderHours: Number(($event.target as HTMLSelectElement).value) })">
          <option v-for="h in REMINDER_HOURS" :key="h" :value="h">{{ reminderLabel(h) }}</option>
        </select>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <span class="setting-label">Ask players on Discord when the fight waits on them <span class="discord-new">New</span></span>
          <span class="setting-desc">In a fight the table runs, when a player's hero has an opportunity attack, an interrupt, a reaction or an offer to answer, {{ channelName('turns') ?? 'the turn channel' }} mentions that player with a button for each choice. A press answers it in the fight and the roll is made at the table, so the fight goes on from your open table. Players without a linked Discord account are not asked; the Monsters panel says so. This is new and has not been tried on a live Discord server yet.</span>
        </div>
        <label class="toggle-switch">
          <input type="checkbox" :checked="askPlayers" :disabled="saving || !enabled || !channelOf('turns')" data-testid="discord-ask-players" @change="save({ askPlayers: !askPlayers })" />
          <span class="toggle-slider" />
        </label>
      </div>

      <div class="discord-sub">
        <span class="setting-label">Mirror the table's log</span>
        <span class="setting-desc">Only what every player already sees. Lines are gathered for a moment and posted together.</span>
      </div>
      <div v-for="m in MIRROR_CATEGORIES" :key="m.key" class="setting-row setting-row--sub">
        <div class="setting-info">
          <span class="setting-label">{{ m.label }} <span v-if="channelName(m.key)" class="setting-desc discord-inline">→ {{ channelName(m.key) }}</span></span>
          <span class="setting-desc">{{ channelOf(m.key) ? m.hint : `No channel picked. Get a new code below and add ${m.key}: to the command.` }}</span>
        </div>
        <label class="toggle-switch">
          <input type="checkbox" :checked="!!binding?.mirror?.[m.key]" :disabled="saving || !enabled || !channelOf(m.key)" @change="setMirror(m.key, !binding?.mirror?.[m.key])" />
          <span class="toggle-slider" />
        </label>
      </div>

      <div class="discord-actions">
        <button type="button" class="btn btn--secondary btn--sm" :class="{ 'is-busy': testing }" :disabled="testing" data-testid="discord-test" @click="sendTest">
          <UiGlyph name="bell" /> Send a test message
        </button>
        <button type="button" class="btn btn--ghost btn--sm" :class="{ 'is-busy': codeBusy }" :disabled="codeBusy" @click="getCode">
          <UiGlyph name="refresh-cw" /> Change channels
        </button>
        <button type="button" class="btn btn--ghost btn--sm discord-unlink" data-testid="discord-unlink" @click="unlink">
          <UiGlyph name="x" /> Unlink
        </button>
      </div>
      <p v-if="testing" class="setting-desc">Asking Discord…</p>
      <div v-else-if="testResults" class="discord-test" data-testid="discord-test-results">
        <span class="setting-desc">Last test:</span>
        <span v-for="t in testResults" :key="t.label" class="setting-desc" :class="t.ok ? 'is-ok' : 'discord-error'">{{ t.label }}: {{ t.text }}</span>
      </div>
      <div v-if="code" class="discord-code" :class="{ 'discord-code--expired': codeExpired }">
        <code class="discord-command">{{ linkCommand(code.code) }}</code>
        <button type="button" class="btn btn--ghost btn--sm" :disabled="codeExpired" @click="copyCommand"><UiGlyph name="copy" /> Copy</button>
        <span class="setting-desc">{{ codeExpired ? 'This code has run out. Get a new one.' : `Runs out in ${codeLeft}. Run it in the new turn channel and pick the others in its menu; your switches are kept.` }}</span>
      </div>
      <p v-if="codeError" class="setting-desc discord-error" role="alert">{{ codeError }}</p>
      <p v-if="failed" class="setting-desc discord-error" role="alert">{{ failed }}</p>
      <p class="setting-desc">Removing the bot from your server, or running <code>/heroic unlink</code> there, also stops it. Players link their own Discord account on their profile page; <code>/heroic turn</code> and <code>/heroic endturn</code> answer only linked members of this campaign.</p>
    </template>
  </div>
</template>

<style scoped>
.setting-group { margin-bottom: 20px; padding-bottom: 16px; border-bottom: 1px solid var(--border-primary, #2a2d35); }
.group-header { margin-bottom: 10px; }
.group-header h4 { margin: 0; display: flex; align-items: center; gap: 6px; font-size: var(--text-base); font-weight: 700; color: var(--text-primary, #e8e8e8); }
.group-desc { margin: 2px 0 0; font-size: var(--text-xs); color: var(--text-muted, #888); }
.setting-row { display: flex; align-items: center; justify-content: space-between; padding: 8px 0; gap: 16px; }
.setting-row--sub { padding-left: 14px; }
.setting-info { flex: 1; min-width: 0; }
.setting-label { display: block; font-size: var(--text-base); font-weight: 500; color: var(--text-primary, #e8e8e8); }
.setting-desc { display: block; font-size: var(--text-2xs); color: var(--text-muted, #888); line-height: 1.4; margin-top: 1px; }
.discord-inline { display: inline; }
.discord-steps { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 14px; }
.discord-steps li { display: list-item; }
.discord-steps li > .btn { margin-top: 6px; }
.discord-steps li::marker { color: var(--text-muted, #888); font-weight: 700; }
.discord-code { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 6px; }
.discord-code--expired .discord-command { opacity: 0.5; text-decoration: line-through; }
.discord-command { padding: 6px 10px; border-radius: var(--border-radius-sm); background: var(--bg-surface, #191c22); border: 1px solid var(--border-primary, #2a2d35); font-size: var(--text-sm); user-select: all; letter-spacing: 0.02em; }
.discord-error { color: var(--accent-red); }
.is-ok { color: var(--accent-green, #4caf50); }
.is-bad { color: var(--accent-red); }
.discord-banner { display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; margin-bottom: 10px; border-radius: var(--border-radius-sm); border: 1px solid var(--accent-red); background: color-mix(in srgb, var(--accent-red) 10%, transparent); color: var(--text-primary, #e8e8e8); }
.discord-banner > div { display: flex; flex-direction: column; gap: 2px; }
.discord-channels { display: flex; flex-direction: column; gap: 4px; margin-bottom: 6px; }
.discord-channel { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
.discord-channel .setting-desc { display: inline; }
.discord-channel-name { font-weight: 600; font-size: var(--text-sm); color: var(--text-primary, #e8e8e8); }
.discord-state { align-self: center; color: var(--text-muted, #888); }
.discord-sub { margin-top: 8px; }
.discord-select { min-width: 140px; padding: 4px 8px; border-radius: var(--border-radius-sm); background: var(--bg-surface, #191c22); color: var(--text-primary, #e8e8e8); border: 1px solid var(--border-primary, #2a2d35); font-size: var(--text-sm); }
.discord-actions { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0 6px; }
.discord-unlink { margin-left: auto; }
.discord-test { display: flex; flex-wrap: wrap; gap: 4px 10px; }
.discord-test .setting-desc { display: inline; }
/* 0.8.365: 24px tall, the kit's smallest touch target (it was 22). */
.discord-new { display: inline-block; margin-left: 6px; padding: 0 6px; border-radius: 8px; border: 1px solid var(--accent-gold, #c4a35a); color: var(--accent-gold, #c4a35a); font-size: var(--text-xs, 11px); font-weight: 600; vertical-align: middle; }
.toggle-switch { position: relative; display: inline-block; width: 44px; height: 24px; flex-shrink: 0; cursor: pointer; }
.toggle-switch input { opacity: 0; width: 0; height: 0; }
.toggle-slider { position: absolute; inset: 0; background: var(--bg-surface, #191c22); border: 1px solid var(--border-color, #444); border-radius: 24px; transition: all 0.2s; }
.toggle-slider::before { content: ''; position: absolute; height: 18px; width: 18px; left: 2px; bottom: 2px; background: var(--text-muted, #888); border-radius: 50%; transition: all 0.2s; }
.toggle-switch input:checked + .toggle-slider { background: var(--accent, #7b5ea7); border-color: var(--accent, #7b5ea7); }
.toggle-switch input:checked + .toggle-slider::before { transform: translateX(20px); background: #fff; }
.toggle-switch input:disabled + .toggle-slider { opacity: 0.45; cursor: not-allowed; }
</style>
