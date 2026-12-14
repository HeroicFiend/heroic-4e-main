/**
 * Firestore helpers for campaign management (Phase 3).
 *
 * Campaigns: /campaigns/{campaignId}
 * Members:   /campaigns/{campaignId}/members/{uid}
 * Encounter: /campaigns/{campaignId}/encounter/current
 * Log:       /campaigns/{campaignId}/log/{logId}
 * Invite codes: /inviteCodes/{code}
 *
 * Note: Joining a campaign requires the server endpoint (POST /api/campaigns/join)
 * because security rules keep ADDING to memberUids the DM's alone (a member may
 * only take themselves out, a co-DM one member who does not run the table).
 */

import {
  doc, getDoc, setDoc, updateDoc, deleteDoc,
  collection, query, where, getDocs, orderBy, limit,
  serverTimestamp, addDoc, arrayRemove, arrayUnion, deleteField,
  onSnapshot, runTransaction, writeBatch, increment, type Unsubscribe,
  getDocFromServer, getDocsFromServer,
} from 'firebase/firestore';
import { getAuth } from 'firebase/auth';
import type { DeepReadonly } from 'vue';
import { getDb } from './firebase.js';
import { staleCampaignLinks } from './utils/campaignRoster.js';
import { createDocWriteQueue, isFirestoreContention, type DocWriteQueue } from './utils/docWriteQueue.js';
import { claimZonePatch, type ZoneClaims } from './utils/zoneClaims.js';
import { tokenMapOf } from './utils/tokenMaps.js';
import { planMapRemoval, type MapRemovalPlan } from './utils/mapRemoval.js';
import { planPartyArrival } from './utils/partyArrival.js';
import { dropRowsForTokens } from './utils/encounterLifecycle.js';
import { CREATURE_SIZE_CELLS } from './engine/types.js';
import { normalizeCampaignSourceRules, emptyCampaignSourceRules, type CampaignSourceRules } from './utils/campaignSourceRules.js';
import type {
  Campaign, FirestoreCampaign, CampaignMember, FirestoreCampaignMember,
  EncounterState, CampaignLogEntry, FirestoreCampaignLogEntry,
  CampaignSettings, CampaignMap, FirestoreCampaignMap, DiceRollLog, FirestoreDiceRoll,
  CampaignCharacterState, XpAward, FirestoreXpAward,
  PlannedScene, FirestorePlannedScene,
  CampaignListing, SeatRequest, LfgPost,
  CampaignGift, FirestoreCampaignGift,
} from '@heroic4e/shared';
import { generateInviteCode, needsStrongInviteCode } from './utils/inviteCode.js';

// ── Invite code generation ───────────────────────────────────

// Codes come from utils/inviteCode (H4E-XXXXX-XXXXX, cryptographic random). There is no "is it taken" read: clients
// cannot read existing code documents (only the server's join route looks codes up), and the rules refuse a create
// over an existing code, so a clash — vanishingly rare at ten characters — is simply retried with a fresh code.
export { generateInviteCode };

/** How many fresh codes are tried before giving up (each try is a new random code). */
const INVITE_CODE_TRIES = 5;

export async function createInviteCode(code: string, campaignId: string, createdBy: string): Promise<void> {
  await setDoc(doc(getDb(), 'inviteCodes', code), {
    campaignId,
    createdBy,
    createdAt: serverTimestamp(),
  });
}

/**
 * Give the campaign a new code: the code document and the campaign's `inviteCode` in ONE batch, so the two never
 * disagree (the join route needs both). Retries with another code if the batch is refused. Only the campaign's owner
 * can do this (the rules allow both writes to the owner alone). Resolves the new code.
 */
