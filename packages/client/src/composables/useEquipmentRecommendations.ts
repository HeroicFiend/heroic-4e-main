/**
 * Slot-aware equipment recommendation engine for the V3 builder.
 *
 * Returns recommendations keyed by equipment slot (armor, mainHand, offHand, etc.)
 * plus a separate gear array for non-slot items (Adventurer's Kit, ammo, ritual book).
 *
 * Reactive: recommendations disappear as slots get filled and reappear if cleared.
 * Ports role-based weapon intelligence from V1's useStarterEquipment.ts.
 */

import { ref, computed } from 'vue';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import { getStartingGoldBudget, BASE_ARMOR_AC } from '@heroic4e/shared/rules/constants.js';

// ── Types ──────────────────────────────────────────────────────

export interface RecommendedItem {
  name: string;
  reason: string;
  slot: string;
  estimatedCost?: number;
  isBundle?: boolean;
  bundleContents?: string[];
  ammo?: string;          // Ammunition item name for ranged weapons
  magicItemLevel?: number;
}

export interface GoldBudget {
  standardGold: number;
  magicItemLevels: number[];
}

export interface MagicItemSlot {
  slot: string;
  level: number;
  label: string;         // e.g., "Lv4 Magic Weapon"
}

// ── Cached base item prices (fetched once from API) ───────────

interface BaseItemData {
  name: string;
  cost: number | null;
}

const baseItemCache = ref<Map<string, BaseItemData>>(new Map());
let fetchedBaseItems = false;

const BASE_ITEM_NAMES = [
  // Armor
  'Plate Armor', 'Scale Armor', 'Chainmail', 'Hide Armor', 'Leather Armor', 'Cloth Armor (Basic Clothing)',
  // Weapons
  'Longsword', 'Bastard Sword', 'Short Sword', 'Dagger', 'Mace', 'Quarterstaff',
  'Greataxe', 'Greatsword', 'Warhammer', 'Maul', 'Hand Crossbow', 'Shortbow', 'Longbow',
  'Rapier', 'Battleaxe', 'Spear', 'Javelin', 'Flail', 'Scimitar', 'Fullblade',
  // Shields
  'Light Shield', 'Heavy Shield',
  // Gear
  "Adventurer's Kit", 'Holy Symbol', 'Ritual Book', 'Lute', 'Ki Focus',
  'Arrows', 'Crossbow Bolts', 'Sling Bullets',
  // Ritual components + skill kits (suggested rows showed no gp because
  // these were missing from the price prefetch)
  'Alchemical Reagents (Arcana)', 'Mystic Salves (Heal)', 'Rare Herbs (Nature)',
  'Sanctified Incense (Religion)', "Thieves' Tools", "Climber's Kit",
];

async function fetchBaseItems() {
  if (fetchedBaseItems) return;
  fetchedBaseItems = true;

  const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '';
  try {
    const results = await Promise.all(
      BASE_ITEM_NAMES.map(async (name) => {
        const params = new URLSearchParams({ nameExact: name, level: '30', limit: '1' });
        const url = BASE ? `${BASE}/api/builder/equipment?${params}` : `/api/builder/equipment?${params}`;
        const res = await fetch(url);
        if (!res.ok) return null;
        const data = await res.json();
        const items = data.items || data;
        if (items.length === 0) return null;
        return { name: items[0].name, cost: items[0].goldCost } as BaseItemData;
      })
    );
    const map = new Map<string, BaseItemData>();
    for (const item of results) {
      if (item) map.set(item.name, item);
    }
    baseItemCache.value = map;
  } catch { /* silent — recs show without costs */ }
}

function cost(name: string): number | undefined {
  return baseItemCache.value.get(name)?.cost ?? undefined;
}

// ── Armor ranking by AC ────────────────────────────────────────

const ARMOR_NAME_MAP: Record<string, string> = {
  plate: 'Plate Armor', scale: 'Scale Armor', chain: 'Chainmail',
  chainmail: 'Chainmail', hide: 'Hide Armor', leather: 'Leather Armor',
  cloth: 'Cloth Armor (Basic Clothing)',
};

