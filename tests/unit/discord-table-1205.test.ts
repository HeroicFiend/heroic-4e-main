/**
 * (Discord, Nov 30 — D-6): "ping that person in a channel of their choice (or as a direct message if they
 * prefer) when their turn comes up … a second ping after a set amount of time if it's still their turn … parts of the
 * VTT's activity log auto-copy to a chosen Discord channel." The owner (Dec 5): the site's own bot, invited by a DM to
 * their server, with commands players can use there.
 *
 * Pins, against an in-memory Firestore (tests/unit/fakes/fake-firestore.mjs — optimistic transactions, so races are
 * real) and a local fake of Discord's REST API (tests/unit/fakes/fake-discord.mjs — nothing leaves the machine):
 *   - message building and the mention rules (planTurnPing), never @everyone;
 *   - the audience filter: a hidden monster's line never reaches Discord (lane D's routing, then the mirror);
 *   - batching and back-off (one message for a burst; 429 waited out with Discord's retry_after);
 *   - the reminder: scheduled from the turn's start, sent once, cancelled when the turn ends;
 *   - link codes: issued to the DM team only, stored hashed, single use, short-lived;
 *   - command authorisation: a stranger, a linked non-member, a member whose turn it is not, the acting player;
 *   - the API's copies of the table's reducers agree with the client's (tableTurn.ts vs encounterLifecycle.ts).
 *
 * Run: node --import tsx --test tests/unit/discord-table-1205.test.ts
 */
import { describe, it, beforeEach } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
// @ts-expect-error — plain JS modules of the functions package and the test fakes
import * as core from '../../functions/discordTableCore.js';
// @ts-expect-error — plain JS module of the functions package
import { discordRest, handleBindingWrite, handleEncounterWrite, handleLogLine, sendReminder, sweepDiscord, paths } from '../../functions/discordTableJobs.js';
// @ts-expect-error — test fake
import { createFakeFirestore } from './fakes/fake-firestore.mjs';
// @ts-expect-error — test fake
import { createFakeDiscord } from './fakes/fake-discord.mjs';
import { mintLinkCode, handleHeroic, codeHash, normalizeCode, LINK_CODE_TTL_MS } from '../../packages/server/src/services/discordCampaign.ts';
import * as serverTurn from '../../packages/server/src/services/tableTurn.ts';
import { advanceTurnPatch as clientAdvance } from '../../packages/client/src/utils/encounterLifecycle.ts';
import { shownName as clientShownName } from '../../packages/client/src/utils/creatureView.ts';
import { routeLine } from '../../packages/client/src/utils/logAudience.ts';
import { combatEntrySummary as clientSummary } from '../../packages/client/src/utils/combatLogLine.ts';
import { diceLine as clientDiceLine } from '../../packages/client/src/utils/diceLine.ts';

// These checks pin the live site's own strings: the site's settings as production sets them (read on first use).
process.env.SITE_ORIGIN = 'https://heroic4e.com';

const CID = 'c1';
const T0 = new Date('2026-12-05T12:00:00Z');
const H = 3600_000;
const at = (ms: number) => new Date(T0.getTime() + ms);
const ID = { p1: '111111111111111111', p2: '222222222222222222', dm: '999999999999999999', stranger: '333333333333333333', outsiderLinked: '444444444444444444' };
const CH = { turns: '500000000000000001', dice: '500000000000000002', combat: '500000000000000003', other: '500000000000000009' };

const rows = () => ([
  { id: 'rKael', name: 'Kael', type: 'pc', charId: 'chKael', tokenId: 'tKael', ownerId: 'dm', initiative: 20, initiativeModifier: 2, isDefeated: false, isDelayed: false },
  { id: 'rGob', name: 'Goblin Cutter', type: 'monster', tokenId: 'tGob', ownerId: 'dm', initiative: 15, initiativeModifier: 1, isHidden: true },
  { id: 'rDrake', name: 'Ambush Drake', type: 'monster', tokenId: 'tHid', ownerId: 'dm', initiative: 12, initiativeModifier: 1, isHidden: true },
  { id: 'rMira', name: 'Mira', type: 'pc', charId: 'chMira', tokenId: 'tMira', ownerId: 'dm', initiative: 8, initiativeModifier: 0 },
]);
const enc = (turnIndex: number, extra: Record<string, unknown> = {}) => ({ active: true, round: 1, turnIndex, turnSeq: turnIndex + 1, combatants: rows(), ...extra });

