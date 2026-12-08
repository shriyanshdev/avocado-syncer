# Avocado phases

## Phase 0 — Foundation

**Delivered**

- Product scope narrowed to a local-first commitment app with explicit desktop sync.
- Expo SDK 58 + React Native + TypeScript app with a custom tab shell.
- Zustand store with AsyncStorage persistence.
- Soft avocado design system: cream backgrounds, deep green, sage, gold, clay.
- Local accounts and device identity; no Supabase.

## Phase 1 — Capture

**Delivered**

- In-app call recording with background-recording support, a live timer, and consent guidance.
- Caller filter with three modes (no restrictions, exclude listed callers, include only listed callers), checked before and after recording and before recorder-folder transcription.
- Deletable call summaries from the selected LLM.
- Audio file picker and upload to STT.
- ElevenLabs Scribe (`scribe_v1`) and Fish Audio (`transcribe-1-pro`) adapters.
- Provider selection and per-provider key storage in SecureStore.
- WhatsApp `.zip` / `.txt` parsing in-app with `fflate`.
- Pasted conversation parsing with speaker detection.
- Conversation list, source filters, timestamps, and transcript storage.

## Phase 2 — Commitment intelligence

**Delivered**

- Nine user-selectable LLM providers: OpenAI, Gemini, Anthropic, Groq, OpenRouter, DeepSeek, Mistral, xAI, Ollama.
- Strict JSON extraction with schema validation, confidence, ambiguities, and source message IDs.
- Date resolution with timezone awareness and explicit ambiguity flags.
- Suggestion review: edit, approve, reject; execution blocked when required dates are missing.
- Approval creates tasks, meetings, reminders, follow-ups, and contact updates.
- Conflict detection for overlapping meetings.
- Local notification scheduling for reminders.
- Plan, people, assistant chat, JSON export, and notification settings.

## Phase 3 — Sync service

**Delivered**

- Separate Fastify + TypeScript backend in `backend/` on Node.js 22.
- Local email/password auth with scrypt hashing, JWT access tokens, and rotating, hashed refresh tokens.
- Immutable snapshots pushed only by the phone's Sync action.
- Snapshot list/latest/get/delete, scoped per user.
- Snapshot trimming (newest 20) and size limit.
- Request IDs, security headers, rate limiting, CORS for LAN development, audit events.
- SQLite (built-in `node:sqlite`) for development; PostgreSQL-ready `pg` driver with the same portable schema.
- Tests for auth, token rotation/replay, snapshot ownership, encryption, sanitization, diffs, trimming, and headers.

## Phase 4 — Desktop app

**Delivered**

- Electron desktop viewer in `desktop/` with no web dashboard.
- Secure main-process HTTP client; the renderer has no network or Node access.
- OS-keystore-encrypted refresh token, in-memory access token, transparent token rotation.
- Login and registration against the same local backend account.
- Overview with next-up items, recent conversations, and snapshot metadata.
- Tasks, meetings, reminders, follow-ups, people, and snapshot history.
- Search/filtering, older-snapshot inspection, JSON export, delete-from-server.
- Read-only guardrails throughout the UI.
- Windows installer via electron-builder.
- Playwright smoke test for the packaged app.

## Phase 5 — Production readiness

**Delivered**

- Backend integration test suite (14 tests) covering encryption, sanitization, diffs, trimming, token replay, password changes, and readiness.
- Portable, idempotent schema migration and verified fresh-database setup.
- PostgreSQL + Docker Compose production stack with non-root image and health checks.
- AES-256-GCM snapshot encryption at rest and production secret validation.
- Defensive credential stripping from snapshot payloads.
- Snapshot diff API and desktop “Changes” view.
- Account password change on desktop and mobile, revoking every refresh token.
- Database-backed readiness endpoint and version 1.0.0.
- Electron 45 upgrade, single-instance lock, no plaintext refresh-token fallback, package hardening.
- Mobile EAS profiles, Android-only platform config, versionCode, backups disabled, HTTPS guidance.
- Root CI workflow, deployment guide, security policy, and production environment template.
- Rebuilt Windows installer `Avocado Setup 1.0.0.exe` and packaged smoke test (including diffs) passing.
- Mobile TypeScript, Expo Doctor (20/20), and Android bundle export passing.

## Phase 6 — Call-recording inbox

**Delivered**

- Android Storage Access Framework folder picker; the persisted folder grant survives restarts.
- Foreground auto-import and manual **Scan now** for new recorder files; imported files are deduplicated by URI.
- Caller name, number, and call time parsed from common recorder filename formats, including `00…xx` masked numbers.
- ElevenLabs Scribe speaker diarization (`diarize=true`), with Speaker 1/2 transcript labels and a Fish Audio fallback.
- Each call is saved as a conversation; earlier calls with the same caller are loaded as bounded context.
- Gemini (or the selected LLM) receives caller details, prior summaries, and prior transcript excerpts to resolve references like “him” or “the usual”. Imported caller numbers are masked as `00…xx` for the LLM; the full number stays in the local record for matching.
- Callers blocked by the selected filter mode are skipped before transcription; recorder files are never deleted.
- Manual recordings and audio uploads also use diarization when enabled.
- Filename parsing, timestamp parsing, and prior-call context covered by smoke tests.

## Phase 7 — Finishing the last-mile workflows

**Delivered**

- Email capture: `.eml` / plain-text import with RFC 2047 encoded headers, multipart MIME, quoted-printable/base64 bodies, and HTML stripped to text.
- Email source is a first-class conversation source in the inbox filter and desktop viewer.
- Calendar hand-off: meetings generate a UTC `.ics` event or a combined upcoming-meetings calendar and open the OS share sheet; the device calendar app is the write-back target.
- Encrypted local backup/restore: password-based PBKDF2-SHA256 + AES-256-GCM `.avocado` files, replacing local data only after confirmation. Provider keys, audio, and sync tokens are deliberately excluded.
- Desktop reminder notifications: the Electron main process polls the latest snapshot while signed in and shows Windows notifications for due reminders, follow-ups, and meetings, with a Settings toggle. Notification IDs are deduplicated in-memory.
- Optional best-effort recursive SAF scan with depth/folder limits and a Settings toggle.
- Smoke coverage for encoded headers, multipart selection, HTML stripping, malformed email, raw plain-text mail, single-event `.ics` output, invalid dates, and combined calendars.

## Next

1. Code-sign the Windows installer and add auto-update with signed artifacts.
2. Verify live STT/LLM calls with real provider keys and test on a physical Android device.
3. Replace in-process rate limiting with proxy-level limits if the backend runs more than one worker.
