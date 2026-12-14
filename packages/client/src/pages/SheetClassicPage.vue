<script setup lang="ts">
/**
 * Classic Reference sheet layout.
 * Familiar stat-block grouping inspired by traditional 4e layouts.
 * Original design — not a copy of any copyrighted sheet.
 * Optimized for recognition and print-like structure.
 */
import { computed } from 'vue';
import { useSheetData } from '../composables/useSheetData.js';
import SheetBiography from '../components/sheet/SheetBiography.vue';
import { biographyIsEmpty } from '../utils/biography.js';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import PowerCardV3 from '../components/cards/PowerCardV3.vue';
import EntryDetailModal from '../components/common/EntryDetailModal.vue';
import { useEntryModal } from '../composables/useEntryModal.js';
import { useEquipment } from '../composables/useEquipment.js';
import { useSheetPowerCards } from '../composables/useSheetPowerCards.js';
import { useSheetGroupCollapse } from '../composables/useSheetGroupCollapse.js';
import { BASIC_ACTIONS_GROUP } from '../utils/basicActions.js';
import SituationToggles from '../components/sheet/SituationToggles.vue';
import SheetFeaturesGroup from '../components/sheet/SheetFeaturesGroup.vue';
import { useSheetFeatures, SHEET_FEATURES_GROUP } from '../composables/useSheetFeatures.js';
import InventoryPanel from '../components/sheet/InventoryPanel.vue';
import HomebrewRuleNotes from '../components/sheet/HomebrewRuleNotes.vue';
import { usePreferencesStore } from '../stores/preferences.js';

const v3Store = useBuilderV3Store();
const sheet = useSheetData();
// 0.8.363 (qfGa8GHw): the biography box, shown once the character has any of it.
const bioShown = computed(() => !biographyIsEmpty(sheet.biography.value) || sheet.biography.value.backgroundElements.length > 0);
const prefs = usePreferencesStore();
const { equipSlot, unequipSlot } = useEquipment();
const { entryStack, currentEntry, openEntry, onModalNavigate, onModalBack, closeModal } = useEntryModal();

// Same card pipeline as the main layout: computed attack/damage numbers,
// feat reminders, companion powers, Feature-group remap. Its entry details
// give the inventory each item's printed Weight.
const { computedPowers, buildPowerCard, displayPowerGroups, entryDetailMap } = useSheetPowerCards();

// 0.8.363 (mKZD36FJ): "Basic Actions" starts collapsed and remembers being opened.
const { collapsedGroups, toggleGroup } = useSheetGroupCollapse();
// 0.8.363 (T2 item 4 — rwRO9d6l, sTxamgem): the table's Features group, read-only (composables/useSheetFeatures).
const { features: sheetFeatures } = useSheetFeatures({ powerNames: () => Object.values(displayPowerGroups.value).flat().map(p => p.name) });
</script>

