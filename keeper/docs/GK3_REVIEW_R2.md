# GK-3 independent adversarial review — round 2

2026-10-06. Reviewer: root; implementation author: keeper_census. Reviewed current working tree after round-one correction, including committed core 1d2b72e5. No production transactions.

**Verdict: no remaining Critical/High/Medium finding in reviewed GK-3 slice. Proceed to GK-4; full-deployment census acceptance remains open.**

Population evidence: primary and independent recordings cover 3,323 actual launches (323 Portal6 plus newest3,000 Portal7), out of179,386 recorded deployed launches. Independent same-block valuation differences were $0 across five buckets, against $1 allowed per bucket. This does not establish enumeration or state for the remaining176,063 Portal7 launches. Historical fixture prices are not live prices.

Re-read discovery, registry, schema and the separate tail/full census scheduler after the correction. Persisted module/portal/index and unique module/token identities now reject repeated pages and changed indices transactionally before advancing the cursor. A same-count replacement rolls back inserted launch data. Deliberate reconciliation is required for an actual reorg; it is not implemented here.

Executed the13-test GK-3 suite:13 passed,0 failed,0 skipped. Independently reran the original repeated-page attack through discoverRange with200 synthetic launch records and two identical200-token pages. The second page now throws the unique constraint; cursor and persisted population remain200. A cross-portal reuse of an already bound token also refuses and leaves that portal cursor0. These synthetic probes establish mechanism behavior, not live coverage. Existing recorded replay establishes bounded real-chain data handling.

GK3-R1-01 is resolved for the production discovery path. Separate tail/full locks and crash-invalidated full completion avoid blocking the90-second tail behind a full read and preserve a newly raised head gap. Remaining integration requirements: GK-5 must schedule both methods independently and deliver alerts; GK-4 supplies live/token-side pricing. Do not claim full keeper acceptance from this review.

## Reviewed byte anchors

- `src/modules/p6p7/discover.ts`: `8480885bac461c504810e648a1821ff7f241857eefdc6e7cd17d091cbe9338d9`
- `src/modules/p6p7/census.ts`: `ce139750bc59074e4edd709772d39b1e0158745f52f0036be5d1f85f5f6dbb7c`
- `src/core/registry/index.ts`: `884925d0ba5c673752c417d3f441281b4c7b0e3add668a29eef6c8faa7ed392e`
- `migrations/003.sql`: `abfe3c086f938bab1a809bb1ce6229d2d7351753df9703d866ebd8a706192055`
- `test/p6p7.test.ts`: `35e0f60c98efd35fb2523ddc4d1e184e792374e27fcc98b7dd41947e32c1b26a`
