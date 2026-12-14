/**
 * 0.8.367 (lane X — bLaSAHwO: "whenever an action took place that could be interrupted or reacted to by a power
 * someone has available, the Discord bot could ping them … the player could then reply yes or no … which will then
 * trigger an Interrupt request in the VTT"). The pure half of asking a player on Discord, on the host's side.
 *
 * In a fight the table runs at a campaign table with no Turn Timer, a window opened for a PLAYER's hero (an opportunity
 * attack, an immediate interrupt or reaction, a free action on a hit, an offer to use something) waits for that player
 * (utils/tableAuthority `decisionsWait`). When the DM has switched on "Ask players on Discord when the fight waits on
 * them", the hosting tab writes one ask per such window to `campaigns/{cid}/discordAsks/{askId}`
 * (composables/useDiscordAsks.ts); the bot posts it with one button per choice (functions/discordTableJobs.js
 * `handleAskWrite`); a press reaches the API (packages/server/src/services/discordAsk.ts), which writes the answer as
 * an intent the host takes like any seat's.
 *
 * What may be said: only what a player at the table reads. Every name comes from the PUBLISHED party view after the
 * table's name mask (utils/engineViewMask `partyMasker`) — the same view the players' pages draw. A creature that view
 * does not carry (unseen by the party) or masks as unseen is "a hidden creature". No hit points, no defences, no rolls.
 */
import type { Command, Decision, PlayerView, WindowOption } from '@heroic4e/shared/combat/types.js';
import { describeTrigger, rollAnswerWords } from '../components/proving/triggerText.js';

/** The windows a player can answer from Discord: each is a yes / no (or one of a few cards), nothing on the map. */
export const ASK_KINDS = ['opportunityAttack', 'reaction', 'attackRoll', 'attackHit', 'chooseEffect'] as const;
export type AskKind = typeof ASK_KINDS[number];
export const isAskKind = (k: string): k is AskKind => (ASK_KINDS as readonly string[]).includes(k);

/** Discord: a button label is at most 80 characters, a message at most 25 buttons (5 rows of 5). We send at most 10. */
export const ASK_LABEL_MAX = 80;
export const ASK_OPTIONS_MAX = 10;
export const ASK_TEXT_MAX = 900;
/** Discord: a component's custom_id is at most 100 characters. */
export const CUSTOM_ID_MAX = 100;
export const ASK_ID_MAX = 60;
/** The custom_id prefix the API's interactions route sends to the ask handler. */
export const ASK_PREFIX = 'h4a';

export interface AskOption { label: string; /** JSON of the engine Command the press sends. */ command: string; decline?: boolean }
export interface AskDraft {
  runId: string;
  decisionId: string;
  forId: string;
  heroName: string;
  ownerUid: string;
  kind: AskKind;
  text: string;
  options: AskOption[];
  more: boolean;
}

/** The ask's document id: the run (first 8 characters of its id) and the decision — one ask per window per run. */
export function askIdFor(runId: string, decisionId: string): string {
  return `${String(runId).slice(0, 8)}-${String(decisionId)}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, ASK_ID_MAX);
}

/** The button's custom_id: `h4a|<askId>|<option index>` — at most 4 + 60 + 1 + 2 = 67 characters (Discord allows 100). */
export function askCustomId(askId: string, index: number): string {
  return `${ASK_PREFIX}|${askId}|${index}`;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** Discord markdown in a name read as text (functions/discordTableCore.js `escapeMd`). */
export const escapeMd = (s: string): string => String(s ?? '').replace(/([\\*_~|`])/g, '\\$1').replace(/^>/gm, '\\>');
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

const UNSEEN = new Set(['unseen creature', 'an unseen creature']);

/** A creature as the players are shown it: **Name**, or "a hidden creature" when the party view does not carry it. */
export function shownNameIn(view: Pick<PlayerView, 'combatants'>, id: string | null | undefined): string {
  if (!id) return 'a creature';
  const c = view.combatants.find(x => x.id === id);
  const name = (c?.name ?? '').trim();
  if (!c || !name || UNSEEN.has(name.toLowerCase())) return 'a hidden creature';
  return `**${escapeMd(clip(name, 60))}**`;
}

