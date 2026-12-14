/**
 * Discord bug-report mirror.
 *
 * One embed per issue in the #bug-reports channel, edited in place as the
 * issue evolves: status changes recolor it, votes and comment counts update,
 * and the latest comment is quoted. The Discord message id is stamped on the
 * issue doc (discordMessageId) so create/update/comment all target the same
 * message.
 *
 * Secret: BUG_WEBHOOK_URL (Discord channel webhook).
 */
import { onDocumentCreated, onDocumentUpdated, onDocumentWritten } from 'firebase-functions/v2/firestore';
import { defineSecret } from 'firebase-functions/params';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { messageIdFor, postNotice, pushIssueEmbed } from './issueDiscordCore.js';
import { siteLink } from './site.js';

const BUG_WEBHOOK_URL = defineSecret('BUG_WEBHOOK_URL');

initializeApp();
const db = getFirestore();

/** Write an in-app notification (bell dropdown reads these live). */
async function notify(uid, { type, title, body, link }) {
  if (!uid || uid === 'admin') return;
  try {
    await db.collection('users').doc(uid).collection('notifications').add({
      type, title,
      body: body ?? null,
      link: link ?? null,
      read: false,
      createdAt: new Date(),
    });
  } catch (e) {
    console.warn('notify failed for', uid, e);
  }
}

/** The site owner's uid from meta/site (written only with the Admin SDK); null when it is missing or unreadable. */
async function siteOwnerUid() {
  try {
    const owner = (await db.collection('meta').doc('site').get()).data()?.ownerUid;
    return typeof owner === 'string' && owner ? owner : null;
  } catch (e) {
    console.warn('meta/site read failed:', e);
    return null;
  }
}

const STATUS_COLOR = {
  reported: 0xc9a227,      // gold — needs eyes
  acknowledged: 0x2e86de,  // blue — seen
  'needs-info': 0xe0975c,  // orange — waiting on the reporter
  'in-progress': 0x9b59b6, // purple — being worked
  resolved: 0x2ecc71,      // green — fixed
  closed: 0x95a5a6,        // grey
};

const trunc = (s, n) => {
  const t = String(s ?? '').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};
const cap = (s) => String(s ?? '').replace(/(^|-)\w/g, (c) => c.toUpperCase()).replace(/-/g, ' ');
/** needs-info reads as what it means to the reporter and the channel. */
const statusText = (s) => (s === 'needs-info' ? 'Waiting on reporter' : cap(s));

/** Build the embed for an issue doc (+ optional latest comment). */
function buildEmbed(issueId, issue, commentCount, latestComment) {
  const fields = [
    { name: 'Status', value: statusText(issue.status ?? 'reported'), inline: true },
    { name: 'Votes', value: `▲ ${issue.votes ?? 0}`, inline: true },
    { name: 'Comments', value: String(commentCount ?? 0), inline: true },
  ];
  const area = [issue.type, issue.area ?? issue.category].filter(Boolean).join(' · ');
  if (area) fields.push({ name: 'Kind', value: cap(area), inline: true });
  if (latestComment?.text) {
    fields.push({
      name: `Latest comment — ${trunc(latestComment.authorName ?? '?', 40)}`,
      value: trunc(latestComment.text, 240),
    });
  }
  const embed = {
    title: trunc(issue.title || 'Untitled report', 250),
    url: siteLink(`/bugs/${issueId}`) ?? undefined,
    description: trunc(issue.description ?? '', 900),
    color: STATUS_COLOR[issue.status] ?? STATUS_COLOR.reported,
    fields,
    footer: { text: `reported by ${issue.reporterName ?? issue.authorName ?? 'anonymous'}` },
  };
  const created = issue.createdAt?.toDate?.();
  if (created) embed.timestamp = created.toISOString();
  return embed;
}

/** Latest comment + count for an issue. */
async function commentInfo(issueId) {
  const col = db.collection('issues').doc(issueId).collection('comments');
  const [countSnap, latestSnap] = await Promise.all([
    col.count().get(),
    col.orderBy('createdAt', 'desc').limit(1).get(),
  ]);
  return {
    count: countSnap.data().count,
    latest: latestSnap.empty ? null : latestSnap.docs[0].data(),
  };
}

/**
 * Bring the issue's own Discord message up to date (functions/issueDiscordCore.js has the rules and their history:
 * one message per issue, edited in place; only a message that is gone is posted again; a rate limit is waited out and
 * never turned into a second post).
 */
