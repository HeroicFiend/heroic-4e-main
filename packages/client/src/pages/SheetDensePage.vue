<script setup lang="ts">
/**
 * Dense Tactical sheet layout.
 * Optimized for at-table tablet/laptop use.
 * Maximum information density, minimal scrolling.
 * Three-column on wide desktop, two-column on tablet, stacks on mobile.
 */
import { reactive, computed } from 'vue';
import SheetBiography from '../components/sheet/SheetBiography.vue';
import { biographyIsEmpty } from '../utils/biography.js';
import { useSheetData, type SheetPower } from '../composables/useSheetData.js';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import EntryDetailModal from '../components/common/EntryDetailModal.vue';
import PowerCardV3 from '../components/cards/PowerCardV3.vue';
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

const v3Store = useBuilderV3Store();
const sheet = useSheetData();
// 0.8.363 (qfGa8GHw): the biography, shown once the character has any of it.
const bioShown = computed(() => !biographyIsEmpty(sheet.biography.value) || sheet.biography.value.backgroundElements.length > 0);
const { equipSlot, unequipSlot } = useEquipment();
const { entryStack, currentEntry, openEntry, onModalNavigate, onModalBack, closeModal } = useEntryModal();

// Same card pipeline as the main layout: computed attack/damage numbers,
// feat reminders, companion powers, Feature-group remap. Its entry details
// give the inventory each item's printed Weight.
const { computedPowers, powerDetailMap, entryDetailMap, buildPowerCard, computedLines, displayPowerGroups } = useSheetPowerCards();

/** Compact per-row math summary ("Int +9 vs. AC · 1d6+2 psychic") with the
 *  full workup in the tooltip. Null when the toggle is off or nothing
 *  parsed — the row stays name-only, book text lives in the expanded card. */
function summaryFor(p: SheetPower): { text: string; title: string } | null {
  const d = powerDetailMap.value.get(p.id);
  const lines = computedLines(p, d, p.keywords);
  if (!lines.computedAttack && !lines.computedHit) return null;
  // The computed hit is the full annotated Hit line — the row only has room
  // for the damage expression ("1d6+3 psychic damage"); the rest lives in
  // the tooltip and the expanded card.
  const hit = lines.computedHit ?? '';
  const dmg = hit.match(/^(.{0,40}?damage)/i)?.[1] ?? (hit.length > 32 ? `${hit.slice(0, 30)}…` : hit);
  return {
    text: [lines.computedAttack, dmg].filter(Boolean).join(' · '),
    title: [lines.computedAttackTitle, lines.computedHitTitle, hit].filter(Boolean).join('\n'),
  };
}

// Per-power inline card expansion (chevron) — the name click keeps opening
// the compendium modal; the chevron shows this character's full card.
const expandedPowers = reactive(new Set<string>());
function toggleExpand(id: string) {
  if (expandedPowers.has(id)) expandedPowers.delete(id);
  else expandedPowers.add(id);
}

// 0.8.363 (mKZD36FJ): "Basic Actions" starts collapsed and remembers being opened.
const { collapsedGroups, toggleGroup } = useSheetGroupCollapse();
// 0.8.363 (T2 item 4 — rwRO9d6l, sTxamgem): the table's Features group, read-only (composables/useSheetFeatures).
const { features: sheetFeatures } = useSheetFeatures({ powerNames: () => Object.values(displayPowerGroups.value).flat().map(p => p.name) });

function usageBorder(usage: string | null): string {
  if (!usage) return '';
  if (usage.startsWith('At-Will')) return 'bdr-atwill';
  if (usage.startsWith('Encounter')) return 'bdr-enc';
  if (usage.startsWith('Daily')) return 'bdr-daily';
  return '';
}

function usageAbbr(usage: string | null): string {
  if (!usage) return '';
  if (usage.startsWith('At-Will')) return 'AW';
  if (usage.startsWith('Encounter')) return 'Enc';
  if (usage.startsWith('Daily')) return 'Dly';
  return 'Utl';
}
</script>

