<script setup lang="ts">
import { computed } from 'vue';
import type { HomebrewCategory } from '@heroic4e/shared';

const props = defineProps<{
  category: HomebrewCategory;
  name: string;
  level?: number | null;
  className?: string;
  tier?: string;
  powerUsage?: string;
  powerType?: string;
  actionType?: string;
  attackType?: string;
  displayText?: string;
  keywords?: string;
  flavor?: string;
  shortDescription?: string;
  description?: string;
  printPrereqs?: string;
  // Structured fields
  fields?: Record<string, string>;
  // Item fields
  magicItemType?: string;
  rarity?: string;
  itemSlot?: string;
  goldCost?: number | string;
}>();

const keywordList = computed(() =>
  props.keywords?.split(',').map(s => s.trim()).filter(Boolean) ?? [],
);

const USAGE_COLORS: Record<string, string> = {
  'At-Will': '#468847',
  'Encounter': '#b94a48',
  'Daily': '#333',
};

const usageColor = computed(() => USAGE_COLORS[props.powerUsage ?? ''] ?? '#555');
</script>

<template>
  <div class="entry-preview">
    <div class="preview-title">Live Preview</div>

    <!-- Power card -->
    <div v-if="['power', 'paragonPath', 'epicDestiny'].includes(category)" class="power-card">
      <div class="pc-header" :style="{ background: usageColor }">
        <div class="pc-name">{{ name || 'Untitled Power' }}</div>
        <div class="pc-display">{{ displayText || (className ? `${className} ${powerType ?? 'Attack'} ${level ?? ''}` : '') }}</div>
      </div>
      <div v-if="flavor" class="pc-flavor">{{ flavor }}</div>
      <div class="pc-body">
        <div class="pc-meta">
          <strong>{{ powerUsage ?? 'Encounter' }}</strong>
          <span v-if="keywordList.length > 0" class="pc-keywords">✦ {{ keywordList.join(', ') }}</span>
        </div>
        <div class="pc-line"><strong>{{ actionType ?? 'Standard' }} Action</strong> · {{ attackType ?? 'Melee' }}</div>
        <div v-if="fields?.Target" class="pc-line"><strong>Target:</strong> {{ fields.Target }}</div>
        <div v-if="fields?.Attack" class="pc-line"><strong>Attack:</strong> {{ fields.Attack }}</div>
        <div v-if="fields?.Trigger" class="pc-line"><strong>Trigger:</strong> {{ fields.Trigger }}</div>
        <div v-if="fields?.Requirement" class="pc-line"><strong>Requirement:</strong> {{ fields.Requirement }}</div>
        <div v-if="fields?.Hit" class="pc-line"><strong>Hit:</strong> {{ fields.Hit }}</div>
        <div v-if="fields?.Miss" class="pc-line"><strong>Miss:</strong> {{ fields.Miss }}</div>
        <div v-if="fields?.Effect" class="pc-line"><strong>Effect:</strong> {{ fields.Effect }}</div>
        <div v-if="fields?.['Sustain Minor']" class="pc-line"><strong>Sustain Minor:</strong> {{ fields['Sustain Minor'] }}</div>
        <div v-if="fields?.Special" class="pc-line"><strong>Special:</strong> {{ fields.Special }}</div>
      </div>
    </div>

    <!-- Feat block -->
    <div v-else-if="category === 'feat'" class="feat-block">
      <div class="fb-header">
        <div class="fb-name">{{ name || 'Untitled Feat' }}</div>
        <div class="fb-tier">{{ tier === 'heroic' ? 'Heroic Tier' : tier === 'paragon' ? 'Paragon Tier' : 'Epic Tier' }}</div>
      </div>
      <div v-if="printPrereqs" class="fb-prereqs"><strong>Prerequisite:</strong> {{ printPrereqs }}</div>
      <div v-if="fields?.Benefit" class="fb-benefit"><strong>Benefit:</strong> {{ fields.Benefit }}</div>
      <div v-if="flavor" class="fb-flavor">{{ flavor }}</div>
    </div>

    <!-- Item card -->
    <div v-else-if="category === 'item'" class="item-card">
      <div class="ic-header">
        <div class="ic-name">{{ name || 'Untitled Item' }}</div>
        <div class="ic-meta">
          Level {{ level ?? '?' }} · {{ rarity ?? 'Uncommon' }}
          <span v-if="goldCost"> · {{ goldCost }} gp</span>
        </div>
      </div>
      <div class="ic-body">
        <div v-if="magicItemType" class="ic-line"><strong>Type:</strong> {{ magicItemType }}</div>
        <div v-if="itemSlot" class="ic-line"><strong>Slot:</strong> {{ itemSlot }}</div>
        <div v-if="fields?.Property" class="ic-line"><strong>Property:</strong> {{ fields.Property }}</div>
        <div v-if="fields?.Power" class="ic-line"><strong>Power:</strong> {{ fields.Power }}</div>
        <div v-if="fields?.Critical" class="ic-line"><strong>Critical:</strong> {{ fields.Critical }}</div>
      </div>
      <div v-if="flavor" class="ic-flavor">{{ flavor }}</div>
    </div>

    <!-- Generic block (race, class, ritual, trap, etc.) -->
    <div v-else class="generic-block">
      <div class="gb-header">
        <div class="gb-name">{{ name || 'Untitled Entry' }}</div>
        <div class="gb-category">{{ category }}</div>
      </div>
      <div v-if="shortDescription" class="gb-short">{{ shortDescription }}</div>
      <div v-if="description" class="gb-desc">{{ description }}</div>
      <div v-if="flavor" class="gb-flavor">{{ flavor }}</div>
    </div>
  </div>
