# Release readiness review (Phase 1)

Scope: verify the Phase 1 implementation (commit `dc983bd`), review Firebase and Firestore security rules, the
Android application ID, the GitHub Actions release workflow and the keystore process. Phase 2 has not started.

## Summary

- The web app's Phase 1 work is in place. The unit tests and the E2E suite passed on the last run, and this review
  did not change any web source.
- **The Android APK has not been built.** This sandbox has no Android SDK, and it cannot reach the Gradle download
  host. The release workflow has never run, because the repository has no GitHub remote yet.
- **Sync read cost (B1) is fixed in code.** Pulls are now incremental, with per-collection cursors. The change is
  covered by unit tests and the E2E suite. It has not yet run against Firestore (see B3 and S1).
- **Conflict data loss (K1, K2) is fixed in code.** Several conflicts on one record are kept, and resolving an older
  conflict never drops a newer local edit. Covered by unit tests. Not yet tried on real devices.
- **Not ready for public users.** Two blockers remain: account deletion (B2) and the unverified Firestore behaviour (B3).
- This review made small, safe fixes (manifest backup, workflow guards). Everything else is documented here for a
  decision.

## Blockers

| # | Blocker | Why it blocks release | Decision needed |
| --- | --- | --- | --- |
| B1 | **Sync reads every record every 30 seconds** (see S1). **Fixed in code.** | Before the fix, each open app read all of the user's documents on every poll, which could use up the free Firestore quota within hours. Now pulls only fetch changed documents. | Confirm the read counts on the Firebase usage page after a day of use, alongside the emulator test (B3) |
| B2 | **No in-app account deletion** (see A1) | Google Play requires in-app account deletion, plus a web link, for apps that allow account creation. This blocks Play publication, not a sideloaded APK. | Add deletion now, or publish APK-only until it exists |
| B3 | **Firestore rules and sync have never run against Firestore** (see R1) | The rules tests and any sync against real Firestore are unexecuted. | Run `npm run test:rules` on a JDK 25+ machine, and run the Rules Playground checks in `FIREBASE_SETUP.md` |

## Verification record

| Area | Result | How it was checked |
| --- | --- | --- |
| Repository | Clean at `dc983bd`. No GitHub remote. | `git status`, `git remote -v` |
| Unit tests | 56 passed, no expected failures (10 files; 32 before the sync work) | `npx vitest run`, three runs in a row with identical results |
| E2E tests | 24 of 24 passed (after the conflict fixes) | `npm run test:e2e` |
| Typecheck and production build | Passed (after the conflict fixes) | `npm run typecheck`, `npm run build`. Main chunk 1,160.04 kB (352.95 kB gzipped) |
| Sync fix, mutation checks | Each removed behaviour makes its own test fail: the lost-response check, the rerun request, the safety pass, the reconnect flag kept through a running cycle, the newer-edit guard, the stored rejected version, and the no-regress guard. Two defensive checks are not caught (see TESTING_REPORT.md) | `vitest run` with each behaviour removed in turn; the files were restored and compared |
| Incremental sync, Firestore emulator | **Written, not executed.** | `tests/rules/incrementalSync.test.ts`, run by `npm run test:rules`. Blocked here: JDK 21 installed, JDK 25+ required, emulator jar blocked |
| Firestore rules | **Not executed.** Read and reviewed by hand. | `tests/rules/firestore.rules.test.ts` cannot run here (JDK 21 installed, JDK 25+ required, emulator jar blocked) |
| Application ID | Consistent in four places, still a placeholder | Grep of `capacitor.config.ts`, `android/app/build.gradle`, `strings.xml`, `MainActivity.java` |
| Gradle scripts | Parse without errors. Not executed. | Groovy parser applied to `build.gradle`, `variables.gradle`, `app/build.gradle` |
| Gradle wrapper | Jar and `gradlew` committed, `gradlew` is executable | `git ls-files -s` |
| Gradle build | **Not run.** `services.gradle.org` returns 403 from this sandbox, and no Android SDK is installed. | `./gradlew --version` |
| Android manifest and strings | Well-formed XML | XML parser |
| Capacitor Android config | Passed | `npx cap doctor android` on Node 24 |
| Keystore process | Works. Verified with a throwaway test key, deleted afterwards. | `keytool` create, list, wrong password, wrong alias; base64 round trip |
| Workflow file | Valid YAML. Each `run` block has valid shell syntax. | YAML parser and `bash -n` |
| Secrets check step | Fails with names only when a required value is empty; passes when all are set | Run with dummy values only |
| APK build | **Not produced.** | Only a successful GitHub Actions run can show this (see `RELEASE_SETUP.md`) |

