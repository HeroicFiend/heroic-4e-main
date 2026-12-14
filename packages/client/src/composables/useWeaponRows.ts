/**
 * Every weapon the character owns, each with its own numbers — the custom print sheet's Equipment and Basic
 * attacks sections (0.8.317, 4e Discord #feature-ideas: "showing specified equipment to show multiple weapons
 * and each bonus"). The wielded ones are the sheet's OWN weapon contexts (usePowerMath's main hand or the stand-in
 * it swings, its off-hand, double-weapon and unarmed variants — utils/weaponRows.ts picks them), run through the
 * workup with the character's own Melee/Ranged Basic Attack card, so a row prints what the sheet's basic-attack
 * card prints. A weapon that is only carried is priced as if it were drawn on its own.
 */
import { ref, watch } from 'vue';
import { PROJECTILE_WEAPON_GROUPS, type WeaponContext } from '@heroic4e/shared';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import { rangedBasicAbilityForWeapon, type SheetWeaponContext, type usePowerMath } from './usePowerMath.js';
import { rangeWithWeaponFlags } from '../utils/weaponRangeFlags.js';
import { carriedWeaponItems, carriedWeaponSources, numbersFromWorkup, weaponRowsFrom, wieldedWeaponSources } from '../utils/weaponRows.js';
import type { AttackNumbers, WeaponRow } from '../utils/customSheet.js';
import { weaponReach } from '../utils/weaponReach.js';
import type { WeaponPropertyGrant } from '@heroic4e/shared/combat/traitSentences.js';

/** The compendium's own Melee/Ranged Basic Attack lines (live entry data, bare \r and all) — used when the
 *  character's card has not loaded. */
const CORE_BASIC: Record<'melee' | 'ranged', Record<string, string>> = {
  melee: { Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage.\rIncrease damage to 2[W] + Strength modifier damage at 21st level.' },
  ranged: { Attack: 'Dexterity vs. AC', Hit: '1[W] + Dexterity modifier damage.\rIncrease damage to 2[W] + Dexterity modifier damage at 21st level.' },
};

/** The power argument the sheet's basic-attack card passes to the workup (useSheetPowerCards.computedLines). */
export interface BasicPowerArg {
  id: string;
  name: string;
  keywords: string[];
  attackType: string | null;
  fields: Record<string, string>;
  className: string | null;
  usage: string | null;
}

export function useWeaponRows(opts: {
  powerMath: ReturnType<typeof usePowerMath>;
  /** The character's own Melee/Ranged Basic Attack power as the sheet's card sends it, once loaded. */
  basicPower: (kind: 'melee' | 'ranged') => BasicPowerArg | null;
  /** A stored item's compendium fields (Range), when the page has them. */
  itemFields: (itemId: string) => Record<string, string> | null;
  /** 0.8.351 (O-WEAPONS): the build's weapon flags (Crossbow Savant's `weaponRange:crossbow:5:10`, utils/weaponRangeFlags.ts)
   *  — the printed range is the one the delve uses. Absent = the item's own range. */
  weaponFlags?: () => readonly string[];
  /** Recompute when this changes — the page's detail maps, as they load. */
  deps?: () => unknown;
  /** 0.8.351 (O-TRAITS): the weapon-property grants the character's features print (useSheetPowerCards.weaponGrants),
   *  so a row prints the reach a feature gives. */
  grants?: () => WeaponPropertyGrant[];
}) {
  const store = useBuilderV3Store();
  const pm = opts.powerMath;
  const rows = ref<WeaponRow[]>([]);
  const ready = ref(false);
  let generation = 0;

  const numbersWith = (kind: 'melee' | 'ranged', ctx: WeaponContext): AttackNumbers | null => {
    const arg = opts.basicPower(kind) ?? {
      id: kind === 'melee' ? 'ID_INTERNAL_POWER_MELEE_BASIC_ATTACK' : 'ID_INTERNAL_POWER_RANGED_BASIC_ATTACK',
      name: kind === 'melee' ? 'Melee Basic Attack' : 'Ranged Basic Attack',
      keywords: ['Weapon'],
      attackType: kind === 'melee' ? 'Melee weapon' : 'Ranged weapon',
      fields: CORE_BASIC[kind],
      className: store.className ?? null,
      usage: 'At-Will',
    };
    try { return numbersFromWorkup(pm.workupFor(arg, ctx)); } catch { return null; }
  };

  async function recompute(): Promise<void> {
    const mine = ++generation;
    const items = store.selectedEquipmentList;
    const wielded = wieldedWeaponSources(pm.weapon.value, [...pm.mbaVariants.value, ...pm.rbaVariants.value], items);
    const carried: Array<{ item: (typeof items)[number]; ctx: SheetWeaponContext | null }> = [];
    // A carried staff is a quarterstaff, a carried Iron Wand a mace: priced like any carried weapon (standIns).
    for (const item of carriedWeaponItems(items, wielded, opts.itemFields)) {
      carried.push({ item, ctx: await pm.basicContextFor(item, { standIns: true }) });
      if (mine !== generation) return; // a newer pass started while this one waited on a fetch
    }
    const out = weaponRowsFrom([...wielded, ...carriedWeaponSources(carried)], {
      numbers: numbersWith,
      isProjectile: ctx => ctx.groups.some(g => PROJECTILE_WEAPON_GROUPS.has(g)),
      canRangedBasic: ctx => !!rangedBasicAbilityForWeapon(ctx),
      range: id => {
        if (!id) return null;
        const f = opts.itemFields(id);
        const printed = (f?.['Range'] ?? '').trim() || null;
        return rangeWithWeaponFlags(printed, String(f?.['Group'] ?? '').split(/[,/]/), opts.weaponFlags?.() ?? []);
      },
      reach: ctx => weaponReach({ name: ctx.baseName ?? ctx.name, groups: ctx.groups, properties: ctx.properties ?? [] }, opts.grants?.() ?? [])?.reach ?? null,
    });
    if (mine !== generation) return;
    rows.value = out;
    ready.value = true;
  }

  // Everything the card's own numbers come from: the contexts, and the character's math (pm.mathInput — abilities,
  // feats, bonuses, level; a new object whenever any of it changes) plus the proficiencies the carried contexts read.
  // Without the math the rows kept the numbers of the moment the page opened while the card moved on.
  watch(
    [() => store.selectedEquipmentList, pm.weapon, pm.mbaVariants, pm.rbaVariants, pm.mathInput, () => store.proficiencies, () => store.level, () => opts.deps?.()],
    () => { void recompute(); },
    { immediate: true },
  );

  return { rows, ready, recompute };
}