const ARMOR_PRIORITY = Object.entries(BASE_ARMOR_AC)
  .filter(([key]) => key !== 'chainmail')
  .map(([key, { ac }]) => ({ keyword: key, name: ARMOR_NAME_MAP[key] || key, ac }))
  .sort((a, b) => b.ac - a.ac);

function getBestArmor(profs: string[]): RecommendedItem | null {
  const joined = profs.join(' ').toLowerCase();
  for (const a of ARMOR_PRIORITY) {
    if (joined.includes(a.keyword)) {
      return { name: a.name, reason: `Best armor you're proficient with (+${a.ac} AC)`, slot: 'armor', estimatedCost: cost(a.name) };
    }
  }
  return null;
}

// ── Role-based weapon suggestions (ported from V1) ─────────────

function isImplementPrimary(weaponProfs: string[], implProfs: string[]): boolean {
  if (implProfs.length === 0) return false;
  return !weaponProfs.some(p => p.toLowerCase().includes('military melee'));
}

function getWeaponRecs(
  weaponProfs: string[],
  implProfs: string[],
  role: string | null,
  keyAbilities: string,
  raceName: string | null,
): RecommendedItem[] {
  const profs = weaponProfs.map(p => p.toLowerCase());
  const abilities = keyAbilities.toLowerCase();
  const raceLower = (raceName || '').toLowerCase();

  const hasMilitaryMelee  = profs.some(p => p.includes('military melee'));
  const hasSimpleMelee    = profs.some(p => p.includes('simple melee'));
  const hasMilitaryRanged = profs.some(p => p.includes('military ranged'));
  const hasSimpleRanged   = profs.some(p => p.includes('simple ranged'));
  const hasLightBlades    = profs.some(p => p.includes('short sword') || p.includes('dagger') || p.includes('shuriken'));
  const hasHandCrossbow   = profs.some(p => p.includes('hand crossbow'));
  const hasLongbow        = profs.some(p => p.includes('longbow') || p.includes('long bow'));
  const hasShortbow       = profs.some(p => p.includes('shortbow') || p.includes('short bow'));
  const hasRapier         = profs.some(p => p.includes('rapier'));
  const hasFullblade      = profs.some(p => p.includes('fullblade'));

  const isSTR = abilities.includes('str');
  const isDEX = abilities.includes('dex');
  const isCHA = abilities.includes('cha');
  const isWIS = abilities.includes('wis');
  const isCON = abilities.includes('con');
  const isINT = abilities.includes('int');

  const isDefender   = role === 'Defender';
  const isStriker    = role === 'Striker';
  const isLeader     = role === 'Leader';
  const isController = role === 'Controller';

  // Implement-primary classes just need a backup weapon
  if (isImplementPrimary(weaponProfs, implProfs)) {
    const items: RecommendedItem[] = [];
    const hasStaffImpl = implProfs.some(i => i.toLowerCase().includes('staff'));
    if (!hasStaffImpl && (hasSimpleMelee || hasLightBlades)) {
      items.push({ name: 'Dagger', reason: 'Light backup weapon; also throwable', slot: 'mainHand', estimatedCost: cost('Dagger') });
    }
    if (hasSimpleMelee && (isLeader || isController) && isWIS) {
      items.push({ name: 'Mace', reason: 'Reliable simple weapon for WIS-based casters', slot: 'mainHand', estimatedCost: cost('Mace') });
    }
    return items;
  }

  const items: RecommendedItem[] = [];

  // ── Defenders
  if (isDefender) {
    if (hasMilitaryMelee && isSTR) {
      items.push({ name: 'Longsword', reason: 'Reliable one-handed military weapon — pair with a shield', slot: 'mainHand', estimatedCost: cost('Longsword') });
    } else if (hasMilitaryMelee && (isCON || isINT)) {
      items.push({ name: 'Longsword', reason: 'Standard melee weapon for your build', slot: 'mainHand', estimatedCost: cost('Longsword') });
    } else if (hasSimpleMelee) {
      items.push({ name: 'Mace', reason: 'Solid simple weapon for Defenders', slot: 'mainHand', estimatedCost: cost('Mace') });
    }
  }
  // ── Strikers
  else if (isStriker) {
    if (hasMilitaryMelee && isSTR) {
      items.push({ name: 'Greataxe', reason: 'High-damage two-handed weapon for STR Strikers', slot: 'mainHand', estimatedCost: cost('Greataxe') });
    } else if (isDEX && (hasMilitaryMelee || hasLightBlades)) {
      items.push({ name: 'Short Sword', reason: 'Primary light blade for DEX Striker powers', slot: 'mainHand', estimatedCost: cost('Short Sword') });
      items.push({ name: 'Dagger', reason: 'Off-hand for dual-wielding; throwable', slot: 'offHand', estimatedCost: cost('Dagger') });
    } else if (hasRapier) {
      items.push({ name: 'Rapier', reason: 'Class-specific weapon for your build', slot: 'mainHand', estimatedCost: cost('Rapier') });
    } else if (hasFullblade) {
      items.push({ name: 'Fullblade', reason: 'Your class signature weapon — high damage', slot: 'mainHand', estimatedCost: cost('Fullblade') });
    }
    // Ranged for strikers
    if ((hasMilitaryRanged || hasLongbow) && (isSTR || isDEX)) {
      items.push({ name: 'Longbow', reason: 'High-damage ranged weapon', slot: 'mainHand', estimatedCost: cost('Longbow'), ammo: 'Arrows' });
    } else if ((hasSimpleRanged || hasHandCrossbow) && isCHA) {
      items.push({ name: 'Hand Crossbow', reason: 'Backup ranged weapon for CHA Strikers', slot: 'mainHand', estimatedCost: cost('Hand Crossbow'), ammo: 'Crossbow Bolts' });
    }
  }
  // ── Leaders
  else if (isLeader) {
    if (hasMilitaryMelee && (isSTR || isCHA)) {
      items.push({ name: 'Longsword', reason: 'Standard military melee for Leaders', slot: 'mainHand', estimatedCost: cost('Longsword') });
    } else if (hasSimpleMelee && isWIS) {
      items.push({ name: 'Mace', reason: 'Classic WIS Leader weapon — pairs with Holy Symbol', slot: 'mainHand', estimatedCost: cost('Mace') });
    } else if (hasSimpleMelee) {
      items.push({ name: 'Mace', reason: 'Reliable simple weapon for Leaders', slot: 'mainHand', estimatedCost: cost('Mace') });
    }
  }
  // ── Controllers
  else if (isController) {
    if (hasMilitaryMelee) {
      items.push({ name: 'Longsword', reason: 'Military melee for Controllers who mix it up', slot: 'mainHand', estimatedCost: cost('Longsword') });
    } else if (hasSimpleMelee) {
      items.push({ name: 'Dagger', reason: 'Light backup weapon; throwable', slot: 'mainHand', estimatedCost: cost('Dagger') });
    }
  }
  // ── Fallback
  else {
    if (hasMilitaryMelee) {
      items.push({ name: 'Longsword', reason: 'Standard military melee weapon', slot: 'mainHand', estimatedCost: cost('Longsword') });
    } else if (hasSimpleMelee) {
      items.push({ name: 'Quarterstaff', reason: 'Versatile simple weapon', slot: 'mainHand', estimatedCost: cost('Quarterstaff') });
    }
  }

  // Ranged fallback for non-strikers
  if (!isStriker) {
    if (hasMilitaryRanged && !items.some(i => i.ammo)) {
      items.push({ name: 'Longbow', reason: 'Ranged option for distance attacks', slot: 'mainHand', estimatedCost: cost('Longbow'), ammo: 'Arrows' });
    } else if ((hasSimpleRanged || hasHandCrossbow) && !items.some(i => i.ammo)) {
      items.push({ name: 'Hand Crossbow', reason: 'Backup ranged weapon', slot: 'mainHand', estimatedCost: cost('Hand Crossbow'), ammo: 'Crossbow Bolts' });
    }
  }

  // Race-specific
  if (raceLower.includes('dragonborn') && !items.some(i => i.name === 'Javelin')) {
    items.push({ name: 'Javelin', reason: 'Throwable backup ranged option', slot: 'mainHand', estimatedCost: cost('Javelin') });
  }
  if (raceLower.includes('halfling') && !items.some(i => i.name.includes('Crossbow'))) {
    items.push({ name: 'Hand Crossbow', reason: 'Halfling racial proficiency', slot: 'mainHand', estimatedCost: cost('Hand Crossbow'), ammo: 'Crossbow Bolts' });
  }

  return items;
}

