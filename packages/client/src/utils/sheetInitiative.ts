/**
 * The sheet's initiative, in one place (0.8.348 D-RUNS, 7WcnrZqHDahRkqzHIV0U / WaAyQCMNDjHQzH3krCr7 #1).
 *
 * The interpreter's "Initiative" stat holds the scaffolding's Dexterity and half-level entries plus a STALE,
 * eval-order snapshot of "Initiative Misc" (Improved Initiative, Combat Leader and Combat Commander land in Misc after
 * the Initiative stat was summed). The sheet has always recomputed the total live — best ability entry (Battle
 * Intuition's "Wisdom instead of Dexterity" writes an Ability-typed entry; ability stacking takes the highest, which is
 * the substitution rule) + half level + Initiative Misc — while the save-time stamp read the stale stat, so a hybrid
 * warlord with Improved Initiative and Combat Commander showed +18 on the sheet and rolled +11 in the delve.
 * Both the sheet (useSheetData) and the stamp (builder-v3 cachedStatsSnapshot) now read this.
 */
export interface InitiativeBonusRow { value: number; type: string | null; source: string }

export interface SheetInitiative {
  total: number;
  ability: { value: number; source: string };
  halfLevel: number;
  /** "Initiative Misc" as the interpreter totals it (typed stacking already applied). */
  misc: number;
  /** The Misc bucket's rows, for the tap-workup and for the delve seat (which shares Combat Leader with allies). */
  miscRows: InitiativeBonusRow[];
}

const abilityMod = (score: number): number => Math.floor((score - 10) / 2);

export function sheetInitiative(input: {
  dexScore: number;
  level: number;
  initiativeMisc: number;
  statBonuses?: Map<string, InitiativeBonusRow[]> | null;
}): SheetInitiative {
  const dexMod = abilityMod(input.dexScore);
  const halfLevel = Math.floor(input.level / 2);
  const abilityEntries = (input.statBonuses?.get('Initiative') ?? []).filter(b => b.type === 'ability');
  const ability = abilityEntries.reduce(
    (best, b) => (b.value > best.value ? { value: b.value, source: b.source } : best),
    { value: dexMod, source: 'Dex modifier' },
  );
  const misc = input.initiativeMisc;
  return {
    total: ability.value + halfLevel + misc,
    ability,
    halfLevel,
    misc,
    miscRows: [...(input.statBonuses?.get('Initiative Misc') ?? [])].map(b => ({ value: b.value, type: b.type ?? null, source: b.source })),
  };
}
