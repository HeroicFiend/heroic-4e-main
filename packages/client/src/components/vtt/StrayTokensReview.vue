<script setup lang="ts">
/**
 * 0.8.367 (the 0.8.366 owed item): the one-time review of tokens from before maps kept their own tokens
 * (utils/strayTokens). Each row: the token's name, what it is, whether the players see it, the map it was put on, and
 * when it last changed; the DM keeps it there, moves it to another map, or removes it. "Remove all that are not heroes"
 * sets every other row to remove; a hero's token is removed only when the DM picks Remove on that hero's own row, and
 * is asked once more by name. "Not now" closes it; the Maps menu opens it again.
 */
import { ref, computed, watch } from 'vue';
import ModalBase from '../ui/ModalBase.vue';
import UiButton from '../ui/UiButton.vue';
import { confirmDialog } from '../../composables/useConfirmDialog.js';
import {
  strayKind, STRAY_KIND_LABEL, removeAllButHeroes, heroesToRemove, type StrayChoice,
} from '../../utils/strayTokens.js';
import type { MapToken } from '../../engine/types.js';

const props = defineProps<{
  open: boolean;
  tokens: MapToken[];
  maps: Array<{ id: string; name: string }>;
}>();
const emit = defineEmits<{
  (e: 'not-now'): void;
  (e: 'apply', choices: Record<string, StrayChoice>): void;
}>();

const choices = ref<Record<string, StrayChoice>>({});
watch(() => props.tokens.map(t => t.id).join(','), () => {
  const next: Record<string, StrayChoice> = {};
  for (const t of props.tokens) next[t.id] = choices.value[t.id] ?? { do: 'keep' };
  choices.value = next;
}, { immediate: true });

const mapName = (id: string | null | undefined) => props.maps.find(m => m.id === id)?.name ?? 'a map';
const onMaps = computed(() => [...new Set(props.tokens.map(t => t.mapId))].map(mapName));
function choiceValue(id: string): string {
  const c = choices.value[id];
  return !c || c.do === 'keep' ? 'keep' : c.do === 'remove' ? 'remove' : `move:${c.mapId}`;
}
function setChoice(id: string, v: string): void {
  choices.value = { ...choices.value, [id]: v === 'remove' ? { do: 'remove' } : v.startsWith('move:') ? { do: 'move', mapId: v.slice(5) } : { do: 'keep' } };
}
function removeOthers(): void {
  choices.value = removeAllButHeroes(props.tokens, choices.value);
}
const counts = computed(() => {
  const c = { keep: 0, move: 0, remove: 0 };
  for (const t of props.tokens) c[choices.value[t.id]?.do ?? 'keep'] += 1;
  return c;
});
async function apply(): Promise<void> {
  const heroes = heroesToRemove(props.tokens, choices.value);
  if (heroes.length) {
    const names = heroes.map(h => h.name).join(', ');
    const ok = await confirmDialog({
      title: `Remove ${heroes.length === 1 ? 'a hero\'s token' : `${heroes.length} heroes' tokens`}?`,
      message: `${names} — the token${heroes.length === 1 ? '' : 's'} on the map go${heroes.length === 1 ? 'es' : ''}; the character${heroes.length === 1 ? '' : 's'} and their sheets stay. You can place a hero again from Add to the map.`,
      confirmLabel: heroes.length === 1 ? `Remove ${heroes[0].name}'s token` : 'Remove these tokens',
    });
    if (!ok) return;
  }
  emit('apply', { ...choices.value });
}
</script>

<template>
  <ModalBase
    :open="open" size="lg" :title="`These ${tokens.length} token${tokens.length === 1 ? ' was' : 's were'} on the table before maps kept their own tokens`"
    @update:open="(v: boolean) => { if (!v) emit('not-now'); }"
  >
    <div class="str" data-testid="stray-review">
      <p class="str__why">
        Until version 0.8.366 a campaign's tokens were one pile shared by all its maps. When the table was first opened
        after that, each of these was put on the map the table was on ({{ onMaps.join(', ') }}). Say where each belongs.
        Nothing changes until you press <b>Do it</b>.
      </p>
      <div class="str__bulk">
        <UiButton size="sm" variant="secondary" data-testid="stray-remove-others" @click="removeOthers">Remove all that are not heroes</UiButton>
        <span class="str__counts">{{ counts.keep }} kept · {{ counts.move }} moved · {{ counts.remove }} removed</span>
      </div>
      <table class="str__table">
        <thead><tr><th>Token</th><th>What</th><th>On</th><th>Where it belongs</th></tr></thead>
        <tbody>
          <tr v-for="t in tokens" :key="t.id" :data-testid="`stray-row-${t.id}`">
            <td>{{ t.name || '(no name)' }}<span v-if="t.hidden" class="str__tag">hidden</span></td>
            <td>{{ STRAY_KIND_LABEL[strayKind(t)] }}</td>
            <td>{{ mapName(t.mapId) }}</td>
            <td>
              <select :value="choiceValue(t.id)" class="str__select" :data-testid="`stray-choice-${t.id}`" :aria-label="`Where ${t.name} belongs`" @change="setChoice(t.id, ($event.target as HTMLSelectElement).value)">
                <option value="keep">Keep on {{ mapName(t.mapId) }}</option>
                <option v-for="m in maps.filter(x => x.id !== t.mapId)" :key="m.id" :value="`move:${m.id}`">Move to {{ m.name }}</option>
                <option value="remove">{{ t.characterId ? `Remove ${t.name}'s token` : 'Remove' }}</option>
              </select>
            </td>
          </tr>
        </tbody>
      </table>
      <p class="str__note">A hero's token is removed only if you choose that on the hero's own row (and say yes once more). A token moved to another map keeps its square there; drag it where it belongs when that map is up.</p>
    </div>
    <template #footer>
      <UiButton variant="secondary" data-testid="stray-not-now" @click="emit('not-now')">Not now</UiButton>
      <UiButton variant="primary" data-testid="stray-apply" @click="apply">Do it</UiButton>
    </template>
  </ModalBase>
</template>

<style scoped>
.str__why { margin: 0 0 10px; font-size: 0.9rem; }
.str__bulk { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; flex-wrap: wrap; }
.str__counts { font-size: 0.85rem; opacity: 0.8; }
.str__table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
.str__table th, .str__table td { text-align: left; padding: 4px 6px; border-bottom: 1px solid var(--border-color, #333); vertical-align: middle; }
.str__select { padding: 3px 4px; border-radius: 4px; background: var(--bg-surface, #1c1c22); color: inherit; border: 1px solid var(--border-color, #444); max-width: 220px; }
.str__tag { margin-left: 6px; font-size: 0.75rem; opacity: 0.7; border: 1px solid currentColor; border-radius: 3px; padding: 0 3px; }
.str__note { font-size: 0.8rem; opacity: 0.8; margin: 8px 0 0; }
</style>
