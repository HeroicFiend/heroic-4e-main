/**
 * D&D 4e Status Conditions — complete list with mechanical effects, icons, and colors.
 * Used by the VTT for condition tracking, token ring colors, and tooltip text.
 */
import { PRINTED_MARK_PENALTY, markEffectWords } from '../utils/markWords.js';

export interface Condition4e {
  id: string;
  label: string;
  icon: string;
  color: string;   // For condition ring segment on token
  effect: string;  // Mechanical description shown in tooltips
}

export const CONDITIONS_4E: Record<string, Condition4e> = {
  blinded:     { id: 'blinded',     label: 'Blinded',     icon: '🙈', color: '#333333', effect: 'Cannot see. -5 to attack rolls. Enemies have combat advantage.' },
  dazed:       { id: 'dazed',       label: 'Dazed',       icon: '💫', color: '#c8a840', effect: 'One action per turn (standard, move, or minor). No immediate/opportunity actions. Enemies have combat advantage.' },
  deafened:    { id: 'deafened',    label: 'Deafened',    icon: '🔇', color: '#666666', effect: 'Cannot hear. -10 to Perception checks.' },
  dominated:   { id: 'dominated',   label: 'Dominated',   icon: '🎭', color: '#4444cc', effect: 'Dazed. Dominator chooses one action per turn. Cannot flank.' },
  dying:       { id: 'dying',       label: 'Dying',       icon: '💀', color: '#880000', effect: 'Unconscious; a death saving throw at the end of each turn: under 10 is a failure (3 = dead), 10–19 no change, 20+ spend a healing surge. A DC 15 Heal check stabilizes.' },
  // 0.8.351 (T-RULES): the dying creature's "stabilized" chip — First Aid's "Stabilize the Dying".
  stabilized:  { id: 'stabilized',  label: 'Stabilized',  icon: '🩹', color: '#3a7a4a', effect: 'Dying but stable: makes no death saving throws until it takes damage. Still unconscious at its current hit points until healed (any healing counts from 0).' },
  // 0.8.351 (O-TRAITS): a dying creature that stays conscious (the revenant's Unnatural Vitality) — beside "dying".
  consciousDying: { id: 'consciousDying', label: 'Conscious (dying)', icon: '👁', color: '#a05a2a', effect: 'Dying but conscious (Unnatural Vitality): dazed while the daze lasts (a "dazed" chip beside this one says so), acts on its turn, still makes a death saving throw at the end of each turn; a failed one knocks it unconscious.' },
  grabbed:     { id: 'grabbed',     label: 'Grabbed',     icon: '🤝', color: '#996633', effect: 'Immobilized until the grab ends. Escape with Acrobatics vs Reflex or Athletics vs Fortitude (move action); the grabber releases if it moves away or is prevented from sustaining.' },
  helpless:    { id: 'helpless',    label: 'Helpless',    icon: '😵', color: '#884444', effect: 'Enemies have combat advantage. Can be subject to coup de grace.' },
  immobilized: { id: 'immobilized', label: 'Immobilized', icon: '⛓',  color: '#886644', effect: 'Cannot move from current space. Can still be pushed/pulled/slid.' },
  marked:      { id: 'marked',      label: 'Marked',      icon: '🛡', color: '#4488cc', effect: markEffectWords(PRINTED_MARK_PENALTY) },
  petrified:   { id: 'petrified',   label: 'Petrified',   icon: '🪨', color: '#888888', effect: 'Turned to stone. Cannot take actions. Resist 20 to all damage. Unaware of its surroundings.' },
  prone:       { id: 'prone',       label: 'Prone',       icon: '🔽', color: '#448844', effect: '+2 to defenses vs ranged. Enemies have combat advantage for melee. Must spend move action to stand.' },
  restrained:  { id: 'restrained',  label: 'Restrained',  icon: '🔒', color: '#884400', effect: 'Cannot move. -2 to attack rolls. Enemies have combat advantage.' },
  slowed:      { id: 'slowed',      label: 'Slowed',      icon: '🐌', color: '#448888', effect: 'Speed is 2 (cannot increase). Cannot shift more than 1 square.' },
  stunned:     { id: 'stunned',     label: 'Stunned',     icon: '⭐', color: '#cc4444', effect: 'Cannot take actions. Cannot flank. Enemies have combat advantage.' },
  surprised:   { id: 'surprised',   label: 'Surprised',   icon: '❗', color: '#ccaa44', effect: 'Cannot take actions. Cannot flank. Enemies have combat advantage. Removed after first turn.' },
  unconscious: { id: 'unconscious', label: 'Unconscious', icon: '😴', color: '#444488', effect: 'Helpless. -5 to all defenses. Cannot take actions. Falls prone.' },
  weakened:    { id: 'weakened',    label: 'Weakened',    icon: '📉', color: '#888844', effect: 'Attacks deal half damage.' },
  // ── Rules Compendium completeness pass (2026-08-31): every
  // state the book can put on a creature, so the GM screen and tracker
  // speak the whole language. Attack-math states are honored by the
  // resolution pipeline; the rest are reference + table bookkeeping.
  bloodied:    { id: 'bloodied',    label: 'Bloodied',    icon: '🩸', color: '#aa2222', effect: 'At half maximum HP or below. Bloodied-gated powers apply. (The map marks this automatically from HP.)' },
  partialConcealment: { id: 'partialConcealment', label: 'Partial Concealment', icon: '🌫', color: '#7a8a99', effect: '-2 to melee and ranged attacks against it (dim light, fog, foliage).' },
  totalConcealment:   { id: 'totalConcealment',   label: 'Total Concealment',   icon: '🌁', color: '#5a6a77', effect: '-5 to melee and ranged attacks against it — the attacker can\'t see it.' },
  cover:       { id: 'cover',       label: 'Cover',       icon: '🧱', color: '#8a7a5c', effect: '-2 to attacks against it (obstacle between attacker and target).' },
  superiorCover: { id: 'superiorCover', label: 'Superior Cover', icon: '🏰', color: '#6a5c44', effect: '-5 to attacks against it (attacking through a window, arrow slit, portcullis).' },
  grantingAdvantage: { id: 'grantingAdvantage', label: 'Granting Combat Adv.', icon: '🎯', color: '#cc7744', effect: 'Enemies have combat advantage against it (+2 to attack rolls).' },
  insubstantial: { id: 'insubstantial', label: 'Insubstantial', icon: '👻', color: '#88aacc', effect: 'Takes half damage from all attacks.' },
  invisible:   { id: 'invisible',   label: 'Invisible',   icon: '🫥', color: '#99aabb', effect: 'Total concealment: -5 to attacks against it. Has combat advantage against creatures that can\'t see it.' },
  hidden:      { id: 'hidden',      label: 'Hidden',      icon: '🥷', color: '#556677', effect: 'Unseen AND unheard by the target — attack from hiding for combat advantage; attacking reveals you.' },
  flying:      { id: 'flying',      label: 'Flying',      icon: '🕊', color: '#66aacc', effect: 'Airborne at the listed altitude. Knocked prone while flying = fall.' },
  burrowing:   { id: 'burrowing',   label: 'Burrowing',   icon: '⛏', color: '#996f44', effect: 'Moving through earth at burrow speed. No opportunity attacks from creatures on the surface.' },
  mounted:     { id: 'mounted',     label: 'Mounted',     icon: '🐎', color: '#7a6644', effect: 'Riding a mount — you share its space and act on your initiative.' },
  squeezing:   { id: 'squeezing',   label: 'Squeezing',   icon: '🚪', color: '#778866', effect: 'Half speed through a too-small space. -5 to attack rolls and grants combat advantage.' },
  running:     { id: 'running',     label: 'Running',     icon: '🏃', color: '#88aa66', effect: 'Move speed +2. -5 to attack rolls and grants combat advantage until the start of your next turn.' },
  charging:    { id: 'charging',    label: 'Charging',    icon: '🐂', color: '#aa8844', effect: '+1 to the charge attack (basic melee or bull rush). No further actions after the charge this turn.' },
  dead:        { id: 'dead',        label: 'Dead',        icon: '⚰', color: '#333344', effect: 'Failed three death saves or hit negative bloodied value. A ritual may yet help.' },
  removedFromPlay: { id: 'removedFromPlay', label: 'Removed from Play', icon: '🌀', color: '#8866aa', effect: 'Not on the battlefield — can\'t act, be targeted, or take damage until returned.' },
  // 0.8.354 (25U2YC6U / aYXnKVD8): what Astral Seal and Phantasmal Assault leave on their target.
  powerDefPenalty: { id: 'powerDefPenalty', label: 'Defense Penalty', icon: '🔻', color: '#b0563c', effect: 'A power-given penalty to one or more defenses — attacks against it compare against the lowered value automatically.' },
  noOpportunityAttacks: { id: 'noOpportunityAttacks', label: 'No Opportunity Attacks', icon: '🚫', color: '#8a6a9a', effect: 'Cannot make opportunity attacks — moving away from it draws no warning.' },
  allyHitHeal: { id: 'allyHitHeal', label: 'Sealed (ally heals)', icon: '✨', color: '#d4b04a', effect: 'The next ally of the one who placed it to hit this creature regains hit points (the amount is in the source line); then it is spent.' },
  powerDefBonus: { id: 'powerDefBonus', label: 'Defense Bonus', icon: '💠', color: '#5b9bd5', effect: 'A power-granted bonus to one or more defenses — incoming attacks compare against the raised value automatically.' },
  quarry:      { id: 'quarry',      label: 'Quarry',      icon: '🏹', color: '#5c8a4a', effect: 'Designated by a hunter (source) — their hits deal extra damage once per round. Lasts until re-designated or the encounter ends.' },
  curse:       { id: 'curse',       label: 'Cursed',      icon: '👁', color: '#8855aa', effect: 'Cursed by a warlock (source) — their hits deal extra curse damage once per turn. Lasts until re-cursed or the encounter ends.' },
  oath:        { id: 'oath',        label: 'Oath of Enmity', icon: '⚔', color: '#b08040', effect: 'Sworn against by an avenger (source) — they roll twice and take the higher result on melee attacks against this target while no other enemy is adjacent to them.' },
};

