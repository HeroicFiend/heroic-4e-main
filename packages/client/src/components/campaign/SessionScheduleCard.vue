<script setup lang="ts">
/**
 * Sessions card — 0.8.351 (F-SCHED, Discord Nov 5): several sessions per campaign. The DM team proposes
 * times for each; every member votes per time (yes / maybe / no) per session; the DM confirms one. Past sessions fold
 * into a "Past" list. The line at the top is the next session: the nearest confirmed one, else the best-voted time of
 * the soonest open vote.
 *
 * 0.8.353 (F-SCHED2, plan decision 9): changing ONE time resets the votes on that time only (it is stored under a new
 * id); adding a time starts it with no votes; removing one drops its votes; a title/note edit keeps everything. The
 * "Times changed — vote again" note names the times to vote on. Past sessions are read-only (the rules refuse a vote
 * after the session's `lockAt`) and show their votes. Times are shown in the viewer's zone with its name; an old
 * value with no zone says "(time zone not recorded)". The DM team's card keeps `campaign.nextSession` the mirror of
 * the nearest confirmed session, so a tab still on the 0.8.350 card shows the right date.
 *
 * The rules are utils/sessionSchedule.ts (unit-tested), the writes firebaseSessions.ts, the security rules
 * firestore.rules `sessions/` (scripts/check-session-rules.mjs). Players are notified by the onCampaignSessionWritten
 * function (functions/sessions.js).
 */
import { ref, computed, watch, onMounted, onUnmounted, reactive } from 'vue';
import { watchRsvps } from '../../firebaseCampaigns.js';
import {
  watchSessions, watchSessionVotes, createSession, saveSession, confirmSessionTime, deleteSession, setSessionVote,
  syncNextSessionMirror,
} from '../../firebaseSessions.js';
import {
  splitSessions, pickNextSession, withLegacySession, votesWithLegacy, currentVotes, voteResetInfo, tally,
  sortedOptions, planSessionSave, localInputToIso, isoToLocalInput, newOptionId, formatSessionTime, isPastSession,
  planNextSessionMirror, votesOnTime, SESSION_PICKS, MAX_SESSION_OPTIONS,
  type CampaignSession, type SessionVote, type SessionPick, type LegacyNextSession,
} from '../../utils/sessionSchedule.js';
import { confirmDialog } from '../../composables/useConfirmDialog.js';

const props = defineProps<{
  campaignId: string;
  /** The DM team (owner, dm, co-dm): create, edit, confirm, delete. */
  canEdit: boolean;
  /** The campaign's owner: the only one who may clear an old single-session field. */
  isOwner: boolean;
  currentUid: string;
  nextSession: LegacyNextSession | null | undefined;
  members: Array<{ uid: string; username: string }>;
}>();

const sessionDocs = ref<CampaignSession[]>([]);
/** The last sessions snapshot came from the server (not a cache or a pending local write). */
const serverSynced = ref(false);
const rsvps = ref<Record<string, string>>({});
const voteDocs = reactive<Record<string, SessionVote[]>>({});
const nowMs = ref(Date.now());
const errorMsg = ref('');
const busy = ref(false);
const pastOpen = ref(false);
/** How many past sessions load their votes when the Past list is open. */
const PAST_VOTES_LIMIT = 20;

const voteUnsubs = new Map<string, () => void>();
let unsubSessions: (() => void) | null = null;
let unsubRsvps: (() => void) | null = null;
let tick: ReturnType<typeof setInterval> | null = null;

onMounted(() => {
  unsubSessions = watchSessions(props.campaignId, (list, meta) => {
    sessionDocs.value = list;
    serverSynced.value = !meta.fromCache;
  });
  unsubRsvps = watchRsvps(props.campaignId, (r) => { rsvps.value = r; });
  tick = setInterval(() => { nowMs.value = Date.now(); }, 60_000);
});
onUnmounted(() => {
  unsubSessions?.();
  unsubRsvps?.();
  for (const u of voteUnsubs.values()) u();
  voteUnsubs.clear();
  if (tick) clearInterval(tick);
});

const allSessions = computed(() => withLegacySession(sessionDocs.value, props.nextSession));
const split = computed(() => splitSessions(allSessions.value, nowMs.value));
const upcoming = computed(() => split.value.upcoming);
const past = computed(() => split.value.past);

