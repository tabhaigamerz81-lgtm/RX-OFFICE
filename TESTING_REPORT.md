# RX OFFICE Phase 1: testing report

Environment: Linux sandbox, Node 22.24.0 (default) and Node 24.24.0 (for Capacitor), npm 10.9.9, Java 21 (OpenJDK 21.0.13),
system Google Chrome 159 at `/usr/bin/google-chrome`. **No Android SDK** (`ANDROID_HOME` unset). The sandbox
proxy blocks `storage.googleapis.com` (Firestore emulator jar) and some Google hosts.

Every result below comes from a command run in this sandbox. Nothing is marked as passing unless it ran.

## Commands run and results

| # | Command | Node | Result |
| --- | --- | --- | --- |
| 1 | `npm run typecheck` (`tsc --noEmit`, strict) | 22 | **Passed**, exit 0. Includes `tests/` and config files. |
| 2 | `npx vitest run` (unit and component tests) | 22 | **Passed**, exit 0, three runs in a row. 10 files: 56 tests, all passing, no expected failures. Before the incremental-sync change: 8 files, 32 tests. Re-run after the exact-cursor change: 13 files, 82 tests, exit 0. |
| 3 | `npm run build:emulator` (inside `test:e2e`) | 22 | **Passed**, exit 0. |
| 4 | `npm run test:e2e` (Playwright, Auth emulator, desktop and Pixel 7) | 22 | **Passed**, exit 0. 24 of 24 (12 tests × 2 projects), 44.7 s. Re-run after the incremental-sync change: 24 of 24, 51.8 s. Re-run after the keep-server and clock fixes: 24 of 24, 49.9 s, exit 0. Re-run after the conflict fixes: 24 of 24, 50.8 s, exit 0. |
| 5 | `npm run test:rules` (Firestore emulator) | 22 | **Failed to start**, exit 1. firebase-tools 16 requires JDK 25 or newer; the sandbox has JDK 21. The Firestore emulator jar is also uncached and its host is blocked. **The rules tests did not run.** |
| 6 | `npm run build` (production, `tsc` plus `vite build`, PWA) | 22 | **Passed**, exit 0. Warning: main chunk 1,152 kB (350 kB gzip). |
| 7 | `npx cap add android` | 22 | **Failed**, exit 1: Capacitor CLI 9 requires Node ≥ 24. |
| 8 | `npx cap add android` | 24 | **Passed**, exit 0. Four plugins synced: app 9.0.3, keyboard 9.0.0, splash-screen 9.0.3, status-bar 9.0.3. |
| 9 | `npm run build` then `npx cap sync android` | 24 | **Passed**, exit 0. |
| 10 | YAML parse of `.github/workflows/android-release.yml` | 24 | **Passed**. One job, 11 steps. |
| 11 | Scan of `dist/` and `android/app/src/main/assets` for `demo-rx-office` or `demo-api-key` | — | **Clean**: 0 matches. Production bundles carry no emulator config. |

Command 2 and command 4 were rerun after the last source change. Command 1 and command 6 were run after all source
edits, so they reflect the final tree.

## Bugs found by the E2E run and fixed

The first E2E run failed 22 of 24. Two causes were real app bugs and one was a test mistake:

1. **Greeting showed no name after sign-up.** `onAuthStateChanged` fires inside `createUserWithEmailAndPassword`,
   before `updateProfile` sets the display name. The store kept the empty name, and nothing refreshed it.
   **Fix:** `RegisterPage` now calls `useAuthStore.getState().refreshUser()` after registration, the same pattern
   Settings already uses. The unit tests did not catch this.
2. **Sign-in test expected the dashboard.** Signing out from `/settings` leaves `from: /settings` in history state.
   Signing back in returns the user there. That is correct behaviour. The test now waits for sign-in to finish and
   then opens `/`.
3. **Theme test clicked a controlled radio with `check()`.** The radio input is visually hidden inside its label.
   The test now clicks the label text.

Result after these fixes: 24 of 24 passed in command 4.

## What the tests cover