<template>
  <div class="dense-sheet" v-if="sheet.identity.value.race || sheet.identity.value.class">
    <!-- Compact header -->
    <div class="ds-header">
      <span class="ds-name entry-title">{{ sheet.identity.value.name }}</span>
      <span class="ds-info">{{ sheet.identity.value.race }} {{ sheet.identity.value.class }} {{ sheet.identity.value.level }}</span>
      <span class="chip" :class="`tier-${sheet.identity.value.tier}`">{{ sheet.identity.value.tier }}</span>
      <span v-if="sheet.identity.value.supportLevel==='essentials'" class="chip support-essentials">Essentials</span>
      <span v-else-if="sheet.identity.value.supportLevel==='partial'" class="chip support-partial">Partial</span>
      <span v-if="sheet.identity.value.theme" class="ds-extra">{{ sheet.identity.value.theme }}</span>
      <span v-if="sheet.identity.value.deity" class="ds-extra">{{ sheet.identity.value.deity }}</span>
      <span v-if="sheet.identity.value.alignment" class="ds-extra ds-alignment">{{ sheet.identity.value.alignment }}</span>
      <span v-if="sheet.identity.value.paragonPath" class="ds-extra">PP: {{ sheet.identity.value.paragonPath }}</span>
      <span v-if="sheet.identity.value.epicDestiny" class="ds-extra">ED: {{ sheet.identity.value.epicDestiny }}</span>
      <span v-if="sheet.identity.value.languages?.length" class="ds-extra">Lang: {{ sheet.identity.value.languages.join(', ') }}</span>
      <router-link to="/builder" class="ds-edit"><UiGlyph name="pencil" /></router-link>
    </div>

    <!-- Three-column dense grid -->
    <div class="ds-grid">
      <!-- COL 1: Stats -->
      <div class="ds-col">
        <!-- Abilities: compact row -->
        <div class="ds-abilities">
          <div v-for="a in sheet.abilities.value" :key="a.key" class="ds-ab">
            <span class="ds-ab-key">{{ a.key }}</span>
            <span class="ds-ab-mod">{{ a.modStr }}</span>
            <span class="ds-ab-score">{{ a.total }}</span>
          </div>
        </div>

        <!-- Core numbers: single compact block -->
        <div class="ds-core">
          <div class="ds-core-row"><span>HP</span><strong>{{ sheet.combat.value.hp }}</strong><span class="ds-dim">Blood {{ sheet.combat.value.bloodied }}</span></div>
          <div class="ds-core-row"><span>Surges</span><strong>{{ sheet.combat.value.surges }}</strong><span class="ds-dim">Val {{ sheet.combat.value.surgeValue }}</span></div>
          <div class="ds-core-row"><span>AC</span><strong>{{ sheet.combat.value.ac }}</strong><span>Fort</span><strong>{{ sheet.combat.value.fort }}</strong><span>Ref</span><strong>{{ sheet.combat.value.ref }}</strong><span>Will</span><strong>{{ sheet.combat.value.will }}</strong></div>
          <div class="ds-core-row"><span>Init</span><strong>{{ sheet.combat.value.initiativeStr }}</strong><span>Speed</span><strong>{{ sheet.combat.value.speed }}</strong><span>PP</span><strong>{{ sheet.passivePerception.value }}</strong><span>PI</span><strong>{{ sheet.passiveInsight.value }}</strong></div>
        </div>

        <!-- Skills compact -->
        <div class="ds-skills">
          <div v-for="s in sheet.skills.value" :key="s.name" class="ds-sk" :class="{trained:s.trained}">
            <span class="ds-sk-dot">{{ s.trained ? '●' : '' }}</span>
            <span class="ds-sk-name">{{ s.name }}</span>
            <span class="ds-sk-val">{{ s.totalStr }}</span>
          </div>
        </div>

        <!-- Proficiencies compact -->
        <div class="ds-prof">
          <div v-if="sheet.proficiencies.value.armor.length"><b>A:</b> {{ sheet.proficiencies.value.armor.join(', ') }}</div>
          <div v-if="sheet.proficiencies.value.weapons.length"><b>W:</b> {{ sheet.proficiencies.value.weapons.join(', ') }}</div>
          <div v-if="sheet.proficiencies.value.implements.length"><b>I:</b> {{ sheet.proficiencies.value.implements.join(', ') }}</div>
        </div>

        <!-- Resistances compact -->
        <div class="ds-prof ds-resistances" v-if="sheet.resistances.value.length">
          <div v-for="r in sheet.resistances.value" :key="r.kind + r.type" class="ds-resist-row">
            <b>{{ r.kind === 'vulnerable' ? 'Vulnerable' : 'Resist' }} {{ r.type }}:</b> <span class="ds-resist-val">{{ r.value }}</span>
          </div>
        </div>
      </div>

      <!-- COL 2: Powers -->
      <div class="ds-col ds-col--ruled">
        <div class="ds-section-label">Powers <span class="ds-count">{{ sheet.powers.value.length }}</span>
          <button
            class="ds-computed-toggle"
            :class="{ active: computedPowers }"
            @click="computedPowers = !computedPowers"
            :title="computedPowers
              ? 'Showing your character\'s numbers (hover a value for the full workup). Click for book text.'
              : 'Show computed attack and damage values from your character'"
          ><UiGlyph :name="computedPowers ? 'zap' : 'book-open'" /> {{ computedPowers ? 'My numbers' : 'Book text' }}</button>
          <SituationToggles v-if="computedPowers" />
        </div>
        <div v-for="(group, usage) in displayPowerGroups" :key="usage">
          <template v-if="group.length">
            <div class="ds-power-header" :class="String(usage) === BASIC_ACTIONS_GROUP ? 'ds-power-header--basic' : usageBorder(group[0]?.usage)" @click="toggleGroup(String(usage))">
              <span class="ds-toggle-arrow">{{ collapsedGroups.has(String(usage)) ? '▸' : '▾' }}</span>
              {{ usage }}
              <span class="ds-power-count">{{ group.length }}</span>
            </div>
            <div v-if="!collapsedGroups.has(String(usage))" class="ds-powers">
              <template v-for="p in group" :key="p.id">
                <div class="ds-power-row" :class="usageBorder(p.usage)">
                  <button @click="openEntry(p.id, p.name)" class="ds-power entry-btn">
                    <span class="ds-pw-usage">{{ usageAbbr(p.usage) }}</span>
                    <span class="ds-pw-name">{{ p.name }}</span>
                    <span v-if="summaryFor(p)" class="ds-pw-math" :title="summaryFor(p)!.title">{{ summaryFor(p)!.text }}</span>
                    <span v-if="p.level" class="ds-pw-level">{{ p.level }}</span>
                  </button>
                  <button
                    class="ds-pw-expand"
                    :class="{ active: expandedPowers.has(p.id) }"
                    :title="expandedPowers.has(p.id) ? 'Collapse card' : 'Show this character\'s full card'"
                    @click="toggleExpand(p.id)"
                  >{{ expandedPowers.has(p.id) ? '▾' : '▸' }}</button>
                </div>
                <div v-if="expandedPowers.has(p.id)" class="ds-power-card">
                  <PowerCardV3 :power="buildPowerCard(p)" />
                </div>
              </template>
            </div>
          </template>
        </div>
        <SheetFeaturesGroup variant="dense" :features="sheetFeatures" :collapsed="collapsedGroups.has(SHEET_FEATURES_GROUP)" @toggle="toggleGroup(SHEET_FEATURES_GROUP)" />
        <div v-if="!sheet.powers.value.length" class="ds-empty">—</div>
      </div>

      <!-- COL 3: Feats, Features, Equipment -->
      <div class="ds-col ds-col--ruled">
        <div class="ds-section-label">
          Feats <span class="ds-count">{{ sheet.slotStatus.value.feats.filled }}/{{ sheet.slotStatus.value.feats.total }}</span>
          <span v-if="sheet.slotStatus.value.feats.granted" class="ds-granted-note">+{{ sheet.slotStatus.value.feats.granted }} granted</span>
        </div>
        <div class="ds-items">
          <span v-for="f in sheet.feats.value.items" :key="f.id || f.name" class="ds-entry"><button @click="openEntry(f.id, f.name)" class="ds-item entry-btn" :class="{'ds-item--granted': f.detail}" :disabled="!f.id">{{ f.name }}<span v-if="f.detail" class="ds-feat-tag">{{ f.detail }}</span></button><span class="ds-sep" aria-hidden="true">|</span></span>
        </div>

        <div class="ds-section-label">Racial Traits</div>
        <div class="ds-items">
          <span v-for="t in sheet.racialTraits.value.items" :key="t.id" class="ds-entry"><button @click="openEntry(t.id, t.name)" class="ds-item entry-btn">{{ t.name }}</button><span class="ds-sep" aria-hidden="true">|</span></span>
        </div>

        <div class="ds-section-label">Class Features</div>
        <div class="ds-items">
          <span v-for="f in sheet.classFeatures.value.items" :key="f.id" class="ds-entry"><button @click="openEntry(f.id, f.name)" class="ds-item entry-btn">{{ f.name }}</button><span class="ds-sep" aria-hidden="true">|</span></span>
        </div>

        <template v-if="sheet.paragonPath.value">
          <div class="ds-section-label">PP: {{ sheet.paragonPath.value.label }}</div>
          <div class="ds-items">
            <span v-for="f in sheet.paragonPath.value.items" :key="f.id" class="ds-entry"><button @click="openEntry(f.id, f.name)" class="ds-item entry-btn">{{ f.name }}</button><span class="ds-sep" aria-hidden="true">|</span></span>
          </div>
        </template>

        <template v-if="sheet.epicDestiny.value">
          <div class="ds-section-label">ED: {{ sheet.epicDestiny.value.label }}</div>
          <div class="ds-items">
            <span v-for="f in sheet.epicDestiny.value.items" :key="f.id" class="ds-entry"><button @click="openEntry(f.id, f.name)" class="ds-item entry-btn">{{ f.name }}</button><span class="ds-sep" aria-hidden="true">|</span></span>
          </div>
        </template>

        <!-- 0.8.351 (B-HBW2): homebrew rules the builder does not apply by itself, as on the Responsive sheet. -->
        <HomebrewRuleNotes variant="dense" :notes="sheet.homebrewRuleNotes.value" :refresh="sheet.homebrewRefreshNotes.value" />

        <div class="ds-section-label">Equipment <span class="ds-gold" title="Gold spent on gear">{{ sheet.totalGold.value.toLocaleString() }}gp spent</span></div>
        <!-- Combat loadout -->
        <div class="ds-loadout">
          <div class="ds-loadout-row">
            <span class="ds-loadout-label">Wpn</span>
            <template v-if="sheet.loadout.value.weapon">
              <button @click="openEntry(sheet.loadout.value.weapon.id, sheet.loadout.value.weapon.name)" class="entry-btn ds-loadout-name">{{ sheet.loadout.value.weapon.name }}</button>
              <button @click="unequipSlot('mainHand')" class="ds-unequip-btn">×</button>
            </template>
            <span v-else class="ds-loadout-empty">—</span>
          </div>
          <div class="ds-loadout-row">
            <span class="ds-loadout-label">Off</span>
            <template v-if="sheet.loadout.value.offhand">
              <button @click="openEntry(sheet.loadout.value.offhand.id, sheet.loadout.value.offhand.name)" class="entry-btn ds-loadout-name">{{ sheet.loadout.value.offhand.name }}</button>
              <button @click="unequipSlot('offHand')" class="ds-unequip-btn">×</button>
            </template>
            <span v-else class="ds-loadout-empty">—</span>
          </div>
          <div class="ds-loadout-row">
            <span class="ds-loadout-label">Arm</span>
            <template v-if="sheet.loadout.value.armor">
              <button @click="openEntry(sheet.loadout.value.armor.id, sheet.loadout.value.armor.name)" class="entry-btn ds-loadout-name">{{ sheet.loadout.value.armor.name }}</button>
              <button @click="unequipSlot('armor')" class="ds-unequip-btn">×</button>
            </template>
            <span v-else class="ds-loadout-empty">—</span>
          </div>
          <div class="ds-loadout-row">
            <span class="ds-loadout-label">Ammo</span>
            <template v-if="sheet.loadout.value.ammo">
              <button @click="openEntry(sheet.loadout.value.ammo.id, sheet.loadout.value.ammo.name)" class="entry-btn ds-loadout-name">{{ sheet.loadout.value.ammo.name }}</button>
              <button @click="unequipSlot('ammo')" class="ds-unequip-btn">×</button>
            </template>
            <span v-else class="ds-loadout-empty">—</span>
          </div>
        </div>
        <!-- Inventory — 0.8.327 (sSclOPFjd44LMUl2oEyb): the
             inventory on the Dense layout too, compact for this column. Each
             equipment row keeps this page's pill and M/O/A/~ buttons. -->
        <InventoryPanel compact :items="sheet.equipment.value" :fields-for="id => entryDetailMap.get(id)?.fields">
          <template #item="{ e }">
            <div class="ds-equip">
              <button @click="openEntry(e.id, e.name)" class="ds-item entry-btn">{{ e.name }}</button>
              <button v-if="e.isWeapon" @click="e.equippedAsWeapon ? unequipSlot('mainHand') : equipSlot(e.id, 'mainHand')" class="ds-equip-btn" :class="{ active: e.equippedAsWeapon }" title="Main hand">M</button>
              <button v-if="e.canOffhand" @click="e.equippedAsOffhand ? unequipSlot('offHand') : equipSlot(e.id, 'offHand')" class="ds-equip-btn" :class="{ active: e.equippedAsOffhand }" title="Off-hand">O</button>
              <button v-if="e.isArmor" @click="e.equipped ? unequipSlot('armor') : equipSlot(e.id, 'armor')" class="ds-equip-btn" :class="{ active: e.equipped }" title="Wear armor">A</button>
              <button v-if="e.isAmmo" @click="e.equippedAsAmmo ? unequipSlot('ammo') : equipSlot(e.id, 'ammo')" class="ds-equip-btn" :class="{ active: e.equippedAsAmmo }" title="Equip ammo">~</button>
            </div>
          </template>
        </InventoryPanel>
        <template v-if="bioShown">
          <div class="ds-section-label">Biography</div>
          <SheetBiography class="ds-bio" :bio="sheet.biography.value" hide-title />
        </template>
      </div>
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
  <div v-else class="ds-empty-state">
    <p>No character. <router-link to="/builder">Build one</router-link></p>
  </div>