async function writeFreshInviteCode(campaignId: string, createdBy: string, stampUpdatedAt: boolean): Promise<string> {
  let lastError: unknown = null;
  for (let i = 0; i < INVITE_CODE_TRIES; i++) {
    const code = generateInviteCode();
    const batch = writeBatch(getDb());
    batch.set(doc(getDb(), 'inviteCodes', code), { campaignId, createdBy, createdAt: serverTimestamp() });
    batch.update(doc(getDb(), 'campaigns', campaignId), {
      inviteCode: code,
      ...(stampUpdatedAt ? { updatedAt: serverTimestamp() } : {}),
    });
    try {
      await batch.commit();
      return code;
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError ?? new Error('Could not make an invite code.');
}

/** Store a new campaign's first code; if that code is somehow taken, give the campaign another one. */
export async function storeFirstInviteCode(code: string, campaignId: string, createdBy: string): Promise<string> {
  try {
    await createInviteCode(code, campaignId, createdBy);
    return code;
  } catch {
    return writeFreshInviteCode(campaignId, createdBy, false);
  }
}

/** Remove a code document the owner no longer uses. Quiet: an old code the join route refuses anyway is harmless. */
async function retireInviteCodeDoc(code: string | null | undefined): Promise<void> {
  if (!code) return;
  await deleteDoc(doc(getDb(), 'inviteCodes', code)).catch(() => { /* gone already, or not this user's */ });
}

const upgradingCodes = new Set<string>();
const upgradedCodes = new Set<string>();

/**
 * A campaign still showing an old four-character code (the join route refuses those) gets a current one when its
 * OWNER opens it — the dashboard and the table call this. Never runs for anyone else, does nothing when the code is
 * already current, runs once at a time per campaign, and never throws (a failure tries again on the next open).
 * Resolves the new code, or null when nothing was written.
 */
export async function ensureStrongInviteCode(
  campaign: { id: string; dmUid?: string | null; inviteCode?: string | null } | null | undefined,
  uid: string | null | undefined,
): Promise<string | null> {
  if (!campaign?.id || !uid || campaign.dmUid !== uid) return null;
  if (!needsStrongInviteCode(campaign.inviteCode)) return null;
  // One upgrade per campaign per page load: a snapshot still carrying the old code after ours landed changes nothing.
  if (upgradingCodes.has(campaign.id) || upgradedCodes.has(campaign.id)) return null;
  upgradingCodes.add(campaign.id);
  try {
    const code = await writeFreshInviteCode(campaign.id, uid, false);
    upgradedCodes.add(campaign.id);
    await retireInviteCodeDoc(campaign.inviteCode);
    return code;
  } catch {
    return null;
  } finally {
    upgradingCodes.delete(campaign.id);
  }
}

/**
 * A campaign's owner always has a roster row with the 'dm' role: createCampaign writes it right after the campaign
 * document. Those are two writes, so a tab closed between them leaves a campaign with an owner and no row, and the
 * join route refuses new players for a campaign like that (the row is what says who runs it). When the owner opens
 * their campaign the row is put back. Owner only, quiet, once per campaign per page load.
 *
 * @returns 'ok' when the row was already right, 'restored' when it was written, null when nothing was done.
 */
const ownerRowsChecked = new Set<string>();
export async function ensureOwnerRow(
  campaign: { id: string; dmUid?: string | null } | null | undefined,
  uid: string | null | undefined,
  username: string | null | undefined,
): Promise<'ok' | 'restored' | null> {
  if (!campaign?.id || !uid || campaign.dmUid !== uid) return null;
  if (ownerRowsChecked.has(campaign.id)) return null;
  ownerRowsChecked.add(campaign.id);
  try {
    const ref = doc(getDb(), 'campaigns', campaign.id, 'members', uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      if (snap.data()?.role === 'dm') return 'ok';
      await updateDoc(ref, { role: 'dm' });
      return 'restored';
    }
    await setDoc(ref, {
      role: 'dm',
      username: username ?? '',
      characterIds: [],
      joinedAt: serverTimestamp(),
    } satisfies CampaignMember);
    return 'restored';
  } catch {
    // Unreadable or refused (offline, or the owner is not on the roster list): try again on the next page load.
    ownerRowsChecked.delete(campaign.id);
    return null;
  }
}

// ── Campaign CRUD ────────────────────────────────────────────

export async function createCampaign(
  uid: string,
  username: string,
  data: { name: string; description: string },
): Promise<string> {
  const code = generateInviteCode();

  // The rules accept a new campaign only with its creator as dmUid and as its sole member.
  const ref = doc(collection(getDb(), 'campaigns'));
  const campaignData: Campaign = {
    name: data.name,
    description: data.description,
    dmUid: uid,
    dmUsername: username,
    inviteCode: code,
    memberUids: [uid],
    sharedMonsterPackIds: [],
    sharedMapIds: [],
    settings: {
      // Visibility
      showOtherCharacters: true,
      showOtherCharacterHP: true,
      showMonsterHP: false,
      showMonsterNames: true,
      // Player actions
      allowPlayerHpEdit: false,
      allowPlayerConditions: false,
      allowPlayerDiceRolls: true,
      restrictedChat: false,
      playerMessaging: false,
      // Combat
      turnTimerSeconds: null,
      autoRollInitiative: true,
      xpTracking: true,
      diagonalsCost15: false,
      lockToTurn: false,
      autoApplyDamage: true,
      enforceActions: true,
      // Content
      homebrewAllowed: true,
      allowedPackIds: [],
      // Access
      allowSpectators: true,
    },
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  await setDoc(ref, campaignData);

  // Create DM member doc
  await setDoc(doc(getDb(), 'campaigns', ref.id, 'members', uid), {
    role: 'dm',
    username,
    characterIds: [],
    joinedAt: serverTimestamp(),
  } satisfies CampaignMember);

  // Store invite code (after the campaign: the rules check the code's campaign is this user's)
  await storeFirstInviteCode(code, ref.id, uid);

  return ref.id;
}

export async function updateCampaign(
  campaignId: string,
  data: Partial<Pick<Campaign, 'name' | 'description' | 'settings'>>,
): Promise<void> {
  await updateDoc(doc(getDb(), 'campaigns', campaignId), {
    ...data,
    updatedAt: serverTimestamp(),
  });
}

export async function deleteCampaign(campaignId: string): Promise<void> {
  // The client deletes the campaign document only. Its subcollections are the
  // server's to clean up: the onCampaignDeleted Cloud Function
  // (functions/messaging.js) deletes every conversation, message, attachment,
  // inbox row and message notification; other subcollections are left behind
  // unreadable (every rule under /campaigns reads the deleted memberUids).
  await deleteDoc(doc(getDb(), 'campaigns', campaignId));
}

export async function getCampaign(campaignId: string): Promise<FirestoreCampaign | null> {
  // Rules gate reads on resource.data.memberUids, which can't be evaluated
  // for a NONEXISTENT doc — so Firestore answers permission-denied instead
  // of not-found for deleted campaigns (found by the W6c sync audit's
  // cleanup verification). Treat that as "gone" so stale links and
  // just-deleted campaigns resolve to null rather than throwing.
  let snap;
  try {
    snap = await getDoc(doc(getDb(), 'campaigns', campaignId));
  } catch (e) {
    if ((e as { code?: string })?.code === 'permission-denied') return null;
    throw e;
  }
  return snap.exists() ? { id: snap.id, ...snap.data() } as FirestoreCampaign : null;
}

// ── Campaign source rules (0.8.365) ──────────────────────────
// campaigns/{cid}/settings/sources: the books switched off for the campaign and its allow/ban entries
// (utils/campaignSourceRules.ts). The DM team writes; every member reads (firestore.rules, settings).

/** The campaign's source rules; empty when none are set, the campaign is gone, or the reader is not a member. */
export async function loadCampaignSourceRules(campaignId: string): Promise<CampaignSourceRules> {
  try {
    const snap = await getDoc(doc(getDb(), 'campaigns', campaignId, 'settings', 'sources'));
    return normalizeCampaignSourceRules(snap.exists() ? snap.data() : null);
  } catch {
    return emptyCampaignSourceRules();
  }
}

export async function saveCampaignSourceRules(campaignId: string, rules: CampaignSourceRules, uid: string): Promise<void> {
  const clean = normalizeCampaignSourceRules(rules);
  await setDoc(doc(getDb(), 'campaigns', campaignId, 'settings', 'sources'), {
    excludedBooks: clean.excludedBooks,
    allow: clean.allow,
    ban: clean.ban,
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  });
}

export async function listMyCampaigns(uid: string): Promise<FirestoreCampaign[]> {
  const q = query(
    collection(getDb(), 'campaigns'),
    where('memberUids', 'array-contains', uid),
    orderBy('updatedAt', 'desc'),
  );
  const snap = await getDocs(q);
  // Proving Grounds runs are ephemeral campaigns under the hood — every
  // campaign surface hides them; the Proving Grounds lobby lists its own.
  return snap.docs
    .map(d => ({ id: d.id, ...d.data() }) as FirestoreCampaign)
    .filter(c => (c as FirestoreCampaign & { kind?: string }).kind !== 'proving');
}

/** The Proving Grounds lobby's own list — proving runs ONLY. */
export async function listMyProvingRuns(uid: string): Promise<FirestoreCampaign[]> {
  const q = query(
    collection(getDb(), 'campaigns'),
    where('memberUids', 'array-contains', uid),
    orderBy('updatedAt', 'desc'),
  );
  const snap = await getDocs(q);
  return snap.docs
    .map(d => ({ id: d.id, ...d.data() }) as FirestoreCampaign)
    .filter(c => (c as FirestoreCampaign & { kind?: string }).kind === 'proving');
}

export function watchCampaign(
  campaignId: string,
  cb: (c: FirestoreCampaign | null) => void,
  onError?: (e: { code?: string; message: string }) => void,
): Unsubscribe {
  return onSnapshot(
    doc(getDb(), 'campaigns', campaignId),
    (snap) => {
      cb(snap.exists() ? { id: snap.id, ...snap.data() } as FirestoreCampaign : null);
    },
    // Non-members get permission-denied (rules read memberUids); without a
    // handler the error was swallowed and the dashboard spun forever.
    (e) => onError?.(e),
  );
}

// ── Members ──────────────────────────────────────────────────

export async function getCampaignMembers(campaignId: string): Promise<FirestoreCampaignMember[]> {
  const snap = await getDocs(collection(getDb(), 'campaigns', campaignId, 'members'));
  return snap.docs.map(d => ({ uid: d.id, ...d.data() }) as FirestoreCampaignMember);
}

/** The current user's own member doc in a campaign (one doc read). */
export async function getMyMember(campaignId: string, uid: string): Promise<FirestoreCampaignMember | null> {
  const snap = await getDoc(doc(getDb(), 'campaigns', campaignId, 'members', uid));
  return snap.exists() ? ({ uid: snap.id, ...snap.data() } as FirestoreCampaignMember) : null;
}

export function watchCampaignMembers(
  campaignId: string,
  cb: (members: FirestoreCampaignMember[]) => void,
): Unsubscribe {
  return onSnapshot(
    collection(getDb(), 'campaigns', campaignId, 'members'),
    (snap) => cb(snap.docs.map(d => ({ uid: d.id, ...d.data() }) as FirestoreCampaignMember)),
    // Non-members can't read the subcollection; the campaign watcher owns
    // the user-facing no-access state, so just avoid the unhandled error.
    () => cb([]),
  );
}

export async function updateMemberCharacters(
  campaignId: string,
  uid: string,
  characterIds: string[],
): Promise<void> {
  // Stamp the campaign onto the character docs (owner-only writes — this is
  // called by the owning player). The characters read rule lets campaign
  // co-members read linked characters via campaignIds; without the stamp the
  // DM's party panel got permission-denied on every private character
  // (multiplayer smoke, 2026-08-03).
  const prev = await getDoc(doc(getDb(), 'campaigns', campaignId, 'members', uid));
  const prevIds: string[] = (prev.data()?.characterIds as string[]) ?? [];
  await updateDoc(doc(getDb(), 'campaigns', campaignId, 'members', uid), { characterIds });
  for (const id of characterIds) {
    await updateDoc(doc(getDb(), 'characters', id), { campaignIds: arrayUnion(campaignId) })
      .catch(() => { /* not ours / deleted — skip */ });
  }
  for (const id of prevIds.filter(x => !characterIds.includes(x))) {
    await updateDoc(doc(getDb(), 'characters', id), { campaignIds: arrayRemove(campaignId) })
      .catch(() => { /* not ours / deleted — skip */ });
  }
}

/** Self-heal: stamp a campaign onto owned characters linked before the
 *  campaignIds stamping existed. Owner-only writes; failures are skipped. */
export async function stampCharacterCampaigns(charIds: string[], campaignId: string): Promise<void> {
  for (const id of charIds) {
    await updateDoc(doc(getDb(), 'characters', id), { campaignIds: arrayUnion(campaignId) })
      .catch(() => { /* not ours / deleted — skip */ });
  }
}

/**
 * The DM or a co-DM removes a member. The row delete and the memberUids write
 * go in one batch (0.8.317 round 2): a co-DM's memberUids write used to be
 * refused after the row was already gone, so the kicked player kept reading
 * the campaign. firestore.rules now lets a co-DM take out one member who does
 * not run the table; the owner removes anyone. A refused batch — the rules
 * live before that release, or a kick they still refuse (the owner, a co-DM)
 * — falls back to the two steps as they were.
 */
export async function kickMember(campaignId: string, uid: string): Promise<void> {
  const batch = writeBatch(getDb());
  batch.update(doc(getDb(), 'campaigns', campaignId), {
    memberUids: arrayRemove(uid),
    updatedAt: serverTimestamp(),
  });
  batch.delete(doc(getDb(), 'campaigns', campaignId, 'members', uid));
  try {
    await batch.commit();
    return;
  } catch (e) {
    if ((e as { code?: string })?.code !== 'permission-denied') throw e;
  }
  await deleteDoc(doc(getDb(), 'campaigns', campaignId, 'members', uid));
  await updateDoc(doc(getDb(), 'campaigns', campaignId), {
    memberUids: arrayRemove(uid),
    updatedAt: serverTimestamp(),
  });
}

/**
 * A member leaves (0.8.317 round 2). It used to be kickMember: the member row
 * went, then the memberUids write was refused (the campaign document was the
 * owner's alone), so a departed player kept reading the campaign and every
 * member-gated sub-collection. firestore.rules now lets a member take exactly
 * their own uid out of memberUids with a server-clock updatedAt; both halves
 * go in one batch. Under the rules live before that release the batch is
 * refused as a whole, so the row is removed alone — the old behaviour.
 *
 * Then the leaver's own characters come off the campaign: their campaignIds
 * stamp is what lets co-members read them (the read rule trusts it), and the
 * leaver owns those documents, so the stamp is theirs to take off.
 * Best-effort — a stamp that stays behind is cleared by the next share.
 */
export async function leaveCampaign(campaignId: string, uid: string): Promise<void> {
  const batch = writeBatch(getDb());
  batch.update(doc(getDb(), 'campaigns', campaignId), {
    memberUids: arrayRemove(uid),
    updatedAt: serverTimestamp(),
  });
  batch.delete(doc(getDb(), 'campaigns', campaignId, 'members', uid));
  try {
    await batch.commit();
  } catch (e) {
    if ((e as { code?: string })?.code !== 'permission-denied') throw e;
    await deleteDoc(doc(getDb(), 'campaigns', campaignId, 'members', uid));
  }
  try {
    const owned = await getDocs(query(collection(getDb(), 'characters'), where('ownerUid', '==', uid)));
    for (const c of owned.docs) {
      if (!((c.data().campaignIds as string[] | undefined) ?? []).includes(campaignId)) continue;
      await updateDoc(c.ref, { campaignIds: arrayRemove(campaignId) })
        .catch(() => { /* deleted meanwhile — skip */ });
    }
  } catch { /* offline or refused — the stamps stay until the next share */ }
}

// ── Role & Permission Management ────────────────────────────────

export async function updateMemberRole(
  campaignId: string,
  uid: string,
  role: import('@heroic4e/shared').CampaignRole,
): Promise<void> {
  await updateDoc(
    doc(getDb(), 'campaigns', campaignId, 'members', uid),
    { role, permissionOverrides: null }, // Reset overrides when role changes
  );
}

export async function updateMemberPermissions(
  campaignId: string,
  uid: string,
  overrides: Partial<import('@heroic4e/shared').CampaignMemberPermissions>,
): Promise<void> {
  await updateDoc(
    doc(getDb(), 'campaigns', campaignId, 'members', uid),
    { permissionOverrides: overrides },
  );
}

// ── Content Sharing ──────────────────────────────────────────

export async function shareMonsterPack(campaignId: string, packId: string): Promise<void> {
  await updateDoc(doc(getDb(), 'campaigns', campaignId), {
    sharedMonsterPackIds: arrayUnion(packId),
    updatedAt: serverTimestamp(),
  });
}

export async function unshareMonsterPack(campaignId: string, packId: string): Promise<void> {
  await updateDoc(doc(getDb(), 'campaigns', campaignId), {
    sharedMonsterPackIds: arrayRemove(packId),
    updatedAt: serverTimestamp(),
  });
}

// ── Campaign homebrew packs ──────────────────────────────────
// The DM attaches homebrew packs to the campaign (settings.allowedPackIds);
// members see them on the dashboard and can enable them all in one click.

export async function attachHomebrewPack(
  campaignId: string,
  packId: string,
  memberUids: string[],
): Promise<void> {
  const db = getDb();
  await updateDoc(doc(db, 'campaigns', campaignId), {
    'settings.allowedPackIds': arrayUnion(packId),
    updatedAt: serverTimestamp(),
  });
  // If the DM owns the pack, grant current members read access — pack reads
  // are gated on visibility + sharedWith (rules are not filters). Packs the
  // DM merely subscribes to must already be public/unlisted to attach.
  try {
    const uid = getAuth().currentUser?.uid;
    const packRef = doc(db, 'homebrewPacks', packId);
    const packSnap = await getDoc(packRef);
    const pack = packSnap.data() as { ownerUid?: string; visibility?: string } | undefined;
    if (pack && pack.ownerUid === uid && pack.visibility !== 'public' && pack.visibility !== 'unlisted') {
      await updateDoc(packRef, { sharedWith: arrayUnion(...memberUids) });
    }
  } catch { /* grant is best-effort; join route covers late joiners */ }
}

// ── Campaign gifts (0.8.349, NdH8swQOtLS0NNu8FLss) ──────────────
// /campaigns/{campaignId}/gifts/{giftId}: the DM team offers one homebrew item to one player's character; the
// recipient accepts (their client writes the item onto their own character — utils/campaignGifts.ts) or declines.
// firestore.rules: DM/co-DM create and withdraw (delete), the DM team and the recipient read, the recipient alone
// flips `status` from 'offered' to 'accepted' or 'declined', once.

export async function offerGift(
  campaignId: string,
  gift: Omit<CampaignGift, 'status' | 'createdAt' | 'respondedAt'>,
): Promise<string> {
  const ref = doc(collection(getDb(), 'campaigns', campaignId, 'gifts'));
  await setDoc(ref, { ...gift, status: 'offered', createdAt: serverTimestamp() });
  return ref.id;
}

function giftFrom(campaignId: string, d: { id: string; data: () => unknown }): FirestoreCampaignGift {
  return { ...(d.data() as CampaignGift), id: d.id, campaignId };
}

/** The gifts addressed to `uid` in one campaign (any status) — the query the recipient's read rule allows. */
export function watchGiftsForMe(
  campaignId: string,
  uid: string,
  cb: (gifts: FirestoreCampaignGift[]) => void,
  onError?: (e: unknown) => void,
): Unsubscribe {
  const q = query(collection(getDb(), 'campaigns', campaignId, 'gifts'), where('toUid', '==', uid));
  return onSnapshot(q, snap => cb(snap.docs.map(d => giftFrom(campaignId, d))), e => onError?.(e));
}

export async function listGiftsForMe(campaignId: string, uid: string): Promise<FirestoreCampaignGift[]> {
  const q = query(collection(getDb(), 'campaigns', campaignId, 'gifts'), where('toUid', '==', uid));
  const snap = await getDocs(q);
  return snap.docs.map(d => giftFrom(campaignId, d));
}

/** Every gift of the campaign — the DM team's view (offered, accepted, declined). */
export function watchCampaignGifts(
  campaignId: string,
  cb: (gifts: FirestoreCampaignGift[]) => void,
  onError?: (e: unknown) => void,
): Unsubscribe {
  return onSnapshot(collection(getDb(), 'campaigns', campaignId, 'gifts'),
    snap => cb(snap.docs.map(d => giftFrom(campaignId, d))), e => onError?.(e));
}

/** The recipient's answer. The rules allow it once, from 'offered'. */
export async function respondToGift(campaignId: string, giftId: string, status: 'accepted' | 'declined'): Promise<void> {
  await updateDoc(doc(getDb(), 'campaigns', campaignId, 'gifts', giftId), { status, respondedAt: serverTimestamp() });
}

/** The DM team takes an offer back (or clears an answered one off the list). */
export async function withdrawGift(campaignId: string, giftId: string): Promise<void> {
  await deleteDoc(doc(getDb(), 'campaigns', campaignId, 'gifts', giftId));
}

export async function detachHomebrewPack(campaignId: string, packId: string): Promise<void> {
  await updateDoc(doc(getDb(), 'campaigns', campaignId), {
    'settings.allowedPackIds': arrayRemove(packId),
    updatedAt: serverTimestamp(),
  });
}

export async function shareMap(campaignId: string, mapId: string): Promise<void> {
  const db = getDb();
  await updateDoc(doc(db, 'campaigns', campaignId), {
    sharedMapIds: arrayUnion(mapId),
    updatedAt: serverTimestamp(),
  });
  // Grant campaign members read access on the map document itself — security
  // rules gate map reads on meta.visibility + meta.sharedWith, so sharing to
  // the campaign without this left players with 'insufficient permissions'.
  // The sharer owns the map, so this write is allowed. Late joiners are
  // handled by the server join route.
  // 0.8.351 (V-PERM): and by the map itself — `meta.campaignIds` names the campaigns it is shared with, and
  // firestore.rules lets any CURRENT member of one of them read it, so the share follows membership (a player who
  // joins later reads it with no re-share; a player who leaves stops reading it through the campaign).
  try {
    const campSnap = await getDoc(doc(db, 'campaigns', campaignId));
    const memberUids: string[] = (campSnap.data()?.memberUids as string[]) ?? [];
    const ownerUid = getAuth().currentUser?.uid;
    if (ownerUid) {
      await updateDoc(doc(db, 'users', ownerUid, 'editorMaps', mapId), {
        'meta.visibility': 'shared',
        ...(memberUids.length > 0 ? { 'meta.sharedWith': arrayUnion(...memberUids) } : {}),
        'meta.campaignIds': arrayUnion(campaignId),
      });
    }
  } catch (err) {
    console.warn('shareMap: could not update map access', err);
  }
}

export async function unshareMap(campaignId: string, mapId: string): Promise<void> {
  await updateDoc(doc(getDb(), 'campaigns', campaignId), {
    sharedMapIds: arrayRemove(mapId),
    updatedAt: serverTimestamp(),
  });
  // 0.8.351 (V-PERM): the campaign no longer opens the map to its members (the map's owner only — another DM's
  // unshare leaves the owner's document alone; a deleted map has nothing to update).
  const uid = getAuth().currentUser?.uid;
  if (uid) {
    await updateDoc(doc(getDb(), 'users', uid, 'editorMaps', mapId), { 'meta.campaignIds': arrayRemove(campaignId) })
      .catch(() => { /* not this user's map, or gone */ });
  }
}

/**
 * 0.8.351 (V-PERM): the campaign owner's table stamps the campaign onto each map it shares (`meta.campaignIds`) — the
 * maps shared before the stamp existed, so a player who joined after the share reads them without a re-share. One
 * arrayUnion per map (idempotent); a map that is gone or not this user's is skipped. Resolves how many were written.
 */
export async function stampMapCampaigns(campaignId: string, mapIds: readonly string[]): Promise<number> {
  const uid = getAuth().currentUser?.uid;
  if (!uid) return 0;
  let n = 0;
  for (const mapId of new Set(mapIds)) {
    try {
      await updateDoc(doc(getDb(), 'users', uid, 'editorMaps', mapId), { 'meta.campaignIds': arrayUnion(campaignId) });
      n += 1;
    } catch { /* gone, or another DM's map */ }
  }
  return n;
}

/** Clear the live session's map when it is the one named: the session doc
 *  keeps `mapId` as "the map in play", and a rejoin loads it first (VttPage). */
export async function clearSessionMapIf(campaignId: string, mapId: string): Promise<void> {
  const ref = SESSION_DOC_PATH(campaignId);
  const snap = await getDoc(ref);
  if (!snap.exists() || snap.data()?.mapId !== mapId) return;
  await setDoc(ref, { mapId: null, mapName: null }, { merge: true });
}

/**
 * 0.8.366 (vSSK5Xoj): the token documents standing on one campaign map (utils/tokenMaps) — its own `mapId`,
 * or an older document with none while the map is the session's. Read by the campaign's DM.
 */
export async function campaignMapTokenIds(campaignId: string, mapId: string): Promise<string[]> {
  const session = await getDoc(SESSION_DOC_PATH(campaignId));
  const sessionMapId = session.exists() ? ((session.data()?.mapId as string | null | undefined) ?? null) : null;
  const snap = await getDocs(collection(getDb(), 'campaigns', campaignId, 'session', 'current', 'tokens'));
  return snap.docs
    .filter(d => tokenMapOf(d.data() as { mapId?: string | null }, sessionMapId) === mapId)
    .map(d => d.id);
}

/**
 * 0.8.366 lane F2 (the verifier's BLOCKER on vSSK5Xoj): what removing this map would do — read for the confirmation and
 * done by `removeMapFromCampaign` (utils/mapRemoval). Heroes are never among the tokens removed.
 */
export async function previewMapRemoval(campaignId: string, mapId: string): Promise<MapRemovalPlan & { blockedByFight: boolean; sessionMapId: string | null }> {
  const [session, camp, snap] = await Promise.all([
    getDoc(SESSION_DOC_PATH(campaignId)),
    getDoc(doc(getDb(), 'campaigns', campaignId)),
    getDocs(collection(getDb(), 'campaigns', campaignId, 'session', 'current', 'tokens')),
  ]);
  const sessionMapId = session.exists() ? ((session.data()?.mapId as string | null | undefined) ?? null) : null;
  const shared = ((camp.data()?.sharedMapIds as string[] | undefined) ?? []);
  const tokens = snap.docs.map(d => ({ id: d.id, ...(d.data() as { name?: string; characterId?: string | null; mapId?: string | null }) }));
  const plan = planMapRemoval(tokens, mapId, sessionMapId, shared);
  // A fight the table runs is played on the map the players are on: that map stays until the fight is ended.
  const blockedByFight = plan.tableMoves && (camp.data()?.tableEngine as { state?: string } | undefined)?.state === 'active';
  return { ...plan, blockedByFight, sessionMapId };
}

/**
 * 0.8.366 (vSSK5Xoj, "once I have saved a map in the Map Builder and added it to my campaign, I'm stuck with
 * it"): the campaign stops using a map. It leaves the campaign's maps; the map itself stays in My Content. The campaign's
 * owner only (firestore.rules: sharedMapIds).
 *
 * lane F2 (the verifier's BLOCKER): lane M's first cut deleted every token on the map, the heroes' too, and cleared the
 * session's map — the table opened elsewhere with no heroes and each player read "Waiting for your token". Now
 * (utils/mapRemoval): the heroes on the map go to the map the table lands on, on squares together and clear of the
 * creatures there (utils/partyArrival — read from that map's own file); when it was the players' map the session moves
 * there, so every seat follows at once; only the map's other tokens are deleted, and their tracker rows go with them.
 * Resolves what was done.
 */
export async function removeMapFromCampaign(campaignId: string, mapId: string): Promise<{ removed: number; heroesMoved: number; landing: string | null }> {
  const plan = await previewMapRemoval(campaignId, mapId);
  if (plan.blockedByFight) throw new Error('The table is running a fight on this map — end it first.');
  const tokensRef = (id: string) => doc(getDb(), 'campaigns', campaignId, 'session', 'current', 'tokens', id);
  if (plan.heroIds.length && plan.landing) await bringHeroesToMap(campaignId, plan.heroIds, plan.landing, plan.sessionMapId);
  else if (plan.heroIds.length) {
    // No other map: the heroes wait with no map named; the next map the DM puts up claims them (VttPage putTableOnMap).
    const batch = writeBatch(getDb());
    for (const id of plan.heroIds) batch.set(tokensRef(id), { mapId: null }, { merge: true });
    await batch.commit();
  }
  await unshareMap(campaignId, mapId);
  if (plan.tableMoves) {
    if (plan.landing) {
      const name = await import('./api/editorMaps.js').then(m => m.getEditorMapName(getAuth().currentUser?.uid ?? '', plan.landing!)).catch(() => null);
      await setDoc(SESSION_DOC_PATH(campaignId), { mapId: plan.landing, mapName: name ?? null }, { merge: true });
    } else await clearSessionMapIf(campaignId, mapId);
  }
  for (let i = 0; i < plan.deleteIds.length; i += 400) {
    const batch = writeBatch(getDb());
    for (const id of plan.deleteIds.slice(i, i + 400)) batch.delete(tokensRef(id));
    await batch.commit();
  }
  // Their tracker rows go with them (a row for a creature that is not on the table fought on, on every map after).
  if (plan.deleteIds.length) {
    const gone = new Set(plan.deleteIds);
    await mutateEncounter(campaignId, getAuth().currentUser?.uid ?? '', (cur) => dropRowsForTokens(cur, gone)).catch(() => false);
  }
  return { removed: plan.deleteIds.length, heroesMoved: plan.heroIds.length, landing: plan.landing };
}

/**
 * lane F2: hero tokens arrive on another campaign map (a map removed from the campaign — the table's or the one they
 * stood on): squares from utils/partyArrival, read against that map's file (its grid and floor) and the tokens standing
 * on it (its own Map Builder tokens too when it has never been on this table — they go up with it on its first visit).
 * `sessionMapId` = the session's map as it stands (an older token document with no map named is that map's).
 */
async function bringHeroesToMap(campaignId: string, heroIds: readonly string[], to: string, sessionMapId: string | null): Promise<void> {
  const [snap, runtime, camp] = await Promise.all([
    getDocs(collection(getDb(), 'campaigns', campaignId, 'session', 'current', 'tokens')),
    getDoc(doc(getDb(), 'campaigns', campaignId, 'mapRuntime', to)),
    getDoc(doc(getDb(), 'campaigns', campaignId)),
  ]);
  const all = snap.docs.map(d => ({ id: d.id, ...(d.data() as { name?: string; x?: number; y?: number; size?: string; floor?: number; characterId?: string | null; mapId?: string | null }) }));
  const onTarget = all.filter(t => tokenMapOf(t, sessionMapId) === to && !heroIds.includes(t.id));
  const cells = (s?: string): number => (s ? (CREATURE_SIZE_CELLS as Record<string, number>)[s] ?? 1 : 1);
  let grid = { gridWidth: 20, gridHeight: 20 } as { gridWidth: number; gridHeight: number; allowed?: (x: number, y: number) => boolean };
  const others = onTarget.filter(t => !t.characterId).map(t => ({ x: t.x ?? 0, y: t.y ?? 0, size: cells(t.size) }));
  try {
    const { loadEditorMapByOwner } = await import('./api/editorMaps.js');
    const data = await loadEditorMapByOwner((camp.data()?.dmUid as string) ?? getAuth().currentUser?.uid ?? '', to);
    const tiles = data.tiles ?? {};
    grid = { gridWidth: data.grid.width, gridHeight: data.grid.height, ...(Object.keys(tiles).length ? { allowed: (x: number, y: number) => !!tiles[`${x},${y}`] } : {}) };
    // Its own tokens go up with it the first time it is on the table (utils/tokenMaps seedMapTokens): keep clear of them.
    if (!runtime.exists() && !onTarget.some(t => !t.characterId)) for (const t of data.tokens ?? []) others.push({ x: t.x, y: t.y, size: cells(t.size) });
  } catch { /* the map file could not be read: a 20 × 20 board, as a blank table */ }
  const heroes = all.filter(t => heroIds.includes(t.id) && !!t.characterId).map(t => ({ id: t.id, characterId: t.characterId as string, size: cells(t.size) }));
  const waiting = onTarget.filter(t => !!t.characterId).map(t => ({ id: t.id, characterId: t.characterId as string, x: t.x ?? 0, y: t.y ?? 0, size: cells(t.size), floor: t.floor }));
  const plan = planPartyArrival(heroes, waiting, others, { ...grid, anchor: { x: Math.floor(grid.gridWidth / 2), y: Math.floor(grid.gridHeight / 2) } });
  const batch = writeBatch(getDb());
  const ref = (id: string) => doc(getDb(), 'campaigns', campaignId, 'session', 'current', 'tokens', id);
  for (const m of plan.moves) batch.set(ref(m.id), { mapId: to, x: m.x, y: m.y, floor: m.floor ?? 0 }, { merge: true });
  for (const id of plan.drop) batch.delete(ref(id));
  await batch.commit();
}


/**
 * A map the user deleted from My Content is forgotten by every campaign they
 * run: taken out of `sharedMapIds`, and out of the live session when it was
 * the map in play. Best effort — the map is already gone, so a refused write
 * here must not fail the delete, and each campaign is handled on its own.
 * Returns the campaigns that forgot it.
 * (18sijPIC2fniL8nJN9P2: "Removing a map prevents campaign to open".)
 */
export async function forgetDeletedMap(uid: string, mapId: string): Promise<string[]> {
  const forgotten: string[] = [];
  let campaigns: FirestoreCampaign[] = [];
  try {
    campaigns = await listMyCampaigns(uid);
  } catch (err) {
    console.warn('forgetDeletedMap: could not list campaigns', err);
    return forgotten;
  }
  for (const c of campaigns) {
    if (c.dmUid !== uid) continue;
    try {
      // 0.8.366 (vSSK5Xoj): the tokens that stood on it go too (the one removal for both doors).
      if ((c.sharedMapIds ?? []).includes(mapId)) await removeMapFromCampaign(c.id, mapId);
      else await clearSessionMapIf(c.id, mapId);
      forgotten.push(c.id);
    } catch (err) {
      console.warn(`forgetDeletedMap: campaign ${c.id}`, err);
    }
  }
  return forgotten;
}

// ── Encounter / Initiative ────────────────────────────────────

/**
 * The encounter document as it changes. 0.8.365 (lane TB, qa8hyEIR — a DM's phone "about ten turns behind"):
 * `onSource` hears whether what was delivered is the server's or only this device's cache (Firestore answers from the
 * cache first, and only from it while the connection is down), so the DM's screen does not work the fight from an old
 * copy; `onEnded` hears a listener that died (it is not restarted by the SDK).
 */
export function watchEncounter(
  campaignId: string,
  cb: (state: EncounterState | null) => void,
  opts: { onSource?: (fromCache: boolean) => void; onEnded?: (err: unknown) => void } = {},
): Unsubscribe {
  let lastJson: string | null = null;
  let lastCache: boolean | null = null;
  return onSnapshot(
    doc(getDb(), 'campaigns', campaignId, 'encounter', 'current'),
    { includeMetadataChanges: true },
    (snap) => {
      const state = snap.exists() ? snap.data() as EncounterState : null;
      const fromCache = snap.metadata.fromCache;
      // A change of source alone (cache → server with the same data, a write acknowledged) is not a new state.
      const json = JSON.stringify(state);
      if (json !== lastJson) {
        lastJson = json;
        lastEncounterSnap.set(campaignId, state);
        cb(state);
      }
      if (fromCache !== lastCache) { lastCache = fromCache; opts.onSource?.(fromCache); }
    },
    (e) => { console.warn('[watchEncounter] listener ended:', e?.code ?? e); opts.onEnded?.(e); },
  );
}

/** The newest encounter snapshot any watcher on this client saw — the write queue's last-resort base. */
const lastEncounterSnap = new Map<string, EncounterState | null>();
/** One write queue per campaign's encounter doc (both useInitiative instances on a VTT page share it). */
const encounterQueues = new Map<string, DocWriteQueue<EncounterState, Partial<EncounterState>>>();
let encounterWriteWarned = false;

function encounterQueue(campaignId: string, uid: string): DocWriteQueue<EncounterState, Partial<EncounterState>> {
  const key = campaignId;
  let q = encounterQueues.get(key);
  if (q) return q;
  const ref = () => doc(getDb(), 'campaigns', campaignId, 'encounter', 'current');
  // 0.8.363: a turn's start (`turnStartedAt`, what every seat's Turn Timer counts from) is written on the SERVER's clock.
  // The advance works it out as a number on this device's clock; a device whose clock is minutes off would otherwise
  // stamp a start no rule could tell from cheating — and the rule would refuse that player's End my turn outright.
  const stamp = (patch: Partial<EncounterState>) => ({
    ...patch,
    ...(typeof (patch as { turnStartedAt?: unknown }).turnStartedAt === 'number' ? { turnStartedAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(), updatedBy: currentUid(uid),
  });
  q = createDocWriteQueue<EncounterState, Partial<EncounterState>>({
    async transact(apply) {
      await runTransaction(getDb(), async (tx) => {
        const snap = await tx.get(ref());
        const patch = apply(snap.exists() ? (snap.data() as EncounterState) : null);
        if (!patch) return;
        tx.set(ref(), stamp(patch), { merge: true });
      });
    },
    async fallback(apply) {
      // A plain merge against the freshest state we can read (cache when offline); with no read at all, the
      // last snapshot a watcher saw. Never against "nothing" — a remove/end on null would wipe the list.
      let base: EncounterState | null;
      try {
        const snap = await getDoc(ref());
        base = snap.exists() ? (snap.data() as EncounterState) : null;
      } catch (err) {
        if (!lastEncounterSnap.has(campaignId)) throw err;
        base = lastEncounterSnap.get(campaignId) ?? null;
      }
      const patch = apply(base);
      if (patch) await setDoc(ref(), stamp(patch), { merge: true });
    },
    isContention: isFirestoreContention,
    onFallback(cause) {
      console.warn('[encounter] transaction could not land; merged the change instead:', (cause as { code?: string })?.code ?? cause);
    },
    onError(err) {
      console.warn('[encounter] write failed:', (err as { code?: string })?.code ?? err);
      if (!encounterWriteWarned) {
        encounterWriteWarned = true;
        void import('./composables/useToast.js')
          .then(m => m.useToast().error('The initiative tracker could not save a change — check your connection and try again.'))
          .catch(() => { /* toast unavailable */ });
      }
    },
  });
  encounterQueues.set(key, q);
  return q;
}

function currentUid(fallback: string): string {
  try { return getAuth().currentUser?.uid ?? fallback; } catch { return fallback; }
}

/**
 * 0.8.363 (lane T1, utils/zoneClaims): settle one zone hit for every DM tab — a transaction on the DM-only claim
 * document, so of two tabs pressing Apply (or one Apply, one Skip) exactly one lands. 'claimed' = this tab settles it;
 * 'taken' = another tab (or this one) already did; 'failed' = the claim could not be written (offline, refused).
 */
export async function claimZoneHit(campaignId: string, key: string, action: 'apply' | 'skip', uid: string): Promise<'claimed' | 'taken' | 'failed'> {
  const ref = doc(getDb(), 'campaigns', campaignId, 'dmClaims', 'zones');
  try {
    return await runTransaction(getDb(), async (tx) => {
      const snap = await tx.get(ref);
      const cur = snap.exists() ? (snap.data() as { claims?: ZoneClaims }).claims : null;
      const next = claimZonePatch(cur, key, { a: action, by: currentUid(uid), at: Date.now() });
      if (!next) return 'taken' as const;
      tx.set(ref, { claims: next, updatedAt: serverTimestamp() });
      return 'claimed' as const;
    });
  } catch (err) {
    console.warn('[zone] claim did not land:', (err as { code?: string })?.code ?? err);
    return 'failed';
  }
}

/** The DM team's settled zone hits (utils/zoneClaims) as they land — a tab drops a prompt another tab settled. */
export function watchZoneClaims(campaignId: string, cb: (claims: ZoneClaims) => void): Unsubscribe {
  return onSnapshot(doc(getDb(), 'campaigns', campaignId, 'dmClaims', 'zones'),
    (snap) => cb((snap.exists() ? (snap.data() as { claims?: ZoneClaims }).claims : null) ?? {}),
    (e) => console.warn('[watchZoneClaims] listener ended:', e?.code ?? e));
}

/**
 * 0.8.363: a claim on the encounter doc that must land exactly once or not at all — the DM tab that moves
 * `boundarySeq` works the turn boundaries it covers. A bare transaction, outside the write queue: the queue degrades a
 * contended batch to a plain merge, and a merge here would let two DM tabs both claim. Resolves the mutator's result
 * when its patch landed, null when there was nothing to claim or the write did not land (the next snapshot retries).
 */
export async function claimEncounterBoundaries<R>(
  campaignId: string,
  uid: string,
  claim: (current: EncounterState | null) => { patch: Partial<EncounterState>; result: R } | null,
): Promise<R | null> {
  const ref = doc(getDb(), 'campaigns', campaignId, 'encounter', 'current');
  try {
    return await runTransaction(getDb(), async (tx) => {
      const snap = await tx.get(ref);
      const out = claim(snap.exists() ? (snap.data() as EncounterState) : null);
      if (!out) return null;
      tx.set(ref, { ...out.patch, updatedAt: serverTimestamp(), updatedBy: currentUid(uid) }, { merge: true });
      return out.result;
    });
  } catch (err) {
    console.warn('[encounter] turn boundary claim did not land:', (err as { code?: string })?.code ?? err);
    return null;
  }
}

/**
 * A merge write of the encounter doc. 0.8.351 (V-CTABLE — C-TABLE's owed item): it rides the per-campaign write queue
 * (`mutateEncounter`) like every tracker mutation. The delve's engine mirror (useEngineMirrors) and the table engine's
 * hand-back (useTableEngine) wrote it with a bare setDoc, outside the queue — on the DM's client that write could jump
 * ahead of a queued tracker change or contend with an in-flight transaction (the "stored version … does not match"
 * failures 0.8.349 queued away). Resolves when the write has landed or been given up (the queue warns once); never
 * rejects.
 */
export async function updateEncounter(
  campaignId: string,
  uid: string,
  data: Partial<EncounterState>,
): Promise<void> {
  await mutateEncounter(campaignId, uid, () => ({ ...data }));
}

/**
 * Read-modify-write the encounter doc in a TRANSACTION. Every combatant
 * mutation used to read the watcher-fed local ref and write the whole
 * array back — two quick "Roll Initiative" clicks (or Start right after an
 * add) raced the snapshot echo and silently dropped combatants (found by
 * the multiplayer smoke, 2026-08-03). The mutator gets the FRESH server
 * state; return null to abort without writing.
 *
 * Since 0.8.349 the mutators go through a per-campaign queue (utils/docWriteQueue): one transaction in
 * flight, the rest coalesced into the next, contention retried with backoff, then a plain merge — parallel
 * transactions from the DM's own client (tracker clicks + the HP mirrors) ran out of retries and threw
 * "stored version … does not match the required base version" into the tracker's click handlers. Never
 * rejects: resolves false when the change could not be written at all.
 */
export function mutateEncounter(
  campaignId: string,
  uid: string,
  mutator: (current: EncounterState | null) => Partial<EncounterState> | null,
): Promise<boolean> {
  return encounterQueue(campaignId, uid).enqueue(mutator);
}

// ── Campaign Log ─────────────────────────────────────────────

export function watchCampaignLog(
  campaignId: string,
  maxEntries: number,
  cb: (entries: FirestoreCampaignLogEntry[]) => void,
): Unsubscribe {
  const q = query(
    collection(getDb(), 'campaigns', campaignId, 'log'),
    orderBy('timestamp', 'desc'),
    limit(maxEntries),
  );
  return onSnapshot(q, (snap) => {
    const entries = snap.docs
      .map(d => ({ id: d.id, ...d.data() }) as FirestoreCampaignLogEntry)
      .reverse(); // show oldest first
    cb(entries);
  }, (e) => console.warn('[watchCampaignLog] listener ended:', e?.code ?? e));
}

export async function addLogEntry(campaignId: string, entry: CampaignLogEntry): Promise<string> {
  const ref = await addDoc(collection(getDb(), 'campaigns', campaignId, 'log'), entry);
  return ref.id;
}

// ── 0.8.363 (Discord Dec 1; utils/logAudience): the DM's own lines ─────────────────────────────────────
// `dmLog` holds what only the DM team may read — DM-side setup, anything about a creature hidden from the players, and
// the full form of a line the players read masked (`replaces` names the public line it stands for). Only DM and co-DM
// read or write it (firestore.rules), so a player's client never receives one.

/** A line for the DM's eyes. With `replaces`, it is the full form of that public line and takes its id. */
export async function addDmLogEntry(campaignId: string, entry: CampaignLogEntry, replaces: string | null = null): Promise<void> {
  const col = collection(getDb(), 'campaigns', campaignId, 'dmLog');
  if (replaces) await setDoc(doc(col, replaces), { ...entry, replaces });
  else await addDoc(col, { ...entry, replaces: null });
}

export function watchDmLog(
  campaignId: string,
  maxEntries: number,
  cb: (entries: Array<FirestoreCampaignLogEntry & { replaces?: string | null }>) => void,
): Unsubscribe {
  const q = query(collection(getDb(), 'campaigns', campaignId, 'dmLog'), orderBy('timestamp', 'desc'), limit(maxEntries));
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map(d => ({ id: d.id, ...d.data() }) as FirestoreCampaignLogEntry & { replaces?: string | null }).reverse());
  }, (e) => console.warn('[watchDmLog] listener ended:', e?.code ?? e));
}

/** The session log's collections a line can sit in. */
export type TableLogSource = 'log' | 'dmLog' | 'dice' | 'combatLog' | 'dmCombatLog';

/** The DM removes one line — and its twin in the other audience's collection (a public line and its DM form share an
 *  id), and a combat entry's DM math. 0.8.363 (lane T1): `groupIds` are the other entries one grouped combat row stands
 *  for (an attack's later swings folded into it, its rider lines); they go in the same batch, each with its twin and its
 *  DM math, so a grouped row is removed whole. */
export async function deleteTableLogLine(campaignId: string, source: TableLogSource, id: string, groupIds: readonly string[] = []): Promise<void> {
  const db = getDb();
  const batch = writeBatch(db);
  const at = (c: string, docId: string) => doc(db, 'campaigns', campaignId, c, docId);
  const ids = [...new Set([id, ...groupIds])].filter(Boolean);
  for (const x of ids) {
    if (source === 'log' || source === 'dmLog') { batch.delete(at('log', x)); batch.delete(at('dmLog', x)); }
    else if (source === 'combatLog' || source === 'dmCombatLog') {
      batch.delete(at('combatLog', x)); batch.delete(at('dmCombatLog', x));
      batch.delete(doc(db, 'campaigns', campaignId, 'combatLog', x, 'private', 'dm'));
    } else batch.delete(at('dice', x));
  }
  await batch.commit();
}

/** The DM clears the table's log: every session-log line, roll and combat entry, both audiences. Returns how many. */
export async function clearTableLog(campaignId: string): Promise<number> {
  const db = getDb();
  let removed = 0;
  for (const c of ['log', 'dmLog', 'dice', 'combatLog', 'dmCombatLog'] as const) {
    for (;;) {
      const snap = await getDocs(query(collection(db, 'campaigns', campaignId, c), limit(200)));
      if (snap.empty) break;
      const batch = writeBatch(db);
      for (const d of snap.docs) {
        batch.delete(d.ref);
        if (c === 'combatLog') batch.delete(doc(db, 'campaigns', campaignId, 'combatLog', d.id, 'private', 'dm'));
      }
      await batch.commit();
      removed += snap.size;
      if (snap.size < 200) break;
    }
  }
  return removed;
}

/** One-shot recent log fetch, CHRONOLOGICAL (oldest first) — recap
 *  drafting wants to scan forward through the last session. */
export async function fetchRecentLog(campaignId: string, max = 500): Promise<FirestoreCampaignLogEntry[]> {
  const snap = await getDocs(query(
    collection(getDb(), 'campaigns', campaignId, 'log'),
    orderBy('timestamp', 'desc'),
    limit(max),
  ));
  return snap.docs.map(d => ({ id: d.id, ...(d.data() as CampaignLogEntry) })).reverse();
}

// ── Campaign continuity: XP awards (roadmap A1) ──────────────
// State layout:
//   /campaigns/{id}/characterState/{charId}  — running totals (DM writes)
//   /campaigns/{id}/awards/{awardId}         — immutable history (DM writes)
// XP deliberately lives with the CAMPAIGN, never in the builder payload,
// so builds stay portable across campaigns and exports.

/** Award XP: one history doc + increments on every touched character's
 *  running total, atomically. `perCharacter` comes from splitXpEvenly (or
 *  a hand-edited split) — zero-share characters are skipped. */
export async function awardXp(
  campaignId: string,
  award: { label: string; totalXp: number; perCharacter: Record<string, number> },
  awardedBy: string,
  awardedByName: string,
): Promise<string> {
  const db = getDb();
  const batch = writeBatch(db);
  const awardRef = doc(collection(db, 'campaigns', campaignId, 'awards'));
  batch.set(awardRef, {
    label: award.label,
    totalXp: award.totalXp,
    perCharacter: award.perCharacter,
    awardedBy,
    awardedByName,
    createdAt: serverTimestamp(),
  } satisfies XpAward);
  for (const [charId, xp] of Object.entries(award.perCharacter)) {
    if (!xp) continue;
    batch.set(
      doc(db, 'campaigns', campaignId, 'characterState', charId),
      { xp: increment(xp), xpAwardCount: increment(1), updatedAt: serverTimestamp() },
      { merge: true },
    );
  }
  await batch.commit();
  return awardRef.id;
}

/** Undo a mistaken award: delete the history doc and walk the totals back
 *  in the same batch, so state and history can't diverge. */
export async function revokeXpAward(campaignId: string, award: FirestoreXpAward): Promise<void> {
  const db = getDb();
  const batch = writeBatch(db);
  batch.delete(doc(db, 'campaigns', campaignId, 'awards', award.id));
  for (const [charId, xp] of Object.entries(award.perCharacter)) {
    if (!xp) continue;
    batch.set(
      doc(db, 'campaigns', campaignId, 'characterState', charId),
      { xp: increment(-xp), xpAwardCount: increment(-1), updatedAt: serverTimestamp() },
      { merge: true },
    );
  }
  await batch.commit();
}

/** Live per-character campaign state (XP totals) for every member. */
export function watchCampaignCharacterStates(
  campaignId: string,
  cb: (states: Map<string, CampaignCharacterState>) => void,
): Unsubscribe {
  return onSnapshot(
    collection(getDb(), 'campaigns', campaignId, 'characterState'),
    (snap) => {
      const states = new Map<string, CampaignCharacterState>();
      snap.forEach(d => states.set(d.id, d.data() as CampaignCharacterState));
      cb(states);
    },
    (err) => console.error('characterState watch failed:', err),
  );
}

/** Treasury edit (roadmap A5): set a character's campaign gold and/or
 *  consumables note. DM-only by rules (same doc as XP totals). */
export async function updateCharacterTreasury(
  campaignId: string,
  charId: string,
  patch: { gold?: number; consumables?: string },
): Promise<void> {
  await setDoc(
    doc(getDb(), 'campaigns', campaignId, 'characterState', charId),
    { ...patch, updatedAt: serverTimestamp() },
    { merge: true },
  );
}

// ── Campaign recruitment (roadmap C4) ────────────────────────
// campaignListings/{campaignId} is the ONLY public-readable campaign
// surface — publishing is opt-in and reveals exactly what the DM types.

export async function publishListing(
  campaignId: string,
  data: Omit<CampaignListing, 'createdAt' | 'updatedAt'>,
): Promise<void> {
  await setDoc(doc(getDb(), 'campaignListings', campaignId), {
    ...data,
    pitch: data.pitch.slice(0, 2000),
    schedule: data.schedule.slice(0, 200),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }, { merge: true });
}

export async function setListingStatus(campaignId: string, status: 'open' | 'closed'): Promise<void> {
  await updateDoc(doc(getDb(), 'campaignListings', campaignId), { status, updatedAt: serverTimestamp() });
}

export async function deleteListing(campaignId: string): Promise<void> {
  await deleteDoc(doc(getDb(), 'campaignListings', campaignId));
}

export async function getListing(campaignId: string): Promise<CampaignListing | null> {
  const snap = await getDoc(doc(getDb(), 'campaignListings', campaignId));
  return snap.exists() ? (snap.data() as CampaignListing) : null;
}

export async function listOpenListings(max = 50): Promise<CampaignListing[]> {
  const snap = await getDocs(query(
    collection(getDb(), 'campaignListings'),
    where('status', '==', 'open'),
    orderBy('updatedAt', 'desc'),
    limit(max),
  ));
  return snap.docs.map(d => d.data() as CampaignListing);
}

/** One request per user (doc id = uid); re-requesting overwrites your own. */
export async function requestSeat(campaignId: string, uid: string, username: string, message: string): Promise<void> {
  await setDoc(doc(getDb(), 'campaignListings', campaignId, 'requests', uid), {
    uid,
    username,
    message: message.slice(0, 300),
    status: 'new',
    inviteCode: null,
    createdAt: serverTimestamp(),
  });
}

/** Withdraw (or DM-remove) a seat request. Rules allow the requester and
 *  the listing DM to delete; anyone else is rejected server-side. */
export async function withdrawSeatRequest(campaignId: string, uid: string): Promise<void> {
  await deleteDoc(doc(getDb(), 'campaignListings', campaignId, 'requests', uid));
}

export async function getMySeatRequest(campaignId: string, uid: string): Promise<SeatRequest | null> {
  const snap = await getDoc(doc(getDb(), 'campaignListings', campaignId, 'requests', uid));
  return snap.exists() ? (snap.data() as SeatRequest) : null;
}

/** DM-side queue (rules: only the listing's DM can list). */
export async function listSeatRequests(campaignId: string): Promise<SeatRequest[]> {
  const snap = await getDocs(collection(getDb(), 'campaignListings', campaignId, 'requests'));
  return snap.docs.map(d => d.data() as SeatRequest)
    .sort((a, b) => (a.status === 'new' ? 0 : 1) - (b.status === 'new' ? 0 : 1));
}

export async function answerSeatRequest(
  campaignId: string,
  uid: string,
  status: 'accepted' | 'declined',
  inviteCode: string | null,
): Promise<void> {
  await updateDoc(doc(getDb(), 'campaignListings', campaignId, 'requests', uid), {
    status,
    inviteCode: status === 'accepted' ? inviteCode : null,
  });
}

// ── LFG board (roadmap C1) ───────────────────────────────────
// lfg/{uid}: a PLAYER looking for a game — one post per user by
// construction. The DM side is campaignListings above.

export async function saveLfgPost(
  uid: string,
  data: Omit<LfgPost, 'uid' | 'createdAt' | 'updatedAt'>,
): Promise<void> {
  const existing = await getDoc(doc(getDb(), 'lfg', uid));
  await setDoc(doc(getDb(), 'lfg', uid), {
    uid,
    username: data.username,
    note: data.note.slice(0, 500),
    contact: data.contact.slice(0, 60),
    timezone: data.timezone.slice(0, 60),
    format: data.format,
    experience: data.experience,
    createdAt: existing.exists() ? existing.data().createdAt : serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export async function getMyLfgPost(uid: string): Promise<LfgPost | null> {
  const snap = await getDoc(doc(getDb(), 'lfg', uid));
  return snap.exists() ? (snap.data() as LfgPost) : null;
}

export async function deleteLfgPost(uid: string): Promise<void> {
  await deleteDoc(doc(getDb(), 'lfg', uid));
}

/** Newest-first player posts. Posts idle for 45+ days are filtered out
 *  client-side — re-saving (renewing) bumps updatedAt back to the top. */
export async function listLfgPosts(max = 60): Promise<LfgPost[]> {
  const snap = await getDocs(query(
    collection(getDb(), 'lfg'),
    orderBy('updatedAt', 'desc'),
    limit(max),
  ));
  const cutoff = Date.now() - 45 * 24 * 60 * 60 * 1000;
  return snap.docs
    .map(d => d.data() as LfgPost)
    .filter(p => {
      const t = p.updatedAt as { toMillis?: () => number } | null;
      return !t?.toMillis || t.toMillis() >= cutoff;
    });
}

// ── Scene planner (roadmap B1) ───────────────────────────────
// campaigns/{id}/scenePlan — DM/Co-DM only (spoilers). Refs, not copies.

export async function listScenePlan(campaignId: string): Promise<FirestorePlannedScene[]> {
  const snap = await getDocs(collection(getDb(), 'campaigns', campaignId, 'scenePlan'));
  return snap.docs
    .map(d => ({ id: d.id, ...(d.data() as PlannedScene) }))
    .sort((a, b) => a.order - b.order);
}

export async function saveScene(
  campaignId: string,
  sceneId: string | null,
  scene: Omit<PlannedScene, 'updatedAt'>,
): Promise<string> {
  const db = getDb();
  const ref = sceneId
    ? doc(db, 'campaigns', campaignId, 'scenePlan', sceneId)
    : doc(collection(db, 'campaigns', campaignId, 'scenePlan'));
  await setDoc(ref, { ...scene, updatedAt: serverTimestamp() }, { merge: true });
  return ref.id;
}

export async function deleteScene(campaignId: string, sceneId: string): Promise<void> {
  await deleteDoc(doc(getDb(), 'campaigns', campaignId, 'scenePlan', sceneId));
}

export async function setSceneStatus(
  campaignId: string,
  sceneId: string,
  status: 'pending' | 'done',
): Promise<void> {
  await updateDoc(doc(getDb(), 'campaigns', campaignId, 'scenePlan', sceneId), {
    status, updatedAt: serverTimestamp(),
  });
}

/** Award history, newest first. */
export async function listXpAwards(campaignId: string, max = 50): Promise<FirestoreXpAward[]> {
  const snap = await getDocs(query(
    collection(getDb(), 'campaigns', campaignId, 'awards'),
    orderBy('createdAt', 'desc'),
    limit(max),
  ));
  return snap.docs.map(d => ({ id: d.id, ...(d.data() as XpAward) }));
}

// ── Character control grants (DM hands a character to a member) ──

/** Grant (or revoke with uid=null) control of a character to a campaign
 *  member — campaign-scoped: the grantee runs this character at THIS
 *  table only (deck, status strip, live vitals). DM-writable doc. */
export async function setControlGrant(
  campaignId: string,
  charId: string,
  uid: string | null,
): Promise<void> {
  await updateDoc(doc(getDb(), 'campaigns', campaignId), {
    [`controlGrants.${charId}`]: uid ?? deleteField(),
    updatedAt: serverTimestamp(),
  });
}

// ── Hidden characters (DM's private NPCs) ────────────────────

/** Hide (or reveal) a linked character from the campaign's players —
 *  Discord: "add a character but have it hidden to the players …
 *  a private NPC character".
 *
 *  Two writes, and only the first is guaranteed:
 *   1. `campaign.hiddenCharacterIds` — the campaign doc is DM-writable
 *      only, so this is the authority every client filters on.
 *   2. `character.hiddenInCampaigns` — a second marker on the character
 *      itself, which only lands when the caller owns it (the private-NPC
 *      case).
 *
 *  0.8.315: the character read rule now reads BOTH, so a failed second
 *  write no longer leaves the hiding advisory — the campaign doc alone
 *  stops a co-member fetching the document by id. The DM and any co-DM
 *  keep their read of it; the character's owner always keeps theirs. */
export async function setCharacterHidden(
  campaignId: string,
  charId: string,
  hidden: boolean,
): Promise<void> {
  await updateDoc(doc(getDb(), 'campaigns', campaignId), {
    hiddenCharacterIds: hidden ? arrayUnion(charId) : arrayRemove(charId),
    updatedAt: serverTimestamp(),
  });
  await updateDoc(doc(getDb(), 'characters', charId), {
    hiddenInCampaigns: hidden ? arrayUnion(campaignId) : arrayRemove(campaignId),
  }).catch(() => { /* not ours — the campaign-side marker still applies */ });
}

/**
 * 0.8.325 (Discord: "the ability for characters to be in campaign, but not in party"): bench (or return) a
 * linked character. `campaign.benchedCharacterIds` is on the campaign doc, which only its owner writes (the same
 * authority as the hidden list), and every party surface filters on it (utils/campaignRoster `benchedCharacterSet`).
 * Nothing about the character itself changes: it stays shared, readable and on the roster.
 */
export async function setCharacterBenched(
  campaignId: string,
  charId: string,
  benched: boolean,
): Promise<void> {
  await updateDoc(doc(getDb(), 'campaigns', campaignId), {
    benchedCharacterIds: benched ? arrayUnion(charId) : arrayRemove(charId),
    updatedAt: serverTimestamp(),
  });
}

/**
 * DM removes one character from the campaign (4e Discord, 0.8.317).
 * Same end state as the owner unticking it in "Share a Character": the id
 * leaves the owning member's `characterIds` (firestore.rules lets the DM or a
 * co-DM update any member row, short of crowning themselves). The character
 * document is owner-only, so its `campaignIds` stamp is cleared here only
 * when the remover owns it; otherwise the owner's client clears it on their
 * next visit (clearStaleCampaignLinksFromServer). Until then — the known gap —
 * co-members can still open the character by its link: the read rule trusts
 * the stamp (an owner's-row test was tried in 0.8.317 round 2 and reverted,
 * as a third read per campaign ran past the rules' ten-read limit).
 *
 * The campaign-side markers the DM set on it — a "Played by" hand-over and the
 * hidden flag (`markersToClear` says which exist) — are cleared by the DM and,
 * since 0.8.317 round 2, by a co-DM too (firestore.rules lets a co-DM take
 * entries OUT of those two fields and nothing else). Only the markers that are
 * set are written. `markersLeft` reports a refused clear — the rules on the
 * live site predate it, or the remover no longer runs the table.
 */
export async function removeCharacterFromCampaign(
  campaignId: string,
  memberUid: string,
  charId: string,
  opts: { removerUid: string; clear: { grant: boolean; hidden: boolean }; clearBench?: boolean },
): Promise<{ markersLeft: boolean }> {
  await updateDoc(doc(getDb(), 'campaigns', campaignId, 'members', memberUid), {
    characterIds: arrayRemove(charId),
  });
  if (memberUid === opts.removerUid) {
    await updateDoc(doc(getDb(), 'characters', charId), {
      campaignIds: arrayRemove(campaignId),
      hiddenInCampaigns: arrayRemove(campaignId),
    }).catch(() => { /* deleted — nothing to clear */ });
  }
  // 0.8.325: the bench marker is the campaign owner's to write (a co-DM's update may only take markers out of the two
  // fields firestore.rules names), so it rides a write of its own, sent only by the owner; a stale bench id on a
  // character nobody's row carries is on no roster.
  if (opts.clearBench) {
    await updateDoc(doc(getDb(), 'campaigns', campaignId), { benchedCharacterIds: arrayRemove(charId), updatedAt: serverTimestamp() })
      .catch(() => { /* harmless leftover */ });
  }
  if (!opts.clear.grant && !opts.clear.hidden) return { markersLeft: false };
  try {
    await updateDoc(doc(getDb(), 'campaigns', campaignId), {
      ...(opts.clear.grant ? { [`controlGrants.${charId}`]: deleteField() } : {}),
      ...(opts.clear.hidden ? { hiddenCharacterIds: arrayRemove(charId) } : {}),
      updatedAt: serverTimestamp(),
    });
    return { markersLeft: false };
  } catch {
    // The member row was the removal; the markers stay for the owner to clear.
    return { markersLeft: true };
  }
}

/**
 * Owner-side half of removeCharacterFromCampaign: drop the campaign stamp from
 * the signed-in player's characters the DM took off their row.
 *
 * Every read here goes to the SERVER (getDocsFromServer / getDocFromServer):
 * the persistent cache can hold a row that is missing a character shared from
 * another device, and acting on it would un-link a character that is still
 * shared. Any read error (offline included) throws, and the caller skips the
 * clean-up. Order matters: characters first, then the row — sharing writes the
 * row BEFORE the stamp (updateMemberCharacters), so a share landing between
 * the two reads shows up on the row and is not judged stale. The row is read
 * once more right before the writes and only ids still absent are cleared.
 * What remains: a re-share landing in the few ms between that last row read
 * and the arrayRemove can lose its stamp; sharing again (or the VTT's
 * stampCharacterCampaigns) puts it back.
 */
export async function clearStaleCampaignLinksFromServer(campaignId: string, uid: string): Promise<string[]> {
  const charsSnap = await getDocsFromServer(query(collection(getDb(), 'characters'), where('ownerUid', '==', uid)));
  const owned = charsSnap.docs.map(d => ({ id: d.id, ...(d.data() as { campaignIds?: string[]; kind?: string }) }));
  const rowIds = async () => {
    const row = await getDocFromServer(doc(getDb(), 'campaigns', campaignId, 'members', uid));
    if (!row.exists()) throw new Error('no member row');
    return ((row.data().characterIds as string[] | undefined) ?? []);
  };
  let stale = staleCampaignLinks(owned, campaignId, await rowIds());
  if (!stale.length) return [];
  const latest = new Set(await rowIds());
  stale = stale.filter(id => !latest.has(id));
  for (const id of stale) {
    await updateDoc(doc(getDb(), 'characters', id), { campaignIds: arrayRemove(campaignId) })
      .catch(() => { /* not ours / deleted — skip */ });
  }
  return stale;
}

// ── Character live state (cross-character access for party view) ──

/** DM-side patch to a character's live doc (rules allow the linked-campaign
 *  DM). updatedBy stamp matters: the player's listener drops snapshots whose
 *  updatedBy is their own uid (echo suppression). */
export async function updateCharacterLiveState(charId: string, patch: Record<string, unknown>, uid: string): Promise<void> {
  await updateDoc(doc(getDb(), 'characters', charId, 'live', 'current'), {
    ...patch,
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  });
}

export function watchCharacterLiveStates(
  charIds: string[],
  cb: (states: Map<string, Record<string, unknown>>, cached: ReadonlySet<string>) => void,
): Unsubscribe[] {
  const states = new Map<string, Record<string, unknown>>();
  // 0.8.365 (lane TB, qa8hyEIR): which characters' live docs are only this device's cached copy so far — the DM's
  // mirrors do not write a cached hit point total onto a token.
  const cached = new Set<string>();
  return charIds.map(charId =>
    onSnapshot(
      doc(getDb(), 'characters', charId, 'live', 'current'),
      { includeMetadataChanges: true },
      (snap) => {
        if (snap.exists()) {
          states.set(charId, snap.data());
        } else {
          states.delete(charId);
        }
        if (snap.metadata.fromCache) cached.add(charId); else cached.delete(charId);
        cb(new Map(states), new Set(cached));
      },
      (e) => console.warn('[watchCharacterLiveStates] listener ended:', e?.code ?? e),
    ),
  );
}

// ── Regenerate invite code ───────────────────────────────────

export async function regenerateInviteCode(campaignId: string, oldCode: string, createdBy: string): Promise<string> {
  // New code + campaign field together, then the old document goes. The old code stops working the moment the
  // campaign shows the new one (the join route checks the campaign's own code).
  const code = await writeFreshInviteCode(campaignId, createdBy, true);
  await retireInviteCodeDoc(oldCode);
  return code;
}

// ── Update campaign settings ─────────────────────────────────
export async function updateCampaignSettings(campaignId: string, settings: DeepReadonly<CampaignSettings>): Promise<void> {
  await updateDoc(doc(getDb(), 'campaigns', campaignId), {
    settings,
    updatedAt: serverTimestamp(),
  });
}

// ── VTT Maps (Phase 6) ───────────────────────────────────────

export async function createMap(campaignId: string, mapData: Omit<CampaignMap, 'createdAt' | 'updatedAt'>): Promise<string> {
  const ref = doc(collection(getDb(), 'campaigns', campaignId, 'maps'));
  await setDoc(ref, {
    ...mapData,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return ref.id;
}

export async function updateMap(campaignId: string, mapId: string, updates: Partial<CampaignMap>): Promise<void> {
  await updateDoc(doc(getDb(), 'campaigns', campaignId, 'maps', mapId), {
    ...updates,
    updatedAt: serverTimestamp(),
  });
}

export async function deleteMap(campaignId: string, mapId: string): Promise<void> {
  await deleteDoc(doc(getDb(), 'campaigns', campaignId, 'maps', mapId));
}

export async function listMaps(campaignId: string): Promise<FirestoreCampaignMap[]> {
  const snap = await getDocs(collection(getDb(), 'campaigns', campaignId, 'maps'));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }) as FirestoreCampaignMap);
}

export function watchMap(
  campaignId: string,
  mapId: string,
  cb: (map: FirestoreCampaignMap | null) => void,
): Unsubscribe {
  return onSnapshot(doc(getDb(), 'campaigns', campaignId, 'maps', mapId), (snap) => {
    cb(snap.exists() ? ({ id: snap.id, ...snap.data() } as FirestoreCampaignMap) : null);
  }, (e) => console.warn('[watchCampaignMap] listener ended:', e?.code ?? e));
}

// ── VTT Dice Log (Phase 6) ───────────────────────────────────

/** A fresh id for a dice-log doc, minted before the write — the client that already tumbled the roll on screen notes
 *  the id so the shared log's echo does not tumble it again (0.8.347, "dice rolling twice"). */
export function newDiceRollId(campaignId: string): string {
  return doc(collection(getDb(), 'campaigns', campaignId, 'dice')).id;
}

export async function saveDiceRoll(campaignId: string, roll: DiceRollLog, id?: string): Promise<void> {
  if (id) {
    await setDoc(doc(getDb(), 'campaigns', campaignId, 'dice', id), roll);
    return;
  }
  await addDoc(collection(getDb(), 'campaigns', campaignId, 'dice'), roll);
}

export function watchDiceRolls(
  campaignId: string,
  maxEntries: number,
  cb: (rolls: FirestoreDiceRoll[]) => void,
): Unsubscribe {
  const q = query(
    collection(getDb(), 'campaigns', campaignId, 'dice'),
    orderBy('timestamp', 'desc'),
    limit(maxEntries),
  );
  return onSnapshot(q, (snap) => {
    const rolls = snap.docs
      .map(d => ({ id: d.id, ...d.data() }) as FirestoreDiceRoll)
      .reverse();
    cb(rolls);
  }, (e) => console.warn('[watchDiceRolls] listener ended:', e?.code ?? e));
}

// ── VTT Session Lifecycle ───────────────────────────────────────

import type { VttSession, SessionState } from '@heroic4e/shared';
import { createDefaultSession, canTransition } from '@heroic4e/shared';

const SESSION_DOC_PATH = (campaignId: string) =>
  doc(getDb(), 'campaigns', campaignId, 'session', 'current');

export async function getOrCreateSession(campaignId: string, dmUid: string): Promise<VttSession> {
  const ref = SESSION_DOC_PATH(campaignId);
  const snap = await getDoc(ref);
  if (snap.exists()) {
    return snap.data() as VttSession;
  }
  const session = createDefaultSession(dmUid);
  await setDoc(ref, session);
  return session;
}

export async function updateSessionState(
  campaignId: string,
  newState: SessionState,
): Promise<void> {
  const ref = SESSION_DOC_PATH(campaignId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('No session found');
  const current = snap.data() as VttSession;

  // Double-clicking Start/Pause raced itself into a "Cannot transition
  // from preparing to preparing" error — same-state is a no-op success.
  if (current.state === newState) return;
  if (!canTransition(current.state, newState)) {
    throw new Error(`Cannot transition from ${current.state} to ${newState}`);
  }

  const updates: Partial<VttSession> = { state: newState };

  switch (newState) {
    case 'preparing':
      updates.startedAt = Date.now();
      updates.endedAt = null;
      updates.pausedAt = null;
      break;
    case 'active':
      updates.pausedAt = null;
      if (!current.startedAt) updates.startedAt = Date.now();
      break;
    case 'paused':
      updates.pausedAt = Date.now();
      break;
    case 'ended':
      updates.endedAt = Date.now();
      break;
    case 'idle':
      updates.mapId = null;
      updates.mapName = null;
      updates.encounterActive = false;
      updates.encounterRound = 0;
      break;
  }

  await updateDoc(ref, updates as Record<string, unknown>);
}

export async function setSessionMap(
  campaignId: string,
  mapId: string,
  mapName: string,
): Promise<void> {
  await setDoc(SESSION_DOC_PATH(campaignId), { mapId, mapName }, { merge: true });
}

export async function setSessionLighting(campaignId: string, enabled: boolean): Promise<void> {
  await setDoc(SESSION_DOC_PATH(campaignId), { lightingEnabled: enabled }, { merge: true });
}

/** DM-configured token nameplates (show + color), synced to all clients. */
export async function setSessionNameplates(
  campaignId: string,
  settings: { nameplatesEnabled?: boolean; nameplateColor?: string },
): Promise<void> {
  await setDoc(SESSION_DOC_PATH(campaignId), { ...settings }, { merge: true });
}

// ── Player prompts (cross-player effect channel) ─────────────────────────
// "Kael's Healing Word: spend a healing surge (+1d6)" — sent by the DM or
// a player, lands as an actionable toast on the recipient's screen. Also
// carries player interrupt requests to the DM (the encounter doc stays
// DM-writable; the DM's client applies the interrupt on receipt).

export interface VttPrompt {
  id: string;
  /** 'end-turn' is Proving Grounds only: players can't write the encounter
   *  doc, so the host client relays their end-of-turn (join-initiative's
   *  pattern). */
  /** 'temp-hp' (0.8.347): temporary hit points a card gives a character this sender cannot write — the owner's client
   *  (or the DM's, for a character the DM runs) lands them on arrival; `amount` + `tokenId`. */
  /** 'designate' (0.8.349): a player's Hunter's Quarry / Warlock's Curse / Divine Challenge / Oath of Enmity on a
   *  token the player cannot write (a monster's) — the DM's client lands it: `tokenId` + `conditionId` + `source`. */
  /** 'surge-adjust' (0.8.351, V-CTABLE): the DM's surge −1/+1 on a character the DM cannot write yet (not linked to
   *  the campaign) — `charId` + `amount` (the delta); the owner's screen applies it to that character's live doc. */
  /** 'heal' (0.8.351, V-CTABLE): hit points a card gives a creature the sender cannot write — `amount` + `tokenId`;
   *  the owner's (or the DM's) client applies them on arrival, like 'temp-hp'. */
  /** 'forced-move' / 'condition' (0.8.351, V-PERM): relays addressed to every DM of the table (`toUid` TABLE_DMS,
   *  utils/tableRelay.ts) — a player's push/pull/slide of a token they cannot write, and a condition their card puts on
   *  one. 'designate' and 'temp-hp' ride the same relay when `toUid` is TABLE_DMS. */
  kind: 'surge' | 'note' | 'interrupt' | 'apply-damage' | 'join-initiative' | 'end-turn' | 'temp-hp' | 'designate' | 'surge-adjust' | 'heal'
    | 'forced-move' | 'condition' | 'effect';
  toUid: string;
  charId?: string | null;
  fromUid: string;
  fromName: string;
  label: string;
  /** Bonus HP on top of the surge value (e.g. Healing Word's +1d6, pre-rolled). */
  amount?: number | null;
  combatantId?: string | null;
  /** apply-damage: resolved hits a player asks the DM to apply (players
   *  lack write access to monster tokens). `hit` distinguishes misses
   *  that still take half damage (omitted = hit, older clients). */
  applyTargets?: Array<{ tokenId: string; damage: number; hit?: boolean }> | null;
  damageType?: string | null;
  /** join-initiative: the player's rolled total + modifier and their token —
   *  the DM's client adds the combatant (encounter doc stays DM-writable). */
  initiative?: number | null;
  initiativeModifier?: number | null;
  tokenId?: string | null;
  /** apply-damage: parsed Hit riders (conditions with durations,
   *  ongoing, forced movement) applied alongside the damage. */
  applyEffects?: Array<Record<string, unknown>> | null;
  /** apply-damage: Effect-line riders — unconditional, applied to every
   *  target hit or miss. */
  alwaysEffects?: Array<Record<string, unknown>> | null;
  /** apply-damage: Miss-line riders — applied to missed targets only. */
  missEffects?: Array<Record<string, unknown>> | null;
  attackerTokenId?: string | null;
  /** designate: the condition the designation is (quarry / curse / marked / oath) … */
  conditionId?: string | null;
  /** … and whose it is — the designating token's name, which the dice rider and the one-per-hunter sweep match on. */
  source?: string | null;
  /** forced-move (0.8.351): the square the player picked, the square the token stood on when they aimed it, and the
   *  card's push/pull/slide distance — the DM's tab refuses a move whose token has moved since. */
  x?: number | null;
  y?: number | null;
  fromX?: number | null;
  fromY?: number | null;
  moveType?: 'push' | 'pull' | 'slide' | null;
  distance?: number | null;
  /** condition (0.8.351): add or remove (only the sender's own), the duration's kind, and whose turn ends it. */
  op?: 'add' | 'remove' | null;
  duration?: string | null;
  whose?: string | null;
  /** apply-damage (0.8.351): the player places the forced movement themselves (a 'forced-move' relay per target), so
   *  the DM's approve does not also queue the click-to-place. */
  forcedMoveByPlayer?: boolean | null;
  /** effect (0.8.363, T2 — utils/tableRelay effectRelay): a custom effect's name and note, and the numbers it carries. */
  customLabel?: string | null;
  note?: string | null;
  bonuses?: Record<string, number> | null;
  resist?: Record<string, number> | null;
  createdAt: unknown;
}

const PROMPTS_PATH = (campaignId: string) =>
  collection(getDb(), 'campaigns', campaignId, 'session', 'current', 'prompts');

/** Resolves the prompt's id (0.8.367 lane C: the sender follows it until a DM's screen lands it). */
export async function sendVttPrompt(
  campaignId: string,
  data: Omit<VttPrompt, 'id' | 'createdAt'>,
): Promise<string> {
  const ref = await addDoc(PROMPTS_PATH(campaignId), { ...data, createdAt: serverTimestamp() });
  return ref.id;
}

/**
 * 0.8.367 (lane C fix round): follow one prompt this user sent — `gone` is called once, when it no longer exists (a DM's
 * screen landed it: the landing claims and deletes it). The sender may read its own prompt (firestore.rules).
 */
export function watchVttPromptGone(campaignId: string, promptId: string, gone: () => void): Unsubscribe {
  let seen = false;
  let done = false;
  const unsub = onSnapshot(doc(PROMPTS_PATH(campaignId), promptId), (snap) => {
    if (snap.exists()) { seen = true; return; }
    if (!seen || done) return;
    done = true;
    gone();
  }, (err) => console.warn('Prompt watch failed:', err));
  return unsub;
}

export function watchVttPrompts(
  campaignId: string,
  toUid: string,
  cb: (prompts: VttPrompt[]) => void,
): Unsubscribe {
  const q = query(PROMPTS_PATH(campaignId), where('toUid', '==', toUid));
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map(d => ({ id: d.id, ...d.data() } as VttPrompt)));
  }, (err) => console.warn('Prompt watch failed:', err));
}

/**
 * 0.8.363 (lane T1): the prompts this member SENT that no one has handled yet — a player's initiative roll waiting for the
 * DM's tab ('join-initiative'). The "Roll initiative" button read only whether the player's row was in the order, so
 * after a reload (or on their phone) a roll the DM had not yet taken offered itself again and could be rolled twice.
 */
export function watchSentVttPrompts(
  campaignId: string,
  fromUid: string,
  cb: (prompts: VttPrompt[]) => void,
): Unsubscribe {
  const q = query(PROMPTS_PATH(campaignId), where('fromUid', '==', fromUid));
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map(d => ({ id: d.id, ...d.data() } as VttPrompt)));
  }, (err) => console.warn('Sent-prompt watch failed:', err));
}

