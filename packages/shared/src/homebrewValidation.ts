/**
 * Homebrew Entry Validation
 *
 * Defines required and optional fields per homebrew category.
 * These schemas ensure homebrew entries have the data needed
 * for the character builder, compendium display, and VTT integration.
 *
 * When the server-side bridge is built to merge Firestore homebrew
 * into builder API results, entries matching these schemas will
 * work seamlessly alongside official compendium entries.
 */

import type { HomebrewCategory } from './types.js';

export interface FieldSpec {
  key: string;
  label: string;
  /** Where the field is stored: 'top' = top-level property, 'field' = inside fields Record */
  location: 'top' | 'field';
  required: boolean;
  type: 'text' | 'textarea' | 'number' | 'select';
  placeholder?: string;
  options?: string[];  // For select type
}

export interface CategorySchema {
  category: HomebrewCategory;
  label: string;
  description: string;
  /** Fields required/available for this category */
  fields: FieldSpec[];
}

// ── Per-Category Schemas ────────────────────────────────────────────────────

export const HOMEBREW_SCHEMAS: Record<HomebrewCategory, CategorySchema> = {
  power: {
    category: 'power',
    label: 'Power',
    description: 'An attack, utility, or feature power usable by a character class.',
    fields: [
      { key: 'name', label: 'Power Name', location: 'top', required: true, type: 'text', placeholder: 'e.g. Sure Strike' },
      { key: 'level', label: 'Level', location: 'top', required: true, type: 'number' },
      { key: 'className', label: 'Class', location: 'top', required: true, type: 'text', placeholder: 'e.g. Fighter, Wizard' },
      { key: 'powerUsage', label: 'Usage', location: 'top', required: true, type: 'select', options: ['At-Will', 'Encounter', 'Daily'] },
      { key: 'powerType', label: 'Power Type', location: 'top', required: true, type: 'select', options: ['Attack', 'Utility', 'Feature'] },
      { key: 'actionType', label: 'Action Type', location: 'top', required: true, type: 'select', options: ['Standard', 'Minor', 'Free', 'Move', 'Immediate Interrupt', 'Immediate Reaction', 'No Action'] },
      { key: 'attackType', label: 'Attack Delivery', location: 'top', required: false, type: 'select', options: ['Melee', 'Ranged', 'Close', 'Area', 'Personal', 'Special'] },
      { key: 'keywords', label: 'Keywords', location: 'top', required: false, type: 'text', placeholder: 'Weapon, Fire, Arcane...' },
      { key: 'flavor', label: 'Flavor Text', location: 'top', required: false, type: 'textarea' },
      { key: 'Target', label: 'Target', location: 'field', required: false, type: 'text', placeholder: 'One creature' },
      { key: 'Attack', label: 'Attack Line', location: 'field', required: false, type: 'text', placeholder: 'Strength vs. AC' },
      { key: 'Hit', label: 'Hit', location: 'field', required: false, type: 'textarea', placeholder: '1[W] + Strength modifier damage' },
      { key: 'Miss', label: 'Miss', location: 'field', required: false, type: 'textarea' },
      { key: 'Effect', label: 'Effect', location: 'field', required: false, type: 'textarea' },
      { key: 'Trigger', label: 'Trigger', location: 'field', required: false, type: 'text' },
      { key: 'Requirement', label: 'Requirement', location: 'field', required: false, type: 'text' },
      { key: 'Sustain Minor', label: 'Sustain Minor', location: 'field', required: false, type: 'textarea' },
      { key: 'Special', label: 'Special', location: 'field', required: false, type: 'textarea' },
    ],
  },

  feat: {
    category: 'feat',
    label: 'Feat',
    description: 'A heroic, paragon, or epic tier feat.',
    fields: [
      { key: 'name', label: 'Feat Name', location: 'top', required: true, type: 'text' },
      { key: 'tier', label: 'Tier', location: 'top', required: true, type: 'select', options: ['heroic', 'paragon', 'epic'] },
      { key: 'printPrereqs', label: 'Prerequisites', location: 'top', required: false, type: 'text', placeholder: 'Str 13, Fighter class' },
      { key: 'keywords', label: 'Keywords', location: 'top', required: false, type: 'text' },
      { key: 'flavor', label: 'Flavor Text', location: 'top', required: false, type: 'textarea' },
      { key: 'Benefit', label: 'Benefit', location: 'field', required: true, type: 'textarea', placeholder: 'Describe what the feat grants' },
      { key: 'Bonuses', label: 'Automatic Bonuses', location: 'field', required: false, type: 'text', placeholder: '+2 Fortitude, +1 Athletics, +1 initiative — applied to the character math automatically' },
    ],
  },

  item: {
    category: 'item',
    label: 'Item / Equipment',
    description: 'A magic item, mundane equipment, armor, or weapon.',
    fields: [
      { key: 'name', label: 'Item Name', location: 'top', required: true, type: 'text' },
      { key: 'level', label: 'Level', location: 'top', required: true, type: 'number' },
      { key: 'magicItemType', label: 'Item Type', location: 'top', required: true, type: 'select', options: ['Armor', 'Weapon', 'Implement', 'Wondrous Item', 'Ring', 'Neck Slot', 'Head Slot', 'Waist Slot', 'Hands Slot', 'Feet Slot', 'Arms Slot'] },
      { key: 'rarity', label: 'Rarity', location: 'top', required: true, type: 'select', options: ['Common', 'Uncommon', 'Rare'] },
      { key: 'itemSlot', label: 'Slot', location: 'top', required: false, type: 'select', options: ['Head', 'Neck', 'Arms', 'Hands', 'Feet', 'Waist', 'Ring', 'Body', 'Back', 'Weapon', 'Off-hand'] },
      { key: 'goldCost', label: 'Gold Cost', location: 'top', required: false, type: 'number' },
      { key: 'keywords', label: 'Keywords', location: 'top', required: false, type: 'text' },
      { key: 'flavor', label: 'Flavor Text', location: 'top', required: false, type: 'textarea' },
      { key: 'Property', label: 'Property', location: 'field', required: false, type: 'textarea', placeholder: 'Enhancement bonus to attack and damage' },
      { key: 'Power', label: 'Power', location: 'field', required: false, type: 'textarea', placeholder: 'Daily: Free action...' },
      { key: 'Critical', label: 'Critical', location: 'field', required: false, type: 'textarea' },
      { key: 'Enhancement Bonus', label: 'Enhancement Bonus', location: 'field', required: false, type: 'number', placeholder: '1 — applies to AC (armor), defenses (neck), or attack (weapon) when equipped' },
      { key: 'Armor Bonus', label: 'Armor Bonus (armor only)', location: 'field', required: false, type: 'number', placeholder: '6' },
    ],
  },

  race: {
    category: 'race',
    label: 'Race',
    description: 'A playable race with ability bonuses, speed, and racial traits.',
    fields: [
      { key: 'name', label: 'Race Name', location: 'top', required: true, type: 'text' },
      { key: 'flavor', label: 'Flavor Text', location: 'top', required: false, type: 'textarea' },
      { key: 'description', label: 'Description', location: 'top', required: false, type: 'textarea' },
      { key: 'Size', label: 'Size', location: 'field', required: true, type: 'select', options: ['Small', 'Medium'] },
      { key: 'Speed', label: 'Speed', location: 'field', required: true, type: 'text', placeholder: '6' },
      { key: 'Languages', label: 'Languages', location: 'field', required: true, type: 'text', placeholder: 'Common, Elven' },
      { key: 'Ability Bonuses', label: 'Ability Bonuses', location: 'field', required: true, type: 'text', placeholder: '+2 Dexterity, +2 Intelligence' },
      { key: 'Racial Traits', label: 'Racial Traits', location: 'field', required: true, type: 'textarea', placeholder: 'Describe each racial trait...' },
      { key: 'Vision', label: 'Vision', location: 'field', required: false, type: 'select', options: ['Normal', 'Low-light vision', 'Darkvision'] },
      { key: 'Skill Bonuses', label: 'Skill Bonuses', location: 'field', required: false, type: 'text', placeholder: '+2 Acrobatics, +2 Stealth' },
      // 0.8.347: the official races this one also counts as — feats and paths that require one of them open up.
      { key: 'Counts As', label: 'Counts As', location: 'field', required: false, type: 'text', placeholder: 'Dragonborn' },
    ],
  },

  class: {
    category: 'class',
    label: 'Class',
    description: 'A character class with role, power source, and class features.',
    fields: [
      { key: 'name', label: 'Class Name', location: 'top', required: true, type: 'text' },
      { key: 'flavor', label: 'Flavor Text', location: 'top', required: false, type: 'textarea' },
      { key: 'description', label: 'Description', location: 'top', required: false, type: 'textarea' },
      { key: 'Role', label: 'Role', location: 'field', required: true, type: 'select', options: ['Striker', 'Defender', 'Leader', 'Controller'] },
      { key: 'Power Source', label: 'Power Source', location: 'field', required: true, type: 'select', options: ['Martial', 'Arcane', 'Divine', 'Primal', 'Psionic', 'Shadow'] },
      { key: 'Key Abilities', label: 'Key Abilities', location: 'field', required: true, type: 'text', placeholder: 'Strength, Constitution' },
      { key: 'HP at 1st Level', label: 'HP at 1st Level', location: 'field', required: true, type: 'text', placeholder: '15 + Constitution score' },
      { key: 'HP per Level', label: 'HP per Level', location: 'field', required: true, type: 'text', placeholder: '6' },
      { key: 'Healing Surges', label: 'Healing Surges', location: 'field', required: false, type: 'text', placeholder: '9 + Con modifier' },
      { key: 'Defense Bonuses', label: 'Defense Bonuses', location: 'field', required: false, type: 'text', placeholder: '+2 Fortitude — or e.g. +1 Reflex, +1 Will' },
      { key: 'Class Skills', label: 'Class Skills', location: 'field', required: false, type: 'text', placeholder: 'Athletics, Endurance, Heal, Intimidate, Streetwise' },
      { key: 'Skill Choices', label: 'Trained Skills (choose how many)', location: 'field', required: false, type: 'number', placeholder: '3' },
      { key: 'Proficiencies', label: 'Proficiencies', location: 'field', required: false, type: 'textarea', placeholder: 'Cloth, leather, hide; light shield; simple melee, military melee' },
      // 0.8.347: the official classes this one also counts as — their feats, paragon paths and epic destinies open up.
      { key: 'Counts As', label: 'Counts As', location: 'field', required: false, type: 'text', placeholder: 'Avenger, Assassin' },
      { key: 'Class Features', label: 'Class Features', location: 'field', required: true, type: 'textarea', placeholder: 'One feature per line, "Name: description". For a choice, separate options with | — e.g. "Fighting Style: Sword Talent: +1 to hit | Axe Talent: +1 damage"' },
    ],
  },

  paragonPath: {
    category: 'paragonPath',
    label: 'Paragon Path',
    description: 'A paragon path available at level 11+.',
    fields: [
      { key: 'name', label: 'Path Name', location: 'top', required: true, type: 'text' },
      { key: 'printPrereqs', label: 'Prerequisites', location: 'top', required: true, type: 'text', placeholder: 'e.g. Fighter class, 11th level' },
      { key: 'flavor', label: 'Flavor Text', location: 'top', required: false, type: 'textarea' },
      { key: 'Class Features', label: 'Path Features', location: 'field', required: true, type: 'textarea', placeholder: 'One per line, "Name (Level 11): description" — features gate on their level. Path powers: create Power entries in this pack with Class set to this path name; they attach automatically at their level.' },
    ],
  },

  epicDestiny: {
    category: 'epicDestiny',
    label: 'Epic Destiny',
    description: 'An epic destiny available at level 21+.',
    fields: [
      { key: 'name', label: 'Destiny Name', location: 'top', required: true, type: 'text' },
      { key: 'printPrereqs', label: 'Prerequisites', location: 'top', required: false, type: 'text', placeholder: '21st level' },
      { key: 'flavor', label: 'Flavor Text', location: 'top', required: false, type: 'textarea' },
      { key: 'Class Features', label: 'Destiny Features', location: 'field', required: true, type: 'textarea', placeholder: 'One per line, "Name (Level 24): description" — features gate on their level. Destiny powers: create Power entries in this pack with Class set to this destiny name; they attach automatically.' },
    ],
  },

  background: {
    category: 'background',
    label: 'Background',
    description: 'A character background granting skill bonuses or languages.',
    fields: [
      { key: 'name', label: 'Background Name', location: 'top', required: true, type: 'text' },
      { key: 'description', label: 'Description', location: 'top', required: true, type: 'textarea' },
      { key: 'Benefit', label: 'Benefit', location: 'field', required: true, type: 'textarea', placeholder: '+2 to Streetwise, or add Streetwise to your class skill list' },
    ],
  },

  theme: {
    category: 'theme',
    label: 'Theme',
    description: 'A character theme (Dark Sun style).',
    fields: [
      { key: 'name', label: 'Theme Name', location: 'top', required: true, type: 'text' },
      { key: 'description', label: 'Description', location: 'top', required: true, type: 'textarea' },
      { key: 'Class Features', label: 'Theme Features', location: 'field', required: true, type: 'textarea' },
    ],
  },

  monster: {
    category: 'monster',
    label: 'Monster',
    description: 'Use the Monster Builder for full monster creation with auto-calculated stats.',
    fields: [
      { key: 'name', label: 'Monster Name', location: 'top', required: true, type: 'text' },
    ],
  },

  trap: {
    category: 'trap',
    label: 'Trap',
    description: 'A mechanical or magical trap for encounters.',
    fields: [
      { key: 'name', label: 'Trap Name', location: 'top', required: true, type: 'text' },
      { key: 'level', label: 'Level', location: 'top', required: true, type: 'number' },
      { key: 'description', label: 'Description', location: 'top', required: true, type: 'textarea' },
      { key: 'Perception DC', label: 'Perception DC', location: 'field', required: true, type: 'text', placeholder: 'DC 20 to notice' },
      { key: 'Trigger', label: 'Trigger', location: 'field', required: true, type: 'text', placeholder: 'A creature enters the square' },
      { key: 'Attack', label: 'Attack', location: 'field', required: true, type: 'text', placeholder: '+8 vs Reflex' },
      { key: 'Hit', label: 'Hit', location: 'field', required: true, type: 'textarea', placeholder: '2d8 + 4 damage' },
      { key: 'Countermeasures', label: 'Countermeasures', location: 'field', required: false, type: 'textarea', placeholder: 'Thievery DC 22 to disable' },
    ],
  },

  hazard: {
    category: 'hazard',
    label: 'Hazard',
    description: 'An environmental hazard.',
    fields: [
      { key: 'name', label: 'Hazard Name', location: 'top', required: true, type: 'text' },
      { key: 'level', label: 'Level', location: 'top', required: true, type: 'number' },
      { key: 'description', label: 'Description', location: 'top', required: true, type: 'textarea' },
      { key: 'Effect', label: 'Effect', location: 'field', required: true, type: 'textarea' },
      { key: 'Countermeasures', label: 'Countermeasures', location: 'field', required: false, type: 'textarea' },
    ],
  },

  skillChallenge: {
    category: 'skillChallenge',
    label: 'Skill Challenge',
    description: 'A skill challenge framework.',
    fields: [
      { key: 'name', label: 'Challenge Name', location: 'top', required: true, type: 'text' },
      { key: 'level', label: 'Level', location: 'top', required: true, type: 'number' },
      { key: 'description', label: 'Setup / Description', location: 'top', required: true, type: 'textarea' },
      { key: 'Complexity', label: 'Complexity', location: 'field', required: true, type: 'select', options: ['1 (4 successes)', '2 (6 successes)', '3 (8 successes)', '4 (10 successes)', '5 (12 successes)'] },
      { key: 'Primary Skills', label: 'Primary Skills', location: 'field', required: true, type: 'textarea', placeholder: 'Diplomacy DC 15, Insight DC 20...' },
      { key: 'Secondary Skills', label: 'Secondary Skills', location: 'field', required: false, type: 'textarea' },
      { key: 'Success', label: 'Success', location: 'field', required: true, type: 'textarea' },
      { key: 'Failure', label: 'Failure', location: 'field', required: true, type: 'textarea' },
    ],
  },

  ritual: {
    category: 'ritual',
    label: 'Ritual',
    description: 'A ritual spell with casting time and component costs.',
    fields: [
      { key: 'name', label: 'Ritual Name', location: 'top', required: true, type: 'text' },
      { key: 'level', label: 'Level', location: 'top', required: true, type: 'number' },
      { key: 'keywords', label: 'Keywords', location: 'top', required: false, type: 'text' },
      { key: 'description', label: 'Effect Description', location: 'top', required: true, type: 'textarea' },
      { key: 'Time', label: 'Casting Time', location: 'field', required: true, type: 'text', placeholder: '10 minutes' },
      { key: 'Duration', label: 'Duration', location: 'field', required: false, type: 'text', placeholder: '8 hours' },
      { key: 'Component Cost', label: 'Component Cost', location: 'field', required: true, type: 'text', placeholder: '50 gp' },
      { key: 'Market Price', label: 'Market Price', location: 'field', required: false, type: 'text', placeholder: '150 gp' },
      { key: 'Key Skill', label: 'Key Skill', location: 'field', required: false, type: 'text', placeholder: 'Arcana (no check)' },
    ],
  },

  disease: {
    category: 'disease',
    label: 'Disease / Poison',
    description: 'A disease or poison with stages and saving throw DCs.',
    fields: [
      { key: 'name', label: 'Name', location: 'top', required: true, type: 'text' },
      { key: 'level', label: 'Level', location: 'top', required: true, type: 'number' },
      { key: 'description', label: 'Description', location: 'top', required: true, type: 'textarea' },
      { key: 'Attack', label: 'Attack / DC', location: 'field', required: true, type: 'text', placeholder: '+10 vs Fortitude' },
      { key: 'Stage 1', label: 'Stage 1 (Initial)', location: 'field', required: true, type: 'textarea' },
      { key: 'Stage 2', label: 'Stage 2 (Worsening)', location: 'field', required: false, type: 'textarea' },
      { key: 'Stage 3', label: 'Stage 3 (Final)', location: 'field', required: false, type: 'textarea' },
      { key: 'Cure', label: 'Cure', location: 'field', required: false, type: 'text', placeholder: 'Endurance DC 20 (improve), DC 15 (maintain)' },
    ],
  },

  companion: {
    category: 'companion',
    label: 'Companion / Familiar',
    description: 'A familiar, animal companion, or mount.',
    fields: [
      { key: 'name', label: 'Companion Name', location: 'top', required: true, type: 'text' },
      { key: 'description', label: 'Description', location: 'top', required: true, type: 'textarea' },
      { key: 'Speed', label: 'Speed', location: 'field', required: true, type: 'text' },
      { key: 'Defenses', label: 'Defense Bonuses', location: 'field', required: false, type: 'text', placeholder: '+2 to owner\'s Reflex' },
      { key: 'Senses', label: 'Senses', location: 'field', required: false, type: 'text', placeholder: 'Low-light vision' },
      { key: 'Special', label: 'Special Ability', location: 'field', required: false, type: 'textarea' },
    ],
  },
  // Imported .part plumbing (class features, builds, grants). Not offered in
  // the editor's category picker — these arrive only via part-file import and
  // resolve through grant chains from their parent element.
  component: {
    category: 'component',
    label: 'Component (internal)',
    description: 'An internal rules element imported from a .part file — granted by other elements rather than picked directly.',
    fields: [
      { key: 'name', label: 'Name', location: 'top', required: true, type: 'text' },
      { key: 'description', label: 'Description', location: 'top', required: false, type: 'textarea' },
    ],
  },
  // AppendNodes overlays arrive only via part-file import — like components,
  // they are not offered in the editor's category picker.
  overlay: {
    category: 'overlay',
    label: 'Overlay (modifies official)',
    description: 'An AppendNodes directive imported from a .part file — appends rules to an existing official element rather than defining a new one.',
    fields: [
      { key: 'name', label: 'Name', location: 'top', required: true, type: 'text' },
    ],
  },
};

