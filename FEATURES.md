# Avocado Sync — Features

Avocado is a local-first commitment-intelligence system: it captures conversations on Android, extracts reviewable commitments (tasks, meetings, reminders, follow-ups), and mirrors schedules, call recordings, and transcripts to the web dashboard and Windows desktop viewer.

---

## 1. Web Dashboard (`/` and `/schedule`)
- **Static Fastify-served UI**: Plain HTML/CSS/JS (`backend/web/avocado.html`, `avocado.css`, `avocado.js`) with no frontend build step.
- **Three views**: Overview (counts & latest snapshot time), Schedule, and Call recordings.
- **Search & filters**: Filter schedule entries and call recordings by text, type, or source.
- **Expandable call transcripts**: View call summaries, caller metadata, timestamps, and full transcripts.
- **Demo mode**: Browser-local sample data available without signing in; real sync data requires an Avocado account.
- **Accessibility**: Skip link, keyboard navigation, visible focus states, `aria-live` status updates, 44px minimum touch/click targets, and `prefers-reduced-motion` support.

## 2. Shared Sync API (`backend/`)
- **Vercel & Self-hosted support**: Fastify (`backend/src/server.ts`) with `backend/vercel.json` for Vercel Hobby, plus Docker/Render support.
- **Database**: PostgreSQL (required in Vercel mode) or SQLite (local development).
- **Encrypted snapshots**: Snapshots are encrypted at rest (`ENCRYPTION_KEY`) and strip raw audio and provider credentials.
- **Payload & response budgets**: In Vercel mode, new snapshots are capped at 4 MB and API responses at 4.1 MB.
- **Snapshot history & diff**: Push, fetch latest, list, trim history, and diff added/removed/changed paths.
- **Health & readiness**: `/api/v1/health` and `/api/v1/ready` endpoints.
- **Audit logging**: Records auth and sync events without storing sensitive content.

## 3. Authentication & Accounts
- **Email & password**: Local account registration, sign-in, password change (revokes all refresh tokens), and rotating refresh tokens with replay detection.
- **Google Sign-In (optional)**: Web popup via Google Identity Services (`GOOGLE_OAUTH_CLIENT_ID`) and Android one-time code exchange. Existing password accounts can link Google.
- **Per-account isolation**: All schedule entries, snapshots, and recordings are scoped to the signed-in account.

## 4. Android App (`mobile/`)
- **Local-first capture**: Record or import calls and extract commitments with confidence scores and source context.
- **Manual & automatic sync**: Press **Sync now** to upload a snapshot, or enable automatic schedule sync.
- **Server selection**: Point to either the hosted HTTPS sync URL (e.g., Vercel) or Desktop's local Wi-Fi bridge.
- **Secure storage**: Stores sync session tokens in Android secure storage.

## 5. Desktop Viewer & Local Bridge (`desktop/` & `syncer/`)
- **Electron viewer (Windows)**: Read-only mirror of synced schedules, call recordings, transcripts, and snapshot history.
- **Built-in LAN bridge (port `8791`)**: Allows local Wi-Fi sync between Android and Desktop without an internet relay (`desktop/src/local-bridge.js`).
- **Twilio voice handling**: Inbound call webhook (`POST /voice`) and call handling run on the PC through Avocado Desktop (`desktop/src/calling.js`).
- **Python schedule syncer (`syncer/syncer.py`)**: Processes queued schedule entries using the server URL selected in Desktop.