/**
 * 0.8.363 (lane T2 item 1): send an 'effect' relay (utils/tableRelay effectRelay) into the writer's first free slot —
 * the prompt's id is `fx-<uid>-<n>`, n < `slots`, which is how firestore.rules caps the effects one player has waiting.
 * Resolves the slot used, 'full' when every slot still holds a prompt nobody has landed yet, or 'refused' (the rules
 * said no: a hidden token, no character in the campaign, a shape out of bounds). Never rejects.
 */
export async function sendEffectRelay(
  campaignId: string,
  uid: string,
  ids: readonly string[],
  data: Record<string, unknown>,
): Promise<number | 'full' | 'refused'> {
  try {
    return await runTransaction(getDb(), async (tx) => {
      const refs = ids.map(id => doc(PROMPTS_PATH(campaignId), id));
      const snaps = [];
      for (const r of refs) snaps.push(await tx.get(r));
      const free = snaps.findIndex(s => !s.exists());
      if (free < 0) return 'full' as const;
      tx.set(refs[free], { ...data, fromUid: uid, createdAt: serverTimestamp() });
      return free;
    });
  } catch (err) {
    console.info('[vtt] effect relay refused:', (err as { code?: string })?.code ?? err);
    return 'refused';
  }
}

/** 0.8.363 (T2): every 'effect' relay waiting in the session, whoever it is addressed to — a DM tab lands one addressed
 *  to a player who is away (play-by-post), as that player's own screen would. */
