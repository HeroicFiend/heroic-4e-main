/**
 * useCombatAutomation — 4e combat mechanics automation.
 *
 * Provides: multi-target attack resolution (templates → auto-detect targets → roll all),
 * opportunity attack detection, flanking detection, and forced movement helpers.
 */

import { computed, type Ref } from 'vue';
import type { MapToken, CreatureSize } from '../engine/types.js';
import { chebyshevDistance, computeCloseBurst, computeCloseBlast, computeAreaBurst, type BlastDirection } from '../engine/templates/AreaTemplates.js';
import { CREATURE_SIZE_CELLS } from '../engine/types.js';
import { heightGap, tokenHeight } from '../utils/tokenHeight.js';
import { parseDiceExpression, type RollResult } from './useDice.js';
import { parseHitEffects, type ParsedHitEffect } from '@heroic4e/shared/rules/hitEffects.js';
import { missMeansHalfDamage } from '@heroic4e/shared/rules/targetLine.js';
import { conditionsGrantCA } from '../utils/encounterTracker.js';

// ── Types ───────────────────────────────────────────────────────

export interface TargetResult {
  tokenId: string;
  tokenName: string;
  attackRoll: RollResult;
  hit: boolean;
  damageRoll: RollResult | null;
  defense: string;
  defenseValue: number | null; // If we know the target's defense value
  /** Terrain penalty applied to THIS target's roll (cover/concealment),
   *  negative, with a display reason ("cover −2"). */
  situational?: { penalty: number; reason: string } | null;
  /** The damage this target actually takes: crits maximize the dice
   *  (4e RAW), "Miss: Half damage" powers deal half to misses. null when
   *  no damage applies (plain miss, or no damage expression). */
  applyDamage?: number | null;
  /** Display note for the overlay ("max", "half"). */
  damageNote?: string | null;
  /** Target was bloodied when the attack resolved (zones/auras phase 2)
   *  — the overlay shows it so bloodied-gated riders get remembered. */
  bloodied?: boolean;
  /** Post-roll rider damage labels for the dice card + log (Hunter's
   *  Quarry d6s, both-hit escalations) — the amounts are already folded
   *  into applyDamage (ENG-6). */
  riderNotes?: string[];
  /** Both-hit rider effects that land on THIS entry's token only —
   *  applied alongside res.effects at apply time. */
  bonusEffects?: ParsedHitEffect[];
}

export interface MultiTargetResult {
  powerName: string;
  attackBonus: number;
  defense: string;
  targets: TargetResult[];
  damageExpression: string | null;
  /** Riders parsed from the power's Hit text (conditions with durations,
   *  ongoing damage, forced movement) — the apply step writes them to
   *  HIT targets (table-complete GAP A). */
  effects: ParsedHitEffect[];
  /** Riders from the power's Effect line — those happen to EVERY target,
   *  hit or miss (4e: "Effect" is unconditional). */
  alwaysEffects: ParsedHitEffect[];
  /** "Miss: Half damage" — misses take half the shared damage roll
   *  (minions are exempt at apply time: they never take miss damage). */
  missHalf: boolean;
  /** Riders parsed from the Miss line itself ("Miss: The target is
   *  dazed (save ends)") — applied to MISSED targets only. */
  missEffects: ParsedHitEffect[];
}

export interface OpportunityAttackWarning {
  movingTokenId: string;
  threateningTokenId: string;
  threateningTokenName: string;
}

export interface FlankingPair {
  targetTokenId: string;
  flankerAId: string;
  flankerBId: string;
}

// ── Composable ──────────────────────────────────────────────────

