/**
 * CBLoader .part file import — parse RulesElement XML into homebrew entries.
 *
 * A .part file is a `<D20Rules>` document of whole `<RulesElement>` nodes in
 * the same grammar as the official combined.dnd40.xml (attrs, <specific>,
 * <rules> with statadd/grant/select/…, loose narrative text). This module:
 *
 *   1. parsePartFileXml — DOM extraction (browser DOMParser) into raw shapes
 *   2. rawToHomebrewEntry — PURE conversion to a HomebrewEntry draft
 *      (node-testable without a DOM; see tests/unit/part-file.test.ts)
 *
 * CBLoader's modification directives import as 'overlay' entries the resolve
 * layer applies to the OFFICIAL element at load time (own-view only — the
 * uploader's packs never change global data):
 *   AppendNodes   → overlayKind 'append'   (merge extra rules/specifics)
 *   RemoveNodes   → overlayKind 'remove'   (strip matching rules/specifics)
 *   DeleteElement → overlayKind 'delete'   (suppress the element entirely)
 *   Obsolete      → overlayKind 'obsolete' (hide from pickers; existing
 *                    characters keep working)
 * MassAppend (pattern-matched bulk appends) is still detected and reported
 * as skipped — no known community fix-file needs it yet.
 */

import type { RuleNode, HomebrewCategory, HomebrewEntry } from '@heroic4e/shared';
import { homebrewMundaneWeapon, homebrewMundaneArmor } from './homebrewWeapon.js';

export interface ParsedRulesElement {
  name: string;
  type: string;
  internalId: string;
  source: string | null;
  flavor: string | null;
  prereqs: string | null;
  printPrereqs: string | null;
  specifics: Record<string, string>;
  rules: RuleNode[];
  categoryRefs: string[];
  description: string;
  /** The element's original XML, verbatim. Retained so a future PARSER fix
   *  can re-process imported homebrew without asking for a re-upload — the
   *  duplicate-specifics merge bug (2026-07-29) was unfixable for packs
   *  imported before it because nothing kept the source. Capped per entry
   *  to stay well inside Firestore's document limit. */
  sourceXml?: string;
  /** Overlay directive: the official internal-id this element modifies.
   *  Overlay elements carry only the appended/removed rules/specifics. */
  overlayTargetId?: string;
  /** Which modification the overlay performs. Absent on whole definitions;
   *  'append' for AppendNodes (the original overlay form). */
  overlayKind?: 'append' | 'remove' | 'delete' | 'obsolete';
  /** 0.8.351 (H-GIFT2): a heroic4e export's `h4e-visibility` attribute — the entry's own "who sees it" choice. */
  visibilityChoice?: 'players' | 'dm';
}

export interface PartParseResult {
  elements: ParsedRulesElement[];
  /** Unsupported CBLoader directives found, with counts (AppendNodes etc.). */
  unsupported: Record<string, number>;
  /** Non-fatal oddities worth surfacing in the review screen. */
  warnings: string[];
  /** 0.8.351 (H-GIFT2): a heroic4e export's `<D20Rules h4e-hidden-from-players="true">` — the pack's items default. */
  hiddenFromPlayers?: boolean;
}

const RULE_TAGS = new Set(['statadd', 'grant', 'select', 'modify', 'replace', 'textstring', 'drop', 'suggest']);
const UNSUPPORTED_TAGS = ['MassAppend'];

// ── DOM helpers that work on any XML DOM ────────────────────────────────────
// The browser's DOMParser has `.children`, `.outerHTML`, `.parentElement` and
// `querySelectorAll`; a minimal XML DOM (the one a node test can hand this
// module) has none of them. Everything below goes through childNodes /
// getElementsByTagName / attributes, which BOTH have — so the importer can be
// run for real in a test instead of only in a browser.

/** Element children, in order. */
function childElements(el: { childNodes?: ArrayLike<unknown> }): Element[] {
  return Array.from(el.childNodes ?? [])
    .filter((n): n is Element => (n as Element)?.nodeType === 1);
}

/** An element's attributes as a plain record. */
function attrsOf(el: Element): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of Array.from(el.attributes ?? [] as unknown as ArrayLike<Attr>)) {
    out[a.name] = a.value;
  }
  return out;
}

/** The element's own XML, verbatim. */
function outerXml(el: Element): string {
  return (el as { outerHTML?: string }).outerHTML ?? String(el);
}

