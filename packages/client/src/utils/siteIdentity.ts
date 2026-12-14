/**
 * Who runs the site, as the client reads it: meta/site { ownerUid, adminUids, qaViewerUids } (written only with the
 * Admin SDK — scripts/set-site-identity.mjs). The same document decides in firestore.rules (isOwner, isQaViewer) and
 * in the API's admin routes, so the owner controls a page shows match what the rules will allow. Display only: the
 * rules stay the authority.
 *
 * A missing or unreadable document means nobody is the site owner.
 */
export interface SiteIdentity {
  ownerUid: string | null;
  qaViewerUids: string[];
}

export const NO_SITE_IDENTITY: SiteIdentity = Object.freeze({ ownerUid: null, qaViewerUids: [] }) as SiteIdentity;

/** Read meta/site's data defensively (any field may be missing or the wrong type). */
export function parseSiteIdentity(data: unknown): SiteIdentity {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const ownerUid = typeof d.ownerUid === 'string' && d.ownerUid ? d.ownerUid : null;
  const qaViewerUids = Array.isArray(d.qaViewerUids)
    ? d.qaViewerUids.filter((x): x is string => typeof x === 'string' && x.length > 0)
    : [];
  return { ownerUid, qaViewerUids };
}

/** Is this signed-in uid the site owner? Never for a signed-out visitor or an unknown owner. */
export function isSiteOwnerUid(identity: SiteIdentity | null, uid: string | null | undefined): boolean {
  return !!uid && !!identity?.ownerUid && identity.ownerUid === uid;
}

/** Is this uid one of the read-only QA viewers? */
export function isQaViewerUid(identity: SiteIdentity | null, uid: string | null | undefined): boolean {
  return !!uid && !!identity && identity.qaViewerUids.includes(uid);
}
