/**
 * 0.8.349 (NdH8swQOtLS0NNu8FLss — "hide a homebrew item from players and not DMs … in either the item,
 * homebrew pack, or campaign … an override for campaign … gift players with an item they cannot see").
 *
 * Who sees a homebrew ITEM in the item browsers (the builder's Gear step, the sheet's add-item search, the compendium's
 * homebrew lists, a pack's own page). Store-free on purpose: the unit tests exercise this module, and the stateful
 * half (which campaigns the viewer runs or plays in, which gifts they hold) is composables/useHomebrewVisibility.ts.
 *
 * The rule:
 *  - an item is DM-only when its entry says `visibility: 'dm'`, or says nothing and its pack is `hiddenFromPlayers`;
 *    every other entry (and every non-item entry) is for everyone who can read the pack;
 *  - a DM-only item shows to the pack's owner; to the DM or a co-DM of a campaign the pack is attached to (or whose
 *    DM owns the pack); to a member of a campaign that reveals it (all its hidden items, the pack, or the entry);
 *    and to a player one of whose characters was given it (an accepted gift).
 *
 * 0.8.351 (H-GIFT2): any entry kind can be DM only, and it is a LOCK as well as a display filter — the entry's resolved
 * `visibility` field is enforced by firestore.rules on reads, and the readers the owner's campaigns let in hold a
 * `homebrewPacks/{pack}/hiddenReaders/{uid}` document (utils/homebrewReaders.ts). This module stays the display side:
 * the owner still loads every entry, and the pickers decide what to list.
 */
import type { HomebrewEntryVisibility } from '@heroic4e/shared';

export interface HomebrewVisibilityContext {
  viewerUid: string | null;
  /** Packs attached to a campaign the viewer runs (DM or co-DM). */
  dmPackIds: ReadonlySet<string>;
  /** Owners of packs the viewer may see in full: the DMs of the campaigns the viewer co-runs. */
  dmOwnerUids: ReadonlySet<string>;
  /** Packs whose DM-only items a campaign the viewer belongs to reveals. */
  revealedPackIds: ReadonlySet<string>;
  /** Pack owners whose DM-only items a campaign the viewer belongs to reveals ("reveal all" — the DM's own packs). */
  revealedOwnerUids: ReadonlySet<string>;
  /** Single entries a campaign reveals, and entries given to the viewer's characters (`homebrew:<pack>:<entry>`). */
  revealedEntryIds: ReadonlySet<string>;
}

export function emptyVisibilityContext(viewerUid: string | null = null): HomebrewVisibilityContext {
  return {
    viewerUid,
    dmPackIds: new Set(), dmOwnerUids: new Set(),
    revealedPackIds: new Set(), revealedOwnerUids: new Set(), revealedEntryIds: new Set(),
  };
}

/** 0.8.351 (H-GIFT2): the pack's default ("Hide this pack's items from players") covers ITEMS only — a pack-wide
 *  default that also hid races, classes or powers would hide character options nobody asked to hide. Any other kind
 *  is hidden by its own setting. */
export function packDefaultHides(category: string | null | undefined, pack?: { hiddenFromPlayers?: boolean | null } | null): boolean {
  return category === 'item' && pack?.hiddenFromPlayers === true;
}

type VisibilityFields = {
  category?: string | null;
  visibility?: HomebrewEntryVisibility | string | null;
  visibilityChoice?: HomebrewEntryVisibility | string | null;
};

/** True when the entry carries the 0.8.351 model (the editor's choice in `visibilityChoice`, the resolved value in
 *  `visibility`). A 0.8.349–0.8.350 entry kept the choice itself in `visibility`, null meaning "pack default". */
export function hasVisibilityChoiceField(entry: VisibilityFields): boolean {
  return Object.prototype.hasOwnProperty.call(entry, 'visibilityChoice') && entry.visibilityChoice !== undefined;
}

/** The editor's choice: 'players', 'dm', or null (follow the pack's default). Reads both the 0.8.351 field and the
 *  0.8.349 one. */
export function entryVisibilityChoice(entry: VisibilityFields): HomebrewEntryVisibility | null {
  const raw = hasVisibilityChoiceField(entry) ? entry.visibilityChoice : entry.visibility;
  return raw === 'dm' || raw === 'players' ? raw : null;
}

/** The value the rules enforce, from a choice, the entry's kind and its pack's default. */
export function resolveEntryVisibility(
  choice: HomebrewEntryVisibility | string | null | undefined,
  category: string | null | undefined,
  pack?: { hiddenFromPlayers?: boolean | null } | null,
): HomebrewEntryVisibility {
  if (choice === 'dm') return 'dm';
  if (choice === 'players') return 'players';
  return packDefaultHides(category, pack) ? 'dm' : 'players';
}

/** The fields an entry write carries: the resolved `visibility` and the editor's `visibilityChoice`. */
export function visibilityWriteFields(
  choice: HomebrewEntryVisibility | string | null | undefined,
  category: string | null | undefined,
  pack?: { hiddenFromPlayers?: boolean | null } | null,
): { visibility: HomebrewEntryVisibility; visibilityChoice: HomebrewEntryVisibility | null } {
  const c = choice === 'dm' || choice === 'players' ? choice : null;
  return { visibility: resolveEntryVisibility(c, category, pack), visibilityChoice: c };
}

