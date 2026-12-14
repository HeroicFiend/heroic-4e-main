/**
 * A local fake of the slice of Discord's REST API the campaign table uses (0.8.363, lane F) — no request ever leaves
 * the machine. Two faces over one state: `fetchFn` (handed straight to discordRest in unit tests) and `listen(port)`
 * (an HTTP server, for a run of the functions against the Firestore emulator with DISCORD_API_BASE pointed at it).
 *
 *   POST /api/v10/channels/{id}/messages   200 { id, channel_id, content } — or, by the script below:
 *       gone:       404 { code: 10003 }  Unknown Channel
 *       noAccess:   403 { code: 50001 }  Missing Access (the bot was removed / cannot see it)
 *       noPerm:     403 { code: 50013 }  Missing Permissions
 *       rateLimit:  the next N calls answer 429 { retry_after } (Discord's own shape)
 *   POST /api/v10/users/@me/channels       200 { id: 'dm-<user>' }; a message to a user in `dmClosed` → 403 { code: 50007 }
 *   PATCH /api/v10/channels/{id}/messages/{mid}   0.8.367 (lane X): edit a message the bot posted (404 { code: 10008 } for
 *       one it did not); the message's content and components are replaced and the edit is recorded in `edits`.
 *   A message's `components` (button rows) are kept, and checked as Discord does: ≤ 5 rows of ≤ 5 buttons, a label of
 *   ≤ 80 characters, a custom_id of ≤ 100 (400 { code: 50035 } otherwise).
 * Anything else, or a missing/wrong `Authorization: Bot <token>`, is 401/404 as Discord would answer.
 */
import http from 'node:http';

/** Discord's limits on message components (buttons in action rows). */
function componentsOk(rows) {
  if (rows == null) return true;
  if (!Array.isArray(rows) || rows.length > 5) return false;
  return rows.every(r => r?.type === 1 && Array.isArray(r.components) && r.components.length >= 1 && r.components.length <= 5
    && r.components.every(b => b?.type === 2 && typeof b.label === 'string' && b.label.length >= 1 && b.label.length <= 80
      && typeof b.custom_id === 'string' && b.custom_id.length >= 1 && b.custom_id.length <= 100));
}

export function createFakeDiscord({ token = 'test-token' } = {}) {
  const state = {
    gone: new Set(), noAccess: new Set(), noPerm: new Set(), dmClosed: new Set(),
    rateLimit: 0, retryAfter: 0.25,
    /** Every message that landed: { channelId, content, allowed_mentions, flags } */
    messages: [],
    /** Every request: { method, path, status } */
    calls: [],
    /** 0.8.367: every edit that landed: { channelId, messageId, content, components } */
    edits: [],
    seq: 1,
  };

  function answer(method, path, headers, bodyText) {
    const json = (status, b) => ({ status, body: b });
    if (headers.authorization !== `Bot ${token}`) return json(401, { message: '401: Unauthorized', code: 0 });
    let payload = null;
    try { payload = bodyText ? JSON.parse(bodyText) : null; } catch { return json(400, { message: 'Cannot send an empty message', code: 50006 }); }
    const m = /^\/api\/v10\/channels\/([^/]+)\/messages$/.exec(path);
    if (method === 'POST' && m) {
      const ch = decodeURIComponent(m[1]);
      if (state.rateLimit > 0) { state.rateLimit--; return json(429, { message: 'You are being rate limited.', retry_after: state.retryAfter, global: false }); }
      if (state.gone.has(ch)) return json(404, { message: 'Unknown Channel', code: 10003 });
      if (state.noAccess.has(ch)) return json(403, { message: 'Missing Access', code: 50001 });
      if (state.noPerm.has(ch)) return json(403, { message: 'Missing Permissions', code: 50013 });
      if (ch.startsWith('dm-') && state.dmClosed.has(ch.slice(3))) return json(403, { message: 'Cannot send messages to this user', code: 50007 });
      if (!payload || typeof payload.content !== 'string' || !payload.content) return json(400, { message: 'Cannot send an empty message', code: 50006 });
      if (payload.content.length > 2000) return json(400, { message: 'Invalid Form Body', code: 50035 });
      if (!componentsOk(payload.components)) return json(400, { message: 'Invalid Form Body', code: 50035 });
      const msg = { id: String(state.seq++), channelId: ch, content: payload.content, allowed_mentions: payload.allowed_mentions ?? null, flags: payload.flags ?? 0, components: payload.components ?? [] };
      state.messages.push(msg);
      return json(200, { id: msg.id, channel_id: ch, content: msg.content });
    }
    const e = /^\/api\/v10\/channels\/([^/]+)\/messages\/([^/]+)$/.exec(path);
    if (method === 'PATCH' && e) {
      const msg = state.messages.find(x => x.channelId === decodeURIComponent(e[1]) && x.id === decodeURIComponent(e[2]));
      if (!msg) return json(404, { message: 'Unknown Message', code: 10008 });
      if (payload?.content != null && (typeof payload.content !== 'string' || payload.content.length > 2000)) return json(400, { message: 'Invalid Form Body', code: 50035 });
      if (!componentsOk(payload?.components)) return json(400, { message: 'Invalid Form Body', code: 50035 });
      if (typeof payload?.content === 'string') msg.content = payload.content;
      if (Array.isArray(payload?.components)) msg.components = payload.components;
      state.edits.push({ channelId: msg.channelId, messageId: msg.id, content: msg.content, components: msg.components, allowed_mentions: payload?.allowed_mentions ?? null });
      return json(200, { id: msg.id, channel_id: msg.channelId, content: msg.content });
    }
    if (method === 'POST' && path === '/api/v10/users/@me/channels') {
      const r = payload?.recipient_id;
      if (typeof r !== 'string' || !/^\d+$/.test(r)) return json(400, { message: 'Invalid Form Body', code: 50035 });
      return json(200, { id: `dm-${r}`, type: 1 });
    }
    return json(404, { message: '404: Not Found', code: 0 });
  }

  const response = (status, b) => {
    const text = JSON.stringify(b);
    const res = {
      ok: status >= 200 && status < 300, status,
      json: async () => JSON.parse(text), text: async () => text,
      clone() { return response(status, b); },
    };
    return res;
  };

  /** fetch(url, init) for discordRest. */
  async function fetchFn(url, init = {}) {
    const u = new URL(url);
    const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const { status, body } = answer(init.method ?? 'GET', u.pathname, headers, init.body ?? '');
    state.calls.push({ method: init.method ?? 'GET', path: u.pathname, status });
    return response(status, body);
  }

  /** The same, over HTTP on 127.0.0.1:port (resolves to the server; close() it). */
  function listen(port = 0) {
    const server = http.createServer((req, res) => {
      let data = '';
      req.on('data', (c) => { data += c; });
      req.on('end', () => {
        const { status, body } = answer(req.method, new URL(req.url, 'http://x').pathname, req.headers, data);
        state.calls.push({ method: req.method, path: req.url, status });
        res.writeHead(status, { 'Content-Type': 'application/json', ...(status === 429 ? { 'Retry-After': String(state.retryAfter) } : {}) });
        res.end(JSON.stringify(body));
      });
    });
    return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
  }

  return { state, fetchFn, listen, base: 'http://fake.discord.local/api/v10' };
}
