/**
 * 0.8.367 (lane X) — bLaSAHwO: "whenever an action took place that could be interrupted or reacted to by a power
 * someone has available, the Discord bot could ping them … the player could then reply yes or no to that message, which
 * will then trigger an Interrupt request in the VTT. Bonus points if it actually just rolls."
 *
 * Nobody presses a real Discord button before this ships, so every step that can run without Discord runs here, on the
 * fakes (tests/unit/fakes/fake-firestore.mjs — optimistic transactions; fake-discord.mjs — nothing leaves the machine):
 *   1. a real engine window (a kobold walks out of a player's hero's reach at a table run) → the ask the host writes
 *      (utils/discordAsk `buildAsk`): one plain sentence as the players are shown it, a button per choice, the exact
 *      engine command each sends; a hidden or masked creature never named;
 *   2. the bot's post (functions `handleAskWrite`): only when the DM switched it on, mentioning only that player, with
 *      buttons whose custom_id fits Discord's 100 characters (the longest case); a player with no linked Discord account
 *      is not asked and the ask says so for the DM's panel;
 *   3. a press, as a SIGNED interaction through the real Fastify route (an ed25519 key pair made here): the owner's press
 *      writes the answer and the intent in one transaction and edits the message at once (no wait on the host); a second
 *      press, a press after the table answered, a press after the fight ended say "already" and change nothing; another
 *      player gets a private "this is not your hero"; the DM may answer; a bad signature is refused;
 *   4. the host takes the intent (useEncounterHost) and the ENGINE resolves the window (the opportunity attack is rolled);
 *      a forged DM-style intent is refused; the ruling goes back on the ask and the message says how it ended.
 *
 * Run: node --import tsx --test tests/unit/r367-x-discord-ask.test.ts
 */