// One vote listener per upcoming session that is a document (the legacy one reads rsvp/), and per past session while
// the Past list is open (0.8.353: past sessions show their votes).
watch(() => [
  ...upcoming.value.filter((s) => !s.legacy).map((s) => s.id),
  ...(pastOpen.value ? past.value.filter((s) => !s.legacy).slice(0, PAST_VOTES_LIMIT).map((s) => s.id) : []),
].join('|'), (key) => {
  const want = new Set(key ? key.split('|') : []);
  for (const [id, u] of voteUnsubs) {
    if (!want.has(id)) { u(); voteUnsubs.delete(id); delete voteDocs[id]; }
  }
  for (const id of want) {
    if (voteUnsubs.has(id)) continue;
    voteUnsubs.set(id, watchSessionVotes(props.campaignId, id, (v) => { voteDocs[id] = v; }));
  }
}, { immediate: true });

function votesFor(s: CampaignSession): SessionVote[] {
  return votesWithLegacy(s, s.legacy ? [] : (voteDocs[s.id] ?? []), rsvps.value);
}
const votesBySession = computed(() => Object.fromEntries(allSessions.value.map((s) => [s.id, votesFor(s)])));
const next = computed(() => pickNextSession(allSessions.value, votesBySession.value, nowMs.value));

const nameOf = computed(() => new Map(props.members.map((m) => [m.uid, m.username])));
function names(uids: string[]): string {
  return uids.map((u) => nameOf.value.get(u) ?? 'someone').join(', ');
}

function myVote(s: CampaignSession): SessionVote | undefined {
  return currentVotes(s, votesBySession.value[s.id] ?? []).find((v) => v.uid === props.currentUid);
}
function myRawVote(s: CampaignSession): SessionVote | undefined {
  return (votesBySession.value[s.id] ?? []).find((v) => v.uid === props.currentUid);
}
/** The "Times changed — vote again" note for this member: which times are new since they voted, or null. The DM team
 *  changed the times themselves; the note is for players. */
function resetNote(s: CampaignSession): string | null {
  if (!props.currentUid || props.canEdit) return null;
  const info = voteResetInfo(s, myRawVote(s));
  if (!info) return null;
  if (info.newTimes.length) return `Times changed — vote again on ${info.newTimes.map((t) => pretty(t.at)).join(' · ')}.`;
  return info.lost === 1
    ? 'A time you voted on was removed. Your votes on the other times still count.'
    : 'Times you voted on were removed. Your votes on the other times still count.';
}
function isNewForMe(s: CampaignSession, optionId: string): boolean {
  if (props.canEdit) return false;
  return !!voteResetInfo(s, myRawVote(s))?.newTimes.some((t) => t.id === optionId);
}

// ── times ──────────────────────────────────────────────────────────────────────────────
function pretty(at: string): string {
  return formatSessionTime(at).text;
}
function zoneUnknown(at: string): boolean {
  return !!at && !formatSessionTime(at).zoneKnown;
}
function chosenAt(s: CampaignSession): string | null {
  return s.chosenOptionId ? s.options[s.chosenOptionId]?.at ?? null : null;
}

// ── 0.8.353 (item 3): the old field follows the confirmed session ─────────────────────
let mirrorBusy = false;
let mirrorTried = '';
watch([sessionDocs, () => props.nextSession, serverSynced, nowMs, () => props.canEdit], async () => {
  if (!props.canEdit || !serverSynced.value || mirrorBusy) return;
  const plan = planNextSessionMirror(sessionDocs.value, props.nextSession, nowMs.value);
  if (!plan.write) { mirrorTried = ''; return; }
  const key = JSON.stringify(plan.value);
  if (key === mirrorTried) return; // tried once (refused, or the campaign doc has not caught up): do not loop
  mirrorTried = key;
  mirrorBusy = true;
  try {
    await syncNextSessionMirror(props.campaignId, sessionDocs.value, props.nextSession, nowMs.value);
  } catch (e) {
    console.warn('[sessions] nextSession write-through refused', e);
  } finally {
    mirrorBusy = false;
  }
});

// ── voting ─────────────────────────────────────────────────────────────────────────────
async function pick(s: CampaignSession, optionId: string, p: SessionPick) {
  errorMsg.value = '';
  if (isPastSession(s, Date.now())) { errorMsg.value = 'Voting on this session has closed — it is in the past.'; return; }
  const picks = { ...(myVote(s)?.picks ?? {}) };
  if (picks[optionId] === p && !s.legacy) delete picks[optionId];
  else picks[optionId] = p;
  try {
    await setSessionVote(props.campaignId, s, props.currentUid, picks);
  } catch (e) {
    errorMsg.value = `Your vote did not save: ${(e as Error).message}`;
  }
}

