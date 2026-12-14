/**
 * Discord bot via the Interactions webhook (roadmap E2).
 *
 * No gateway, no always-on process: Discord POSTs slash-command
 * interactions here, we answer synchronously — a perfect fit for Cloud
 * Run's request/response model, and it costs nothing while idle.
 *
 * Commands (registered by scripts/discord-register-commands.mjs):
 *   /lookup <query>     — compendium card (names, IWS ids, pasted links)
 *   /character <link>   — public character stat card (Firestore, public/unlisted only)
 *   /roll <dice>        — dice roller (crypto-random)
 *   /dc <level>         — Rules Compendium DCs (easy/moderate/hard)
 *   /budget <size> <lv> — encounter XP budget (DMG)
 *   /help               — command list
 *
 * Config: DISCORD_PUBLIC_KEY env var (hex, from the app's dev portal
 * page). Absent → the endpoint answers 501 and the rest of the API is
 * unaffected, so this ships inert until the app is created.
 *
 * Signature check is mandatory (Discord rejects endpoints that skip it):
 * Ed25519 over timestamp+rawBody, verified with node:crypto — no deps.
 */

import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import admin from 'firebase-admin';
import { search } from '../services/search.js';
import { getEntryDetail } from '../services/entries.js';
import { getPool } from '../db.js';
import { nameTierOrderSql } from '../services/nameMatch.js';
import { isFirebaseEnabled } from '../firebase.js';
import { generateNames } from '../services/nameGenerator.js';
import { inBookOrder, withStoredOrder } from '@heroic4e/shared/rules/powerLineOrder.js';
import { handleHeroic, type Db, type Interaction } from '../services/discordCampaign.js';
import { handleAskButton, isAskButton, type ComponentInteraction } from '../services/discordAsk.js';
import { site } from '../site.js';

// Raw Ed25519 public key → DER/SPKI so node:crypto can consume it.
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

function publicKeyObject(hexKey: string): crypto.KeyObject {
  return crypto.createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(hexKey, 'hex')]),
    format: 'der',
    type: 'spki',
  });
}

/** Mirror of client data/skillChallengeDCs.ts (RC 2010 table) — keep in
 *  sync; a table drift here would quote wrong DCs into people's games. */
const DC_BY_LEVEL: Record<number, { easy: number; moderate: number; hard: number }> = {
  1: { easy: 8, moderate: 12, hard: 19 }, 2: { easy: 9, moderate: 13, hard: 20 },
  3: { easy: 9, moderate: 13, hard: 21 }, 4: { easy: 10, moderate: 14, hard: 21 },
  5: { easy: 10, moderate: 15, hard: 22 }, 6: { easy: 11, moderate: 15, hard: 23 },
  7: { easy: 11, moderate: 16, hard: 23 }, 8: { easy: 12, moderate: 16, hard: 24 },
  9: { easy: 12, moderate: 17, hard: 25 }, 10: { easy: 13, moderate: 18, hard: 26 },
  11: { easy: 13, moderate: 19, hard: 27 }, 12: { easy: 14, moderate: 20, hard: 28 },
  13: { easy: 14, moderate: 20, hard: 29 }, 14: { easy: 15, moderate: 21, hard: 29 },
  15: { easy: 15, moderate: 22, hard: 30 }, 16: { easy: 16, moderate: 22, hard: 31 },
  17: { easy: 16, moderate: 23, hard: 31 }, 18: { easy: 17, moderate: 23, hard: 32 },
  19: { easy: 17, moderate: 24, hard: 33 }, 20: { easy: 18, moderate: 25, hard: 34 },
  21: { easy: 19, moderate: 26, hard: 35 }, 22: { easy: 20, moderate: 27, hard: 36 },
  23: { easy: 20, moderate: 27, hard: 37 }, 24: { easy: 21, moderate: 28, hard: 37 },
  25: { easy: 21, moderate: 29, hard: 38 }, 26: { easy: 22, moderate: 29, hard: 39 },
  27: { easy: 22, moderate: 30, hard: 39 }, 28: { easy: 23, moderate: 30, hard: 40 },
  29: { easy: 23, moderate: 31, hard: 41 }, 30: { easy: 24, moderate: 32, hard: 42 },
};

/** The site's address (site.ts), read when a reply is built. */
const siteOrigin = (): string => site().origin;

// Site palette — the REAL theme variables from styles/main.css (the
// first pass used CSS fallback values; the site is gold + dark, so the
// cards are too). Power-usage colors stay the canonical 4e card colors.
const COLOR_GOLD = 0xc4a35a;    // --accent-gold, the brand
const COLOR_GREEN = 0x5bbd72;   // --accent-green (nat 20)
const COLOR_RED = 0xd95b5b;     // --accent-red (nat 1, encounter budget)
const COLOR_PURPLE = 0x9b6dd9;  // --accent-purple (DCs)
const COLOR_BLUE = 0x5b8dd9;    // --accent-blue (feats)

// Discord message flag: render links as links, not five preview cards
// per reply ("displays a LOT of stuff" — the maintainer, first live test).
const SUPPRESS_EMBEDS = 1 << 2;
// Only the caller sees the reply — help text and error nudges stay out
// of the channel scroll.
const EPHEMERAL = 1 << 6;

/** One row with a single Reroll button. custom_id carries everything
 *  needed to regenerate (stateless: "rr|<cmd>|<args...>", <=100 chars). */
function rerollRow(customId: string) {
  return [{
    type: 1,
    components: [{ type: 2, style: 2, label: '🎲 Reroll', custom_id: customId.slice(0, 100) }],
  }];
}

interface InteractionOption { name: string; value: string | number; focused?: boolean }
interface InteractionBody {
  type: number;
  data?: { name?: string; options?: InteractionOption[]; custom_id?: string };
}

function optionValue(body: InteractionBody, name: string): string | number | undefined {
  return body.data?.options?.find(o => o.name === name)?.value;
}