const COST_WORD: Record<string, string> = {
  immediateInterrupt: 'immediate interrupt', immediateReaction: 'immediate reaction', opportunity: 'opportunity action', free: 'free action',
};

/** The buttons a window gets, each with the exact command the table's banner would send for it (VttPage
 *  `provingBannerChoose`), the decline last. Null for a window that is not asked on Discord. */
export function askOptionsFor(d: Decision, view: Pick<PlayerView, 'combatants'>): { options: AskOption[]; more: boolean } | null {
  const actorId = d.forId;
  const plainName = (id: string) => shownNameIn(view, id).replace(/\*\*/g, '').replace(/\\(.)/g, '$1');
  const opt = (label: string, command: Command, decline = false): AskOption => ({ label: clip(label, ASK_LABEL_MAX), command: JSON.stringify(command), ...(decline ? { decline: true } : {}) });
  const fit = (uses: AskOption[], decline: AskOption) => {
    const room = ASK_OPTIONS_MAX - 1;
    return { options: [...uses.slice(0, room), decline], more: uses.length > room };
  };
  switch (d.kind) {
    case 'opportunityAttack': {
      const subs = (d.options ?? []).map(o => opt(`Use ${o.label}`, { type: 'TakeOA', actorId, decisionId: d.id, powerId: o.powerId, ...(o.augment ? { augment: o.augment } : {}) }));
      const take = d.responsesOnly ? [] : [opt(subs.length ? 'Basic attack' : 'Make the opportunity attack', { type: 'TakeOA', actorId, decisionId: d.id })];
      return fit([...take, ...subs], opt('Let it go', { type: 'DeclineOA', actorId, decisionId: d.id }, true));
    }
    case 'reaction': case 'attackRoll': case 'attackHit': {
      const label = (o: WindowOption): string => {
        const base = d.kind === 'attackRoll' ? `${rollAnswerWords(o.answer) ?? 'Reroll'}: ${o.label}` : o.answer && rollAnswerWords(o.answer) ? `${rollAnswerWords(o.answer)}: ${o.label}` : o.label;
        return `${base}${o.redirectTo ? ` → ${plainName(o.redirectTo)}` : ''}${o.dicePick ? ` (${o.dicePick})` : ''}`;
      };
      const uses = d.options.map(o => opt(label(o), {
        type: o.actionCost === 'immediateReaction' ? 'React' : 'Interrupt', actorId, decisionId: d.id, powerId: o.powerId,
        ...(o.augment ? { augment: o.augment } : {}), ...(o.redirectTo ? { targetIds: [o.redirectTo] } : {}),
        ...(o.rerollPick ? { dice: o.rerollPick } : {}), ...(o.basicWith ? { basicWith: o.basicWith } : {}),
      } as Command));
      const declineWord = d.kind === 'attackRoll' ? 'Keep the roll'
        : d.kind === 'attackHit' ? (d.side === 'attacker' ? (d.declineLabel ?? 'No') : 'Take it')
          : (d.declineLabel ?? (d.options.length > 1 ? 'No reaction' : 'Let it go'));
      return fit(uses, opt(declineWord, { type: 'DeclineReaction', actorId, decisionId: d.id, ...(d.kind === 'reaction' && d.askAgain ? { askAgain: true } : {}) }, true));
    }
    case 'chooseEffect': {
      // pass69: the printed branches in order; an offer is two of them ("<clause>" / "Decline"). The last is the button
      // set apart only when it is the printed decline.
      const all = d.options.map(o => opt(o.label, { type: 'ChooseEffect', actorId, decisionId: d.id, option: o.key }, /^decline$/i.test(o.label)));
      return { options: all.slice(0, ASK_OPTIONS_MAX), more: all.length > ASK_OPTIONS_MAX };
    }
    default:
      return null;
  }
}

