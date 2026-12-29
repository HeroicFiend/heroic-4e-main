<script setup lang="ts">
import { ref, shallowRef } from 'vue';
import { useMonsterBuilderStore } from '../../stores/monsterBuilder.js';
import PortraitFramer from '../PortraitFramer.vue';
import {
  MONSTER_PORTRAIT_LIMITS, MONSTER_PORTRAIT_ACCEPT, monsterPortraitLimitsText,
  monsterPortraitPickError, monsterPortraitUploadError,
} from '../../utils/portraitLimits.js';
import {
  MONSTER_ROLE_LABELS, MONSTER_ROLE_DESCRIPTIONS,
  MONSTER_GROUP_ROLE_LABELS, MONSTER_ORIGIN_LABELS,
  MONSTER_TYPE_LABELS, MONSTER_SIZE_LABELS, MONSTER_ALIGNMENTS,
  type MonsterRole, type MonsterGroupRole, type MonsterOrigin,
  type MonsterType, type MonsterSize,
} from '@heroic4e/shared';

const store = useMonsterBuilderStore();

const ROLES = Object.entries(MONSTER_ROLE_LABELS) as [MonsterRole, string][];
const GROUP_ROLES = Object.entries(MONSTER_GROUP_ROLE_LABELS) as [MonsterGroupRole, string][];

// Custom free-text alignment (houserule frameworks). Same field;
// values outside the standard list open the text input on load.
const customAlignment = ref(!!(store.monster.alignment
  && !(MONSTER_ALIGNMENTS as readonly string[]).includes(store.monster.alignment)));

function onAlignmentSelect(v: string): void {
  if (v === '__custom__') {
    customAlignment.value = true;
    return;
  }
  customAlignment.value = false;
  store.monster.alignment = v;
}

/** Companion Characters (DMG2) are always standard creatures — flipping
 *  the toggle on forces the group role back and clears solo baggage. */
function toggleCompanion(ev: Event) {
  const on = (ev.target as HTMLInputElement).checked;
  store.monster.isCompanion = on || undefined;
  if (on) {
    store.monster.groupRole = 'standard';
    if (store.monster.healingSurges == null) store.monster.healingSurges = 2;
  }
}
const ORIGINS = Object.entries(MONSTER_ORIGIN_LABELS) as [MonsterOrigin, string][];
const TYPES = Object.entries(MONSTER_TYPE_LABELS) as [MonsterType, string][];
const SIZES = Object.entries(MONSTER_SIZE_LABELS) as [MonsterSize, string][];

// ── Portrait upload (custom monster images) ──
const portraitInput = ref<HTMLInputElement | null>(null);
const portraitUploading = ref(false);
// 0.8.319: the picked image is framed first (the character portrait dialog);
// only the framed square uploads, so a large original no longer hits the 4 MB cap.
const framingFile = shallowRef<File | null>(null);
const framingError = ref('');
// 0.8.351 (B-HBW2; x9Lj8dFfKcZtDoZxi1G0): the real limits, stated where you pick the image and checked before
// anything uploads (utils/portraitLimits.ts — the storage rule's cap, the framer's output, the formats).
const portraitLimits = monsterPortraitLimitsText();
const pickError = ref('');

function onPortraitPick(e: Event): void {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  framingError.value = '';
  pickError.value = monsterPortraitPickError(file) ?? '';
  if (pickError.value) return;
  framingFile.value = file;
}

async function onPortraitFramed(result: { blob: Blob }): Promise<void> {
  portraitUploading.value = true;
  framingError.value = '';
  try {
    const { useFirebaseAuth, uploadMonsterPortrait } = await import('../../firebase.js');
    const uid = useFirebaseAuth().currentUser.value?.uid;
    if (!uid) throw new Error('Sign in to upload a portrait.');
    const id = store.monster.id || crypto.randomUUID();
    const tooBig = monsterPortraitUploadError(result.blob);
    if (tooBig) throw new Error(tooBig);
    const type = result.blob.type || 'image/png';
    const file = new File([result.blob], `portrait.${type === 'image/webp' ? 'webp' : 'png'}`, { type });
    store.monster.portraitUrl = await uploadMonsterPortrait(uid, id, file);
    framingFile.value = null;
  } catch (err) {
    framingError.value = `Portrait upload failed: ${(err as Error).message}`;
  } finally {
    portraitUploading.value = false;
  }
}
</script>

