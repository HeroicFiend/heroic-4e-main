/**
 * 0.8.351 (H-GIFT2, decision 20): who may READ a pack's DM-only entries besides its owner.
 *
 * firestore.rules refuses a DM-only entry (`visibility: 'dm'`) to everyone but the pack's owner and the holders of a
 * reader document, `homebrewPacks/{packId}/hiddenReaders/{uid}`: `all: true` opens every hidden entry of the pack (a
 * list query works), `entryIds` opens single entries (read one by one). Only the pack's owner writes those documents
 * (the owner's client, from the campaigns the owner runs) — and the server's join route adds the joining player's own
 * one (admin SDK) — so a campaign can only ever open the packs of somebody who runs it.
 *
 * The grants mirror the display rule of 0.8.349 (packages/client/src/utils/homebrewVisibility.ts), restricted to the
 * owner's own packs:
 *  - for each campaign the owner runs (its DM, or a co-DM on their member row): the owner's packs attached to it, plus
 *    ALL the owner's packs when the owner is that campaign's DM ("its packs");
 *  - the campaign's other table runners (its DM and co-DMs) get `all` on its packs;
 *  - its other members get what its `revealHomebrew` setting opens: `all` → `all` on its packs; `packIds` → `all` on
 *    those of the owner's packs; `entryIds` (`homebrew:<pack>:<entry>`) → those entries of the owner's packs.
 * Pure and store-free: the client's sync (packages/client/src/utils/homebrewReaderSync.ts), the server's join route
 * and the unit tests share it.
 */

export interface HiddenReaderGrant {
  all: boolean;
  entryIds: string[];
  campaignIds: string[];
}

export interface ReaderCampaign {
  id: string;
  dmUid: string;
  /** settings.allowedPackIds (empty = every pack allowed; only the owner's DM campaigns then open all the owner's packs). */
  allowedPackIds?: readonly string[] | null;
  revealHomebrew?: { all?: boolean; packIds?: readonly string[] | null; entryIds?: readonly string[] | null } | null;
  /** Every member (memberUids) with the role on their member row ('dm' | 'co-dm' | 'player' | 'spectator'). */
  members: ReadonlyArray<{ uid: string; role?: string | null }>;
}

/** True when `uid` runs this campaign's table (its DM, or a dm/co-dm role on their member row). */
export function runsCampaign(c: Pick<ReaderCampaign, 'dmUid' | 'members'>, uid: string): boolean {
  if (c.dmUid === uid) return true;
  const row = c.members.find(m => m.uid === uid);
  return row?.role === 'dm' || row?.role === 'co-dm';
}

/** The owner's packs a campaign the owner runs "has": the attached ones, and all of them when the owner is its DM. */
export function campaignPacksOf(ownerUid: string, ownPackIds: readonly string[], c: Pick<ReaderCampaign, 'dmUid' | 'allowedPackIds'>): string[] {
  if (c.dmUid === ownerUid) return [...ownPackIds];
  const own = new Set(ownPackIds);
  return (c.allowedPackIds ?? []).filter((p): p is string => typeof p === 'string' && own.has(p));
}

function grantFor(map: Map<string, Map<string, HiddenReaderGrant>>, packId: string, uid: string): HiddenReaderGrant {
  let byUid = map.get(packId);
  if (!byUid) { byUid = new Map(); map.set(packId, byUid); }
  let g = byUid.get(uid);
  if (!g) { g = { all: false, entryIds: [], campaignIds: [] }; byUid.set(uid, g); }
  return g;
}

function addCampaign(g: HiddenReaderGrant, campaignId: string): void {
  if (!g.campaignIds.includes(campaignId)) g.campaignIds.push(campaignId);
}

/**
 * Every reader grant the owner's campaigns call for: packId → uid → grant. Campaigns the owner does not run are
 * ignored (a player's campaign cannot open its DM's packs on the player's say). The owner never gets a grant (the
 * rules let the owner read everything).
 */
export function computeHiddenReaders(
  ownerUid: string,
  ownPackIds: readonly string[],
  campaigns: readonly ReaderCampaign[],
  /** Only grants for this uid (the server's join route). */
  onlyUid?: string,
): Map<string, Map<string, HiddenReaderGrant>> {
  const out = new Map<string, Map<string, HiddenReaderGrant>>();
  const own = new Set(ownPackIds);
  for (const c of campaigns) {
    if (!runsCampaign(c, ownerUid)) continue;
    const packs = campaignPacksOf(ownerUid, ownPackIds, c);
    const reveal = c.revealHomebrew ?? null;
    const revealPacks = (reveal?.packIds ?? []).filter((p): p is string => typeof p === 'string' && own.has(p));
    const revealEntries: Array<[string, string]> = [];
    for (const raw of reveal?.entryIds ?? []) {
      if (typeof raw !== 'string') continue;
      const m = /^homebrew:([^:]+):(.+)$/.exec(raw.split('#')[0]);
      if (m && own.has(m[1])) revealEntries.push([m[1], m[2]]);
    }
    const uids = new Set<string>([c.dmUid, ...c.members.map(m => m.uid)]);
    for (const uid of uids) {
      if (!uid || uid === ownerUid) continue;
      if (onlyUid && uid !== onlyUid) continue;
      if (runsCampaign(c, uid)) {
        for (const p of packs) { const g = grantFor(out, p, uid); g.all = true; addCampaign(g, c.id); }
        continue;
      }
      if (!reveal) continue;
      if (reveal.all) for (const p of packs) { const g = grantFor(out, p, uid); g.all = true; addCampaign(g, c.id); }
      for (const p of revealPacks) { const g = grantFor(out, p, uid); g.all = true; addCampaign(g, c.id); }
      for (const [p, e] of revealEntries) {
        const g = grantFor(out, p, uid);
        if (!g.entryIds.includes(e)) g.entryIds.push(e);
        addCampaign(g, c.id);
      }
    }
  }
  // An `all` grant needs no entry list; keep the documents small and the comparison stable.
  for (const byUid of out.values()) {
    for (const g of byUid.values()) {
      if (g.all) g.entryIds = [];
      g.entryIds.sort();
      g.campaignIds.sort();
    }
  }
  return out;
}

export function sameGrant(a: HiddenReaderGrant | null | undefined, b: HiddenReaderGrant | null | undefined): boolean {
  if (!a || !b) return a === b;
  const norm = (x: readonly string[] | undefined) => [...(x ?? [])].sort().join('\u0001');
  return !!a.all === !!b.all && norm(a.entryIds) === norm(b.entryIds) && norm(a.campaignIds) === norm(b.campaignIds);
}

/** What one pack's reader documents need: the grants to write (new or changed) and the uids whose document goes. */
export function diffHiddenReaders(
  existing: ReadonlyMap<string, HiddenReaderGrant>,
  desired: ReadonlyMap<string, HiddenReaderGrant> | undefined,
): { writes: Array<[string, HiddenReaderGrant]>; deletes: string[] } {
  const want = desired ?? new Map<string, HiddenReaderGrant>();
  const writes: Array<[string, HiddenReaderGrant]> = [];
  const deletes: string[] = [];
  for (const [uid, g] of want) if (!sameGrant(existing.get(uid), g)) writes.push([uid, g]);
  for (const uid of existing.keys()) if (!want.has(uid)) deletes.push(uid);
  return { writes, deletes };
}
