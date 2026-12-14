<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { useMonsterBuilderStore } from '../../stores/monsterBuilder.js';
import type { MonsterPower, MonsterActionType, MonsterPowerUsage, MonsterAttackType, MonsterDefense } from '@heroic4e/shared';

const props = defineProps<{ power: MonsterPower | null }>();
const emit = defineEmits<{ (e: 'save', power: MonsterPower): void; (e: 'close'): void }>();

const store = useMonsterBuilderStore();

// ── Form state ──────────────────────────────────────────────────────────────

const name = ref(props.power?.name ?? '');
const actionType = ref<MonsterActionType>(props.power?.actionType ?? 'standard');
const usage = ref<MonsterPowerUsage>(props.power?.usage ?? 'at-will');
const rechargeValue = ref(props.power?.rechargeValue ?? 5);
const keywords = ref(props.power?.keywords?.join(', ') ?? '');
const isBasicAttack = ref(props.power?.isBasicAttack ?? false);

// Attack fields
const attackType = ref<MonsterAttackType | ''>(props.power?.attackType ?? '');
const range = ref(props.power?.range ?? '');
const targets = ref(props.power?.targets ?? '');
const attackBonus = ref(props.power?.attackBonus ?? store.suggestedAttackBonus());
const defense = ref<MonsterDefense>(props.power?.defense ?? 'AC');
const hitDamage = ref(props.power?.hitDamage ?? '');
const hitEffect = ref(props.power?.hitEffect ?? '');
const missEffect = ref(props.power?.missEffect ?? '');
// 0.8.340: the MM3 save-progression lines.
const firstFailedSave = ref(props.power?.firstFailedSave ?? '');
const secondFailedSave = ref(props.power?.secondFailedSave ?? '');
const aftereffect = ref(props.power?.aftereffect ?? '');
const effect = ref(props.power?.effect ?? '');

// Triggered fields
const triggerCondition = ref(props.power?.triggerCondition ?? '');
const triggerResponse = ref(props.power?.triggerResponse ?? 'reaction');

// Aura fields
const auraRange = ref(props.power?.auraRange ?? 2);
const auraEffect = ref(props.power?.auraEffect ?? '');

// Sustain
const sustainAction = ref(props.power?.sustainAction ?? undefined);

const isAttack = computed(() => actionType.value !== 'trait' && actionType.value !== 'aura' && attackType.value !== '');
const isTrait = computed(() => actionType.value === 'trait');
const isAura = computed(() => actionType.value === 'aura');
const isTriggered = computed(() => actionType.value === 'triggered');

// Auto-suggest damage when usage changes
const suggestedDamage = computed(() => store.suggestedDamage(usage.value));

// Auto-fill range when attack type changes
watch(attackType, (val) => {
  if (!range.value || range.value === 'Melee 1' || range.value === 'Ranged 10' || range.value === 'Close burst 3' || range.value === 'Area burst 1 within 10') {
    switch (val) {
      case 'melee': range.value = 'Melee 1'; break;
      case 'ranged': range.value = 'Ranged 10'; break;
      case 'close': range.value = 'Close burst 3'; break;
      case 'area': range.value = 'Area burst 1 within 10'; break;
    }
  }
});

function save(): void {
  const power: MonsterPower = {
    id: props.power?.id ?? crypto.randomUUID(),
    name: name.value || 'Unnamed Power',
    actionType: actionType.value,
    usage: usage.value,
    rechargeValue: usage.value === 'recharge' ? rechargeValue.value : undefined,
    keywords: keywords.value.split(',').map(s => s.trim()).filter(Boolean),
    isBasicAttack: isBasicAttack.value,
    attackType: attackType.value || undefined,
    range: range.value || undefined,
    targets: targets.value || undefined,
    attackBonus: isAttack.value ? attackBonus.value : undefined,
    defense: isAttack.value ? defense.value : undefined,
    hitDamage: hitDamage.value || undefined,
    hitEffect: hitEffect.value || undefined,
    missEffect: missEffect.value || undefined,
    firstFailedSave: firstFailedSave.value || undefined,
    secondFailedSave: secondFailedSave.value || undefined,
    aftereffect: aftereffect.value || undefined,
    effect: effect.value || undefined,
    triggerCondition: isTriggered.value ? triggerCondition.value : undefined,
    triggerResponse: isTriggered.value ? triggerResponse.value : undefined,
    auraRange: isAura.value ? auraRange.value : undefined,
    auraEffect: isAura.value ? auraEffect.value : undefined,
    sustainAction: sustainAction.value || undefined,
    sortOrder: props.power?.sortOrder ?? 0,
  };
  emit('save', power);
}

function useSuggestedDamage(): void {
  hitDamage.value = suggestedDamage.value;
}
</script>

