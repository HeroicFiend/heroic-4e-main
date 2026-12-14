/**
 * useEquipmentProficiency — unified proficiency check for equipment items.
 *
 * Replaces two inconsistent functions in EquipmentStep.vue:
 *   - isProficient(item)         (list items, incomplete for weapons)
 *   - isProficientEquipped(item) (equipped items, fragile name matching)
 *
 * Logic mirrors packages/server/src/services/proficiency.ts but reads from
 * the reactive store.proficiencies array (human-readable strings).
 */

import { computed } from 'vue';
import { useItemBrowserSubject } from './itemBrowserCharacter.js';
import { superiorImplementProficiency, implementProficiencyTypes, singularImplementType } from '../utils/weaplimentRules.js';
import { isSuperiorImplement } from './equipmentSlot.js';
import { isWeaponProficiencyName } from '../utils/weaponProficient.js';
import { implementTypeFromName } from '@heroic4e/shared/rules/attackRiders.js';

/** The implement type a superior implement belongs to — its Group ("Totem")
 *  when the row carries one, else the type word in its name ("Farseeing
 *  totem"). Lowercased, singular. */
function superiorImplementType(item: ProficiencyItem): string | null {
  const group = (item.weaponGroup ?? '').trim();
  if (group) return singularImplementType(group);
  const name = (item.baseName || item.name || '').trim().toLowerCase();
  const fromName = implementTypeFromName(name, { looseSuffix: true });
  if (fromName) return singularImplementType(fromName);
  // The PHB3 names end in the type: "Farseeing totem", "Accurate orb",
  // "Mindwarp staff" — and "Astral symbol", a holy symbol.
  const last = /\b(ki focus|holy symbol|symbol|totem|staff|orb|rod|wand|tome)$/.exec(name)?.[1];
  return last === 'symbol' ? 'holy symbol' : last ?? null;
}

// ── Types ──────────────────────────────────────────────────────

export interface ProficiencyResult {
  proficient: boolean;
  reason: string;
  confidence: 'full' | 'partial';
  /** Usable, with a limit worth showing on the slot (a superior implement
   *  wielded as a plain one: its properties need the feat). */
  note?: string;
}

/** Minimal item shape accepted by checkProficiency — works with both
 *  EquipmentItem (list) and StoredEquipItem (equipped). */
export interface ProficiencyItem {
  name: string;
  /** The base item's own name when an enchantment has composed a display name over it. */
  baseName?: string | null;
  /** Superior implements are recognised by this on a SAVED row, which carries no category. */
  internalId?: string | null;
  magicItemType?: string | null;
  category?: string;
  armorType?: string | null;
  /** The compendium's 'Armor Category' — "Chain", "Plate", or a Mordenkainen's armor's own name ("Banded
   *  Mail"). Equipped rows have always carried it; the shop rows carry it since 0.8.304. */
  armorCategory?: string | null;
  weaponGroup?: string | null;
  weaponCategory?: string | null;
  /** 0.8.351 (B-HBW2): the official weapon a custom one is tied to (utils/homebrewWeaponTie.ts) — "Weapon Proficiency
   *  (Longbow)" covers a "Quillwood Longbow" tied to the Longbow. */
  countsAsWeapon?: string | null;
  equippedSlot?: string;
  itemSlot?: string | null;
}

// ── Internals ──────────────────────────────────────────────────

/** The six PHB armor categories → the words a proficiency grant names them by. */
const STANDARD_ARMOR_CATEGORIES: Record<string, string[]> = {
  cloth: ['cloth'],
  leather: ['leather'],
  hide: ['hide'],
  chain: ['chainmail', 'chain'],
  scale: ['scale'],
  plate: ['plate'],
};

/** Keyword → proficiency-name pairs for armor detection by name. The two-word Mordenkainen's armors come
 *  first: "Full Plate" contains "plate" and "Studded Leather" contains "leather", and each needs its own
 *  feat (MME p.10), so the generic word must not get to claim them. */
