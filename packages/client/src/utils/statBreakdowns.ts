/**
 * Adapters: the client's producers → the one breakdown term model.
 *
 * Every function here RELABELS what a producer already carries. None of them
 * re-derive a formula: where a producer exposes only a scalar (HP, surges),
 * the adapter returns the honest blank and the number's popover says so,
 * because a second copy of a formula is how the two copies drift apart (the
 * ghost template halves max HP — any re-derivation of HP here would be wrong
 * for those characters and nobody would notice for months).
 *
 * Inputs are the producers' own published shapes:
 *   - resolveTypedBonuses()/getStackedStatBreakdown() → defences, stat pools
 *   - useSheetData's SheetSkill + initiativeParts   → skills, initiative
 *   - powerMath's AttackWorkup / DamageWorkup       → power card lines
 *   - combat RollTerm[]                             → engine rolls and logs
 */
import {
  fromResolvedBonuses, fromNamedParts, fromWorkupTerms, fromRollTerms, noBreakdown, stripRepeatedValue,
  reconcile,
  type StatBreakdownData, type NamedPart, type ResolvedBonusesLike, type RollTermLike, type BonusTerm,
} from '@heroic4e/shared/rules/statBreakdown.js';

/** Producers that publish only a scalar today. The popover names the number
 *  and says the sources are not carried yet, instead of guessing. Keep this
 *  list and the report's gap list in step. */
export const NO_TERMS_REASON: Record<string, string> = {
  engineDefense: 'The delve view keeps only the defence value — the engine drops its terms before the client sees them.',
  engineHp: 'These are your hit points right now, not a sum of sources — open your sheet for how your maximum is built.',
  engineSurges: 'The delve seats the surge count and value your sheet computed and publishes them as numbers — open your sheet for how they are built.',
};

// ── (a) Builder / sheet decomposition ───────────────────────────────────────

/**
 * A defence, or any stat carried as a typed-bonus pool. Pass what
 * getStackedStatBreakdown(ctx, 'AC') returned — its total is used verbatim.
 */
export function defenceBreakdown(
  resolved: ResolvedBonusesLike | null | undefined,
  opts: { level?: number | null; caption?: string } = {},
): StatBreakdownData {
  return fromResolvedBonuses(resolved, opts);
}

/** The sheet's SheetSkill — its named component fields are the producer's
 *  own addends, and they sum to the total it publishes. */
export interface SkillLike {
  name: string;
  ability: string;
  trained: boolean;
  total: number;
  abilityMod: number;
  /** 0.8.366: the ability a swap uses instead (useSheetData), and what allows it. */
  abilityUsed?: string;
  abilitySource?: string | null;
  trainedBonus: number;
  racialBonus: number;
  bgBonus: number;
  halfLevel: number;
  armorPenalty: number;
}

export function skillBreakdown(skill: SkillLike): StatBreakdownData {
  const parts: NamedPart[] = [
    { label: skill.abilityUsed
      ? `${skill.abilityUsed} modifier instead of ${skill.ability}${skill.abilitySource ? ` (${skill.abilitySource})` : ''}`
      : `${skill.ability} modifier`, value: skill.abilityMod, type: 'ability' },
    { label: '½ level', value: skill.halfLevel, type: 'halfLevel' },
  ];
  if (skill.trainedBonus) parts.push({ label: 'trained', value: skill.trainedBonus, type: 'classFeature' });
  if (skill.racialBonus) parts.push({ label: 'racial / misc bonus', value: skill.racialBonus, type: 'racial' });
  if (skill.bgBonus) parts.push({ label: 'background', value: skill.bgBonus, type: 'untyped' });
  if (skill.armorPenalty) parts.push({ label: 'armor check penalty', value: skill.armorPenalty, type: 'penalty' });
  return fromNamedParts(parts, skill.total, {
    caption: skill.trained ? undefined : 'Untrained — no +5 training bonus.',
  });
}

/** Passive Perception / Insight: the producer's own rule is 10 + the skill
 *  total, so the terms are that 10 plus the skill's own addends. */
export function passiveBreakdown(skill: SkillLike | null | undefined, total: number): StatBreakdownData {
  if (!skill) return noBreakdown();
  const inner = skillBreakdown(skill);
  const parts: NamedPart[] = [
    { label: 'base', value: 10, type: 'base' },
    ...inner.terms.map(t => ({ label: t.label, value: t.value, type: t.type, source: t.source })),
  ];
  return fromNamedParts(parts, total, { caption: `Passive: 10 + your ${skill.name} check.` });
}

