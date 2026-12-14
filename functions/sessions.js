/**
 * 0.8.351 (F-SCHED): notify a campaign's players when the DM proposes times for a session, changes them
 * ("times changed, vote again"), or confirms one. The decision is functions/sessionsCore.js.
 *
 * 0.8.353 (F-SCHED2): each notice names its times in the recipient's own time zone when the function knows it — the
 * zone their browser stamped on one of their votes (this session's, else one of the campaign's 4 newest sessions') —
 * else as the UTC instant.
 *
 * The admin app is initialised by index.js; this module takes its Firestore handle inside the handler.
 */
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { getFirestore } from 'firebase-admin/firestore';
import { formatSessionNotice, planSessionNotice, sessionNoticeTimes } from './sessionsCore.js';

/** uid -> IANA zone, from the vote documents of this session and of the campaign's newest other sessions. */
export async function voterZones(db, campaignId, sessionId) {
  const out = new Map();
  const add = (snap) => snap.forEach((d) => {
    const tz = d.get('tz');
    if (typeof tz === 'string' && tz && tz.length <= 64 && !out.has(d.id)) out.set(d.id, tz);
  });
  const sessions = db.collection('campaigns').doc(campaignId).collection('sessions');
  try { add(await sessions.doc(sessionId).collection('votes').get()); } catch { /* no zones from here */ }
  try {
    const recent = await sessions.orderBy('createdAt', 'desc').limit(4).get();
    for (const s of recent.docs) {
      if (s.id === sessionId) continue;
      add(await s.ref.collection('votes').get());
    }
  } catch { /* no zones from here */ }
  return out;
}

export const onCampaignSessionWritten = onDocumentWritten(
  'campaigns/{campaignId}/sessions/{sessionId}',
  async (event) => {
    const before = event.data?.before?.exists ? event.data.before.data() : null;
    const after = event.data?.after?.exists ? event.data.after.data() : null;
    const kind = planSessionNotice(before, after);
    if (!kind) return;
    const db = getFirestore();
    const { campaignId, sessionId } = event.params;
    const camp = await db.collection('campaigns').doc(campaignId).get();
    if (!camp.exists) return;
    const c = camp.data();
    const times = sessionNoticeTimes(kind, before, after);
    // Players: everyone on the roster but the campaign's owner and whoever created the session (the DM team acts).
    const uids = (c.memberUids ?? []).filter((u) => u && u !== 'admin' && u !== c.dmUid && u !== after.createdBy);
    if (!uids.length) return;
    const zones = await voterZones(db, campaignId, sessionId);
    await Promise.all(uids.map(async (uid) => {
      const msg = formatSessionNotice(kind, c.name, after, { ...times, timeZone: zones.get(uid) });
      if (!msg) return;
      try {
        await db.collection('users').doc(uid).collection('notifications').add({
          type: 'session', title: msg.title, body: msg.body,
          link: `/campaign/${campaignId}`, read: false, createdAt: new Date(),
        });
      } catch (e) {
        console.warn('session notify failed for', uid, e);
      }
    }));
  },
);
