/**
 * The campaign table tells Discord (0.8.363) — the I/O around discordTableCore.js.
 *
 * Every handle is passed in ({ db, rest, now, sleep }): discordTable.js runs these with the admin SDK and the bot's
 * token from Secret Manager; tests/unit/discord-table-1205.test.ts and scripts/qa-tmp/r363/f-discord-probe.mjs run them
 * against an in-memory Firestore / the emulator and a local fake of Discord's REST API. Nothing here logs the token,
 * a message's text, or anything a player wrote — only ids, counts and Discord's status codes.
 */
import { patientFetch } from './issueDiscordCore.js';
import { site } from './site.js';
import {
  DISCORD_API, MIRROR_CATEGORIES, CHANNEL_KINDS, CHANNEL_PROBLEMS,
  body, chunkLines, classifyFailure, escapeMd, fightEnded, planTurnPing, publicCreature, reminderDueMs, renderLine,
  turnOwner, turnStarted, turnSubject, planAsk, askStatusLine, askEditBody,
} from './discordTableCore.js';

/** A flush holds its outbox this long; a holder that died lets the next line (or the sweep) take over after it. */
export const LEASE_MS = 30_000;
/** Lines that arrive within this window of the first go out as one message. */
export const BATCH_WINDOW_MS = 2_500;
/** Lines one flush round takes; an outbox never keeps more than OUTBOX_MAX (the oldest go first). */
const FLUSH_TAKE = 40;
const OUTBOX_MAX = 200;
const SENT_IDS_KEPT = 200;

const ms = (v) => {
  if (v == null) return null;
  if (typeof v === 'number') return v;
  if (v instanceof Date) return v.getTime();
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v.seconds === 'number') return v.seconds * 1000;
  return null;
};

export const paths = {
  campaign: (cid) => `campaigns/${cid}`,
  binding: (cid) => `campaigns/${cid}/discord/binding`,
  public: (cid) => `campaigns/${cid}/discord/public`,
  encounter: (cid) => `campaigns/${cid}/encounter/current`,
  member: (cid, uid) => `campaigns/${cid}/members/${uid}`,
  pref: (cid, uid) => `campaigns/${cid}/discordPrefs/${uid}`,
  token: (cid, tokenId) => `campaigns/${cid}/session/current/tokens/${tokenId}`,
  character: (charId) => `characters/${charId}`,
  link: (uid) => `discordLinks/${uid}`,
  turn: (cid) => `discordTurns/${cid}`,
  outbox: (cid, category) => `discordOutbox/${cid}_${category}`,
  ask: (cid, askId) => `campaigns/${cid}/discordAsks/${askId}`,
};

/**
 * Discord's REST API with the bot's token, patient on 429 and 5xx (issueDiscordCore `patientFetch`: Discord's own
 * `retry_after` plus a random spread, capped inside a function's minute). Every result is
 * { ok: true, data } or { ok: false, status, code, problem } (discordTableCore `classifyFailure`).
 */