/** Initiative — useSheetData already publishes initiativeParts, including a
 *  residual row when the misc bucket is not fully attributed. */
export function initiativeBreakdown(
  parts: ReadonlyArray<{ label: string; value: number }> | null | undefined,
  total: number,
): StatBreakdownData {
  return fromNamedParts(parts as NamedPart[] | null | undefined, total, {
    caption: 'Before situational bonuses.',
  });
}

/**
 * Speed. The interpreter's Speed stat is a plain additive pool (race base
 * plus any Speed writers), and the sheet applies the armor speed penalty at
 * the display layer — both are the producer's own named rows.
 */
export function speedBreakdown(
  pool: ReadonlyArray<{ value: number; type?: string | null; source?: string | null }> | null | undefined,
  armorPenalty: number,
  total: number | string,
): StatBreakdownData {
  if (!pool || pool.length === 0) return noBreakdown();
  const parts: NamedPart[] = pool
    .filter(b => b.value !== 0)
    .map(b => ({ label: b.source || 'base speed', value: b.value, type: b.type ?? 'untyped' }));
  if (armorPenalty) parts.push({ label: 'armor speed penalty', value: armorPenalty, type: 'penalty' });
  return fromNamedParts(parts, typeof total === 'number' ? total : null, {
    residualLabel: 'other speed modifiers',
  });
}

/** A number whose producer publishes no terms. */
export function unavailable(key: keyof typeof NO_TERMS_REASON | string): StatBreakdownData {
  return noBreakdown(NO_TERMS_REASON[key]);
}

/**
 * The builder's vitals. `statParts.ts` is the producer side of this contract:
 * its `StatPart` is declared structurally as a `BonusTerm`, and the store's
 * `hp` and `surges` are the SUMS of these lists rather than a second way of
 * computing the same number — so a breakdown here cannot disagree with the
 * number above it. Everything below relabels; `reconcile` still checks.
 */
export interface StatPartLike {
  label: string;
  value: number;
  type: BonusTerm['type'];
  source?: string;
  note?: string;
  stacksWith?: boolean;
  typeLabel?: string;
}

function fromStatParts(parts: readonly StatPartLike[] | null | undefined,
  total: number, caption?: string): StatBreakdownData {
  if (!parts || parts.length === 0) return noBreakdown(caption);
  const data: StatBreakdownData = { total, terms: parts.map(p => ({ ...p })) };
  if (caption) data.caption = caption;
  return reconcile(data);
}

/** Max hit points — class base, the score that counts, per-level, and every
 *  named feat or item on top (Toughness and kin). */
export function hitPointBreakdown(
  parts: readonly StatPartLike[] | null | undefined,
  total: number,
): StatBreakdownData {
  return fromStatParts(parts, total);
}

/**
 * Bloodied. Half of maximum, rounded down — so the rows are the maximum and
 * the halving, which teaches the rule instead of restating the number.
 */
export function bloodiedBreakdown(maxHp: number, bloodied: number, caption?: string): StatBreakdownData {
  if (!maxHp) return noBreakdown(caption);
  return fromStatParts([
    { label: 'maximum hit points', value: maxHp, type: 'base', stacksWith: true },
    {
      label: 'halved', value: bloodied - maxHp, type: 'penalty', stacksWith: true,
      note: 'you are bloodied at half your maximum, rounded down',
    },
  ], bloodied, caption);
}

/** A pool row written by a Level entry carries the entry's NAME as its source
 *  — "1", "12", "1 (Level 1)" — which is not a source a reader can use. The
 *  defence pools relabel these already; the surge pool passes them through, so
 *  the live sheet showed the Constitution share as "+3 1 (Level 1)". */
const LEVEL_ENTRY_SOURCE = /^\d+( \(.*\))?$/;

/** Healing surges per day — the class share and the Constitution share when
 *  the pool names them apart, with a hybrid's rounding as its own row. */
export function surgeCountBreakdown(
  parts: readonly StatPartLike[] | null | undefined,
  total: number,
): StatBreakdownData {
  const named = (parts ?? []).map(part => (LEVEL_ENTRY_SOURCE.test(part.label.trim())
    ? {
      ...part,
      label: 'class and level scaffolding',
      // Say which entry wrote it rather than dropping the only trace of it.
      note: part.note ?? `written by the level ${part.label.trim()} entry`,
      source: undefined,
    }
    : part));
  return fromStatParts(named, total);
}

