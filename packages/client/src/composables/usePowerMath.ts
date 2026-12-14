/**
 * Sheet-side glue for power workups: resolves the equipped weapon and
 * implement into WeaponContexts (fetching entry fields for dice and
 * proficiency bonus), builds PowerMathInput from the evaluated character,
 * and computes per-power workups. Read-only over the builder store.
 */
import { ref, computed, watch, type Ref } from 'vue';
import { dprEstimate, formatDprLine, diceStats, isAreaAttackType } from '../utils/dpr.js';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import {
  computePowerWorkup, basicAttackAbilityStatsFromFeats, parseKeyAbilityChannels, collectConditionalReminders, collectAreaSizeBonuses, collectHealingBonuses, damageRetypeFor,
  resolveDualAttackType, PROJECTILE_WEAPON_GROUPS, parseAttackCount,
  type PowerMathInput, type PowerInfo, type PowerWorkup, type WeaponContext,
} from '@heroic4e/shared';
import { HELD_IMPLEMENT_TYPES, IMPLEMENT_TYPES, implementTypeOf } from './equipmentSlot.js';
import { baseEntryId } from '../utils/entryId.js';
import { composeItemDisplayName } from '../utils/itemName.js';
import { isProficient } from '../utils/weaponProficient.js';
import { occupiesBothHands, versatileBonusApplies } from '@heroic4e/shared/rules/smallWielder.js';
import { allowedItemProperties } from '@heroic4e/shared/rules/propertyRequires.js';
import { implementTypeFromName } from '@heroic4e/shared/rules/attackRiders.js';
import { applyPowerFieldModifications, type PowerFieldModification } from '@heroic4e/shared/combat/compilePcPower.js';
import { keyAbilitiesForBuild, withKeyAbilities } from '../utils/keyAbilities.js';
import { MONK_STRIKE_RE, isNonWeaponImplementRow, unarmedDie, unarmedWeaponContext } from '../utils/unarmedAttack.js';
import { weaponEnhancementWithKiFocus } from '../utils/kiFocusAttunement.js';
import { switchedDamageType, type DamageTypeSwitchOption } from '../utils/damageTypeSwitch.js';
import { carriedWeaponRows, noRequiredWeaponNote, pickRequiredWeapon, weaponRequirementOf } from '../utils/requiredWeapon.js';
import { useWeaponStandIns } from '../utils/weaponStandInsLoad.js';

const API_BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';
const entryFieldCache = new Map<string, Record<string, string>>();

/** 0.8.351 (O-WEAPONS): exported for the drawer's derive-on-load of a weapon row's Properties (utils/weaponRowProps.ts). */
export async function fetchFields(entryId: string): Promise<Record<string, string>> {
  const cached = entryFieldCache.get(entryId);
  if (cached) return cached;
  // 0.8.349 (p3tmNC7vh9SnjbH2VKCO): a homebrew weapon has no compendium row — the server answered 404 and
  // the sheet saw no dice. Its own card answers instead, when it is a weapon with dice (a .part `type="Weapon"`);
  // any other homebrew item keeps the old no-fields reading (`mainHandSwings`).
  if (entryId.startsWith('homebrew:')) {
    try {
      const { getHomebrewEntryDetail } = await import('../utils/homebrewResolve.js');
      const { entry } = await getHomebrewEntryDetail(entryId);
      const f = (entry.fields ?? {}) as Record<string, string>;
      const fields = String(f['Damage'] ?? '').trim() ? f : {};
      entryFieldCache.set(entryId, fields);
      return fields;
    } catch {
      return {};
    }
  }
  try {
    const res = await fetch(`${API_BASE}/api/entries/${entryId}`);
    if (!res.ok) return {};
    const data = await res.json();
    const fields = (data.entry?.fields ?? {}) as Record<string, string>;
    entryFieldCache.set(entryId, fields);
    return fields;
  } catch {
    return {};
  }
}

// Is the character proficient with this weapon? — `utils/weaponProficient.ts` (0.8.317 E1 fix round: one definition,
// shared with the delve seat's off-hand term).

/** Weapon groups that fire ammunition — magic ammo's enhancement bonus is
 *  used in place of these weapons' own bonus (Rules Compendium). */
const PROJECTILE_GROUPS = PROJECTILE_WEAPON_GROUPS;

/** Is this wield a projectile weapon (drives dual-mode powers into their
 *  ranged form — Twin Strike with bows)? */
function wieldsProjectile(w: WeaponContext | null | undefined): boolean {
  return !!w && !w.isImplement && w.groups.some(g => PROJECTILE_GROUPS.has(g));
}

/** The ability a held weapon uses for a ranged basic attack. A melee
 * weapon only qualifies when its source properties explicitly grant a
 * thrown mode; an implement context never supplies weapon proficiency,
 * dice, or enhancement to this card. */
export function rangedBasicAbilityForWeapon(w: WeaponContext | null | undefined): 'str' | 'dex' | null {
  if (!w || w.isImplement) return null;
  const properties = (w.properties ?? []).map(p => p.toLowerCase());
  if (properties.some(p => p.includes('heavy thrown'))) return 'str';
  if (properties.some(p => p.includes('light thrown'))) return 'dex';
  return wieldsProjectile(w) ? 'dex' : null;
}

/** Apply the heavy-thrown Strength rule to the Core Ranged Basic Attack
 * line. Null means the weapon has no printed ranged mode. */
export function rangedBasicLineForWeapon(
  line: string | null | undefined,
  w: WeaponContext | null | undefined,
): string | null {
  const ability = rangedBasicAbilityForWeapon(w);
  if (!ability || line == null) return null;
  return ability === 'str' ? line.replace(/\bDexterity\b/gi, 'Strength') : line;
}

import { isImplementCapable } from '../utils/implementCapable.js';
import { implementTiebreak } from '../utils/implementTiebreak.js';
import { weaponGroupList } from '../utils/weaponGroups.js';
export { isImplementCapable };

/** WeaponEquiv "<group-or-weapon-name>[:weapon]" on the item's rules — an
 *  item wieldable as a weapon: implements as maces (Battle-Pact Rod), armor
 *  with claws (Feral Armor), shield-weapons, tusked helms. Returns the
 *  WEAPON_EQUIV_STATS key, or null. */
function weaponEquivKey(e: { rawRules?: Array<{ tag: string; attrs?: Record<string, string> }> }): string | null {
  for (const n of e.rawRules ?? []) {
    if (n.tag !== 'modify') continue;
    const field = (n.attrs?.['Field'] ?? n.attrs?.['field'] ?? '').trim();
    if (field !== 'WeaponEquiv') continue;
    const key = (n.attrs?.['value'] ?? '').replace(/:weapon$/i, '').trim().toLowerCase();
    if (key in WEAPON_EQUIV_STATS) return key;
  }
  return null;
}

type StandInItem = {
  name?: string; weaponGroup?: string; weaponCategory?: string; magicItemType?: string;
  implementGroup?: string; implementEquiv?: string;
  rawRules?: Array<{ tag: string; attrs?: Record<string, string> }>;
};

/** The weapon an item that has no weapon dice of its own is swung AS, or
 *  null (0.8.317). A staff implement is a quarterstaff — the magic staffs
 *  ("Staff of Ruin +1", Magic Item Type Staff), the superior staffs (Group
 *  Staff, no Damage) and the PHB's Staff Implement alike. Otherwise the
 *  item's WeaponEquiv: its rule node on a builder row, the compendium field
 *  on an imported one (Iron Wand, Battle-Pact Rod: a mace; Feral Armor's
 *  claws). `heldOnly` keeps to implements — drawn and swung like any carried
 *  weapon — and leaves out what is swung only while worn (armour claws, a
 *  tusked helm, a shield). A row stored with a weapon group or category
 *  that shows no dice is a weapon whose entry did not load, never a stand-in
 *  — except a staff, whose group IS its implement type. */
