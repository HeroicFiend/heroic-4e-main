# Self-hosting

This page says how to put your own copy of the site on the internet: your own Firebase project, your own database and
your own API server. Run it on your own machine first (`README.md`): it is the quickest way to see every piece working.

Every name below is a placeholder. Put your own values in:

| Placeholder | Example | What it is |
|---|---|---|
| `<your-project-id>` | `my-table-1234` | your Firebase (Google Cloud) project id |
| `<your-region>` | `us-central1` | the Google Cloud region for the API and the database |
| `<your-service>` | `my-table-api` | the name of the API's Cloud Run service |
| `<your-instance>` | `my-table-db` | the name of your Cloud SQL instance |
| `<your-site>` | `https://tabletop.example` | the public address of your copy, scheme and host only, no path |

Please give your copy its own name (`SITE_NAME`, `VITE_SITE_NAME`) and its own address, so players do not mistake it
for another copy or send its bug reports elsewhere. `NOTICE.md` asks this of every copy, and it says what the licence
does and does not cover.

## What you need

| Piece | What it is for |
|---|---|
| **A Firebase project** on the pay-as-you-go (Blaze) plan | **Authentication**: accounts (email and password, and Google). **Firestore**: everything people make (characters, campaigns, maps, homebrew, messages, bug reports). **Storage**: message attachments, map images, report screenshots. **Hosting**: serves the web client and passes the API's paths to the API. **Cloud Functions**: notifications, message inboxes, the clean-up when a member leaves or a campaign is deleted, homebrew rating counts, the daily attachment sweep and the Discord posts. The functions are part of the application, not an extra: without them those things silently do not happen. |
| **A PostgreSQL database** | The compendium. The application only reads it; it holds nothing a person makes. It must be UTF-8 and must allow the `pg_trgm` and `pgcrypto` extensions. This page uses Cloud SQL. |
| **Somewhere to run the API** | The API is a Node container (`Dockerfile`). This page uses Cloud Run, because the hosting rewrites in `firebase.json` send `/api/**` and a few server-rendered pages to a Cloud Run service. Running it elsewhere means changing that routing, which this page does not cover. |
| **The data pack** | The compendium's rows: a `.jsonl.gz` file from the [data repository's Releases page](https://github.com/HeroicFiend/heroic-4e-data/releases) ([DATA.md](DATA.md)). Without it the site runs, but the builder, the compendium and the delves are empty. |
| **Tools on your machine** | A checkout where `npm run setup` has run (it installs the dependencies and the Firebase CLI, and builds the rules engine); the Google Cloud CLI (`gcloud`), signed in to your project; Node 22. |
| A domain (optional) | Your copy works on the addresses Firebase Hosting gives it; a domain of your own can be added later (step 11). |
| A Discord application (optional) | Slash commands, account linking and campaign posts to Discord. Everything Discord is off until configured: [DISCORD-BOT.md](DISCORD-BOT.md). |

The Firebase CLI version the project is tested with is pinned in `scripts/local/config.mjs`. `npm run setup` installs
it into `.local/tools`; you can also install that version yourself. The commands below are written as `firebase`.

## First deploy, step by step

Do the steps in this order. Each one names the settings it needs; the full lists are in [Settings](#settings) below.

### 1. Create the Firebase project

1. Create a project in the Firebase console and move it to the Blaze plan (Cloud Functions and Cloud Run need it).
2. **Authentication:** turn on the *Email/Password* and *Google* sign-in providers. The site uses both, and password
   reset emails.
3. **Firestore:** create the default database in Native mode. The functions name no region, so they deploy to
   Firebase's default region, `us-central1`; a Firestore location in the United States (such as the `nam5`
   multi-region) keeps their triggers and the database together.
4. **Storage:** create the default bucket. A new project's bucket is `<your-project-id>.firebasestorage.app`.
5. **Register a web app** (Project settings, Your apps). Keep its configuration values: the API key, the auth domain,
   the project id, the storage bucket, the app id and, if Google Analytics is on, the measurement id. They go into the
   client's settings in step 9.

### 2. Point the repository at your project

Two files name a project and a service. Change them in your checkout:

- **`.firebaserc`**: set the `default` project to `<your-project-id>`. The Firebase CLI deploys to it, and the
  predeploy checks read it.
- **`firebase.json`, the rewrites**: every rewrite under `hosting` that has a `run` block names the API's Cloud Run
  service (`serviceId`) and its `region`. There are six (`/api/**`, `/c/**`, `/entry/**`, `/homebrew/*/entry/**`,
  `/sitemap.xml`, `/sitemaps/**`). Set each to `<your-service>` and `<your-region>`.
- **`firebase.json`, the `Content-Security-Policy` headers**: the `frame-src` part of both the
  `Content-Security-Policy` and the `Content-Security-Policy-Report-Only` header names a project's sign-in domain
  (`https://<project id>.firebaseapp.com`). Signing in opens a frame on that domain, so put your own auth domain there
  (`https://<your-project-id>.firebaseapp.com`, or the domain you set as `VITE_FIREBASE_AUTH_DOMAIN`). A wrong value
  deploys cleanly and then blocks sign-in.

Then write the **site settings file**. The scripts that work on a deployed copy (deploying the API, exporting the
start-up data, the checks before a hosting deploy, the owner script, the release stamp) name no site of their own: they
read your copy's identifiers from this file. Each setting is looked up on its own, and the first place that has it
wins:

1. an environment variable of that name;
2. `site.env` in the folder that `HEROIC4E_ENV_DIR` names;
3. `site.env` in a `.heroic4e` folder in your home folder;
4. `.env.site.local` in the checkout.

For one checkout, use `.env.site.local` (git ignores it). The file in your home folder serves every checkout on the
machine, which is handy when you keep more than one. A script that needs a setting nobody gave stops and says which
one and where to put it; it never picks a site by itself.

```sh
SITE_ORIGIN=<your-site>
FIREBASE_PROJECT_ID=<your-project-id>
CLOUD_RUN_SERVICE=<your-service>
CLOUD_RUN_REGION=<your-region>
CLOUD_SQL_INSTANCE=<your-project-id>:<your-region>:<your-instance>
```

- `SITE_ORIGIN`: the site the start-up data export, the engine version check and the smoke test read (steps 10 and
  11, and `npm run deploy:hosting`).
- `FIREBASE_PROJECT_ID`: the project the owner script (step 12), the release stamp and `npm run deploy:api` work on.
- `CLOUD_RUN_SERVICE` and `CLOUD_RUN_REGION`: the service `npm run deploy:api` deploys. They must be the service and
  region you put in the `firebase.json` rewrites, or the deploy stops.
- `CLOUD_SQL_INSTANCE`: no step below reads it. It is the instance connection name you give the Cloud SQL Auth Proxy
  (step 3), kept here for the scripts that connect to the deployed database that way.

Two more keys, `API_ORIGIN` and `DB_PASSWORD_SECRET`, are read only by a few maintenance scripts; the header of
`scripts/lib/site-settings.mjs` describes them. These values are public identifiers, not secrets: the file holds no
password or key. They are only your copy's own, which is why they live outside the repository. They are for scripts
run on your machine: the API service gets its own settings in step 5.

### 3. The database and the data pack

1. Create a PostgreSQL instance (in Cloud SQL: `<your-instance>` in `<your-region>`), a database in UTF-8, and one
   database user. Use that one user for the restore, the migrations and the API: the restore switches the tables'
   triggers off during the load, which only the tables' owner may do. The first migration creates the `pg_trgm` and
   `pgcrypto` extensions, so the user must be allowed to create them (Cloud SQL's default users are).
2. Reach the database from your machine, for example with the Cloud SQL Auth Proxy on a local port.
3. Load the data pack. The restore does not read `DATABASE_URL`, so it never lands on a database by accident; give the
   address explicitly:

   ```sh
   npm run db:pack:restore -- --file <the pack file> --database-url postgresql://<user>:<password>@127.0.0.1:<port>/<database>
   ```

   It builds the tables up to the pack's last migration, loads every row and checks each table's row count and hash
   against the pack. If anything differs it changes nothing and names the table. The pack's header records the
   PostgreSQL version it was made on, and its hashes are checked within one major version, so use that major version
   if you can. [DATA.md](DATA.md) and `scripts/data-pack/README.md` describe the rules of a restore.

4. Apply the migrations that are newer than the pack. `npm run db:migrate` reads only `DATABASE_URL`:

   ```sh
   DATABASE_URL=postgresql://<user>:<password>@127.0.0.1:<port>/<database> npm run db:migrate
   ```

   The API also applies any migration it has not applied yet each time it starts, so this step can be left to it.

Without a data pack, skip the restore: the API's first start makes every table, and the compendium stays empty.

### 4. Secrets

Keep the database password and the Gauntlet secret (step 6) in Secret Manager, not in a file and not in a plain
setting:

```sh
printf '%s' '<the database password>' | gcloud secrets create <db-password-secret> --data-file=- --project <your-project-id>
printf '%s' '<a long random value>'   | gcloud secrets create <week-secret> --data-file=- --project <your-project-id>
```

The account the API service runs as needs to read and write Firestore, connect to Cloud SQL and read these secrets
(the roles *Cloud Datastore User*, *Cloud SQL Client* and *Secret Manager Secret Accessor*). Use the service's own
identity: do not make a service-account key for it.

### 5. Deploy the API

The container copies the built rules engine (`packages/shared`) rather than building it. Build it first, from the
same checkout you deploy (`npm run setup` does this too):

```sh
npx tsc -b packages/shared
```

Then deploy from the repository root. Cloud Run builds the image from `Dockerfile`; `.gcloudignore` says what is
uploaded.

```sh
gcloud run deploy <your-service> --source . --region <your-region> --project <your-project-id> \
  --allow-unauthenticated \
  --add-cloudsql-instances <your-project-id>:<your-region>:<your-instance> \
  --update-env-vars "SITE_ORIGIN=<your-site>,SITE_NAME=<your site's name>,FIREBASE_PROJECT_ID=<your-project-id>,DB_USER=<user>,DB_NAME=<database>,DB_INSTANCE_CONNECTION_NAME=<your-project-id>:<your-region>:<your-instance>" \
  --update-secrets "DB_PASSWORD=<db-password-secret>:latest,PROVING_WEEK_SECRET=<week-secret>:1"
```

- This first deploy is by hand. `npm run deploy:api` (see [Predeploy checks](#predeploy-checks)) passes no settings
  or secrets, and its first check reads the service's settings, which fails while the service does not exist yet.
  Use it for every later deploy.
- `--allow-unauthenticated` is needed: Firebase Hosting passes requests to the service without signing them in.
- With `DB_USER`, `DB_PASSWORD`, `DB_NAME` and `DB_INSTANCE_CONNECTION_NAME`, the API connects through Cloud SQL's
  socket. Any other PostgreSQL works with a single `DATABASE_URL` instead (keep it in Secret Manager too: it holds the
  password).
- The image sets `NODE_ENV=production`. In production the API refuses to start without `SITE_ORIGIN`.
- On start the API applies pending migrations, checks the database and only then takes traffic. Its log says
  `Database connected.` and how many entries it found.

Check it at the service's own address (printed at the end of the deploy): `<service address>/health` answers
`{"status":"ok"}`.

Each API instance opens up to 4 database connections (`DB_POOL_MAX`). Keep `--max-instances` low enough that
4 x (the maximum instances + 1 for the old revision during a deploy) + a few for your own scripts fits your database's
connection limit. `packages/server/src/util/dbPoolBudget.ts` has the arithmetic. `--min-instances 1` avoids slow
first requests after a quiet spell, at the cost of an instance that always runs.

### 6. The weekly Gauntlet secret

The Gauntlet gives everyone the same generated dungeon each week, and the server replays every submitted run before it
goes on the board. Each week's dungeon comes from a seed, worked out from the week and a secret
(`packages/server/src/util/provingWeekSeed.ts`).

- Without `PROVING_WEEK_SECRET`, the seed comes from a constant written in the source. That is fine on your own
  machine, but anyone can work out next week's dungeon in advance.
- **On a new copy**, set `PROVING_WEEK_SECRET` from the first deploy, as above, before anyone plays. It then keys every
  week (the server logs a warning saying so; on a new copy that is what you want).
- **On a copy that has already run weeks without it**, set it together with `PROVING_WEEK_SECRET_FROM`: the first ISO
  week (UTC, `YYYY-Www`, for example `2027-W02`) that uses the secret. It must be a week that has not started, so the
  running week keeps its seed. Earlier weeks keep the old constant, so their boards stay valid.
- **Never change or remove the secret once a week using it has begun.** That week's dungeon, its board and every run
  submitted to it are derived from it: with another value, every run of the week fails its check. Name a fixed version
  of the secret (`<week-secret>:1`), not `latest`, so adding a version by accident changes nothing.

The server refuses to start when `PROVING_WEEK_SECRET_FROM` is malformed, or set while the secret is empty.

### 7. Security rules, indexes and Storage

```sh
firebase deploy --only firestore,storage --project <your-project-id>
```

This deploys `firestore.rules`, `firestore.indexes.json` and `storage.rules`. Firestore builds new indexes in the
background; until one is ready, the queries that need it fail.

Message attachments are read with the Storage SDK, so the bucket must allow your site's address (CORS). Copy the
template `scripts/storage-cors.example.json`, replace the placeholder addresses in its `origin` list with your own
(`<your-site>`, your `<your-project-id>.web.app` and `<your-project-id>.firebaseapp.com` addresses; keep the two local
ones only if you want a development server on your machine to read the bucket), and apply your copy:

```sh
gcloud storage buckets update gs://<your-project-id>.firebasestorage.app --cors-file=<your copy of the file> --project <your-project-id>
```

### 8. The Cloud Functions

1. Install their dependencies, if `npm run setup` has not: `npm ci --prefix functions`.
2. Create `functions/.env.<your-project-id>` with the site's address and name. The Firebase CLI loads this file into
   every function when it deploys to that project. It holds no secrets.

   ```sh
   SITE_ORIGIN=<your-site>
   SITE_NAME=<your site's name>
   ```

3. Set the three secrets the functions declare. A deploy stops without them. If you do not use Discord, give each a
   placeholder such as `unused`. Crash alerts and bug tracker posts then go to no Discord channel, and no campaign can
   be linked to Discord. Everything else still happens: error reports and bug reports are stored, and a reporter
   still hears about status changes and replies. The tracker's Discord post is best effort: a secret that holds no
   `https://` address means no post and no error, and a post that fails is logged and does not stop the rest.

   ```sh
   firebase functions:secrets:set BUG_WEBHOOK_URL --project <your-project-id>
   firebase functions:secrets:set CRASH_ALERT_WEBHOOK_URL --project <your-project-id>
   firebase functions:secrets:set DISCORD_BOT_TOKEN --project <your-project-id>
   ```

4. Deploy them. `firebase.json` runs `node scripts/check-site-config.mjs --functions` first, which fails when the file
   from step 2 is missing or has no usable `SITE_ORIGIN`.

   ```sh
   firebase deploy --only functions --project <your-project-id>
   ```

Two functions run on a schedule (the daily attachment sweep and a Discord sweep every ten minutes); Firebase creates
Cloud Scheduler jobs for them.

### 9. The client's settings

The client reads its settings when it is built. Create a file named `.env.production` in `packages/client` (the
predeploy check reads exactly that file):

```sh
# Empty: the client calls /api on its own address, and Hosting passes it to the API.
VITE_API_URL=
VITE_FIREBASE_API_KEY=<from the web app's configuration>
VITE_FIREBASE_PROJECT_ID=<your-project-id>
VITE_FIREBASE_AUTH_DOMAIN=<your-project-id>.firebaseapp.com
VITE_FIREBASE_APP_ID=<from the web app's configuration>
VITE_SITE_ORIGIN=<your-site>
VITE_SITE_NAME=<your site's name>
```

`VITE_API_URL=` must be there, and empty. Where it is missing, parts of the client call `http://localhost:3000`
instead of your API. The file holds no secret: the Firebase web settings are sent to every browser by design, and the
security rules decide who may do what (`SECURITY.md`). It does name your project, so keep it out of pull requests to
this repository. The other client settings are listed under [Settings](#settings).

### 10. The start-up data

The client loads two large files at start-up (the rules "scaffolding" and a name map). They are exported from a
running API into the client's public data folder, with a hash in their names and a small manifest
(`packages/client/public/data/manifest.json`) that says which files are current. The files are made on your machine
and are not in git. With the data pack loaded and the
API running, export them. The export reads `SITE_ORIGIN` from the site settings, but on a first deploy the site does
not answer yet (Hosting comes in step 11), so name the API service's own address this once with `API_URL`, which wins
over the settings:

```sh
API_URL=<service address> npm run export:static-data
```

Once the site is up, `npm run export:static-data` on its own reads it. The export refuses an API whose compendium is
(nearly) empty. Without these files, the client asks the API for the
same data instead: slower, but it works. Export again after every change to the data (see [Updating](#updating-a-running-copy)).

### 11. Build and deploy the client

```sh
npm run build:client
node scripts/check-site-config.mjs --client
firebase deploy --only hosting --project <your-project-id>
```

This first hosting deploy is by hand too: `npm run deploy:hosting` begins by comparing your checkout with the live
site, which does not answer yet. Use it for every later deploy.

The check fails when `VITE_SITE_ORIGIN` is missing, when the built pages still hold a `%VITE_` placeholder or name
another address, when the client is built for another project than the one in `.firebaserc`, or when `firebase.json`
would block the sign-in frame (step 2).

Your copy is now at `https://<your-project-id>.web.app`. To use your own domain, add it under Hosting in the Firebase
console, add it to *Authorized domains* in the Authentication settings, and use that address as `SITE_ORIGIN` (API and
functions) and `VITE_SITE_ORIGIN` (client), then deploy all three again.

### 12. Make yourself the site's owner

One Firestore document says who runs the site: `meta/site`, with `ownerUid`, `adminUids` and `qaViewerUids`. The
security rules (the owner's controls on the bug tracker and on homebrew packs), the API's admin routes and the
functions all read it. Without it nobody is the owner, and every owner-only control stays off. Only the Admin SDK can
write it, through `scripts/set-site-identity.mjs`:

1. Make your account: sign up on your copy, or add a user under Authentication in the Firebase console.
2. Copy its *User UID* from the Authentication page.
3. Sign in for the script (it uses application default credentials): `gcloud auth application-default login`.
4. Run the script. It works on the project in `--project` when you give one, else on `FIREBASE_PROJECT_ID` from the
   environment or the site settings (step 2); with neither it stops.

   ```sh
   node scripts/set-site-identity.mjs                                # print the current document
   node scripts/set-site-identity.mjs --owner <your uid>             # print what it would write
   node scripts/set-site-identity.mjs --owner <your uid> --write     # write it
   ```

   The first line also prints the project it read, so check that before you write. `--admin` and `--qa` add accounts
   to the other two lists. Instead of a uid, `@username` looks up a username an
   account has chosen.

### 13. Check the whole copy

```sh
npm run check:site -- --client --functions --api
npm run check:site-content -- --api <your-site>
```

The first says whether the client, the functions and the API service all have their address settings, and whether the
three addresses agree (the `--api` part reads the service's settings with `gcloud`). The second reads the public site
content (the monster builder's themes and templates) through your API. Then sign in, build a character, open a
campaign and its table.

## Predeploy checks

| Check | What it catches |
|---|---|
| `node scripts/check-site-config.mjs --client` (also `npm run check:site -- --client`) | After a client build: `VITE_SITE_ORIGIN` missing or not an address; a `%VITE_` placeholder left in the built pages; link-preview tags, canonical link or the robots.txt sitemap line on another address; `VITE_DISCORD_TABLE=on` without `VITE_DISCORD_APP_ID`; the client built for another Firebase project than `.firebaserc` deploys to; a `Content-Security-Policy` that would block the sign-in frame. |
| `node scripts/check-site-config.mjs --functions` | `functions/.env.<your-project-id>` missing, or without an http(s) `SITE_ORIGIN`. Runs by itself before every functions deploy. |
| `node scripts/check-site-config.mjs --api` | Reads the Cloud Run service named in `firebase.json` with `gcloud` and fails when it lacks `SITE_ORIGIN` or `FIREBASE_PROJECT_ID`. A check that could not be made is a failure. |
| (any two of the flags together) | The site addresses of the parts checked must be the same. |
| `node scripts/check-api-engine-schema.mjs` | Reads the live site (`SITE_ORIGIN`; `H4E_API_BASE` wins when set). The client you are about to deploy and the API that is live must run the same engine version; if they do not, the server refuses Gauntlet runs ("saved with a different game version"). Deploy the API first. |
| `node scripts/export-static-data.js --check` | Reads the live site (`SITE_ORIGIN`; `API_URL` wins when set) and writes nothing. Fails when the start-up data on your machine is not what your API serves now. Export again before you build. |
| `node scripts/check-no-lookbehind.mjs` | After a client build: a regular expression that older Safari versions cannot load. |
| `npm run verify:fast` | The type check ratchet, the unit tests and the rest of the fast test gate ([TESTING.md](TESTING.md)). |

Two commands chain these for every deploy after the first. Both work on your copy once the site settings (step 2)
exist.

**`npm run deploy:api`** runs `node scripts/check-site-config.mjs --api` (the live service must have `SITE_ORIGIN` and
`FIREBASE_PROJECT_ID`), then `scripts/deploy-api.mjs`, which runs:

```sh
gcloud run deploy <CLOUD_RUN_SERVICE> --source . --region <CLOUD_RUN_REGION> --allow-unauthenticated --project <FIREBASE_PROJECT_ID> --min-instances 1 --max-instances 3 --concurrency 80
```

- It stops when `CLOUD_RUN_SERVICE` and `CLOUD_RUN_REGION` are not the service and region `firebase.json` sends
  `/api/**` to.
- `node scripts/deploy-api.mjs --print` prints the command and runs nothing.
- More gcloud arguments can follow `--` and are added to the end: `npm run deploy:api -- --memory=1Gi`. Only plain
  name characters are passed on (letters, digits and `. _ : = , / @ -`); anything else stops it.
- The fixed flags keep one instance always running (no slow first request, but an instance you pay for) and at most
  three, which fits 4 database connections each on a small database (step 5). If those do not suit you, run the
  printed command with your own values.
- It passes no settings and no secrets: the service keeps the ones it has. That is why the first deploy (step 5) is
  by hand.

**`npm run deploy:hosting`** first runs `npm run verify:fast` (npm's `predeploy:hosting` step: the fast test gate),
then in order:

1. `node scripts/check-api-engine-schema.mjs` (the live API runs this checkout's engine);
2. `node scripts/export-static-data.js --check` (the start-up data is current);
3. `npm run build:client`;
4. `node scripts/check-no-lookbehind.mjs` and `node scripts/check-site-config.mjs --client`;
5. `node scripts/merge-asset-archive.mjs` (see [Updating](#updating-a-running-copy));
6. `firebase deploy --only hosting`, to the default project in `.firebaserc`; the `firebase` command must be on your
   PATH;
7. `npm run smoke:prod`, which opens `SITE_ORIGIN` in a headless browser (Playwright's Chromium:
   `npx playwright install chromium` once) and checks a built character's sheet, the power card studio and the main
   pages for errors (it needs the data pack loaded);
8. `node scripts/stamp-release.mjs`, which writes the newest changelog version to `meta/release` in
   `FIREBASE_PROJECT_ID` (application default credentials; `--dry-run` shows what it would write).

The first step that fails stops the rest.

## Updating a running copy

1. **Get the new code.** `git pull`, then `npm ci` (and `npm ci --prefix functions`) if the lock files changed, and
   build the rules engine again: `npx tsc -b packages/shared`.
2. **Deploy the API first:** `npm run deploy:api`. The service keeps the settings it has. As it starts, the new
   revision applies any new migration. If a migration fails, the server exits before it listens, and the old revision
   keeps serving.
3. **If the data changed** (new migrations, or a new data pack), export the start-up data again from the updated API:
   `npm run export:static-data`. Browsers keep the data they have loaded until its version changes, so a forgotten
   export leaves returning players on the old data.
4. **Rules, indexes and functions**, if they changed: `firebase deploy --only firestore,storage` and
   `firebase deploy --only functions`, each with `--project <your-project-id>`.
5. **Deploy the client last:** `npm run deploy:hosting`. Its first check stops it when the live API does not run this
   checkout's engine, and its second when the start-up data is not current. A new client in front of an old API asks
   for routes and tables the old API does not have yet, and players see "not installed" messages or refused Gauntlet
   runs until the API catches up.

`npm run deploy:hosting` includes two helpers you can also run on their own:

- `node scripts/merge-asset-archive.mjs`, run between the build and the hosting deploy, puts the built files of the
  last seven days back into the upload, so a tab opened before the deploy can still load the pages it has not opened
  yet. It keeps its archive in one folder per machine (`H4E_ASSET_ARCHIVE_DIR`).
- `node scripts/stamp-release.mjs` writes the newest changelog version to the Firestore document `meta/release` of
  `FIREBASE_PROJECT_ID`. Open tabs watch it and offer to reload.

To load a newer data pack into a database that already has one, back the database up, then:

```sh
npm run db:pack:restore -- --file <the pack file> --database-url <address> --force
```

then apply the migrations, deploy the API and export the start-up data again. `--force` replaces the compendium tables
only and never empties a user table; the restore stops if a user table points at compendium rows. Never edit a
migration that has been applied: write a new one ([DATA.md](DATA.md)).

## Backups and safety

- **Back up Firestore and Storage.** Everything people make lives there. Turn on Firestore's scheduled backups or
  point-in-time recovery, and keep deleted Storage objects recoverable (soft delete or object versioning).
- **Back up the database too.** It holds only the compendium, which can be rebuilt from the data pack and the
  migrations, but automated backups (on Cloud SQL, with point-in-time recovery) cost little and spare you the rebuild.
- **Keep secrets in a secret manager**, never in the repository or in a plain setting: the database password (or a
  `DATABASE_URL` holding one), `PROVING_WEEK_SECRET`, `DISCORD_CLIENT_SECRET`, and the functions' three secrets.
  `FIREBASE_SERVICE_ACCOUNT_KEY` is for a machine outside Google Cloud; on Cloud Run the service's own identity is
  enough.
- **Restrict who can reach the database.** On Cloud SQL, give it no public address, or a public address with no
  authorized networks, and connect only through the Cloud SQL connector (`--add-cloudsql-instances`) and the Auth
  Proxy. Only the API and the people who load packs and run migrations need a database user.
- **Never point a development copy at your production project.** `npm run local` uses a `demo-` project id that the
  Firebase CLI never connects to a real project. Do not put your production values in a client `.env.local` or
  `.env.development.local`, and never set `FIREBASE_AUTH_EMULATOR_HOST`, `FIRESTORE_EMULATOR_HOST` or
  `FIREBASE_STORAGE_EMULATOR_HOST` on a real server.
- **Keep one site settings file per copy.** Every script that works on a deployed site reads the site settings
  (step 2), and an environment variable of the same name wins over the files. If you also run a test copy, give it
  its own checkout and `.env.site.local`, and do not keep production values in the file in your home folder, which
  every checkout reads.
- **Leave the test settings off.** `RATE_LIMIT_MAX` is for local test harnesses; unset, the API allows 300 requests a
  minute per address, and 20 campaign joins.
- **Whose address is counted.** The limits count per address, and the API takes the address from the proxies it
  knows, never from what a caller claims (`packages/server/src/util/clientAddress.ts`). On Firebase Hosting and
  Cloud Run there is nothing to set. Behind a proxy of your own on another machine (a CDN, a load balancer), list its
  addresses in `TRUSTED_PROXY_RANGES`, or every visitor behind it is counted as one. With no proxy at all in front
  of the API, set `TRUST_PROXY=off`, or a caller can claim any address.

## Optional features

Each of these is off until its setting exists.

| Feature | Turned on by | When it is off |
|---|---|---|
| Discord slash commands | `DISCORD_PUBLIC_KEY` on the API | The interactions address answers 501. |
| Linking a Discord account | `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET` on the API | The link buttons answer 503. |
| Campaign posts to Discord (turn pings, table log, questions) | a real `DISCORD_BOT_TOKEN` for the functions; `VITE_DISCORD_APP_ID` and `VITE_DISCORD_TABLE=on` in the client build | The campaign Discord panels stay hidden. |
| Bug tracker posts to a Discord channel | a real webhook address as `BUG_WEBHOOK_URL` for the functions | Reports and the reporters' notifications work as usual; nothing is posted to Discord. |
| Crash alerts to a Discord channel | a real webhook address as `CRASH_ALERT_WEBHOOK_URL` for the functions | Error reports are still stored; the alert is not posted. |
| Web push notifications | `VITE_FIREBASE_VAPID_KEY` (the public key under Cloud Messaging, Web Push certificates) and `VITE_FIREBASE_APP_ID` | The client says alerts are not available in this build. In-app notifications still work. |
| Analytics | Google Analytics turned on for the Firebase project, with `VITE_FIREBASE_APP_ID` and `VITE_FIREBASE_MEASUREMENT_ID` in the client build; `VITE_INTERNAL_UIDS` leaves your own accounts out | Nothing is reported. |
| Visitor and request numbers on the admin page (`/admin`, for the accounts in `meta/site`) | Visitor numbers: the Analytics Data API enabled on the project, the API's service account added as a Viewer of your Google Analytics property, and the property's numeric id as `VITE_SITE_GA_PROPERTY` in the client build (or typed into the page). Request numbers: nothing to set on Cloud Run, where the server asks for the count of its own service in its own project; its service account needs the Monitoring Viewer role. Fixed monthly costs: `USAGE_FIXED_COSTS` on the API | The page says what is missing: it asks for a property id, shows whom to give access, or says the server is not running on Cloud Run. Without `USAGE_FIXED_COSTS` the cost card counts requests only. |
| "Join our Discord" links | `VITE_SITE_DISCORD_INVITE` | The links are hidden. |
| Weekly Gauntlet twists | `PROVING_WEEK_TWISTS=1` on the API | Every week plays without a twist. |
| The in-app bug tracker | on by default; `VITE_SITE_TRACKER=off` hides it | |

[DISCORD-BOT.md](DISCORD-BOT.md) covers the Discord application, the slash command registration and the optional
status bot.

## Settings

### Client (build time, in `.env.production` in `packages/client`)

Read in `packages/client/src/firebase.ts`, `packages/client/src/site.ts` and `packages/client/vite.config.ts`.

| Setting | Required | What it does |
|---|---|---|
| `VITE_API_URL` | yes, and empty | Where the client sends API calls. Empty: its own address, which Hosting passes to the API. Missing: parts of the client call `http://localhost:3000`. |
| `VITE_FIREBASE_API_KEY` | yes | The web app's API key. Without it (or the project id), Firebase is off: nobody can sign in. |
| `VITE_FIREBASE_PROJECT_ID` | yes | Your project id. Must be the project in `.firebaserc` (checked). |
| `VITE_FIREBASE_AUTH_DOMAIN` | yes (checked) | The sign-in domain. The code falls back to `<your-project-id>.firebaseapp.com`; the predeploy check wants it written. |
| `VITE_SITE_ORIGIN` | yes (checked) | `<your-site>`. Written into link previews, the canonical link and robots.txt at build time. Unset, the client uses the address the page was opened at and leaves those tags out. |
| `VITE_FIREBASE_APP_ID` | recommended | The web app's id. Needed for analytics and push notifications (it carries the sender id). |
| `VITE_SITE_NAME` | recommended | The name in page titles and exports. Unset: "Heroic 4e". |
| `VITE_FIREBASE_STORAGE_BUCKET` | no | Default `<your-project-id>.firebasestorage.app`. Set it if your bucket has the older `appspot.com` name. |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | no | Default: read from `VITE_FIREBASE_APP_ID`. |
| `VITE_FIREBASE_MEASUREMENT_ID` | no | Analytics (see Optional features). |
| `VITE_FIREBASE_VAPID_KEY` | no | Web push (see Optional features). |
| `VITE_INTERNAL_UIDS` | no | Comma-separated uids whose browsing is left out of analytics. |
| `VITE_SITE_DISCORD_INVITE` | no | Your community Discord's invite link. Unset: no Discord links. |
| `VITE_SITE_TRACKER` | no | `off` hides the in-app bug tracker. |
| `VITE_SITE_GA_PROPERTY` | no | The numeric id of your own Google Analytics (GA4) property, for the visitor numbers on the admin page. Unset: the page asks for one and remembers it in that browser. |
| `VITE_DISCORD_APP_ID`, `VITE_DISCORD_TABLE` | no | The campaign Discord panels: both are needed (`VITE_DISCORD_TABLE=on`). |

For local development only, never in a production build: `VITE_FIREBASE_EMULATORS`, `VITE_FIREBASE_EMULATOR_AUTH_PORT`,
`VITE_FIREBASE_EMULATOR_FIRESTORE_PORT`, `VITE_FIREBASE_EMULATOR_STORAGE_PORT`, `VITE_FIREBASE_EMULATOR_PERSIST` (the
emulator mode, which accepts only the local `demo-` project and only on a loopback address) and `VITE_USE_STATIC_DATA`
(makes a development server read the start-up data files as a production build does).

### API (environment of the Cloud Run service)

Read in `packages/server/src/config.ts`, `packages/server/src/site.ts`, `packages/server/src/firebase.ts` and the route
files named below. `.env.example` has the same names with notes.

| Setting | Required | What it does, and what happens without it |
|---|---|---|
| `SITE_ORIGIN` | yes | `<your-site>`: used in links, server-rendered pages, sitemaps and Discord messages. Without it the server refuses to start in production (`NODE_ENV=production`, or on Cloud Run). |
| `FIREBASE_PROJECT_ID` | yes | Starts the Admin SDK with the service's own identity. Without it (and without a key) the server starts with sign-in checks off, and everything that needs a signed-in user or writes as the site fails: joining a campaign by invite code, the Gauntlet board, Discord links, the admin routes. The map-image proxy also refuses every address. |
| `DATABASE_URL`, or `DB_USER` + `DB_PASSWORD` + `DB_NAME` + `DB_INSTANCE_CONNECTION_NAME` | yes, one of the two | The database. `DATABASE_URL` wins when both are set. The four `DB_*` settings connect through Cloud SQL's socket. Without either, the server stops at start with "Missing database config". |
| `PROVING_WEEK_SECRET` | yes, for a public site | The Gauntlet's secret (step 6). Without it, anyone can compute next week's dungeon. |
| `PROVING_WEEK_SECRET_FROM` | only when adding the secret to a running copy | The first ISO week that uses the secret (step 6). |
| `SITE_NAME` | recommended | The name in page titles, link previews and Discord messages. Unset: "Heroic 4e". |
| `FIREBASE_SERVICE_ACCOUNT_KEY` | no | A whole service-account key as one line of JSON, instead of `FIREBASE_PROJECT_ID`, for a machine outside Google Cloud. A secret. |
| `ALLOWED_ORIGINS` | no | Other sites (hosts or full origins, comma-separated) whose pages may send changes to your API from a browser. Your site's own address is always allowed, reads are open to every site, and credentials are never allowed (`packages/server/src/util/crossOrigin.ts`). |
| `CORS_ORIGIN` | no | The older name for more `ALLOWED_ORIGINS` entries. `*` adds nothing. |
| `DB_POOL_MAX` | no | Database connections per instance, 1 to 50. Default 4. |
| `PORT`, `HOST` | no | Cloud Run sets `PORT`. `HOST` defaults to `0.0.0.0`. |
| `LOG_LEVEL` | no | Default `info`. `debug` adds stack traces to the error replies the API sends, so do not use it on a public site. |
| `NODE_ENV` | set by the image | `production` refuses localhost origins for changes and requires `SITE_ORIGIN`. |
| `PROVING_WEEK_TWISTS` | no | `1` turns on the weekly Gauntlet twists (`packages/server/src/routes/proving.ts`). |
| `USAGE_FIXED_COSTS` | no | What the site pays every month whatever its traffic, for the cost card on the admin page: `label=amount` entries in US dollars, separated by semicolons (`Database=9.40; Idle instance=12.00`). Unset: the card counts requests only (`packages/server/src/util/usageCosts.ts`). |
| `DISCORD_PUBLIC_KEY`, `DISCORD_CLIENT_ID` (or `DISCORD_APP_ID`), `DISCORD_CLIENT_SECRET`, `DISCORD_LINK_REDIRECT` | no | Discord ([DISCORD-BOT.md](DISCORD-BOT.md)). `DISCORD_CLIENT_SECRET` is a secret. |
| `GOOGLE_CLOUD_PROJECT`, `GCLOUD_PROJECT` | no | Fallbacks for the project id in `packages/server/src/site.ts` only; they do not start the Admin SDK. Set `FIREBASE_PROJECT_ID`. |
| `K_SERVICE` | set by Cloud Run | Tells the server it runs in production. |
| `RATE_LIMIT_MAX` | never in production | Raises the request limits for local test harnesses. |
| `TRUSTED_PROXY_RANGES` | only behind a proxy of your own | Addresses or CIDR ranges (comma-separated) of proxies whose `X-Forwarded-For` entries the API believes, besides Google's own services. An entry that is not an address or a range is logged and left out. |
| `TRUST_PROXY` | only with no proxy in front | `off`: no forwarded address is believed; the address is the connection's own. |
| `AUTH_DISABLED` | no | Read into the configuration but not used by anything. Leave it unset. |
| `FIREBASE_AUTH_EMULATOR_HOST`, `FIRESTORE_EMULATOR_HOST`, `FIREBASE_STORAGE_EMULATOR_HOST` | never in production | Point the Admin SDK at local emulators; `npm run local` sets them. |

### Cloud Functions

| Setting | Where | Required | What it does |
|---|---|---|---|
| `SITE_ORIGIN` | `functions/.env.<your-project-id>` | yes (checked before every deploy) | Links in notifications, push messages and Discord posts. Without it, messages go out without links (`functions/site.js`). |
| `SITE_NAME` | the same file | recommended | The name in Discord messages, webhook names and push titles. Unset: "Heroic 4e". |
| `BUG_WEBHOOK_URL` | secret (`firebase functions:secrets:set`) | yes, to deploy (a placeholder will do) | The Discord channel webhook for bug tracker posts. A value that is not an `https://` address means no post; the tracker works without it. |
| `CRASH_ALERT_WEBHOOK_URL` | secret | yes, to deploy (a placeholder will do) | The Discord channel webhook for crash alerts. |
| `DISCORD_BOT_TOKEN` | secret | yes, to deploy (a placeholder will do) | The bot token for campaign posts. |
| `DISCORD_API_BASE` | environment | never in production | Points the Discord posts at a local stand-in for tests. |

### Tools and scripts

The site settings (step 2; `scripts/lib/site-settings.mjs`), from the environment or a settings file:

| Setting | Read by | What it does |
|---|---|---|
| `SITE_ORIGIN` | `scripts/export-static-data.js`, `scripts/check-api-engine-schema.mjs`, `scripts/smoke-prod.mjs`, the parity step of `npm run verify:all` | The deployed site these read. |
| `FIREBASE_PROJECT_ID` | `scripts/deploy-api.mjs`, `scripts/set-site-identity.mjs`, `scripts/stamp-release.mjs` and other admin scripts | The project they work on. |
| `CLOUD_RUN_SERVICE`, `CLOUD_RUN_REGION` | `scripts/deploy-api.mjs` | The API service to deploy, and its region. |
| `CLOUD_SQL_INSTANCE` | the scripts that connect to the deployed database through the Cloud SQL Auth Proxy | The instance connection name. |
| `API_ORIGIN`, `DB_PASSWORD_SECRET` | a few maintenance scripts | Described in `scripts/lib/site-settings.mjs`. |
| `HEROIC4E_ENV_DIR` | `scripts/lib/site-settings.mjs` | A folder whose `site.env` is read before the one in your home folder. |

Older names that still win over `SITE_ORIGIN` for one script each, for a one-off run against another address:

| Setting | Read by | What it does |
|---|---|---|
| `API_URL` | `scripts/export-static-data.js`, the parity step of `npm run verify:all` | The API to read (step 10 uses it on a first deploy). |
| `H4E_API_BASE` | `scripts/check-api-engine-schema.mjs` | The site whose live engine version is compared. |
| `SMOKE_BASE` | `scripts/smoke-prod.mjs` (`npm run smoke:prod`) | The site the browser smoke test opens. |

And one helper's own:

| Setting | Read by | What it does |
|---|---|---|
| `H4E_ASSET_ARCHIVE_DIR`, `H4E_ASSET_RETENTION_DAYS` | `scripts/merge-asset-archive.mjs` | Where the archive of earlier builds is kept, and for how many days (default 7). |

## If something is wrong

- **Settings disappeared after a deploy.** `gcloud run deploy ... --set-env-vars` (and `--set-secrets`) replaces the
  service's whole list: every setting you do not name is removed, the Discord settings, `ALLOWED_ORIGINS` and
  `PROVING_WEEK_SECRET_FROM` included. Losing `PROVING_WEEK_SECRET_FROM` makes the secret key every week, the running
  one too, and that week's runs stop passing. Always use `--update-env-vars` and `--update-secrets`, or no settings
  flag at all.
- **A setting holds commas** (`ALLOWED_ORIGINS`). Give `gcloud` another separator:
  `--update-env-vars "^@^ALLOWED_ORIGINS=a.example,b.example@SITE_NAME=My Table"`.
- **The API does not start.** Read the revision's log. The usual causes: `SITE_ORIGIN` missing or with a path;
  "Missing database config"; a migration failed (it names the file); `PROVING_WEEK_SECRET_FROM` malformed or set
  without the secret; or the image has no built rules engine (run `npx tsc -b packages/shared` before deploying).
- **A deploy with `--no-traffic` never went live.** After one, the service stays pinned to the old revision, and later
  deploys do not go live either, until you send traffic to the newest revision:

  ```sh
  gcloud run services update-traffic <your-service> --to-latest --region <your-region> --project <your-project-id>
  ```
- **Signing in does nothing, or the sign-in window closes at once.** The `frame-src` in `firebase.json` does not name
  your sign-in domain (step 2), or your domain is not in the *Authorized domains* list in the Authentication settings.
- **The browser calls `localhost:3000`.** `VITE_API_URL` is missing from the client's `.env.production`. Add it, empty,
  and build again.
- **The builder is empty, or pages say the content is not installed.** The data pack is not loaded, or the client was
  deployed before the API it needs. Load the pack, deploy the API, then the client.
- **Gauntlet runs are refused as "saved with a different game version".** The client and the API come from different
  checkouts. Deploy the API from the same checkout as the client (`node scripts/check-api-engine-schema.mjs` says which
  versions each runs).
- **Returning players see old data after a data change.** Export the start-up data again, build and deploy the client.
- **Message attachments do not open.** The bucket's CORS list does not include your site's address (step 7).
- **Notifications and Discord posts have no links.** `SITE_ORIGIN` is missing from `functions/.env.<your-project-id>`.
- **The database answers "too many connections".** Lower `--max-instances` or `DB_POOL_MAX` (step 5).
- **There are no owner controls.** `meta/site` does not exist or names another uid (step 12).
- **Notifications, message inboxes or rating counts never update.** The functions are not deployed, or failed to
  deploy (often a missing secret). `firebase deploy --only functions` says which.
- **Bug reports never reach your Discord channel.** `BUG_WEBHOOK_URL` is not an `https://` address (no post is tried)
  or the webhook was deleted (the functions' log says the post failed). Set the secret again and deploy the functions.
