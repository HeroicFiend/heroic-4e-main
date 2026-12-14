/**
 * 0.8.363 (Discord Nov 30; the owner's decision Dec 5: "set the bot up to work on other servers so people
 * can get notifications or interact with a campaign from their discord"): a campaign bound to a DM's own Discord
 * server through the site's bot, and the first things a player can do there.
 *
 *   mintLinkCode            the DM's settings panel asks for a one-time code (POST /api/campaigns/:cid/discord/link-code)
 *   /heroic link code:…     run in the DM's server by someone who may manage it: binds the campaign to channels
 *   /heroic unlink          the same people (or the campaign's DM team, linked): the binding goes
 *   /heroic turn            a linked member of the campaign: whose turn it is and the order, as players are shown it
 *   /heroic endturn         a linked member whose creature is up: ends that turn — the same write as End my turn
 *
 * Trust: Discord signs every interaction (routes/discord.ts verifies it), so `member.user.id` IS the person who ran
 * the command. A Discord id acts only for the site account linked to it (discordLinks, written by the OAuth callback
 * alone), only for a campaign that account is a member of, and only in a channel bound to that campaign
 * (discordChannels). A link code is 8 characters from 31, lives 15 minutes, is stored only as its SHA-256 (the
 * plaintext goes once to the DM's browser), is burned when used, and is never logged. No bot token is needed here:
 * interaction replies are the HTTP response. Everything that POSTS to Discord is in functions/discordTable*.js.
 */
import crypto from 'node:crypto';
import { advanceTurnPatch, currentRow, ownsRow, publicCreature, type CampaignLike, type TableEncounter, type TableRow, type TokenLike } from './tableTurn.js';
import { site } from '../site.js';

// The narrow slice of the admin SDK this module uses (the tests hand in an in-memory one).
/* eslint-disable @typescript-eslint/no-explicit-any */
export interface Snap { exists: boolean; id: string; ref: Ref; data(): any }
export interface Ref { id: string; path: string; get(): Promise<Snap> }
export interface QueryLike { where(field: string, op: string, value: unknown): QueryLike; limit(n: number): QueryLike; get(): Promise<{ docs: Snap[] }> }
export interface Tx {
  get(ref: Ref): Promise<Snap>;
  set(ref: Ref, data: Record<string, unknown>, opts?: { merge?: boolean }): unknown;
  delete(ref: Ref): unknown;
}
export interface Db {
  doc(path: string): Ref;
  collection(path: string): QueryLike;
  runTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}
export interface Deps { db: Db; now?: () => Date; serverTime?: () => unknown; random?: (n: number) => number }
/* eslint-enable @typescript-eslint/no-explicit-any */

export const LINK_CODE_TTL_MS = 15 * 60 * 1000;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no I, L, O, 0, 1
const CHANNEL_KINDS = ['turns', 'dice', 'combat', 'events', 'chat'] as const;
const MIRROR_CATEGORIES = ['dice', 'combat', 'events', 'chat'] as const;
type ChannelKind = typeof CHANNEL_KINDS[number];

const EPHEMERAL = 1 << 6;
const SUPPRESS_EMBEDS = 1 << 2;
// Discord permission bits (as decimal strings in the interaction)
const P_ADMINISTRATOR = 1n << 3n;
const P_MANAGE_CHANNELS = 1n << 4n;
const P_MANAGE_GUILD = 1n << 5n;
const P_VIEW_CHANNEL = 1n << 10n;
const P_SEND_MESSAGES = 1n << 11n;
const P_EMBED_LINKS = 1n << 14n;


export const codeHash = (code: string): string => crypto.createHash('sha256').update(`heroic4e-discord-link:${code}`).digest('hex');
/** "abcd-efgh", "ABCD EFGH" → "ABCDEFGH"; anything else → null. */
export function normalizeCode(raw: unknown): string | null {
  const c = String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return c.length === 8 && [...c].every(ch => CODE_ALPHABET.includes(ch)) ? c : null;
}

