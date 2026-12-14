/**
 * Entry pages — /entry/:id and /homebrew/:packId/entry/:entryId, server-rendered head.
 *
 * Firebase Hosting rewrites both paths to this service. Until 0.8.310 only
 * link-unfurl bots (Discord, Reddit, …) got an Open Graph card here and
 * everyone else — humans AND Googlebot — got the bare SPA shell with the
 * home page's title and no entry text. Search Console (2026-09-19) showed
 * what that cost: 27.4k entry pages not indexed, 1,574 "duplicate without
 * canonical" (the uuid and internal-id spellings of one entry), 240 soft
 * 404s (unknown ids answering 200).
 *
 * Now ONE response goes to every requester: the Vite shell with the entry's
 * own title, description, canonical (always the uuid spelling), JSON-LD and
 * a plain-HTML body that Vue replaces on mount. No user-agent branch, so
 * nothing is cloaked and the CDN may cache it. An id that names no entry
 * answers 404 with a noindex shell.
 */
import type { FastifyInstance } from 'fastify';
import { getPool } from '../db.js';
import { entryHiddenFromPublic } from '../services/homebrewVisibility.js';
import {
  catLabel, entryPageMeta, injectIntoShell, missingEntryMeta, snippet, type SeoEntryRow,
} from '../services/entrySeo.js';
import { escapeHtml } from '../services/htmlEscape.js';
import { site } from '../site.js';

// ── SPA shell cache ──────────────────────────────────────────────────────
// The Vite shell is tiny and changes only on deploy; refetch at most once a
// minute and keep serving the last good copy if Hosting hiccups.
const SHELL_TTL_MS = 60_000;
let shellHtml: string | null = null;
let shellFetchedAt = 0;

async function getShell(): Promise<string | null> {
  const now = Date.now();
  if (shellHtml && now - shellFetchedAt < SHELL_TTL_MS) return shellHtml;
  try {
    const res = await fetch(`${site().origin}/index.html`, { headers: { 'User-Agent': 'heroic4e-entry-share' } });
    if (res.ok) {
      shellHtml = await res.text();
      shellFetchedAt = now;
    }
  } catch {
    // keep last good copy
  }
  return shellHtml;
}

