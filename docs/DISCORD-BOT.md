# Discord integration

This page says how the site talks to Discord and how to connect your own copy of the site to your own Discord
application. Every Discord feature is optional and off until its settings exist. Running the site itself is described
in `README.md`; this page only covers the Discord parts.

## The pieces

| Piece | What it does | Code | Needs |
|---|---|---|---|
| Slash commands | `/lookup`, `/roll`, `/heroic` and the rest. Discord sends each command to the API as a signed HTTP request, and the API answers in the same response. Nothing runs while idle. | `packages/server/src/routes/discord.ts`, `packages/server/src/services/discordCampaign.ts` (`/heroic`), `packages/server/src/services/discordAsk.ts` (button presses) | `DISCORD_PUBLIC_KEY` on the API |
| Account linking | The "Link Discord" button on a user's profile runs Discord's OAuth2 `identify` flow and stores the Discord id against the site account. `/heroic` uses that link to know who is pressing. | `packages/server/src/routes/discordLink.ts` | `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET` on the API |
| Campaign posting | Turn pings, reminders, the public table log, dice and questions to a player, posted into the channels a DM linked to a campaign. | `functions/discordTable.js` (triggers), `functions/discordTableJobs.js` (what each trigger does), `functions/discordTableCore.js` (message text) | the `DISCORD_BOT_TOKEN` secret for the functions; `VITE_DISCORD_APP_ID` and `VITE_DISCORD_TABLE=on` in the client build |
| Bug tracker posts | New reports and status changes in the site's tracker posted to one channel through a webhook. | `functions/index.js`, `functions/issueDiscordCore.js` | the `BUG_WEBHOOK_URL` secret for the functions |
| Status bot | A small always-on process that shows the open bug count and latest release as its Discord status. Optional, and not needed for anything above. | `bot/bot.mjs`, `bot/heroic-bot.service`, `bot/fetch-env.sh` | a machine to run it on; see "The status bot" below |

All of them use one Discord application. The site's address in Discord messages comes from `SITE_ORIGIN` and its name
from `SITE_NAME` (`packages/server/src/site.ts` for the API, `functions/site.js` for the functions).

## Setting up your own application

1. **Create the application** in the Discord developer portal (Applications, New Application). Under **Bot**, turn
   *Public Bot* on if DMs other than you should be able to add it to their servers, and leave *Requires OAuth2 Code
   Grant* off. No privileged gateway intents are needed.
2. **Collect four values.** From General Information: the *Application ID* and the *Public Key*. From the Bot page:
   the *Bot Token* (Reset Token). From the OAuth2 page: the *Client Secret*. The token and the client secret are
   secrets: keep them out of the repository and out of logs.
3. **Give the API its settings** (as environment variables of the API process):

   | Variable | Value | Without it |
   |---|---|---|
   | `DISCORD_PUBLIC_KEY` | the Public Key (hex) | `/api/discord/interactions` answers 501 |
   | `DISCORD_CLIENT_ID` | the Application ID (falls back to `DISCORD_APP_ID`) | the link buttons answer 503 |
   | `DISCORD_CLIENT_SECRET` | the Client Secret | the link buttons answer 503 |
   | `DISCORD_LINK_REDIRECT` | optional; defaults to `SITE_ORIGIN` + `/api/discord/link/callback` | |

4. **Give the Cloud Functions the bot token** as a secret named `DISCORD_BOT_TOKEN` (the functions declare it with
   `defineSecret` in `functions/discordTable.js`), and, if you want tracker posts, a channel webhook address as the
   secret `BUG_WEBHOOK_URL`.
5. **Build the client with** `VITE_DISCORD_APP_ID=<your application id>` and `VITE_DISCORD_TABLE=on`. Without both,
   the campaign Discord panels stay hidden (`DISCORD_TABLE_LIVE` in `packages/client/src/utils/discordTable.ts`).