/**
 * Surge value — a quarter of maximum hit points, rounded down, plus whatever
 * a feat, feature or item adds on top. The extra rides the SAME typed
 * stacking the sheet used, so a displaced bonus shows greyed rather than
 * silently missing.
 */
export function surgeValueBreakdown(
  maxHp: number,
  resolvedExtra: ResolvedBonusesLike | null | undefined,
  total: number,
  caption?: string,
): StatBreakdownData {
  if (!maxHp) return noBreakdown(caption);
  const quarter = Math.floor(maxHp / 4);
  const extra = fromResolvedBonuses(resolvedExtra);
  const data: StatBreakdownData = {
    total,
    terms: [
      {
        label: 'a quarter of your maximum hit points', value: quarter, type: 'base',
        stacksWith: true, note: `maximum ${maxHp}, rounded down`,
      },
      ...extra.terms,
    ],
  };
  if (extra.suppressed?.length) data.suppressed = extra.suppressed;
  if (caption) data.caption = caption;
  return reconcile(data);
}

// ── (b) Power cards ─────────────────────────────────────────────────────────

export interface AttackWorkupLike {
  total: number;
  defense: string;
  ability: string;
  terms: RollTermLike[];
  abilityChoiceNote?: string | null;
}

export interface DamageWorkupLike {
  expression: string;
  terms: RollTermLike[];
  weaponDiceNote?: string | null;
}

/** A power card's attack bonus. `adjust` folds in the session-mode condition
 *  penalty the card already shows on its face, so the panel and the number
 *  agree. */
export function attackCardBreakdown(
  wu: AttackWorkupLike | null | undefined,
  adjust?: { total: number; sources: string[] } | null,
): StatBreakdownData {
  if (!wu) return noBreakdown();
  const caption = [
    wu.abilityChoiceNote || null,
    `vs. ${wu.defense}`,
    'Before situational bonuses.',
  ].filter(Boolean).join(' · ');
  // Build against the workup's OWN total so the rows reconcile, then add the
  // session-mode condition row and move the total with it. Handing the
  // adjusted total to the builder would have it report the adjustment as an
  // unaccounted gap, and then this would add it a second time.
  const data = fromWorkupTerms(wu.terms, wu.total, { caption });
  if (adjust && adjust.total !== 0 && typeof data.total === 'number') {
    data.terms.push({
      label: adjust.sources.join(', ') || 'condition',
      value: adjust.total,
      type: 'situational',
      stacksWith: true,
    });
    data.total = data.total + adjust.total;
  }
  return data;
}

/** A power card's damage expression. The total stays the expression string —
 *  dice have no single value to sum. */
export function damageCardBreakdown(
  wu: DamageWorkupLike | null | undefined,
  opts: { halved?: boolean } = {},
): StatBreakdownData {
  if (!wu) return noBreakdown();
  const lead = /^\s*(\d*d\d+)/i.exec(wu.expression ?? '');
  const alreadyHasDice = (wu.terms ?? []).some(t => (t.type ?? '').toLowerCase() === 'dice');
  // The weapon note becomes the dice row's own label when this adapter has to
  // supply that row; otherwise it stays a caption so it is never lost.
  const noteOnRow = !!lead && !alreadyHasDice;
  const caption = [
    noteOnRow ? null : (wu.weaponDiceNote || null),
    opts.halved ? 'Weakened: halve the final damage.' : null,
    'Before situational bonuses.',
  ].filter(Boolean).join(' · ');
  const data = fromWorkupTerms(wu.terms, wu.expression, { caption });
  // The workup keeps its DICE in the expression, not in `terms` — the live
  // sheet showed "1d10+4" over a single "+4 Str mod" row with the d10 nowhere
  // (pass69 live pass). Read the leading dice off the producer's own
  // expression and name it with the producer's own weapon note.
  if (noteOnRow && lead) {
    data.terms.unshift({
      label: wu.weaponDiceNote || 'damage dice',
      value: 0,
      type: 'dice',
      dice: lead[1],
      stacksWith: true,
    });
    // fromWorkupTerms returns the honest blank when a workup has no flat
    // terms at all; a dice-only line still has something to say.
    if (data.total === '' ) data.total = wu.expression;
    if (!data.caption) data.caption = caption;
  }
  return data;
}

