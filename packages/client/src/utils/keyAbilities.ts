/**
 * 0.8.363 (lane T2, item 2): the class's key abilities for a card printed with "Primary ability" / "secondary ability",
 * read ONE way for the campaign table's cards (composables/usePowerUsage) and the sheet's (composables/usePowerMath
 * workupFor). Moved out of usePowerUsage unchanged; the sheet did not read these words at all before.
 */
import { keyAbilitiesOf, substituteKeyAbilities } from '@heroic4e/shared/combat/compilePcPower.js';
import type { AbilityKey as EngineAbilityKey } from '@heroic4e/shared/combat/types.js';
import type { SavedBuild } from '../composables/useSaveLoad.js';

/** The class's key abilities (primary, secondary, tertiary) for "Primary ability vs. AC" cards (B1): the v3 build's own
 *  field, else the shared table by class name, else (a hybrid) the halves' primaries by score. 0.8.363 (lane T2): one
 *  function the table's cards (usePowerUsage) and the sheet's (usePowerMath.workupFor) both read, so a theme or paragon card
 *  printed with "Primary ability" has the same number on both — the sheet had shown no number at all for Argent Rain on
 *  a user's warden while the table showed +4. */
export function keyAbilitiesForBuild(build: unknown, scores: Record<string, number> | null | undefined): EngineAbilityKey[] | null {
  const b = build as (SavedBuild & { classBaseKeyAbilities?: string; buildKeyAbilities?: string; className?: string | null }) | null;
  // SC1: a saved build stores its key abilities abbreviated ("Str, Con, Wis" — every fighter seated with the Sohei
  // theme), and the payload carries no class name of its own; the full-word read had matched nothing, the class
  // fallback nothing, and "Primary ability vs. AC" (Sohei Flurry) compiled with no attack bonus on four sheets.
  const text = (b?.buildKeyAbilities || b?.classBaseKeyAbilities || '').toLowerCase();
  const fromText = (text.match(/\b(?:strength|constitution|dexterity|intelligence|wisdom|charisma|str|con|dex|int|wis|cha)\b/g) ?? [])
    .map(w => w.slice(0, 3) as EngineAbilityKey);
  if (fromText.length) return fromText;
  const fromClass = keyAbilitiesOf(b?.className ?? null);
  if (fromClass) return fromClass;
  // 0.8.291 (0uaTAKwCwG3svttYmpZk): a HYBRID stores no key abilities and no class name of its own, so
  // "Primary ability vs. AC" (Wind Fury Assault, a theme card) compiled with no attack bonus at all. The halves'
  // primaries are read off the classes of the powers the sheet selected, and the higher score of the two leads
  // (a hybrid uses the primary ability of either class for such a card).
  const powerClasses = [...new Set(Object.values(((b as unknown as { selectedPowers?: Record<string, { className?: string } | null> } | null)?.selectedPowers ?? {}))
    .map(x => (x?.className ?? '').trim()).filter(Boolean))];
  const primaries = [...new Set(powerClasses.map(c => keyAbilitiesOf(c)?.[0]).filter((k): k is EngineAbilityKey => !!k))];
  if (!primaries.length) return null;
  const sc = scores ?? {};
  const scoreOf = (k: EngineAbilityKey): number => sc[k.charAt(0).toUpperCase() + k.slice(1)] ?? sc[k] ?? 10;
  primaries.sort((a, c) => scoreOf(c) - scoreOf(a));
  return primaries;
}

/** 0.8.363 (lane T2): a card's lines with "Primary / secondary / tertiary ability" replaced by the class's own ability
 *  words (shared substituteKeyAbilities) — the table's reading, shared with the sheet's workup. Lines without those words
 *  come back as they were (the same object when nothing changed). */
export function withKeyAbilities(fields: Record<string, string>, keys: EngineAbilityKey[] | null | undefined): Record<string, string> {
  if (!keys?.length) return fields;
  const lines = Object.entries(fields).filter(([k, v]) => typeof v === 'string' && /\b(?:primary|secondary|tertiary) ability\b/i.test(v) && /attack|hit|effect|miss/i.test(k));
  if (!lines.length) return fields;
  return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, typeof v === 'string' ? substituteKeyAbilities(v, keys[0], keys[1] ?? null, keys[2] ?? null) : v]));
}