// ── IWS-style id lookup ──────────────────────────────────────
// Our ID_FMP_* internal ids share their numeric tails with the classic
// compendium / IWS id scheme (same WotC lineage): iws "power463" is our
// ID_FMP_POWER_463. Accepting those ids (and pasted iws.mx links) lets
// people translate references they already trade in other 4e servers.
const IWS_TYPE_PREFIX: Record<string, string> = {
  power: 'ID_FMP_POWER', feat: 'ID_FMP_FEAT', item: 'ID_FMP_MAGIC_ITEM',
  class: 'ID_FMP_CLASS', race: 'ID_FMP_RACE', ritual: 'ID_FMP_RITUAL',
  background: 'ID_FMP_BACKGROUND', theme: 'ID_FMP_THEME', deity: 'ID_FMP_DEITY',
  paragonpath: 'ID_FMP_PARAGON_PATH', epicdestiny: 'ID_FMP_EPIC_DESTINY',
  companion: 'ID_FMP_ASSOCIATE', associate: 'ID_FMP_ASSOCIATE',
};

function iwsIdToInternalId(query: string): string | null {
  const m = /(?:view=)?\b([a-z]+)(\d{1,6})\b/i.exec(query.trim());
  if (!m) return null;
  const prefix = IWS_TYPE_PREFIX[m[1].toLowerCase()];
  return prefix ? `${prefix}_${m[2]}` : null;
}

async function entryIdForInternalId(internalId: string): Promise<string | null> {
  const { rows } = await getPool().query(
    'SELECT id FROM entries WHERE internal_id = $1 LIMIT 1', [internalId]);
  return rows[0]?.id ?? null;
}

// ── Rich embed rendering ─────────────────────────────────────

const stripHtml = (s: string) => s.replace(/<[^>]+>/g, '').replace(/\s+\n/g, '\n').trim();
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

/** Field order mirrors the printed cards; unknown keys append after. */
const FIELD_ORDER = [
  'Prerequisite', 'Requirement', 'Trigger', 'Target', 'Primary Target', 'Attack', 'Primary Attack', 'Hit', 'Miss',
  'Effect', 'Secondary Target', 'Secondary Attack', 'Benefit', 'Enhancement',
  'Critical', 'Property', 'Power', 'Utility Power', 'Attack Power', 'Special',
];

const CATEGORY_COLORS: Record<string, number> = {
  power: 0x961334, feat: 0x5b8dd9, item: 0xc4a35a, 'magic-item': 0xc4a35a,
  weapon: 0xc4a35a, armor: 0xc4a35a, gear: 0xc4a35a, ritual: 0x9b6dd9,
  class: 0x5bbd72, race: 0x5bbd72, background: 0x5bbd72, theme: 0x5bbd72,
  monster: 0x5b3a29, glossary: 0x666666,
};
const USAGE_COLORS: Record<string, number> = {
  'at-will': 0x619869, 'encounter': 0x961334, 'daily': 0x4d4d4f,
};

interface DiscordEmbed {
  title: string; url: string; description: string; color: number;
  footer?: { text: string };
  thumbnail?: { url: string };
}

function buildEntryEmbed(entry: Record<string, unknown>): DiscordEmbed {
  const lines: string[] = [];

  const meta = [
    entry.displayText || entry.category,
    entry.level != null && entry.level !== 0 ? `Level ${entry.level}` : null,
    entry.powerUsage, entry.actionType, entry.attackType,
    entry.rarity, entry.itemSlot,
    entry.goldCost ? `${Number(entry.goldCost).toLocaleString()} gp` : null,
  ].filter(Boolean).join(' · ');
  if (meta) lines.push(`*${meta}*`);

  const keywords = Array.isArray(entry.keywords) ? entry.keywords.filter(Boolean) : [];
  if (keywords.length > 0) lines.push(`**Keywords:** ${keywords.join(', ')}`);

  if (entry.flavor) lines.push(`*${clip(stripHtml(String(entry.flavor)), 240)}*`);

  const fields = (entry.fields ?? {}) as Record<string, string>;
  // Metadata keys already rendered on the header line (or internal ids) —
  // showing them again as card fields is the "displays a LOT" problem.
  const EXCLUDE = new Set([
    'Class', 'Level', 'Display', 'Keywords', 'Power Type', 'Power Usage',
    'Action Type', 'Attack Type', 'Tier', 'Source', 'Sourcebook', 'Rarity',
    'Item Slot', 'Gold', 'Price', 'Category', 'Usage',
  ]);
  // 0.8.367 (RITQlUX3): then the book's order where it is not the fixed one (Thundering Armor).
  const ordered = inBookOrder([
    ...FIELD_ORDER.filter(k => fields[k]),
    ...Object.keys(fields).filter(k => !FIELD_ORDER.includes(k) && !EXCLUDE.has(k) && !/^ID_/.test(String(fields[k]))),
  ].map(key => ({ key })), withStoredOrder(fields, entry.fieldOrder as string[] | null | undefined)).map(o => o.key);
  for (const key of ordered) {
    const value = clip(stripHtml(String(fields[key])), 300);
    if (!value) continue;
    lines.push(`**${key}:** ${value}`);
    if (lines.join('\n').length > 1600) break;
  }

  // Entries with prose but no card fields (glossary, backgrounds).
  if (ordered.length === 0) {
    const prose = stripHtml(String(entry.rulesText ?? entry.description ?? entry.shortDescription ?? ''));
    if (prose) lines.push(clip(prose, 900));
  }

  const usage = String(entry.powerUsage ?? '').toLowerCase();
  // Classic 4e usage bullets on power titles: ● at-will, ◐ encounter,
  // ✦ daily — the glyphs every 4e book trained us to scan for.
  const glyph = entry.category === 'power'
    ? (usage.startsWith('at-will') ? '● ' : usage.startsWith('encounter') ? '◐ ' : usage.startsWith('daily') ? '✦ ' : '')
    : '';
  return {
    title: `${glyph}${String(entry.name)}`,
    url: `${siteOrigin()}/entry/${entry.id}`,
    description: clip(lines.join('\n'), 2000),
    color: USAGE_COLORS[usage] ?? CATEGORY_COLORS[String(entry.category)] ?? 0x999999,
    ...(entry.sourceBook ? { footer: { text: String(entry.sourceBook) } } : {}),
  };
}

