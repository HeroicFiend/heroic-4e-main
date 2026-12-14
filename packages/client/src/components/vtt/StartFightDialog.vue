<script setup lang="ts">
/**
 * Update 2 (W1-FIGHT): "Start a fight" — the one place a DM chooses how the fight on the map is run. Until now the
 * engine sat behind a gear button inside the Encounters panel (one table has used it since it shipped) and a fight by
 * hand began from a Roll Initiative entry in a right-click menu.
 *
 *   Let the table run the rules   the recommended way: initiative, turns, hit points, conditions and every attack
 *                                 are worked out; players use their own powers. The monsters are the DM's, or — new
 *                                 in 0.8.356 (C1) — the table's: a table of one has nobody else to play them;
 *   Run it by hand                initiative is rolled for the monsters and tracked — everything else is the table's.
 *
 * It says what is on the map before the choice, why the first way cannot start when it cannot, what the first way
 * does not do (C2: said where it starts, not in a hint nobody opened), and where to go when there is no map at all
 * (the Encounter Tracker).
 *
 * 0.8.366 (lane A — a user's group, Dec 10: their first fights were by hand; the first time the DM took the card
 * marked "Recommended" the table ended a turn by itself, kept tokens to their turns and hid the DM's tools, and the game
 * stalled; "it was working fine in our first combat"). Neither way is recommended now: each card says what
 * changes at the table — who may move a token and when, what runs itself, what the DM keeps, and how to get back —
 * and the choice is for this one fight. Nothing starts a fight the table runs except this card.
 */
import { computed, ref } from 'vue';
import { RouterLink } from 'vue-router';
import { Cog, Dices, Hand, ListOrdered, Plus, UserRound, Users } from 'lucide-vue-next';
import ModalBase from '../ui/ModalBase.vue';
import UiChoiceCard from '../ui/UiChoiceCard.vue';
import UiButton from '../ui/UiButton.vue';
import UiEmptyState from '../ui/UiEmptyState.vue';
import { fightReadinessLine, TABLE_RULES_LIMITS } from '../../utils/startFight.js';
import { defaultMonstersBy, MONSTERS_BY_KEY, type MonstersBy } from '../../proving/tableSetup.js';

const props = defineProps<{
  open: boolean;
  /** What the engine found on this floor, and why it cannot start (empty = it can). */
  readiness: { heroes: number; monsters: number; allies: number; reasons: string[] };
  /** Creatures on the map that have no stat block (a by-hand fight can still track them). */
  plainTokens: number;
  starting: boolean;
  lastError: string | null;
  /** Nobody but the DM has a character on the map: the monsters open on "The table". */
  solo?: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void;
  (e: 'engine', monstersBy: MonstersBy): void;
  (e: 'by-hand'): void;
  (e: 'add'): void;
}>();

const nobody = computed(() => props.readiness.heroes + props.readiness.monsters + props.readiness.allies + props.plainTokens === 0);
const line = computed(() => fightReadinessLine(props.readiness, props.plainTokens));
const engineReason = computed(() => props.readiness.reasons.join(' '));

function remembered(): string | null {
  try { return localStorage.getItem(MONSTERS_BY_KEY); } catch { return null; }
}
const monstersBy = ref<MonstersBy>(defaultMonstersBy(remembered(), !!props.solo));
function setMonstersBy(v: MonstersBy): void {
  monstersBy.value = v;
  try { localStorage.setItem(MONSTERS_BY_KEY, v); } catch { /* it is asked again next time */ }
}
const monstersHint = computed(() => (monstersBy.value === 'table'
  ? 'The table moves and attacks for every monster on its turn. You can take any one back, or all of them, in the Monsters panel.'
  : 'On a monster\'s turn its cards are in the Monsters panel and you drag its token to move it. Any one can be handed to the table there.'));
</script>