</template>

<style scoped>
.entry-preview { }
.preview-title {
  font-size: var(--text-2xs); font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.05em; color: var(--text-muted, #666); margin-bottom: 8px;
}

/* Power card */
.power-card {
  border: 1px solid var(--border-color, #333); border-radius: var(--border-radius-md); overflow: hidden;
  background: var(--bg-card, #1e2228);
}
.pc-header {
  padding: 8px 12px; color: #fff;
}
.pc-name { font-size: var(--text-lg); font-weight: 700; }
.pc-display { font-size: var(--text-xs); opacity: 0.85; }
.pc-flavor {
  padding: 6px 12px; font-style: italic; font-size: var(--text-xs);
  color: var(--text-muted, #aaa); border-bottom: 1px solid var(--border-color, #333);
}
.pc-body { padding: 8px 12px; }
.pc-meta { margin-bottom: 4px; font-size: var(--text-sm); }
.pc-meta strong { color: var(--text-primary, #e8e8e8); }
.pc-keywords { margin-left: 8px; color: var(--text-muted, #aaa); font-size: var(--text-xs); }
.pc-line { font-size: var(--text-sm); line-height: 1.6; color: var(--text-secondary, #ccc); }
.pc-line strong { color: var(--text-primary, #e8e8e8); }

/* Feat block */
.feat-block {
  border: 1px solid var(--border-color, #333); border-radius: var(--border-radius-md); overflow: hidden;
  background: var(--bg-card, #1e2228);
}
.fb-header {
  padding: 8px 12px; background: color-mix(in srgb, #4a6 30%, var(--bg-card, #1e2228));
  border-bottom: 1px solid var(--border-color, #333);
}
.fb-name { font-size: var(--text-lg); font-weight: 700; color: #fff; }
.fb-tier { font-size: var(--text-2xs); color: #adc; }
.fb-prereqs { padding: 6px 12px; font-size: var(--text-sm); color: var(--text-secondary, #ccc); }
.fb-benefit { padding: 6px 12px; font-size: var(--text-sm); color: var(--text-secondary, #ccc); line-height: 1.6; }
.fb-flavor { padding: 6px 12px; font-style: italic; font-size: var(--text-xs); color: var(--text-muted, #888); }

/* Item card */
.item-card {
  border: 1px solid var(--border-color, #333); border-radius: var(--border-radius-md); overflow: hidden;
  background: var(--bg-card, #1e2228);
}
.ic-header {
  padding: 8px 12px; background: color-mix(in srgb, #86c 30%, var(--bg-card, #1e2228));
  border-bottom: 1px solid var(--border-color, #333);
}
.ic-name { font-size: var(--text-lg); font-weight: 700; color: #fff; }
.ic-meta { font-size: var(--text-2xs); color: #cbe; }
.ic-body { padding: 8px 12px; }
.ic-line { font-size: var(--text-sm); line-height: 1.6; color: var(--text-secondary, #ccc); }
.ic-line strong { color: var(--text-primary, #e8e8e8); }
.ic-flavor { padding: 6px 12px; font-style: italic; font-size: var(--text-xs); color: var(--text-muted, #888); }

/* Generic block */
.generic-block {
  border: 1px solid var(--border-color, #333); border-radius: var(--border-radius-md); overflow: hidden;
  background: var(--bg-card, #1e2228);
}
.gb-header {
  padding: 8px 12px; background: var(--bg-surface, #191c22);
  border-bottom: 1px solid var(--border-color, #333);
}
.gb-name { font-size: var(--text-lg); font-weight: 700; }
.gb-category { font-size: var(--text-2xs); color: var(--text-muted, #888); text-transform: capitalize; }
.gb-short { padding: 6px 12px; font-size: var(--text-sm); color: var(--text-secondary, #ccc); }
.gb-desc { padding: 6px 12px; font-size: var(--text-sm); color: var(--text-secondary, #aaa); line-height: 1.6; }
.gb-flavor { padding: 6px 12px; font-style: italic; font-size: var(--text-xs); color: var(--text-muted, #888); }
</style>
