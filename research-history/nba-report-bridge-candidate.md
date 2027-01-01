# #7 independent NBA report delivery candidate (2027-01-01)

Base 37983331a18e5309b76acd778dead411e899bcdc. At 21:22 UTC the current official
04:15 PM ET public document was HTTP 200 from both NBA origins with identical
96,058-byte PDF payloads (SHA-256 4b05b23a4bd6daa52f9e87be42756bc20ed4294e0178766b8b24f72250e58efb).
The deployed LPPE Pages relay returned HTTP 502, v1, upstream_transport.
The actual pinned PDF decoder read 73 report rows. The independently mapped
same-game Available case matched and an Out case was present. This proves
the transport discrepancy and decoder behavior, not the underlying reason
for upstream transport failure or full participation certification.

Candidate: an independent authorized collector reads the same official
edition, parses and validates its original timestamp, saves only a private
file outside the repo, and emits the key/expiration and aggregate receipt.
The Worker can be configured to read the existing private KV namespace
for that exact edition only when both ordinary attempts fail at transport.
The Worker re-parses the raw document, validates its original clock, and
applies existing exact player/team/event, role, adverse, and freshness gates
unchanged. The optional fallback is off by default. An absent, expired,
malformed, wrong-edition, HTTP denial, rate-limit or invalid-source result
cannot provide a clearance. No new provider request is made by a fallback,
no added public endpoint, no report bytes/rows committed, no new paid credits.

Offline real-source proof: the captured 21:15 UTC PDF was fed to a simulated
private binding while both normal fetches rejected; the production loader
returned 73 rows, retained the source clock, and the exact Available case
matched. Fixtures cover original clock, bad bytes, wrong edition, expired
source, no key, opt-out, HTTP 403/429, invalid relayed PDF, and upstream
transport only. No production KV write, flag, scheduler, or deployment.

## Acceptance path (do not enable yet)

1. Confirm authorized independent runner source access and permission to
   retain the original public report privately for at most the 30-minute
   evidence window. Run the collector during an ordinary two-hour pre-tip
   window; never respond to a denied or rate-limited report with an alternate
   unauthorized source. Do not publish PDF bytes, names or statuses.
2. Verify independent runner's current-edition capture and its exact header,
   available/out controls and original clock. The collector only writes the
   private local file; an authorized operator may then use the existing
   Cloudflare KV write API with a least-privilege token, the emitted key,
   original absolute expiry (seconds), and bytes. Test on isolated preview
   KV first, never print credentials. Verify free KV write/read headroom and
   token scope before any production write. No paid calls or spending.
3. Acceptance requires an actual ordinary pregame scheduled delivery (not
   just mock success) with positive and adverse exact player/game controls,
   repeat cases and a failure/stale negative control. Check GitHub Actions
   scheduler latency and KV propagation; if late/absent, keep the existing
   gate closed. Only after tests, owner authorization, free headroom and
   preview verification enable the flag on production. No ranking changes
   or #7 completion from a transport-only proof.
4. Document new confirmed counts on matched exact sides, independently of
   medical status availability, history and sportsbook checks. Completion
   remains partial until the ordinary production acceptance criteria hold.