export async function handleLookup(query: string): Promise<{ content?: string; embeds?: DiscordEmbed[] }> {
  // 0. A pasted entry link from the site (or any bare entry UUID) → exact.
  const uuidMatch = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.exec(query);
  if (uuidMatch) {
    const detail = await getEntryDetail(uuidMatch[0].toLowerCase());
    if (detail) return { embeds: [buildEntryEmbed(detail.entry as unknown as Record<string, unknown>)] };
  }

  // 1. IWS-style id or pasted iws.mx link → exact entry.
  const internalId = iwsIdToInternalId(query);
  if (internalId) {
    const entryId = await entryIdForInternalId(internalId);
    if (entryId) {
      const detail = await getEntryDetail(entryId);
      if (detail) return { embeds: [buildEntryEmbed(detail.entry as unknown as Record<string, unknown>)] };
    }
    // An id-shaped query that resolves to nothing falls through to text
    // search — "power463" might genuinely be someone's power name.
  }

  // 2. Text search → top hit rendered as a card.
  const res = await search({ q: query.slice(0, 100), limit: 5, mode: 'typeahead' });
  const rows = (res.items ?? [])
    .map(r => (r.entry ?? r) as unknown as Record<string, unknown>)
    .filter(Boolean) as Array<Record<string, unknown>>;
  if (rows.length === 0) {
    return { content: `Nothing found for **${query}** — try a shorter fragment, or search the full compendium: <${siteOrigin()}/compendium>` };
  }
  const [top, ...rest] = rows;
  const detail = await getEntryDetail(String(top.id));
  const embed = detail
    ? buildEntryEmbed(detail.entry as unknown as Record<string, unknown>)
    : buildEntryEmbed(top);
  if (rest.length > 0) {
    embed.description = clip(
      embed.description + '\n\n**Also matched:** ' + rest.slice(0, 4)
        .map(e => `[${e.name}](${siteOrigin()}/entry/${e.id})`).join(' · '),
      2040,
    );
  }
  return { embeds: [embed] };
}

// ── Round 2 shared tables ────────────────────────────────────

/** Total XP a CHARACTER needs to reach each level (PHB p.29 table). */
const CHAR_XP_TO_LEVEL: Record<number, number> = {
  1: 0, 2: 1000, 3: 2250, 4: 3750, 5: 5500, 6: 7500, 7: 10000, 8: 13000,
  9: 16500, 10: 20500, 11: 26000, 12: 32000, 13: 39000, 14: 47000, 15: 57000,
  16: 69000, 17: 83000, 18: 99000, 19: 119000, 20: 143000, 21: 175000,
  22: 210000, 23: 255000, 24: 310000, 25: 375000, 26: 450000, 27: 550000,
  28: 675000, 29: 825000, 30: 1000000,
};

/** Magic item market price by level (PHB p.223 ladder — mirrors the
 *  client TreasureParcels math; keep in sync). */
function itemPrice(lvl: number): number {
  const base = [360, 520, 680, 840, 1000][(lvl - 1) % 5];
  return base * Math.pow(5, Math.floor((lvl - 1) / 5));
}

// ── /condition ───────────────────────────────────────────────

export async function handleCondition(nameRaw: string): Promise<{ content?: string; embeds?: DiscordEmbed[] }> {
  const name = nameRaw.trim().slice(0, 60);
  if (!name) return { content: 'Which condition? Try `/condition dazed`.' };
  // Exact glossary match first, then prefix, then a word in the name, then
  // anywhere in it (1Dm8zXtV) — the glossary holds the served rules text
  // (prod data; local dev has none and fails soft).
  const { rows } = await getPool().query(
    `SELECT id FROM entries WHERE category = 'glossary' AND name ILIKE '%' || $1 || '%'
     ORDER BY ${nameTierOrderSql('name', '$1')}length(name) ASC LIMIT 1`,
    [name]);
  if (rows.length === 0) {
    return { content: `No rules entry called **${name}** — try \`/lookup ${name}\` for a broader search.` };
  }
  const detail = await getEntryDetail(rows[0].id);
  if (!detail) return { content: 'That entry would not load — try again in a moment.' };
  return { embeds: [buildEntryEmbed(detail.entry as unknown as Record<string, unknown>)] };
}

// ── /monster ─────────────────────────────────────────────────

interface MonsterRow {
  id: string; name: string; level: number | null;
  combat_role: string | null; group_role: string | null;
  description: string | null;
}

export async function handleMonster(nameRaw: string): Promise<{ content?: string; embeds?: DiscordEmbed[] }> {
  const name = nameRaw.trim().slice(0, 80);
  if (!name) return { content: 'Which monster? Try `/monster goblin warrior`.' };
  // Stats live in the DESCRIPTION statblock HTML, not fields — 0 of 5,327
  // monsters carry fields.HP (discord-smoke, 2026-08-21). Prefer rows that
  // actually have a statblock so "goblin" lands on Goblin Warrior, not a
  // stat-less container entry like Goblin Mass.
  const { rows } = await getPool().query(
    `SELECT id, name, level, combat_role, group_role, description FROM entries
     WHERE category = 'monster' AND name ILIKE '%' || $1 || '%'
     ORDER BY (lower(name) = lower($1)) DESC,
              (description LIKE '%<b>HP</b>%') DESC,
              ${nameTierOrderSql('name', '$1')}length(name) ASC LIMIT 1`,
    [name]);
  if (rows.length === 0) {
    return { content: `No monster matching **${name}** — try \`/lookup ${name}\`.` };
  }
  const m = rows[0] as MonsterRow;
  const d = m.description ?? '';
  const rx = (re: RegExp) => re.exec(d)?.[1]?.trim() ?? null;
  const lines: string[] = [];
  // "<span class=type>Small natural humanoid</span>" + role columns + XP.
  const sizeType = rx(/<span class=type>([^<]+)</i);
  const role = [m.group_role && m.group_role !== 'Standard' ? m.group_role : null, m.combat_role]
    .filter(Boolean).join(' ');
  const xp = rx(/XP\s+([\d,]+)/i);
  const headline = [m.level != null ? `Level ${m.level}` : null, role || null]
    .filter(Boolean).join(' ');
  if (headline || sizeType) {
    lines.push(`*${[headline, sizeType].filter(Boolean).join(' — ')}${xp ? ` · XP ${xp}` : ''}*`);
  }
  const hp = rx(/<b>HP<\/b>\s*([\d,]+)/i);
  const bloodied = rx(/<b>Bloodied<\/b>\s*([\d,]+)/i);
  if (hp) lines.push(`**HP** ${hp}${bloodied ? ` (bloodied ${bloodied})` : ''}`);
  const defenses = [
    ['AC', rx(/<b>AC<\/b>\s*(\d+)/i)],
    ['Fort', rx(/<b>Fortitude<\/b>\s*(\d+)/i)],
    ['Ref', rx(/<b>Reflex<\/b>\s*(\d+)/i)],
    ['Will', rx(/<b>Will<\/b>\s*(\d+)/i)],
  ].filter(([, v]) => v).map(([k, v]) => `**${k}** ${v}`).join(' · ');
  if (defenses) lines.push(defenses);
  const extras = [
    (() => { const v = rx(/<b>Speed<\/b>\s*([^<]+)/i); return v ? `Speed ${clip(v, 40)}` : null; })(),
    (() => { const v = rx(/<b>Initiative<\/b>\s*([+\-]?\d+)/i); return v ? `Init ${v}` : null; })(),
    (() => { const v = rx(/<b>Perception<\/b>\s*([+\-]?\d+)/i); return v ? `Perception ${v}` : null; })(),
  ].filter(Boolean).join(' · ');
  if (extras) lines.push(extras);
  lines.push(`[Full stat block →](${siteOrigin()}/entry/${m.id})`);
  return {
    embeds: [{
      title: m.name,
      url: `${siteOrigin()}/entry/${m.id}`,
      description: lines.join('\n'),
      color: CATEGORY_COLORS['monster'] ?? COLOR_GOLD,
    }],
  };
}