async function syncIssue(issueId, issue, { isCreate = false } = {}) {
  // 0.8.369: the Discord side of a report is best effort. What the reporter is owed (the notice of a status change, a
  // report moving back onto the board when they answer) is done after this by the callers, and a webhook that was never
  // set up (a copy without Discord gives the secret a placeholder) or could not be reached used to throw here and stop
  // it. No webhook: nothing to do. A failure: logged, and the caller carries on.
  const webhookUrl = bugWebhookUrl();
  if (!webhookUrl) return { action: 'skipped' };
  try {
    const ref = db.collection('issues').doc(issueId);
    const { count, latest } = await commentInfo(issueId);
    const embed = buildEmbed(issueId, issue, count, latest);
    const messageId = await messageIdFor({
      snapshotId: issue.discordMessageId,
      isCreate,
      readId: async () => (await ref.get()).data()?.discordMessageId ?? null,
    });
    const out = await pushIssueEmbed({
      fetchFn: fetch, webhookUrl, issueId, embed, messageId,
      log: (m) => console.warn(m),
    });
    if (out.action === 'posted' && out.messageId && out.messageId !== issue.discordMessageId) {
      await ref.update({ discordMessageId: out.messageId });
    }
    return out;
  } catch (e) {
    console.warn(`issue ${issueId}: its Discord message was not updated:`, e?.message ?? e);
    return { action: 'gave-up', status: 0, during: 'sync' };
  }
}

/** The bug tracker's Discord webhook, or null when the secret holds no https address (a placeholder: no Discord). */
function bugWebhookUrl() {
  const url = String(BUG_WEBHOOK_URL.value() ?? '').trim();
  return /^https:\/\//i.test(url) ? url : null;
}

/** A small notice beside the board (a NEW message by design), with the same patience. */
function notice(tag, embed) {
  const webhookUrl = bugWebhookUrl();
  if (!webhookUrl) return Promise.resolve(false);
  return postNotice({ fetchFn: fetch, webhookUrl, embed, tag, log: (m) => console.warn(m) })
    .catch((e) => { console.warn(`${tag} failed:`, e); return false; });
}

export const onIssueCreated = onDocumentCreated(
  { document: 'issues/{issueId}', secrets: [BUG_WEBHOOK_URL] },
  async (event) => {
    const data = event.data?.data();
    if (!data) return;
    // A new report has no Discord message yet. The message id is ours to stamp, so one found on a just-created
    // document is ignored (the rules refuse it too): a new report always posts its own message and never edits
    // somebody else's.
    const { discordMessageId: _ignored, ...issue } = data;
    await syncIssue(event.params.issueId, issue, { isCreate: true });
  },
);

export const onIssueUpdated = onDocumentUpdated(
  { document: 'issues/{issueId}', secrets: [BUG_WEBHOOK_URL] },
  async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!before || !after) return;
    // Skip echo updates: our own discordMessageId stamp, or bare updatedAt
    // bumps (comment writes bump updatedAt — the comment trigger handles those).
    const IGNORE = new Set(['updatedAt', 'discordMessageId']);
    const keys = new Set([...Object.keys(before), ...Object.keys(after)].filter(k => !IGNORE.has(k)));
    const changed = [...keys].some(k => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
    if (!changed) return;
    await syncIssue(event.params.issueId, after);

    const issueId = event.params.issueId;
    // needs-info → reported is the reporter's own reply moving the report
    // back onto the board (onIssueCommentCreated); telling them their report
    // "is now Reported" right after they answered is noise.
    const answered = before.status === 'needs-info' && after.status === 'reported';
    if (before.status !== after.status && !answered) {
      await notify(after.reporterUid, {
        type: 'issue-status',
        title: after.status === 'needs-info'
          ? `Your report "${trunc(after.title ?? '', 60)}" is waiting on your reply`
          : `Your report "${trunc(after.title ?? '', 60)}" is now ${cap(after.status)}`,
        body: after.resolution ? trunc(after.resolution, 140) : null,
        link: `/bugs/${issueId}`,
      });
    }
    if ((after.votes ?? 0) > (before.votes ?? 0)) {
      await notify(after.reporterUid, {
        type: 'issue-vote',
        title: `Your report "${trunc(after.title ?? '', 60)}" got an upvote (${after.votes})`,
        link: `/bugs/${issueId}`,
      });
    }
  },
);