import { after, describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import crypto from 'node:crypto';
import Fastify from 'fastify';
import { createEncounter, execute } from '../../packages/shared/src/combat/engine.ts';
import { seededRng } from '../../packages/shared/src/combat/rng.ts';
import { view as engineView } from '../../packages/shared/src/combat/view.ts';
import type { Decision, EncounterEvent, EncounterState, PlayerView } from '../../packages/shared/src/combat/types.ts';
import type { Monster, MonsterPower } from '../../packages/shared/src/monsterTypes.ts';
import { pc } from '../../packages/shared/tests/combat/harness.ts';
import { useEncounterHost } from '../../packages/client/src/composables/useEncounterHost.ts';
import { tableEncounterSetup } from '../../packages/client/src/proving/tableSetup.ts';
import { partyMasker } from '../../packages/client/src/utils/engineViewMask.ts';
import {
  ASK_ID_MAX, CUSTOM_ID_MAX, askCustomId, askIdFor, askOptionsFor, askPanelLine, buildAsk,
} from '../../packages/client/src/utils/discordAsk.ts';
import { askAnswerMatches, askPlan } from '../../packages/client/src/composables/useDiscordAsks.ts';
// @ts-expect-error — plain JS modules of the functions package
import { askComponents, askStatusLine } from '../../functions/discordTableCore.js';
// @ts-expect-error — plain JS module of the functions package
import { discordRest, handleAskWrite, publicOf, paths } from '../../functions/discordTableJobs.js';
// @ts-expect-error — test fake
import { createFakeFirestore } from './fakes/fake-firestore.mjs';
// @ts-expect-error — test fake
import { createFakeDiscord } from './fakes/fake-discord.mjs';
import { discordRoutes } from '../../packages/server/src/routes/discord.ts';
import { answeredLine } from '../../packages/server/src/services/discordAsk.ts';

// These checks pin the live site's own strings: the site's settings as production sets them (read on first use).
process.env.SITE_ORIGIN = 'https://heroic4e.com';

// ── A table run: Aria (player u-player) beside a kobold the DM runs ──────────────────────────────────────────────────────

function kobold(): Monster {
  return {
    id: 'mm-kobold', name: 'Kobold Skirmisher', level: 1, role: 'skirmisher', groupRole: 'standard',
    origin: 'natural', type: 'humanoid', size: 'small', keywords: [],
    abilities: { str: 8, con: 11, dex: 16, int: 6, wis: 10, cha: 6 },
    hp: 27, bloodiedValue: 13, ac: 15, fortitude: 11, reflex: 14, will: 13,
    speed: 6, speedModifiers: [], initiative: 5, actionPoints: 0, savingThrows: 0,
    resistances: [], immunities: [], vulnerabilities: [],
    perception: 0, senses: [], languages: [], skills: {},
    equipment: [], alignment: 'evil', xp: 100, tags: [],
    createdBy: 'test', createdAt: 0, updatedAt: 0,
    powers: [
      { id: 'p1', name: 'Spear', actionType: 'standard', usage: 'at-will', keywords: ['weapon'], sortOrder: 0, basic: true,
        range: 'Melee 1', attackType: 'melee', attackBonus: 6, defense: 'AC', hitDamage: '1d8 damage', targets: 'One creature' },
    ] as unknown as MonsterPower[],
    traits: [],
  } as unknown as Monster;
}
const TOKENS = [
  { id: 'aria', name: 'Aria', x: 1, y: 1, characterId: 'char-aria', ownerId: 'u-player', isPlayerControlled: true },
  { id: 'kob', name: 'Kobold Skirmisher', x: 2, y: 1, size: 'small', monsterData: JSON.stringify(kobold()), currentHp: 27, maxHp: 27 },
];
const RUN = '3f2a9c10-5b7e-4d21-9a0c-8e1f2d3c4b5a';

const hosts: Array<{ stop: () => void }> = [];
after(() => { for (const h of hosts) h.stop(); });

/** The kobold, on its turn, walks out of Aria's reach: the engine holds the move on HER window. */
async function openWindow(opts: { lease?: () => boolean; discordAnswer?: (i: never) => Promise<boolean>; handled?: Array<{ accepted: boolean; reasons: string[] }> } = {}) {
  const res = tableEncounterSetup({
    map: { width: 10, height: 10, cellSize: 64, tiles: {}, walls: [], doors: [], terrainMarkers: [] },
    tokens: TOKENS as never,
    heroes: [pc('aria', { name: 'Aria', controller: 'player:u-player', pos: { x: 1, y: 1, elev: 0 }, characterId: 'char-aria', maxHp: 40 } as never)],
    seed: 9, reactionWindowMs: 0,
  });
  const started = execute(createEncounter(res.setup), { type: 'StartEncounter', actorId: 'host' }, seededRng(4)).state;
  const applied: EncounterEvent[] = [];
  const host = useEncounterHost({
    campaignId: 'c1', uid: () => 'u-dm', clientId: () => 'tab-dm',
    hasLease: opts.lease ?? (() => false),
    holdMs: (ms: number) => ms, beat: async () => {},
    onApplied: (events) => { applied.push(...events); },
    decisionsWait: () => true,
    discordAnswer: opts.discordAnswer as never,
    onIntentHandled: (_i, r) => { opts.handled?.push(r); },
  });
  host.adopt(started, res.setup);
  hosts.push(host);
  for (let i = 0; i < 6; i++) {
    const s = host.state.value as EncounterState;
    if (s.order[s.turnIndex] === 'kob') break;
    await host.dispatch({ type: 'EndTurn', actorId: s.order[s.turnIndex] });
  }
  const r = await host.dispatch({ type: 'Move', actorId: 'kob', path: [{ x: 3, y: 2 }, { x: 4, y: 3 }], mode: 'walk' } as never);
  assert.equal(r.legality.legal, true, r.legality.reasons.join('; '));
  const d = host.state.value!.pendingDecisions.find(x => x.forId === 'aria')!;
  assert.ok(d, 'Aria is asked about the opportunity attack');
  return { host, d, applied, view: engineView(host.state.value!, 'party') as PlayerView };
}

// ── 1. The ask ─────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('the ask the host writes: what is said, the buttons and what each sends', () => {
  it('an opportunity attack: who is doing what to whom, the choice on offer, a button per choice with its engine command', async () => {
    const { d, view } = await openWindow();
    const ask = buildAsk(d, view, RUN)!;
    assert.ok(ask);
    assert.equal(ask.kind, 'opportunityAttack');
    assert.equal(ask.ownerUid, 'u-player');
    assert.equal(ask.heroName, 'Aria');
    assert.equal(ask.text, "**Kobold Skirmisher** is leaving **Aria**'s reach without shifting. **Aria** can make an opportunity attack. On offer: a melee basic attack (opportunity action). The fight waits for the answer.");
    assert.deepEqual(ask.options.map(o => o.label), ['Make the opportunity attack', 'Let it go']);
    assert.deepEqual(JSON.parse(ask.options[0].command), { type: 'TakeOA', actorId: 'aria', decisionId: d.id });
    assert.deepEqual(JSON.parse(ask.options[1].command), { type: 'DeclineOA', actorId: 'aria', decisionId: d.id });
    assert.equal(ask.options[1].decline, true);
    assert.doesNotMatch(ask.text, /\d+\s*(?:hp|hit points)|AC \d|\b27\b/i, 'no hit points, no defences');
  });

  it("secrecy: a creature the DM hid is \"a hidden creature\"; a name the players are not shown never appears", async () => {
    const { d, host } = await openWindow();
    const s = host.state.value!;
    const hidden = partyMasker([TOKENS[0], { ...TOKENS[1], hidden: true }] as never, { showMonsterNames: true })!;
    const v1 = hidden(engineView(s, 'party')) as PlayerView;
    const a1 = buildAsk(v1.decisions.find(x => x.id === d.id)!, v1, RUN)!;
    assert.match(a1.text, /^A hidden creature is leaving \*\*Aria\*\*'s reach/);
    assert.doesNotMatch(a1.text, /Kobold/);
    const aliased = partyMasker([TOKENS[0], { ...TOKENS[1], alias: 'Scaly lurker' }] as never, { showMonsterNames: false })!;
    const v2 = aliased(engineView(s, 'party')) as PlayerView;
    const a2 = buildAsk(v2.decisions.find(x => x.id === d.id)!, v2, RUN)!;
    assert.match(a2.text, /^\*\*Scaly lurker\*\* is leaving/);
    assert.doesNotMatch(a2.text, /Kobold/);
    // A creature the party view does not carry at all (unseen by the party): the same words.
    const v3 = { ...v1, combatants: v1.combatants.filter(c => c.id !== 'kob') };
    assert.match(buildAsk(d, v3, RUN)!.text, /^A hidden creature is leaving/);
  });

  it("not asked: a window of a creature the DM runs, and a window that needs the map (a square to pick)", async () => {
    const { d, view } = await openWindow();
    const dmRun = { ...view, combatants: view.combatants.map(c => (c.id === 'aria' ? { ...c, controller: 'host' } : c)) } as PlayerView;
    assert.equal(buildAsk(d, dmRun, RUN), null);
    const pick = { id: 'dc9', kind: 'moveDestination', forId: 'aria', moverId: 'aria', mode: 'shift', squares: 1, reason: 'x', candidates: [], defaultChoice: 'engine', pending: {} } as unknown as Decision;
    assert.equal(buildAsk(pick, view, RUN), null);
  });

  it('a reaction window: Interrupt or React by the card\'s action, the decline the banner offers, a re-aim names its creature', () => {
    const view = { combatants: [
      { id: 'hero', name: 'Bob', controller: 'player:u1', side: 'party' }, { id: 'gob', name: 'Angry Goblin', controller: 'host', side: 'enemy' },
      { id: 'ally', name: 'Mira', controller: 'player:u2', side: 'party' },
    ] } as unknown as PlayerView;
    const d = { id: 'dc4', kind: 'reaction', forId: 'hero', trigger: 'allyAttacked', otherId: 'gob', triggeringAllyId: 'ally', defaultChoice: 'decline',
      options: [
        { powerId: 'wf', label: "Warden's Fury", actionCost: 'immediateInterrupt' },
        { powerId: 'sk', label: "Skald's Armor", actionCost: 'immediateReaction', redirectTo: 'ally' },
      ] } as unknown as Decision;
    const ask = buildAsk(d, view, RUN)!;
    assert.equal(ask.text, "**Angry Goblin** attacks **Mira**. **Bob** can react. On offer: **Warden's Fury** (immediate interrupt), **Skald's Armor** (immediate reaction). The fight waits for the answer.");
    assert.deepEqual(ask.options.map(o => o.label), ["Warden's Fury", "Skald's Armor → Mira", 'No reaction']);
    assert.deepEqual(JSON.parse(ask.options[0].command), { type: 'Interrupt', actorId: 'hero', decisionId: 'dc4', powerId: 'wf' });
    assert.deepEqual(JSON.parse(ask.options[1].command), { type: 'React', actorId: 'hero', decisionId: 'dc4', powerId: 'sk', targetIds: ['ally'] });
    assert.deepEqual(JSON.parse(ask.options[2].command), { type: 'DeclineReaction', actorId: 'hero', decisionId: 'dc4' });
    // "The Angry Goblin just hit you!" — an interrupt on the hit, before the damage lands.
    const hit = { id: 'dc5', kind: 'attackHit', side: 'defender', forId: 'hero', attackerId: 'gob', targetId: 'hero', natural: 15, total: 21, outcome: 'hit', defense: 17, damage: 9, damageTypes: [], defaultChoice: 'decline', trigger: 'hit',
      options: [{ powerId: 'wf', label: 'Shield Block', actionCost: 'immediateInterrupt' }] } as unknown as Decision;
    const h = buildAsk(hit, view, RUN)!;
    assert.equal(h.text, '**Angry Goblin** hits **Bob**. **Bob** can answer before the damage lands. On offer: **Shield Block** (immediate interrupt). The fight waits for the answer.');
    assert.doesNotMatch(h.text, /\b9\b|21|17/, 'no damage, roll or defence numbers');
    assert.deepEqual(h.options.map(o => o.label), ['Shield Block', 'Take it']);
  });

  it('custom_id: the longest case fits Discord\'s 100 characters; ten buttons make two rows of labels ≤ 80', () => {
    const longId = askIdFor('f'.repeat(200), 'dc'.padEnd(200, '9'));
    assert.equal(longId.length, ASK_ID_MAX);
    // The longest: a 60-character ask id and a two-digit index (Discord's 25 buttons; we send at most 10).
    const longest = askCustomId(longId, 24);
    assert.equal(longest.length, 67);
    assert.ok(longest.length <= CUSTOM_ID_MAX);
    const cid = askCustomId(longId, 9);
    const ten = Array.from({ length: 10 }, (_, i) => ({ label: `A very long power name that goes on and on and on and on and on and on #${i}`.repeat(2), decline: i === 9 }));
    const rows = askComponents(longId, ten);
    assert.equal(rows.length, 2);
    for (const r of rows) for (const b of r.components) { assert.ok(b.custom_id.length <= 100); assert.ok(b.label.length <= 80); }
    assert.equal(rows[1].components[4].custom_id, cid, 'the functions and the client build the same id');
    assert.equal(rows[1].components[4].style, 2, 'the decline is the grey button');
    // More than ten choices: nine cards and the decline, and the message says the rest are at the table.
    const many = { id: 'dcm', kind: 'reaction', forId: 'hero', trigger: 'attacked', otherId: 'gob', defaultChoice: 'decline',
      options: Array.from({ length: 14 }, (_, i) => ({ powerId: `p${i}`, label: `Card ${i}`, actionCost: 'free' })) } as unknown as Decision;
    const v = { combatants: [{ id: 'hero', name: 'Bob', controller: 'player:u1' }, { id: 'gob', name: 'Goblin' }] } as unknown as PlayerView;
    const o = askOptionsFor(many, v)!;
    assert.equal(o.options.length, 10);
    assert.equal(o.more, true);
    assert.match(buildAsk(many, v, RUN)!.text, /More choices are on the table\.$/);
  });
});