/** The parent element's tag name, or '' at the root. */
function parentTagName(el: Element): string {
  return (el.parentNode as Element | null)?.tagName ?? '';
}

function extractRuleNodes(rulesEl: Element): RuleNode[] {
  const rules: RuleNode[] = [];
  for (const rn of childElements(rulesEl)) {
    const tag = rn.tagName.toLowerCase();
    if (!RULE_TAGS.has(tag)) continue;
    rules.push({ tag: tag as RuleNode['tag'], attrs: attrsOf(rn) });
  }
  return rules;
}

/** Parse a .part (or any RulesElement XML) file. Throws on XML parse failure. */
export function parsePartFileXml(xml: string): PartParseResult {
  const doc = new DOMParser().parseFromString(xml.replace(/^﻿/, ''), 'text/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error('Not a valid .part file (XML parse failed).');
  }

  const result: PartParseResult = { elements: [], unsupported: {}, warnings: [] };
  if (doc.documentElement?.getAttribute('h4e-hidden-from-players') === 'true') result.hiddenFromPlayers = true;

  for (const tag of UNSUPPORTED_TAGS) {
    const n = doc.getElementsByTagName(tag).length;
    if (n > 0) result.unsupported[tag] = n;
  }

  // AppendNodes / RemoveNodes → overlay elements carrying the rules/specifics
  // to merge or strip. Only <rules> and <specific> children are captured;
  // nested <RulesElement> children (append-into-category form) are whole
  // definitions and get collected by the main loop below.
  for (const dirTag of ['AppendNodes', 'RemoveNodes'] as const) {
    const kind = dirTag === 'AppendNodes' ? 'append' as const : 'remove' as const;
    for (const an of Array.from(doc.getElementsByTagName(dirTag))) {
      const targetId = an.getAttribute('internal-id')?.trim() ?? '';
      if (!targetId) {
        result.warnings.push(`Skipped a ${dirTag} directive missing an internal-id.`);
        continue;
      }
      const specifics: Record<string, string> = {};
      const rules: RuleNode[] = [];
      // 0.8.342 (the Soulknife .part, Discord #homebrew): an AppendNodes that adds a class to an official skill's
      // <Category> is how a CBLoader class names its class skills — the class's own "Skill Training" pick asks for
      // skills in its class id's category. The category was dropped here, so the imported class had no skill list.
      const categoryRefs: string[] = [];
      for (const child of childElements(an)) {
        const tag = child.tagName.toLowerCase();
        if (tag === 'rules') {
          rules.push(...extractRuleNodes(child));
        } else if (tag === 'category') {
          categoryRefs.push(...(child.textContent ?? '').split(',').map(c => c.trim()).filter(Boolean));
        } else if (tag === 'specific') {
          const key = child.getAttribute('name');
          if (key) specifics[key.trim()] = (child.textContent ?? '').trim();
        } else if (RULE_TAGS.has(tag)) {
          // RemoveNodes commonly lists rule nodes directly (no <rules> wrapper).
          rules.push({ tag: tag as RuleNode['tag'], attrs: attrsOf(child) });
        }
      }
      result.elements.push({
        name: targetId, type: '', internalId: targetId, source: null,
        flavor: null, prereqs: null, printPrereqs: null,
        specifics, rules, categoryRefs, description: '',
        overlayTargetId: targetId, overlayKind: kind,
      });
    }
  }

  // DeleteElement / Obsolete → suppression overlays (no payload, just the
  // target). DeleteElement removes the element from the user's view entirely;
  // Obsolete hides it from pickers but keeps it resolvable for characters
  // that already have it.
  for (const dirTag of ['DeleteElement', 'Obsolete'] as const) {
    const kind = dirTag === 'DeleteElement' ? 'delete' as const : 'obsolete' as const;
    for (const del of Array.from(doc.getElementsByTagName(dirTag))) {
      const targetId = del.getAttribute('internal-id')?.trim() ?? '';
      if (!targetId) {
        result.warnings.push(`Skipped a ${dirTag} directive missing an internal-id.`);
        continue;
      }
      result.elements.push({
        name: targetId, type: '', internalId: targetId, source: null,
        flavor: null, prereqs: null, printPrereqs: null,
        specifics: {}, rules: [], categoryRefs: [], description: '',
        overlayTargetId: targetId, overlayKind: kind,
      });
    }
  }

  for (const el of Array.from(doc.getElementsByTagName('RulesElement'))) {
    // Nested RulesElements don't occur in part files; guard anyway.
    if (parentTagName(el) === 'RulesElement') continue;

    const specifics: Record<string, string> = {};
    const rules: RuleNode[] = [];
    let flavor: string | null = null;
    let prereqs: string | null = null;
    let printPrereqs: string | null = null;
    const categoryRefs: string[] = [];
    const narrative: string[] = [];

    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === 3 /* text */) {
        const t = child.textContent?.trim();
        if (t) narrative.push(t);
        continue;
      }
      if (child.nodeType !== 1 /* element */) continue;
      const c = child as Element;
      switch (c.tagName.toLowerCase()) {
        case 'specific': {
          const key = c.getAttribute('name');
          if (key) specifics[key.trim()] = (c.textContent ?? '').trim();
          break;
        }
        case 'flavor': flavor = (c.textContent ?? '').trim() || null; break;
        case 'prereqs': prereqs = (c.textContent ?? '').trim() || null; break;
        case 'print-prereqs': printPrereqs = (c.textContent ?? '').trim() || null; break;
        case 'category':
          categoryRefs.push(...(c.textContent ?? '').split(',').map(s => s.trim()).filter(Boolean));
          break;
        case 'rules':
          rules.push(...extractRuleNodes(c));
          break;
        default: break; // unknown children ignored (rare)
      }
    }

    const name = el.getAttribute('name')?.trim() ?? '';
    const internalId = el.getAttribute('internal-id')?.trim() ?? '';
    if (!name || !internalId) {
      result.warnings.push(`Skipped an element missing ${!name ? 'a name' : 'an internal-id'}.`);
      continue;
    }

    const xml = outerXml(el);
    const vis = el.getAttribute('h4e-visibility')?.trim();
    result.elements.push({
      name,
      type: el.getAttribute('type')?.trim() ?? '',
      internalId,
      source: el.getAttribute('source')?.trim() || null,
      flavor, prereqs, printPrereqs,
      specifics, rules, categoryRefs,
      description: narrative.join('\n\n'),
      ...(xml && xml.length <= 60_000 ? { sourceXml: xml } : {}),
      ...(vis === 'dm' || vis === 'players' ? { visibilityChoice: vis } : {}),
    });
  }

  if (result.elements.length === 0 && Object.keys(result.unsupported).length === 0) {
    result.warnings.push('No RulesElement definitions found in this file.');
  }

  return result;
}

