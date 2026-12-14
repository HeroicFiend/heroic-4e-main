<script setup lang="ts">
import { computed } from 'vue';
import type { DeepReadonly } from 'vue';
import type {
  FirestoreCampaignMember, CampaignRole, CampaignMemberPermissions,
} from '@heroic4e/shared';
import { getDefaultPermissions, getEffectivePermissions } from '@heroic4e/shared';
import { updateMemberRole, updateMemberPermissions, kickMember } from '../../firebaseCampaigns.js';
import { confirmDialog } from '../../composables/useConfirmDialog.js';
import { useToast } from '../../composables/useToast.js';

const toast = useToast();

const props = defineProps<{
  campaignId: string;
  members: readonly DeepReadonly<FirestoreCampaignMember>[];
  dmUid: string;
  currentUid: string;
}>();

const isDM = computed(() => props.currentUid === props.dmUid);

const ROLE_LABELS: Record<CampaignRole, string> = {
  dm: 'DM',
  'co-dm': 'Co-DM',
  player: 'Player',
  spectator: 'Spectator',
};

const ROLE_COLORS: Record<CampaignRole, string> = {
  dm: '#e6a817',
  'co-dm': '#7b5ea7',
  player: '#4a8',
  spectator: '#888',
};

const ASSIGNABLE_ROLES: CampaignRole[] = ['co-dm', 'player', 'spectator'];

const PERMISSION_LABELS: Record<keyof CampaignMemberPermissions, string> = {
  canEditMap: 'Edit Map',
  canManageEncounter: 'Manage Encounters',
  canManageTokens: 'Manage All Tokens',
  canRevealFog: 'Reveal Fog',
  canChat: 'Chat',
  canRollDice: 'Roll Dice',
  canViewMonsterStats: 'View Monster Stats',
};

function getPerms(member: DeepReadonly<FirestoreCampaignMember>): CampaignMemberPermissions {
  return getEffectivePermissions(member.role, member.permissionOverrides);
}

async function changeRole(uid: string, newRole: CampaignRole): Promise<void> {
  await updateMemberRole(props.campaignId, uid, newRole);
}

async function togglePermission(member: DeepReadonly<FirestoreCampaignMember>, key: keyof CampaignMemberPermissions): Promise<void> {
  const current = getPerms(member);
  const defaults = getDefaultPermissions(member.role);
  const newValue = !current[key];
  // Only store override if it differs from the role default
  const overrides: Partial<CampaignMemberPermissions> = { ...(member.permissionOverrides ?? {}) };
  if (newValue === defaults[key]) {
    delete overrides[key];
  } else {
    overrides[key] = newValue;
  }
  await updateMemberPermissions(props.campaignId, member.uid, overrides);
}

async function kick(uid: string, username: string): Promise<void> {
  if (!(await confirmDialog({ title: `Remove ${username}?`, message: 'They can rejoin later with an invite code.', confirmLabel: 'Remove' }))) return;
  try {
    await kickMember(props.campaignId, uid);
  } catch (e) {
    // A refused kick (a member who runs the table, or the rules on the live site) reported as a generic
    // permissions crash; say what happened instead.
    console.warn('[campaign] kick failed', e);
    toast.error(`Couldn't remove ${username} — check your connection and that you can still manage this campaign's members.`);
  }
}
</script>

<template>
  <div class="member-panel">
    <h3 class="panel-title">Members ({{ members.length }})</h3>

    <div v-for="member in members" :key="member.uid" class="member-row">
      <div class="member-header">
        <span class="member-name">{{ member.username || member.uid.slice(0, 8) }}</span>
        <span class="role-badge" :style="{ background: ROLE_COLORS[member.role] }">
          {{ ROLE_LABELS[member.role] }}
        </span>

        <!-- Role dropdown (DM only, can't change own role) -->
        <select
          v-if="isDM && member.uid !== dmUid"
          class="role-select"
          :value="member.role"
          @change="changeRole(member.uid, ($event.target as HTMLSelectElement).value as CampaignRole)"
        >
          <option v-for="r in ASSIGNABLE_ROLES" :key="r" :value="r">{{ ROLE_LABELS[r] }}</option>
        </select>

        <!-- Kick button (DM only, can't kick self) -->
        <button
          v-if="isDM && member.uid !== dmUid"
          class="kick-btn"
          title="Remove from campaign"
          @click="kick(member.uid, member.username)"
        >✕</button>
      </div>

      <!-- Permission toggles (DM only, not for DM's own row) -->
      <div v-if="isDM && member.role !== 'dm'" class="perm-grid">
        <label
          v-for="(label, key) in PERMISSION_LABELS"
          :key="key"
          class="perm-toggle"
        >
          <input
            type="checkbox"
            :checked="getPerms(member)[key as keyof CampaignMemberPermissions]"
            @change="togglePermission(member, key as keyof CampaignMemberPermissions)"
          />
          <span class="perm-label">{{ label }}</span>
        </label>
      </div>
    </div>
  </div>
</template>

<style scoped>
.member-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.panel-title {
  margin: 0;
  font-size: var(--text-base);
  font-weight: 600;
}
.member-row {
  padding: 10px;
  background: var(--bg-surface, #191c22);
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius-md);
}
.member-header {
  display: flex;
  align-items: center;
  gap: 8px;
}
.member-name {
  font-weight: 600;
  font-size: var(--text-base);
}
.role-badge {
  padding: 2px 8px;
  border-radius: var(--border-radius-sm);
  font-size: var(--text-2xs);
  font-weight: 700;
  color: #fff;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.role-select {
  margin-left: auto;
  padding: 2px 6px;
  background: var(--bg-card, #1e2228);
  border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary, #e8e8e8);
  font-size: var(--text-xs);
}
.kick-btn {
  background: none;
  border: 1px solid transparent;
  color: var(--text-muted, #666);
  cursor: pointer;
  font-size: var(--text-sm);
  padding: 2px 6px;
  border-radius: var(--border-radius-sm);
}
.kick-btn:hover {
  background: rgba(220, 60, 60, 0.12);
  border-color: var(--accent-red);
  color: var(--accent-red);
}
.perm-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--border-color, #2a2d35);
}
.perm-toggle {
  display: flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
}
.perm-toggle input {
  accent-color: var(--accent, #7b5ea7);
}
.perm-label {
  font-size: var(--text-2xs);
  color: var(--text-secondary, #aaa);
}
</style>