describe("the host's plan: ask once per window, close an ask when its window closes at the table", () => {
  it('creates for a new player window, not twice, and closes the open ask whose window is gone', async () => {
    const { d, view, host } = await openWindow();
    const id = askIdFor(RUN, d.id);
    const p1 = askPlan({ on: true, runId: RUN, state: host.state.value, view, asks: new Map(), tried: new Set() });
    assert.deepEqual(p1.create.map(c => c.id), [id]);
    assert.equal(askPlan({ on: false, runId: RUN, state: host.state.value, view, asks: new Map(), tried: new Set() }).create.length, 0, 'switch off: nothing');
    assert.equal(askPlan({ on: true, runId: RUN, state: host.state.value, view, asks: new Map(), tried: new Set([id]) }).create.length, 0);
    const asks = new Map([[id, { state: 'open' as const, decisionId: d.id, runId: RUN }]]);
    assert.deepEqual(askPlan({ on: true, runId: RUN, state: host.state.value, view, asks, tried: new Set() }), { create: [], close: [] });
    await host.dispatch({ type: 'DeclineOA', actorId: 'aria', decisionId: d.id });
    assert.deepEqual(askPlan({ on: true, runId: RUN, state: host.state.value, view, asks, tried: new Set() }).close, [id], 'answered at the table: close it');
  });
  it("the DM's panel line says whether Discord was asked, and why not", () => {
    assert.equal(askPanelLine({ state: 'ok' }, 'Aria'), 'Asked on Discord.');
    assert.equal(askPanelLine({ state: 'not-linked' }, 'Aria'), "Aria's player has no linked Discord account, so Discord was not asked.");
    assert.equal(askPanelLine(null, 'Aria'), 'Asking on Discord…');
    assert.match(askPanelLine({ state: 'no-permission' }, 'Aria')!, /Discord did not take the question \(no-permission\)/);
  });
});