// ── (c) Engine rolls ────────────────────────────────────────────────────────

/** An AttackResolved / RollMade / logged attackRoll term list. The d20 shows
 *  as a die; everything else as a named modifier. */
export function attackRollBreakdown(
  terms: readonly RollTermLike[] | null | undefined,
  opts: {
    total?: number | null; natural?: number | null; vsDefense?: string | null; defenceValue?: number | null;
    /** The power the roll came from. The engine seeds the base term as
     *  "<power> +<bonus>", so knowing the name is what lets that row drop the
     *  repeated number without ever guessing at an item's own "+2". */
    powerName?: string | null;
  } = {},
): StatBreakdownData {
  const given = (terms ?? []).map(t => ((t.type ?? '').toLowerCase() === 'base'
    ? { ...t, label: stripRepeatedValue(t.label, t.value, opts.powerName) }
    : t));
  const all: RollTermLike[] = [];
  // AttackResolved.terms omits the d20 the total includes — put the die back
  // so the rows account for the number the player is looking at. This runs
  // BEFORE the empty check: a producer that reports no modifiers at all but
  // a real natural and total still has a die worth showing (same reason
  // damageCardBreakdown reads its dice off the expression).
  if (opts.natural != null && !given.some(t => /^-?\d*d20/i.test(t.label.trim()))) {
    all.push({ label: 'd20', value: opts.natural, type: 'dice' });
  }
  all.push(...given);
  if (all.length === 0) return noBreakdown();
  const caption = opts.vsDefense
    ? `vs ${opts.vsDefense}${opts.defenceValue != null && opts.defenceValue > 0 ? ` ${opts.defenceValue}` : ''}`
    : undefined;
  const data = fromRollTerms(all, opts.total ?? null, { caption });
  // The d20 is a rolled die, not a modifier: fromRollTerms zeroes its value,
  // which would leave the rows short of the engine's total. Say the natural
  // out loud in the total row's caption rather than faking a term.
  if (opts.natural != null && typeof opts.total === 'number') {
    data.caption = `natural ${opts.natural}${caption ? ` · ${caption}` : ''}`;
  }
  return data;
}

/**
 * A delve hero's live defence. The engine seats the defence the SHEET
 * computed as one base term and stacks combat's own modifiers on top, and it
 * writes that base's value into its own label ("AC 18", modifiers.ts) — which
 * rendered as "+18 AC 18", a stutter that said nothing. Name it for what it
 * is instead, and point the reader at the sheet for the armour and feat rows
 * the engine never receives.
 */
export function engineDefenceBreakdown(
  terms: readonly RollTermLike[] | null | undefined,
  total: number,
  key: string,
): StatBreakdownData {
  if (!terms || terms.length === 0) return unavailable('engineDefense');
  const named = terms.map(t => {
    const base = (t.type ?? '').toLowerCase() === 'base';
    // "AC 18" / "FORT 16": the key, then the value it already carries.
    const stripped = base ? stripRepeatedValue(t.label, t.value, key) : t.label;
    return stripped !== t.label ? { ...t, label: 'from your character sheet' } : t;
  });
  const data = fromRollTerms(named, total);
  data.caption = named.length > 1
    ? 'Your seated defence, plus what this fight is adding right now.'
    : 'Your seated defence. Open the same defence on your sheet for the armour and feat rows.';
  return data;
}

/** A damage roll's dice and modifiers (RollMade kind 'damage'). */
export function damageRollBreakdown(
  terms: readonly RollTermLike[] | null | undefined,
  total: number | string | null | undefined,
): StatBreakdownData {
  return fromRollTerms(terms, total ?? null);
}

/** DamageApplied carries no terms — it carries an intake ledger. Each step is
 *  already a named delta, so it relabels one-for-one. */
export function intakeBreakdown(
  steps: ReadonlyArray<{ label: string; delta: number; after?: number }> | null | undefined,
  total: number,
): StatBreakdownData {
  if (!steps || steps.length === 0) return noBreakdown();
  return fromNamedParts(
    steps.map(s => ({ label: s.label, value: s.delta, type: 'untyped' })),
    total,
    { caption: 'Damage after resistances, vulnerabilities and temporary hit points.' },
  );
}
