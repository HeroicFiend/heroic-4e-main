/**
 * Fastify application setup.
 *
 * Registers middleware, routes, and error handling.
 * Separated from server.ts so the app can be tested without listening.
 */

import Fastify from 'fastify';
import rateLimit from '@fastify/rate-limit';
import type { Config } from './config.js';
import { authMiddleware } from './middleware/auth.js';
import { crossOriginPolicyFrom, registerCrossOriginPolicy } from './util/crossOrigin.js';
import { registerApiCachePolicy } from './util/apiCachePolicy.js';
import { trustProxySetting } from './util/clientAddress.js';
import { EXHAUSTION_RETRY_AFTER_SECONDS, isConnectionExhaustion } from './util/dbPoolBudget.js';
import { errorStatus, refusedCallerValue } from './util/requestErrors.js';
import { entriesRoutes } from './routes/entries.js';
import { searchRoutes } from './routes/search.js';
import { referenceRoutes } from './routes/reference.js';
import { builderRoutes } from './routes/builder.js';
import { curationRoutes } from './routes/curation.js';
import { campaignRoutes } from './routes/campaigns.js';
import { shareRoutes } from './routes/share.js';
import { entryShareRoutes } from './routes/entryShare.js';
import { diceRoutes } from './routes/dice.js';
import { interpreterRoutes } from './routes/interpreter.js';
import { adminRoutes } from './routes/admin.js';
import { discordRoutes } from './routes/discord.js';
import { discordLinkRoutes } from './routes/discordLink.js';
import { sitemapRoutes } from './routes/sitemap.js';
import { mapImageRoutes } from './routes/mapImage.js';
import { provingRoutes } from './routes/proving.js';
import { siteContentRoutes } from './routes/siteContent.js';
import { initFirebase } from './firebase.js';

