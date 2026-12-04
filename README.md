# MyLifeHub

**Personal Life Management System** — *Your Life. Your Goals. Your Everything. All in One Hub.*

MyLifeHub brings the different parts of everyday life into one organized space — tasks, calendar, reminders, savings, bills, wishlist, goals, and a journal — with a customizable Modern Kawaii × Liquid Glass aesthetic, backed by **Firebase Authentication** and **Cloud Firestore**.

> MyLifeHub was previously called **Daydream**. Legacy browser saves under the `localStorage` key `daydream:v1` are preserved non-destructively and safely migrated on first sign-in.

## Run Locally

```bash
npm install
cp .env.example .env.local   # Add your Firebase Web App credentials
npm run dev                  # http://localhost:5180
npm run build                # type-check + production build into dist/
npm run preview              # serve the production build
```

## Firebase Setup & Environment Variables

### 1. Required Environment Variables

Create a `.env.local` file at the project root (based on [`.env.example`](.env.example)) with your Firebase Web App SDK config:

```env
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=...
VITE_FIREBASE_PROJECT_ID=...
VITE_FIREBASE_STORAGE_BUCKET=...
VITE_FIREBASE_MESSAGING_SENDER_ID=...
VITE_FIREBASE_APP_ID=...
VITE_FIREBASE_MEASUREMENT_ID=...   # Optional
```

### 2. Firebase Console Configuration

1. **Create / select a Firebase project** in the [Firebase Console](https://console.firebase.google.com/).
2. **Register a Web App** (Project Settings → Your apps → Web) and copy the `firebaseConfig` values into `.env.local`.
3. **Enable Authentication providers** (Authentication → Sign-in method):
   - Enable **Email/Password**.
   - Enable **Google** (select a support email).
   - Keep **One account per email address** enabled (Firebase default) to prevent duplicate accounts across providers.
4. **Configure Authorized Domains** (Authentication → Settings → Authorized domains):
   - Ensure `localhost` is present for local development (without `http://` or port numbers) alongside your production hosting domain.
5. **Provision Cloud Firestore** (Firestore Database → Create database):
   - Start in **Production mode** and deploy the security rules from [`firestore.rules`](firestore.rules) (`firebase deploy --only firestore:rules` or paste them in the Rules tab).

### 3. Account deletion (works on the free Spark plan)

**Settings → General → Danger zone → Delete account** permanently deletes the signed-in account. There
is no server code: the owner's app does the deletion and [`firestore.rules`](firestore.rules) ("Account
deletion") decides what it may do.

1. After re-authenticating, the app creates `accountDeletions/{uid}`. The rules allow this only within
   5 minutes of signing in (checked against the ID token's sign-in time) and never allow removing or
   resetting it. From then on the account is locked: nothing under `users/{uid}` can be created or
   changed, and its owner may only read and delete what's there.
2. The app deletes every document under `users/{uid}` (records, image files, workspace, storage counter,
   profile), checks on the server that nothing is left, and marks the record `data-deleted`.
3. It clears this device's copy, then deletes the Firebase Authentication account (Firebase requires a
   recent sign-in for that as well), signs out and shows a confirmation on the sign-in page.

An interrupted deletion is finished the next time the owner signs in ("Finish deleting your account").
Images are stored in Firestore (`users/{uid}/files`); the project has no Cloud Storage bucket. Deploy
the rules with `firebase deploy --only firestore:rules`; nothing else is needed.

**Deleting an account's data outside the app (Firebase console, a script):** a device that is still
signed in to that account keeps a copy of its workspace. When it next opens, it finds nothing in the
cloud and uploads that copy again, as it does for data saved on a device before cloud sync. A page that
is open at that moment removes the deleted records from view, but its next change to a setting or list
recreates the workspace document. To make such a deletion stick, do one of these first:

- use **Delete account** in the app; or
- create `accountDeletions/{uid}` with `status: "deleting-data"` (plus `uid`, `startedAt`, `updatedAt`)
  before deleting the data: the app then won't load or upload anything for the account, and offers to
  finish deleting it; or
- have the owner sign out on every device first (signing out removes the device's copy once everything
  is saved).

### 4. Safe `localStorage` Migration & Account Isolation

- Pre-login browser data stored under `daydream:v1` is **never deleted or overwritten**.
- When you sign in for the first time with a new Firebase account, any unclaimed `daydream:v1` data on that device is safely uploaded into `users/{uid}/appData/workspace` and your private subcollections (`tasks`, `events`, `reminders`, `savings`, `bills`, `expenses`, `wishlist`, `goals`, `notes`).
- Subsequent accounts on the same browser start with their own isolated Firestore workspace (`users/{uid}/...`) and cache (`mylifehub:cache:{uid}`), never mixing data between accounts.
- You can also import unclaimed pre-login browser data later from **Settings → Data & backup**.

## Architecture Overview

```text
src/
  auth/AuthContext.tsx         Firebase Auth state, Email/Password, Google Sign-In, linking, reset, logout
  lib/firebase.ts              Firebase App, Auth, GoogleAuthProvider, and Firestore initialization
  data/firestoreSync.ts        User profile & workspace/subcollection hydration, live listeners + diff sync
  data/pendingChanges.ts       Unconfirmed changes kept on the device and recovered after the app closes
  data/store.ts                External reactive store + per-UID cache + safe legacy migration
  pages/LoginPage.tsx          Modern Kawaii Login, Sign Up, and Forgot Password screen
  pages/...                    Protected application pages (Calendar, Tasks, Money, Plans, Journal, Settings)
firestore.rules                Owner-only Cloud Firestore security rules
```
