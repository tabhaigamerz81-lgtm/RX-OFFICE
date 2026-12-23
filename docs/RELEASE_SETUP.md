# Release setup: GitHub secrets, keystore, and the APK workflow

This guide covers what you must configure to make `.github/workflows/android-release.yml` build a signed APK.
Nothing in this guide can be completed by the repository itself. You create the keystore, the values, and the
secrets.

**Status today:** the repository has no GitHub remote yet, so the workflow has never run. See
`RELEASE_READINESS.md` for what was verified and what was not.

---

## 1. Put the repository on GitHub

1. On GitHub (use **Desktop site** in Chrome if the layout is cramped) tap **+**, then **New repository**.
2. Name it `rx-office`. Choose **Private**. Do **not** add a README, licence or .gitignore, because the repository
   already has them. Tap **Create repository**.
3. Push the code from a computer or Cloud Shell:

   ```
   git remote add origin https://github.com/YOUR-USERNAME/rx-office.git
   git push -u origin main
   ```

   Sign in with `gh auth login` first. Do not paste a personal access token into a chat or a file.
4. Open **Settings > Actions > General** and make sure Actions are allowed. Under **Workflow permissions**, leave
   the default read permission. The workflow declares what it needs.

## 2. Understand what the release needs

| Item | Why it matters |
| --- | --- |
| **Keystore file** | Signs the APK. Android treats a different key as a different publisher, so updates only install over an APK signed with the same key. **If you lose it, you cannot publish updates under this app identity.** |
| **Keystore passwords** | Unlock the keystore. Keep them in a password manager. |
| **Firebase web values** | Baked into the app at build time so it can reach your Firebase project. They are public values, not passwords. |

**Back up the keystore now**, in at least two private places. Never put it in the repository, in a chat, or in an
email body.

## 3. Create the release keystore (once)

Create the key only once. Recreating it creates a new app identity.

### Option A: on an Android phone (Termux)

1. Install **Termux** from F-Droid. The Play Store build is out of date.
2. In Termux run:

   ```
   pkg update && pkg install openjdk-21
   ```

   If the name is not found, run `pkg search openjdk` and install the newest version listed.
3. Create the keystore. Run this in your home folder (`cd ~` first):

   ```
   keytool -genkeypair -v -storetype PKCS12 -keystore rx-office-release.keystore -alias rx-office -keyalg RSA -keysize 2048 -validity 10000
   ```

4. Answer the prompts:
   - **Keystore password:** a long random password (20 or more characters). Save it in your password manager now.
   - **Re-enter** the same password.
   - **First and last name, organisation, city, country:** any values. They are not checked. Use a name you are
     happy to show.
   - **Key password for `rx-office`:** press **Enter** to reuse the keystore password. Gradle expects both to be
     the same.
5. Confirm when asked. Termux saves `rx-office-release.keystore` in your home folder.

### Option B: on a computer

Install a JDK (version 17 or newer) and run the same `keytool` command in a terminal. Android Studio also offers
**Build > Generate Signed App Bundle / APK > Create new** with a keystore form. If it offers a keystore type, choose
**PKCS12**.

### After creating it

- Copy `rx-office-release.keystore` to two private places (for example a password manager attachment and a private
  cloud drive).
- Write the alias (`rx-office`) and both passwords into your password manager.

## 4. Convert the keystore to one line of text (for the GitHub secret)

GitHub secrets hold text, so the keystore file is encoded as base64.

In Termux (or Linux/Cloud Shell):

```
base64 -w 0 rx-office-release.keystore > keystore.b64
cat keystore.b64
```

Long-press the single long line, copy it, and paste it into the secret in step 6. Then remove the copy:

```
rm keystore.b64
```

Treat the base64 text as the key itself. Paste it only into the GitHub secret page.

## 5. The complete list of GitHub secrets

Create each one in **Settings > Secrets and variables > Actions > New repository secret**. Names are
case-sensitive and must match exactly.

