/**
 * Character share links — /c/:id
 *
 * Discord/Twitter/etc. crawlers get an HTML page with Open Graph tags so the
 * pasted link unfurls into a character card; browsers are bounced straight to
 * the SPA's public sheet at /character/:id. Firebase Hosting rewrites /c/**
 * to this Cloud Run service.
 *
 * Only characters shared by their owner (visibility public/unlisted) unfurl
 * with real data — anything else gets a generic card, no data leak.
 */
import type { FastifyInstance } from 'fastify';
import admin from 'firebase-admin';
import { characterSharePageHtml, defaultShareImage } from '../services/sharePage.js';
import { site } from '../site.js';

interface SharedChar {
  name?: string;
  raceName?: string | null;
  className?: string | null;
  level?: number;
  visibility?: string;
  portraitUrl?: string;
  cachedStats?: {
    maxHp?: number;
    defenses?: { ac?: number; fortitude?: number; reflex?: number; will?: number };
  };
}

export async function shareRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string } }>('/c/:id', async (request, reply) => {
    const { id } = request.params;

    const siteName = site().name;
    let title = `${siteName} Character`;
    let description = `A D&D 4e character built on ${siteName} — builder, compendium, and virtual tabletop.`;
    let image: string | null = defaultShareImage();

    if (/^[A-Za-z0-9]{10,40}$/.test(id)) {
      try {
        const snap = await admin.firestore().collection('characters').doc(id).get();
        const c = snap.exists ? (snap.data() as SharedChar) : null;
        if (c && (c.visibility === 'public' || c.visibility === 'unlisted')) {
          title = `${c.name ?? 'Unnamed'} — ${c.raceName ?? '?'} ${c.className ?? '?'} ${c.level ?? 1}`;
          const st = c.cachedStats;
          const bits = [
            st?.maxHp != null ? `HP ${st.maxHp}` : null,
            st?.defenses?.ac != null
              ? `AC ${st.defenses.ac} · F ${st.defenses.fortitude} / R ${st.defenses.reflex} / W ${st.defenses.will}`
              : null,
          ].filter(Boolean);
          description = bits.length > 0
            ? `${bits.join(' · ')} — view the full sheet on ${siteName}.`
            : `View the full character sheet on ${siteName}.`;
          if (c.portraitUrl) image = c.portraitUrl;
        }
      } catch {
        // Firestore hiccup — serve the generic card.
      }
    }

    reply
      .header('Content-Type', 'text/html; charset=utf-8')
      .header('Cache-Control', 'public, max-age=300');
    // Escaping, the picture check and the forwarding all live in services/sharePage.ts (no inline script).
    return characterSharePageHtml({ id, title, description, image });
  });
}
