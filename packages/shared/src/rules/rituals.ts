/**
 * Ritual acquisition advisories.
 *
 * The V3 builder is free-edit: acquiring a ritual is never blocked. This
 * produces *advisory* notes only — "you don't have the Ritual Caster feat",
 * "this ritual is above your level" — surfaced as chips the user can ignore.
 * Pure over its inputs (the client resolves the has-X flags from granted
 * names / selected feats).
 */

export type RitualKind = 'Ritual' | 'Alchemical Formula' | 'Martial Practice';

export interface RitualLegalityInput {
  /** The ritual's level (null = unleveled). */
  ritualLevel: number | null;
  /** 'Ritual' (default) | 'Alchemical Formula' | 'Martial Practice'. */
  ritualType?: string;
  characterLevel: number;
  /** Ritual Caster feat OR a class feature that grants ritual casting (Wizard,
   *  Artificer, Bard…). */
  hasRitualCasting: boolean;
  /** Alchemist feat — lets you create alchemical items from formulas. */
  hasAlchemy?: boolean;
  /** Any Martial Practice access (Practiced Study feat, etc.). */
  hasMartialPractice?: boolean;
}

export interface RitualAdvisory {
  /** True when nothing is worth flagging (all advisories clear). */
  ok: boolean;
  notes: string[];
}

function normalizeKind(type: string | undefined): RitualKind {
  if (type === 'Alchemical Formula' || type === 'Martial Practice') return type;
  return 'Ritual';
}

export function checkRitualLegality(input: RitualLegalityInput): RitualAdvisory {
  const notes: string[] = [];
  const kind = normalizeKind(input.ritualType);

  if (kind === 'Ritual' && !input.hasRitualCasting) {
    notes.push('Needs the Ritual Caster feat (or a class feature that grants ritual casting).');
  } else if (kind === 'Alchemical Formula' && !input.hasAlchemy) {
    notes.push('Needs the Alchemist feat to create this formula.');
  } else if (kind === 'Martial Practice' && !input.hasMartialPractice) {
    notes.push('Needs access to Martial Practices (e.g. the Practiced Study feat).');
  }

  if (input.ritualLevel != null && input.ritualLevel > input.characterLevel) {
    notes.push(`Level ${input.ritualLevel} — above your current level (${input.characterLevel}).`);
  }

  return { ok: notes.length === 0, notes };
}
