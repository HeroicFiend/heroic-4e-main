/**
 * 0.8.351 (H-GIFT2, decision 20): the server's half of the DM-only homebrew lock.
 *
 * firestore.rules enforces an entry's resolved `visibility` on client reads, but the server reads through the admin
 * SDK, which the rules do not see. Two routes touch homebrew:
 *  - the homebrew entry share page (/homebrew/:pack/entry/:entry, routes/entryShare.ts) puts the entry's name and
 *    text in the page title and the link preview — a DM-only entry must read as unknown there;
 *  - the join route (routes/campaigns.ts) adds the joining player; when the campaign reveals its DM's hidden homebrew
 *    the player needs a reader document on those packs (packages/shared/src/homebrewReaders.ts) at once, not at the
 *    DM's next visit to the campaign page.
 */
import { computeHiddenReaders, type HiddenReaderGrant } from '@heroic4e/shared';

/** True when an entry document must not be shown to the public (a DM-only entry; a pre-backfill item that follows a
 *  hiding pack default counts too). */
export function entryHiddenFromPublic(
  entry: { category?: unknown; visibility?: unknown; visibilityChoice?: unknown },
  pack: { hiddenFromPlayers?: unknown } | null | undefined,
): boolean {
  if (entry.visibility === 'dm') return true;
  if (entry.visibility === 'players') return false;
  // Not stamped yet: the 0.8.349 choice (or none) and the pack's items default decide.
  const choice = entry.visibilityChoice ?? entry.visibility;
  if (choice === 'dm') return true;
  if (choice === 'players') return false;
  return entry.category === 'item' && pack?.hiddenFromPlayers === true;
}

/** Merge a fresh grant into an existing reader document's data (the join route only ever widens). */
export function mergeReaderGrant(existing: Partial<HiddenReaderGrant> | null | undefined, add: HiddenReaderGrant): HiddenReaderGrant {
  const all = existing?.all === true || add.all;
  const entryIds = all ? [] : [...new Set([...(existing?.entryIds ?? []), ...add.entryIds])].sort();
  const campaignIds = [...new Set([...(existing?.campaignIds ?? []), ...add.campaignIds])].sort();
  return { all, entryIds, campaignIds };
}

type Firestore = import('firebase-admin').firestore.Firestore;

/**
 * The reader documents a player who just joined `campaignId` needs on its DM's packs. Writes nothing when the
 * campaign reveals nothing. Never throws (a failure only delays the grant to the DM's next campaign-page visit).
 * Returns the number of reader documents written.
 *
 * 0.8.353 (V-PERM-C, item 7 — O-OPS-A's find): the catch swallowed EVERY error, so a missing function (a stale shared
 * build without `computeHiddenReaders`, the way the 0.8.351 worktrees ran) read exactly like "this campaign reveals
 * nothing". The join still never fails on it, but the error now reaches `onError` (the route logs it and tells the DM
 * once — `notifyJoinGrantFailure`).
 */
export async function grantJoinReaders(
  db: Firestore,
  serverTimestamp: () => unknown,
  campaignId: string,
  campaign: { dmUid?: string; settings?: { allowedPackIds?: string[]; revealHomebrew?: { all?: boolean; packIds?: string[]; entryIds?: string[] } } },
  uid: string,
  onError?: (err: unknown) => void,
): Promise<number> {
  try {
    const reveal = campaign.settings?.revealHomebrew;
    const dmUid = campaign.dmUid;
    if (!dmUid || !reveal || (!reveal.all && !(reveal.packIds?.length) && !(reveal.entryIds?.length))) return 0;
    const own = await db.collection('homebrewPacks').where('ownerUid', '==', dmUid).get();
    const ownIds = own.docs.map(d => d.id);
    if (!ownIds.length) return 0;
    const grants = computeHiddenReaders(dmUid, ownIds, [{
      id: campaignId, dmUid,
      allowedPackIds: campaign.settings?.allowedPackIds ?? [],
      revealHomebrew: reveal,
      members: [{ uid, role: 'player' }],
    }], uid);
    let written = 0;
    for (const [packId, byUid] of grants) {
      const g = byUid.get(uid);
      if (!g) continue;
      const ref = db.doc(`homebrewPacks/${packId}/hiddenReaders/${uid}`);
      const prev = await ref.get();
      const next = mergeReaderGrant(prev.exists ? prev.data() as Partial<HiddenReaderGrant> : null, g);
      await ref.set({ ...next, updatedAt: serverTimestamp() });
      written++;
    }
    return written;
  } catch (err) {
    try { onError?.(err); } catch { /* the reporter never breaks the join */ }
    return 0;
  }
}

/** 0.8.353 (V-PERM-C): why the join's homebrew grant failed, in the DM's words. A missing function is a deploy fault
 *  (the server's shared build is older than its code), anything else a passing one. */
export function joinGrantFailureText(err: unknown): { kind: 'missing-function' | 'error'; body: string } {
  const msg = String((err as { message?: unknown } | null)?.message ?? err ?? '');
  const missing = err instanceof TypeError && /is not a function|is not defined|Cannot read properties of undefined/i.test(msg);
  return missing
    ? { kind: 'missing-function', body: 'A player joined, but the server could not open your hidden homebrew to them (a server fault on our side, reported). Open the campaign page once and your screen grants it.' }
    : { kind: 'error', body: 'A player joined, but the server could not open your hidden homebrew to them just now. Open the campaign page once and your screen grants it.' };
}

/**
 * 0.8.353 (V-PERM-C): tell the campaign's DM ONCE that a join's homebrew grant failed — one in-app notification per
 * campaign (a fixed document id, created only if absent), so a run of joins against a broken deploy is one line in the
 * DM's bell, not one per player. Never throws.
 */
export async function notifyJoinGrantFailure(
  db: Firestore, serverTimestamp: () => unknown, dmUid: string, campaignId: string, campaignName: string | null | undefined, err: unknown,
): Promise<boolean> {
  try {
    const { kind, body } = joinGrantFailureText(err);
    await db.doc(`users/${dmUid}/notifications/join-grant-failed-${campaignId}`).create({
      type: 'homebrew-pack',
      title: `Hidden homebrew not opened to a new player in ${campaignName || 'your campaign'}`,
      body,
      link: `/campaign/${campaignId}`,
      read: false,
      kind,
      createdAt: serverTimestamp(),
    });
    return true;
  } catch {
    return false;   // already told (the document exists), or the write failed — the log line still has it
  }
}