// ── Validation ──────────────────────────────────────────────────────────────

export interface ValidationError {
  field: string;
  message: string;
}

/**
 * Validate a homebrew entry against its category schema.
 * Returns an array of validation errors (empty = valid).
 */
export function validateHomebrewEntry(
  category: HomebrewCategory,
  topFields: Record<string, unknown>,
  entryFields: Record<string, string>,
): ValidationError[] {
  const schema = HOMEBREW_SCHEMAS[category];
  if (!schema) return [{ field: 'category', message: `Unknown category: ${category}` }];

  const errors: ValidationError[] = [];

  for (const spec of schema.fields) {
    if (!spec.required) continue;
    // 0.8.347: a path or destiny started from an official one takes that one's features and powers by reference
    // (`_Template Source`) — the features box may stay empty.
    if (spec.key === 'Class Features' && (category === 'paragonPath' || category === 'epicDestiny')
      && (entryFields['_Template Source'] ?? '').trim()) continue;

    const value = spec.location === 'top'
      ? topFields[spec.key]
      : entryFields[spec.key];

    const isEmpty = value === undefined || value === null || value === '' ||
      (typeof value === 'string' && value.trim() === '');

    if (isEmpty) {
      errors.push({
        field: spec.key,
        message: `${spec.label} is required.`,
      });
    }
  }

  return errors;
}
