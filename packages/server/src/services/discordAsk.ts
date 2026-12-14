/**
 * 0.8.367 (lane X — bLaSAHwO: "the player could then reply yes or no to that message, which will then trigger
 * an Interrupt request in the VTT"). A press on one of an ask's buttons in Discord.
 *
 * The ask (campaigns/{cid}/discordAsks/{askId}) was written by the DM's hosting tab for a window of a player's hero in a
 * fight the table runs (client utils/discordAsk.ts), and posted by the bot with one button per choice
 * (functions/discordTableJobs.js `handleAskWrite`). Each button's custom_id is `h4a|<askId>|<option index>`.
 *
 * Trust, as for `/heroic` (services/discordCampaign.ts): Discord signs every interaction (routes/discord.ts checks it),
 * so `member.user.id` is the presser. It acts only for the site account linked to it (discordLinks — the OAuth callback
 * alone writes those), only in a channel bound to the campaign (discordChannels), and only for the hero's own player —
 * the ask's `ownerUid`, the hero's `player:<uid>` controller in the engine — or the campaign's DM team. Anyone else gets
 * a private "this is not your hero" and nothing changes.
 *
 * What a press does: in ONE transaction, the ask becomes 'answered' (with who and what — server-only fields) and the
 * answer goes to the table as an intent (campaigns/{cid}/intents/discord-ask-<askId>), the same channel every seat's
 * own presses use. The host (the DM's tab) takes it like a seat's answer, checks again that the window is still open
 * and belongs to that hero (useEncounterHost `seatMayIssue`; a DM's press is checked against the ask's server-written
 * `answer`), and resolves it — the roll happens at the table. Nothing here waits on the host: the reply goes back to
 * Discord at once (it must within 3 seconds) and edits the message to say what was chosen and by whom, buttons gone.
 * A press on a question that is no longer open (answered at the table, answered already, the fight over) edits the
 * message to say so and changes nothing.
 */
import { boundCampaign, memberFor, runsTable, type Db, type Deps } from './discordCampaign.js';
import { site } from '../site.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface ComponentInteraction {
  type: number;
  guild_id?: string;
  channel_id?: string;
  member?: { user?: { id?: string } };
  user?: { id?: string };
  message?: { id?: string; content?: string };
  data?: { custom_id?: string; component_type?: number };
}
export type AskReply =
  | { type: 4; data: { content: string; flags: number; allowed_mentions: { parse: string[] } } }
  | { type: 7; data: { content: string; flags: number; allowed_mentions: { parse: string[]; users: string[] }; components: unknown[] } };

export const ASK_PREFIX = 'h4a';
const ASK_ID = /^h4a\|([A-Za-z0-9_-]{1,60})\|(\d{1,2})$/;
const EPHEMERAL = 1 << 6;
const SUPPRESS_EMBEDS = 1 << 2;
const MESSAGE_MAX = 1900;
/** The host tab beats its lease every 20 s; a lease older than this means no DM tab is running the fight now. */
export const HOST_FRESH_MS = 90_000;
/** The commands an ask may carry: the answers to the windows Discord asks about, nothing else. */
const ANSWER_TYPES = new Set(['TakeOA', 'DeclineOA', 'React', 'Interrupt', 'DeclineReaction', 'ChooseEffect']);