export const onIssueCommentCreated = onDocumentCreated(
  { document: 'issues/{issueId}/comments/{commentId}', secrets: [BUG_WEBHOOK_URL] },
  async (event) => {
    const issueId = event.params.issueId;
    const snap = await db.collection('issues').doc(issueId).get();
    if (!snap.exists) return;
    const issue = snap.data();
    await syncIssue(issueId, issue);

    // A user commenting on a RESOLVED/CLOSED issue is easy to miss — the
    // embed edits silently in place. Post a fresh, small notice so the
    // channel shows new activity (admin comments don't need the ping).
    const comment = event.data?.data();
    // The rules let only the site owner write isAdmin: true; the author is checked against meta/site here as well,
    // so a comment is treated as the site's only when the site owner wrote it.
    const isAdminComment = comment?.isAdmin === true && !!comment?.authorUid
      && comment.authorUid === await siteOwnerUid();

    // Waiting on reporter: needs-info stays out of the open count (the
    // Discord bot's status) until the reporter answers — their reply puts the
    // report back on the board as reported.
    if (issue.status === 'needs-info' && !isAdminComment && comment?.authorUid
        && comment.authorUid === issue.reporterUid) {
      try {
        await db.collection('issues').doc(issueId).update({
          status: 'reported', updatedAt: FieldValue.serverTimestamp(),
        });
        issue.status = 'reported';
        await notice('answer notice', {
              title: '💬 Reporter answered, back on the board',
              url: siteLink(`/bugs/${issueId}`) ?? undefined,
              description: `**${trunc(issue.title ?? '', 120)}**\n${trunc(comment?.authorName ?? '?', 40)}: ${trunc(comment?.text ?? '', 300)}`,
              color: 0xe67e22,
            });
      } catch (e) { console.warn('needs-info reopen failed:', e); }
    }

    // In-app notifications: the reporter and everyone who commented earlier
    // hear about new replies (except the person who just wrote this one).
    try {
      const authorUid = comment?.authorUid;
      const commenters = await db.collection('issues').doc(issueId).collection('comments').get();
      const uids = new Set(commenters.docs.map(d => d.data().authorUid));
      uids.add(issue.reporterUid);
      uids.delete(authorUid);
      const title = `${comment?.authorName ?? 'Someone'} commented on "${trunc(issue.title ?? '', 60)}"`;
      await Promise.all([...uids].map(uid => notify(uid, {
        type: 'issue-comment', title,
        body: trunc(comment?.text ?? '', 140),
        link: `/bugs/${issueId}`,
      })));
    } catch (e) { console.warn('comment notifications failed:', e); }
    // Reopen-with-comment: ONE combined notice (the status flip follows the
    // comment, and the main embed edits in place). Plain comments on a
    // resolved report still get the small orange notice so they aren't
    // missed; admin comments are already visible via the embed's "Latest
    // comment" edit and need no extra message.
    if (comment?.action === 'reopen') {
      await notice('reopen notice', {
            title: '🔓 Report reopened',
            url: siteLink(`/bugs/${issueId}`) ?? undefined,
            description: `**${trunc(issue.title ?? '', 120)}**\n${trunc(comment?.authorName ?? '?', 40)}: ${trunc(comment?.text ?? '', 300)}`,
            color: 0xe74c3c, // red — back on the board
          });
    } else if (!isAdminComment && ['resolved', 'closed'].includes(issue.status ?? '')) {
      await notice('comment notice', {
            title: `💬 New comment on a ${cap(issue.status)} report`,
            url: siteLink(`/bugs/${issueId}`) ?? undefined,
            description: `**${trunc(issue.title ?? '', 120)}**\n${trunc(comment?.authorName ?? '?', 40)}: ${trunc(comment?.text ?? '', 300)}`,
            color: 0xe67e22, // orange — needs eyes despite the green status
          });
    }
  },
);

/**
 * Handout sharing → notify the players who just gained access.
 * sharedWith is 'all' (every member) or an array of uids.
 */
export const onMaterialShared = onDocumentWritten(
  'campaigns/{campaignId}/materials/{materialId}',
  async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!after) return; // deleted

    const wasAll = before?.sharedWith === 'all';
    const isAll = after.sharedWith === 'all';
    const beforeSet = new Set(Array.isArray(before?.sharedWith) ? before.sharedWith : []);
    const afterList = Array.isArray(after.sharedWith) ? after.sharedWith : [];

    let newlyShared = [];
    if (isAll && !wasAll) {
      // Everyone in the campaign except the DM
      const camp = await db.collection('campaigns').doc(event.params.campaignId).get();
      const c = camp.exists ? camp.data() : null;
      newlyShared = (c?.memberUids ?? []).filter((u) => u !== c?.dmUid);
    } else if (!isAll) {
      newlyShared = afterList.filter((u) => !beforeSet.has(u) && u !== after.uploadedBy);
    }
    if (newlyShared.length === 0) return;

    await Promise.all(newlyShared.map((uid) => notify(uid, {
      type: 'handout',
      title: `The DM shared a handout with you: ${trunc(after.name ?? 'a file', 60)}`,
      link: `/campaign/${event.params.campaignId}`,
    })));
  },
);

