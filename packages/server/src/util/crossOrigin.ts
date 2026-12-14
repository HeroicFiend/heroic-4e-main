/**
 * Cross-site request policy (0.8.368).
 *
 * - Reads stay open to every website on purpose: the compendium is public data and other community tools may read
 *   it. GET and HEAD answer `Access-Control-Allow-Origin: *`.
 * - Credentials are never allowed: no response carries `Access-Control-Allow-Credentials`. Sign-in travels in the
 *   `Authorization` header, never a cookie.
 * - A state-changing request (POST, PUT, PATCH, DELETE) that carries an `Origin` header is refused with 403 unless
 *   the Origin's host is the request's own host (the first `X-Forwarded-Host` value, or `Host`: the site reaches the
 *   API through a hosting rewrite), is listed in ALLOWED_ORIGINS / CORS_ORIGIN, or is localhost / 127.0.0.1 on any
 *   port outside production. Its preflight is granted on the same terms; a refused origin gets no grant.
 * - A request with no `Origin` header passes (server-to-server: webhooks, the bot, scripts, health probes). Browsers
 *   always send `Origin` on a cross-origin write, so this is the case a website cannot reach.
 * - `/health` is always exempt.
 *
 * Host comparison is exact (host and port as URL parses them): `example.com.evil.example` never matches
 * `example.com`.
 */

import type { FastifyInstance, FastifyRequest } from 'fastify';
import cors from '@fastify/cors';

export const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const READ_METHODS = ['GET', 'HEAD'];
const ALLOWED_REQUEST_HEADERS = ['Authorization', 'Content-Type'];
const PREFLIGHT_MAX_AGE_S = 600;

export interface CrossOriginPolicy {
  /** Exact hosts (host[:port], lower case) allowed to write cross-origin. */
  allowedHosts: Set<string>;
  /** Production refuses localhost origins that a development server allows. */
  isProduction: boolean;
}

/** The host of an origin or URL, lower case, or null when it does not parse (e.g. `Origin: null`). */
export function hostOfOrigin(value: string): string | null {
  try {
    const host = new URL(value).host.toLowerCase();
    return host || null;
  } catch {
    return null;
  }
}

/**
 * Hosts from comma-separated lists of bare hosts or full origins. `*` and blanks add nothing: a wildcard never opens
 * writes.
 */
export function parseAllowedHosts(...lists: Array<string | undefined>): Set<string> {
  const hosts = new Set<string>();
  for (const list of lists) {
    for (const raw of (list ?? '').split(',')) {
      const entry = raw.trim().toLowerCase();
      if (!entry || entry === '*') continue;
      const host = hostOfOrigin(entry.includes('://') ? entry : `https://${entry}`);
      if (host) hosts.add(host);
    }
  }
  return hosts;
}

export function crossOriginPolicyFrom(opts: {
  allowedOrigins?: string;
  corsOrigin?: string;
  nodeEnv?: string;
}): CrossOriginPolicy {
  return {
    allowedHosts: parseAllowedHosts(opts.allowedOrigins, opts.corsOrigin),
    isProduction: opts.nodeEnv === 'production',
  };
}

function firstHeaderValue(value: string | string[] | undefined): string | null {
  const one = Array.isArray(value) ? value[0] : value;
  if (typeof one !== 'string') return null;
  const first = one.split(',')[0]?.trim().toLowerCase();
  return first || null;
}

/** May this request's Origin write? (Only meaningful when the request carries an Origin header.) */
export function isWriteOriginAllowed(
  headers: FastifyRequest['headers'],
  policy: CrossOriginPolicy,
): boolean {
  const origin = firstHeaderValue(headers.origin);
  if (!origin) return false;
  const originHost = hostOfOrigin(origin);
  if (!originHost) return false;

  const forwardedHost = firstHeaderValue(headers['x-forwarded-host']);
  const host = firstHeaderValue(headers.host);
  if (originHost === forwardedHost || originHost === host) return true;

  if (policy.allowedHosts.has(originHost)) return true;

  if (!policy.isProduction) {
    const hostname = new URL(origin).hostname.toLowerCase();
    if (hostname === 'localhost' || hostname === '127.0.0.1') return true;
  }
  return false;
}

function pathOf(url: string): string {
  const q = url.indexOf('?');
  return q === -1 ? url : url.slice(0, q);
}

/** Register the CORS headers and the write guard. Call before any route. */
export async function registerCrossOriginPolicy(app: FastifyInstance, policy: CrossOriginPolicy): Promise<void> {
  const writeGrant = (origin: string) => ({
    origin,
    credentials: false,
    methods: [...READ_METHODS, ...WRITE_METHODS],
    allowedHeaders: ALLOWED_REQUEST_HEADERS,
    maxAge: PREFLIGHT_MAX_AGE_S,
  });
  const readGrant = {
    origin: '*',
    credentials: false,
    methods: READ_METHODS,
    allowedHeaders: ALLOWED_REQUEST_HEADERS,
    maxAge: PREFLIGHT_MAX_AGE_S,
  };

  await app.register(cors, {
    delegator: (req, cb) => {
      const origin = firstHeaderValue(req.headers.origin);
      const method = (req.method ?? '').toUpperCase();
      const wanted = method === 'OPTIONS'
        ? String(req.headers['access-control-request-method'] ?? '').toUpperCase()
        : method;
      if (WRITE_METHODS.has(wanted)) {
        // A write (or its preflight): the requesting origin only, and only when it may write.
        if (origin && isWriteOriginAllowed(req.headers, policy)) return cb(null, writeGrant(origin));
        return cb(null, { origin: false });
      }
      return cb(null, readGrant);
    },
  });

  app.addHook('onRequest', async (request, reply) => {
    if (!WRITE_METHODS.has(request.method.toUpperCase())) return;
    if (pathOf(request.url) === '/health') return;
    if (request.headers.origin === undefined) return; // server-to-server
    if (isWriteOriginAllowed(request.headers, policy)) return;
    request.log.warn({ origin: request.headers.origin, method: request.method, url: request.url }, 'blocked cross-origin write');
    return reply.code(403).send({ error: 'Forbidden' });
  });
}
