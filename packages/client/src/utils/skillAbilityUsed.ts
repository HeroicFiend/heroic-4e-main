/**
 * 0.8.366 (75i0U1VC — Cincture of the Dragon Spirit: "You can use your Strength modifier instead of your Charisma
 * modifier when making Intimidate checks"; the sheet kept computing with Charisma). The skill's ability modifier as the
 * interpreter's `getSkillAbilityMod` takes it — the highest of the governing ability's and each "use X instead" swap's
 * (an Ability-typed entry on the skill: Strong-Arm Tactics, Zuoken's Centering, Mantic Eye, the Cincture) — with the
 * ability that gave it and the swap's source, so the sheet can say which ability it used and why.
 *
 * "You can use" is a choice the player makes per check; a higher modifier is the only one a player picks, so the sheet
 * takes it and names it (the governing ability stays when it is as good).
 */
export type SkillAbilityKey = 'Str' | 'Con' | 'Dex' | 'Int' | 'Wis' | 'Cha';

interface CtxLike {
  abilities: Partial<Record<SkillAbilityKey, number>>;
  statBonuses: ReadonlyMap<string, ReadonlyArray<{ value: number; type: string | null; source?: string; conditional?: unknown; abilityRef?: string }>>;
}

export interface SkillAbilityUsed {
  mod: number;
  ability: SkillAbilityKey;
  /** What lets the hero use this ability instead of the governing one (null: the governing ability). */
  source: string | null;
}

export function skillAbilityUsed(ctx: CtxLike, skill: string, base: SkillAbilityKey): SkillAbilityUsed {
  let best: SkillAbilityUsed = { mod: Math.floor(((ctx.abilities[base] ?? 10) - 10) / 2), ability: base, source: null };
  for (const b of ctx.statBonuses.get(skill) ?? []) {
    if (b.type !== 'ability' || b.conditional || !(b.value > best.mod)) continue;
    const ref = (b.abilityRef as SkillAbilityKey | undefined) ?? base;
    best = { mod: b.value, ability: ref, source: ref === base ? null : (String(b.source ?? '').replace(/\s*\(Ability\)\s*$/i, '').trim() || null) };
  }
  return best;
}