/** Campaign doc changes → notify members (session scheduling, new homebrew packs). */
export const onCampaignUpdated = onDocumentUpdated(
  'campaigns/{campaignId}',
  async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!before || !after) return;

    const memberUids = (after.memberUids ?? []).filter((u) => u !== after.dmUid);

    // Next-session scheduling → notify members to RSVP. 0.8.353 (F-SCHED2): a value with `sessionId` is the Sessions
    // card's mirror of a confirmed sessions/ document (written for tabs still on the 0.8.350 card); that session's
    // own notice (onCampaignSessionWritten) already went out, so the mirror sends nothing.
    const b = JSON.stringify(before.nextSession ?? null);
    const a = JSON.stringify(after.nextSession ?? null);
    if (a !== b && after.nextSession?.date && !after.nextSession?.sessionId) {
      const when = after.nextSession.date;
      await Promise.all(memberUids.map((uid) => notify(uid, {
        type: 'session',
        title: `${trunc(after.name ?? 'Your campaign', 60)}: next session scheduled`,
        body: `${when}${after.nextSession.note ? ' — ' + trunc(after.nextSession.note, 100) : ''} · RSVP on the campaign page`,
        link: `/campaign/${event.params.campaignId}`,
      })));
    }

    // Newly attached homebrew packs → tell members they can enable them
    const beforePacks = new Set(before.settings?.allowedPackIds ?? []);
    const newPackIds = (after.settings?.allowedPackIds ?? []).filter((id) => !beforePacks.has(id));
    if (newPackIds.length > 0 && memberUids.length > 0) {
      const names = [];
      for (const pid of newPackIds.slice(0, 5)) {
        try {
          const snap = await db.collection('homebrewPacks').doc(pid).get();
          if (snap.exists) names.push(snap.data().name ?? 'a homebrew pack');
        } catch { /* unreadable — skip name */ }
      }
      const label = names.length > 0 ? names.join(', ') : `${newPackIds.length} pack(s)`;
      await Promise.all(memberUids.map((uid) => notify(uid, {
        type: 'homebrew-pack',
        title: `New homebrew in ${trunc(after.name ?? 'your campaign', 50)}`,
        body: `${trunc(label, 120)} — enable it from the campaign page to use it in the builder`,
        link: `/campaign/${event.params.campaignId}`,
      })));
    }
  },
);

/** New session recap → notify every member. */
export const onRecapCreated = onDocumentCreated(
  'campaigns/{campaignId}/recaps/{recapId}',
  async (event) => {
    const recap = event.data?.data();
    if (!recap) return;
    const camp = await db.collection('campaigns').doc(event.params.campaignId).get();
    if (!camp.exists) return;
    const c = camp.data();
    const uids = (c.memberUids ?? []).filter((u) => u !== c.dmUid);
    await Promise.all(uids.map((uid) => notify(uid, {
      type: 'recap',
      title: `New session recap in ${trunc(c.name ?? 'your campaign', 50)}`,
      body: trunc(recap.title ?? recap.text ?? '', 120),
      link: `/campaign/${event.params.campaignId}`,
    })));
  },
);

// Campaign messaging (plans/messaging/MESSAGING-PLAN.md): inbox rows, grouped
// message bells, system lines, the DM team conversation and every cleanup.
// Private by design: none of these post to Discord.
export * from './messaging.js';

// Crash alerting (O-OPS, Nov 2026): a new error cluster, or a cluster passing 5 reports in an hour, posts once to
// the private crash channel (CRASH_ALERT_WEBHOOK_URL), at most once per cluster per 6 hours.
export * from './crashAlert.js';

// Session scheduler (F-SCHED, 0.8.351): players hear when the DM proposes times, changes them (votes reset) or
// confirms one.
export * from './sessions.js';

// The campaign table tells Discord (0.8.363): turn pings, a reminder, and the public log mirrored to the
// channels a DM bound with the site's bot (`/heroic link`). Nothing is sent for a campaign that is not bound.
export * from './discordTable.js';

// Homebrew pack ratings: a pack's ratingCount / ratingAverage are recounted from its ratings documents whenever one
// is written or removed. Clients no longer write those two numbers.
export * from './packRatings.js';