export function watchVttEffectPrompts(campaignId: string, cb: (prompts: VttPrompt[]) => void): Unsubscribe {
  const q = query(PROMPTS_PATH(campaignId), where('kind', '==', 'effect'));
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map(d => ({ id: d.id, ...d.data() } as VttPrompt)));
  }, (err) => console.warn('Effect prompt watch failed:', err));
}

export async function resolveVttPrompt(campaignId: string, promptId: string): Promise<void> {
  await deleteDoc(doc(PROMPTS_PATH(campaignId), promptId)).catch(() => {});
}

/**
 * 0.8.351 (V-PERM): take a prompt addressed to every DM of the table (TABLE_DMS) for this tab — a transaction that
 * reads it and deletes it, so when the owner's tab and a co-DM's both see it only one of them lands it. Resolves the
 * prompt as it was (the caller makes the write), or null when another tab took it first or the delete was refused.
 * Never rejects.
 * 0.8.369: `accept` is asked about the prompt as the transaction READ it, and a prompt it turns down is left where it
 * is. A sender's slot is reused, so the id a screen saw can hold that sender's next prompt by the time the claim runs
 * (another screen took the first): a player's screen then asked to delete a prompt addressed to someone else, which the
 * rules refuse.
 * When two screens claim the same prompt, the loser's commit is refused by the server and shows in the browser console
 * as a failed request: `failed-precondition` (400) on a DM tab, `permission-denied` (403) on a player's screen, because
 * the rules cannot read the addressee of a prompt that is already gone. That refusal is the claim working, not a fault;
 * it is caught below and the winner has landed the prompt.
 */
