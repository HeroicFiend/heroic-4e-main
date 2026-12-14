/**
 * The campaign table tells Discord (0.8.363, Discord Nov 30 — "ping that person … when their turn comes
 * up", "a second ping after a set amount of time if it's still their turn", "parts of the VTT's activity log
 * auto-copy to a chosen Discord channel"). The pure half: what is posted, to whom, and when — no Firebase, no network.
 * The triggers are in discordTable.js, the I/O in discordTableJobs.js; tests/unit/discord-table-1205.test.ts pins this.
 *
 * Where things live (all written by the server except where said):
 *   campaigns/{cid}/discord/binding   the DM team's: the Discord server and channels the campaign is bound to (written
 *                                     by `/heroic link` through the API), the DM's switches (enabled, turnPings,
 *                                     reminderHours, mirror.{dice,combat,events,chat} — the DM writes these and
 *                                     testRequestedAt), and the delivery state the functions write back.
 *   campaigns/{cid}/discord/public    every member's: connected, turnPings, the server's and turn channel's names.
 *   campaigns/{cid}/discordPrefs/{uid} the member's own: how they hear their turn (name | mention | dm).
 *   discordChannels/{channelId}       server-only index: which campaign a channel is bound to (slash commands).
 *   discordTurns/{cid}                server-only: the turn that last started, and its reminder's due time.
 *   discordOutbox/{cid}_{category}    server-only: mirrored log lines waiting for their batch.
 *   campaigns/{cid}/discordAsks/{id}  0.8.367: a question to a player whose hero's window waits (the hosting DM tab
 *                                     writes it; the functions write `post`, the API `answer`, the host `result`).
 *
 * What may reach Discord: ONLY what every player of the campaign already reads. The mirror reads the public
 * collections (`log`, `combatLog`, `dice`) and never `dmLog`, `dmCombatLog` or a combat entry's `private/dm` — lane D
 * writes a DM-only line to those (client utils/logAudience.ts), so it cannot reach Discord by construction. On top of
 * that the same per-reader rules the session log panel applies to a player (utils/combatLogLine.ts
 * `combatEntryVisible`, SessionLogPanel `visible`) are applied here with the reader being a player, and a turn ping
 * names a creature the way players are shown it (utils/creatureView.ts) and says nothing about a hidden one.
 */

import { siteLink } from './site.js';

export const DISCORD_API = 'https://discord.com/api/v10';

/** Mirrored-log categories, as the session log panel files them (SessionLogPanel.vue filters). */
export const MIRROR_CATEGORIES = ['dice', 'combat', 'events', 'chat'];
/** Channel kinds a campaign may bind: the turn channel and one per mirrored category. */
export const CHANNEL_KINDS = ['turns', ...MIRROR_CATEGORIES];
/** How a member hears their turn. 'name' (the default) never mentions anyone. */
export const PING_MODES = ['name', 'mention', 'dm'];
/** The reminder delays the DM may pick, in hours (0 = no reminder). */
export const REMINDER_HOURS = [0, 1, 2, 4, 6, 8, 12, 18, 24, 36, 48];

/** Discord's message cap is 2000 characters; a batch stays under it with room to spare. */
export const MESSAGE_MAX = 1900;
/** One mirrored line is cut here, so one long chat line cannot take a whole message. */
export const LINE_MAX = 400;
/** Message flag: links stay links, no preview cards. */
export const SUPPRESS_EMBEDS = 1 << 2;

// ── Small helpers ───────────────────────────────────────────────────────────────────────────────────────────────────