function seedWorld(db: any, { binding = true } = {}) {
  db.seed(`campaigns/${CID}`, {
    name: 'Keep on the Shadowfell', dmUid: 'dm', memberUids: ['dm', 'p1', 'p2', 'codm'], settings: { showMonsterNames: false },
    controlGrants: {}, hiddenCharacterIds: [],
  });
  db.seed(`campaigns/${CID}/members/dm`, { role: 'dm' });
  db.seed(`campaigns/${CID}/members/codm`, { role: 'co-dm' });
  db.seed(`campaigns/${CID}/members/p1`, { role: 'player' });
  db.seed(`campaigns/${CID}/members/p2`, { role: 'player' });
  db.seed('campaigns/other', { name: 'Other', dmUid: 'odm', memberUids: ['odm'] });
  db.seed('characters/chKael', { ownerUid: 'p1', name: 'Kael' });
  db.seed('characters/chMira', { ownerUid: 'p2', name: 'Mira' });
  const T = `campaigns/${CID}/session/current/tokens`;
  db.seed(`${T}/tKael`, { name: 'Kael', ownerId: 'p1', characterId: 'chKael', isPlayerControlled: true });
  db.seed(`${T}/tMira`, { name: 'Mira', ownerId: 'p2', characterId: 'chMira', isPlayerControlled: true });
  db.seed(`${T}/tGob`, { name: 'Goblin Cutter', ownerId: 'dm', label: 'Creature A' });
  db.seed(`${T}/tHid`, { name: 'Ambush Drake', ownerId: 'dm', hidden: true, label: 'Creature B' });
  for (const [uid, id] of [['p1', ID.p1], ['p2', ID.p2], ['dm', ID.dm], ['uX', ID.outsiderLinked]]) db.seed(`discordLinks/${uid}`, { discordId: id, username: uid });
  if (binding) {
    db.seed(paths.binding(CID), {
      guildId: '600000000000000001', enabled: true, turnPings: true, reminderHours: 12,
      channels: { turns: { id: CH.turns, name: 'turns' }, dice: { id: CH.dice, name: 'dice' }, combat: { id: CH.combat, name: 'combat' }, events: null, chat: null },
      mirror: { dice: true, combat: true, events: false, chat: false }, delivery: {},
    });
    for (const [k, id] of Object.entries({ turns: CH.turns, dice: CH.dice, combat: CH.combat })) db.seed(`discordChannels/${id}`, { cid: CID, kinds: [k] });
  }
  db.seed(paths.encounter(CID), enc(0));
}

function world({ binding = true } = {}) {
  const db = createFakeFirestore();
  const discord = createFakeDiscord();
  const waits: number[] = [];
  const rest = discordRest({ fetchFn: discord.fetchFn, token: 'test-token', base: discord.base, sleep: async (ms: number) => { waits.push(ms); }, random: () => 0 });
  seedWorld(db, { binding });
  return { db, discord, rest, waits };
}

// ── Message building and the mention rules ─────────────────────────────────────────────────────────────────────────

