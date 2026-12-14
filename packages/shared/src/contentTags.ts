/**
 * Suggested content tags for community discoverability.
 *
 * Tags are free-text (users can type anything), but these suggestions
 * provide autocomplete options and encourage consistency.
 * Tags are case-insensitive and stored lowercase.
 */

export interface TagCategory {
  label: string;
  tags: string[];
}

/** Suggested tags for characters. */
export const CHARACTER_TAG_SUGGESTIONS: TagCategory[] = [
  {
    label: 'Setting',
    tags: [
      'forgotten realms', 'eberron', 'dark sun', 'greyhawk', 'ravenloft',
      'planescape', 'homebrew setting', 'points of light',
    ],
  },
  {
    label: 'Role',
    tags: ['striker', 'defender', 'leader', 'controller'],
  },
  {
    label: 'Power Source',
    tags: ['martial', 'arcane', 'divine', 'primal', 'psionic', 'shadow'],
  },
  {
    label: 'Tier',
    tags: ['heroic', 'paragon', 'epic', 'level 1', 'level 30'],
  },
  {
    label: 'Theme',
    tags: [
      'optimized', 'roleplay focused', 'beginner friendly',
      'multiclass', 'hybrid', 'solo viable', 'tank', 'healer', 'dps',
      'nova build', 'summoner', 'minion master',
    ],
  },
];

/** Suggested tags for maps. */
export const MAP_TAG_SUGGESTIONS: TagCategory[] = [
  {
    label: 'Environment',
    tags: [
      'dungeon', 'cave', 'forest', 'mountain', 'desert', 'swamp',
      'underwater', 'urban', 'tavern', 'castle', 'temple', 'ruins',
      'graveyard', 'ship', 'planar', 'feywild', 'shadowfell', 'astral',
    ],
  },
  {
    label: 'Setting',
    tags: [
      'forgotten realms', 'eberron', 'dark sun', 'greyhawk', 'ravenloft',
      'homebrew setting',
    ],
  },
  {
    label: 'Use Case',
    tags: [
      'battle map', 'encounter', 'exploration', 'social',
      'boss fight', 'ambush', 'chase', 'puzzle', 'trap heavy',
    ],
  },
  {
    label: 'Size',
    tags: ['small (under 20x20)', 'medium (20x30)', 'large (30x40+)', 'multi-room'],
  },
  {
    label: 'Features',
    tags: [
      'dynamic lighting', 'multiple floors', 'difficult terrain',
      'water', 'lava', 'bridges', 'elevation', 'fog of war ready',
    ],
  },
];

/** Suggested tags for homebrew packs. */
export const HOMEBREW_TAG_SUGGESTIONS: TagCategory[] = [
  {
    label: 'Content Type',
    tags: [
      'powers', 'feats', 'items', 'monsters', 'races', 'classes',
      'paragon paths', 'epic destinies', 'rituals',
    ],
  },
  {
    label: 'Setting',
    tags: [
      'forgotten realms', 'eberron', 'dark sun', 'greyhawk',
      'homebrew setting', 'setting agnostic',
    ],
  },
  {
    label: 'Tier',
    tags: ['heroic', 'paragon', 'epic', 'all tiers'],
  },
  {
    label: 'Theme',
    tags: [
      'horror', 'comedy', 'high fantasy', 'low fantasy',
      'undead', 'elemental', 'fey', 'aberrant', 'dragon',
      'martial', 'arcane', 'divine', 'primal', 'psionic',
      'balanced', 'experimental', 'official errata',
    ],
  },
];

/** Flatten all suggestions into a single searchable list. */
export function getAllSuggestedTags(categories: TagCategory[]): string[] {
  const all = new Set<string>();
  for (const cat of categories) {
    for (const tag of cat.tags) all.add(tag);
  }
  return [...all].sort();
}