## Firestore security rules

The rules file is `firestore.rules`. Reading it by hand, the structure is sound: every path requires the signed-in
owner, ownership and creation time cannot be changed, versions must increase, hard deletes are refused, and
everything outside the known collections is denied.

| # | Severity | Finding | Recommendation |
| --- | --- | --- | --- |
| R1 | High | The rules tests have not run. A reading of the file is not proof, and the rules engine has not confirmed the syntax. | Run `npm run test:rules` on JDK 25+, or run the Playground checks in `FIREBASE_SETUP.md` Part 4 |
| R2 | Medium | No limits on document size, count or write rate. A signed-in user can create a large amount of data, and the cost falls on the project. | Add App Check later, set a budget alert (`FIREBASE_SETUP.md` Part 9), and consider per-collection document limits |
| R3 | Medium | No delete path for records or the account. This is the cause of blocker B2. | Decide together with B2. Adding a deletion path needs a rules change and new tests. |
| R4 | Low | Settings and profile fields (`theme`, `accentColor`, `displayName`) are checked only by the app's Zod schemas, not by the rules. Only the owner's own data is affected. | Add field checks to the rules for `settings` and `user_profiles` |
| R5 | Low | The rules do not require `createdAt` and `updatedAt` to be server timestamps, so a modified client could write any time. | Add `request.time` checks if you need trustworthy timestamps |
| R6 | Info | Environment setup for deployment: `.firebaserc` names a demo project. Deploying as it is would target the wrong project. | Run `npx firebase use --add` (`FIREBASE_SETUP.md` Part 7) |

Confirmed by reading: cross-user reads and writes are denied, `ownerId` cannot be spoofed or changed, `createdAt`
is immutable, hard deletes are denied, unknown collections and top-level paths are denied, and the catch-all rule
denies everything else.

## Sync read cost

**S1 (High, blocker B1). Fixed in code; not yet verified against Firestore.** Before the fix, `pullAll()` in
`src/lib/sync/engine.ts` called `getDocs` on all ten collections on every sync cycle. Cycles run every 30 seconds (`pollIntervalMs`), after each push, and on reconnect. Soft-deleted
documents stay in the collections, so the total grows over time.

Rough estimate, using these assumptions: 100 records per user, the app left open all day on one device:

