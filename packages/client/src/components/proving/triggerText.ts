/**
 * Trigger words for the banner (Session F): the engine's `TriggerWhen`
 * keys read as table talk ("you are attacked", "an ally is hit"), and an
 * option's action cost reads as the rule it spends.
 */
import type { TriggerDef, TriggerWhen, WindowOption, WindowRollAnswer } from '@heroic4e/shared/combat/types.js';

const WHEN: Partial<Record<TriggerWhen, string>> = {
  attacked: 'You are being attacked',
  hit: 'You hit',
  missed: 'You missed',
  madeAttackRoll: 'You rolled an attack',
  crit: 'You scored a critical hit',
  bloodied: 'You are bloodied',
  firstBloodied: 'You are bloodied for the first time',
  allyHit: 'An ally is hit',
  allyAttacked: 'An ally is being attacked',
  allyMissed: 'An attack missed an ally',
  allyBloodiesEnemy: 'An ally bloodied an enemy',
  enemyMovesAdjacent: 'An enemy moves next to you',
  enemyLeavesAdjacent: 'An enemy leaves your side',
  enemyEndsAdjacent: 'An enemy ends its move next to you',
  enemyStandsAdjacent: 'An enemy stands next to you',
  enemyShiftsFrom: 'An enemy shifts away from you',
  markedEnemyShifts: 'The enemy you marked shifts',
  markedEnemyAttacksOther: 'The enemy you marked attacks someone else',
  enemyAttacksOther: 'An enemy attacks someone other than you',
  attackMade: 'An enemy made an attack',
  enemyProvokes: 'An enemy provokes an opportunity attack from you',
  hitOnlyOne: 'Your attack hits only one of its targets',
  markedEnemyMoves: 'The enemy you marked moves',
  startOfTurn: 'Your turn starts',
  endOfTurn: 'Your turn ends',
  takesDamage: 'You take damage',
  drops: 'You drop to 0 hit points',
  allyDrops: 'An ally drops',
  enemyDrops: 'An enemy drops',
  // 0.8.331: the one drop event every drop fires (`creatureDrops`).
  creatureDrops: 'A creature drops',
  entersAura: 'Something enters your aura',
  entersZone: 'Something enters your zone',
  enemyMissesMe: 'An enemy missed you',
  targetedByRanged: 'A ranged attack targets you',
  allyUsesPower: 'An ally uses a power',
  enemyMovesWithinAura: 'An enemy moves inside your aura',
  selfKills: 'You drop an enemy',
  afterAttack: 'An attack against you resolved',
  startOfEncounter: 'The fight begins',
  moved: 'A creature finished moving',
  doorOpened: 'A door opened',
  saveEndsApplied: 'An effect a save can end lands on you',
  // Update 1 (S2b): the feature trigger vocabulary.
  spendActionPoint: 'An action point is spent',
  usedPower: 'A power is used',
  usedSecondWind: 'Second wind is used',
  saveSucceeded: 'A saving throw succeeded',
  saveFailed: 'A saving throw failed',
  skillCheckFailed: 'A skill check failed',
  conditionApplied: 'A condition lands',
  forcedMoved: 'You are pushed, pulled or slid',
  allyHits: 'An ally hits',
  allyMisses: 'An ally misses',
  bloodiesEnemy: 'You bloodied an enemy',
  charged: 'You charged',
  // 0.8.342 (Pitted Flowstone): a shift that enters an enemy's space.
  movedThroughEnemy: "You moved into an enemy's space",
};

/** 0.8.342: `otherName` — the creature the event is about, when the window names it ("You moved into the orc's space":
 *  a shift through two enemies offers Pitted Flowstone's acid once per enemy, and each window must say which). */
export function describeTrigger(when: TriggerWhen | string, otherName?: string, move?: { phase?: 'interrupt' | 'reaction'; moveMoment?: 'end' | 'arrival'; moverName?: string }): string {
  if (when === 'movedThroughEnemy' && otherName) return `You moved into ${otherName}'s space.`;
  // 0.8.351 (O-SIGHT-OA): a move's interrupt window names the mover and says its move waits for the answer.
  const mv = move?.moverName ? moveWindowWords({ trigger: when, phase: move.phase, moveMoment: move.moveMoment, moverName: move.moverName }) : null;
  if (mv) return mv;
  return WHEN[when as TriggerWhen] ?? `Trigger: ${String(when).replace(/([A-Z])/g, ' $1').toLowerCase()}`;
}

/**
 * 0.8.351 (O-SIGHT-OA): an INTERRUPT window a move opened — a step of a walk, the end of a move, a teleport's arrival —
 * names the mover and says that its move is waiting for the answer (the engine parks the walk on the window). Null for
 * every other window (the caller keeps `describeTrigger`).
 */
