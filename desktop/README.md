# Avocado Desktop

Read-only Electron viewer for snapshots pushed by the Avocado phone app. It signs in to the same Fastify (Node.js) backend account, displays the latest or any older snapshot, compares snapshots in a **Changes** view, exports JSON, and lets you change the account password.

The **Calling** panel runs the Twilio schedule assistant, previews Gemini and ElevenLabs replies, and shows the schedule stored on your PC. See the [phone assistant setup](../syncer/README.md).

## Requirements

- Node.js 22.13+ (built and tested with Node 22)
- npm
- For source builds, install the sibling backend dependencies once with `npm --prefix ../backend ci` from `desktop/`
- A phone account with at least one sync (the app still starts and works without one)

## Commands

```powershell
cd desktop
npm install
npm start
```

| Script | What it does |
| --- | --- |
| `npm start` | Runs the local Electron app |
| `npm run lint` | `node --check` on main, preload, and renderer JS |
| `npm run smoke` | Playwright Electron smoke test |
| `npm run smoke:calling` | Simulates a signed phone call and an offline save followed by sync |
| `npm run dist` | Builds the Windows NSIS installer into `release/` |
| `npm run icon` | Regenerates `build/icon.png` and `build/icon.ico` |

Build output:

- `release/win-unpacked/Avocado.exe`
- `release/Avocado Setup 1.0.0.exe`

The installer is unsigned until a code-signing certificate is configured, so Windows SmartScreen may warn on first launch.

## First run

1. Run `npm start` from `desktop/`, or open a packaged build with local sync.
2. Select **Use local sync** and create or sign in to a local sync account. Forward an HTTPS tunnel or reverse proxy with a trusted certificate to `http://127.0.0.1:8791` on the PC.
3. Enter the HTTPS address in Android's **Sync** screen and sign in to the same account.
4. Sync once from the phone (**Sync → Sync now**). Press **Refresh** in the desktop app.

Snapshots are immutable. Use the snapshot picker in the header to inspect an older sync. **Changes** compares the latest snapshot with the previous one by default; pick any two snapshots to compare something else.

## Smoke test

Without credentials, the smoke test verifies the login UI, preload bridge, renderer isolation, and register tab, then exits 0:

```powershell
npm run smoke
```

With a seeded backend account, it signs in and visits every view:

```powershell
$env:AVOCADO_SMOKE_EMAIL = "you@example.com"
$env:AVOCADO_SMOKE_PASSWORD = "your-password"
$env:AVOCADO_SERVER_URL = "http://127.0.0.1:8000"
npm run smoke
```

To test the packaged app:

```powershell
$env:AVOCADO_DESKTOP_EXE = "$PWD\release\win-unpacked\Avocado.exe"
npm run smoke
```

Optional environment variables:

| Variable | Purpose |
| --- | --- |
| `AVOCADO_SMOKE_EMAIL` | Account email used for authenticated checks |
| `AVOCADO_SMOKE_PASSWORD` | Account password |
| `AVOCADO_SERVER_URL` | Points the app at a backend before signing in |
| `AVOCADO_DESKTOP_EXE` | Packaged `Avocado.exe` to test instead of the local app |
| `AVOCADO_USER_DATA_DIR` | Overrides the Electron user-data folder (used internally by the smoke test) |

The smoke test uses a temporary profile, has a hard 120-second timeout, and always closes the app.

## Security model

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
- The renderer has no network access (`connect-src 'none'`), no Node APIs, and no remote content.
- All HTTP calls happen in the main process behind the narrow `window.avocado` preload bridge (`ipcRenderer.invoke` only).
- A strict CSP is applied both as a meta tag and as a response header; navigation and new windows are blocked.
- Access tokens are kept in main-process memory only.
- Refresh tokens are encrypted with the OS keystore via Electron `safeStorage` (DPAPI on Windows, Keychain on macOS, Secret Service on Linux). There is deliberately **no plaintext fallback** — if OS encryption is unavailable, the refresh token is not written to disk and the session ends when the app closes.
- Auth is refreshed once on a `401` and the request is retried a single time; if refresh fails, the session is cleared.
- Changing the server URL clears the local session.
- Changing the password revokes every refresh token server-side; the desktop returns to the sign-in screen.
- Export and delete are the only snapshot mutations, and delete removes only the server copy. Delete is confirmed in the UI.
- Notification polling runs in the main process with the same authenticated client; the renderer still has no network access. Notification text is plain text, never HTML.

## Project layout

```
desktop/
├─ src/
│  ├─ main.js            Electron main process, IPC, HTTP client, token store
│  ├─ preload.js         contextBridge API
│  └─ renderer/
│     ├─ index.html      Login, app shell
│     ├─ styles.css      Soft avocado design system
│     └─ app.js          Vanilla SPA: views, filters, diff, settings
├─ scripts/
│  ├─ smoke.mjs          Playwright Electron smoke test
│  └─ generate-icon.mjs  Dependency-free PNG/ICO generator
├─ build/                Generated icon assets
└─ release/              electron-builder output (gitignored)
```

## API endpoints used

Base URL: `<server>/api/v1`.

- `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`
- `GET /auth/me`, `POST /auth/change-password`
- `GET /sync/latest`, `GET /sync/snapshots`, `GET /sync/snapshots/{id}`
- `GET /sync/snapshots/{id}/diff?against={id}`
- `DELETE /sync/snapshots/{id}`

Errors are JSON `{ "detail": "..." }` and are surfaced as friendly messages.

## Notes and limits

- The UI is responsive down to 900px; below that the sidebar becomes a top navigation bar.
- Dates are shown in the desktop's local timezone.
- Snapshot payloads are rendered defensively; missing fields show empty states instead of crashing.
- Desktop notifications mirror due reminders, follow-ups, and meetings while the app is open and signed in. They can be turned off in Settings. Nothing is shown when the app is closed.
- The viewer polls the latest snapshot once a minute for notifications; no notification is created for an item that has already alerted in this session.
- Auto-update is not enabled.
