/**
 * Discord account linking (OAuth2 `identify` flow).
 *
 * Gives each site account a VERIFIED Discord id so contributor badges can
 * carry matching Discord roles (scripts/grant-badge.mjs syncs them). Ships
 * inert — start/unlink answer 503 until DISCORD_CLIENT_ID and
 * DISCORD_CLIENT_SECRET are configured on the service.
 *
 * Flow: client POSTs /start with a Firebase Bearer token → we mint a
 * single-use state doc (discordLinkStates/{state}, server-only collection)
 * and hand back Discord's authorize URL → Discord redirects the browser to
 * /callback → we validate + burn the state, exchange the code, fetch
 * /users/@me, store discordLinks/{uid}, and bounce to /profile. The OAuth
 * access token is revoked immediately — we never store it.
 */

import type { FastifyInstance } from 'fastify';
import { randomBytes } from 'node:crypto';
import admin from 'firebase-admin';
import { verifyToken, isFirebaseEnabled } from '../firebase.js';
import { mintLinkCode, type Db } from '../services/discordCampaign.js';
import { site } from '../site.js';

const DISCORD_API = 'https://discord.com/api/v10';
const STATE_TTL_MS = 10 * 60 * 1000;

function oauthConfig(): { clientId: string; clientSecret: string; redirectUri: string } | null {
  const clientId = process.env.DISCORD_CLIENT_ID ?? process.env.DISCORD_APP_ID ?? '';
  const clientSecret = process.env.DISCORD_CLIENT_SECRET ?? '';
  if (!clientId || !clientSecret) return null;
  const redirectUri = process.env.DISCORD_LINK_REDIRECT ?? `${site().origin}/api/discord/link/callback`;
  return { clientId, clientSecret, redirectUri };
}

async function uidFromRequest(request: { headers: { authorization?: string } }): Promise<string | null> {
  const header = request.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  const decoded = await verifyToken(header.substring(7));
  return decoded?.uid ?? null;
}

export async function discordLinkRoutes(app: FastifyInstance): Promise<void> {

  // POST /api/discord/link/start — mint a state and return the authorize URL.
  app.post('/api/discord/link/start', async (request, reply) => {
    const cfg = oauthConfig();
    if (!cfg || !isFirebaseEnabled()) {
      return reply.code(503).send({ error: 'Discord linking is not configured yet' });
    }
    const uid = await uidFromRequest(request);
    if (!uid) return reply.code(401).send({ error: 'Sign in required' });

    const db = admin.firestore();
    const states = db.collection('discordLinkStates');

    // Lazy cleanup: drop this user's stale states so retries can't pile up.
    const old = await states.where('uid', '==', uid).get();
    await Promise.all(old.docs.map(d => d.ref.delete()));

    const state = randomBytes(24).toString('base64url');
    await states.doc(state).set({
      uid,
      expiresAt: admin.firestore.Timestamp.fromMillis(Date.now() + STATE_TTL_MS),
    });

    const url = 'https://discord.com/oauth2/authorize'
      + `?client_id=${encodeURIComponent(cfg.clientId)}`
      + '&response_type=code'
      + `&redirect_uri=${encodeURIComponent(cfg.redirectUri)}`
      + '&scope=identify'
      + `&state=${state}`;
    return { url };
  });

  // GET /api/discord/link/callback — browser lands here from Discord.
  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>(
    '/api/discord/link/callback',
    async (request, reply) => {
      const cfg = oauthConfig();
      if (!cfg || !isFirebaseEnabled()) return reply.redirect('/profile?discord=error');

      const { code, state, error } = request.query;
      if (error === 'access_denied') return reply.redirect('/profile?discord=cancelled');
      if (!code || !state || !/^[A-Za-z0-9_-]{16,64}$/.test(state)) {
        return reply.redirect('/profile?discord=error');
      }

      const db = admin.firestore();
      const stateRef = db.collection('discordLinkStates').doc(state);
      const stateSnap = await stateRef.get();
      const stateData = stateSnap.data();
      // Burn the state before any external call — strictly single-use.
      if (stateSnap.exists) await stateRef.delete();
      if (!stateData || (stateData.expiresAt?.toMillis?.() ?? 0) < Date.now()) {
        return reply.redirect('/profile?discord=error');
      }
      const uid: string = stateData.uid;

      try {
        const tokenRes = await fetch(`${DISCORD_API}/oauth2/token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: cfg.clientId,
            client_secret: cfg.clientSecret,
            grant_type: 'authorization_code',
            code,
            redirect_uri: cfg.redirectUri,
          }),
        });
        if (!tokenRes.ok) {
          request.log.warn({ status: tokenRes.status }, 'discord token exchange failed');
          return reply.redirect('/profile?discord=error');
        }
        const token = await tokenRes.json() as { access_token: string };

        const meRes = await fetch(`${DISCORD_API}/users/@me`, {
          headers: { Authorization: `Bearer ${token.access_token}` },
        });
        if (!meRes.ok) return reply.redirect('/profile?discord=error');
        const me = await meRes.json() as { id: string; username: string; global_name?: string | null };

        await db.collection('discordLinks').doc(uid).set({
          discordId: me.id,
          username: me.username,
          globalName: me.global_name ?? null,
          linkedAt: admin.firestore.FieldValue.serverTimestamp(),
        });

        // Best-effort revoke — identify was a one-shot read.
        void fetch(`${DISCORD_API}/oauth2/token/revoke`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: cfg.clientId,
            client_secret: cfg.clientSecret,
            token: token.access_token,
          }),
        }).catch(() => { /* revoke is hygiene, not correctness */ });

        return reply.redirect('/profile?discord=linked');
      } catch (err) {
        request.log.error({ err }, 'discord link callback failed');
        return reply.redirect('/profile?discord=error');
      }
    },
  );

  // POST /api/campaigns/:cid/discord/link-code — 0.8.363: a one-time code the campaign's DM types into
  // `/heroic link` in their own Discord server (services/discordCampaign.ts). The plaintext is in this response only;
  // Firestore keeps its hash. Never logged.
  app.post<{ Params: { cid: string } }>('/api/campaigns/:cid/discord/link-code', async (request, reply) => {
    if (!isFirebaseEnabled()) return reply.code(503).send({ error: 'Not configured' });
    const uid = await uidFromRequest(request);
    if (!uid) return reply.code(401).send({ error: 'Sign in required' });
    const cid = request.params.cid;
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(cid)) return reply.code(400).send({ error: 'Bad campaign id' });
    const out = await mintLinkCode({ db: admin.firestore() as unknown as Db }, cid, uid);
    reply.header('Cache-Control', 'no-store');
    if (!out.ok) return reply.code(out.status).send({ error: out.error });
    return { code: out.code, expiresAt: out.expiresAt };
  });

  // DELETE /api/discord/link — unlink the caller's Discord account.
  app.delete('/api/discord/link', async (request, reply) => {
    if (!isFirebaseEnabled()) return reply.code(503).send({ error: 'Not configured' });
    const uid = await uidFromRequest(request);
    if (!uid) return reply.code(401).send({ error: 'Sign in required' });
    await admin.firestore().collection('discordLinks').doc(uid).delete();
    return { ok: true };
  });
}
