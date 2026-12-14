/**
 * Character templates — optional rules layers applied on top of a finished
 * character. Currently one exists in official 4e: the Ghost from Dragon 420
 * p.30–34, "Unearthed Arcana: Unfinished Business".
 *
 * Strictly opt-in and additive: with no template active the builder computes
 * exactly as before (the engine, golden fixtures, and CB parity are all
 * untouched). The official Character Builder never supported this content,
 * so there is no CB export/parity story — it lives in our save format only.
 *
 * 0.8.369: the template's text (traits, powers, causes of death) is site
 * content (key `character-templates`, loaded with data/siteContent.ts), not
 * source code. The mechanical effects the builder applies (hit points,
 * surges, Stealth, resist) live in stores/builder-v3.ts.
 */

import { contentProblems } from './monsterContentOps.js';
import { loadSiteContent, useSiteContent, type SiteContentReader } from './siteContent.js';

/** The site content key the character templates are stored under. */
export const CHARACTER_TEMPLATES_KEY = 'character-templates';

export interface GhostPowerBlock {
  /** Minimum character level (the article grants powers "of your level or lower"). */
  level: number;
  name: string;
  flavor: string;
  usage: string;      // 'At-Will' | 'Encounter'
  keywords: string[];
  action: string;     // 'Standard Action', 'No Action', …
  range: string;      // 'Melee 1', 'Personal', 'Close burst 2', …
  lines: string[];    // Requirement / Trigger / Target / Attack / Hit / Effect lines
}

export interface GhostCauseOfDeath {
  id: string;
  name: string;
  requirement: string;
  benefit: string;
  power?: GhostPowerBlock;
}

export interface GhostTrait {
  name: string;
  text: string;
}

export interface GhostTemplateMeta {
  id: 'ghost';
  name: string;
  source: string;
  summary: string;
  note: string;
}

/** The stored content: the ghost template's heading, traits, powers and causes of death. */
export interface CharacterTemplatesContent {
  meta: GhostTemplateMeta;
  /** The rules text shown on the sheet (max HP, surges, Stealth and resist are also applied mechanically). */
  traits: GhostTrait[];
  /** Gained at the listed level or higher. */
  powers: GhostPowerBlock[];
  /** Choose the one that best fits the manner of the character's death. */
  causesOfDeath: GhostCauseOfDeath[];
}

/** Accepts the stored content when it has the shape the sheet, builder and cards read. */
export function isCharacterTemplatesContent(c: unknown): c is CharacterTemplatesContent {
  const x = c as CharacterTemplatesContent | null;
  return !!x && typeof x === 'object' && !!x.meta && typeof x.meta.name === 'string'
    && Array.isArray(x.traits) && Array.isArray(x.powers) && Array.isArray(x.causesOfDeath);
}

/** How the character templates are read from site content (format 1). */
export const CHARACTER_TEMPLATES_READER: SiteContentReader<CharacterTemplatesContent> = {
  formats: [1],
  accept: isCharacterTemplatesContent,
  problems: c => contentProblems('character-templates', c),
};

/** The character templates for a component: `{ data, state }` (see siteContent.ts). */
export function useCharacterTemplates() {
  return useSiteContent(CHARACTER_TEMPLATES_KEY, CHARACTER_TEMPLATES_READER);
}

/** Waits for the character templates (power cards and prints wait, so no ghost power is left out). */
export function loadCharacterTemplates() {
  return loadSiteContent(CHARACTER_TEMPLATES_KEY, CHARACTER_TEMPLATES_READER);
}

/** The ghost powers a character of this level has: the level list plus the cause of death's own power. */
export function ghostPowersFor(content: CharacterTemplatesContent, causeOfDeath: string | undefined, level: number): GhostPowerBlock[] {
  const list = content.powers.filter(p => p.level <= level);
  const cause = content.causesOfDeath.find(c => c.id === causeOfDeath);
  if (cause?.power && cause.power.level <= level) list.push(cause.power);
  return list;
}
