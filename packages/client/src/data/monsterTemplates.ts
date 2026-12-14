/**
 * Pre-built Monster Templates
 *
 * Each template provides a starting point with role-appropriate abilities,
 * powers, traits, and flavor. Stats are auto-calculated from the level/role,
 * so templates only need to define the "creative" parts.
 */

import type { Monster, MonsterRole, MonsterGroupRole } from '@heroic4e/shared';
import { SUGGESTED_ABILITIES } from '@heroic4e/shared';
import { generateQuickMonster } from '../engine/monsterHelpers.js';

export interface MonsterTemplate {
  id: string;
  name: string;
  role: MonsterRole;
  groupRole: MonsterGroupRole;
  level: number;
  tier: 'heroic' | 'paragon' | 'epic';
  theme: string;
  description: string;
  /** Overrides applied on top of the quick-generated base. */
  overrides: Partial<Monster>;
}

/**
 * Build a full Monster from a template.
 * Uses quick generation for the math, then applies template overrides.
 */
export function buildFromTemplate(template: MonsterTemplate, createdBy: string): Monster {
  const base = generateQuickMonster(template.level, template.role, template.groupRole, createdBy);
  return {
    ...base,
    ...template.overrides,
    name: template.overrides.name ?? template.name,
    id: crypto.randomUUID(),
    createdBy,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    // Merge arrays rather than replace
    powers: template.overrides.powers ?? base.powers,
    traits: [...(base.traits ?? []), ...(template.overrides.traits ?? [])],
    keywords: [...(base.keywords ?? []), ...(template.overrides.keywords ?? [])],
  };
}

// ── Templates ───────────────────────────────────────────────────────────────