<template>
  <div class="classic-sheet" v-if="sheet.identity.value.race || sheet.identity.value.class">
    <!-- Title block -->
    <div class="cs-title-block">
      <div class="cs-name-line">
        <h1 class="cs-name entry-title">{{ sheet.identity.value.name }}</h1>
        <span class="cs-level-badge">Level {{ sheet.identity.value.level }} <span :class="`tier-${sheet.identity.value.tier}`">{{ sheet.identity.value.tier }}</span></span>
      </div>
      <div class="cs-identity-line">
        {{ sheet.identity.value.race }} {{ sheet.identity.value.class }}
        <template v-if="sheet.identity.value.theme"> · {{ sheet.identity.value.theme }}</template>
        <template v-if="sheet.identity.value.deity"> · {{ sheet.identity.value.deity }}</template>
        <template v-if="sheet.identity.value.alignment"> · <span class="cs-alignment">{{ sheet.identity.value.alignment }}</span></template>
        <template v-if="sheet.identity.value.paragonPath"> · {{ sheet.identity.value.paragonPath }}</template>
        <template v-if="sheet.identity.value.epicDestiny"> · {{ sheet.identity.value.epicDestiny }}</template>
        <template v-if="sheet.identity.value.languages?.length"> · {{ sheet.identity.value.languages.join(', ') }}</template>
        <span v-if="sheet.identity.value.supportLevel==='essentials'" class="chip support-essentials">Essentials</span>
        <span v-else-if="sheet.identity.value.supportLevel==='partial'" class="chip support-partial">Partial Support</span>
      </div>
      <div v-if="sheet.identity.value.themeDesc" class="cs-theme-desc">{{ sheet.identity.value.themeDesc }}</div>
      <div v-if="sheet.identity.value.backgroundBenefit" class="cs-bg-benefit"><strong>Background:</strong> {{ sheet.identity.value.backgroundBenefit }}</div>
    </div>

    <hr class="gold-rule" aria-hidden="true" />

    <!-- Two-column main area -->
    <div class="cs-columns">
      <!-- LEFT: combat + defenses + abilities -->
      <div class="cs-left">
        <!-- HP Block -->
        <div class="cs-box cs-hp-box">
          <div class="cs-box-title">Hit Points</div>
          <div class="cs-hp-grid">
            <div class="cs-hp-main">
              <span class="cs-hp-val">{{ sheet.combat.value.hp }}</span>
              <span class="cs-hp-label">Maximum HP</span>
            </div>
            <div class="cs-hp-secondary">
              <div>Bloodied: <strong>{{ sheet.combat.value.bloodied }}</strong></div>
              <div>Surge Value: <strong>{{ sheet.combat.value.surgeValue }}</strong></div>
              <div>Surges/Day: <strong>{{ sheet.combat.value.surges }}</strong></div>
            </div>
          </div>
        </div>

        <!-- Defenses block -->
        <div class="cs-box">
          <div class="cs-box-title">Defenses</div>
          <div class="cs-def-grid">
            <div class="cs-def"><span class="cs-def-val">{{ sheet.combat.value.ac }}</span><span class="cs-def-name">AC</span></div>
            <div class="cs-def"><span class="cs-def-val">{{ sheet.combat.value.fort }}</span><span class="cs-def-name">Fortitude</span></div>
            <div class="cs-def"><span class="cs-def-val">{{ sheet.combat.value.ref }}</span><span class="cs-def-name">Reflex</span></div>
            <div class="cs-def"><span class="cs-def-val">{{ sheet.combat.value.will }}</span><span class="cs-def-name">Will</span></div>
          </div>
          <div class="cs-armor-line">Armor: {{ sheet.combat.value.armorName }}</div>
        </div>

        <!-- Ability scores block -->
        <div class="cs-box">
          <div class="cs-box-title">Ability Scores</div>
          <div class="cs-ab-grid">
            <div v-for="a in sheet.abilities.value" :key="a.key" class="cs-ab">
              <span class="cs-ab-name">{{ a.name }}</span>
              <span class="cs-ab-score">{{ a.total }}</span>
              <span class="cs-ab-mod">{{ a.modStr }}</span>
            </div>
          </div>
        </div>

        <!-- Movement / initiative / senses -->
        <div class="cs-box">
          <div class="cs-box-title">Movement & Senses</div>
          <div class="cs-misc-grid">
            <div>Speed: <strong>{{ sheet.combat.value.speed }}</strong></div>
            <div>Initiative: <strong>{{ sheet.combat.value.initiativeStr }}</strong></div>
            <div>Size: <strong>{{ sheet.identity.value.size }}</strong></div>
            <div>Passive Perception: <strong>{{ sheet.passivePerception.value }}</strong></div>
            <div>Passive Insight: <strong>{{ sheet.passiveInsight.value }}</strong></div>
          </div>
        </div>

        <!-- Resistances -->
        <div class="cs-box" v-if="sheet.resistances.value.length">
          <div class="cs-box-title">Resistances</div>
          <div class="cs-resist-list">
            <div v-for="r in sheet.resistances.value" :key="r.kind + r.type" class="cs-resist">
              <span class="cs-resist-type">{{ r.kind === 'vulnerable' ? 'Vulnerable' : 'Resist' }} {{ r.type }}</span>
              <span class="cs-resist-val">{{ r.value }}</span>
            </div>
          </div>
        </div>

        <!-- Skills -->
        <div class="cs-box">
          <div class="cs-box-title">Skills</div>
          <div class="cs-skill-grid">
            <div v-for="s in sheet.skills.value" :key="s.name" class="cs-sk" :class="{trained:s.trained}">
              <span class="cs-sk-mark">{{ s.trained ? '✦' : '' }}</span>
              <span class="cs-sk-name">{{ s.name }}</span>
              <span class="cs-sk-val">{{ s.totalStr }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- RIGHT: powers, feats, features, equipment -->
      <div class="cs-right">
        <!-- Power display toggles: same behavior as the main layout -->
        <div class="cs-power-toolbar" v-if="sheet.powers.value.length">
          <button
            class="cs-toolbar-btn"
            :class="{ active: computedPowers }"
            @click="computedPowers = !computedPowers"
            :title="computedPowers
              ? 'Showing your character\'s numbers (hover a value for the full workup). Click for book text.'
              : 'Show computed attack and damage values from your character'"
          ><UiGlyph :name="computedPowers ? 'zap' : 'book-open'" /> {{ computedPowers ? 'My numbers' : 'Book text' }}</button>
          <SituationToggles v-if="computedPowers" />
          <button
            class="cs-toolbar-btn"
            :class="{ active: prefs.powerCardFeatMode !== 'off' }"
            :title="'Feats that modify a specific power show on its card. Click to cycle: off → name only → full text.'"
            @click="prefs.powerCardFeatMode = prefs.powerCardFeatMode === 'off' ? 'name' : prefs.powerCardFeatMode === 'name' ? 'full' : 'off'"
          >{{ prefs.powerCardFeatMode === 'off' ? '◇ Feats: off' : prefs.powerCardFeatMode === 'name' ? '◈ Feats: names' : '◆ Feats: full' }}</button>
        </div>
        <!-- Powers by usage -->
        <div class="cs-box" v-for="(group, usage) in displayPowerGroups" :key="usage">
          <template v-if="group.length > 0">
            <div class="cs-box-title cs-power-title cs-power-toggle" :class="'cs-pw-'+String(usage).toLowerCase().replace(/[^a-z]/g,'')" @click="toggleGroup(String(usage))">
              <span class="cs-toggle-arrow">{{ collapsedGroups.has(String(usage)) ? '▸' : '▾' }}</span>
              {{ String(usage) === BASIC_ACTIONS_GROUP ? usage : `${usage} Powers` }}
              <span class="cs-power-count">{{ group.length }}</span>
            </div>
            <div v-if="!collapsedGroups.has(String(usage))" class="cs-power-list">
              <PowerCardV3 v-for="p in group" :key="p.id" :power="buildPowerCard(p)" />
            </div>
          </template>
        </div>
        <div v-if="sheetFeatures.length" class="cs-box">
          <SheetFeaturesGroup variant="classic" :features="sheetFeatures" :collapsed="collapsedGroups.has(SHEET_FEATURES_GROUP)" @toggle="toggleGroup(SHEET_FEATURES_GROUP)" />
        </div>

        <hr class="gold-rule" aria-hidden="true" />

        <!-- Feats -->
        <div class="cs-box">
          <div class="cs-box-title">
            Feats ({{ sheet.slotStatus.value.feats.filled }}/{{ sheet.slotStatus.value.feats.total }})
            <span v-if="sheet.slotStatus.value.feats.granted" class="cs-feat-granted-note">+{{ sheet.slotStatus.value.feats.granted }} granted</span>
          </div>
          <div class="cs-feat-list">
            <button v-for="f in sheet.feats.value.items" :key="f.id || f.name" @click="openEntry(f.id, f.name)" class="cs-feat entry-btn" :class="{ 'cs-feat--granted': f.detail }" :disabled="!f.id">
              {{ f.name }}<span v-if="f.detail" class="cs-feat-tag">{{ f.detail }}</span>
            </button>
          </div>
        </div>

        <!-- Features -->
        <div class="cs-box" v-if="sheet.racialTraits.value.items.length || sheet.classFeatures.value.items.length">
          <div class="cs-box-title">Features & Traits</div>
          <div class="cs-feature-list">
            <button v-for="t in sheet.racialTraits.value.items" :key="t.id" @click="openEntry(t.id, t.name)" class="cs-feature entry-btn">
              <span class="cs-feature-tag">Race</span> {{ t.name }}
            </button>
            <button v-for="f in sheet.classFeatures.value.items" :key="f.id" @click="openEntry(f.id, f.name)" class="cs-feature entry-btn">
              <span class="cs-feature-tag">Class</span> {{ f.name }}
            </button>
          </div>
        </div>

        <!-- 0.8.351 (B-HBW2): homebrew rules the builder does not apply by itself, as on the Responsive sheet. -->
        <HomebrewRuleNotes variant="classic" :notes="sheet.homebrewRuleNotes.value" :refresh="sheet.homebrewRefreshNotes.value" />

        <!-- Paragon Path -->
        <div class="cs-box" v-if="sheet.paragonPath.value">
          <div class="cs-box-title">Paragon Path: {{ sheet.paragonPath.value.label }}</div>
          <div class="cs-feature-list">
            <button v-for="f in sheet.paragonPath.value.items" :key="f.id" @click="openEntry(f.id, f.name)" class="cs-feature entry-btn">
              {{ f.name }} <span v-if="f.detail" class="cs-feature-detail">{{ f.detail }}</span>
            </button>
          </div>
        </div>

        <!-- Epic Destiny -->
        <div class="cs-box" v-if="sheet.epicDestiny.value">
          <div class="cs-box-title">Epic Destiny: {{ sheet.epicDestiny.value.label }}</div>
          <div class="cs-feature-list">
            <button v-for="f in sheet.epicDestiny.value.items" :key="f.id" @click="openEntry(f.id, f.name)" class="cs-feature entry-btn">
              {{ f.name }} <span v-if="f.detail" class="cs-feature-detail">{{ f.detail }}</span>
            </button>
          </div>
        </div>

        <!-- Equipment -->
        <div class="cs-box">
          <div class="cs-box-title">Equipment <span class="cs-gold" title="Gold spent on gear">{{ sheet.totalGold.value.toLocaleString() }} gp spent</span></div>
          <!-- Combat loadout -->
          <div class="cs-loadout">
            <div class="cs-loadout-row">
              <span class="cs-loadout-label">Weapon</span>
              <template v-if="sheet.loadout.value.weapon">
                <button @click="openEntry(sheet.loadout.value.weapon.id, sheet.loadout.value.weapon.name)" class="entry-btn cs-loadout-name">{{ sheet.loadout.value.weapon.name }}</button>
                <button @click="unequipSlot('mainHand')" class="cs-unequip-btn" title="Unequip">×</button>
              </template>
              <span v-else class="cs-loadout-empty">—</span>
            </div>
            <div class="cs-loadout-row">
              <span class="cs-loadout-label">Off-Hand</span>
              <template v-if="sheet.loadout.value.offhand">
                <button @click="openEntry(sheet.loadout.value.offhand.id, sheet.loadout.value.offhand.name)" class="entry-btn cs-loadout-name">{{ sheet.loadout.value.offhand.name }}</button>
                <button @click="unequipSlot('offHand')" class="cs-unequip-btn" title="Unequip">×</button>
              </template>
              <span v-else class="cs-loadout-empty">—</span>
            </div>
            <div class="cs-loadout-row">
              <span class="cs-loadout-label">Armor</span>
              <template v-if="sheet.loadout.value.armor">
                <button @click="openEntry(sheet.loadout.value.armor.id, sheet.loadout.value.armor.name)" class="entry-btn cs-loadout-name">{{ sheet.loadout.value.armor.name }}</button>
                <button @click="unequipSlot('armor')" class="cs-unequip-btn" title="Unequip">×</button>
              </template>
              <span v-else class="cs-loadout-empty">—</span>
            </div>
            <div class="cs-loadout-row">
              <span class="cs-loadout-label">Ammo</span>
              <template v-if="sheet.loadout.value.ammo">
                <button @click="openEntry(sheet.loadout.value.ammo.id, sheet.loadout.value.ammo.name)" class="entry-btn cs-loadout-name">{{ sheet.loadout.value.ammo.name }}</button>
                <button @click="unequipSlot('ammo')" class="cs-unequip-btn" title="Unequip">×</button>
              </template>
              <span v-else class="cs-loadout-empty">—</span>
            </div>
          </div>
          <!-- Inventory — 0.8.327 (sSclOPFjd44LMUl2oEyb): the
               inventory on the Classic layout too (sections, search, sort,
               your order, containers, counts, your own items, carried
               weight). Each equipment row keeps this page's row and buttons. -->
          <InventoryPanel :items="sheet.equipment.value" :fields-for="id => entryDetailMap.get(id)?.fields">
            <template #item="{ e }">
              <div class="cs-equip">
                <button @click="openEntry(e.id, e.name)" class="cs-equip-name entry-btn">{{ e.name }}</button>
                <div class="cs-equip-actions">
                  <button v-if="e.isWeapon" @click="e.equippedAsWeapon ? unequipSlot('mainHand') : equipSlot(e.id, 'mainHand')" class="cs-equip-action-btn" :class="{ active: e.equippedAsWeapon }">{{ e.equippedAsWeapon ? 'Main ✓' : 'Main' }}</button>
                  <button v-if="e.canOffhand" @click="e.equippedAsOffhand ? unequipSlot('offHand') : equipSlot(e.id, 'offHand')" class="cs-equip-action-btn" :class="{ active: e.equippedAsOffhand }">{{ e.equippedAsOffhand ? 'Off-hand ✓' : 'Off-hand' }}</button>
                  <button v-if="e.isArmor" @click="e.equipped ? unequipSlot('armor') : equipSlot(e.id, 'armor')" class="cs-equip-action-btn" :class="{ active: e.equipped }">{{ e.equipped ? 'Worn ✓' : 'Wear' }}</button>
                  <button v-if="e.isAmmo" @click="e.equippedAsAmmo ? unequipSlot('ammo') : equipSlot(e.id, 'ammo')" class="cs-equip-action-btn" :class="{ active: e.equippedAsAmmo }">{{ e.equippedAsAmmo ? 'Ammo ✓' : 'Ammo' }}</button>
                </div>
                <span v-if="e.goldCost" class="cs-equip-cost">{{ e.goldCost.toLocaleString() }} gp</span>
              </div>
            </template>
          </InventoryPanel>
        </div>

        <!-- Proficiencies -->
        <div class="cs-box">
          <div class="cs-box-title">Proficiencies</div>
          <div class="cs-prof-list">
            <div v-if="sheet.proficiencies.value.armor.length"><strong>Armor:</strong> {{ sheet.proficiencies.value.armor.join(', ') }}</div>
            <div v-if="sheet.proficiencies.value.weapons.length"><strong>Weapons:</strong> {{ sheet.proficiencies.value.weapons.join(', ') }}</div>
            <div v-if="sheet.proficiencies.value.implements.length"><strong>Implements:</strong> {{ sheet.proficiencies.value.implements.join(', ') }}</div>
          </div>
        </div>

        <!-- Biography -->
        <div v-if="bioShown" class="cs-box">
          <div class="cs-box-title">Biography</div>
          <SheetBiography :bio="sheet.biography.value" hide-title />
        </div>
      </div>
    </div>

    <div class="cs-footer">
      <router-link to="/builder"><UiGlyph name="pencil" /> Edit in Builder</router-link>
    </div>

    <EntryDetailModal
      :entryId="currentEntry?.id ?? null"
      :entryName="currentEntry?.name"
      :showSelect="false"
      :showBack="entryStack.length > 1"
      @close="closeModal"
      @navigate="onModalNavigate"
      @back="onModalBack"
    />
  </div>
  <div v-else class="cs-empty">
    <p>No character. <router-link to="/builder">Build one</router-link></p>
  </div>
</template>

<style scoped>
.classic-sheet { max-width: 1000px; margin: 0 auto; }

/* Title */
.cs-title-block {
  padding: var(--space-4); margin-bottom: var(--space-3);
  background: var(--bg-secondary); border: 2px solid var(--border-primary);
  border-radius: var(--border-radius);
}
.cs-name-line { display: flex; align-items: baseline; gap: var(--space-3); }
.cs-name { font-size: var(--text-2xl); font-weight: 700; }
.cs-level-badge { font-size: var(--text-sm); color: var(--text-secondary); }
.cs-identity-line { font-size: var(--text-sm); color: var(--text-muted); margin-top: 2px; }
.cs-alignment { color: var(--accent-gold); font-weight: 500; }
.cs-theme-desc { font-size: var(--text-xs); color: var(--text-muted); margin-top: 3px; font-style: italic; }
.cs-bg-benefit { font-size: var(--text-xs); color: var(--text-secondary); margin-top: 2px; }
.support-essentials { background: rgba(91,141,217,0.12); color: var(--accent-blue); font-size: var(--text-3xs); margin-left: var(--space-2); }
.support-partial { background: rgba(196,163,90,0.12); color: var(--accent-gold); font-size: var(--text-3xs); margin-left: var(--space-2); }

/* Columns */
.cs-columns { display: grid; grid-template-columns: 340px minmax(0, 1fr); gap: var(--space-3); }
@media (min-width: 768px) and (max-width: 1023px) {
  .cs-columns {
    grid-template-columns: 280px minmax(0, 1fr);
    gap: var(--space-2);
  }
}
@media (max-width: 767px) { .cs-columns { grid-template-columns: minmax(0, 1fr); } }

/* Boxes */
.cs-box {
  background: var(--bg-secondary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius); padding: var(--space-3);
  margin-bottom: var(--space-3);
}
.cs-box-title {
  font-size: var(--text-2xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em;
  color: var(--text-muted); margin-bottom: var(--space-2);
  padding-bottom: var(--space-1); border-bottom: 2px solid var(--border-primary);
}
.cs-power-toolbar { display: flex; gap: var(--space-2); margin-bottom: var(--space-2); justify-content: flex-end; }
.cs-toolbar-btn {
  padding: 2px 10px; font-size: var(--text-2xs); font-weight: 600;
  background: var(--bg-surface); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm); color: var(--text-muted); cursor: pointer;
}
.cs-toolbar-btn:hover { border-color: var(--accent-blue); }
.cs-toolbar-btn.active { color: var(--accent-gold); border-color: rgba(196,163,90,0.4); }
.cs-power-list { display: flex; flex-direction: column; gap: var(--space-3); }
.cs-power-toggle { cursor: pointer; user-select: none; display: flex; align-items: center; gap: var(--space-1); }
.cs-power-toggle:hover { filter: brightness(1.2); }
.cs-toggle-arrow { font-size: var(--text-3xs); width: 12px; text-align: center; }
.cs-power-count { font-size: var(--text-3xs); opacity: 0.6; margin-left: auto; font-weight: normal; text-transform: none; letter-spacing: 0; }
.cs-pw-atwill { border-bottom-color: var(--power-at-will); color: var(--power-at-will); }
.cs-pw-encounter { border-bottom-color: var(--power-encounter); color: var(--power-encounter); }
.cs-pw-daily { border-bottom-color: var(--power-daily); color: var(--power-daily); }

/* HP block */
.cs-hp-grid { display: flex; gap: var(--space-4); align-items: center; }
.cs-hp-main { display: flex; flex-direction: column; align-items: center; }
.cs-hp-val { font-size: var(--text-3xl); font-weight: 700; line-height: 1; }
.cs-hp-label { font-size: var(--text-3xs); color: var(--text-muted); text-transform: uppercase; }
.cs-hp-secondary { font-size: var(--text-sm); color: var(--text-secondary); }
.cs-hp-secondary strong { color: var(--text-primary); }

/* Defenses */
.cs-def-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: var(--space-2); margin-bottom: var(--space-2); }
.cs-def { display: flex; flex-direction: column; align-items: center; padding: var(--space-2); background: var(--bg-surface); border-radius: var(--border-radius-sm); }
.cs-def-val { font-size: var(--text-2xl); font-weight: 700; }
.cs-def-name { font-size: var(--text-3xs); color: var(--text-muted); text-transform: uppercase; }
.cs-armor-line { font-size: var(--text-3xs); color: var(--text-muted); }