export function discordRest({ fetchFn, token, base = DISCORD_API, sleep, random, log = () => {} }) {
  async function call(method, path, payload, tag) {
    const res = await patientFetch(fetchFn, `${base}${path}`, {
      method,
      headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json', 'User-Agent': `DiscordBot (${site().origin || 'unconfigured'}, 1.0)` },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    }, { sleep, random, log, tag });
    const data = await res.json().catch(() => null);
    if (res.ok) return { ok: true, data };
    const code = typeof data?.code === 'number' ? data.code : null;
    const problem = classifyFailure(res.status, code);
    log(`discord ${method} ${tag}: ${res.status}${code != null ? `/${code}` : ''} (${problem})`);
    return { ok: false, status: res.status, code, problem };
  }
  return {
    post: (channelId, message) => call('POST', `/channels/${channelId}/messages`, message, `channel ${channelId}`),
    /** 0.8.367 (lane X): edit one of the bot's own messages (an ask settled: its buttons go). */
    edit: (channelId, messageId, message) => call('PATCH', `/channels/${channelId}/messages/${messageId}`, message, `edit ${channelId}`),
    async direct(userId, message) {
      const dm = await call('POST', '/users/@me/channels', { recipient_id: userId }, 'open dm');
      if (!dm.ok) return dm;
      return call('POST', `/channels/${dm.data?.id}/messages`, message, 'dm');
    },
  };
}

async function read(db, path) {
  const s = await db.doc(path).get();
  return s.exists ? s.data() : null;
}

/** Record what Discord said about one of the binding's channels — only when it changed (one write a change, not one
 *  a message). Writes `delivery.{kind}` alone, which handleBindingWrite ignores. */
async function noteChannel(db, cid, binding, kind, state, now) {
  if ((binding?.delivery?.[kind]?.state ?? null) === state) return;
  try {
    await db.doc(paths.binding(cid)).set({ delivery: { [kind]: { state, at: now } } }, { merge: true });
  } catch { /* the binding went away meanwhile */ }
}

/** Record whether a member's direct message got through, on their own prefs doc (their card says so). */
async function noteDirect(db, cid, uid, pref, state, now) {
  if ((pref?.delivery?.state ?? null) === state) return;
  try { await db.doc(paths.pref(cid, uid)).set({ delivery: { state, at: now } }, { merge: true }); } catch { /* gone */ }
}

/** Does `uid` run this campaign's table (the owner, or a 'dm' / 'co-dm' row — firestore.rules isDMorCoDM)? */
function runsTable(campaign, member, uid) {
  return !!uid && (uid === campaign?.dmUid || ['dm', 'co-dm'].includes(member?.role));
}

/** Everything a turn ping needs about the row whose turn it is. */
async function turnContext(db, cid, campaign, row) {
  const [token, character] = await Promise.all([
    typeof row.tokenId === 'string' && row.tokenId ? read(db, paths.token(cid, row.tokenId)) : null,
    typeof row.charId === 'string' && row.charId ? read(db, paths.character(row.charId)) : null,
  ]);
  let ownerUid = turnOwner(row, { campaign, token, character });
  if (ownerUid && !(campaign.memberUids ?? []).includes(ownerUid)) ownerUid = null; // left the campaign
  const [member, pref, link] = ownerUid
    ? await Promise.all([read(db, paths.member(cid, ownerUid)), read(db, paths.pref(cid, ownerUid)), read(db, paths.link(ownerUid))])
    : [null, null, null];
  return {
    token, character, ownerUid, pref,
    owner: ownerUid ? { uid: ownerUid, isDm: runsTable(campaign, member, ownerUid) } : null,
    mode: pref?.turnPing ?? 'name',
    discordId: link?.discordId ?? null,
    creature: publicCreature(row, { token, campaign }),
  };
}

async function deliverPlan({ db, rest, cid, binding, plan, ctx, now }) {
  const out = { channel: null, direct: null };
  if (plan.channel) {
    const r = await rest.post(plan.channel.channelId, plan.channel.body);
    out.channel = r.ok ? 'ok' : r.problem;
    await noteChannel(db, cid, binding, 'turns', out.channel, now);
  }
  if (plan.direct && ctx.ownerUid) {
    const r = await rest.direct(plan.direct.userId, plan.direct.body);
    out.direct = r.ok ? 'ok' : r.problem;
    await noteDirect(db, cid, ctx.ownerUid, ctx.pref, out.direct, now);
  }
  return out;
}

/**
 * campaigns/{cid}/encounter/current was written. A new turn → its ping and its reminder's due time; the fight over →
 * the reminder goes. Delivered at most once per turn: the claim on discordTurns/{cid} is a transaction keyed by the
 * turn, so a redelivered event (or two instances) sends nothing the second time.
 */
export async function handleEncounterWrite({ db, rest, cid, before, after, now = new Date() }) {
  if (fightEnded(before, after)) {
    await db.doc(paths.turn(cid)).delete().catch(() => {});
    return { action: 'ended' };
  }
  const subject = turnStarted(before, after);
  if (!subject) return { action: 'none' };
  const binding = await read(db, paths.binding(cid));
  if (!binding || binding.enabled === false || binding.turnPings === false) return { action: 'off' };
  const campaign = await read(db, paths.campaign(cid));
  if (!campaign || campaign.kind === 'proving') return { action: 'off' };

  const ctx = await turnContext(db, cid, campaign, subject.row);
  const plan = planTurnPing({
    cid, campaignName: campaign.name, binding, creature: ctx.creature, trueName: subject.row.name,
    owner: ctx.owner, mode: ctx.mode, discordId: ctx.discordId, round: subject.round,
  });
  const dueMs = plan.channel || plan.direct ? reminderDueMs(now.getTime(), binding.reminderHours) : null;
  const turnRef = db.doc(paths.turn(cid));
  const fresh = await db.runTransaction(async (tx) => {
    const s = await tx.get(turnRef);
    if (s.exists && s.data().turnKey === subject.key) return false;
    tx.set(turnRef, {
      cid, turnKey: subject.key, rowId: subject.row.id, round: subject.round, startedAt: now,
      reminderDueAt: dueMs != null ? new Date(dueMs) : null,
      reminderHours: dueMs != null ? Number(binding.reminderHours) : 0,
    });
    return true;
  });
  if (!fresh) return { action: 'duplicate' };
  const sent = await deliverPlan({ db, rest, cid, binding, plan, ctx, now });
  return { action: 'turn', why: plan.why, sent, reminderDueMs: dueMs };
}

/** One due reminder: claimed (so it goes once), checked against the turn the table is on NOW (a turn that moved on
 *  sends nothing — the reminder was cancelled by the turn ending), then sent to whoever the ping would go to now. */
export async function sendReminder({ db, rest, cid, now = new Date() }) {
  const turnRef = db.doc(paths.turn(cid));
  const state = await db.runTransaction(async (tx) => {
    const s = await tx.get(turnRef);
    if (!s.exists) return null;
    const d = s.data();
    const due = ms(d.reminderDueAt);
    if (due == null || due > now.getTime()) return null;
    tx.set(turnRef, { reminderDueAt: null, reminderSentAt: now }, { merge: true });
    return d;
  });
  if (!state) return { action: 'not-due' };
  const enc = await read(db, paths.encounter(cid));
  const subject = turnSubject(enc);
  if (!subject || subject.key !== state.turnKey) return { action: 'moved-on' };
  const [binding, campaign] = await Promise.all([read(db, paths.binding(cid)), read(db, paths.campaign(cid))]);
  if (!binding || !campaign) return { action: 'off' };
  const ctx = await turnContext(db, cid, campaign, subject.row);
  const plan = planTurnPing({
    cid, campaignName: campaign.name, binding, creature: ctx.creature, trueName: subject.row.name,
    owner: ctx.owner, mode: ctx.mode, discordId: ctx.discordId, round: subject.round,
    reminder: true, hoursIn: Number(state.reminderHours) || 0,
  });
  const sent = await deliverPlan({ db, rest, cid, binding, plan, ctx, now });
  return { action: 'reminder', why: plan.why, sent };
}

/** The scheduled sweep: every due reminder, then every outbox whose flusher died with lines still in it. */
export async function sweepDiscord({ db, rest, now = new Date(), sleep }) {
  const out = { reminders: 0, flushed: 0 };
  const due = await db.collection('discordTurns').where('reminderDueAt', '<=', now).limit(50).get();
  for (const d of due.docs) {
    try {
      const r = await sendReminder({ db, rest, cid: d.id, now });
      if (r.action === 'reminder') out.reminders++;
    } catch (e) { console.warn('discord: reminder failed for', d.id, e?.code ?? e?.message); }
  }
  const stranded = await db.collection('discordOutbox').where('leaseUntil', '<', now.getTime()).limit(50).get();
  for (const d of stranded.docs) {
    const { cid, category } = d.data();
    if (!cid || !category) continue;
    try {
      const binding = await read(db, paths.binding(cid));
      if (!binding) { await d.ref.delete(); continue; }
      const r = await flushOutbox({ db, rest, cid, category, binding, now: () => now, sleep });
      out.flushed += r.posted;
    } catch (e) { console.warn('discord: stranded flush failed for', d.id, e?.code ?? e?.message); }
  }
  return out;
}

// ── The mirrored log ────────────────────────────────────────────────────────────────────────────────────────────────

const lineTime = (source, e) => (source === 'combatLog' ? Number(e.ts) || 0 : ms(e.timestamp) ?? 0);

/**
 * A line was written to one of the public collections (`log`, `combatLog`, `dice`). If the DM mirrors its category to
 * a channel, it joins that category's outbox; the first line into an empty outbox takes the lease, waits
 * BATCH_WINDOW_MS for the lines that follow it (a power's attack, damage and conditions land together), then posts
 * them as few messages as fit. Lines are keyed by their document, so a redelivered event adds nothing.
 */
export async function handleLogLine({ db, rest, cid, source, id, entry, now = () => new Date(), sleep = (t) => new Promise((r) => setTimeout(r, t)), windowMs = BATCH_WINDOW_MS }) {
  if (!['log', 'combatLog', 'dice'].includes(source)) return { action: 'not-public' }; // never dmLog / dmCombatLog
  const binding = await read(db, paths.binding(cid));
  if (!binding || binding.enabled === false) return { action: 'off' };
  const line = renderLine(source, entry);
  if (!line) return { action: 'not-public' };
  const channelId = binding.channels?.[line.category]?.id;
  if (!channelId || binding.mirror?.[line.category] === false) return { action: 'category-off' };

  const ref = db.doc(paths.outbox(cid, line.category));
  const key = `${source}/${id}`;
  const t = now().getTime();
  const claim = await db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const d = s.exists ? s.data() : {};
    const lines = Array.isArray(d.lines) ? d.lines : [];
    const sent = Array.isArray(d.sentIds) ? d.sentIds : [];
    if (lines.some((l) => l.id === key) || sent.includes(key)) return 'duplicate';
    const held = typeof d.leaseUntil === 'number' && d.leaseUntil > t;
    tx.set(ref, {
      cid, category: line.category,
      lines: [...lines, { id: key, text: line.text, at: lineTime(source, entry) || t }].slice(-OUTBOX_MAX),
      leaseUntil: held ? d.leaseUntil : t + LEASE_MS,
    }, { merge: true });
    return held ? 'queued' : 'flusher';
  });
  if (claim !== 'flusher') return { action: claim };
  await sleep(windowMs);
  const r = await flushOutbox({ db, rest, cid, category: line.category, binding, now, sleep });
  return { action: 'flushed', ...r };
}

