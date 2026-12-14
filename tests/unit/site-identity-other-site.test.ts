/**
 * A copy of the site run by someone else: with a made-up address and name in the settings, everything the server and
 * the functions send out — the sitemap, the entry pages, the share pages, the Discord replies and the functions'
 * messages — carries that address and name, and none of it names heroic4e.com.
 *
 * Run: node --import tsx --test tests/unit/site-identity-other-site.test.ts
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import pg from 'pg';
import { initPool } from '../../packages/server/src/db.ts';
import { resetSiteForTests } from '../../packages/server/src/site.ts';
import { sitemapRoutes } from '../../packages/server/src/routes/sitemap.ts';
import { entryShareRoutes, _setShellForTests } from '../../packages/server/src/routes/entryShare.ts';
import { shareRoutes } from '../../packages/server/src/routes/share.ts';
import { characterSharePageHtml } from '../../packages/server/src/services/sharePage.ts';
import { entryPageMeta, injectIntoShell, missingEntryMeta } from '../../packages/server/src/services/entrySeo.ts';
import { discordRoutes, handleName, handleRoll } from '../../packages/server/src/routes/discord.ts';
import { codeHash, handleHeroic } from '../../packages/server/src/services/discordCampaign.ts';
import { handleAskButton } from '../../packages/server/src/services/discordAsk.ts';
// @ts-expect-error — plain JS modules of the functions package
import { formatCrashAlert, formatFloodNotice } from '../../functions/crashAlertCore.js';
// @ts-expect-error — plain JS module of the functions package
import { planAsk, planTurnPing } from '../../functions/discordTableCore.js';
// @ts-expect-error — plain JS module of the functions package
import { discordRest, handleBindingWrite } from '../../functions/discordTableJobs.js';
// @ts-expect-error — plain JS module of the functions package
import { pushContentHidden } from '../../functions/messagingPushCore.js';
// @ts-expect-error — plain JS module of the functions package
import { postNotice } from '../../functions/issueDiscordCore.js';
// @ts-expect-error — test fake
import { createFakeFirestore } from './fakes/fake-firestore.mjs';

const ORIGIN = 'https://tabletop.example';
const NAME = 'Tabletop Test';
process.env.SITE_ORIGIN = `${ORIGIN}/`;
process.env.SITE_NAME = NAME;
resetSiteForTests();

/** Every string an output carries, as one text, checked for the made-up site and against ours. */
function ours(label: string, value: unknown, { origin = true, name = false }: { origin?: boolean; name?: boolean } = {}) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  assert.doesNotMatch(text, /heroic4e\.com/i, `${label} names heroic4e.com`);
  assert.doesNotMatch(text, /tabletop\.example\/\//, `${label} doubled the slash`);
  if (origin) assert.ok(text.includes('tabletop.example'), `${label} carries the configured address`);
  if (name) assert.ok(text.includes(NAME), `${label} carries the configured name`);
}

const ENTRY = {
  id: '3b7d4f30-bd20-4466-a00b-8dded8b5ecf6', internal_id: 'ID_TEST_1', name: 'Test Strike', category: 'power', level: 1,
  class_name: 'Ranger', power_usage: 'Encounter', source_book: 'Test Book', display_text: 'Ranger Attack 1', flavor: null,
  short_description: null, fields: { Target: 'One creature' }, description: '', rules_text: null, field_order: null,
};
/** The site's own built page, as the entry route fetches it (its name and address are the site's own). */
const SHELL = `<!doctype html>
<html lang="en">
  <head>
    <title>${NAME}</title>
    <meta name="description" content="x" />
    <meta property="og:type" content="website" />
    <meta property="og:title" content="${NAME}" />
    <meta property="og:description" content="y" />
    <meta property="og:url" content="${ORIGIN}/" />
  </head>
  <body><div id="app"></div></body>
</html>`;

let app: FastifyInstance;
const realQuery = pg.Pool.prototype.query;
before(async () => {
  // A stand-in database: two categories, two entries, one entry row.
  pg.Pool.prototype.query = (async (sql: string, params?: unknown[]) => {
    const s = String(sql);
    if (s.includes('DISTINCT category')) return { rows: [{ category: 'power' }, { category: 'monster' }] };
    if (s.includes('SELECT id FROM entries')) return { rows: [{ id: 'a1' }, { id: 'b2' }] };
    if (s.includes('FROM entries WHERE')) return { rows: params?.[0] === ENTRY.id ? [ENTRY] : [] };
    return { rows: [] };
  }) as never;
  initPool('postgres://stand-in@127.0.0.1:1/none');
  app = Fastify();
  await app.register(sitemapRoutes);
  await app.register(entryShareRoutes);
  await app.register(shareRoutes);
  await app.ready();
  _setShellForTests(SHELL);
});
after(async () => {
  await app?.close();
  pg.Pool.prototype.query = realQuery;
});

