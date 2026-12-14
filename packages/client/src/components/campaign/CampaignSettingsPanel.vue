<script setup lang="ts">
import { ref, computed } from 'vue';
import type { DeepReadonly } from 'vue';
import type { CampaignSettings, FirestoreCampaign } from '@heroic4e/shared';
import { updateCampaignSettings } from '../../firebaseCampaigns.js';
import HiddenItemsRevealPanel from './HiddenItemsRevealPanel.vue';
import CampaignSourceRulesPanel from './CampaignSourceRulesPanel.vue';
import DiscordIntegrationPanel from './DiscordIntegrationPanel.vue';
import { DISCORD_TABLE_LIVE } from '../../utils/discordTable.js';

const props = defineProps<{
  campaignId: string;
  campaign: DeepReadonly<FirestoreCampaign>;
}>();

const saving = ref(false);
const saved = ref(false);

interface SettingGroup {
  label: string;
  description: string;
  settings: Array<{
    key: keyof CampaignSettings;
    label: string;
    description: string;
    type: 'boolean' | 'number' | 'timer';
  }>;
}

const SETTING_GROUPS: SettingGroup[] = [
  {
    label: 'Visibility',
    description: 'Control what players can see during sessions.',
    settings: [
      { key: 'showOtherCharacters', label: 'Show Other Characters', description: "Players can view other PCs' character sheets", type: 'boolean' },
      { key: 'showOtherCharacterHP', label: 'Show Other PC HP', description: "Players can see other PCs' hit point values", type: 'boolean' },
      { key: 'showMonsterHP', label: 'Show Monster HP', description: 'Players see monster HP bars instead of just bloodied status', type: 'boolean' },
      { key: 'showMonsterNames', label: 'Show Monster Names', description: 'Show monster names in initiative or display as "???"', type: 'boolean' },
    ],
  },
  {
    label: 'Player Actions',
    description: 'Control what players can do during sessions.',
    settings: [
      { key: 'allowPlayerHpEdit', label: 'Allow HP Editing', description: 'Players can modify their own HP values', type: 'boolean' },
      { key: 'allowPlayerConditions', label: 'Allow Condition Management', description: 'Players can add/remove conditions on their own tokens', type: 'boolean' },
      { key: 'playersRemoveOwnConditions', label: 'Players May Remove Conditions From Their Own Heroes', description: 'At the table a player can take a condition or effect off their own hero (a mistaken second wind\'s +2 defenses, say) from their token\'s pop-up. Each removal is written in the table log. Off = only you remove them.', type: 'boolean' },
      { key: 'allowPlayerDiceRolls', label: 'Allow Free Dice Rolls', description: 'Players can roll dice anytime (disable for DM-controlled rolling)', type: 'boolean' },
      { key: 'restrictedChat', label: 'Restrict Chat to Active Turn', description: 'Players can only send chat messages during their turn in combat', type: 'boolean' },
    ],
  },
  {
    // Campaign messaging D1 (plans/messaging/MESSAGING-PLAN.md). Off by default. The DM team can always message
    // anyone, and every member can always message the DM team; this only governs player-only conversations.
    label: 'Messaging',
    description: 'Private conversations between the members of this campaign.',
    settings: [
      { key: 'playerMessaging', label: 'Players Can Message Each Other', description: 'Players can start private conversations with each other, which you can\'t read. When off, those conversations stay readable but can\'t get new messages.', type: 'boolean' },
    ],
  },
  {
    label: 'Combat',
    description: 'Configure encounter and combat mechanics.',
    settings: [
      { key: 'autoRollInitiative', label: 'Auto-Roll Initiative', description: 'Automatically roll initiative for all combatants at encounter start', type: 'boolean' },
      // 0.8.314: it said "countdown timer", and nothing anywhere drew a countdown; it only ended another player's delve
      // turn when they went quiet. 0.8.363 (lane T1): at a by-hand table every seat now shows the time left on the turn,
      // counted from the moment the turn started (the turn record), and a play-by-post table can give a day a turn.
      { key: 'turnTimerSeconds', label: 'Turn Timer', description: 'How long a turn may take. At your table everyone sees the time left on the turn now running (in the initiative tracker, and on a player\'s screen); nothing is ended when it runs out. In a delve or a fight the table runs, a player\'s turn that sits idle this long is ended for them; your own turns are never cut off. Empty: no timer — nothing ends a turn at your table (a delve still moves on after ten idle minutes).', type: 'timer' },
      { key: 'xpTracking', label: 'Track XP', description: 'Automatically track experience points earned per session', type: 'boolean' },
      { key: 'diagonalsCost15', label: 'Diagonals Cost 1.5', description: 'Measure tool counts every second diagonal as 2 squares (1-2-1 house rule). Off = flat 1, the 4e default.', type: 'boolean' },
      { key: 'resistAllStacks', label: 'Resistances Stack', description: 'House rule: overlapping resistances add together when damage comes in. Off = 4e RAW, only the highest applies.', type: 'boolean' },
      // 0.8.366 (lane A): it also decides, in a fight the table runs, whether a player may put their own token on another
      // square off their turn (the DM can flip it in the Monsters panel during that fight). Never the DM's tokens.
      { key: 'lockToTurn', label: 'Lock Players to Their Turn', description: 'While an encounter is running, players can only launch attacks on their own turn — off-turn actions go through the Interrupt request instead — and, in a fight the table runs, their tokens stay put off their turn. Off = players may act anytime. The DM is never locked.', type: 'boolean' },
      // 0.8.345: both on unless turned off — campaigns made before this release have no value saved.
      { key: 'autoApplyDamage', label: 'Apply Rolled Damage Automatically', description: "When an attack is resolved against marked targets, the rolled damage lands on them as the roll finishes — the monsters' attacks and characters you run yourself, and players' hits as their request reaches you. Off = you press Apply on each result.", type: 'boolean' },
      { key: 'enforceActions', label: 'One Set of Actions per Turn', description: 'While an encounter is running, a character\'s power cards keep to one standard, one move and one minor action per turn (a minor can be paid with an unused move or standard; an action point adds a standard). A card past that asks before it goes through. Off = no limit.', type: 'boolean' },
    ],
  },
  {
    label: 'Content',
    description: 'Control which homebrew content is available.',
    settings: [
      { key: 'homebrewAllowed', label: 'Allow Homebrew', description: 'Enable homebrew powers, feats, items, and monsters in this campaign', type: 'boolean' },
    ],
  },
  {
    label: 'Access',
    description: 'Control who can join sessions.',
    settings: [
      { key: 'allowSpectators', label: 'Allow Spectators', description: 'Allow read-only spectators to watch VTT sessions', type: 'boolean' },
    ],
  },
];