// ── 2–4. Post, press, resolve — on the fakes, through the signed route ─────────────────────────────────────────────────

const CID = 'c1';
const CH = '500000000000000001';
const D = { player: '111111111111111111', other: '222222222222222222', dm: '999999999999999999', stranger: '333333333333333333' };
const T0 = new Date('2026-12-12T18:00:00Z');

function world({ askPlayers = true, playerLinked = true, hostBeat = T0 }: { askPlayers?: boolean; playerLinked?: boolean; hostBeat?: Date } = {}) {
  const db = createFakeFirestore();
  db.seed(`campaigns/${CID}`, {
    name: 'Keep', dmUid: 'u-dm', memberUids: ['u-dm', 'u-player', 'u-other'], settings: {},
    tableEngine: { state: 'active', runId: RUN, hostUid: 'u-dm', hostLease: { clientId: 'tab-dm', ts: hostBeat } },
  });
  db.seed(`campaigns/${CID}/members/u-dm`, { role: 'dm' });
  db.seed(`campaigns/${CID}/members/u-player`, { role: 'player' });
  db.seed(`campaigns/${CID}/members/u-other`, { role: 'player' });
  db.seed(`campaigns/${CID}/discord/binding`, { guildId: '600', enabled: true, turnPings: true, askPlayers, channels: { turns: { id: CH, name: 'turns' } } });
  db.seed(`discordChannels/${CH}`, { cid: CID, kinds: ['turns'] });
  if (playerLinked) db.seed('discordLinks/u-player', { discordId: D.player });
  db.seed('discordLinks/u-other', { discordId: D.other });
  db.seed('discordLinks/u-dm', { discordId: D.dm });
  const discord = createFakeDiscord();
  const rest = discordRest({ fetchFn: discord.fetchFn, token: 'test-token', base: discord.base, sleep: async () => {}, random: () => 0 });
  return { db, discord, rest };
}