/** Post an outbox's lines until it is empty, then let the lease go (in the same transaction that finds it empty, so a
 *  line arriving at that moment is either taken by this flush or finds the lease free and starts the next). */
export async function flushOutbox({ db, rest, cid, category, binding, now = () => new Date() }) {
  const ref = db.doc(paths.outbox(cid, category));
  const channelId = binding?.channels?.[category]?.id;
  let posted = 0;
  let state = null;
  for (let round = 0; round < 25; round++) {
    const take = await db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      if (!s.exists) return null;
      const d = s.data();
      const lines = (Array.isArray(d.lines) ? d.lines : []).slice().sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
      if (lines.length === 0 || !channelId || binding?.mirror?.[category] === false) {
        tx.set(ref, { lines: [], leaseUntil: null }, { merge: true });
        return null;
      }
      const batch = lines.slice(0, FLUSH_TAKE);
      const sent = Array.isArray(d.sentIds) ? d.sentIds : [];
      tx.set(ref, {
        lines: lines.slice(batch.length),
        leaseUntil: now().getTime() + LEASE_MS,
        sentIds: [...sent, ...batch.map((l) => l.id)].slice(-SENT_IDS_KEPT),
      }, { merge: true });
      return batch;
    });
    if (!take) break;
    for (const text of chunkLines(take.map((l) => l.text))) {
      const r = await rest.post(channelId, body(text));
      state = r.ok ? 'ok' : r.problem;
      if (r.ok) posted++;
      // A channel the bot cannot reach: the rest of this batch would fail the same way. They are dropped (the
      // outbox cannot grow without bound) and the settings panel says why.
      if (!r.ok && CHANNEL_PROBLEMS.has(r.problem)) break;
    }
  }
  if (state) await noteChannel(db, cid, binding, category, state, now());
  return { posted, state };
}