// ── /name ────────────────────────────────────────────────────

export function handleName(race: string, countRaw: number): DiscordEmbed {
  const count = Math.max(1, Math.min(10, Math.round(countRaw) || 5));
  const names = generateNames(race || 'human', count);
  return {
    title: `NPC names${race ? ` — ${race}` : ''}`,
    url: `${siteOrigin()}/dm-tools/dm-screen`,
    color: COLOR_GOLD,
    description: names.map(n => `• ${n}`).join('\n'),
    footer: { text: `${site().name} name generator — same tables as the site's NPC tool` },
  };
}

// ── /loot ────────────────────────────────────────────────────

export function handleLoot(levelRaw: number): DiscordEmbed {
  const level = Math.max(1, Math.min(30, Math.round(levelRaw)));
  const total = 2 * itemPrice(level);
  const goldSplit = [0.3, 0.25, 0.15, 0.15, 0.1, 0.05];
  const lines = [
    '**Magic items**',
    ...[4, 3, 2, 1].map(plus => `• Magic item, level ${Math.min(30, level + plus)}`),
    '',
    '**Coins, gems, and art**',
    ...goldSplit.map(frac => `• ${Math.round(total * frac).toLocaleString()} gp`),
    '',
    `Ten parcels for one level of play, party of five (DMG p.126). Campaign dashboards can auto-seed the items from your party's wishlists.`,
  ];
  return {
    title: `Treasure parcels — level ${level}`,
    url: `${siteOrigin()}/dm-tools/encounter-builder`,
    color: COLOR_GOLD,
    description: lines.join('\n'),
    footer: { text: 'DMG treasure parcels' },
  };
}

// ── /encounter ───────────────────────────────────────────────

export async function handleEncounter(sizeRaw: number, levelRaw: number): Promise<{ content?: string; embeds?: DiscordEmbed[] }> {
  const size = Math.max(1, Math.min(12, Math.round(sizeRaw) || 5));
  const level = Math.max(1, Math.min(30, Math.round(levelRaw) || 1));
  const budget = size * (XP_BY_LEVEL_TABLE[level] ?? 100);
  // Real monsters within -1..+3 of the party level, standard XP by their
  // own level (group-role multipliers live in their fields; keep it to
  // standards for an honest budget).
  // group_role is a real COLUMN — the old fields->>'Group Role' read was
  // NULL for all 5,327 monsters, so the coalesce silently admitted elites,
  // solos, and minions into the roster at standard XP (discord-smoke).
  const { rows } = await getPool().query(
    `SELECT id, name, level, combat_role AS role, group_role
     FROM entries WHERE category = 'monster' AND level BETWEEN $1 AND $2
     AND group_role = 'Standard'
     ORDER BY random() LIMIT 12`,
    [Math.max(1, level - 1), Math.min(30, level + 3)]);
  if (rows.length === 0) {
    return { content: 'The monster vault is empty at that level — try the Encounter Builder on the site.' };
  }
  // 1-3 distinct monsters; fill counts toward the budget, capped at 130%.
  const picks = rows.slice(0, 1 + crypto.randomInt(0, Math.min(3, rows.length)));
  const roster: Array<{ name: string; id: string; level: number; count: number; xp: number }> = [];
  let spent = 0;
  for (const r of picks) {
    const xp = XP_BY_LEVEL_TABLE[Math.max(1, Math.min(30, r.level ?? level))] ?? 100;
    const maxCount = Math.max(1, Math.floor((budget * 1.3 - spent) / xp));
    if (maxCount < 1) continue;
    const count = Math.min(maxCount, 1 + crypto.randomInt(0, 4));
    roster.push({ name: r.name, id: r.id, level: r.level ?? level, count, xp });
    spent += count * xp;
    if (spent >= budget * 0.85) break;
  }
  if (roster.length === 0) {
    return { content: 'Could not fit an encounter into that budget — try a bigger party or higher level.' };
  }
  const pct = Math.round((spent / budget) * 100);
  const lines = [
    ...roster.map(r => `• ${r.count}× [${r.name}](${siteOrigin()}/entry/${r.id}) — level ${r.level}, ${r.xp.toLocaleString()} XP each`),
    '',
    `**${spent.toLocaleString()} XP** of a ${budget.toLocaleString()} XP standard budget (${pct}%).`,
    `Tune it in the [Encounter Builder →](${siteOrigin()}/dm-tools/encounter-builder)`,
  ];
  return {
    embeds: [{
      title: `Random encounter — ${size} characters, level ${level}`,
      url: `${siteOrigin()}/dm-tools/encounter-builder`,
      description: lines.join('\n'),
      color: COLOR_RED,
      footer: { text: 'Standard monsters, DMG budget · reroll for a different table' },
    }],
  };
}

