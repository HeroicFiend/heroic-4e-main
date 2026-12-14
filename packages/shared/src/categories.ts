/**
 * Canonical category definitions for D&D 4e content.
 *
 * These map XML element types to our normalized category system.
 * The API and frontend will use these category slugs for routing,
 * filtering, and display.
 */

export const ELEMENT_TYPE_TO_CATEGORY: Record<string, string> = {
  // Primary content types (map to compendium categories)
  'Race': 'race',
  'Background': 'background',
  'Theme': 'theme',
  'Class': 'class',
  'Hybrid Class': 'class',
  'Paragon Path': 'paragon-path',
  'Epic Destiny': 'epic-destiny',
  'Feat': 'feat',
  'Power': 'power',
  'Ritual': 'ritual',
  'Deity': 'deity',
  'Magic Item': 'item',
  'Gear': 'gear',
  'Weapon': 'weapon',
  'Armor': 'armor',
  'Companion': 'companion',
  'Associate': 'companion',
  'Familiar': 'familiar',

  // Structural/rules types (not top-level but linkable/searchable content)
  'Class Feature': 'class-feature',
  'Racial Trait': 'racial-trait',
  'Proficiency': 'proficiency',
  'Ritual Scroll': 'ritual-scroll',
  'Item Set': 'item-set',
  'Item Set Benefit': 'item-set-benefit',
  'Superior Implement': 'superior-implement',
  'Weapon Property': 'weapon-property',
  'Weapon Group': 'weapon-group',
  'Domain': 'domain',
  'Skill': 'skill',
  'Language': 'language',
  'God Fragment': 'god-fragment',     // Divine alternative rewards (Dragon Magazine 382)
  'Skill Usage': 'skill-usage',       // How skills work (Balance, Climb, etc.) — reference content
  'Trait Package': 'trait-package',    // Essentials build choices: domains, pacts, virtues, bloodlines
  'Pseudo Class': 'pseudo-class',     // Spellscarred — functions like a multiclass-only class

  // System scaffolding (stored in raw_elements only, not promoted to entries)
  'source': 'source',
  'Category': 'meta-category',
  'Grants': 'grants',
  'Internal': 'internal',
  'Level': 'level-definition',
  'Build': 'build',
  'Build Suggestions': 'build-suggestions',
  'Background Choice': 'background-choice',
  'Background Association': 'background-association',
  'Skill Training': 'skill-training',
  'Information': 'information',

  // Counts-as / equivalency types (rules engine only)
  'CountsAsFeature': 'counts-as-feature',
  'CountsAsClass': 'counts-as-class',
  'CountsAsRace': 'counts-as-race',
  'CountsAsPact': 'counts-as-pact',
  'Multiclass': 'multiclass',

  // Enum/definition types (rules engine scaffolding)
  'Vision': 'vision',
  'Power Source': 'power-source',
  'Ability Score': 'ability-score',
  'Role': 'role',
  'Alignment': 'alignment',
  'Tier': 'tier-definition',
  'Size': 'size',
  'Gender': 'gender',
  'Money': 'money',
  'Race Ability Bonus': 'race-ability-bonus',
  'tag': 'tag',
  'Level1Rules': 'level1-rules',
  'Ability Increase (Level 4)': 'ability-increase',
  'Ability Increase (Level 8)': 'ability-increase',
  'Ability Increase (Level 14)': 'ability-increase',
  'Ability Increase (Level 18)': 'ability-increase',
  'Ability Increase (Level 24)': 'ability-increase',
  'Ability Increase (Level 28)': 'ability-increase',
  'Companion Ability Increase (Level 4)': 'companion-ability-increase',
  'Companion Ability Increase (Level 8)': 'companion-ability-increase',
  'Companion Ability Increase (Level 14)': 'companion-ability-increase',
  'Companion Ability Increase (Level 18)': 'companion-ability-increase',
  'Companion Ability Increase (Level 24)': 'companion-ability-increase',
  'Companion Ability Increase (Level 28)': 'companion-ability-increase',
};

/**
 * Categories that should appear in compendium browsing.
 * Order matters — this is the default display order.
 */
export const BROWSABLE_CATEGORIES = [
  // Player categories (populated from cb_xml)
  'race',
  'background',
  'theme',
  'class',
  'paragon-path',
  'epic-destiny',
  'feat',
  'power',
  'ritual',
  'item',
  'gear',
  'weapon',
  'armor',
  'companion',
  'familiar',
  'deity',
  // DM categories (populated from sheepy_export when available)
  'monster',
  'monster-template',
  'monster-theme',
  'trap',
  'poison',
  'disease',
  'glossary',
] as const;

/**
 * Categories that are structural but should be linkable/searchable
 * (e.g., a class feature page you can navigate to from a class page).
 */
export const LINKABLE_CATEGORIES = [
  'class-feature',
  'racial-trait',
  'item-set',
  'item-set-benefit',
  'domain',
  'skill',
  'skill-usage',
  'language',
  'proficiency',
  'ritual-scroll',
  'weapon-group',
  'weapon-property',
  'superior-implement',
  'god-fragment',
  'trait-package',
  'pseudo-class',
] as const;

export type BrowsableCategory = typeof BROWSABLE_CATEGORIES[number];
export type LinkableCategory = typeof LINKABLE_CATEGORIES[number];
