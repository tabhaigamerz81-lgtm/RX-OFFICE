# RX OFFICE Phase 1: testing report

Environment: Linux sandbox, Node 22.24.0 (default) and Node 24.24.0 (for Capacitor), npm 10.9.9, Java 21 (OpenJDK 21.0.13),
system Google Chrome 159 at `/usr/bin/google-chrome`. **No Android SDK** (`ANDROID_HOME` unset). The sandbox
proxy blocks `storage.googleapis.com` (Firestore emulator jar) and some Google hosts.

Every result below comes from a command run in this sandbox. Nothing is marked as passing unless it ran.

## Commands run and results

| # | Command | Node | Result |
| --- | --- | --- | --- |
| 1 | `npm run typecheck` (`tsc --noEmit`, strict) | 22 | **Passed**, exit 0. Includes `tests/` and config files. |
| 2 | `npx vitest run` (unit and component tests) | 22 | **Passed**, exit 0. 8 files, 32 tests. |
| 3 | `npm run build:emulator` (inside `test:e2e`) | 22 | **Passed**, exit 0. |
| 4 | `npm run test:e2e` (Playwright, Auth emulator, desktop and Pixel 7) | 22 | **Passed**, exit 0. 24 of 24 (12 tests × 2 projects), 44.7 s. |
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

**Unit and component (32 tests):** Dexie repository (create, update, soft delete, upsert, coalescing outbox);
sync engine on two simulated devices (offline write pushed later, concurrent-edit conflict with server kept,
keep-server, keep-local pushing version 3, soft delete syncing to the other device, retry with backoff then
success); backoff; Zod schemas; auth error mapping; route guards; dashboard; login page.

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
**These are unverified until they run against the Firestore emulator on a JDK 25 or newer machine.**

## Not tested

- **Firestore rules:** not run (see command 5). Rules have been reviewed by reading, not by execution.
- **Sync against a real or emulated Firestore:** not run. Sync is tested only with the in-memory `MemoryServer`,
  which runs the same transaction logic but does not evaluate security rules or the Firestore SDK's behaviour.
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

## Known limitations and follow-ups

- The main JavaScript chunk is 1.15 MB. Splitting routes with dynamic `import()` is the next step.
- Conflicts compare `version` only, not `updatedAt`, which departs from the spec's wording. The reason is given in
  `README.md`.
- After signing out from a protected page, signing back in returns to that page. This follows from the guard's
  `from` state. Sending the user to `/` after an explicit sign-out would be a reasonable product choice.
- The Android project was generated with Capacitor 9's template defaults. Its `appId` (`com.rxoffice.app`) and
  icon/splash artwork are placeholders.
