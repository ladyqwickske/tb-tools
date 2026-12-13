# Building the Android and Mac releases here

This repository is public, so GitHub Actions minutes are free (Mac included).
The app's code is private (`ladyqwickske/tb-chesttracker`); the workflows here
check it out with a read-only token and build it.

## One-time setup (Settings -> Secrets and variables -> Actions)

| Secret | What |
|---|---|
| `CHESTTRACKER_READ_TOKEN` | Fine-grained personal access token: only repository `tb-chesttracker`, permission **Contents: Read-only**, with an expiry date. |
| `TB_RELEASE_KEYSTORE_B64`, `TB_RELEASE_PASSWORD` | The Android release key (same as before) -- only for `release` Android builds. |

Also: Settings -> Actions -> General -> "Fork pull request workflows": require
approval for all outside collaborators. Do **not** add the repository
variables `ACTIONS_STEP_DEBUG` or `ACTIONS_RUNNER_DEBUG` (they make logs verbose).

## Rules these workflows follow

- Manual only (`workflow_dispatch`): nothing runs on a push or pull request.
- No Actions artifacts (public downloads). Output goes to **draft releases**,
  which only people with write access can see, until you click Publish.
- Build output is withheld from the log (`scripts/quiet-run.sh`).
- A release that is already published is never changed (Mac needs a tick).

## Android

Actions -> **Build Android app** -> Run workflow. `test` -> draft release
`android-test-build`; `release` -> draft `tb-tools-android-<versionName>`.
Then follow `RELEASING.md` in tb-chesttracker, from step 3 (publish the draft
instead of uploading by hand).

## Mac

Needs the Windows zip on the release `tb-tools-<version>` (draft or published).
Actions -> **Build Mac version** -> Run workflow; the zip(s) are added to that
same release.