// ── Pure conversion (node-testable) ─────────────────────────────────────────

/** Picker-visible element types → homebrew categories. Everything else is a
 *  'component': granted through chains rather than picked directly. */
const TYPE_TO_CATEGORY: Array<[RegExp, HomebrewCategory]> = [
  [/^power$/i, 'power'],
  [/^feat$/i, 'feat'],
  [/^race$/i, 'race'],
  [/^(class|hybrid class)$/i, 'class'],
  [/^paragon path$/i, 'paragonPath'],
  [/^epic destiny$/i, 'epicDestiny'],
  [/^background$/i, 'background'],
  [/^theme$/i, 'theme'],
  [/^ritual$/i, 'ritual'],
  [/^(disease|poison)$/i, 'disease'],
  [/^(familiar|mount|companion)$/i, 'companion'],
  [/^(weapon|armor|item|gear|magic item|implement|superior implement)$/i, 'item'],
  [/^monster$/i, 'monster'],
  [/^trap$/i, 'trap'],
  [/^hazard$/i, 'hazard'],
  [/^skill challenge$/i, 'skillChallenge'],
];
// Anything else — Class Feature, Build, Racial Trait, Deity, Skill, Grants,
// Proficiency, Level, Vision, … — becomes a 'component': fully preserved
// (rules + original internal-id, so grant chains and requires still work),
// browsable in the pack, just not offered in pickers directly. Part files can
// touch literally any element type; the catch-all guarantees none are lost.

export function mapElementTypeToCategory(elementType: string): HomebrewCategory {
  for (const [re, cat] of TYPE_TO_CATEGORY) {
    if (re.test(elementType.trim())) return cat;
  }
  return 'component';
}

function intOrNull(s: string | undefined): number | null {
  if (!s) return null;
  const n = parseInt(s, 10);
  return isNaN(n) ? null : n;
}