// ── /random ──────────────────────────────────────────────────

const RANDOM_CATEGORIES = new Set(['power', 'feat', 'item', 'monster', 'ritual', 'race', 'class', 'theme', 'background']);

export async function handleRandom(catRaw: string): Promise<{ content?: string; embeds?: DiscordEmbed[] }> {
  const cat = catRaw.trim().toLowerCase();
  const params: unknown[] = [];
  let where = `category IN ('power','feat','item','monster','ritual')`;
  if (RANDOM_CATEGORIES.has(cat)) { where = `category = $1`; params.push(cat); }
  const { rows } = await getPool().query(
    `SELECT id FROM entries WHERE ${where} ORDER BY random() LIMIT 1`, params);
  if (rows.length === 0) return { content: 'Nothing to draw from — try again.' };
  const detail = await getEntryDetail(rows[0].id);
  if (!detail) return { content: 'The draw failed to load — spin again.' };
  return { embeds: [buildEntryEmbed(detail.entry as unknown as Record<string, unknown>)] };
}

// ── /level ───────────────────────────────────────────────────

export function handleLevel(levelRaw: number): DiscordEmbed {
  const level = Math.max(1, Math.min(30, Math.round(levelRaw)));
  const dc = DC_BY_LEVEL[level];
  const tier = level >= 21 ? 'Epic' : level >= 11 ? 'Paragon' : 'Heroic';
  const next = level < 30 ? CHAR_XP_TO_LEVEL[level + 1] : null;
  const lines = [
    `*${tier} tier*`,
    `**XP to reach:** ${CHAR_XP_TO_LEVEL[level].toLocaleString()}${next != null ? ` · next level at ${next.toLocaleString()}` : ' · the top of the mountain'}`,
    `**DCs:** Easy ${dc.easy} · Moderate ${dc.moderate} · Hard ${dc.hard}`,
    `**Standard monster:** ${(XP_BY_LEVEL_TABLE[level] ?? 0).toLocaleString()} XP · **Magic item price:** ${itemPrice(level).toLocaleString()} gp`,
  ];
  return {
    title: `Level ${level} at a glance`,
    url: `${siteOrigin()}/dm-tools/dm-screen`,
    color: COLOR_PURPLE,
    description: lines.join('\n'),
    footer: { text: 'PHB/DMG reference tables' },
  };
}

// ── /feedback ────────────────────────────────────────────────

const feedbackEmbed = (): DiscordEmbed => ({
  title: 'Found a bug? Want a feature?',
  url: `${siteOrigin()}/bugs`,
  color: COLOR_GOLD,
  description: [
    `File it on the [tracker](${siteOrigin()}/bugs) — reports get Discord notifications and a public status.`,
    'Or just say it in the server; screenshots welcome. Most reports ship same-day.',
  ].join('\n'),
  footer: { text: `${site().host}/bugs` },
});

// ── /help ────────────────────────────────────────────────────

const helpEmbed = (): DiscordEmbed => ({
  title: `${site().name} — bot commands`,
  url: siteOrigin(),
  color: COLOR_GOLD,
  description: [
    '**Look things up**',
    '`/lookup <query>` — anything in the compendium (names, IWS ids like `power463`, pasted links)',
    '`/condition <name>` — exact rules text for a condition or glossary term',
    '`/monster <name>` — compact stat block',
    '`/character <link>` — a public character\'s stat card',
    '`/random [category]` — a random compendium find',
    '',
    '**At the table**',
    '`/roll <dice>` — `2d6+3`, `d20+7`, `4d6+1d8-2`',
    '`/dc <level>` · `/level <n>` — DCs and the level-at-a-glance card',
    '',
    '**DM tools**',
    '`/budget <party> <level>` — encounter XP budget',
    '`/encounter <party> <level>` — a random encounter from real monsters',
    '`/loot <level>` — the DMG treasure parcel set',
    '`/name [race] [count]` — NPC names',
    '',
    '**Your campaign (once the DM links it to this server)**',
    '`/heroic turn` — whose turn it is and the order · `/heroic endturn` — end your own turn',
    '`/heroic link` · `/heroic unlink` — for the DM and server managers',
    '',
    '`/feedback` — report bugs, request features',
  ].join('\n'),
  footer: { text: `${site().host} — free 4e builder, compendium, and VTT` },
});

// ── /character ───────────────────────────────────────────────

/** Pull a character id out of whatever was pasted: a /c/ share link, a
 *  /character/ SPA link, or a bare Firestore id. */
function extractCharacterId(input: string): string | null {
  const url = /(?:\/c\/|\/character\/)([A-Za-z0-9]{10,40})/.exec(input);
  if (url) return url[1];
  const bare = input.trim();
  return /^[A-Za-z0-9]{10,40}$/.test(bare) ? bare : null;
}

export async function handleCharacter(input: string): Promise<{ content?: string; embeds?: DiscordEmbed[] }> {
  if (!isFirebaseEnabled()) {
    return { content: 'Character cards are unavailable right now — try the site directly.' };
  }
  const id = extractCharacterId(input);
  if (!id) {
    return { content: `Paste a character link (${site().host}/c/…) or its id.` };
  }
  const snap = await admin.firestore().collection('characters').doc(id).get();
  const c = snap.exists ? (snap.data() as Record<string, any>) : null;
  // Public/unlisted only — same visibility rule as the /c/ share cards.
  if (!c || (c.visibility !== 'public' && c.visibility !== 'unlisted')) {
    return { content: 'No shareable character there — it may be private or the link may be off.' };
  }
  const st = c.cachedStats ?? {};
  const d = st.defenses ?? {};
  const lines: string[] = [];
  const identity = [c.raceName, c.className, c.level != null ? `Level ${c.level}` : null]
    .filter(Boolean).join(' · ');
  if (identity) lines.push(`*${identity}${st.role ? ` · ${st.role}` : ''}*`);
  if (st.maxHp != null) {
    lines.push(`**HP** ${st.maxHp} · **Surges** ${st.surgesPerDay ?? '?'} (value ${st.surgeValue ?? '?'})`);
  }
  if (d.ac != null) {
    lines.push(`**AC** ${d.ac} · **Fort** ${d.fortitude} · **Ref** ${d.reflex} · **Will** ${d.will}`);
  }
  const extras = [
    st.speed != null ? `Speed ${st.speed}` : null,
    st.initiative != null ? `Init ${st.initiative >= 0 ? '+' : ''}${st.initiative}` : null,
  ].filter(Boolean).join(' · ');
  if (extras) lines.push(extras);
  if (st.abilities) {
    const ab = st.abilities as Record<string, number>;
    const order = ['Str', 'Con', 'Dex', 'Int', 'Wis', 'Cha'];
    lines.push(order.filter(k => ab[k] != null).map(k => `${k} ${ab[k]}`).join(' · '));
  }
  lines.push(`[Full sheet →](${siteOrigin()}/c/${id})`);
  return {
    embeds: [{
      title: String(c.name ?? 'Unnamed character'),
      url: `${siteOrigin()}/c/${id}`,
      description: lines.join('\n'),
      color: COLOR_GOLD,
      ...(c.portraitUrl ? { thumbnail: { url: String(c.portraitUrl) } } : {}),
    }],
  };
}

