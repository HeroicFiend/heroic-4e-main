/**
 * Same-origin proxy for map background images stored in Firebase Storage.
 *
 * Map backgrounds save to Storage and load from tokened
 * firebasestorage.googleapis.com URLs. That host works for almost
 * everyone — but a client whose network or browser extensions block it
 * gets a permanently black map, with every render-side fix "not working"
 * for them (three rounds of map-background reports; their console
 * diagnostics showed the image fetches failing at the network layer).
 *
 * The engine falls back to this route when direct loads fail. It's
 * same-origin with the site, so if the site loads at all, the
 * background can load through it.
 *
 * Locked down against SSRF: https + the Firebase Storage host + our
 * bucket's path prefix only, no redirect following, response size capped.
 */
import type { FastifyInstance } from 'fastify';
import { site } from '../site.js';

const ALLOWED_HOST = 'firebasestorage.googleapis.com';
/** The two buckets a Firebase project has: `<project>.firebasestorage.app` and the older `<project>.appspot.com`. */
const BUCKET_SUFFIXES = ['firebasestorage.app', 'appspot.com'];

/** Whether the proxy may fetch this address: https, the Firebase Storage host on its default port, no sign-in part,
 *  and an object in one of this project's own two buckets. With no project configured nothing is allowed. */
export function isAllowedMapImageUrl(parsed: URL, projectId: string): boolean {
  const project = projectId.trim();
  if (!project) return false;
  if (parsed.protocol !== 'https:' || parsed.hostname !== ALLOWED_HOST || parsed.port || parsed.username || parsed.password) return false;
  return BUCKET_SUFFIXES.some(suffix => parsed.pathname.startsWith(`/v0/b/${project}.${suffix}/`));
}
const MAX_BYTES = 20 * 1024 * 1024; // generous — backgrounds are compressed to ~700KB

export async function mapImageRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { u?: string } }>('/api/map-image', async (req, reply) => {
    let parsed: URL;
    try {
      parsed = new URL(String(req.query.u ?? ''));
    } catch {
      return reply.code(400).send({ error: 'invalid url' });
    }
    if (!isAllowedMapImageUrl(parsed, site().firebaseProjectId)) {
      return reply.code(400).send({ error: 'unsupported url' });
    }

    let upstream: Response;
    try {
      upstream = await fetch(parsed.toString(), { redirect: 'error' });
    } catch {
      return reply.code(502).send({ error: 'upstream fetch failed' });
    }
    if (!upstream.ok) {
      return reply.code(upstream.status === 404 ? 404 : 502).send({ error: 'upstream error' });
    }
    const contentType = upstream.headers.get('content-type') ?? '';
    if (!contentType.startsWith('image/')) {
      return reply.code(415).send({ error: 'not an image' });
    }
    const declared = Number(upstream.headers.get('content-length') ?? '0');
    if (declared > MAX_BYTES) {
      return reply.code(413).send({ error: 'too large' });
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.length > MAX_BYTES) {
      return reply.code(413).send({ error: 'too large' });
    }
    // Tokened Storage URLs are stable per upload — cache hard at the CDN.
    reply.header('Content-Type', contentType);
    reply.header('Cache-Control', 'public, max-age=86400, s-maxage=604800, immutable');
    return reply.send(buf);
  });
}