/** All condition IDs for iteration. */
export const CONDITION_IDS = Object.keys(CONDITIONS_4E);

/** 0.8.354: states only a power's own rider places — each carries a number (the penalty, the hit points) a bare toggle
 *  cannot give, so the by-hand condition pickers leave them out; the legend and a token's own list still show them. */
export const POWER_PLACED_CONDITIONS: ReadonlySet<string> = new Set(['allyHitHeal', 'powerDefPenalty']);

/** Designations — "this one is mine" marks a striker/avenger lays on a
 *  single target (Hunter's Quarry, Warlock's Curse, Oath of Enmity). They
 *  ride the condition system so the token badge draws for the whole table,
 *  but unlike ordinary conditions the SOURCE is the point: the table needs
 *  to read "whose quarry" at a glance (HXuKlEPn). `phrase`
 *  renders that attribution; `dice` marks the ones whose designator gets a
 *  tier-scaling d6 rider on their hits. */
export const DESIGNATION_CONDITIONS: Record<string, {
  phrase: (source: string) => string;
  dice: boolean;
}> = {
  quarry: { phrase: s => `Quarry of ${s}`, dice: true },
  curse:  { phrase: s => `Cursed by ${s}`, dice: true },
  oath:   { phrase: s => `Sworn against by ${s}`, dice: false },
};

