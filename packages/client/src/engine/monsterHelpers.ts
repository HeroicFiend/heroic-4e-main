/**
 * Monster Builder Helper Utilities
 *
 * Quick monster generation, validation warnings, complexity rating,
 * encounter context, and reskin suggestions.
 */

import type {
  Monster, MonsterRole, MonsterGroupRole, MonsterPowerUsage,
  MonsterAbilityScores, MonsterPower, SoloPhase,
} from '@heroic4e/shared';
import {
  SUGGESTED_ABILITIES, createDefaultMonster,
} from '@heroic4e/shared';
import {
  autoCalculateStats, calculateAttackBonus, calculateDamage, calculateMinionDamage,
  abilityMod, XP_BY_LEVEL,
} from './monsterMath.js';

// ── Quick Monster Generator ─────────────────────────────────────────────────

/** How a generated statblock gets its ids and timestamps.
 *
 *  pass69 (epic delve, GAP-3): every id here used to be a fresh
 *  `crypto.randomUUID()` and both timestamps a fresh `Date.now()`, so two
 *  `buildDelve` calls on ONE seed returned tokens whose `monsterData` differed
 *  — the party then played a different delve from the same seed, and a run
 *  could not be rebuilt from its seed to be compared with the board that was
 *  played. A caller that owns a seed passes its own stamper instead. */
export interface QuickMonsterStamp {
  /** Called once per id, in generation order. Default: a random uuid. */
  makeId?: () => string;
  /** createdAt / updatedAt. Default: Date.now(). */
  now?: number;
}

/**
 * Generate a complete, playable monster from just role + level.
 * Fills in abilities, a basic attack, HP, defenses — everything.
 * Takes under 1 second. The DM can rename and tweak from here.
 */
export function generateQuickMonster(
  level: number,
  role: MonsterRole,
  groupRole: MonsterGroupRole = 'standard',
  createdBy: string = '',
  stamp: QuickMonsterStamp = {},
): Monster {
  const newId = stamp.makeId ?? (() => crypto.randomUUID());
  const stampedAt = stamp.now ?? Date.now();
  const abilities = { ...SUGGESTED_ABILITIES[role] };

  // Scale abilities with level (add level/4 to primary stats)
  const levelBoost = Math.floor(level / 4);
  const primaryStat = getPrimaryStat(role);
  abilities[primaryStat] += levelBoost * 2;
  abilities.con += levelBoost;

  const stats = autoCalculateStats(level, role, groupRole, abilities);
  const attackBonus = calculateAttackBonus(level, role);
  const damage = groupRole === 'minion'
    ? calculateMinionDamage(level)
    : calculateDamage(level, role, 'at-will');

  // Generate basic attack based on role
  const basicAttack = generateBasicAttack(role, attackBonus, damage, newId);

  // Generate a secondary power for non-minions
  const powers: MonsterPower[] = [basicAttack];
  if (groupRole !== 'minion') {
    powers.push(generateSecondaryPower(role, level, attackBonus, newId));
  }

  // Add solo-specific abilities
  if (groupRole === 'solo') {
    powers.push(generateSoloTrigger(level, attackBonus, newId));
  }

  const name = QUICK_NAMES[role] ?? 'Monster';

  return {
    id: newId(),
    name: `${name} (Level ${level})`,
    level,
    role,
    groupRole,
    origin: 'natural',
    type: 'humanoid',
    size: role === 'brute' ? 'large' : 'medium',
    keywords: [],
    abilities,
    ...stats,
    speed: role === 'skirmisher' ? 7 : 6,
    speedModifiers: [],
    initiative: stats.initiative,
    resistances: [],
    immunities: [],
    vulnerabilities: [],
    senses: [],
    languages: ['Common'],
    skills: {},
    powers,
    traits: groupRole === 'solo'
      ? [{ id: newId(), name: 'Action Recovery', description: 'Whenever this creature ends its turn, any dazing, stunning, or dominating effect on it ends.' }]
      : [],
    equipment: [],
    alignment: 'Unaligned',
    description: `A quick-generated level ${level} ${role}.`,
    xp: stats.xp,
    tags: [],
    createdBy,
    createdAt: stampedAt,
    updatedAt: stampedAt,
  };
}