/** One plain sentence: who is doing what to whom, as the players are shown it. */
export function askSentence(d: Decision, view: Pick<PlayerView, 'combatants'>): string {
  const N = (id: string | null | undefined) => shownNameIn(view, id);
  const H = N(d.forId);
  switch (d.kind) {
    case 'opportunityAttack': {
      const A = N(d.againstId);
      const did = d.provokedBy === 'move' ? `is leaving ${H}'s reach without shifting`
        : d.provokedBy === 'act' ? (d.provokedAct === 'standUp' ? `stands up next to ${H}` : d.provokedAct === 'shift' ? `shifts next to ${H}` : `attacks next to ${H}`)
          : `makes a ${d.provokedBy} attack next to ${H}`;
      return `${cap(A)} ${did}. ${H} can make an opportunity attack.`;
    }
    case 'attackHit': {
      const crit = d.outcome === 'crit' ? ' with a critical hit' : '';
      if (d.side === 'attacker') return `${H} hits ${N(d.targetId)}${crit}. ${H} can add to the hit before the damage lands.`;
      const victim = d.triggeringAllyId ? N(d.triggeringAllyId) : N(d.targetId);
      return `${cap(N(d.attackerId))} hits ${victim}${crit}. ${H} can answer before the damage lands.`;
    }
    case 'attackRoll': {
      const whose = d.subjectId && d.subjectId !== d.forId ? N(d.subjectId) : H;
      return `${cap(whose)}'s attack roll against ${N(d.otherId)} misses as it stands. ${H} can change the roll.`;
    }
    case 'reaction': {
      const O = d.otherId ? N(d.otherId) : null;
      const Al = d.triggeringAllyId ? N(d.triggeringAllyId) : null;
      const S = d.subjectId ? N(d.subjectId) : H;
      const said = reactionWords(d.trigger, { H, O, Al, S, skill: d.checkRoll?.skill ?? null });
      return said ? `${cap(said)}. ${H} can react.` : `${H} can react: ${describeTrigger(d.trigger).replace(/[.]+$/, '')}.`;
    }
    case 'chooseEffect':
      return `${H} has a choice to make: ${escapeMd(clip(d.reason, 300))}.`.replace(/\.\.$/, '.');
    default:
      return `${H} has something to answer at the table.`;
  }
}

function reactionWords(t: string, n: { H: string; O: string | null; Al: string | null; S: string; skill: string | null }): string | null {
  const { H, O, Al, S } = n;
  switch (t) {
    case 'attacked': return O ? `${O} attacks ${H}` : null;
    case 'allyAttacked': return O && Al ? `${O} attacks ${Al}` : null;
    case 'allyHit': return O && Al ? `${O} hits ${Al}` : null;
    case 'allyMissed': return O && Al ? `${O} misses ${Al}` : null;
    case 'enemyMissesMe': return O ? `${O} misses ${H}` : null;
    case 'hit': return O ? `${H} hits ${O}` : null;
    case 'missed': return O ? `${H} misses ${O}` : null;
    case 'crit': return O ? `${H} scores a critical hit on ${O}` : null;
    case 'targetedByRanged': return O ? `${O} targets ${H} with a ranged attack` : null;
    case 'enemyAttacksOther': case 'markedEnemyAttacksOther': return O ? `${O} attacks ${Al ?? `someone other than ${H}`}` : null;
    case 'enemyMovesAdjacent': return O ? `${O} moves next to ${H}` : null;
    case 'enemyLeavesAdjacent': return O ? `${O} is leaving ${H}'s side` : null;
    case 'enemyEndsAdjacent': return O ? `${O} ends its move next to ${H}` : null;
    case 'enemyShiftsFrom': return O ? `${O} shifts away from ${H}` : null;
    case 'markedEnemyShifts': return O ? `${O}, marked by ${H}, shifts` : null;
    case 'markedEnemyMoves': return O ? `${O}, marked by ${H}, moves` : null;
    case 'takesDamage': return `${H} takes damage${O ? ` from ${O}` : ''}`;
    case 'bloodied': case 'firstBloodied': return `${H} is bloodied`;
    case 'drops': return `${H} drops to 0 hit points`;
    case 'allyDrops': return Al ?? O ? `${Al ?? O} drops` : null;
    case 'enemyDrops': return O ? `${O} drops` : null;
    case 'saveFailed': return `${S}'s saving throw fails as it stands`;
    case 'skillCheckFailed': return `${S}'s ${n.skill ? `${escapeMd(n.skill)} ` : ''}check fails as it stands`;
    default: return null;
  }
}