export async function buildApp(config: Config) {
  const badProxyRanges: string[] = [];
  const app = Fastify({
    logger: {
      level: config.logLevel,
      transport: config.logLevel === 'debug' ? {
        target: 'pino-pretty',
        options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' },
      } : undefined,
    },
    // Request ID for tracing (Cloud Run provides X-Cloud-Trace-Context). Log lines carry it as `reqId`, the
    // framework's default label (naming it here as an option is deprecated since fastify 5.12 and prints a notice).
    requestIdHeader: 'x-request-id',
    // request.ip is the caller's address as the proxies we know reported it, never what the caller claims
    // (util/clientAddress.ts). The request limits below count per request.ip.
    trustProxy: trustProxySetting(
      { TRUST_PROXY: config.trustProxy, TRUSTED_PROXY_RANGES: config.trustedProxyRanges },
      (entry) => badProxyRanges.push(entry),
    ),
  });
  for (const entry of badProxyRanges) {
    app.log.warn({ entry }, 'TRUSTED_PROXY_RANGES: not an address or a range; left out');
  }

  // The app's own error answers: one shape, `{ error }`, and nothing of the cause in a 5xx.
  //
  // This is set BEFORE any plugin or route. A route keeps the handler that was in place when its plugin was loaded,
  // so a handler set after the routes covers none of them: every route then answers with the framework's default
  // body, which repeats the error's own message (the database's wording included) to the caller.
  app.setErrorHandler((error: Error & { statusCode?: number }, request, reply) => {
    // 0.8.353 (decision 13): out of database connections (Postgres 53300 / 57P03, or the pool's wait timed out) is
    // a "try again shortly", not a crash: 503 + Retry-After, logged as a warning.
    if (isConnectionExhaustion(error)) {
      request.log.warn({ err: error }, 'database connections exhausted');
      reply.header('retry-after', String(EXHAUSTION_RETRY_AFTER_SECONDS));
      return reply.code(503).send({ error: 'Service busy, please retry shortly' });
    }
    // The rate limiter's own 429 (Retry-After already set by @fastify/rate-limit) is not an error worth a stack.
    if (error.statusCode === 429) {
      request.log.warn({ url: request.url }, 'rate limited');
      return reply.code(429).send({ error: error.message });
    }
    // A value of the caller's that the database refused (an id that is not an id, text it cannot hold) is the
    // caller's mistake: 400 in plain words, and the client does not retry it as it would a 5xx. The database's own
    // wording goes to the log only. (util/requestErrors.ts says how this is told from a fault in our own data.)
    const refused = refusedCallerValue(error);
    if (refused) {
      request.log.info({ err: error, url: request.url }, 'request refused: a value the database could not read');
      return reply.code(400).send({ error: refused });
    }

    const statusCode = errorStatus(error);
    if (statusCode >= 500) request.log.error({ err: error }, 'request error');
    else request.log.info({ err: error, url: request.url }, 'request refused');

    return reply.code(statusCode).send({
      error: statusCode >= 500 ? 'Internal server error' : error.message,
      ...(config.logLevel === 'debug' ? { stack: error.stack } : {}),
    });
  });

  // Bodies are JSON. Out of the box the framework also reads `text/plain` and hands a route the text as its body;
  // a route written for an object then reads it as an empty one (`POST /api/entries` answered its default list).
  // With that reader removed, a body of any other kind is refused with 415 before a route sees it. A request with
  // no body and no content type still reaches its route. (The Discord route keeps its own reader of the raw JSON
  // text, registered inside its plugin.) Removed here, before any plugin, so that every plugin starts without it.
  app.removeContentTypeParser('text/plain');

  // Rate limiting — per client IP. Generous for humans (a busy builder
  // session makes bursts of ~20 requests), throttling for scripts that
  // hammer the API. 429s carry Retry-After.
  // RATE_LIMIT_MAX raises the ceiling for local test harnesses that share one
  // loopback address across many concurrent lanes; production leaves it unset.
  const rateLimitMax = Number.parseInt(process.env.RATE_LIMIT_MAX ?? '', 10);
  await app.register(rateLimit, {
    max: Number.isFinite(rateLimitMax) && rateLimitMax > 0 ? rateLimitMax : 300,
    timeWindow: '1 minute',
    allowList: (request) => request.url === '/health',
  });

  // Cross-site requests (util/crossOrigin.ts): reads open to every origin with `*`, credentials never allowed, and a
  // write that carries an Origin header refused unless it comes from this site's own host, an ALLOWED_ORIGINS /
  // CORS_ORIGIN entry, or localhost outside production. Health check exempt (Cloud Run needs it for probes).
  await registerCrossOriginPolicy(app, crossOriginPolicyFrom({
    allowedOrigins: config.allowedOrigins,
    corsOrigin: config.corsOrigin,
    nodeEnv: config.nodeEnv ?? process.env.NODE_ENV,
  }));

  // Request timing — logged automatically by Fastify's logger,
  // but we also add a response header for client-side debugging.
  app.addHook('onResponse', (request, reply, done) => {
    const ms = reply.elapsedTime.toFixed(1);
    request.log.info({ ms, status: reply.statusCode, url: request.url }, 'request completed');
    done();
  });

  // Auth middleware — runs on every request, attaches user context (or null)
  app.addHook('onRequest', authMiddleware);

  // 0.8.351 (O-OPS-B): the API's cache policy — the explicit public compendium routes may reach the CDN, every other
  // /api/** response is no-cache (util/apiCachePolicy.ts). Before the routes, so it covers all of them.
  registerApiCachePolicy(app);

  // Health check — Cloud Run uses this for liveness probes
  app.get('/health', async () => ({ status: 'ok' }));

  // Register route modules
  await app.register(entriesRoutes);
  await app.register(searchRoutes);
  await app.register(referenceRoutes);
  await app.register(builderRoutes);
  await app.register(curationRoutes);
  // No user-data routes: the Postgres characters CRUD, /api/auth/sync, /api/me and /api/me/preferences were removed
  // in 0.8.368 (characters, preferences and profiles live in Firestore; this server stores no user data).
  await app.register(campaignRoutes);
  await app.register(shareRoutes);
  await app.register(entryShareRoutes);
  await app.register(diceRoutes);
  await app.register(interpreterRoutes);
  await app.register(adminRoutes);
  await app.register(discordRoutes);
  await app.register(discordLinkRoutes);
  await app.register(sitemapRoutes);
  await app.register(mapImageRoutes);
  await app.register(provingRoutes);
  await app.register(siteContentRoutes);

  // Initialize Firebase (non-blocking — runs in auth-disabled mode if no credentials)
  initFirebase();

  return app;
}
