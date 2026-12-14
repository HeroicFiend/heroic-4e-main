<script setup lang="ts">
/**
 * Export modal — offers all character export formats.
 * Accessible from the sheet page mode bar.
 */
import { ref } from 'vue';
import { useExport } from '../composables/useExport.js';
import ModalBase from './ui/ModalBase.vue';

const emit = defineEmits<{ close: [] }>();
const {
  printSheet, downloadHeroicJson, downloadDnd4eXml, downloadFoundryJson,
  downloadRoll20Json, downloadRoll20ChatSetAttr, copyRoll20ChatSetAttr,
  downloadRoll20Macros, copyRoll20Macros,
} = useExport();

/** Which copy button is showing feedback, and whether it worked. The modal
 *  stays open on a copy — the point is to paste it somewhere else. */
type CopyKey = 'macros' | 'setattr';
const copied = ref<CopyKey | null>(null);
const copyFailed = ref<CopyKey | null>(null);
const busy = ref<CopyKey | null>(null);
let resetTimer: ReturnType<typeof setTimeout> | undefined;

async function runCopy(key: CopyKey, fn: () => Promise<boolean>) {
  busy.value = key;
  let ok = false;
  try {
    ok = await fn();
  } catch {
    ok = false;
  }
  busy.value = null;
  copied.value = ok ? key : null;
  copyFailed.value = ok ? null : key;
  clearTimeout(resetTimer);
  resetTimer = setTimeout(() => { copied.value = null; copyFailed.value = null; }, 2500);
}

function copyLabel(key: CopyKey): string {
  if (busy.value === key) return 'Copying…';
  if (copied.value === key) return 'Copied';
  if (copyFailed.value === key) return 'Copy failed';
  return 'Copy';
}

function doPrint() {
  emit('close');
  printSheet();
}

function doHeroicJson() {
  downloadHeroicJson();
  emit('close');
}

async function doDnd4e() {
  await downloadDnd4eXml();
  emit('close');
}

function doFoundry() {
  downloadFoundryJson();
  emit('close');
}

function doRoll20() {
  downloadRoll20Json();
  emit('close');
}

function doRoll20SetAttr() {
  downloadRoll20ChatSetAttr();
  emit('close');
}

async function doRoll20Macros() {
  busy.value = 'macros';
  try {
    await downloadRoll20Macros();
  } finally {
    busy.value = null;
  }
  emit('close');
}
</script>

