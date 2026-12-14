/**
 * The bug tracker's Discord mirror: one message per issue, edited in place (functions/issueDiscordCore.js).
 *
 * The maintainer, Nov 11 2026: "Before it changed the bug ticket in the discord's status and added my comment but now it
 * posts whole new ones underneath and leaves the old ones above." The function logs say why: 156 failed edits in 60
 * days, every one a rate limit (429), all on the four days a release resolved thirty tickets in a burst — and a failed
 * edit fell through to a new post.
 *
 * Run: node --import tsx --test tests/unit/tracker-discord.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
// @ts-expect-error — a plain JS module of the functions package
import { messageIdFor, patientFetch, postNotice, pushIssueEmbed } from '../../functions/issueDiscordCore.js';

interface Call { url: string; method: string }
const res = (status: number, body: unknown = {}) => ({
  ok: status >= 200 && status < 300, status,
  json: async () => body, text: async () => JSON.stringify(body),
  clone() { return this; },
});
/** A Discord that answers each call from a script; records what it was asked and how long callers waited. */
function discord(script: Array<ReturnType<typeof res>>) {
  const calls: Call[] = []; const waits: number[] = [];
  let i = 0;
  return {
    calls, waits,
    fetchFn: async (url: string, init: { method: string }) => { calls.push({ url, method: init.method }); return script[Math.min(i++, script.length - 1)]; },
    sleep: async (ms: number) => { waits.push(ms); },
    random: () => 0.5,
  };
}
const HOOK = 'https://discord.test/api/webhooks/1/t';
const EMBED = { title: 'A report' };
const push = (d: ReturnType<typeof discord>, messageId: string | null) =>
  pushIssueEmbed({ fetchFn: d.fetchFn, webhookUrl: HOOK, issueId: 'iss1', embed: EMBED, messageId, sleep: d.sleep, random: d.random });

describe('the tracker\'s Discord message is edited in place', () => {
  it('an issue with a message: one PATCH to that message, nothing posted', async () => {
    const d = discord([res(200)]);
    assert.deepEqual(await push(d, 'm1'), { action: 'edited' });
    assert.deepEqual(d.calls, [{ url: `${HOOK}/messages/m1`, method: 'PATCH' }]);
  });
  it('a new issue: one POST, and its id comes back to be stamped on the issue', async () => {
    const d = discord([res(200, { id: 'm9' })]);
    assert.deepEqual(await push(d, null), { action: 'posted', messageId: 'm9' });
    assert.deepEqual(d.calls, [{ url: `${HOOK}?wait=true`, method: 'POST' }]);
  });
});

describe('a rate limit is waited out — it never becomes a second message (the regression)', () => {
  it('429, 429, then through: the same message is edited; the waits are what Discord asked for plus a spread', async () => {
    const d = discord([res(429, { retry_after: 0.3 }), res(429, { retry_after: 0.4 }), res(200)]);
    assert.deepEqual(await push(d, 'm1'), { action: 'edited' });
    assert.deepEqual(d.calls.map(c => c.method), ['PATCH', 'PATCH', 'PATCH']);
    assert.deepEqual(d.waits, [300 + 250 + 750, 400 + 250 + 750], 'retry_after + 250 ms + half of the 1500 ms spread');
  });
  it('rate limited to the end: the edit is given up and NOTHING is posted', async () => {
    const d = discord([res(429, { retry_after: 0.3 })]);
    assert.deepEqual(await push(d, 'm1'), { action: 'gave-up', status: 429, during: 'edit' });
    assert.equal(d.calls.length, 7, 'seven tries');
    assert.ok(d.calls.every(c => c.method === 'PATCH'), 'not one POST');
  });
  it('Discord having a bad minute (500s): retried with a doubling wait, capped; given up without a post', async () => {
    const d = discord([res(500)]);
    assert.deepEqual(await push(d, 'm1'), { action: 'gave-up', status: 500, during: 'edit' });
    assert.ok(d.calls.every(c => c.method === 'PATCH'));
    assert.deepEqual(d.waits, [1750, 2750, 4750, 8750, 8750, 8750]);
  });
  it('two instances do not wait the same time (the spread is random)', async () => {
    const a = discord([res(429, { retry_after: 0.3 }), res(200)]); a.random = () => 0.1;
    const b = discord([res(429, { retry_after: 0.3 }), res(200)]); b.random = () => 0.9;
    await push(a, 'm1'); await push(b, 'm1');
    assert.notEqual(a.waits[0], b.waits[0]);
  });
  it('a permanent refusal (400) is not retried and not re-posted', async () => {
    const d = discord([res(400)]);
    assert.deepEqual(await push(d, 'm1'), { action: 'gave-up', status: 400, during: 'edit' });
    assert.equal(d.calls.length, 1);
  });
});

