<script setup lang="ts">
/**
 * KeybindingsModal — rebind VTT shortcuts.
 *
 * Click a key chip, press the new key; changes save to localStorage and
 * apply immediately (the keybindings composable listens for the change
 * event). Reset restores defaults.
 */
import { ref } from 'vue';
import {
  DEFAULT_VTT_KEYBINDINGS, VTT_ACTION_LABELS, loadVttKeybindings,
  saveVttKeybindings, type VttAction,
} from '../../composables/useVttKeybindings.js';

defineProps<{
  modelValue: boolean;
  /** Proving Grounds run: swap the DM fight guide for the published
   *  dungeon doctrine (the dungeon is the DM; players get the rules of
   *  engagement instead of table-management steps). */
  proving?: boolean;
}>();
const emit = defineEmits<{ (e: 'update:modelValue', v: boolean): void }>();

const bindings = ref<Record<VttAction, string[]>>(loadVttKeybindings());
const listening = ref<VttAction | null>(null);

function startListen(action: VttAction): void {
  listening.value = action;
  const handler = (e: KeyboardEvent) => {
    e.preventDefault();
    e.stopPropagation();
    window.removeEventListener('keydown', handler, true);
    if (e.key !== 'Escape') {
      bindings.value = { ...bindings.value, [action]: [e.key.length === 1 ? e.key.toLowerCase() : e.key] };
      saveVttKeybindings(bindings.value);
    }
    listening.value = null;
  };
  window.addEventListener('keydown', handler, true);
}

function reset(): void {
  bindings.value = { ...DEFAULT_VTT_KEYBINDINGS };
  saveVttKeybindings(bindings.value);
}

function keyLabel(k: string): string {
  if (k === ' ') return 'Space';
  if (k.startsWith('Arrow')) return k.slice(5) + ' arrow';
  return k.length === 1 ? k.toUpperCase() : k;
}

const actions = Object.keys(VTT_ACTION_LABELS) as VttAction[];
</script>