function standInStats(it: StandInItem, fields: Record<string, string>, heldOnly = false) {
  if ((fields['Damage'] ?? '').trim() || it.weaponCategory) return null;
  const type = implementTypeOf({
    name: it.name,
    magicItemType: it.magicItemType ?? fields['Magic Item Type'],
    implementGroup: it.implementGroup ?? fields['Implement'],
    implementEquiv: it.implementEquiv,
    weaponGroup: it.weaponGroup ?? fields['Group'],
  });
  if (type === 'staff') return WEAPON_EQUIV_STATS['quarterstaff'];
  if (it.weaponGroup) return null;
  if (heldOnly && !HELD_IMPLEMENT_TYPES.has(type ?? '')) return null;
  const key = weaponEquivKey(it) ?? weaponEquivKeyOf(fields['WeaponEquiv']);
  return key ? WEAPON_EQUIV_STATS[key] : null;
}

/** Does the sheet swing the main-hand item as a weapon? It rolls weapon dice
 *  of its own, or stands in for a weapon (`standInStats`). A wand, an orb or
 *  a holy symbol does neither — the builder lets an implement take the main
 *  hand — so weapon attacks read the hand as empty (0.8.317; it used to
 *  become a weapon with no dice that lent its enhancement bonus to melee
 *  basic attacks). A row stored as a weapon whose entry did not load (no
 *  fields at all) keeps the old reading. */
function mainHandSwings(mh: StandInItem, fields: Record<string, string>, standIn: unknown): boolean {
  return !!(fields['Damage'] ?? '').trim() || !!standIn
    || (Object.keys(fields).length === 0 && !!(mh.weaponGroup || mh.weaponCategory));
}

/** "+2 attack rolls and damage rolls" → 2: a stand-in's own Enhancement
 *  field, for a row the .dnd4e import stored without its enhancement (a
 *  builder row carries it — equipment-details parses the same field). A
 *  magic staff swung as a quarterstaff keeps its bonus: "can also function
 *  as a MAGIC quarterstaff". */
function enhancementOf(fields: Record<string, string>): number {
  return parseInt(fields['Enhancement'] ?? '', 10) || 0;
}

/** The compendium's own WeaponEquiv FIELD ("mace:weapon") — what an imported
 *  row, which carries no rule nodes, can still be read by. Same key space. */
function weaponEquivKeyOf(value: string | null | undefined): string | null {
  const key = String(value ?? '').replace(/:weapon$/i, '').trim().toLowerCase();
  return key && key in WEAPON_EQUIV_STATS ? key : null;
}

/** RAW stats for every weapon WeaponEquiv names — the standard mace plus
 *  the named companion Weapon entries (values verified against the DB
 *  entries / IWS 2026-08-04; the complete set in CB data, the bucket-token
 *  audit flags any future additions). autoProficient: improvised weapons
 *  have no proficiency to hold — the +2 always applies. */
const WEAPON_EQUIV_STATS: Record<string, { dice: string; prof: number; category: string; name: string; group: string; autoProficient?: boolean; hands?: string }> = {
  'mace': { dice: '1d8', prof: 2, category: 'Simple Melee', name: 'Mace', group: 'mace' },
  // A staff implement is a quarterstaff ("A staff implement can also function
  // as a magic quarterstaff" — the PHB's Staff Implement; superior staffs
  // carry WeaponEquiv ID_FMP_WEAPON_10, the Quarterstaff). Stats from that
  // entry: 1d8, +2, simple two-handed melee, staff group (0.8.317).
  'quarterstaff': { dice: '1d8', prof: 2, category: 'Simple Melee', name: 'Quarterstaff', group: 'staff', hands: 'Two-Handed' },
  'boar tusk': { dice: '1d10', prof: 2, category: 'Improvised Melee', name: 'Boar Tusk', group: 'unarmed', autoProficient: true },
  'rod of seven parts (weapon)': { dice: '1d10', prof: 2, category: 'Simple Melee', name: 'Rod of Seven Parts', group: 'unarmed' },
  'dragontooth shield (heroic tier)': { dice: '1d6', prof: 2, category: 'Simple Melee', name: 'Dragontooth Shield', group: 'pick' },
  'fighting shield (heroic tier)': { dice: '1d6', prof: 3, category: 'Simple Melee', name: 'Fighting Shield', group: 'heavy blade' },
  'soul shield (paragon tier)': { dice: '1d8', prof: 2, category: 'Simple Melee', name: 'Soul Shield', group: 'axe' },
  'sun shield (paragon tier)': { dice: '1d6', prof: 3, category: 'Simple Melee', name: 'Sun Shield', group: 'heavy blade' },
  'climbing claw': { dice: '1d4', prof: 2, category: 'Simple Melee', name: 'Climbing Claw', group: 'light blade' },
  'feral armor claw': { dice: '1d8', prof: 3, category: 'Military Melee', name: 'Feral Armor Claw', group: 'light blade' },
  // Spiked Shield's companion Weapon entry is absent from CB data — stats
  // from IWS/AV (superior one-handed, 1d6, +2, light blade).
  'spiked shield': { dice: '1d6', prof: 2, category: 'Superior Melee', name: 'Spiked Shield', group: 'light blade' },
};

/** A weapon context the sheet builds. `standIn`: the item is no weapon of its
 *  own and is swung AS one — Feral Armor's claws, an Iron Wand as a mace, a
 *  staff as a quarterstaff (the custom print sheet keeps such an item in its
 *  worn and carried lists as well as under Weapons). `unarmed`: the empty
 *  hand's unarmed attack (0.8.318, utils/unarmedAttack.ts) — no item at all. */
export type SheetWeaponContext = WeaponContext & { standIn?: boolean; unarmed?: boolean;
  /** 0.8.362 (7FwMjqsL): the held row's damage-type switch (utils/damageTypeSwitch.ts) — read by retypeFor. */
  damageTypeSwitch?: DamageTypeSwitchOption };

/** 0.8.342: a held row's own catalogue ids (base row, attached enchantment) — the id tokens the Hexblade's pact-weapon
 *  buckets scope to (powerMath WeaponContext.ids). */
function rowIds(it: { internalId?: string | null; enchantment?: { internalId?: string | null } | null } | null | undefined): string[] {
  return [it?.internalId, it?.enchantment?.internalId].filter((id): id is string => !!id);
}

