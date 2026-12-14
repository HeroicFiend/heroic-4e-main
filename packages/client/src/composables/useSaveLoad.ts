/**
 * Legacy saved-build format (V1/V2 builders' localStorage snapshot shape).
 *
 * The V1/V2 builders and their store-bound save/load runtime were deleted
 * 2026-07-23 — V3 saves its own payload shape (see stores/builder-v3.ts) and
 * loads legacy payloads through utils/normalizeBuild.ts. This type remains
 * because legacy payloads still exist in localStorage/Firestore and several
 * live surfaces (VTT character drawer, combat resources, power usage) type
 * their character payloads with it.
 */

export interface SavedBuild {
  id: string;           // UUID-like
  version: number;
  name: string;
  savedAt: string;      // ISO date
  level: number;
  raceName: string | null;
  raceId: string | null;
  className: string | null;
  classId: string | null;
  hybridClassName?: string | null;
  hybridClassId?: string | null;
  themeName: string | null;
  themeId: string | null;
  backgroundName: string | null;
  backgroundId: string | null;
  deityName: string | null;
  deityId: string | null;
  baseScores: Record<string, number>;
  trainedSkills: string[];
  selectedPowerIds: string[];
  selectedPowerNames: string[];
  selectedFeatIds: string[];
  selectedFeatNames: string[];
  selectedEquipmentIds: string[];
  selectedEquipmentNames: string[];
  equippedArmorId: string | null;
  equippedWeaponId?: string | null;
  equippedOffhandId?: string | null;
  equippedAmmoId?: string | null;
  racialAbilityChoice: string | null;
  racialChoices: Record<string, string>;
  classChoice: string | null;
  paragonPathId: string | null;
  paragonPathName: string | null;
  epicDestinyId: string | null;
  epicDestinyName: string | null;
  alignment?: string | null;
  dilettantePowerId: string | null;
  dilettantePowerName: string | null;
  levelBoostChoices?: Record<string, string[]>; // boostLevel -> [abilityKey, abilityKey]
  shieldEquipped?: 'none' | 'light' | 'heavy';
  completedChoices?: Record<string, string>;   // pending-choice id -> chosen value
  goldOverride?: number | null;                // custom starting gold (null = standard budget)
  characterLog?: Array<{ date: string; text: string }>;

  // ── V2 fields ───────────────────────────────────────────
  builderMode?: 'basic' | 'advanced' | 'essentials';
  overrides?: Array<{ issueId: string; acknowledged: boolean; reason?: string }>;
  classSubchoices?: Record<string, string>;
  multiclassPowerSwaps?: Array<{ slot: string; sourceClass: string; powerId: string }>;
}
