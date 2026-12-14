/**
 * 0.8.351 (V-CTABLE, after F-MISC — a user's "misc modifier … sometimes defenses … based on DM fiat"): the standing
 * misc defense at the BY-HAND campaign table (no engine). F-MISC gave the engine its `SetMiscDefense` and the sheet's
 * play state a "Misc (by hand)" line; the by-hand table read neither:
 *   - a token now carries its own standing numbers (`MapToken.miscDefense`, set from the token menu or the target card);
 *   - an attack against a character's token also reads that character's sheet misc defense (the live doc's
 *     `miscDefense`, which the sheet's play mode writes) — a monster's attack rolled by the DM compares against it.
 * Both add to the defense the hit comparison reads (getTokenDefense) and are named in the attack's situational line
 * ("misc AC +2"). Pure: no Vue, no Firestore.
 */
import { clampMisc, signedMisc } from '@heroic4e/shared/combat/miscModifiers.js';

export type MiscKey = 'ac' | 'fort' | 'ref' | 'will';
export type MiscValues = Partial<Record<MiscKey, number>>;

const FROM_TABLE_KEY: Record<string, MiscKey> = { ac: 'ac', fortitude: 'fort', fort: 'fort', reflex: 'ref', ref: 'ref', will: 'will' };
const WORD: Record<MiscKey, string> = { ac: 'AC', fort: 'Fortitude', ref: 'Reflex', will: 'Will' };

/** getTokenDefense's key ('ac' | 'fortitude' | 'reflex' | 'will') as the misc key; null for anything else. */
export function miscKeyOf(defenseKey: string): MiscKey | null {
  return FROM_TABLE_KEY[defenseKey.trim().toLowerCase()] ?? null;
}

export interface TableMiscDefense {
  /** What to add to the defense. */
  total: number;
  /** "misc AC +2", "misc AC +2 (sheet)" — empty when nothing applies. */
  note: string;
}

/** The token's own standing number plus its character's sheet number for one defense. */
export function tableMiscDefense(
  token: { miscDefense?: MiscValues | null },
  sheet: { miscDefense?: MiscValues | null } | null | undefined,
  defenseKey: string,
): TableMiscDefense {
  const k = miscKeyOf(defenseKey);
  if (!k) return { total: 0, note: '' };
  const own = clampMisc(token.miscDefense?.[k]);
  const fromSheet = clampMisc(sheet?.miscDefense?.[k]);
  const parts = [
    own ? `misc ${WORD[k]} ${signedMisc(own)}` : null,
    fromSheet ? `misc ${WORD[k]} ${signedMisc(fromSheet)} (sheet)` : null,
  ].filter((x): x is string => !!x);
  return { total: own + fromSheet, note: parts.join(', ').replace(/-(\d)/g, '−$1') };
}

/** The attack's situational entry with the target's misc defense named (the number itself is in the defense). */
export function withMiscDefenseNote(
  sit: { penalty: number; reason: string } | null | undefined,
  note: string,
): { penalty: number; reason: string } | null {
  if (!note) return sit ?? null;
  return { penalty: sit?.penalty ?? 0, reason: [sit?.reason, note].filter(Boolean).join(', ') };
}