export function moveWindowWords(d: { trigger: TriggerWhen | string; phase?: 'interrupt' | 'reaction'; moveMoment?: 'end' | 'arrival'; moverName: string }): string | null {
  if (d.phase !== 'interrupt') return null;
  const who = d.moverName;
  const waits = d.moveMoment === 'arrival' ? 'its teleport waits for your answer.' : 'its move waits for your answer.';
  if (d.moveMoment === 'arrival') return `${who} teleports${d.trigger === 'enemyMovesAdjacent' || d.trigger === 'enemyEndsAdjacent' ? ' next to you' : ''} — ${waits}`;
  switch (d.trigger) {
    case 'enemyMovesAdjacent': return `${who} moves next to you — ${waits}`;
    case 'enemyLeavesAdjacent': return `${who} is about to leave your side — ${waits}`;
    case 'markedEnemyMoves': return `${who}, marked by you, is about to move — ${waits}`;
    case 'enemyEndsAdjacent': return `${who} ends its move next to you — ${waits}`;
    case 'moved': return d.moveMoment === 'end' ? `${who} ends its move — ${waits}` : `${who} is about to move — ${waits}`;
    default: return null;
  }
}

/**
 * 0.8.330 (lane pn-damage-interrupts): what an option in a roll window does to the roll, in table words — "+4", "+1d6",
 * "Reroll", "Reroll +2", "Roll twice", "Succeeds", "Counts as a 20". Null when the engine did not say (an older window,
 * or a card that does something else). The attack roll's window used to call every answer a reroll — "Reroll: Heroic
 * Effort" for a +4 to the same die.
 */
export function rollAnswerWords(a: WindowRollAnswer | undefined): string | null {
  if (!a) return null;
  if (a.succeed) return a.as20 ? 'Counts as a 20' : 'Succeeds';
  // 0.8.348 (D-REROLL): the attacker's hit window — the damage dice rolled again before they land.
  // 0.8.351 (O-REROLL-B): a partial reroll names its dice — "Reroll one damage die", "Reroll the low damage dice",
  // "Reroll damage dice showing 2 or less".
  if (a.rerollDamage) {
    // 0.8.353 (O-REROLL-C): "up to N damage dice" (Staff of Fiery Might) and the exploding die (Vorpal Weapon).
    if (a.rerollDice === 'max') return 'Roll the dice at their maximum again and add them';
    const dice = a.rerollDice === 'one' ? 'one damage die' : a.rerollDice === 'each' ? 'the low damage dice' : a.rerollDice === 'atMost' ? `damage dice showing ${a.rerollAtMost ?? 1} or less`
      : a.rerollDice === 'upTo' ? `up to ${a.rerollCount ?? 1} damage ${(a.rerollCount ?? 1) === 1 ? 'die' : 'dice'}` : 'damage';
    return `Reroll ${dice}${a.rerollDamage === 'higher' ? ', keep the better' : ''}`;
  }
  const plus = [a.add ? `+${a.add}` : null, a.addDice ? `+${a.addDice}` : null].filter((x): x is string => !!x).join(' ');
  if (a.reroll) return plus ? `Reroll ${plus}` : 'Reroll';
  if (a.rollTwice) return 'Roll twice';
  return plus || null;
}

/**
 * 0.8.351 (O-GRAMMAR-C item 2): what a window's cards leave by hand, said BEFORE the seat takes one — " By hand if you take
 * Laugh it Off: you can make a saving throw." (`WindowOption.byHand`, the card's trigger body read only in part). Before,
 * the rest was said only once the card had been taken and its use spent. Empty when every card reads whole.
 */
export function byHandWords(options: Array<Pick<WindowOption, 'label' | 'byHand' | 'augment'>>): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const o of options) {
    if (!o.byHand?.length || o.augment) continue;
    const name = o.label.replace(/ — augment \d+.*$/, '');
    if (seen.has(name)) continue;
    seen.add(name);
    parts.push(`${name}: ${o.byHand.map(n => n.trim().replace(/[.]+$/, '')).join('; ')}`);
  }
  return parts.length ? ` By hand if you take ${parts.join('. ')}.` : '';
}

/** 0.8.351 (O-GRAMMAR-C item 2): a seat's card window (reaction, attack roll, attack hit) with its by-hand words appended to
 *  the banner's sub-line; any other beat unchanged. */
export function withByHandWords<T extends { sub?: string | null; decision?: unknown } | null>(beat: T): T {
  const d = beat?.decision as { kind?: string; options?: WindowOption[] } | undefined;
  if (!beat || !d || !['reaction', 'attackRoll', 'attackHit'].includes(d.kind ?? '') || !d.options?.length) return beat;
  const words = byHandWords(d.options);
  return words ? { ...beat, sub: `${beat.sub ?? ''}${words}` } : beat;
}

/** The roll window's button: "+4: Heroic Effort", "Reroll: Elven Accuracy"; a card the engine says nothing about reads
 *  `fallback` ("Use: …"). */
export function rollOptionLabel(o: WindowOption, fallback = 'Use'): string {
  return `${rollAnswerWords(o.answer) ?? fallback}: ${o.label}`;
}

/** 0.8.330: the banner of a failed-save window (`saveRoll` on the decision) — whose saving throw, the roll, what each
 *  card does to it ("Reroll +2: Tymora's Luck", "Succeeds: Body over Mind"). */