const md = (x: unknown) => String(x ?? '').replace(/([\\*_~|`>])/g, '\\$1');
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const ms = (v: unknown): number | null => {
  const t = v as { toMillis?: () => number; getTime?: () => number; seconds?: number } | null;
  if (!t) return null;
  if (typeof t.toMillis === 'function') return t.toMillis();
  if (typeof t.getTime === 'function') return t.getTime();
  if (typeof t.seconds === 'number') return t.seconds * 1000;
  return typeof v === 'number' ? v : null;
};

export const isAskButton = (customId: unknown): boolean => typeof customId === 'string' && customId.startsWith(`${ASK_PREFIX}|`);

const privately = (content: string): AskReply => ({
  type: 4, data: { content: clip(content, 1990), flags: EPHEMERAL | SUPPRESS_EMBEDS, allowed_mentions: { parse: [] } },
});
/** Edit the message the button is on: the text it had, then `line`; no buttons; nobody pinged again. */
const settle = (base: string, line: string): AskReply => ({
  type: 7,
  data: {
    content: clip(base ? `${base}\n\n${line}` : line, MESSAGE_MAX), flags: SUPPRESS_EMBEDS,
    allowed_mentions: { parse: [], users: [] }, components: [],
  },
});

/** Is a DM's tab running the fight right now (its lease fresh)? */
export function hostIsOpen(campaign: Record<string, any> | null | undefined, now: number): boolean {
  const ts = ms(campaign?.tableEngine?.hostLease?.ts);
  return ts != null && now - ts < HOST_FRESH_MS;
}

/** The line a press leaves on the message. */
export function answeredLine(discordId: string, label: string, hostOpen: boolean): string {
  return `<@${discordId}> chose **${md(clip(label, 80))}**. ${hostOpen
    ? 'Sent to the table, where it is resolved and rolled.'
    : "Sent to the table. The fight is paused until the DM's table is open; it is resolved and rolled then."}`;
}

export async function handleAskButton(deps: Deps, i: ComponentInteraction): Promise<AskReply> {
  const { db } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const serverTime = deps.serverTime ?? (() => now);
  const m = ASK_ID.exec(String(i.data?.custom_id ?? ''));
  if (!m) return privately('That button is not one this bot knows.');
  const [, askId, idxRaw] = m;
  const index = Number(idxRaw);
  const discordId = String(i.member?.user?.id ?? i.user?.id ?? '');
  const base = String(i.message?.content ?? '');

  const bound = await boundCampaign(db, i.channel_id);
  if (!bound) return privately(`This channel is not linked to a ${site().host} campaign any more.`);
  const { cid, campaign } = bound;
  const askRef = db.doc(`campaigns/${cid}/discordAsks/${askId}`);
  const first = await askRef.get();
  if (!first.exists) return settle(base, 'This question is closed: the fight it was about has ended. Nothing was changed.');
  const ask = first.data() as Record<string, any>;
  const text = String(ask.post?.content ?? base ?? '');

  const who = await memberFor(db, discordId, campaign);
  if ('why' in who) return privately(who.why);
  const isOwner = who.uid === ask.ownerUid;
  const isDm = !isOwner && await runsTable(db, cid, campaign, who.uid);
  if (!isOwner && !isDm) return privately(`This is not your hero. Only **${md(ask.heroName ?? 'that hero')}**'s player or the DM can answer this.`);

  const option = Array.isArray(ask.options) ? ask.options[index] : null;
  let command: Record<string, unknown> | null = null;
  try { command = option ? JSON.parse(String(option.command)) : null; } catch { command = null; }
  if (!option || !command || !ANSWER_TYPES.has(String(command.type)) || command.decisionId !== ask.decisionId || command.actorId !== ask.forId) {
    return privately('That choice is not on this question any more. Answer it at the table.');
  }

  const runLive = campaign.tableEngine?.state === 'active' && campaign.tableEngine?.runId === ask.runId;
  const intentRef = db.doc(`campaigns/${cid}/intents/discord-ask-${askId}`);
  const label = String(option.label ?? 'that');
  const out = await db.runTransaction(async (tx): Promise<{ ok: true } | { ok: false; line: string }> => {
    const s = await tx.get(askRef);
    const cur = s.exists ? s.data() as Record<string, any> : null;
    if (!cur) return { ok: false, line: 'This question is closed: the fight it was about has ended. Nothing was changed.' };
    if (cur.state !== 'open') {
      const by = cur.answer?.discordId && /^\d{5,25}$/.test(String(cur.answer.discordId))
        ? ` (<@${cur.answer.discordId}> chose **${md(clip(String(cur.answer.label ?? ''), 80))}**)` : cur.state === 'closed' ? ' at the table' : '';
      return { ok: false, line: `Already answered${by}. Nothing was changed.` };
    }
    if (!runLive) return { ok: false, line: 'The fight this was about is over. Nothing was changed.' };
    tx.set(askRef, {
      state: 'answered',
      answer: { uid: who.uid, discordId, label, index, at: now, intentId: intentRef.id, byDm: isDm },
    }, { merge: true });
    tx.set(intentRef, { uid: who.uid, clientId: 'discord', handled: false, ts: serverTime(), command, askId });
    return { ok: true };
  });
  if (!out.ok) return settle(text, out.line);
  return settle(text, answeredLine(discordId, label, hostIsOpen(campaign, now.getTime())));
}
