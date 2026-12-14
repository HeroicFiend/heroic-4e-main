/**
 * Normalizer: transforms RulesElementRaw into EntryRow.
 *
 * This is where we extract structured fields from the XML specifics
 * and build the denormalized entry that the API will serve.
 *
 * Design: category-aware extraction. Each element type has different
 * relevant fields. We extract what's useful and put the rest in
 * the JSONB `fields` column for ad-hoc access.
 *
 * Future: the enrichment layer (Sheep-y-style corrections, derived
 * fields) runs AFTER normalization, so this phase should be faithful
 * to what the XML actually says.
 */

import type { RulesElementRaw } from '@heroic4e/shared';
import { BROWSABLE_CATEGORIES, LINKABLE_CATEGORIES } from '@heroic4e/shared';
import type { EntryRow } from './db.js';

const IMPORTABLE = new Set([
  ...BROWSABLE_CATEGORIES,
  ...LINKABLE_CATEGORIES,
]);

/**
 * Returns true if this element should become an entry in the entries table.
 * System scaffolding types (Level, Grants, Internal, etc.) are stored
 * only in raw_elements and used for relationship resolution.
 */
export function shouldCreateEntry(el: RulesElementRaw): boolean {
  return IMPORTABLE.has(el.category as any);
}

/**
 * Normalize a raw XML element into an entry row.
 */
export function normalize(el: RulesElementRaw): EntryRow {
  const s = el.specifics;

  // Level extraction — multiple specifics can hold level info
  const level = parseLevel(s.Level ?? s.level);

  // Tier
  const tier = deriveTier(s.Tier, level);

  // Keywords — powers have them explicitly; items sometimes
  const keywords = parseKeywords(s.Keywords ?? s.Keyword);

  // Action type
  const actionType = s['Action Type']?.trim() || null;

  // Power usage and type
  const powerUsage = s['Power Usage']?.trim() || null;
  const powerType = s['Power Type']?.trim() || null;

  // Build search text: concatenation of all text content for FTS
  const searchParts: string[] = [el.name];
  if (el.flavor) searchParts.push(el.flavor);
  if (el.narrativeText) searchParts.push(el.narrativeText);
  if (s['Short Description']) searchParts.push(s['Short Description']);
  if (keywords.length > 0) searchParts.push(keywords.join(' '));
  if (el.printPrereqs) searchParts.push(el.printPrereqs);
  // Add power-specific text fields
  for (const k of ['Hit', 'Miss', 'Effect', 'Attack', 'Target', 'Trigger']) {
    if (s[k]) searchParts.push(s[k]);
  }

  // Clean fields: remove empty strings and underscore-prefixed internal fields
  const fields: Record<string, string> = {};
  for (const [key, value] of Object.entries(s)) {
    if (value && value.trim() && !key.startsWith('_')) {
      fields[key] = value.trim();
    }
  }

  // Rules text: human-readable summary of statadd/grant rules
  const rulesText = buildRulesText(el);

  // Description: the narrative text (body content outside XML tags)
  const description = el.narrativeText?.trim() || null;

  // ── Promoted columns: power-specific ─────────────────────
  // These are extracted from specifics/rules into first-class columns
  // because the API filters on them in list queries and the character
  // builder power picker needs them indexed.

  // class_name: resolve the Class internal ID to a human name.
  // The XML stores "ID_FMP_CLASS_5" — we need "Ranger".
  // For now, store the raw Display text which contains the class name.
  // Relationship resolution will clean this up later.
  const className = resolveClassName(s, el);

  // attack_type: extract the base attack type (Melee/Ranged/Close/Area/Personal)
  const attackType = s['Attack Type']?.trim() || null;

  // display_text: "Warlord Utility 6" — shown in power list views
  const displayText = s.Display?.trim() || null;

  // short_description: used in list secondary text for feats, items, etc.
  const shortDescription = s['Short Description']?.trim() || null;

  // ── Promoted columns: item-specific ────────────────────────

  const magicItemType = s['Magic Item Type']?.trim() || null;
  const rarity = (s.Rarity?.trim() || s._Rarity?.trim()) || null;
  const itemSlot = s['Item Slot']?.trim() || null;
  const goldCost = parseGold(s.Gold);

  // ── Prereqs ────────────────────────────────────────────────

  const prereqs = el.prereqs?.trim() || null;
  const printPrereqs = el.printPrereqs?.trim() || null;

  return {
    internalId: el.internalId,
    category: el.category,
    name: el.name,
    level,
    tier,
    sourceBook: el.source || null,
    sourceBookId: null,  // Resolved later by matching source_books table
    keywords,
    actionType,
    powerUsage,
    powerType,
    className,
    attackType,
    displayText,
    shortDescription,
    magicItemType,
    rarity,
    itemSlot,
    goldCost,
    prereqs,
    printPrereqs,
    fields,
    flavor: el.flavor?.trim() || null,
    description,
    rulesText,
    searchText: searchParts.join(' '),
    sourceSystem: 'cb_xml',
  };
}

// ── Helpers ──────────────────────────────────────────────────

function parseLevel(value: string | undefined | null): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const num = parseInt(trimmed, 10);
  return isNaN(num) ? null : num;
}

function deriveTier(
  tierField: string | undefined | null,
  level: number | null,
): string | null {
  if (tierField) {
    const t = tierField.trim().toLowerCase();
    if (t === 'heroic' || t === 'paragon' || t === 'epic') return t;
  }
  if (level === null) return null;
  if (level <= 10) return 'heroic';
  if (level <= 20) return 'paragon';
  return 'epic';
}

function parseKeywords(value: string | undefined | null): string[] {
  if (!value) return [];
  return value
    .split(/[,;]/)
    .map(k => k.trim())
    .filter(Boolean);
}

/**
 * Resolve class name from a power's specifics.
 * The XML stores class as an internal ID like "ID_FMP_CLASS_5".
 * The Display field contains "Ranger Attack 1" — we extract from there.
 * Full resolution via the relationship graph happens in a later phase.
 */
function resolveClassName(
  s: Record<string, string>,
  el: RulesElementRaw,
): string | null {
  if (el.category !== 'power') return null;

  // Best source: the Display field, e.g. "Warlord Utility 6"
  const display = s.Display?.trim();
  if (display) {
    // Pattern: "ClassName PowerType Level" or "ClassName Racial Power"
    const match = display.match(/^(.+?)\s+(?:Attack|Utility|Feature|Racial Power|Power)/);
    if (match) return match[1].trim();
  }

  return null;
}

function parseGold(value: string | undefined | null): number | null {
  if (!value) return null;
  const trimmed = value.trim().replace(/,/g, '');
  if (!trimmed) return null;
  const num = parseInt(trimmed, 10);
  return isNaN(num) ? null : num;
}

function buildRulesText(el: RulesElementRaw): string | null {
  if (el.rules.length === 0) return null;
  const parts: string[] = [];
  for (const rule of el.rules) {
    if (rule.tag === 'statadd') {
      const name = rule.attrs.name || '';
      const value = rule.attrs.value || '';
      const cond = rule.attrs.condition ? ` (${rule.attrs.condition})` : '';
      parts.push(`${value} ${name}${cond}`);
    } else if (rule.tag === 'grant') {
      const name = rule.attrs.name || '';
      const type = rule.attrs.type || '';
      parts.push(`Grant: ${name} (${type})`);
    }
  }
  return parts.length > 0 ? parts.join('; ') : null;
}
