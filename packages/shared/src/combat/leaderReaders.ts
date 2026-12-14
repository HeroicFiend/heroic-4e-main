/**
 * 0.8.348 — lane D-LEADERS (the leader, rogue and warlord sentences the 0.8.331 lanes left noted).
 *
 * Readers kept out of the big grammar files: each is called from one place in effectText.ts / compileFeature.ts with a
 * minimal edit, so the other engine lanes' hunks in those files stay mergeable. Every reader is pinned by
 * packages/shared/tests/combat/d-leaders-1103-*.test.ts against the prod text it was written from.
 */
import type { AuraDef, Effect, EffectWho, TriggerDef } from './types.js';

// ── The action point's attack (Torpid Action, Breaching Action, Ghostwalker's Action) ──────────────────────────────

/**
 * Torpid Action: "each enemy within 3 squares of you is slowed until the end of your next turn". The condition reader's
 * subject capture stops at a digit, so the subject it saw was "squares of you" — nobody — and the clause landed on the
 * user (a trait's default) or on the target (a power's). Given the match's start and its captured subject, returns the
 * whole within-N subject when the words before the match are "<each|one|…> <enemy|ally|creature> within <N>", else null.
 */
export function withinSubjectBefore(clause: string, start: number, captured: string): string | null {
  if (!/^\s*squares?\s+of\s+(?:you|the target|it)\b/i.test(captured)) return null;
  const m = /\b((?:each|every|all|any|an|one|a)\s+(?:of your\s+)?(?:bloodied\s+)?(?:all(?:y|ies)|enem(?:y|ies)|creatures?)\s+within\s+\d+\s*)$/i.exec(clause.slice(0, start));
  return m ? `${m[1].trimEnd()} ${captured.trim()}` : null;
}

/** Subjects that ARE the creature an attack hit (or the attack's targets) — an answer on them is per creature hit. */
const HIT_CREATURE_WHO = new Set<string>(['target', 'eachTarget', 'eachTargetEnemy', 'triggering', 'primaryTarget']);

/**
 * "When you spend an action point to make an attack and the attack hits, EACH ENEMY WITHIN 3 SQUARES OF YOU is slowed"
 * (Torpid Action), "… EACH ENEMY YOU HAVE MARKED takes damage" (Breaching Action): the answer is about creatures other
 * than the ones hit, so it answers the attack once, not once per creature hit (a close burst that hit three enemies had
 * slowed everyone three times and dealt the breach damage three times). Same rule as Firewind Blade's "one or more
 * targets" head (0.8.325), applied to the action point's own attack.
 */
export function apAttackAnswersOnce(when: TriggerDef['when'] | null | undefined, filter: NonNullable<TriggerDef['filter']>, effects: Effect[]): boolean {
  if (when !== 'hit' || !filter.apAttack || filter.oncePerAttack) return false;
  return effects.length > 0 && effects.every(e => {
    const w = (e as { who?: EffectWho }).who;
    return !!w && !HIT_CREATURE_WHO.has(w);
  });
}

/**
 * Ghostwalker's Action: "When you spend an action point to make an attack, any enemy GRANTING COMBAT ADVANTAGE TO YOU
 * that is hit by that attack is weakened …". The qualifier is the hit's own combat advantage (`TriggerFilter.requiresCA`,
 * read off the hit event's `ca`), so it comes off the subject before the clause grammar reads the body (which had noted
 * it and weakened every creature hit). Only on an action-point head.
 */
export function stripApCaQualifier(head: { when: TriggerDef['when']; filter?: TriggerDef['filter'] } | null | undefined, body: string): { body: string; requiresCA: boolean } {
  const ap = !!head && (head.when === 'spendActionPoint' || !!head.filter?.apAttack || !!head.filter?.apSpentOn);
  if (!ap) return { body, requiresCA: false };
  const re = /\b(any|each|every|the)\s+(enem(?:y|ies)|targets?|creatures?)\s+(?:(?:that|who)\s+(?:is|are)\s+)?(?:granting|that grants?|who grants?)\s+combat advantage to you\b/i;
  if (!re.test(body)) return { body, requiresCA: false };
  return { body: body.replace(re, '$1 $2'), requiresCA: true };
}

// ── Glued manual scopes (Swift Foot, Level 10 Elderboy Feature, Predator's Burst) ────────────────────────────────────

/** "a +1 bonus to AC AND TO Reflex against opportunity attacks" (Swift Foot) — one defense list; the repeated "to" had cut
 *  Reflex off into the scope ("to Reflex against opportunity attacks" became a hand switch and Reflex got nothing). */
export function joinDefenseList(s: string): string {
  return s.replace(/\b(ac|armor class|fortitude|reflex|will)\s+and\s+to\s+(?=(?:ac|armor class|fortitude|reflex|will)\b)/gi, '$1 and ');
}

