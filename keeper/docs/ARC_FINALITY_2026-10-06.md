# Arc finality tags on the free public endpoints (2026-10-06)

Read-only measurement. Raw data: `docs/arc-finality-2026-10-06.json` (420,358 bytes; every request and
response, with each block's `transactions` array replaced by its length and the raw body's byte length
and SHA-256 kept). Tool: `scripts/finality-probe.ts`. Run 2026-10-06 13:40:48Z–13:41:46Z from M's Mac.
No key, no signing, no state-changing method.

**Population:** the 5 endpoints in `config/keeper.env.example` `KEEPER_RPC_URLS`. Per endpoint:
1 `eth_chainId`, then 12 rounds 5 s apart, each sending `eth_getBlockByNumber` for `latest`, `safe` and
`finalized` concurrently. **185 requests** in total.

| Endpoint | Chain | HTTP | `latest − safe` (12 samples) | `latest − finalized` (12 samples) | Median latency |
|---|---|---|---|---|---|
| `rpc.mainnet.arc.io` | 5042 | 37 × 200 | min −1, max 0 (11 × 0) | 0 every sample | 55 ms |
| `5042.rpc.thirdweb.com` | 5042 | 37 × 200 | 0 every sample | min −1, max 1 (10 × 0) | 172 ms |
| `rpc.arc-scan.org` | — | 37 × 530 (HTML) | not served | not served | — |
| `rpc.drpc.mainnet.arc.io` | 5042 | 37 × 200 | 0 every sample | 0 every sample | 157 ms |
| `arc.drpc.org` | 5042 | 37 × 200 | min −1, max 1 (10 × 0) | min −1, max 1 (10 × 0) | 117 ms |

**Findings:**
- **4 of 5 endpoints serve both `safe` and `finalized`.** `rpc.arc-scan.org` answered HTTP 530 with an
  HTML page on all 37 requests, as in GK-1 and GK-2. So its support for the tags is not measured.
- **`finalized` equals `latest`.** The tag tracks the head with a gap of 0. A ±1 appears only when the three
  concurrent requests in a round straddle a new block. Heights ran 24,568,678 → 24,568,793 in 58 s,
  about 0.5 s per block. That is consistent with single-slot BFT finality: a block is final when it is
  served.
- **No disagreement seen.** Where `latest` and `safe`/`finalized` returned the same number, the hashes were
  equal. Across all endpoints, 42 distinct heights were seen and none had two hashes. `latest` and
  `finalized` were monotonic on every endpoint.
- **Margin:** 12 samples per endpoint over one minute is a small window. It shows the tags are served and
  track the head. It does not show that a finalized block is never replaced, and it says nothing about the
  paid endpoint (H4), which must be measured again.

Recommendation (not implemented in this run): see `HANDOFF.md` §6, H22 row, "Finalized pin".