export const MONSTER_TEMPLATES: MonsterTemplate[] = [
  // ── Heroic Tier (1-10) ──────────────────────────────────────────────────

  {
    id: 'goblin-warrior', name: 'Goblin Warrior', role: 'skirmisher', groupRole: 'standard',
    level: 1, tier: 'heroic', theme: 'goblinoid',
    description: 'A sneaky goblin that darts in, stabs, and runs away.',
    overrides: {
      origin: 'natural', type: 'humanoid', size: 'small',
      keywords: ['goblin'],
      languages: ['Common', 'Goblin'],
      equipment: ['short sword', 'leather armor'],
      flavor: '"Get \'em, boys! ...from behind, of course."',
    },
  },
  {
    // Renamed from "Kobold Slinger": that's an official MM monster (standard
    // artillery, 100 XP) — reusing the name for a minion contradicted the
    // book entry (persona audit).
    id: 'kobold-slinger', name: 'Kobold Stone-Pelter', role: 'artillery', groupRole: 'minion',
    level: 1, tier: 'heroic', theme: 'goblinoid',
    description: 'A weak but annoying kobold that pelts heroes with stones from a distance.',
    overrides: {
      origin: 'natural', type: 'humanoid', size: 'small',
      keywords: ['reptile', 'kobold'],
      languages: ['Draconic'],
      equipment: ['sling', 'sling stones'],
    },
  },
  {
    id: 'skeleton-guard', name: 'Skeletal Guardian', role: 'soldier', groupRole: 'standard',
    level: 3, tier: 'heroic', theme: 'undead',
    description: 'An animated skeleton in rusted armor that blocks doorways and guards tombs.',
    overrides: {
      origin: 'shadow', type: 'undead', size: 'medium',
      keywords: ['undead'],
      immunities: ['disease', 'poison'],
      resistances: [{ type: 'necrotic', value: 5 }],
      vulnerabilities: [{ type: 'radiant', value: 5 }],
      traits: [{ id: 'undead-trait', name: 'Undead', description: 'Immune to disease and poison. Does not need to breathe.' }],
      equipment: ['longsword', 'heavy shield', 'chainmail'],
    },
  },
  {
    id: 'dire-wolf', name: 'Dire Wolf', role: 'brute', groupRole: 'standard',
    level: 5, tier: 'heroic', theme: 'beast',
    description: 'A massive, savage wolf that drags prey to the ground.',
    overrides: {
      origin: 'natural', type: 'beast', size: 'large',
      keywords: ['beast'],
      speed: 8,
      senses: ['low-light vision'],
      traits: [{ id: 'pack-attack', name: 'Pack Attack', description: 'The dire wolf deals 2 extra damage against enemies adjacent to two or more of its allies.' }],
    },
  },
  {
    id: 'orc-berserker', name: 'Orc Berserker', role: 'brute', groupRole: 'standard',
    level: 4, tier: 'heroic', theme: 'orc',
    description: 'A raging orc that hits harder when bloodied.',
    overrides: {
      origin: 'natural', type: 'humanoid',
      keywords: ['orc'],
      languages: ['Common', 'Giant'],
      traits: [{ id: 'bloodied-fury', name: 'Savage Fury', description: 'While bloodied, the orc berserker gains a +2 bonus to attack rolls and deals 3 extra damage.' }],
      equipment: ['greataxe', 'hide armor'],
    },
  },
  {
    id: 'dark-creeper', name: 'Dark Creeper', role: 'lurker', groupRole: 'standard',
    level: 4, tier: 'heroic', theme: 'shadow',
    description: 'A skulking shadow creature that strikes from darkness and vanishes.',
    overrides: {
      origin: 'shadow', type: 'humanoid', size: 'small',
      keywords: ['shadow'],
      senses: ['darkvision'],
      traits: [{ id: 'shadow-walk', name: 'Shadow Walk', description: 'If the dark creeper moves at least 3 squares, it gains concealment until the end of its next turn.' }],
      equipment: ['dagger'],
    },
  },
  {
    id: 'hobgoblin-commander', name: 'Hobgoblin Commander', role: 'soldier', groupRole: 'elite',
    level: 5, tier: 'heroic', theme: 'goblinoid',
    description: 'A disciplined hobgoblin leader that commands allies and holds the line.',
    overrides: {
      origin: 'natural', type: 'humanoid',
      keywords: ['goblin'],
      languages: ['Common', 'Goblin'],
      traits: [
        { id: 'hobgob-cmd', name: 'Commanding Presence', description: 'Allies within 5 squares gain a +1 bonus to attack rolls.' },
      ],
      equipment: ['longsword', 'heavy shield', 'scale armor'],
    },
  },
  {
    id: 'young-dragon', name: 'Young White Dragon', role: 'brute', groupRole: 'solo',
    level: 7, tier: 'heroic', theme: 'dragon',
    description: 'A ferocious young white dragon — a solo boss fight for a heroic party.',
    overrides: {
      origin: 'natural', type: 'dragon', size: 'large',
      keywords: ['cold', 'dragon'],
      speed: 7,
      speedModifiers: ['fly 8'],
      resistances: [{ type: 'cold', value: 15 }],
      senses: ['darkvision'],
      languages: ['Draconic'],
      traits: [
        { id: 'dragon-action', name: 'Action Recovery', description: 'Whenever the dragon ends its turn, any dazing, stunning, or dominating effect on it ends.' },
        { id: 'dragon-instinct', name: 'Instinctive Rampage', description: 'On an initiative of 10 + its initiative check, the dragon moves its speed and makes a claw attack. If unable to act, it makes a saving throw to end the condition.' },
      ],
    },
  },
  {
    id: 'fire-beetle', name: 'Fire Beetle', role: 'brute', groupRole: 'minion',
    level: 1, tier: 'heroic', theme: 'beast',
    description: 'A large beetle with glowing glands that explodes on death.',
    overrides: {
      origin: 'natural', type: 'beast', size: 'small',
      keywords: ['fire'],
      traits: [{ id: 'death-burst', name: 'Death Burst', description: 'When the fire beetle drops to 0 HP, it explodes. Each creature adjacent to it takes 3 fire damage.' }],
    },
  },
  {
    id: 'goblin-hexer', name: 'Goblin Hexer', role: 'controller', groupRole: 'elite',
    level: 3, tier: 'heroic', theme: 'goblinoid',
    description: 'A cunning goblin spellcaster that curses enemies and hides behind allies.',
    overrides: {
      origin: 'natural', type: 'humanoid', size: 'small',
      keywords: ['goblin'],
      languages: ['Common', 'Goblin'],
      equipment: ['staff'],
    },
  },

  // ── Paragon Tier (11-20) ────────────────────────────────────────────────

  {
    id: 'beholder-eye', name: 'Beholder Eye Tyrant', role: 'artillery', groupRole: 'solo',
    level: 13, tier: 'paragon', theme: 'aberrant',
    description: 'The iconic eye tyrant — a paragon-tier solo that fires multiple eye rays per turn.',
    overrides: {
      origin: 'aberrant', type: 'magical beast', size: 'large',
      keywords: ['aberrant'],
      speedModifiers: ['fly 4 (hover)'],
      senses: ['darkvision'],
      languages: ['Deep Speech'],
      immunities: ['prone'],
      traits: [
        { id: 'beholder-action', name: 'Action Recovery', description: 'When the beholder ends its turn, any dazing, stunning, or dominating effect ends.' },
        { id: 'beholder-eyes', name: 'Eyes of the Beholder', description: 'At the start of each of the beholder\'s turns, one random eye ray recharges.' },
      ],
    },
  },
  {
    id: 'lich-necromancer', name: 'Lich Necromancer', role: 'controller', groupRole: 'elite',
    level: 14, tier: 'paragon', theme: 'undead',
    description: 'A powerful undead spellcaster that commands legions of the dead.',
    overrides: {
      origin: 'shadow', type: 'undead',
      keywords: ['undead'],
      immunities: ['disease', 'poison'],
      resistances: [{ type: 'necrotic', value: 10 }],
      senses: ['darkvision'],
      languages: ['Common', 'Abyssal', 'Draconic'],
      traits: [
        { id: 'lich-phylactery', name: 'Phylactery', description: 'If the lich is destroyed, it reforms at its phylactery in 1d10 days unless the phylactery is also destroyed.' },
        { id: 'lich-undead', name: 'Undead', description: 'Immune to disease and poison. Does not need to breathe.' },
      ],
    },
  },
  {
    id: 'frost-giant', name: 'Frost Giant', role: 'brute', groupRole: 'standard',
    level: 17, tier: 'paragon', theme: 'giant',
    description: 'A towering giant wielding a massive frozen greataxe.',
    overrides: {
      origin: 'natural', type: 'giant', size: 'large',
      keywords: ['cold', 'giant'],
      resistances: [{ type: 'cold', value: 15 }],
      languages: ['Giant'],
      equipment: ['greataxe', 'hide armor'],
    },
  },
  {
    id: 'mind-flayer', name: 'Mind Flayer', role: 'controller', groupRole: 'elite',
    level: 18, tier: 'paragon', theme: 'aberrant',
    description: 'A sinister illithid that dominates minds and feeds on brains.',
    overrides: {
      origin: 'aberrant', type: 'humanoid',
      keywords: ['aberrant', 'psionic'],
      senses: ['darkvision'],
      languages: ['Common', 'Deep Speech', 'telepathy'],
    },
  },

  // ── Epic Tier (21-30) ───────────────────────────────────────────────────

  {
    id: 'pit-fiend', name: 'Pit Fiend', role: 'soldier', groupRole: 'solo',
    level: 26, tier: 'epic', theme: 'devil',
    description: 'A general of the Nine Hells — an epic-tier solo battle.',
    overrides: {
      origin: 'immortal', type: 'humanoid', size: 'large',
      keywords: ['devil', 'fire'],
      speedModifiers: ['fly 8', 'teleport 6'],
      resistances: [{ type: 'fire', value: 20 }],
      immunities: ['fear'],
      senses: ['darkvision', 'truesight'],
      languages: ['Common', 'Supernal'],
      traits: [
        { id: 'pit-action', name: 'Action Recovery', description: 'When the pit fiend ends its turn, any dazing, stunning, or dominating effect ends.' },
        { id: 'pit-aura', name: 'Aura of Fear', description: 'Enemies within 5 squares take a -2 penalty to attack rolls.' },
      ],
    },
  },
  {
    id: 'ancient-red-dragon', name: 'Ancient Red Dragon', role: 'brute', groupRole: 'solo',
    level: 30, tier: 'epic', theme: 'dragon',
    description: 'The ultimate dragon — an epic-tier solo boss for a level 30 party.',
    overrides: {
      origin: 'natural', type: 'dragon', size: 'gargantuan',
      keywords: ['dragon', 'fire'],
      speed: 8,
      speedModifiers: ['fly 12'],
      resistances: [{ type: 'fire', value: 30 }],
      senses: ['darkvision', 'blindsight'],
      languages: ['Common', 'Draconic'],
      traits: [
        { id: 'red-action', name: 'Action Recovery', description: 'When the dragon ends its turn, any dazing, stunning, or dominating effect ends.' },
        { id: 'red-double', name: 'Double Actions', description: 'The dragon takes two turns per round, on initiative and initiative – 10.' },
        { id: 'red-bloodied', name: 'Bloodied Rage', description: 'When first bloodied, the dragon recharges all encounter and recharge powers and immediately uses its breath weapon.' },
      ],
    },
  },
  {
    id: 'balor', name: 'Balor', role: 'brute', groupRole: 'elite',
    level: 27, tier: 'epic', theme: 'demon',
    description: 'A massive fire demon wielding a flaming whip and sword.',
    overrides: {
      origin: 'elemental', type: 'humanoid', size: 'huge',
      keywords: ['demon', 'fire'],
      speedModifiers: ['fly 8'],
      resistances: [{ type: 'fire', value: 20 }],
      vulnerabilities: [{ type: 'cold', value: 10 }],
      languages: ['Abyssal'],
      equipment: ['flaming longsword', 'whip'],
    },
  },
  {
    id: 'death-knight', name: 'Death Knight', role: 'soldier', groupRole: 'elite',
    level: 25, tier: 'epic', theme: 'undead',
    description: 'A fallen paladin raised as an undead champion of darkness.',
    overrides: {
      origin: 'shadow', type: 'undead',
      keywords: ['undead'],
      immunities: ['disease', 'poison', 'fear'],
      resistances: [{ type: 'necrotic', value: 15 }],
      senses: ['darkvision'],
      languages: ['Common', 'Abyssal'],
      equipment: ['greatsword', 'plate armor'],
    },
  },
];

/** Get templates filtered by criteria. */
export function filterTemplates(opts: {
  role?: MonsterRole;
  groupRole?: MonsterGroupRole;
  tier?: 'heroic' | 'paragon' | 'epic';
  search?: string;
}): MonsterTemplate[] {
  return MONSTER_TEMPLATES.filter(t => {
    if (opts.role && t.role !== opts.role) return false;
    if (opts.groupRole && t.groupRole !== opts.groupRole) return false;
    if (opts.tier && t.tier !== opts.tier) return false;
    if (opts.search) {
      const q = opts.search.toLowerCase();
      if (!t.name.toLowerCase().includes(q) && !t.description.toLowerCase().includes(q) && !t.theme.toLowerCase().includes(q)) return false;
    }
    return true;
  });
}