function tierForLevel(level: number | null): string | null {
  if (level == null) return null;
  return level >= 21 ? 'epic' : level >= 11 ? 'paragon' : 'heroic';
}

export type HomebrewEntryDraft = Omit<HomebrewEntry, 'createdAt' | 'updatedAt'>;

/** Convert a parsed overlay directive into an entry draft. The draft keeps
 *  the TARGET's internal-id in sourceInternalId — the resolve layer indexes
 *  overlays by it and applies them to the target's bundle. Pure. */
const OVERLAY_VERB: Record<string, string> = {
  append: 'Modifies', remove: 'Removes from', delete: 'Deletes', obsolete: 'Obsoletes',
  replace: 'Replaces',
};

/** A full element definition under an OFFICIAL id imports as a REPLACE
 *  overlay — CBLoader's multi-pass last-wins semantics ("fix/rewind brews").
 *  The official element keeps its picker entry; its rules and
 *  specifics are swapped for these at load time, own-view only, gated by the
 *  homebrew-overrides toggle in Sources. */
function shadowToReplaceOverlay(raw: ParsedRulesElement): HomebrewEntryDraft {
  return {
    name: `Replaces ${raw.name}`,
    category: 'overlay',
    level: null, tier: null, keywords: [],
    actionType: null, powerUsage: null, powerType: null, attackType: null,
    className: null, displayText: null, magicItemType: null, rarity: null,
    itemSlot: null, goldCost: null,
    shortDescription: `Overrides the official ${raw.type || 'element'} "${raw.name}" with this pack's version.`,
    printPrereqs: null,
    flavor: raw.flavor,
    fields: {
      ...raw.specifics,
      '_Overlay Target': raw.internalId,
      '_Overlay Kind': 'replace',
      '_Replaces Name': raw.name,
      ...(raw.type ? { '_Replaces Type': raw.type } : {}),
    },
    description: raw.description,
    rulesText: null,
    // Empty rules are MEANINGFUL for replace (inert the official element's
    // rules) — always include them.
    rules: raw.rules,
    sourceInternalId: raw.internalId,
    ...(raw.sourceXml ? { sourceXml: raw.sourceXml } : {}),
  };
}
function overlayToHomebrewEntry(raw: ParsedRulesElement): HomebrewEntryDraft {
  const kind = raw.overlayKind ?? 'append';
  return {
    name: `${OVERLAY_VERB[kind] ?? 'Modifies'} ${raw.overlayTargetId}`,
    category: 'overlay',
    level: null, tier: null, keywords: [],
    actionType: null, powerUsage: null, powerType: null, attackType: null,
    className: null, displayText: null, magicItemType: null, rarity: null,
    itemSlot: null, goldCost: null, shortDescription: null, printPrereqs: null,
    flavor: null,
    fields: {
      ...raw.specifics,
      // The categories an AppendNodes adds to its target (a class id on a skill: "this is a class skill").
      ...(raw.categoryRefs?.length ? { '_Overlay Category': raw.categoryRefs.join(',') } : {}),
      '_Overlay Target': raw.overlayTargetId!,
      '_Overlay Kind': kind,
    },
    description: '',
    rulesText: null,
    ...(raw.rules.length ? { rules: raw.rules } : {}),
    sourceInternalId: raw.overlayTargetId,
    ...(raw.sourceXml ? { sourceXml: raw.sourceXml } : {}),
  };
}