<template>
  <Teleport to="body">
    <div class="modal-backdrop" @click.self="$emit('close')">
      <div class="power-modal">
        <div class="modal-header">
          <h3>{{ power ? 'Edit Power' : 'New Power' }}</h3>
          <button class="modal-close" @click="$emit('close')">✕</button>
        </div>

        <div class="modal-body">
          <!-- Name -->
          <div class="field">
            <label>Power Name</label>
            <input v-model="name" class="field-input" placeholder="e.g. Crushing Blow, Mind Blast..." />
          </div>

          <!-- Action Type + Usage row -->
          <div class="field-row">
            <div class="field">
              <label>Action Type</label>
              <select v-model="actionType" class="field-input">
                <option value="standard">Standard</option>
                <option value="move">Move</option>
                <option value="minor">Minor</option>
                <option value="free">Free</option>
                <option value="triggered">Triggered</option>
                <option value="trait">Trait (Passive)</option>
                <option value="aura">Aura</option>
              </select>
            </div>
            <div class="field">
              <label>Usage</label>
              <select v-model="usage" class="field-input">
                <option value="at-will">At-Will</option>
                <option value="encounter">Encounter</option>
                <option value="recharge">Recharge</option>
                <option value="daily">Daily</option>
              </select>
            </div>
            <div v-if="usage === 'recharge'" class="field">
              <label>Recharges on</label>
              <select v-model.number="rechargeValue" class="field-input">
                <option :value="2">2+</option>
                <option :value="3">3+</option>
                <option :value="4">4+</option>
                <option :value="5">5+</option>
                <option :value="6">6</option>
              </select>
            </div>
          </div>

          <!-- Keywords + Basic Attack -->
          <div class="field-row">
            <div class="field" style="flex:2">
              <label>Keywords <span class="hint">(comma-separated)</span></label>
              <input v-model="keywords" class="field-input" placeholder="fire, weapon, implement..." />
            </div>
            <div class="field check-field">
              <label><input type="checkbox" v-model="isBasicAttack" /> Basic Attack</label>
            </div>
          </div>

          <!-- Trait: just description -->
          <template v-if="isTrait">
            <div class="field">
              <label>Description</label>
              <textarea v-model="effect" class="field-textarea" rows="3" placeholder="Describe the passive trait..." />
            </div>
          </template>

          <!-- Aura fields -->
          <template v-if="isAura">
            <div class="field-row">
              <div class="field">
                <label>Aura Range (squares)</label>
                <input v-model.number="auraRange" type="number" min="1" max="10" class="field-input field-input--sm" />
              </div>
            </div>
            <div class="field">
              <label>Aura Effect</label>
              <textarea v-model="auraEffect" class="field-textarea" rows="2" placeholder="Enemies in the aura take -2 to attack rolls..." />
            </div>
          </template>

          <!-- Attack fields (for standard/move/minor/free/triggered) -->
          <template v-if="!isTrait && !isAura">
            <div class="field-row">
              <div class="field">
                <label>Attack Type</label>
                <select v-model="attackType" class="field-input">
                  <option value="">None (utility)</option>
                  <option value="melee">Melee</option>
                  <option value="ranged">Ranged</option>
                  <option value="close">Close</option>
                  <option value="area">Area</option>
                </select>
              </div>
              <div class="field" style="flex:2">
                <label>Range</label>
                <input v-model="range" class="field-input" placeholder="Melee 1, Ranged 10, Close burst 3..." />
              </div>
            </div>

            <template v-if="isAttack">
              <div class="field-row">
                <div class="field">
                  <label>Targets</label>
                  <input v-model="targets" class="field-input" placeholder="One creature, Each enemy in burst..." />
                </div>
              </div>
              <div class="field-row">
                <div class="field">
                  <label>Attack Bonus</label>
                  <input v-model.number="attackBonus" type="number" class="field-input field-input--sm" />
                  <span class="hint">Auto: +{{ store.suggestedAttackBonus() }}</span>
                </div>
                <div class="field">
                  <label>vs Defense</label>
                  <select v-model="defense" class="field-input">
                    <option value="AC">AC</option>
                    <option value="Fortitude">Fortitude</option>
                    <option value="Reflex">Reflex</option>
                    <option value="Will">Will</option>
                  </select>
                </div>
              </div>
              <div class="field">
                <label>
                  Hit Damage
                  <button class="suggest-link" @click="useSuggestedDamage">Use suggested: {{ suggestedDamage }}</button>
                </label>
                <input v-model="hitDamage" class="field-input" placeholder="2d8 + 5 fire damage" />
              </div>
              <div class="field">
                <label>Hit Effect <span class="hint">(conditions, ongoing, etc.)</span></label>
                <textarea v-model="hitEffect" class="field-textarea" rows="2" placeholder="The target is dazed (save ends)..." />
              </div>
              <div class="field">
                <label>Miss Effect <span class="hint">(optional)</span></label>
                <input v-model="missEffect" class="field-input" placeholder="Half damage" />
              </div>
              <!-- 0.8.340 (rIfnIlKMjK16hZ7r8Y0A): the save-progression lines MM3 prints after the Hit. -->
              <div class="field">
                <label>First Failed Saving Throw <span class="hint">(optional)</span></label>
                <input v-model="firstFailedSave" class="field-input" placeholder="The target is immobilized instead of slowed (save ends)." />
              </div>
              <div class="field">
                <label>Second Failed Saving Throw <span class="hint">(optional)</span></label>
                <input v-model="secondFailedSave" class="field-input" placeholder="The target is petrified (no save)." />
              </div>
              <div class="field">
                <label>Aftereffect <span class="hint">(optional)</span></label>
                <input v-model="aftereffect" class="field-input" placeholder="The target is slowed (save ends)." />
              </div>
            </template>

            <!-- Non-attack effect (utility powers) -->
            <div v-if="!isAttack" class="field">
              <label>Effect</label>
              <textarea v-model="effect" class="field-textarea" rows="3" placeholder="Describe the power's effect..." />
            </div>
          </template>

          <!-- Triggered fields -->
          <template v-if="isTriggered">
            <div class="field">
              <label>Trigger Condition</label>
              <input v-model="triggerCondition" class="field-input" placeholder="An enemy leaves an adjacent square without shifting..." />
            </div>
            <div class="field">
              <label>Response Type</label>
              <select v-model="triggerResponse" class="field-input">
                <option value="reaction">Immediate Reaction</option>
                <option value="interrupt">Immediate Interrupt</option>
                <option value="opportunity">Opportunity Action</option>
              </select>
            </div>
          </template>
        </div>

        <div class="modal-actions">
          <button class="action-btn" @click="$emit('close')">Cancel</button>
          <button class="action-btn action-btn--primary" @click="save">
            {{ power ? 'Update Power' : 'Add Power' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.modal-backdrop {
  position: fixed; inset: 0; background: rgba(0,0,0,0.65);
  display: flex; align-items: center; justify-content: center; z-index: 2000;
}
.power-modal {
  background: var(--bg-card, #1e2228);
  border: 1px solid var(--border-color, #333);
  border-radius: var(--border-radius-md);
  width: min(560px, 94vw);
  max-height: 85vh;
  display: flex; flex-direction: column;
  box-shadow: 0 8px 32px rgba(0,0,0,0.5);
}
.modal-header {
  display: flex; align-items: center; justify-content: space-between;
  padding: 14px 18px; border-bottom: 1px solid var(--border-color, #333);
  flex-shrink: 0;
}
.modal-header h3 { margin: 0; font-size: var(--text-lg); }
.modal-close {
  background: none; border: none; color: var(--text-muted, #888);
  cursor: pointer; font-size: var(--text-lg); padding: 2px 6px; border-radius: var(--border-radius-sm);
}

.modal-body { padding: 16px 18px; overflow-y: auto; flex: 1; display: flex; flex-direction: column; gap: 12px; }

.field { display: flex; flex-direction: column; gap: 3px; }
.field label {
  font-size: var(--text-xs); font-weight: 600; text-transform: uppercase;
  letter-spacing: 0.04em; color: var(--text-muted, #888);
  display: flex; align-items: center; gap: 6px;
}
.field-input {
  background: var(--bg-surface, #191c22); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius); color: var(--text-primary, #e8e8e8);
  padding: 6px 10px; font-size: var(--text-base);
}
.field-input--sm { width: 72px; text-align: center; }
.field-textarea {
  background: var(--bg-surface, #191c22); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius); color: var(--text-primary, #e8e8e8);
  padding: 6px 10px; font-size: var(--text-sm); resize: vertical; font-family: inherit;
}
.field-row { display: flex; gap: 10px; }
.field-row .field { flex: 1; }
.hint { font-weight: 400; text-transform: none; letter-spacing: 0; color: var(--text-muted, #666); font-size: var(--text-2xs); }
.check-field { justify-content: flex-end; }
.check-field label {
  display: flex; align-items: center; gap: 6px; cursor: pointer;
  text-transform: none; letter-spacing: 0; font-weight: 500;
}
.check-field input { accent-color: var(--accent, #7b5ea7); }

.suggest-link {
  background: none; border: none; color: var(--accent-light, #9e7fcb);
  font-size: var(--text-3xs); cursor: pointer; text-decoration: underline;
  text-transform: none; letter-spacing: 0; font-weight: 400;
}

.modal-actions {
  display: flex; gap: 8px; padding: 12px 18px; justify-content: flex-end;
  border-top: 1px solid var(--border-color, #333); flex-shrink: 0;
}
.action-btn {
  padding: 6px 18px; border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius); background: none; color: var(--text-secondary, #aaa);
  font-size: var(--text-base); cursor: pointer;
}
.action-btn:hover { background: var(--bg-hover, #252830); }
.action-btn--primary { background: var(--accent, #7b5ea7); border-color: var(--accent, #7b5ea7); color: #fff; }
.action-btn--primary:hover { background: var(--accent-light, #9e7fcb); }
</style>
