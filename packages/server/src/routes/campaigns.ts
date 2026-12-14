/**
 * Campaign management routes.
 *
 * POST /api/campaigns/join  — join a campaign via invite code (requires auth)
 *   Uses Firebase Admin to atomically add the player to memberUids and
 *   create their member subdoc — bypassing security rules that restrict
 *   memberUids updates to the DM only.
 *
 * Because this route writes with the Admin SDK, the security rules do not
 * protect it: every document it acts on is checked first by the pure
 * decision in services/campaignJoin.ts (the code must be the one the
 * campaign currently shows, the campaign must be set up by its owner, and
 * read access only goes to the owner's own maps and packs shared with it).
 *
 * All reads/writes not requiring cross-document atomicity are handled
 * directly on the client via Firestore SDK.
 */

import type { FastifyInstance } from 'fastify';
import admin from 'firebase-admin';
import { requireAuth } from '../middleware/auth.js';
import { isFirebaseEnabled } from '../firebase.js';
import { grantJoinReaders, notifyJoinGrantFailure } from '../services/homebrewVisibility.js';
import {
  allowedPackIdsOf, checkInviteCodeFormat, decideJoin, normalizeInviteCode, pickJoinerName, planJoinGrants,
  sharedMapIdsOf, type ReadDoc,
} from '../services/campaignJoin.js';

/** Join attempts per client per minute — tighter than the API's general limit, so codes cannot be guessed through
 *  this route. RATE_LIMIT_MAX (local test harnesses only) raises it the way it raises the general limit. */
function joinRateLimitMax(): number {
  const raised = Number.parseInt(process.env.RATE_LIMIT_MAX ?? '', 10);
  return Number.isFinite(raised) && raised > 0 ? raised : 20;
}