// ── /roll ────────────────────────────────────────────────────

export function handleRoll(expr: string): { content?: string; embeds?: DiscordEmbed[] } {
  const err = (msg: string) => ({ content: msg });
  const cleaned = expr.toLowerCase().replace(/\s+/g, '');
  if (!/^[0-9d+\-]{1,60}$/.test(cleaned)) return err('Give me dice like `2d6+3` or `d20+7`.');
  const parts = cleaned.match(/([+-]?\d*d\d+|[+-]\d+)/g);
  if (!parts || parts.join('') !== cleaned.replace(/^\+/, '')) return err('Give me dice like `2d6+3` or `d20+7`.');
  let total = 0;
  const shown: string[] = [];
  let diceRolled = 0;
  let d20Note = '';
  for (const part of parts) {
    const die = /^([+-]?)(\d*)d(\d+)$/.exec(part);
    if (die) {
      const sign = die[1] === '-' ? -1 : 1;
      const count = Math.min(parseInt(die[2] || '1', 10), 50);
      const sides = parseInt(die[3], 10);
      if (sides < 2 || sides > 1000 || count < 1) return err("Those dice don't exist at my table.");
      diceRolled += count;
      if (diceRolled > 100) return err("That's over 100 dice — my hands are only so big.");
      const rolls: number[] = [];
      for (let i = 0; i < count; i++) rolls.push(crypto.randomInt(1, sides + 1));
      const sum = rolls.reduce((a, b) => a + b, 0);
      total += sign * sum;
      shown.push(`${sign < 0 ? '−' : ''}${count}d${sides} → [${rolls.join(', ')}]`);
      // Nat 20 / nat 1 flavor on a single d20 (the roll everyone watches).
      if (sides === 20 && count === 1) d20Note = rolls[0] === 20 ? '  —  natural 20!' : rolls[0] === 1 ? '  —  natural 1…' : '';
    } else {
      const flat = parseInt(part, 10);
      total += flat;
      shown.push(`${flat >= 0 ? '+' : '−'}${Math.abs(flat)}`);
    }
  }
  // Brand gold by default; a lone d20's crit moments flip the card
  // green (nat 20) or red (nat 1) — the same accents the site uses.
  const rollColor = d20Note.includes('20') ? COLOR_GREEN
    : d20Note.includes('1') ? COLOR_RED : COLOR_GOLD;
  return {
    embeds: [{
      title: `🎲 ${total}${d20Note}`,
      url: siteOrigin(),
      color: rollColor,
      description: `**${expr.trim()}**\n${shown.join('   ')}`,
      footer: { text: `${site().name} dice` },
    }],
  };
}

// ── /budget ──────────────────────────────────────────────────

/** Standard monster XP by level (DMG p.57 table — same numbers the
 *  Encounter Builder uses; keep in sync with engine/monsterMath). */
const XP_BY_LEVEL_TABLE: Record<number, number> = {
  1: 100, 2: 125, 3: 150, 4: 175, 5: 200, 6: 250, 7: 300, 8: 350, 9: 400, 10: 500,
  11: 600, 12: 700, 13: 800, 14: 1000, 15: 1200, 16: 1400, 17: 1600, 18: 2000, 19: 2400, 20: 2800,
  21: 3200, 22: 4150, 23: 5100, 24: 6050, 25: 7000, 26: 9000, 27: 11000, 28: 13000, 29: 15000, 30: 19000,
};

export function handleBudget(sizeRaw: number, levelRaw: number): DiscordEmbed {
  const size = Math.max(1, Math.min(12, Math.round(sizeRaw)));
  const level = Math.max(1, Math.min(30, Math.round(levelRaw)));
  const xp = (l: number) => XP_BY_LEVEL_TABLE[Math.max(1, Math.min(30, l))];
  return {
    title: `Encounter budget — ${size} characters, level ${level}`,
    url: `${siteOrigin()}/dm-tools/encounter-builder`,
    color: COLOR_RED,
    description: [
      `Easy **${size * xp(Math.max(1, level - 1))} XP**   ·   Standard **${size * xp(level)} XP**   ·   Hard **${size * xp(level + 2)} XP**`,
      `One standard level-${level} monster is **${xp(level)} XP** — elite ×2, solo ×5, minion ×¼.`,
      `[Build it in the Encounter Builder →](${siteOrigin()}/dm-tools/encounter-builder)`,
    ].join('\n'),
    footer: { text: 'DMG encounter building' },
  };
}

export function handleDc(levelRaw: number): DiscordEmbed {
  const level = Math.max(1, Math.min(30, Math.round(levelRaw)));
  const dc = DC_BY_LEVEL[level];
  return {
    title: `Difficulty Classes — Level ${level}`,
    url: `${siteOrigin()}/dm-tools/dm-screen`,
    color: COLOR_PURPLE,
    description: `Easy **${dc.easy}**   ·   Moderate **${dc.moderate}**   ·   Hard **${dc.hard}**`,
    footer: { text: 'Rules Compendium (2010) · more tables on the DM Screen' },
  };
}