6. **Register the slash commands** once, and again whenever the list in the script changes:

   ```sh
   DISCORD_APP_ID=<your application id> DISCORD_BOT_TOKEN=<bot token> node scripts/discord-register-commands.mjs
   ```

   `--only heroic,help` registers only the named commands. Global commands can take up to an hour to show in a
   server.
7. **Point Discord at your API.** In General Information, set *Interactions Endpoint URL* to
   `<your site>/api/discord/interactions`. Discord sends a signed test request and saves the address only if the API
   verifies it, so step 3 must be live first. Under OAuth2, Redirects, add `<your site>/api/discord/link/callback`.
8. **Set the install link.** Installation, Guild Install: scopes `bot` and `applications.commands`, permissions
   `2147503104` (View Channels, Send Messages, Embed Links, Use Application Commands). The campaign settings page
   builds the same invite link from `VITE_DISCORD_APP_ID`.

`node scripts/discord-app-status.mjs` (with `DISCORD_BOT_TOKEN` set) prints what Discord holds for the application:
whether it is public, its interactions address, its install settings and the registered commands. It prints no
secret. `scripts/discord-app-setup.mjs` sets the interactions address and the install settings through Discord's API
instead of the portal; it has the live site's address written into it, so change its `ENDPOINT` line before you run it
for your own site.

## Commands

Defined in `scripts/discord-register-commands.mjs`, answered in `packages/server/src/routes/discord.ts`.

| Command | What it does |
|---|---|
| `/lookup <query>` | Compendium search shown as a card. Also takes IWS ids (`power463`) and pasted entry links. |
| `/character <link>` | A public or unlisted character's stat card, from a share link or a character id. |
| `/roll <dice>` | Dice roller (`2d6+3`, `d20+7`, `4d6+1d8-2`). |
| `/dc <level>` | Easy, moderate and hard DCs for a level. |
| `/budget <party_size> <level>` | Encounter XP budgets and monster XP for a party. |
| `/condition <name>` | A condition or glossary term from the compendium. |
| `/monster <name>` | A short monster stat block with a link. |
| `/name [race] [count]` | Names from the site's name generator. |
| `/loot <level>` | A treasure parcel set for a party level. |
| `/encounter <party_size> <level>` | A random encounter of real monsters fitted to the budget. |
| `/random [category]` | A random compendium entry. |
| `/level <level>` | A level at a glance: XP, DCs, monster XP, item price. |
| `/feedback` | Where to report problems. |
| `/help` | The command list. |
| `/heroic link · unlink · turn · endturn` | Campaign play in a DM's server (below). |

To add a command: add its definition to `scripts/discord-register-commands.mjs`, add its handler in
`packages/server/src/routes/discord.ts`, run the registration script again and deploy the API.

The commands that read the compendium (`/lookup`, `/condition`, `/monster`, `/encounter`, `/random`, `/level`) need
the API to have a compendium database. `scripts/discord-smoke.mjs` runs every handler against a compendium database
without touching Discord; set `DATABASE_URL` to your database and run `node --import tsx scripts/discord-smoke.mjs`.
The automated tests for the Discord code are in `tests/unit/` (`discord-table-1205.test.ts`,
`discord-table-off-1205.test.ts`, `discord-0928-asks.test.ts`, `r367-x-discord-ask.test.ts`, `tracker-discord.test.ts`).

## Campaigns in a DM's own server

A DM adds the bot to their server and links one campaign to it. In the campaign's settings (Discord section) they get
an 8-character link code, then run `/heroic link <code>` in their server and pick channels for turn pings, dice,
combat lines, table events and chat. Players use `/heroic turn` (whose turn it is) and `/heroic endturn` (end their
own turn, the same write as the table's End my turn button). `/heroic unlink` stops the posting.

With the DM's switch on, the table can also ask a player on Discord when a fight waits for them (an opportunity attack,
a reaction, a choice). The hosting tab writes the question (`packages/client/src/composables/useDiscordAsks.ts`), the
functions post it with one button per choice (`discordOnAskWrite`), and a press comes back through the API
(`packages/server/src/services/discordAsk.ts`) as an intent the table's host takes like a seat's own answer.