const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const clip = (s, n) => { const t = str(s).trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/** Discord markdown in a name or a line ("**", "_", "~", "|", "`", ">" at a line start) read as text. */
export function escapeMd(s) {
  return str(s).replace(/([\\*_~|`])/g, '\\$1').replace(/^>/gm, '\\>');
}

/** A message body that can mention nobody except the users named (never @everyone, @here or a role, whatever a
 *  character's name or a chat line says). */
export function body(content, mentionUserIds = []) {
  const users = mentionUserIds.filter((x) => typeof x === 'string' && /^\d{5,25}$/.test(x));
  return { content, flags: SUPPRESS_EMBEDS, allowed_mentions: { parse: [], users } };
}

/** The table's address on this site (functions/site.js), or null when SITE_ORIGIN is not set. */
export const tableUrl = (cid) => siteLink(`/campaign/${encodeURIComponent(cid)}/vtt`);
/** 0.8.366 (3bSam0Dx — "shortening the long link from the bot to display as something like 'VTT link' would shrink
 *  that message to 2 lines rather than 4 on mobile Discord"): the table's address as a masked link, "Open the table". */
export const tableLink = (cid) => { const url = tableUrl(cid); return url ? `[Open the table](${url})` : ''; };

// ── Turns ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The turn an encounter document is on, or null when no fight runs. `key` changes exactly when a new turn starts:
 * another creature is up, the round turned (a creature alone in the order), or a turn advance was recorded
 * (`turnSeq`, client utils/encounterLifecycle.ts — the DM's Next, a player's End my turn, the start of a fight). An
 * engine table's mirror (useEngineMirrors) writes no `turnSeq`, and its turns still change the creature or the round.
 * A re-sort of the order that leaves the same creature up, an HP change or a boundary claim is not a new turn.
 */
export function turnSubject(enc) {
  if (!enc || enc.active !== true) return null;
  const rows = Array.isArray(enc.combatants) ? enc.combatants : [];
  const idx = Number.isInteger(enc.turnIndex) ? enc.turnIndex : 0;
  const row = rows[idx];
  if (!row || typeof row.id !== 'string' || !row.id) return null;
  const round = Number.isInteger(enc.round) && enc.round > 0 ? enc.round : 1;
  const seq = Number.isInteger(enc.turnSeq) ? enc.turnSeq : null;
  return { key: `${round}:${row.id}:${seq ?? ''}`, round, row, turnSeq: seq };
}

/** The turn that started with this write, or null. */
export function turnStarted(before, after) {
  const a = turnSubject(after);
  if (!a) return null;
  const b = turnSubject(before);
  return b && b.key === a.key ? null : a;
}

/** The fight ended (or the document went away) with this write. */
export function fightEnded(before, after) {
  return !!(before && before.active === true) && !(after && after.active === true);
}

/**
 * Whose turn it is, as a site uid: the "Played by" hand-over of the character (campaign.controlGrants), else the
 * token's owner, else the character's owner, else the row's owner — the same people firestore.rules
 * `ownsCombatant` lets end the turn, in the order that names the PLAYER of a hero the DM put in the order.
 */
export function turnOwner(row, { campaign, token, character } = {}) {
  const charId = typeof row?.charId === 'string' && row.charId ? row.charId : null;
  const grant = charId ? campaign?.controlGrants?.[charId] : null;
  if (typeof grant === 'string' && grant) return grant;
  if (typeof token?.ownerId === 'string' && token.ownerId) return token.ownerId;
  if (typeof character?.ownerUid === 'string' && character.ownerUid) return character.ownerUid;
  return typeof row?.ownerId === 'string' && row.ownerId ? row.ownerId : null;
}

/** firestore.rules `ownsCombatant`, as the server checks it for `/heroic endturn` (the same three ways). */
export function ownsRow(uid, row, { token, character } = {}) {
  if (!uid || !row) return false;
  return row.ownerId === uid
    || (typeof row.tokenId === 'string' && token?.ownerId === uid)
    || (typeof row.charId === 'string' && character?.ownerUid === uid);
}

// ── What players are shown of a creature (client utils/creatureView.ts, the parts a turn line needs) ──────────────

const onPartySide = (t) => !!(t?.isPlayerControlled || t?.characterId || t?.alignment === 'ally');
const isSecretKeeper = (t) => !onPartySide(t) && !t?.trapData;
function nameShown(t, showMonsterNames) {
  if (!isSecretKeeper(t)) return true;
  return typeof t?.reveal?.name === 'boolean' ? t.reveal.name : showMonsterNames;
}
/** creatureView.ts `shownName`. */
export function shownName(t, showMonsterNames) {
  if (nameShown(t, showMonsterNames)) return str(t.name);
  const alias = str(t.alias).trim();
  if (alias) return alias.slice(0, 60);
  const label = str(t.label).trim();
  return label ? label.slice(0, 40) : 'Unknown creature';
}

/**
 * A creature in the order as the players know it: `{ name, hidden, partySide }`. Hidden = the players are not shown it
 * at all — its token is hidden, it is the DM's hidden character (campaign.hiddenCharacterIds), or an engine run says
 * the party cannot see it (`isHidden` on an engine table's mirror) — and then nothing about its turn is posted where
 * players read. At a table run by hand, `isHidden` on a row with a token says nothing (every monster row used to be
 * written with it); a tokenless row the DM added hidden is listed to players as "Unknown creature", and named so here.
 */
export function publicCreature(row, { token = null, campaign = null } = {}) {
  const showMonsterNames = campaign?.settings?.showMonsterNames !== false;
  const engine = campaign?.tableEngine?.state === 'active';
  const hiddenChars = Array.isArray(campaign?.hiddenCharacterIds) ? campaign.hiddenCharacterIds : [];
  const charId = str(row?.charId) || str(token?.characterId);
  if (token?.hidden === true) return { name: null, hidden: true, partySide: onPartySide(token) };
  if (charId && hiddenChars.includes(charId)) return { name: null, hidden: true, partySide: true };
  if (engine && row?.isHidden === true) return { name: null, hidden: true, partySide: row?.type === 'pc' };
  if (row?.type === 'pc') return { name: str(row.name) || 'A hero', hidden: false, partySide: true };
  if (token) {
    const partySide = onPartySide(token);
    return { name: shownName({ ...token, name: str(token.name) || str(row.name) }, showMonsterNames), hidden: false, partySide };
  }
  if (row?.isHidden === true) return { name: 'Unknown creature', hidden: false, partySide: false };
  if (row?.type === 'npc') return { name: str(row.name) || 'A creature', hidden: false, partySide: false };
  return { name: showMonsterNames ? (str(row?.name) || 'A creature') : 'Unknown creature', hidden: false, partySide: false };
}

/**
 * The turn ping (or its reminder) for a turn that has started.
 *   binding     campaigns/{cid}/discord/binding
 *   creature    publicCreature() of the row whose turn it is
 *   owner       { uid, isDm } — turnOwner(), and whether that uid runs the table
 *   mode        the owner's discordPrefs `turnPing` ('name' when absent)
 *   discordId   the owner's linked Discord account (discordLinks/{uid}.discordId), or null
 * Returns { channel: { channelId, body } | null, direct: { userId, body } | null, why }.
 *
 * - A hidden creature's turn is never posted to the channel; its owner hears it by direct message only if they asked
 *   for direct messages (a DM's own hidden monster: the true name is theirs to know).
 * - A player's turn is posted by the character's name. "mention" adds a mention of that player and only that
 *   player; "dm" also sends them a direct message. Without a linked Discord account both fall back to the name line.
 * - A creature the DM runs is posted only when the DM asked to be told (mention or dm) — otherwise a monster-heavy
 *   round would fill the channel with lines nobody asked for.
 */
export function planTurnPing({ cid, campaignName, binding, creature, trueName = null, owner, mode, discordId, round, reminder = false, hoursIn = 0 }) {
  const none = (why) => ({ channel: null, direct: null, why });
  if (!binding || binding.enabled === false) return none('off');
  if (binding.turnPings === false) return none('turn-pings-off');
  const channelId = binding.channels?.turns?.id ?? null;
  const m = PING_MODES.includes(mode) ? mode : 'name';
  const linked = typeof discordId === 'string' && /^\d{5,25}$/.test(discordId) ? discordId : null;
  const where = campaignName ? ` in *${escapeMd(clip(campaignName, 80))}*` : '';
  // With no site address set there is no link, and no stray space where it would have been.
  const linkText = tableLink(cid);
  const link = linkText ? ` ${linkText}` : '';
  const since = reminder && hoursIn > 0 ? ` — ${hoursIn} hour${hoursIn === 1 ? '' : 's'} in` : '';
  /** "It's **Kael**'s turn (round 3) in *Keep*." · to the owner: "Your turn: **Kael** (round 3) in *Keep*." */
  const say = (who, yours) => {
    const head = reminder ? (yours ? `Still your turn: ${who}` : `Still ${who}'s turn`) : (yours ? `Your turn: ${who}` : `It's ${who}'s turn`);
    return `${head}${since} (round ${round})${where}.`;
  };

  if (creature.hidden) {
    if (m === 'dm' && linked && owner?.uid) {
      const who = `**${escapeMd(clip(trueName ?? 'A hidden creature', 80))}**`;
      return { channel: null, direct: { userId: linked, body: body(`${say(who, true)} It is hidden from the players, so nothing was posted in the channel.${link}`) }, why: 'hidden-direct' };
    }
    return none('hidden');
  }

  const who = `**${escapeMd(clip(creature.name ?? 'A creature', 80))}**`;
  if (owner?.isDm && !creature.partySide && m === 'name') return none('dm-not-asked');

  const mention = m === 'mention' && linked;
  const channel = channelId
    ? { channelId, body: mention ? body(`<@${linked}> ${say(who, false)}${link}`, [linked]) : body(`${say(who, false)}${link}`) }
    : null;
  const direct = m === 'dm' && linked ? { userId: linked, body: body(`${say(who, true)}${link}`) } : null;
  if (!channel && !direct) return none('no-channel');
  return { channel, direct, why: mention ? 'mention' : direct ? 'direct' : 'name' };
}

/** When the reminder for a turn that started at `startedMs` is due, or null for none. */
export function reminderDueMs(startedMs, hours) {
  const h = Number(hours);
  if (!Number.isFinite(h) || h <= 0 || !Number.isFinite(startedMs)) return null;
  return startedMs + Math.round(h * 3600_000);
}

// ── The mirrored log ────────────────────────────────────────────────────────────────────────────────────────────────

const COMBAT_TYPES = new Set(['damage', 'heal', 'condition', 'attack', 'power', 'round', 'encounter-start', 'encounter-end', 'initiative', 'turn', 'death-save']);

/** Which category a line of a public collection is filed under, or null when it is not mirrored at all. */
export function mirrorCategory(source, e) {
  if (!e || typeof e !== 'object') return null;
  if (source === 'dice') return e.isPrivate === true ? null : 'dice';
  if (source === 'combatLog') {
    if (!combatEntryVisible(e)) return null;
    if (e.kind === 'roll') return 'dice';
    if (e.kind === 'note' || e.kind === 'rest' || e.kind === 'xp') return 'events';
    return 'combat';
  }
  if (source === 'log') {
    const msg = str(e.message);
    // SessionLogPanel `visible`: an old whisper or an old DM /note is not every player's to read.
    if (msg.startsWith('[Whisper to ')) return null;
    if (e.type === 'note' && e.actorName === 'DM') return null;
    if (e.type === 'chat') return 'chat';
    // The table's attack and damage lines are notes with an outcome tint (VttPage `logEvent`).
    if (COMBAT_TYPES.has(e.type) || e.tone === 'hit' || e.tone === 'miss' || e.tone === 'crit') return 'combat';
    return 'events';
  }
  return null; // dmLog, dmCombatLog, private/dm and anything else: never
}

// client utils/combatLogLine.ts, with the reader a player (canSeeMath = false)
export function combatEntryVisible(e) {
  if (!e?.actor?.hidden || e.kind === 'note') return true;
  return (e.kind === 'power' || e.kind === 'damage') && (e.targets ?? []).some((t) => t.side === 'pc' || t.side === 'ally');
}
const actorName = (e) => (e.actor?.hidden ? '???' : str(e.actor?.name));
const targetName = (e, t) => (e.actor?.hidden && t.side === 'enemy' ? '???' : str(t.name));

/** packages/shared/src/combat/logEntries.ts `combatLogHeadline` (pinned to it by the parity test). */
export function combatLogHeadline(e, opts = {}) {
  const actor = opts.actorName ?? e.actor.name;
  const nameOf = opts.targetName ?? ((t) => t.name);
  const targets = e.targets ?? [];
  const hits = targets.filter((t) => t.outcome === 'hit' || t.outcome === 'crit').length;
  const misses = targets.filter((t) => t.outcome === 'miss').length;
  const total = targets.reduce((s, t) => s + (t.damage?.total ?? 0), 0);
  const types = [...new Set(targets.map((t) => t.damage?.type).filter((x) => !!x))];
  const dmg = total > 0 ? ` — ${total}${types.length === 1 ? ` ${types[0]}` : ''} damage` : '';
  if (e.power && targets.length === 1 && !e.targeting?.sizeText) {
    const t = targets[0];
    const verb = t.outcome === 'crit' ? 'crits' : t.outcome === 'hit' ? 'hits' : t.outcome === 'miss' ? 'misses' : null;
    if (verb) return `${actor} ${verb} ${nameOf(t)} with ${e.power.name}${dmg}`;
    return `${actor} uses ${e.power.name} → ${nameOf(t)}${dmg}`;
  }
  const named = [...new Set(targets.map((t) => nameOf(t)))];
  const tgt = e.targeting?.sizeText ? ` → ${e.targeting.sizeText}` : (named.length === 1 ? ` → ${named[0]}` : '');
  const tally = (hits + misses) > 1 ? ` (${hits} hit${hits === 1 ? '' : 's'}, ${misses} miss${misses === 1 ? '' : 'es'})`
    : (hits + misses) === 1 ? (hits ? ' (hit)' : ' (miss)') : '';
  return e.power ? `${actor} uses ${e.power.name}${tgt}${tally}${dmg}` : `${actor}${tgt}${tally}${dmg}`;
}

/** client utils/combatLogLine.ts `combatEntrySummary(e, false)` (pinned to it by the parity test). */
export function combatEntrySummary(e) {
  const actor = actorName(e);
  if ((e.kind === 'power' || e.kind === 'damage') && (e.power || (e.targets?.length ?? 0) > 0)) {
    return combatLogHeadline(e, { actorName: actor, targetName: (t) => targetName(e, t) });
  }
  if (e.kind === 'skill' && e.check) {
    const dc = e.check.dc != null ? ` vs DC ${e.check.dc}` : '';
    const res = e.check.success == null ? '' : e.check.success ? ' — success' : ' — failure';
    const total = e.check.total != null ? ` (${e.check.total})` : '';
    return `${actor} rolls ${e.check.skill}${total}${dc}${res}`;
  }
  if (e.kind === 'challenge' && e.check) return `${actor}: ${e.check.skill} — ${e.check.tally ?? ''}`;
  if ((e.kind === 'save' || e.kind === 'death-save') && e.check) {
    const res = e.note ?? (e.check.success == null ? '' : e.check.success ? 'saves' : 'fails');
    return `${actor} — ${e.check.skill}: ${e.check.total ?? '?'} — ${res}`;
  }
  return e.note ?? `${actor} — ${e.kind}`;
}

// client utils/diceLine.ts (pinned by the parity test)
function termsOf(expression) {
  const normalized = str(expression).replace(/\s+/g, '').toLowerCase();
  if (!normalized) return null;
  const parts = normalized.replace(/^([^+-])/, '+$1').match(/[+-][^+-]*/g);
  if (!parts || parts.join('') !== normalized.replace(/^([^+-])/, '+$1')) return null;
  const out = [];
  for (const part of parts) {
    const sign = part[0] === '-' ? -1 : 1;
    const b = part.slice(1);
    const m = b.match(/^(\d*)d(\d+)(?:k([hl])(\d+))?$/);
    if (m) {
      const count = Math.min(parseInt(m[1] || '1', 10), 100);
      const keep = m[4] ? Math.min(parseInt(m[4], 10), count) : null;
      out.push({ sign, dice: { count, sides: parseInt(m[2], 10), keep } });
      continue;
    }
    if (/^\d+$/.test(b)) { out.push({ sign, flat: parseInt(b, 10) }); continue; }
    return null;
  }
  return out;
}
export function diceBreakdown(expression, results, total) {
  const dice = (results ?? []).filter((n) => typeof n === 'number' && Number.isFinite(n));
  if (dice.length === 0) return null;
  const terms = termsOf(expression);
  const fallback = `[${dice.join(', ')}]`;
  if (!terms) return fallback;
  let at = 0;
  let sum = 0;
  const bits = [];
  for (const t of terms) {
    if (t.dice) {
      const n = t.dice.keep ?? t.dice.count;
      const mine = dice.slice(at, at + n);
      if (mine.length !== n) return fallback;
      at += n;
      sum += t.sign * mine.reduce((s, v) => s + v, 0);
      bits.push(`${t.sign < 0 ? '-' : bits.length ? '+' : ''}[${mine.join(', ')}]`);
    } else if (t.flat != null) {
      sum += t.sign * t.flat;
      bits.push(`${t.sign < 0 ? '-' : bits.length ? '+' : ''}${t.flat}`);
    }
  }
  if (at !== dice.length || sum !== total) return fallback;
  return bits.join('');
}
export function diceLine(expression, results, total) {
  const mid = diceBreakdown(expression, results, total);
  return mid ? `${expression} = ${mid} = ${total}` : `${expression} = ${total}`;
}

/** One line of a public collection as it reads in Discord, or null when it is not every player's to read. */
export function renderLine(source, e) {
  const category = mirrorCategory(source, e);
  if (!category) return null;
  let text;
  if (source === 'dice') {
    const who = escapeMd(clip(e.rollerName || 'Someone', 60));
    const label = e.label ? `${escapeMd(clip(e.label, 120))}: ` : '';
    text = `🎲 **${who}** — ${label}${escapeMd(diceLine(str(e.expression), e.results, Number(e.total) || 0))}`;
  } else if (source === 'combatLog') {
    text = escapeMd(combatEntrySummary(e));
    if (e.round) text = `R${e.round} · ${text}`;
  } else {
    const msg = escapeMd(str(e.message));
    text = e.type === 'chat' ? `**${escapeMd(clip(e.actorName || 'Someone', 60))}**: ${msg}` : msg;
  }
  text = clip(text, LINE_MAX);
  return text ? { category, text } : null;
}

/** Lines into messages of at most `max` characters, in order (a line is never split; LINE_MAX keeps each short). */
export function chunkLines(lines, max = MESSAGE_MAX) {
  const out = [];
  let cur = '';
  for (const raw of lines) {
    const line = clip(raw, Math.min(LINE_MAX, max));
    if (!line) continue;
    if (cur && cur.length + 1 + line.length > max) { out.push(cur); cur = ''; }
    cur = cur ? `${cur}\n${line}` : line;
  }
  if (cur) out.push(cur);
  return out;
}

// ── Asking a player (0.8.367, lane X — bLaSAHwO) ──────────────────────────────────────────────────────────────
//
// In a fight the table runs, a window opened for a player's hero (an opportunity attack, an interrupt, a reaction, a free
// action on a hit, an offer) waits for that player. With the DM's "Ask players on Discord" switch on, the hosting tab
// writes campaigns/{cid}/discordAsks/{askId} (client utils/discordAsk.ts builds it from the PUBLISHED, masked party view —
// nothing a player at the table could not read) and the bot posts it in the turn channel with one button per choice. A
// press reaches the API (packages/server/src/services/discordAsk.ts), never this module.

/** custom_id prefix of an ask's buttons: `h4a|<askId>|<option index>` (client utils/discordAsk.ts `askCustomId`). */
export const ASK_PREFIX = 'h4a';
/** Discord's button styles: primary (blurple) for a use, secondary (grey) for the decline. */
const BUTTON_PRIMARY = 1;
const BUTTON_SECONDARY = 2;

/** Button rows for an ask: at most 5 buttons a row, labels ≤ 80, custom_id ≤ 100 (ask ids are ≤ 60). */
export function askComponents(askId, options) {
  const buttons = (Array.isArray(options) ? options : []).slice(0, 25).map((o, i) => ({
    type: 2,
    style: o?.decline ? BUTTON_SECONDARY : BUTTON_PRIMARY,
    label: clip(o?.label || `Choice ${i + 1}`, 80),
    custom_id: `${ASK_PREFIX}|${askId}|${i}`.slice(0, 100),
  }));
  const rows = [];
  for (let i = 0; i < buttons.length; i += 5) rows.push({ type: 1, components: buttons.slice(i, i + 5) });
  return rows;
}

/**
 * What to do with a new ask: post it, or say why not (the DM's Monsters panel reads the reason).
 *   binding         campaigns/{cid}/discord/binding (the DM's switches: enabled, askPlayers; the turn channel)
 *   campaign        campaigns/{cid}
 *   askId, ask      the ask's id and document
 *   ownerDiscordId  discordLinks/{ask.ownerUid}.discordId, or null
 * Returns { state, channel?: { channelId, body, content } }.
 */
export function planAsk({ cid, askId, binding, campaign, ask, ownerDiscordId }) {
  if (!binding || binding.enabled === false || binding.askPlayers !== true) return { state: 'off' };
  if (!campaign || campaign.kind === 'proving') return { state: 'off' };
  const channelId = binding.channels?.turns?.id ?? null;
  if (!channelId) return { state: 'no-channel' };
  if (!ask?.ownerUid || !(campaign.memberUids ?? []).includes(ask.ownerUid)) return { state: 'not-member' };
  const linked = typeof ownerDiscordId === 'string' && /^\d{5,25}$/.test(ownerDiscordId) ? ownerDiscordId : null;
  if (!linked) return { state: 'not-linked' };
  const content = clip([`<@${linked}> ${str(ask.text)}`, tableLink(cid)].filter(Boolean).join('\n'), MESSAGE_MAX);
  return { state: 'post', channel: { channelId, content, body: { ...body(content, [linked]), components: askComponents(askId, ask.options) } } };
}

/** The line an ask's message ends with once it is settled (buttons gone), or null while it is still open. */
export function askStatusLine(ask) {
  if (!ask) return 'The fight ended before this was answered.';
  if (ask.result && ask.answer) {
    const who = /^\d{5,25}$/.test(str(ask.answer.discordId)) ? `<@${ask.answer.discordId}>` : 'Someone';
    const what = `**${escapeMd(clip(str(ask.answer.label), 80))}**`;
    return ask.result.accepted
      ? `${who} chose ${what}. The table took it.`
      : `${who} chose ${what}, but the table did not take it${ask.result.reason ? ` (${escapeMd(clip(str(ask.result.reason), 160))})` : ''}. Nothing was changed.`;
  }
  if (ask.state === 'closed') return ask.closedHow === 'ended' ? 'The fight ended before this was answered.' : 'Answered at the table.';
  return null;
}

/** The edit that settles an ask's message: what was posted, the status line, no buttons, nobody pinged again. */
export function askEditBody(ask, line) {
  const base = str(ask?.post?.content);
  const content = clip(base ? `${base}\n\n${line}` : line, MESSAGE_MAX);
  return { content, flags: SUPPRESS_EMBEDS, allowed_mentions: { parse: [], users: [] }, components: [] };
}

// ── Talking to Discord ──────────────────────────────────────────────────────────────────────────────────────────────

/**
 * What a refusal from Discord means for the DM's settings panel.
 *   no-access      403 / 50001 — the bot is not in the server any more, or cannot see the channel
 *   no-permission  403 / 50013 — it can see the channel but may not post there
 *   channel-gone   404 / 10003 — the channel was deleted
 *   dm-closed      403 / 50007 — the member does not take direct messages from this server's members
 *   bad-token      401 — the bot's token was reset (the owner's to fix)
 *   rate-limited   429 that outlasted every wait
 *   discord-error  5xx that outlasted every wait
 */
export function classifyFailure(status, code) {
  if (status === 401) return 'bad-token';
  if (code === 50007) return 'dm-closed';
  if (code === 50013) return 'no-permission';
  if (code === 10003 || (status === 404 && code == null)) return 'channel-gone';
  if (code === 50001 || status === 403) return 'no-access';
  if (status === 429) return 'rate-limited';
  if (status >= 500) return 'discord-error';
  return 'error';
}

/** Problems that say the CHANNEL (or the bot's place in the server) is wrong, as opposed to one message or member. */
export const CHANNEL_PROBLEMS = new Set(['no-access', 'no-permission', 'channel-gone', 'bad-token']);

/** A sentence for each state, for the settings panel and the test result (the client has its own copy to render). */
export const PROBLEM_TEXT = {
  ok: 'Posting works.',
  'no-access': 'The bot cannot see this channel — it was removed from the server, or the channel is private to it.',
  'no-permission': 'The bot can see this channel but may not post in it (it needs Send Messages and Embed Links).',
  'channel-gone': 'This channel no longer exists.',
  'dm-closed': 'Discord would not deliver a direct message to this member.',
  'bad-token': "The site's bot cannot sign in to Discord right now (the site owner has been told).",
  'rate-limited': 'Discord asked us to slow down and the message was dropped; the next one will try again.',
  'discord-error': 'Discord had a problem; the next message will try again.',
  error: 'Discord refused the message.',
};
