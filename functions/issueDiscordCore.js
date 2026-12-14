/**
 * The bug tracker's Discord mirror — the part that talks to Discord, kept apart from the triggers so it can be tested
 * (tests/unit/tracker-discord.test.ts).
 *
 * One message per issue, edited in place. That is the whole contract, and for two years it held. From Nov 3 2026 it
 * stopped holding on the days a release resolved thirty tickets in a burst (function logs: 49, 35, 48 and 24 failed
 * edits on Nov 3, 5, 6 and 11 — every one a 429, none in the two months before): Discord allows a webhook about five
 * requests in two seconds, each ticket's comment and status flip is two edits from two function instances that know
 * nothing of each other, their four retries ran out together, and a failed edit FELL THROUGH to "post a new message".
 * So a rate limit turned into a second embed under the first, with the first left stale above it.
 *
 * The rules now:
 *   - a message is re-posted only when Discord says it is GONE (404). A rate limit or a server error is waited out,
 *     with the wait Discord asks for plus a random spread so the instances stop colliding; if it still fails, the
 *     edit is given up (and logged) — the embed is brought up to date by the issue's next change. Never a new post.
 *   - a handler that sees no message id on its snapshot looks at the document again before posting: the create
 *     trigger may be a moment from stamping it, and two posts for one new report was the same fault in small.
 *
 * Pure of Firebase: `fetchFn`, `sleep`, `random` and `log` are handed in.
 */

import { site } from './site.js';

/** Statuses that are worth waiting for: a rate limit, or Discord having a bad minute. */
const transient = (status) => status === 429 || status >= 500;

/**
 * fetch with patience. Returns the last Response (ok or not). 4xx other than 429 is permanent and returned at once.
 * The wait before try n+1 is Discord's `retry_after` when it gives one (429), else 1 s doubling, plus up to
 * `spreadMs` of random spread; capped so the whole thing stays inside a function's minute.
 */
export async function patientFetch(fetchFn, url, init, opts = {}) {
  const { tries = 7, spreadMs = 1500, capMs = 8000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), random = Math.random, log = () => {}, tag = '' } = opts;
  let res;
  for (let i = 0; i < tries; i++) {
    res = await fetchFn(url, init);
    if (res.ok || !transient(res.status)) return res;
    if (i === tries - 1) break;
    let waitMs = Math.min(capMs, 1000 * 2 ** i);
    if (res.status === 429) {
      const body = await res.clone().json().catch(() => null);
      if (body && typeof body.retry_after === 'number') waitMs = Math.min(capMs, Math.ceil(body.retry_after * 1000) + 250);
    }
    waitMs += Math.floor(random() * spreadMs);
    log(`discord ${res.status}${tag ? ` for ${tag}` : ''} — retry ${i + 1}/${tries - 1} in ${waitMs}ms`);
    await sleep(waitMs);
  }
  return res;
}

/**
 * Bring an issue's Discord message up to date.
 *   { action: 'edited' }                      the issue's own message now shows the embed
 *   { action: 'posted', messageId }           there was no message (or it was deleted in Discord): a new one
 *   { action: 'gave-up', status, during }     Discord would not take it; nothing was posted in its place
 */
export async function pushIssueEmbed({ fetchFn, webhookUrl, issueId, embed, messageId, username = `${site().name} Bugs`, sleep, random, log = () => {} }) {
  const opts = { sleep, random, log, tag: issueId };
  if (messageId) {
    const res = await patientFetch(fetchFn, `${webhookUrl}/messages/${messageId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ embeds: [embed] }),
    }, opts);
    if (res.ok) return { action: 'edited' };
    // Only a message that no longer exists is replaced. (Before: any failure was — a rate limit posted a duplicate.)
    if (res.status !== 404) {
      log(`edit failed for ${issueId} (${res.status}) — left as it is; the next change to the issue edits it`);
      return { action: 'gave-up', status: res.status, during: 'edit' };
    }
    log(`the message of ${issueId} is gone from Discord (404) — posting a new one`);
  }
  const res = await patientFetch(fetchFn, `${webhookUrl}?wait=true`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, embeds: [embed] }),
  }, opts);
  if (!res.ok) {
    log(`webhook post failed for ${issueId}: ${res.status}`);
    return { action: 'gave-up', status: res.status, during: 'post' };
  }
  const msg = await res.json().catch(() => null);
  return { action: 'posted', messageId: msg?.id ?? null };
}

/**
 * The message id to edit, for a handler whose snapshot shows none. `readId` reads the issue document's current
 * `discordMessageId`. A created report posts at once (`isCreate`); any other handler looks again — at once, then
 * after each wait in `waitsMs` — because the create trigger stamps the id a moment after it posts, and a comment or
 * an edit made in that moment must land on that message, not beside it.
 */
export async function messageIdFor({ snapshotId, isCreate = false, readId, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), waitsMs = [1500, 3000] }) {
  if (snapshotId) return snapshotId;
  if (isCreate) return null;
  let id = await readId();
  for (const ms of waitsMs) {
    if (id) break;
    await sleep(ms);
    id = await readId();
  }
  return id || null;
}

/**
 * A small notice beside the board (a reporter's answer, a reopening, a comment on a resolved report): a NEW message by
 * design. Patient like the rest; a failure is logged and dropped.
 */
export async function postNotice({ fetchFn, webhookUrl, embed, username = `${site().name} Bugs`, sleep, random, log = () => {}, tag = 'notice' }) {
  const res = await patientFetch(fetchFn, webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, embeds: [embed] }),
  }, { sleep, random, log, tag });
  if (!res.ok) log(`${tag} failed: ${res.status}`);
  return res.ok;
}