export async function campaignRoutes(app: FastifyInstance): Promise<void> {

  /**
   * POST /api/campaigns/join
   * Body: { inviteCode: string }
   * Looks up the invite code, validates it against the campaign, then atomically:
   *   1. Adds requester uid to campaign.memberUids (arrayUnion)
   *   2. Creates /campaigns/{id}/members/{uid} with role: 'player'
   * Returns the campaign data.
   */
  app.post<{ Body: { inviteCode: string } }>(
    '/api/campaigns/join',
    { config: { rateLimit: { max: joinRateLimitMax(), timeWindow: '1 minute' } } },
    async (request, reply) => {
      await requireAuth(request, reply);
      if (!request.user) return;

      if (!isFirebaseEnabled()) {
        return reply.code(503).send({ error: 'Firebase not configured on this server' });
      }

      const code = normalizeInviteCode((request.body ?? {} as { inviteCode?: unknown }).inviteCode);
      const uid = request.user.firebaseUid;

      // A code that cannot be a current one is refused before anything is read.
      const formatProblem = checkInviteCodeFormat(code);
      if (formatProblem) return reply.code(formatProblem.status).send({ error: formatProblem.error });

      const db = admin.firestore();

      // 1–3. The code, the campaign it names, and the owner's member row — then the decision.
      const codeSnap = await db.collection('inviteCodes').doc(code).get();
      const codeDoc = codeSnap.exists ? codeSnap.data() : null;
      const namedId = (codeDoc as { campaignId?: unknown } | null)?.campaignId;
      let campaignDoc: admin.firestore.DocumentData | null = null;
      let dmMemberRow: admin.firestore.DocumentData | null = null;
      if (typeof namedId === 'string' && namedId && !namedId.includes('/')) {
        const campaignSnap = await db.collection('campaigns').doc(namedId).get();
        campaignDoc = campaignSnap.exists ? (campaignSnap.data() ?? null) : null;
        const dmUid = (campaignDoc as { dmUid?: unknown } | null)?.dmUid;
        if (typeof dmUid === 'string' && dmUid && !dmUid.includes('/')) {
          const rowSnap = await db.collection('campaigns').doc(namedId).collection('members').doc(dmUid).get();
          dmMemberRow = rowSnap.exists ? (rowSnap.data() ?? null) : null;
        }
      }
      const decision = decideJoin({ code, codeDoc, campaignDoc, dmMemberRow, callerUid: uid });
      if (decision.kind === 'refuse') {
        if (decision.reason === 'integrity') {
          request.log.warn({ campaignId: namedId, reason: decision.reason }, 'join refused: campaign owner/roster mismatch');
        }
        return reply.code(decision.status).send({ error: decision.error });
      }
      const { campaignId, dmUid } = decision;
      const campaignData = campaignDoc as { memberUids: string[]; dmUid: string; name?: string };
      const campaignRef = db.collection('campaigns').doc(campaignId);

      if (decision.kind === 'already-member') {
        return reply.send({
          campaignId,
          campaign: { id: campaignId, ...campaignData },
          alreadyMember: true,
        });
      }

      // 4. The joiner's name: the name they claimed (usernames index, one owner per name), never free profile text.
      let username = 'Player';
      try {
        const [claimed, userSnap] = await Promise.all([
          db.collection('usernames').where('uid', '==', uid).limit(10).get(),
          db.collection('users').doc(uid).get(),
        ]);
        username = pickJoinerName(claimed.docs.map(d => d.id),
          userSnap.exists ? (userSnap.data() as { username?: unknown }).username : null);
      } catch {
        // Non-fatal — the neutral fallback stands
      }

      // 5. Atomically add member to campaign (bypass security rules with Admin SDK)
      const memberRef = campaignRef.collection('members').doc(uid);
      await db.runTransaction(async (txn) => {
        txn.update(campaignRef, {
          memberUids: admin.firestore.FieldValue.arrayUnion(uid),
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        txn.set(memberRef, {
          role: 'player',
          username,
          characterIds: [],
          joinedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
      });

      // 5b/5c. Read access on what the campaign shares: only the OWNER's maps that were shared with this campaign
      // (they carry its id in meta.campaignIds), and only packs the owner owns. Anything else a campaign document
      // lists is left alone (services/campaignJoin.ts planJoinGrants).
      const readAll = async (refs: admin.firestore.DocumentReference[]): Promise<ReadDoc[]> => {
        const out: ReadDoc[] = [];
        await Promise.all(refs.map(async (ref) => {
          try {
            const s = await ref.get();
            if (s.exists) out.push({ id: s.id, data: s.data() });
          } catch { /* unreadable: no grant */ }
        }));
        return out;
      };
      const [maps, packs] = await Promise.all([
        readAll(sharedMapIdsOf(campaignDoc).map(mid => db.collection('users').doc(dmUid).collection('editorMaps').doc(mid))),
        readAll(allowedPackIdsOf(campaignDoc).map(pid => db.collection('homebrewPacks').doc(pid))),
      ]);
      const grants = planJoinGrants({ campaignId, dmUid, maps, packs });
      await Promise.all(grants.mapIds.map((mid) =>
        db.collection('users').doc(dmUid).collection('editorMaps').doc(mid).update({
          'meta.visibility': 'shared',
          'meta.sharedWith': admin.firestore.FieldValue.arrayUnion(uid),
        }).catch(() => { /* map may be deleted; non-fatal */ }),
      ));
      await Promise.all(grants.packIds.map((pid) =>
        db.collection('homebrewPacks').doc(pid).update({
          sharedWith: admin.firestore.FieldValue.arrayUnion(uid),
        }).catch(() => { /* pack may be deleted; non-fatal */ }),
      ));

      // 5d. 0.8.351 (H-GIFT2): a campaign that reveals its DM's hidden homebrew opens it to the new player at once —
      // a reader document on each of the DM's packs it reveals (the DM's own client keeps them in step afterwards).
      // 0.8.353 (V-PERM-C): a failure is logged and the DM told once (it used to read as "nothing to grant").
      let grantError: unknown = null;
      await grantJoinReaders(db, () => admin.firestore.FieldValue.serverTimestamp(), campaignId,
        campaignDoc as Parameters<typeof grantJoinReaders>[3], uid, (err) => { grantError = err; });
      if (grantError) {
        request.log.error({ err: grantError, campaignId }, 'join: hidden-homebrew reader grant failed');
        await notifyJoinGrantFailure(db, () => admin.firestore.FieldValue.serverTimestamp(), dmUid, campaignId, campaignData.name, grantError);
      }

      // 6. Add a log entry
      try {
        await campaignRef.collection('log').add({
          type: 'join',
          actorUid: uid,
          actorName: username,
          targetCharId: null,
          targetName: null,
          message: `${username} joined the campaign`,
          timestamp: admin.firestore.FieldValue.serverTimestamp(),
        });
      } catch {
        // Non-fatal
      }

      // 7. Notify the DM (in-app bell)
      try {
        await db.collection('users').doc(dmUid).collection('notifications').add({
          type: 'campaign-join',
          title: `${username} joined ${campaignData.name ?? 'your campaign'}`,
          body: null,
          link: `/campaign/${campaignId}`,
          read: false,
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });
      } catch {
        // Non-fatal
      }

      return reply.send({
        campaignId,
        campaign: { id: campaignId, ...campaignData },
        alreadyMember: false,
      });
    },
  );
}
