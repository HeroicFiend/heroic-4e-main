/**
 * Character payload normalizer.
 *
 * Cloud character docs carry three payload generations:
 *   v1/v2 — SavedBuild: parallel arrays (selectedPowerIds + selectedPowerNames,
 *           selectedFeatIds + selectedFeatNames, selectedEquipmentIds + Names)
 *   v3    — builder-v3 serializePayload: object maps and entity lists
 *           (selectedPowers: {slot: {id,name}}, selectedFeats: [{id,name}], …)
 *
 * The character BUILDER migrates old payloads on load, but every other
 * consumer (VTT, homebrew, exports) historically read raw payload fields and
 * silently broke on the other generation. All non-builder consumers should
 * read through this normalizer instead of touching payload fields directly.
 */

export interface NormalizedBuild {
  version: number;
  level: number;
  powers: Array<{ id: string; name: string; internalId?: string }>;
  feats: Array<{ id: string; name: string }>;
  equipment: Array<{
    name: string; equippedSlot?: string; id?: string; weaponGroup?: string;
    /** Item's own enhancement (+N magic item). */
    enhancement?: number;
    /** Attached enchantment template — carries the REAL enhancement for
     *  base-item + template composes ("Greatbow" + "Poisoned Weapon +1").
     *  Dropping it made every enchanted-template weapon read +0 in the
     *  VTT quick math (Wave 5 parity probe). */
    enchantment?: { name?: string; enhancement?: number };
    /** 0.8.348 (D-WEAPONS): the versatile grip and what the drawer needs to offer it ("Versatile", "One-Handed"). */
    versatileMode?: '1h' | '2h';
    weaponProperties?: string;
    handsRequired?: string;
  }>;
  trainedSkills: string[];
  /** Base ability scores as saved (racial mods NOT included). */
  baseAbilities?: Record<string, number>;
}

type P = Record<string, unknown>;

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

/** Usage words a v3 slot key can carry. Anything else (the v1/v2-era
 *  `power:N` keys among them) is left alone — an unrecognised key shape is
 *  not evidence that the pick is illegal, and nothing a player saved is
 *  dropped on a guess. */
const SLOT_USAGES = /^(at-?will|encounter|daily|utility)\b/i;

/**
 * Is this slot key outside the slots the build earns?
 *
 * `earnedPowerSlots` is written by builder-v3 serializePayload from the live
 * slot schedule (class, race, path, destiny and house-rule bonus slots all
 * included). It is absent on every save made before it existed, and absent
 * whenever the builder could not resolve a schedule — in both cases nothing
 * is excluded, which is the behaviour every older save has always had.
 *
 * A usage the schedule does not MENTION is never judged either. Not every
 * class earns its at-wills through slots: a Warlock's come from the pact, a
 * choice rather than a slot, so its schedule holds no "At-Will" key at all
 * and a pick parked under one is not evidence of anything. Only a usage the
 * build is known to have (or known to have none of — an explicit zero, which
 * the builder writes only for a build with no power choices left open) is
 * compared against.
 *
 * 60 of 940 community saves hold at least one pick in a slot the build never
 * earned (a level-1 Sorcerer with a `Utility:0` pick). The pick stays in the
 * payload; it is the SEAT that must not treat it as a usable power.
 */
export function isUnearnedSlotKey(key: string, earned: Record<string, number> | undefined): boolean {
  if (!earned) return false;
  const sep = key.lastIndexOf(':');
  if (sep < 0) return false;
  const usage = key.slice(0, sep);
  const index = Number(key.slice(sep + 1));
  if (!Number.isInteger(index) || index < 0) return false;
  if (!SLOT_USAGES.test(usage)) return false;
  if (!Object.prototype.hasOwnProperty.call(earned, usage)) return false;
  return index >= (earned[usage] ?? 0);
}

/** Feats past the build's own feat-slot count, in saved order. 30 community
 *  saves carry more feats than slots and none of them sets an override. */
export function unearnedFeatIndex(index: number, earnedFeatSlots: number | undefined): boolean {
  return typeof earnedFeatSlots === 'number' && earnedFeatSlots >= 0 && index >= earnedFeatSlots;
}