| Exact secret name | What it is | Where the value comes from | Required? |
| --- | --- | --- | --- |
| `ANDROID_KEYSTORE_BASE64` | The keystore file, base64 encoded, on one line | Step 4 | Yes |
| `ANDROID_KEYSTORE_PASSWORD` | Password that opens the keystore | Your password manager (step 3) | Yes |
| `ANDROID_KEY_ALIAS` | Name of the key inside the keystore | `rx-office` (the `-alias` you used) | Yes |
| `ANDROID_KEY_PASSWORD` | Password for the key | Same as the keystore password, if you pressed Enter | Yes |
| `VITE_FIREBASE_API_KEY` | Firebase web API key | Firebase console > Project settings > Your apps > `apiKey` | Yes |
| `VITE_FIREBASE_AUTH_DOMAIN` | Sign-in domain, for example `your-project.firebaseapp.com` | Same place, `authDomain` | Yes |
| `VITE_FIREBASE_PROJECT_ID` | Firebase project ID | Same place, `projectId` | Yes |
| `VITE_FIREBASE_APP_ID` | Firebase app ID, starts with `1:` | Same place, `appId` | Yes |
| `VITE_FIREBASE_STORAGE_BUCKET` | Storage bucket name | Same place, `storageBucket` | Optional (may be empty) |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Numeric sender ID | Same place, `messagingSenderId` | Optional (may be empty) |

Do **not** create a secret for `VITE_USE_EMULATORS`. The workflow sets it to `false` itself.

The GitHub token the workflow uses is created automatically. You do not add it.

**Setting secrets from a phone:** the GitHub mobile app does not reliably show the secrets page. Use the mobile
browser with **Desktop site** turned on.

## 6. Add the secrets

For each row in the table in step 5:

1. Open the repository, then **Settings**, then **Secrets and variables > Actions**.
2. Tap **New repository secret**.
3. Type the **Name** exactly as shown, paste the **Secret** value, and tap **Add secret**.

Once saved, GitHub never shows a secret's value again. If you need to change one, overwrite it.

## 7. Run the workflow

1. Open the **Actions** tab, choose **Android release**, then **Run workflow**. Choose `main` and tap
   **Run workflow**.
2. The steps run in this order:
   1. Check required secrets are set (names only, no values are printed)
   2. Install dependencies, typecheck and unit tests
   3. Build the web app and sync the Android project
   4. Ensure Android platform 37 is installed (only if the runner lacks it)
   5. Decode the keystore and check that it opens with the alias
   6. Build the signed release APK
   7. Confirm the APK is signed (fails if the file name says "unsigned")
   8. Upload the APK as an artifact
3. When the run is green, open the run and download **rx-office-release-apk** from the **Artifacts** section. It
   downloads as a zip. Unzip it in the Files app to get the `.apk`.
4. To install on your phone, allow installs from the app you opened the file with (Android Settings > Apps >
   Special app access > Install unknown apps). Then open the APK.

A run that reaches step 8 with a green status and an APK in the artifact is the real evidence that the build works.
Until then, no APK has been produced.

## 8. If the run fails

| Log message | Meaning | Fix |
| --- | --- | --- |
| `Missing GitHub secrets (names only): ...` | Those secrets are empty or not created | Add them using step 6 and re-run |
| `keytool error: ... password was incorrect` | `ANDROID_KEYSTORE_PASSWORD` does not match, or the base64 was pasted with spaces or line breaks | Re-create the base64 (step 4) and paste it again |
| `alias ... does not exist` | `ANDROID_KEY_ALIAS` is wrong | Check the exact alias (case-sensitive) |
| `Failed to find target with hash string 'android-37'` | The runner image lacks platform 37 and the install step did not fix it | Open the log of step 4 and send it for review |
| `Release APK is unsigned` | The signing secrets did not reach the Gradle step | Check the four `ANDROID_*` names |
| npm error about `re2` or a native build | A native dependency failed to build on the runner | Send the log for review |
| Gradle "Could not resolve" or a network error | Temporary download failure | Re-run the workflow once |

## 9. Releasing a versioned build (later, from a computer)

The workflow also runs when you push a tag such as `v1.0.0`. From a computer or Cloud Shell:

```
git tag v1.0.0
git push origin v1.0.0
```

`versionCode` is set from the GitHub run number, so every run has a higher code. `versionName` is currently fixed
at `1.0` in `android/app/build.gradle`. Change it there before a public release.

## What the workflow does not do

- It does not upload to Google Play. Google Play requires an Android App Bundle (`.aab`), and this workflow builds
  an APK. Adding a bundle step is a separate change.
- It does not deploy Firebase. Deploy the web app and rules as described in `FIREBASE_SETUP.md`.
- It does not run the Firestore rules tests or the Playwright tests. Those need the emulators, which the workflow
  does not start.