export async function claimVttPrompt(campaignId: string, promptId: string, accept?: (p: VttPrompt) => boolean): Promise<VttPrompt | null> {
  const ref = doc(PROMPTS_PATH(campaignId), promptId);
  try {
    return await runTransaction(getDb(), async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) return null;
      const prompt = { id: snap.id, ...snap.data() } as VttPrompt;
      if (accept && !accept(prompt)) return null;
      tx.delete(ref);
      return prompt;
    });
  } catch (err) {
    console.info('[vtt] relay prompt not claimed:', (err as { code?: string })?.code ?? err);
    return null;
  }
}

/**
 * 0.8.351 (V-PERM-B): claim a table-DM prompt AND make its write to a character's live doc in ONE transaction — a
 * heal on a character the DMs run, or a DM's queued surge change. The rules let a DM write a character's live doc only
 * through a campaign the character is linked to (or as its owner), so a DM tab the rules refuse must not take the prompt
 * from one they allow: a refused write fails the whole transaction and the prompt stays.
 *   'landed'  — the patch is written and the prompt deleted (`patch` null: nothing to change; the prompt is deleted)
 *   'gone'    — another tab took it first
 *   'no-live' — the character has no live doc yet (nothing written, the prompt stays; the caller may seed and retry)
 *   'refused' — this tab may not write that character (the prompt stays for a DM tab that may)
 * Never rejects.
 */
