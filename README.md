# MyLifeHub

**Your life. Your goals. Your everything. All in one hub.**

MyLifeHub is a personal life-management web app. Tasks, events, bills, spending and a monthly budget,
savings jars, goals, a wishlist and a journal live in one private, customizable space that stays in sync
across your devices and keeps working offline.

### [Visit MyLifeHub → mylifehub-beta.vercel.app](https://mylifehub-beta.vercel.app)

[![Live app](https://img.shields.io/badge/Live%20app-mylifehub--beta.vercel.app-8b6fe8?style=flat-square)](https://mylifehub-beta.vercel.app)
![React](https://img.shields.io/badge/React-19-149eca?style=flat-square&logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?style=flat-square&logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8-646cff?style=flat-square&logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-4-06b6d4?style=flat-square&logo=tailwindcss&logoColor=white)
![Firebase](https://img.shields.io/badge/Firebase-Auth%20%2B%20Firestore-ffca28?style=flat-square&logo=firebase&logoColor=black)
![PWA](https://img.shields.io/badge/PWA-installable-5a0fc8?style=flat-square&logo=pwa&logoColor=white)
![Vercel](https://img.shields.io/badge/Hosted%20on-Vercel-000000?style=flat-square&logo=vercel&logoColor=white)

## Live application

| | |
| --- | --- |
| **Website** | <https://mylifehub-beta.vercel.app> |
| **Hosting** | Vercel (Production deployment of the `main` branch) |
| **Getting started** | Open the website, then **Create an account** with an email and password or **Continue with Google** |
| **Install** | Optional: add MyLifeHub to your home screen or desktop (see [Installable app](#installable-app)) |

You don't need to download or run anything to use MyLifeHub. The instructions under
[Local development](#local-development) are only for people who want to work on the source code.

## Contents

- [About](#about)
- [Key features](#key-features)
- [Technology stack](#technology-stack)
- [Architecture](#architecture)
- [Privacy and security](#privacy-and-security)
- [Local development](#local-development)
- [Project structure](#project-structure)
- [Deployment](#deployment)
- [License and credits](#license-and-credits)

## About

Everyday responsibilities tend to end up scattered: to-dos in one app, bills in a spreadsheet, savings
in a notes file, plans in your head. MyLifeHub brings them into one place, so you can see what's due
today, what's coming this week, how your money is doing and how close you are to your goals at a glance.

Each person gets their own account and their own private workspace. A short onboarding asks for your
currency, monthly budget and what you'd like help with, and orders the home screen's widgets to match.
Everything you add is saved to your account and appears on your other devices within moments.

MyLifeHub was previously called **Daydream**.

## Key features

The app has five pages, Home, Tasks, Money, Plans and Journal, plus Settings.

**Home and Tasks**
- **Home dashboard** with widgets for the greeting, today's tasks, money, savings, the week ahead,
  goals, the wishlist and a mood check-in. Widgets can be reordered or hidden.
- **Tasks** has two tabs. *Tasks* has Today, Upcoming, All and Completed views, with priorities,
  categories, due dates and times, repeats (every day, every week, weekdays or custom days),
  *move to tomorrow*, duplicate and undo. Bills and their payment history are listed here with your
  other to-dos. Completed tasks are cleared automatically after 30 days. *Events* has Upcoming, Past
  and All views, with advance heads-up notices for birthdays, sales and similar dates.

**Money**
- **Daily ledger**: every expense, bill payment and savings movement, with search and filters.
- **Budget**: each month has its own budget and its own spending. A new month starts from zero
  without a budget, unless *Repeat my budget every month* is on. The budget is a limit: an expense that
  would take a month over it isn't saved, and the form says how much is left. Earlier months keep their
  budgets and spending, and next month's budget can be planned ahead.
- **Savings jars** with targets, contributions and withdrawals. Jars never reset at a new month.
- A short **monthly money summary** of the month before at the start of each month (can be turned off
  in Settings › Notifications).

**Plans, Journal and capture**
- **Plans**: **goals** with milestones and progress, and a **wishlist** where buying an item can be
  recorded as an expense. Savings jars, goals and wishlist items can have a cover picture.
- **Journal** for dated journal entries (coloured by mood) and notes, with search.
- **Quick capture** to jot something down and sort it later.
- **Search** across your records (<kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>K</kbd> or <kbd>/</kbd>).

**Alarms and notifications**
- **Alarms** at a task's due time with sound and snooze, also shown as system notifications when
  allowed.
- A **notification center** for due items, reminders and alarm history.
- **What's new**: release notes for each update, in the account menu.

**Personalization**
- **Theme studio**: preset and custom themes, colors, backgrounds, glass and shape, typography, motion
  settings, and Auto, Light or Dark mode (Auto follows the device).
- **Settings** sections: General, Appearance, Layout (Home widgets, sidebar), Notifications, and
  Data & backup.
- **Kawaii decorations**: sticker collections (cat, dog, chibi, kawaii, food, everyday life) and
  greeting stickers.

**Accounts and data**
- Sign in with **email and password** or **Google**; password reset by email.
- **Backup and restore** (Settings › Data & backup): export your data to a file and restore it later.
- **Delete account** permanently removes the account and all of its data.

**Sync, offline and installation**
- **Live updates** between your devices and browser tabs, without reloading.
- **Keeps working when the connection drops**: changes made while the app is open without a
  connection are kept on the device and uploaded when it's back. Changes not yet saved to the cloud survive closing the app and are applied the next time you
  open it. If another device changed the same item first, the newer version is kept and you're told.
- <a id="installable-app"></a>**Installable app** (Progressive Web App) on iPhone and iPad, Android and
  desktop browsers, with step-by-step instructions in the app. Opened without a connection, it shows
  its own offline screen and opens your space by itself once you're back online. It shows a notice
  when a new version is available.

## Technology stack

| Area | Technology | Role in MyLifeHub |
| --- | --- | --- |
| UI | [React 19](https://react.dev) | Component-based interface for all pages, dialogs and widgets |
| Language | [TypeScript](https://www.typescriptlang.org) | Typed source code; the production build type-checks first |
| Routing | [React Router 7](https://reactrouter.com) | Page navigation and protected routes |
| Styling | [Tailwind CSS 4](https://tailwindcss.com) | Utility styling, together with the app's own CSS and theme variables |
| Icons and fonts | [Lucide](https://lucide.dev), [Google Fonts](https://fonts.google.com) | Interface icons and typography |
| Authentication | [Firebase Authentication](https://firebase.google.com/docs/auth) | Email and password, and Google sign-in |
| Database | [Cloud Firestore](https://firebase.google.com/docs/firestore) | Each account's workspace and records, real-time listeners, offline cache shared between tabs |
| Images | Cloud Firestore | Uploaded pictures are stored as documents under the account (5 MiB per account); no separate file storage service |
| Security | [Firestore Security Rules](https://firebase.google.com/docs/firestore/security/get-started) | Owner-only access, data validation and the storage quota, enforced by the server |
| Offline and install | Web App Manifest, service worker, Web Locks, Notifications and Web Audio APIs | Installable app, offline screen, per-tab saving of unsynced changes, alarm notifications and sound |
| Build | [Vite 8](https://vite.dev) | Development server and production build; a small plugin stamps each build's version and service worker |
| Testing | Node.js test scripts, [Firebase Emulator Suite](https://firebase.google.com/docs/emulator-suite), headless Chrome and Edge | Logic tests, security-rules and sync tests against local emulators, end-to-end browser tests |
| Hosting | [Vercel](https://vercel.com) | Builds and serves the app; `main` is deployed to Production automatically |

## Architecture

MyLifeHub is a single-page app with no server code of its own. The browser talks directly to Firebase,
and Firestore Security Rules decide what each signed-in user may read and write.

```mermaid
flowchart LR
  subgraph Device["Your browser or installed app"]
    UI["React interface"] --> Store["App store"]
    Store --> Pending["Unsaved changes kept on the device"]
    Store <--> Sync["Firestore sync"]
    SW["Service worker: app files, offline screen"]
  end
  UI --> Auth["Firebase Authentication"]
  Sync <-->|"live updates, changed fields only"| DB[("Cloud Firestore: users/uid/...")]
  Vercel["Vercel hosting"] -->|"app files, sw.js, version.json"| Device
```

- **Frontend**: React pages read from one app store (`src/data/store.ts`), which holds the signed-in
  account's workspace and keeps a copy of it in the browser.
- **Authentication**: Firebase Authentication signs users in. Nothing of an account is shown until that
  account's own workspace has loaded, so one account's data never appears in another's session.
- **Cloud Firestore**: each account's data lives under `users/{uid}`: a workspace document (settings,
  lists, preferences) and one collection per kind of record (tasks, events, bills, expenses, savings,
  wishlist, goals, notes, and older reminders, which the app now shows as tasks), plus uploaded
  pictures and a storage counter.
- **Real-time sync** (`src/data/firestoreSync.ts`): the app listens to the account's documents, so a
  change made on one device appears on the others. Uploads send only what changed.
- **Unsaved changes** (`src/data/pendingChanges.ts`): until Firestore confirms an edit, it is also kept
  on the device, one list per open tab. If the app closes first, the next sign-in applies those edits
  on top of the cloud copy, change by change.
- **Service worker** (`tools/service-worker.js`): generated for each build; it keeps the app's own
  public files so MyLifeHub opens (with its offline screen) without a connection. Sign-in, Firestore and Google requests are never stored.
- **Hosting**: Vercel serves the built files. Each build publishes `/version.json`, which open tabs
  check to offer the newest version.

## Privacy and security

- **Separate, private accounts.** Every account's data is stored under its own `users/{uid}` path.
  The Firestore Security Rules ([`firestore.rules`](firestore.rules)) only let the signed-in owner read
  or write it, and validate the shape and size of what is written.
- **On the device.** The local copy of a workspace is kept per account and is removed on sign-out once
  everything has been saved. The service worker stores only the app's public files, which are the same
  for every user.
- **Account deletion.** *Settings → General → Delete account* deletes every document under the account,
  checks on the server that nothing is left, and then deletes the sign-in account.
- **Credentials.** The Firebase settings are provided through environment variables and are not stored
  in this repository. (A Firebase web configuration identifies the project; it is not a secret. Access
  is controlled by the security rules.)
- **Browser protections.** [`vercel.json`](vercel.json) sends headers that stop other sites from
  framing the app (`X-Frame-Options`, `frame-ancestors`), turn off content-type guessing, limit the
  referrer sent to other sites, and turn off camera, microphone, location, payment and USB access.
- **Testing.** Account isolation, the security rules and the sync behaviour are tested against the
  Firebase emulators (see [Testing](#testing)).

## Local development

> This section is for developers who want to work on the source code. To use MyLifeHub, simply open
> **<https://mylifehub-beta.vercel.app>**.

### Requirements

- [Node.js](https://nodejs.org) 22.18 or newer, and npm
- A Firebase project of your own (the free Spark plan is enough)
- For the tests: Java 21 or newer (Firebase emulators), Google Chrome, and Microsoft Edge for one
  browser suite

### Set up

```bash
git clone https://github.com/angel10599/mylifehub.git
cd mylifehub
npm install
cp .env.example .env.local    # then fill in your own Firebase web app settings
npm run dev                   # http://localhost:5180
```

[`.env.example`](.env.example) lists the variables to fill in (`VITE_FIREBASE_API_KEY`,
`VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`,
`VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, and optionally
`VITE_FIREBASE_MEASUREMENT_ID`). Never commit `.env` or `.env.local`; both are ignored by Git.

### Configure your Firebase project

1. In the [Firebase Console](https://console.firebase.google.com/), create a project and register a
   **Web app**; copy its configuration into `.env.local`.
2. **Authentication → Sign-in method**: enable **Email/Password** and **Google**. Keep *One account per
   email address* enabled.
3. **Authentication → Settings → Authorized domains**: make sure `localhost` and your own hosting
   domain are listed.
4. **Firestore Database**: create a database in production mode, then deploy the rules from this
   repository to **your** project:

   ```bash
   npx firebase deploy --only firestore:rules --project <your-project-id>
   ```

No Cloud Functions or Cloud Storage are needed; account deletion and image uploads work on the Spark
plan.

### Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server on port 5180 |
| `npm run build` | Type-check and build into `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm run typecheck` | Type-check only |

### Testing

The database and browser tests run against the Firebase Emulator Suite (project `demo-mylifehub`) and
never reach a real Firebase project.

| Command | What it covers |
| --- | --- |
| `npm test` | Alarm, greeting, storage-quota, app-logic and unsaved-change tests, then the emulator suites (security rules, account isolation, sessions, data safety, live sync, storage and account deletion) |
| `npm run test:browser` | End-to-end tests in headless Chrome (and Edge): account flow, tasks and budgets, button contrast on every theme, confirmations, sign-in safety, update notice, installable app and offline use, data safety, live updates between two browsers, a new month while the app is open, and the layout at phone, tablet, laptop and desktop sizes |
| `npm run test:all` | Both of the above |

A single browser suite can be run on its own, for example:

```bash
npx firebase emulators:exec --config firebase.emulators.json --project demo-mylifehub --only auth,firestore "node tests/browser/responsive.mjs"
```

Screenshots and logs from the browser tests are written to `tests/.output/` (ignored by Git). Each
browser suite serves the app itself (a development server, or a test build connected to the
emulators) and starts its own headless Chrome; together with the emulators that needs about 2 GB of
free memory. On a computer with little memory, run the suites one at a time, as shown above.

The screen-size suite (`responsive.mjs`) uses Chrome's device emulation (screen size and touch), not
real phones or tablets. Firefox and Safari are not covered by the automated tests.

## Project structure

```text
mylifehub/
├── src/
│   ├── main.tsx, App.tsx    App start-up and routes
│   ├── auth/                Sign-in state and sign-out
│   ├── pages/               Home, Tasks, Money, Plans, goal details, Journal, Settings, sign-in, onboarding
│   ├── sections/            Views used inside pages (money ledger, budget and charts, savings jars,
│   │                        wishlist, goals, appearance)
│   ├── components/          App shell (navigation, top bar, search, alarms, install, updates), forms,
│   │                        account deletion, shared UI and widgets
│   ├── data/                App store, Firestore sync, unsaved changes, types, alarms, budgets, storage quota
│   ├── lib/                 Firebase set-up, service worker registration, update check, dates, formatting
│   ├── theme/               Theme presets and runtime
│   ├── styles/              Global styles
│   └── assets/              Brand badge and greeting stickers
├── IMAGE/                   Sticker collections and logo artwork used by the app
├── public/                  App icons and the web app manifest
├── tools/                   Build helpers: version stamp and the service worker template
├── tests/                   Logic, emulator and browser test suites
├── firestore.rules          Firestore Security Rules
├── firestore.indexes.json   Firestore indexes
├── firebase.json            Firebase CLI settings (rules, region)
├── firebase.emulators.json  Emulator settings used by the tests
├── vercel.json              Page rewrites, cache and security headers on Vercel
├── vite.config.ts           Vite build settings
└── .env.example             Firebase environment variables to fill in
```

## Deployment

The official app is hosted on **Vercel** at <https://mylifehub-beta.vercel.app>.

- The GitHub repository is connected to Vercel: every push to `main` is built and deployed to
  Production automatically. Other branches get Preview deployments.
- The Firebase web settings are set as environment variables in the Vercel project, never committed.
- Each build publishes `/version.json` with its version and commit. Open tabs check it and show
  "MyLifeHub has been updated!" when a newer version is live; the page never reloads by itself.
- Firestore Security Rules are deployed separately with the Firebase CLI
  (`firebase deploy --only firestore:rules`).

**Note for maintainers:** if an account's data is deleted outside the app (in the Firebase console or
with a script), a device that is still signed in to that account will upload its copy again the next
time it opens. To make such a deletion stick, use **Delete account** in the app; or first create
`accountDeletions/{uid}` with `status: "deleting-data"` (plus `uid`, `startedAt`, `updatedAt`), after
which the app won't load or upload anything for that account; or have the owner sign out on every
device first.

## Known limitations

- **Old links.** Addresses from earlier versions (`/calendar`, `/reminders`, `/bills`, `/savings`,
  `/goals`, …) open the page where that content lives now.
- **Offline.** Opening MyLifeHub needs an internet connection to load your space: started offline,
  it shows an offline screen instead of your data. Once open, it keeps working through a lost
  connection.
- **Notifications and alarms** only sound while MyLifeHub is open (in a tab or as an installed app);
  there is no push service.
- **Images** are stored in Firestore with a 5 MiB limit per account.
- **Browsers.** Automated tests run in Chrome and Edge. Firefox and Safari (including iPhone and iPad)
  are supported by the code but not covered by automated tests.

## License and credits

No license has been chosen for this project yet, so the source code isn't licensed for reuse.

MyLifeHub is built with open-source software, including React, React Router, Vite, Tailwind CSS,
TypeScript, Lucide and the Firebase JavaScript SDK, each used under its own license. Fonts are served
by Google Fonts under their respective licenses. Sticker and illustration artwork remains the property
of its respective creators.
