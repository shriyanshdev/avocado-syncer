# Test results

Recorded on 2026-12-09 at 16:06 (UTC+05:30). These are summaries of checks run during this work session; they are not full test-run logs. Results describe the workspace at the time of each run and do not guarantee later changes are covered.

| Check | Command | Result | Coverage or notes |
| --- | --- | --- | --- |
| Backend API | `npm test` in `backend/` | Passed: 21 tests | Authentication, refresh-token replay and concurrency, password changes, schedule pagination, account isolation, snapshots and audit logging. Uses SQLite. |
| Backend TypeScript | `npm run typecheck` in `backend/` | Passed | Typechecks the backend. |
| Mobile TypeScript | `npm run typecheck` in `mobile/` | Passed | Includes the accessibility and privacy-copy changes. |
| Mobile smoke | `npm run smoke` in `mobile/` | Passed: 55 checks | Dates, exclusions, imports, validation, snapshots and calendar export. |
| Desktop syntax | `npm run lint` in `desktop/` | Passed | JavaScript syntax checks for the desktop application. |
| Calling smoke | `npm run smoke:calling` in `desktop/` | Passed | Simulated Twilio signature and caller checks, optional PIN, generated audio, offline save and sync. |
| Local sync smoke | `npm run smoke:local-sync` in `desktop/` | Passed | Shared sign-in, snapshots, schedules, encryption at rest and bridge restart on loopback. |
| Web dashboard smoke | `node tests/dashboard-smoke.mjs` in `backend/` | Passed | Desktop and mobile browser layouts, keyboard navigation, filtering, authenticated transcripts, refresh and sign-out. |

Earlier in the session, the backend test runner and calling smoke test encountered sandbox-related process-spawn errors; both passed when rerun with the required permissions. The calling smoke test also failed after the schedule endpoint changed to paged reads; its fixture was updated and the test passed on rerun.

## Not verified

- A real HTTPS tunnel and physical phone-to-PC sync over that tunnel.
- Android device or emulator rendering, screen-reader behavior and touch targets: `adb` was not available in the session environment.
- Live Twilio, Gemini or ElevenLabs calls with real credentials; the calling smoke test uses simulated services.

## Logo update

On 2026-12-09, after replacing the application logo, `npm run icon`, mobile `npm run typecheck`, desktop `npm run lint`, the web dashboard smoke test, and the desktop unauthenticated UI smoke test passed. The desktop smoke test did not exercise authenticated views. The generated Android icon was visually inspected; native Android rendering was not tested on a device or emulator.

## Challenge readiness checks

- **Backend:** 22 tests passed against SQLite and against an ephemeral PostgreSQL 16 instance, including concurrent refresh and password-change/session creation. The Google identity test uses its own SQLite database in both runs. Set `AVOCADO_TEST_DATABASE_URL` to a disposable test database to repeat the PostgreSQL run; the tests write data there.
- **Synthetic local performance:** `npm run build` then `node scripts/performance.mjs` in `backend/`, using in-memory SQLite and Fastify injection, took 184 ms to publish 1,000 tasks, 1,063 ms to save 500 call entries, 135 ms to read all 1,500 entries, 73 ms to upload a 5,000-line transcript snapshot, and 28 ms to read it. Process RSS was 127 MiB. These single-run figures exclude network, transcription, LLM providers and real audio, and are not throughput or latency guarantees.
- **Accessibility:** source review and targeted fixes improved input labels, assistant controls, selected states and touch targets. Dashboard keyboard behavior was checked with Playwright. Full Android TalkBack, contrast, large-font and physical-device testing remains outstanding.

## Follow-up security review

On 2026-12-09, backend `npm test` passed 22 SQLite tests and mobile `npm run smoke` passed 55 checks. `npm audit --omit=dev` reported zero vulnerabilities for the backend and desktop dependency trees, and three moderate advisories in the mobile tree through Expo's fingerprint/minimatch dependency chain. The proposed npm automatic fix requires a breaking Expo downgrade; it was not applied. These audits cover the dependency trees npm reports, not the security of the application as a whole.

## Score follow-up fixes

On 2026-12-09, mobile transcript processing was changed to send every message in bounded chunks (up to 20 chunks of 20,000 characters), reject oversized transcripts instead of silently omitting content, and validate extracted source IDs against structured IDs carried by each chunk. Citation lookup now uses indexed maps and the source disclosure control exposes button and expanded state to assistive technology. Added smoke coverage for complete chunking, the chunk ceiling, invalid citations, and a mocked two-chunk LLM extraction.

Verification after these changes: mobile TypeScript typecheck passed; all 58 mobile smoke checks plus the chunked extraction integration check passed; backend tests passed (22); backend typecheck and dashboard smoke passed; desktop lint and calling/local-sync smoke checks passed. `npm audit --omit=dev` reported zero vulnerabilities for mobile, backend, and desktop after a scoped `@expo/fingerprint` override to `minimatch` 11.0.8 or newer; Expo remains on the existing major version. The Android production bundle export completed successfully.

## Dependency vulnerability recheck

On 2026-12-09 at 17:25 (UTC+05:30), `npm audit` reported zero vulnerabilities across the full backend and mobile dependency trees. Desktop's full audit reported 12 affected package entries (11 moderate, 1 high); `npm audit --omit=dev` reported zero for desktop. All reported desktop findings are in the `electron-builder` build-tool dependency chain, including `tar@7.5.24` (high severity; the upstream advisory identifies versions before 8.0.2 as affected) and transitive `glob`/`minimatch` advisories. These packages are not part of the runtime dependency tree, but remain a risk to machines that build desktop releases. The npm-recommended `electron-builder@24.13.3` change is a major downgrade and was not applied. See the [node-tar advisory](https://github.com/advisories/GHSA-7c32-79xj-j3jp), [minimatch advisory](https://github.com/advisories/GHSA-c859-jr93-m5j4), and [glob advisory](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g).
