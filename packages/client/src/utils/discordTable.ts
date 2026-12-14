/**
 * 0.8.363 (Discord Nov 30 — lane F): the campaign's link to the DM's own Discord server, as the campaign
 * page reads and changes it. The posting itself is server-side (functions/discordTable*.js); the binding is made by
 * `/heroic link` in Discord (packages/server/src/services/discordCampaign.ts). Documents (firestore.rules):
 *   campaigns/{cid}/discord/binding    the DM team's — channels, switches, what Discord last said
 *   campaigns/{cid}/discord/public     every member's — connected, turn pings on, the turn channel's name
 *   campaigns/{cid}/discordPrefs/{uid} the member's own — how they hear their turn
 *   discordLinks/{uid}                 the member's own linked Discord account (profile page)
 */
import { doc, getDoc, onSnapshot, serverTimestamp, setDoc, updateDoc, writeBatch, type Unsubscribe } from 'firebase/firestore';
import { getDb, getIdToken } from '../firebase.js';

/** The site's Discord application (public: it is in every invite link), from VITE_DISCORD_APP_ID. No built-in value:
 *  a copy of the site without its own Discord application shows no Discord panels. */
export const DISCORD_APP_ID: string = (import.meta.env.VITE_DISCORD_APP_ID as string | undefined) || '';

/** The campaign-to-Discord link's one switch. It shipped OFF in 0.8.363 and went ON in 0.8.364, once Discord's side
 *  was done (docs/DISCORD-BOT.md, "Turning it on"). It shows in local development (given an application id), and on the live site while
 *  `VITE_DISCORD_TABLE=on` is in the production environment file; taking that line out and deploying hides it again.
 *  Either way it needs the application id above: without one the bot cannot be added, so the panels stay off. */
export const DISCORD_TABLE_LIVE: boolean = (!!import.meta.env.DEV || (import.meta.env.VITE_DISCORD_TABLE as string | undefined) === 'on') && !!DISCORD_APP_ID;

/** The least the bot needs: View Channels, Send Messages, Embed Links, Use Application Commands. No privileged intents. */
export const BOT_PERMISSIONS = ((1n << 10n) | (1n << 11n) | (1n << 14n) | (1n << 31n)).toString();

/** The invite a DM opens to add the bot to their server (they need Manage Server there). */
export function botInviteUrl(appId = DISCORD_APP_ID): string {
  return `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(appId)}&scope=bot+applications.commands&permissions=${BOT_PERMISSIONS}`;
}

export type MirrorCategory = 'dice' | 'combat' | 'events' | 'chat';
export type ChannelKind = 'turns' | MirrorCategory;
export type TurnPingMode = 'name' | 'mention' | 'dm';

export const MIRROR_CATEGORIES: ReadonlyArray<{ key: MirrorCategory; label: string; hint: string }> = [
  { key: 'dice', label: 'Dice rolls', hint: 'Every roll in the dice log, with its dice.' },
  { key: 'combat', label: 'Combat', hint: 'Attacks, damage, healing, conditions, rounds — what the Combat filter shows.' },
  { key: 'events', label: 'Table events', hint: 'Rests, XP, joins and notes.' },
  { key: 'chat', label: 'Table chat', hint: "Chat lines from the table's log." },
];
export const REMINDER_HOURS = [0, 1, 2, 4, 6, 8, 12, 18, 24, 36, 48] as const;
export const PING_MODES: ReadonlyArray<{ key: TurnPingMode; label: string; hint: string }> = [
  { key: 'name', label: 'By name only', hint: "The turn channel says it's your character's turn. Nobody is mentioned." },
  { key: 'mention', label: 'Mention me', hint: 'The turn channel mentions you, so Discord notifies you.' },
  { key: 'dm', label: 'Direct message', hint: 'The bot messages you privately (you need to share a server with it and allow its direct messages).' },
];

export interface DiscordChannelRef { id: string; name: string | null }
export interface DeliveryState { state: string; at?: unknown }
export interface DiscordBinding {
  guildId?: string;
  guildName?: string | null;
  channels?: Partial<Record<ChannelKind, DiscordChannelRef | null>>;
  enabled?: boolean;
  turnPings?: boolean;
  reminderHours?: number;
  /** 0.8.367 (lane X): ask a player on Discord when a fight the table runs waits on their hero (default off). */
  askPlayers?: boolean;
  mirror?: Partial<Record<MirrorCategory, boolean>>;
  delivery?: Partial<Record<ChannelKind, DeliveryState>>;
  lastTest?: { at?: unknown; results?: Partial<Record<ChannelKind, string>> } | null;
  testRequestedAt?: unknown;
  linkedAt?: unknown;
}
export interface DiscordPublic { connected?: boolean; enabled?: boolean; turnPings?: boolean; askPlayers?: boolean; guildName?: string | null; turnsChannelName?: string | null }
export interface DiscordPref { turnPing?: TurnPingMode; delivery?: DeliveryState | null }