export function usePowerMath() {
  const store = useBuilderV3Store();
  const weapon = ref<SheetWeaponContext | null>(null);
  const implement = ref<WeaponContext | null>(null);
  /** 0.8.351 (B-RULES2, decision 13): the ki focus the main-hand weapon draws on (its enhancement — and so its critical
   *  hit effect, "your choice determines which enhancement bonus, critical hit effects … you can apply"), or null. */
  const kiFocusDrawn = ref<{ id: string; internalId: string | null; name: string; enhancement: number; weaponName: string } | null>(null);
  /** Basic-attack variant contexts (wielding redesign): every OTHER weapon
   *  the character can basic-attack with — off-hand melee weapons, and the
   *  Monk Unarmed Strike wherever it lives (a monk always keeps a hand
   *  free for it). The MBA/RBA cards append one computed line per
   *  variant, so dual-wielders and monks see all their numbers. */
  const mbaVariants = ref<SheetWeaponContext[]>([]);
  const rbaVariants = ref<SheetWeaponContext[]>([]);
  /** 0.8.362 (C1KXpVa5): every weapon carried but not in either hand, each with its own context (ki focus and
   *  all, basicContextFor) — what a power whose Requirement names a weapon falls back to (requiredWeaponFor). */
  const carriedWeapons = ref<SheetWeaponContext[]>([]);

  /** Every feat / feature / class / race name the character has, for a
   *  by-name `requires` gate on an item's property rules. Selected feats are
   *  listed separately from the granted set, exactly as the slot badge's own
   *  proficiency check reads them (useEquipmentProficiency). */
  const characterNames = (): string[] => [
    ...store.selectedFeatList.map(f => f.name),
    ...(store.grantedNames instanceof Set ? store.grantedNames : []),
  ];

  const mainHand = computed(() => store.selectedEquipmentList.find(e => e.equippedSlot === 'mainHand') ?? null);
  // The wielded implement for implement powers. Not just the implement
  // slot: the dual-implement rule redirects a second implement to the off
  // hand, and a SUPERIOR implement there (or in main hand) still carries its
  // wield properties — a user's Mindwarp staff sat in the off hand and its
  // Energized (psychic) never fired. Superior implements win over a plain
  // orb/wand in the slot: their properties are why you bought them.
  const implItem = computed(() => {
    const wielded = store.selectedEquipmentList.filter(e =>
      e.equippedSlot === 'implement'
      || ((e.equippedSlot === 'offHand' || e.equippedSlot === 'mainHand') && isImplementCapable(e)));
    if (wielded.length === 0) {
      return store.selectedEquipmentList.find(e => !!e.implementGroup) ?? null;
    }
    // The user's explicit pick wins — RAW the wielder chooses which
    // implement delivers an attack, and the automatic tiebreaks below
    // guessed wrong for a staff-main/tome-off build (enhancement
    // and expertise keyed off the tome the character never attacks with).
    const chosen = wielded.find(e => e.attackImplement);
    if (chosen) return chosen;
    // Superior implements win over a plain one (their properties are why you bought them); 0.8.351 (B-RULES3): a mundane
    // gear implement (Wand Implement, Holy Symbol…) counts as wielded, and with no star a magic implement in either hand
    // is the one the attack goes through (the mundane one adds nothing — RC "Implements"). 0.8.353 (B-RULES4): one ranking
    // (utils/implementTiebreak) shared with the table's and the delve seat's resolver (usePowerUsage selectHeldImplement),
    // ties by the same slot order — implement slot, main hand, off hand.
    const SLOT_ORDER = ['implement', 'mainHand', 'offHand'];
    return [...wielded].sort((a, b) => (implementTiebreak(a) - implementTiebreak(b))
      || (SLOT_ORDER.indexOf(a.equippedSlot ?? '') - SLOT_ORDER.indexOf(b.equippedSlot ?? '')))[0];
  });

  const ammoItem = computed(() => store.selectedEquipmentList.find(e => e.equippedSlot === 'ammo') ?? null);
  // A double weapon is ONE list entry: its secondary end lives in
  // doubleSecondary, not a separate offHand row. Synthesize the pseudo-item
  // so the workup layer dual-wields and the off-hand end gets its own
  // basic-attack numbers (urgrosh end unavailable for Dual
  // Strike; the interpreter layer already handled this, the math didn't).
  const offHandItem = computed(() => {
    const explicit = store.selectedEquipmentList.find(e => e.equippedSlot === 'offHand');
    if (explicit) return explicit;
    const mh = store.selectedEquipmentList.find(e => e.equippedSlot === 'mainHand');
    const sec = mh?.isDoubleWeapon ? mh.doubleSecondary : null;
    if (!sec) return null;
    return {
      id: sec.id,
      internalId: sec.internalId,
      name: sec.name,
      equippedSlot: 'offHand',
      weaponGroup: sec.weaponGroup ?? undefined,
      weaponProperties: sec.weaponProperties ?? undefined,
      enchantment: mh?.enchantment,
      enhancement: mh?.enhancement,
    } as (typeof store.selectedEquipmentList)[number];
  });

  /** The equipped ki focus and its enhancement bonus. 0.8.362 (C1KXpVa5): the row's own number, else its card's
   *  printed Enhancement line ("+3 Attack rolls and damage rolls") — an imported focus is saved with no number, so the reporter's
   *  Soul Siphon Ki Focus (+3) counted as +0 and their Rubicant Blade +2 won every weapon attack. */
  async function heldKiFocus(): Promise<{ row: (typeof store.selectedEquipmentList)[number]; enhancement: number } | null> {
    const row = store.selectedEquipmentList.find(e =>
      !!e.equippedSlot && /ki focus/i.test(`${e.magicItemType ?? ''} ${e.name ?? ''}`));
    if (!row) return null;
    const own = row.enchantment?.enhancement ?? row.enhancement;
    return { row, enhancement: own ?? enhancementOf(await fetchFields(baseEntryId(row.id))) };
  }

  /** An attuned ki focus on a weapon attack (HoS p.159: "add its enhancement bonus to the attack rolls and the damage
   *  rolls of weapon attacks you make using a weapon with which you have proficiency"). The focus's bonus replaces the
   *  weapon's when it is the better one (true is returned: the context draws on the focus). 0.8.362 (C1KXpVa5): the
   *  attack is also made USING the ki focus — `withImplementTypes` — so Ki Focus Expertise's weapon half ("Ki Focuses
   *  implement,weapon:attack") pays on weapon powers, as the table's and the delve's stamped rider already paid it. */
  function applyKiFocus(ctx: WeaponContext, ki: { row: { name: string }; enhancement: number } | null): boolean {
    if (!ki || !store.kiFocusAttuned || ctx.proficient === false) return false;
    (ctx as WeaponContext & { withImplementTypes?: string[] }).withImplementTypes = ['ki focus'];
    const own = ctx.enhancement ?? 0;
    if (weaponEnhancementWithKiFocus(own, ki.enhancement, true, true) === own) return false;
    ctx.enhancement = ki.enhancement;
    ctx.name = `${ctx.name} (ki focus: ${ki.row.name})`;
    return true;
  }

  /** A lean weapon context for ONE stored item — identity, groups, proficiency, dice, hands, enhancement,
   *  properties: everything the MBA/RBA workup consumes. Null when the item is not a weapon (no group or no
   *  damage dice). The off-hand and Monk Unarmed Strike variants are built with it, and the custom print sheet
   *  (0.8.317) builds one per CARRIED weapon, so every weapon on the sheet prints its own attack and damage.
   *  `standIns` (the custom sheet's carried rows): an implement the rules also make a weapon — a staff is a
   *  quarterstaff, an Iron Wand a mace — is priced as that weapon, the way a carried weapon is. */
  async function basicContextFor(
    it: (typeof store.selectedEquipmentList)[number] | null | undefined,
    opts: { standIns?: boolean } = {},
  ): Promise<SheetWeaponContext | null> {
    if (!it) return null;
    const f = await fetchFields(baseEntryId(it.id));
    const gs = weaponGroupList(it.weaponGroup ?? f['Group']);
    const dice = f['Damage'] ?? '';
    if (gs.length === 0 || !dice) {
      const st = opts.standIns ? standInStats(it, f, true) : null;
      if (!st) return null; // not a weapon
      return {
        name: `${composeItemDisplayName(it.name, it.enchantment?.name)} (as ${st.name})`,
        baseName: it.name,
        groups: [st.group],
        proficiencyBonus: st.prof,
        proficient: st.autoProficient || isProficient(store.proficiencies, st.name, st.category),
        damageDice: st.dice,
        handsRequired: st.hands ?? null,
        enhancement: it.enchantment?.enhancement ?? it.enhancement ?? enhancementOf(f),
        weaponCategory: st.category.toLowerCase(),
        standIn: true,
      };
    }
    const ctx: SheetWeaponContext = {
      name: composeItemDisplayName(it.name, it.enchantment?.name),
      baseName: it.name,
      ids: rowIds(it),
      groups: gs,
      proficiencyBonus: parseInt(f['Proficiency Bonus'] ?? '0', 10) || 0,
      proficient: isProficient(store.proficiencies, it.name, f['Weapon Category'] ?? '', f['_Counts As Weapon']),
      damageDice: dice,
      handsRequired: it.handsRequired ?? f['Hands Required'] ?? null,
      enhancement: it.enchantment?.enhancement ?? it.enhancement ?? 0,
      weaponCategory: (f['Weapon Category'] ?? '').toLowerCase() || undefined,
      ...(it.damageTypeSwitch?.type ? { damageTypeSwitch: it.damageTypeSwitch } : {}),
      properties: allowedItemProperties(
        (it.weaponProperties ?? f['Properties'] ?? '')
          .split(',').map((s: string) => s.trim().toLowerCase()).filter(Boolean),
        (it as { rawRules?: unknown }).rawRules,
        { names: characterNames(), level: store.level },
      ),
    };
    // 0.8.362 (C1KXpVa5): the ki focus serves every weapon attack with a proficient weapon — the off hand, a
    // thrown shuriken, each carried weapon the print sheet prices — not only the main hand.
    applyKiFocus(ctx, await heldKiFocus());
    return ctx;
  }

  /** 0.8.349: the latest context resolution, so a caller that needs the wielded weapon's numbers NOW (the .dnd4e
   *  export's Weapon blocks) can wait for it rather than read a null weapon. */
  let resolving: Promise<void> = Promise.resolve();
  async function contextsResolved(): Promise<void> {
    let seen: Promise<void> | null = null;
    while (seen !== resolving) { seen = resolving; try { await seen; } catch { /* the refs keep what they had */ } }
  }

  /** 0.8.353 (E-EXPORT3): the implement context for ONE stored row (identity, properties, implement types, enhancement) —
   *  the wielded implement's own context below, and the .dnd4e export's block for each implement the character carries
   *  (ShadarKai_Wizard6.dnd4e lists its wand and its staff on every implement power). No Dual Implement Spellcaster
   *  bonus here: that is the wielded pair's, added where the wielded implement is resolved. */
  async function implementContextFor(impl: (typeof store.selectedEquipmentList)[number]): Promise<SheetWeaponContext> {
    // Fields fetched for properties (superior implements: Accurate/Deadly/…)
    // and group fallback — superior implements carry Group, not Implement.
    const fields = await fetchFields(baseEntryId(impl.id));
    const printedProperties = (fields['Properties'] ?? impl.weaponProperties ?? '')
      .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    // 0.8.309 (m6rai8zCpEpFujka8QYR follow-up): the property's own
    // rule node gates it — the Accurate orb's +1 is written
    // `requires "Superior Implement Training (Accurate orb)"` and nothing
    // read that, so the workup counted the +1 while the slot badge said the
    // feat was missing. Same gate the badge uses, resolved by name.
    const properties = allowedItemProperties(
      printedProperties,
      (impl as { rawRules?: unknown }).rawRules,
      { names: characterNames(), level: store.level },
    );
    // Implement type(s) drive "<type> implement" conditional buckets (Battle
    // Song Expertise: "wand implement"; Staff Expertise: "staff implement").
    // Superior implements carry Group; MAGIC implements (Staff of Ruin +1)
    // carry the type ONLY in Magic Item Type, and mundane implements
    // ("Staff Implement" gear) only in their NAME — both used to produce an
    // EMPTY type list here, which fail-closed every implement-expertise
    // bucket. That was a user's "implement expertises don't apply
    // their feat bonuses to implement powers generally".
    // (yoIqs4YskfjEoQUlpLrn): the " … Implement" suffix form alone
    // left the PHB's bare-named rows — Holy Symbol, Totem, Ki Focus — with
    // no type at all, so Versatile Expertise's implement half never paid.
    // implementTypeFromName reads both forms off the bucket grammar's own
    // vocabulary.
    const nameType = implementTypeFromName(impl.name, { looseSuffix: true }) ?? '';
    const implementTypes = (
      impl.implementGroup ?? fields['Implement'] ?? fields['Group']
      ?? fields['Magic Item Type'] ?? impl.magicItemType ?? nameType ?? ''
    ).split(/[,/]/).map(s => s.trim().toLowerCase()).filter(Boolean);
    return {
      name: composeItemDisplayName(impl.name, impl.enchantment?.name),
      // The BASE name, the way the weapon context beside this one carries it.
      // Exact-name bucket tokens key on it — a superior implement's own
      // property writes "implement:attack(Accurate orb)" and Implement Focus
      // (Orb) writes the type — and without it an enchantment renamed the
      // item out of its own bonus: "Accurate orb of Resilient Tenacity +1"
      // matched no token, so the Accurate +1 vanished the moment the orb was
      // enchanted (0.8.308, m6rai8zCpEpFujka8QYR).
      baseName: impl.name,
      ids: rowIds(impl),
      groups: (impl.implementGroup ?? fields['Group'] ?? '').split(/[,/]/).map(s => s.trim().toLowerCase()).filter(Boolean),
      proficiencyBonus: 0,
      proficient: true,
      damageDice: '',
      // 0.8.362 (C1KXpVa5): a row saved without its number (an imported ki focus or magic implement) reads its
      // card's printed Enhancement line, as the weapon's stand-in path does — the implement attack and damage got +0.
      enhancement: impl.enchantment?.enhancement ?? impl.enhancement ?? enhancementOf(fields),
      isImplement: true,
      ...(impl.damageTypeSwitch?.type ? { damageTypeSwitch: impl.damageTypeSwitch } : {}),
      ...(properties.length ? { properties } : {}),
      ...(implementTypes.length ? { implementTypes } : {}),
    };
  }

  async function resolveContexts(): Promise<void> {
    const mh = mainHand.value;
    const mhFields = mh ? await fetchFields(baseEntryId(mh.id)) : {};
    // WeaponEquiv: an implement with no weapon stats of its own that the
    // data says is wieldable as a standard weapon (Battle-Pact Rod / Iron
    // Wand = mace), or a staff implement, which is a quarterstaff —
    // synthesize that weapon's RAW stats so weapon powers and basic attacks
    // work through it.
    const equivStats = mh ? standInStats(mh, mhFields) : null;
    // An implement that is no weapon (a wand, an orb) leaves the hand empty
    // for weapon attacks: a worn stand-in below, else unarmed.
    if (mh && mainHandSwings(mh, mhFields, equivStats)) {
      const fields = mhFields;
      // A Small wielder holds a versatile weapon two-handed by rule and gets
      // no +1 for it (PH p.215) — the grip is forced, the bonus is not.
      const versatile2h = versatileBonusApplies(store.size,
        { weaponProperties: mh.weaponProperties ?? fields['Properties'] ?? '' }, mh.versatileMode);
      const groups = weaponGroupList(mh.weaponGroup ?? fields['Group']);
      const ctx: SheetWeaponContext = {
        // Attached enchantment composes: base identity + template's
        // enhancement ("Longsword" + "Flaming Weapon +1").
        name: composeItemDisplayName(mh.name, mh.enchantment?.name)
          + (equivStats ? ` (as ${equivStats.name})` : ''),
        groups: equivStats ? [equivStats.group] : groups,
        proficiencyBonus: (parseInt(fields['Proficiency Bonus'] ?? '0', 10) || 0) || (equivStats?.prof ?? 0),
        proficient: equivStats
          ? (equivStats.autoProficient || isProficient(store.proficiencies, equivStats.name, equivStats.category))
          : isProficient(store.proficiencies, mh.name, fields['Weapon Category'] ?? '', fields['_Counts As Weapon']),
        damageDice: (fields['Damage'] ?? '') || (equivStats?.dice ?? ''),
        handsRequired: mh.handsRequired ?? fields['Hands Required'] ?? equivStats?.hands ?? null,
        enhancement: mh.enchantment?.enhancement ?? mh.enhancement ?? (equivStats ? enhancementOf(fields) : 0),
        // Base name + category + properties feed exact-name, category, and
        // property bucket tokens (Implement Focus (Dagger) on an enchanted
        // dagger, "military", "heavy thrown" — bucket-token audit 2026-08-04).
        baseName: mh.name,
        ids: rowIds(mh),
        weaponCategory: (fields['Weapon Category'] ?? '').toLowerCase() || equivStats?.category.toLowerCase() || undefined,
        ...(mh.damageTypeSwitch?.type ? { damageTypeSwitch: mh.damageTypeSwitch } : {}),
        ...(equivStats ? { standIn: true } : {}),
        properties: allowedItemProperties(
          (mh.weaponProperties ?? fields['Properties'] ?? '')
            .split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
          (mh as { rawRules?: unknown }).rawRules,
          { names: characterNames(), level: store.level },
        ),
        ...(versatile2h ? { flatDamageBonus: 1, flatDamageLabel: 'versatile (two-handed)' } : {}),
        // 0.8.351 (O-WEAPONS): a versatile weapon in both hands — the 2H switch, or a Small wielder's forced grip (Scrappy).
        ...(occupiesBothHands(store.size, { weaponProperties: mh.weaponProperties ?? fields['Properties'] ?? '', versatileMode: mh.versatileMode }) ? { twoHandGrip: true } : {}),
      };
      // Two-weapon family tokens: a melee weapon in EACH hand. Off-hand
      // detection = it has weapon groups and none are projectile (shields
      // and implements carry no weaponGroup; double weapons auto-populate
      // their secondary here, which correctly counts).
      const oh = offHandItem.value;
      const ohGroups = (oh?.weaponGroup ?? '').split(/[,/]/).map(s => s.trim().toLowerCase()).filter(Boolean);
      if (groups.length > 0 && !groups.some(g => PROJECTILE_GROUPS.has(g))
        && ohGroups.length > 0 && !ohGroups.some(g => PROJECTILE_GROUPS.has(g))) {
        ctx.dualWieldingMelee = true;
        ctx.offHandGroups = ohGroups;
      }
      // Magic ammunition: its enhancement bonus is used IN PLACE of the
      // projectile weapon's own (RC p.277) — properties/powers still combine.
      // The workup applies it only to ranged/area attacks that fire the ammo.
      const ammo = ammoItem.value;
      if (ammo && ammo.enhancement != null && groups.some(g => PROJECTILE_GROUPS.has(g))) {
        ctx.ammoEnhancement = ammo.enhancement;
        ctx.ammoLabel = `${ammo.name}, ammo`;
      }
      // Ki focus attunement (PHB3 p.206): the attuned ki focus's enhancement
      // bonus is used IN PLACE of the weapon's for weapon attacks — the
      // player opts in via the Equipment step toggle (
      // "if there's a way to apply a ki focus enhancement bonus to a
      // weapon, it sure isn't obvious what that is").
      // 0.8.349 (D-TELE, the D-RUNS decision): the delve's rule (`kiFocusAttuned`) — attuned by default for a character
      // proficient with ki focuses (the toggle can turn it off), for a weapon the character is proficient with, and only
      // when the focus's bonus is the better one (one source per attack). See applyKiFocus.
      const ki = await heldKiFocus();
      const weaponName = ctx.name;
      kiFocusDrawn.value = null;
      if (applyKiFocus(ctx, ki) && ki) {
        kiFocusDrawn.value = { id: ki.row.id, internalId: ki.row.internalId ?? null, name: ki.row.name, enhancement: ki.enhancement, weaponName };
      }
      weapon.value = ctx;
    } else {
      kiFocusDrawn.value = null;
      // No main-hand weapon (an empty hand, or an implement that is none): an
      // equipped item wieldable AS a weapon still gives weapon powers
      // something to swing — Feral Armor's claws (armor slot), Boar Tusk Helm
      // (head), shield-weapons (shield slot).
      const equivItem = store.selectedEquipmentList.find(e => !!e.equippedSlot && weaponEquivKey(e));
      const st = equivItem ? WEAPON_EQUIV_STATS[weaponEquivKey(equivItem)!] : null;
      if (equivItem && st) {
        weapon.value = {
          name: `${equivItem.name} (as ${st.name})`,
          baseName: equivItem.name,
          groups: [st.group],
          proficiencyBonus: st.prof,
          proficient: st.autoProficient || isProficient(store.proficiencies, st.name, st.category),
          damageDice: st.dice,
          handsRequired: null,
          enhancement: equivItem.enchantment?.enhancement ?? equivItem.enhancement ?? 0,
          weaponCategory: st.category.toLowerCase(),
          standIn: true,
        };
      } else if (store.selectedEquipmentList.some(e => MONK_STRIKE_RE.test(e.name ?? ''))) {
        // A monk's empty hand is the Monk Unarmed Strike (1d8, +3), which the basic-attack cards already print as
        // its own line (the variants below); the generic unarmed attack is never put in front of it.
        weapon.value = null;
      } else if (mh && Object.keys(mhFields).length === 0 && !isNonWeaponImplementRow(mh)) {
        // Something is in the hand and its card did not load (offline): not known to be empty, so no fist either.
        weapon.value = null;
      } else {
        // 0.8.318: nothing to swing — an unarmed attack, 1d4 and no proficiency bonus (utils/unarmedAttack.ts). The
        // cards printed no damage at all before; the Character Builder prints this "Unarmed" block.
        weapon.value = unarmedWeaponContext({ modifications: store.context?.modifications, size: store.size });
      }
    }

    const impl = implItem.value;
    if (impl) {
      const ctx: WeaponContext = await implementContextFor(impl);
      // Dual Implement Spellcaster: while wielding a magic implement in each
      // hand, add the off-hand implement's enhancement to implement damage.
      // "Off hand" = any OTHER wielded implement, not only the offHand slot —
      // main hand + implement slot is the common two-implement loadout and
      // the slot-only check missed it (2026-07-31). Enhancement
      // composes with an attached enchantment, same as the primary's.
      const second = store.selectedEquipmentList.find(e =>
        e !== impl
        && (e.equippedSlot === 'implement' || e.equippedSlot === 'offHand' || e.equippedSlot === 'mainHand')
        && isImplementCapable(e));
      const secondEnh = second ? (second.enchantment?.enhancement ?? second.enhancement ?? 0) : 0;
      if (second && secondEnh > 0 && (ctx.enhancement ?? 0) > 0
        && [...store.grantedNames].some(n => n === 'Dual Implement Spellcaster')) {
        ctx.flatDamageBonus = secondEnh;
        // Composite name — the bare base ("Quarterstaff") hid that this IS
        // the enchanted staff's enhancement arriving via DIS (a user
        // counted their Staff of Ruin as missing).
        ctx.flatDamageLabel = `Dual Implement Spellcaster (${composeItemDisplayName(second.name, second.enchantment?.name)})`;
      }
      implement.value = ctx;
    } else {
      // Weapliment fallback: no implement-slot item, but resolveWeapliments
      // promoted an equipped weapon to ctx.equipment.implement (Bard's
      // Songblade _ImplementForPower, class _ImplementEquiv weapons). Build
      // the implement context from it so implement powers keep the weapon's
      // enhancement and typed buckets ("wand implement:attack" — Battle Song
      // Expertise) can match its implementTypes.
      const wpl = store.context?.equipment?.implement;
      if (wpl) {
        const types = (wpl.implementTypes ?? (wpl.implementType ? [wpl.implementType] : []))
          .filter(t => t !== 'weapon-as-implement');
        implement.value = {
          name: wpl.name,
          groups: wpl.weaponGroups ?? [],
          proficiencyBonus: 0,
          proficient: true,
          damageDice: '',
          enhancement: wpl.enhancementBonus ?? 0,
          isImplement: true,
          ...(types.length ? { implementTypes: types } : {}),
        };
      } else {
        implement.value = null;
      }
    }

    // ── Basic-attack variants (wielding redesign) ─────────────
    // Lean contexts from basicContextFor (above): the main-hand-only extra
    // (magic ammo) stays on the primary context; an attuned ki focus serves
    // every proficient weapon (0.8.362).
    const buildBasicCtx = basicContextFor;
    const variantItems: Array<typeof mh> = [];
    const ohw = offHandItem.value;
    if (ohw && (ohw.weaponGroup ?? '').trim()) variantItems.push(ohw);
    const unarmed = store.selectedEquipmentList.find(e => /monk unarmed strike/i.test(e.name ?? ''));
    if (unarmed && unarmed !== mh && unarmed !== ohw) variantItems.push(unarmed);
    const builtVariants: WeaponContext[] = [];
    for (const it of variantItems) {
      const ctx = await buildBasicCtx(it);
      if (ctx) builtVariants.push(ctx);
    }
    // Variant contexts share the character's dual-wield state — without it
    // the OFF-HAND weapon's own workup failed every two-weapon bucket
    // (Tempest Technique's off-hand lines, Two-Weapon Fighting).
    const dualMelee = weapon.value?.dualWieldingMelee ?? false;
    const ohGroupsShared = weapon.value?.offHandGroups;
    const secondaryId = mh?.isDoubleWeapon ? mh.doubleSecondary?.id : null;
    for (const v of builtVariants) {
      if (dualMelee && !v.groups.some(g => PROJECTILE_GROUPS.has(g))) {
        v.dualWieldingMelee = true;
        if (ohGroupsShared) v.offHandGroups = ohGroupsShared;
      }
    }
    // A double weapon's other end IS the wielded weapon — proficiency
    // follows the primary. The synthesized end's name ("Urgrosh -
    // Secondary end") fails the proficiency lookup, which silently
    // dropped the prof bonus from its lines (+5 not +7).
    if (secondaryId && weapon.value) {
      const ohw2 = offHandItem.value;
      const sec = builtVariants.find(v => ohw2 && (v.baseName === ohw2.name || v.name === ohw2.name));
      if (sec) sec.proficient = weapon.value.proficient;
    }
    mbaVariants.value = builtVariants.filter(c => !c.groups.some(g => PROJECTILE_GROUPS.has(g)));
    rbaVariants.value = builtVariants.filter(c => c.groups.some(g => PROJECTILE_GROUPS.has(g))
      || (c.properties ?? []).some(p => p.includes('thrown')));
  }

  // The 5th source covers weapliments: ctx.equipment.implement is set by
  // resolveWeapliments during recompute (not present in the store's own
  // equipment list), and the context object is replaced each recompute.
  // The empty hand's context also reads the unarmed die (a feat that sets it, the character's size) and whether a
  // Monk Unarmed Strike is owned at all.
  watch(
    [mainHand, implItem, ammoItem, offHandItem, () => store.context?.equipment?.implement,
      () => unarmedDie(store.context?.modifications, store.size),
      () => store.selectedEquipmentList.some(e => MONK_STRIKE_RE.test(e.name ?? '')),
      // 0.8.362: the attune box re-prices every weapon attack.
      () => store.kiFocusAttuned],
    () => { resolving = resolveContexts(); },
    { immediate: true },
  );

  // 0.8.362 (C1KXpVa5): the carried weapons' contexts. Only rows that are weapons by their own columns or by
  // name are read (a kit or a potion is never fetched); the latest pass wins.
  let carriedPass = 0;
  watch(
    [() => store.selectedEquipmentList, () => store.kiFocusAttuned, () => store.proficiencies],
    async () => {
      const mine = ++carriedPass;
      const rows = carriedWeaponRows(store.selectedEquipmentList);
      const out: SheetWeaponContext[] = [];
      for (const row of rows) {
        let ctx: SheetWeaponContext | null = null;
        try { ctx = await basicContextFor(row); } catch { /* an unreadable card: not offered */ }
        if (mine !== carriedPass) return;
        if (ctx) out.push(ctx);
      }
      carriedWeapons.value = out;
    },
    { immediate: true },
  );

  // 0.8.369 (zscinBIK): the weapon stand-ins the character's feats and features print (Versatile Duelist: "If a rogue
  // power requires you to wield a light blade, you can use that power with a one-handed heavy blade …"), read from their
  // compendium text (utils/weaponStandInsLoad.ts) — what requiredWeaponFor judges a weapon by, beside its own groups.
  const weaponStandIns = useWeaponStandIns(() => [
    ...store.selectedFeatList.map(f => f.internalId).filter(Boolean),
    ...[...((store.context as { grantedIds?: Set<string> } | null)?.grantedIds ?? [])],
  ]);

  const mathInput = computed((): PowerMathInput => {
    const mods: Record<string, number> = {};
    for (const [ab, score] of Object.entries(store.totalAbilities ?? {})) {
      mods[ab.toLowerCase()] = Math.floor(((score as number) - 10) / 2);
    }
    // Merge in derived stats for zero-rule ability-substitution feats (Melee
    // Training) without mutating the interpreter's own stats map.
    let stats = store.context.stats;
    const derived = basicAttackAbilityStatsFromFeats(store.grantedNames);
    if (derived.size > 0) {
      stats = new Map(stats);
      for (const [k, v] of derived) stats.set(k, v);
    }
    // ':key ability' channels from evaluated features/feats/items. Item-
    // sourced channels scope to the item itself when it sits in a wielded
    // slot (Striking Staff computes int only for attacks WITH the staff);
    // worn items (Babau Gauntlets, hands slot) apply character-wide while
    // equipped, which their evaluation already guarantees.
    const WIELD_SLOTS = new Set(['mainHand', 'offHand', 'implement']);
    const rawChannels = (store.context.keyAbilityChannels ?? []).map(ch => {
      let wieldedItemName: string | null = null;
      if (/magic item|weapon|item/i.test(ch.sourceType)) {
        const item = store.selectedEquipmentList.find(e => e.name === ch.sourceName);
        if (item?.equippedSlot && WIELD_SLOTS.has(item.equippedSlot)) wieldedItemName = item.name;
      }
      return { key: ch.key, value: ch.value, sourceName: ch.sourceName, wieldedItemName };
    });
    return {
      level: store.level,
      abilityMods: mods,
      statBonuses: store.context.statBonuses,
      stats,
      weapon: weapon.value,
      implement: implement.value,
      // Class-scoped bonus buckets ("fire,ID_FMP_CLASS_9:damage" —
      // Elemental Empowerment) resolve the id against the name map.
      resolveIdName: (id: string) => store.nameMap[id] ?? null,
      // "<feat id> association" buckets (domain feats — Power of Poison).
      resolveAssociatedPowers: (id: string) => store.featAssociations.get(id) ?? null,
      textProperties: store.textProperties,
      keyAbilityChannels: parseKeyAbilityChannels(rawChannels),
      activeConditions: activeSituations.value,
      inherentEnhancement: store.inherentWeaponEnhancement,
      abilityPicks: store.abilityPicks,
    };
  });

  /** Compute a workup for a hydrated power entry (needs fields + keywords).
   *  `id`/`name` let the melee/ranged basic attack be recognized so basic-
   *  attack ability substitution (Melee Training) can apply. */
  function workupFor(power: {
    id?: string | null;
    name?: string | null;
    keywords?: string[] | null;
    attackType?: string | null;
    fields?: Record<string, string> | null;
    className?: string | null;
    usage?: string | null;
    /** A switched damage type (retypeFor) the card already applied to the
     *  keywords — the workup prints it in place of the book's type word. */
    damageRetype?: string | null;
  }, weaponOverride?: WeaponContext | null,
  /** 0.8.351 (E-EXPORT2): the implement to work an implement power out with — null = none in hand (the .dnd4e
   *  export's Unarmed block on an implement power). Undefined: the sheet's own. */
  implementOverride?: WeaponContext | null): PowerWorkup {
    const rawAttackType = (power.attackType ?? '').toLowerCase();
    const keywords = (power.keywords ?? []).map(k => k.toLowerCase());
    // "Melee weapon" / "Ranged weapon" attack types declare weaponness even
    // when the keyword list didn't make it to the sheet.
    if (!keywords.includes('weapon') && /\bweapon\b/.test(rawAttackType)) keywords.push('weapon');
    const id = (power.id ?? '').toUpperCase();
    const name = (power.name ?? '').toLowerCase();
    // The basic attacks' own attackType is often null, so classify melee/ranged
    // from the power identity (drives Melee Training ability substitution).
    let basicAttack: 'melee' | 'ranged' | undefined;
    if (id.includes('MELEE_BASIC_ATTACK') || name === 'melee basic attack') basicAttack = 'melee';
    else if (id.includes('RANGED_BASIC_ATTACK') || name === 'ranged basic attack') basicAttack = 'ranged';
    const selectedWeapon = weaponOverride !== undefined ? weaponOverride : weapon.value;
    if (basicAttack === 'ranged' && !rangedBasicAbilityForWeapon(selectedWeapon)) {
      return { attack: null, damage: null };
    }
    // 0.8.349 (qewUw6Zj0nWbsbU5zYrm): the build's per-power ability alternatives (Adept Dilettante's Con/Wis/Cha on
    // the Dilettante pick) widen the printed ability on the Attack and Hit lines before they are read — the same fold
    // usePowerUsage applies for the table and the delve (applyPowerFieldModifications).
    const pmods = [...(store.powerModifications.get(name) ?? []), ...(store.powerModifications.get((power.id ?? '').toLowerCase()) ?? [])]
      .filter(m => (m as { abilityAlternatives?: string[] }).abilityAlternatives?.length);
    const modded = pmods.length ? applyPowerFieldModifications(power.fields ?? {}, pmods as PowerFieldModification[]) : power.fields;
    // 0.8.363 (lane T2, item 2): a theme or paragon card printed with "Primary ability vs. Reflex" (Argent Rain) is
    // worked out with the class's own ability, read by the same function the table's card reads (utils/keyAbilities) —
    // the sheet printed no number for such a card while the table worked it out.
    const pfields = modded ? withKeyAbilities(modded, keyAbilitiesForBuild({
      buildKeyAbilities: store.buildKeyAbilities, classBaseKeyAbilities: store.classBaseKeyAbilities,
      className: store.className, selectedPowers: store.selectedPowerMap,
    }, store.totalAbilities as unknown as Record<string, number> | undefined)) : modded;
    const attackLine = pfields?.['Attack'] ?? pfields?.['Primary Attack'] ?? null;
    const hitLine = pfields?.['Hit'] ?? null;
    const info: PowerInfo = {
      name: power.name ?? undefined,
      keywords,
      // Multi-attack powers key the first attack 'Primary Attack' (CB data
      // convention) — without the fallback their workup silently skipped
      // (Shrieking Wind Spirits' attack line never computed).
      attackLine: basicAttack === 'ranged' ? rangedBasicLineForWeapon(attackLine, selectedWeapon) : attackLine,
      hitLine: basicAttack === 'ranged' ? rangedBasicLineForWeapon(hitLine, selectedWeapon) : hitLine,
      // 0.8.351 (B-RULES2): the widened Effect too — a damage tier printed there (Chilling Cloud) is read by the workup.
      effectLine: pfields?.['Effect'] ?? null,
      attackType: resolveDualAttackType(rawAttackType,
        wieldsProjectile(weaponOverride !== undefined ? weaponOverride : weapon.value)),
      basicAttack,
      className: power.className ?? null,
      usage: power.usage ?? null,
      id: power.id ?? null,
      ...(power.damageRetype ? { damageRetype: power.damageRetype } : {}),
    };
    const input = weaponOverride !== undefined || implementOverride !== undefined
      ? { ...mathInput.value,
        ...(weaponOverride !== undefined ? { weapon: weaponOverride } : {}),
        ...(implementOverride !== undefined ? { implement: implementOverride } : {}) }
      : mathInput.value;
    return computePowerWorkup(input, info);
  }

  /** Situational feat/bonus reminders that match this power (excluded from
   *  the computed fold by their condition) — card reminder lines. */
  function remindersFor(power: {
    /** Power name — feat-association buckets ("<feat id> association")
     *  match the feat's Associated Powers by name. */
    name?: string | null;
    keywords?: string[] | null;
    attackType?: string | null;
    className?: string | null;
    usage?: string | null;
  },
  /** 0.8.353 (E-EXPORT3): the weapon / implement to read the reminders with (workupFor's overrides: undefined = the
   *  sheet's own, a context = that one, null = none in hand) — the .dnd4e export's Conditions, per Weapon block. */
  weaponOverride?: WeaponContext | null,
  implementOverride?: WeaponContext | null,
  ): Array<{ source: string; condition: string; target: 'attack' | 'damage'; value: number; type?: string }> {
    const rawAttackType = (power.attackType ?? '').toLowerCase();
    const keywords = (power.keywords ?? []).map(k => k.toLowerCase());
    if (!keywords.includes('weapon') && /\bweapon\b/.test(rawAttackType)) keywords.push('weapon');
    const input = weaponOverride !== undefined || implementOverride !== undefined
      ? { ...mathInput.value,
        ...(weaponOverride !== undefined ? { weapon: weaponOverride } : {}),
        ...(implementOverride !== undefined ? { implement: implementOverride } : {}) }
      : mathInput.value;
    return collectConditionalReminders(input, {
      ...(power.name ? { name: power.name } : {}),
      keywords,
      attackLine: null, hitLine: null,
      attackType: resolveDualAttackType(rawAttackType, wieldsProjectile(weaponOverride !== undefined ? weaponOverride : weapon.value)),
      className: power.className ?? null,
      // Usage-token buckets (Enlarge Spell's "ID_FMP_CLASS_9,At-Will:damage")
      // fail closed without it — the prose rider never surfaced.
      usage: power.usage ?? null,
    });
  }

  /** Blast/burst size adjustment for this power (":size" buckets —
   *  Resounding Thunder auto-folds, Enlarge Spell returns as optional). */
  function areaSizeFor(power: {
    /** Power name — power-named size rules (Marjam's Dream (5): "Aegis of
     *  Assault,close:size") match it. */
    name?: string | null;
    keywords?: string[] | null;
    attackType?: string | null;
    className?: string | null;
    usage?: string | null;
  }): { auto: Array<{ source: string; value: number }>; optional: Array<{ source: string; value: number; condition: string }> } {
    const rawAttackType = (power.attackType ?? '').toLowerCase();
    const keywords = (power.keywords ?? []).map(k => k.toLowerCase());
    return collectAreaSizeBonuses(mathInput.value, {
      ...(power.name ? { name: power.name } : {}),
      keywords,
      attackLine: null, hitLine: null,
      attackType: resolveDualAttackType(rawAttackType, wieldsProjectile(weapon.value)),
      className: power.className ?? null,
      usage: power.usage ?? null,
    });
  }

  /** Healing bonuses for a healing-keyword power (Healer's Brooch, Holy
   *  Healer's Weapon buckets, Gloves of the Healer riders). */
  function healingFor(power: {
    keywords?: string[] | null;
    attackType?: string | null;
    className?: string | null;
    usage?: string | null;
    name?: string | null;
    /** Full mechanical text — gates surge-conditional riders. */
    text?: string | null;
  }): ReturnType<typeof collectHealingBonuses> {
    const keywords = (power.keywords ?? []).map(k => k.toLowerCase());
    return collectHealingBonuses(mathInput.value, {
      name: power.name ?? undefined,
      keywords,
      attackLine: null, hitLine: null,
      attackType: resolveDualAttackType(power.attackType, wieldsProjectile(weapon.value)),
      className: power.className ?? null,
      usage: power.usage ?? null,
      text: power.text ?? null,
    });
  }

  /** The damage type a toggled "change the damage type to X" rider gives this
   *  power (Power of Poison's associated powers; the Widow of
   *  Arach-Tinilith's divine attacks), or null. The card swaps its keywords
   *  with it before the workup. */
  /** 0.8.362 (C1KXpVa5): the weapon a power whose Requirement names one ("You must use this power with
   *  shuriken", "…wielding a light blade") is worked out with — utils/requiredWeapon.ts. Null = the line is not such a
   *  requirement, or the power is no weapon attack, or the answer is the main hand (or unknown): the card is worked out
   *  as before. `ctx` = the weapon to use (an off-hand or carried one); `none` = nothing carried qualifies. */
  /** 0.8.369 (zscinBIK): `power` also names its class (its card's Class / display line, "Rogue Attack 1") for a stand-in
   *  scoped to one class's powers. `held` = the main hand meets the requirement only through a stand-in (`via`, the
   *  feature): the card is worked out with it as before, and its Requirement is met (no equipment warning). */
  function requiredWeaponFor(power: { keywords?: readonly string[] | null; attackType?: string | null; requirement?: string | null; className?: string | null; display?: string | null }):
    { ctx: SheetWeaponContext; carried: boolean; via?: string } | { none: string } | { held: SheetWeaponContext; via: string } | null {
    const keywords = (power.keywords ?? []).map(k => String(k).toLowerCase());
    if (!keywords.includes('weapon') && !/\bweapon\b/i.test(power.attackType ?? '')) return null;
    const req = weaponRequirementOf(power.requirement);
    if (!req) return null;
    const main = weapon.value;
    const held = [main, ...mbaVariants.value, ...rbaVariants.value].filter((c, i, a): c is SheetWeaponContext => !!c && a.indexOf(c) === i);
    const view = (c: SheetWeaponContext) => ({ name: c.baseName ?? c.name, groups: c.groups,
      twoHanded: c.handsRequired ? /two/i.test(c.handsRequired) : null });
    const standIns = weaponStandIns.value.length
      ? { standIns: weaponStandIns.value, power: { className: power.className ?? null, display: power.display ?? null, attackType: power.attackType ?? null } }
      : null;
    const pick = pickRequiredWeapon(req, held, carriedWeapons.value, view, standIns);
    if (pick.use === 'none') return { none: noRequiredWeaponNote(req) };
    if (pick.use === 'carried') return { ctx: pick.weapon, carried: true, ...(pick.via ? { via: pick.via } : {}) };
    if (pick.use === 'held' && pick.weapon !== main) return { ctx: pick.weapon, carried: false, ...(pick.via ? { via: pick.via } : {}) };
    if (pick.use === 'held' && pick.via) return { held: pick.weapon, via: pick.via };
    return null;
  }

  function retypeFor(power: {
    name?: string | null;
    keywords?: string[] | null;
    attackType?: string | null;
    className?: string | null;
    usage?: string | null;
  }, weaponOverride?: SheetWeaponContext | null): string | null {
    const rawAttackType = (power.attackType ?? '').toLowerCase();
    const keywords = (power.keywords ?? []).map(k => k.toLowerCase());
    if (!keywords.includes('weapon') && /\bweapon\b/.test(rawAttackType)) keywords.push('weapon');
    // 0.8.362 (7FwMjqsL): the held item switched to a damage type its own text offers (Frost Weapon's "All
    // damage dealt by this weapon is cold damage") — the attacks made with it deal that type, so a bonus for that type
    // (Siberys Shard of Merciless Cold's "cold:damage") folds in once the card swaps its keywords. The weapon a
    // requirement picked (requiredWeaponFor) is the one whose switch counts.
    const wpn = weaponOverride !== undefined ? weaponOverride : weapon.value;
    const wield = (keywords.includes('weapon') ? wpn : keywords.includes('implement') ? implement.value : null) as SheetWeaponContext | null;
    const switched = switchedDamageType(wield?.damageTypeSwitch, keywords);
    if (switched) return switched;
    return damageRetypeFor(mathInput.value, {
      ...(power.name ? { name: power.name } : {}),
      keywords,
      attackLine: null, hitLine: null,
      attackType: resolveDualAttackType(rawAttackType, wieldsProjectile(weapon.value)),
      className: power.className ?? null,
      usage: power.usage ?? null,
    });
  }

  return { workupFor, remindersFor, retypeFor, requiredWeaponFor, weaponStandIns, areaSizeFor, healingFor, weapon, implement, kiFocusDrawn, mathInput, mbaVariants, rbaVariants, carriedWeapons, basicContextFor, implementContextFor, contextsResolved };
}

