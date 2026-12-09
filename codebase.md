# Avocado Sync — Codebase Overview

## Repository Layout

```text
D:\Avocado\
├── backend/          # Fastify API, PostgreSQL/SQLite DB, and static web dashboard
│   ├── src/
│   │   ├── application.ts   # Fastify app setup, plugins, and route registration
│   │   ├── config.ts        # Environment and Vercel/local configuration
│   │   ├── server.ts        # Entry point (Vercel & standalone Node)
│   │   ├── db/              # Database connection, schema, and migrations
│   │   ├── lib/             # Snapshot encryption, diffing, and helpers
│   │   └── routes/          # auth, schedule, dashboard, health/ready routes
│   ├── web/                 # Static dashboard (avocado.html, avocado.css, avocado.js)
│   ├── tests/               # API tests (api.test.ts) & browser smoke (dashboard-smoke.mjs)
│   ├── scripts/             # Smoke scripts
│   ├── vercel.json          # Vercel Fastify preset config
│   └── Dockerfile           # Container build for Docker/Render
├── mobile/           # React Native / Expo Android app
│   ├── src/
│   │   ├── screens/         # UI screens including SyncScreen.tsx
│   │   ├── components/      # Reusable UI components
│   │   ├── lib/             # Sync client (sync.ts) and helpers
│   │   ├── store/           # Local app state
│   │   ├── navigation.tsx   # App navigation
│   │   └── types.ts         # Shared TypeScript types
│   ├── plugins/             # Expo config plugins (withLocalSync.js)
│   └── app.json             # Expo configuration
├── desktop/          # Electron Windows desktop viewer & LAN bridge
│   ├── src/
│   │   ├── main.js          # Electron main process
│   │   ├── preload.js       # IPC bridge to renderer
│   │   ├── local-bridge.js  # Built-in LAN sync bridge (port 8791)
│   │   ├── calling.js       # Twilio voice call handling
│   │   └── renderer/        # Desktop UI (index.html, app.js)
│   └── scripts/             # Local bridge smoke test (local-sync-smoke.cjs)
├── syncer/           # Python helper for queued schedule entries
│   └── syncer.py
├── DEPLOYMENT.md     # Deployment guide (Vercel, Render, Docker, EAS)
├── FEATURES.md       # Feature documentation
├── PRODUCT.md        # Product positioning, principles, and UI constraints
├── SECURITY.md       # Security notes
├── docker-compose.yml
└── render.yaml
```

## Key Commands
- **Backend API tests**: `npm --prefix backend test`
- **Backend build**: `npm --prefix backend run build`
- **Database migration**: `node backend/dist/db/migrate.js` (requires `DATABASE_URL`, `SECRET_KEY`, `ENCRYPTION_KEY`)
- **Dashboard browser smoke test**: `node backend/tests/dashboard-smoke.mjs` (after building `backend/`)