<template>
  <ModalBase :open="true" @update:open="val => { if (!val) $emit('close') }" title="Export Character" size="sm">
    <div class="em-options">
      <button class="em-option" @click="doPrint">
        <div class="em-option-icon">&#x1F5B6;</div>
        <div class="em-option-body">
          <div class="em-option-title">Print / PDF</div>
          <div class="em-option-desc">Print-friendly character sheet. Use browser's "Save as PDF" for a PDF file.</div>
        </div>
      </button>

      <button class="em-option" @click="doDnd4e">
        <div class="em-option-icon">&lt;/&gt;</div>
        <div class="em-option-body">
          <div class="em-option-title">.dnd4e (WotC Format) — best effort</div>
          <div class="em-option-desc">
            XML for Fantasy Grounds (via converter), iPlay4e and legacy 4e tools. Characters built here now open
            in the offline Character Builder: six level-25 characters across very different classes (a Human
            Witch, a Dwarf Warpriest, a Human Vampire, an Eladrin Swordmage, a Halfling Thief, an Elf Seeker)
            loaded with race, class, ability scores, trained skills, class-feature options, feats, powers at
            their own level slots, paragon path, epic destiny and gear, and the builder's hit points matched
            this sheet's on every one. A choice this builder never recorded (which feat sits in a Human's
            bonus slot, an unpicked skill) shows in the builder as a choice still to make, and it flags the
            character houseruled until you make it. Tell me what yours does.
          </div>
        </div>
      </button>

      <!-- Free Roll20 games can't run API scripts, but they can hold macros
           and text — asked for by a user on the D&D Discord. -->
      <div class="em-option em-option--static">
        <div class="em-option-icon">&#x2261;</div>
        <div class="em-option-body">
          <div class="em-option-title">Roll20 macros (all powers + action dropdowns)</div>
          <div class="em-option-desc">
            What comes out: one chat macro per power (default roll template, attack and damage pre-rolled),
            <em>plus one dropdown macro per action type</em> — “Standard actions”, “Move actions”, “Minor
            actions”, “Free actions”, “Triggered actions” — so the token bar holds five buttons instead of
            thirty. A plain-text block for the Bio &amp; Info tab rides along. Works in a free game — no API
            script needed.
          </div>
          <div class="em-option-actions">
            <button class="em-action" :disabled="busy !== null" @click="doRoll20Macros">
              {{ busy === 'macros' ? 'Building…' : 'Download' }}
            </button>
            <button
              class="em-action"
              :class="{ 'em-action--done': copied === 'macros', 'em-action--failed': copyFailed === 'macros' }"
              :disabled="busy !== null"
              @click="runCopy('macros', copyRoll20Macros)"
            >{{ copyLabel('macros') }}</button>
          </div>
          <div v-if="copyFailed === 'macros'" class="em-option-warn">
            Clipboard blocked by the browser — use Download instead.
          </div>
        </div>
      </div>

      <button class="em-option" @click="doRoll20">
        <div class="em-option-icon">d20</div>
        <div class="em-option-body">
          <div class="em-option-title">Roll20</div>
          <div class="em-option-desc">Attribute values for the Roll20 D&D 4e character sheet. Reference or use with an API script.</div>
        </div>
      </button>

      <div class="em-option em-option--static">
        <div class="em-option-icon">!sa</div>
        <div class="em-option-body">
          <div class="em-option-title">Roll20 — ChatSetAttr</div>
          <div class="em-option-desc">One-paste chat command that fills the sheet's stats. Needs the free ChatSetAttr script (Pro game).</div>
          <div class="em-option-actions">
            <button class="em-action" :disabled="busy !== null" @click="doRoll20SetAttr">Download</button>
            <button
              class="em-action"
              :class="{ 'em-action--done': copied === 'setattr', 'em-action--failed': copyFailed === 'setattr' }"
              :disabled="busy !== null"
              @click="runCopy('setattr', copyRoll20ChatSetAttr)"
            >{{ copyLabel('setattr') }}</button>
          </div>
          <div v-if="copyFailed === 'setattr'" class="em-option-warn">
            Clipboard blocked by the browser — use Download instead.
          </div>
        </div>
      </div>

      <button class="em-option" @click="doFoundry">
        <div class="em-option-icon">&#x2694;</div>
        <div class="em-option-body">
          <div class="em-option-title">Foundry VTT</div>
          <div class="em-option-desc">JSON actor data for the Foundry VTT 4e system (EndlesNights dnd4e).</div>
        </div>
      </button>

      <button class="em-option" @click="doHeroicJson">
        <div class="em-option-icon">{ }</div>
        <div class="em-option-body">
          <div class="em-option-title">Heroic4e JSON</div>
          <div class="em-option-desc">Full character snapshot. Import back via the Import button on the Character Builder, or use as a clean data format.</div>
        </div>
      </button>
    </div>

    <template #footer>
      <span class="em-footer-text">Exports use your current character build data.</span>
    </template>
  </ModalBase>
</template>

<style scoped>
.em-options { padding: 8px 12px; display: flex; flex-direction: column; gap: 4px; }

.em-option {
  display: flex; align-items: flex-start; gap: 12px;
  padding: 12px; border-radius: var(--border-radius);
  background: none; border: 1px solid transparent;
  cursor: pointer; text-align: left; width: 100%;
  color: var(--text-primary); font: inherit;
}
.em-option:hover {
  background: var(--bg-hover); border-color: var(--border-primary);
}
/* Rows with their own buttons aren't clickable themselves. */
.em-option--static { cursor: default; }
.em-option--static:hover { background: none; border-color: transparent; }

.em-option-icon {
  width: 36px; height: 36px; display: flex; align-items: center; justify-content: center;
  background: var(--bg-surface); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius); font-size: var(--text-lg); flex-shrink: 0;
  color: var(--text-secondary);
}

.em-option-body { flex: 1; min-width: 0; }
.em-option-title { font-weight: 600; font-size: var(--text-sm); margin-bottom: 2px; }
.em-option-desc { font-size: var(--text-2xs); color: var(--text-muted); line-height: 1.4; }

.em-option-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.em-action {
  font: inherit; font-size: var(--text-2xs); font-weight: 600;
  padding: 5px 10px; min-height: 28px;
  border-radius: var(--border-radius-sm);
  border: 1px solid var(--border-primary);
  background: var(--bg-surface);
  color: var(--text-secondary);
  cursor: pointer;
}
.em-action:hover:not(:disabled) { background: var(--bg-hover); color: var(--text-primary); }
.em-action:disabled { opacity: 0.5; cursor: progress; }
.em-action--done { color: var(--accent-green); border-color: rgba(91,189,114,0.45); }
.em-action--failed { color: var(--accent-red); border-color: rgba(217,91,91,0.45); }
.em-option-warn { margin-top: 6px; font-size: var(--text-2xs); color: var(--accent-red); }

.em-footer-text {
  font-size: var(--text-2xs); color: var(--text-muted); text-align: center;
  width: 100%;
}
</style>
