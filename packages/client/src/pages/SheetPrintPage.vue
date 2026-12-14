<script setup lang="ts">
/**
 * Print-optimized character sheet.
 * Static layout, light background, no interactive elements.
 * Designed for browser Print / Save as PDF.
 * Original layout — not a copy of any copyrighted sheet.
 */
import { computed, onMounted, ref, watch } from 'vue';
import { keepParentheticals as kp } from '../utils/keepParentheticals.js';
import { needsExplicitPrintColumns } from '../utils/mm3Columns.js';
import { useSheetData } from '../composables/useSheetData.js';
import SheetBiography from '../components/sheet/SheetBiography.vue';
import { usePageStyle } from '../composables/usePageStyle.js';
import { usePrintRunningHead } from '../composables/usePrintRunningHead.js';
import { useSheetPowerCards } from '../composables/useSheetPowerCards.js';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import { baseEntryId } from '../utils/entryId.js';
import { formatCoins } from '../utils/coinLedger.js';
import { siteLabel } from '../site.js';
import {
  buildInventory, carryingCapacity, purseWeight, formatPounds, hasOwnLayout, inventoryRows, readInventoryPrefs,
} from '../utils/inventory.js';

const sheet = useSheetData();
const store = useBuilderV3Store();
// The sheet's page box, only while this page is open — a static @page outlived the route (0.8.317).
usePageStyle(() => '@page { margin: 0.4in; size: letter; }', 'data-sheet-print-page');
// 0.8.353 (P-PRINT3): the running head. The name row is the print table's header group (repeated at the top of every
// page in Chrome and Firefox); "Page N of M" is a page-margin box (Chrome and Edge draw those). See utils/printRunningHead.
usePrintRunningHead(() => null);

// ── Equipment, as the sheet inventory arranges it ──────────────────────────
// 0.8.327 (sSclOPFjd44LMUl2oEyb): once the player has used the
// inventory (items written in, containers, their own order), the printed list
// follows it — sections, contents under their container, the player's items,
// and what it all weighs against the load, once. Same rows and arrangement as
// the sheet (utils/inventory); no controls. Without a layout the flat list stays.
// 0.8.348: the sheet's Sections toggle and sort (saved per browser) print as chosen —
// unticking Sections prints one list, and a list sorted by name prints by name.
const invPrefs = readInventoryPrefs();
const followsLayout = computed(() => hasOwnLayout(store.inventoryLayout) || !invPrefs.grouped || invPrefs.sort !== 'yours');
// Weights come from the items' printed entries (the sheet's own detail load). 0.8.353 (U-VERIFY-BUILDER): loaded for any
// equipment now, not only a custom inventory order — the power list's weapon range line reads the held weapon's printed
// Range and the features' text from the same load (Crossbow Savant's "range 20/40", a reach weapon's "reach 2").
const cards = useSheetPowerCards({ manualLoad: true });
watch(() => sheet.equipment.value.length, (n) => {
  if (n > 0) void cards.loadEntryDetails();
}, { immediate: true });
const equipById = computed(() => new Map(sheet.equipment.value.map(e => [e.id, e])));
const printedInventory = computed(() => {
  if (!followsLayout.value) return null;
  const rows = inventoryRows(store.selectedEquipmentList, store.inventoryLayout.custom, {
    shownName: id => equipById.value.get(id)?.name,
    weightOf: id => cards.entryDetailMap.value.get(baseEntryId(id))?.fields?.['Weight'],
  });
  const coinPounds = purseWeight(store.purse as { gp?: number; sp?: number; cp?: number; pp?: number; ad?: number });
  // 0.8.351 (B-RULES2): carried coins vs the stash (owned, not carried — no weight).
  const carriedCoins = formatCoins(store.purse, { zero: '' });
  const stashCoins = formatCoins(store.purse.stash ?? { gp: 0, sp: 0, cp: 0 }, { zero: '' });
  const view = buildInventory(rows, store.inventoryLayout, { sort: invPrefs.sort, grouped: invPrefs.grouped, coinPounds });
  const strength = Number(store.totalAbilities?.Str ?? 10);
  return { view, coinPounds, carriedCoins, stashCoins, strength, load: carryingCapacity(strength) };
});
const printCoins = computed(() => ({
  carried: formatCoins(store.purse, { zero: '' }),
  stash: formatCoins(store.purse.stash ?? { gp: 0, sp: 0, cp: 0 }, { zero: '' }),
}));
/** Gold for one, as the flat list prints it; a written-in item has none. */
const costOf = (id: string): number | null => equipById.value.get(id)?.goldCost ?? null;
const noteOf = (id: string): string => store.inventoryLayout.custom.find(c => c.id === id)?.note ?? '';