// ── Autocomplete (interaction type 4) ────────────────────────
// /lookup, /monster, /condition suggest matching names as you type.
// Choices submit the NAME, which every handler already exact-matches
// first — no special value plumbing.
export async function handleAutocomplete(body: InteractionBody): Promise<Array<{ name: string; value: string }>> {
  const cmd = body.data?.name ?? '';
  const focused = body.data?.options?.find(o => o.focused);
  const q = String(focused?.value ?? '').trim();
  if (q.length < 2) return [];
  try {
    if (cmd === 'monster' || cmd === 'condition') {
      const cat = cmd === 'monster' ? 'monster' : 'glossary';
      const { rows } = await getPool().query(
        `SELECT name, level FROM entries WHERE category = $1 AND name ILIKE '%' || $2 || '%'
         ORDER BY ${nameTierOrderSql('name', '$2')}length(name) ASC LIMIT 20`,
        [cat, q]);
      const seen = new Set<string>();
      return rows
        .filter((r: { name: string }) => !seen.has(r.name) && seen.add(r.name))
        .slice(0, 20)
        .map((r: { name: string; level: number | null }) => ({
          name: clip(r.level != null && cmd === 'monster' ? `${r.name} (L${r.level})` : r.name, 100),
          value: r.name.slice(0, 100),
        }));
    }
    if (cmd === 'lookup') {
      const res = await search({ q: q.slice(0, 80), limit: 15, mode: 'typeahead' });
      const rows = (res.items ?? [])
        .map(r => (r.entry ?? r) as unknown as Record<string, unknown>)
        .filter(Boolean) as Array<Record<string, unknown>>;
      // Dedupe by ENTRY ID, and hand back the id as the option value —
      // deduping by name swallowed the Magic Missile POWER behind the
      // identically-named class feature, and a name value re-ran the
      // ambiguous search instead of opening the picked entry (the maintainer,
      // first live session). handleLookup resolves UUIDs exactly.
      const seen = new Set<string>();
      return rows
        .filter(e => typeof e.id === 'string' && !seen.has(String(e.id)) && seen.add(String(e.id)))
        .slice(0, 20)
        .map(e => ({
          name: clip(`${e.name}${e.category ? ` (${e.category})` : ''}`, 100),
          value: String(e.id).slice(0, 100),
        }));
    }
  } catch { /* no suggestions beats an error */ }
  return [];
}

// ── Reroll buttons (interaction type 3) ──────────────────────
export async function handleReroll(customId: string): Promise<{ content?: string; embeds?: DiscordEmbed[]; components?: unknown[] } | null> {
  const parts = customId.split('|');
  if (parts[0] !== 'rr') return null;
  if (parts[1] === 'roll') {
    const result = handleRoll(parts.slice(2).join('|'));
    return result.embeds ? { embeds: result.embeds, components: rerollRow(customId) } : { content: result.content };
  }
  if (parts[1] === 'name') {
    const race = parts[2] ?? '';
    const count = parseInt(parts[3] ?? '5', 10) || 5;
    return { embeds: [handleName(race, count)], components: rerollRow(customId) };
  }
  if (parts[1] === 'enc') {
    const size = parseInt(parts[2] ?? '5', 10) || 5;
    const level = parseInt(parts[3] ?? '1', 10) || 1;
    const result = await handleEncounter(size, level);
    return result.embeds ? { embeds: result.embeds, components: rerollRow(customId) } : { content: result.content };
  }
  if (parts[1] === 'rand') {
    const result = await handleRandom(parts[2] ?? '');
    return result.embeds ? { embeds: result.embeds, components: rerollRow(customId) } : { content: result.content };
  }
  return null;
}

/** 0.8.367 (lane X): a test hands in its own Firestore and key (a signed fake interaction against an in-memory db);
 *  the app registers the route with none, and the route uses the admin SDK and DISCORD_PUBLIC_KEY. */
export interface DiscordRouteOptions { publicKeyHex?: string; db?: () => Db; now?: () => Date }