/** Proving Grounds runs have no messaging (D6), so no Messaging group there. */
const visibleGroups = computed(() =>
  (props.campaign as unknown as { kind?: string }).kind === 'proving'
    ? SETTING_GROUPS.filter(g => g.label !== 'Messaging')
    : SETTING_GROUPS);

/** 0.8.345: settings that are ON when a campaign has no value saved for them (campaigns made before the field
 *  existed). Every other optional boolean reads absent as off. */
const DEFAULT_ON = new Set<keyof CampaignSettings>(['autoApplyDamage', 'enforceActions', 'playersRemoveOwnConditions']);
function isOn(key: keyof CampaignSettings): boolean {
  const current = (props.campaign.settings as Record<string, unknown>)[key];
  if (current === undefined) return DEFAULT_ON.has(key);
  return current === true;
}

async function toggleBoolean(key: keyof CampaignSettings): Promise<void> {
  const current = props.campaign.settings[key];
  // Optional booleans (diagonalsCost15, resistAllStacks, lockToTurn, playerMessaging) are
  // undefined on campaigns created before the field existed — the old
  // strict-boolean guard made those toggles silently dead there. Undefined
  // toggles like false (or like true for the DEFAULT_ON keys); non-boolean keys (timer, pack list) stay refused.
  if (current !== undefined && typeof current !== 'boolean') return;
  saving.value = true;
  try {
    await updateCampaignSettings(props.campaignId, {
      ...props.campaign.settings,
      [key]: !isOn(key),
    });
    saved.value = true;
    setTimeout(() => { saved.value = false; }, 1500);
  } finally {
    saving.value = false;
  }
}

function flashSaved(): void {
  saved.value = true;
  setTimeout(() => { saved.value = false; }, 1500);
}