<template>
  <div class="basics-step">
    <!-- Name + portrait -->
    <div class="field-row field-row--top">
      <div class="field" style="flex: 1">
        <label>Monster Name</label>
        <input
          v-model="store.monster.name"
          class="field-input field-input--lg"
          placeholder="e.g. Goblin Hexer, Shadow Drake, Iron Golem..."
        />
      </div>
      <div class="field">
        <label>Portrait</label>
        <div class="portrait-box" :title="store.monster.portraitUrl ? 'Replace portrait' : 'Upload a portrait (shows on the stat block and map tokens)'" @click="portraitInput?.click()">
          <img v-if="store.monster.portraitUrl" :src="store.monster.portraitUrl" class="portrait-img" alt="Monster portrait" />
          <span v-else class="portrait-empty">＋<br /><span class="portrait-hint">image</span></span>
          <span v-if="portraitUploading" class="portrait-busy">…</span>
        </div>
        <button v-if="store.monster.portraitUrl" class="portrait-clear" @click="store.monster.portraitUrl = undefined">Remove</button>
        <input ref="portraitInput" type="file" :accept="MONSTER_PORTRAIT_ACCEPT" class="portrait-file" @change="onPortraitPick" />
        <p class="portrait-limits" data-testid="monster-portrait-limits">{{ portraitLimits }}</p>
        <p v-if="pickError" class="portrait-error" role="alert" data-testid="monster-portrait-pick-error">{{ pickError }}</p>
        <PortraitFramer
          v-if="framingFile"
          :file="framingFile"
          title="Frame the monster portrait"
          :max-bytes="MONSTER_PORTRAIT_LIMITS.pickMaxBytes"
          :accept="MONSTER_PORTRAIT_ACCEPT"
          :limits-note="portraitLimits"
          :busy="portraitUploading"
          :error="framingError"
          @save="onPortraitFramed"
          @cancel="framingFile = null"
        />
      </div>
    </div>

    <!-- Level -->
    <div class="field">
      <label>Level (1-40)</label>
      <div class="level-row">
        <button class="level-btn" @click="store.monster.level = Math.max(1, (store.monster.level ?? 1) - 1)">−</button>
        <input v-model.number="store.monster.level" type="number" min="1" max="40" class="field-input field-input--level ns-off" />
        <button class="level-btn" @click="store.monster.level = Math.min(40, (store.monster.level ?? 1) + 1)">+</button>
        <span class="tier-badge">
          {{ (store.monster.level ?? 1) <= 10 ? 'Heroic' : (store.monster.level ?? 1) <= 20 ? 'Paragon' : 'Epic' }}
        </span>
      </div>
    </div>

    <!-- Role -->
    <div class="field">
      <label>Combat Role</label>
      <div class="role-grid">
        <button
          v-for="[id, label] in ROLES"
          :key="id"
          class="role-btn"
          :class="{ active: store.monster.role === id }"
          @click="store.monster.role = id"
        >
          <span class="role-name">{{ label }}</span>
          <span class="role-desc">{{ MONSTER_ROLE_DESCRIPTIONS[id] }}</span>
        </button>
      </div>
    </div>

    <!-- Companion Character (DMG2) -->
    <div class="field">
      <label class="companion-toggle">
        <input type="checkbox" :checked="!!store.monster.isCompanion" @change="toggleCompanion" />
        Companion Character (DMG2)
      </label>
      <p v-if="store.monster.isCompanion" class="hint">
        A companion character fights alongside the party, not against it: always a
        standard creature (never elite or solo), with healing surges so it recovers
        from healing powers and short rests like a PC. Enter the surge count from
        the printed statblock or the DMG2 class table.
      </p>
      <div v-if="store.monster.isCompanion" class="field-row">
        <div class="field">
          <label>Healing Surges / day</label>
          <input type="number" min="0" max="20" class="field-input"
            :value="store.monster.healingSurges ?? 0"
            @input="store.monster.healingSurges = Math.max(0, parseInt(($event.target as HTMLInputElement).value, 10) || 0)" />
        </div>
        <div class="field">
          <label>Surge Value</label>
          <input type="number" min="0" class="field-input"
            :placeholder="String(Math.floor((store.monster.hpOverride ?? store.monster.hp ?? 0) / 4))"
            :value="store.monster.surgeValue ?? ''"
            @input="store.monster.surgeValue = parseInt(($event.target as HTMLInputElement).value, 10) || undefined" />
          <p class="hint">Blank = quarter HP.</p>
        </div>
      </div>
    </div>

    <!-- Group Role (companions are always standard) -->
    <div v-if="!store.monster.isCompanion" class="field">
      <label>Group Role</label>
      <div class="toggle-row">
        <button
          v-for="[id, label] in GROUP_ROLES"
          :key="id"
          class="toggle-btn"
          :class="{ active: store.monster.groupRole === id }"
          @click="store.monster.groupRole = id"
        >
          {{ label }}
        </button>
      </div>
      <p v-if="store.isMinion" class="hint">Minions have 1 HP and deal fixed damage. One hit kills them.</p>
      <p v-if="store.isSolo" class="hint">Solo monsters fight an entire party alone. They get extra actions, saving throw bonuses, and should have phase-based abilities.</p>
      <p v-if="store.isElite" class="hint">Elite monsters are tougher versions worth 2 standard monsters. They get 2× HP and +2 saving throws.</p>
    </div>

    <!-- Reskin suggestions -->
    <div v-if="store.reskinSuggestions.length > 0" class="reskin-box">
      <span class="reskin-label">This stat block works for:</span>
      <span v-for="name in store.reskinSuggestions" :key="name" class="reskin-tag">{{ name }}</span>
    </div>

    <div class="field-row">
      <!-- Origin -->
      <div class="field">
        <label>Origin</label>
        <select v-model="store.monster.origin" class="field-input">
          <option v-for="[id, label] in ORIGINS" :key="id" :value="id">{{ label }}</option>
        </select>
      </div>

      <!-- Type -->
      <div class="field">
        <label>Type</label>
        <select v-model="store.monster.type" class="field-input">
          <option v-for="[id, label] in TYPES" :key="id" :value="id">{{ label }}</option>
        </select>
      </div>

      <!-- Size -->
      <div class="field">
        <label>Size</label>
        <select v-model="store.monster.size" class="field-input">
          <option v-for="[id, label] in SIZES" :key="id" :value="id">{{ label }}</option>
        </select>
      </div>
    </div>

    <!-- Alignment -->
    <div class="field">
      <label>Alignment</label>
      <select
        :value="customAlignment ? '__custom__' : store.monster.alignment"
        class="field-input"
        @change="onAlignmentSelect(($event.target as HTMLSelectElement).value)"
      >
        <option v-for="a in MONSTER_ALIGNMENTS" :key="a" :value="a">{{ a }}</option>
        <option value="__custom__">Custom…</option>
      </select>
      <input
        v-if="customAlignment"
        v-model="store.monster.alignment"
        class="field-input"
        maxlength="60"
        placeholder="Your own alignment or framework"
      />
    </div>

    <!-- Keywords -->
    <div class="field">
      <label>Keywords <span class="hint-inline">(comma-separated, e.g. "aquatic, reptile")</span></label>
      <input
        :value="store.monster.keywords?.join(', ')"
        class="field-input"
        placeholder="aquatic, reptile, shapechanger..."
        @change="store.monster.keywords = ($event.target as HTMLInputElement).value.split(',').map(s => s.trim()).filter(Boolean)"
      />
    </div>
  </div>