// ── the DM's editor ────────────────────────────────────────────────────────────────────
interface DraftTime { id: string; local: string }
const editingId = ref<string | null>(null);   // a session id, or 'new'
const draftTitle = ref('');
const draftNote = ref('');
const draftTimes = ref<DraftTime[]>([]);

function startNew() {
  editingId.value = 'new';
  draftTitle.value = '';
  draftNote.value = '';
  draftTimes.value = [{ id: newOptionId(), local: '' }];
  errorMsg.value = '';
}
function startEdit(s: CampaignSession) {
  editingId.value = s.id;
  draftTitle.value = s.title;
  draftNote.value = s.note ?? '';
  draftTimes.value = sortedOptions(s).map((o) => ({ id: o.id, local: isoToLocalInput(o.at) }));
  if (!draftTimes.value.length) draftTimes.value = [{ id: newOptionId(), local: '' }];
  errorMsg.value = '';
}
function cancelEdit() { editingId.value = null; }
function addTime() {
  if (draftTimes.value.length < MAX_SESSION_OPTIONS) draftTimes.value.push({ id: newOptionId(), local: '' });
}
function removeTime(id: string) { draftTimes.value = draftTimes.value.filter((t) => t.id !== id); }

/** The draft's times as stored options. A time the DM did not touch keeps its stored value exactly (re-encoding it
 *  would read as an edit and reset its votes). */