// ── The binding itself ──────────────────────────────────────────────────────────────────────────────────────────────

const KIND_TEXT = { turns: 'turn pings', dice: 'dice rolls', combat: 'combat lines', events: 'table events', chat: 'table chat' };

/** The part every member may read (campaigns/{cid}/discord/public). */
export function publicOf(binding) {
  return {
    connected: true,
    enabled: binding.enabled !== false,
    turnPings: binding.enabled !== false && binding.turnPings !== false && !!binding.channels?.turns?.id,
    // 0.8.367 (lane X): the DM's "Ask players on Discord when the fight waits on them" (default off) — the hosting tab
    // reads it here to know whether to write asks at all.
    askPlayers: binding.enabled !== false && binding.askPlayers === true && !!binding.channels?.turns?.id,
    guildName: typeof binding.guildName === 'string' ? binding.guildName.slice(0, 100) : null,
    turnsChannelName: typeof binding.channels?.turns?.name === 'string' ? binding.channels.turns.name.slice(0, 100) : null,
  };
}

/** Channel id → the kinds bound to it, so a channel that is both #dice and #combat gets one message. */
function channelsOf(binding) {
  const by = new Map();
  for (const kind of CHANNEL_KINDS) {
    const id = binding.channels?.[kind]?.id;
    if (typeof id !== 'string' || !id) continue;
    by.set(id, [...(by.get(id) ?? []), kind]);
  }
  return by;
}

