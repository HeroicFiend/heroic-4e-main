# Heroic 4e

Heroic 4e is a free, fan-made set of tools for the fourth edition of Dungeons & Dragons, all in the browser: a
character builder, a compendium, a map editor and a virtual tabletop. This repository holds its source code.

A hosted copy runs at <https://heroic4e.com>. To play, you need nothing from this repository: open the site.

Heroic 4e is unofficial Fan Content permitted under the Fan Content Policy. Not approved/endorsed by Wizards.

## What you can do with it

- **Build a character** level by level and keep its sheet, with the numbers worked out for you.
- **Look things up** in the compendium: classes, races, powers, feats, items and monsters.
- **Draw battle maps** in the map editor.
- **Run a campaign** at the virtual tabletop: shared maps, tokens, fog of war, dice and messages between players.
- **Play delves**: generated dungeons played on a rules engine that knows what powers do, and a weekly Gauntlet with a
  shared board.

## Run it locally

You need:

- **Node 22**, the version in `.nvmrc` (with nvm: `nvm install 22`).
- **Java 21 or newer.** The Firebase emulators run on it (for example Eclipse Temurin 21). Check with `java -version`.
- **Git**, and about **2 GB of disk** for the dependencies, the Firebase CLI and the local database.

You do not need a Firebase project, a Google account, PostgreSQL or Docker. Nothing you do locally reaches any online
service.

```sh
git clone <this repository's address>
cd <the folder it made>
npm run setup
npm run local
```

`npm run setup` checks Node, Java and the ports, installs the dependencies and the Firebase CLI version the project
pins (into `.local/tools`, not globally), makes a local PostgreSQL database in `.pg-data/`, applies the migrations and
builds the rules engine. The first run installs about 800 MB of packages and tools and takes a few minutes on a fast
connection; after that it takes seconds. It is safe to run again, and `npm run setup -- --dry-run` says what it would
do without changing anything.

`npm run local` starts the database, the Firebase emulators, the API server and the web client. It is ready in under a
minute and prints the address to open, `http://127.0.0.1:5173/`.

- **Sample accounts.** The first run makes two made-up accounts, `dm@example.test` and `player@example.test`, and
  prints their passwords once. They are also kept in `.local/local-accounts.json`. The DM owns a sample campaign with a
  sample map, and the player is a member.
- **Stopping.** Ctrl+C stops everything it started.
- **Your data.** Accounts, campaigns and maps are kept between runs in `.local/emulator-data/`. To start again from
  nothing, stop it and delete `.local/emulator-data/` and `.local/local-accounts.json`.

### The data pack

The compendium (classes, powers, feats, items, monsters) is not in this repository. It has a repository of its own,
[heroic-4e-data](https://github.com/HeroicFiend/heroic-4e-data), which holds the rows as text files and, on its Releases
page, the same rows as one `.jsonl.gz` file: the data pack. Download the pack, keep it outside the repository folder
and run:

```sh
npm run setup -- --pack <the pack file>
```

Loading it takes about half a minute. The next `npm run local` also makes one ready character for each sample account.
[docs/DATA.md](docs/DATA.md) explains the pack.

### Map textures

The map editor's floor and wall textures are public-domain files from ambientCG. They are not in git either. To fetch
them (about 1,100 files, 1.4 GB):

```sh
npm run textures
```

This is optional. Without them, textured floors and terrain show as flat colour.

### Options

- `npm run local -- --no-functions` starts without the Cloud Functions emulator. It starts faster, but notifications,
  message inboxes and rating counts do not happen.
- `npm run local -- --no-ui` starts without the emulator UI (otherwise at `http://127.0.0.1:4000`).
- `npm run local -- --seed` runs the sample content again. It only adds what is missing.
- Every port can be changed with a `LOCAL_*` variable, such as `LOCAL_CLIENT_PORT` or `LOCAL_API_PORT`. The full list is
  in `scripts/local/config.mjs`. Pass the same values to `npm run setup` and `npm run local`.

### What works without the data pack, and what a local copy cannot do

Without the data pack you can sign in, open the sample campaign, run its table and use the map editor. The character
builder, the compendium pages, the monster lists and the practice delves need the pack.

A local copy never has:

- **The licensed map art** (see below). The map editor says "No art pack is installed" and draws plain shapes.
- **Anything that leaves your machine.** Nothing is posted to Discord and no push notification is sent.
- **Scheduled jobs**, such as the daily attachment sweep and the Discord reminders. The emulators do not run them.
- **Your account on the hosted site.** You sign in with the local sample accounts, and characters you made on the
  hosted site are not there.

## Map art

The map art on the hosted site is licensed from its artists for that site only. It is not in this repository and is
not redistributed. Without it, the map editor and the table work with plain tiles and shapes.

## Where things are

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): a map of the code and how the pieces fit together.
- [docs/ENGINE.md](docs/ENGINE.md): the rules engine, from printed text to what happens at the table.
- [docs/DATA.md](docs/DATA.md): where each kind of data lives, the data pack, and how to send in a data correction.
- [docs/TESTING.md](docs/TESTING.md): every kind of test and the command for each.
- [docs/SELF-HOSTING.md](docs/SELF-HOSTING.md): putting your own copy on the internet.
- [docs/DISCORD-BOT.md](docs/DISCORD-BOT.md): the Discord integration.
- [docs/GLOSSARY.md](docs/GLOSSARY.md): the labels and terms you will meet in comments and file names.

## Taking part

- **Contributing.** [CONTRIBUTING.md](CONTRIBUTING.md) says what kinds of change are welcome, how to test one and what
  happens to a pull request.
- **Bugs on the hosted site.** Report them in the app, with the bug button. The reports go to the site's tracker.
- **Bugs in the code.** Open an issue on this repository.
- **Security problems.** Do not open an issue. Report them privately, as [SECURITY.md](SECURITY.md) says.
- **Conduct.** [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) has the rules and says how to report a problem.

The project's Discord server is linked from the hosted site.

## Licence

The code is under the MIT licence: see [LICENSE](LICENSE). The licence covers the software only. Dungeons & Dragons,
its rules text, the names of game elements and other game material belong to Wizards of the Coast, and the compendium
data in the data pack is not licensed by this project. [NOTICE.md](NOTICE.md) says what the licence covers and what it
does not.
