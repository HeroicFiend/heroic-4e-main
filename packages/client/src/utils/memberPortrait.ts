/**
 * (98srOdwm): the campaign summary drew every member as a coloured circle with their initials. A player
 * whose character in this campaign has a portrait is now drawn with that portrait — a quick look tells the DM who has
 * not put a picture up yet.
 *
 * Which character: the member's own characters in the party (a benched one — retired, left in town — does not count).
 * Exactly one, with a portrait → its portrait. None, several (the DM's NPCs, a player with a spare) or one without a
 * portrait → the initials, as before: with several there is no one face that stands for the player.
 */
export interface PortraitCandidate {
  charId: string;
  name: string;
  benched?: boolean;
  portraitUrl?: string | null;
}

export function memberPortrait(
  characterIds: ReadonlyArray<string>,
  roster: ReadonlyArray<PortraitCandidate>,
): { url: string; name: string } | null {
  const mine = characterIds
    .map(id => roster.find(c => c.charId === id))
    .filter((c): c is PortraitCandidate => !!c && !c.benched);
  if (mine.length !== 1) return null;
  const only = mine[0];
  return only.portraitUrl ? { url: only.portraitUrl, name: only.name } : null;
}