</template>

<style scoped>
.dense-sheet { max-width: 1200px; margin: 0 auto; font-size: var(--text-xs); line-height: 1.4; }

.ds-header {
  display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap;
  padding: var(--space-2) var(--space-3); margin-bottom: var(--space-2);
  background: var(--bg-secondary); border: 1px solid var(--border-primary); border-radius: var(--border-radius);
}
.ds-name { font-weight: 700; font-size: var(--text-base); }
.ds-info { color: var(--text-secondary); }
.ds-extra { color: var(--text-muted); font-size: var(--text-2xs); }
.ds-alignment { color: var(--accent-gold); }
.ds-edit { color: var(--text-muted); text-decoration: none; margin-left: auto; }
.ds-edit:hover { color: var(--accent-blue); }
.support-essentials { background: rgba(91,141,217,0.12); color: var(--accent-blue); font-size: var(--text-3xs); }
.support-partial { background: rgba(196,163,90,0.12); color: var(--accent-gold); font-size: var(--text-3xs); }

.ds-grid { display: grid; grid-template-columns: 240px minmax(0, 1fr) minmax(0, 1fr); gap: var(--space-2); }
@media (max-width: 1023px) { .ds-grid { grid-template-columns: 240px minmax(0, 1fr); } }
@media (max-width: 767px) { .ds-grid { grid-template-columns: minmax(0, 1fr); } }