/** The host writes the ask; the function runs on the write (as Firebase would call it). */
async function writeAsk(w: ReturnType<typeof world>, ask: ReturnType<typeof buildAsk>) {
  const id = askIdFor(RUN, ask!.decisionId);
  const doc = { ...ask, state: 'open', createdBy: 'u-dm' };
  w.db.seed(paths.ask(CID, id), doc);
  const r = await handleAskWrite({ db: w.db, rest: w.rest, cid: CID, askId: id, before: null, after: doc, now: T0 });
  return { id, r };
}

/** Re-run the function on a change the test made, the way the trigger would. */
async function changed(w: ReturnType<typeof world>, id: string, patch: Record<string, unknown> | null) {
  const before = w.db.read(paths.ask(CID, id));
  if (patch) await w.db.doc(paths.ask(CID, id)).set(patch, { merge: true }); else await w.db.doc(paths.ask(CID, id)).delete();
  return handleAskWrite({ db: w.db, rest: w.rest, cid: CID, askId: id, before, after: w.db.read(paths.ask(CID, id)), now: T0 });
}

/** The API's interactions route with a key pair made here — exactly the bytes Discord would sign. */
async function signedApi(w: ReturnType<typeof world>, now = T0) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const raw = (publicKey.export({ format: 'der', type: 'spki' }) as Buffer).subarray(-32).toString('hex');
  const app = Fastify();
  await app.register(discordRoutes, { publicKeyHex: raw, db: () => w.db, now: () => now });
  await app.ready();
  const press = async (discordId: string, customId: string, content = 'the message', sign = true) => {
    const body = JSON.stringify({ type: 3, guild_id: '600', channel_id: CH, member: { user: { id: discordId } }, message: { id: '1', content }, data: { custom_id: customId, component_type: 2 } });
    const ts = String(Math.floor(now.getTime() / 1000));
    const sig = crypto.sign(null, Buffer.from(ts + body), privateKey).toString('hex');
    const res = await app.inject({ method: 'POST', url: '/api/discord/interactions', headers: { 'content-type': 'application/json', 'x-signature-ed25519': sign ? sig : sig.replace(/^./, c => (c === 'a' ? 'b' : 'a')), 'x-signature-timestamp': ts }, payload: body });
    return { status: res.statusCode, json: res.json() as { type: number; data: { content: string; flags: number; components?: unknown[] } } };
  };
  return { app, press };
}

