/**
 * Sitemaps — the discoverability backbone for ~36k compendium entry pages.
 *
 *   /sitemap.xml                → sitemap index (static + one per category)
 *   /sitemaps/static.xml        → public app routes
 *   /sitemaps/entries-<cat>.xml → every public entry of that category
 *
 * Firebase Hosting rewrites both paths to this service. Responses are
 * CDN-cached for a day — content changes at data-migration cadence.
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import { getPool } from '../db.js';
import { site } from '../site.js';

const STATIC_ROUTES = [
  '/', '/compendium', '/builder', '/bugs', '/community', '/changelog',
  '/power-cards', '/monster-builder', '/dm-tools/map-editor',
  '/dm-tools/encounter-builder', '/homebrew', '/content-policy',
  // Added 0.8.136+ pages that never joined the sitemap — /about carries
  // the project's transparency story and was invisible to search.
  '/about', '/user-guide', '/new-to-4e',
];

function xml(reply: FastifyReply, body: string) {
  reply
    .header('Content-Type', 'application/xml; charset=utf-8')
    .header('Cache-Control', 'public, max-age=3600, s-maxage=86400');
  return `<?xml version="1.0" encoding="UTF-8"?>\n${body}`;
}

const urlset = (urls: string[]) =>
  `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${
    urls.map(u => `  <url><loc>${u}</loc></url>`).join('\n')
  }\n</urlset>`;

async function publicCategories(): Promise<string[]> {
  const { rows } = await getPool().query(
    `SELECT DISTINCT category FROM entries
     WHERE (is_homebrew = false OR is_homebrew IS NULL) AND category IS NOT NULL
     ORDER BY category`);
  return rows.map(r => r.category as string).filter(c => /^[a-z0-9-]+$/.test(c));
}

export async function sitemapRoutes(app: FastifyInstance) {
  app.get('/sitemap.xml', async (_request, reply) => {
    const ORIGIN = site().origin;
    const cats = await publicCategories();
    const maps = [
      `${ORIGIN}/sitemaps/static.xml`,
      ...cats.map(c => `${ORIGIN}/sitemaps/entries-${c}.xml`),
    ];
    return xml(reply,
      `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${
        maps.map(m => `  <sitemap><loc>${m}</loc></sitemap>`).join('\n')
      }\n</sitemapindex>`);
  });

  app.get('/sitemaps/static.xml', async (_request, reply) => {
    const ORIGIN = site().origin;
    const cats = await publicCategories();
    return xml(reply, urlset([
      ...STATIC_ROUTES.map(r => `${ORIGIN}${r}`),
      ...cats.map(c => `${ORIGIN}/compendium/${c}`),
    ]));
  });

  app.get<{ Params: { category: string } }>('/sitemaps/entries-:category.xml', async (request, reply) => {
    const category = request.params.category;
    if (!/^[a-z0-9-]{1,40}$/.test(category)) return reply.code(404).send('not found');
    const { rows } = await getPool().query(
      `SELECT id FROM entries
       WHERE category = $1 AND (is_homebrew = false OR is_homebrew IS NULL)
       ORDER BY id`, [category]);
    if (rows.length === 0) return reply.code(404).send('not found');
    const ORIGIN = site().origin;
    return xml(reply, urlset(rows.map(r => `${ORIGIN}/entry/${r.id}`)));
  });
}