// ── Implement suggestions ──────────────────────────────────────

const IMPLEMENT_MAP: Record<string, { name: string; reason: string }> = {
  'holy symbol': { name: 'Holy Symbol', reason: 'Required implement for divine powers' },
  'staff':       { name: 'Quarterstaff', reason: 'Doubles as weapon and staff implement' },
  'orb':         { name: 'Orb Implement', reason: 'Arcane orb implement' },
  'wand':        { name: 'Wand Implement', reason: 'Arcane wand implement' },
  'rod':         { name: 'Rod Implement', reason: 'Arcane rod implement' },
  'tome':        { name: 'Tome Implement', reason: 'Required for tome-based powers' },
  'totem':       { name: 'Totem', reason: 'Primal totem implement' },
  'ki focus':    { name: 'Ki Focus', reason: 'Required for psionic/monk powers' },
};

function getImplementRecs(implProfs: string[]): RecommendedItem[] {
  const items: RecommendedItem[] = [];
  const seen = new Set<string>();
  for (const prof of implProfs) {
    const pl = prof.toLowerCase();
    for (const [key, val] of Object.entries(IMPLEMENT_MAP)) {
      if (pl.includes(key) && !seen.has(val.name)) {
        seen.add(val.name);
        items.push({ name: val.name, reason: val.reason, slot: 'implement', estimatedCost: cost(val.name) });
      }
    }
  }
  return items;
}