/* Abilities */
.cs-ab-grid { display: flex; flex-direction: column; gap: 2px; }
.cs-ab { display: grid; grid-template-columns: 1fr 36px 36px; align-items: center; padding: 2px var(--space-1); }
.cs-ab-name { font-size: var(--text-sm); color: var(--text-secondary); }
.cs-ab-score { font-size: var(--text-sm); font-weight: 600; text-align: center; }
.cs-ab-mod { font-size: var(--text-sm); font-weight: 700; text-align: center; color: var(--text-primary); }

/* Misc */
.cs-misc-grid { font-size: var(--text-sm); color: var(--text-secondary); }
.cs-misc-grid strong { color: var(--text-primary); }
.cs-misc-grid > div { padding: 1px 0; }

/* Skills */
.cs-skill-grid { display: flex; flex-direction: column; }
.cs-sk { display: grid; grid-template-columns: 14px 1fr 32px; align-items: center; padding: 1px 0; font-size: var(--text-sm); }
.cs-sk:not(.trained) { color: var(--text-muted); }
.cs-sk.trained { color: var(--text-primary); }
.cs-sk-mark { font-size: var(--text-3xs); color: var(--accent-gold); text-align: center; }
.cs-sk-val { font-weight: 600; text-align: right; font-variant-numeric: tabular-nums; }