describe('the bot posts the ask (functions discordOnAskWrite)', () => {
  it('posts in the turn channel, mentioning only that player, with a button per choice; once, however often Firebase calls', async () => {
    const { d, view } = await openWindow();
    const w = world();
    const { id, r } = await writeAsk(w, buildAsk(d, view, RUN));
    assert.equal(r.action, 'posted');
    assert.equal(w.discord.state.messages.length, 1);
    const m = w.discord.state.messages[0];
    assert.equal(m.channelId, CH);
    assert.ok(m.content.startsWith(`<@${D.player}> **Kobold Skirmisher** is leaving`), m.content);
    assert.match(m.content, /\[Open the table\]\(https:\/\/heroic4e\.com\/campaign\/c1\/vtt\)$/);
    assert.deepEqual(m.allowed_mentions, { parse: [], users: [D.player] }, 'never @everyone; only the player');
    assert.deepEqual(m.components[0].components.map((b: { label: string; custom_id: string }) => [b.label, b.custom_id]), [
      ['Make the opportunity attack', `h4a|${id}|0`], ['Let it go', `h4a|${id}|1`],
    ]);
    const post = w.db.read(paths.ask(CID, id)).post;
    assert.equal(post.state, 'ok');
    assert.equal(post.messageId, m.id);
    const again = await handleAskWrite({ db: w.db, rest: w.rest, cid: CID, askId: id, before: null, after: w.db.read(paths.ask(CID, id)), now: T0 });
    assert.equal(again.action, 'duplicate');
    assert.equal(w.discord.state.messages.length, 1);
  });

  it("the DM's switch off (the default): nothing is posted; a player without a linked account: nothing posted and the DM's panel is told", async () => {
    const { d, view } = await openWindow();
    const off = world({ askPlayers: false });
    const a = await writeAsk(off, buildAsk(d, view, RUN));
    assert.deepEqual([a.r.action, a.r.state], ['not-posted', 'off']);
    assert.equal(off.discord.state.messages.length, 0);
    const unlinked = world({ playerLinked: false });
    const b = await writeAsk(unlinked, buildAsk(d, view, RUN));
    assert.equal(unlinked.db.read(paths.ask(CID, b.id)).post.state, 'not-linked');
    assert.equal(unlinked.discord.state.messages.length, 0);
    assert.equal(askPanelLine(unlinked.db.read(paths.ask(CID, b.id)).post, 'Aria'), "Aria's player has no linked Discord account, so Discord was not asked.");
  });

  it('the switch rides to every member\'s public doc only with the master switch on and a turn channel (default off)', () => {
    const b = { enabled: true, channels: { turns: { id: CH } } };
    assert.equal(publicOf(b).askPlayers, false);
    assert.equal(publicOf({ ...b, askPlayers: true }).askPlayers, true);
    assert.equal(publicOf({ ...b, askPlayers: true, enabled: false }).askPlayers, false);
    assert.equal(publicOf({ enabled: true, askPlayers: true, channels: {} }).askPlayers, false);
  });

  it('answered at the table: the message says so and its buttons go; the fight ending says so too', async () => {
    const { d, view } = await openWindow();
    const w = world();
    const { id } = await writeAsk(w, buildAsk(d, view, RUN));
    await changed(w, id, { state: 'closed', closedHow: 'table' });
    const e = w.discord.state.edits.at(-1);
    assert.match(e.content, /\n\nAnswered at the table\.$/);
    assert.deepEqual(e.components, []);
    assert.deepEqual(e.allowed_mentions, { parse: [], users: [] }, 'an edit pings nobody again');
    const w2 = world();
    const a2 = await writeAsk(w2, buildAsk(d, view, RUN));
    await changed(w2, a2.id, null);
    assert.match(w2.discord.state.edits.at(-1).content, /The fight ended before this was answered\.$/);
  });
});

