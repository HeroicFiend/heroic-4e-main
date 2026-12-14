/**
 * The site owner's account id, for admin scripts that write in the owner's name (official tracker comments, the
 * site's own homebrew pack).
 *
 * It is not written in any script: it comes from HEROIC4E_SITE_OWNER_UID when that is set, otherwise from Firestore
 * meta/site { ownerUid } — the one document firestore.rules, the API's admin routes and the pages also read
 * (scripts/set-site-identity.mjs writes it).
 */

/**
 * @param {import('firebase-admin').firestore.Firestore} db  an Admin SDK Firestore handle
 * @returns {Promise<string>} the owner's uid; throws with what to do when there is none
 */
export async function siteOwnerUid(db) {
  const fromEnv = String(process.env.HEROIC4E_SITE_OWNER_UID ?? '').trim();
  if (fromEnv) return fromEnv;
  const snap = await db.collection('meta').doc('site').get();
  const owner = snap.exists ? snap.get('ownerUid') : null;
  if (typeof owner === 'string' && owner) return owner;
  throw new Error(
    'No site owner: meta/site has no ownerUid. Write it with scripts/set-site-identity.mjs, '
    + 'or set HEROIC4E_SITE_OWNER_UID for this run.',
  );
}
