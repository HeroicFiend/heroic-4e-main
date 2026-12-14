/**
 * Update 2 (W1-FIGHT, W1-STEPS): the words and the small decisions of "Start a fight" and the three-step strip.
 * Pure; tested in tests/unit/u2-start-fight.test.ts.
 */
const n = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;

/** "On this map: 4 characters, 5 monsters with a stat block, 1 ally and 2 tokens without one." */
export function fightReadinessLine(r: { heroes: number; monsters: number; allies: number }, plainTokens = 0): string {
  const parts = [
    n(r.heroes, 'character'),
    `${n(r.monsters, 'monster')} with a stat block`,
    ...(r.allies > 0 ? [n(r.allies, 'ally', 'allies')] : []),
  ];
  const head = parts.length > 2 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts.join(' and ');
  const plain = plainTokens > 0 ? ` (and ${n(plainTokens, 'token')} without a stat block, which only a fight by hand can track)` : '';
  return `On this map: ${head}${plain}.`;
}

/**
 * Update 2 (C2): what a fight the table runs does NOT do, said where the fight starts. (The Encounters panel's old
 * hint listed three things that had been built two releases before — fog from the seats' sight, a by-hand monster's
 * reactions, other floors — and not the ones below.) Each line is held to the code by tests/unit/u2-table-rules.test.ts.
 */
export const TABLE_RULES_LIMITS: readonly string[] = [
  'Traps and hazards on the map are not run. Roll those yourself; hit points and conditions can be set by hand at any time.',
  'A power the table cannot read yet says "Not automated" beside the powers. Use it, then apply what it does by hand.',
  'A token without a stat block stays out of the fight. It can still be moved and marked.',
];

export type TableStep = 'map' | 'creatures' | 'start';

export interface TableStepsFacts {
  hasMap: boolean;
  heroes: number;
  /** Monsters and other non-party creatures on the map. */
  others: number;
  fightOn: boolean;
}

/**
 * The three steps of a new table and which one is next. A step is done when its thing exists: a map is loaded; at
 * least one character AND one other creature stand on it; a fight is running. `next` is the first step not done
 * (null when all three are).
 */
export function tableSteps(f: TableStepsFacts): { done: Record<TableStep, boolean>; next: TableStep | null } {
  const done: Record<TableStep, boolean> = {
    map: f.hasMap,
    creatures: f.hasMap && f.heroes > 0 && f.others > 0,
    start: f.fightOn,
  };
  const next: TableStep | null = !done.map ? 'map' : !done.creatures ? 'creatures' : !done.start ? 'start' : null;
  return { done, next };
}

/** What the Creatures step still wants, in words. */
export function creaturesHint(f: Pick<TableStepsFacts, 'heroes' | 'others'>): string {
  if (f.heroes === 0 && f.others === 0) return 'Add the party and the monsters';
  if (f.heroes === 0) return 'Add the party';
  if (f.others === 0) return 'Add the monsters';
  return `${n(f.heroes, 'character')}, ${n(f.others, 'other creature')}`;
}

/** Where the strip's "hide" is remembered, per campaign. */
export const tableStepsKey = (campaignId: string): string => `heroic4e_table_steps_hidden:${campaignId}`;