/** Active-condition adjustments applied to computed lines (session mode).
 *  Shape matches conditionMathFor() in data/conditions.ts. */
export interface ConditionAdjust {
  attackPenalty: number;
  attackPenaltySources: string[];
  halveDamage: boolean;
}

/** Format a workup into display lines + tooltip titles for the card.
 *  `cond` (session mode) folds active-condition penalties into the attack
 *  total and annotates halved damage — dice can't be pre-halved, so the
 *  weakened math stays a "halve the result" instruction on the line. */
export function formatWorkupLines(wu: PowerWorkup, originalHit: string | null, cond?: ConditionAdjust | null, dprLevel?: number | null, attackLine?: string | null, opts: { attackType?: string | null } = {}) {
  const out: { computedAttack: string | null; computedAttackTitle: string | null; computedHit: string | null; computedHitTitle: string | null; computedDpr: string | null } = {
    computedAttack: null, computedAttackTitle: null, computedHit: null, computedHitTitle: null, computedDpr: null,
  };
  const penalty = cond?.attackPenalty ?? 0;
  if (wu.attack) {
    const total = wu.attack.total + penalty;
    const sign = total >= 0 ? '+' : '';
    out.computedAttack = `${wu.attack.ability} (${sign}${total}) vs. ${wu.attack.defense}`;
    // Largest bonus first — fold order interleaved +6s and +1s.
    const terms = [...wu.attack.terms].sort((a, b) => b.value - a.value)
      .map(t => `${t.value >= 0 ? '+' : ''}${t.value} ${t.label}`);
    if (penalty !== 0 && cond) terms.push(...cond.attackPenaltySources.map(s => s.replace('−', '-')));
    out.computedAttackTitle = `${terms.join(', ')}${wu.attack.abilityChoiceNote ? ` (${wu.attack.abilityChoiceNote})` : ''} — before situational bonuses`;
  }
  if (wu.damage && originalHit) {
    // Replace the damage expression up to the first "damage" with the
    // computed dice; effect text after it rides along untouched.
    const idx = originalHit.toLowerCase().indexOf('damage');
    const tail = idx >= 0 ? originalHit.slice(idx + 'damage'.length) : '';
    const halved = cond?.halveDamage ? ' — HALVE the result (weakened)' : '';
    // Damage-TYPE words sit between the expression and "damage" ("1d6 +
    // Int modifier thunder damage") — the rebuild dropped them, so every
    // typed power printed as untyped (gate follow-up). Carry the
    // trailing type word(s) over.
    const TYPE_WORD = 'acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder';
    const typeMatch = idx >= 0
      ? originalHit.slice(0, idx).match(new RegExp(`((?:${TYPE_WORD})(?:(?:,\\s*|\\s+and\\s+|\\s+or\\s+)(?:${TYPE_WORD}))*)\\s*$`, 'i'))
      : null;
    // A switched type (Power of Poison, the Widow's poison) replaces the
    // printed type word(s) — "radiant" becomes "poison", "cold and
    // lightning" becomes "poison".
    const typeWords = wu.damage.retype ?? (typeMatch ? typeMatch[1] : '');
    out.computedHit = `${wu.damage.expression}${typeWords ? ' ' + typeWords : ''} damage${tail}${halved}`;
    const terms = [...wu.damage.terms].sort((a, b) => b.value - a.value)
      .map(t => `${t.value >= 0 ? '+' : ''}${t.value} ${t.label}`).join(', ');
    out.computedHitTitle = `${wu.damage.weaponDiceNote ? wu.damage.weaponDiceNote + '; ' : ''}${terms}${cond?.halveDamage ? '; weakened: halve the final damage' : ''} — before situational bonuses`;
  }
  // DPR line (roadmap D4): both halves computed + a character level given.
  // Assumption-honest: single use vs an MM3-formula foe of the same level.
  if (dprLevel != null && wu.attack && wu.damage) {
    const est = dprEstimate({
      attackTotal: wu.attack.total + (cond?.attackPenalty ?? 0),
      defense: wu.attack.defense,
      damageExpr: wu.damage.expression,
      level: dprLevel,
      // "two attacks" powers roll damage per swing — the per-use total is
      // the sum, and the card says so (qV2CA6t6).
      attacks: parseAttackCount(attackLine),
    });
    // 0.8.351 (P-PRINT2): a close/area card's expected damage is per target (one roll every creature in it takes).
    // Read here, inside the DPR branches only: tests evaluate this function's source with no imports in scope.
    if (est) out.computedDpr = formatDprLine(est, { perTarget: isAreaAttackType(opts.attackType) });
  } else if (dprLevel != null && !wu.attack && wu.damage) {
    // Attack-less damage (walls/zones/auras — the Effect line): no to-hit,
    // so no hit% — the honest number is the plain average.
    const dice = diceStats(wu.damage.expression);
    if (dice && dice.avg > 0) {
      out.computedDpr = `~${Math.round(dice.avg * 10) / 10} average damage${isAreaAttackType(opts.attackType) ? ' per target' : ''} · automatic (no attack roll)`;
    }
  }
  return out;
}

// ── Situational toggles (conditional-modifier row — corpus ask) ────────────
// Session-scoped, shared across sheet variants: toggling "combat advantage"
// or "when charging" folds matching conditional bonuses into the numbers.
const activeSituations = ref<string[]>([]);

export function useSituations() {
  function toggle(cond: string): void {
    const key = cond.toLowerCase().trim();
    activeSituations.value = activeSituations.value.includes(key)
      ? activeSituations.value.filter(c => c !== key)
      : [...activeSituations.value, key];
  }
  function isActive(cond: string): boolean {
    return activeSituations.value.includes(cond.toLowerCase().trim());
  }
  return { activeSituations, toggle, isActive };
}

// ── Toggle persistence (shared across sheet variants + session) ────────────
const TOGGLE_KEY = 'heroic4e_sheet_computed_powers';

export function useComputedPowersToggle(): Ref<boolean> {
  const on = ref(localStorage.getItem(TOGGLE_KEY) === '1');
  watch(on, v => { try { localStorage.setItem(TOGGLE_KEY, v ? '1' : '0'); } catch { /* fine */ } });
  return on;
}