**Exact cursors (after the precision change, 82 unit tests in total):** `src/lib/sync/serverTime.test.ts` (9 tests) covers ordering to the nanosecond, shifting across a second boundary, the epoch clamp, reading Firestore timestamps, and converting the previous version's cursor one millisecond earlier. `src/lib/sync/cursor.test.ts` (10 tests) covers the pull query passing a sub-millisecond cursor through unchanged, the exact five-minute lookback, and the cursor moving to the newest microsecond. `src/lib/sync/firestoreTimestamp.test.ts` (3 tests) covers the query bound and every microsecond within one millisecond. Four new cases in `incremental.test.ts` run the engine on microsecond-spaced commits: two notes in the same millisecond are delivered once and an idle device never re-reads the newest; a later note in the same millisecond is not skipped; a cursor saved in the old millisecond format is converted and skips nothing; the safety pass uses exactly five minutes back.

**Unit and component (56 tests, after the conflict fixes):** Dexie repository (create, update, soft delete, upsert,
coalescing outbox); sync engine on two simulated devices (offline write pushed later, concurrent-edit conflict with
server kept, keep-server, keep-local pushing version 3, soft delete syncing to the other device, retry with backoff
then success); incremental sync (`src/lib/sync/incremental.test.ts`, 15 tests): first full read then changed
documents only, cursor kept across an engine restart, soft delete through an incremental pull, reconnect with
queued edits and the safety pass, a pending edit kept through a pull and still reported as a conflict, a
late-visible document found only by the safety pass, a retry after a lost response with no conflict and no
duplicate, a malformed document skipped once, a call made during a running cycle run afterwards, a keep-server after a newer server change keeps the current server version, a device clock that moves backwards still runs the safety pass, and polling that
follows visibility; backoff; Zod schemas; auth error mapping; route guards; dashboard; login page.

**Conflicts (`src/lib/sync/conflicts.test.ts`, 9 tests):** two conflicts on one note are both kept, and each resolves on its own; keep-server and keep-local on an older conflict keep a newer queued edit, which then syncs; a keep-local that meets a newer server version becomes a new conflict, and resolving that one works; resolving the same conflict twice does nothing the second time; unresolved conflicts survive an app restart; an offline resolution is pushed on the first sync after reconnecting; an edit made while its push is in flight is kept, the rejected version gets its own row, and later cycles add no duplicates; a version number alone does not identify an edit (`sameLocalRecord`). The two conflict cases in `incremental.test.ts` that documented the audit bugs (a second conflict on a record, and keep-server with a newer edit) now run as normal passing tests.

**E2E (12 flows, desktop and mobile):** register and reload keeps the session; sign out and back in; wrong
password shows the error and stays on `/login`; forgot password sends a link, the reset page sets a new password,
and the new password signs in (the reset code is read from the Auth emulator); protected routes redirect; unknown
route shows 404; each of the nine placeholder modules shows "Planned – Phase 2" and a disabled "New item";
dashboard tiles open their module; theme and accent apply at once and survive a reload; display-name save
confirms; offline banner appears and clears; desktop shows the sidebar and mobile shows bottom navigation with a
More menu.

**Rules tests (written, not run):** `tests/rules/firestore.rules.test.ts` has 22 cases. They cover unauthenticated
denial, owner read and create, the account document, the settings and profile singletons, cross-user read and
write denial, ownerId spoofing and changes, createdAt changes, id mismatch, missing field, wrong type, version that
does not increase, soft delete allowed, hard delete denied, unknown collection and unknown top-level path denied.
**Incremental-sync query test (written, not run):** `tests/rules/incrementalSync.test.ts` runs the Firestore adapter's
`updatedAt` range queries, soft delete as an update, and the lookback boundary against the emulator. It loads open
rules on purpose, because the production rules have their own suite above.
**These are unverified until they run against the Firestore emulator on a JDK 25 or newer machine.**

## Not tested

- **Firestore rules:** not run (see command 5). Rules have been reviewed by reading, not by execution.
- **Sync against a real or emulated Firestore:** not run. Sync is tested with the in-memory `MemoryServer`, which runs
  the same transaction logic and simulates the commit order, lost responses and filtered pulls. It does not evaluate
  security rules or the Firestore SDK's behaviour. The incremental-query test in `tests/rules/` is the one that would
  exercise the SDK, and it has not run.
