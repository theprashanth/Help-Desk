# Help Desk

An Intercom-style customer support platform. Customers reach your team through a **Messenger** on your website or inside your iOS and Android apps, and by **email**. Your team works every conversation from one **dashboard**, with live updates, automation and AI help.

It runs on your own server. Data lives in **MongoDB**, or, with no database set up, in local JSON files under `server/.data` so it works out of the box on any machine.

---

## What's in the repo

```
help-desk/
├── server/                 Node.js + Express + TypeScript API, Socket.IO live updates, email, push
│   └── src/
│       ├── routes/         api.ts (dashboard + Messenger) and v1.ts (public REST API)
│       ├── controllers/    One file per area (tickets, messages, chat flow, brands, …)
│       ├── services/       Shared logic (AI, email, push, SLAs, office hours, …)
│       └── repositories/   MongoDB and JSON-file storage behind one interface
├── client/agent-dashboard/ React + Vite + Tailwind: the team dashboard and the website Messenger
│   └── public/messenger.js The one-line install script for your website
├── shared/src/types.ts     Types used by both server and dashboard
├── sdk/
│   ├── ios/                Native iOS Messenger SDK (Swift package, SwiftUI, iOS 16+) + demo app
│   └── android/            Native Android Messenger SDK (Kotlin, Jetpack Compose, API 24+) + demo app
├── deploy/                 nginx and systemd examples, update script (see DEPLOY.md)
├── docker/                 docker-compose.yml for a local MongoDB (optional)
└── DEPLOY.md               Putting it on your own server
```

---

## Quick start

```bash
npm run install:all
```

```bash
npm run dev
```

| What | Where |
|---|---|
| Demo website with the Messenger | http://localhost:5173 |
| Team dashboard | http://localhost:5173/agent |
| API server | http://localhost:3000 |

**Local test login:** `admin@localhost` / `admin123` (for local development only).

**Configuration:** copy `server/.env.example` to `server/.env`. Without `MONGODB_URI` the server uses the JSON files in `server/.data`. Set `JWT_SECRET` to a long random value for anything beyond local testing.

**Sample data:** an admin can seed or reset data from the dashboard's Testing panel (`/api/simulation/seed` and `/api/simulation/reset`, admin only).

---

## Features

**For your team (dashboard)**
- **Inbox:** views by assignee, team and state; live typing and read receipts; internal notes; macros and saved replies; snooze; convert a chat into a ticket; link chats to issues.
- **Tickets:** ticket types with their own fields, ticket states, and issues that group reports from many customers.
- **Contacts and Companies:** search, segments with filters, saved segments, bulk tag and message, company pages, CSV export.
- **Knowledge base:** help center collections and articles, suggested in the Messenger.
- **AI:** an AI assistant for teammates (drafts, summaries) and an AI Agent that can answer customers first and hand over to a person.
- **Analytics:** volumes, response times, SLA and CSAT.
- **Automation:** chat flow (a bot that collects details and routes the chat), assignment rules, office hours, SLAs, outbound messages.

**For your customers (Messenger)**
- **Website:** add `<script async src="https://YOUR-DASHBOARD/messenger.js"></script>` to your site.
- **iOS and Android apps:** native SDKs with the same features: home screen, conversations, tickets, help center, chat flow, ratings, translations, push notifications and an in-app banner for new replies. See [`sdk/ios/README.md`](sdk/ios/README.md) and [`sdk/android/README.md`](sdk/android/README.md).
- **Email:** inbound and outbound email threads into the same inbox.

**Workspace settings**
- **Brands:** a different Messenger look, inbox and emails per brand or domain.
- **Multilingual:** the Messenger in the customer's language, with automatic translation.
- **Security:** identity verification for signed-in users, two-factor sign-in, attachment rules, audit log.
- **Developers:** a public REST API with access tokens, and webhooks.

---

## Public REST API

Create an access token in **Settings › Developers**, then call `/api/v1` with `Authorization: Bearer <token>`:

| Endpoint | What it does |
|---|---|
| `GET /api/v1/me` | The workspace the token belongs to |
| `GET / POST /api/v1/conversations` | List or create conversations |
| `GET / PUT /api/v1/conversations/:id` | Read or update one (state, assignee, tags, …) |
| `GET /api/v1/conversations/:id/messages` | Its messages |
| `POST /api/v1/conversations/:id/reply` | Reply as a teammate or add a note |
| `GET / POST /api/v1/contacts`, `GET /api/v1/contacts/:id`, `PUT /api/v1/contacts/:customerId` | Contacts |
| `GET /api/v1/tags`, `/teammates`, `/teams` | Lookups |

The dashboard and Messenger use their own internal routes in `server/src/routes/api.ts`. Those aren't a stable public API.

---

## Mobile SDK demos

**iOS:** open `sdk/ios/Demo/HelpDeskDemo.xcodeproj` in Xcode and run it on a Simulator. Enter `http://localhost:3000` and your Messenger App ID (shown in **Settings › Messenger Live Chat › Install**).

**Android:** from `sdk/android`, run the following, then open the demo on an emulator:

```bash
./gradlew :demo:installDebug
```

The emulator reaches your computer's server at `http://10.0.2.2:3000`.

Push notifications are set up in **Settings › Messenger Live Chat › Mobile SDKs**: upload an APNs key for iOS and a Firebase service account for Android.

---

## Checks

- **Typecheck:** run `npx tsc --noEmit` in `server/` and in `client/agent-dashboard/`.
- **iOS SDK tests:**

  ```bash
  cd sdk/ios && xcodebuild test -scheme HelpDesk -destination 'platform=iOS Simulator,name=iPhone 17 Pro'
  ```

- **Android SDK tests:**

  ```bash
  cd sdk/android && ./gradlew :helpdesk:testDebugUnitTest
  ```

---

## Deploying

See [DEPLOY.md](DEPLOY.md): nginx serves the dashboard and Messenger, the Node server runs as a systemd service behind it, and MongoDB holds the data.