export async function discordRoutes(app: FastifyInstance, opts: DiscordRouteOptions = {}): Promise<void> {
  const publicKeyHex = opts.publicKeyHex ?? process.env.DISCORD_PUBLIC_KEY ?? '';
  const keyObject = publicKeyHex ? publicKeyObject(publicKeyHex) : null;

  // Scoped content-type parser: signature verification needs the RAW body
  // bytes; the default JSON parser would consume them. Encapsulated to
  // this plugin, so every other route keeps Fastify's standard parser.
  // A body that is not JSON is the sender's mistake (400), as the standard parser has it; without a status it
  // would be answered, and logged, as a fault of ours.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    (req as { rawBody?: string }).rawBody = body as string;
    try { done(null, JSON.parse(body as string)); } catch { done(Object.assign(new Error('Body is not valid JSON'), { statusCode: 400 })); }
  });

  app.post('/api/discord/interactions', async (request, reply) => {
    if (!keyObject) {
      return reply.status(501).send({ error: 'Discord integration not configured' });
    }

    const signature = request.headers['x-signature-ed25519'];
    const timestamp = request.headers['x-signature-timestamp'];
    const rawBody = (request as { rawBody?: string }).rawBody ?? '';
    if (typeof signature !== 'string' || typeof timestamp !== 'string') {
      return reply.status(401).send({ error: 'missing signature' });
    }
    let valid = false;
    try {
      valid = crypto.verify(
        null,
        Buffer.from(timestamp + rawBody),
        keyObject,
        Buffer.from(signature, 'hex'),
      );
    } catch { /* malformed signature */ }
    if (!valid) return reply.status(401).send({ error: 'bad signature' });

    const body = request.body as InteractionBody;

    // PING (Discord's endpoint validation) → PONG
    if (body.type === 1) return reply.send({ type: 1 });

    // AUTOCOMPLETE → suggestion choices (type 8)
    if (body.type === 4) {
      const choices = await handleAutocomplete(body);
      return reply.send({ type: 8, data: { choices } });
    }

    // MESSAGE_COMPONENT (Reroll buttons) → UPDATE_MESSAGE (type 7)
    if (body.type === 3) {
      // 0.8.367 (lane X): a button on a question the table asked a player (services/discordAsk.ts). Answered in this
      // request — a few Firestore reads and one transaction, never a wait on the DM's table.
      if (isAskButton(body.data?.custom_id)) {
        const db = opts.db?.() ?? (isFirebaseEnabled() ? admin.firestore() as unknown as Db : null);
        if (!db) return reply.send({ type: 4, data: { content: 'Campaign buttons are unavailable right now. Answer it at the table.', flags: SUPPRESS_EMBEDS | EPHEMERAL, allowed_mentions: { parse: [] } } });
        try {
          return reply.send(await handleAskButton({
            db,
            now: opts.now,
            serverTime: opts.db ? undefined : () => admin.firestore.FieldValue.serverTimestamp(),
          }, request.body as ComponentInteraction));
        } catch (err) {
          request.log.error({ err }, 'discord ask button failed');
          return reply.send({ type: 4, data: { content: 'Something went wrong on my end. Nothing was changed; answer it at the table.', flags: SUPPRESS_EMBEDS | EPHEMERAL, allowed_mentions: { parse: [] } } });
        }
      }
      const result = await handleReroll(body.data?.custom_id ?? '');
      if (result) return reply.send({ type: 7, data: result });
      return reply.send({ type: 6 }); // silent ack for unknown components
    }

    // APPLICATION_COMMAND
    if (body.type === 2) {
      const name = body.data?.name ?? '';
      try {
        if (name === 'lookup') {
          const q = String(optionValue(body, 'query') ?? '').trim();
          if (!q) return reply.send({ type: 4, data: { content: 'Give me something to look up.', flags: SUPPRESS_EMBEDS } });
          const result = await handleLookup(q);
          // Rich-embed replies must NOT set SUPPRESS_EMBEDS (it would hide
          // our own card); links inside embeds never unfurl anyway.
          return reply.send({
            type: 4,
            data: result.embeds ? { embeds: result.embeds } : { content: result.content, flags: SUPPRESS_EMBEDS | EPHEMERAL },
          });
        }
        if (name === 'dc') {
          const level = Number(optionValue(body, 'level') ?? 1);
          return reply.send({ type: 4, data: { embeds: [handleDc(level)] } });
        }
        if (name === 'help' || name === 'info' || name === 'commands') {
          return reply.send({ type: 4, data: { embeds: [helpEmbed()], flags: EPHEMERAL } });
        }
        if (name === 'character') {
          const input = String(optionValue(body, 'link') ?? '').trim();
          const result = await handleCharacter(input);
          return reply.send({
            type: 4,
            data: result.embeds ? { embeds: result.embeds } : { content: result.content, flags: SUPPRESS_EMBEDS },
          });
        }
        if (name === 'roll') {
          const expr = String(optionValue(body, 'dice') ?? '').trim();
          const result = handleRoll(expr);
          return reply.send({
            type: 4,
            data: result.embeds
              ? { embeds: result.embeds, components: rerollRow(`rr|roll|${expr}`) }
              : { content: result.content, flags: SUPPRESS_EMBEDS | EPHEMERAL },
          });
        }
        if (name === 'budget') {
          const size = Number(optionValue(body, 'party_size') ?? 4);
          const level = Number(optionValue(body, 'level') ?? 1);
          return reply.send({ type: 4, data: { embeds: [handleBudget(size, level)] } });
        }
        if (name === 'condition') {
          const result = await handleCondition(String(optionValue(body, 'name') ?? ''));
          return reply.send({ type: 4, data: result.embeds ? { embeds: result.embeds } : { content: result.content, flags: SUPPRESS_EMBEDS | EPHEMERAL } });
        }
        if (name === 'monster') {
          const result = await handleMonster(String(optionValue(body, 'name') ?? ''));
          return reply.send({ type: 4, data: result.embeds ? { embeds: result.embeds } : { content: result.content, flags: SUPPRESS_EMBEDS | EPHEMERAL } });
        }
        if (name === 'name') {
          const race = String(optionValue(body, 'race') ?? '').trim();
          const count = Number(optionValue(body, 'count') ?? 5);
          return reply.send({ type: 4, data: { embeds: [handleName(race, count)], components: rerollRow(`rr|name|${race}|${count}`) } });
        }
        if (name === 'loot') {
          const level = Number(optionValue(body, 'level') ?? 1);
          return reply.send({ type: 4, data: { embeds: [handleLoot(level)] } });
        }
        if (name === 'encounter') {
          const size = Number(optionValue(body, 'party_size') ?? 5);
          const level = Number(optionValue(body, 'level') ?? 1);
          const result = await handleEncounter(size, level);
          return reply.send({
            type: 4,
            data: result.embeds
              ? { embeds: result.embeds, components: rerollRow(`rr|enc|${size}|${level}`) }
              : { content: result.content, flags: SUPPRESS_EMBEDS | EPHEMERAL },
          });
        }
        if (name === 'random') {
          const cat = String(optionValue(body, 'category') ?? '');
          const result = await handleRandom(cat);
          return reply.send({
            type: 4,
            data: result.embeds
              ? { embeds: result.embeds, components: rerollRow(`rr|rand|${cat}`) }
              : { content: result.content, flags: SUPPRESS_EMBEDS | EPHEMERAL },
          });
        }
        if (name === 'level') {
          const level = Number(optionValue(body, 'level') ?? 1);
          return reply.send({ type: 4, data: { embeds: [handleLevel(level)] } });
        }
        // 0.8.363: a campaign bound to this server — link / unlink / turn / endturn
        // (services/discordCampaign.ts). Only the reply goes back; the interaction itself is never logged.
        if (name === 'heroic') {
          if (!isFirebaseEnabled()) {
            return reply.send({ type: 4, data: { content: 'Campaign commands are unavailable right now.', flags: SUPPRESS_EMBEDS | EPHEMERAL } });
          }
          return reply.send(await handleHeroic({
            db: admin.firestore() as unknown as Db,
            serverTime: () => admin.firestore.FieldValue.serverTimestamp(),
          }, request.body as Interaction));
        }
        if (name === 'feedback') {
          return reply.send({ type: 4, data: { embeds: [feedbackEmbed()], flags: EPHEMERAL } });
        }
      } catch (err) {
        request.log.error({ err }, 'discord command failed');
        return reply.send({ type: 4, data: { content: 'Something went wrong on my end — try again in a moment.', flags: SUPPRESS_EMBEDS } });
      }
      return reply.send({ type: 4, data: { content: `Unknown command: ${name}`, flags: SUPPRESS_EMBEDS } });
    }

    return reply.status(400).send({ error: 'unsupported interaction type' });
  });
}
