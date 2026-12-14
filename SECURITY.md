# Security

## Reporting a problem

Please report a security problem privately. Do not open a public issue for it.

Use GitHub's private report form on this repository: open the **Security** tab and choose **Report a vulnerability**. The report goes to the maintainers only.

Say what you found, where (a file, a route, a rule, a page), and how to see it happen. A short script or the exact steps are the most useful thing you can send.

The project is kept by volunteers in their spare time. You should get an answer within a week. When the problem is fixed you are credited in the release notes if you want to be.

## What is in scope

- The code in this repository.
- The live site the maintainers run from it, <https://heroic4e.com>: the pages, the API, the Firestore and Storage rules, the Cloud Functions and the Discord bot.

A copy that someone else hosts is theirs. Report problems with it to them, unless the cause is in this code.

## Rules for testing

- Use your own account, your own characters and your own campaigns. Do not read, change or delete anything that belongs to another user. If you reach someone else's data by accident, stop and say so in the report.
- Do not load-test the live site or try to make it unavailable.
- Do not send mail or Discord messages to users, and do not test on them.
- You can run the whole thing on your own machine against local emulators (see `README.md`). That is the best place to try anything destructive.

## What is not a secret

- **The Firebase web settings** (`VITE_FIREBASE_*`) identify a project. They are sent to every browser by design. Access is decided by the security rules, not by these values.
- **The compendium API** is public and read-only. It is rate-limited per address.

There are no keys or passwords in this repository. If you find one, that is a report we want.

## Known, by design

- **What a Dungeon Master hides at a table is hidden in the page, not from the browser.** A player who opens the developer tools can read hidden tokens, fog and notes in the data their browser received. Tables run on trust, as they do in person. This is a deliberate choice and is not treated as a vulnerability. A way for one user to read or change another user's characters, campaigns they are not a member of, messages or account is a vulnerability.
- **The weekly Gauntlet's scoreboard** takes a score only after the server has replayed the run. A way to post a score the replay does not produce is a report we want.

## Supported versions

Only the current `main` branch and the version the live site runs. There are no maintained older releases.