/**
 * Is the entry DM only? Any kind (0.8.351; items only before). With the pack in hand the choice and the pack's default
 * decide; without it (a reader who cannot see the pack document) the stored, resolved `visibility` does.
 */
export function entryIsDmOnly(entry: VisibilityFields, pack?: { hiddenFromPlayers?: boolean | null } | null): boolean {
  if (hasVisibilityChoiceField(entry) && !pack) return entry.visibility === 'dm';
  return resolveEntryVisibility(entryVisibilityChoice(entry), entry.category, pack) === 'dm';
}

/** The effective setting the editor shows: what the entry says, else what the pack's default makes it. */
export function effectiveVisibility(entry: VisibilityFields, pack?: { hiddenFromPlayers?: boolean | null } | null): HomebrewEntryVisibility {
  return entryIsDmOnly(entry, pack) ? 'dm' : 'players';
}

/** The owner's heal: the write an entry needs when its stored fields disagree with what its choice and the pack's
 *  default resolve to (a 0.8.349 entry, an entry an older client wrote, a pack default that changed). null = in step. */
export function visibilityHealFor(
  entry: VisibilityFields,
  pack?: { hiddenFromPlayers?: boolean | null } | null,
): { visibility: HomebrewEntryVisibility; visibilityChoice: HomebrewEntryVisibility | null } | null {
  const want = visibilityWriteFields(entryVisibilityChoice(entry), entry.category, pack);
  const haveChoice = hasVisibilityChoiceField(entry) ? (entry.visibilityChoice ?? null) : undefined;
  if (entry.visibility === want.visibility && haveChoice === want.visibilityChoice) return null;
  return want;
}

export interface VisibilityTarget {
  packId: string;
  entryId: string;
  /** The pack's owner, when known (an unreadable pack doc leaves it unknown). */
  ownerUid?: string | null;
  dmOnly: boolean;
}

export function canViewHomebrewEntry(target: VisibilityTarget, ctx: HomebrewVisibilityContext): boolean {
  if (!target.dmOnly) return true;
  const uid = ctx.viewerUid;
  if (uid && target.ownerUid && target.ownerUid === uid) return true;
  if (ctx.dmPackIds.has(target.packId)) return true;
  if (target.ownerUid && ctx.dmOwnerUids.has(target.ownerUid)) return true;
  if (ctx.revealedPackIds.has(target.packId)) return true;
  if (target.ownerUid && ctx.revealedOwnerUids.has(target.ownerUid)) return true;
  return ctx.revealedEntryIds.has(`homebrew:${target.packId}:${target.entryId}`);
}

/** A ListItem the homebrew bridge built (`homebrew:<pack>:<entry>` id, `dmOnly` / `packOwnerUid` stamped at load). */
export function canViewHomebrewListItem(
  item: { internalId?: unknown; id?: unknown; dmOnly?: boolean; packOwnerUid?: string | null },
  ctx: HomebrewVisibilityContext,
): boolean {
  if (!item.dmOnly) return true;
  const raw = typeof item.internalId === 'string' ? item.internalId : typeof item.id === 'string' ? item.id : '';
  const m = /^homebrew:([^:]+):(.+)$/.exec(raw.split('#')[0]);
  if (!m) return true;
  return canViewHomebrewEntry({ packId: m[1], entryId: m[2], ownerUid: item.packOwnerUid ?? null, dmOnly: true }, ctx);
}

export interface VisibilityCampaign {
  id: string;
  dmUid: string;
  /** The viewer's role there ('dm' | 'co-dm' | 'player' | 'spectator'); the owner is 'dm' whatever the row says. */
  myRole: string | null;
  settings?: {
    allowedPackIds?: readonly string[] | null;
    revealHomebrew?: { all?: boolean; packIds?: readonly string[]; entryIds?: readonly string[] } | null;
  } | null;
}

/** The context for a viewer from the campaigns they belong to and the items given to their characters. */
export function visibilityContextFrom(
  viewerUid: string | null,
  campaigns: readonly VisibilityCampaign[],
  giftedEntryIds: Iterable<string> = [],
): HomebrewVisibilityContext {
  const ctx = {
    viewerUid,
    dmPackIds: new Set<string>(), dmOwnerUids: new Set<string>(),
    revealedPackIds: new Set<string>(), revealedOwnerUids: new Set<string>(), revealedEntryIds: new Set<string>(),
  };
  for (const c of campaigns) {
    const attached = (c.settings?.allowedPackIds ?? []).filter((x): x is string => typeof x === 'string');
    const runs = !!viewerUid && (c.dmUid === viewerUid || c.myRole === 'dm' || c.myRole === 'co-dm');
    if (runs) {
      for (const p of attached) ctx.dmPackIds.add(p);
      if (c.dmUid) ctx.dmOwnerUids.add(c.dmUid);
      continue;
    }
    const reveal = c.settings?.revealHomebrew;
    if (!reveal) continue;
    if (reveal.all) {
      for (const p of attached) ctx.revealedPackIds.add(p);
      if (c.dmUid) ctx.revealedOwnerUids.add(c.dmUid);
    }
    for (const p of reveal.packIds ?? []) if (typeof p === 'string') ctx.revealedPackIds.add(p);
    for (const e of reveal.entryIds ?? []) if (typeof e === 'string') ctx.revealedEntryIds.add(e.split('#')[0]);
  }
  for (const g of giftedEntryIds) ctx.revealedEntryIds.add(g.split('#')[0]);
  return ctx;
}