/**
 * campaigns/{cid}/discord/binding was written.
 *   created or re-linked (channels changed) → a hello in each channel, which is also the first check that the bot can
 *     post there; the members' public doc follows the settings;
 *   the DM pressed "Send a test message" (testRequestedAt moved) → the same, and the result per channel is written
 *     to lastTest for the panel;
 *   deleted (unlinked on either side) → everything the server kept for it goes too.
 * Writes of `delivery` / `lastTest` alone (the functions' own) change nothing here.
 */
export async function handleBindingWrite({ db, rest, cid, before, after, now = new Date() }) {
  if (!after) { await cleanupBinding({ db, cid }); return { action: 'cleaned' }; }
  const pub = publicOf(after);
  if (!before || JSON.stringify(publicOf(before)) !== JSON.stringify(pub)) {
    await db.doc(paths.public(cid)).set({ ...pub, updatedAt: now });
  }
  const relinked = !before || JSON.stringify(before.channels ?? null) !== JSON.stringify(after.channels ?? null)
    || ms(before.linkedAt) !== ms(after.linkedAt);
  const tested = ms(after.testRequestedAt) != null && ms(after.testRequestedAt) !== ms(before?.testRequestedAt);
  if (!relinked && !tested) return { action: 'settings' };

  const campaign = await read(db, paths.campaign(cid));
  const name = escapeMd(String(campaign?.name ?? 'your campaign').slice(0, 80));
  const where = site().host || site().name;
  const delivery = {};
  const results = {};
  for (const [channelId, kinds] of channelsOf(after)) {
    const what = kinds.map((k) => KIND_TEXT[k]).join(', ');
    const text = tested
      ? `Test from ${where}: this channel gets ${what} for *${name}*.`
      : `This channel is now linked to *${name}* on ${where} and gets ${what}. The DM changes this in the campaign's settings.`;
    const r = await rest.post(channelId, body(text));
    for (const k of kinds) {
      delivery[k] = { state: r.ok ? 'ok' : r.problem, at: now };
      results[k] = r.ok ? 'ok' : r.problem;
    }
  }
  try {
    await db.doc(paths.binding(cid)).update({ delivery, ...(tested ? { lastTest: { at: now, results } } : {}) });
  } catch { /* unlinked meanwhile */ }
  return { action: tested ? 'tested' : 'linked', results };
}

/** Unlinked: the members' doc, the turn and its reminder, the outboxes and the channel index entries. */
export async function cleanupBinding({ db, cid }) {
  const refs = [db.doc(paths.public(cid)), db.doc(paths.turn(cid)), ...MIRROR_CATEGORIES.map((c) => db.doc(paths.outbox(cid, c)))];
  const idx = await db.collection('discordChannels').where('cid', '==', cid).get();
  const batch = db.batch();
  for (const r of refs) batch.delete(r);
  for (const d of idx.docs) batch.delete(d.ref);
  await batch.commit();
}