export async function claimVttPromptWithLivePatch(
  campaignId: string,
  promptId: string,
  charId: string,
  patchOf: (live: Record<string, unknown>, prompt: VttPrompt) => Record<string, unknown> | null,
): Promise<{ status: 'landed' | 'gone' | 'no-live' | 'refused'; prompt?: VttPrompt; patch?: Record<string, unknown> | null }> {
  const promptRef = doc(PROMPTS_PATH(campaignId), promptId);
  const liveRef = doc(getDb(), 'characters', charId, 'live', 'current');
  try {
    return await runTransaction(getDb(), async (tx) => {
      const snap = await tx.get(promptRef);
      if (!snap.exists()) return { status: 'gone' as const };
      const prompt = { id: snap.id, ...snap.data() } as VttPrompt;
      const live = await tx.get(liveRef);
      if (!live.exists()) return { status: 'no-live' as const, prompt };
      const patch = patchOf(live.data() as Record<string, unknown>, prompt);
      if (patch) tx.update(liveRef, { ...patch, updatedAt: serverTimestamp(), updatedBy: getAuth().currentUser?.uid ?? 'dm' });
      tx.delete(promptRef);
      return { status: 'landed' as const, prompt, patch };
    });
  } catch (err) {
    console.info('[vtt] table prompt left for another DM tab:', (err as { code?: string })?.code ?? err);
    return { status: 'refused' };
  }
}