export function normalizeBuild(payload: unknown): NormalizedBuild | null {
  if (!payload || typeof payload !== 'object') return null;
  const p = payload as P;
  const version = typeof p.version === 'number' ? p.version : 1;

  const powers: NormalizedBuild['powers'] = [];
  const feats: NormalizedBuild['feats'] = [];
  const equipment: NormalizedBuild['equipment'] = [];

  if (version >= 3) {
    // v3: selectedPowers is a slot→entity map
    const earnedSlots = p.earnedPowerSlots && typeof p.earnedPowerSlots === 'object'
      ? p.earnedPowerSlots as Record<string, number> : undefined;
    const earnedFeats = typeof p.earnedFeatSlots === 'number' ? p.earnedFeatSlots : undefined;
    if (p.selectedPowers && typeof p.selectedPowers === 'object') {
      for (const [key, val] of Object.entries(p.selectedPowers as Record<string, P | null>)) {
        if (isUnearnedSlotKey(key, earnedSlots)) continue;
        const id = str(val?.id);
        if (id) powers.push({ id, name: str(val?.name, 'Unknown Power'), internalId: str(val?.internalId) || undefined });
      }
    }
    if (Array.isArray(p.selectedFeats)) {
      (p.selectedFeats as P[]).forEach((f, i) => {
        if (unearnedFeatIndex(i, earnedFeats)) return;
        const id = str(f?.id);
        if (id) feats.push({ id, name: str(f?.name, 'Unknown Feat') });
      });
    }
    if (Array.isArray(p.selectedEquipment)) {
      for (const e of p.selectedEquipment as P[]) {
        const name = str(e?.name);
        // id + weaponGroup ride along for the VTT drawer's hand switcher.
        if (name) {
          const ench = e?.enchantment as P | undefined;
          equipment.push({
            name,
            equippedSlot: str(e?.equippedSlot) || undefined,
            id: str(e?.id) || undefined,
            weaponGroup: str(e?.weaponGroup) || undefined,
            ...(typeof e?.enhancement === 'number' ? { enhancement: e.enhancement } : {}),
            ...(e?.versatileMode === '1h' || e?.versatileMode === '2h' ? { versatileMode: e.versatileMode } : {}),
            ...(str(e?.weaponProperties) ? { weaponProperties: str(e?.weaponProperties) } : {}),
            ...(str(e?.handsRequired) ? { handsRequired: str(e?.handsRequired) } : {}),
            ...(ench && typeof ench === 'object'
              ? {
                  enchantment: {
                    ...(str(ench.name) ? { name: str(ench.name) } : {}),
                    ...(typeof ench.enhancement === 'number' ? { enhancement: ench.enhancement } : {}),
                  },
                }
              : {}),
          });
        }
      }
    }
  } else {
    // v1/v2: parallel id/name arrays
    const pIds = (p.selectedPowerIds as string[] | undefined) ?? [];
    const pNames = (p.selectedPowerNames as string[] | undefined) ?? [];
    // v1 power ids ARE internal ids (ID_FMP_POWER_…)
    pIds.forEach((id, i) => powers.push({ id, name: pNames[i] ?? 'Unknown Power', internalId: id }));

    const fIds = (p.selectedFeatIds as string[] | undefined) ?? [];
    const fNames = (p.selectedFeatNames as string[] | undefined) ?? [];
    fIds.forEach((id, i) => feats.push({ id, name: fNames[i] ?? 'Unknown Feat' }));

    const eNames = (p.selectedEquipmentNames as string[] | undefined) ?? [];
    for (const name of eNames) equipment.push({ name });
  }

  return {
    version,
    level: typeof p.level === 'number' ? p.level : 1,
    powers,
    feats,
    equipment,
    trainedSkills: Array.isArray(p.trainedSkills) ? (p.trainedSkills as string[]) : [],
    baseAbilities: (p.baseAbilities as Record<string, number> | undefined)
      ?? (p.abilityScores as Record<string, number> | undefined)
      ?? (p.baseScores as Record<string, number> | undefined),
  };
}
