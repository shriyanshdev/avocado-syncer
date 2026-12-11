# Deployment

This guide covers a production deployment of the three pieces:

- `backend/` — Fastify (Node.js) + PostgreSQL, one service.
- `mobile/` — Android app built with EAS.
- `desktop/` — Electron viewer packaged for Windows.

The phone remains local-first. Press **Sync now** to upload a snapshot. You can separately enable automatic schedule sync.

## Avocado Sync on Vercel

The Avocado dashboard and sync API share the `backend/` Fastify project. The dashboard opens at `/` or `/schedule`. Its demo uses sample data in the browser. Live schedules, sync history, and call transcripts require an Avocado account.

1. Import the Git repository into Vercel. Set **Root Directory** to `backend`. The project declares the Fastify preset and uses `src/server.ts` as its entry point. [Fastify on Vercel](https://vercel.com/docs/frameworks/backend/fastify)
2. Connect persistent PostgreSQL. Set `DATABASE_URL` to the provider’s PostgreSQL connection URL. Set independent random `SECRET_KEY` and `ENCRYPTION_KEY` values of at least 32 characters each. Keep the encryption key stable across deployments and back it up separately from the database. [Postgres on Vercel](https://vercel.com/docs/postgres)
3. Apply schema changes against the target database before the first deploy and whenever the schema changes. From `backend/`, install dependencies, run `npm run build`, set `DATABASE_URL`, `SECRET_KEY`, and `ENCRYPTION_KEY` in your shell, and run `node dist/db/migrate.js`.

The incremental Android call feed uses the `schedule_delivery` table. Apply the schema before deploying the updated backend. Existing confirmed call entries get delivery positions on the first read for each account. Android saves the position with its local call cache and asks for later entries during foreground sync. Phone-created plans still publish as a complete plan, and older clients can keep using the combined schedule API.
4. Open the deployment URL and check `/api/v1/ready`. Sign in or create an account on the dashboard. Enter that same HTTPS base URL in Android and Desktop sync settings, then sign in with the same account. The desktop Python syncer uses the selected server URL.

Vercel mode requires PostgreSQL and encryption credentials. It limits new snapshot data to 4 MB and rejects API results above 4.1 MB, with room for the response envelope under Vercel’s default 4.5 MB limit. Snapshot uploads contain transcript text and metadata. Raw recordings stay off the relay. [Vercel Functions limits](https://vercel.com/docs/functions/limitations)

Run `npm --prefix backend test` for the API tests. To run the browser smoke test, install the existing desktop development dependencies, build with `npm --prefix backend run build`, and run `node backend/tests/dashboard-smoke.mjs` from the repository root. The test uses Edge by default. Set `AVOCADO_BROWSER_PATH` to use another installed Chromium browser.

### Enable Google sign-in

Create a **Web application** OAuth client in Google Auth Platform and add `https://avocado-syncer.vercel.app` as an authorized JavaScript origin. Set the client's public ID as `GOOGLE_OAUTH_CLIENT_ID` in Vercel Production. The dashboard uses a popup to receive a Google ID token, so this setup has no callback URL or client secret. Apply the schema and redeploy. [Google Identity Services setup](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid)

New users can choose **Sign in with Google** to create an account and optionally set a password for desktop and mobile in the dashboard. For an existing password account, sign in on the dashboard and select **Link Google** with the matching Google account to keep your synced data under the same account.

On Android, open **Sync → Sign in with Google**, choose an account in the system browser, and select **Return to Avocado**. Android uses the Avocado Cloud server for this option. The app exchanges a two-minute, one-time code bound to the original device request and stores the sync session in Android's secure storage. Local sync is available through email and password.

## Backend on Render

The root `render.yaml` Blueprint creates a free Docker web service and a free private PostgreSQL database in Singapore. The web service sleeps after 15 minutes without traffic, and the first request after idle can take about a minute. The 1 GB database expires after 30 days. Render allows one free PostgreSQL database per workspace. [Render Blueprint reference](https://render.com/docs/blueprint-spec) · [Render free plan limits](https://render.com/docs/free)

1. Push the source, including `render.yaml`, to a Git repository you can connect to Render. Keep local environment files, API keys, and database files outside the repository.
2. In Render, select **New → Blueprint**, connect the repository and branch, and deploy the Blueprint. Render provides the private database URL and generates the independent `SECRET_KEY` and `ENCRYPTION_KEY`. Back up the encryption key securely for database restores. The Docker image applies database migrations before startup. [Deploy a Render Blueprint](https://render.com/docs/infrastructure-as-code)
3. Copy the web service's HTTPS base URL. Open `/api/v1/ready` at that address and check for `"status":"ok"`. The schedule website is available at `/schedule`.
4. In Android's **Sync** screen and Avocado Desktop's server settings, enter the same HTTPS base URL and sign in to the same Avocado account. If you're moving from a local backend, sign out before changing servers and create the sync account on Render. Phone-local recordings and plans can be uploaded again from the phone.
5. On the phone, record or import a call and wait for transcription. Select **Sync → Sync now**. On the PC, select **Refresh** and open **Call recordings** to see the synced caller details, timestamps, summaries, and transcripts. Snapshots exclude raw audio and provider credentials.

The Twilio voice listener and Python syncer run in Avocado Desktop. Keep the Twilio webhook pointed at the PC's HTTPS tunnel. Configure Render as the Avocado server URL so the desktop syncer and phone use the same schedule feed.

## 1. Backend with Docker Compose

### Prepare secrets

Copy the production environment template and fill every required value:

```powershell
Copy-Item .env.production.example .env
```

Generate independent values:

```powershell
node -e "console.log('SECRET_KEY=' + require('node:crypto').randomBytes(48).toString('base64url'))"
node -e "console.log('ENCRYPTION_KEY=' + require('node:crypto').randomBytes(48).toString('base64url'))"
node -e "console.log('POSTGRES_PASSWORD=' + require('node:crypto').randomBytes(24).toString('base64url'))"
```

Store `ENCRYPTION_KEY` in a password manager or offline backup. Losing it makes every encrypted snapshot unreadable.

Set `BACKEND_BIND=127.0.0.1` when a reverse proxy on the same host will expose the service. Only use `0.0.0.0` when the network itself is trusted.

### Start

```powershell
docker compose up -d --build
docker compose ps
```

The backend container applies the idempotent schema (`node dist/db/migrate.js`) before starting Fastify. On first boot this creates the schema; on later boots it reconciles it. No Python runtime is required.

Check readiness:

```powershell
curl.exe http://127.0.0.1:8000/api/v1/ready
```

Expected:

```json
{"status":"ok","environment":"production","version":"1.0.0"}
```

### Reverse proxy and TLS

Expose the backend through HTTPS. Example Caddy configuration:

```caddyfile
avocado.example.com {
    encode zstd gzip
    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        X-Content-Type-Options "nosniff"
        X-Frame-Options "DENY"
        Referrer-Policy "no-referrer"
    }
    reverse_proxy 127.0.0.1:8000
}
```

Do not publish port 8000 directly to the internet. Proxy headers are ignored by default. To use per-client rate limits behind a trusted proxy, set `TRUSTED_PROXIES` to a comma-separated list of its IP addresses or CIDR ranges, and configure the proxy to replace untrusted `X-Forwarded-For` headers. Otherwise the limiter counts requests by the proxy's address. Hosted deployments should also enforce rate limits at the edge.

The mobile app and desktop app both work through the same HTTPS origin:

```text
https://avocado.example.com
```

Android must trust the certificate. Use a public CA such as Let's Encrypt; self-signed certificates are rejected by the app's network stack.

### Database backups

Back up PostgreSQL and the encryption key separately:

```powershell
docker compose exec db pg_dump -U avocado -Fc avocado > avocado-backup.dump
```

Restore into a fresh database:

```powershell
docker compose exec -T db pg_restore -U avocado -d avocado --clean --if-exists < avocado-backup.dump
```

Test a restore before you need one. Without `ENCRYPTION_KEY`, a restored snapshot is still ciphertext.

### Migrations

```powershell
docker compose exec backend node dist/db/migrate.js
docker compose exec db psql -U avocado -d avocado -c "SELECT * FROM schema_meta;"
```

For local development without Docker, the default SQLite database can still be created with `DB_AUTO_CREATE=true`. Schema changes should be added to `backend/src/db/schema.ts` as idempotent statements.

### Rate limiting

The backend uses an in-process limiter. Run a single Node process, as the provided Docker image does, or enforce additional limits at the proxy. Multiple instances each get their own counters.

## 2. Android with EAS

Install and authenticate the EAS CLI:

```powershell
cd mobile
npx eas-cli@latest login
npx eas-cli@latest init
```

`eas init` adds the project ID to the app config. Commit that change.

Build an installable preview APK:

```powershell
npx eas-cli@latest build --platform android --profile preview
```

Build a Play Store bundle:

```powershell
npx eas-cli@latest build --platform android --profile production
npx eas-cli@latest submit --platform android --profile production
```

The production profile uses `app-bundle`; the preview profile uses `apk`.

Versions are managed locally (`cli.appVersionSource: "local"`). For each release, increment both `expo.version` and `expo.android.versionCode` in `app.json`, then build.

The app has no embedded backend URL. Each user enters the HTTPS backend URL in **Sync → Desktop server URL**.

## 3. Windows desktop

Build with electron-builder:

```powershell
cd desktop
npm ci
npm run dist
```

Artifacts:

- `desktop/release/Avocado Setup 1.0.0.exe`
- `desktop/release/win-unpacked/Avocado.exe`

### Code signing

Obtain a Windows code-signing certificate and set the standard electron-builder variables before building:

```powershell
$env:CSC_LINK = "C:\path\to\certificate.pfx"
$env:CSC_KEY_PASSWORD = "..."
npm run dist
```

Verify:

```powershell
Get-AuthenticodeSignature ".\release\Avocado Setup 1.0.0.exe" | Format-List Status,SignerCertificate
```

The build is unsigned until this is configured. SmartScreen will warn on unsigned installers.

### Auto-update

Auto-update is not enabled because it needs release hosting and a signing certificate. To add it:

1. Code-sign the app.
2. Host installers and update metadata on HTTPS.
3. Add `electron-updater` and publish configuration.
4. Test an upgrade from the previous signed version.

Never enable auto-update without signature verification.

## 4. Verification after deployment

```powershell
# Backend
curl.exe https://avocado.example.com/api/v1/ready
cd backend
npm run build
npm test

# Desktop
cd desktop
$env:AVOCADO_DESKTOP_EXE="$PWD\release\win-unpacked\Avocado.exe"
npm run smoke

# Mobile
cd mobile
npx tsc --noEmit
npx expo-doctor
npx expo export --platform android
```

On a physical phone, complete one full flow: capture, transcribe, extract, approve, press Sync, then sign in on the desktop and confirm the snapshot appears.

## 5. Operations notes

- Snapshots are trimmed to the newest 20 per account. Increase `KEEP_SYNC_SNAPSHOTS` if needed.
- Passwords can be changed from the desktop Settings dialog or the phone's Sync sheet. Changing a password revokes every refresh token.- Deleting a snapshot in the desktop removes only the server copy; the phone is not modified.
- Audit logs record auth and sync actions. They do not contain conversation content.
- If `ENCRYPTION_KEY` must change, plan a migration that decrypts and re-encrypts snapshots while both keys are available.