describe('only a message that is gone is posted again', () => {
  it('404 on the edit: the message was deleted in Discord — a new one, and its id', async () => {
    const d = discord([res(404), res(200, { id: 'm2' })]);
    assert.deepEqual(await push(d, 'm1'), { action: 'posted', messageId: 'm2' });
    assert.deepEqual(d.calls.map(c => c.method), ['PATCH', 'POST']);
  });
});

describe('a handler that sees no message id looks again before posting', () => {
  const noSleep = async () => {};
  it('the snapshot has the id: used as it is, the document is not read', async () => {
    let reads = 0;
    assert.equal(await messageIdFor({ snapshotId: 'm1', readId: async () => { reads += 1; return null; }, sleep: noSleep }), 'm1');
    assert.equal(reads, 0);
  });
  it('the report was just created: the create trigger posts at once', async () => {
    assert.equal(await messageIdFor({ snapshotId: null, isCreate: true, readId: async () => 'never read', sleep: noSleep }), null);
  });
  it('a comment a moment after the report: the id the create trigger is about to stamp is waited for', async () => {
    const answers = [null, null, 'm7'];
    const waits: number[] = [];
    const id = await messageIdFor({ snapshotId: undefined, readId: async () => answers.shift() ?? null, sleep: async (ms: number) => { waits.push(ms); } });
    assert.equal(id, 'm7');
    assert.deepEqual(waits, [1500, 3000]);
  });
  it('an issue that truly has none (its first post failed): null after the waits, and the handler posts', async () => {
    assert.equal(await messageIdFor({ snapshotId: null, readId: async () => null, sleep: noSleep }), null);
  });
});

describe('the small notices and the wiring', () => {
  it('a notice is a new message by design, posted with the same patience', async () => {
    const d = discord([res(429, { retry_after: 0.2 }), res(200)]);
    assert.equal(await postNotice({ fetchFn: d.fetchFn, webhookUrl: HOOK, embed: EMBED, sleep: d.sleep, random: d.random }), true);
    assert.deepEqual(d.calls.map(c => c.method), ['POST', 'POST']);
  });
  it('patientFetch returns a permanent answer at once', async () => {
    const d = discord([res(403)]);
    const r = await patientFetch(d.fetchFn, HOOK, { method: 'POST' }, { sleep: d.sleep, random: d.random });
    assert.equal(r.status, 403);
    assert.equal(d.calls.length, 1);
  });
  it('the triggers use the core: no bare fetch to the webhook is left, and the old fall-through is gone', () => {
    const index = fs.readFileSync('functions/index.js', 'utf8');
    assert.doesNotMatch(index, /await fetch\(BUG_WEBHOOK_URL/);
    assert.doesNotMatch(index, /reposting/);
    assert.match(index, /import \{ messageIdFor, postNotice, pushIssueEmbed \} from '\.\/issueDiscordCore\.js';/);
    assert.match(index, /await syncIssue\(event\.params\.issueId, issue, \{ isCreate: true \}\);/);
  });
  it('0.8.369: the Discord side never stops what the reporter is owed (no webhook: skipped; a failure: logged)', () => {
    const index = fs.readFileSync('functions/index.js', 'utf8');
    const sync = index.slice(index.indexOf('async function syncIssue('), index.indexOf('function notice('));
    // No https address in the secret (a copy without Discord): nothing is fetched and nothing throws.
    assert.match(sync, /const webhookUrl = bugWebhookUrl\(\);\s*if \(!webhookUrl\) return \{ action: 'skipped' \};/);
    assert.match(sync, /return \/\^https:\\\/\\\/\/i\.test\(url\) \? url : null;/);
    // Everything that reaches Discord or Firestore for the message sits inside the try: a thrown fetch is a logged give-up.
    assert.match(sync, /try \{[\s\S]*pushIssueEmbed\(\{[\s\S]*\} catch \(e\) \{\s*console\.warn\([^)]*\);\s*return \{ action: 'gave-up', status: 0, during: 'sync' \};\s*\}/);
    // The secret is read only through that one reader.
    assert.equal((index.match(/BUG_WEBHOOK_URL\.value\(\)/g) ?? []).length, 1);
    // The callers still do the reporter's side after it.
    const updated = index.slice(index.indexOf('export const onIssueUpdated'), index.indexOf('export const onIssueCommentCreated'));
    assert.ok(updated.indexOf('await syncIssue(') > 0 && updated.indexOf('await syncIssue(') < updated.indexOf("type: 'issue-status'"));
  });
  it('the scripts that resolve or comment on a ticket pace themselves', () => {
    for (const f of ['scripts/resolve-issue.mjs', 'scripts/comment-issue.mjs']) {
      const s = fs.readFileSync(f, 'utf8');
      assert.match(s, /TRACKER_PACE_MS/, f);
      assert.match(s, /await pace\(\);/, f);
    }
  });
});
