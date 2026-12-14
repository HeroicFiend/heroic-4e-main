/**
 * D&D 4e conditions with descriptions.
 * Used by session mode condition picker, monster creator, and initiative tracker.
 */

export interface Condition {
  id: string;
  name: string;
  description: string;
  /** brief one-liner for tooltips */
  brief: string;
}

export const CONDITIONS: Condition[] = [
  {
    id: 'blinded',
    name: 'Blinded',
    brief: '-5 attack; –10 Perception; grant CA; can\'t see',
    description: 'You take a –5 penalty to attack rolls and a –10 penalty to Perception checks. You grant combat advantage. You can\'t see, so every target has total concealment from you, you can\'t flank, and you can\'t gain combat advantage from flanking.',
  },
  {
    id: 'dazed',
    name: 'Dazed',
    brief: 'Grant CA; only one action',
    description: 'You grant combat advantage, you can\'t take immediate or opportunity actions, and you can take only one action on your turn (a standard, move, or minor action).',
  },
  {
    id: 'deafened',
    name: 'Deafened',
    brief: 'Can\'t hear; –2 to Perception',
    description: 'You can\'t hear anything. You take a –2 penalty to Perception checks.',
  },
  {
    id: 'dominated',
    name: 'Dominated',
    brief: 'Grant CA; controller takes your actions',
    description: 'You grant combat advantage and can\'t take free actions. The dominating creature decides how you spend your standard, move, and minor actions (though you still take opportunity actions and free actions as normal). The dominating creature can make you take any of these actions, including attacking your allies.',
  },
  {
    id: 'dying',
    name: 'Dying',
    brief: 'Unconscious; make death saving throws',
    description: 'You are unconscious. At the end of each of your turns, you make a death saving throw: lower than 10 is a failure (three failures before you rest and you die); 10 to 19, no change; 20 or higher, you spend a healing surge and wake. An ally’s DC 15 Heal check stabilizes you: no more death saving throws until you take damage, still unconscious until healed.',
  },
  {
    id: 'grabbed',
    name: 'Grabbed',
    brief: 'Immobilized; grab ends if grabber shifts',
    description: 'You are immobilized. The grab ends if the grabber is killed or knocked unconscious, or if the grabber moves away from you.',
  },
  {
    id: 'helpless',
    name: 'Helpless',
    brief: 'Grant CA; can be coup de graced',
    description: 'You grant combat advantage and can be the target of a coup de grace.',
  },
  {
    id: 'immobilized',
    name: 'Immobilized',
    brief: 'Can\'t move willingly',
    description: 'You can\'t move, though you can be pushed, pulled, or slid.',
  },
  {
    id: 'marked',
    name: 'Marked',
    brief: '–2 attack vs. non-markers; marks stack',
    description: 'You take a –2 penalty to attack rolls against creatures other than the one that marked you. Multiple marks stack.',
  },
  {
    id: 'petrified',
    name: 'Petrified',
    brief: 'Turned to stone; can\'t act',
    description: 'You are unconscious, and you have resist 20 to all damage. You can\'t take actions.',
  },
  {
    id: 'prone',
    name: 'Prone',
    brief: '–2 attack; grant CA to melee; +2 vs. ranged',
    description: 'You are lying down. You take a –2 penalty to attack rolls. Melee attack rolls against you gain a +2 bonus. Ranged attack rolls against you take a –2 penalty. You must spend half your speed to stand up.',
  },
  {
    id: 'restrained',
    name: 'Restrained',
    brief: 'Immobilized + grant CA; can\'t be moved',
    description: 'You are immobilized and you grant combat advantage. You also can\'t be pulled, pushed, slid, or teleported.',
  },
  {
    id: 'slowed',
    name: 'Slowed',
    brief: 'Speed becomes 2',
    description: 'Your speed becomes 2 (unless your speed is already lower). This affects all of your speeds.',
  },
  {
    id: 'stunned',
    name: 'Stunned',
    brief: 'Grant CA; can\'t take actions',
    description: 'You grant combat advantage. You can\'t take actions (no standard, move, minor, free, immediate, or opportunity actions).',
  },
  {
    id: 'surprised',
    name: 'Surprised',
    brief: 'Grant CA; no actions on surprise turn',
    description: 'You grant combat advantage and can\'t take actions during the surprise round.',
  },
  {
    id: 'unconscious',
    name: 'Unconscious',
    brief: 'Can\'t act; grant CA; –5 defences',
    description: 'You are helpless. You grant combat advantage. You take a –5 penalty to all defenses. You can\'t take any actions. You fall prone (if possible). You drop everything held.',
  },
  {
    id: 'weakened',
    name: 'Weakened',
    brief: 'Half damage on attacks',
    description: 'Your attacks deal half damage. This applies to all damage dealt by attacks, including ongoing damage.',
  },
  {
    id: 'bloodied',
    name: 'Bloodied',
    brief: 'HP at or below half maximum',
    description: 'Your current hit points are equal to or less than half your maximum hit points. This is a condition some powers interact with.',
  },
  {
    id: 'second-wind-defense',
    name: 'Second Wind (+2 defenses)',
    brief: '+2 all defenses until the start of your next turn',
    description: 'You used your second wind: you gain a +2 bonus to all defenses until the start of your next turn. Remove this at the start of your next turn.',
  },
  {
    id: 'ongoing-fire',
    name: 'Ongoing Fire',
    brief: 'Ongoing fire damage (save ends)',
    description: 'You take ongoing fire damage at the start of your turn. You may save (d20 vs. 10) to end this effect.',
  },
  {
    id: 'ongoing-cold',
    name: 'Ongoing Cold',
    brief: 'Ongoing cold damage (save ends)',
    description: 'You take ongoing cold damage at the start of your turn. You may save (d20 vs. 10) to end this effect.',
  },
  {
    id: 'ongoing-acid',
    name: 'Ongoing Acid',
    brief: 'Ongoing acid damage (save ends)',
    description: 'You take ongoing acid damage at the start of your turn. You may save (d20 vs. 10) to end this effect.',
  },
  {
    id: 'ongoing-lightning',
    name: 'Ongoing Lightning',
    brief: 'Ongoing lightning damage (save ends)',
    description: 'You take ongoing lightning damage at the start of your turn. You may save (d20 vs. 10) to end this effect.',
  },
  {
    id: 'ongoing-poison',
    name: 'Ongoing Poison',
    brief: 'Ongoing poison damage (save ends)',
    description: 'You take ongoing poison damage at the start of your turn. You may save (d20 vs. 10) to end this effect.',
  },
  {
    id: 'ongoing-necrotic',
    name: 'Ongoing Necrotic',
    brief: 'Ongoing necrotic damage (save ends)',
    description: 'You take ongoing necrotic damage at the start of your turn. You may save (d20 vs. 10) to end this effect.',
  },
  {
    id: 'ongoing-psychic',
    name: 'Ongoing Psychic',
    brief: 'Ongoing psychic damage (save ends)',
    description: 'You take ongoing psychic damage at the start of your turn. You may save (d20 vs. 10) to end this effect.',
  },
  {
    id: 'ongoing-radiant',
    name: 'Ongoing Radiant',
    brief: 'Ongoing radiant damage (save ends)',
    description: 'You take ongoing radiant damage at the start of your turn. You may save (d20 vs. 10) to end this effect.',
  },
  {
    id: 'ongoing-untyped',
    name: 'Ongoing Damage',
    brief: 'Ongoing untyped damage (save ends)',
    description: 'You take ongoing untyped damage at the start of your turn. You may save (d20 vs. 10) to end this effect.',
  },
];