</template>

<style scoped>
.basics-step { display: flex; flex-direction: column; gap: 16px; }

.field { display: flex; flex-direction: column; gap: 4px; }
.field label {
  font-size: var(--text-xs); font-weight: 600; text-transform: uppercase;
  letter-spacing: 0.04em; color: var(--text-muted, #888);
}
.field-input {
  background: var(--bg-surface, #191c22); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius); color: var(--text-primary, #e8e8e8);
  padding: 6px 10px; font-size: var(--text-base);
}
.field-input--lg { font-size: var(--text-lg2); padding: 8px 12px; font-weight: 600; }
.field-row { display: flex; gap: 12px; }
.field-row .field { flex: 1; }
.field-row--top { align-items: flex-start; }
.field-row--top .field:last-child { flex: 0 0 auto; }

.portrait-box {
  width: 72px; height: 72px; border-radius: var(--border-radius-md); cursor: pointer;
  border: 1px dashed var(--border-color, #444); overflow: hidden;
  display: flex; align-items: center; justify-content: center; position: relative;
  background: var(--bg-surface, #191c22);
}
.portrait-box:hover { border-color: var(--accent, #7b5ea7); }
.portrait-img { width: 100%; height: 100%; object-fit: cover; }
.portrait-empty { text-align: center; color: var(--text-muted, #666); font-size: var(--text-lg2); line-height: 1.1; }
.portrait-hint { font-size: var(--text-3xs); }
.portrait-busy {
  position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  background: rgba(0,0,0,0.55); color: #fff; font-size: var(--text-lg2);
}
.portrait-clear {
  margin-top: 4px; background: none; border: none; color: var(--text-muted, #777);
  font-size: var(--text-2xs); cursor: pointer; text-decoration: underline dotted;
}
.portrait-clear:hover { color: var(--accent-red); }
.portrait-file { display: none; }
.portrait-limits { margin: 4px 0 0; max-width: 220px; font-size: var(--text-2xs); line-height: 1.35; color: var(--text-muted); }
.portrait-error { margin: 4px 0 0; max-width: 220px; font-size: var(--text-xs); color: var(--accent-red, #e06c6c); }

.hint { font-size: var(--text-xs); color: var(--accent-light, #9e7fcb); margin: 2px 0 0; font-style: italic; }
.hint-inline { font-weight: 400; text-transform: none; letter-spacing: 0; color: var(--text-muted, #666); }

/* Level stepper */
.level-row { display: flex; align-items: center; gap: 6px; }
.level-btn {
  width: 32px; height: 32px; border-radius: var(--border-radius); border: 1px solid var(--border-color, #444);
  background: var(--bg-surface, #191c22); color: var(--text-primary, #e8e8e8);
  font-size: var(--text-lg2); font-weight: 700; cursor: pointer; line-height: 1;
  display: flex; align-items: center; justify-content: center;
}
.level-btn:hover { border-color: var(--accent, #7b5ea7); color: var(--accent-light, #9e7fcb); }
.field-input--level { width: 58px; text-align: center; }
.tier-badge {
  padding: 2px 8px; border-radius: var(--border-radius-sm); font-size: var(--text-2xs); font-weight: 700;
  background: var(--bg-surface, #191c22); border: 1px solid var(--border-color, #444);
  color: var(--text-secondary, #aaa);
}

/* Role grid */
.role-grid {
  display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px;
}
.role-btn {
  display: flex; flex-direction: column; gap: 2px;
  padding: 8px 10px; border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius); background: var(--bg-surface, #191c22);
  color: var(--text-primary, #e8e8e8); cursor: pointer;
  text-align: left; transition: all 0.12s;
}
.role-btn:hover { border-color: var(--accent, #7b5ea7); }
.role-btn.active {
  background: color-mix(in srgb, var(--accent, #7b5ea7) 18%, transparent);
  border-color: var(--accent, #7b5ea7);
}
.role-name { font-size: var(--text-base); font-weight: 600; }
.role-desc { font-size: var(--text-3xs); color: var(--text-muted, #888); line-height: 1.3; }

/* Toggle buttons */
.toggle-row { display: flex; gap: 4px; }
.toggle-btn {
  flex: 1; padding: 6px 12px;
  border: 1px solid var(--border-color, #444); border-radius: var(--border-radius);
  background: var(--bg-surface, #191c22); color: var(--text-secondary, #aaa);
  font-size: var(--text-sm); font-weight: 500; cursor: pointer;
}
.toggle-btn:hover { border-color: var(--text-muted, #666); }
.toggle-btn.active {
  background: var(--accent, #7b5ea7); border-color: var(--accent, #7b5ea7); color: #fff; font-weight: 600;
}

/* Reskin suggestions */
.reskin-box {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
  padding: 8px 12px; background: var(--bg-surface, #191c22);
  border: 1px solid var(--border-color, #2a2d35); border-radius: var(--border-radius);
}
.reskin-label { font-size: var(--text-xs); color: var(--text-muted, #888); }
.reskin-tag {
  padding: 2px 8px; background: color-mix(in srgb, var(--accent, #7b5ea7) 15%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent, #7b5ea7) 30%, transparent);
  border-radius: var(--border-radius-lg); font-size: var(--text-2xs); color: var(--accent-light, #9e7fcb);
}

@media (max-width: 767px) {
  .role-grid { grid-template-columns: repeat(2, 1fr); }
}
</style>