.ds-col { min-width: 0; }
/* Column separators as borders, not <hr> elements — an hr inside the grid
   counts as a grid item and wrapped column 3 onto a second row, leaving a
   hole in the middle of the sheet (a user's "empty column"). */
.ds-col--ruled { border-left: 1px solid var(--border-subtle); padding-left: var(--space-2); }
@media (max-width: 767px) { .ds-col--ruled { border-left: none; padding-left: 0; } }

/* Abilities */
.ds-abilities { display: grid; grid-template-columns: repeat(6, 1fr); gap: 2px; margin-bottom: var(--space-2); }
.ds-ab { display: flex; flex-direction: column; align-items: center; padding: 2px; background: var(--bg-surface); border-radius: var(--border-radius-sm); }
.ds-ab-key { font-size: var(--text-3xs); font-weight: 700; color: var(--text-muted); }
.ds-ab-mod { font-size: var(--text-base); font-weight: 700; }
.ds-ab-score { font-size: var(--text-3xs); color: var(--text-muted); }

/* Core stats */
.ds-core { background: var(--bg-surface); border-radius: var(--border-radius-sm); padding: var(--space-1) var(--space-2); margin-bottom: var(--space-2); }
.ds-core-row { display: flex; align-items: center; gap: var(--space-2); padding: 1px 0; flex-wrap: wrap; }
.ds-core-row span { color: var(--text-muted); font-size: var(--text-3xs); }
.ds-core-row strong { color: var(--text-primary); font-size: var(--text-sm); min-width: 20px; }
.ds-dim { font-size: var(--text-3xs) !important; }