/** Convert one parsed RulesElement into a homebrew entry draft. Pure. */
export function rawToHomebrewEntry(raw: ParsedRulesElement): HomebrewEntryDraft {
  if (raw.overlayTargetId) return overlayToHomebrewEntry(raw);
  const s = raw.specifics;
  const category = mapElementTypeToCategory(raw.type);
  const level = intOrNull(s['Level']);
  const keywords = (s['Keywords'] ?? s['Keyword'] ?? '')
    .split(',').map(k => k.trim()).filter(Boolean);

  // Keep the ORIGINAL element type visible for components ("Class Feature",
  // "Build") — the pack page shows it so imports stay organized.
  const fields: Record<string, string> = { ...s };
  if (category === 'component' && raw.type) fields['Element Type'] = raw.type;
  // 0.8.342 (a user's Scythe and Shroud): a hybrid half files under 'class' but is only ever picked as a hybrid's half.
  if (category === 'class' && /^hybrid class$/i.test(raw.type ?? '')) fields['Element Type'] = 'Hybrid Class';
  // 0.8.349 (p3tmNC7vh9SnjbH2VKCO): a `type="Weapon"` element is a MUNDANE weapon (the base a magic weapon
  // goes on) — keep the element type so the bridge lists it as one (utils/homebrewWeapon.ts).
  if (category === 'item' && /^weapon$/i.test(raw.type ?? '')) fields['Element Type'] = 'Weapon';
  const mundaneWeapon = homebrewMundaneWeapon({ category, magicItemType: null, fields });
  // 0.8.351 (B-HBW2): a `type="Armor"` element with an Armor Type and a bonus is plain ARMOR (or a shield), offered as a
  // base in the Gear step — keep its element type and give it no made-up magic item type, as for a weapon.
  if (category === 'item' && /^armor$/i.test(raw.type ?? '') && homebrewMundaneArmor({ category, magicItemType: null, fields: { ...fields, 'Element Type': 'Armor' } })) {
    fields['Element Type'] = 'Armor';
  }
  const mundaneArmor = fields['Element Type'] === 'Armor';
  if (raw.source) fields['_Source'] = raw.source;
  // The MACHINE prerequisite (`<Prereqs>`) is usually a list of internal ids —
  // "ID_SAMPLE_RACE_1" — while `<print-prereqs>` is the English the player
  // reads. Only the printed one survived import, so an element carrying both
  // lost the ids entirely and the prerequisite evaluator had nothing to
  // resolve within the pack. Keep it beside the printed line.
  if (raw.prereqs) fields['_Prereqs'] = raw.prereqs;
  // 0.8.339 (a user's Forgotten Heroes pack, a user's Soulknife): the `<Category>` ids are how a pack's
  // class features find their options — a feature's `select` names a category, and the option entries carry
  // it. The parsed refs never reached the saved entry, so an imported class offered no choices at all
  // (useBuilderHomebrew.homebrewOptionsInCategory reads `fields.Category`).
  if (raw.categoryRefs?.length && !fields['Category']) fields['Category'] = raw.categoryRefs.join(',');

  return {
    name: raw.name,
    category,
    level,
    tier: s['Tier']?.toLowerCase() ?? tierForLevel(level),
    keywords,
    actionType: s['Action Type'] ?? null,
    powerUsage: s['Power Usage'] ?? null,
    powerType: s['Power Type'] ?? null,
    attackType: s['Attack Type'] ?? null,
    className: s['Class'] ?? null,
    displayText: s['Display'] ?? null,
    // Mundane weapons/armor/implements carry no Magic Item Type specific, but
    // the equipment pickers' type filters key off this field for homebrew
    // items (official mundane gear matches via its DB category instead) —
    // derive it from the element type so imported gear shows in slot browse.
    // 0.8.349: …except a mundane weapon (dice + group, no Magic Item Type in the file), which the base-weapon
    // picker must see as a plain weapon — the bridge gives it the official weapon row's category instead.
    magicItemType: s['Magic Item Type']
      ?? (mundaneWeapon || mundaneArmor ? null
        : /^weapon$/i.test(raw.type) ? 'Weapon'
        : /^armor$/i.test(raw.type) ? 'Armor'
        : /^(implement|superior implement)$/i.test(raw.type) ? 'Implement'
        : null),
    rarity: s['Rarity'] ?? null,
    itemSlot: s['Item Slot'] ?? null,
    goldCost: intOrNull(s['Gold']),
    shortDescription: s['Short Description'] ?? null,
    printPrereqs: raw.printPrereqs ?? raw.prereqs ?? null,
    flavor: raw.flavor,
    fields,
    description: raw.description,
    rulesText: null,
    // Firestore rejects explicit `undefined` values — include the key only
    // when there are rules.
    ...(raw.rules.length ? { rules: raw.rules } : {}),
    sourceInternalId: raw.internalId,
    ...(raw.sourceXml ? { sourceXml: raw.sourceXml } : {}),
    ...(raw.visibilityChoice ? { visibilityChoice: raw.visibilityChoice } : {}),
  };
}

// ── Conflict analysis (pure given the id sets) ──────────────────────────────

export interface PartImportPlanItem {
  draft: HomebrewEntryDraft;
  /** 0.8.336: 'skipped-official' — a copy of an official element in a file with more such copies than the override
   *  allowance; shown in the review, never imported. */
  status: 'new' | 'shadows-official' | 'duplicate-in-file' | 'collides-with-pack' | 'skipped-official';
  /** AppendNodes overlays modify an official element rather than defining one. */
  kind?: 'overlay';
}

