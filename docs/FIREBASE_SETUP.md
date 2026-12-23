# Firebase setup (phone-friendly)

This guide sets up the Firebase project that RX OFFICE uses for accounts and cloud data. Most steps happen in the
Firebase console, which works in a phone browser. Two steps need a terminal: deploying the web app and the rules.
Those can run in Google Cloud Shell from your phone browser (see Part 7).

Console menu names can change slightly over time. If a name differs, look for the closest match.

## Before you start

- A Google account.
- Chrome on Android. Open <https://console.firebase.google.com>. If the layout feels cramped, tap the menu (⋮) and
  choose **Desktop site**.
- Keep a private note (password manager, not the repository) for the values you copy from Firebase.

**About the config values.** The `apiKey` and the other `firebaseConfig` values are public identifiers. They end up
inside the app and anyone can read them. Your data is protected by the security rules (Part 4), not by keeping
these values hidden. Keep them out of git anyway, as the setup below does.

---

## Part 1: Create the project

1. Tap **Create a project** (or **Add project**).
2. Name it, for example `rx-office`.
3. Firebase shows a **Project ID**, which may get a suffix such as `rx-office-4f2a1`. **Write it down.** You need it
   later. It is not a password.
4. Google Analytics is optional. You can turn it off, since Phase 1 does not use it.
5. Tap **Create project** and wait until it says it is ready.

## Part 2: Turn on email and password sign-in

1. In the left menu tap **Build**, then **Authentication**, then **Get started**.
2. Open the **Sign-in method** tab. Tap **Email/Password**.
3. Switch on the first toggle (**Email/Password**). Leave **Email link** off.
4. Tap **Save**.
5. Open the **Settings** tab, then **User actions**. Switch on **Email enumeration protection** if it is shown.
   This stops people from finding out which emails have accounts.

## Part 3: Create the database

1. Tap **Build**, then **Firestore Database**, then **Create database**.
2. Pick a location near your users. **You cannot change it later.**
3. Choose **Start in production mode**. This is safe because you replace the default rules in Part 4.
4. Tap **Create**.

The free tier (Spark plan) covers early testing. It includes 50,000 document reads and 20,000 writes per day, and a
single free database per project. Going over those limits needs the pay-as-you-go (Blaze) plan. Read
`docs/RELEASE_READINESS.md` before you rely on it, because the current sync design reads often.

## Part 4: Publish the security rules

The rules live in the repository as `firestore.rules`. You can publish them from the console without a computer.

1. Open the repository on GitHub in your phone browser, go to `firestore.rules`, and tap **Raw**. Long-press the
   text and select all, then copy it.
2. In the Firebase console go to **Firestore Database**, then the **Rules** tab.
3. Delete the existing text and paste what you copied.
4. Tap **Publish**.

### Check the rules with the Rules Playground (no computer needed)

In the **Rules** tab, open the **Rules Playground** (it may be called **Simulator**). Set the **Authentication**
option to a custom user id, then run each check below. Use the **Get** (read) or **Create** / **Delete** type shown
in the simulator. Do this in your own project after publishing.

| User (uid) | Action | Path | Expected |
| --- | --- | --- | --- |
| `alice` | read | `/users/alice/notes/n1` | **Allowed** |
| `bob` | read | `/users/alice/notes/n1` | **Denied** |
| not signed in | read | `/users/alice/notes/n1` | **Denied** |
| `alice` | create | `/users/alice/secrets/s1` | **Denied** (unknown collection) |
| `alice` | delete | `/users/alice/notes/n1` | **Denied** (hard deletes are not allowed) |
| `alice` | read | `/other/x1` | **Denied** |

If any result differs, do not use the app yet. Tell the repository owner. The rules tests in
`tests/rules/firestore.rules.test.ts` cover more cases, but they have not run yet (see `RELEASE_READINESS.md`).

## Part 5: Register the web app and copy its config

1. Tap the gear icon next to **Project overview**, then **Project settings**.
2. Scroll to **Your apps** and tap the **</>** (Web) icon.
3. Give the app a nickname, such as `rx-office-web`. Tick **Also set up Firebase Hosting** if it is offered
   (you need Hosting for the password-reset page). Tap **Register app**.
4. You will see a `firebaseConfig` block with six values. Copy each one into your private note:

| Firebase value | Save it as this GitHub secret (see `RELEASE_SETUP.md`) |
| --- | --- |
| `apiKey` | `VITE_FIREBASE_API_KEY` |
| `authDomain` | `VITE_FIREBASE_AUTH_DOMAIN` |
| `projectId` | `VITE_FIREBASE_PROJECT_ID` |
| `storageBucket` | `VITE_FIREBASE_STORAGE_BUCKET` (optional) |
| `messagingSenderId` | `VITE_FIREBASE_MESSAGING_SENDER_ID` (optional) |
| `appId` | `VITE_FIREBASE_APP_ID` |

