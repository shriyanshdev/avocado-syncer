# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

People who run their working life through conversations — calls, voice notes, WhatsApp threads, email — and capture promises as they happen on an Android phone. They review and act on those commitments from the Avocado Sync web surface and the Windows desktop viewer, often at the start or end of a workday, on a laptop or phone browser on the same trusted network.

> The redesign brief for this run was a bare "redesign it". These user and purpose statements are inferred from the repository (README, mobile/desktop features, dashboard code) by a subagent with no reply channel, and are labelled as inferred rather than confirmed by the person.

## Product Purpose

Avocado is a commitment-intelligence app. It records or imports a conversation, extracts the promises inside it, asks the person to approve them, and turns each into a task, meeting, reminder, or follow-up with relationship memory attached. The web surface exists so those commitments and the call notes behind them can be seen, searched, and trusted away from the phone.

## Positioning

Extraction is explicit and reviewable, not automatic: every commitment carries a confidence, its ambiguities, and the source messages it came from, and nothing executes until the person approves it. The system is local-first — the phone owns the plan, sync is manual or opt-in, and the web/desktop viewer is a read-only mirror rather than a second source of truth.

## Operating Context

- Capture happens on Android; the web surface is reached at `/schedule` from the backend, with the desktop viewer running the same bridge on the local network.
- Sync is a deliberate act (Sync on the phone, Refresh on the web); the latest snapshot time is the trust signal.
- The web surface is read-only: overview counts, the schedule, call recordings with summaries and transcripts, snapshot history, sign-in and account linking.
- Terminology in use: task, meeting, reminder, follow-up, plan, snapshot, call recording, phone plan, desktop call, latest phone snapshot.
- Accounts are local email/password or Google-linked; device password setup is part of onboarding.

## Capabilities and Constraints

- Static HTML/CSS/JS (`backend/web/avocado.html`, `avocado.css`, `avocado.js`) served by Fastify at `/schedule` and `/`; no build step and no framework.
- The JavaScript owns behaviour through element IDs and a small set of class hooks (`row`, `meta`, `empty`, `rows`, `transcript`); markup changes must preserve those contracts.
- Search and filtering for schedule entries and recordings, demo mode, three views (Overview, Schedule, Call recordings), auth states, loading/empty/error states.
- Must keep: skip link, focus management on view change, `aria-live` status, 44px minimum controls, keyboard reachability, reduced-motion tolerance, no external runtime dependency.
- No fabricated claims, customers, or benchmarks.

## Brand Commitments

- Name: Avocado, with the "Avocado Sync" sub-brand for this surface and a simple avocado mark (green flesh, brown pit).
- Voice: plain, calm, specific; the product promises less and proves more.
- Existing palettes and type in the desktop app and web surface are evidence of the incumbent world, not a constraint on a replacement world.

## Evidence on Hand

- Real feature inventory and terminology in `README.md`, `PHASES.md`, and the backend route code.
- A synthetic demo dataset in `avocado.js` (launch notes, launch-plan meeting, Maya check-in, partner questions, launch planning call) and demo screenshots under `.impeccable/shots/`.
- No real customer names, testimonials, or usage metrics exist; none may be invented.

## Product Principles

1. A commitment is only trustworthy when its source is visible; always keep the path back to the conversation.
2. Sync is a moment, not a background hum; make freshness and device state legible at a glance.
3. The web surface mirrors and clarifies; it never competes with the phone for authorship.
4. Calm is a byproduct of precision — fewer, better-labelled facts beat decoration.
5. Every state (empty, loading, error, demo) is designed, because the first sync is often empty.

## Accessibility & Inclusion

Keyboard-first navigation with visible focus, AA contrast, 44px minimum targets, `prefers-reduced-motion` tolerance, and live-region status messages are required by the existing implementation and must survive a redesign.
