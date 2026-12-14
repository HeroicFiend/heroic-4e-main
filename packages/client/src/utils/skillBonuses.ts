/**
 * 4e skill bonuses from a normalized build + ability scores.
 * bonus = half level + ability mod + 5 if trained.
 * (Armor check penalties and feat/item bonuses live on the full sheet.)
 */

export const SKILL_ABILITY: Record<string, string> = {
  Acrobatics: 'Dex', Arcana: 'Int', Athletics: 'Str', Bluff: 'Cha',
  Diplomacy: 'Cha', Dungeoneering: 'Wis', Endurance: 'Con', Heal: 'Wis',
  History: 'Int', Insight: 'Wis', Intimidate: 'Cha', Nature: 'Wis',
  Perception: 'Wis', Religion: 'Int', Stealth: 'Dex', Streetwise: 'Cha',
  Thievery: 'Dex',
};

export const SKILL_NAMES = Object.keys(SKILL_ABILITY);

export interface SkillBonus {
  name: string;
  ability: string;
  trained: boolean;
  bonus: number;
}

export function computeSkillBonuses(
  trainedSkills: string[],
  abilities: Record<string, number>,
  level: number,
): SkillBonus[] {
  const trained = new Set(trainedSkills);
  const halfLevel = Math.floor(level / 2);
  return Object.entries(SKILL_ABILITY).map(([name, ab]) => {
    const mod = Math.floor(((abilities[ab] ?? 10) - 10) / 2);
    const isTrained = trained.has(name);
    return { name, ability: ab, trained: isTrained, bonus: halfLevel + mod + (isTrained ? 5 : 0) };
  });
}

/** Passive check value (4e: 10 + skill bonus). */
export function passiveValue(skills: SkillBonus[], name: string): number {
  return 10 + (skills.find(s => s.name === name)?.bonus ?? 0);
}