/** Conditions that block actions entirely (show prominently) */
export const SEVERE_CONDITIONS = new Set(['stunned', 'unconscious', 'dying', 'petrified', 'dominated']);

/** Conditions that grant combat advantage */
export const COMBAT_ADVANTAGE_CONDITIONS = new Set(['blinded', 'dazed', 'dominated', 'helpless', 'prone', 'restrained', 'stunned', 'surprised', 'unconscious']);

/** Ongoing damage condition IDs (have save-ends) */
export const ONGOING_CONDITIONS = CONDITIONS.filter(c => c.id.startsWith('ongoing-')).map(c => c.id);

export const CONDITION_BY_ID = new Map(CONDITIONS.map(c => [c.id, c]));

/**
 * Which sheet stats each condition visibly affects — drives the reminder
 * badges on the session sheet ("(slowed)" on Speed, "(weakened)" on power
 * damage). Labels are reminders only; the math stays the player's
 * (tracker 4y8nrIWo1ex269jaQPbV — full stat integration is a follow-up).
 */
export interface ConditionEffectBadge {
  stat: 'speed' | 'attack' | 'damage';
  label: string;
}

export const CONDITION_AFFECTS: Record<string, ConditionEffectBadge[]> = {
  slowed:      [{ stat: 'speed', label: 'slowed: speed 2' }],
  immobilized: [{ stat: 'speed', label: 'immobilized: speed 0' }],
  restrained:  [{ stat: 'speed', label: 'restrained: speed 0' }, { stat: 'attack', label: 'restrained: -2 attacks' }],
  grabbed:     [{ stat: 'speed', label: 'grabbed: speed 0' }],
  prone:       [{ stat: 'attack', label: 'prone: -2 attacks' }],
  blinded:     [{ stat: 'attack', label: 'blinded: -5 attacks' }],
  weakened:    [{ stat: 'damage', label: 'weakened: half damage' }],
};

