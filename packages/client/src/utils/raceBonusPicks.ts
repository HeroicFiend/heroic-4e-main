/**
 * Which pick fills a race's bonus select.
 *
 * A Human's race hands out two selects the builder never answered on their own:
 *
 *   ID_FMP_RACIAL_TRAIT_29  Bonus Feat   `<select type="Feat" number="1">`
 *   ID_FMP_RACIAL_TRAIT_34  Bonus Skill  `<select type="Skill Training" number="1" Category="$$CLASS" …>`
 *                                        (one of six class-gated alternatives)
 *
 * The builder takes feats and trained skills as flat lists, so the feat step counted the extra slot and the
 * skills step the extra training, but nothing said WHICH feat or skill filled these selects. The .dnd4e export
 * guessed (the first feat; the training after the class's own quota) — the offline Character Builder writes
 * the answer under the trait (CB_Gold_L1_Human_Fighter: Human Perseverance under Bonus Feat, Heal under Bonus
 * Skill).
 *
 * 0.8.317 round 2: the answer is recorded the way every other choice is, under the select's own key —
 * `Feat:<trait id>` → the feat's internal id, `Skill Training:<trait id>` → the skill's name — and the player can
 * change it on the Feats / Skills step. A save without the record (every save before this) reads as the default,
 * and the default is ONE function per select — defaultBonusFeat / defaultBonusSkill below — for the store, the
 * steps and the export alike: absent = default, nothing to migrate.
 *
 * These records are bookkeeping. The feat is applied by the feat list and the skill by the trained-skill list,
 * as before; `isBonusPickRecord` names them so the interpreter's choice loop and the choice-tree prune leave them
 * alone (evaluating the feat a second time as a "choice" would have taken it out of the feat pass).
 */

export interface BonusSelectLike {
  selectionType: string;
  sourceEntryId: string;
  category?: string | null;
  count?: number;
  /** Stamped by the evaluator on selects that come from a Level entry (a level's own feat slot). */
  grantedAtLevel?: number;
}

/** The resolved-choice key(s) of a select — the same shape the store and the export use everywhere
 *  (`Type:source`, `Type:source:n` for a multi-pick select). */
export function selectKeys(sel: BonusSelectLike): string[] {
  const count = Math.max(1, sel.count || 1);
  const base = `${sel.selectionType}:${sel.sourceEntryId}`;
  return count > 1 ? Array.from({ length: count }, (_, i) => `${base}:${i}`) : [base];
}

/** A racial trait's extra feat slot (the Human's Bonus Feat): an uncategorized Feat select from a racial trait. A
 *  Level entry stamps `grantedAtLevel` (a level's own slot); a categorized Feat select is a feature-bound pick. A
 *  class feature's feat select is left as it was — the export's old guess, never a "(race)" row. */
export function isBonusFeatSelect(sel: BonusSelectLike, isRacialTrait: (id: string) => boolean): boolean {
  return sel.selectionType === 'Feat' && !sel.category && sel.grantedAtLevel === undefined
    && isRacialTrait(sel.sourceEntryId);
}

/** A racial trait's pick from the class skill list (the Human's Bonus Skill: `$$CLASS`, or a class id for the
 *  five classes whose list the data spells out). */
export function isBonusSkillSelect(sel: BonusSelectLike, isRacialTrait: (id: string) => boolean): boolean {
  if (sel.selectionType !== 'Skill Training' || !isRacialTrait(sel.sourceEntryId)) return false;
  const cat = sel.category ?? '';
  return cat === '$$CLASS' || /^ID_[A-Z0-9_]*CLASS_\d+$/.test(cat);
}

// ── The defaults: ONE function each. The store (and so the Feats and Skills steps) and the .dnd4e export call
// these with the same inputs for a select that has no record, so an unrecorded save means one thing everywhere.

/** The feat NAMES (lowercased) a feature-bound Feat select fills itself — `<select type="Feat" Category=…
 *  default="Ritual Caster">` (a Cleric's or Wizard's Ritual Casting). The evaluator grants these by name; a race's
 *  bonus feat is never one of them. Pass every loaded bundle entry (class, race, theme, path, destiny, choices,
 *  feats) — the export passes its layout bundles. */
export function featureBoundFeatNames(
  entries: Iterable<{ rules?: ReadonlyArray<{ tag?: string; attrs?: Record<string, string> }> | null }>,
): Set<string> {
  const out = new Set<string>();
  for (const e of entries) {
    for (const r of e.rules ?? []) {
      const a = r.attrs ?? {};
      if (r.tag === 'select' && a.type === 'Feat' && (a.Category || a.category) && a.default) {
        out.add(a.default.trim().toLowerCase());
      }
    }
  }
  return out;
}

export interface BonusFeatDefaultInput {
  /** The character's taken feats in schedule order (the feat list's order — the sheet keeps it). */
  feats: ReadonlyArray<{ internalId: string; name?: string | null }>;
  /** Feat ids other bonus selects already hold. */
  held?: ReadonlySet<string>;
  /** featureBoundFeatNames(): lowercased names a feature-bound select fills (Ritual Caster). */
  featureBound?: ReadonlySet<string>;
}