const read = async (db: Db, path: string) => { const s = await db.doc(path).get(); return s.exists ? s.data() : null; };
const ms = (v: unknown): number | null => {
  const t = v as { toMillis?: () => number; getTime?: () => number } | null;
  if (!t) return null;
  if (typeof t.toMillis === 'function') return t.toMillis();
  if (typeof t.getTime === 'function') return t.getTime();
  return typeof v === 'number' ? v : null;
};
const md = (x: unknown) => String(x ?? '').replace(/([\\*_~|`>])/g, '\\$1');

/** firestore.rules isDMorCoDM: the owner, or a member row with role 'dm' / 'co-dm' — and still on the roster. */
export async function runsTable(db: Db, cid: string, campaign: Record<string, any>, uid: string): Promise<boolean> {
  if (!uid || !(campaign.memberUids ?? []).includes(uid)) return false;
  if (uid === campaign.dmUid) return true;
  const row = await read(db, `campaigns/${cid}/members/${uid}`);
  return ['dm', 'co-dm'].includes(row?.role);
}

// ── The link code ──────────────────────────────────────────────────────────────────────────────────────────────────

export type MintResult = { ok: true; code: string; expiresAt: number } | { ok: false; status: number; error: string };

/** A fresh one-time code for this campaign (any earlier one stops working). DM team only; not for a delve run. */
export async function mintLinkCode(deps: Deps, cid: string, uid: string): Promise<MintResult> {
  const { db } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const campaign = await read(db, `campaigns/${cid}`);
  if (!campaign) return { ok: false, status: 404, error: 'No such campaign' };
  if (campaign.kind === 'proving') return { ok: false, status: 400, error: 'A delve run cannot be linked to Discord' };
  if (!(await runsTable(db, cid, campaign, uid))) return { ok: false, status: 403, error: "Only the campaign's DM can link it to Discord" };
  const pick = deps.random ?? ((n: number) => crypto.randomInt(0, n));
  let code = '';
  for (let i = 0; i < 8; i++) code += CODE_ALPHABET[pick(CODE_ALPHABET.length)];
  const expiresAt = now.getTime() + LINK_CODE_TTL_MS;
  const old = await db.collection('discordLinkCodes').where('cid', '==', cid).get();
  await db.runTransaction(async (tx) => {
    for (const d of old.docs) tx.delete(d.ref);
    tx.set(db.doc(`discordLinkCodes/${codeHash(code)}`), { cid, uid, expiresAt: new Date(expiresAt) });
  });
  return { ok: true, code: `${code.slice(0, 4)}-${code.slice(4)}`, expiresAt };
}

// ── /heroic ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Interaction {
  type: number;
  guild_id?: string;
  channel_id?: string;
  channel?: { id?: string; name?: string };
  app_permissions?: string;
  member?: { user?: { id?: string }; permissions?: string };
  user?: { id?: string };
  data?: {
    name?: string;
    options?: Array<{ name: string; type?: number; value?: unknown; options?: Array<{ name: string; value?: unknown }> }>;
    resolved?: { channels?: Record<string, { id?: string; name?: string; type?: number }> };
  };
}
export interface Reply { type: 4; data: { content: string; flags: number; allowed_mentions: { parse: string[] } } }

const reply = (content: string, ephemeral = true): Reply => ({
  type: 4,
  data: { content: content.slice(0, 1990), flags: SUPPRESS_EMBEDS | (ephemeral ? EPHEMERAL : 0), allowed_mentions: { parse: [] } },
});

const perms = (v: unknown): bigint => { try { return BigInt(String(v ?? '0')); } catch { return 0n; } };
const canManage = (i: Interaction) => {
  const p = perms(i.member?.permissions);
  return (p & (P_ADMINISTRATOR | P_MANAGE_GUILD | P_MANAGE_CHANNELS)) !== 0n;
};

/** The site accounts linked to a Discord id (normally one). */
async function linkedUids(db: Db, discordId: string): Promise<string[]> {
  if (!/^\d{5,25}$/.test(discordId)) return [];
  const snap = await db.collection('discordLinks').where('discordId', '==', discordId).limit(5).get();
  return snap.docs.map(d => d.id);
}

/** The campaign this channel is bound to, read back from the campaign's own binding (an index entry left by a
 *  campaign that was deleted or re-linked elsewhere counts for nothing). */
export async function boundCampaign(db: Db, channelId: string | undefined): Promise<{ cid: string; campaign: Record<string, any>; binding: Record<string, any> } | null> {
  if (!channelId) return null;
  const idx = await read(db, `discordChannels/${channelId}`);
  const cid = typeof idx?.cid === 'string' ? idx.cid : null;
  if (!cid) return null;
  const [campaign, binding] = await Promise.all([read(db, `campaigns/${cid}`), read(db, `campaigns/${cid}/discord/binding`)]);
  if (!campaign || !binding) return null;
  const bound = CHANNEL_KINDS.some(k => binding.channels?.[k]?.id === channelId);
  return bound ? { cid, campaign, binding } : null;
}

const notLinked = (): string => `Link your Discord account to your ${site().host} account first: ${site().origin}/profile → Link Discord.`;
const notBound = (): string => `This channel is not linked to a ${site().host} campaign. A DM links one with \`/heroic link\` and the code from the campaign's settings.`;

/** The member account behind this Discord user in this campaign, or a reason there is none. */
export async function memberFor(db: Db, discordId: string, campaign: Record<string, any>): Promise<{ uid: string } | { why: string }> {
  const uids = await linkedUids(db, discordId);
  if (uids.length === 0) return { why: notLinked() };
  const members = uids.filter(u => (campaign.memberUids ?? []).includes(u));
  if (members.length === 0) return { why: `Your linked ${site().host} account is not a member of the campaign this channel belongs to.` };
  if (members.length > 1) return { why: `More than one ${site().host} account in this campaign is linked to your Discord account; unlink the extra one on its profile page.` };
  return { uid: members[0] };
}

export async function handleHeroic(deps: Deps, i: Interaction): Promise<Reply> {
  const sub = i.data?.options?.[0];
  const discordId = i.member?.user?.id ?? i.user?.id ?? '';
  if (!i.guild_id || !i.channel_id) return reply('Run `/heroic` in a channel of the server your campaign is linked to.');
  switch (sub?.name) {
    case 'link': return link(deps, i, sub.options ?? [], discordId);
    case 'unlink': return unlink(deps, i, discordId);
    case 'turn': return turn(deps, i, discordId);
    case 'endturn': return endTurn(deps, i, discordId);
    default: return reply('`/heroic link`, `/heroic unlink`, `/heroic turn` or `/heroic endturn`.');
  }
}

const KIND_LABEL: Record<ChannelKind, string> = { turns: 'Turn pings', dice: 'Dice rolls', combat: 'Combat', events: 'Table events', chat: 'Table chat' };

async function link(deps: Deps, i: Interaction, opts: Array<{ name: string; value?: unknown }>, discordId: string): Promise<Reply> {
  const { db } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const serverTime = deps.serverTime ?? (() => now);
  if (!canManage(i)) return reply('Only someone who can manage this server (Manage Server or Manage Channels) can link a campaign to it.');
  const code = normalizeCode(opts.find(o => o.name === 'code')?.value);
  if (!code) return reply(`That is not a link code. Copy the 8-character code from your campaign's settings on ${site().host} (Discord section).`);

  const resolved = i.data?.resolved?.channels ?? {};
  const channels: Partial<Record<ChannelKind, { id: string; name: string | null }>> = {};
  for (const kind of CHANNEL_KINDS) {
    const raw = opts.find(o => o.name === kind)?.value;
    const id = typeof raw === 'string' && /^\d{5,25}$/.test(raw) ? raw : (kind === 'turns' ? i.channel_id! : null);
    if (!id) continue;
    const name = resolved[id]?.name ?? (id === i.channel_id ? i.channel?.name : null) ?? null;
    channels[kind] = { id, name: typeof name === 'string' ? name.slice(0, 100) : null };
  }
  const chosen = [...new Set(Object.values(channels).map(c => c!.id))];

  const codeRef = db.doc(`discordLinkCodes/${codeHash(code)}`);
  const out = await db.runTransaction(async (tx): Promise<{ ok: true; cid: string; name: string } | { ok: false; msg: string }> => {
    const cs = await tx.get(codeRef);
    const c = cs.exists ? cs.data() : null;
    if (!c || (ms(c.expiresAt) ?? 0) < now.getTime()) {
      if (cs.exists) tx.delete(codeRef);
      return { ok: false, msg: "That code is not valid or has run out (codes last 15 minutes and work once). Get a new one in the campaign's settings." };
    }
    const cid: string = c.cid;
    const bindingRef = db.doc(`campaigns/${cid}/discord/binding`);
    const [campSnap, oldSnap, ...idxSnaps] = await Promise.all([
      tx.get(db.doc(`campaigns/${cid}`)), tx.get(bindingRef), ...chosen.map(id => tx.get(db.doc(`discordChannels/${id}`))),
    ]);
    if (!campSnap.exists) { tx.delete(codeRef); return { ok: false, msg: 'The campaign behind that code no longer exists.' }; }
    const taken = idxSnaps.find(s => s.exists && s.data()?.cid !== cid);
    if (taken) return { ok: false, msg: 'One of those channels is already linked to another campaign. Unlink it there first (`/heroic unlink` in that channel), then run this again — the code still works until it runs out.' };
    const old = oldSnap.exists ? oldSnap.data() : null;
    // Re-linking keeps the DM's switches; a category gets mirrored when it is given a channel.
    const mirror: Record<string, boolean> = {};
    for (const cat of MIRROR_CATEGORIES) mirror[cat] = channels[cat] ? (old?.mirror?.[cat] ?? true) : false;
    tx.delete(codeRef);
    tx.set(bindingRef, {
      guildId: i.guild_id,
      channels: Object.fromEntries(CHANNEL_KINDS.map(k => [k, channels[k] ?? null])),
      enabled: old?.enabled ?? true,
      turnPings: old?.turnPings ?? true,
      reminderHours: typeof old?.reminderHours === 'number' ? old.reminderHours : 0,
      mirror,
      linkedAt: serverTime(),
      linkedByDiscordId: discordId,
      delivery: {},
    });
    for (const k of CHANNEL_KINDS) {
      const prev = old?.channels?.[k]?.id;
      if (typeof prev === 'string' && !chosen.includes(prev)) tx.delete(db.doc(`discordChannels/${prev}`));
    }
    for (const id of chosen) {
      tx.set(db.doc(`discordChannels/${id}`), { cid, guildId: i.guild_id, kinds: CHANNEL_KINDS.filter(k => channels[k]?.id === id) });
    }
    return { ok: true, cid, name: String(campSnap.data()?.name ?? 'your campaign') };
  });
  if (!out.ok) return reply(out.msg);

  const lines = CHANNEL_KINDS.filter(k => channels[k]).map(k => `• ${KIND_LABEL[k]}: <#${channels[k]!.id}>`);
  const app = perms(i.app_permissions);
  const warn = i.app_permissions != null && (app & (P_VIEW_CHANNEL | P_SEND_MESSAGES)) !== (P_VIEW_CHANNEL | P_SEND_MESSAGES)
    ? `\n**The bot cannot post in this channel yet.** Give the ${site().name} Bot role View Channel, Send Messages and Embed Links here.`
    : (i.app_permissions != null && (app & P_EMBED_LINKS) === 0n ? '\nGive the bot Embed Links here too.' : '');
  return reply([
    `Linked **${md(out.name)}** to this server.`,
    ...lines,
    'A hello goes to each channel now; if one does not arrive, the bot needs View Channel and Send Messages there (the campaign\'s settings show which).',
    `Players: link Discord at ${site().origin}/profile, then choose how you hear your turn on the campaign page.${warn}`,
  ].join('\n'));
}

async function unlink(deps: Deps, i: Interaction, discordId: string): Promise<Reply> {
  const { db } = deps;
  const bound = await boundCampaign(db, i.channel_id);
  if (!bound) return reply(notBound());
  let allowed = canManage(i);
  if (!allowed) {
    const who = await memberFor(db, discordId, bound.campaign);
    allowed = 'uid' in who && await runsTable(db, bound.cid, bound.campaign, who.uid);
  }
  if (!allowed) return reply("Only someone who can manage this server, or the campaign's DM, can unlink it.");
  const idx = await db.collection('discordChannels').where('cid', '==', bound.cid).get();
  await db.runTransaction(async (tx) => {
    tx.delete(db.doc(`campaigns/${bound.cid}/discord/binding`));
    tx.delete(db.doc(`campaigns/${bound.cid}/discord/public`));
    for (const d of idx.docs) tx.delete(d.ref);
  });
  return reply(`Unlinked **${md(bound.campaign.name ?? 'the campaign')}** from this server. Nothing more will be posted here.`);
}

async function tokensFor(db: Db, cid: string, rows: TableRow[]): Promise<Map<string, TokenLike>> {
  const ids = [...new Set(rows.map(r => r.tokenId).filter((x): x is string => typeof x === 'string' && !!x))].slice(0, 60);
  const snaps = await Promise.all(ids.map(id => db.doc(`campaigns/${cid}/session/current/tokens/${id}`).get()));
  const out = new Map<string, TokenLike>();
  snaps.forEach((s, n) => { if (s.exists) out.set(ids[n], s.data()); });
  return out;
}

async function turn(deps: Deps, i: Interaction, discordId: string): Promise<Reply> {
  const { db } = deps;
  const bound = await boundCampaign(db, i.channel_id);
  if (!bound) return reply(notBound());
  const who = await memberFor(db, discordId, bound.campaign);
  if ('why' in who) return reply(who.why);
  const enc = await read(db, `campaigns/${bound.cid}/encounter/current`) as TableEncounter | null;
  if (!enc?.active || !(enc.combatants ?? []).length) return reply(`No fight is running in **${md(bound.campaign.name)}** right now.`);
  const rows = enc.combatants ?? [];
  const tokens = await tokensFor(db, bound.cid, rows);
  const cur = currentRow(enc);
  const campaign = bound.campaign as CampaignLike;
  const seen = rows.map(r => ({ r, v: publicCreature(r, { token: r.tokenId ? tokens.get(r.tokenId) ?? null : null, campaign }) }))
    .filter(x => !x.v.hidden);
  const curView = seen.find(x => x.r.id === cur?.id);
  const head = curView
    ? `Round ${enc.round ?? 1} of **${md(bound.campaign.name)}**: it's **${md(curView.v.name)}**'s turn.`
    : `Round ${enc.round ?? 1} of **${md(bound.campaign.name)}**: a creature you cannot see is acting.`;
  const order = seen.map((x, n) => `${x.r.id === cur?.id ? '▶' : `${n + 1}.`} ${md(x.v.name)}${x.r.isDefeated && x.r.type !== 'pc' ? ' (down)' : ''}${x.r.isDelayed ? ' (delaying)' : ''}`);
  // 0.8.366 (3bSam0Dx): the table's address as a short masked link, as the turn message has it.
  return reply([head, ...order.slice(0, 40), `[Open the table](${site().origin}/campaign/${bound.cid}/vtt)`].join('\n'));
}

async function endTurn(deps: Deps, i: Interaction, discordId: string): Promise<Reply> {
  const { db } = deps;
  const serverTime = deps.serverTime ?? (() => (deps.now ?? (() => new Date()))());
  const bound = await boundCampaign(db, i.channel_id);
  if (!bound) return reply(notBound());
  const who = await memberFor(db, discordId, bound.campaign);
  if ('why' in who) return reply(who.why);
  const uid = who.uid;
  const cid = bound.cid;
  const encRef = db.doc(`campaigns/${cid}/encounter/current`);

  // A table run with the engine: the turn is the engine host's to end. The seat asks the way its own End my turn does
  // (an intent as itself — useEncounterHost checks the seat may issue it), and the host ends it when its tab is open.
  if (bound.campaign.tableEngine?.state === 'active') {
    const enc = await read(db, encRef.path) as TableEncounter | null;
    const row = currentRow(enc);
    if (!row) return reply('No fight is running right now.');
    if (row.ownerId !== uid) return reply("It isn't your turn — nothing was changed.");
    // One ask per creature per round: a second press finds it and adds nothing (a fresh intent would be handled again).
    const ref = db.doc(`campaigns/${cid}/intents/discord-${row.id}-r${enc?.round ?? 0}`);
    const fresh = await db.runTransaction(async (tx) => {
      if ((await tx.get(ref)).exists) return false;
      tx.set(ref, { uid, clientId: 'discord', handled: false, ts: serverTime(), command: { type: 'EndTurn', actorId: row.id } });
      return true;
    });
    return reply(fresh
      ? `Asked the table to end **${md(row.name)}**'s turn. The DM's table ends it as soon as it is open.`
      : `You already asked to end **${md(row.name)}**'s turn; the DM's table ends it as soon as it is open.`);
  }

  const out = await db.runTransaction(async (tx): Promise<{ ok: true; ended: string; next: TableRow | null } | { ok: false; msg: string }> => {
    const s = await tx.get(encRef);
    const enc = s.exists ? s.data() as TableEncounter : null;
    const row = currentRow(enc);
    if (!row) return { ok: false, msg: 'No fight is running right now.' };
    const [tokSnap, charSnap] = await Promise.all([
      typeof row.tokenId === 'string' && row.tokenId ? tx.get(db.doc(`campaigns/${cid}/session/current/tokens/${row.tokenId}`)) : null,
      typeof row.charId === 'string' && row.charId ? tx.get(db.doc(`characters/${row.charId}`)) : null,
    ]);
    const token = tokSnap?.exists ? tokSnap.data() : null;
    const character = charSnap?.exists ? charSnap.data() : null;
    if (!ownsRow(uid, row, { token, character })) return { ok: false, msg: "It isn't your turn — nothing was changed." };
    const patch = advanceTurnPatch(enc, uid);
    if (!patch) return { ok: false, msg: 'No fight is running right now.' };
    tx.set(encRef, { ...patch, updatedAt: serverTime(), updatedBy: uid }, { merge: true });
    const next = (enc!.combatants ?? [])[patch.turnIndex ?? 0] ?? null;
    return { ok: true, ended: String(row.name ?? 'your'), next };
  });
  if (!out.ok) return reply(out.msg);
  let nextName: string | null = null;
  if (out.next) {
    const tok = out.next.tokenId ? await read(db, `campaigns/${cid}/session/current/tokens/${out.next.tokenId}`) : null;
    const v = publicCreature(out.next, { token: tok, campaign: bound.campaign as CampaignLike });
    nextName = v.hidden ? null : v.name;
  }
  return reply(`Ended **${md(out.ended)}**'s turn.${nextName ? ` Next: **${md(nextName)}**.` : ''}`);
}