const QUICK_NAMES: Record<MonsterRole, string> = {
  artillery: 'Archer',
  brute: 'Brute',
  controller: 'Mage',
  lurker: 'Assassin',
  skirmisher: 'Scout',
  soldier: 'Guard',
};

function getPrimaryStat(role: MonsterRole): keyof MonsterAbilityScores {
  switch (role) {
    case 'brute': case 'soldier': return 'str';
    case 'artillery': case 'controller': return 'int';
    case 'lurker': case 'skirmisher': return 'dex';
  }
}

function generateBasicAttack(role: MonsterRole, attackBonus: number, damage: string, newId: () => string): MonsterPower {
  const isRanged = role === 'artillery';
  return {
    id: newId(),
    name: isRanged ? 'Ranged Attack' : 'Melee Attack',
    actionType: 'standard',
    usage: 'at-will',
    keywords: ['weapon'],
    attackType: isRanged ? 'ranged' : 'melee',
    range: isRanged ? 'Ranged 10' : 'Melee 1',
    targets: 'One creature',
    attackBonus,
    defense: 'AC',
    hitDamage: damage,
    isBasicAttack: true,
    sortOrder: 0,
  };
}

function generateSecondaryPower(role: MonsterRole, level: number, attackBonus: number, newId: () => string): MonsterPower {
  switch (role) {
    case 'brute':
      return {
        id: newId(), name: 'Crushing Blow', actionType: 'standard',
        usage: 'recharge', rechargeValue: 5, keywords: ['weapon'],
        attackType: 'melee', range: 'Melee 1', targets: 'One creature',
        attackBonus, defense: 'AC',
        hitDamage: calculateDamage(level, role, 'recharge'),
        hitEffect: 'The target is dazed until the end of its next turn.',
        sortOrder: 1,
      };
    case 'artillery':
      return {
        id: newId(), name: 'Explosive Shot', actionType: 'standard',
        usage: 'encounter', keywords: ['fire'],
        attackType: 'area', range: 'Area burst 1 within 10', targets: 'Each creature in burst',
        attackBonus: attackBonus - 1, defense: 'Reflex',
        hitDamage: calculateDamage(level, role, 'encounter'),
        sortOrder: 1,
      };
    case 'controller':
      return {
        id: newId(), name: 'Mind Blast', actionType: 'standard',
        usage: 'recharge', rechargeValue: 5, keywords: ['psychic'],
        attackType: 'close', range: 'Close blast 3', targets: 'Each creature in blast',
        attackBonus, defense: 'Will',
        hitDamage: calculateDamage(level, role, 'recharge'),
        hitEffect: 'The target is slowed (save ends).',
        sortOrder: 1,
      };
    case 'lurker':
      return {
        id: newId(), name: 'Ambush Strike', actionType: 'standard',
        usage: 'encounter', keywords: ['weapon'],
        attackType: 'melee', range: 'Melee 1', targets: 'One creature',
        attackBonus: attackBonus + 2, defense: 'AC',
        hitDamage: calculateDamage(level, role, 'encounter'),
        hitEffect: 'The target is immobilized until the end of its next turn.',
        effect: 'Must have combat advantage to use this power.',
        sortOrder: 1,
      };
    case 'skirmisher':
      return {
        id: newId(), name: 'Hit and Run', actionType: 'standard',
        usage: 'at-will', keywords: ['weapon'],
        attackType: 'melee', range: 'Melee 1', targets: 'One creature',
        attackBonus, defense: 'AC',
        hitDamage: calculateDamage(level, role, 'at-will'),
        effect: 'Before or after the attack, this creature shifts 2 squares.',
        sortOrder: 1,
      };
    case 'soldier':
      return {
        id: newId(), name: 'Shield Bash', actionType: 'standard',
        usage: 'recharge', rechargeValue: 4, keywords: ['weapon'],
        attackType: 'melee', range: 'Melee 1', targets: 'One creature',
        attackBonus: attackBonus + 2, defense: 'Fortitude',
        hitDamage: calculateDamage(level, role, 'recharge'),
        hitEffect: 'The target is knocked prone.',
        sortOrder: 1,
      };
  }
}

