/**
 * Server-rendered head + body for a compendium entry page (/entry/:id).
 *
 * Search Console (2026-09-19): 14.1k entry pages indexed, 27.4k not —
 * 25,177 "Discovered, currently not indexed", 1,574 "Duplicate without
 * user-selected canonical", 240 "Soft 404". The shell Hosting served for
 * /entry/<id> carried the home page's title and NO entry text, so every
 * entry page looked identical until Google spent a JS render on it, the
 * uuid and internal-id spellings of one entry were two pages with no
 * canonical, and an unknown id answered 200.
 *
 * This module is pure: it turns an entry row into the strings the route
 * splices into the Vite shell — title, description, canonical, JSON-LD and a
 * plain-HTML body that Vue replaces the moment it mounts (Vue 3's mount
 * clears the container). Everyone gets the same HTML — humans, Googlebot and
 * link-unfurl bots — so nothing here is cloaking and the CDN may cache it.
 */

import { inBookOrder, withStoredOrder } from '@heroic4e/shared/rules/powerLineOrder.js';
import { escapeHtml, jsonForScript } from './htmlEscape.js';
import { site } from '../site.js';

/** Element text and quoted attribute values (services/htmlEscape.ts). */
export const esc = (s: string): string => escapeHtml(s);

/** Category slug → display label ("class-feature" → "Class Feature"). */
export function catLabel(category: string): string {
  return category.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

/** Strip markup and collapse whitespace — monster descriptions are stat-block HTML. */
export function stripHtml(raw: string | null | undefined): string {
  return String(raw ?? '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|div|h\d|li|tr)>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** Trim arbitrary rules text into a snippet-sized description. */
export function snippet(raw: string | null | undefined, fallback: string, max = 200): string {
  const text = stripHtml(raw);
  if (!text) return fallback;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

export interface SeoEntryRow {
  id: string;
  internal_id: string | null;
  name: string;
  category: string;
  level: number | null;
  class_name: string | null;
  power_usage: string | null;
  source_book: string | null;
  display_text: string | null;
  flavor: string | null;
  short_description: string | null;
  fields: Record<string, unknown> | null;
  /** Migration 105's stored line order (null before the column exists or for most entries). */
  field_order?: string[] | null;
  description: string | null;
  rules_text: string | null;
}

export interface EntryPageMeta {
  title: string;
  description: string;
  /** Always the uuid spelling — the internal-id spelling is the same page. */
  canonical: string;
  jsonLd: string;
  bodyHtml: string;
}

/** Field keys that are ids, duplicates of the heading, or not rules text. */
const SKIP_FIELD_RE = /^\s*(id|name|class|display|level|sourcebook|source book|_.*)$/i;
/** Fields printed as prose on a card, in the order a card prints them. */
const FIELD_ORDER = [
  'Power Type', 'Power Usage', 'Action Type', 'Attack Type', 'Keywords', 'Requirement', 'Prerequisite',
  'Trigger', 'Target', 'Primary Target', 'Attack', 'Primary Attack', 'Hit', 'Miss', 'Effect',
  'Secondary Target', 'Secondary Attack', 'Secondary Hit', 'Special', 'Benefit', 'Sustain Minor',
  'Sustain Move', 'Sustain Standard', 'Aftereffect',
];

function orderedFields(fields: Record<string, unknown> | null, order?: string[] | null): Array<[string, string]> {
  if (!fields) return [];
  const out: Array<{ key: string; line: [string, string] }> = [];
  const seen = new Set<string>();
  const take = (k: string) => {
    const v = fields[k];
    if (typeof v !== 'string' || !v.trim() || SKIP_FIELD_RE.test(k)) return;
    out.push({ key: k, line: [k.trim(), stripHtml(v)] });
    seen.add(k);
  };
  for (const k of FIELD_ORDER) {
    if (k in fields) take(k);
    // Indented ("  Attack") and build-rider (" Whirling Slayer") spellings.
    for (const key of Object.keys(fields)) if (!seen.has(key) && key.trim() === k) take(key);
  }
  for (const key of Object.keys(fields)) if (!seen.has(key)) take(key);
  // 0.8.367 (RITQlUX3): the book's order where it is not the fixed one — the same rule every card reads.
  return inBookOrder(out, withStoredOrder(fields as Record<string, string>, order)).map(o => o.line).slice(0, 24);
}

/** JSON-LD: a WebPage about the entry with breadcrumbs back to the compendium. */
export function entryJsonLd(e: SeoEntryRow, title: string, description: string, canonical: string): string {
  const { origin: ORIGIN, name: siteName } = site();
  const label = catLabel(e.category);
  const data = [
    {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: title,
      description,
      url: canonical,
      isPartOf: { '@type': 'WebSite', name: siteName, url: `${ORIGIN}/` },
      about: { '@type': 'Thing', name: e.name, description: `D&D 4th Edition ${label.toLowerCase()}` },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: siteName, item: `${ORIGIN}/` },
        { '@type': 'ListItem', position: 2, name: 'Compendium', item: `${ORIGIN}/compendium` },
        { '@type': 'ListItem', position: 3, name: label, item: `${ORIGIN}/compendium/${encodeURIComponent(e.category)}` },
        { '@type': 'ListItem', position: 4, name: e.name, item: canonical },
      ],
    },
  ];
  // Written inside a <script> element: no raw "<", ">" or "&" (services/htmlEscape.ts).
  return jsonForScript(data);
}

/** The head strings + a plain body for one entry. */
export function entryPageMeta(e: SeoEntryRow): EntryPageMeta {
  const { origin: ORIGIN, name: siteName } = site();
  const label = catLabel(e.category);
  const title = `${e.name} — D&D 4e ${label} | ${siteName}`;
  const bits = [
    e.level != null ? `Level ${e.level}` : null,
    e.class_name,
    e.power_usage,
    e.source_book,
  ].filter(Boolean).join(' · ');
  const fields = orderedFields(e.fields, e.field_order);
  const firstRule = fields.find(([k]) => /^(hit|effect|benefit|trigger)$/i.test(k))?.[1] ?? null;
  const body = snippet(
    e.display_text || e.flavor || e.short_description || firstRule || e.description,
    `Full rules text, source and related entries for ${e.name} on ${siteName}.`,
  );
  const description = bits ? `${bits} — ${body}` : body;
  const canonical = `${ORIGIN}/entry/${e.id}`;

  const lines: string[] = [];
  lines.push(`<h1>${esc(e.name)}</h1>`);
  lines.push(`<p>${esc([`D&D 4e ${label}`, bits].filter(Boolean).join(' · '))}</p>`);
  if (e.flavor) lines.push(`<p><i>${esc(stripHtml(e.flavor))}</i></p>`);
  if (fields.length) {
    lines.push('<dl>');
    for (const [k, v] of fields) lines.push(`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`);
    lines.push('</dl>');
  }
  const prose = stripHtml(e.description || e.rules_text);
  if (prose) lines.push(`<p>${esc(prose.length > 2000 ? `${prose.slice(0, 1997)}…` : prose)}</p>`);
  lines.push(`<p><a href="${ORIGIN}/compendium/${encodeURIComponent(e.category)}">More D&D 4e ${esc(label.toLowerCase())} entries</a> · <a href="${ORIGIN}/builder">Character builder</a></p>`);
  const bodyHtml = `<main style="max-width:44rem;margin:2rem auto;padding:0 1rem;font-family:Inter,system-ui,sans-serif;line-height:1.5">${lines.join('\n')}</main>`;

  return { title, description, canonical, jsonLd: entryJsonLd(e, title, description, canonical), bodyHtml };
}

/** Meta for an id that names no entry — the shell with an honest title and NO canonical. */
export function missingEntryMeta(): Omit<EntryPageMeta, 'jsonLd' | 'canonical'> & { canonical: null; jsonLd: null } {
  const { origin: ORIGIN, name: siteName } = site();
  return {
    title: `Entry not found | ${siteName}`,
    description: `There is no compendium entry at this address. Search the D&D 4th Edition compendium on ${siteName}.`,
    canonical: null,
    jsonLd: null,
    bodyHtml: `<main style="max-width:44rem;margin:2rem auto;padding:0 1rem;font-family:Inter,system-ui,sans-serif"><h1>Entry not found</h1><p><a href="${ORIGIN}/compendium">Search the compendium</a></p></main>`,
  };
}

export interface ShellInjection {
  title: string;
  description: string;
  canonical: string | null;
  jsonLd: string | null;
  bodyHtml: string;
  ogType?: string;
}

/**
 * Splice entry meta into the Vite shell. Every replacement is anchored on
 * markup index.html has carried since 0.8.1xx (title, description, og:*,
 * the empty #app div); if an anchor is missing the shell is returned with
 * the head appended rather than corrupted.
 */
export function injectIntoShell(shell: string, m: ShellInjection): string {
  let html = shell;
  // Every replacement below carries entry text. A replacer function keeps it literal: a replacement STRING would
  // read "$&", "$'" and "$`" inside a name as references to the page around the match.
  const put = (re: RegExp | string, text: string) => { html = html.replace(re, () => text); };
  const replaceOrAppend = (re: RegExp, replacement: string) => {
    if (re.test(html)) put(re, replacement);
    else put(/<\/head>/i, `    ${replacement}\n  </head>`);
  };
  replaceOrAppend(/<title>[^<]*<\/title>/i, `<title>${esc(m.title)}</title>`);
  replaceOrAppend(/<meta name="description" content="[^"]*"\s*\/?>/i, `<meta name="description" content="${esc(m.description)}" />`);
  replaceOrAppend(/<meta property="og:title" content="[^"]*"\s*\/?>/i, `<meta property="og:title" content="${esc(m.title)}" />`);
  replaceOrAppend(/<meta property="og:description" content="[^"]*"\s*\/?>/i, `<meta property="og:description" content="${esc(m.description)}" />`);
  replaceOrAppend(/<meta property="og:type" content="[^"]*"\s*\/?>/i, `<meta property="og:type" content="${esc(m.ogType ?? 'article')}" />`);
  if (m.canonical) {
    replaceOrAppend(/<meta property="og:url" content="[^"]*"\s*\/?>/i, `<meta property="og:url" content="${esc(m.canonical)}" />`);
    html = html.replace(/\s*<link rel="canonical"[^>]*>/gi, '');
    put(/<\/head>/i, `    <link rel="canonical" href="${esc(m.canonical)}" />\n  </head>`);
  } else {
    html = html.replace(/\s*<meta property="og:url" content="[^"]*"\s*\/?>/i, '');
    html = html.replace(/<\/head>/i, '    <meta name="robots" content="noindex" />\n  </head>');
  }
  if (m.jsonLd) {
    // m.jsonLd comes from entryJsonLd, already written for the inside of a script element.
    put(/<\/head>/i, `    <script type="application/ld+json">${m.jsonLd}</script>\n  </head>`);
  }
  if (/<div id="app"><\/div>/.test(html)) put('<div id="app"></div>', `<div id="app">${m.bodyHtml}</div>`);
  return html;
}