- **Compat SDK in the rules helper:** `@firebase/rules-unit-testing` 6.0.0 uses `firebase/compat/firestore` internally,
  so the instance from `env.authenticatedContext(...).firestore()` is a compat instance. The existing
  `firestore.rules.test.ts` passes that instance to modular functions such as `doc()`, `getDoc()` and `setDoc()`. A
  probe showed that `doc()` accepts it, but it could not show that the read and write calls do. Run the file on a
  JDK 25+ machine to confirm, and convert the helper to the modular SDK if it fails.
- **Android build:** not built. No Android SDK, so `assembleDebug` and `assembleRelease` never ran. The Gradle
  changes (minSdk 29, targetSdk 36, env-driven signing, versionCode from `VERSION_CODE`) are written but unchecked.
  The workflow is validated only as YAML.
- **On-device behaviour:** Android back button, keyboard resize, splash hand-off, status-bar colour, offline
  banner in the WebView, and the service worker inside Capacitor. None were run on a device or emulator.
- **Installability:** PWA install prompt and Lighthouse scores were not measured.
- **Cross-browser:** E2E ran in Chrome only (desktop profile and Pixel 7 emulation). Safari and Firefox were not tested.
- **Password-reset email:** the reset link itself was tested through the emulator's out-of-band code. The real
  email, the production action URL and the link opening in a browser were not.
- **Conflict UI in the browser:** conflict resolution is covered by unit tests, not by E2E.

## Mutation checks

Each change below was put back into `src/lib/sync` one at a time, and the unit tests were run. The files were restored and compared byte for byte afterwards. Counts are out of the 32 sync tests at the time.

| Reintroduced bug | Failing tests | Result |
| --- | --- | --- |
| Conflict id is the outbox key, written with `put`, so a second conflict replaces the first (old K1) | 5 | Caught |
| No newer-edit guard for keep-server or keep-local (old K2) | 3 | Caught |
| Newer-edit guard removed for keep-local only | 1 | Caught |
| Conflict stores the current record instead of the version the server rejected | 1 | Caught |
| Keep-server may overwrite a newer server version | 1 | Caught, by the immediate local-state check in the two-conflict test. The R1 test still passes, because the cursor rewind and the next pull repair the copy inside that test |
| Queue entry dropped on version number alone, without the content check | 0 | Not caught. Defensive. No reachable flow was found where this loses data |
| Cursor rewind removed from keep-server | 0 | Not caught. The rewind only causes re-reads, and no test isolates it |

Mutation checks for the exact-cursor change (run against the 82 unit tests, each file restored and compared byte for byte):

| Reintroduced bug | Failing tests | Result |
| --- | --- | --- |
| `nextCursor` keeps only whole milliseconds, the audited behaviour | 3 | Caught: the same-millisecond ordering test, the idle re-read test (the newest note is read again on every poll), and the incremental read-after-cursor test |
| Firestore timestamps are truncated to milliseconds on read | 4 | Caught: the converter, the round-trip of every microsecond, the stored-timestamp read-back, and the malformed-value test |
| Keep-server no longer rewinds the cursor | 0 | Not caught, as before. The rewind is a defensive guard: no reachable flow was found that needs it, so no test is written for it |

## Known limitations and follow-ups

- The main JavaScript chunk is 1.16 MB. Splitting routes with dynamic `import()` is the next step.
- The server check compares `version` only, not `updatedAt`, which departs from the spec's wording. The reason is given in
  `README.md`.
- After signing out from a protected page, signing back in returns to that page. This follows from the guard's
  `from` state. Sending the user to `/` after an explicit sign-out would be a reasonable product choice.
- The Android project was generated with Capacitor 9's template defaults. Its `appId` (`com.rxoffice.app`) and
  icon/splash artwork are placeholders.
- **Conflict limits.** A keep-local choice can produce a new conflict if the server changed after the conflict was shown.
  Nothing is overwritten, but the user may have to resolve twice. A newer edit kept by a resolution is pushed normally,
  and it can conflict again. Resolved conflicts stay in the local table as history, with no screen to browse them yet
  and no pruning. The audit's two conflict bugs (K1 and K2) are fixed; see `docs/RELEASE_READINESS.md`.
