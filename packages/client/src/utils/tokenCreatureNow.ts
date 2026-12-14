/**
 * 0.8.351 (V-CTABLE — OWED item 23, U-FLOW's gap): the one target card (CreatureNowCard) at a by-hand DM table. The
 * delve builds its `CreatureNow` from the engine's view (`creatureNowFromView`); a campaign table without the engine
 * has only the token, so this builds the same model from a token: hit points (a DM's table knows them), temporary hit
 * points, the mark, the conditions with their clocks and sources, and the standing misc defense (the token's own and
 * its character's sheet one). No engine import, no Vue.
 */
import { miscDefenseLine } from '@heroic4e/shared/combat/miscModifiers.js';
import type { CreatureNow, CreatureNowEffect } from '../components/proving/creatureNow.js';
import { DERIVED_STATES, durationWords, isCustomConditionId, tokenConditionEntries, type ConditionEntryLike } from './conditionTiming.js';
import { markPenaltyFor, type MarkConditionLike } from './markPenalty.js';

export interface TokenLike {
  id: string;
  name: string;
  currentHp?: number | null;
  maxHp?: number | null;
  tempHp?: number | null;
  characterId?: string | null;
  isPlayerControlled?: boolean;
  alignment?: string | null;
  markedBy?: string | null;
  activeConditions?: ConditionEntryLike[] | null;
  statusEffects?: readonly string[] | null;
  heroState?: { conditions?: readonly string[] | null; clocks?: Record<string, string> | null } | null;
  miscDefense?: Partial<Record<'ac' | 'fort' | 'ref' | 'will', number>> | null;
}

/** A condition's clock in the card's words — 0.8.363: the table's one wording (utils/conditionTiming), so the card, the
 *  token panel, the popup and the initiative list say "until the end of Wharton's next turn" alike. Null for no set end. */
export function tokenClockWord(
  d: ConditionEntryLike['duration'],
  ctx: { nameOf?: (tokenId: string) => string | null | undefined; afflictedId?: string | null; afflictedName?: string | null } = {},
): string | null {
  return durationWords(d ?? null, ctx) || null;
}

export function creatureNowFromToken(
  t: TokenLike,
  labelOf: (conditionId: string) => string,
  /** The character's sheet misc defense (live doc), when the token is a character's. */
  sheetMisc?: Partial<Record<'ac' | 'fort' | 'ref' | 'will', number>> | null,
  /** 0.8.363: a token's name by id, for "until the end of Wharton's next turn". */
  nameOf?: (tokenId: string) => string | null | undefined,
  /** 0.8.366 (Enr252Ol): a marker's mark penalty by name, when known (useMarkPenalties). */
  markPenaltyByMarker?: (markerName: string) => number | null | undefined,
): CreatureNow {
  const max = t.maxHp ?? 0;
  const hp = t.currentHp ?? null;
  const wound: CreatureNow['wound'] = max > 0 && hp != null
    ? (hp <= 0 ? 'down' : hp <= Math.floor(max / 2) ? 'bloodied' : 'healthy')
    : 'healthy';
  const party = !!(t.isPlayerControlled || t.characterId || t.alignment === 'ally');
  // 0.8.363: every condition on the token (a hero's from its public mirror too), the wound states left to the wound word.
  const ctx = { nameOf, afflictedId: t.id, afflictedName: t.name };
  const effects: CreatureNowEffect[] = tokenConditionEntries(t)
    .filter(c => c.conditionId !== 'marked' && !DERIVED_STATES.has(c.conditionId))
    .map(c => ({
      label: isCustomConditionId(c.conditionId) ? (c.label?.trim() || 'Custom effect') : labelOf(c.conditionId),
      clock: tokenClockWord(c.duration ?? null, ctx),
      source: c.source || null,
    }));
  const own = miscDefenseLine(t.miscDefense ?? null);
  const sheet = miscDefenseLine(sheetMisc ?? null);
  const misc = [own, sheet ? `${sheet} (sheet)` : ''].filter(Boolean).join('; ');
  return {
    id: t.id,
    name: t.name,
    side: party ? 'party' : t.alignment === 'neutral' ? 'neutral' : 'enemy',
    wound,
    ...(max > 0 && hp != null ? { hp, maxHp: max } : {}),
    ...((t.tempHp ?? 0) > 0 ? { tempHp: t.tempHp ?? 0 } : {}),
    ...(misc ? { miscDefense: misc } : {}),
    markedBy: t.markedBy ?? null,
    ...(() => {
      if (!t.markedBy) return {};
      const own = (t.activeConditions ?? []).find(c => c.conditionId === 'marked') as MarkConditionLike | undefined;
      const n = markPenaltyFor(own ?? { conditionId: 'marked', markerName: t.markedBy }, markPenaltyByMarker);
      return n !== 2 ? { markPenalty: n } : {};
    })(),
    designations: [],
    effects,
  };
}