// ── Server ───────────────────────────────────────────────────────────────────

test('the sitemaps list the configured address', async () => {
  for (const url of ['/sitemap.xml', '/sitemaps/static.xml', '/sitemaps/entries-power.xml']) {
    const r = await app.inject({ method: 'GET', url });
    assert.equal(r.statusCode, 200, url);
    ours(url, r.body);
    assert.ok(r.body.includes(`<loc>${ORIGIN}/`), url);
  }
});

test('entry pages: title, canonical, structured data and links name the configured site', async () => {
  const m = entryPageMeta(ENTRY);
  assert.equal(m.title, `Test Strike — D&D 4e Power | ${NAME}`);
  assert.equal(m.canonical, `${ORIGIN}/entry/${ENTRY.id}`);
  ours('entry meta', m, { name: true });
  ours('missing entry', missingEntryMeta(), { name: true });
  const page = await app.inject({ method: 'GET', url: `/entry/${ENTRY.id}` });
  assert.equal(page.statusCode, 200);
  ours('entry page', page.body, { name: true });
  assert.ok(page.body.includes(`<link rel="canonical" href="${ORIGIN}/entry/${ENTRY.id}" />`));
  const missing = await app.inject({ method: 'GET', url: '/entry/no-such-entry' });
  assert.equal(missing.statusCode, 404);
  ours('missing entry page', missing.body, { name: true });
  const homebrew = await app.inject({ method: 'GET', url: '/homebrew/AbCdEfGhIjKl/entry/AbCdEfGhIjKm' });
  ours('homebrew entry page', homebrew.body, { origin: false, name: true });
  ours('entry shell injection', injectIntoShell(SHELL, { ...m, ogType: 'article' }), { name: true });
});

test('share pages: the card, its picture and its forwarding address are the configured site\'s', async () => {
  const html = characterSharePageHtml({ id: 'AbCdEfGhIjKl', title: 'Kael', description: 'HP 40', image: null });
  ours('share page', html, { name: true });
  assert.ok(html.includes(`<meta property="og:image" content="${ORIGIN}/portraits/og-default.png">`));
  assert.ok(html.includes(`<meta property="og:site_name" content="${NAME}">`));
  assert.ok(html.includes(`url=${ORIGIN}/character/AbCdEfGhIjKl"`));
  const generic = await app.inject({ method: 'GET', url: '/c/short' });
  ours('generic share card', generic.body, { name: true });
  assert.ok(generic.body.includes(`<title>${NAME} Character</title>`));
});

test('Discord command replies link to and name the configured site', async () => {
  ours('/name', handleName('dwarf', 2), { name: true });
  ours('/roll', handleRoll('2d6+3'), { name: true });
  for (const name of ['help', 'feedback']) {
    // /help and /feedback are answered only to a signed interaction: sign one with a key pair made here.
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const signed = Fastify();
    await signed.register(discordRoutes, { publicKeyHex: (publicKey.export({ format: 'der', type: 'spki' }) as Buffer).subarray(-32).toString('hex') });
    await signed.ready();
    const body = JSON.stringify({ type: 2, data: { name }, guild_id: '1', channel_id: '2', member: { user: { id: '12345' } } });
    const ts = '1700000000';
    const r = await signed.inject({
      method: 'POST', url: '/api/discord/interactions', payload: body,
      headers: { 'content-type': 'application/json', 'x-signature-ed25519': crypto.sign(null, Buffer.from(ts + body), privateKey).toString('hex'), 'x-signature-timestamp': ts },
    });
    await signed.close();
    assert.equal(r.statusCode, 200, name);
    ours(`/${name}`, r.body, { name: name === 'help' });
  }
});