/** "On offer: **Warden's Fury** (immediate interrupt)." — the cards of a window, or the choice of an offer. */
export function offerLine(d: Decision): string {
  if (d.kind === 'opportunityAttack') {
    const cards = (d.options ?? []).map(o => `**${escapeMd(o.label)}**`);
    if (d.responsesOnly) return `On offer: ${cards.join(', ')}.`;
    return cards.length ? `On offer: a basic attack, or ${cards.join(', ')}.` : 'On offer: a melee basic attack (opportunity action).';
  }
  if (d.kind === 'reaction' || d.kind === 'attackRoll' || d.kind === 'attackHit') {
    const seen = new Set<string>();
    const cards: string[] = [];
    for (const o of d.options) {
      const k = `${o.label}|${o.actionCost}`;
      if (seen.has(k)) continue;
      seen.add(k);
      cards.push(`**${escapeMd(o.label.replace(/ — augment \d+.*$/, ''))}**${COST_WORD[o.actionCost] ? ` (${COST_WORD[o.actionCost]})` : ''}`);
    }
    return cards.length ? `On offer: ${cards.join(', ')}.` : '';
  }
  return '';
}

/**
 * The ask for one window of a player's hero, or null when it is not one to ask (not a player's, not a kind Discord can
 * answer). `view` is the party view AS PUBLISHED (masked); `forController` is the hero's controller in the engine.
 */
export function buildAsk(d: Decision, view: Pick<PlayerView, 'combatants'>, runId: string): AskDraft | null {
  if (!isAskKind(d.kind)) return null;
  const hero = view.combatants.find(c => c.id === d.forId);
  const controller = (hero as { controller?: string } | undefined)?.controller ?? '';
  if (!hero || !controller.startsWith('player:')) return null;
  const ownerUid = controller.slice('player:'.length);
  if (!ownerUid) return null;
  const opts = askOptionsFor(d, view);
  if (!opts || opts.options.length === 0) return null;
  const parts = [askSentence(d, view), offerLine(d), 'The fight waits for the answer.'].filter(Boolean);
  if (opts.more) parts.push('More choices are on the table.');
  return {
    runId, decisionId: d.id, forId: d.forId, heroName: clip(hero.name ?? 'A hero', 80), ownerUid, kind: d.kind,
    text: clip(parts.join(' '), ASK_TEXT_MAX), options: opts.options, more: opts.more,
  };
}

/** The DM's Monsters panel line for a player's open window, from the ask's state (null = nothing to say). */
export const ASK_POST_TEXT: Record<string, string> = {
  ok: 'Asked on Discord.',
  posting: 'Asking on Discord…',
  'not-linked': 'has no linked Discord account, so Discord was not asked.',
  'not-member': 'is not a member of this campaign any more, so Discord was not asked.',
  off: 'Asking on Discord is off.',
  'no-channel': 'The campaign has no turn channel on Discord to ask in.',
};
export function askPanelLine(post: { state?: string } | null | undefined, heroName: string): string | null {
  const st = post?.state ?? null;
  if (!st) return 'Asking on Discord…';
  if (st === 'not-linked' || st === 'not-member') return `${heroName}'s player ${ASK_POST_TEXT[st]}`;
  if (ASK_POST_TEXT[st]) return ASK_POST_TEXT[st];
  return `Discord did not take the question (${st}). Answer for them here, or check the campaign's Discord settings.`;
}
