/**
 * Proving Grounds — skill-challenge scenarios (wave 2, SOLO-PLAY-SPEC
 * DLV-9). Complexity 1 per the Rules Compendium: 4 successes before 3
 * failures, moderate DC by level, XP as one standard monster of the
 * delve's level. Hand-authored per theme — tables are D&D, generated
 * prose is not.
 *
 * The challenge fires between room 2 and room 3 (the warded way), rides
 * the run HUD, and NEVER hard-stops the delve: 3 failures cost the party
 * a healing surge each (attrition, the delve's true currency) and the
 * way opens anyway.
 */

export interface ChallengeScenario {
  key: string;
  name: string;
  flavor: string;
  /** Primary skills (roll with your own mods, trained or not). */
  skills: [string, string, string];
}

export const CHALLENGES_BY_THEME: Record<string, ChallengeScenario[]> = {
  crypt: [
    {
      key: 'warded-seal',
      name: 'The Warded Seal',
      flavor: 'The far door is scribed with grave-runes that drink the light. Unpicking the ward takes lore, steady hands, and nerve.',
      skills: ['Arcana', 'Religion', 'Thievery'],
    },
    {
      key: 'bone-choir',
      name: 'The Bone Choir',
      flavor: 'A corridor of skulls hums a warning note. Move quietly, read the resonance, or steel the mind against it.',
      skills: ['Stealth', 'Arcana', 'Insight'],
    },
  ],
  keep: [
    {
      key: 'collapsed-gate',
      name: 'The Collapsed Gate',
      flavor: 'The portcullis is down and the winch chamber is rubble. Muscle, engineering sense, and a keen eye will raise it.',
      skills: ['Athletics', 'Dungeoneering', 'Perception'],
    },
    {
      key: 'watch-rotation',
      name: 'The Watch Rotation',
      flavor: 'Bells and boots on the far stair — slip the pattern, time the gaps, and leave no trace.',
      skills: ['Stealth', 'Perception', 'Acrobatics'],
    },
  ],
  sewer: [
    {
      key: 'flood-sluice',
      name: 'The Flood Sluice',
      flavor: 'The way on is a sluice channel behind a rusted wheel — force it, ride the surge, and do not breathe the wrong moment.',
      skills: ['Athletics', 'Endurance', 'Acrobatics'],
    },
  ],
  cave: [
    {
      key: 'scree-slope',
      name: 'The Scree Slope',
      flavor: 'A slope of loose stone groans over the passage. Read the rock, place each step, catch what slips.',
      skills: ['Nature', 'Acrobatics', 'Athletics'],
    },
  ],
};

/** 4e skill → governing ability (short cachedStats keys). */
export const SKILL_ABILITY: Record<string, string> = {
  Acrobatics: 'Dex', Arcana: 'Int', Athletics: 'Str', Bluff: 'Cha',
  Diplomacy: 'Cha', Dungeoneering: 'Wis', Endurance: 'Con', Heal: 'Wis',
  History: 'Int', Insight: 'Wis', Intimidate: 'Cha', Nature: 'Wis',
  Perception: 'Wis', Religion: 'Int', Stealth: 'Dex', Streetwise: 'Cha',
  Thievery: 'Dex',
};

export function pickChallenge(themeId: string, roll: number): ChallengeScenario {
  const pool = CHALLENGES_BY_THEME[themeId] ?? CHALLENGES_BY_THEME.keep;
  return pool[Math.floor(roll * pool.length) % pool.length];
}