function draftOptions(before: CampaignSession | null): Record<string, { at: string }> {
  const out: Record<string, { at: string }> = {};
  for (const t of draftTimes.value) {
    if (!t.local) continue;
    const prev = before?.options[t.id]?.at;
    out[t.id] = { at: prev && isoToLocalInput(prev) === t.local ? prev : localInputToIso(t.local) };
  }
  return out;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The confirm text for a save that resets votes on some times — each time named with what it loses. */
function resetMessage(before: CampaignSession, plan: ReturnType<typeof planSessionSave>): { text: string; lost: number } {
  const votes = votesFor(before);
  const parts: string[] = [];
  let lost = 0;
  for (const c of plan.changed) {
    const n = votesOnTime(before, votes, c.fromId as string);
    lost += n;
    parts.push(`Changing ${pretty(c.fromAt ?? '')} to ${pretty(c.at)} resets ${n ? `the ${plural(n, 'vote', 'votes')}` : 'the votes (none yet)'} on that time.`);
  }
  for (const r of plan.removed) {
    const n = votesOnTime(before, votes, r.id);
    lost += n;
    parts.push(`Removing ${pretty(r.at)} drops ${n ? `its ${plural(n, 'vote', 'votes')}` : 'it (no votes yet)'}.`);
  }
  if (plan.added.length) parts.push(`${plural(plan.added.length, 'new time starts', 'new times start')} with no votes.`);
  parts.push('Votes on the other times are kept, and players whose votes reset see "Times changed — vote again".');
  if (before.chosenOptionId && !plan.chosenOptionId) parts.push('The confirmed time is one of these, so it is cleared too; confirm one again once they have voted.');
  return { text: parts.join(' '), lost };
}

async function saveDraft() {
  errorMsg.value = '';
  const before = editingId.value === 'new' ? null : allSessions.value.find((s) => s.id === editingId.value) ?? null;
  const draft = { title: draftTitle.value, note: draftNote.value, options: draftOptions(before) };
  if (!draft.title.trim()) { errorMsg.value = 'Give the session a title.'; return; }
  busy.value = true;
  try {
    if (!before) {
      await createSession(props.campaignId, props.currentUid, draft);
    } else {
      const plan = planSessionSave(before, draft);
      if (plan.resetsVotes) {
        const msg = resetMessage(before, plan);
        const clearsConfirm = !!before.chosenOptionId && !plan.chosenOptionId;
        if (msg.lost > 0 || clearsConfirm) {
          const ok = await confirmDialog({
            title: msg.lost ? 'Reset the votes on the changed times?' : 'Clear the confirmed time?',
            message: msg.text,
            confirmLabel: msg.lost ? 'Change times, reset those votes' : 'Change times',
          });
          if (!ok) return;
        }
      }
      await saveSession(props.campaignId, before, draft, { uid: props.currentUid, isOwner: props.isOwner });
    }
    editingId.value = null;
  } catch (e) {
    errorMsg.value = `Could not save the session: ${(e as Error).message}`;
  } finally {
    busy.value = false;
  }
}

async function confirmTime(s: CampaignSession, optionId: string | null) {
  errorMsg.value = '';
  try {
    await confirmSessionTime(props.campaignId, s, optionId, { uid: props.currentUid, isOwner: props.isOwner });
  } catch (e) {
    errorMsg.value = `Could not confirm the time: ${(e as Error).message}`;
  }
}

async function remove(s: CampaignSession) {
  errorMsg.value = '';
  const ok = await confirmDialog({
    title: 'Delete session?',
    message: `This deletes "${s.title}" and everyone's votes on it.`,
    confirmLabel: 'Delete',
  });
  if (!ok) return;
  try {
    // A mirror of a session document is not an old session of its own (sessionId set).
    const legacyFieldSet = !!props.nextSession?.date && !props.nextSession?.sessionId;
    await deleteSession(props.campaignId, s, { isOwner: props.isOwner, legacyFieldSet });
  } catch (e) {
    errorMsg.value = (e as Error).message;
  }
}

const PICK_ICON: Record<SessionPick, string> = { yes: '✓', maybe: '?', no: '✗' };
const PICK_TITLE: Record<SessionPick, string> = { yes: 'I can make it', maybe: 'Maybe', no: "Can't make it" };
</script>

<template>
  <div class="info-card session-card ss-card--wide" data-testid="session-card">
    <div class="ss-top">
      <div class="card-label">Sessions</div>
      <button v-if="canEdit && editingId !== 'new'" class="ss-btn ss-btn--primary" data-testid="ss-new" @click="startNew">+ New session</button>
    </div>

    <div class="ss-next" data-testid="ss-next">
      <template v-if="next?.confirmed">
        <UiGlyph name="calendar" /> <strong>Next session:</strong> {{ pretty(next.at) }} — {{ next.session.title }}
        <span v-if="zoneUnknown(next.at)" class="ss-muted ss-tz-hint">(time zone not recorded)</span>
      </template>
      <template v-else-if="next">
        <UiGlyph name="vote" /> <strong>Leading:</strong> {{ pretty(next.at) }} — {{ next.session.title }}
        <span class="ss-muted">({{ next.yes }} yes, not confirmed yet)</span>
      </template>
      <template v-else>
        <span class="ss-muted">{{ canEdit ? 'No session scheduled. Add one and propose times for your players to vote on.' : "The DM hasn't scheduled the next session yet." }}</span>
      </template>
    </div>

    <p v-if="errorMsg" class="ss-error" role="alert">{{ errorMsg }}</p>

    <!-- New session -->
    <div v-if="editingId === 'new'" class="ss-editor" data-testid="ss-editor">
      <input v-model="draftTitle" class="ss-input" placeholder="Title — e.g. 'Session 12: the crypt'" maxlength="80" aria-label="Session title" />
      <input v-model="draftNote" class="ss-input" placeholder="Note (optional)" maxlength="280" aria-label="Session note" />
      <div class="ss-times-label">Proposed times <span class="ss-muted">(your time zone; players see each time in theirs)</span></div>
      <div v-for="t in draftTimes" :key="t.id" class="ss-time-row">
        <input v-model="t.local" type="datetime-local" class="ss-input ss-input--time" aria-label="Proposed time" />
        <button class="ss-icon-btn" title="Remove this time" aria-label="Remove this time" @click="removeTime(t.id)">✕</button>
      </div>
      <div class="ss-row">
        <button class="ss-btn" :disabled="draftTimes.length >= MAX_SESSION_OPTIONS" data-testid="ss-add-time" @click="addTime">+ Add a time</button>
      </div>
      <div class="ss-row">
        <button class="ss-btn ss-btn--primary" :disabled="busy" data-testid="ss-save" @click="saveDraft">{{ busy ? 'Saving…' : 'Create session' }}</button>
        <button class="ss-btn" @click="cancelEdit">Cancel</button>
      </div>
    </div>

    <!-- Upcoming -->
    <ul v-if="upcoming.length" class="ss-list">
      <li v-for="s in upcoming" :key="s.id" class="ss-session" :data-session-title="s.title">
        <template v-if="editingId === s.id">
          <div class="ss-editor" data-testid="ss-editor">
            <input v-model="draftTitle" class="ss-input" maxlength="80" aria-label="Session title" />
            <input v-model="draftNote" class="ss-input" placeholder="Note (optional)" maxlength="280" aria-label="Session note" />
            <div class="ss-times-label">Proposed times <span class="ss-muted">(your time zone)</span></div>
            <div v-for="t in draftTimes" :key="t.id" class="ss-time-row">
              <input v-model="t.local" type="datetime-local" class="ss-input ss-input--time" aria-label="Proposed time" />
              <button class="ss-icon-btn" title="Remove this time" aria-label="Remove this time" @click="removeTime(t.id)">✕</button>
            </div>
            <div class="ss-row">
              <button class="ss-btn" :disabled="draftTimes.length >= MAX_SESSION_OPTIONS" data-testid="ss-add-time" @click="addTime">+ Add a time</button>
            </div>
            <p class="ss-hint">Changing or removing a time resets the votes on that time only; a new time starts with none. Editing only the title or note keeps every vote.</p>
            <div class="ss-row">
              <button class="ss-btn ss-btn--primary" :disabled="busy" data-testid="ss-save" @click="saveDraft">{{ busy ? 'Saving…' : 'Save' }}</button>
              <button class="ss-btn" @click="cancelEdit">Cancel</button>
            </div>
          </div>
        </template>
        <template v-else>
          <div class="ss-head">
            <span class="ss-title">{{ s.title }}</span>
            <span v-if="chosenAt(s)" class="ss-badge ss-badge--ok">✓ {{ pretty(chosenAt(s)!) }}</span>
            <span v-else-if="Object.keys(s.options).length" class="ss-badge">Voting</span>
            <span v-else class="ss-badge">No times yet</span>
          </div>
          <div v-if="s.note" class="ss-note">{{ s.note }}</div>
          <div v-if="resetNote(s)" class="ss-reset-note" role="status" data-testid="ss-vote-again">
            {{ resetNote(s) }}
          </div>

          <ul class="ss-options">
            <li
              v-for="o in sortedOptions(s)" :key="o.id" class="ss-opt"
              :class="{ 'ss-opt--chosen': s.chosenOptionId === o.id, 'ss-opt--past': o.ms < nowMs, 'ss-opt--new': isNewForMe(s, o.id) }"
              :data-option-at="o.at" :data-option-id="o.id"
            >
              <div class="ss-opt-main">
                <span class="ss-opt-time">{{ pretty(o.at) }}<span v-if="zoneUnknown(o.at)" class="ss-muted ss-tz-hint"> (time zone not recorded)</span><span v-if="s.chosenOptionId === o.id" class="ss-chosen-tag"> · confirmed</span><span v-if="isNewForMe(s, o.id)" class="ss-new-tag"> · new</span></span>
                <span v-if="currentUid" class="ss-picks" role="group" :aria-label="`Your vote for ${pretty(o.at)}`">
                  <button
                    v-for="p in SESSION_PICKS" :key="p"
                    class="ss-pick" :class="[`ss-pick--${p}`, { active: myVote(s)?.picks[o.id] === p }]"
                    :aria-pressed="myVote(s)?.picks[o.id] === p"
                    :title="PICK_TITLE[p]" :data-pick="p"
                    @click="pick(s, o.id, p)"
                  >{{ PICK_ICON[p] }}</button>
                </span>
                <span v-if="canEdit" class="ss-opt-dm">
                  <button v-if="s.chosenOptionId !== o.id" class="ss-link" data-testid="ss-confirm" @click="confirmTime(s, o.id)">Confirm</button>
                  <button v-else class="ss-link" @click="confirmTime(s, null)">Unconfirm</button>
                </span>
              </div>
              <div class="ss-tally" data-testid="ss-tally">
                <template v-for="p in SESSION_PICKS" :key="p">
                  <span v-if="tally(s, votesBySession[s.id] ?? [])[o.id]?.[p].length" :class="`ss-t--${p}`">
                    {{ PICK_ICON[p] }} {{ names(tally(s, votesBySession[s.id] ?? [])[o.id][p]) }}
                  </span>
                </template>
                <span v-if="!SESSION_PICKS.some((p) => tally(s, votesBySession[s.id] ?? [])[o.id]?.[p].length)" class="ss-muted">no votes yet</span>
              </div>
            </li>
          </ul>

          <div v-if="canEdit" class="ss-actions">
            <button class="ss-link" data-testid="ss-edit" @click="startEdit(s)">Edit</button>
            <button class="ss-link ss-link--danger" @click="remove(s)">Delete</button>
          </div>
        </template>
      </li>
    </ul>

    <!-- Past: read-only, with the votes as they stood -->
    <details v-if="past.length" class="ss-past" data-testid="ss-past" @toggle="pastOpen = ($event.target as HTMLDetailsElement).open">
      <summary>Past ({{ past.length }})</summary>
      <ul class="ss-past-list">
        <li v-for="(s, i) in past" :key="s.id" class="ss-past-item" :data-session-title="s.title" data-testid="ss-past-item">
          <div class="ss-past-head">
            <span class="ss-title">{{ s.title }}</span>
            <span class="ss-muted">{{ chosenAt(s) ? pretty(chosenAt(s)!) : 'no time confirmed' }}</span>
            <span class="ss-badge ss-badge--locked" data-testid="ss-locked" title="This session is in the past; its votes are kept as they stood"><UiGlyph name="lock" /> Voting closed</span>
            <button v-if="canEdit" class="ss-link ss-link--danger" @click="remove(s)">Delete</button>
          </div>
          <ul v-if="i < PAST_VOTES_LIMIT && !s.legacy" class="ss-options ss-options--past">
            <li v-for="o in sortedOptions(s)" :key="o.id" class="ss-opt ss-opt--readonly" :class="{ 'ss-opt--chosen': s.chosenOptionId === o.id }">
              <span class="ss-opt-time">{{ pretty(o.at) }}<span v-if="s.chosenOptionId === o.id" class="ss-chosen-tag"> · confirmed</span></span>
              <span class="ss-tally" data-testid="ss-past-tally">
                <template v-for="p in SESSION_PICKS" :key="p">
                  <span v-if="tally(s, votesBySession[s.id] ?? [])[o.id]?.[p].length" :class="`ss-t--${p}`">
                    {{ PICK_ICON[p] }} {{ names(tally(s, votesBySession[s.id] ?? [])[o.id][p]) }}
                  </span>
                </template>
                <span v-if="!SESSION_PICKS.some((p) => tally(s, votesBySession[s.id] ?? [])[o.id]?.[p].length)" class="ss-muted">no votes</span>
              </span>
            </li>
          </ul>
        </li>
      </ul>
    </details>
  </div>
</template>

<style scoped>
.session-card { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.ss-card--wide { grid-column: 1 / -1; }
.ss-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.ss-top .card-label { margin-bottom: 0; }
.ss-next { font-size: var(--text-base); color: var(--text-primary, #e8e6e1); overflow-wrap: anywhere; }
.ss-muted { color: var(--text-muted, #999); font-size: var(--text-xs); }
.ss-error { color: var(--accent-red); font-size: var(--text-sm); margin: 0; }
.ss-hint { font-size: var(--text-xs); color: var(--text-muted, #999); margin: 0; }
.ss-input {
  background: var(--bg-primary, #131315); color: var(--text-primary, #e8e6e1);
  border: 1px solid var(--border-primary, #333); border-radius: var(--border-radius);
  padding: 6px 8px; font-size: var(--text-sm); min-width: 0;
}
.ss-editor { display: flex; flex-direction: column; gap: 6px; }
.ss-times-label { font-size: var(--text-xs); color: var(--text-primary, #e8e6e1); margin-top: 2px; }
.ss-time-row { display: flex; gap: 6px; align-items: center; }
.ss-input--time { flex: 1 1 auto; }
.ss-row { display: flex; gap: 6px; flex-wrap: wrap; }
.ss-btn {
  padding: 4px 12px; background: none;
  border: 1px solid var(--border-primary, #333); border-radius: var(--border-radius);
  color: var(--text-muted, #999); font-size: var(--text-sm); cursor: pointer;
}
.ss-btn--primary { border-color: var(--accent-gold, #c9a227); color: var(--accent-gold, #c9a227); }
.ss-btn:hover { color: var(--text-primary, #eee); }
.ss-btn:disabled { opacity: 0.5; cursor: default; }
.ss-icon-btn {
  background: none; border: 1px solid var(--border-primary, #333); border-radius: var(--border-radius);
  color: var(--text-muted, #999); cursor: pointer; min-width: 32px; min-height: 32px;
}
.ss-link {
  background: none; border: none; padding: 0; cursor: pointer;
  color: var(--text-muted, #888); font-size: var(--text-xs); text-decoration: underline dotted;
}
.ss-link--danger:hover { color: var(--accent-red); }
.ss-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.ss-session {
  border: 1px solid var(--border-primary, #333); border-radius: var(--border-radius-md); padding: 10px;
  display: flex; flex-direction: column; gap: 6px; min-width: 0;
}
.ss-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 10px; }
.ss-title { font-weight: 700; color: var(--text-primary, #e8e6e1); overflow-wrap: anywhere; }
.ss-badge {
  font-size: var(--text-2xs); padding: 1px 8px; border-radius: 999px;
  border: 1px solid var(--border-primary, #444); color: var(--text-muted, #999);
}
.ss-badge--ok { border-color: var(--accent-green); color: var(--accent-green); }
.ss-note { font-size: var(--text-sm); color: var(--text-muted, #999); overflow-wrap: anywhere; }
.ss-reset-note {
  font-size: var(--text-sm); color: var(--accent-amber); border: 1px solid var(--accent-amber); border-radius: var(--border-radius); padding: 4px 8px;
}
.ss-options { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.ss-opt { padding: 4px 0; border-top: 1px dashed var(--border-primary, #333); }
.ss-opt:first-child { border-top: none; }
.ss-opt--chosen .ss-opt-time { color: var(--accent-green); font-weight: 700; }
.ss-opt--past { opacity: 0.6; }
.ss-opt-main { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; }
.ss-opt-time { font-size: var(--text-base); color: var(--text-primary, #e8e6e1); min-width: 10.5em; }
.ss-chosen-tag { font-size: var(--text-xs); }
.ss-picks { display: inline-flex; gap: 4px; }
.ss-pick {
  min-width: 34px; min-height: 30px; background: none; cursor: pointer;
  border: 1px solid var(--border-primary, #333); border-radius: 999px;
  color: var(--text-muted, #999); font-size: var(--text-sm);
}
.ss-pick.active.ss-pick--yes { border-color: var(--accent-green); color: var(--accent-green); background: rgba(46, 204, 113, 0.12); }
.ss-pick.active.ss-pick--maybe { border-color: var(--accent-amber); color: var(--accent-amber); background: rgba(224, 160, 80, 0.12); }
.ss-pick.active.ss-pick--no { border-color: var(--accent-red); color: var(--accent-red); background: rgba(224, 82, 82, 0.12); }
.ss-opt-dm { margin-left: auto; }
.ss-tally { display: flex; flex-wrap: wrap; gap: 4px 10px; font-size: var(--text-xs); margin-top: 2px; }
.ss-t--yes { color: var(--accent-green); }
.ss-t--maybe { color: var(--accent-amber); }
.ss-t--no { color: var(--accent-red); }
.ss-actions { display: flex; gap: 12px; }
.ss-past summary { cursor: pointer; font-size: var(--text-sm); color: var(--text-muted, #999); }
.ss-past-list { list-style: none; margin: 6px 0 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.ss-past-item { display: flex; flex-direction: column; gap: 2px; font-size: var(--text-sm); }
.ss-past-head { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline; }
.ss-badge--locked { font-size: var(--text-2xs); }
.ss-options--past { padding-left: 10px; }
.ss-opt--readonly { display: flex; flex-wrap: wrap; gap: 2px 10px; align-items: baseline; padding: 2px 0; }
.ss-opt--readonly .ss-opt-time { font-size: var(--text-xs); min-width: 0; }
.ss-opt--new .ss-opt-time { color: var(--accent-amber); }
.ss-new-tag { font-size: var(--text-xs); }
.ss-tz-hint { font-size: var(--text-2xs); }

/* Phone: the time on its own line, the vote buttons big enough to tap, the DM's Confirm on the right. */
@media (max-width: 600px) {
  .ss-session { padding: 8px; }
  .ss-opt-time { flex: 1 0 100%; min-width: 0; }
  .ss-pick { min-width: 44px; min-height: 40px; font-size: var(--text-lg); }
  .ss-link { min-height: 32px; }
  .ss-top .ss-btn { min-height: 36px; }
}
</style>