describe('a press on a button: a signed interaction through the API route', () => {
  it('a bad signature is refused before anything is read', async () => {
    const { d, view } = await openWindow();
    const w = world();
    const { id } = await writeAsk(w, buildAsk(d, view, RUN));
    const { press, app } = await signedApi(w);
    const r = await press(D.player, `h4a|${id}|0`, 'x', false);
    assert.equal(r.status, 401);
    assert.equal(w.db.read(paths.ask(CID, id)).state, 'open');
    await app.close();
  });

  it("the hero's player presses: the answer and the intent land together, the message is edited at once (no wait on the host), and the host's engine rolls it", async () => {
    const handled: Array<{ accepted: boolean; reasons: string[] }> = [];
    let lease = false;
    const { d, view, host, applied } = await openWindow({ lease: () => lease, handled });
    const w = world();
    const { id, r: postedR } = await writeAsk(w, buildAsk(d, view, RUN));
    const posted = w.discord.state.messages[0];
    assert.ok(posted?.components?.length, JSON.stringify({ postedR, posted }));
    const buttons: string[] = posted.components[0].components.map((b: { custom_id: string }) => b.custom_id);
    const postedContent: string = posted.content;
    const { press, app } = await signedApi(w);
    const started = Date.now();
    const r = await press(D.player, buttons[0], postedContent);
    assert.ok(Date.now() - started < 3000, 'answered well inside Discord\'s three seconds');
    assert.equal(r.status, 200);
    assert.equal(r.json.type, 7, 'UPDATE_MESSAGE: the message the button is on');
    assert.deepEqual(r.json.data.components, [], 'buttons removed');
    assert.ok(r.json.data.content.endsWith(answeredLine(D.player, 'Make the opportunity attack', true)), r.json.data.content);
    assert.match(r.json.data.content, /Sent to the table, where it is resolved and rolled\.$/);
    const ask = w.db.read(paths.ask(CID, id));
    assert.equal(ask.state, 'answered');
    assert.deepEqual([ask.answer.uid, ask.answer.discordId, ask.answer.label, ask.answer.byDm], ['u-player', D.player, 'Make the opportunity attack', false]);
    const intent = w.db.read(`campaigns/${CID}/intents/discord-ask-${id}`);
    assert.deepEqual({ uid: intent.uid, handled: intent.handled, askId: intent.askId, command: intent.command }, {
      uid: 'u-player', handled: false, askId: id, command: { type: 'TakeOA', actorId: 'aria', decisionId: d.id },
    }, 'written for the host, not yet taken: the press did not wait');
    // The host (the DM's tab) takes the intent as its listener would: the ENGINE resolves the window and rolls.
    lease = true;
    await host.takeIntent(`discord-ask-${id}`, intent);
    lease = false;
    assert.equal(host.state.value!.pendingDecisions.some(x => x.id === d.id), false, 'the window is answered in the fight');
    assert.ok(applied.some(e => e.body.type === 'OATaken'), 'the opportunity attack was taken');
    assert.ok(applied.some(e => e.body.type === 'AttackResolved'), 'and rolled at the table');
    assert.deepEqual(handled.at(-1), { accepted: true, reasons: [] });
    // The ruling goes back on the ask (useDiscordAsks onIntentHandled) → the message says how it ended.
    await changed(w, id, { result: { accepted: true, reason: null } });
    assert.match(w.discord.state.edits.at(-1).content, new RegExp(`<@${D.player}> chose \\*\\*Make the opportunity attack\\*\\*\\. The table took it\\.$`));
    // A second press — the question is no longer open: "already", and nothing changes.
    const again = await press(D.player, buttons[1], postedContent);
    assert.equal(again.json.type, 7);
    assert.match(again.json.data.content, /Already answered \(<@111111111111111111> chose \*\*Make the opportunity attack\*\*\)\. Nothing was changed\.$/);
    assert.equal(w.db.read(`campaigns/${CID}/intents/discord-ask-${id}`).command.type, 'TakeOA', 'the intent was not replaced');
    await app.close();
  });

  it("someone else's press: a private \"this is not your hero\"; a stranger is told to link; nothing changes", async () => {
    const { d, view } = await openWindow();
    const w = world();
    const { id } = await writeAsk(w, buildAsk(d, view, RUN));
    const { press, app } = await signedApi(w);
    const other = await press(D.other, `h4a|${id}|0`);
    assert.equal(other.json.type, 4);
    assert.equal(other.json.data.flags & (1 << 6), 1 << 6, 'ephemeral');
    assert.match(other.json.data.content, /^This is not your hero\. Only \*\*Aria\*\*'s player or the DM can answer this\.$/);
    const stranger = await press(D.stranger, `h4a|${id}|0`);
    assert.equal(stranger.json.type, 4);
    assert.match(stranger.json.data.content, /Link your Discord account/);
    assert.equal(w.db.read(paths.ask(CID, id)).state, 'open');
    assert.equal(w.db.has(`campaigns/${CID}/intents/discord-ask-${id}`), false);
    await app.close();
  });

  it('a press after the table answered, or after the fight ended: the message says so, nothing changes', async () => {
    const { d, view } = await openWindow();
    const w = world();
    const { id } = await writeAsk(w, buildAsk(d, view, RUN));
    await changed(w, id, { state: 'closed', closedHow: 'table' });
    const { press, app } = await signedApi(w);
    const late = await press(D.player, `h4a|${id}|0`, 'q');
    assert.equal(late.json.type, 7);
    assert.match(late.json.data.content, /Already answered at the table\. Nothing was changed\.$/);
    assert.equal(w.db.has(`campaigns/${CID}/intents/discord-ask-${id}`), false);
    // The fight ended (End deletes the run's asks).
    const w2 = world();
    const a2 = await writeAsk(w2, buildAsk(d, view, RUN));
    await changed(w2, a2.id, null);
    const api2 = await signedApi(w2);
    const gone = await api2.press(D.player, `h4a|${a2.id}|0`, 'q');
    assert.match(gone.json.data.content, /This question is closed: the fight it was about has ended\. Nothing was changed\.$/);
    // A run that is no longer the table's (ended, a new one started) refuses an ask that is still open.
    const w3 = world();
    const a3 = await writeAsk(w3, buildAsk(d, view, RUN));
    await w3.db.doc(`campaigns/${CID}`).set({ tableEngine: { state: 'ended', runId: RUN } }, { merge: true });
    const api3 = await signedApi(w3);
    const over = await api3.press(D.player, `h4a|${a3.id}|0`, 'q');
    assert.match(over.json.data.content, /The fight this was about is over\. Nothing was changed\.$/);
    assert.equal(w3.db.has(`campaigns/${CID}/intents/discord-ask-${a3.id}`), false);
    await Promise.all([app.close(), api2.app.close(), api3.app.close()]);
  });

  it("the DM may answer for the hero; the host takes it only because the API wrote the DM's answer down — a forged one is refused", async () => {
    const handled: Array<{ accepted: boolean; reasons: string[] }> = [];
    let lease = false;
    // The host's check is the composable's (useDiscordAsks.discordAnswer → askAnswerMatches), against the ask as stored.
    let stored: Record<string, unknown> | null = null;
    const { d, view, host, applied } = await openWindow({
      lease: () => lease, handled,
      discordAnswer: (async (intent: never) => askAnswerMatches(stored as never, intent)) as never,
    });
    const w = world({ hostBeat: new Date(T0.getTime() - 5 * 60_000) }); // no DM tab beating its lease
    const { id } = await writeAsk(w, buildAsk(d, view, RUN));
    const { press, app } = await signedApi(w);
    // A player forging a "DM" intent for Aria (as themselves, with the ask's id) before any press: refused by the host.
    stored = w.db.read(paths.ask(CID, id));
    lease = true;
    await host.takeIntent('forged', { uid: 'u-other', clientId: 'x', askId: id, command: { type: 'DeclineOA', actorId: 'aria', decisionId: d.id } } as never);
    assert.match(handled.at(-1)!.reasons[0], /not your seat/);
    assert.ok(host.state.value!.pendingDecisions.some(x => x.id === d.id), 'still open');
    lease = false;
    const r = await press(D.dm, `h4a|${id}|1`, 'q');
    assert.equal(r.json.type, 7);
    assert.match(r.json.data.content, /<@999999999999999999> chose \*\*Let it go\*\*\. Sent to the table\. The fight is paused until the DM's table is open; it is resolved and rolled then\.$/);
    stored = w.db.read(paths.ask(CID, id));
    assert.equal((stored as { answer: { byDm: boolean } }).answer.byDm, true);
    const intent = w.db.read(`campaigns/${CID}/intents/discord-ask-${id}`);
    assert.equal(intent.uid, 'u-dm');
    lease = true;
    await host.takeIntent(`discord-ask-${id}`, intent);
    lease = false;
    assert.deepEqual(handled.at(-1), { accepted: true, reasons: [] });
    assert.ok(applied.some(e => e.body.type === 'OADeclined' || e.body.type === 'DecisionResolved' || e.body.type === 'Moved'), 'the window was answered');
    assert.equal(host.state.value!.pendingDecisions.some(x => x.id === d.id), false);
    // A refused ruling reads on the message as such.
    assert.equal(askStatusLine({ state: 'answered', answer: { discordId: D.dm, label: 'Let it go' }, result: { accepted: false, reason: 'no such decision' } }),
      '<@999999999999999999> chose **Let it go**, but the table did not take it (no such decision). Nothing was changed.');
    await app.close();
  });
});
