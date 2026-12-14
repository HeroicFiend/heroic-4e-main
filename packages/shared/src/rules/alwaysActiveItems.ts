/**
 * 0.8.336 (the delve seat) / 0.8.341 (the builder's sheet): an item kind that is never equipped in a slot and is always
 * on while carried — boons (Divine, Legendary, Sorcerer-King's; DMG2 p.138), wondrous items, grandmaster training, the
 * Dark Sun psionic talents and alternative rewards — as against a carried spare weapon or armour, which contributes
 * nothing until it is equipped. One reading for the seat (proving/heroSetup) and the sheet (stores/builder-v3): until
 * 0.8.341 the builder skipped every unslotted row, so a boon's rules reached the delve and never the character sheet.
 */
export function isAlwaysActiveItemKind(magicItemType: string | null | undefined): boolean {
  const t = (magicItemType ?? '').trim().toLowerCase();
  if (!t) return false;
  return /\bboon\b/.test(t) || t === 'wondrous item' || t === 'grandmaster training' || t === 'psionic talent' || t === 'alternative reward';
}