// ── Main composable ────────────────────────────────────────────

export function useEquipmentRecommendations() {
  const store = useBuilderV3Store();

  fetchBaseItems();

  const budget = computed<GoldBudget>(() => {
    const level = store.level;
    const standardGold = getStartingGoldBudget(level);
    const magicItemLevels: number[] = [];
    if (level >= 2) {
      magicItemLevels.push(level + 1);
      magicItemLevels.push(level);
      if (level >= 3) magicItemLevels.push(level - 1);
    }
    return { standardGold, magicItemLevels };
  });

  /** Which slots are currently occupied */
  const filledSlots = computed(() => {
    const filled = new Set<string>();
    for (const item of store.selectedEquipmentList) {
      if (item.equippedSlot) filled.add(item.equippedSlot);
    }
    return filled;
  });

  /** Which gear items are already owned (by name) */
  const ownedGearNames = computed(() => {
    const names = new Set<string>();
    for (const item of store.selectedEquipmentList) {
      names.add(item.name);
    }
    return names;
  });

  /** Slot recommendations — one per slot, filtered out if slot is already filled */
  const slotRecommendations = computed<Map<string, RecommendedItem>>(() => {
    const profs = store.proficiencies;
    if (profs.length === 0) return new Map();

    const keyAbilities = store.classKeyAbilities || store.classBaseKeyAbilities || '';
    // V3 store doesn't track class role directly — infer from grantedNames/IDs
    const grantedLower = [...store.grantedNames].map(n => n.toLowerCase());
    const role = grantedLower.some(n => n.includes('defender')) ? 'Defender'
      : grantedLower.some(n => n.includes('striker')) ? 'Striker'
      : grantedLower.some(n => n.includes('leader')) ? 'Leader'
      : grantedLower.some(n => n.includes('controller')) ? 'Controller'
      : null;
    const raceName = store.raceName || null;
    const filled = filledSlots.value;

    const recs = new Map<string, RecommendedItem>();

    // Armor
    if (!filled.has('armor')) {
      const armorProfs = profs.filter(p => p.toLowerCase().includes('armor'));
      const armor = getBestArmor(armorProfs);
      if (armor) recs.set('armor', armor);
    }

    // Shield / Off Hand
    if (!filled.has('shield') && !filled.has('offHand')) {
      // Check if main hand is two-handed (don't recommend shield)
      const mainItem = store.selectedEquipmentList.find(e => e.equippedSlot === 'mainHand');
      const isTwoHanded = mainItem?.handsRequired?.toLowerCase() === 'two-handed' ||
                          (mainItem as any)?.versatileMode === '2h';
      // Swordmage warding — recommend empty off-hand
      const isSwordmage = (store.className || '').toLowerCase().includes('swordmage');

      if (isSwordmage) {
        recs.set('offHand', {
          name: '— keep empty —',
          reason: 'Swordmage Warding: +CON to AC while off-hand is free',
          slot: 'offHand',
        });
      } else if (!isTwoHanded) {
        // Must be a real "Shield Proficiency (…)" — a bare includes('shield')
        // also matched WEAPON proficiencies like "Weapon Proficiency
        // (Dragontooth Shield…)", starring shields for shieldless classes
        // (PHB Druid/Cleric have no shield proficiency — IWS-verified).
        const hasShieldProf = profs.some(p => p.toLowerCase().startsWith('shield proficiency'));
        if (hasShieldProf) {
          recs.set('shield', { name: 'Light Shield', reason: 'Shield proficiency — +1 AC', slot: 'shield', estimatedCost: cost('Light Shield') });
        }
      }
    }

    // Weapons (main hand and possibly off hand)
    const weaponProfs = profs.filter(p => {
      const pl = p.toLowerCase();
      return (pl.includes('weapon') || pl.includes('simple melee') || pl.includes('military melee') ||
              pl.includes('simple ranged') || pl.includes('military ranged') ||
              pl.includes('short sword') || pl.includes('dagger'))
        && !pl.includes('armor') && !pl.includes('implement');
    });
    const implProfs = profs.filter(p => p.toLowerCase().includes('implement'));
    const weaponRecs = getWeaponRecs(weaponProfs, implProfs, role, keyAbilities, raceName);

    for (const rec of weaponRecs) {
      const targetSlot = rec.slot === 'offHand' ? 'offHand' : 'mainHand';
      if (!filled.has(targetSlot) && !recs.has(targetSlot)) {
        recs.set(targetSlot, { ...rec, slot: targetSlot });
      }
    }

    // Implement
    if (!filled.has('implement')) {
      const implRecs = getImplementRecs(implProfs);
      // Only suggest first (highest priority) implement
      if (implRecs.length > 0) {
        recs.set('implement', implRecs[0]);
      }
    }

    return recs;
  });

  /** Gear recommendations — non-slot items like Adventurer's Kit, ammo, ritual book */
  const gearRecommendations = computed<RecommendedItem[]>(() => {
    const owned = ownedGearNames.value;
    const items: RecommendedItem[] = [];

    // Adventurer's Kit
    if (!owned.has("Adventurer's Kit")) {
      items.push({
        name: "Adventurer's Kit",
        reason: 'Standard survival bundle',
        slot: 'gear',
        estimatedCost: cost("Adventurer's Kit"),
        isBundle: true,
        bundleContents: ['Backpack', 'Bedroll', 'Flint and Steel', 'Belt Pouch', 'Trail Rations (10 days)', 'Hempen Rope (50 ft.)', 'Sunrod x2', 'Waterskin'],
      });
    }

    // Ammunition — check if any equipped or recommended weapon uses ammo
    const allWeaponRecs = [...slotRecommendations.value.values()].filter(r => r.ammo);
    const equippedWeapons = store.selectedEquipmentList.filter(e =>
      e.equippedSlot === 'mainHand' || e.equippedSlot === 'offHand'
    );

    const neededAmmo = new Set<string>();
    for (const rec of allWeaponRecs) {
      if (rec.ammo) neededAmmo.add(rec.ammo);
    }
    for (const weapon of equippedWeapons) {
      const wg = (weapon.weaponGroup || '').toLowerCase();
      if (wg.includes('bow')) neededAmmo.add('Arrows');
      if (wg.includes('crossbow')) neededAmmo.add('Crossbow Bolts');
      if (wg.includes('sling')) neededAmmo.add('Sling Bullets');
    }
    for (const ammo of neededAmmo) {
      if (!owned.has(ammo)) {
        items.push({ name: ammo, reason: 'Ammunition for your ranged weapon', slot: 'gear', estimatedCost: cost(ammo) });
      }
    }

    // Full trained-skill set: user picks PLUS class/feature auto-training
    // (Cleric's Religion arrives as a grant, not a pick).
    const trained = new Set([...store.trainedSkillNames, ...(store.trainedSkillSet as Set<string>)]);
    for (const id of store.grantedIds) {
      if (id.startsWith('ID_INTERNAL_SKILL_TRAINING_')) {
        const skillName = store.nameMap[id];
        if (skillName) trained.add(skillName);
      }
    }

    // Ritual users (Ritual Casting grant, Ritual Caster feat, or rituals
    // already in the book) — the book itself plus components matching the
    // key skills they're actually trained in. Names verified against the
    // live equipment DB 2026-07-24.
    const isRitualCaster = [...store.grantedNames].some(n =>
      n.toLowerCase().includes('ritual cast') || n.toLowerCase().includes('ritual caster')
    ) || store.acquiredRituals.length > 0;
    if (isRitualCaster) {
      if (!owned.has('Ritual Book')) {
        items.push({ name: 'Ritual Book', reason: 'Required to learn and perform rituals', slot: 'gear', estimatedCost: cost('Ritual Book') });
      }
      const COMPONENTS: Array<[skill: string, item: string]> = [
        ['Arcana', 'Alchemical Reagents (Arcana)'],
        ['Heal', 'Mystic Salves (Heal)'],
        ['Nature', 'Rare Herbs (Nature)'],
        ['Religion', 'Sanctified Incense (Religion)'],
      ];
      for (const [skill, item] of COMPONENTS) {
        if (trained.has(skill) && !owned.has(item)) {
          items.push({ name: item, reason: `Ritual components for your trained ${skill}`, slot: 'gear', estimatedCost: cost(item) });
        }
      }
    }

    // Trained-skill tools — the classic "you'll want this at the table" kit.
    if (trained.has('Thievery') && !owned.has("Thieves' Tools")) {
      items.push({ name: "Thieves' Tools", reason: "You're trained in Thievery", slot: 'gear', estimatedCost: cost("Thieves' Tools") });
    }
    if (trained.has('Athletics') && !owned.has("Climber's Kit")) {
      items.push({ name: "Climber's Kit", reason: "You're trained in Athletics", slot: 'gear', estimatedCost: cost("Climber's Kit") });
    }

    return items;
  });

  /** Magic item budget slots — which slots get magic items and at what level */
  const magicItemBudget = computed<MagicItemSlot[]>(() => {
    const levels = budget.value.magicItemLevels;
    if (levels.length === 0) return [];

    const slots: MagicItemSlot[] = [];
    if (levels.length >= 1) slots.push({ slot: 'weapon', level: levels[0], label: `Lv${levels[0]} Magic Weapon` });
    if (levels.length >= 2) slots.push({ slot: 'armor', level: levels[1], label: `Lv${levels[1]} Magic Armor` });
    if (levels.length >= 3) slots.push({ slot: 'neck', level: levels[2], label: `Lv${levels[2]} Neck Slot Item` });
    return slots;
  });

  // Legacy flat list for backwards compatibility during migration
  const recommendations = computed<RecommendedItem[]>(() => {
    const items: RecommendedItem[] = [];
    for (const rec of slotRecommendations.value.values()) {
      items.push(rec);
    }
    items.push(...gearRecommendations.value);
    return items;
  });

  const totalEstimatedCost = computed(() =>
    recommendations.value
      .filter(r => !r.magicItemLevel)
      .reduce((sum, r) => sum + (r.estimatedCost ?? 0), 0)
  );

  return {
    budget,
    recommendations,          // Legacy flat list
    slotRecommendations,      // Map<slot, RecommendedItem> — for new slot UI
    gearRecommendations,      // RecommendedItem[] — non-slot gear
    magicItemBudget,          // MagicItemSlot[] — magic item budget display
    totalEstimatedCost,
  };
}
