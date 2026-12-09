---
version: 1
slug: "web"
primary_target: "web"
related_targets: []
---

# Surface: Avocado Sync web

Scope: `backend/web/avocado.html`, `avocado.css`, `avocado.js` (served at `/` and `/schedule`), plus the font route in `backend/src/routes/dashboard.ts`.
Visitor mode: Operate — the person reviews commitments mirrored from the phone and checks freshness; success is finding and trusting what is due.

Audience and job: someone with a phone full of captured calls who opens the web viewer to see the next commitments, confirm the latest snapshot arrived, and read the source call. They are usually at a desk or on a phone browser, minutes before acting.

Constraints: preserve every existing ID and behaviour contract the script relies on; read-only surface; no invented claims; demo data stays labelled; keyboard, live-region, 44px targets, reduced motion, AA contrast; keep the page dependency-light and working offline after first load.

## Direction pool (ordered by resonance, before the roll)

1. A library card catalog and accession ledger — typed cards, edge tabs, date stamps, cross-references; commitments as catalogued records with provenance.
2. A film production call sheet — colored stock, column rhythm, time strip, cast/contacts block; calls and call times in one familiar working document.
3. A station dispatch board — departures and arrivals on a fixed time ruler, platform/status columns, an unambiguous "now".
4. A courier dispatch manifest with carbon-copy flimsies, waybill codes, and rubber-stamped states — commitments as consignments moving from origin (conversation) to delivery (date).
5. A broadcast newsroom rundown — running order, durations, on-air status, red-pencil changes; recordings and schedule share a time spine.
6. A public library date-due slip — layered date stamps and a pocket; freshness made physical.
7. A botanical field-station logbook — ruled observation sheets, specimen labels, weather notes; growth over time rather than transactions.

Three material families: paper records (1, 4, 6), production/transport paperwork (2, 3, 5), field science (7).

## Direction contract

THESIS: Commitments are consignments on a dispatch manifest: every item has an origin, a due time, and a state you can stamp. The category default this refuses is a soft green dashboard of rounded cards and a decorative serif headline.

OWN-WORLD: Deep ink-navy masthead and rails; cool flimsy-paper ground; white waybill sheets with hairline rules and mono form codes; Barlow Condensed set tight and uppercase for headings and labels, Barlow for reading, tabular mono for times and counts. Vermilion is reserved for stamps, overdue, and the primary access action; dispatch green marks delivered/done; amber marks pending. Signature move: a circular postmark carrying the latest snapshot's device and time, struck off-axis beside the register.

STORY: The visitor sees what is due next, where each commitment came from, and whether the mirror is fresh — then opens the call behind it or explores the demo. The sign-in path is obvious within one viewport.

FIRST VIEWPORT: A full-bleed navy masthead with the avocado mark, Avocado/SYNC, three register tabs, and the account/session slot. Below on flimsy paper: the register head ("Overview" or "Your schedule") with a postmark at the right, a three-figure dispatch tally, then a two-column work area — the upcoming consignments with a time gutter and stamped type/source, and the recent syncs ledger. Signed out: a split counter — the commitment statement set large in condensed type at left with a sample register sheet proving the mechanism, and the access form at right on a white waybill sheet.

FORM: grounded candidate 4 of 7 (courier dispatch manifest); seed: 179695dba7fe9899.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.