/** DM requests a skill check from the table ("everyone give me a Nature check"). */
export interface RollRequest {
  id: string;
  skill: string;
  dc: number | null;
  /** null = everyone */
  targetUids: string[] | null;
  requestedBy: string;
}

export async function requestRoll(
  campaignId: string,
  req: Omit<RollRequest, 'id'>,
): Promise<void> {
  await updateDoc(SESSION_DOC_PATH(campaignId), {
    rollRequest: { ...req, id: crypto.randomUUID() },
  });
}

/** DM grants a player a free basic/at-will attack (an ally power like
 *  Splug's Cringe: "an ally can make an at-will or charge attack as a
 *  free action in his stead"). The target's client shows a banner; the
 *  attack itself goes through their normal power buttons. */
export interface FreeAttackGrant {
  id: string;
  /** null = everyone (rare; usually one player). */
  targetUids: string[] | null;
  /** What granted it — shown verbatim ("Splug — Cringe"). */
  source: string;
}
export async function grantFreeAttack(
  campaignId: string,
  grant: Omit<FreeAttackGrant, 'id'>,
): Promise<void> {
  await updateDoc(SESSION_DOC_PATH(campaignId), {
    freeAttackGrant: { ...grant, id: crypto.randomUUID() },
  });
}

/** DM reveals boxed text to the whole table (read-aloud object click). */
export async function broadcastReadAloud(campaignId: string, text: string): Promise<void> {
  await updateDoc(SESSION_DOC_PATH(campaignId), {
    readAloud: { id: crypto.randomUUID(), text },
  });
}

export async function clearRollRequest(campaignId: string): Promise<void> {
  await updateDoc(SESSION_DOC_PATH(campaignId), { rollRequest: null });
}

export async function addConnectedUser(campaignId: string, uid: string): Promise<void> {
  await setDoc(SESSION_DOC_PATH(campaignId), {
    connectedUsers: arrayUnion(uid),
  }, { merge: true });
}

export async function removeConnectedUser(campaignId: string, uid: string): Promise<void> {
  await setDoc(SESSION_DOC_PATH(campaignId), {
    connectedUsers: arrayRemove(uid),
  }, { merge: true });
}

// Presence writes for everyone who is NOT the DM/Co-DM (2026-09-11).
//
// The two helpers above use setDoc-merge, which on a MISSING document is a
// create — and the rules let a member touch `connectedUsers` on an update
// only, never a create (a player must not be able to conjure a session doc
// with no state/dmUid). `updateDoc` carries a currentDocument.exists
// precondition, so before the DM has opened the session these fail with
// `not-found` instead of writing a half-formed session document; the caller
// waits for the real one to appear rather than showing an error.
export async function addOwnPresence(campaignId: string, uid: string): Promise<void> {
  await updateDoc(SESSION_DOC_PATH(campaignId), { connectedUsers: arrayUnion(uid) });
}

export async function removeOwnPresence(campaignId: string, uid: string): Promise<void> {
  await updateDoc(SESSION_DOC_PATH(campaignId), { connectedUsers: arrayRemove(uid) });
}

export function watchSession(
  campaignId: string,
  cb: (session: VttSession | null) => void,
): Unsubscribe {
  return onSnapshot(SESSION_DOC_PATH(campaignId), (snap) => {
    cb(snap.exists() ? (snap.data() as VttSession) : null);
  }, (e) => console.warn('[watchSession] listener ended:', e?.code ?? e));
}

// ── Campaign materials (handouts) ────────────────────────────
//
// Files the DM uploads for the table: maps, handouts, PDFs, portraits.
// Doc:     /campaigns/{id}/materials/{materialId}
// Storage: campaign-materials/{campaignId}/{materialId}/{fileName}
//
// sharedWith: 'all' shares with every member; a uid array shares with those
// players only; [] keeps it DM-only. Per-player privacy is enforced by
// Firestore rules on the doc (the download URL is only discoverable there).