async function setTimer(value: string): Promise<void> {
  const num = parseInt(value);
  const timerValue = isNaN(num) || num <= 0 ? null : num;
  saving.value = true;
  try {
    await updateCampaignSettings(props.campaignId, {
      ...props.campaign.settings,
      turnTimerSeconds: timerValue,
    });
    saved.value = true;
    setTimeout(() => { saved.value = false; }, 1500);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="settings-panel">
    <div class="panel-header">
      <h3>Game Settings</h3>
      <span v-if="saved" class="save-indicator">Saved!</span>
      <span v-else-if="saving" class="save-indicator saving">Saving...</span>
    </div>

    <div v-for="group in visibleGroups" :key="group.label" class="setting-group">
      <div class="group-header">
        <h4>{{ group.label }}</h4>
        <p class="group-desc">{{ group.description }}</p>
      </div>

      <div v-for="setting in group.settings" :key="setting.key" class="setting-row">
        <div class="setting-info">
          <span class="setting-label">{{ setting.label }}</span>
          <span class="setting-desc">{{ setting.description }}</span>
        </div>

        <!-- Boolean toggle -->
        <label v-if="setting.type === 'boolean'" class="toggle-switch">
          <input
            type="checkbox"
            :checked="isOn(setting.key)"
            @change="toggleBoolean(setting.key)"
          />
          <span class="toggle-slider" />
        </label>

        <!-- Timer input -->
        <div v-if="setting.type === 'timer'" class="timer-input">
          <select
            :value="campaign.settings.turnTimerSeconds ?? ''"
            @change="setTimer(($event.target as HTMLSelectElement).value)"
            class="timer-select"
          >
            <option value="">No timer</option>
            <option value="30">30 sec</option>
            <option value="60">1 min</option>
            <option value="90">90 sec</option>
            <option value="120">2 min</option>
            <option value="180">3 min</option>
            <option value="300">5 min</option>
            <option value="600">10 min</option>
            <option value="1800">30 min</option>
            <option value="3600">1 hour</option>
            <option value="14400">4 hours</option>
            <option value="43200">12 hours</option>
            <option value="86400">24 hours</option>
            <option value="172800">48 hours</option>
          </select>
        </div>
      </div>
    </div>
    <!-- 0.8.365 (t408qZfh): the campaign's allowed books and allow/ban entries -->
    <CampaignSourceRulesPanel
      v-if="(campaign as unknown as { kind?: string }).kind !== 'proving'"
      :campaign-id="campaignId"
      @saved="flashSaved"
    />
    <!-- 0.8.349: the campaign's override for DM-only homebrew items -->
    <HiddenItemsRevealPanel
      v-if="(campaign as unknown as { kind?: string }).kind !== 'proving'"
      :campaign-id="campaignId"
      :campaign="campaign"
      @saved="flashSaved"
    />
    <!-- 0.8.363: the campaign's link to the DM's own Discord server -->
    <DiscordIntegrationPanel
      v-if="DISCORD_TABLE_LIVE && (campaign as unknown as { kind?: string }).kind !== 'proving'"
      :campaign-id="campaignId"
      :campaign="campaign"
      @saved="flashSaved"
    />
  </div>
</template>

<style scoped>
.settings-panel { display: flex; flex-direction: column; gap: 0; }

.panel-header {
  display: flex; align-items: center; justify-content: space-between;
  margin-bottom: 16px;
}
.panel-header h3 { margin: 0; font-size: var(--text-lg); font-weight: 700; }
.save-indicator { font-size: var(--text-xs); color: var(--accent-green); font-weight: 500; }
.save-indicator.saving { color: var(--text-muted, #888); }

.setting-group {
  margin-bottom: 20px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--border-primary, #2a2d35);
}
.setting-group:last-child { border-bottom: none; margin-bottom: 0; }

.group-header { margin-bottom: 10px; }
.group-header h4 {
  margin: 0; font-size: var(--text-base); font-weight: 700;
  color: var(--text-primary, #e8e8e8);
}
.group-desc {
  margin: 2px 0 0; font-size: var(--text-xs); color: var(--text-muted, #888);
}

.setting-row {
  display: flex; align-items: center; justify-content: space-between;
  padding: 8px 0; gap: 16px;
}

.setting-info { flex: 1; }
.setting-label {
  display: block; font-size: var(--text-base); font-weight: 500;
  color: var(--text-primary, #e8e8e8);
}
.setting-desc {
  display: block; font-size: var(--text-2xs); color: var(--text-muted, #888);
  line-height: 1.4; margin-top: 1px;
}

/* Toggle switch. 0.8.365: 24px tall, the kit's smallest touch target (it was 22). */
.toggle-switch {
  position: relative; display: inline-block;
  width: 44px; height: 24px; flex-shrink: 0; cursor: pointer;
}
.toggle-switch input { opacity: 0; width: 0; height: 0; }
.toggle-slider {
  position: absolute; inset: 0;
  background: var(--bg-surface, #191c22);
  border: 1px solid var(--border-color, #444);
  border-radius: 24px;
  transition: all 0.2s;
}
.toggle-slider::before {
  content: '';
  position: absolute;
  height: 18px; width: 18px;
  left: 2px; bottom: 2px;
  background: var(--text-muted, #888);
  border-radius: 50%;
  transition: all 0.2s;
}
.toggle-switch input:checked + .toggle-slider {
  background: var(--accent, #7b5ea7);
  border-color: var(--accent, #7b5ea7);
}
.toggle-switch input:checked + .toggle-slider::before {
  transform: translateX(20px);
  background: #fff;
}

/* Timer select */
.timer-input { flex-shrink: 0; }
.timer-select {
  padding: 4px 8px;
  background: var(--bg-surface, #191c22);
  border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius);
  color: var(--text-primary, #e8e8e8);
  font-size: var(--text-sm);
}
</style>
