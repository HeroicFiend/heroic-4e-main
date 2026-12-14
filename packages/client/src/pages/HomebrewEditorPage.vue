<script setup lang="ts">
import { ref, computed, reactive, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useHomebrew } from '../composables/useHomebrew.js';
import type { HomebrewCategory, HomebrewEntry, RuleNode } from '@heroic4e/shared';
import { parseItemPropertyBonuses, effectStatLabel } from '@heroic4e/shared/rules/itemProperties.js';
import EntryPreview from '../components/homebrew/EntryPreview.vue';
import RuleNodeEditor from '../components/homebrew/RuleNodeEditor.vue';
import { forkedClassFields, forkedClassRules } from '../utils/classFork.js';
import { entryVisibilityChoice } from '../utils/homebrewVisibility.js';
import { useAuthStore } from '../stores/auth.js';
import { homebrewMundaneWeapon, homebrewMundaneArmor } from '../utils/homebrewWeapon.js';

const route = useRoute();
const router = useRouter();
const homebrew = useHomebrew();

const packId = computed(() => route.params.packId as string);
const category = computed(() => route.params.category as HomebrewCategory | undefined);
const entryId = computed(() => route.params.entryId as string | undefined);
const isEditing = computed(() => !!entryId.value);

const saving = ref(false);
const loading = ref(false);
const error = ref('');

// ── Generic fields (all categories) ───────────────────────────
const name = ref('');
const flavor = ref('');
const description = ref('');
const keywordsInput = ref('');
const shortDescription = ref('');
/** The entry's CBLoader internal id (ID_SAMPLE_RACE_1). A .part import keeps
 *  the one the file carried; this field lets a hand-authored entry claim one
 *  too, so the pack's other entries can grant it, require it or modify it BY
 *  ID the way official content does — the thing a .part author already
 *  expects to work. Empty means "no id", which is what every editor-authored
 *  entry had until now. */
const internalIdInput = ref('');
const internalIdError = ref('');
/** 0.8.349 (NdH8swQOtLS0NNu8FLss): who sees this ITEM in the item browsers — 'pack' follows the pack's
 *  "hide items from players" default, 'players' shows it to everyone who reads the pack, 'dm' keeps it to the pack's
 *  owner and the DMs of campaigns it is attached to (a campaign can reveal it; a gift hands it to one character). */
const itemVisibility = ref<'pack' | 'players' | 'dm'>('pack');
/** The pack's own default, for the "Pack default (…)" option's label. */
const packHidesItems = ref(false);
const INTERNAL_ID_RE = /^ID_[A-Z0-9_]+$/;
const API_BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

/**
 * Validate the Internal ID: shape, unique within THIS pack, and never a
 * compendium id (claiming an official id would shadow official content —
 * that is what a .part's replace overlay is for, deliberately, and must not
 * happen by a typo in a text box).
 *
 * Returns '' when it is fine, or the message to show. Network trouble on the
 * compendium check is reported rather than swallowed: silently accepting an
 * id we could not verify is how a collision gets in.
 */