/* Resistances */
.cs-resist-list { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.cs-resist { display: flex; align-items: center; gap: 4px; background: rgba(231,76,60,0.08); border: 1px solid rgba(231,76,60,0.2); border-radius: var(--border-radius-sm); padding: 2px 8px; }
.cs-resist-type { font-size: var(--text-sm); font-weight: 600; color: var(--accent-red); }
.cs-resist-val { font-size: var(--text-xs); color: var(--text-muted); }

/* Feats */
.cs-feat-list { display: flex; flex-wrap: wrap; gap: var(--space-1); }
.cs-feat {
  padding: 2px 8px; background: var(--bg-surface); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm); font-size: var(--text-sm); color: var(--text-primary); text-decoration: none;
}
.cs-feat:hover { background: var(--bg-hover); }
.cs-feat--granted { border-color: rgba(196,163,90,0.4); background: rgba(196,163,90,0.06); }
.cs-feat-tag { margin-left: 5px; font-size: var(--text-3xs); color: var(--accent-gold); font-weight: 600; }
.cs-feat-granted-note { float: right; font-size: var(--text-3xs); color: var(--accent-gold); font-weight: normal; text-transform: none; letter-spacing: 0; }
.cs-feature-detail { font-size: var(--text-3xs); color: var(--text-muted); }

