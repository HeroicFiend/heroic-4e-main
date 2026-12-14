/**
 * useTokenVisuals — Compute visual indicator state for tokens.
 *
 * Determines which visual overlays each token should show:
 * bloodied ring, dead overlay, condition ring segments, mark shield,
 * alignment border color, and movement trail.
 *
 * This composable provides the DATA for visuals; the actual rendering
 * is done by MapEditorEngine's token rendering pipeline.
 */

import { computed, type Ref } from 'vue';
import type { MapToken, TokenAlignment } from '../engine/types.js';
import { CONDITIONS_4E } from '../data/conditions4e.js';
import { badgeColor, conditionTitle, durationWords, tokenConditionEntries } from '../utils/conditionTiming.js';
import { markEffectWords, markPenaltyFor, markerNameOf, type MarkConditionLike } from '../utils/markPenalty.js';

// ── Visual state per token ──────────────────────────────────

export interface TokenVisualState {
  tokenId: string;
  isBloodied: boolean;
  isDead: boolean;
  isDefeated: boolean;
  /** 0-1 HP percentage for HP bar rendering. */
  hpPercent: number;
  /** Active condition ring segments with colors. */
  conditionRings: Array<{
    conditionId: string;
    color: string;
    /** 0.8.363: how long it lasts in words ("save ends", "until the end of Wharton's next turn"); '' for no set end
     *  or a derived state. It read "SE" on every condition before — Bloodied and a Curse too (9TNglUao). */
    label: string;
    icon: string;
    /** The condition's title ("Dazed", "Marked by Wharton", a custom effect's own name). */
    name: string;
    /** Its rules line, or a custom effect's note. */
    effect: string;
  }>;
  /** Mark indicator (null if not marked). */
  mark: {
    markerName: string;
    markerInitial: string;
    source: string;
    /** 0.8.366 (Enr252Ol): the penalty this mark gives (2, or the marker's Mark of Warding 3). */
    penalty: number;
  } | null;
  /** Border color based on alignment. */
  alignmentColor: number; // hex int
  /** Whether this token is the current turn in initiative. */
  isActiveTurn: boolean;
  /** Opacity multiplier (1 = full, 0.5 = dead/hidden). */
  opacity: number;
}

const ALIGNMENT_COLORS: Record<TokenAlignment, number> = {
  ally: 0x44aa44,       // Green
  enemy: 0xcc4444,      // Red
  neutral: 0xccaa44,    // Yellow
  controlled: 0x4488cc, // Blue (dominated)
};

export function useTokenVisuals(
  tokens: Ref<MapToken[]>,
  /** ID of the combatant whose turn it is (null if no active encounter). */
  activeTurnTokenId: Ref<string | null>,
  /** Whether the viewer is the DM (affects hidden token visibility). */
  isDm: Ref<boolean>,
  /** The signed-in viewer. A hidden token's OWN player still sees it —
   *  a DM hiding a player's PC means "the rest of the table doesn't see
   *  it", not "you lose your own piece" (0.8.315). */
  viewerUid?: Ref<string | null>,
  /** 0.8.363: a token's name by id, for the duration words. */
  nameOf?: (tokenId: string) => string | null | undefined,
  /** 0.8.366 (Enr252Ol): a marker's mark penalty by its name, when known (useMarkPenalties). */
  markPenaltyByMarker?: (markerName: string) => number | null | undefined,
) {
  /**
   * Compute visual state for all tokens.
   * Returns a Map keyed by token ID for O(1) lookup during rendering.
   */
  const visualStates = computed((): Map<string, TokenVisualState> => {
    const map = new Map<string, TokenVisualState>();

    for (const token of tokens.value) {
      const hp = token.currentHp ?? 0;
      const maxHp = token.maxHp ?? 1;
      const hpPercent = maxHp > 0 ? Math.max(0, Math.min(1, hp / maxHp)) : 1;
      const isBloodied = hp > 0 && hp <= maxHp / 2;
      const isDead = hp <= 0 && maxHp > 0;

      // Build condition ring data
      const conditionRings: TokenVisualState['conditionRings'] = [];
      // 0.8.363: every condition on the token, once (its own entries with their clocks, a hero's public mirror, the
      // flat legacy list), the mark laid through the mark fields left to the mark section.
      for (const c of tokenConditionEntries({ ...token, markedBy: null })) {
        const cond = CONDITIONS_4E[c.conditionId];
        conditionRings.push({
          conditionId: c.conditionId,
          color: badgeColor(c.conditionId),
          label: durationWords(c.duration ?? null, { nameOf, afflictedId: token.id, afflictedName: token.name }, c.conditionId),
          icon: cond?.icon ?? 'pencil',
          name: conditionTitle(c),
          effect: c.note || (c.conditionId === 'marked'
            ? markEffectWords(markPenaltyFor(c as MarkConditionLike, markPenaltyByMarker), markerNameOf(c as MarkConditionLike))
            : cond?.effect || ''),
        });
      }

      // Mark indicator
      let mark: TokenVisualState['mark'] = null;
      if (token.markedBy) {
        mark = {
          markerName: token.markedBy,
          markerInitial: token.markedBy.charAt(0).toUpperCase(),
          source: token.markSource ?? 'Mark',
          penalty: markPenaltyFor(
            (token.activeConditions ?? []).find(c => c.conditionId === 'marked') ?? { conditionId: 'marked', markerName: token.markedBy },
            markPenaltyByMarker),
        };
      }

      // Alignment border
      const alignment = token.alignment ?? (token.isPlayerControlled ? 'ally' : 'enemy');
      const alignmentColor = ALIGNMENT_COLORS[alignment];

      // Active turn
      const isActiveTurn = activeTurnTokenId.value === token.id;

      // Opacity
      const mine = !!viewerUid?.value && token.ownerId === viewerUid.value;
      let opacity = 1;
      if (isDead) opacity = 0.4;
      else if (token.hidden && (isDm.value || mine)) opacity = 0.5;
      else if (token.hidden) opacity = 0; // Shouldn't render at all

      map.set(token.id, {
        tokenId: token.id,
        isBloodied,
        isDead,
        isDefeated: isDead,
        hpPercent,
        conditionRings,
        mark,
        alignmentColor,
        isActiveTurn,
        opacity,
      });
    }

    return map;
  });

  /** Get visual state for a specific token. */
  function getVisuals(tokenId: string): TokenVisualState | null {
    return visualStates.value.get(tokenId) ?? null;
  }

  /** Get all tokens that are bloodied (for quick iteration). */
  const bloodiedTokenIds = computed(() =>
    [...visualStates.value.entries()]
      .filter(([, v]) => v.isBloodied)
      .map(([id]) => id),
  );

  /** Get all tokens that are dead/defeated. */
  const deadTokenIds = computed(() =>
    [...visualStates.value.entries()]
      .filter(([, v]) => v.isDead)
      .map(([id]) => id),
  );

  return {
    visualStates,
    getVisuals,
    bloodiedTokenIds,
    deadTokenIds,
  };
}

// ── Movement trail data ─────────────────────────────────────

export interface MovementTrail {
  tokenId: string;
  /** Cells visited during this drag/turn. */
  cells: Array<{ x: number; y: number }>;
  /** Total distance in squares. */
  distanceSquares: number;
}

/**
 * Compute movement distance (4e Chebyshev: diagonal = 1 square).
 */
export function computeMovementDistance(from: { x: number; y: number }, to: { x: number; y: number }): number {
  return Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));
}