test('/heroic replies and the ask buttons name the configured site', async () => {
  const db = createFakeFirestore();
  await db.doc('discordChannels/55555').set({ cid: 'c1' });
  await db.doc('campaigns/c1').set({ name: 'Keep', ownerId: 'u1', memberUids: ['u1'] });
  await db.doc('campaigns/c1/discord/binding').set({ channels: { turns: { id: '55555', name: 'turns' } }, enabled: true });
  await db.doc('discordLinks/u1').set({ discordId: '33333' });
  await db.doc('campaigns/c1/encounter/current').set({ active: true, round: 2, currentTurn: 0, combatants: [{ id: 'a', name: 'Aria', type: 'pc', initiative: 10 }] });
  await db.doc('campaigns/c2').set({ name: 'Other', memberUids: ['u9'] });
  await db.doc(`discordLinkCodes/${codeHash('ABCDEFGH')}`).set({ cid: 'c2', expiresAt: new Date(Date.now() + 600_000) });
  const deps = { db, now: () => new Date() };
  const I = (sub: string, user: string, channel: string, extra: Record<string, unknown> = {}, opts: unknown[] = []) => ({
    type: 2, guild_id: '1', channel_id: channel, channel: { id: channel, name: 'c' }, member: { user: { id: user }, permissions: '8' },
    data: { name: 'heroic', options: [{ name: sub, options: opts }] }, ...extra,
  }) as never;
  ours('not bound', await handleHeroic(deps, I('turn', '33333', '99999')));
  ours('not linked', await handleHeroic(deps, I('turn', '11111', '55555')));
  ours('turn order', await handleHeroic(deps, I('turn', '33333', '55555')));
  ours('bad code', await handleHeroic(deps, I('link', '33333', '66666', {}, [{ name: 'code', value: 'x' }])));
  ours('linked', await handleHeroic(deps, I('link', '33333', '66666', { app_permissions: '0' }, [{ name: 'code', value: 'ABCDEFGH' }])), { name: true });
  ours('ask, unbound channel', await handleAskButton(deps as never, { type: 3, channel_id: '99999', data: { custom_id: 'h4a|abc|0' }, member: { user: { id: '33333' } }, message: { content: 'q' } } as never));
});

// ── Functions ────────────────────────────────────────────────────────────────

test('functions: crash alerts, turn pings, asks, channel hellos, push titles and webhook names are the configured site\'s', async () => {
  const state = { versions: ['1.0.0'], sample: { message: 'boom', source: 'vue' }, routes: ['/x'], count: 3 };
  const alert = formatCrashAlert(state, { reason: 'new', hourCount: 1 });
  ours('crash alert', alert, { name: true });
  assert.ok(alert.includes(`${ORIGIN}/admin?tab=crashes`));
  ours('flood notice', formatFloodNotice({ windowStart: 1_700_000_000_000 }), { name: true });

  const binding = { channels: { turns: { id: '55555' } } };
  const ping = planTurnPing({ cid: 'c1', campaignName: 'Keep', binding, creature: { name: 'Aria', partySide: true }, owner: { uid: 'u1' }, mode: 'name', discordId: null, round: 3 });
  assert.equal(ping.channel.body.content, `It's **Aria**'s turn (round 3) in *Keep*. [Open the table](${ORIGIN}/campaign/c1/vtt)`);
  ours('ask', planAsk({ cid: 'c1', askId: 'k1', binding: { ...binding, askPlayers: true }, campaign: { memberUids: ['u1'] }, ask: { ownerUid: 'u1', text: 'Take it?', options: [{ label: 'Yes' }] }, ownerDiscordId: '33333' }));

  const calls: Array<{ ua: string; body: string }> = [];
  const fetchFn = async (_url: string, init: { headers: Record<string, string>; body?: string }) => {
    calls.push({ ua: init.headers['User-Agent'], body: init.body ?? '' });
    return new Response(JSON.stringify({ id: 'm1' }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const rest = discordRest({ fetchFn, token: 't', sleep: async () => {}, random: () => 0 });
  const db = createFakeFirestore();
  await db.doc('campaigns/c1').set({ name: 'Keep' });
  const b = { channels: { turns: { id: '55555' } }, linkedAt: new Date(1_700_000_000_000) };
  await db.doc('campaigns/c1/discord/binding').set(b);
  await handleBindingWrite({ db, rest, cid: 'c1', before: null, after: b, now: new Date(1_700_000_000_000) });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].ua, `DiscordBot (${ORIGIN}, 1.0)`);
  assert.match(JSON.parse(calls[0].body).content, /^This channel is now linked to \*Keep\* on tabletop\.example and gets turn pings\./);

  assert.equal(pushContentHidden({ cid: 'c1', tid: 't1', message: { senderUid: 'x', senderName: '' }, campaign: { memberUids: [] }, members: {} }).title, NAME);
  const hooks: string[] = [];
  await postNotice({ fetchFn: async (_u: string, init: { body?: string }) => { hooks.push(init.body ?? ''); return new Response('{}', { status: 200 }); }, webhookUrl: 'https://hook.invalid/x', embed: { title: 't' }, sleep: async () => {}, random: () => 0 });
  assert.equal(JSON.parse(hooks[0]).username, `${NAME} Bugs`);
});