/**
 * A closing scope shared across a list of bonuses (0.8.305, Enraged Boar Form) is never lent to a SPEED or INITIATIVE
 * bonus when it speaks of attacks: "a +1 bonus to speed and a +1 bonus to AC and to Reflex against opportunity attacks"
 * (Swift Foot), "a +1 power bonus to initiative checks and a +2 power bonus to all defenses against allies' attacks"
 * (Level 10 Elderboy Feature), "a +2 bonus to speed and a +1 bonus to the damage rolls of the charge attack" (Predator's
 * Burst). Speed and initiative are never rolled against an attack, so the scope is the last bonus's alone.
 */
export function lendsSharedScope(objects: ReadonlyArray<{ applies: string }>, scope: string): boolean {
  // 0.8.353 (O-GRAMMAR-E item 5 — Swift Rider: "a +1 feat bonus to your speed and a +2 feat bonus to the speed OF ANY MOUNT YOU ARE
  // RIDING"): an "of …" tail names whose the last object is (another creature's speed), never a condition the others share.
  if (/^(?:,\s*)?of\b/i.test(scope.trim())) return false;
  if (!/\battacks?\b/i.test(scope)) return true;
  return !(objects.length > 0 && objects.every(o => o.applies === 'speed' || o.applies === 'initiative'));
}

// ── Strength in Numbers (Gatekeeper of the Golden Palace) ───────────────────────────────────────────────────────────

/**
 * "You and any ally adjacent to you gain a bonus to saving throws equal to the number of allies adjacent to you." — a
 * radius-1 aura on the owner (the owner inside it, as `zoneSaveBonusFor` already counts an ally aura's owner) whose save
 * bonus is counted when the save is rolled: the allies adjacent to the OWNER (`ZoneEffects.saveBonusPer`). Returns null
 * for any other sentence.
 */
export function countedSaveAura(sentence: string, source: string): AuraDef | null {
  const s = sentence.replace(/\s+/g, ' ').trim().replace(/[.]+$/, '');
  if (!/^you and (?:any|each|every) all(?:y|ies) adjacent to you gains? an? bonus to saving throws equal to the number of (?:your )?allies adjacent to you$/i.test(s)) return null;
  return { id: `${source.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-aura`, label: source, radius: 1, effects: { filter: 'ally', saveBonusPer: 'ownerAdjacentAllies' }, occupancyKind: 'standing', text: sentence };
}

// ── Lend Health; Shared Healing (feat); Improved Resources ──────────────────────────────────────────────────────────

/**
 * Lend Health: "Whenever you use a power that allows an ally to spend a healing surge or regain hit points as if he or she
 * had spent a healing surge, that ally can use your healing surge value to determine the number of hit points regained."
 * A standing flag on the owner (`lendHealth`) that the heal reads: an ally healed by a surge (spent or "as if") through
 * the owner's effect uses the higher of the two surge values (the ally's choice; the higher is always the better one).
 */
export function lendHealthFlag(sentence: string): boolean {
  const s = sentence.replace(/\s+/g, ' ').trim();
  return /^when(?:ever)? you use a power that allows an ally to spend a healing surge(?: or regain hit points as if (?:he or she|it|they) (?:had|has) spent a healing surge)?, (?:that|the) ally can use your healing surge value to determine the (?:number of )?hit points (?:it |he or she )?regain(?:s|ed)?\.?$/i.test(s);
}

/**
 * Shared Healing (feat): "… you can instead have that ally regain hit points as if he or she had spent a healing surge,
 * and you or another willing ally within 5 squares of you spends the healing surge instead." Read as the user paying
 * (the ally's surge comes back, the user's goes), offered like Chauntea's Comfort; another willing ally paying is the
 * table's call and is said (the engine has no "willing" answer from a third creature).
 */
export function sharedHealingTrigger(sentence: string, label: string, feature: string): { trigger: TriggerDef; note: string; automated?: boolean } | null {
  // A whole-sentence reader: the head's comma is followed by "…, and you or another willing ally …", which the feature
  // compiler's head splitter takes for a list and never splits.
  const s = sentence.replace(/\s+/g, ' ').trim().replace(/[.]+$/, '');
  const m = /^when(?:ever)? you use a power that allows an ally to spend a healing surge(?: to regain hit points)?, you (?:can|may) instead have (?:that|the) ally regain hit points as if (?:he or she|it|they) (?:had|has) spent a healing surge, and you or another willing ally within (\d+) squares of you spends? (?:the|that) healing surge instead$/i.exec(s);
  if (!m) return null;
  // 0.8.351 (O-LEADERS): "you OR ANOTHER WILLING ALLY within 5 squares of you spends the healing surge instead" — the
  // payer is picked (you first: every automatic path pays it yourself, as before), and an ally payer's own seat is asked
  // (the consent window, `choose.consent`; your own seat already said yes). The payer loses a surge and the healed ally
  // regains the one it spent (`loseSurge.transferTo`) — only when the payer really had one.
  const payer = `oneAllyOrSelfWithin${m[1]}` as EffectWho;
  return {
    trigger: {
      when: 'spentHealingSurge', who: 'ally', filter: { causedByMe: true },
      then: { effects: [{ kind: 'choose', who: payer, then: [{
        kind: 'choose', who: payer, decider: 'subject', consent: true, then: [],
        options: [
          { label: 'Pay the healing surge', then: [{ kind: 'loseSurge', who: payer, transferTo: 'triggeringAlly' }] },
          { label: 'Decline (the ally spends its own surge)', then: [] },
        ],
      }] }] },
      actionCost: 'none', auto: false, offer: true, offerDeclineLabel: 'The ally spends its own surge', label, feature,
    },
    note: `you or a willing ally within ${m[1]} squares pays the surge (an ally payer is asked at its own seat); the payer's surge is lost rather than spent`,
    automated: true,
  };
}

