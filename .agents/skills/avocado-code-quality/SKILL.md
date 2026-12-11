---
name: avocado-code-quality
description: Apply before implementing or reviewing any Avocado code change. Trace compatibility and data ownership, choose the smallest reliable change, and verify the user flow and meaningful failure cases.
---

# Avocado code quality

1. Trace the normal entry point through storage and its readers. Check Android, desktop, web, and the local bridge where they share a contract. Preserve existing data and support for installed clients during rollout.
2. Define correctness in observable terms. For synchronization, specify the source of truth, what a server acknowledgment means, how retries converge, and how edits, deletions, and concurrent writes behave. Use atomic database operations where a race can lose data.
3. Keep the simplest implementation that meets those guarantees. Reuse existing modules and dependencies. Restructure when a concrete failure or repeated maintenance burden justifies it.
4. Keep account boundaries, credentials, and personal data protected. Use explicit validation, bounded work, private logs, and a migration path for stored data.
5. Verify the behavior at its real entry point. Cover the specific regression and high-risk branches. For sync changes, check a failed or repeated request and an older client where applicable. Report backend, device, and deployment checks separately.

References: [ISO/IEC 25010 product quality](https://www.iso.org/standard/78176.html), [Google code review guidance](https://google.github.io/eng-practices/review/reviewer/looking-for/), [Android offline-first architecture](https://developer.android.com/topic/architecture/data-layer/offline-first), [AWS idempotent retries](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/).