export function failedSaveBanner(
  d: { options: WindowOption[]; saveRoll?: { natural: number; total: number; against: string; death?: boolean }; declineLabel?: string },
  saver: string,
): { title: string; sub: string; options: Array<{ key: string; label: string; hint?: string; primary?: boolean }> } {
  const s = d.saveRoll;
  const what = s?.death ? 'death saving throw' : 'saving throw';
  const whose = /^your$/i.test(saver) ? 'Your' : `${saver}'s`;
  const one = d.options.length === 1 ? d.options[0] : null;
  const ask = one ? `${rollAnswerWords(one.answer) ?? 'Use'} with ${one.label}?` : 'Use one of these?';
  return {
    title: s ? `${whose} ${what}: ${s.natural} (total ${s.total}) fails as it stands` : `${whose} ${what} fails as it stands`,
    sub: `${s && !s.death ? `Against ${s.against}. ` : ''}${ask}`,
    options: [
      ...d.options.map(o => ({ key: o.powerId, label: rollOptionLabel(o), hint: describeActionCost(o.actionCost), primary: true })),
      { key: 'decline', label: d.declineLabel ?? 'Let it fail' },
    ],
  };
}

/** 0.8.353 (O-REROLL-D): the banner of a failed-check window (`checkRoll` on the decision) — whose check, the roll against
 *  its DC, what each card does to it ("Reroll +2: Problem Solver"). The check's command waits for the answer. */
export function failedCheckBanner(
  d: { options: WindowOption[]; checkRoll?: { skill: string; natural: number; total: number; dc: number; purpose?: string }; declineLabel?: string },
  checker: string,
): { title: string; sub: string; options: Array<{ key: string; label: string; hint?: string; primary?: boolean }> } {
  const c = d.checkRoll;
  const whose = /^your$/i.test(checker) ? 'Your' : `${checker}'s`;
  const one = d.options.length === 1 ? d.options[0] : null;
  const ask = one ? `${rollAnswerWords(one.answer) ?? 'Use'} with ${one.label}?` : 'Use one of these?';
  return {
    title: c ? `${whose} ${c.skill} check: ${c.natural} (total ${c.total}) vs DC ${c.dc} fails as it stands` : `${whose} skill check fails as it stands`,
    sub: `${c?.purpose ? `For ${c.purpose}. ` : ''}${ask}`,
    options: [
      ...d.options.map(o => ({ key: o.powerId, label: rollOptionLabel(o), hint: describeActionCost(o.actionCost), primary: true })),
      { key: 'decline', label: d.declineLabel ?? 'Let it fail' },
    ],
  };
}

export function describeActionCost(cost: TriggerDef['actionCost']): string {
  switch (cost) {
    case 'immediateInterrupt': return 'Immediate interrupt — resolves before the trigger (one immediate per round)';
    case 'immediateReaction': return 'Immediate reaction — resolves after the trigger (one immediate per round)';
    case 'opportunity': return 'Opportunity action';
    case 'free': return 'Free action';
    default: return 'No action';
  }
}

/** The decline word `effectText` gives an OFFERED designation ("whenever you hit an enemy …, you can mark the enemy" —
 *  Mark of the Vigilante, 0.8.330). The window's one option is the stance card itself. */
export const MARK_OFFER_DECLINE = 'Do not mark';

/**
 * 0.8.348 (P-PRINT; 0.8.330 — "a bit confused by the interface regarding mark of the vigilante"): the offered
 * mark's banner named the CARD and never the creature — "Merry Sara's no action: Mark of the Vigilante … Press Mark of
 * the Vigilante to use it" — on a card whose own target is the hero (a Personal stance), so it read as marking herself.
 * It now asks about the enemy the hit struck (the window's `otherId`): "Mark the ruffian?", a button "Mark the ruffian",
 * and says where the mark comes from and how long it lasts. Null for every other window (the caller keeps its banner).
 */
export function markOfferBanner(
  d: { trigger: TriggerWhen; options: WindowOption[]; declineLabel?: string; otherId?: string },
  seatName: string | null,
  nameOf: (id: string) => string,
): { title: string; sub: string; options: Array<{ key: string; label: string; hint?: string; primary?: boolean }> } | null {
  if (d.declineLabel !== MARK_OFFER_DECLINE || !d.otherId || d.options.length !== 1) return null;
  const o = d.options[0];
  const foe = nameOf(d.otherId);
  const who = seatName ? `${seatName}: ` : '';
  return {
    title: `${who}mark ${foe}?`,
    sub: `You hit ${foe}. ${o.label} lets you mark the enemy you hit until the end of your next turn (no action; a mark from anyone else on it ends). The mark goes on ${foe}, never on you.`,
    options: [
      { key: o.powerId, label: `Mark ${foe}`, hint: `${o.label} — ${describeActionCost(o.actionCost)}`, primary: true },
      { key: 'decline', label: MARK_OFFER_DECLINE },
    ],
  };
}