/** Improved Resources: "Add 2 to the damage bonus AND THE TEMPORARY HIT POINTS granted by your Resourceful Presence" —
 *  the nouns a granted modifier carries are read; the others are named so the line can say them. */
export function unreadGrantedNouns(nouns: string[], known: Readonly<Record<string, unknown>>): string[] {
  return nouns.filter(n => !known[n]);
}

// ── An ally's own choice and an ally's own move (the ally's seat) ───────────────────────────────────────────────────

/** "That ally can A or B", "the triggering ally can …": the branch is the ALLY's to take (its owner's seat), not the
 *  acting creature's (`choose.decider 'subject'`). */
export function allyDecidesBranch(who: EffectWho): boolean {
  // "the triggering ally" reads as `triggering` (the creature the event is about) — on this reader's subject list it is
  // always an ally.
  return who === 'ally' || who === 'triggeringAlly' || who === 'triggering';
}

/** Fey Command: "When an ally you can see spends an action point to make an attack, the ally can teleport 1 square before
 *  or after the attack." — on an ally's action-point head "the ally" is the ally that spent it (`triggeringAlly`), not a
 *  fresh pick among the owner's allies. Rebinds the move effects in place; returns how many it rebound. */
export function rebindApAllyMovers(effects: Effect[]): number {
  let n = 0;
  for (const e of effects) {
    if ((e.kind === 'teleport' || e.kind === 'shift' || e.kind === 'move') && e.who === 'ally') { (e as { who: EffectWho }).who = 'triggeringAlly'; n += 1; }
  }
  return n;
}

// ── Never Again (Ceaseless Guardian) ────────────────────────────────────────────────────────────────────────────────

/**
 * Never Again: "Trigger: You or an ally in the burst dies. Effect: You spend one or two healing surges but do not regain
 * hit points for spending these healing surges. The target does not die, and the target regains hit points equal to his
 * or her surge value for each healing surge you spent as a part of this power." (Close burst 5, No Action, At-Will).
 * The grammar had read the trigger as an ally's death AFTER it landed and the effect as the user's own surge heal (the
 * guardian healed himself, the ally stayed dead). Read as a standing death ward on the card (`preventsDeath`), judged
 * where a death is about to land; the card's trigger and effect lines are taken over. Returns the card unchanged for any
 * other text.
 */
export function readPreventsDeath<T extends { def: { trigger?: unknown; effect: unknown[]; preventsDeath?: { range: number; maxSurges: number }; notAutomated?: string[] }; notAutomated: string[] }>(
  compiled: T, input: { triggerLine?: string | null; effectLine?: string | null; attackType?: string | null; rangeLine?: string | null },
): T {
  const trig = (input.triggerLine ?? '').replace(/\s+/g, ' ').trim().replace(/[.]+$/, '');
  const eff = (input.effectLine ?? '').replace(/\s+/g, ' ').trim();
  const m = /^you or an ally (?:in the burst|within (\d+) squares of you) dies$/i.exec(trig);
  if (!m) return compiled;
  if (!/\byou spend one or two healing surges\b/i.test(eff) || !/\bthe target does not die\b/i.test(eff)) return compiled;
  const burst = /\bburst (\d+)\b/i.exec(`${input.attackType ?? ''} ${input.rangeLine ?? ''}`);
  const range = m[1] ? parseInt(m[1], 10) : burst ? parseInt(burst[1], 10) : 5;
  // 0.8.351 (O-LEADERS): the second surge is offered to the guardian's seat right after (`neverAgainAfter`).
  const note = 'you spend one or two healing surges: the delve uses the card whenever a death would land in the burst (it does not ask whether), spends one surge (the target regains its surge value), then offers the second to your seat; an automatic seat keeps one';
  const def = { ...compiled.def, effect: [], preventsDeath: { range, maxSurges: 2 } };
  delete (def as { trigger?: unknown }).trigger;
  if (def.notAutomated) def.notAutomated = [note];
  return { ...compiled, def, notAutomated: [note] };
}