// ── Asking a player (0.8.367, lane X — bLaSAHwO) ──────────────────────────────────────────────────────────────

/** Settle an ask's message: the status line, no buttons. Recorded on the ask only when Discord refused. */
async function settleAsk({ db, rest, cid, askId, ask, line, now }) {
  const post = ask?.post;
  if (!post?.channelId || !post?.messageId || !line) return { action: 'nothing-to-edit' };
  const r = await rest.edit(post.channelId, post.messageId, askEditBody(ask, line));
  if (!r.ok) {
    try { await db.doc(paths.ask(cid, askId)).set({ post: { editState: r.problem, editAt: now } }, { merge: true }); } catch { /* gone */ }
  }
  return { action: 'edited', state: r.ok ? 'ok' : r.problem };
}

/**
 * campaigns/{cid}/discordAsks/{askId} was written.
 *   created  → post it in the turn channel, mentioning the hero's player, with a button per choice — or write why not
 *              (`post.state`: off | no-channel | not-member | not-linked) for the DM's Monsters panel. Claimed in a
 *              transaction first, so a redelivered event posts nothing the second time.
 *   settled  → the table answered it (state → closed), or the API's answer came back from the host (`result`): the
 *              message is edited to say so and its buttons go.
 *   deleted  → the fight ended (the run's docs are cleared): an open question's message says so.
 * The function's own `post` writes change nothing here.
 */
export async function handleAskWrite({ db, rest, cid, askId, before, after, now = new Date() }) {
  if (!after) {
    if (before && before.state === 'open' && before.post?.messageId) return settleAsk({ db, rest, cid, askId, ask: before, line: askStatusLine(null), now });
    return { action: 'none' };
  }
  if (before) {
    const closed = before.state === 'open' && after.state === 'closed';
    const resulted = !before.result && !!after.result;
    if (!closed && !resulted) return { action: 'none' };
    return settleAsk({ db, rest, cid, askId, ask: after, line: askStatusLine(after), now });
  }

  // A new ask: claim it (one post per ask, whatever Firebase redelivers).
  const ref = db.doc(paths.ask(cid, askId));
  const claimed = await db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists || s.data().post) return false;
    tx.set(ref, { post: { state: 'posting', at: now } }, { merge: true });
    return true;
  });
  if (!claimed) return { action: 'duplicate' };
  const [binding, campaign] = await Promise.all([read(db, paths.binding(cid)), read(db, paths.campaign(cid))]);
  const link = after.ownerUid ? await read(db, paths.link(after.ownerUid)) : null;
  const plan = planAsk({ cid, askId, binding, campaign, ask: after, ownerDiscordId: link?.discordId ?? null });
  if (plan.state !== 'post') {
    await ref.set({ post: { state: plan.state, at: now } }, { merge: true });
    return { action: 'not-posted', state: plan.state };
  }
  const r = await rest.post(plan.channel.channelId, plan.channel.body);
  await noteChannel(db, cid, binding, 'turns', r.ok ? 'ok' : r.problem, now);
  if (!r.ok) {
    await ref.set({ post: { state: r.problem, at: now } }, { merge: true });
    return { action: 'not-posted', state: r.problem };
  }
  const post = { state: 'ok', channelId: plan.channel.channelId, messageId: String(r.data?.id ?? ''), content: plan.channel.content, at: now };
  await ref.set({ post }, { merge: true });
  // Answered at the table (or the fight ended) while the message was on its way: settle it now.
  const fresh = await read(db, paths.ask(cid, askId));
  if (!fresh) return { action: 'posted', settled: (await settleAsk({ db, rest, cid, askId, ask: { ...after, post }, line: askStatusLine(null), now })).state };
  const line = askStatusLine(fresh);
  if (line) return { action: 'posted', settled: (await settleAsk({ db, rest, cid, askId, ask: { ...fresh, post }, line, now })).state };
  return { action: 'posted', messageId: post.messageId };
}