/* Skills */
.ds-skills { margin-bottom: var(--space-2); }
.ds-sk { display: grid; grid-template-columns: 10px 1fr 28px; gap: 2px; padding: 0 var(--space-1); align-items: center; }
.ds-sk:not(.trained) { color: var(--text-muted); }
.ds-sk.trained { color: var(--text-primary); }
.ds-sk-dot { font-size: var(--text-3xs); color: var(--power-at-will); text-align: center; }
.ds-sk-name { font-size: var(--text-2xs); }
.ds-sk-val { font-size: var(--text-2xs); font-weight: 600; text-align: right; font-variant-numeric: tabular-nums; }

/* Proficiencies */
.ds-prof { font-size: var(--text-3xs); color: var(--text-muted); padding: var(--space-1); background: var(--bg-surface); border-radius: var(--border-radius-sm); }
.ds-prof b { color: var(--text-secondary); }

/* Section labels */
.ds-section-label {
  font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em;
  color: var(--text-muted); padding: 2px 0; margin-top: var(--space-2); margin-bottom: 2px;
  border-bottom: 1px solid var(--border-subtle);
}
.ds-count { font-weight: 500; }
.ds-gold { color: var(--accent-gold); float: right; }

/* Powers */
.ds-power-header {
  font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em;
  padding: 2px 4px; margin-top: var(--space-1); border-left: 3px solid transparent;
  cursor: pointer; user-select: none; display: flex; align-items: center; gap: 4px;
  color: var(--text-muted); border-radius: 2px;
}
.ds-power-header:hover { background: var(--bg-hover); }
.ds-power-header.bdr-atwill { color: var(--power-at-will); border-left-color: var(--power-at-will); }
.ds-power-header.bdr-enc { color: var(--power-encounter); border-left-color: var(--power-encounter); }
.ds-power-header.bdr-daily { color: var(--power-daily); border-left-color: var(--power-daily); }
.ds-toggle-arrow { font-size: var(--text-3xs); width: 10px; text-align: center; }
.ds-power-count { font-size: var(--text-3xs); opacity: 0.6; margin-left: auto; }
.ds-powers { display: flex; flex-direction: column; gap: 1px; }
.ds-power-row {
  display: flex; align-items: stretch;
  border-left: 2px solid transparent;
}
.ds-power-row.bdr-atwill { border-left-color: var(--power-at-will); }
.ds-power-row.bdr-enc { border-left-color: var(--power-encounter); }
.ds-power-row.bdr-daily { border-left-color: var(--power-daily); }
.ds-power {
  flex: 1; min-width: 0;
  display: flex; align-items: center; gap: var(--space-1);
  padding: 2px var(--space-1); text-decoration: none; color: var(--text-primary);
  font-size: var(--text-2xs);
}
.ds-power:hover { background: var(--bg-hover); }
.ds-pw-math {
  font-size: var(--text-3xs); color: var(--accent-gold); font-variant-numeric: tabular-nums;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  max-width: 45%; flex-shrink: 1;
}
.ds-pw-expand {
  flex-shrink: 0; padding: 0 6px; background: none; border: none;
  color: var(--text-muted); cursor: pointer; font-size: var(--text-3xs);
}
.ds-pw-expand:hover, .ds-pw-expand.active { color: var(--accent-blue); }
.ds-power-card { padding: 2px 0 4px var(--space-2); }
.ds-computed-toggle {
  float: right; padding: 0 6px; font-size: var(--text-3xs); font-weight: 600;
  background: var(--bg-surface); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm); color: var(--text-muted); cursor: pointer;
  text-transform: none; letter-spacing: 0; line-height: 1.6;
}
.ds-computed-toggle:hover { border-color: var(--accent-blue); }
.ds-computed-toggle.active { color: var(--accent-gold); border-color: rgba(196,163,90,0.4); }
.bdr-atwill { border-left-color: var(--power-at-will); }
.bdr-enc { border-left-color: var(--power-encounter); }
.bdr-daily { border-left-color: var(--power-daily); }
.ds-pw-usage { font-size: var(--text-3xs); font-weight: 700; color: var(--text-muted); min-width: 20px; }
.ds-pw-name { flex: 1; }
.ds-pw-level { font-size: var(--text-3xs); color: var(--text-muted); }

