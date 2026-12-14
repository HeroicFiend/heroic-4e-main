/**
 * Data provenance ledger (roadmap D3) — the honest badge system.
 *
 * Entries listed here are served with data that DIFFERS from the raw
 * Character Builder export, and the badge says exactly why:
 *   'errata'     — we apply an official WotC errata/update the CB export
 *                  predates. The pre-errata text survives as a labeled
 *                  variant where it's famous (Pre-Errata Classics pack).
 *   'correction' — we fixed a defect in the export itself (missing or
 *                  garbled data); the value shown matches the book.
 *
 * CURATION RULE: an entry gets a badge ONLY when the change is
 * documented — a migration header, an errata capture, or a book check.
 * The community punishes one wrong badge harder than fifty missing
 * ones. Reminder-channel authoring (migrations 034-045) adds machine
 * rules without altering book text and is deliberately NOT badged.
 *
 * MAINTENANCE RULE: any future migration that changes book-visible
 * content MUST add its entries here in the same commit.
 */

export interface ProvenanceNote {
  kind: 'errata' | 'correction';
  note: string;
  source: string;
}

export const DATA_PROVENANCE: Record<string, ProvenanceNote> = {
  // ── Official errata applied ────────────────────────────────────────────
  ID_FMP_RACE_1: {
    kind: 'errata',
    note: 'Ability scores follow the update: +2 Strength, and +2 Charisma or +2 Dexterity. The original printing had fixed +2 Str/+2 Cha.',
    source: 'PHB errata, November 2009 (migration 012)',
  },
  ID_FMP_POWER_463: {
    kind: 'errata',
    note: 'Uses the revised Magic Missile: automatic force damage, usable as a ranged basic attack. The original attack-roll version is available as "Magic Missile (Pre-Errata)" in the Pre-Errata Classics pack.',
    source: 'PHB update, July 2010',
  },
  ID_FMP_CLASS_FEATURE_3874: {
    kind: 'errata',
    note: 'The level 10 feature grants +1 Will and increases the Arcana bonus to +4, per the published erratum — a duplicated import row and an over-corrected +2 Will were both fixed.',
    source: 'Dragon Magazine 399 erratum / Compiled Updates, cross-checked vs IWS (migration 017)',
  },

  // ── Corrections to the export itself ───────────────────────────────────
  ID_FMP_FEAT_1125: {
    kind: 'correction',
    note: 'The export omitted the thunder pairing, so Thundering Breath dragonborn silently lost this feat’s bonus. Coverage restored to match the printed feat.',
    source: 'Community CB fix, book check (migration 024)',
  },
};

export function provenanceFor(internalId: string | null | undefined): ProvenanceNote | null {
  if (!internalId) return null;
  return DATA_PROVENANCE[internalId] ?? null;
}
