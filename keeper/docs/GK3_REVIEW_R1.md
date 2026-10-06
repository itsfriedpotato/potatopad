# GK-3 independent adversarial review — round 1

2026-10-06. Reviewer keeper_p9, not implementation author. Base `6a579407`, worktree `argus-gk`; author actively editing, so this review is scoped to the bytes below, not a final commit. No author-file edits, Forge or network requests. Probes used in-memory SQLite and temporary test stores only.

**Verdict: REVISE — one Medium discovery-integrity finding.** Author acknowledged and is implementing persisted portal/index/token binding; that fix needs independent verification.

## Real population / provenance before checks

The saved chain census records 323 Portal 6 and 179,063 Portal 7 launches at block 24,482,332, block hash `0x899a1452982bd3593d3c6a7c3e3be32e4777ab73f39dbfa2fa32d4ecae97db05`: total 179,386. Recorded scope is ALL 323 Portal 6 + newest 3,000 Portal 7 = **3,323 real launches**, not the full deployed population. 254 transcript requests include 251 aggregate eth_calls. Independent endpoint evidence records those 251 requests from drpc at the same hash, with $0 difference across five buckets ($1 allowed margin). Prices are explicitly historical valuation inputs, not live prices.

Primary compressed fixture SHA-256 `b710d609df9f791cbf9801dd8efee9b49d248e58e65b94b73b668662df5545bd`; independent compressed fixture `7fe2ee4c7969447985b92c760e127bd2056c5b6c9cd89069a42dc7a143d345a1`.

Reviewed 10 new source/migration/test files, modified store migration tests, two fixture datasets, swarm golden fixture and independent report. Read requirements R-REG-1/2/3, R-DET-2/3/4, §7.2 and GK0 GK-3 row. Author refactored census scheduling while review ran; the latest separately scheduled full/tail implementation was re-read. No stale finding is raised against the replaced implementation.

## GK3-R1-01 — Medium: a repeated valid page certifies unread launch indices

`keeper/src/modules/p6p7/discover.ts:44-46` validates uniqueness only inside each page. At lines 47 and 67-70, cached tokens are trusted and the cursor advances based on requested page position. There is no persisted index↔token binding or cross-page uniqueness check.

Executed PoC against the then-current source: seed registry with 200 real-shaped synthetic records and cursor 200; supply the same 200 unique token addresses for both getTokens pages requested by `discoverRange(...,0,400,100)`. Result:

```
{"returned":400,"distinct":200,"persisted":200,"cursor":400}
```

No exception. A malformed/stale provider response can therefore skip 200 unseen launches and double-count the 200 returned launches in that census's bucket totals. The registry-gap alert does not repair the certified cursor. A same-count canonical replacement also needs to fail closed rather than retaining an orphan plus replacement and treating overcount as completeness.

Requested fix: persist unique `(module,portal,index) -> token` and unique token binding atomically with page/cursor; check every page token, including cached records. Refuse conflicting/repeated positions without advancing that page. Keep reorg replacement a deliberate reconciliation operation. Add repeated-page, cross-portal token, same-count index replacement, and restart binding regression tests. Author acknowledged this plan during review.

## Other checks

- Bucket math reads balances minus accounted (clamped zero), selects collect quote side by ordering, separates principal from backlog, retains unknown failures, and has cirBTC 8-decimal metadata. Token-side quantities are preserved; token-side valuation remains GK-4, so this is not complete planner parity.
- aggregate3 is read-only eth_call, explicit from and pinned block; 400 cheap / 40 collect caps, three retries for malformed/short responses; readStates retries failed subcalls and records persistent failures as null.
- Registry page writes and cursor share a transaction; restored() reads persisted state without RPC. Current fullCensus invalidates completion before awaiting reads, preserving crash recovery and newly marked gaps. The prior apparent head-gap-clearing race did not reproduce against the author's updated code and is not a finding.
- Gap alert records after >5 minutes, resolves when seen reaches expected. Reorg/overcount integrity is part of the Medium finding above.
- Recorded replay covers the bounded 3,323-launch scope. The independent script uses a separate endpoint/manual word decoder and fixed same-block requests, but the launch sample selection itself comes from the primary recording; it is not independent enumeration of all 179,386 launches. Do not call this a full-census acceptance.
- Ran `node --test test/p6p7.test.ts` on Node 24: **12/12 pass**, zero skipped; includes real recording replay, historical swarm golden, independent fixture check, incomplete reads, full scheduling failure and restart mechanisms. The duplicate-page PoC fails the intended safety property despite that green suite.

## Reviewed-byte anchors

| File under keeper/ | SHA-256 |
|---|---|
| src/modules/p6p7/discover.ts | 8480885bac461c504810e648a1821ff7f241857eefdc6e7cd17d091cbe9338d9 |
| src/modules/p6p7/census.ts | ce139750bc59074e4edd709772d39b1e0158745f52f0036be5d1f85f5f6dbb7c |
| src/core/registry/index.ts | 884925d0ba5c673752c417d3f441281b4c7b0e3add668a29eef6c8faa7ed392e |
| src/core/rpc/multicall.ts | 122c5fa2445c7ebb940f609cc606380a7869267c1f1628e99e44a1766477b4c5 |
| src/modules/p6p7/read.ts | e130fa497a77b2f403e856567c6c84e1338733899b0fc62d076e0ac40a541ae7 |
| src/modules/p6p7/buckets.ts | 123af9490cdcc7c45ddfd9d7eab5f3785f38e1fc85af3c473528f670ce872ce8 |
| scripts/census.ts | 741be65e0349165c2adbeee63d03131edfdf4aec0c10dff9f85b77308fd1896b |
| scripts/verify-census.ts | 2a86e4f30d6b8a8c2305ce054893ed7def03d3f57c56a59259a97706193f1dc6 |
| migrations/003.sql | abfe3c086f938bab1a809bb1ce6229d2d7351753df9703d866ebd8a706192055 |
| test/p6p7.test.ts | 35e0f60c98efd35fb2523ddc4d1e184e792374e27fcc98b7dd41947e32c1b26a |