/* Items */
.ds-items { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 0; margin-bottom: var(--space-1); }
/* Each entry is its name plus a trailing pipe, kept together so a wrapped line never starts with a stray pipe or
   splits a name; the last entry carries no pipe (Discord). Prints the same. */
.ds-entry { display: inline-flex; align-items: baseline; white-space: nowrap; max-width: 100%; }
.ds-entry .ds-item { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ds-sep { padding: 0 var(--space-1); color: var(--text-muted); font-size: var(--text-2xs); user-select: none; }
.ds-entry:last-child .ds-sep { display: none; }
@media print { .ds-sep { color: #666; } }
.ds-item { font-size: var(--text-2xs); color: var(--text-primary); text-decoration: none; padding: 1px 4px; background: var(--bg-surface); border-radius: 2px; }
.ds-item:hover { background: var(--bg-hover); color: var(--accent-blue); }
.ds-item--granted { border: 1px solid rgba(196,163,90,0.35); background: rgba(196,163,90,0.05); }
.ds-feat-tag { margin-left: 3px; font-size: var(--text-3xs); color: var(--accent-gold); font-weight: 600; }
.ds-granted-note { margin-left: auto; font-size: var(--text-3xs); color: var(--accent-gold); font-weight: normal; text-transform: none; letter-spacing: 0; }
.ds-loadout { background: var(--bg-active); border-radius: 2px; padding: 2px 4px; margin-bottom: 3px; }
.ds-loadout-row { display: grid; grid-template-columns: 26px 1fr auto; align-items: center; gap: 3px; padding: 1px 0; font-size: var(--text-3xs); border-bottom: 1px solid var(--border-subtle); }
.ds-loadout-row:last-child { border-bottom: none; }
.ds-loadout-label { font-size: var(--text-3xs); font-weight: 700; color: var(--text-muted); }
.ds-loadout-name { font-size: var(--text-3xs); color: var(--text-primary); }
.ds-loadout-name:hover { color: var(--accent-blue); }
.ds-loadout-empty { font-size: var(--text-3xs); color: var(--text-muted); font-style: italic; grid-column: span 2; }
.ds-unequip-btn { padding: 0 3px; background: none; border: none; color: var(--text-muted); cursor: pointer; font-size: var(--text-2xs); line-height: 1; }
.ds-unequip-btn:hover { color: var(--accent-red); }
/* The row pill inside InventoryPanel's #item slot — inline so it hugs its
   name and buttons as it did in the old wrapping list. */
.ds-equip { display: inline-flex; max-width: 100%; align-items: center; gap: 2px; padding: 1px 2px; border: 1px solid var(--border-subtle); border-radius: var(--border-radius-sm); background: var(--bg-surface); }
.ds-equip-btn { padding: 0 3px; font-size: var(--text-3xs); font-weight: 700; background: var(--bg-active); border: 1px solid var(--border-primary); border-radius: 2px; color: var(--text-muted); cursor: pointer; line-height: 1.4; }
.ds-equip-btn.active { background: rgba(91,141,217,0.12); border-color: var(--accent-blue); color: var(--accent-blue); }
.ds-equip-btn:hover { border-color: var(--accent-blue); }

.ds-resistances { margin-top: var(--space-1); }
.ds-resist-row { padding: 1px 0; }
.ds-resist-val { color: var(--accent-red); font-weight: 600; }

.entry-btn { background: none; border: none; font: inherit; cursor: pointer; text-align: left; color: inherit; padding: 0; }
.entry-btn:disabled { cursor: default; opacity: 0.6; }

.ds-empty { color: var(--text-muted); font-size: var(--text-2xs); font-style: italic; padding: 2px; }
.ds-empty-state { text-align: center; padding: var(--space-8); color: var(--text-muted); }

/* ── Mobile: touch targets + ability grid ── */
@media (max-width: 767px) {
  .ds-abilities {
    grid-template-columns: repeat(3, 1fr);
  }

  .ds-power {
    min-height: 44px;
    padding: var(--space-2);
  }

  .ds-power-header {
    min-height: 44px;
    padding: var(--space-2) 4px;
  }

  .ds-equip-btn {
    min-width: 36px;
    min-height: 36px;
    font-size: var(--text-xs);
  }
}
</style>