/** The default feat for a race's Bonus Feat: the first feat in schedule order that no other bonus select holds and
 *  no feature-bound select fills — "the first level-1 feat" — else the first free one; null with none. */
export function defaultBonusFeat(input: BonusFeatDefaultInput): string | null {
  const free = input.feats.filter(f => !!f.internalId && !input.held?.has(f.internalId));
  const pick = free.find(f => !input.featureBound?.has(String(f.name ?? '').trim().toLowerCase())) ?? free[0];
  return pick?.internalId ?? null;
}

export interface BonusSkillDefaultInput {
  /** The player's trained-skill picks (never the class's automatic trainings), in ANY order. */
  picks: readonly string[];
  /** The class skill list ($$CLASS: the Skills step's list — class list, background "class" picks, universal
   *  class skills) when known; a pick on it is preferred. Null or empty = no preference. */
  classSkills?: readonly string[] | null;
  /** How many picks the class's own Skill Training selects take (every Skill Training select that is neither a
   *  race bonus nor a feat's: the Fighter's 3, a Ranger's 4 + its either-or). */
  classQuota: number;
  /** Skills other bonus selects already hold. */
  held?: ReadonlySet<string>;
}

/** The default skill for a race's Bonus Skill: of the picks no other bonus select holds, taken A–Z (the sheet's
 *  order, which the export reads — pick order never changes the answer), those on the class skill list first;
 *  of those, the first past the class's own quota, else the last. Null with none. */
export function defaultBonusSkill(input: BonusSkillDefaultInput): string | null {
  const free = [...new Set(input.picks)].filter(p => !input.held?.has(p)).sort((a, b) => a.localeCompare(b));
  if (!free.length) return null;
  const list = input.classSkills?.length ? new Set(input.classSkills) : null;
  const onList = list ? free.filter(p => list.has(p)) : [];
  const pool = onList.length ? onList : free;
  return pool[Math.max(0, input.classQuota)] ?? pool[pool.length - 1];
}

/**
 * The feat each bonus-feat key holds: its record while that feat is still taken (and no earlier key holds it),
 * else defaultBonusFeat. A key with nothing left to hold is left out.
 */
export function bonusFeatPicks(
  keys: readonly string[],
  feats: BonusFeatDefaultInput['feats'],
  recorded: Readonly<Record<string, string | undefined>>,
  featureBound?: ReadonlySet<string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  const held = new Set<string>();
  for (const k of keys) {
    const r = recorded[k];
    if (r && feats.some(f => f.internalId === r) && !held.has(r)) { out[k] = r; held.add(r); }
  }
  for (const k of keys) {
    if (out[k]) continue;
    const next = defaultBonusFeat({ feats, held, featureBound });
    if (next) { out[k] = next; held.add(next); }
  }
  return out;
}

/**
 * The skill each bonus-skill key holds: its record while that skill is still a pick, else defaultBonusSkill.
 * A key with nothing left to hold is left out.
 */
export function bonusSkillPicks(
  keys: readonly string[],
  picks: readonly string[],
  recorded: Readonly<Record<string, string | undefined>>,
  classQuota: number,
  classSkills?: readonly string[] | null,
): Record<string, string> {
  const out: Record<string, string> = {};
  const held = new Set<string>();
  for (const k of keys) {
    const r = recorded[k];
    if (r && picks.includes(r) && !held.has(r)) { out[k] = r; held.add(r); }
  }
  for (const k of keys) {
    if (out[k]) continue;
    const next = defaultBonusSkill({ picks, classSkills, classQuota, held });
    if (next) { out[k] = next; held.add(next); }
  }
  return out;
}

/** Is this resolved choice one of these bookkeeping records (never an entry to evaluate or a subtree to walk)? */
export function isBonusPickRecord(key: string, value: unknown, selectedFeatIds: ReadonlySet<string>): boolean {
  if (typeof value !== 'string') return false;
  if (key.startsWith('Feat:')) return selectedFeatIds.has(value);
  if (key.startsWith('Skill Training:')) return !value.startsWith('ID_') && !value.startsWith('homebrew:');
  return false;
}

/**
 * `resolved` with every managed key set to its pick and every managed key without a pick removed. `managed` is
 * the full set of bonus keys the character's selects produce; other keys are untouched. Null when nothing
 * changes, so a caller never writes (and never dirties a save) for nothing.
 */
export function withBonusRecords(
  resolved: Readonly<Record<string, string>>,
  managed: readonly string[],
  picks: Readonly<Record<string, string>>,
): Record<string, string> | null {
  let changed = false;
  const next: Record<string, string> = { ...resolved };
  for (const k of managed) {
    const v = picks[k];
    if (v) {
      if (next[k] !== v) { next[k] = v; changed = true; }
    } else if (k in next) {
      delete next[k];
      changed = true;
    }
  }
  return changed ? next : null;
}