<template>
  <Teleport to="body">
    <div v-if="modelValue" class="kb-backdrop" @click.self="emit('update:modelValue', false)">
      <div class="kb-modal" role="dialog" aria-label="VTT help and keyboard shortcuts">
        <div class="kb-header">
          <h3>VTT Help</h3>
          <button class="kb-close" @click="emit('update:modelValue', false)">✕</button>
        </div>

        <!-- Proving runs: the published dungeon doctrine — how the
             monsters decide, and the rules that bind both sides. -->
        <div v-if="proving" class="kb-guide">
          <h4>How the dungeon fights</h4>
          <p class="kb-note">Monsters play their <b>roles</b>: brutes wade in, artillery keeps its distance, skirmishers hunt flanks, lurkers strike the isolated, controllers look for a clump, soldiers punish anyone ignoring their mark. They spend their best powers first, <b>charge</b> when it closes the distance (+1 to hit), use minor-action attacks and leader heals when their statblock has them, and roll recharges in the open. Their choices are scripted and seeded — the same run plays out the same way, and the Report button captures it all.</p>
          <h4>The rules bind both sides</h4>
          <p class="kb-note">The engine rules every move: your pool is your <b>speed</b>; while you drag, the path tints by cost and the strip reads it back ("5 squares · 2 difficult · double move · provokes: Orc"); a longer walk asks before spending your standard action on a <b>double move</b>; a <b>shift</b> (press Shift on your action list, or pick it on the strip's Move menu, then drag one square) never provokes, and a one-square walk out of an enemy's reach asks whether you meant to shift. Leaving a monster's reach any other way gives it a real opportunity attack — and a monster that provokes offers <b>you</b> the same swing. When immediate powers of yours could answer what just happened, one <b>decision banner</b> lists every legal one; the window follows your pace (Relaxed 13 s, Normal 8 s, Brisk 5 s, plus your "reaction windows" preference): <b>Hold</b> freezes the clock while you read, <b>No reaction</b> lets it pass. When a hit pushes or slides something and the choice is yours, the candidate squares light up on the map — tap one. Saving throws, death saves and recharges roll themselves and show in the log.</p>
          <p class="kb-note">The Actor panel offers the verbs the rules allow right now: <b>Bull rush</b> and <b>Grab</b> an adjacent enemy (Strength vs Fortitude / Reflex; drag your hero afterwards to bring a grabbed creature along at half speed), <b>Hide</b> at the end of a move when you have cover or concealment (the DC is on the button), <b>Drop prone</b>, <b>Delay</b>, <b>Aid</b> an ally, and <b>Ready an action</b> (pick a trigger, then a power). The status strip's movement mode adds <b>Squeeze</b> for tight gaps; a straight drag across a pit offers a <b>jump</b> (Athletics).</p>
          <h4>Fair play, guaranteed</h4>
          <p class="kb-note">Against a party of one or two, the dungeon never stacks stun or dominate on a hero already locked down. Rooms hold their posts until first contact — nothing attacks out of darkness you have never seen. If nobody draws blood for four straight rounds the dungeon escalates (+2 to hit and damage each round until someone does). <b>Retreat</b> on the run HUD ends the run honestly, keeping the rooms you cleared.</p>
        </div>

        <!-- The mental map a user asked for: how panels and the fight flow
             fit together, before the keybind list. -->
        <div v-else class="kb-guide">
          <h4>Running a fight</h4>
          <ol class="kb-flow">
            <li><b>Encounter panel</b> places a saved encounter's monsters as tokens (or drop monsters in one at a time).</li>
            <li><b>Tokens panel → <UiGlyph name="zap" /> Roll all</b> rolls initiative for every monster on the map; each monster's statblock also has <b>Add to Initiative</b>. Players tap <b><UiGlyph name="zap" /> Roll initiative</b> in the Init panel — it lands in the DM's tracker automatically.</li>
            <li><b>Init panel → Start</b> locks the order and begins round 1. <b>Next <UiGlyph name="play" /></b> advances turns; <b>End</b> closes the fight and offers XP.</li>
          </ol>
          <h4>Panels</h4>
          <p class="kb-note">Toolbar buttons toggle side panels. <UiGlyph name="pin" /> pins one so opening others never replaces it; ✕ closes it. Wider screens hold more panels at once. Pan the map with middle-mouse drag or the pan tool; scroll to zoom.</p>
        </div>

        <h4 class="kb-subhead">Keyboard Shortcuts</h4>
        <p class="kb-hint">Click a key to rebind it, then press the new key. Esc cancels.</p>
        <div class="kb-list">
          <div v-for="a in actions" :key="a" class="kb-row">
            <span class="kb-label">{{ VTT_ACTION_LABELS[a] }}</span>
            <button
              class="kb-key"
              :class="{ listening: listening === a }"
              @click="startListen(a)"
            >
              {{ listening === a ? 'press a key…' : bindings[a].map(keyLabel).join(' / ') }}
            </button>
          </div>
        </div>
        <div class="kb-footer">
          <button class="kb-reset" @click="reset">Reset to defaults</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.kb-backdrop {
  position: fixed; inset: 0; background: rgba(0,0,0,0.7);
  display: flex; align-items: center; justify-content: center; z-index: 2000;
}
.kb-modal {
  background: var(--bg-card, #1c1c1c);
  border: 1px solid var(--border-color, #2e2e2e);
  border-radius: var(--border-radius-md);
  /* S9 (C13, vHKYXxsn): the proving guide is a page of prose — at 420px it was a column too narrow to read,
     and the shortcut list underneath scrolled inside an already-scrolling card. One width for reading, one
     scroll for the whole card. */
  width: min(640px, 92vw);
  max-height: 84vh;
  display: flex; flex-direction: column;
  /* The proving guide is long: the whole card scrolls (2026-09-02:
     the help ran off the screen with no way to scroll). */
  overflow-y: auto;
  box-shadow: 0 8px 32px rgba(0,0,0,0.5);
}
.kb-header {
  position: sticky; top: 0; z-index: 1; background: var(--bg-card, #1c1c1c);
  display: flex; justify-content: space-between; align-items: center;
  padding: 12px 16px; border-bottom: 1px solid var(--border-subtle, #242424);
}
.kb-header h3 { margin: 0; font-size: var(--text-lg); color: var(--text-primary, #e8e6e1); }
.kb-close {
  background: none; border: none; color: var(--text-muted, #a2a2a0);
  font-size: var(--text-lg); cursor: pointer;
}
.kb-hint { margin: 8px 16px 4px; font-size: var(--text-2xs); color: var(--text-muted, #a2a2a0); }
.kb-guide { padding: 10px 16px 4px; border-bottom: 1px solid var(--border-primary, #2a2d35); }
.kb-guide h4, .kb-subhead {
  margin: 6px 0 4px; font-size: var(--text-xs); font-weight: 700;
  text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted, #a2a2a0);
}
.kb-subhead { margin: 10px 16px 0; }
.kb-flow { margin: 0 0 8px; padding-left: 18px; font-size: var(--text-sm); line-height: 1.5; color: var(--text-secondary, #c8cad2); }
.kb-flow li { margin-bottom: 4px; }
.kb-flow b, .kb-note b { color: var(--accent, #c4a35a); }
.kb-note { margin: 0 0 8px; font-size: var(--text-xs); line-height: 1.5; color: var(--text-secondary, #c8cad2); }
.kb-list { padding: 4px 8px; }
.kb-row {
  display: flex; justify-content: space-between; align-items: center;
  padding: 5px 8px; border-radius: var(--border-radius);
}
.kb-row:hover { background: var(--bg-hover, #2a2a2a); }
.kb-label { font-size: var(--text-sm); color: var(--text-secondary, #cbcbc9); }
.kb-key {
  min-width: 90px; padding: 3px 10px;
  background: var(--bg-primary, #111);
  border: 1px solid var(--border-color, #2e2e2e); border-radius: var(--border-radius);
  color: var(--text-primary, #e8e6e1); font-size: var(--text-xs); font-weight: 600;
  cursor: pointer; font-family: 'JetBrains Mono', monospace;
}
.kb-key:hover { border-color: var(--accent, #c4a35a); }
.kb-key.listening { border-color: var(--accent, #c4a35a); color: var(--accent, #c4a35a); }
.kb-footer { padding: 10px 16px; border-top: 1px solid var(--border-subtle, #242424); }
.kb-reset {
  background: none; border: 1px solid var(--border-color, #2e2e2e); border-radius: var(--border-radius);
  color: var(--text-secondary, #cbcbc9); font-size: var(--text-xs); padding: 4px 12px; cursor: pointer;
}
.kb-reset:hover { border-color: var(--accent, #c4a35a); }
</style>