<template>
  <ModalBase :open="open" title="Start a fight" size="md" @update:open="emit('update:open', $event)">
    <div class="sf" data-testid="start-fight">
      <UiEmptyState
        v-if="nobody" compact :icon="Users" title="Nobody is on the map yet"
        text="Add the party and the monsters first. A fight needs at least one of each to be worth rolling for."
      >
        <UiButton variant="primary" :icon="Plus" data-testid="sf-add" @click="emit('add')">Add to the map</UiButton>
      </UiEmptyState>

      <template v-else>
        <p class="sf__line" data-testid="sf-line">{{ line }} Choose how this fight is run — it is for this fight only.</p>
        <div class="sf__choices">
          <div class="sf__group">
            <UiChoiceCard
              :icon="Cog"
              title="Let the table run the rules"
              text="The table works out initiative, hit points, conditions and every attack, and keeps turn order: a creature moves and acts on its own turn, by the rules. Players play their characters from their own powers; the monsters are yours or the table's (set below). You keep every DM tool and can move, edit, damage, heal or remove any token at any time. End the fight in the Monsters panel to go back to playing by hand; hit points and surges go back to the sheets."
              :disabled="starting || readiness.reasons.length > 0"
              :reason="engineReason"
              data-testid="sf-engine"
              @choose="emit('engine', monstersBy)"
            />
            <div class="sf__monsters" role="radiogroup" aria-label="Who plays the monsters" data-testid="sf-monsters">
              <span class="sf__monsters-label">The monsters are played by</span>
              <div class="sf__seg">
                <button
                  type="button" role="radio" class="sf__segbtn" :class="{ on: monstersBy === 'dm' }" :aria-checked="monstersBy === 'dm'"
                  data-testid="sf-monsters-dm" @click="setMonstersBy('dm')"
                ><UserRound :size="15" :stroke-width="2" aria-hidden="true" /> You</button>
                <button
                  type="button" role="radio" class="sf__segbtn" :class="{ on: monstersBy === 'table' }" :aria-checked="monstersBy === 'table'"
                  data-testid="sf-monsters-table" @click="setMonstersBy('table')"
                ><Dices :size="15" :stroke-width="2" aria-hidden="true" /> The table</button>
              </div>
              <p class="sf__monsters-hint" data-testid="sf-monsters-hint">{{ monstersHint }}</p>
            </div>
            <details class="sf__limits" data-testid="sf-limits">
              <summary>What the table does not do yet</summary>
              <ul>
                <li v-for="l in TABLE_RULES_LIMITS" :key="l">{{ l }}</li>
              </ul>
            </details>
          </div>
          <UiChoiceCard
            :icon="Hand"
            title="Run it by hand"
            text="Initiative is rolled for the monsters and kept in the tracker. Tokens move freely, and attacks, damage and conditions are rolled and applied by you and the players, as at a paper table. The campaign's settings (turn timer, lock to turn) apply as you set them."
            :disabled="starting"
            data-testid="sf-by-hand"
            @choose="emit('by-hand')"
          />
        </div>
        <p v-if="starting" class="sf__busy" role="status"><span class="btn__spinner" aria-hidden="true"></span> Seating the table…</p>
        <p v-if="lastError" class="sf__err" role="alert">{{ lastError }}</p>
      </template>

      <RouterLink class="btn btn--ghost sf__tracker" to="/dm-tools/encounter-tracker" target="_blank" data-testid="sf-tracker">
        <ListOrdered :size="16" :stroke-width="2" aria-hidden="true" />
        <span class="btn__label">No map for this one? Run it on the Encounter Tracker</span>
      </RouterLink>
    </div>
  </ModalBase>
</template>

<style scoped>
.sf { display: flex; flex-direction: column; gap: var(--space-3); }
.sf__line { margin: 0; font-size: var(--text-sm); color: var(--text-secondary); }
.sf__choices { display: flex; flex-direction: column; gap: var(--space-3); }
.sf__group { display: flex; flex-direction: column; gap: var(--space-2); }
.sf__monsters {
  display: grid; grid-template-columns: auto 1fr; align-items: center; gap: var(--space-2) var(--space-3);
  padding: var(--space-2) var(--space-3); border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  background: var(--bg-secondary);
}
.sf__monsters-label { font-size: var(--text-sm); font-weight: 600; }
.sf__seg { display: inline-flex; justify-self: start; border: 1px solid var(--border-primary); border-radius: var(--border-radius); overflow: hidden; }
.sf__segbtn {
  display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 0 var(--space-3);
  background: var(--bg-surface); color: var(--text-secondary); border: 0; font: inherit; font-size: var(--text-sm); font-weight: 600; cursor: pointer;
  transition: background var(--motion-base), color var(--motion-base);
  -webkit-tap-highlight-color: transparent; touch-action: manipulation;
}
.sf__segbtn + .sf__segbtn { border-left: 1px solid var(--border-primary); }
.sf__segbtn:hover { background: var(--bg-hover); color: var(--text-primary); }
.sf__segbtn.on { background: var(--accent-gold); color: var(--accent-ink); }
.sf__segbtn:focus-visible { outline: none; box-shadow: inset 0 0 0 2px var(--text-primary); }
.sf__monsters-hint { grid-column: 1 / -1; margin: 0; font-size: var(--text-sm); line-height: 1.45; color: var(--text-secondary); }
.sf__limits { font-size: var(--text-sm); color: var(--text-secondary); }
.sf__limits summary { cursor: pointer; padding: 4px 0; border-radius: var(--border-radius-sm); }
.sf__limits summary:hover { color: var(--text-primary); }
.sf__limits summary:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.sf__limits ul { margin: 4px 0 0; padding-left: 1.2rem; display: grid; gap: 4px; line-height: 1.45; }
.sf__busy { margin: 0; display: flex; align-items: center; gap: var(--space-2); font-size: var(--text-sm); color: var(--text-secondary); }
.sf__err { margin: 0; font-size: var(--text-sm); color: var(--accent-red); }
.sf__tracker { align-self: flex-start; white-space: normal; text-align: left; height: auto; padding-top: 6px; padding-bottom: 6px; }
@media (pointer: coarse) { .sf__segbtn { min-height: 44px; } .sf__limits summary { padding: 10px 0; } }
@media (max-width: 420px) { .sf__monsters { grid-template-columns: 1fr; } }
@media (prefers-reduced-motion: reduce) { .sf__segbtn { transition: none; } }
</style>