function generateSoloTrigger(level: number, attackBonus: number, newId: () => string): MonsterPower {
  return {
    id: newId(),
    name: 'Bloodied Fury',
    actionType: 'triggered',
    usage: 'encounter',
    keywords: [],
    triggerCondition: 'This creature is first bloodied',
    triggerResponse: 'reaction',
    effect: 'This creature recharges all encounter and recharge powers and makes a melee basic attack against each adjacent enemy.',
    sortOrder: 10,
  };
}

// ── Validation Warnings ─────────────────────────────────────────────────────

export interface MonsterWarning {
  severity: 'info' | 'warning' | 'error';
  message: string;
}

export function validateMonster(monster: Partial<Monster>): MonsterWarning[] {
  const warnings: MonsterWarning[] = [];
  const m = monster;

  // Name check
  if (!m.name?.trim()) {
    warnings.push({ severity: 'error', message: 'Monster has no name.' });
  }

  // No powers
  if (!m.powers || m.powers.length === 0) {
    warnings.push({ severity: 'warning', message: 'Monster has no powers. Add at least a basic attack.' });
  }

  // No basic attack
  if (m.powers && m.powers.length > 0 && !m.powers.some(p => p.isBasicAttack)) {
    warnings.push({ severity: 'warning', message: 'Monster has no basic attack. Most monsters need one for opportunity attacks.' });
  }

  // Artillery with only melee
  if (m.role === 'artillery' && m.powers?.every(p => p.attackType === 'melee' || !p.attackType)) {
    warnings.push({ severity: 'warning', message: 'This artillery monster has only melee attacks. Artillery should have ranged abilities.' });
  }

  // Solo without action recovery
  if (m.groupRole === 'solo') {
    const hasActionRecovery = m.traits?.some(t =>
      t.name.toLowerCase().includes('action recovery') ||
      t.name.toLowerCase().includes('instinctive') ||
      t.description.toLowerCase().includes('dazing') ||
      t.description.toLowerCase().includes('stunning'),
    );
    if (!hasActionRecovery) {
      warnings.push({ severity: 'warning', message: 'This solo monster has no Action Recovery trait. Solos can be stunlocked without one.' });
    }

    // Solo without bloodied abilities
    const hasBloodiedAbility = m.powers?.some(p =>
      p.triggerCondition?.toLowerCase().includes('bloodied') ||
      p.name.toLowerCase().includes('bloodied'),
    ) || m.traits?.some(t =>
      t.name.toLowerCase().includes('bloodied') ||
      t.description.toLowerCase().includes('bloodied'),
    );
    if (!hasBloodiedAbility) {
      warnings.push({ severity: 'info', message: 'Consider adding a bloodied-phase ability. Solos should become more dangerous at half HP.' });
    }
  }

  // Too many powers (complexity warning)
  const powerCount = m.powers?.filter(p => p.actionType !== 'trait' && p.actionType !== 'aura').length ?? 0;
  if (powerCount > 5) {
    warnings.push({ severity: 'info', message: `This monster has ${powerCount} active powers. Consider simplifying to 3-4 for faster play.` });
  }

  // Minion with non-1 HP override
  if (m.groupRole === 'minion' && m.hpOverride && m.hpOverride !== 1) {
    warnings.push({ severity: 'warning', message: 'Minions should always have 1 HP.' });
  }

  return warnings;
}

// ── Complexity Rating ───────────────────────────────────────────────────────

export type ComplexityRating = 'simple' | 'moderate' | 'complex';