/** The table-frequency subset for quick-toggle grids (initiative rows,
 *  monster panel). One canonical order everywhere — the per-surface copies
 *  had drifted ('marked' on one, 'weakened' on another, 2026-08-04 vocab
 *  unification). 'bloodied' rides along: derived from HP in most flows but
 *  DMs still hand-toggle it on ad-hoc tokens. */
export const QUICK_CONDITION_IDS = [
  'dazed', 'prone', 'slowed', 'stunned', 'immobilized', 'weakened', 'marked', 'bloodied',
] as const;

/** Duration types for conditions.
 *
 *  0.8.363 (JzXmCCTn): `none` — no set end; the condition stays until someone removes it (prone until the
 *  creature stands, a grab until it escapes, a table ruling). Every condition added by hand used to be written as
 *  `saveEnds`, because the model had no way to say "it is just there".
 *
 *  The two turn kinds are tied to ONE creature's turn (PHB 278 / RC 226, "Until the Start/End of Someone's Next Turn:
 *  The effect ends when a specific creature's next turn starts or ends"): `whose` is that creature's token id, or
 *  'self' for the creature that has the condition. `whoseName` is its name when the condition was laid, so the words
 *  still read after that creature has left the map. `count` on the end kind is the round in which the condition was
 *  laid DURING that creature's own turn — it lives through that turn's end and ends at the end of the next one. */
export type ConditionDuration =
  | { type: 'none' }
  | { type: 'saveEnds' }
  | { type: 'untilEndOfNextTurn'; whose: string; whoseName?: string; count?: number }
  | { type: 'untilStartOfNextTurn'; whose: string; whoseName?: string }
  | { type: 'rounds'; count: number }
  | { type: 'encounter' }
  | { type: 'stance' };

/** The id prefix of a custom effect the table writes in its own words (0.8.363, 6xzbnASO). */
export const CUSTOM_CONDITION_PREFIX = 'custom:';

/** Active condition instance on a token (condition + duration + source). */
export interface ActiveCondition {
  conditionId: string;
  duration: ConditionDuration;
  /** Who applied this condition (marker name for 'marked', caster name for others). */
  source: string;
  /** For 'marked': the marking character's name for display. */
  markerName?: string;
  /** 0.8.366: for 'marked', the penalty when the marker's is not the printed 2 (utils/markPenalty). */
  markPenalty?: number;
  /** A custom effect's own short name (its id starts with CUSTOM_CONDITION_PREFIX). */
  label?: string;
  /** A custom effect's optional note ("–2 to attacks against Wharton"). */
  note?: string;
}