/* Features */
.cs-feature-list { display: flex; flex-direction: column; gap: 2px; }
.cs-feature { display: flex; align-items: center; gap: var(--space-2); padding: 2px 0; font-size: var(--text-sm); color: var(--text-primary); text-decoration: none; }
.cs-feature:hover { color: var(--accent-blue); }
.cs-feature-tag { font-size: var(--text-3xs); font-weight: 600; color: var(--text-muted); padding: 0 4px; background: var(--bg-surface); border-radius: 2px; }

/* Equipment loadout */
.cs-loadout {
  display: flex; flex-direction: column;
  background: var(--bg-surface); border-radius: var(--border-radius-sm); padding: var(--space-2);
  margin-bottom: var(--space-2);
}
.cs-loadout-row {
  display: grid; grid-template-columns: 68px 1fr auto;
  align-items: center; gap: var(--space-2); padding: 2px 0;
  border-bottom: 1px solid var(--border-subtle); font-size: var(--text-xs);
}
.cs-loadout-row:last-child { border-bottom: none; }
.cs-loadout-label { font-size: var(--text-3xs); font-weight: 600; color: var(--text-muted); }
.cs-loadout-name { color: var(--text-primary); font-size: var(--text-xs); }
.cs-loadout-name:hover { color: var(--accent-blue); }
.cs-loadout-empty { font-size: var(--text-xs); color: var(--text-muted); font-style: italic; grid-column: span 2; }
.cs-unequip-btn { padding: 0 5px; background: none; border: none; color: var(--text-muted); cursor: pointer; font-size: var(--text-base); line-height: 1; }
.cs-unequip-btn:hover { color: var(--accent-red); }