export function useCombatAutomation(tokens: Ref<MapToken[]>) {

  // ── Template targeting ────────────────────────────────────

  /**
   * Find all enemy tokens within a set of cells (from a template).
   * @param cells Template cells
   * @param casterOwnerId The UID of whoever is casting (to distinguish allies from enemies)
   */
  function findTokensInCells(
    cells: Array<{ x: number; y: number }>,
    casterOwnerId: string,
  ): MapToken[] {
    const cellSet = new Set(cells.map(c => `${c.x},${c.y}`));
    return tokens.value.filter(t => {
      // Check all cells the token occupies (for large creatures)
      const sizeCells = CREATURE_SIZE_CELLS[t.size] ?? 1;
      for (let dx = 0; dx < sizeCells; dx++) {
        for (let dy = 0; dy < sizeCells; dy++) {
          if (cellSet.has(`${t.x + dx},${t.y + dy}`)) {
            return true;
          }
        }
      }
      return false;
    }).filter(t => t.ownerId !== casterOwnerId && !t.hidden); // Enemies only
  }

  /**
   * Compute template cells for a power and find targets.
   */
  function computeTemplateTargets(
    templateType: 'closeBurst' | 'closeBlast' | 'areaBurst',
    originX: number,
    originY: number,
    size: number,
    casterOwnerId: string,
    creatureSize?: number,
    blastDirection?: BlastDirection,
  ): { cells: Array<{ x: number; y: number }>; targets: MapToken[] } {
    let cells: Array<{ x: number; y: number }> = [];

    switch (templateType) {
      case 'closeBurst':
        cells = computeCloseBurst(originX, originY, size, creatureSize ?? 1, true);
        break;
      case 'closeBlast':
        cells = computeCloseBlast(originX, originY, blastDirection ?? 'N', size, creatureSize ?? 1);
        break;
      case 'areaBurst':
        cells = computeAreaBurst(originX, originY, size);
        break;
    }

    const targets = findTokensInCells(cells, casterOwnerId);
    return { cells, targets };
  }

  // ── Multi-target attack resolution ────────────────────────

  /**
   * Roll attack against multiple targets, auto-roll damage for hits.
   */
  function resolveMultiTargetAttack(
    powerName: string,
    attackBonus: number,
    defense: string,
    damageExpression: string | null,
    targets: MapToken[],
    /** Resolve a target's actual defense value (monster stat block / PC
     *  cachedStats). null = unknown → fall back to showing the roll with a
     *  conservative 15 threshold, exactly the old placeholder behavior. */
    getDefense?: (target: MapToken, defense: string) => number | null,
    /** Terrain-driven attack penalty vs this target (cover/concealment
     *  markers under its footprint). Applied to the roll comparison and
     *  surfaced on the overlay. */
    getSituational?: (target: MapToken) => { penalty: number; reason: string } | null,
    /** The power's Hit text — riders parse into result.effects. */
    hitText?: string | null,
    /** The power's Miss text — "Half damage" halves the roll for misses. */
    missText?: string | null,
    /** The power's Effect text — riders apply to every target, hit or miss. */
    effectText?: string | null,
    /** Multi-ATTACK powers ("two attacks" — Twin Strike): each entry is a
     *  separate attack, so each rolls its OWN damage (4e RAW). Default off:
     *  AoE keeps the one-shared-roll rule below. Without this, every entry
     *  shared one RollResult reference and the damage card could never show
     *  the combined per-swing total (pre-ship review, 2026-09-01). */
    perSwingDamage?: boolean,
  ): MultiTargetResult {
    const results: TargetResult[] = [];

    // 4e RAW: an area/close attack rolls attack per target, damage ONCE.
    const sharedDamage: RollResult | null = damageExpression
      ? parseDiceExpression(damageExpression) : null;
    if (sharedDamage) sharedDamage.label = `${powerName} damage`;
    // Crit = maximized dice: every die at its face plus the modifiers.
    const maxDamage = sharedDamage
      ? sharedDamage.groups.reduce((sum, g) => sum + g.dice.length * g.sides + g.modifier, 0)
      : null;
    const missHalf = missMeansHalfDamage(missText);

    for (const target of targets) {
      const attackRoll = parseDiceExpression(`1d20+${attackBonus}`);
      attackRoll.label = `${powerName} vs ${target.name}`;

      // Per-swing mode: fresh damage roll for THIS attack entry.
      let dmg = sharedDamage;
      let dmgMax = maxDamage;
      if (perSwingDamage && damageExpression && results.length > 0) {
        dmg = parseDiceExpression(damageExpression);
        dmg.label = `${powerName} damage`;
        dmgMax = dmg.groups.reduce((sum, g) => sum + g.dice.length * g.sides + g.modifier, 0);
      }

      const defenseValue = getDefense?.(target, defense) ?? null;
      const situational = getSituational?.(target) ?? null;
      const effectiveTotal = attackRoll.total + (situational?.penalty ?? 0);
      const hit = attackRoll.isFumble ? false
        : attackRoll.isCritical ? true
        : defenseValue != null ? effectiveTotal >= defenseValue
        : effectiveTotal >= 15; // unknown defense — conservative placeholder

      const crit = hit && attackRoll.isCritical;
      const applyDamage = dmg == null ? null
        : crit ? dmgMax
        : hit ? dmg.total
        : missHalf ? Math.floor(dmg.total / 2)
        : null;

      results.push({
        tokenId: target.id,
        tokenName: target.name,
        attackRoll,
        hit,
        damageRoll: hit ? dmg : null,
        defense,
        defenseValue,
        situational,
        applyDamage,
        damageNote: crit && dmgMax !== dmg?.total ? 'max'
          : !hit && applyDamage != null ? 'half' : null,
        bloodied: (target.maxHp ?? 0) > 0 && (target.currentHp ?? 0) > 0
          && (target.currentHp ?? 0) <= Math.floor((target.maxHp ?? 0) / 2),
      });
    }

    return {
      powerName,
      attackBonus,
      defense,
      targets: results,
      damageExpression,
      effects: parseHitEffects(hitText),
      alwaysEffects: parseHitEffects(effectText),
      missHalf,
      missEffects: parseHitEffects(missText),
    };
  }

  // ── Opportunity Attack Detection ──────────────────────────

  /** The board's two sides: the party (a character, a player-controlled token, a token marked an ally) and the rest. */
  const partySide = (t: MapToken): boolean => !!t.isPlayerControlled || !!t.characterId || t.alignment === 'ally' || t.alignment === 'controlled';
  function sameSide(a: MapToken, b: MapToken): boolean {
    return partySide(a) === partySide(b);
  }
  const NO_OA = new Set(['dazed', 'stunned', 'dominated', 'surprised', 'unconscious', 'helpless', 'petrified', 'dying', 'noOpportunityAttacks']);
  function cannotOpportunityAttack(t: MapToken): boolean {
    return (t.statusEffects ?? []).some(s => NO_OA.has(s as string))
      || (t.activeConditions ?? []).some(c => NO_OA.has(c.conditionId))
      || (t.heroState?.conditions ?? []).some(c => NO_OA.has(c));
  }

  /**
   * Check if moving a token from (fromX,fromY) to (toX,toY) triggers opportunity attacks.
   * An OA is triggered when a token leaves a square adjacent to an enemy (Chebyshev dist <= 1)
   * and the destination is not adjacent to that enemy (or any intermediate square passes through).
   *
   * Simplified: check if any enemy was adjacent at the start and is no longer adjacent at the end.
   */
  function detectOpportunityAttacks(
    movingToken: MapToken,
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
  ): OpportunityAttackWarning[] {
    const warnings: OpportunityAttackWarning[] = [];
    const movingSize = CREATURE_SIZE_CELLS[movingToken.size] ?? 1;

    for (const enemy of tokens.value) {
      // Skip allies, self, hidden, defeated
      if (enemy.id === movingToken.id) continue;
      // 0.8.354 (aYXnKVD8): sides are the board's (a character or a player-controlled token against the
      // rest), never the owner — two players' characters have different owners and are not each other's enemies (one
      // stepping away from the other was warned of an opportunity attack), and a table whose DM owns every token had
      // no enemies at all by that test.
      if (sameSide(enemy, movingToken)) continue;
      if (enemy.hidden) continue;
      if ((enemy.currentHp ?? 1) <= 0) continue;
      // A creature that cannot take the action makes no opportunity attack: dazed, stunned, dominated, surprised,
      // unconscious, helpless, petrified, dying (RC p.229–233) — or told so by a power (Phantasmal Assault).
      if (cannotOpportunityAttack(enemy)) continue;

      const enemySize = CREATURE_SIZE_CELLS[enemy.size] ?? 1;

      // Was adjacent at start?
      const wasAdjacent = isAdjacent(fromX, fromY, movingSize, enemy.x, enemy.y, enemySize,
        tokenHeight(movingToken), tokenHeight(enemy));
      // Is adjacent at end?
      const isAdjacentNow = isAdjacent(toX, toY, movingSize, enemy.x, enemy.y, enemySize,
        tokenHeight(movingToken), tokenHeight(enemy));

      if (wasAdjacent && !isAdjacentNow) {
        warnings.push({
          movingTokenId: movingToken.id,
          threateningTokenId: enemy.id,
          threateningTokenName: enemy.name,
        });
      }
    }

    return warnings;
  }

  // ── Flanking Detection ────────────────────────────────────

  /**
   * Find all enemies that are currently flanked by two allies.
   * 4e flanking: two allies on opposite sides of an enemy (grants combat advantage).
   */
  function detectFlanking(allyOwnerId: string): FlankingPair[] {
    const pairs: FlankingPair[] = [];
    // 0.8.366 (UGtxEUIl): a flanker must be able to attack (RC p.218) — `flankCapable`, as in the sweep below.
    const allies = tokens.value.filter(t => t.ownerId === allyOwnerId && flankCapable(t));
    const enemies = tokens.value.filter(t => t.ownerId !== allyOwnerId && !t.hidden && (t.currentHp ?? 1) > 0);

    for (const enemy of enemies) {
      const enemySize = CREATURE_SIZE_CELLS[enemy.size] ?? 1;
      const adjacentAllies = allies.filter(a =>
        isAdjacent(a.x, a.y, CREATURE_SIZE_CELLS[a.size] ?? 1, enemy.x, enemy.y, enemySize,
          tokenHeight(a), tokenHeight(enemy)),
      );

      // Check each pair of adjacent allies for flanking (opposite sides)
      for (let i = 0; i < adjacentAllies.length; i++) {
        for (let j = i + 1; j < adjacentAllies.length; j++) {
          if (areOnOppositeSides(adjacentAllies[i], adjacentAllies[j], enemy)) {
            pairs.push({
              targetTokenId: enemy.id,
              flankerAId: adjacentAllies[i].id,
              flankerBId: adjacentAllies[j].id,
            });
          }
        }
      }
    }

    return pairs;
  }

  /** Check if the current player is flanking a specific enemy. */
  function isFlankingTarget(targetTokenId: string, allyOwnerId: string): boolean {
    return detectFlanking(allyOwnerId).some(f => f.targetTokenId === targetTokenId);
  }

  /** Which side a token fights on for table-wide flanking. Alignment
   *  refines the isPlayerControlled default; neutral and dominated
   *  (controlled) tokens sit out — their flanking is the DM's call. */
  function sideOf(t: MapToken): 'pc' | 'enemy' | null {
    if (t.alignment === 'ally') return 'pc';
    if (t.alignment === 'enemy') return 'enemy';
    if (t.alignment === 'neutral' || t.alignment === 'controlled') return null;
    return t.isPlayerControlled ? 'pc' : 'enemy';
  }

  /** Table-wide flanking sweep (zones/auras phase 2): every token that is
   *  currently flanked by two opponents on opposite sides — powers the CA
   *  badges on the map. Advisory, like every combat automation here. */
  function detectFlankedTokenIds(): Set<string> {
    const alive = tokens.value.filter(t => (t.currentHp ?? 1) > 0 && !t.hidden);
    const flanked = new Set<string>();
    for (const target of alive) {
      const targetSide = sideOf(target);
      if (!targetSide) continue;
      const tSize = CREATURE_SIZE_CELLS[target.size] ?? 1;
      const opps = alive.filter(a => {
        if (a.id === target.id) return false;
        const s = sideOf(a);
        // 0.8.366 (UGtxEUIl — "reported as flanked … I suspect the dead baddies are counting"): only a creature
        // that can attack flanks (RC p.218) — not one at 0 hit points, unconscious, dying, dazed, stunned, dominated,
        // surprised, petrified, blinded or removed from play. The map's FLANKED chip came from this sweep, which checked
        // hit points alone; the attack roll's `flanksWithAlly` already asked the conditions.
        return s !== null && s !== targetSide && flankCapable(a)
          && isAdjacent(a.x, a.y, CREATURE_SIZE_CELLS[a.size] ?? 1, target.x, target.y, tSize,
            tokenHeight(a), tokenHeight(target));
      });
      outer:
      for (let i = 0; i < opps.length; i++) {
        for (let j = i + 1; j < opps.length; j++) {
          if (areOnOppositeSides(opps[i], opps[j], target)) {
            flanked.add(target.id);
            break outer;
          }
        }
      }
    }
    return flanked;
  }

  // ── Combat advantage, as the table can see it ─────────────

  /** Every condition id on a token, wherever the table keeps it (chips, timed conditions, a character's sheet). */
  function conditionIdsOf(t: MapToken): Set<string> {
    return new Set<string>([
      ...((t.statusEffects ?? []) as string[]),
      ...(t.activeConditions ?? []).map(c => c.conditionId),
      ...((t.heroState?.conditions ?? []) as string[]),
    ]);
  }
  /** RC p.218: a creature must be able to attack to flank — it cannot while dazed, dominated, stunned, surprised,
   *  unconscious (helpless, dying), petrified, nor an enemy it cannot see (blinded). */
  const NO_FLANK = new Set(['dazed', 'dominated', 'stunned', 'surprised', 'unconscious', 'helpless', 'dying', 'petrified', 'blinded', 'removedFromPlay']);
  const standing = (t: MapToken): boolean => (t.currentHp ?? 1) > 0 && !t.hidden;
  /** 0.8.366 (UGtxEUIl): can this token flank at all — standing, and nothing on it that keeps it from attacking. */
  function flankCapable(t: MapToken): boolean {
    return standing(t) && ![...conditionIdsOf(t)].some(c => NO_FLANK.has(c));
  }
  const footprintsTouch = (a: MapToken, b: MapToken): boolean =>
    isAdjacent(a.x, a.y, CREATURE_SIZE_CELLS[a.size] ?? 1, b.x, b.y, CREATURE_SIZE_CELLS[b.size] ?? 1, tokenHeight(a), tokenHeight(b));

  /**
   * Update 2 (W1-PENALTY): `flanker` flanks `target` with ANY creature of its own side — the board's sides, not the
   * tokens' owners. (`isFlankingTarget` pairs two tokens of one owner: two players' heroes on opposite sides of a
   * goblin were not a flank, and neither was a monster's flank on a hero for anything that asks from the hero's side.)
   */
  function flanksWithAlly(flanker: MapToken, target: MapToken): boolean {
    const side = sideOf(flanker);
    if (!side || sideOf(target) === side || sideOf(target) === null) return false;
    if (!flankCapable(flanker) || !standing(target) || !footprintsTouch(flanker, target)) return false;
    return tokens.value.some(p => p.id !== flanker.id && p.id !== target.id && sideOf(p) === side && flankCapable(p)
      && footprintsTouch(p, target) && areOnOppositeSides(flanker, p, target));
  }

  /**
   * Update 2 (W1-PENALTY): does `subject` have combat advantage against `target`, as far as the table can see? The
   * reason, or null. A condition on the target that grants it (the tracker's own table: dazed, blinded, restrained,
   * stunned…; prone only to a melee attacker — `melee`, or when unsaid, a subject standing next to it), or a flank
   * with an ally. What the table cannot see (a hidden attacker, a power's own grant) is the CA switch's to say.
   */
  function combatAdvantageAgainst(subject: MapToken, target: MapToken, opts: { melee?: boolean } = {}): string | null {
    return conditionAdvantage(subject, target, opts) ?? (flanksWithAlly(subject, target) ? `${subject.name} flanks ${target.name}` : null);
  }
  /** The condition half of it alone: what on `target` grants combat advantage to `subject`'s attack ("dazed"), or null. */
  function conditionAdvantage(subject: MapToken, target: MapToken, opts: { melee?: boolean } = {}): string | null {
    const ca = conditionsGrantCA(conditionIdsOf(target));
    if (ca.grants === 'all') return `${target.name} is ${wordFor(ca.why[0])}`;
    if (ca.grants === 'melee' && (opts.melee ?? footprintsTouch(subject, target))) return `${target.name} is ${wordFor(ca.why[0])}`;
    return null;
  }
  const wordFor = (conditionId: string): string => (conditionId === 'grantingAdvantage' ? 'granting combat advantage'
    : conditionId.replace(/([A-Z])/g, ' $1').toLowerCase());

  // ── Helpers ───────────────────────────────────────────────

  /** Check if two token footprints are adjacent (Chebyshev distance 1
   *  between any occupied cells). Elevation counts as a third axis with
   *  the same diagonal-free rule (4e: one square up is still adjacent) —
   *  a creature flying 2+ squares overhead is OUT of melee reach, so it
   *  neither threatens OAs nor flanks (elevation arc). */
  function isAdjacent(
    ax: number, ay: number, aSize: number,
    bx: number, by: number, bSize: number,
    aElev = 0, bElev = 0,
  ): boolean {
    // 0.8.367 (lane C): the heights are the tokens' (ground + altitude, utils/tokenHeight) and the gap is the engine's
    // (shared geometry `verticalGap`: a Large creature's head counts) — a flier 2 or more squares above is out of reach.
    if (heightGap(aElev, aSize, bElev, bSize) > 1) return false;
    for (let adx = 0; adx < aSize; adx++) {
      for (let ady = 0; ady < aSize; ady++) {
        for (let bdx = 0; bdx < bSize; bdx++) {
          for (let bdy = 0; bdy < bSize; bdy++) {
            if (chebyshevDistance(ax + adx, ay + ady, bx + bdx, by + bdy) <= 1) {
              return true;
            }
          }
        }
      }
    }
    return false;
  }

  /**
   * Check if two allies are on roughly opposite sides of an enemy.
   * Uses center-to-center angle: if the angle between the two allies relative
   * to the enemy center is >= 150 degrees, they are considered flanking.
   */
  function areOnOppositeSides(a: MapToken, b: MapToken, enemy: MapToken): boolean {
    const eSize = CREATURE_SIZE_CELLS[enemy.size] ?? 1;
    const eCx = enemy.x + eSize / 2;
    const eCy = enemy.y + eSize / 2;

    const aSize = CREATURE_SIZE_CELLS[a.size] ?? 1;
    const aCx = a.x + aSize / 2;
    const aCy = a.y + aSize / 2;

    const bSize = CREATURE_SIZE_CELLS[b.size] ?? 1;
    const bCx = b.x + bSize / 2;
    const bCy = b.y + bSize / 2;

    const angleA = Math.atan2(aCy - eCy, aCx - eCx);
    const angleB = Math.atan2(bCy - eCy, bCx - eCx);

    let diff = Math.abs(angleA - angleB);
    if (diff > Math.PI) diff = 2 * Math.PI - diff;

    return diff >= (150 * Math.PI / 180); // ~150 degrees
  }

  // ── Forced movement helpers ───────────────────────────────

  /**
   * Compute the destination cell for a push/pull/slide.
   * Push: away from origin, Pull: toward origin, Slide: any direction (DM chooses).
   */
  function computeForcedMovement(
    targetX: number,
    targetY: number,
    originX: number,
    originY: number,
    distance: number,
    type: 'push' | 'pull' | 'slide',
    slideDirection?: { dx: number; dy: number },
  ): { x: number; y: number } {
    if (type === 'slide' && slideDirection) {
      return {
        x: targetX + slideDirection.dx * distance,
        y: targetY + slideDirection.dy * distance,
      };
    }

    // Push/pull: compute direction from origin to target
    const dx = targetX - originX;
    const dy = targetY - originY;
    const len = Math.max(Math.abs(dx), Math.abs(dy)) || 1;
    const ndx = Math.round(dx / len);
    const ndy = Math.round(dy / len);

    if (type === 'push') {
      return { x: targetX + ndx * distance, y: targetY + ndy * distance };
    } else {
      // Pull: toward origin
      return { x: targetX - ndx * distance, y: targetY - ndy * distance };
    }
  }

  /**
   * Generate the cells along a forced movement path (for visualization).
   */
  function computeForcedMovementPath(
    fromX: number, fromY: number,
    toX: number, toY: number,
  ): Array<{ x: number; y: number }> {
    const path: Array<{ x: number; y: number }> = [];
    const dx = Math.sign(toX - fromX);
    const dy = Math.sign(toY - fromY);
    let cx = fromX;
    let cy = fromY;

    while (cx !== toX || cy !== toY) {
      if (cx !== toX) cx += dx;
      if (cy !== toY) cy += dy;
      path.push({ x: cx, y: cy });
    }

    return path;
  }

  return {
    findTokensInCells,
    computeTemplateTargets,
    resolveMultiTargetAttack,
    detectOpportunityAttacks,
    detectFlanking,
    isFlankingTarget,
    flanksWithAlly,
    conditionAdvantage,
    combatAdvantageAgainst,
    detectFlankedTokenIds,
    computeForcedMovement,
    computeForcedMovementPath,
  };
}
