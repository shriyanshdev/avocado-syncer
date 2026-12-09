# Security

Avocado is local-first. The phone stores and edits its plan. The Node.js backend stores account credentials, immutable snapshots, and an authenticated schedule feed. The Electron desktop app can save confirmed schedule additions made during authenticated calls.

## What is stored where

| Data | Location | Notes |
| --- | --- | --- |
| Conversations, transcripts, summaries | Phone (AsyncStorage) | Audio is deleted after transcription |
| Tasks, meetings, reminders, follow-ups, contacts | Phone | Desktop receives a snapshot copy |
| STT and LLM API keys | Phone keystore (SecureStore) | Never included in a snapshot or local backup |
| Encrypted local backup | User-selected file | AES-256-GCM + PBKDF2-SHA256; no keys, audio, or sync tokens |
| Account email/password hash | Backend database | scrypt with per-password salt |
| Refresh tokens | Backend database | Only SHA-256 hashes are stored |
| Snapshots | Backend database | AES-256-GCM at rest when `ENCRYPTION_KEY` is set |
| Schedule feed | Backend database | Account-scoped and encrypted with the backend payload key |
| Desktop schedule and queued call entries | SQLite in the Windows user's Avocado profile | Readable by that Windows user |
| Desktop refresh token | Windows DPAPI / OS keystore | Never written in plaintext |
| Desktop access token | Memory only | Short lived |
| Audit events | Backend database | Actions and metadata, never conversation content |

## Backend controls

- Passwords are hashed with scrypt (N=16384, r=8, p=1, 64-byte derived key) and compared in constant time.
- Access tokens are HS256 JWTs valid for 15 minutes. Refresh tokens are 384-bit random values, stored only as hashes, rotated on every use, and reuse revokes the whole token family.
- Changing a password immediately invalidates existing access tokens and revokes every refresh token for the account.
- Snapshots are scoped to their owner. Cross-account reads/deletes return 404.
- Incoming snapshots are recursively stripped of credential-like keys (`api_key`, `secret`, `token`, `password`, `authorization`, `credential`, `private_key`, `session`, `cookie`) before storage.
- Payloads are encrypted with AES-256-GCM and a random 96-bit IV. Production refuses to start without `SECRET_KEY` and `ENCRYPTION_KEY`.
- Snapshot size is limited, history is trimmed, and snapshots are immutable.
- Helmet security headers, restrictive CORS, request IDs, in-process rate limiting, JSON body limits, and audit events.
- API responses are `Cache-Control: no-store`.

## Mobile controls

- **Sync now** uploads a snapshot. Opt-in automatic schedule sync sends plan entries and timezone to the configured backend.
- API keys live in SecureStore and are excluded from snapshot export.
- The caller filter is checked before and after recording, and before recorder-folder files are transcribed. Recording uses the microphone and should only be used with everyone's consent (speakerphone on Android).
- Recorded audio is deleted after transcription; only the transcript and summary remain.
- Local backups are encrypted before they leave the app with a user password (PBKDF2-SHA256, 150k iterations, AES-256-GCM). Restored files are validated and normalized before replacing local data. There is no password recovery.
- Email import reads only the file the user selects; it does not connect to a mailbox. Calendar export writes an `.ics` file and opens the OS share sheet.

## Desktop controls

- Renderer has no Node integration, no remote content, and no network access; HTTP and tokens stay in the main process.
- Refresh token is encrypted with the OS keystore. If OS encryption is unavailable it is not persisted.
- The calling assistant verifies Twilio's webhook signature, checks the destination and allowed caller numbers, and prompts for a PIN when one is configured. A Twilio signature authenticates the webhook, and caller ID can be spoofed. Confirmed entries are saved before upload.
- The main process sends scheduling context to Gemini and reply text to ElevenLabs during calls and previews.
- Content Security Policy and navigation blocking are enabled.
- Desktop notifications are generated in the main process from the authenticated latest snapshot. Notification text is plain text, not HTML, and the feature can be disabled in Settings.

## Deployment checklist

- [ ] Generate independent `SECRET_KEY`, `ENCRYPTION_KEY`, and `POSTGRES_PASSWORD`.
- [ ] Terminate TLS at a reverse proxy and never expose port 8000 publicly.
- [ ] Set `BACKEND_BIND=127.0.0.1` when a proxy runs on the same host.
- [ ] Store `ENCRYPTION_KEY` in a password manager or offline backup. Losing it makes snapshots unreadable.
- [ ] Use `DB_AUTO_CREATE=false` in production and run `node dist/db/migrate.js` (the container does this).
- [ ] Back up PostgreSQL and the encryption key separately; test a restore.
- [ ] Restrict `CORS_ORIGINS` to known origins.
- [ ] Run one backend worker, or add proxy-level rate limits for multiple instances.
- [ ] Code-sign the Windows installer before distribution.
- [ ] Verify one full capture → transcribe → extract → approve → sync → desktop read flow with real provider keys.

## Reporting

Do not open a public issue containing credentials, transcripts, or personal data. Report privately to the maintainer.
