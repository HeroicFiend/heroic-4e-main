/**
 * Common Monster Trait Library
 *
 * Pre-built traits, auras, and abilities that can be one-click added to monsters.
 * Organized by category for easy browsing.
 */

import type { MonsterTrait, MonsterPower } from '@heroic4e/shared';

export interface TraitTemplate {
  name: string;
  description: string;
  category: 'defensive' | 'offensive' | 'movement' | 'solo' | 'leader' | 'special';
  keywords?: string[];
  /** If true, this is a "must have" for certain monster types */
  recommended?: {
    groupRoles?: string[];  // e.g., ['solo'] — recommended for solos
    roles?: string[];       // e.g., ['brute'] — recommended for brutes
  };
}

export interface PowerTemplate {
  name: string;
  category: 'basic-attack' | 'aura' | 'triggered' | 'bloodied' | 'utility';
  power: Omit<MonsterPower, 'id' | 'sortOrder'>;
}

// ── Trait Templates ─────────────────────────────────────────────────────────

export const TRAIT_TEMPLATES: TraitTemplate[] = [
  // Defensive
  {
    name: 'Regeneration',
    description: 'This creature regains {value} hit points at the start of its turn. If it takes {type} damage, its regeneration doesn\'t function on its next turn.',
    category: 'defensive',
    keywords: ['healing'],
  },
  {
    name: 'Insubstantial',
    description: 'This creature takes half damage from all attacks. (Minions: a missed attack never damages a minion.)',
    category: 'defensive',
  },
  // 0.8.340 (rIfnIlKMjK16hZ7r8Y0A): the fiends' staple, by tier.
  {
    name: 'Variable Resistance (heroic)',
    description: 'Encounter (Free Action). The creature gains resist 5 to acid, cold, fire, lightning, or thunder until the end of the encounter or until it uses variable resistance again.',
    category: 'defensive',
  },
  {
    name: 'Variable Resistance (paragon)',
    description: 'Encounter (Free Action). The creature gains resist 10 to acid, cold, fire, lightning, or thunder until the end of the encounter or until it uses variable resistance again. (2/Encounter at paragon tier.)',
    category: 'defensive',
  },
  {
    name: 'Variable Resistance (epic)',
    description: 'Encounter (Free Action). The creature gains resist 15 to acid, cold, fire, lightning, or thunder until the end of the encounter or until it uses variable resistance again. (3/Encounter at epic tier.)',
    category: 'defensive',
  },
  {
    name: 'Resist (Type)',
    description: 'This creature has resist {value} {type}.',
    category: 'defensive',
  },
  {
    name: 'Immune (Type)',
    description: 'This creature is immune to {type} damage.',
    category: 'defensive',
  },
  {
    name: 'Shield Block',
    description: 'While this creature is not bloodied, it gains a +2 bonus to AC.',
    category: 'defensive',
  },
  {
    name: 'Threatening Reach',
    description: 'This creature can make opportunity attacks against enemies within 2 squares of it.',
    category: 'defensive',
    recommended: { roles: ['soldier'] },
  },

  // Offensive
  {
    name: 'Combat Advantage Damage',
    description: 'This creature deals {value} extra damage against targets granting combat advantage to it.',
    category: 'offensive',
    recommended: { roles: ['lurker', 'skirmisher'] },
  },
  {
    name: 'Pack Attack',
    description: 'This creature deals {value} extra damage against enemies adjacent to two or more of this creature\'s allies.',
    category: 'offensive',
  },
  {
    name: 'Bloodied Fury',
    description: 'While bloodied, this creature gains a +2 bonus to attack rolls and deals {value} extra damage.',
    category: 'offensive',
    recommended: { groupRoles: ['solo', 'elite'] },
  },
  {
    name: 'Savage Demise',
    description: 'When this minion drops to 0 hit points, it can make a melee basic attack as a free action.',
    category: 'offensive',
  },
  {
    name: 'Dual Attack',
    description: 'This creature makes two basic attacks on its turn.',
    category: 'offensive',
    recommended: { groupRoles: ['elite'] },
  },

  // Movement
  {
    name: 'Shifting Strike',
    description: 'When this creature hits with a melee attack, it can shift 1 square.',
    category: 'movement',
    recommended: { roles: ['skirmisher'] },
  },
  {
    name: 'Shadow Walk',
    description: 'If this creature moves at least 3 squares from its starting position on its turn, it gains concealment until the end of its next turn.',
    category: 'movement',
    recommended: { roles: ['lurker'] },
  },
  {
    name: 'Phasing',
    description: 'This creature can move through solid objects but cannot end its turn inside one.',
    category: 'movement',
  },

  // Solo-specific
  {
    name: 'Action Recovery',
    description: 'Whenever this creature ends its turn, any dazing, stunning, or dominating effect on it ends.',
    category: 'solo',
    recommended: { groupRoles: ['solo'] },
  },
  {
    name: 'Instinctive Action',
    description: 'On an initiative of 10 + its initiative check, this creature can take a free action to use one at-will attack. If the creature is unable to take actions due to a condition, it can make a saving throw to end that condition as a free action.',
    category: 'solo',
    recommended: { groupRoles: ['solo'] },
  },
  {
    name: 'Double Actions',
    description: 'This creature takes two turns per round, on initiative and initiative – 10. It gets a standard action, move action, and minor action on each turn.',
    category: 'solo',
    recommended: { groupRoles: ['solo'] },
  },
  {
    name: 'Bloodied Recharge',
    description: 'When first bloodied, this creature recharges all of its encounter and recharge powers.',
    category: 'solo',
    recommended: { groupRoles: ['solo', 'elite'] },
  },
  {
    name: 'Saving Throw Bonus',
    description: 'This creature gains a +5 bonus to saving throws (+2 if elite).',
    category: 'solo',
    recommended: { groupRoles: ['solo', 'elite'] },
  },

  // Leader
  {
    name: 'Commanding Presence',
    description: 'Allies within 5 squares of this creature gain a +2 bonus to attack rolls.',
    category: 'leader',
  },
  {
    name: 'Healing Word (Leader)',
    description: 'Minor action; an ally within 5 squares regains {value} hit points.',
    category: 'leader',
  },
  {
    name: 'Rally Cry',
    description: 'When this creature bloodies an enemy, all allies within 5 squares gain {value} temporary hit points.',
    category: 'leader',
  },

  // Special
  {
    name: 'Swarm',
    description: 'The swarm can occupy the same space as another creature, and an enemy can enter its space. The swarm takes half damage from melee and ranged attacks, and ongoing 10 damage from close and area attacks.',
    category: 'special',
  },
  {
    name: 'Undead',
    description: 'This creature is immune to disease and poison. It doesn\'t need to breathe.',
    category: 'special',
    keywords: ['undead'],
  },
  {
    name: 'Construct',
    description: 'This creature is immune to disease, poison, and sleep effects. It doesn\'t need to eat, drink, breathe, or sleep.',
    category: 'special',
    keywords: ['construct'],
  },
];