You also need the same values in a local `.env.local` file on whichever computer or Cloud Shell builds the app
(Part 7). Never commit that file.

## Part 6: Authorised domains and the password-reset page

1. In **Authentication**, open the **Settings** tab, then **Authorized domains**.
2. Check that your hosting domain is listed, for example `your-project.web.app`. `localhost` and
   `your-project.firebaseapp.com` are normally listed already. Add anything missing.
3. In **Authentication**, open the **Templates** tab. Tap the pencil icon on **Password reset**.
4. Tap **Customize action URL** and enter the hosted reset page:
   `https://your-project.web.app/reset-password`
   Save it.

This works only after the web app is deployed (Part 7). Until then, password-reset emails lead to an empty page.

## Part 7: Deploy the web app and rules (needs a terminal)

Use **Google Cloud Shell** from your phone browser, or any computer with Node 22 or newer.

1. Open <https://shell.cloud.google.com>, sign in with the same Google account, and wait for the terminal.
2. Get the code: `git clone https://github.com/YOUR-USERNAME/rx-office.git` (use your repository's address), then
   `cd rx-office`. The repository is private, so first run `gh auth login` and follow the prompts (choose
   HTTPS and log in through the browser link). Do not paste a personal access token into a chat.
3. Check the Node version: `node -v`. It must be 22 or newer. Then run `npm ci`.
4. Create the local config file. Paste the six values from Part 5, replacing the placeholders:

   ```
   cat > .env.local <<'EOF'
   VITE_FIREBASE_API_KEY=PASTE_apiKey
   VITE_FIREBASE_AUTH_DOMAIN=PASTE_authDomain
   VITE_FIREBASE_PROJECT_ID=PASTE_projectId
   VITE_FIREBASE_STORAGE_BUCKET=PASTE_storageBucket
   VITE_FIREBASE_MESSAGING_SENDER_ID=PASTE_messagingSenderId
   VITE_FIREBASE_APP_ID=PASTE_appId
   VITE_USE_EMULATORS=false
   EOF
   ```

5. Sign in to Firebase: `npx firebase login --no-localhost` (follow the link it prints).
6. Point the project at your Firebase project. This is required. The repository's `.firebaserc` names a demo
   project and must not be deployed as it is:
   `npx firebase use --add`, then choose your project and give it an alias such as `default`.
7. Deploy: `npm run deploy`. This builds the app and publishes Hosting and the rules.
8. Open `https://your-project.web.app` on your phone. You should see the sign-in page.

Tip: `.env.local` contains your config values. Delete it when you are finished with the terminal session
(`rm .env.local`) if you are using a shared machine.

## Part 8: Check the live app (phone)

1. Open the web app and tap **Create account**. Use a test email you can read.
2. After sign-up, the dashboard should say "Welcome back, <first name>".
3. In the Firebase console, open **Firestore Database**. You should see a `users` collection with your user's
   document.
4. Sign out, then tap **Forgot password**, and use the same test email.
5. Open the reset email on your phone and tap the link. It should open your hosted reset page. Set a new password
   and sign in with it.

## Part 9: Optional hardening (recommended before public launch)

**Restrict the API key.** In the Google Cloud console go to **APIs & Services > Credentials**, open the browser key
Firebase created, and under **Application restrictions** choose **Websites**. Add:

- `https://your-project.web.app/*`
- `https://your-project.firebaseapp.com/*`
- `http://localhost:5173/*` (only if you develop locally)
- `https://localhost/*` (the Android app's WebView origin, see below)

Warning: if you leave out `https://localhost/*`, the **Android app will stop signing in and syncing**. Test the
Android app after any change here, and only restrict the key as far as you have tested.

**App Check** can stop scripts from using up your Firestore quota. It needs extra setup for Android, so plan it for
a later step.

**Budget alert.** In the Google Cloud console go to **Billing > Budgets & alerts** and create a small budget with
email alerts. This is a safety net if usage grows unexpectedly.

---

## Common problems

| What you see | Likely cause | Fix |
| --- | --- | --- |
| App shows a **configuration** screen | A `VITE_FIREBASE_*` value is missing or empty | Check Part 5 values and the GitHub secret names |
| "Missing or insufficient permissions" | Rules not published, or published to another project | Repeat Part 4 and check the project in the console |
| `auth/invalid-api-key` | API key typo, or key restrictions block this site | Re-copy `apiKey`; check Part 9 restrictions |
| Reset page says the domain is not allowed (`auth/unauthorized-continue-uri`) | Domain missing from Authorized domains | Part 6, step 2 |
| Reset email link opens an empty or error page | Action URL not set, or hosting not deployed | Part 6, steps 3–4, then Part 7 |
| `npm run deploy` deploys to the wrong project | `.firebaserc` still names the demo project | Run `npx firebase use --add` (Part 7, step 6) |

## Emulators (computer only, optional)

For local testing without touching your live data, the repository includes Firebase emulators. They need a computer.
The Firestore emulator needs Java 25 or newer. See `README.md`.