export interface CampaignMaterial {
  id: string;
  name: string;
  fileName: string;
  contentType: string;
  size: number;
  url: string;
  storagePath: string;
  sharedWith: 'all' | string[];
  uploadedBy: string;
  createdAt: unknown;
}

export const MATERIAL_MAX_BYTES = 20 * 1024 * 1024;

export async function uploadCampaignMaterial(
  campaignId: string,
  file: File,
): Promise<CampaignMaterial> {
  if (file.size > MATERIAL_MAX_BYTES) {
    throw new Error('File is larger than the 20 MB limit.');
  }
  const uid = getAuth().currentUser?.uid;
  if (!uid) throw new Error('Not signed in.');

  const { getStorageInstance } = await import('./firebase.js');
  const { ref: sRef, uploadBytes, getDownloadURL } = await import('firebase/storage');

  const db = getDb();
  const docRef = doc(collection(db, 'campaigns', campaignId, 'materials'));
  const storagePath = `campaign-materials/${campaignId}/${docRef.id}/${file.name}`;
  const fileRef = sRef(getStorageInstance(), storagePath);
  await uploadBytes(fileRef, file, { contentType: file.type || 'application/octet-stream' });
  const url = await getDownloadURL(fileRef);

  const material: Omit<CampaignMaterial, 'id'> = {
    name: file.name.replace(/\.[^.]+$/, ''),
    fileName: file.name,
    contentType: file.type || 'application/octet-stream',
    size: file.size,
    url,
    storagePath,
    sharedWith: [],   // DM-only until explicitly shared
    uploadedBy: uid,
    createdAt: serverTimestamp(),
  };
  await setDoc(docRef, material);
  return { id: docRef.id, ...material };
}

export async function updateMaterialSharing(
  campaignId: string,
  materialId: string,
  sharedWith: 'all' | string[],
): Promise<void> {
  await updateDoc(doc(getDb(), 'campaigns', campaignId, 'materials', materialId), { sharedWith });
}

export async function renameMaterial(
  campaignId: string,
  materialId: string,
  name: string,
): Promise<void> {
  await updateDoc(doc(getDb(), 'campaigns', campaignId, 'materials', materialId), { name });
}

export async function deleteCampaignMaterial(
  campaignId: string,
  material: CampaignMaterial,
): Promise<void> {
  const { getStorageInstance } = await import('./firebase.js');
  const { ref: sRef, deleteObject } = await import('firebase/storage');
  await deleteDoc(doc(getDb(), 'campaigns', campaignId, 'materials', material.id));
  // Best-effort: the doc is the source of truth; an orphaned blob is harmless.
  try { await deleteObject(sRef(getStorageInstance(), material.storagePath)); } catch { /* already gone */ }
}

/**
 * Live list of materials this user can see.
 *
 * Rules are not filters: an unconstrained query is denied outright unless
 * every possible doc is readable. The DM reads the whole collection; players
 * run two provably-allowed queries (shared-with-everyone + shared-with-me)
 * and merge them.
 */
export function watchCampaignMaterials(
  campaignId: string,
  opts: { isDm: boolean; uid: string },
  cb: (materials: CampaignMaterial[]) => void,
): Unsubscribe {
  const col = collection(getDb(), 'campaigns', campaignId, 'materials');
  const onErr = (err: { message: string }) => {
    console.warn('Materials watch failed (rules not deployed yet?):', err.message);
  };
  const toList = (snap: { docs: Array<{ id: string; data: () => unknown }> }) =>
    snap.docs.map(d => ({ id: d.id, ...(d.data() as object) } as CampaignMaterial));
  const sortDesc = (list: CampaignMaterial[]) =>
    list.sort((a, b) => ((b.createdAt as { seconds?: number })?.seconds ?? 0) - ((a.createdAt as { seconds?: number })?.seconds ?? 0));

  if (opts.isDm) {
    return onSnapshot(query(col, orderBy('createdAt', 'desc')), (snap) => cb(toList(snap)), (e) => { onErr(e); cb([]); });
  }

  const buckets = new Map<string, CampaignMaterial[]>();
  const emit = () => {
    const merged = new Map<string, CampaignMaterial>();
    for (const list of buckets.values()) for (const m of list) merged.set(m.id, m);
    cb(sortDesc([...merged.values()]));
  };
  const unsubAll = onSnapshot(query(col, where('sharedWith', '==', 'all')),
    (snap) => { buckets.set('all', toList(snap)); emit(); }, onErr);
  const unsubMine = onSnapshot(query(col, where('sharedWith', 'array-contains', opts.uid)),
    (snap) => { buckets.set('mine', toList(snap)); emit(); }, onErr);
  return () => { unsubAll(); unsubMine(); };
}

// ── Monster token images (0.8.363, D-1) ──────────

/** The DM team's remembered picture per monster in a campaign (utils/tokenImages.ts keys), as key → url. DM team only
 *  (firestore.rules `tokenImages`); a player sees the picture on the token itself. */
export function watchCampaignTokenImages(
  campaignId: string,
  cb: (images: Record<string, string>) => void,
): Unsubscribe {
  return onSnapshot(collection(getDb(), 'campaigns', campaignId, 'tokenImages'), (snap) => {
    const out: Record<string, string> = {};
    for (const d of snap.docs) {
      const url = (d.data() as { url?: unknown }).url;
      if (typeof url === 'string' && url) out[d.id] = url;
    }
    cb(out);
  }, (err) => {
    console.warn('Token images watch failed (rules not deployed yet?):', err.message);
    cb({});
  });
}

/** Remember (or, with a null url, forget) the picture every copy of a monster wears in this campaign. */
export async function setCampaignTokenImage(
  campaignId: string,
  key: string,
  monsterName: string,
  url: string | null,
): Promise<void> {
  const ref = doc(getDb(), 'campaigns', campaignId, 'tokenImages', key);
  if (!url) { await deleteDoc(ref); return; }
  const uid = getAuth().currentUser?.uid;
  if (!uid) throw new Error('Not signed in.');
  await setDoc(ref, { url, monsterName: monsterName.slice(0, 199), setBy: uid, updatedAt: serverTimestamp() });
}

// ── Attack effects for every seat (0.8.363, cPqkTY5A) ──

/** The last attack a DM's screen applied for a player, so every seat plays its effects (engine/fx/attackEffects.ts
 *  attackFxBroadcast — it names nothing the players may not see). One document, overwritten each time, under the
 *  session's mapState (members read, the DM team writes — no new rule). */
export interface AttackFxDoc {
  id: string;
  at: number;
  by: string;
  kind: string;
  attacker: { tokenId: string; side: 'party' | 'enemy' } | null;
  targets: Array<{ tokenId: string; outcome: string }>;
  /** 0.8.367 (lane P): the damage type (the colour) and the template, when the attack had them. */
  damageType?: string | null;
  area?: import('./engine/fx/attackEffects.js').AttackArea | null;
}
function attackFxRef(campaignId: string) {
  return doc(getDb(), 'campaigns', campaignId, 'session', 'current', 'mapState', 'attackFx');
}
export async function publishAttackFx(campaignId: string, fx: Omit<AttackFxDoc, 'id' | 'at' | 'by'>): Promise<void> {
  const by = getAuth().currentUser?.uid;
  if (!by) return;
  await setDoc(attackFxRef(campaignId), { ...fx, id: crypto.randomUUID(), at: Date.now(), by });
}
export function watchAttackFx(campaignId: string, cb: (fx: AttackFxDoc | null) => void): Unsubscribe {
  return onSnapshot(attackFxRef(campaignId), (snap) => cb(snap.exists() ? (snap.data() as AttackFxDoc) : null), () => cb(null));
}

// ── Campaign life: sessions, RSVPs, recaps, journal ──────────

/** 0.8.353 (F-SCHED2): the write-through of the Sessions card — `campaign.nextSession` follows the nearest confirmed
 *  session document (utils/sessionSchedule.ts planNextSessionMirror) so a tab still on the 0.8.350 card shows the right
 *  date. The value carries `sessionId`; the new reader then ignores it, and the onCampaignUpdated function sends no
 *  "next session scheduled" notice for it (the session's own notice went out). The DM team writes it (firestore.rules
 *  `writesNextSessionMirrorOnly` lets a co-DM write this one field). Nothing else schedules through this field now. */
export async function setNextSession(
  campaignId: string,
  next: { date: string; note?: string; sessionId: string } | null,
): Promise<void> {
  await updateDoc(doc(getDb(), 'campaigns', campaignId), { nextSession: next });
}

export async function setRsvp(campaignId: string, uid: string, status: 'yes' | 'no' | 'maybe'): Promise<void> {
  await setDoc(doc(getDb(), 'campaigns', campaignId, 'rsvp', uid), {
    status, updatedAt: serverTimestamp(),
  });
}

export function watchRsvps(campaignId: string, cb: (rsvps: Record<string, string>) => void): Unsubscribe {
  return onSnapshot(collection(getDb(), 'campaigns', campaignId, 'rsvp'), (snap) => {
    const out: Record<string, string> = {};
    for (const d of snap.docs) out[d.id] = (d.data() as { status: string }).status;
    cb(out);
  }, () => cb({}));
}

export interface SessionRecap {
  id: string;
  title: string;
  text: string;
  createdAt: unknown;
  /** Compendium mentions detected at save time (wiki rendering). */
  links?: Array<{ name: string; id: string }>;
}

export async function addRecap(
  campaignId: string, title: string, text: string,
  links: Array<{ name: string; id: string }> = [],
): Promise<void> {
  await addDoc(collection(getDb(), 'campaigns', campaignId, 'recaps'), {
    title, text, links: links.slice(0, 60), createdAt: serverTimestamp(),
  });
}

export async function updateRecap(
  campaignId: string, recapId: string, title: string, text: string,
  links: Array<{ name: string; id: string }> = [],
): Promise<void> {
  await setDoc(doc(getDb(), 'campaigns', campaignId, 'recaps', recapId), {
    title, text, links: links.slice(0, 60),
  }, { merge: true });
}

export async function deleteRecap(campaignId: string, recapId: string): Promise<void> {
  await deleteDoc(doc(getDb(), 'campaigns', campaignId, 'recaps', recapId));
}

export async function listRecaps(campaignId: string): Promise<SessionRecap[]> {
  const snap = await getDocs(query(
    collection(getDb(), 'campaigns', campaignId, 'recaps'),
    orderBy('createdAt', 'desc'), limit(20),
  ));
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as SessionRecap));
}

export type JournalCategory = 'npc' | 'location' | 'quest' | 'lore' | 'other';

export interface JournalEntry {
  id: string;
  title: string;
  category: JournalCategory;
  text: string;
  visibleToPlayers: boolean;
  /** Wiki: alternate names that [[link]] and auto-link to this entry
   *  ("Kavarr" / "The Broker"). Absent on pre-wiki entries. */
  aliases?: string[];
  /** Compendium mentions detected at save time — readers render these as
   *  stat-block links with zero lookups. */
  links?: Array<{ name: string; id: string }>;
  /** DM opt-out: render this entry without auto-linked names. */
  noAutoLink?: boolean;
  /** Small embedded illustration (compressed data URL ≤ ~150KB — Roll20
   *  handout art rides in; keep well under the 1MB doc limit). */
  imageDataUrl?: string;
  updatedAt: unknown;
}

export async function saveJournalEntry(
  campaignId: string,
  entry: {
    id?: string; title: string; category: JournalCategory; text: string;
    visibleToPlayers: boolean; aliases?: string[];
    links?: Array<{ name: string; id: string }>; noAutoLink?: boolean;
    imageDataUrl?: string;
  },
): Promise<void> {
  const col = collection(getDb(), 'campaigns', campaignId, 'journal');
  const ref = entry.id ? doc(col, entry.id) : doc(col);
  await setDoc(ref, {
    title: entry.title, category: entry.category, text: entry.text,
    visibleToPlayers: entry.visibleToPlayers,
    aliases: (entry.aliases ?? []).map(a => a.trim()).filter(Boolean).slice(0, 12),
    links: (entry.links ?? []).slice(0, 60).map(l => ({ name: l.name, id: l.id })),
    noAutoLink: entry.noAutoLink === true,
    ...(entry.imageDataUrl ? { imageDataUrl: entry.imageDataUrl } : {}),
    updatedAt: serverTimestamp(),
  }, { merge: true });
}

export async function deleteJournalEntry(campaignId: string, entryId: string): Promise<void> {
  await deleteDoc(doc(getDb(), 'campaigns', campaignId, 'journal', entryId));
}

/** Rules are not filters: players may only query visible entries. */
export async function listJournal(campaignId: string, isDm: boolean): Promise<JournalEntry[]> {
  const col = collection(getDb(), 'campaigns', campaignId, 'journal');
  const q = isDm ? query(col, orderBy('updatedAt', 'desc'))
    : query(col, where('visibleToPlayers', '==', true));
  const snap = await getDocs(q);
  const list = snap.docs.map(d => ({ id: d.id, ...d.data() } as JournalEntry));
  return list.sort((a, b) => ((b.updatedAt as { seconds?: number })?.seconds ?? 0) - ((a.updatedAt as { seconds?: number })?.seconds ?? 0));
}

/** Generic session-doc field update (skill challenge, rest prompts, ambience). */
export async function updateSessionFields(campaignId: string, fields: Record<string, unknown>): Promise<void> {
  await setDoc(SESSION_DOC_PATH(campaignId), fields, { merge: true });
}