/** What each state Discord reported means (functions/discordTableCore.js PROBLEM_TEXT says the same). */
export const DELIVERY_TEXT: Record<string, string> = {
  ok: 'Posting works.',
  'no-access': 'The bot cannot see this channel — it was removed from the server, or the channel is closed to it.',
  'no-permission': 'The bot can see this channel but may not post in it. Give it Send Messages and Embed Links there.',
  'channel-gone': 'This channel no longer exists. Link again with a new channel.',
  'dm-closed': 'Discord would not deliver a direct message.',
  'bad-token': "The site's bot cannot sign in to Discord right now. The site owner has to fix this; nothing you set is lost.",
  'rate-limited': 'Discord asked the bot to slow down and one message was dropped; the next one will try again.',
  'discord-error': 'Discord had a problem; the next message will try again.',
  error: 'Discord refused the message.',
};
/** A state that means the channel itself (or the bot's place in the server) needs the DM. */
export function isChannelProblem(state: string | undefined | null): boolean {
  return state === 'no-access' || state === 'no-permission' || state === 'channel-gone' || state === 'bad-token';
}

export const reminderLabel = (h: number): string => (h <= 0 ? 'No reminder' : `After ${h} hour${h === 1 ? '' : 's'}`);

const bindingRef = (cid: string) => doc(getDb(), 'campaigns', cid, 'discord', 'binding');
const publicRef = (cid: string) => doc(getDb(), 'campaigns', cid, 'discord', 'public');
const prefRef = (cid: string, uid: string) => doc(getDb(), 'campaigns', cid, 'discordPrefs', uid);

/** The DM team's binding (null when none, or when this reader may not see it). */
export function watchDiscordBinding(cid: string, cb: (b: DiscordBinding | null) => void): Unsubscribe {
  return onSnapshot(bindingRef(cid), (s) => cb(s.exists() ? (s.data() as DiscordBinding) : null),
    (e) => { console.warn('[discord] binding listener ended:', e?.code ?? e); cb(null); });
}
export function watchDiscordPublic(cid: string, cb: (p: DiscordPublic | null) => void): Unsubscribe {
  return onSnapshot(publicRef(cid), (s) => cb(s.exists() ? (s.data() as DiscordPublic) : null),
    (e) => { console.warn('[discord] public listener ended:', e?.code ?? e); cb(null); });
}
export function watchMyDiscordPref(cid: string, uid: string, cb: (p: DiscordPref | null) => void): Unsubscribe {
  return onSnapshot(prefRef(cid, uid), (s) => cb(s.exists() ? (s.data() as DiscordPref) : null),
    (e) => { console.warn('[discord] pref listener ended:', e?.code ?? e); cb(null); });
}

/** The DM's switches (the rules allow only these keys). */
export async function updateDiscordSwitches(cid: string, uid: string, patch: Pick<DiscordBinding, 'enabled' | 'turnPings' | 'reminderHours' | 'mirror' | 'askPlayers'>): Promise<void> {
  await updateDoc(bindingRef(cid), { ...patch, updatedAt: serverTimestamp(), updatedBy: uid });
}
/** "Send a test message": the binding's function posts to each channel and writes `lastTest`. */
export async function requestDiscordTest(cid: string): Promise<void> {
  await updateDoc(bindingRef(cid), { testRequestedAt: serverTimestamp() });
}
/** Unlink on the site's side: the binding and the members' view go; the server clears the rest. */
export async function unlinkDiscord(cid: string): Promise<void> {
  const batch = writeBatch(getDb());
  batch.delete(bindingRef(cid));
  batch.delete(publicRef(cid));
  await batch.commit();
}
export async function setMyTurnPing(cid: string, uid: string, mode: TurnPingMode, exists: boolean): Promise<void> {
  if (exists) await updateDoc(prefRef(cid, uid), { turnPing: mode, updatedAt: serverTimestamp() });
  else await setDoc(prefRef(cid, uid), { turnPing: mode, updatedAt: serverTimestamp() });
}
/** The member's own linked Discord account (profile page), or null. */
export async function readMyDiscordLink(uid: string): Promise<{ username?: string; globalName?: string | null } | null> {
  try {
    const s = await getDoc(doc(getDb(), 'discordLinks', uid));
    return s.exists() ? (s.data() as { username?: string; globalName?: string | null }) : null;
  } catch { return null; }
}

export type LinkCodeResult = { ok: true; code: string; expiresAt: number } | { ok: false; message: string };
/** A one-time code for `/heroic link` (15 minutes; a new one replaces the old). */
export async function requestLinkCode(cid: string): Promise<LinkCodeResult> {
  try {
    const token = await getIdToken();
    if (!token) return { ok: false, message: 'Sign in again to get a code.' };
    const res = await fetch(`/api/campaigns/${encodeURIComponent(cid)}/discord/link-code`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    if (res.ok) {
      const j = await res.json() as { code: string; expiresAt: number };
      return { ok: true, code: j.code, expiresAt: j.expiresAt };
    }
    if (res.status === 403) return { ok: false, message: "Only the campaign's DM can link it to Discord." };
    if (res.status === 503) return { ok: false, message: 'Discord linking is not available right now. Try again later.' };
    return { ok: false, message: 'Could not get a code. Try again in a moment.' };
  } catch {
    return { ok: false, message: 'Could not get a code. Check your connection and try again.' };
  }
}

/** The slash command the DM pastes into their server (channel options are picked in Discord's own menu). */
export function linkCommand(code: string): string {
  return `/heroic link code:${code}`;
}

/** Whole minutes and seconds left, "14:05". */
export function countdown(expiresAt: number, now: number): string {
  const s = Math.max(0, Math.round((expiresAt - now) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
