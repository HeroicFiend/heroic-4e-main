/**
 * The compendium's own name for a category, as the compendium page and the sidebar show it (they read the server's
 * /api/categories labels — server services/reference.ts categoryLabel; keep the two in step). 0.8.365: the wishlist and
 * pinboard drawers title-cased the slug instead, so an item group read "Item" where everything else says "Magic Items".
 */
const LABELS: Record<string, string> = {
  race: 'Races', background: 'Backgrounds', theme: 'Themes', class: 'Classes',
  'paragon-path': 'Paragon Paths', 'epic-destiny': 'Epic Destinies', feat: 'Feats', power: 'Powers',
  ritual: 'Rituals', item: 'Magic Items', gear: 'Gear', weapon: 'Weapons', armor: 'Armor',
  companion: 'Companions', familiar: 'Familiars', deity: 'Deities',
  monster: 'Monsters', 'monster-template': 'Monster Templates', 'monster-theme': 'Monster Themes',
  trap: 'Traps & Hazards', poison: 'Poisons', disease: 'Diseases', glossary: 'Glossary',
};

export function compendiumCategoryLabel(slug: string): string {
  return LABELS[slug] ?? slug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}
