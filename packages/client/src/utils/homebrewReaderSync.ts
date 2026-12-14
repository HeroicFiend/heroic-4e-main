/**
 * 0.8.351 (H-GIFT2, decision 20): the pack owner's client keeps its packs' reader documents
 * (`homebrewPacks/{pack}/hiddenReaders/{uid}`) in step with the campaigns the owner runs — who is a co-DM, who plays,
 * what each campaign's "Hidden homebrew" setting reveals. The grant rule itself is
 * packages/shared/src/homebrewReaders.ts; firestore.rules reads the documents.
 *
 * When it runs: the campaign dashboard of a campaign the viewer runs (on open, after a reveal change, after a role
 * change or a kick), and after the owner hides an entry. A new member's grant is also written by the server's join
 * route, so a player who joins a revealing campaign can read at once.
 *
 * Only packs that hide something (or already have readers) are touched, so a DM without hidden homebrew pays one
 * pack listing and one campaign listing per sync. Never throws; returns what it did.
 */
import { computeHiddenReaders, diffHiddenReaders, runsCampaign, type ReaderCampaign } from '@heroic4e/shared';
import type { FirestoreHomebrewPack } from '@heroic4e/shared';

export interface ReaderSyncResult { packs: number; writes: number; deletes: number; error?: string }

let inFlight: Promise<ReaderSyncResult> | null = null;
let again = false;

/** A pack worth syncing: it hides something, or it may still hold readers from when it did. */
export function packNeedsReaderSync(pack: Pick<FirestoreHomebrewPack, 'hiddenEntryCount' | 'hiddenFromPlayers'>): boolean {
  return pack.hiddenFromPlayers === true || pack.hiddenEntryCount === undefined || (pack.hiddenEntryCount ?? 0) > 0;
}

export function syncHiddenReaders(ownerUid: string): Promise<ReaderSyncResult> {
  if (inFlight) { again = true; return inFlight; }
  inFlight = (async () => {
    let last: ReaderSyncResult = { packs: 0, writes: 0, deletes: 0 };
    do {
      again = false;
      last = await syncOnce(ownerUid);
    } while (again);
    return last;
  })().finally(() => { inFlight = null; });
  return inFlight;
}

async function syncOnce(ownerUid: string): Promise<ReaderSyncResult> {
  const out: ReaderSyncResult = { packs: 0, writes: 0, deletes: 0 };
  try {
    const [{ listMyPacks, listHiddenReaders, applyHiddenReaders, forgetEntryReadPlans }, { listMyCampaigns, getCampaignMembers, getMyMember }] =
      await Promise.all([import('../firebaseHomebrew.js'), import('../firebaseCampaigns.js')]);
    const packs = (await listMyPacks(ownerUid)).filter(packNeedsReaderSync);
    if (!packs.length) return out;
    const camps = await listMyCampaigns(ownerUid);
    const readerCampaigns: ReaderCampaign[] = [];
    for (const c of camps) {
      // Only the campaigns the owner runs count; their member rows give the co-DMs.
      if (c.dmUid !== ownerUid) {
        const mine = await getMyMember(c.id, ownerUid).catch(() => null);
        if (mine?.role !== 'dm' && mine?.role !== 'co-dm') continue;
      }
      let members: Array<{ uid: string; role?: string | null }> = [];
      try {
        members = (await getCampaignMembers(c.id)).map(m => ({ uid: m.uid, role: m.role }));
      } catch { /* rows unreadable — the memberUids below still count as players */ }
      const rowUids = new Set(members.map(m => m.uid));
      for (const uid of c.memberUids ?? []) if (!rowUids.has(uid)) members.push({ uid, role: 'player' });
      // A member row left behind by a kick (not in memberUids) is not a member.
      const inCampaign = new Set(c.memberUids ?? []);
      members = members.filter(m => inCampaign.has(m.uid) || m.uid === c.dmUid);
      const rc: ReaderCampaign = {
        id: c.id, dmUid: c.dmUid,
        allowedPackIds: c.settings?.allowedPackIds ?? [],
        revealHomebrew: c.settings?.revealHomebrew ?? null,
        members,
      };
      if (runsCampaign(rc, ownerUid)) readerCampaigns.push(rc);
    }
    const desired = computeHiddenReaders(ownerUid, packs.map(p => p.id), readerCampaigns);
    for (const p of packs) {
      const existing = await listHiddenReaders(p.id);
      const { writes, deletes } = diffHiddenReaders(existing, desired.get(p.id));
      if (!writes.length && !deletes.length) continue;
      await applyHiddenReaders(p.id, writes, deletes);
      out.packs++;
      out.writes += writes.length;
      out.deletes += deletes.length;
    }
    forgetEntryReadPlans();
    return out;
  } catch (e) {
    console.warn('[homebrew] could not sync hidden readers', e);
    return { ...out, error: e instanceof Error ? e.message : String(e) };
  }
}