The functions in `functions/discordTable.js`:

| Function | Trigger |
|---|---|
| `discordOnEncounterWrite` | the campaign's encounter document changes (turn pings, fight start and end) |
| `discordOnLogLine`, `discordOnCombatLine`, `discordOnDiceRoll` | a new table log, combat log or dice line (mirrored in batches) |
| `discordOnBindingWrite` | a campaign is linked, changed or unlinked (hello message, public settings) |
| `discordOnAskWrite` | a question to a player is written or closed |
| `discordSweep` | every 10 minutes: turn reminders and lines still waiting to be posted |

Firestore documents (access rules in `firestore.rules`):

| Path | Who | What |
|---|---|---|
| `campaigns/{cid}/discord/binding` | DM team reads; may change only the switches | the link: server, channels, switches |
| `campaigns/{cid}/discord/public` | members read | what players may see of the link |
| `campaigns/{cid}/discordPrefs/{uid}` | the member | their own ping preferences |
| `campaigns/{cid}/discordAsks/{askId}` | DM team creates and closes; the functions and API write their own fields | one question to a player |
| `discordLinks/{uid}` | the owner reads; only the API writes | Discord id and username of a linked account |
| `discordLinkStates`, `discordLinkCodes`, `discordChannels`, `discordTurns`, `discordOutbox` | server only | OAuth state, hashed link codes, channel index, last pinged turn, lines waiting to post |

## Role sync for a community server

Optional, for a site that hands out contributor badges and wants them shown as Discord roles in its own community
server. `scripts/discord-setup-roles.mjs` creates one role per badge in a server the bot is in and writes the role
map `scripts/discord-role-map.json` (ignored by git; `scripts/discord-role-map.example.json` shows its shape).
`scripts/grant-badge.mjs` then syncs a linked user's roles when it grants a badge. Both read `DISCORD_BOT_TOKEN` from
the environment, and the bot needs the Manage Roles permission in that server.

## The status bot

`bot/bot.mjs` is a separate Node process (discord.js) that reads the open bug count and the latest release from
Firestore and shows them as the bot's status. It needs `DISCORD_BOT_TOKEN`, `FIREBASE_PROJECT_ID` (the project it
reads) and `SITE_ORIGIN` in its environment, and stops at start naming any that is missing. `SITE_NAME` sets its
display name, and `HOME_GUILD_ID` (optional, your own server's id) is the only server where it puts its nickname back
if someone changes it.

`bot/heroic-bot.service` is a systemd unit for it. It reads those settings from `/etc/heroic-bot/site.env` on the
machine (one `KEY=value` per line, kept off the repository), and `bot/fetch-env.sh` fetches the token from Google
Secret Manager at each start using the machine's own service account. If you run the bot elsewhere, set the
variables any way you like and run `node bot/bot.mjs` after installing the dependencies in `bot/` (`npm ci` in that
folder; `bot/package-lock.json` pins them).

## Security

- Every interaction is checked against `DISCORD_PUBLIC_KEY` (Ed25519 over timestamp and raw body) before it is read;
  a request without a valid signature gets 401.
- The API holds no bot token. It acts for a Discord user only through that user's `discordLinks` entry, only for a
  campaign the account belongs to, and only in a channel linked to that campaign.
- Nothing DM-only is posted: only the table log, combat log and dice are mirrored, hidden creatures' turns are not
  pinged and masked names stay masked. Every post sets `allowed_mentions` so it cannot ping `@everyone` or a role.
- Account linking: the OAuth state is a single-use document bound to the signed-in user, expires after 10 minutes and
  is spent before the token exchange. The Discord access token is used for one `/users/@me` read and then revoked;
  only the Discord id and username are stored.
- Link codes are stored as a SHA-256 hash, last 15 minutes and are spent on use.
