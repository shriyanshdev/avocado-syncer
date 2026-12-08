# Avocado backend

Fastify + TypeScript sync/auth service. The phone remains the source of truth: it uploads immutable snapshots only when the user presses **Sync**, and the desktop app reads them.

- Node.js 22.13+ (uses the built-in `node:sqlite` driver for local development).
- SQLite by default; PostgreSQL in production (`pg`).
- JWT access tokens (15 min) and opaque, hashed, rotating refresh tokens.
- AES-256-GCM snapshot encryption at rest when `ENCRYPTION_KEY` is set.
- Defensive credential stripping, per-account ownership, snapshot trimming, diffs, audit log.
- OpenAPI docs at `/api/docs`.

## Run locally

```powershell
cd backend
npm install
Copy-Item .env.example .env
npm run dev
```

Generate independent secrets for `.env`:

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Health: <http://127.0.0.1:8000/api/v1/health>  
Readiness: <http://127.0.0.1:8000/api/v1/ready>  
Docs: <http://127.0.0.1:8000/api/docs>

## Verify

```powershell
npm run typecheck
npm test
npm run smoke
npm run build
npm start
```

With a running server, `npm run seed` creates `demo@avocado.local` / `avocado-demo-123` and uploads two sample snapshots (useful for the desktop smoke test).

## API surface

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/v1/auth/register` | Create a local account and session |
| POST | `/api/v1/auth/login` | Sign in |
| POST | `/api/v1/auth/refresh` | Rotate a refresh token |
| POST | `/api/v1/auth/logout` | Revoke one refresh token |
| POST | `/api/v1/auth/change-password` | Change password and revoke every session |
| GET | `/api/v1/auth/me` | Current account |
| POST | `/api/v1/sync/push` | Upload an immutable snapshot |
| GET | `/api/v1/sync/latest` | Latest decrypted snapshot |
| GET | `/api/v1/sync/snapshots` | Snapshot history metadata |
| GET | `/api/v1/sync/snapshots/:id` | One snapshot |
| GET | `/api/v1/sync/snapshots/:id/diff` | Changes versus a previous snapshot |
| DELETE | `/api/v1/sync/snapshots/:id` | Delete a server copy |
| GET | `/api/v1/schedule` | Read the account's combined mobile and call schedule |
| POST | `/api/v1/schedule/mobile` | Publish the current mobile plan |
| POST | `/api/v1/schedule/call` | Store a confirmed call entry with an idempotent ID |
| GET | `/schedule` | Open the signed-in schedule website |
| GET | `/api/v1/audit` | Account audit events |
| GET | `/api/v1/health` / `/ready` | Liveness / database readiness |

Auth uses `Authorization: Bearer <access_token>`.

## Production

```powershell
npm run build
$env:ENVIRONMENT = "production"
$env:DB_AUTO_CREATE = "false"
$env:DATABASE_URL = "postgresql://avocado:...@127.0.0.1:5432/avocado"
$env:SECRET_KEY = "..."
$env:ENCRYPTION_KEY = "..."
node dist/db/migrate.js
node dist/server.js
```

Or use the root `docker-compose.yml`. Production refuses to start without a strong `SECRET_KEY` and `ENCRYPTION_KEY`.