const ARMOR_KEYWORDS: [string, string][] = [
  ['full plate', 'full plate'],
  ['spiked plate', 'spiked plate'],
  ['banded mail', 'banded mail'],
  ['splint mail', 'splint mail'],
  ['ring mail', 'ring mail'],
  ['studded leather', 'studded leather'],
  ['plate', 'plate'],
  ['scale', 'scale'],
  ['chain', 'chainmail'],
  ['hide', 'hide'],
  ['leather', 'leather'],
  ['cloth', 'cloth'],
];

const SHIELD_KEYWORDS: [string, string][] = [
  ['heavy shield', 'heavy shield'],
  ['light shield', 'light shield'],
];

// ── Composable ─────────────────────────────────────────────────

export function useEquipmentProficiency() {
  // 0.8.353 (B-HBW3): the builder's character, or the one picked in the table's item browser (itemBrowserCharacter).
  const subject = useItemBrowserSubject();

  /** Lowercased proficiency strings, cached reactively. */
  const profsLower = computed(() => subject.value.proficiencies.map(p => p.toLowerCase()));

  // ── Helpers ────────────────────────────────────────────────

  function matchesAnyProf(test: (prof: string) => boolean): boolean {
    return profsLower.value.some(test);
  }

  /** Weapon proficiencies only. 0.8.366: a swordmage's "Implement Proficiency (Heavy Blade group)" matched
   *  the heavy-blade GROUP test below and made the bastard sword and fullblade proficient weapons with no feat. */
  const weaponProfsLower = computed(() => profsLower.value.filter(isWeaponProficiencyName));
  function matchesAnyWeaponProf(test: (prof: string) => boolean): boolean {
    return weaponProfsLower.value.some(test);
  }

  /** Extract the inner value from patterns like "Weapon Proficiency (Longsword)". */
  function extractParenValue(prof: string, prefix: string): string | null {
    const idx = prof.indexOf(prefix);
    if (idx === -1) return null;
    const open = prof.indexOf('(', idx);
    const close = prof.indexOf(')', open);
    if (open === -1 || close === -1) return null;
    return prof.slice(open + 1, close).trim();
  }

  // ── Armor check ────────────────────────────────────────────

  function checkArmor(item: ProficiencyItem): ProficiencyResult {
    const rawArmorType = item.armorType;
    // Guard against the literal string "undefined" from API serialization
    const itemArmorType =
      rawArmorType && rawArmorType !== 'undefined'
        ? rawArmorType.toLowerCase()
        : null;
    const itemName = item.name.toLowerCase();

    // 0.8.304 (AEXp7Zhza5FsQAAbuh7F — reopened a third time, Banded Mail and Splint Mail still offered
    // to a hybrid with no heavy armor): the row's Armor Category names the proficiency outright. The six PHB
    // categories map to the class grants ("Armor Proficiency (Chainmail)"); a Mordenkainen's armor is its own
    // category and needs its own feat ("Armor Proficiency (Banded Mail)", MME p.10) — the name keywords below
    // knew none of them, and said "plate" for Full Plate. Verdict is exact: "plate" is not "full plate".
    const rawCategory = item.armorCategory;
    const category = rawCategory && rawCategory !== 'undefined' ? rawCategory.trim().toLowerCase() : null;
    if (category) {
      const wanted = STANDARD_ARMOR_CATEGORIES[category] ?? [category];
      const named = (p: string) => (extractParenValue(p, 'armor proficiency') ?? p).trim();
      if (matchesAnyProf(p => wanted.includes(named(p)))) {
        return { proficient: true, reason: 'Armor proficiency', confidence: 'full' };
      }
      if (profsLower.value.length === 0) {
        return { proficient: true, reason: 'Proficiencies not loaded', confidence: 'partial' };
      }
      return { proficient: false, reason: `Not proficient with ${(rawCategory ?? '').trim()}`, confidence: 'full' };
    }

    // If we have armorType data, prefer it. Magic armor stores multi-type
    // strings ("Chain, Scale or Plate") — proficiency with ANY listed type
    // qualifies; a single .includes() match never fired on these, so the
    // proficient-only toggle let every magic armor through (a user's mixed
    // browse: "doesn't seem to hide anything").
    // 0.8.303 (AEXp7Zhza5FsQAAbuh7F reopened): the picker's rows carry the armor CATEGORY ("Light",
    // "Heavy", "Shield"), not the type — and "heavy" matched "Shield Proficiency (Heavy)", so a fighter was shown
    // plate and every heavy-shield wearer every heavy suit. A category names no proficiency; only a type does.
    // Category-only rows fall through to the name keywords below (Plate, Chainmail…), which is what decides.
    const CATEGORY_WORDS = new Set(['light', 'heavy', 'shield', 'light armor', 'heavy armor']);
    if (itemArmorType && !CATEGORY_WORDS.has(itemArmorType)) {
      const candidates = itemArmorType.split(/,|\bor\b/).map(s => s.trim()).filter(Boolean).filter(c => !CATEGORY_WORDS.has(c));
      for (const cand of candidates) {
        // Direct inclusion: proficiency "leather" matches armorType "leather"
        if (matchesAnyProf(p => p.includes(cand))) {
          return { proficient: true, reason: 'Armor proficiency', confidence: 'full' };
        }
        // Parenthetical: "Armor Proficiency (Chainmail)" → "chainmail"
        if (matchesAnyProf(p => {
          const inner = extractParenValue(p, 'armor proficiency');
          return inner !== null && inner === cand;
        })) {
          return { proficient: true, reason: 'Armor proficiency (specific)', confidence: 'full' };
        }
      }
      // Known type(s), none proficient — deniable with confidence when the
      // type names are the standard armor vocabulary (guards against exotic
      // labels we can't judge).
      const known = ['cloth', 'leather', 'hide', 'chain', 'chainmail', 'scale', 'plate'];
      if (profsLower.value.length > 0 && candidates.length > 0
        && candidates.every(c => known.some(k => c.includes(k)))) {
        return { proficient: false, reason: `Not proficient with ${itemArmorType}`, confidence: 'full' };
      }
    }

    // Fall back to name-keyword matching (same approach as server)
    for (const [keyword, profName] of ARMOR_KEYWORDS) {
      if (itemName.includes(keyword)) {
        if (matchesAnyProf(p => p.includes(profName) || p.includes(keyword))) {
          return { proficient: true, reason: 'Armor proficiency', confidence: 'full' };
        }
        return { proficient: false, reason: `Not proficient with ${profName} armor`, confidence: 'full' };
      }
    }

    // No proficiency data loaded yet — don't warn
    if (profsLower.value.length === 0) {
      return { proficient: true, reason: 'Proficiencies not loaded', confidence: 'partial' };
    }

    return { proficient: true, reason: 'Armor type not determined', confidence: 'partial' };
  }

  // ── Shield check ───────────────────────────────────────────

  function checkShield(item: ProficiencyItem): ProficiencyResult {
    const itemName = item.name.toLowerCase();
    const itemArmorType =
      item.armorType && item.armorType !== 'undefined'
        ? item.armorType.toLowerCase()
        : null;

    for (const [keyword, profName] of SHIELD_KEYWORDS) {
      const matchesKeyword = itemName.includes(keyword) ||
        (itemArmorType && itemArmorType.includes(keyword));

      if (matchesKeyword) {
        // Check "Shield Proficiency (Light Shield)" or "Light Shields" style
        if (matchesAnyProf(p => p.includes(profName) || p.includes(keyword))) {
          return { proficient: true, reason: 'Shield proficiency', confidence: 'full' };
        }
        // Also check parenthetical form
        if (matchesAnyProf(p => {
          const inner = extractParenValue(p, 'shield proficiency');
          return inner !== null && inner.includes(keyword);
        })) {
          return { proficient: true, reason: 'Shield proficiency (specific)', confidence: 'full' };
        }
        return { proficient: false, reason: `Not proficient with ${profName}`, confidence: 'full' };
      }
    }

    // Generic shield — if proficiencies mention any shield, allow
    if (matchesAnyProf(p => p.includes('shield'))) {
      return { proficient: true, reason: 'Shield proficiency', confidence: 'full' };
    }

    if (profsLower.value.length === 0) {
      return { proficient: true, reason: 'Proficiencies not loaded', confidence: 'partial' };
    }

    return { proficient: false, reason: 'Not proficient with shields', confidence: 'full' };
  }

  // ── Weapon check ───────────────────────────────────────────

  function checkWeapon(item: ProficiencyItem): ProficiencyResult {
    const weaponCategory = item.weaponCategory;
    const weaponName = item.name.toLowerCase();
    const catLower = weaponCategory ? weaponCategory.toLowerCase() : '';

    // 1. Category match: proficiency "simple melee weapons" matches category "simple melee"
    //    Also handles "military ranged weapons" vs "military ranged", etc.
    //    Only possible once the category itself is known — an unmatched
    //    category never denies here, since checks 2/3 below (name/group)
    //    don't need it and used to be skipped entirely when this was
    //    missing, waving through every weapon "proficient" behind a
    //    hybrid's Simple/Military union (AEXp7Zhza5FsQAAbuh7F).
    if (weaponCategory && matchesAnyWeaponProf(p => {
      // Strip trailing "weapons" for comparison: "simple melee weapons" → "simple melee"
      const pNorm = p.replace(/\s*weapons?\s*$/i, '').trim();
      return !!pNorm && (catLower === pNorm || catLower.includes(pNorm) || pNorm.includes(catLower));
    })) {
      return { proficient: true, reason: 'Category proficiency', confidence: 'full' };
    }

    // 2. Specific weapon proficiency: "Weapon Proficiency (Longsword)".
    //    Large/oversized variants ride the same proficiency — the data names
    //    them "Bastard sword (Large)", and RAW a weapon's proficiency covers
    //    its sized versions (tracker p2zOhM4o: prof in a weapon
    //    didn't cover its Large twin while the group proficiency did).
    const baseWeaponName = weaponName
      .replace(/\s*\((?:large|small|huge|gargantuan)\)\s*$/i, '')
      .replace(/^(?:large|small|huge|gargantuan)\s+/i, '')
      .trim();
    const tiedName = (item.countsAsWeapon ?? '').trim().toLowerCase();
    if (matchesAnyWeaponProf(p => {
      const inner = extractParenValue(p, 'weapon proficiency');
      return inner !== null && (inner === weaponName || inner === baseWeaponName || (!!tiedName && inner === tiedName));
    })) {
      return { proficient: true, reason: 'Specific weapon proficiency', confidence: 'full' };
    }

    // 3. Weapon group match: proficiency may reference weapon group (e.g., "Heavy Blade").
    //    A category-qualified grant ("military heavy blades" — Versatile
    //    Duelist) must not leak into other categories: a Superior heavy
    //    blade stays feat-locked (a user's thief saw bastard swords).
    if (item.weaponGroup) {
      const groupLower = item.weaponGroup.toLowerCase();
      if (matchesAnyWeaponProf(p => {
        if (!p.includes(groupLower)) return false;
        const qual = p.match(/\b(simple|military|superior)\b/);
        // No category loaded yet to qualify against — take the group match
        // on its own rather than reject it outright.
        return !qual || !weaponCategory || catLower.includes(qual[1]);
      })) {
        return { proficient: true, reason: 'Weapon group proficiency', confidence: weaponCategory ? 'full' : 'partial' };
      }
    }

    // 4. Superior weapons explicitly not proficient (need feat) — only once
    //    the category is actually known.
    if (weaponCategory && catLower.includes('superior')) {
      return { proficient: false, reason: 'Requires Superior Weapon Proficiency feat', confidence: 'full' };
    }

    // Category never loaded and nothing else (name/group) matched — the one
    // remaining case where we truly can't judge the item, so don't deny it.
    if (!weaponCategory) {
      return { proficient: true, reason: 'Weapon data not loaded', confidence: 'partial' };
    }

    return { proficient: false, reason: 'Not proficient with this weapon', confidence: 'full' };
  }

  // ── Main entry point ───────────────────────────────────────

  /**
   * Determine proficiency for any equipment item (list or equipped).
   *
   * Accepts both EquipmentItem (from API list) and StoredEquipItem
   * (from equipped inventory) — only needs the fields present on each.
   */
  function checkProficiency(item: ProficiencyItem): ProficiencyResult {
    const type = item.magicItemType?.toLowerCase() || '';
    const category = (item.category || '').toLowerCase();
    const slot = item.equippedSlot?.toLowerCase() || '';
    const itemSlot = item.itemSlot?.toLowerCase() || '';

    // Superior implements (PHB3) need Superior Implement Training for that implement — a category the
    // general "no proficiency required" fall-through below waved through (Discord 2026-09-12).
    //
    // The browse row carries the category; the EQUIPPED row does not (StoredEquipItem has no such field),
    // so the check only ever ran in the shop and the slot badge said "No proficiency required" for every
    // owned superior implement — before OR after enchanting. isSuperiorImplement reads the internal id
    // too, which every saved row already has. The feat names the BASE implement ("Accurate orb"), so an
    // enchantment's composed display name ("Accurate orb of Resilient Tenacity +1") must not be what is
    // asked (0.8.308, m6rai8zCpEpFujka8QYR).
    if (isSuperiorImplement(item)) {
      const names = subject.value.featNames;
      const baseName = item.baseName || item.name;
      if (superiorImplementProficiency(baseName, names)) {
        return { proficient: true, reason: 'Superior Implement Training', confidence: 'full' };
      }
      // 0.8.326 (ceFvkOlblAbDqvSUzyvm — a druid's Farseeing
      // totem flagged "not proficient"): a superior implement is still an
      // implement of its type. The feat ("you can use a single superior
      // implement … of a type you are already able to use", PHB3) is what
      // unlocks its PROPERTIES — the workup already gates those on it — so a
      // character who wields that type uses it as a plain one, not illegally.
      const type = superiorImplementType(item);
      if (type && implementProficiencyTypes(subject.value.proficiencies).has(type)) {
        return {
          proficient: true,
          reason: `Works as a ${type}; its properties need Superior Implement Training (${baseName})`,
          confidence: 'partial',
          note: `Works as a ${type}. Its properties need Superior Implement Training (${baseName}).`,
        };
      }
      return { proficient: false, reason: `Requires Superior Implement Training (${baseName})`, confidence: 'full' };
    }

    // Non-equipment and non-combat items: always proficient
    if (!type && !['armor', 'weapon'].includes(category)) {
      return { proficient: true, reason: 'No proficiency required', confidence: 'full' };
    }
    if (type && !['armor', 'weapon', 'shield'].includes(type)) {
      return { proficient: true, reason: 'No proficiency required', confidence: 'full' };
    }

    // Items in non-combat slots (neck, head, ring, etc.) don't need proficiency
    if (slot && !['armor', 'mainhand', 'offhand', 'shield'].includes(slot)) {
      return { proficient: true, reason: 'Non-combat slot', confidence: 'full' };
    }

    const effectiveType = type || category || '';

    // Shield
    if (effectiveType === 'shield' || itemSlot === 'shield' || slot === 'shield') {
      return checkShield(item);
    }

    // Armor
    if (effectiveType === 'armor' || slot === 'armor') {
      return checkArmor(item);
    }

    // Weapon
    if (effectiveType === 'weapon' || slot === 'mainhand' || slot === 'offhand') {
      return checkWeapon(item);
    }

    // Anything else (wondrous, gear, implement, etc.)
    return { proficient: true, reason: 'No proficiency required', confidence: 'full' };
  }

  /**
   * Convenience wrapper returning just a boolean.
   * Equivalent to the old isProficient / isProficientEquipped functions.
   */
  function isProficient(item: ProficiencyItem): boolean {
    return checkProficiency(item).proficient;
  }

  return { checkProficiency, isProficient };
}
