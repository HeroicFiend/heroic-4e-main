/**
 * Authoring overlays from the UI.
 *
 * A user ("STOP ICE!"), Discord #homebrew-workshop: "I would like the
 * option to have a personal over-ride of ones the compendium has: I have
 * basically adjustments to classes like adding a feature to the Warlord that
 * gives them martial practices. And a full rewrite of the Monk class so that
 * it is considered martial."
 *
 * Both already exist as data — a .part import turns a full re-definition
 * under an official id into a REPLACE overlay and an `<AppendNodes>`
 * directive into an APPEND one (utils/partFile.ts). What was missing was a
 * way to make one WITHOUT writing CBLoader XML. These helpers build exactly
 * the same drafts partFile builds, from a compendium entry instead of a
 * parsed .part element, so one resolution path serves both and nothing in
 * homebrewResolve.ts had to learn a second shape.
 *
 * The bookkeeping keys (`_Overlay Target`, `_Overlay Kind`) and
 * `sourceInternalId` are the contract — `registerOverlayEntries` indexes on
 * them. Keep them in step with partFile.ts.
 */

import type { HomebrewEntry, RuleNode } from '@heroic4e/shared';

export type HomebrewEntryDraft = Omit<HomebrewEntry, 'createdAt' | 'updatedAt'>;

export type OverlayKind = 'append' | 'remove' | 'delete' | 'obsolete' | 'replace';

/** What we need off a compendium entry (plus its interpreter bundle row). */
export interface OverlaySource {
  /** The OFFICIAL internal id — the overlay's target. */
  internalId: string;
  name: string;
  /** "Class", "Feat", "Power"… from the bundle row, or the entry category. */
  elementType?: string | null;
  /** The official rule nodes, for a replace overlay's starting point. */
  rules?: RuleNode[] | null;
  /** The official specifics (Role, Power Source, Hit, Effect…). */
  specifics?: Record<string, string> | null;
  description?: string | null;
  flavor?: string | null;
}

const OVERLAY_VERB: Record<OverlayKind, string> = {
  append: 'Modifies', remove: 'Removes from', delete: 'Deletes',
  obsolete: 'Obsoletes', replace: 'Replaces',
};

/** Bookkeeping keys never merge into the target's own specifics. */
function stripBookkeeping(specifics: Record<string, string> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(specifics ?? {})) {
    if (!k.startsWith('_')) out[k] = v;
  }
  return out;
}

function emptyDraftShell(): Omit<HomebrewEntryDraft, 'name' | 'fields' | 'description' | 'sourceInternalId'> {
  return {
    category: 'overlay',
    level: null, tier: null, keywords: [],
    actionType: null, powerUsage: null, powerType: null, attackType: null,
    className: null, displayText: null, magicItemType: null, rarity: null,
    itemSlot: null, goldCost: null, shortDescription: null, printPrereqs: null,
    flavor: null, rulesText: null,
  };
}

/**
 * "Override in my pack…": a REPLACE overlay pre-filled with the official
 * text, specifics and rules, ready to edit.
 *
 * Pre-filling is the point. An empty replace overlay would inert the
 * official element (empty rules are MEANINGFUL for replace), so a user who
 * only wanted to change the Monk's power source to Martial would have
 * silently deleted the whole class.
 */
export function replaceOverlayDraft(src: OverlaySource): HomebrewEntryDraft {
  const type = src.elementType || 'element';
  return {
    ...emptyDraftShell(),
    name: `Replaces ${src.name}`,
    shortDescription: `Overrides the official ${type} "${src.name}" with this pack's version.`,
    flavor: src.flavor ?? null,
    fields: {
      ...stripBookkeeping(src.specifics),
      '_Overlay Target': src.internalId,
      '_Overlay Kind': 'replace',
      '_Replaces Name': src.name,
      ...(src.elementType ? { '_Replaces Type': src.elementType } : {}),
    },
    description: src.description ?? '',
    // Always present, even when empty — see the note above.
    rules: [...(src.rules ?? [])],
    sourceInternalId: src.internalId,
  };
}

/**
 * "Add to this entry…": an APPEND overlay. Additive, so it starts EMPTY —
 * whatever the user authors in the rule editor is what gets added on top of
 * the official element. A user's Warlord case is one `grant` node.
 */
export function appendOverlayDraft(
  src: OverlaySource,
  seed?: { rules?: RuleNode[]; specifics?: Record<string, string> },
): HomebrewEntryDraft {
  const type = src.elementType || 'element';
  return {
    ...emptyDraftShell(),
    name: `Modifies ${src.name}`,
    shortDescription: `Adds to the official ${type} "${src.name}" — the official version stays, this rides on top.`,
    fields: {
      ...stripBookkeeping(seed?.specifics),
      '_Overlay Target': src.internalId,
      '_Overlay Kind': 'append',
      '_Replaces Name': src.name,
      ...(src.elementType ? { '_Replaces Type': src.elementType } : {}),
    },
    description: '',
    ...(seed?.rules?.length ? { rules: [...seed.rules] } : {}),
    sourceInternalId: src.internalId,
  };
}

// ── Reading overlays back (the pack list) ────────────────────

export interface OverlayInfo {
  kind: OverlayKind;
  /** The official internal id this overlay targets. */
  targetId: string;
  /** The official element's name, when the authoring side recorded it. */
  targetName: string | null;
  targetType: string | null;
}

type Overlayish = Pick<HomebrewEntry, 'category' | 'fields'> & { sourceInternalId?: string | null };

export function isOverlayEntry(entry: Overlayish | null | undefined): boolean {
  return !!entry && entry.category === 'overlay'
    && !!(entry.fields?.['_Overlay Target'] || entry.sourceInternalId);
}

const KNOWN_KINDS: OverlayKind[] = ['append', 'remove', 'delete', 'obsolete', 'replace'];

export function overlayInfo(entry: Overlayish | null | undefined): OverlayInfo | null {
  if (!isOverlayEntry(entry)) return null;
  const fields = entry!.fields ?? {};
  const rawKind = (fields['_Overlay Kind'] ?? 'append').toLowerCase() as OverlayKind;
  return {
    // An unknown kind reads as 'append': additive is the safe default, and
    // it is what partFile falls back to on an untyped directive.
    kind: KNOWN_KINDS.includes(rawKind) ? rawKind : 'append',
    targetId: fields['_Overlay Target'] || entry!.sourceInternalId || '',
    targetName: fields['_Replaces Name'] || null,
    targetType: fields['_Replaces Type'] || null,
  };
}

/**
 * One line for the pack editor's entry list: what this overlay does, and to
 * what. Falls back to the internal id when the overlay came from a .part
 * import that never recorded the official name.
 */
export function describeOverlay(entry: Overlayish | null | undefined): string | null {
  const info = overlayInfo(entry);
  if (!info) return null;
  const verb = OVERLAY_VERB[info.kind];
  const target = info.targetName || info.targetId || 'an official element';
  return info.targetType ? `${verb} ${target} (${info.targetType})` : `${verb} ${target}`;
}

/** Destructive overlays need the Sources "Homebrew overrides" toggle on. */
export function isDestructiveOverlay(entry: Overlayish | null | undefined): boolean {
  const kind = overlayInfo(entry)?.kind;
  return kind === 'replace' || kind === 'remove' || kind === 'delete' || kind === 'obsolete';
}