async function validateInternalId(): Promise<string> {
  const id = internalIdInput.value.trim().toUpperCase();
  if (!id) return '';
  if (!INTERNAL_ID_RE.test(id)) {
    return 'An Internal ID looks like ID_MYPACK_RACE_1 — capitals, digits and underscores, starting with ID_.';
  }
  // The editor does not otherwise need the pack's other entries, so they are
  // fetched here rather than kept warm — this runs once, on save.
  try {
    if (homebrew.currentEntries.value.length === 0) await homebrew.loadEntries(packId.value);
  } catch { /* unreadable pack: the compendium check below still runs */ }
  const clash = homebrew.currentEntries.value.find(
    e => e.id !== entryId.value && (e.sourceInternalId ?? '').toUpperCase() === id);
  if (clash) return `"${clash.name}" in this pack already uses ${id}.`;
  try {
    const res = await fetch(`${API_BASE}/api/entries/exists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ internalIds: [id] }),
    });
    if (!res.ok) return 'Could not check that Internal ID against the compendium — try again in a moment.';
    const existing: string[] = (await res.json()).existing ?? [];
    if (existing.some(x => x.toUpperCase() === id)) {
      return `${id} belongs to an official compendium entry. Pick an id of your own.`;
    }
  } catch {
    return 'Could not check that Internal ID against the compendium — try again in a moment.';
  }
  return '';
}

// ── Power fields ───────────────────────────────────────────────
const level = ref<number | ''>(1);
const className = ref('');
const powerUsage = ref<'At-Will' | 'Encounter' | 'Daily'>('Encounter');
const powerType = ref<'Attack' | 'Utility' | 'Feature'>('Attack');
const actionType = ref('Standard');
const attackType = ref('Melee');
const displayText = ref('');
// Structured fields
const fieldTarget = ref('');
const fieldAttack = ref('');
const fieldHit = ref('');
const fieldMiss = ref('');
const fieldEffect = ref('');
const fieldTrigger = ref('');
const fieldRequirement = ref('');
const fieldSustainMinor = ref('');
const fieldSpecial = ref('');

// ── Feat fields ───────────────────────────────────────────────
const tier = ref<'heroic' | 'paragon' | 'epic'>('heroic');
const printPrereqs = ref('');
const fieldBenefit = ref('');

// ── Item fields ───────────────────────────────────────────────
const magicItemType = ref('');
const rarity = ref<'Common' | 'Uncommon' | 'Rare'>('Uncommon');
const itemSlot = ref('');
/** S11 (E2, Liv0ilqu): a homebrew weapon or armor names the compendium BASE it
 *  is built on ("Longsword", "Leather Armor") — proficiency, damage dice,
 *  weapon group and armor bonus come from that base when it is equipped, the
 *  homebrew card adds its enhancement, property and power on top. */
const fieldWeaponBase = ref('');
/** S11 (E2): "as enchantment" — the item is a magic TEMPLATE (a "Flaming
 *  Weapon"-style enchantment) applied to any base weapon, armor or implement
 *  of its type through the equipment step's Enchant button, rather than an
 *  item of its own. */
const fieldAsEnchantment = ref(false);
/** Compendium base-item suggestions for the Weapon Base field. */
const weaponBaseOptions = ref<Array<{ name: string; detail: string }>>([]);
let weaponBaseTimer: ReturnType<typeof setTimeout> | undefined;
watch(fieldWeaponBase, (q) => {
  clearTimeout(weaponBaseTimer);
  const needle = q.trim();
  if (needle.length < 2) { weaponBaseOptions.value = []; return; }
  weaponBaseTimer = setTimeout(async () => {
    try {
      const type = magicItemType.value === 'Armor' ? 'Armor' : magicItemType.value === 'Implement' ? 'Implement' : 'Weapon';
      const res = await fetch(`${BASE}/api/builder/equipment?search=${encodeURIComponent(needle)}&magicItemType=${type}&level=30&limit=8`);
      if (!res.ok) return;
      const data = await res.json();
      weaponBaseOptions.value = ((data.items ?? []) as Array<{ name: string; weaponGroup?: string; damage?: string; armorBonus?: string | number; isHomebrew?: boolean; magicItemType?: string | null }>)
        // A BASE is a mundane compendium item: no magic type of its own, never homebrew.
        .filter(i => !i.isHomebrew && !i.magicItemType)
        .map(i => ({ name: i.name, detail: [i.weaponGroup, i.damage, i.armorBonus ? `+${i.armorBonus} AC` : null].filter(Boolean).join(' · ') }));
    } catch { weaponBaseOptions.value = []; }
  }, 250);
});
const goldCost = ref<number | ''>('');
// 0.8.351 (B-HBW2, owed since 0.8.349): a PLAIN weapon or armor, the kind a magic template goes on, written
// here rather than only in a .part file. It saves as a .part import of `type="Weapon"` / `type="Armor"` does — no
// Magic Item Type, its Element Type kept, its own dice/group/category or armor numbers — so the Gear step lists it
// as a plain weapon or armor, offers it as a base, and the sheet and the delve read its numbers (utils/homebrewWeapon.ts).
// A weapon left without a Weapon Category takes the official weapon its name contains for proficiency
// (utils/homebrewWeaponTie.ts).
const PLAIN_WEAPON = '__plain_weapon';
const PLAIN_ARMOR = '__plain_armor';
const isPlainWeapon = computed(() => magicItemType.value === PLAIN_WEAPON);
const isPlainArmor = computed(() => magicItemType.value === PLAIN_ARMOR);
const isPlainItem = computed(() => isPlainWeapon.value || isPlainArmor.value);
const WEAPON_CATEGORIES = ['Simple Melee', 'Military Melee', 'Superior Melee', 'Improvised Melee',
  'Simple Ranged', 'Military Ranged', 'Superior Ranged', 'Improvised Ranged'];
// 0.8.359 (PjcL3MPb): the game has no "Whip" group — the whip is a flail (migration 096 says so in the data
// too). Suggesting it made a homebrew weapon no group-keyed feat or power would ever match. Blowgun and Garrote are groups.
const WEAPON_GROUP_NAMES = ['Axe', 'Blowgun', 'Bow', 'Crossbow', 'Flail', 'Garrote', 'Hammer', 'Heavy Blade', 'Light Blade',
  'Mace', 'Pick', 'Polearm', 'Sling', 'Spear', 'Staff', 'Unarmed'];
const fieldDamage = ref('');
const fieldWeaponGroup = ref('');
const fieldWeaponCategory = ref('');
const fieldProficiencyBonus = ref<number | ''>('');
const fieldRange = ref('');
const fieldWeaponProperties = ref('');
const fieldHandsRequired = ref('One-Handed');
const fieldWeight = ref('');
const fieldArmorType = ref('Light');
const fieldArmorCategory = ref('');
const fieldShieldBonus = ref<number | ''>('');
const fieldCheck = ref('');
const fieldSpeedPenalty = ref('');
const fieldProperty = ref('');
// Live preview of stat bonuses the item-effect parser detects in Property
// text — immediate feedback that the wording parsed (or didn't).
const detectedBonuses = computed(() => parseItemPropertyBonuses(fieldProperty.value));

// ── Overlay bookkeeping (category 'overlay') ─────────────────
// An overlay APPENDS its rules to an official element instead of defining
// one; the target id and kind live in fields the form never edits. They are
// carried through a save verbatim — dropping them would orphan the overlay
// (it would attach to nothing and silently stop applying).
const overlayFields = ref<Record<string, string>>({});
const overlayTargetId = ref('');
const overlayTargetName = ref('');
const isOverlay = computed(() => resolvedCategory.value === 'overlay');
/** APPEND and REPLACE overlays are authorable here — replace joined them
 *  when "Homebrew: override in my pack…" started making them from a
 *  compendium entry. remove/delete/obsolete directives still
 *  only arrive from .part imports and keep their locked treatment. */
const overlayKind = computed(() => overlayFields.value['_Overlay Kind'] || 'append');
const overlayAuthorable = computed(() =>
  overlayKind.value === 'append' || overlayKind.value === 'replace');

/** The overlay's own specifics — everything that is not bookkeeping. These
 *  are what a replace swaps into the official element (Power Source,
 *  Role, Hit…) and what an append merges in, so they need editing:
 *  "a full rewrite of the Monk class so that it is considered martial" is
 *  one of these, not a rule node. */
const overlaySpecificKeys = computed(() =>
  Object.keys(overlayFields.value).filter(k => !k.startsWith('_')).sort());
const newSpecificKey = ref('');
function addOverlaySpecific(): void {
  const key = newSpecificKey.value.trim();
  if (!key || key.startsWith('_') || key in overlayFields.value) return;
  overlayFields.value = { ...overlayFields.value, [key]: '' };
  newSpecificKey.value = '';
}
function removeOverlaySpecific(key: string): void {
  const next = { ...overlayFields.value };
  delete next[key];
  overlayFields.value = next;
}

// ── Authored rules (visual rules editor — statadd/grant) ─────
const authoredRules = ref<RuleNode[]>([]);
const hadAuthoredRules = ref(false);       // entry HAD rules → allow clearing
const hasAdvancedRules = ref(false);       // imported select/modify/etc. → lock UI
// 0.8.342: a class started from an official one — the official class it keeps rules and powers from,
// and (on create) the rules it keeps (utils/classFork.ts).
const parentClassId = ref('');
const parentClassName = ref('');
const templateRules = ref<RuleNode[] | null>(null);
const rulesEditorRef = ref<{ invalidCount: number } | null>(null);
const fieldPower = ref('');
const fieldCritical = ref('');

// ── Monster fields ────────────────────────────────────────────
const monsterRole = ref('');
const monsterType = ref('');
const fieldHp = ref('');
const fieldAc = ref('');
const fieldFort = ref('');
const fieldRef = ref('');
const fieldWill = ref('');
const fieldSpeed = ref('');
const fieldInitiative = ref('');
const fieldStr = ref('');
const fieldCon = ref('');
const fieldDex = ref('');
const fieldInt = ref('');
const fieldWis = ref('');
const fieldCha = ref('');
const fieldSenses = ref('');
const fieldImmune = ref('');
const fieldResist = ref('');
const fieldVulnerable = ref('');

// ── Race fields ───────────────────────────────────────────────
const fieldSize = ref('Medium');
const fieldSpeed2 = ref('6');
const fieldLanguages = ref('');
const fieldAbilityBonuses = ref('');
const fieldRacialTraits = ref('');
const fieldVision = ref('Normal');
const fieldSkillBonuses = ref('');
// 0.8.347: official races / classes this entry also counts as (prerequisites open up) — one box, both forms.
const fieldCountsAs = ref('');

// ── Class fields ─────────────────────────────────────────────
const fieldRole = ref('');
const fieldPowerSource = ref('');
const fieldKeyAbilities = ref('');
const fieldHpAtFirst = ref('');
const fieldHpPerLevel = ref('');
const fieldHealingSurges = ref('');
const fieldProficiencies = ref('');
const fieldClassFeatures = ref('');
const fieldDefenseBonuses = ref('');
const fieldClassSkills = ref('');
const fieldSkillChoices = ref('');

// ── Feat / item mechanical fields ─────────────────────────────
const fieldFeatBonuses = ref('');
const fieldEnhancementBonus = ref('');
const fieldArmorBonus = ref('');

// ── Paragon path / epic destiny fields ────────────────────────
const fieldPathFeatures = ref('');
/** 0.8.347: the official path/destiny a copy was started from — its features and powers come along by reference. */
const templateSourceId = ref('');

// ── Generic category forms ──────────────────────────────────
// The formerly import-only categories get spec-driven field sets — one
// renderer, per-category field lists, all persisted as entry.fields (the
// same shape .part imports write, so views render both identically).
const TRAP_SPEC = [
  { key: 'Role', label: 'Role', hint: 'Elite Lurker, Warder, Obstacle…' },
  { key: 'XP', label: 'XP' },
  { key: 'Perception', label: 'Perception', textarea: true, hint: 'DC 20: the character notices the trigger plate.' },
  { key: 'Trigger', label: 'Trigger', textarea: true },
  { key: 'Attack', label: 'Attack', textarea: true, hint: 'Immediate Reaction · +8 vs. Reflex · 2d8+3 damage' },
  { key: 'Countermeasures', label: 'Countermeasures', textarea: true },
];
const CATEGORY_FIELD_SPECS: Record<string, Array<{ key: string; label: string; textarea?: boolean; hint?: string }>> = {
  ritual: [
    { key: 'Category', label: 'Category', hint: 'Binding, Creation, Divination, Exploration, Restoration, Scrying, Travel, Warding' },
    { key: 'Time', label: 'Casting Time', hint: '10 minutes' },
    { key: 'Duration', label: 'Duration' },
    { key: 'Component Cost', label: 'Component Cost', hint: '50 gp' },
    { key: 'Market Price', label: 'Market Price', hint: '150 gp' },
    { key: 'Key Skill', label: 'Key Skill', hint: 'Arcana or Religion' },
  ],
  background: [
    { key: 'Associated Skills', label: 'Associated Skills', hint: 'Bluff, Streetwise' },
    { key: 'Benefit', label: 'Benefit', textarea: true },
  ],
  theme: [
    { key: 'Prerequisite', label: 'Prerequisite' },
    { key: 'Benefit', label: 'Starting Benefit', textarea: true },
    { key: 'Additional Features', label: 'Level Features (5 / 10)', textarea: true },
  ],
  trap: TRAP_SPEC,
  hazard: TRAP_SPEC,
  skillChallenge: [
    { key: 'Complexity', label: 'Complexity', hint: '2 (6 successes before 3 failures)' },
    { key: 'Primary Skills', label: 'Primary Skills' },
    { key: 'Other Skills', label: 'Other Skills' },
    { key: 'Success', label: 'Success', textarea: true },
    { key: 'Failure', label: 'Failure', textarea: true },
  ],
  disease: [
    { key: 'Attack', label: 'Attack', hint: '+12 vs. Fortitude' },
    { key: 'Endurance', label: 'Endurance', hint: 'improve DC 26, maintain DC 21, worsen DC 20 or lower' },
    { key: 'Initial Effect', label: 'Initial Effect', textarea: true },
    { key: 'Worsen', label: 'Worsened State', textarea: true },
    { key: 'Final State', label: 'Final State', textarea: true },
  ],
  companion: [
    { key: 'HP', label: 'HP', hint: 'your bloodied value' },
    { key: 'AC', label: 'AC', hint: '14 + your level' },
    { key: 'Fortitude', label: 'Fortitude' },
    { key: 'Reflex', label: 'Reflex' },
    { key: 'Will', label: 'Will' },
    { key: 'Speed', label: 'Speed' },
    { key: 'Attack', label: 'Attack', textarea: true },
    { key: 'Traits', label: 'Traits', textarea: true },
  ],
};
const genericFields = reactive<Record<string, string>>({});
const fieldPathPrereqs = ref('');

const POWER_USAGES = ['At-Will', 'Encounter', 'Daily'] as const;
const POWER_TYPES = ['Attack', 'Utility', 'Feature'] as const;
const ACTION_TYPES = ['Standard', 'Minor', 'Free', 'Move', 'Immediate Interrupt', 'Immediate Reaction', 'No Action'];
// 0.8.339: suggestions for the Attack Type field, in the compendium's spellings (the delve's compiler reads these
// shapes — "Close burst 1" is a burst, "Close blast 3" a blast, "Ranged 10" a range). Any text is accepted.
const ATTACK_TYPES = ['Melee weapon', 'Melee 1', 'Melee touch', 'Ranged weapon', 'Ranged 5', 'Ranged 10', 'Ranged 20', 'Melee or Ranged weapon',
  'Close burst 1', 'Close burst 2', 'Close burst 3', 'Close burst 5', 'Close blast 3', 'Close blast 5',
  'Area burst 1 within 10', 'Area burst 2 within 10', 'Area burst 1 within 5', 'Area wall 5 within 10', 'Personal', 'Special'];
const TIERS = [['heroic', 'Heroic (1–10)'], ['paragon', 'Paragon (11–20)'], ['epic', 'Epic (21–30)']] as const;
const ITEM_SLOTS = ['Head', 'Neck', 'Arms', 'Hands', 'Feet', 'Waist', 'Ring', 'Body', 'Back', 'Weapon', 'Off-hand'];
const MAGIC_ITEM_TYPES = ['Armor', 'Weapon', 'Implement', 'Wondrous Item', 'Ring', 'Neck Slot', 'Head Slot', 'Waist Slot', 'Hands Slot', 'Feet Slot', 'Arms Slot', 'Mount'];
const MONSTER_ROLES = ['Artillery', 'Brute', 'Controller', 'Lurker', 'Skirmisher', 'Soldier'];

// When editing, the route has no :category param — the category MUST come
// from the loaded entry. Falling back straight to 'power' rendered the
// power form for races/classes and, on save, silently REWROTE the entry's
// category to 'power' (tracker zjxlydQI: "editing a homebrew race converts
// it to a power").
const loadedCategory = ref<HomebrewCategory | null>(null);

const resolvedCategory = computed((): HomebrewCategory => {
  if (category.value) return category.value;
  return loadedCategory.value ?? 'power';
});

const pageTitle = computed(() => {
  if (isEditing.value) return `Edit ${resolvedCategory.value.charAt(0).toUpperCase() + resolvedCategory.value.slice(1)}`;
  return `New ${resolvedCategory.value.charAt(0).toUpperCase() + resolvedCategory.value.slice(1)}`;
});

// Computed fields map for live preview
const previewFields = computed(() => ({
  Target: fieldTarget.value,
  Attack: fieldAttack.value,
  Hit: fieldHit.value,
  Miss: fieldMiss.value,
  Effect: fieldEffect.value,
  Trigger: fieldTrigger.value,
  Requirement: fieldRequirement.value,
  'Sustain Minor': fieldSustainMinor.value,
  Special: fieldSpecial.value,
  Benefit: fieldBenefit.value,
  Property: fieldProperty.value,
  Power: fieldPower.value,
  Critical: fieldCritical.value,
}));

// Redirect monster category to the Monster Builder
const isMonsterCategory = computed(() => resolvedCategory.value === 'monster');

// ── Start from an existing entry (template) ──────────────────
// Populate a NEW entry's form from an existing official/homebrew entry so
// only the flavour needs editing (tracker sghfEL7DgeGQE17qrVBq).
const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';
const showTemplatePicker = ref(false);
const templateQuery = ref('');
const templateResults = ref<Array<{ id: string; name: string; sub: string }>>([]);
const templateLoading = ref(false);
const templateNote = ref('');
let templateTimer: ReturnType<typeof setTimeout>;

// Map the homebrew category to the compendium search category slug.
const CATEGORY_SLUG: Record<string, string> = {
  paragonPath: 'paragon-path', epicDestiny: 'epic-destiny',
  skillPower: 'power', skillChallenge: 'skill-challenge',
};
const searchCategorySlug = computed(() => CATEGORY_SLUG[resolvedCategory.value] ?? resolvedCategory.value);

function onTemplateQuery() {
  clearTimeout(templateTimer);
  templateTimer = setTimeout(runTemplateSearch, 300);
}

async function runTemplateSearch() {
  const q = templateQuery.value.trim();
  if (q.length < 2) { templateResults.value = []; return; }
  templateLoading.value = true;
  try {
    const params = new URLSearchParams({ q, category: searchCategorySlug.value, mode: 'typeahead', limit: '20' });
    const res = await fetch(`${BASE}/api/search?${params}`);
    if (res.ok) {
      const data = await res.json();
      templateResults.value = (data.items || []).map((it: any) => {
        const e = it.entry || it;
        return { id: e.id, name: e.name, sub: [e.className, e.sourceBook].filter(Boolean).join(' · ') };
      });
    }
  } catch { templateResults.value = []; }
  finally { templateLoading.value = false; }
}

async function startFromEntry(id: string, entryName: string) {
  templateLoading.value = true;
  templateNote.value = '';
  try {
    let entry: any = null;
    if (String(id).startsWith('homebrew:')) {
      const { getHomebrewEntryDetail } = await import('../utils/homebrewResolve.js');
      entry = (await getHomebrewEntryDetail(id)).entry;
    } else {
      const res = await fetch(`${BASE}/api/entries/${encodeURIComponent(id)}`);
      if (res.ok) entry = (await res.json()).entry;
    }
    if (!entry) { templateNote.value = 'Could not load that entry.'; return; }
    // The compendium/homebrew entry shares populateFromEntry's runtime shape
    // (fields + top-level metadata) but not its exact TS type. We stay in
    // create mode (entryId is null) so save() makes a NEW entry; the source
    // is untouched.
    populateFromEntry(entry as Parameters<typeof populateFromEntry>[0]);
    // Some compendium fields store internal-id references (race Racial Traits,
    // etc.) rather than editable text — blank those so the form doesn't show
    // "ID_FMP_…" instead of readable content.
    const looksLikeIds = (v: string) => /^(ID_[A-Z0-9_]+)(\s*,\s*ID_[A-Z0-9_]+)*$/i.test((v || '').trim());
    for (const f of [fieldRacialTraits, fieldBenefit, fieldProficiencies, fieldPathFeatures]) {
      if (looksLikeIds(f.value)) f.value = '';
    }
    parentClassId.value = '';
    parentClassName.value = '';
    templateRules.value = null;
    templateSourceId.value = '';
    if (resolvedCategory.value === 'class' && !String(id).startsWith('homebrew:') && entry.internalId) {
      await adoptOfficialClass(entry);
    }
    if (resolvedCategory.value === 'feat' && !String(id).startsWith('homebrew:') && entry.internalId) {
      await adoptOfficialFeatChoices(entry);
    }
    // 0.8.347 (LBfYWOB1vtCekiS0AseJ): a copy of an official path or destiny keeps that one's features and
    // powers by reference — the resolver takes the official grants at their levels. The copy had kept only the ids
    // in its Features box, which the builder read as one feature named by the id list.
    const isPath = resolvedCategory.value === 'paragonPath' || resolvedCategory.value === 'epicDestiny';
    if (isPath && !String(id).startsWith('homebrew:') && entry.internalId) {
      templateSourceId.value = String(entry.internalId);
    }
    name.value = `${entryName} (copy)`;
    showTemplatePicker.value = false;
    templateQuery.value = '';
    templateResults.value = [];
    // 0.8.351 (B-HYB2): a feat copy that keeps its choice (Hybrid Talent) also sets `templateSourceId` — the path
    // wording ("its features and powers come with the copy") is a path's or destiny's.
    templateNote.value = templateSourceId.value && isPath
      ? `Started from “${entryName}” — its features and powers come with the copy at their levels. Edit the name and flavour, add any new features below, then create.`
      : templateSourceId.value && templateRules.value
        ? `Started from “${entryName}” — the copy asks the same choice as the original, as its own pick. Rename it, then create.`
        : `Started from “${entryName}” — edit the name and flavour, then create.`;
  } catch { templateNote.value = 'Could not load that entry.'; }
  finally { templateLoading.value = false; }
}

/** 0.8.349 (#homebrew-workshop — "the clone doesn't give access to a hybrid talent option"): a copy of an
 *  official feat that ASKS for something — Hybrid Talent's pick of a class feature from your hybrid classes, a skill
 *  or weapon choice — keeps the official feat's rules, so the copy asks the same question as its own pick (a DM can
 *  hand out two Hybrid Talents as two homebrew feats). The copy's text became its only mechanics before, and text
 *  cannot ask a question. A feat whose rules are plain bonuses and grants keeps the text route it has always had.
 *  `_Template Source` names the original; the resolver then reads the kept rules, not the copied Benefit text. */
async function adoptOfficialFeatChoices(entry: { internalId: string }) {
  try {
    const res = await fetch(`${BASE}/api/interpreter/entry-bundle/${encodeURIComponent(entry.internalId)}`);
    if (!res.ok) return;
    const data = await res.json() as { entries?: Array<{ internalId: string; rules?: RuleNode[] }> };
    const rules = (data.entries ?? []).find(e => e.internalId === entry.internalId)?.rules ?? [];
    if (!rules.some(r => r.tag === 'select')) return;
    templateRules.value = rules.map(r => ({ ...r, attrs: { ...(r.attrs ?? {}) } })) as RuleNode[];
    templateSourceId.value = entry.internalId;
    hasAdvancedRules.value = true;
    authoredRules.value = [];
    hadAuthoredRules.value = false;
  } catch { /* the copy still stands as text */ }
}

/** 0.8.342: copying an OFFICIAL class keeps it working — see utils/classFork.ts. The editor's fields are filled from
 *  the compendium's, the class's own rules are kept minus what those fields produce, and the official class becomes
 *  the copy's parent (its powers and builds are offered for the copy). */
async function adoptOfficialClass(entry: { internalId: string; name: string; fields?: Record<string, string> }) {
  const f = forkedClassFields(entry.fields ?? {});
  fieldRole.value = f.role;
  fieldPowerSource.value = f.powerSource;
  fieldKeyAbilities.value = f.keyAbilities;
  fieldHpAtFirst.value = f.hpAtFirst;
  fieldHpPerLevel.value = f.hpPerLevel;
  fieldHealingSurges.value = f.healingSurges;
  fieldDefenseBonuses.value = f.defenseBonuses;
  fieldClassSkills.value = f.classSkills;
  fieldSkillChoices.value = f.skillChoices;
  // Proficiencies and class features come from the kept rules (the class's grants); text here would add them twice.
  fieldProficiencies.value = '';
  fieldClassFeatures.value = '';
  const res = await fetch(`${BASE}/api/interpreter/entry-bundle/${encodeURIComponent(entry.internalId)}`);
  if (!res.ok) throw new Error('bundle');
  const data = await res.json() as { entries?: Array<{ internalId: string; rules?: RuleNode[] }> };
  const root = (data.entries ?? []).find(e => e.internalId === entry.internalId);
  templateRules.value = forkedClassRules(root?.rules ?? [], entry.internalId);
  // An Essentials subclass draws its powers from ITS parent (a Hexblade picks Warlock powers) — so does its copy.
  parentClassId.value = (entry.fields?.['_ParentClass'] ?? '').trim() || entry.internalId;
  parentClassName.value = entry.name;
  hasAdvancedRules.value = templateRules.value.some(r => r.tag !== 'statadd' && r.tag !== 'grant');
  authoredRules.value = [];
  hadAuthoredRules.value = false;
}

// ── Overlay target (the official element this overlay modifies) ──────────
// An overlay is the only way to change an OFFICIAL entry's rules, and until
// now it could only arrive through a .part import — the form hid its rules
// entirely, so "add an option to Hybrid Talent" meant hand-writing XML.
const overlayQuery = ref('');
const overlayResults = ref<Array<{ internalId: string; name: string; category: string }>>([]);
const overlaySearching = ref(false);
let overlayTimer: ReturnType<typeof setTimeout>;

function onOverlayQuery() {
  clearTimeout(overlayTimer);
  overlayTimer = setTimeout(runOverlaySearch, 300);
}

async function runOverlaySearch() {
  const q = overlayQuery.value.trim();
  if (q.length < 2) { overlayResults.value = []; return; }
  overlaySearching.value = true;
  try {
    const params = new URLSearchParams({ q, mode: 'typeahead', limit: '20' });
    const res = await fetch(`${BASE}/api/search?${params}`);
    if (!res.ok) { overlayResults.value = []; return; }
    const data = await res.json();
    overlayResults.value = (data.items || []).map((it: any) => {
      const e = it.entry || it;
      return {
        internalId: String(e.internalId ?? e.internal_id ?? ''),
        name: String(e.name ?? ''),
        category: String(e.category ?? ''),
      };
    }).filter((r: { internalId: string }) => r.internalId.startsWith('ID_'));
  } catch { overlayResults.value = []; }
  finally { overlaySearching.value = false; }
}

function pickOverlayTarget(r: { internalId: string; name: string }) {
  overlayTargetId.value = r.internalId;
  overlayTargetName.value = r.name;
  overlayResults.value = [];
  overlayQuery.value = '';
  if (!name.value.trim()) name.value = `Modifies ${r.name}`;
}

/** Display name for an overlay's target, from its own bundle (one fetch). */
async function resolveOverlayTargetName() {
  const id = overlayTargetId.value;
  if (!id || !id.startsWith('ID_') || overlayTargetName.value) return;
  try {
    const res = await fetch(`${BASE}/api/interpreter/entry-bundle/${encodeURIComponent(id)}`);
    if (!res.ok) return;
    const data = await res.json();
    const hit = (data.entries || []).find((e: any) => e.internalId === id);
    if (hit?.name) overlayTargetName.value = hit.name;
  } catch { /* the id alone still identifies it */ }
}

onMounted(async () => {
  void import('../firebaseHomebrew.js').then(m => m.getHomebrewPack(packId.value))
    .then(p => { packHidesItems.value = p?.hiddenFromPlayers === true; })
    .catch(() => { /* the label stays "shown to players" */ });
  if (isEditing.value && entryId.value) {
    loading.value = true;
    const entry = await homebrew.loadEntry(packId.value, entryId.value);
    loading.value = false;
    if (entry) {
      // Builder-made monsters carry a full stat block this form can't
      // represent (it rendered them like a PC power) — send them to the
      // Monster Builder, loaded with this entry. Keyed on the stat block
      // itself, NOT the category: DMG2 companion characters file under
      // 'companion' and were dumping into the generic form instead
      // (a user's Splug, 2026-08-12).
      if (entry.fields?.monsterData) {
        router.replace({ path: '/monster-builder', query: { pack: packId.value, entry: entryId.value } });
        return;
      }
      populateFromEntry(entry);
      void healPathCopy(entry);
    }
  }
});

/** 0.8.349: a paragon path / epic destiny copied from an official one BEFORE 0.8.347 kept only the official feature
 *  ids in its Features box (no `_Template Source`). Reading the path they belong to off the compendium, the form is
 *  set up the way a copy made today is — the official features and powers by reference, the id list cleared — and
 *  saving keeps it. The builder reads such a copy the same way without a save (homebrewResolve). */
const pathCopyHealed = ref(false);
async function healPathCopy(entry: { category?: string; fields?: Record<string, string> | null }) {
  if (entry.category !== 'paragonPath' && entry.category !== 'epicDestiny') return;
  const { inferPathTemplateSource } = await import('../utils/homebrewResolve.js');
  const inferred = await inferPathTemplateSource({ category: entry.category, fields: entry.fields ?? {} } as never);
  if (!inferred) return;
  templateSourceId.value = inferred.templateId;
  fieldPathFeatures.value = '';
  pathCopyHealed.value = true;
}

function populateFromEntry(entry: ReturnType<typeof homebrew.loadEntry> extends Promise<infer T> ? NonNullable<T> : never) {
  loadedCategory.value = (entry.category as HomebrewCategory) ?? null;
  // Generic spec-driven categories hydrate from entry.fields
  Object.keys(genericFields).forEach(k => delete genericFields[k]);
  for (const spec of CATEGORY_FIELD_SPECS[entry.category] ?? []) {
    genericFields[spec.key] = entry.fields?.[spec.key] ?? '';
  }
  // Authored rules (visual rules editor, v1 = statadd/grant). Entries whose
  // imported rules contain ADVANCED node types (select/modify/replace/…)
  // lock the visual editor so a UI save can never drop them — updateDoc's
  // top-level merge preserves untouched `rules`.
  // Overlay: keep the target id / kind / appended specifics so the save
  // writes them back unchanged, and show the user what it modifies.
  if (entry.category === 'overlay') {
    overlayFields.value = { ...(entry.fields ?? {}) };
    overlayTargetId.value = entry.sourceInternalId ?? overlayFields.value['_Overlay Target'] ?? '';
    overlayTargetName.value = overlayFields.value['_Replaces Name'] ?? '';
    void resolveOverlayTargetName();
  }
  const entryRules = (entry as { rules?: Array<{ tag: string }> }).rules ?? [];
  hasAdvancedRules.value = entryRules.some(r => r.tag !== 'statadd' && r.tag !== 'grant');
  authoredRules.value = hasAdvancedRules.value
    ? []
    : entryRules.map(r => ({ ...r, attrs: { ...(r as { attrs?: Record<string, string> }).attrs } })) as RuleNode[];
  hadAuthoredRules.value = !hasAdvancedRules.value && entryRules.length > 0;

  name.value = entry.name;
  flavor.value = entry.flavor ?? '';
  // ?? '' matters: entries created outside this form (Power Card Studio
  // saves, .part imports) omit description — save() would throw on
  // undefined.trim() and the Save button silently did nothing (QA smoke).
  description.value = entry.description ?? '';
  keywordsInput.value = entry.keywords?.join(', ') ?? '';
  shortDescription.value = entry.shortDescription ?? '';

  // Power
  level.value = entry.level ?? 1;
  className.value = entry.className ?? '';
  powerUsage.value = (entry.powerUsage as typeof powerUsage.value) ?? 'Encounter';
  powerType.value = (entry.powerType as typeof powerType.value) ?? 'Attack';
  actionType.value = entry.actionType ?? 'Standard';
  attackType.value = entry.attackType ?? 'Melee';
  displayText.value = entry.displayText ?? '';
  fieldTarget.value = entry.fields?.['Target'] ?? '';
  fieldAttack.value = entry.fields?.['Attack'] ?? '';
  fieldHit.value = entry.fields?.['Hit'] ?? '';
  fieldMiss.value = entry.fields?.['Miss'] ?? '';
  fieldEffect.value = entry.fields?.['Effect'] ?? '';
  fieldTrigger.value = entry.fields?.['Trigger'] ?? '';
  fieldRequirement.value = entry.fields?.['Requirement'] ?? '';
  fieldSustainMinor.value = entry.fields?.['Sustain Minor'] ?? '';
  fieldSpecial.value = entry.fields?.['Special'] ?? '';

  // The CBLoader internal id — an import's own, or one typed here.
  internalIdInput.value = entry.category === 'overlay' ? '' : (entry.sourceInternalId ?? '');

  // Feat
  tier.value = (entry.tier as typeof tier.value) ?? 'heroic';
  printPrereqs.value = entry.printPrereqs ?? '';
  fieldBenefit.value = entry.fields?.['Benefit'] ?? '';

  // Item
  // 0.8.351 (H-GIFT2): any kind of entry can be DM only. A non-item has no pack default, so 'players' reads as 'pack'.
  {
    const choice = entryVisibilityChoice(entry);
    itemVisibility.value = choice === 'dm' ? 'dm' : choice === 'players' && entry.category === 'item' ? 'players' : 'pack';
  }
  magicItemType.value = entry.magicItemType ?? '';
  {
    // 0.8.351: a plain weapon / armor (an editor one, or a .part import of either) opens as one.
    const f = entry.fields ?? {};
    const el = String(f['Element Type'] ?? '').trim().toLowerCase();
    if (entry.category === 'item' && !String(f['Magic Item Type'] ?? '').trim() && (!entry.magicItemType || entry.magicItemType.toLowerCase() === el)) {
      if (el === 'weapon' && homebrewMundaneWeapon({ ...entry, magicItemType: null })) magicItemType.value = PLAIN_WEAPON;
      else if (el === 'armor' && homebrewMundaneArmor({ ...entry, magicItemType: null })) magicItemType.value = PLAIN_ARMOR;
    }
    fieldDamage.value = f['Damage'] ?? '';
    fieldWeaponGroup.value = f['Group'] ?? f['Weapon Group'] ?? '';
    fieldWeaponCategory.value = f['Weapon Category'] ?? '';
    fieldProficiencyBonus.value = f['Proficiency Bonus'] ? Number(f['Proficiency Bonus']) : '';
    fieldRange.value = f['Range'] ?? '';
    fieldWeaponProperties.value = f['Properties'] ?? '';
    fieldHandsRequired.value = f['Hands Required'] || 'One-Handed';
    fieldWeight.value = f['Weight'] ?? '';
    fieldArmorType.value = f['Armor Type'] || 'Light';
    fieldArmorCategory.value = f['Armor Category'] ?? '';
    fieldShieldBonus.value = f['Shield Bonus'] ? Number(f['Shield Bonus']) : '';
    fieldCheck.value = f['Check'] ?? '';
    fieldSpeedPenalty.value = f['Speed'] ?? '';
  }
  rarity.value = (entry.rarity as typeof rarity.value) ?? 'Uncommon';
  itemSlot.value = entry.itemSlot ?? '';
  goldCost.value = entry.goldCost ?? '';
  fieldProperty.value = entry.fields?.['Property'] ?? '';
  fieldPower.value = entry.fields?.['Power'] ?? '';
  fieldCritical.value = entry.fields?.['Critical'] ?? '';

  // Monster
  monsterRole.value = entry.fields?.['Role'] ?? '';
  monsterType.value = entry.fields?.['Type'] ?? '';
  fieldHp.value = entry.fields?.['HP'] ?? '';
  fieldAc.value = entry.fields?.['AC'] ?? '';
  fieldFort.value = entry.fields?.['Fortitude'] ?? '';
  fieldRef.value = entry.fields?.['Reflex'] ?? '';
  fieldWill.value = entry.fields?.['Will'] ?? '';
  fieldSpeed.value = entry.fields?.['Speed'] ?? '';
  fieldInitiative.value = entry.fields?.['Initiative'] ?? '';
  fieldStr.value = entry.fields?.['Str'] ?? '';
  fieldCon.value = entry.fields?.['Con'] ?? '';
  fieldDex.value = entry.fields?.['Dex'] ?? '';
  fieldInt.value = entry.fields?.['Int'] ?? '';
  fieldWis.value = entry.fields?.['Wis'] ?? '';
  fieldCha.value = entry.fields?.['Cha'] ?? '';
  fieldSenses.value = entry.fields?.['Senses'] ?? '';
  fieldImmune.value = entry.fields?.['Immune'] ?? '';
  fieldResist.value = entry.fields?.['Resist'] ?? '';
  fieldVulnerable.value = entry.fields?.['Vulnerable'] ?? '';

  // Race
  fieldSize.value = entry.fields?.['Size'] ?? 'Medium';
  fieldSpeed2.value = entry.fields?.['Speed'] ?? '6';
  fieldLanguages.value = entry.fields?.['Languages'] ?? '';
  // Compendium races store this as "Ability Scores"; the editor's own key is
  // "Ability Bonuses" — accept both so a race template pre-fills correctly.
  fieldAbilityBonuses.value = entry.fields?.['Ability Bonuses'] ?? entry.fields?.['Ability Scores'] ?? '';
  fieldRacialTraits.value = entry.fields?.['Racial Traits'] ?? '';
  fieldVision.value = entry.fields?.['Vision'] ?? 'Normal';
  fieldSkillBonuses.value = entry.fields?.['Skill Bonuses'] ?? '';
  fieldCountsAs.value = entry.fields?.['Counts As'] ?? '';

  // Class
  fieldRole.value = entry.fields?.['Role'] ?? '';
  fieldPowerSource.value = entry.fields?.['Power Source'] ?? '';
  fieldKeyAbilities.value = entry.fields?.['Key Abilities'] ?? '';
  fieldHpAtFirst.value = entry.fields?.['HP at 1st Level'] ?? '';
  fieldHpPerLevel.value = entry.fields?.['HP per Level'] ?? '';
  fieldHealingSurges.value = entry.fields?.['Healing Surges per Day'] ?? entry.fields?.['Healing Surges'] ?? '';
  fieldProficiencies.value = entry.fields?.['Armor and Weapon Proficiencies'] ?? entry.fields?.['Proficiencies'] ?? '';
  fieldClassFeatures.value = entry.fields?.['Class Features'] ?? '';
  fieldDefenseBonuses.value = entry.fields?.['Defense Bonuses'] ?? '';
  fieldClassSkills.value = entry.fields?.['Class Skills'] ?? '';
  fieldSkillChoices.value = entry.fields?.['Skill Choices'] ?? '';
  parentClassId.value = entry.fields?.['_ParentClass'] ?? '';
  parentClassName.value = entry.fields?.['_Parent Class Name'] ?? '';

  // Feat / item mechanics
  fieldFeatBonuses.value = entry.fields?.['Bonuses'] ?? '';
  fieldEnhancementBonus.value = entry.fields?.['Enhancement Bonus'] ?? '';
  fieldArmorBonus.value = entry.fields?.['Armor Bonus'] ?? '';
  fieldWeaponBase.value = entry.fields?.['Weapon Base'] ?? '';
  fieldAsEnchantment.value = entry.fields?.['Template'] === 'true';

  // Paragon path / epic destiny
  fieldPathFeatures.value = entry.fields?.['Class Features'] ?? '';
  fieldPathPrereqs.value = entry.printPrereqs ?? '';
  templateSourceId.value = entry.fields?.['_Template Source'] ?? '';
}

function buildFields(): Record<string, string> {
  const f: Record<string, string> = {};
  // Coerce before trimming: v-model on a type="number" input hands back a
  // NUMBER (Vue casts automatically), and number.trim() threw — every save
  // with an Enhancement Bonus failed (a user, 2026-08-12).
  const set = (k: string, v: string | number) => {
    const s = String(v ?? '').trim();
    if (s) f[k] = s;
  };

  const cat = resolvedCategory.value;
  // Overlay: the bookkeeping keys ARE the entry's fields — target and kind
  // must survive a save untouched, plus any specifics the import appended.
  if (cat === 'overlay') {
    const out: Record<string, string> = { ...overlayFields.value };
    if (overlayTargetId.value) out['_Overlay Target'] = overlayTargetId.value;
    if (!out['_Overlay Kind']) out['_Overlay Kind'] = 'append';
    // Record the official name so the pack list can say "Modifies Warlord"
    // instead of "Modifies ID_FMP_CLASS_11" (imports predate this).
    if (overlayTargetName.value) out['_Replaces Name'] = overlayTargetName.value;
    return out;
  }
  if (cat === 'power') {
    set('Target', fieldTarget.value);
    set('Attack', fieldAttack.value);
    set('Hit', fieldHit.value);
    set('Miss', fieldMiss.value);
    set('Effect', fieldEffect.value);
    set('Trigger', fieldTrigger.value);
    set('Requirement', fieldRequirement.value);
    set('Sustain Minor', fieldSustainMinor.value);
    set('Special', fieldSpecial.value);
  } else if (cat === 'feat') {
    set('Benefit', fieldBenefit.value);
    set('Special', fieldSpecial.value);
    set('Bonuses', fieldFeatBonuses.value);
    // 0.8.349: a copy of an official feat that asks for a choice keeps its rules (adoptOfficialFeatChoices).
    set('_Template Source', templateSourceId.value);
  } else if (cat === 'item' && isPlainWeapon.value) {
    // 0.8.351: a plain weapon — no enhancement, template or base (any of those makes it magic gear).
    f['Element Type'] = 'Weapon';
    set('Damage', fieldDamage.value);
    set('Group', fieldWeaponGroup.value);
    set('Weapon Category', fieldWeaponCategory.value);
    set('Proficiency Bonus', fieldProficiencyBonus.value);
    set('Range', fieldRange.value);
    set('Properties', fieldWeaponProperties.value);
    set('Hands Required', fieldHandsRequired.value);
    set('Weight', fieldWeight.value);
  } else if (cat === 'item' && isPlainArmor.value) {
    f['Element Type'] = 'Armor';
    set('Armor Type', fieldArmorType.value);
    set('Armor Category', fieldArmorCategory.value);
    if (fieldArmorType.value === 'Shield') set('Shield Bonus', fieldShieldBonus.value);
    else set('Armor Bonus', fieldArmorBonus.value);
    set('Check', fieldCheck.value);
    set('Speed', fieldSpeedPenalty.value);
    set('Weight', fieldWeight.value);
  } else if (cat === 'item') {
    set('Property', fieldProperty.value);
    set('Power', fieldPower.value);
    set('Critical', fieldCritical.value);
    set('Enhancement Bonus', fieldEnhancementBonus.value);
    set('Armor Bonus', fieldArmorBonus.value);
    // S11 (E2): a template never names a base of its own; a based item is not a template.
    if (fieldAsEnchantment.value) f['Template'] = 'true';
    else set('Weapon Base', fieldWeaponBase.value);
  } else if (cat === 'paragonPath' || cat === 'epicDestiny') {
    set('Class Features', fieldPathFeatures.value);
    set('_Template Source', templateSourceId.value);
  } else if (cat === 'monster') {
    set('Role', monsterRole.value);
    set('Type', monsterType.value);
    set('HP', fieldHp.value);
    set('AC', fieldAc.value);
    set('Fortitude', fieldFort.value);
    set('Reflex', fieldRef.value);
    set('Will', fieldWill.value);
    set('Speed', fieldSpeed.value);
    set('Initiative', fieldInitiative.value);
    set('Str', fieldStr.value);
    set('Con', fieldCon.value);
    set('Dex', fieldDex.value);
    set('Int', fieldInt.value);
    set('Wis', fieldWis.value);
    set('Cha', fieldCha.value);
    set('Senses', fieldSenses.value);
    set('Immune', fieldImmune.value);
    set('Resist', fieldResist.value);
    set('Vulnerable', fieldVulnerable.value);
  } else if (cat === 'race') {
    set('Size', fieldSize.value);
    set('Speed', fieldSpeed2.value);
    set('Languages', fieldLanguages.value);
    set('Ability Bonuses', fieldAbilityBonuses.value);
    set('Racial Traits', fieldRacialTraits.value);
    if (fieldVision.value !== 'Normal') set('Vision', fieldVision.value);
    set('Skill Bonuses', fieldSkillBonuses.value);
    set('Counts As', fieldCountsAs.value);
  } else if (cat === 'class') {
    set('Role', fieldRole.value);
    set('Power Source', fieldPowerSource.value);
    set('Key Abilities', fieldKeyAbilities.value);
    set('HP at 1st Level', fieldHpAtFirst.value);
    set('HP per Level', fieldHpPerLevel.value);
    set('Healing Surges per Day', fieldHealingSurges.value);
    set('Armor and Weapon Proficiencies', fieldProficiencies.value);
    set('Class Features', fieldClassFeatures.value);
    set('Defense Bonuses', fieldDefenseBonuses.value);
    set('Class Skills', fieldClassSkills.value);
    set('Skill Choices', fieldSkillChoices.value);
    set('Counts As', fieldCountsAs.value);
    set('_ParentClass', parentClassId.value);
    set('_Parent Class Name', parentClassName.value);
  } else if (CATEGORY_FIELD_SPECS[cat]) {
    for (const spec of CATEGORY_FIELD_SPECS[cat]) set(spec.key, genericFields[spec.key] ?? '');
  }
  return f;
}

async function save() {
  if (!name.value.trim()) {
    error.value = 'Name is required.';
    return;
  }
  if (isOverlay.value && !overlayTargetId.value) {
    error.value = 'Pick the official entry this tweak applies to.';
    return;
  }
  // 0.8.351: a plain weapon or armor is only read as one with its numbers (utils/homebrewWeapon.ts).
  if (resolvedCategory.value === 'item' && isPlainWeapon.value
    && (!/^\d*d\d+/i.test(fieldDamage.value.trim()) || !fieldWeaponGroup.value.trim())) {
    error.value = 'A plain weapon needs its damage dice (like 1d10) and a weapon group.';
    return;
  }
  if (resolvedCategory.value === 'item' && isPlainArmor.value
    && (!fieldArmorCategory.value.trim() || String(fieldArmorType.value === 'Shield' ? fieldShieldBonus.value : fieldArmorBonus.value).trim() === '')) {
    error.value = fieldArmorType.value === 'Shield'
      ? 'A plain shield needs its armor category (like Light Shields) and a shield bonus.'
      : 'Plain armor needs its armor category (like Leather) and an armor bonus.';
    return;
  }
  if ((rulesEditorRef.value?.invalidCount ?? 0) > 0) {
    error.value = 'Fix the invalid rule(s) below (or remove them) before saving.';
    return;
  }
  internalIdError.value = await validateInternalId();
  if (internalIdError.value) {
    error.value = internalIdError.value;
    return;
  }
  error.value = '';
  saving.value = true;
  try {

  const cat = resolvedCategory.value;
  const keywords = keywordsInput.value.split(',').map(k => k.trim()).filter(Boolean);

  const data: Omit<HomebrewEntry, 'createdAt' | 'updatedAt'> = {
    name: name.value.trim(),
    category: cat,
    keywords,
    shortDescription: shortDescription.value.trim() || null,
    flavor: flavor.value.trim() || null,
    description: description.value.trim(),
    rulesText: null,
    fields: buildFields(),
    // Power
    level: (cat === 'power' || cat === 'feat' || cat === 'item' || cat === 'monster')
      ? (level.value === '' ? null : Number(level.value))
      : null,
    tier: cat === 'feat' ? tier.value : null,
    actionType: cat === 'power' ? actionType.value || null : null,
    powerUsage: cat === 'power' ? powerUsage.value : null,
    powerType: cat === 'power' ? powerType.value : null,
    attackType: cat === 'power' ? attackType.value || null : null,
    className: cat === 'power' ? (className.value.trim() || null) : null,
    displayText: cat === 'power' ? (displayText.value.trim() || null) : null,
    // Item
    magicItemType: cat === 'item' && !isPlainItem.value ? (magicItemType.value || null) : null,
    rarity: cat === 'item' ? rarity.value : null,
    itemSlot: cat === 'item' ? (itemSlot.value || null) : null,
    goldCost: cat === 'item' ? (goldCost.value === '' ? null : Number(goldCost.value)) : null,
    // 0.8.349: null = the pack's default (written, so a choice taken back to "Pack default" clears on update).
    // 0.8.351 (H-GIFT2): every kind but an overlay; the Firestore layer resolves the enforced `visibility` from it.
    ...(cat !== 'overlay' ? { visibilityChoice: itemVisibility.value === 'pack' ? null : itemVisibility.value } : {}),
    // Feat + paragon path / epic destiny prerequisites
    printPrereqs: cat === 'feat'
      ? (printPrereqs.value.trim() || null)
      : (cat === 'paragonPath' || cat === 'epicDestiny')
        ? (fieldPathPrereqs.value.trim() || null)
        : null,
    // Authored rules (visual editor). Included when present — or as [] when
    // the entry HAD editable rules and the user removed them all (reverts to
    // text synthesis). Locked entries (advanced imported nodes) never write
    // the key, so updateDoc's merge preserves their rules untouched.
    ...(!hasAdvancedRules.value && (authoredRules.value.length > 0 || hadAuthoredRules.value)
      ? { rules: authoredRules.value }
      : {}),
    // 0.8.342: a NEW class started from an official one saves the rules it kept (its features, build and power picks).
    ...(!entryId.value && templateRules.value ? { rules: templateRules.value } : {}),
    // Overlays are indexed by the id of the element they modify — written
    // explicitly so a UI-authored overlay registers like an imported one.
    // Every other entry writes the Internal ID field, which is what a .part
    // import already stores here. Never `undefined` (Firestore rejects it):
    // an empty box writes null, which clears an id the user removed.
    ...(cat === 'overlay'
      ? { sourceInternalId: overlayTargetId.value }
      : { sourceInternalId: internalIdInput.value.trim().toUpperCase() || null }),
  };
  // 0.8.353 (E-EXPORT3): a plain weapon saves the official weapon it is tied to (utils/weaponTieSave.ts), so the pack's
  // .part export carries it as the weapon's <Category>. Four seconds at most; offline it saves as authored.
  if (cat === 'item' && isPlainWeapon.value) {
    const { fieldsWithSavedWeaponTie } = await import('../utils/weaponTieSave.js');
    const tied = await Promise.race([
      fieldsWithSavedWeaponTie({ ...data, fields: data.fields as Record<string, string> }).catch(() => null),
      new Promise<null>(res => setTimeout(() => res(null), 4000)),
    ]);
    if (tied) data.fields = tied;
  }

  // A Firestore write only resolves on server acknowledgment — on a
  // network where the sync channel is blocked (VPNs, strict content
  // blockers, some mobile private modes) it hangs FOREVER with no error,
  // leaving the button stuck on "Saving…" (a user, 2026-08-11).
  // Race a timeout so the user gets an actionable message instead.
  const timeout = new Promise<'timeout'>(res => setTimeout(() => res('timeout'), 20000));
  const savedId = await Promise.race([
    homebrew.saveEntry(packId.value, entryId.value ?? null, data),
    timeout,
  ]);

  if (savedId === 'timeout') {
    error.value = 'Saving is taking too long — this device may be unable to reach the sync server (private browsing, VPNs, and strict content blockers can interfere). Your text is still here in the form. It may also finish saving on its own once the connection recovers — check the pack before retyping anything.';
  } else if (savedId) {
    // 0.8.351 (H-GIFT2): a newly hidden entry needs its readers (co-DMs, revealing campaigns) on the pack.
    if (itemVisibility.value === 'dm' || (itemVisibility.value === 'pack' && packHidesItems.value)) {
      const uid = useAuthStore().currentUser?.uid;
      if (uid) void import('../utils/homebrewReaderSync.js').then(m => m.syncHiddenReaders(uid)).catch(() => {});
    }
    router.push(`/homebrew/${packId.value}`);
  } else {
    error.value = homebrew.error.value ?? 'Save failed.';
  }
  } catch (e) {
    error.value = `Save failed: ${String(e)}`;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="editor-page">
    <div class="editor-header">
      <router-link :to="`/homebrew/${packId}`" class="editor-back">← Back to Pack</router-link>
      <h1 class="editor-title">{{ pageTitle }}</h1>
    </div>

    <div v-if="loading" class="editor-loading"><UiLoading /></div>

    <!-- Monster redirect -->
    <div v-else-if="isMonsterCategory && !isEditing" class="monster-redirect">
      <h2>Use the Monster Builder</h2>
      <p>Monsters are created with the full Monster Builder, which includes auto-calculated stats, powers, traits, and a live stat block preview.</p>
      <router-link to="/monster-builder" class="redirect-btn">Open Monster Builder →</router-link>
    </div>

    <!-- Start from an existing entry (create flow only) -->
    <div v-if="!loading && !isEditing && !isMonsterCategory && !isOverlay" class="template-bar">
      <button type="button" class="template-toggle" @click="showTemplatePicker = !showTemplatePicker">
        {{ showTemplatePicker ? '−' : '＋' }} Start from an existing {{ resolvedCategory }}
      </button>
      <span class="template-hint">Copy an official or homebrew entry as a starting point, then tweak it.</span>

      <div v-if="showTemplatePicker" class="template-picker">
        <input
          v-model="templateQuery"
          class="form-input"
          :placeholder="`Search ${resolvedCategory}s to copy…`"
          @input="onTemplateQuery"
        />
        <div v-if="templateLoading" class="template-loading">Searching…</div>
        <ul v-else-if="templateResults.length" class="template-results">
          <li v-for="r in templateResults" :key="r.id">
            <button type="button" class="template-result" @click="startFromEntry(r.id, r.name)">
              <span class="template-result-name">{{ r.name }}</span>
              <span v-if="r.sub" class="template-result-sub">{{ r.sub }}</span>
            </button>
          </li>
        </ul>
        <div v-else-if="templateQuery.trim().length >= 2" class="template-loading">No matches.</div>
      </div>
      <p v-if="templateNote" class="template-note">{{ templateNote }}</p>
    </div>

    <div v-if="!loading && !(isMonsterCategory && !isEditing)" class="editor-layout">
      <!-- Left: form -->
      <form class="editor-form" @submit.prevent="save">

      <!-- ── Overlay target ────────────────────────────── -->
      <section v-if="isOverlay" class="form-section">
        <h2 class="form-section-title">Official entry this tweaks</h2>
        <p v-if="overlayKind === 'replace'" class="form-hint-block">
          This is your own version of an entry that already exists. While this pack is enabled
          and “Homebrew overrides” is on in Sources, your characters use what's below instead of
          the printed rules. Everyone else still sees the printed version.
        </p>
        <p v-else class="form-hint-block">
          A tweak doesn't create anything new — it adds your rules to an entry that already exists,
          for you and anyone subscribed to this pack. Everyone else still sees the printed version.
        </p>
        <div v-if="overlayTargetId" class="overlay-target">
          <span class="overlay-target-name">{{ overlayTargetName || overlayTargetId }}</span>
          <span class="overlay-target-id">{{ overlayTargetId }}</span>
          <button v-if="!isEditing" type="button" class="overlay-target-change" @click="overlayTargetId = ''; overlayTargetName = ''">
            Change
          </button>
        </div>
        <div v-if="!overlayTargetId" class="form-field">
          <input
            v-model="overlayQuery" class="form-input"
            placeholder="Search the compendium — a feat, power, class feature…"
            @input="onOverlayQuery"
          />
          <div v-if="overlaySearching" class="template-loading">Searching…</div>
          <ul v-else-if="overlayResults.length" class="template-results">
            <li v-for="r in overlayResults" :key="r.internalId">
              <button type="button" class="template-result" @click="pickOverlayTarget(r)">
                <span class="template-result-name">{{ r.name }}</span>
                <span v-if="r.category" class="template-result-sub">{{ r.category }}</span>
              </button>
            </li>
          </ul>
        </div>
        <p v-if="!overlayAuthorable" class="rules-locked-note">
          This tweak was imported as a “{{ overlayKind }}” directive — it removes or retires parts of
          the official entry. Its rules are kept exactly as imported and can't be edited here.
        </p>
      </section>

      <!-- The overlay's own fields. For a replace these SUPERSEDE the
           official entry's; for an append they are merged in without
           clobbering what's already there. A user's "considered
           martial" Monk is one of these (Power Source), not a rule node. -->
      <section v-if="isOverlay && overlayAuthorable" class="form-section">
        <h2 class="form-section-title">
          {{ overlayKind === 'replace' ? 'Your version of the printed fields' : 'Fields to add' }}
        </h2>
        <p class="form-hint-block">
          {{ overlayKind === 'replace'
            ? 'Copied from the official entry. Change what you want changed; clear a value to leave it blank.'
            : 'These merge into the official entry. A field the official entry already defines keeps ITS value — appends never clobber.' }}
        </p>
        <div v-for="key in overlaySpecificKeys" :key="key" class="form-field overlay-spec">
          <label class="form-label">{{ key }}</label>
          <div class="overlay-spec-row">
            <textarea
              v-model="overlayFields[key]"
              class="form-input overlay-spec-input"
              rows="2"
              :aria-label="key"
            ></textarea>
            <button type="button" class="overlay-spec-del" :title="`Remove the ${key} field`" @click="removeOverlaySpecific(key)">×</button>
          </div>
        </div>
        <div class="form-field">
          <label class="form-label">Add a field</label>
          <div class="overlay-spec-row">
            <input
              v-model="newSpecificKey"
              class="form-input"
              placeholder="Power Source, Role, Benefit…"
              @keydown.enter.prevent="addOverlaySpecific"
            />
            <button type="button" class="overlay-spec-add" @click="addOverlaySpecific">Add</button>
          </div>
        </div>
      </section>

      <!-- ── Common fields ─────────────────────────────── -->
      <section class="form-section">
        <h2 class="form-section-title">Basic Info</h2>

        <div class="form-row">
          <div class="form-field form-field--grow">
            <label class="form-label">Name *</label>
            <input v-model="name" class="form-input" maxlength="120" required />
          </div>
          <div v-if="['power','item','monster','ritual','theme','trap','hazard','skillChallenge','disease','companion'].includes(resolvedCategory)" class="form-field form-field--sm">
            <label class="form-label">Level</label>
            <input v-model.number="level" type="number" min="1" max="30" class="form-input" />
          </div>
        </div>

        <div v-if="resolvedCategory !== 'overlay'" class="form-row">
          <div class="form-field form-field--grow">
            <label class="form-label">Internal ID</label>
            <input
              v-model="internalIdInput" class="form-input" maxlength="80"
              placeholder="ID_MYPACK_RACE_1 (optional)"
              @input="internalIdError = ''"
            />
            <p class="form-hint-block">
              Optional. The CBLoader id other entries in this pack can grant,
              require or modify by id — the same thing a .part import keeps.
              Capitals, digits and underscores, starting with <code>ID_</code>;
              it must be unique in this pack and cannot be a compendium id.
            </p>
            <p v-if="internalIdError" class="form-hint-block form-hint-block--bad">{{ internalIdError }}</p>
          </div>
        </div>

        <div v-if="resolvedCategory !== 'overlay'" class="form-field">
          <label class="form-label">Who sees it
            <span class="form-hint">— a DM-only entry can be read only by you and the co-DMs of your campaigns (the site's security rules hold it, not only the lists). A campaign of yours can reveal it to its players{{ resolvedCategory === 'item' ? ', and "Give item" on the campaign page hands it to one character' : '' }}.</span></label>
          <select v-model="itemVisibility" class="form-select" data-testid="hb-item-visibility">
            <option value="pack">{{ resolvedCategory === 'item' ? `Pack default (${packHidesItems ? 'DM only' : 'players see it'})` : 'Players see it' }}</option>
            <option v-if="resolvedCategory === 'item'" value="players">Players see it</option>
            <option value="dm">DM only</option>
          </select>
        </div>

        <div class="form-field">
          <label class="form-label">Short Description <span class="form-hint">(list views)</span></label>
          <input v-model="shortDescription" class="form-input" maxlength="200" />
        </div>

        <div v-if="resolvedCategory === 'power' || resolvedCategory === 'feat'" class="form-field">
          <label class="form-label">Keywords <span class="form-hint">(comma-separated, e.g. Fire, Arcane)</span></label>
          <input
            v-model="keywordsInput"
            class="form-input"
            placeholder="Healing, Weapon, Fire… (keywords are mechanical: Healing folds healing bonuses in, Weapon/Implement drive attack math, damage types match resistances)"
          />
        </div>

        <div class="form-field">
          <label class="form-label">Flavor Text <span class="form-hint">(italics quote)</span></label>
          <input v-model="flavor" class="form-input" maxlength="300" />
        </div>
      </section>

      <!-- ── Power-specific ────────────────────────────── -->
      <section v-if="resolvedCategory === 'power'" class="form-section">
        <h2 class="form-section-title">Power Details</h2>

        <div class="form-row">
          <div class="form-field">
            <label class="form-label">Class <span class="form-hint">(or leave blank for any)</span></label>
            <input v-model="className" class="form-input" />
          </div>
          <div class="form-field">
            <label class="form-label">Display Text <span class="form-hint">(e.g. Ranger Attack 1)</span></label>
            <input v-model="displayText" class="form-input" />
          </div>
        </div>

        <div class="form-row">
          <div class="form-field">
            <label class="form-label">Usage</label>
            <select v-model="powerUsage" class="form-select">
              <option v-for="u in POWER_USAGES" :key="u" :value="u">{{ u }}</option>
            </select>
          </div>
          <div class="form-field">
            <label class="form-label">Type</label>
            <select v-model="powerType" class="form-select">
              <option v-for="t in POWER_TYPES" :key="t" :value="t">{{ t }}</option>
            </select>
          </div>
          <div class="form-field">
            <label class="form-label">Action</label>
            <select v-model="actionType" class="form-select">
              <option v-for="a in ACTION_TYPES" :key="a" :value="a">{{ a }}</option>
            </select>
          </div>
          <div class="form-field">
            <label class="form-label">Attack Type</label>
            <!-- 0.8.339 (LdcnmbaJ): typed, with the compendium's own spellings suggested — the
                 one-word select had no way to say "Close burst 1", "Close blast 3" or "Ranged 10". -->
            <input v-model="attackType" class="form-input" list="hb-attack-type-options" placeholder="Melee weapon, Ranged 10, Close burst 1, Area burst 1 within 10…" />
            <datalist id="hb-attack-type-options">
              <option v-for="a in ATTACK_TYPES" :key="a" :value="a" />
            </datalist>
          </div>
        </div>

        <h3 class="form-subsection">Power Text</h3>
        <div class="form-row">
          <div class="form-field form-field--grow">
            <label class="form-label">Target</label>
            <input v-model="fieldTarget" class="form-input" placeholder="One creature" />
          </div>
          <div class="form-field form-field--grow">
            <label class="form-label">Attack</label>
            <input v-model="fieldAttack" class="form-input" placeholder="Strength vs. AC" />
          </div>
        </div>
        <div v-if="fieldTrigger !== undefined" class="form-row">
          <div class="form-field form-field--grow">
            <label class="form-label">Trigger</label>
            <input v-model="fieldTrigger" class="form-input" />
          </div>
          <div class="form-field form-field--grow">
            <label class="form-label">Requirement</label>
            <input v-model="fieldRequirement" class="form-input" />
          </div>
        </div>
        <div class="form-field">
          <label class="form-label">Hit</label>
          <textarea v-model="fieldHit" class="form-textarea" rows="2" placeholder="1d8 + Strength modifier damage." />
        </div>
        <div class="form-field">
          <label class="form-label">Miss</label>
          <input v-model="fieldMiss" class="form-input" placeholder="Half damage." />
        </div>
        <div class="form-field">
          <label class="form-label">Effect</label>
          <textarea v-model="fieldEffect" class="form-textarea" rows="2" />
        </div>
        <div class="form-row">
          <div class="form-field form-field--grow">
            <label class="form-label">Sustain Minor</label>
            <input v-model="fieldSustainMinor" class="form-input" />
          </div>
          <div class="form-field form-field--grow">
            <label class="form-label">Special</label>
            <input v-model="fieldSpecial" class="form-input" />
          </div>
        </div>
      </section>

      <!-- ── Feat-specific ─────────────────────────────── -->
      <section v-else-if="resolvedCategory === 'feat'" class="form-section">
        <h2 class="form-section-title">Feat Details</h2>
        <div class="form-row">
          <div class="form-field">
            <label class="form-label">Tier</label>
            <select v-model="tier" class="form-select">
              <option v-for="[val, label] in TIERS" :key="val" :value="val">{{ label }}</option>
            </select>
          </div>
          <div class="form-field form-field--grow">
            <label class="form-label">Prerequisites</label>
            <input v-model="printPrereqs" class="form-input" placeholder="Str 13, Dex 15" />
          </div>
        </div>
        <div class="form-field">
          <label class="form-label">Benefit *</label>
          <textarea v-model="fieldBenefit" class="form-textarea" rows="3" placeholder="You gain a +2 feat bonus to…" />
        </div>
        <div class="form-field">
          <label class="form-label">Automatic Bonuses <span class="form-hint">(applied to the character math)</span></label>
          <input v-model="fieldFeatBonuses" class="form-input" placeholder="+2 Fortitude, +1 Athletics, +1 initiative, +1 speed" />
        </div>
        <div class="form-field">
          <label class="form-label">Special</label>
          <input v-model="fieldSpecial" class="form-input" />
        </div>
      </section>

      <!-- ── Item-specific ─────────────────────────────── -->
      <section v-else-if="resolvedCategory === 'item'" class="form-section">
        <h2 class="form-section-title">Item Details</h2>
        <div class="form-row">
          <div class="form-field">
            <label class="form-label">Item Type</label>
            <select v-model="magicItemType" class="form-select">
              <option value="">— select —</option>
              <option v-for="t in MAGIC_ITEM_TYPES" :key="t" :value="t">{{ t }}</option>
              <optgroup label="Plain (not magic)">
                <option :value="PLAIN_WEAPON">Plain weapon (a base for magic weapons)</option>
                <option :value="PLAIN_ARMOR">Plain armor or shield (a base for magic armor)</option>
              </optgroup>
            </select>
          </div>
          <div class="form-field">
            <label class="form-label">Slot</label>
            <select v-model="itemSlot" class="form-select">
              <option value="">— none —</option>
              <option v-for="s in ITEM_SLOTS" :key="s" :value="s">{{ s }}</option>
            </select>
          </div>
          <div class="form-field">
            <label class="form-label">Rarity</label>
            <select v-model="rarity" class="form-select">
              <option>Common</option>
              <option>Uncommon</option>
              <option>Rare</option>
            </select>
          </div>
          <div class="form-field form-field--sm">
            <label class="form-label">Gold Cost</label>
            <input v-model.number="goldCost" type="number" min="0" class="form-input" />
          </div>
        </div>
        <!-- 0.8.351 (B-HBW2): a plain weapon's own numbers, as the compendium's weapons carry them. -->
        <template v-if="isPlainWeapon">
          <p class="form-hint-block" data-testid="plain-weapon-hint">A plain weapon is listed with the compendium's weapons and offered as the base when you add a magic weapon. Leave Weapon Category empty to use the official weapon its name contains for proficiency ("Elven Longbow" counts as a Longbow).</p>
          <div class="form-row">
            <div class="form-field form-field--sm">
              <label class="form-label">Damage *</label>
              <input v-model="fieldDamage" class="form-input" placeholder="1d10" data-testid="plain-weapon-damage" />
            </div>
            <div class="form-field">
              <label class="form-label">Weapon Group *</label>
              <input v-model="fieldWeaponGroup" class="form-input" list="hb-weapon-groups" placeholder="Bow" data-testid="plain-weapon-group" />
              <datalist id="hb-weapon-groups"><option v-for="g in WEAPON_GROUP_NAMES" :key="g" :value="g" /></datalist>
            </div>
            <div class="form-field">
              <label class="form-label">Weapon Category</label>
              <select v-model="fieldWeaponCategory" class="form-select" data-testid="plain-weapon-category">
                <option value="">— from the name —</option>
                <option v-for="c in WEAPON_CATEGORIES" :key="c" :value="c">{{ c }}</option>
              </select>
            </div>
            <div class="form-field form-field--sm">
              <label class="form-label">Proficiency Bonus</label>
              <input v-model.number="fieldProficiencyBonus" type="number" min="0" max="5" class="form-input" placeholder="2" />
            </div>
          </div>
          <div class="form-row">
            <div class="form-field form-field--sm">
              <label class="form-label">Range</label>
              <input v-model="fieldRange" class="form-input" placeholder="20/40" />
            </div>
            <div class="form-field">
              <label class="form-label">Properties</label>
              <input v-model="fieldWeaponProperties" class="form-input" placeholder="Load Free, Small" />
            </div>
            <div class="form-field">
              <label class="form-label">Hands</label>
              <select v-model="fieldHandsRequired" class="form-select">
                <option>One-Handed</option>
                <option>Two-Handed</option>
              </select>
            </div>
            <div class="form-field form-field--sm">
              <label class="form-label">Weight</label>
              <input v-model="fieldWeight" class="form-input" placeholder="3" />
            </div>
          </div>
        </template>
        <!-- 0.8.351 (B-HBW2): plain armor or a shield, as the compendium's carry them. -->
        <template v-else-if="isPlainArmor">
          <p class="form-hint-block">Plain armor is listed with the compendium's armor and offered as the base when you add magic armor. Armor Category names the proficiency it needs (Leather, Chain, Plate…).</p>
          <div class="form-row">
            <div class="form-field">
              <label class="form-label">Armor Type</label>
              <select v-model="fieldArmorType" class="form-select">
                <option>Light</option>
                <option>Heavy</option>
                <option>Shield</option>
              </select>
            </div>
            <div class="form-field">
              <label class="form-label">Armor Category *</label>
              <input v-model="fieldArmorCategory" class="form-input" :placeholder="fieldArmorType === 'Shield' ? 'Light Shields' : 'Leather'" />
            </div>
            <div v-if="fieldArmorType === 'Shield'" class="form-field form-field--sm">
              <label class="form-label">Shield Bonus *</label>
              <input v-model.number="fieldShieldBonus" type="number" min="0" class="form-input" placeholder="1" />
            </div>
            <div v-else class="form-field form-field--sm">
              <label class="form-label">Armor Bonus *</label>
              <input v-model="fieldArmorBonus" type="number" min="0" class="form-input" placeholder="2" />
            </div>
            <div class="form-field form-field--sm">
              <label class="form-label">Check</label>
              <input v-model="fieldCheck" class="form-input" placeholder="-1" />
            </div>
            <div class="form-field form-field--sm">
              <label class="form-label">Speed</label>
              <input v-model="fieldSpeedPenalty" class="form-input" placeholder="-1" />
            </div>
            <div class="form-field form-field--sm">
              <label class="form-label">Weight</label>
              <input v-model="fieldWeight" class="form-input" placeholder="15" />
            </div>
          </div>
        </template>
        <template v-else>
        <div class="form-field">
          <label class="form-label">Property</label>
          <textarea v-model="fieldProperty" class="form-textarea" rows="2" placeholder="Enhancement: +1 to attack rolls and damage rolls." />
          <div v-if="detectedBonuses.length" class="detected-bonuses">
            <span class="detected-label">Detected bonuses:</span>
            <span v-for="(b, i) in detectedBonuses" :key="i" class="detected-chip"
              :title="b.condition ? `conditional: ${b.condition}` : 'always on'">
              {{ b.value >= 0 ? '+' : '' }}{{ b.value }} {{ effectStatLabel(b.stat) }}<template v-if="b.equipCondition"> ⚿</template>
            </span>
          </div>
        </div>
        <div class="form-field">
          <label class="form-label">Power</label>
          <textarea v-model="fieldPower" class="form-textarea" rows="3" placeholder="Daily (Free Action): Gain…" />
        </div>
        <div class="form-field">
          <label class="form-label">Critical</label>
          <input v-model="fieldCritical" class="form-input" placeholder="+1d6 fire damage" />
        </div>
        <div class="form-row">
          <div class="form-field form-field--sm">
            <label class="form-label">Enhancement Bonus <span class="form-hint">(auto-applied when equipped)</span></label>
            <input v-model="fieldEnhancementBonus" type="number" min="0" max="6" class="form-input" placeholder="1" />
          </div>
          <div class="form-field form-field--sm">
            <label class="form-label">Armor Bonus <span class="form-hint">(armor only)</span></label>
            <input v-model="fieldArmorBonus" type="number" min="0" class="form-input" placeholder="6" />
          </div>
        </div>
        <!-- S11 (E2, Liv0ilqu): weapons and armor need a compendium BASE for proficiency, dice and
             weapon group — or the item is a template applied to a base through Enchant. -->
        <div v-if="['Weapon', 'Armor', 'Implement'].includes(magicItemType)" class="form-row">
          <div class="form-field">
            <label class="form-label form-label--check">
              <input v-model="fieldAsEnchantment" type="checkbox" />
              Applies as an enchantment
              <span class="form-hint">— a magic template (like "Flaming Weapon") put on any {{ magicItemType.toLowerCase() }} with the equipment step's Enchant button; the base keeps its dice, group and proficiency</span>
            </label>
          </div>
          <div v-if="!fieldAsEnchantment" class="form-field">
            <label class="form-label">{{ magicItemType === 'Armor' ? 'Armor Base' : magicItemType === 'Implement' ? 'Implement Base' : 'Weapon Base' }}
              <span class="form-hint">— the compendium {{ magicItemType.toLowerCase() }} this is built on (proficiency, {{ magicItemType === 'Armor' ? 'armor bonus' : 'damage dice and weapon group' }} come from it)</span></label>
            <input v-model="fieldWeaponBase" class="form-input" list="hb-weapon-base-options" placeholder="e.g. Longsword" autocomplete="off" />
            <datalist id="hb-weapon-base-options">
              <option v-for="o in weaponBaseOptions" :key="o.name" :value="o.name">{{ o.detail }}</option>
            </datalist>
          </div>
        </div>
        </template>
      </section>

      <!-- ── Paragon path / epic destiny ───────────────── -->
      <section v-else-if="resolvedCategory === 'paragonPath' || resolvedCategory === 'epicDestiny'" class="form-section">
        <h2 class="form-section-title">{{ resolvedCategory === 'paragonPath' ? 'Path Details' : 'Destiny Details' }}</h2>
        <div class="form-field">
          <label class="form-label">Prerequisites</label>
          <input v-model="fieldPathPrereqs" class="form-input" :placeholder="resolvedCategory === 'paragonPath' ? 'e.g. Fighter class, 11th level' : '21st level'" />
        </div>
        <div class="form-field">
          <label class="form-label">Features *</label>
          <textarea
            v-model="fieldPathFeatures" class="form-textarea" rows="6"
            :placeholder="resolvedCategory === 'paragonPath'
              ? 'One per line, gated by level:\nPath Action (Level 11): When you spend an action point…\nGreater Boon (Level 16): You gain…'
              : 'One per line, gated by level:\nImmortal Gift (Level 21): …\nEpic Recovery (Level 24): …\nAscension (Level 30): …'"
          />
          <p class="form-hint-block">Powers: create Power entries in this pack with Class set to this {{ resolvedCategory === 'paragonPath' ? 'path' : 'destiny' }} name — they attach automatically at their level. For a feature choice, separate options with |.</p>
          <p v-if="templateSourceId" class="form-hint-block">Started from an official {{ resolvedCategory === 'paragonPath' ? 'path' : 'destiny' }}: its features and powers come with this copy at their levels. Lines above add to them.</p>
          <p v-if="pathCopyHealed" class="form-hint-block">This copy was made before the builder kept its link to the official {{ resolvedCategory === 'paragonPath' ? 'path' : 'destiny' }}; the link has been restored from the feature list it kept. Save to keep it.</p>
        </div>
      </section>

      <!-- ── Monster-specific ──────────────────────────── -->
      <section v-else-if="resolvedCategory === 'monster'" class="form-section">
        <h2 class="form-section-title">Monster Details</h2>
        <div class="form-row">
          <div class="form-field">
            <label class="form-label">Role</label>
            <select v-model="monsterRole" class="form-select">
              <option value="">— none —</option>
              <option v-for="r in MONSTER_ROLES" :key="r" :value="r">{{ r }}</option>
            </select>
          </div>
          <div class="form-field form-field--grow">
            <label class="form-label">Type <span class="form-hint">(e.g. Natural Humanoid)</span></label>
            <input v-model="monsterType" class="form-input" />
          </div>
        </div>
        <div class="form-row">
          <div class="form-field form-field--sm">
            <label class="form-label">HP</label>
            <input v-model="fieldHp" class="form-input" placeholder="76" />
          </div>
          <div class="form-field form-field--sm">
            <label class="form-label">AC</label>
            <input v-model="fieldAc" class="form-input" placeholder="20" />
          </div>
          <div class="form-field form-field--sm">
            <label class="form-label">Fortitude</label>
            <input v-model="fieldFort" class="form-input" placeholder="18" />
          </div>
          <div class="form-field form-field--sm">
            <label class="form-label">Reflex</label>
            <input v-model="fieldRef" class="form-input" placeholder="16" />
          </div>
          <div class="form-field form-field--sm">
            <label class="form-label">Will</label>
            <input v-model="fieldWill" class="form-input" placeholder="15" />
          </div>
          <div class="form-field form-field--sm">
            <label class="form-label">Speed</label>
            <input v-model="fieldSpeed" class="form-input" placeholder="6" />
          </div>
          <div class="form-field form-field--sm">
            <label class="form-label">Initiative</label>
            <input v-model="fieldInitiative" class="form-input" placeholder="+7" />
          </div>
        </div>
        <h3 class="form-subsection">Ability Scores</h3>
        <div class="form-row">
          <div class="form-field form-field--sm"><label class="form-label">Str</label><input v-model="fieldStr" class="form-input" placeholder="16 (+3)" /></div>
          <div class="form-field form-field--sm"><label class="form-label">Con</label><input v-model="fieldCon" class="form-input" placeholder="14 (+2)" /></div>
          <div class="form-field form-field--sm"><label class="form-label">Dex</label><input v-model="fieldDex" class="form-input" placeholder="12 (+1)" /></div>
          <div class="form-field form-field--sm"><label class="form-label">Int</label><input v-model="fieldInt" class="form-input" placeholder="10 (+0)" /></div>
          <div class="form-field form-field--sm"><label class="form-label">Wis</label><input v-model="fieldWis" class="form-input" placeholder="12 (+1)" /></div>
          <div class="form-field form-field--sm"><label class="form-label">Cha</label><input v-model="fieldCha" class="form-input" placeholder="8 (–1)" /></div>
        </div>
        <div class="form-row">
          <div class="form-field form-field--grow">
            <label class="form-label">Immune</label>
            <input v-model="fieldImmune" class="form-input" placeholder="fear, poison" />
          </div>
          <div class="form-field form-field--grow">
            <label class="form-label">Resist</label>
            <input v-model="fieldResist" class="form-input" placeholder="10 fire" />
          </div>
          <div class="form-field form-field--grow">
            <label class="form-label">Vulnerable</label>
            <input v-model="fieldVulnerable" class="form-input" placeholder="5 cold" />
          </div>
        </div>
        <div class="form-field">
          <label class="form-label">Senses</label>
          <input v-model="fieldSenses" class="form-input" placeholder="darkvision, low-light vision" />
        </div>
      </section>

      <!-- ── Race-specific ─────────────────────────────── -->
      <section v-else-if="resolvedCategory === 'race'" class="form-section">
        <h2 class="form-section-title">Race Details</h2>
        <div class="form-row">
          <div class="form-field">
            <label class="form-label">Size</label>
            <input v-model="fieldSize" class="form-input" placeholder="Medium" />
          </div>
          <div class="form-field form-field--sm">
            <label class="form-label">Speed</label>
            <input v-model="fieldSpeed2" class="form-input" placeholder="6" />
          </div>
        </div>
        <div class="form-field">
          <label class="form-label">Ability Bonuses</label>
          <input v-model="fieldAbilityBonuses" class="form-input" placeholder="+2 Dexterity, +2 Intelligence" />
        </div>
        <div class="form-row">
          <div class="form-field form-field--grow">
            <label class="form-label">Languages</label>
            <input v-model="fieldLanguages" class="form-input" placeholder="Common, Elven" />
          </div>
          <div class="form-field">
            <label class="form-label">Vision</label>
            <select v-model="fieldVision" class="form-select">
              <option>Normal</option>
              <option>Low-light vision</option>
              <option>Darkvision</option>
            </select>
          </div>
        </div>
        <div class="form-field">
          <label class="form-label">Skill Bonuses <span class="form-hint">(applied automatically)</span></label>
          <input v-model="fieldSkillBonuses" class="form-input" placeholder="+2 Acrobatics, +2 Stealth" />
        </div>
        <div class="form-field">
          <label class="form-label">Counts As <span class="form-hint">(official races this one also counts as — their feats, paths and destinies open up)</span></label>
          <input v-model="fieldCountsAs" class="form-input" placeholder="Dragonborn" />
        </div>
        <div class="form-field">
          <label class="form-label">Racial Traits <span class="form-hint">(one per line: Name: description — use | between options for a choice)</span></label>
          <textarea v-model="fieldRacialTraits" class="form-textarea" rows="5" />
        </div>
      </section>

      <!-- ── Class-specific ────────────────────────────── -->
      <section v-else-if="CATEGORY_FIELD_SPECS[resolvedCategory]" class="form-section">
        <h3 class="section-label">Details</h3>
        <div v-for="spec in CATEGORY_FIELD_SPECS[resolvedCategory]" :key="spec.key" class="form-field">
          <label>{{ spec.label }}</label>
          <textarea
            v-if="spec.textarea"
            v-model="genericFields[spec.key]"
            class="form-textarea"
            rows="2"
            :placeholder="spec.hint ?? ''"
          />
          <input
            v-else
            v-model="genericFields[spec.key]"
            class="form-input"
            :placeholder="spec.hint ?? ''"
          />
        </div>
      </section>

      <section v-else-if="resolvedCategory === 'class'" class="form-section">
        <h2 class="form-section-title">Class Details</h2>
        <div class="form-row">
          <div class="form-field form-field--grow">
            <label class="form-label">Role <span class="form-hint">(e.g. Defender, Striker)</span></label>
            <input v-model="fieldRole" class="form-input" />
          </div>
          <div class="form-field form-field--grow">
            <label class="form-label">Power Source <span class="form-hint">(e.g. Martial, Arcane)</span></label>
            <input v-model="fieldPowerSource" class="form-input" />
          </div>
        </div>
        <div class="form-field">
          <label class="form-label">Key Abilities</label>
          <input v-model="fieldKeyAbilities" class="form-input" placeholder="Strength, Constitution" />
        </div>
        <div class="form-row">
          <div class="form-field form-field--sm">
            <label class="form-label">HP at 1st Level</label>
            <input v-model="fieldHpAtFirst" class="form-input" placeholder="15 + Con" />
          </div>
          <div class="form-field form-field--sm">
            <label class="form-label">HP per Level</label>
            <input v-model="fieldHpPerLevel" class="form-input" placeholder="6" />
          </div>
          <div class="form-field form-field--sm">
            <label class="form-label">Healing Surges</label>
            <input v-model="fieldHealingSurges" class="form-input" placeholder="9 + Con" />
          </div>
        </div>
        <div class="form-field">
          <label class="form-label">Defense Bonuses <span class="form-hint">(applied automatically)</span></label>
          <input v-model="fieldDefenseBonuses" class="form-input" placeholder="+2 Fortitude — or +1 Reflex, +1 Will" />
        </div>
        <div class="form-row">
          <div class="form-field form-field--grow">
            <label class="form-label">Class Skills <span class="form-hint">(the list players pick from)</span></label>
            <input v-model="fieldClassSkills" class="form-input" placeholder="Athletics, Endurance, Heal, Intimidate, Streetwise" />
          </div>
          <div class="form-field form-field--sm">
            <label class="form-label">Trained Skills <span class="form-hint">(choose how many)</span></label>
            <input v-model="fieldSkillChoices" type="number" min="1" max="8" class="form-input" placeholder="3" />
          </div>
        </div>
        <div class="form-field">
          <label class="form-label">Proficiencies <span class="form-hint">(recognized armor/shields/weapon groups apply automatically)</span></label>
          <textarea v-model="fieldProficiencies" class="form-textarea" rows="2" placeholder="Cloth, leather, hide; light shield; simple melee, military melee" />
        </div>
        <div class="form-field">
          <label class="form-label">Counts As <span class="form-hint">(official classes this one also counts as — their feats, paragon paths and epic destinies open up)</span></label>
          <input v-model="fieldCountsAs" class="form-input" placeholder="Avenger, Assassin" />
        </div>
        <div class="form-field">
          <label class="form-label">Class Features <span class="form-hint">(one per line: Name: description — use | between options for a choice)</span></label>
          <textarea v-model="fieldClassFeatures" class="form-textarea" rows="4" />
        </div>
      </section>

      <!-- ── Description (all) ────────────────────────── -->
      <section class="form-section">
        <h2 class="form-section-title">Description</h2>
        <div class="form-field">
          <label class="form-label">
            <template v-if="resolvedCategory === 'feat'">Additional Notes</template>
            <template v-else-if="resolvedCategory === 'monster'">Lore / Description</template>
            <template v-else>Description / Notes</template>
          </label>
          <textarea v-model="description" class="form-textarea" rows="4" />
        </div>
      </section>

      <!-- ── Mechanical rules (visual rule editor) ──────── -->
      <section v-if="!isOverlay || overlayAuthorable" class="form-section">
        <h2 v-if="isOverlay && overlayKind === 'replace'" class="form-section-title">
          Rules <span class="rules-optional">these REPLACE the official entry's own</span>
        </h2>
        <h2 v-else-if="isOverlay" class="form-section-title">
          Rules to add <span class="rules-optional">these apply on top of the official entry's own</span>
        </h2>
        <h2 v-else class="form-section-title">Rules <span class="rules-optional">optional — bonuses &amp; grants that apply in the builder</span></h2>
        <p v-if="isOverlay && overlayKind === 'replace' && !hasAdvancedRules" class="form-hint-block">
          These stand in for the official entry's rules entirely. Removing them all leaves the
          entry with none — that is what a replacement with no rules means.
        </p>
        <p v-else-if="isOverlay && !hasAdvancedRules" class="form-hint-block">
          These apply whenever the official entry does. One exception, because the feat asks you to
          choose: a “Grant” of a Class Feature added to <strong>Hybrid Talent</strong> joins that feat's
          pick as an extra option, tagged homebrew, and is handed over when you choose it.
        </p>
        <p v-if="hasAdvancedRules" class="rules-locked-note">
          <template v-if="entryId">
            This entry carries advanced imported rules (choices, modifications…)
            that the visual editor can't represent yet. They're preserved as-is;
            visual editing is disabled to protect them.
          </template>
          <template v-else-if="templateRules && resolvedCategory === 'feat'">
            This feat keeps the official feat's own rules ({{ templateRules.length }}), so it asks for the same
            choice — Hybrid Talent's class feature, a skill, a weapon — as a pick of its own: a character can hold it
            alongside the original or another copy. They are saved with it; the Benefit text above is what the sheet
            shows.
          </template>
          <template v-else-if="templateRules">
            This class keeps {{ parentClassName || 'the official class' }}'s own rules: its class features,
            proficiencies, build choice and at-will picks ({{ templateRules.length }} rules), and it offers
            {{ parentClassName || 'that class' }}'s powers. They are saved with it. Hit points, healing surges,
            defenses and class skills come from the fields above, so edit those to change them.
          </template>
          <template v-else>
            The template you started from carries advanced rules (choices,
            modifications…) the visual editor can't copy yet — they won't carry
            over to this new entry. Its text and stats did.
          </template>
        </p>
        <RuleNodeEditor v-else ref="rulesEditorRef" v-model="authoredRules" />
      </section>

      <!-- ── Actions ───────────────────────────────────── -->
      <div class="editor-actions">
        <p v-if="error" class="editor-error">{{ error }}</p>
        <router-link :to="`/homebrew/${packId}`" class="editor-btn editor-btn--cancel">Cancel</router-link>
        <button type="submit" class="editor-btn editor-btn--save" :disabled="saving">
          {{ saving ? 'Saving…' : isEditing ? 'Save Changes' : 'Create Entry' }}
        </button>
      </div>
      </form>

      <!-- Right: live preview -->
      <aside class="editor-preview">
        <EntryPreview
          :category="resolvedCategory"
          :name="name"
          :level="typeof level === 'number' ? level : null"
          :class-name="className"
          :tier="tier"
          :power-usage="powerUsage"
          :power-type="powerType"
          :action-type="actionType"
          :attack-type="attackType"
          :display-text="displayText"
          :keywords="keywordsInput"
          :flavor="flavor"
          :short-description="shortDescription"
          :description="description"
          :print-prereqs="printPrereqs"
          :fields="previewFields"
          :magic-item-type="isPlainItem ? undefined : magicItemType"
          :rarity="rarity"
          :item-slot="itemSlot"
          :gold-cost="goldCost"
        />
      </aside>
    </div>
  </div>
</template>

<style scoped>
.rules-optional {
  font-size: var(--text-xs); font-weight: 400; text-transform: none;
  letter-spacing: 0; color: var(--text-muted); margin-left: 8px;
}
.rules-locked-note {
  font-size: var(--text-sm); color: var(--text-muted); font-style: italic;
  padding: 8px 10px; border: 1px dashed var(--border-subtle); border-radius: var(--border-radius);
  margin: 0;
}
.editor-page {
  max-width: 1100px;
  margin: 0 auto;
  padding: var(--space-6) var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}
.editor-layout {
  display: grid;
  grid-template-columns: 1fr 300px;
  gap: var(--space-4);
  align-items: start;
}
.editor-preview {
  position: sticky;
  top: 80px;
}
.monster-redirect {
  text-align: center;
  padding: 40px 20px;
  background: var(--bg-secondary);
  border: 1px dashed var(--border-primary);
  border-radius: var(--border-radius-md);
}
.monster-redirect h2 { margin: 0 0 8px; }
.monster-redirect p { color: var(--text-secondary); margin: 0 0 16px; }
.redirect-btn {
  display: inline-block;
  padding: 8px 24px;
  background: var(--accent);
  color: #fff;
  border-radius: var(--border-radius);
  text-decoration: none;
  font-weight: 600;
}
.redirect-btn:hover { background: var(--accent-light, #9e7fcb); }
@media (max-width: 1023px) {
  .editor-layout { grid-template-columns: 1fr; }
  .editor-preview { position: static; }
}

.editor-header { display: flex; flex-direction: column; gap: var(--space-1); }
.editor-back {
  font-size: var(--text-sm);
  color: var(--text-muted);
  text-decoration: none;
}
.editor-back:hover { color: var(--text-primary); }
.editor-title { font-size: var(--text-xl); font-weight: 700; margin: 0; }

.editor-loading { text-align: center; color: var(--text-muted); padding: 48px 0; }

.editor-form { display: flex; flex-direction: column; gap: var(--space-4); }

.form-section {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.form-section-title {
  font-size: var(--text-sm);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
  margin: 0 0 var(--space-1);
  padding-bottom: var(--space-2);
  border-bottom: 1px solid var(--border-subtle);
}

.form-subsection {
  font-size: var(--text-xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
  margin: var(--space-1) 0 0;
}

.form-row { display: flex; gap: var(--space-3); flex-wrap: wrap; }
.form-field { display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 140px; }
.form-field--grow { flex: 2; min-width: 200px; }
.form-field--sm { flex: 0 0 100px; min-width: 80px; }
.form-field--xs { flex: 0 0 80px; min-width: 60px; }

.form-label {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}
.form-hint { font-weight: 400; text-transform: none; letter-spacing: 0; color: var(--text-muted); }
.form-hint-block { margin: 4px 0 0; font-size: var(--text-xs); color: var(--text-muted); line-height: 1.4; }
.form-hint-block--bad { color: var(--accent-red, #d95b5b); }

.form-input, .form-textarea, .form-select {
  padding: 7px 10px;
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-sm);
  font-family: inherit;
  width: 100%;
  box-sizing: border-box;
}
.form-input:focus, .form-textarea:focus, .form-select:focus {
 
  border-color: var(--accent-purple);
}
.form-textarea { resize: vertical; }

/* Start-from-existing template bar */
.template-bar {
  margin-bottom: var(--space-3); padding: var(--space-2) var(--space-3);
  border: 1px dashed var(--border-primary); border-radius: var(--border-radius-sm);
  background: var(--bg-surface);
}
.template-toggle {
  background: none; border: none; color: var(--accent-gold);
  font-size: var(--text-sm); font-weight: 600; cursor: pointer; padding: 0;
}
.template-hint { font-size: var(--text-xs); color: var(--text-muted); margin-left: var(--space-2); }
.template-picker { margin-top: var(--space-2); }
.template-loading { font-size: var(--text-xs); color: var(--text-muted); padding: 6px 2px; }
.template-results { list-style: none; margin: 6px 0 0; padding: 0; max-height: 260px; overflow-y: auto;
  border: 1px solid var(--border-subtle); border-radius: var(--border-radius-sm); }
.template-result {
  display: flex; justify-content: space-between; align-items: center; gap: var(--space-2);
  width: 100%; text-align: left; background: none; border: none; cursor: pointer;
  padding: 7px 10px; color: var(--text-primary); font-size: var(--text-sm);
  border-bottom: 1px solid var(--border-subtle);
}
.template-result:hover { background: var(--bg-hover); }
.template-result-name { font-weight: 500; }
.template-result-sub { font-size: var(--text-2xs); color: var(--text-muted); flex-shrink: 0; }
.template-note { font-size: var(--text-xs); color: var(--power-at-will, #5bbd72); margin: var(--space-2) 0 0; }

/* Overlay ("tweak an official entry") target row. */
.overlay-target {
  display: flex; align-items: baseline; flex-wrap: wrap; gap: var(--space-2);
  margin-top: 6px; padding: 8px 10px;
  border: 1px solid var(--border-primary); border-radius: var(--border-radius); background: var(--bg-secondary);
}
.overlay-target-name { font-weight: 600; }
.overlay-target-id { font-size: var(--text-2xs); color: var(--text-muted); font-family: var(--font-mono, monospace); }
.overlay-target-change {
  margin-left: auto; font-size: var(--text-xs); background: none; cursor: pointer;
  border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm); padding: 2px 8px; color: var(--text-secondary);
}

/* An overlay's own fields: label above, value beside a remove button.
   Stacks on a phone like every other form row here. */
.overlay-spec { margin-bottom: var(--space-3); }
.overlay-spec-row { display: flex; align-items: flex-start; gap: 6px; }
.overlay-spec-input { flex: 1; min-width: 0; resize: vertical; font-family: inherit; }
.overlay-spec-del {
  flex: 0 0 auto; width: 30px; min-height: 30px; line-height: 1;
  font-size: var(--text-lg); background: none; cursor: pointer; color: var(--text-muted);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm);
}
.overlay-spec-del:hover { color: var(--text-primary); border-color: var(--accent-gold); }
.overlay-spec-add {
  flex: 0 0 auto; padding: 0 12px; min-height: 34px; font-size: var(--text-xs);
  background: none; cursor: pointer; color: var(--text-secondary);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm);
}
.overlay-spec-add:hover { color: var(--accent-gold); border-color: var(--accent-gold); }

.detected-bonuses { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin-top: 5px; }
.detected-label { font-size: var(--text-2xs); color: var(--text-muted); }
.detected-chip {
  font-size: var(--text-3xs); font-weight: 600; padding: 1px 7px; border-radius: var(--border-radius-md);
  background: rgba(196,163,90,0.14); border: 1px solid rgba(196,163,90,0.35); color: var(--accent-gold);
}

.editor-actions {
  display: flex;
  gap: var(--space-3);
  align-items: center;
  justify-content: flex-end;
  padding: var(--space-3) 0;
}

.editor-error { flex: 1; font-size: var(--text-xs); color: var(--accent-red); margin: 0; }

.editor-btn {
  padding: 8px 20px;
  border-radius: var(--border-radius-sm);
  font-size: var(--text-sm);
  font-weight: 600;
  cursor: pointer;
  border: 1px solid var(--border-primary);
  background: var(--bg-active);
  color: var(--text-secondary);
  text-decoration: none;
  display: inline-block;
}
.editor-btn:hover:not(:disabled) { background: var(--bg-hover); color: var(--text-primary); }
.editor-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.editor-btn--cancel { color: var(--text-muted); }
.editor-btn--save {
  background: rgba(155,109,217,0.12);
  border-color: rgba(155,109,217,0.4);
  color: var(--accent-purple);
}
.editor-btn--save:hover:not(:disabled) { background: rgba(155,109,217,0.22); }

@media (max-width: 767px) {
  .editor-page { padding: var(--space-2); }
  .form-row { flex-direction: column; }
  .form-field--sm, .form-field--xs { flex: 1; min-width: unset; }
}
</style>
