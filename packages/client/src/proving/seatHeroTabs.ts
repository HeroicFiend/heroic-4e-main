/**
 * 0.8.353 (V-CTABLE2 — V-TABLE-A's "the hero card's pick strip label for a creature shows its name, no portrait"): the
 * hero card's portrait and its "Your heroes" strip at a campaign table, for a seat that plays a creature (a monster ally
 * the DM handed to the player) as well as, or instead of, a hero.
 *
 *   portraitFor  a hero: its character's portrait; a creature (or a hero with none): its token's image; else null, and
 *                the card shows the initials placeholder (`initialsOf`).
 *   seatHeroTabs the strip's tabs (only when the seat plays more than one), each with that portrait or the initials.
 * Pure.
 */

export interface SeatHeroLike { id: string; name: string; kind?: string; characterId?: string | null }

export function initialsOf(name: string): string {
  const words = name.replace(/\(.*?\)/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[words.length - 1][0]).toUpperCase();
}

export function portraitFor(
  c: SeatHeroLike,
  characterPortrait: (charId: string) => string | null | undefined,
  tokenImage: (tokenId: string) => string | null | undefined,
): string | null {
  const own = c.characterId ? characterPortrait(c.characterId) : null;
  return own || tokenImage(c.id) || null;
}

export interface SeatHeroTab { id: string; name: string; active: boolean; isTurn: boolean; portraitUrl: string | null; initials: string; creature: boolean }

export function seatHeroTabs(
  heroes: readonly SeatHeroLike[], activeId: string | null, turnId: string | null,
  characterPortrait: (charId: string) => string | null | undefined,
  tokenImage: (tokenId: string) => string | null | undefined,
): SeatHeroTab[] {
  if (heroes.length <= 1) return [];
  return heroes.map(h => ({
    id: h.id, name: h.name, active: h.id === activeId, isTurn: turnId === h.id,
    portraitUrl: portraitFor(h, characterPortrait, tokenImage), initials: initialsOf(h.name), creature: h.kind !== 'pc',
  }));
}
