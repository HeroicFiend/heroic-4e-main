/**
 * The campaign table tells Discord (0.8.363, Discord Nov 30): the triggers. A DM invites the site's own
 * bot to their server and binds the campaign with `/heroic link` (the API's interactions endpoint,
 * packages/server/src/services/discordCampaign.ts); from then on these post to that server through Discord's REST API
 * with the bot's token — server-side, whether or not anyone has the table open, and never from a player's browser.
 *
 *   discordOnEncounterWrite   a turn starts → the turn ping; the fight ends → its reminder goes
 *   discordOnLogLine / discordOnCombatLine / discordOnDiceRoll
 *                             a line in a PUBLIC collection → its category's channel, batched
 *   discordOnBindingWrite     linked / re-linked / "Send a test message" / unlinked
 *   discordSweep              every 10 minutes: due reminders, and outboxes a dead instance left behind
 *   discordOnAskWrite         0.8.367: a player's hero has a window waiting in a fight the table runs → the question,
 *                             with a button per choice; settled → its message says how and its buttons go
 *
 * Nothing is sent for a campaign the DM has not bound (each handler reads the binding first and stops), and a player
 * is never mentioned unless they chose to be (discordPrefs). The decisions are discordTableCore.js; the I/O
 * discordTableJobs.js. Secret: DISCORD_BOT_TOKEN — the same Secret Manager secret the status bot's VM reads.
 *
 * The admin app is initialised by index.js; this module takes its Firestore handle inside each handler.
 */
import { onDocumentCreated, onDocumentWritten } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { defineSecret } from 'firebase-functions/params';
import { getFirestore } from 'firebase-admin/firestore';
import { discordRest, handleAskWrite, handleBindingWrite, handleEncounterWrite, handleLogLine, sweepDiscord } from './discordTableJobs.js';

const DISCORD_BOT_TOKEN = defineSecret('DISCORD_BOT_TOKEN');

const db = () => getFirestore();
const rest = () => discordRest({
  fetchFn: fetch,
  token: DISCORD_BOT_TOKEN.value(),
  // Only for a local run against a fake of Discord (the probe); unset in production.
  ...(process.env.DISCORD_API_BASE ? { base: process.env.DISCORD_API_BASE } : {}),
  log: (m) => console.warn(m),
});
const opts = { secrets: [DISCORD_BOT_TOKEN], timeoutSeconds: 120 };

export const discordOnEncounterWrite = onDocumentWritten(
  { document: 'campaigns/{cid}/encounter/{docId}', ...opts },
  async (event) => {
    if (event.params.docId !== 'current') return;
    const before = event.data?.before?.exists ? event.data.before.data() : null;
    const after = event.data?.after?.exists ? event.data.after.data() : null;
    try {
      const r = await handleEncounterWrite({ db: db(), rest: rest(), cid: event.params.cid, before, after });
      if (r.action === 'turn') console.log('discord: turn', event.params.cid, r.why, JSON.stringify(r.sent));
    } catch (e) { console.error('discord: turn ping failed', event.params.cid, e?.code ?? e?.message); }
  },
);

function logTrigger(source) {
  return onDocumentCreated(
    { document: `campaigns/{cid}/${source}/{id}`, ...opts },
    async (event) => {
      const entry = event.data?.data();
      if (!entry) return;
      try {
        const r = await handleLogLine({ db: db(), rest: rest(), cid: event.params.cid, source, id: event.params.id, entry });
        if (r.action === 'flushed') console.log('discord: mirrored', event.params.cid, source, r.posted, r.state);
      } catch (e) { console.error('discord: mirror failed', event.params.cid, source, e?.code ?? e?.message); }
    },
  );
}
// The three collections every member reads. dmLog, dmCombatLog and combatLog/{id}/private are never watched.
export const discordOnLogLine = logTrigger('log');
export const discordOnCombatLine = logTrigger('combatLog');
export const discordOnDiceRoll = logTrigger('dice');

export const discordOnBindingWrite = onDocumentWritten(
  { document: 'campaigns/{cid}/discord/{docId}', ...opts },
  async (event) => {
    if (event.params.docId !== 'binding') return;
    const before = event.data?.before?.exists ? event.data.before.data() : null;
    const after = event.data?.after?.exists ? event.data.after.data() : null;
    try {
      const r = await handleBindingWrite({ db: db(), rest: rest(), cid: event.params.cid, before, after });
      if (r.action !== 'settings') console.log('discord: binding', event.params.cid, r.action, JSON.stringify(r.results ?? {}));
    } catch (e) { console.error('discord: binding handler failed', event.params.cid, e?.code ?? e?.message); }
  },
);

export const discordOnAskWrite = onDocumentWritten(
  { document: 'campaigns/{cid}/discordAsks/{askId}', ...opts },
  async (event) => {
    const before = event.data?.before?.exists ? event.data.before.data() : null;
    const after = event.data?.after?.exists ? event.data.after.data() : null;
    try {
      const r = await handleAskWrite({ db: db(), rest: rest(), cid: event.params.cid, askId: event.params.askId, before, after });
      if (r.action !== 'none' && r.action !== 'duplicate') console.log('discord: ask', event.params.cid, event.params.askId, r.action, r.state ?? r.settled ?? '');
    } catch (e) { console.error('discord: ask failed', event.params.cid, e?.code ?? e?.message); }
  },
);

export const discordSweep = onSchedule(
  { schedule: 'every 10 minutes', timeoutSeconds: 300, secrets: [DISCORD_BOT_TOKEN] },
  async () => {
    try {
      const r = await sweepDiscord({ db: db(), rest: rest() });
      if (r.reminders || r.flushed) console.log('discord: sweep', JSON.stringify(r));
    } catch (e) { console.error('discord: sweep failed', e?.code ?? e?.message); }
  },
);