export function getComplexityRating(monster: Partial<Monster>): {
  rating: ComplexityRating;
  label: string;
  description: string;
} {
  const activePowers = monster.powers?.filter(p =>
    p.actionType !== 'trait' && p.actionType !== 'aura',
  ).length ?? 0;
  const traitCount = (monster.traits?.length ?? 0) +
    (monster.powers?.filter(p => p.actionType === 'trait' || p.actionType === 'aura').length ?? 0);
  const total = activePowers + traitCount;

  if (total <= 2) return { rating: 'simple', label: 'Simple', description: '1-2 abilities. Fast to run, great for minions and mooks.' };
  if (total <= 4) return { rating: 'moderate', label: 'Moderate', description: '3-4 abilities. Good balance of tactics and speed.' };
  return { rating: 'complex', label: 'Complex', description: `${total} abilities. Requires more DM attention. Best for bosses.` };
}

// ── Encounter Context ───────────────────────────────────────────────────────

export function getEncounterContext(
  level: number,
  groupRole: MonsterGroupRole,
  partySize: number = 4,
  partyLevel: number | null = null,
): string {
  const xp = XP_BY_LEVEL[level] ?? 0;
  let monsterXP: number;
  switch (groupRole) {
    case 'minion':   monsterXP = Math.round(xp / 4); break;
    case 'standard': monsterXP = xp; break;
    case 'elite':    monsterXP = xp * 2; break;
    case 'solo':     monsterXP = xp * 5; break;
  }

  const pLevel = partyLevel ?? level;
  const budgetPerPC = XP_BY_LEVEL[pLevel] ?? 100;
  const totalBudget = budgetPerPC * partySize;
  const count = monsterXP > 0 ? Math.floor(totalBudget / monsterXP) : 0;

  return `Worth ${monsterXP} XP. For ${partySize} level ${pLevel} PCs (${totalBudget} XP budget), use ${count > 0 ? count : '1'} of these.`;
}

// ── Reskin Suggestions ──────────────────────────────────────────────────────

const RESKIN_MAP: Record<MonsterRole, Record<string, string[]>> = {
  brute: {
    humanoid: ['Orc Berserker', 'Ogre Thug', 'Barbarian Champion', 'Minotaur Bruiser'],
    beast: ['Dire Bear', 'Raging Bull', 'War Elephant', 'Cave Troll'],
    undead: ['Zombie Hulk', 'Skeletal Champion', 'Flesh Golem'],
  },
  soldier: {
    humanoid: ['Knight Captain', 'Hobgoblin Soldier', 'Dwarf Shield-Bearer', 'City Guard'],
    undead: ['Skeletal Guardian', 'Wight Commander', 'Death Knight'],
    construct: ['Iron Defender', 'Shield Guardian', 'Warforged Sentinel'],
  },
  artillery: {
    humanoid: ['Goblin Sharpshooter', 'Elf Archer', 'Dark Creeper Hexer'],
    beast: ['Spitting Drake', 'Cockatrice'],
    undead: ['Skeletal Archer', 'Wraith Blaster'],
  },
  controller: {
    humanoid: ['Goblin Hexer', 'Dark Adept', 'Mind Flayer', 'Beholder'],
    fey: ['Eladrin Enchanter', 'Hag Witch', 'Nymph Beguiler'],
    undead: ['Lich Apprentice', 'Ghost Manipulator'],
  },
  lurker: {
    humanoid: ['Assassin', 'Doppelganger', 'Dark Stalker', 'Halfling Sneak'],
    beast: ['Phase Spider', 'Lurking Serpent', 'Shadow Cat'],
    undead: ['Wraith', 'Shadow Creeper', 'Phantom Stalker'],
  },
  skirmisher: {
    humanoid: ['Goblin Warrior', 'Kobold Dragonshield', 'Bandit Scout'],
    beast: ['Dire Wolf', 'Drake Ravager', 'Giant Spider'],
    fey: ['Quickling Runner', 'Pixie Trickster'],
  },
};

export function getReskinSuggestions(role: MonsterRole, type: string): string[] {
  const roleMap = RESKIN_MAP[role];
  if (!roleMap) return [];
  return roleMap[type] ?? roleMap['humanoid'] ?? [];
}