/** Test seam: the shell as the route will see it. */
export function _setShellForTests(html: string | null): void {
  shellHtml = html;
  shellFetchedAt = html ? Date.now() : 0;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INTERNAL_RE = /^[A-Za-z0-9_().'\- ]{1,120}$/;

/**
 * Public, cache-friendly HTML headers. Hosting's CDN honours s-maxage — but only when Hosting passes it through:
 * firebase.json's catch-all `"source": "**"` sets `Cache-Control: no-cache`, and a Hosting header rule REPLACES the
 * origin's header on a rewritten 2xx response (prod, Nov 3: Cloud Run answered public/s-maxage, the site's own address said
 * no-cache, Vary: cookie, x-cache MISS on every hit; 404s kept the origin's header). 0.8.348 repeated these values in
 * Hosting rules after the catch-all, which also replaced the DB-hiccup branch's "private, no-cache" on its 200.
 * 0.8.351 (O-OPS-B): Hosting's no-cache rule now leaves /entry/** (and /api/**) alone and there is no /entry/** rule,
 * so this route's own header reaches the CDN — public on a page, private on the hiccup's shell. The homebrew-entry
 * rule still repeats its value (that route has no other answer); tests/unit/entry-cache-headers.test.ts pins both.
 */
export const ENTRY_CACHE_CONTROL = 'public, max-age=300, s-maxage=3600';
/** Homebrew entry pages: user data that can go private — a short public cache, enough for an unfurl. */
export const HOMEBREW_ENTRY_CACHE_CONTROL = 'public, max-age=60, s-maxage=300';
const HTML_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': ENTRY_CACHE_CONTROL,
} as const;

export async function entryShareRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string } }>('/entry/:id', async (request, reply) => {
    const { id } = request.params;
    const shell = await getShell();
    if (!shell) {
      // Shell unreachable (never fetched since boot + Hosting down) —
      // point at the SPA via a route the rewrite doesn't own.
      return reply.redirect('/compendium', 302);
    }

    let row: SeoEntryRow | null = null;
    const isUuid = UUID_RE.test(id);
    if (isUuid || INTERNAL_RE.test(id)) {
      try {
        const { rows } = await getPool().query<SeoEntryRow>(
          `SELECT id, internal_id, name, category, level, class_name, power_usage, source_book,
                  display_text, flavor, short_description, fields, description, rules_text,
                  to_jsonb(entries)->'field_order' AS field_order
           FROM entries WHERE ${isUuid ? 'id' : 'internal_id'} = $1 LIMIT 1`,
          [id],
        );
        row = rows[0] ?? null;
      } catch (err) {
        // DB hiccup: serve the plain shell with the generic title rather than
        // a 5xx — Search Console had 10 of those. Not cacheable.
        request.log.warn({ err, id }, 'entry page: lookup failed');
        return reply.headers({ ...HTML_HEADERS, 'Cache-Control': 'private, no-cache' }).send(shell);
      }
    }

    if (!row) {
      const m = missingEntryMeta();
      return reply.code(404).headers(HTML_HEADERS).send(injectIntoShell(shell, { ...m, ogType: 'website' }));
    }
    const m = entryPageMeta(row);
    return reply.headers(HTML_HEADERS).send(injectIntoShell(shell, m));
  });

  // Homebrew entry links — /homebrew/:packId/entry/:entryId. Data comes
  // from Firestore via the admin SDK; PUBLIC/UNLISTED packs only — private
  // homebrew never leaks into a title or a link preview.
  app.get<{ Params: { packId: string; entryId: string } }>(
    '/homebrew/:packId/entry/:entryId',
    async (request, reply) => {
      const { packId, entryId } = request.params;
      const shell = await getShell();
      if (!shell) return reply.redirect('/homebrew', 302);

      const { origin, name: siteName } = site();
      let title = `${siteName} Homebrew`;
      let description = `Community-built homebrew for D&D 4th Edition on ${siteName}.`;
      let known = false;
      try {
        const { isFirebaseEnabled } = await import('../firebase.js');
        if (isFirebaseEnabled() && /^[A-Za-z0-9]{10,40}$/.test(packId) && /^[A-Za-z0-9]{10,40}$/.test(entryId)) {
          const admin = (await import('firebase-admin')).default;
          const packSnap = await admin.firestore().collection('homebrewPacks').doc(packId).get();
          const pack = packSnap.exists ? packSnap.data() as { name?: string; visibility?: string; ownerUsername?: string; hiddenFromPlayers?: boolean } : null;
          if (pack && (pack.visibility === 'public' || pack.visibility === 'unlisted')) {
            const entrySnap = await admin.firestore()
              .collection('homebrewPacks').doc(packId).collection('entries').doc(entryId).get();
            const raw = entrySnap.exists ? entrySnap.data() as {
              name?: string; category?: string; level?: number | null;
              shortDescription?: string; flavor?: string; description?: string;
              visibility?: string | null; visibilityChoice?: string | null;
            } : null;
            // 0.8.351 (H-GIFT2): a DM-only entry never reaches a title or a link preview (the admin SDK skips the rules).
            const e = raw && !entryHiddenFromPublic(raw, pack) ? raw : null;
            if (e) {
              known = true;
              title = `${e.name ?? 'Homebrew entry'} — ${catLabel(e.category ?? 'homebrew')} | ${pack.name ?? `${siteName} Homebrew`}`;
              const bits = [
                e.level != null ? `Level ${e.level}` : null,
                pack.ownerUsername ? `by ${pack.ownerUsername}` : null,
              ].filter(Boolean).join(' · ');
              const body = snippet(e.shortDescription || e.flavor || e.description,
                `Community homebrew on ${siteName}.`);
              description = bits ? `${bits} — ${body}` : body;
            }
          }
        }
      } catch { /* generic title */ }

      const canonical = `${origin}/homebrew/${encodeURIComponent(packId)}/entry/${encodeURIComponent(entryId)}`;
      // Title and description carry the pack's and the entry's own text: escaped as text (services/htmlEscape.ts).
      const bodyHtml = `<main style="max-width:44rem;margin:2rem auto;padding:0 1rem;font-family:Inter,system-ui,sans-serif"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(description)}</p></main>`;
      // Homebrew is user data that can change or go private at any moment —
      // a short public cache is enough for an unfurl, not long enough to
      // outlive a visibility change by much.
      return reply
        .headers({ ...HTML_HEADERS, 'Cache-Control': HOMEBREW_ENTRY_CACHE_CONTROL })
        .send(injectIntoShell(shell, {
          title, description, bodyHtml,
          canonical: known ? canonical : null,
          jsonLd: null,
        }));
    },
  );
}