/**
 * Abuse guardrails — refuse imports that look like official game data rather
 * than homebrew. A ripped base-data file matches official internal-ids almost
 * wholesale; genuine homebrew is mostly new ids with at most a few
 * deliberate overrides (fix-file style). Returns an error string to show the
 * user, or null when the import may proceed.
 */
// 0.8.339: 500 refused a user's 661-element Forgotten Heroes pack and other CBLoader index files; a pack is a
// Firestore document per element, so the cap is about review-page sanity, not storage.
// 0.8.342: 1500 → 3000 once the import wrote in batches (saveHomebrewEntriesBulk) — the per-element writes, not the
// count, were what made big files fail. Ripped game data stays refused by the "mostly official content" rule below.
export const MAX_PART_ELEMENTS = 3000;
export const MAX_SHADOWED_ELEMENTS = 20;

export function checkImportGuardrails(totalElements: number, shadowedCount: number): string | null {
  if (totalElements > MAX_PART_ELEMENTS) {
    return `This file has ${totalElements} elements — that's the size of a game data file, not a homebrew pack. Split your homebrew into a smaller .part file (up to ${MAX_PART_ELEMENTS} elements).`;
  }
  // 0.8.336 (Discord — the Zeitgeist campaign pack: 365 elements, 144 of them official ids): a campaign
  // conversion bundles copies of the official elements it touches beside two hundred of its own, which is not a ripped
  // data file. Only a file that is MOSTLY official content is refused now; a file with many official copies but more
  // homebrew than copies imports its own elements and leaves the official copies out (`buildImportPlan`
  // 'skipped-official'), since the compendium already has them.
  if (totalElements >= 10 && shadowedCount / totalElements > 0.5) {
    return `Most of this file (${shadowedCount} of ${totalElements} elements) matches official D&D 4e data that's already in the compendium. Uploads are for your own homebrew — remove the official content and try again.`;
  }
  return null;
}

/** 0.8.336: with more official copies than the override allowance (`MAX_SHADOWED_ELEMENTS`), the copies are left out
 *  rather than imported as overrides — a campaign pack's copies of official elements, not deliberate fixes. */
export function officialCopiesSkipped(shadowedCount: number): boolean {
  return shadowedCount > MAX_SHADOWED_ELEMENTS;
}

/**
 * Build the import plan: flag elements whose internal-id already exists in
 * official data, in-file duplicates (CBLoader semantics: last definition
 * wins — we keep the LAST and flag the situation), and ids already claimed
 * by one of the user's other packs (`otherPackIds`) — those still import,
 * precedence resolves at load time; the flag is informational.
 */
export function buildImportPlan(
  elements: ParsedRulesElement[],
  officialIds: ReadonlySet<string>,
  otherPackIds?: ReadonlySet<string>,
): PartImportPlanItem[] {
  // Last definition wins for duplicate ids within the file. Overlays are
  // exempt — multiple AppendNodes for one target each append.
  const lastIndexById = new Map<string, number>();
  elements.forEach((el, i) => {
    if (!el.overlayTargetId) lastIndexById.set(el.internalId, i);
  });
  // 0.8.336: more official copies than the override allowance — they are copies, not fixes, and are left out.
  const shadowed = elements.filter((el, i) => !el.overlayTargetId && lastIndexById.get(el.internalId) === i && officialIds.has(el.internalId)).length;
  const skipCopies = officialCopiesSkipped(shadowed);

  return elements.map((el, i) => {
    const draft = rawToHomebrewEntry(el);
    if (el.overlayTargetId) {
      // Overlays target official ids by design — never shadow/duplicate flags.
      return { draft, status: 'new' as const, kind: 'overlay' as const };
    }
    let status: PartImportPlanItem['status'] = 'new';
    if (lastIndexById.get(el.internalId) !== i) status = 'duplicate-in-file';
    else if (officialIds.has(el.internalId)) {
      if (skipCopies) return { draft, status: 'skipped-official' as const };
      // Re-defined official element → replace overlay (multi-pass override).
      return { draft: shadowToReplaceOverlay(el), status: 'shadows-official' as const, kind: 'overlay' as const };
    }
    else if (otherPackIds?.has(el.internalId)) status = 'collides-with-pack';
    return { draft, status };
  });
}