/* Equipment inventory (rows inside InventoryPanel's #item slot) */
.cs-equip { display: flex; align-items: center; gap: var(--space-2); font-size: var(--text-sm); }
.cs-equip-name { flex: 1; color: var(--text-primary); text-decoration: none; }
.cs-equip-name:hover { color: var(--accent-blue); }
.cs-equip-actions { display: flex; gap: 3px; flex-shrink: 0; }
.cs-equip-action-btn {
  padding: 1px 6px; font-size: var(--text-3xs); background: var(--bg-active);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm);
  color: var(--text-muted); cursor: pointer;
}
.cs-equip-action-btn:hover { border-color: var(--accent-blue); color: var(--text-primary); }
.cs-equip-action-btn.active { background: rgba(91,141,217,0.12); border-color: var(--accent-blue); color: var(--accent-blue); }
.cs-equip-cost { font-size: var(--text-3xs); color: var(--accent-gold); flex-shrink: 0; }
.cs-gold { color: var(--accent-gold); font-size: var(--text-3xs); float: right; }

/* Proficiencies */
.cs-prof-list { font-size: var(--text-xs); color: var(--text-secondary); }
.cs-prof-list strong { color: var(--text-muted); }

/* Footer */
.cs-footer { text-align: center; padding: var(--space-4); }
.cs-footer a { color: var(--text-muted); font-size: var(--text-sm); }
.cs-footer a:hover { color: var(--accent-blue); }

.entry-btn { background: none; border: none; font: inherit; cursor: pointer; text-align: left; color: inherit; padding: 0; }
.entry-btn:disabled { cursor: default; opacity: 0.6; }

.cs-empty { text-align: center; padding: var(--space-8); color: var(--text-muted); }

/* ── Mobile: touch targets ── */
@media (max-width: 767px) {
  .cs-power-toggle {
    min-height: 44px;
    padding: var(--space-2) var(--space-3);
  }
}
</style>