describe('turn ping: message building and mention rules', () => {
  const binding = { enabled: true, turnPings: true, channels: { turns: { id: CH.turns } } };
  const kael = { name: 'Kael', hidden: false, partySide: true };
  const base = { cid: CID, campaignName: 'Keep', binding, creature: kael, owner: { uid: 'p1', isDm: false }, round: 3 };

  it('names the character and mentions nobody by default', () => {
    const p = core.planTurnPing({ ...base, mode: undefined, discordId: ID.p1 });
    assert.equal(p.channel.channelId, CH.turns);
    // 0.8.366 (3bSam0Dx): the table's address is a masked link, so the message is two lines on a phone.
    assert.match(p.channel.body.content, /^It's \*\*Kael\*\*'s turn \(round 3\) in \*Keep\*\. \[Open the table\]\(https:\/\/heroic4e\.com\/campaign\/c1\/vtt\)$/);
    assert.deepEqual(p.channel.body.allowed_mentions, { parse: [], users: [] });
    assert.equal(p.direct, null);
  });
  it('mentions only that player when they chose "mention" and linked Discord', () => {
    const p = core.planTurnPing({ ...base, mode: 'mention', discordId: ID.p1 });
    assert.ok(p.channel.body.content.startsWith(`<@${ID.p1}> It's **Kael**'s turn`));
    assert.deepEqual(p.channel.body.allowed_mentions, { parse: [], users: [ID.p1] });
  });
  it('falls back to the name line when the player has not linked Discord', () => {
    const p = core.planTurnPing({ ...base, mode: 'mention', discordId: null });
    assert.ok(!p.channel.body.content.includes('<@'));
    assert.equal(core.planTurnPing({ ...base, mode: 'dm', discordId: null }).direct, null);
  });
  it('3bSam0Dx: every turn message carries the short masked link, never the bare address', () => {
    for (const mode of ['name', 'mention', 'dm']) {
      const p = core.planTurnPing({ ...base, mode, discordId: ID.p1 });
      for (const b of [p.channel?.body, p.direct?.body].filter(Boolean)) {
        assert.match(b.content, /\[Open the table\]\(https:\/\/heroic4e\.com\/campaign\/c1\/vtt\)$/, mode);
        assert.ok(!/ https:\/\//.test(b.content), mode);
      }
    }
    const hiddenP = core.planTurnPing({ ...base, creature: { name: null, hidden: true, partySide: false }, trueName: 'Drake', owner: { uid: 'dm', isDm: true }, mode: 'dm', discordId: ID.dm });
    assert.match(hiddenP.direct.body.content, /\[Open the table\]\(/);
  });
  it('sends a direct message (and keeps the name line in the channel) for "dm"', () => {
    const p = core.planTurnPing({ ...base, mode: 'dm', discordId: ID.p1 });
    assert.equal(p.direct.userId, ID.p1);
    assert.match(p.direct.body.content, /^Your turn: \*\*Kael\*\* \(round 3\)/);
    assert.ok(!p.channel.body.content.includes('<@'));
  });
  it('a hidden creature is never posted to the channel; its DM hears it privately only if they asked', () => {
    const hidden = { name: null, hidden: true, partySide: false };
    const dmOwner = { uid: 'dm', isDm: true };
    assert.deepEqual(core.planTurnPing({ ...base, creature: hidden, owner: dmOwner, mode: 'mention', discordId: ID.dm }), { channel: null, direct: null, why: 'hidden' });
    const p = core.planTurnPing({ ...base, creature: hidden, trueName: 'Ambush Drake', owner: dmOwner, mode: 'dm', discordId: ID.dm });
    assert.equal(p.channel, null);
    assert.match(p.direct.body.content, /Ambush Drake/);
  });
  it("a creature the DM runs is posted only when the DM asked to be told, and by the name players are shown", () => {
    const gob = { name: 'Creature A', hidden: false, partySide: false };
    const dmOwner = { uid: 'dm', isDm: true };
    assert.equal(core.planTurnPing({ ...base, creature: gob, owner: dmOwner, mode: 'name', discordId: ID.dm }).why, 'dm-not-asked');
    const p = core.planTurnPing({ ...base, creature: gob, owner: dmOwner, mode: 'mention', discordId: ID.dm });
    assert.match(p.channel.body.content, /^<@999999999999999999> It's \*\*Creature A\*\*'s turn/);
  });
  it('a name cannot ping @everyone or break the markdown', () => {
    const p = core.planTurnPing({ ...base, creature: { name: '@everyone **Boss**', hidden: false, partySide: true }, mode: 'name', discordId: null });
    assert.deepEqual(p.channel.body.allowed_mentions.parse, []);
    assert.ok(p.channel.body.content.includes('@everyone \\*\\*Boss\\*\\*'));
  });
  it('nothing at all when the DM switched the campaign or the pings off; a reminder says how long it has been', () => {
    assert.equal(core.planTurnPing({ ...base, binding: { ...binding, enabled: false }, mode: 'name' }).why, 'off');
    assert.equal(core.planTurnPing({ ...base, binding: { ...binding, turnPings: false }, mode: 'name' }).why, 'turn-pings-off');
    const r = core.planTurnPing({ ...base, mode: 'name', reminder: true, hoursIn: 12 });
    assert.match(r.channel.body.content, /^Still \*\*Kael\*\*'s turn — 12 hours in \(round 3\)/);
  });
});

// ── Turns, pings and the reminder ──────────────────────────────────────────────────────────────────────────────────

describe('turn pings and the reminder, end to end on the fakes', () => {
  let w: ReturnType<typeof world>;
  beforeEach(() => { w = world(); });
  const write = async (before: unknown, after: unknown, now: Date) => {
    if (after) w.db.seed(paths.encounter(CID), after); else await w.db.doc(paths.encounter(CID)).delete();
    return handleEncounterWrite({ db: w.db, rest: w.rest, cid: CID, before, after, now });
  };

  it('nothing is sent for a campaign that is not bound', async () => {
    const x = world({ binding: false });
    const r = await handleEncounterWrite({ db: x.db, rest: x.rest, cid: CID, before: enc(0), after: enc(3), now: T0 });
    assert.equal(r.action, 'off');
    assert.equal(x.discord.state.calls.length, 0);
  });

  it("a player's turn: mention as chosen, reminder 12 hours later, once; a re-delivered event sends nothing", async () => {
    w.db.seed(paths.pref(CID, 'p2'), { turnPing: 'mention' });
    const r = await write(enc(2), enc(3), T0);
    assert.equal(r.action, 'turn');
    assert.equal(w.discord.state.messages.length, 1);
    const m = w.discord.state.messages[0];
    assert.equal(m.channelId, CH.turns);
    assert.ok(m.content.startsWith(`<@${ID.p2}> It's **Mira**'s turn (round 1) in *Keep on the Shadowfell*.`));
    assert.deepEqual(m.allowed_mentions, { parse: [], users: [ID.p2] });
    assert.equal(w.db.read(paths.turn(CID)).reminderDueAt.getTime(), T0.getTime() + 12 * H);

    assert.equal((await handleEncounterWrite({ db: w.db, rest: w.rest, cid: CID, before: enc(2), after: enc(3), now: T0 })).action, 'duplicate');
    // an HP change on the same turn is not a new turn
    const hp = enc(3); (hp.combatants[0] as any).hp = 3;
    assert.equal((await write(enc(3), hp, T0)).action, 'none');

    assert.deepEqual(await sweepDiscord({ db: w.db, rest: w.rest, now: at(11 * H) }), { reminders: 0, flushed: 0 });
    assert.deepEqual(await sweepDiscord({ db: w.db, rest: w.rest, now: at(12 * H + 60_000) }), { reminders: 1, flushed: 0 });
    assert.match(w.discord.state.messages[1].content, new RegExp(`^<@${ID.p2}> Still \\*\\*Mira\\*\\*'s turn — 12 hours in \\(round 1\\)`));
    assert.equal(w.db.read(paths.turn(CID)).reminderDueAt, null);
    assert.deepEqual(await sweepDiscord({ db: w.db, rest: w.rest, now: at(20 * H) }), { reminders: 0, flushed: 0 });
    assert.equal(w.discord.state.messages.length, 2);
  });

  it('the reminder is cancelled when the turn ends before it is due', async () => {
    await write(enc(2), enc(3), T0);                                     // Mira up at T0 (reminder due T0+12h)
    await write(enc(3), enc(0, { round: 2, turnSeq: 5 }), at(2 * H));     // Kael up at T0+2h (reminder due T0+14h)
    assert.equal(w.db.read(paths.turn(CID)).reminderDueAt.getTime(), at(14 * H).getTime());
    await sweepDiscord({ db: w.db, rest: w.rest, now: at(13 * H) });
    assert.ok(!w.discord.state.messages.some((m: any) => m.content.startsWith('Still **Mira**')));
    // a turn that moved on without this function seeing it: the due reminder finds another turn and sends nothing
    w.db.seed(paths.encounter(CID), enc(1, { round: 2, turnSeq: 6 }));
    assert.equal((await sendReminder({ db: w.db, rest: w.rest, cid: CID, now: at(15 * H) })).action, 'moved-on');
  });

  it("monsters: nothing for the DM's creatures unless the DM asked; never anything for a hidden one", async () => {
    assert.equal((await write(enc(0), enc(1), T0)).why, 'dm-not-asked');
    assert.equal(w.db.read(paths.turn(CID)).reminderDueAt, null, 'no reminder for a turn nobody is told about');
    w.db.seed(paths.pref(CID, 'dm'), { turnPing: 'mention' });
    assert.equal((await write(enc(1), enc(2), T0)).why, 'hidden');
    assert.equal(w.discord.state.messages.length, 0);
    const r = await write(enc(2), enc(1, { round: 2, turnSeq: 9 }), T0);
    assert.equal(r.why, 'mention');
    assert.match(w.discord.state.messages[0].content, /It's \*\*Creature A\*\*'s turn \(round 2\)/);
    assert.ok(!w.discord.state.messages[0].content.includes('Goblin'), 'the true name stays hidden while the campaign hides monster names');
  });

  it('a direct message that Discord refuses is recorded on the member\'s own prefs, the channel line still goes', async () => {
    w.db.seed(paths.pref(CID, 'p1'), { turnPing: 'dm' });
    w.discord.state.dmClosed.add(ID.p1);
    const r = await write(enc(3), enc(0, { round: 2, turnSeq: 5 }), T0);
    assert.deepEqual(r.sent, { channel: 'ok', direct: 'dm-closed' });
    assert.equal(w.db.read(paths.pref(CID, 'p1')).delivery.state, 'dm-closed');
  });

  it('the bot losing the channel is recorded on the binding (and cleared when it works again)', async () => {
    w.discord.state.noAccess.add(CH.turns);
    await write(enc(2), enc(3), T0);
    assert.equal(w.db.read(paths.binding(CID)).delivery.turns.state, 'no-access');
    w.discord.state.noAccess.clear();
    await write(enc(3), enc(0, { round: 2, turnSeq: 5 }), T0);
    assert.equal(w.db.read(paths.binding(CID)).delivery.turns.state, 'ok');
  });

  it('the end of the fight drops the turn and its reminder', async () => {
    await write(enc(2), enc(3), T0);
    assert.ok(w.db.has(paths.turn(CID)));
    assert.equal((await write(enc(3), { ...enc(3), active: false }, T0)).action, 'ended');
    assert.ok(!w.db.has(paths.turn(CID)));
  });
});

// ── The audience filter ────────────────────────────────────────────────────────────────────────────────────────────

describe('the mirror posts only what every player reads', () => {
  let w: ReturnType<typeof world>;
  beforeEach(() => { w = world(); });
  const line = (source: string, id: string, entry: Record<string, unknown>) =>
    handleLogLine({ db: w.db, rest: w.rest, cid: CID, source, id, entry, now: () => T0, sleep: async () => {}, windowMs: 0 });
  // The table's tokens as lane D's router reads them (utils/logAudience routeLine).
  const tokens = [
    { id: 'tGob', name: 'Goblin Cutter', label: 'Creature A' },
    { id: 'tHid', name: 'Ambush Drake', label: 'Creature B', hidden: true },
    { id: 'tKael', name: 'Kael', characterId: 'chKael', isPlayerControlled: true },
  ];
  const naming = { showMonsterNames: false };

  it("a hidden monster's line is never posted: the table writes it to the DM's log only, and the DM's log is never read", async () => {
    const route = routeLine('Ambush Drake slips behind the pillar', tokens, naming);
    assert.equal(route.publicText, null, "lane D: the line goes to dmLog, not the public log");
    assert.equal((await line('dmLog', 'd1', { type: 'note', actorUid: 'dm', actorName: 'Ana', message: route.dmText })).action, 'not-public');
    assert.equal((await line('dmCombatLog', 'd2', { kind: 'power', ts: 1, actor: { name: 'Ambush Drake' }, targets: [] })).action, 'not-public');
    assert.equal(w.discord.state.calls.length, 0);
    const triggers = readFileSync('functions/discordTable.js', 'utf8');
    assert.deepEqual([...triggers.matchAll(/logTrigger\('(\w+)'\)/g)].map(m => m[1]), ['log', 'combatLog', 'dice']);
    assert.ok(!/document:\s*`[^`]*(dmLog|dmCombatLog|private)/.test(triggers));
  });

  it("a hidden actor's combat entry stays off Discord unless it lands on the party (then it reads ???)", async () => {
    const hiddenOnMonster = { kind: 'power', ts: 2, actor: { name: 'Ambush Drake', hidden: true }, power: { name: 'Bite' }, targets: [{ name: 'Goblin', side: 'enemy', outcome: 'hit' }] };
    assert.equal((await line('combatLog', 'e1', hiddenOnMonster)).action, 'not-public');
    const hiddenOnKael = { kind: 'power', ts: 3, actor: { name: 'An unseen creature', hidden: true }, power: { name: 'Bite' }, targets: [{ name: 'Kael', side: 'pc', outcome: 'hit', damage: { total: 7 } }] };
    await line('combatLog', 'e2', hiddenOnKael);
    assert.equal(w.discord.state.messages.length, 1);
    assert.equal(w.discord.state.messages[0].content, '??? hits Kael with Bite — 7 damage');
    assert.equal(w.discord.state.messages[0].channelId, CH.combat);
  });

  it("a creature the players know by its label reaches Discord by the label, never its true name", async () => {
    const route = routeLine('Goblin Cutter hits Kael', tokens, naming);
    assert.equal(route.publicText, 'Creature A hits Kael');
    await line('log', 'l1', { type: 'note', actorUid: 'dm', actorName: 'Ana', message: route.publicText, tone: 'hit' });
    assert.equal(w.discord.state.messages[0].content, 'Creature A hits Kael');
  });

  it('old whispers and old DM notes in the public log stay off, as the panel hides them from players', async () => {
    assert.equal((await line('log', 'w1', { type: 'chat', actorName: 'p1', message: '[Whisper to DM] psst' })).action, 'not-public');
    assert.equal((await line('log', 'n1', { type: 'note', actorName: 'DM', message: 'the drake waits' })).action, 'not-public');
    assert.equal((await line('dice', 'r0', { rollerName: 'Ana', expression: 'd20', results: [3], total: 3, isPrivate: true })).action, 'not-public');
    assert.equal(w.discord.state.calls.length, 0);
  });

  it('a roll reads with its dice in the dice channel; an unbound or switched-off category posts nothing', async () => {
    await line('dice', 'r1', { rollerName: 'Kael', label: 'Attack', expression: '1d20+8', results: [12], total: 20, timestamp: T0 });
    assert.equal(w.discord.state.messages[0].channelId, CH.dice);
    assert.equal(w.discord.state.messages[0].content, '🎲 **Kael** — Attack: 1d20+8 = [12]+8 = 20');
    assert.equal((await line('log', 'l2', { type: 'chat', actorName: 'Kael', message: 'hello' })).action, 'category-off');
    assert.equal((await line('log', 'l3', { type: 'join', actorName: 'Kael', message: 'Kael joined' })).action, 'category-off');
  });
});

// ── Batching and back-off ──────────────────────────────────────────────────────────────────────────────────────────

describe('batching and back-off', () => {
  it('a burst of lines goes out as one message, in the order they happened; a re-delivered line is not added twice', async () => {
    const w = world();
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const call = (id: string, ts: number, msg: string) => handleLogLine({
      db: w.db, rest: w.rest, cid: CID, source: 'combatLog', id, now: () => T0, sleep: () => gate,
      entry: { kind: 'note', ts, actor: { name: 'x' }, note: msg },
    });
    // events are mirrored off by default here; switch them on with a channel for this test
    w.db.seed(paths.binding(CID), { channels: { events: { id: CH.other, name: 'log' } }, mirror: { events: true } });
    const runs = [call('a', 3, 'third'), call('b', 1, 'first'), call('c', 2, 'second'), call('b', 1, 'first')];
    await new Promise(r => setTimeout(r, 5));
    release();
    const out = await Promise.all(runs);
    assert.deepEqual(out.map(o => o.action).sort(), ['duplicate', 'flushed', 'queued', 'queued']);
    assert.equal(w.discord.state.messages.length, 1);
    assert.equal(w.discord.state.messages[0].content, 'first\nsecond\nthird');
    const box = w.db.read(paths.outbox(CID, 'events'));
    assert.deepEqual(box.lines, []);
    assert.equal(box.leaseUntil, null);
  });

  it("a 429 is waited out with Discord's retry_after (plus spread) and the message still lands once", async () => {
    const w = world();
    w.discord.state.rateLimit = 2;
    w.discord.state.retryAfter = 1.5;
    await handleLogLine({ db: w.db, rest: w.rest, cid: CID, source: 'dice', id: 'r1', now: () => T0, sleep: async () => {}, windowMs: 0,
      entry: { rollerName: 'Kael', expression: '1d20', results: [4], total: 4 } });
    assert.equal(w.discord.state.messages.length, 1);
    assert.deepEqual(w.discord.state.calls.map((c: any) => c.status), [429, 429, 200]);
    assert.deepEqual(w.waits, [1750, 1750], 'retry_after 1.5 s + 250 ms, no random spread in the test');
  });

  it('many lines split into messages under the 2000-character cap', () => {
    const lines = Array.from({ length: 60 }, (_, i) => `line ${i} ${'x'.repeat(90)}`);
    const msgs = core.chunkLines(lines);
    assert.ok(msgs.length >= 3);
    assert.ok(msgs.every((m: string) => m.length <= 1900));
    assert.equal(msgs.join('\n').split('\n').length, 60);
  });

  it('a stranded outbox (its flusher died) is flushed by the sweep', async () => {
    const w = world();
    w.db.seed(paths.outbox(CID, 'dice'), { cid: CID, category: 'dice', lines: [{ id: 'dice/x', text: 'left behind', at: 1 }], leaseUntil: T0.getTime() - 1 });
    const r = await sweepDiscord({ db: w.db, rest: w.rest, now: T0 });
    assert.equal(r.flushed, 1);
    assert.equal(w.discord.state.messages[0].content, 'left behind');
  });
});

// ── The binding: hello, test message, unlink ───────────────────────────────────────────────────────────────────────

describe('binding: hello on link, the DM\'s test message, unlink cleans up', () => {
  it('posts once per channel, writes the members\' view and each channel\'s state; a test reports per channel', async () => {
    const w = world();
    const b = w.db.read(paths.binding(CID));
    const r = await handleBindingWrite({ db: w.db, rest: w.rest, cid: CID, before: null, after: b, now: T0 });
    assert.equal(r.action, 'linked');
    assert.equal(w.discord.state.messages.length, 3);
    assert.match(w.discord.state.messages[0].content, /linked to \*Keep on the Shadowfell\* on heroic4e\.com and gets turn pings/);
    assert.deepEqual(w.db.read(paths.public(CID)), { connected: true, enabled: true, turnPings: true, askPlayers: false, guildName: null, turnsChannelName: 'turns', updatedAt: T0 });

    w.discord.state.gone.add(CH.dice);
    const before = w.db.read(paths.binding(CID));
    const after = { ...before, testRequestedAt: at(60_000) };
    w.db.seed(paths.binding(CID), after);
    const t = await handleBindingWrite({ db: w.db, rest: w.rest, cid: CID, before, after, now: at(60_000) });
    assert.deepEqual(t.results, { turns: 'ok', dice: 'channel-gone', combat: 'ok' });
    assert.equal(w.db.read(paths.binding(CID)).lastTest.results.dice, 'channel-gone');
    assert.match(w.discord.state.messages[3].content, /^Test from heroic4e\.com: this channel gets turn pings/);

    // the functions' own write-back (delivery / lastTest) and a switch change post nothing
    const n = w.discord.state.messages.length;
    const s = await handleBindingWrite({ db: w.db, rest: w.rest, cid: CID, before: after, after: { ...after, reminderHours: 6, delivery: {} }, now: T0 });
    assert.equal(s.action, 'settings');
    assert.equal(w.discord.state.messages.length, n);
  });

  it('unlinked (deleted on either side): the members\' doc, the turn, the outboxes and the channel index go', async () => {
    const w = world();
    w.db.seed(paths.public(CID), { connected: true });
    w.db.seed(paths.turn(CID), { turnKey: 'x' });
    w.db.seed(paths.outbox(CID, 'dice'), { lines: [] });
    await handleBindingWrite({ db: w.db, rest: w.rest, cid: CID, before: { channels: {} }, after: null, now: T0 });
    for (const p of [paths.public(CID), paths.turn(CID), paths.outbox(CID, 'dice'), `discordChannels/${CH.turns}`, `discordChannels/${CH.dice}`]) {
      assert.ok(!w.db.has(p), `${p} removed`);
    }
  });
});

// ── Link codes ─────────────────────────────────────────────────────────────────────────────────────────────────────

const MANAGE = String(1 << 5);
const interaction = (sub: string, discordId: string, extra: Record<string, any> = {}, options: any[] = []) => ({
  type: 2, guild_id: '600000000000000001', channel_id: extra.channel_id ?? CH.turns, channel: { id: extra.channel_id ?? CH.turns, name: 'turns' },
  app_permissions: extra.app_permissions ?? String((1 << 10) | (1 << 11) | (1 << 14)),
  member: { user: { id: discordId }, permissions: extra.permissions ?? '0' },
  data: { name: 'heroic', options: [{ type: 1, name: sub, options }], resolved: { channels: { [CH.dice]: { id: CH.dice, name: 'dice' }, [CH.other]: { id: CH.other, name: 'elsewhere' } } } },
});

describe('link codes: issued to the DM team, stored hashed, single use, short-lived', () => {
  it('only the DM team gets a code; it is 8 characters, kept only as a hash, and a new one replaces the old', async () => {
    const w = world({ binding: false });
    const deps = { db: w.db, now: () => T0 };
    assert.deepEqual(await mintLinkCode(deps, CID, 'p1'), { ok: false, status: 403, error: "Only the campaign's DM can link it to Discord" });
    assert.equal((await mintLinkCode(deps, CID, 'stranger')).ok, false);
    assert.equal((await mintLinkCode(deps, 'nope', 'dm')).ok, false);
    const a = await mintLinkCode(deps, CID, 'dm');
    assert.ok(a.ok);
    assert.match((a as any).code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    assert.equal((a as any).expiresAt, T0.getTime() + LINK_CODE_TTL_MS);
    const stored = w.db.paths().filter((p: string) => p.startsWith('discordLinkCodes/'));
    assert.deepEqual(stored, [`discordLinkCodes/${codeHash(normalizeCode((a as any).code)!)}`]);
    assert.ok(!JSON.stringify(w.db.read(stored[0])).includes(normalizeCode((a as any).code)!), 'the plaintext is not stored');
    const b = await mintLinkCode(deps, CID, 'codm');
    assert.ok(b.ok, 'a co-DM may too');
    assert.equal(w.db.paths().filter((p: string) => p.startsWith('discordLinkCodes/')).length, 1, 'the first code no longer works');
  });

  it('redeemed with /heroic link by someone who may manage the server: binds, indexes, burns the code', async () => {
    const w = world({ binding: false });
    const deps = { db: w.db, now: () => T0, serverTime: () => T0 };
    const { code } = await mintLinkCode(deps, CID, 'dm') as any;
    const noPerm = await handleHeroic(deps, interaction('link', ID.dm, {}, [{ name: 'code', value: code }]) as any);
    assert.match(noPerm.data.content, /Only someone who can manage this server/);
    assert.equal(noPerm.data.flags & (1 << 6), 1 << 6, 'answers only the person who ran it');
    const ok = await handleHeroic(deps, interaction('link', ID.dm, { permissions: MANAGE }, [{ name: 'code', value: code.toLowerCase() }, { name: 'dice', value: CH.dice }]) as any);
    assert.match(ok.data.content, /^Linked \*\*Keep on the Shadowfell\*\* to this server\./);
    const b = w.db.read(paths.binding(CID));
    assert.deepEqual(b.channels.turns, { id: CH.turns, name: 'turns' });
    assert.deepEqual(b.channels.dice, { id: CH.dice, name: 'dice' });
    assert.equal(b.channels.combat, null);
    assert.deepEqual(b.mirror, { dice: true, combat: false, events: false, chat: false });
    assert.equal(b.reminderHours, 0);
    assert.deepEqual(w.db.read(`discordChannels/${CH.dice}`).kinds, ['dice']);
    assert.equal(w.db.paths().filter((p: string) => p.startsWith('discordLinkCodes/')).length, 0, 'burned');
    const again = await handleHeroic(deps, interaction('link', ID.dm, { permissions: MANAGE }, [{ name: 'code', value: code }]) as any);
    assert.match(again.data.content, /not valid or has run out/);
  });

  it('an expired code does not bind; a channel already bound to another campaign is refused and the code kept', async () => {
    const w = world({ binding: false });
    const { code } = await mintLinkCode({ db: w.db, now: () => T0 }, CID, 'dm') as any;
    w.db.seed(`discordChannels/${CH.other}`, { cid: 'other' });
    const late = { db: w.db, now: () => at(LINK_CODE_TTL_MS + 1), serverTime: () => T0 };
    const clash = { db: w.db, now: () => at(60_000), serverTime: () => T0 };
    const refused = await handleHeroic(clash, interaction('link', ID.dm, { permissions: MANAGE, channel_id: CH.other }, [{ name: 'code', value: code }]) as any);
    assert.match(refused.data.content, /already linked to another campaign/);
    assert.equal(w.db.paths().filter((p: string) => p.startsWith('discordLinkCodes/')).length, 1);
    const expired = await handleHeroic(late, interaction('link', ID.dm, { permissions: MANAGE }, [{ name: 'code', value: code }]) as any);
    assert.match(expired.data.content, /not valid or has run out/);
    assert.ok(!w.db.has(paths.binding(CID)));
  });

  it('re-linking keeps the DM\'s switches; the channels no longer used leave the index', async () => {
    const w = world();
    const deps = { db: w.db, now: () => T0, serverTime: () => T0 };
    const { code } = await mintLinkCode(deps, CID, 'dm') as any;
    await handleHeroic(deps, interaction('link', ID.dm, { permissions: MANAGE, channel_id: CH.other }, [{ name: 'code', value: code }]) as any);
    const b = w.db.read(paths.binding(CID));
    assert.equal(b.reminderHours, 12);
    assert.equal(b.channels.turns.id, CH.other);
    assert.ok(!w.db.has(`discordChannels/${CH.dice}`) && w.db.has(`discordChannels/${CH.other}`));
  });
});

// ── Command authorisation ──────────────────────────────────────────────────────────────────────────────────────────

describe('/heroic turn and /heroic endturn: who may do what', () => {
  let w: ReturnType<typeof world>;
  let deps: any;
  beforeEach(() => { w = world(); deps = { db: w.db, now: () => T0, serverTime: () => T0 }; });
  const run = (sub: string, who: string, extra: Record<string, any> = {}) => handleHeroic(deps, interaction(sub, who, extra) as any);

  it('a stranger (no linked account) is told to link one; nothing changes', async () => {
    const r = await run('endturn', ID.stranger);
    assert.match(r.data.content, /Link your Discord account/);
    assert.deepEqual(w.db.read(paths.encounter(CID)), enc(0));
  });
  it('a linked account that is not a member of this campaign is refused', async () => {
    assert.match((await run('turn', ID.outsiderLinked)).data.content, /not a member of the campaign/);
    assert.match((await run('endturn', ID.outsiderLinked)).data.content, /not a member of the campaign/);
  });
  it('a channel not bound to a campaign answers so', async () => {
    assert.match((await run('turn', ID.p1, { channel_id: CH.other })).data.content, /not linked to a heroic4e\.com campaign/);
  });
  it("a member whose turn it is not cannot end it", async () => {
    const r = await run('endturn', ID.p2);
    assert.equal(r.data.content, "It isn't your turn — nothing was changed.");
    assert.deepEqual(w.db.read(paths.encounter(CID)), enc(0));
  });
  it('the acting player ends their turn: the same write as End my turn, the boundary left for a DM tab', async () => {
    w.db.seed(paths.encounter(CID), { ...enc(0), boundarySeq: 1, updatedBy: 'dm' });
    const before = w.db.read(paths.encounter(CID));
    const r = await run('endturn', ID.p1);
    assert.equal(r.data.content, "Ended **Kael**'s turn. Next: **Creature A**.");
    const after = w.db.read(paths.encounter(CID));
    const expected = clientAdvance(before, 'p1');
    assert.equal(after.turnIndex, 1);
    assert.equal(after.turnSeq, 2);
    assert.deepEqual(after.turnEnds, expected!.turnEnds);
    assert.equal(after.boundarySeq, 1, 'the boundary is claimed by a DM tab, as after a player\'s press');
    assert.equal(after.updatedBy, 'p1');
    assert.deepEqual(after.combatants, before.combatants, 'the combatant list is never touched');
    // pressed again (the turn has moved on): refused
    assert.equal((await run('endturn', ID.p1)).data.content, "It isn't your turn — nothing was changed.");
  });
  it('/heroic turn lists the order as players are shown it: labels for unnamed monsters, hidden ones left out', async () => {
    const r = await run('turn', ID.p2);
    assert.equal(r.data.content.split('\n').slice(0, 4).join('\n'), [
      "Round 1 of **Keep on the Shadowfell**: it's **Kael**'s turn.",
      '▶ Kael', '2. Creature A', '3. Mira',
    ].join('\n'));
    assert.ok(!r.data.content.includes('Drake') && !r.data.content.includes('Goblin'));
  });
  it("a table run with the engine: the seat asks the engine host, once", async () => {
    await w.db.doc(`campaigns/${CID}`).set({ tableEngine: { state: 'active' } }, { merge: true });
    w.db.seed(paths.encounter(CID), { ...enc(0), combatants: rows().map(r => r.id === 'rKael' ? { ...r, ownerId: 'p1' } : r) });
    const r = await run('endturn', ID.p1);
    assert.match(r.data.content, /^Asked the table to end \*\*Kael\*\*'s turn/);
    const intents = w.db.paths().filter((p: string) => p.startsWith(`campaigns/${CID}/intents/`));
    assert.equal(intents.length, 1);
    assert.deepEqual(w.db.read(intents[0]).command, { type: 'EndTurn', actorId: 'rKael' });
    assert.equal(w.db.read(intents[0]).uid, 'p1');
    assert.match((await run('endturn', ID.p1)).data.content, /already asked/);
    assert.equal((await run('endturn', ID.p2)).data.content, "It isn't your turn — nothing was changed.");
  });
  it('unlink: refused to a plain player, done for the linked DM (or a server manager)', async () => {
    assert.match((await run('unlink', ID.p1)).data.content, /Only someone who can manage this server, or the campaign's DM/);
    assert.ok(w.db.has(paths.binding(CID)));
    assert.match((await run('unlink', ID.dm)).data.content, /^Unlinked \*\*Keep on the Shadowfell\*\*/);
    assert.ok(!w.db.has(paths.binding(CID)) && !w.db.has(`discordChannels/${CH.turns}`));
  });
});

// ── The API's and the functions' copies agree with the client ──────────────────────────────────────────────────────

describe("copies of the table's rules agree with the client's", () => {
  const fixtures = [
    enc(0), enc(3), enc(1, { round: 4 }),
    { ...enc(0), combatants: rows().map((r, i) => (i === 1 ? { ...r, isDefeated: true } : i === 2 ? { ...r, isDelayed: true } : r)) },
    { ...enc(3), combatants: rows().map(r => ({ ...r, isDefeated: r.type !== 'pc' })) },
    { ...enc(0), surpriseRound: true, combatants: rows().map((r, i) => ({ ...r, surprised: i === 1 })) },
    { ...enc(3), surpriseRound: true, turnEnds: Array.from({ length: 12 }, (_, i) => ({ seq: i, endedId: null, endedRound: 0, startedId: null, round: 1, by: 'x' })) },
    { active: false, combatants: rows() }, { active: true, combatants: [] }, null,
  ];
  it('advanceTurnPatch: server copy = client', () => {
    for (const f of fixtures) assert.deepEqual(serverTurn.advanceTurnPatch(f as any, 'u1', 1234), clientAdvance(f as any, 'u1', 1234));
  });
  const tokens = [
    { name: 'Goblin', label: 'Creature A' }, { name: 'Goblin', alias: 'Hooded figure', label: 'Creature A' },
    { name: 'Goblin', reveal: { name: true } }, { name: 'Goblin', reveal: { name: false } }, { name: 'Kael', isPlayerControlled: true },
    { name: 'Wolf', alignment: 'ally' }, { name: 'Spike trap', trapData: '{}' }, { name: 'Ooze' },
  ];
  it('shownName: server and functions copies = client creatureView', () => {
    for (const t of tokens) for (const show of [true, false]) {
      const want = clientShownName({ id: 'x', ...t } as any, { showMonsterNames: show });
      assert.equal(serverTurn.shownName(t as any, show), want);
      assert.equal(core.shownName(t, show), want);
    }
  });
  it('publicCreature: server copy = functions copy', () => {
    const camps = [{ settings: { showMonsterNames: false } }, { settings: {} }, { tableEngine: { state: 'active' } }, { hiddenCharacterIds: ['chKael'] }];
    const toks = [null, ...tokens, { name: 'Drake', hidden: true }];
    for (const c of camps) for (const t of toks) for (const r of [...rows(), { id: 'n', name: 'Bandit', type: 'npc' }, { id: 'h', name: 'Shade', type: 'monster', isHidden: true }]) {
      assert.deepEqual(serverTurn.publicCreature(r as any, { token: t as any, campaign: c as any }), core.publicCreature(r, { token: t, campaign: c }));
    }
  });
  it('combat lines and dice lines: functions copies = client (as a player reads them)', () => {
    const entries: any[] = [
      { kind: 'power', ts: 1, actor: { name: 'Kael' }, power: { name: 'Cleave' }, targets: [{ name: 'Goblin', outcome: 'hit', damage: { total: 9, type: 'fire' } }] },
      { kind: 'power', ts: 1, actor: { name: 'Kael' }, power: { name: 'Sweep' }, targeting: { form: 'burst', sizeText: 'Close burst 1' }, targets: [{ name: 'A', outcome: 'hit', damage: { total: 4 } }, { name: 'B', outcome: 'miss' }] },
      { kind: 'power', ts: 1, actor: { name: 'X', hidden: true }, power: { name: 'Bite' }, targets: [{ name: 'Kael', side: 'pc', outcome: 'crit', damage: { total: 12 } }, { name: 'Gob', side: 'enemy', outcome: 'miss' }] },
      { kind: 'power', ts: 1, actor: { name: 'Mira' }, note: 'Mira uses Second Wind.' },
      { kind: 'skill', ts: 1, actor: { name: 'Mira' }, check: { skill: 'Athletics', total: 17, dc: 15, success: true } },
      { kind: 'save', ts: 1, actor: { name: 'Mira' }, check: { skill: 'Saving throw', total: 8, success: false } },
      { kind: 'challenge', ts: 1, actor: { name: 'Mira' }, check: { skill: 'Diplomacy', tally: '2/6' } },
      { kind: 'move', ts: 1, actor: { name: 'Mira' } },
    ];
    for (const e of entries) assert.equal(core.combatEntrySummary(e), clientSummary(e, false));
    for (const [x, r, t] of [['1d20+8', [12], 20], ['2d6+1d4+3', [5, 2, 4], 14], ['4d6kh3', [6, 5, 4], 15], ['d20', [], 7], ['1d8', [3], 99]] as const) {
      assert.equal(core.diceLine(x, r as any, t), clientDiceLine(x, r as any, t));
    }
  });
});