function print() {
  window.print();
}

// 0.8.348 (P-PRINT, Safari): where the browser can't carry CSS columns or a grid from page to page (WebKit — the
// test is utils/mm3Columns' nested-columns probe, decided once after mount), the sheet prints its two halves as
// floats and its two-column lists as rows, which WebKit pages line by line. Chrome and Firefox keep the grid.
const explicitPrint = ref(false);
onMounted(() => { explicitPrint.value = needsExplicitPrintColumns(); });
</script>

<template>
  <div class="print-controls">
    <router-link to="/sheet" class="back-link">Back to Sheet</router-link>
    <button @click="print" class="print-btn">Print / Save PDF</button>
    <router-link to="/power-cards?importCurrent=1" class="back-link" title="The Power Card Studio prints table-ready cards for this character">Print power cards →</router-link>
    <router-link to="/sheet/statblock" class="back-link" title="This character in the Monster Manual 3 stat block shape — one page to run at the table — with the delve's companion characters">MM3 stat block →</router-link>
    <router-link to="/sheet/custom" class="back-link" title="Your own printable layout: the numbers across the top, then powers, feats, traits, equipment and skills in the order and detail you pick — basic attacks one line each, every weapon with its own bonuses">Custom sheet →</router-link>
  </div>

  <div class="print-sheet" :class="{ 'ps--split': explicitPrint }" v-if="sheet.identity.value.race || sheet.identity.value.class">
    <!-- Header. 0.8.353 (P-PRINT3): on paper the name row is a table header group (.ps-thead), so every page the sheet
         runs onto opens with the name and level wherever the print engine repeats a table's header (Chrome, Firefox). -->
    <div class="ps-thead">
      <div class="ps-name-row">
        <h1 class="ps-name">{{ sheet.identity.value.name }}</h1>
        <span class="ps-level">Level {{ sheet.identity.value.level }}
          <span class="ps-tier">{{ sheet.identity.value.tier }}</span>
        </span>
      </div>
    </div>
    <div class="ps-rest">
    <div class="ps-header">
      <div class="ps-identity">
        {{ sheet.identity.value.race }} {{ sheet.identity.value.class }}
        <template v-if="sheet.identity.value.theme"> | {{ sheet.identity.value.theme }}</template>
        <template v-if="sheet.identity.value.background"> | {{ sheet.identity.value.background }}</template>
        <template v-if="sheet.identity.value.deity"> | {{ sheet.identity.value.deity }}</template>
        <template v-if="sheet.identity.value.alignment"> | {{ sheet.identity.value.alignment }}</template>
      </div>
      <div class="ps-identity" v-if="sheet.identity.value.paragonPath || sheet.identity.value.epicDestiny">
        <template v-if="sheet.identity.value.paragonPath">Paragon Path: {{ sheet.identity.value.paragonPath }}</template>
        <template v-if="sheet.identity.value.paragonPath && sheet.identity.value.epicDestiny"> | </template>
        <template v-if="sheet.identity.value.epicDestiny">Epic Destiny: {{ sheet.identity.value.epicDestiny }}</template>
      </div>
      <div class="ps-identity" v-if="sheet.identity.value.languages?.length">
        Languages: {{ sheet.identity.value.languages.join(', ') }}
      </div>
    </div>

    <!-- Two-column body -->
    <div class="ps-columns">
      <!-- LEFT column -->
      <div class="ps-left">
        <!-- HP -->
        <div class="ps-box">
          <div class="ps-box-title">Hit Points</div>
          <div class="ps-hp-row">
            <div class="ps-hp-big">{{ sheet.combat.value.hp }}</div>
            <div class="ps-hp-details">
              <div>Bloodied: <strong>{{ sheet.combat.value.bloodied }}</strong></div>
              <div>Surge Value: <strong>{{ sheet.combat.value.surgeValue }}</strong></div>
              <div>Surges/Day: <strong>{{ sheet.combat.value.surges }}</strong></div>
            </div>
            <div class="ps-hp-track">
              <div class="ps-hp-track-label">Current HP</div>
              <div class="ps-hp-track-box"></div>
            </div>
          </div>
        </div>

        <!-- Defenses -->
        <div class="ps-box">
          <div class="ps-box-title">Defenses</div>
          <div class="ps-def-grid">
            <div class="ps-def">
              <span class="ps-def-val">{{ sheet.combat.value.ac }}</span>
              <span class="ps-def-label">AC</span>
            </div>
            <div class="ps-def">
              <span class="ps-def-val">{{ sheet.combat.value.fort }}</span>
              <span class="ps-def-label">Fort</span>
            </div>
            <div class="ps-def">
              <span class="ps-def-val">{{ sheet.combat.value.ref }}</span>
              <span class="ps-def-label">Ref</span>
            </div>
            <div class="ps-def">
              <span class="ps-def-val">{{ sheet.combat.value.will }}</span>
              <span class="ps-def-label">Will</span>
            </div>
          </div>
          <div class="ps-armor-note">Armor: {{ kp(sheet.combat.value.armorName) }}</div>
        </div>

        <!-- Ability Scores -->
        <div class="ps-box">
          <div class="ps-box-title">Ability Scores</div>
          <table class="ps-ab-table">
            <thead>
              <tr><th>Ability</th><th>Score</th><th>Mod</th></tr>
            </thead>
            <tbody>
              <tr v-for="a in sheet.abilities.value" :key="a.key">
                <td>{{ a.name }}</td>
                <td class="center">{{ a.total }}</td>
                <td class="center bold">{{ a.modStr }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Movement & Senses -->
        <div class="ps-box">
          <div class="ps-box-title">Movement & Senses</div>
          <div class="ps-stat-grid">
            <div>Speed: <strong>{{ sheet.combat.value.speed }}</strong></div>
            <div>Initiative: <strong>{{ sheet.combat.value.initiativeStr }}</strong></div>
            <div>Size: <strong>{{ sheet.identity.value.size }}</strong></div>
            <div>Passive Perception: <strong>{{ sheet.passivePerception.value }}</strong></div>
            <div>Passive Insight: <strong>{{ sheet.passiveInsight.value }}</strong></div>
          </div>
        </div>

        <!-- Resistances -->
        <div class="ps-box" v-if="sheet.resistances.value.length">
          <div class="ps-box-title">Resistances</div>
          <div v-for="r in sheet.resistances.value" :key="r.kind + r.type" class="ps-resist-item">
            {{ r.kind === 'vulnerable' ? 'Vulnerable' : 'Resist' }} {{ r.type }}: {{ r.value }}
          </div>
        </div>

        <!-- Skills -->
        <div class="ps-box">
          <div class="ps-box-title">Skills</div>
          <table class="ps-skill-table">
            <thead>
              <tr><th></th><th>Skill</th><th>Total</th><th>Ability</th></tr>
            </thead>
            <tbody>
              <tr v-for="s in sheet.skills.value" :key="s.name" :class="{ trained: s.trained }">
                <td class="center">{{ s.trained ? '*' : '' }}</td>
                <td>{{ s.name }}</td>
                <td class="center bold">{{ s.totalStr }}</td>
                <td class="center muted">{{ s.ability }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Proficiencies -->
        <div class="ps-box">
          <div class="ps-box-title">Proficiencies</div>
          <div v-if="sheet.proficiencies.value.armor.length" class="ps-prof-line">
            <strong>Armor:</strong> {{ sheet.proficiencies.value.armor.join(', ') }}
          </div>
          <div v-if="sheet.proficiencies.value.weapons.length" class="ps-prof-line">
            <strong>Weapons:</strong> {{ sheet.proficiencies.value.weapons.join(', ') }}
          </div>
          <div v-if="sheet.proficiencies.value.implements.length" class="ps-prof-line">
            <strong>Implements:</strong> {{ sheet.proficiencies.value.implements.join(', ') }}
          </div>
        </div>
      </div>

      <!-- RIGHT column -->
      <div class="ps-right">
        <!-- Powers by usage -->
        <template v-for="(group, usage) in sheet.powersByUsage.value" :key="usage">
          <div class="ps-box" v-if="group.length > 0">
            <div class="ps-box-title" :class="'ps-pw-' + String(usage).toLowerCase().replace(/[^a-z]/g, '')">
              {{ usage }} Powers
            </div>
            <div v-for="p in group" :key="p.id" class="ps-power" :class="'ps-pw-border-' + String(usage).toLowerCase().replace(/[^a-z]/g, '')">
              <div class="ps-power-header">
                <span class="ps-power-name">{{ p.name }}</span>
                <span class="ps-power-usage">{{ p.printedUsage || p.usage }}</span>
                <span v-if="p.level" class="ps-power-level">Lv{{ p.level }}</span>
              </div>
              <div class="ps-power-meta" v-if="p.attackType || p.keywords.length">
                <span v-if="p.attackType">{{ cards.weaponRangeLine(p.attackType, p.keywords) ?? p.attackType }}</span>
                <span v-if="p.attackType && p.keywords.length"> | </span>
                <span v-if="p.keywords.length">{{ p.keywords.join(', ') }}</span>
              </div>
              <div v-if="p.displayText" class="ps-power-desc">{{ kp(p.displayText) }}</div>
            </div>
          </div>
        </template>

        <!-- Feats -->
        <div class="ps-box">
          <div class="ps-box-title">
            Feats&nbsp;({{ sheet.slotStatus.value.feats.filled }}/{{ sheet.slotStatus.value.feats.total }})
          </div>
          <ul class="ps-feat-list">
            <li v-for="f in sheet.feats.value.items" :key="f.id || f.name">
              {{ f.name }}<span v-if="f.detail" class="ps-feat-tag"> ({{ f.detail }})</span>
            </li>
          </ul>
        </div>

        <!-- Features & Traits -->
        <div class="ps-box" v-if="sheet.racialTraits.value.items.length || sheet.classFeatures.value.items.length">
          <div class="ps-box-title">Features & Traits</div>
          <ul class="ps-feature-list">
            <li v-for="t in sheet.racialTraits.value.items" :key="t.id">
              <span class="ps-feature-tag">Race</span> {{ t.name }}
            </li>
            <li v-for="f in sheet.classFeatures.value.items" :key="f.id">
              <span class="ps-feature-tag">Class</span> {{ f.name }}
            </li>
          </ul>
        </div>

        <!-- 0.8.349: homebrew rules the builder does not apply by itself -->
        <div class="ps-box" v-if="sheet.homebrewRuleNotes.value.length || sheet.homebrewRefreshNotes.value.length">
          <div class="ps-box-title">Homebrew rules to apply by hand</div>
          <ul class="ps-feature-list">
            <li v-for="(n, i) in sheet.homebrewRefreshNotes.value" :key="`r${i}`"><i>{{ n.text }}</i></li>
            <li v-for="(n, i) in sheet.homebrewRuleNotes.value" :key="i">
              {{ n.text }}<span class="ps-feat-tag"> ({{ n.source }})</span>
            </li>
          </ul>
        </div>

        <!-- Paragon Path -->
        <div class="ps-box" v-if="sheet.paragonPath.value">
          <div class="ps-box-title">Paragon Path: {{ sheet.paragonPath.value.label }}</div>
          <ul class="ps-feature-list">
            <li v-for="f in sheet.paragonPath.value.items" :key="f.id">
              {{ f.name }}<span v-if="f.detail" class="ps-feat-tag"> ({{ f.detail }})</span>
            </li>
          </ul>
        </div>

        <!-- Epic Destiny -->
        <div class="ps-box" v-if="sheet.epicDestiny.value">
          <div class="ps-box-title">Epic Destiny: {{ sheet.epicDestiny.value.label }}</div>
          <ul class="ps-feature-list">
            <li v-for="f in sheet.epicDestiny.value.items" :key="f.id">
              {{ f.name }}<span v-if="f.detail" class="ps-feat-tag"> ({{ f.detail }})</span>
            </li>
          </ul>
        </div>

        <!-- Equipment -->
        <div class="ps-box">
          <div class="ps-box-title">Equipment <span class="ps-gold">{{ sheet.totalGold.value.toLocaleString() }} gp</span></div>
          <!-- 0.8.351 (B-RULES2): the purse — carried coins (they weigh) and the stash (they don't). -->
          <p class="ps-coins" data-test="print-coins">Coins carried: {{ printCoins.carried || '0 gp' }}<template v-if="printCoins.stash"> · stash: {{ printCoins.stash }} (not carried)</template></p>
          <!-- Combat loadout -->
          <table class="ps-loadout-table">
            <tr>
              <td class="ps-loadout-label">Weapon</td>
              <td>{{ kp(sheet.loadout.value.weapon?.name ?? '---') }}</td>
            </tr>
            <tr>
              <td class="ps-loadout-label">Off-Hand</td>
              <td>{{ kp(sheet.loadout.value.offhand?.name ?? '---') }}</td>
            </tr>
            <tr>
              <td class="ps-loadout-label">Armor</td>
              <td>{{ kp(sheet.loadout.value.armor?.name ?? '---') }}</td>
            </tr>
            <tr v-if="sheet.loadout.value.ammo">
              <td class="ps-loadout-label">Ammo</td>
              <td>{{ sheet.loadout.value.ammo.name }}</td>
            </tr>
          </table>
          <!-- Full inventory: the player's own arrangement when there is one -->
          <template v-if="printedInventory">
            <p class="ps-inv-load">
              Carrying <strong>{{ formatPounds(printedInventory.view.carried) }}</strong>
              <template v-if="printedInventory.coinPounds > 0">&nbsp;(coins {{ formatPounds(printedInventory.coinPounds) }}: {{ printedInventory.carriedCoins }} carried)</template>
              <template v-if="printedInventory.stashCoins"> · stash {{ printedInventory.stashCoins }}&nbsp;(not&nbsp;carried, no&nbsp;weight)</template>
              · normal load {{ formatPounds(printedInventory.load.normal) }}&nbsp;(Str&nbsp;{{ printedInventory.strength }}&nbsp;×&nbsp;10)
              <template v-if="printedInventory.view.carried > printedInventory.load.normal"> — over it: slowed; heavy load {{ formatPounds(printedInventory.load.heavy) }}</template>
              <template v-if="printedInventory.view.weightlessHeld > 0"> · {{ formatPounds(printedInventory.view.weightlessHeld) }} held weightless</template>
            </p>
            <div class="ps-inv">
              <template v-for="g in printedInventory.view.groups" :key="g.section">
                <div v-if="invPrefs.grouped" class="ps-inv-head">{{ g.label }}</div>
                <ul class="ps-inv-list">
                  <li v-for="en in g.entries" :key="en.row.id">
                    {{ kp(en.row.name) }}<template v-if="en.row.quantity > 1"> ×{{ en.row.quantity }}</template><span v-if="costOf(en.row.id)" class="ps-equip-cost"> ({{ costOf(en.row.id)!.toLocaleString() }} gp)</span><span v-if="noteOf(en.row.id)" class="ps-inv-note"> — {{ noteOf(en.row.id) }}</span>
                    <ul v-if="en.children.length" class="ps-inv-contents">
                      <li v-for="c in en.children" :key="c.id">
                        {{ kp(c.name) }}<template v-if="c.quantity > 1"> ×{{ c.quantity }}</template><span v-if="costOf(c.id)" class="ps-equip-cost"> ({{ costOf(c.id)!.toLocaleString() }} gp)</span><span v-if="noteOf(c.id)" class="ps-inv-note"> — {{ noteOf(c.id) }}</span>
                      </li>
                    </ul>
                  </li>
                </ul>
              </template>
            </div>
          </template>
          <ul class="ps-equip-list" v-else-if="sheet.equipment.value.length">
            <li v-for="e in sheet.equipment.value" :key="e.id">
              {{ kp(e.name) }}<span v-if="e.goldCost" class="ps-equip-cost">&nbsp;({{ e.goldCost.toLocaleString() }}&nbsp;gp)</span>
            </li>
          </ul>
        </div>
      </div>
    </div>

    <!-- 0.8.363 (qfGa8GHw): the biography, after the sheet's numbers (prints nothing when empty). -->
    <SheetBiography class="ps-bio" :bio="sheet.biography.value" variant="print" heading-tag="h3" />

    <!-- Footer -->
    <div class="ps-footer">
      Built with Heroic4e | {{ siteLabel() }}
    </div>
    </div>
  </div>

  <div v-else class="print-controls">
    <p>No character loaded. <router-link to="/builder">Build one</router-link></p>
  </div>
</template>

<style scoped>
.ps-bio { margin-top: 10px; }
/* ── Print controls (hidden when printing) ── */
.print-controls {
  display: flex; align-items: center; gap: 12px;
  padding: 8px 16px; margin-bottom: 12px;
}
.back-link {
  color: #555; text-decoration: none; font-size: 13px;
}
.back-link:hover { color: #2255aa; }
.print-btn {
  padding: 6px 16px; background: #2255aa; color: #fff;
  border: none; border-radius: 4px; font-size: 13px; cursor: pointer;
}
.print-btn:hover { background: #1a4488; }

/* ── Print sheet — always light, always static ── */
.print-sheet {
  max-width: 8.5in; margin: 0 auto; padding: 0 16px;
  background: #fff; color: #000; font-family: system-ui, -apple-system, sans-serif;
  font-size: 11px; line-height: 1.4;
}

/* Header (0.8.353: the name row sits in .ps-thead above the rest of the header; the same look on screen) */
.ps-thead { padding-top: 8px; }
.ps-header {
  padding: 0 0 8px; margin-bottom: 6px;
  border-bottom: 2px solid #000;
}
.ps-name-row {
  display: flex; align-items: baseline; gap: 12px;
}
.ps-name { font-size: 20px; font-weight: 700; margin: 0; color: #000; }
.ps-level { font-size: 12px; color: #444; }
.ps-tier { text-transform: capitalize; }
.ps-identity { font-size: 11px; color: #444; margin-top: 2px; }

/* Columns */
.ps-columns {
  display: grid; grid-template-columns: 280px 1fr; gap: 10px;
}

/* Boxes */
.ps-box {
  border: 1px solid #ccc; border-radius: 3px; padding: 6px 8px;
  margin-bottom: 6px; break-inside: avoid;
}
.ps-box-title {
  font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em;
  color: #333; margin-bottom: 4px;
  padding-bottom: 2px; border-bottom: 1px solid #ddd;
}

/* HP */
.ps-hp-row { display: flex; gap: 12px; align-items: center; }
.ps-hp-big { font-size: 28px; font-weight: 700; line-height: 1; min-width: 48px; text-align: center; }
.ps-hp-details { font-size: 11px; }
.ps-hp-details strong { font-weight: 700; }
.ps-hp-track { margin-left: auto; text-align: center; }
.ps-hp-track-label { font-size: 9px; color: #666; margin-bottom: 2px; }
.ps-hp-track-box {
  width: 60px; height: 28px; border: 1.5px solid #000; border-radius: 3px;
}

/* Defenses */
.ps-def-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; margin-bottom: 4px; }
.ps-def {
  display: flex; flex-direction: column; align-items: center;
  padding: 4px; border: 1px solid #ddd; border-radius: 3px;
}
.ps-def-val { font-size: 18px; font-weight: 700; }
.ps-def-label { font-size: 9px; color: #666; text-transform: uppercase; }
.ps-armor-note { font-size: 10px; color: #666; }

/* Ability Scores */
.ps-ab-table { width: 100%; border-collapse: collapse; font-size: 11px; }
.ps-ab-table th {
  font-size: 9px; text-transform: uppercase; color: #666; font-weight: 600;
  text-align: left; padding: 1px 4px; border-bottom: 1px solid #ddd;
}
.ps-ab-table td { padding: 2px 4px; border-bottom: 1px solid #eee; }
.ps-ab-table .center { text-align: center; }
.ps-ab-table .bold { font-weight: 700; }

/* Movement stats */
.ps-stat-grid { font-size: 11px; }
.ps-stat-grid > div { padding: 1px 0; }
.ps-stat-grid strong { font-weight: 700; }

/* Resistances */
.ps-resist-item { font-size: 11px; padding: 1px 0; }

/* Skills */
.ps-skill-table { width: 100%; border-collapse: collapse; font-size: 10px; }
.ps-skill-table th {
  font-size: 8px; text-transform: uppercase; color: #666; font-weight: 600;
  text-align: left; padding: 1px 3px; border-bottom: 1px solid #ddd;
}
.ps-skill-table td { padding: 1px 3px; border-bottom: 1px solid #f0f0f0; }
.ps-skill-table .center { text-align: center; }
.ps-skill-table .bold { font-weight: 700; }
.ps-skill-table .muted { color: #888; font-size: 9px; }
.ps-skill-table tr.trained { font-weight: 600; }

/* Proficiencies */
.ps-prof-line { font-size: 10px; padding: 1px 0; }

/* Powers */
.ps-pw-atwill { color: #227722; border-bottom-color: #227722; }
.ps-pw-encounter { color: #aa2222; border-bottom-color: #aa2222; }
.ps-pw-daily { color: var(--power-daily-ink); border-bottom-color: var(--power-daily-ink); }

.ps-power {
  padding: 4px 0; border-bottom: 1px solid #eee;
  border-left: 3px solid transparent; padding-left: 6px;
}
.ps-power:last-child { border-bottom: none; }
.ps-pw-border-atwill { border-left-color: #227722; }
.ps-pw-border-encounter { border-left-color: #aa2222; }
.ps-pw-border-daily { border-left-color: var(--power-daily-ink); }
.ps-pw-border-utility { border-left-color: #888; }

.ps-power-header { display: flex; align-items: baseline; gap: 6px; }
.ps-power-name { font-weight: 700; font-size: 11px; }
.ps-power-usage { font-size: 9px; color: #666; }
.ps-power-level { font-size: 9px; color: #888; }
.ps-power-meta { font-size: 9px; color: #555; margin-top: 1px; padding-left: 2px; }
.ps-power-desc { font-size: 10px; color: #333; margin-top: 2px; padding-left: 2px; }

/* Feats */
.ps-feat-list {
  list-style: none; padding: 0; margin: 0;
  columns: 2; column-gap: 12px; font-size: 11px;
}
.ps-feat-list li { padding: 1px 0; break-inside: avoid; }
.ps-feat-tag { font-size: 9px; color: #888; }

/* Features */
.ps-feature-list { list-style: none; padding: 0; margin: 0; font-size: 11px; }
.ps-feature-list li { padding: 1px 0; }
.ps-feature-tag {
  font-size: 8px; font-weight: 700; color: #666;
  padding: 0 3px; background: #f0f0f0; border-radius: 2px;
  margin-right: 3px;
}

/* Equipment */
.ps-coins { margin: 0 0 2px; font-size: 9px; }
.ps-gold { float: right; font-size: 10px; color: #8a6e2f; font-weight: normal; text-transform: none; letter-spacing: 0; }
.ps-loadout-table { width: 100%; border-collapse: collapse; font-size: 11px; margin-bottom: 4px; }
.ps-loadout-table td { padding: 2px 4px; border-bottom: 1px solid #eee; }
.ps-loadout-label { font-weight: 600; color: #555; width: 60px; }
.ps-equip-list {
  list-style: none; padding: 0; margin: 0;
  columns: 2; column-gap: 12px; font-size: 10px;
}
.ps-equip-list li { padding: 1px 0; break-inside: avoid; }
.ps-equip-cost { color: #8a6e2f; }
/* The sheet inventory's arrangement (0.8.327): sections, contents under their container. */
.ps-inv-load { margin: 0 0 3px; font-size: 10px; color: #444; }
.ps-inv { columns: 2; column-gap: 12px; font-size: 10px; }
.ps-inv-head {
  font-size: 8px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em;
  color: #666; margin-top: 3px; break-after: avoid;
}
.ps-inv-head:first-child { margin-top: 0; }
.ps-inv-list { list-style: none; padding: 0; margin: 0; }
.ps-inv-list > li { padding: 1px 0; break-inside: avoid; }
.ps-inv-contents { list-style: none; margin: 1px 0 0 4px; padding: 0 0 0 6px; border-left: 1px solid #ccc; }
.ps-inv-contents li { padding: 0; }
.ps-inv-note { color: #666; font-style: italic; }

/* Footer */
.ps-footer {
  text-align: center; padding: 8px 0; margin-top: 8px;
  font-size: 9px; color: #999; border-top: 1px solid #ddd;
}

/* ── Print media overrides ── */
@media print {
  .print-controls { display: none !important; }
  .print-sheet {
    max-width: none; margin: 0; padding: 0;
    font-size: 10px;
  }
  .ps-thead { padding-top: 4px; }
  .ps-header { padding: 0 0 4px; margin-bottom: 4px; }
  .ps-box { margin-bottom: 4px; padding: 4px 6px; }
  .ps-columns { gap: 6px; }
  .ps-footer { margin-top: 4px; }
  /* The page box (letter, 0.4in) is set from the script while this page is open (usePageStyle): an @page here
     outlived the route and put every later print on letter paper, A4 users included (0.8.317). */
  /* 0.8.348 (Safari): the two halves as floats (left 280px, right the rest), and the two-column lists as two-across
     rows — a box that runs onto the next page then breaks between lines, never through a column. */
  /* 0.8.351 (P-PRINT2): the halves are floats in EVERY engine on paper, not only WebKit. Firefox's own PDF of a long
     sheet (WebDriver BiDi print) sliced a power row through the middle of a text line at the page edge — Firefox does
     not page a grid row between its lines. Floats page line by line in Chrome, Firefox and WebKit alike. */
  .ps-columns { display: block; }
  .ps-columns::after { content: ''; display: block; clear: both; }
  .ps-left { float: left; width: 280px; }
  .ps-right { margin-left: 286px; }
  .ps--split .ps-feat-list, .ps--split .ps-equip-list { columns: auto; display: grid; grid-template-columns: 1fr 1fr; column-gap: 12px; }
  .ps--split .ps-inv { columns: auto; }
  /* 0.8.351 (P-PRINT2): a power row (name, range and keywords, its line) and a table row never split across a page.
     Nothing said so before. */
  .ps-power, .ps-skill-table tr, .ps-loadout-table tr, .ps-ab-table tr { break-inside: avoid; page-break-inside: avoid; }
  /* 0.8.353 (P-PRINT3; Safari printed the name on page 1 only): the sheet prints as a one-column table whose header group
     is the name row. Chrome repeats a header group on every page only when it cannot break inside (break-inside: avoid —
     measured: without it Chrome's PDF had the band on page 1 only); Firefox repeats it either way. WebKit does not repeat
     a header group in its fragmentation and drops page-margin boxes at parse (both measured in November 2026), so
     Safari keeps the name on page 1 only. Fixed layout at full width: the float
     halves inside keep their widths. */
  .print-sheet { display: table; width: 100%; table-layout: fixed; border-collapse: separate; border-spacing: 0; }
  .ps-thead { display: table-header-group; break-inside: avoid; }
  .ps-rest { display: table-row-group; }
}

/* Responsive: single column on narrow screens (for preview) */
@media screen and (max-width: 767px) {
  .ps-columns { grid-template-columns: 1fr; }

  .print-controls {
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .print-btn {
    min-height: 44px;
    padding: 8px 16px;
  }
}

/* Print styles live in SheetPrintPage.vue only.
   The other sheet modes (Responsive, Dense, Classic) are not
   designed for print — use SheetPrintPage via the Export modal. */
</style>