/** Badges for the given active condition ids, grouped by stat. */
export function conditionBadgesFor(activeIds: readonly string[]): Record<'speed' | 'attack' | 'damage', string[]> {
  const out: Record<'speed' | 'attack' | 'damage', string[]> = { speed: [], attack: [], damage: [] };
  for (const id of activeIds) {
    for (const b of CONDITION_AFFECTS[id] ?? []) out[b.stat].push(b.label);
  }
  return out;
}

// ── Condition math (tier 3 of tracker 4y8nrIWo1ex269jaQPbV) ─────────────────
// Applies the numbers, not just reminders. RC rules:
//   slowed        — speed becomes 2 unless already lower (RC p.240)
//   immobilized / restrained / grabbed — can't move: effective speed 0
//   blinded −5, prone −2, restrained −2 to attack rolls — untyped penalties
//   stack with each other (RC p.27: only BONUSES of a type don't stack)
//   weakened      — attacks deal half damage (halve the ROLLED result; dice
//                   can't be pre-halved, so display annotates instead)

export interface ConditionMath {
  /** null = movement unaffected; otherwise the cap (0 = can't move). */
  speedCap: number | null;
  /** Total attack-roll penalty (≤ 0). */
  attackPenalty: number;
  /** One label per contributing penalty, e.g. "blinded −5". */
  attackPenaltySources: string[];
  /** Weakened: attack damage results are halved. */
  halveDamage: boolean;
  /** Signed adjustment to all four defenses (second wind +2, unconscious −5). */
  defenseBonus: number;
  /** One label per contributing defense adjustment. */
  defenseBonusSources: string[];
}

export function conditionMathFor(activeIds: readonly string[]): ConditionMath {
  const ids = new Set(activeIds);
  let speedCap: number | null = null;
  if (ids.has('immobilized') || ids.has('restrained') || ids.has('grabbed')) speedCap = 0;
  else if (ids.has('slowed')) speedCap = 2;

  let attackPenalty = 0;
  const attackPenaltySources: string[] = [];
  if (ids.has('blinded')) { attackPenalty -= 5; attackPenaltySources.push('blinded −5'); }
  if (ids.has('prone')) { attackPenalty -= 2; attackPenaltySources.push('prone −2'); }
  if (ids.has('restrained')) { attackPenalty -= 2; attackPenaltySources.push('restrained −2'); }

  let defenseBonus = 0;
  const defenseBonusSources: string[] = [];
  if (ids.has('second-wind-defense')) { defenseBonus += 2; defenseBonusSources.push('second wind +2'); }
  if (ids.has('unconscious')) { defenseBonus -= 5; defenseBonusSources.push('unconscious −5'); }

  return { speedCap, attackPenalty, attackPenaltySources, halveDamage: ids.has('weakened'), defenseBonus, defenseBonusSources };
}

/** Effective speed under the active conditions (slowed caps at 2 only when
 *  the base speed is higher). */
export function effectiveSpeed(baseSpeed: number, math: ConditionMath): number {
  if (math.speedCap === null) return baseSpeed;
  return Math.min(baseSpeed, math.speedCap);
}