- 120 cycles per hour × 100 documents = **12,000 reads per hour**.
- The free quota is 50,000 reads per day, so it runs out after about four hours. Firebase's
  [free-tier limits](https://firebase.google.com/docs/firestore/pricing.md.txt) allow 50,000 reads per day.
- Beyond the free quota, Google Cloud's [Firestore pricing](https://cloud.google.com/firestore/pricing?hl=sk) lists
  reads at $0.03 per 100,000 documents, which works out to about $2 a month per device under these assumptions.

The options were: incremental pulls, a longer poll interval, or both. Both were chosen. The details follow.

### Sync cost fix

What changed:

- `src/lib/sync/engine.ts`: each collection pulls incrementally, and its cursor moves in the same IndexedDB
  transaction as the records it covers. The poll runs only while the app is visible. Hiding the app sends queued
  edits once and stops the poll. A call made during a running cycle runs once more when the cycle finishes. A
  reconnect forces a safety pass.
- `src/lib/sync/engine.ts` (conflicts): each rejected version gets its own row with a unique id, and rows are never
  overwritten. `resolveConflict` runs in one transaction, keeps a newer queued edit, never writes an older server
  snapshot over a newer server version, and returns an outcome.
- `src/lib/sync/pushCore.ts`: `sameLocalRecord` decides whether a record is still the version that was pushed, by
  content and local version.
- `src/features/settings/SettingsPage.tsx`: shows a notice when a newer edit was kept.
- `src/lib/sync/conflicts.test.ts` (new): the conflict regression tests.
- `src/lib/sync/cursor.ts` (new): the pull query for each collection, and the two constants: `SAFETY_INTERVAL_MS`
  (10 minutes) and `SAFETY_LOOKBACK_MS` (5 minutes).
- `src/lib/sync/serverTime.ts` (new): exact server times as seconds and nanoseconds. Comparison, shifting, reading
  Firestore timestamps, and converting the previous version's cursor.
- `src/lib/sync/firestoreRemote.ts`: a range query on `updatedAt` with `orderBy('updatedAt')`, read with
  `getDocsFromServer`.
- `src/lib/sync/pushCore.ts`: a retry whose earlier attempt had already committed (the server holds the same
  content) is treated as applied, not as a conflict with the device's own write.
- `src/lib/db/database.ts`: schema version 2 adds the `sync_cursors` table. Version 1 is unchanged, so existing
  local databases upgrade in place with no data changes.
- `src/types/records.ts`, `src/lib/sync/remote.ts`: `ServerTime`, `SyncCursorRecord` (exact `cursor`, plus the legacy
  `cursorMs` read only), `PullFilter` (`at`), and `RemoteDoc.updatedAt`.
- `src/test/memoryServer.ts`: server commit times, filtered pulls, and test hooks for late visibility and lost
  responses.
- Tests: `src/lib/sync/incremental.test.ts` (15 tests), `src/lib/sync/conflicts.test.ts` (9 tests, conflicts) and
  `tests/rules/incrementalSync.test.ts` (emulator).

Design decisions:

- **Only server `updatedAt` is used for cursors.** Device clocks are never used. Every write sets `updatedAt` with
  a server timestamp, and the rules require it to be a timestamp, so every synced document can be found by a
  range query.
- **Exact cursors.** A cursor is kept as seconds and nanoseconds, not milliseconds. Firestore timestamps have
  microsecond precision. A millisecond cursor can sit below the newest document's true time, so that document is
  returned again on every poll, and it is a cost on every idle device. Rows saved by the previous version hold a
  fractional-millisecond `cursorMs`. They are converted on first use, one whole millisecond earlier, so no document
  is skipped. That costs one small re-read, once. The Dexie schema did not change.
- **Safety pass.** Two documents can commit in one order and become visible in the other. A cursor that only moves
  forward would then skip the later-visible one. The 5-minute lookback covers a visibility delay up to that length.
  A test shows the normal poll missing such a document and the safety pass finding it.
- **Server-only reads.** With the default cache, a read while offline can return an incomplete result. The cursor
  would then move past documents that were never returned.
- **Conflicts store what the server rejected, one row each.** A rejected version is stored as its own conflict row,
  with a unique id, and rows are never overwritten. Resolved rows stay as history. A pull never overwrites a pending
  local edit, and the conflict still surfaces on the next push (tested).
- **Resolving an older conflict never drops a newer edit.** If the device holds a queued edit that differs from the
  conflicting version, keep-server and keep-local both keep that edit and its queue entry. The older conflict is marked
  resolved, and the newer edit syncs normally. Settings shows a notice when this happens.
- **Keep-server never overwrites a newer server version.** A copy that already holds a newer server version is kept
  as it is. When a snapshot is written, the cursor is rewound to just before its `updatedAt`, so the next pull re-reads
  it. The cursor only moves backwards, so this can cause re-reads but never skips a document.
- **Keep-local uses the conflict's server version as its base.** If the server has moved on since, the push conflicts
  again, and the server version is kept in the new conflict row. This is safe, but the user may need to resolve twice.

Estimated reads, using the same assumptions as the S1 estimate (100 records, app open all day, about 50 edits a day
on one device):

- Before: 12,000 reads per hour, about 288,000 per day.
- Now: the first sync reads 100 documents. Each edit is read once more when it comes back to its own device, and
  once on each other device. Each 10-minute safety pass re-reads the 5-minute window, which always includes the
  newest document, so about 144 passes a day add a few hundred reads. Expect a few hundred reads per day in total.
  This is an estimate, not a measurement.

Verified in this sandbox:

- Typecheck passes. Unit tests: 56 passed, identical in three runs in a row. E2E: 24 of 24 passed after the conflict
  fixes. The production build passes (main chunk 1,160.04 kB, 352.95 kB gzipped).
- Audit fixes: keep-server no longer overwrites a newer server version (R1), and a device clock that moves backwards
  now runs the safety pass (R2). Both have tests that failed before the fix and pass after it.
- Conflict fixes (K1, K2): see Design decisions. Their tests failed before the fix and pass after it.
- Mutation checks: with the lost-response check, the rerun request, or the safety pass removed in turn, the matching
  unit test fails. With the conflict guards removed in turn, the matching conflict test fails. Two defensive checks are
  not caught (the version-only identity and the cursor rewind). The files were restored.

Not verified here:

- The Firestore emulator test (`tests/rules/incrementalSync.test.ts`) has not run. It needs JDK 25+ and the emulator
  jar. Run `npm run test:rules` on a suitable machine.
- Real Firestore behaviour: range queries, server-only reads, and the read counts in the console. Check the Firebase
  usage page after a day of use.
- Whether a query that returns no documents is billed. Each poll still sends ten queries, one per collection. Check
  the Firestore pricing page before relying on quiet polls being free.
- Conflict resolution on real devices: two phones, offline edits, and app restarts. The unit tests simulate each device
  with its own local database and one shared in-memory server.
- Visibility handling in the Android and iOS WebViews. The unit tests simulate `visibilityState`.

Known limits:

- A document committed more than 5 minutes behind a newer visible document, and made visible only after that, is
  missed until it changes again. Firestore commits normally become visible within seconds.
- A document removed in the Firebase console (a hard delete, which the rules deny to the app) stays on devices until
  the local database is cleared. Deletes made in the app are soft and sync normally.
- A document with no `updatedAt` cannot be found by the range query. The rules make `updatedAt` mandatory, so the app
  never creates one, but a document written by hand could be missed.
- A malformed server document is logged once and skipped, and the cursor moves past it. It is picked up again only if
  it changes.
- If the user edits a record again during an ambiguous push (the server committed it but the response was lost), the
  retry may still show a conflict with the device's own earlier write. Nothing is lost: both versions are kept for the
  user to choose.
- A keep-local choice can produce a new conflict if the server changed after the conflict was shown. Nothing is
  overwritten, but the user may have to resolve twice.
- A newer edit kept by a resolution is pushed normally. If the server has changed, that edit can conflict again.
- Resolved conflicts stay in the local conflicts table as history. There is no screen to browse them yet, and they
  are never pruned.

## Android

| # | Severity | Finding | Status |
| --- | --- | --- | --- |
| A1 | High (Play) | Account creation exists, but there is no in-app account deletion (Play User Data policy). | Open, see B2 |
| A2 | Medium | `android:allowBackup="true"` let Android back up offline data, which can include private notes. | **Fixed:** set to `false` in `AndroidManifest.xml` |
| A3 | Medium | Application ID `com.rxoffice.app` is a placeholder. Google Play does not allow changing it after publication. | Decide before the first Play upload. Change it in `capacitor.config.ts`, `android/app/build.gradle` (`namespace` and `applicationId`), then run `npx cap sync android`. |
| A4 | Medium | The release workflow produces an APK. Google Play requires an Android App Bundle (`.aab`) for new apps. | Open. Add a `bundleRelease` step when Play publication is planned. |
| A5 | Low | `minSdk` 29, `targetSdk` 36 and `compileSdk` 37 are set. The Google Play target requirement checked earlier is 36. | Correct as set |
| A6 | Low | `google-services` is on the classpath but applies only when `google-services.json` exists. The web SDK does not need it. | No change needed |
| A7 | Medium (unverified) | Password reset sends `window.location.origin + '/login'` as the continue URL. On Android the origin is `https://localhost`, and Firebase may reject it unless `localhost` is an authorised domain. | Verify forgot-password on a device. If it fails, use a configured public URL for the continue URL. |
| A8 | Low | Only the `INTERNET` permission is requested. | Correct as set |
| A9 | Low | The main JavaScript chunk is 1.16 MB. | Split routes with dynamic imports before release |

Capacitor's own check (`cap doctor`) passed on Node 24.

## GitHub Actions workflow

Changes made in this review:

- **Fail early on missing secrets.** Before, a missing Firebase value produced a build that showed the configuration
  screen, and nothing failed. The workflow now stops and lists the missing names. It never prints values.
- **Keystore check.** The decoded keystore must open with the password and contain the alias before Gradle starts.
- **Platform 37.** The workflow installs Android platform 37 only when the runner lacks it. Runner images change,
  so this is a safeguard, not a guarantee.
- **Signing check.** The workflow refuses to finish if the APK's name says `unsigned`.

Open items:

| # | Severity | Finding |
| --- | --- | --- |
| W1 | High | The workflow cannot run until the repository is on GitHub with Actions enabled and the secrets added. |
| W2 | Medium | `firebase-tools` (a dev dependency) depends on `re2`, a native module. `npm ci` runs its install script on the runner. The install scripts are blocked in this sandbox, so this is unverified. If the build fails, the logs will show it. |
| W3 | Low | Actions are pinned to major versions (`@v4`), not to commit SHAs. Pinning is stricter supply-chain hygiene. |
| W4 | Medium | Build-tools for compileSdk 37 may not be on the runner. Gradle will fail with a clear message if so. |

**Whether the workflow can succeed after the secrets are set:** it has a reasonable chance of getting through the
secrets, keystore and web build steps. The Gradle download, the platform, the build-tools and the `re2` build are
unverified. Only a real run shows whether the APK is produced. Until then, no APK has been built.

## Keystore process

Verified with a throwaway key, using PKCS12 and a 10,000-day validity period:

1. `keytool -genkeypair` creates the key. Use PKCS12, which is the default in current JDKs.
2. `keytool -list` with `-storepass:env` checks the password. With `-alias`, it checks the alias.
3. `base64 -w 0` produces one line for the secret. Decoding it reproduces the file byte for byte.

The procedure, including Termux on a phone, is in `RELEASE_SETUP.md` step 3.

## What changed in this review

| File | Change |
| --- | --- |
| `android/app/src/main/AndroidManifest.xml` | `allowBackup` set to `false` |
| `.github/workflows/android-release.yml` | Secrets check, keystore check, platform 37 step, unsigned-APK guard |
| `README.md` | Links to the new guides |
| `docs/FIREBASE_SETUP.md` | New. Phone-friendly Firebase guide. |
| `docs/RELEASE_SETUP.md` | New. Every secret by exact name, keystore creation, workflow run and troubleshooting |
| `docs/RELEASE_READINESS.md` | New. This review. |

Nothing in `src/` changed in that review. The later sync fix is described under S1 and is listed separately above. No
commit was pushed.

## Checklist

### You must do manually

**Firebase (see `FIREBASE_SETUP.md`):**

- [ ] Create the Firebase project and note the project ID
- [ ] Enable Email/Password sign-in, and turn on email enumeration protection
- [ ] Create the Firestore database, choosing its location carefully (it cannot be changed)
- [ ] Publish `firestore.rules` and run the Rules Playground checks
- [ ] Register the web app and copy the six config values
- [ ] Add the hosting domain to Authorised domains
- [ ] Set the password-reset action URL to `https://<domain>/reset-password`
- [ ] Deploy the web app and rules, after `npx firebase use --add`
- [ ] Optional but recommended: restrict the API key (include `https://localhost/*`), and set a budget alert

**GitHub (see `RELEASE_SETUP.md`):**

- [ ] Create a private GitHub repository and push `main`
- [ ] Allow GitHub Actions
- [ ] Create the keystore, back it up in two places, and record the passwords
- [ ] Add the secrets: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`,
  `ANDROID_KEY_PASSWORD`, `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`,
  `VITE_FIREBASE_APP_ID`, and optionally `VITE_FIREBASE_STORAGE_BUCKET` and `VITE_FIREBASE_MESSAGING_SENDER_ID`
- [ ] Run the **Android release** workflow and download the artifact
- [ ] Install the APK on a phone and test sign-up, sign-in, offline use, and forgot-password

**Decisions:**

- [ ] Account deletion: add it before Play publication, or publish APK-only for now (B2)
- [ ] Sync cost: run `npm run test:rules` on JDK 25+, and check the read counts on the Firebase usage page after a day of use (B1)
- [ ] Final application ID, before the first Play upload (A3)
- [ ] Add an App Bundle build for Play (A4)

**Before Google Play:**

- [ ] Play Console account and app listing
- [ ] Data safety form, including the data deletion section
- [ ] Web link for account deletion (required if the app has accounts)
- [ ] Icons and splash art (PNG for each density)
- [ ] Content rating

### Automated (already in the repository)

- Typecheck, unit tests and production build run in CI for every release run.
- CI checks that the required secrets are set and that the keystore opens.
- CI installs Android platform 37 if it is missing.
- CI builds the signed release APK and refuses to finish if it is unsigned.
- CI uploads the APK as an artifact. A `v*` tag triggers the same build.

### Not automated yet

- Firestore rules tests (need JDK 25+ and the emulator; not in CI)
- Playwright E2E tests in CI (need the emulators)
- Firebase deployment from CI (would need a service-account secret, which is not configured)
- App Bundle build and Play upload
- In-app account deletion (feature not yet built)
- Incremental sync (design decision pending)