export const TRAIT_CATEGORY_LABELS: Record<TraitTemplate['category'], string> = {
  defensive: 'Defensive',
  offensive: 'Offensive',
  movement: 'Movement',
  solo: 'Solo / Elite',
  leader: 'Leader',
  special: 'Special / Creature Type',
};

// ── Power Templates ─────────────────────────────────────────────────────────

export const POWER_TEMPLATES: PowerTemplate[] = [
  {
    name: 'Basic Melee Attack',
    category: 'basic-attack',
    power: {
      name: 'Melee Attack',
      actionType: 'standard',
      usage: 'at-will',
      keywords: ['weapon'],
      attackType: 'melee',
      range: 'Melee 1',
      targets: 'One creature',
      defense: 'AC',
      isBasicAttack: true,
    },
  },
  {
    name: 'Basic Ranged Attack',
    category: 'basic-attack',
    power: {
      name: 'Ranged Attack',
      actionType: 'standard',
      usage: 'at-will',
      keywords: ['weapon'],
      attackType: 'ranged',
      range: 'Ranged 10',
      targets: 'One creature',
      defense: 'AC',
      isBasicAttack: true,
    },
  },
  {
    name: 'Threatening Aura',
    category: 'aura',
    power: {
      name: 'Threatening Aura',
      actionType: 'aura',
      usage: 'at-will',
      keywords: [],
      auraRange: 2,
      auraEffect: 'Enemies in the aura take a -2 penalty to attack rolls.',
    },
  },
  {
    name: 'Bloodied Trigger Attack',
    category: 'bloodied',
    power: {
      name: 'Bloodied Fury',
      actionType: 'triggered',
      usage: 'encounter',
      keywords: [],
      triggerCondition: 'This creature is first bloodied',
      triggerResponse: 'reaction',
      effect: 'This creature makes a melee basic attack against each adjacent enemy.',
    },
  },
  {
    name: 'Opportunity Attack',
    category: 'triggered',
    power: {
      name: 'Opportunity Attack',
      actionType: 'triggered',
      usage: 'at-will',
      keywords: ['weapon'],
      attackType: 'melee',
      range: 'Melee 1',
      targets: 'Triggering creature',
      defense: 'AC',
      triggerCondition: 'An enemy leaves an adjacent square without shifting',
      triggerResponse: 'opportunity',
      isBasicAttack: true,
    },
  },
];
