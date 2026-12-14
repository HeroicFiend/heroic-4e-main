/**
 * useAuras — Token aura system for 4e VTT.
 *
 * Auras are translucent overlays centered on tokens that move with them.
 * Common in 4e: "Aura 2 — Enemies take -2 to attack rolls."
 * Multiple auras can stack on the same token.
 */

import { ref, computed, type Ref } from 'vue';
import type { MapToken } from '../engine/types.js';

export interface TokenAura {
  id: string;
  tokenId: string;
  /** Range in squares from the token's edge. */
  range: number;
  /** Display label: "Enemies -2 attack" */
  label: string;
  /** Color as hex int (e.g., 0xff4444). */
  color: number;
  /** Opacity 0-1. */
  opacity: number;
  /** Whether this aura affects enemies, allies, or all. */
  affects: 'enemies' | 'allies' | 'all';
}

export function useAuras(tokens: Ref<MapToken[]>) {
  const auras = ref<TokenAura[]>([]);

  function addAura(aura: Omit<TokenAura, 'id'>): string {
    const id = crypto.randomUUID();
    auras.value.push({ ...aura, id });
    return id;
  }

  function removeAura(auraId: string): void {
    auras.value = auras.value.filter(a => a.id !== auraId);
  }

  function removeAllAurasForToken(tokenId: string): void {
    auras.value = auras.value.filter(a => a.tokenId !== tokenId);
  }

  function getAurasForToken(tokenId: string): TokenAura[] {
    return auras.value.filter(a => a.tokenId === tokenId);
  }

  /**
   * Get aura render data: token center + range in pixels.
   * Used by the engine to draw aura overlays.
   */
  function getAuraRenderData(cellSize: number): Array<{
    aura: TokenAura;
    centerX: number; // world pixels
    centerY: number;
    radiusPx: number;
  }> {
    return auras.value.map(a => {
      const token = tokens.value.find(t => t.id === a.tokenId);
      if (!token) return null;
      const sizeCells = token.size === 'large' ? 2 : token.size === 'huge' ? 3 : token.size === 'gargantuan' ? 4 : 1;
      const centerX = (token.x + sizeCells / 2) * cellSize;
      const centerY = (token.y + sizeCells / 2) * cellSize;
      const radiusPx = (a.range + sizeCells / 2) * cellSize;
      return { aura: a, centerX, centerY, radiusPx };
    }).filter(Boolean) as Array<{ aura: TokenAura; centerX: number; centerY: number; radiusPx: number }>;
  }

  return {
    auras,
    addAura,
    removeAura,
    removeAllAurasForToken,
    getAurasForToken,
    getAuraRenderData,
  };
}
