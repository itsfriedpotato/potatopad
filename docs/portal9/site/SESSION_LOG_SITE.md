# Site spec windows: session log

This is a separate log for the site-spec branch `portal9/site-spec`. The brief forbids editing any existing file, the
shared `docs/portal9/SESSION_LOG.md` included. The root `SESSION_LOG.md` stays frozen (`AGENTS.md`). Newest entry last.

- **2026-10-12 (s1), `05518943`.** Wrote `SITE_SPEC_FOR_POTATO.md` with Appendix A (errors) and Appendix B (PR #144
  locations) for M's ruling G5. New files only. No forge and no build: selectors and topics come from `cast sig` /
  `cast keccak`. Not pushed. The shared session log was not edited, per the brief.
- **2026-10-12 (s2), this commit.**
  - C10 ruled (`3339d39f` on `portal9/vesting-vault`): `BOND_READ_RESERVE` 187,000, `PORTAL9_BOND_READ_HEADROOM`
    787,000, latch threshold ~525,000 for buy and sell (register DR-C-90 there; history: now 204,000 / 804,000 /
    ~542,500, R2-C-2, entry (s4)). §0, §1.7, the checklist, §7 X8 and
    O3 (closed) are updated.
  - `docs/portal9/DISCLOSURES.md` D-1, read from `portal9/vesting-vault` at `256b3821` (added in `7a047eeb`), is quoted verbatim in
    §4 as the final wording. O5 is narrowed: the text is final, and the monitoring is the keeper's (D-1); the placement
    and the live read stay open.
  - Link check re-run.
  - No forge. Not pushed.
- **(s3) 2026-10-13, audit round 2 fixes** (M's triage of 2026-10-13, final). Findings:
  `docs/portal9/audit/round2/KEEPER_SITE_FINDINGS.md` on `portal9/keeper-followup` (Disposition column there).
  - R2-S-1 … R2-S-13, the "stale in the site spec" list, and the contracts audit's R2-C-1 / R2-C-4 (M, decision 3)
    corrected; where each landed: spec §6.3.
  - Every selector / topic recomputed with viem from the vendored ABIs (`recompute-selectors.mjs`): 52 values, 2 wrong,
    1 missing, fixed (Appendix A.3, B.1, A.2).
  - §4's monitoring statement matches the keeper after its audit round 2 fixes (`fd0ed239`).
  - No forge, no anvil. Not pushed.
- **(s4) 2026-10-13, R2-C-2: reserve 204,000** (M's ruling, 2026-10-13, final; register DR-C-94 on
  `portal9/vesting-vault`, `b41aa913`, read at `e8faa2af`).
  - §0's table, §1.7, the checklist, O3, X8 and the method's citations: `BOND_READ_RESERVE` **204,000**,
    `PORTAL9_BOND_READ_HEADROOM` **804,000** (600,000 + 204,000), the threshold below which a swap skips the bond read
    **~542,500** buy and sell; the C10 figures kept as history.
  - New route rule (§0, §1.7, checklist): the site, and any router it uses, sends Portal 9 swaps over at most two hops
    (the Portal 9 pool first or last); a longer route must carry extra gas above the estimate or may revert (no loss).
  - The ABIs' source is now `e8faa2af` (§ header, §5, checklist, O4): re-vendored on `portal9/keeper-followup`
    `86d03f21`, every ABI and `PINS.json` byte-identical to `96fb5094`'s.
  - `recompute-selectors.mjs` takes `KEEPER_REF`; run against `86d03f21`: 55 checked, **0 wrong**, 0 missing.
  - No forge, no anvil in this worktree. Not pushed.
- **(s5) 2026-10-13, the re-audit (RA-S-1 … RA-S-5) and DR-C-95** (M's rulings, 2026-10-13, final; findings
  `docs/portal9/audit/round2/REAUDIT_KEEPER_SITE.md` on `portal9/keeper-followup`, its Disposition column; DR-C-95 and
  the RA-C-1 measurement at `6981aef7` on `portal9/vesting-vault`).
  - DR-C-95, option D (§0 paragraph and table, §1.7, §5, §6.1, O3, §6.4, X8, Appendix B): `BOND_READ_RESERVE` stays
    204,000; guaranteed: Universal Router routes of one and two hops through a Portal 9 pool; accepted limits (a revert,
    no loss): three or more hops and every Zap sell; the site sends every Zap sell with at least 2,300,000 gas
    (`PORTAL9_ZAP_SELL_MIN_GAS`) and keeps UR routes to at most two hops. Zap buys: not named by the ruling (OPEN: M).
  - RA-S-1: X17's Where and Fix name the launch companion indexer (`portal9LaunchCompanions.ts:9-12`, `:93-94`), which
    must read the vault's `Locked` log from the launch receipt.
  - RA-S-2: §4: D-1's last sentence is published only while the keeper's `/status` `c9` shows `watching: true`, a
    Portal 8 source and a complete census (keeper `0aa8924c`), re-checked on each keeper P9 / P8 config change.
  - RA-S-3: Appendix A.2 `NothingToRelease` branches on `getLock` (fully released / already released / nothing yet /
    unknown id).
  - RA-S-4: §5: 54 distinct values, 55 checks; re-run against `portal9/keeper-followup` `13e75aa9`: 55 checked,
    **0 wrong**, 0 missing.
  - RA-S-5: §1.7 and §0: the ~542,500 threshold is for a single hop; the headroom rule covers two hops.
  - No forge, no anvil in this worktree. Not pushed.
- **(s6) 2026-10-14, DR-C-95 ruling on Zap buys** (M's rulings, 2026-10-14, final; recorded in register DR-C-95 on
  `portal9/vesting-vault`, the hand-off window). Edited from that window, the one change it makes outside its own
  worktree.
  - Zap buys (measured need 198,995) are covered at 204,000 but without the 20% margin, a thin-margin case. The
    2,300,000 floor now applies to **every Zap call, buys included**, wherever the spec states it: §0 (paragraph and
    table), §1.7 (heading and the floor bullet), §5 (the Zap), §6.1 checklist, §6.2 O3 (Zap buys closed), §6.4 (a new
    row), §7 X8, Appendix B (B.1 and B.6). The named value is renamed `PORTAL9_ZAP_MIN_GAS` (was
    `PORTAL9_ZAP_SELL_MIN_GAS`).
  - `recompute-selectors.mjs` with `KEEPER_REF=f2c99fbc`: 55 checked, **0 wrong**, 0 missing.
  - No forge, no anvil in this worktree. Not pushed.
- **(s7) 2026-10-16, audit-final run C** (branch `portal9/audit-final-1-site`, from `portal9/site-spec` `7c226ee8`;
  source of truth `docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md` on `origin/portal9/audit-final-changes`, scope final,
  M 2026-10-16). Changes to the spec and its appendices only, as requirements for Potato's port (G5); no PR #144 code,
  contracts or keeper files edited. One commit per row or small group:
  - AF-30 `7f711446`: the seed check is `seed <= maxSeedQuote` (§3.1, B.1).
  - AF-31 `ed5350c8`: the Portal pinned by `.portal` plus its code hash at startup (§5).
  - AF-32 `db5c4cb0`: official RPC and explorer pinned, the index RPC the paid node, `rpc.arc-scan.org` and
    `arc.drpc.org` dropped (§5, §3.2).
  - AF-33 `a58a5a17`: "Argus" everywhere; new §3.8 lists PR #144's staged DefiLlama and GeckoTerminal texts.
  - AF-34 `d4c6622e`: the three off-chain monitors, their alerting path and owners, fresh-recipient severities (§3.3,
    §3.4).
  - AF-35 `579b4790`: "zap first", the Permit2 approval, the two defaults (§3.1); the trade path (new B.7).
  - AF-36 and AF-95 `44f4a2dc`: the opening buy's minimum; CSP nonces, HSTS, no WalletConnect (§2.1, §3.6, B.5).
  - AF-37 `1b33a551`; AF-38 site side `059fa50e`; AF-39 and AF-94 `f16dec3f`; AF-62 and AF-63 `7777ef49`; AF-97
    `42ec4999`.
  - This entry's commit: §6.1 checklist, §6.2 (O6, O8–O10, O13, O14 updated; O16–O18 added), §6.5 (new), the header,
    §0's `e1fac943` citation rule, and the §8 link check re-run: 143 paths, 135 found as written, 4 found by their full
    path, 4 expected misses (not repo files).
  - Logged here, as on every earlier site-spec session; the root `SESSION_LOG.md` is untouched. No forge, no anvil.
    Not pushed.
- **(s8) 2026-10-17, audit-final run C2** (branch `portal9/audit-final-1-site`, after run C's 13 commits). M's rulings
  of 2026-10-17. Spec only; no PR #144 code, contracts or keeper files edited. One commit per ruling:
  - Burst count `aef29082`: 3 or more identities claiming to fresh recipients within one hour of block time is
    critical, replacing "at least 2" (§3.3 (d) and the rule table, §6.1, §6.5); the keeper half of AF-34 (b) and (d)
    cited to `portal9/audit-final-1-keeper` `8cf5f409` (`IDENTITY_BURST_IDENTITIES = 3`, the `burst` payload).
  - Explorer `441743c1`: `arc.etherscan.io`, decided (M, 2026-10-17), matching the I11 verification ruling (AF-75);
    §5 "Endpoints", new §6.2 O19 (closed), §6.5.
  - AF-97 extended `8fced06c`: one bearer token per surface for the five surfaces that share
    `PORTAL9_CLAIM_MONITOR_TOKEN` in PR #144, each named (§3.7); O17 closed; O10, §3.3, §6.1 (one item per token),
    §6.5 and the header updated.
  - This entry's commit: the §8 link check re-run: 125 distinct paths (new extraction script, not comparable with
    2026-10-16's 143), 115 found as written, 6 found by their full path, 4 expected misses (not repo files).
  - Logged here; the root `SESSION_LOG.md` is untouched (`make session-log` passes). No forge, no anvil. Not pushed.
- **(s9) 2026-10-17, audit-final run C3** (branch `portal9/audit-final-1-site`, from `38f03c10`). The independent
  review's fixes, cited as AF-86. Spec and appendices only; no PR #144 code, contracts or keeper files edited. One
  commit per item or small group:
  - Items 1-2 `41296e0c`: `Swap` in its own query, never the singleton one; `Transfer` by address in chunks of 500.
  - Items 3, 4, 23 `8532a261`: the opening-buy quote by `eth_simulateV1`; `minTokensOut` 0 only with no opening buy;
    a non-USD quote can pass the seed bound and revert `Slippage`.
  - Item 5 `f827fd7b`: USDC keeps PR #144's equality at send.
  - Items 6, 21 `3a01e096`: the site's server-only copy of the alert channel; O18. Items 7, 8 `040f4e48`:
    `p9:identity:*` severities, run B4's burst alert (uncommitted in the keeper worktree), one claim alerts twice.
    Items 9, 24 `c07ffc8d`: the severity scale and its webhook mapping; the freshness difference; the window.
  - Items 10-12 `b2867287`: service health's public status code; the CTO operator page's token; token comparison.
    Item 17 `df1e3272`: O18 lists the five tokens.
  - Items 13, 26 `184c30bd`: CSP per request with a fresh nonce; HSTS; no `@tanstack/react-query`.
  - Items 14, 20 `47d1b8d0`: `.portal.address`, the browser's Portal address, the vault's hash vs the Portal's.
    Item 15 `3690ed74`: the RPC host allowlist.
  - Item 18 `46100968`, item 16 `535894c9` (Appendix B), item 19 `1a0f2ef5`, item 22 `2b911cd7`, item 25
    `01cf8a02`, item 27 `3f86a0f4`.
  - This entry's commit: the header, §6.5's AF-86 row, and the §8 link check: 173 tokens, 12 of them branch names;
    161 paths, 145 found as written, 12 by their full path, 4 expected misses (not repo files).
  - Logged here; the root `SESSION_LOG.md` is untouched (`make session-log` passes). No forge, no anvil. Not pushed.
- **(s10) 2026-10-17, audit-final run C4** (branch `portal9/audit-final-1-site`, from `fd6a8730`). The last citation
  fixes. Spec and appendices only; no PR #144 code, contracts or keeper files edited. One commit:
  - The keeper's `p9:identity-burst:<firstTs>` alert, committed in run B4 as `portal9/audit-final-1-keeper`
    `849dc8d1`, is cited there (§3.3, §8): `monitor.ts:364-380` (`burstAlert`) and `:347-352`, re-read at `849dc8d1`
    (key, critical, an event; payload `identities`, `claims`, `firstTs`, `windowSeconds`, `note`); unchanged at the
    branch head `594e6212`. The spec's two "uncommitted" / "not yet committed" mentions are replaced; (s9)'s, above,
    is left as the record of that run.
  - AF-86 cited to its row, `docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md` §4.9 on `portal9/audit-final-1`
    (`cbcd0e7d`): 22 inline mentions (20 in the spec, 2 in Appendix B), the header, and §6.5 (intro and row).
  - The dev team's ruling (2026-10-17): every high anomaly, `cold-key-claim` included, pages the webhook as critical;
    a claim signed with the cold key is treated as a likely compromise (§3.3 rules table, severity scale and cold-key
    paragraph; §6.1). Recorded from run C4's brief; the changes file at `cbcd0e7d` does not carry it.
  - The §8 link check: 171 tokens, 12 of them branch names; 159 paths, 141 found as written, 13 by their full path,
    1 not a path (`vault.lock`), 4 expected misses (not repo files).
  - Logged here; the root `SESSION_LOG.md` is untouched (`make session-log` passes). No forge, no anvil. Not pushed.
- **(s11) 2026-10-17, audit-final run C4 follow-up** (branch `portal9/audit-final-1-site`, from `020b0a25`). One
  alignment fix, AF-86 (`P9_AUDIT_FINAL_CHANGES.md` §4.9). Spec and appendices only; no PR #144 code, contracts or
  keeper files edited. One commit:
  - The port's `fresh-recipient-burst` window, still [t − 3,600, t] after run C4, is the keeper's rule since
    `849dc8d1` (run B4): a burst is any 3,600 s window with fresh claims from 3 or more distinct identities, whichever
    order the claims are recorded in; on each fresh claim at `t`, look both ways over [t − 3,600, t + 3,600] and raise
    the burst for any qualifying window that contains it. Stated as the same rule as the keeper's `IDENTITY_BURST_*`
    constants (`849dc8d1:keeper/src/modules/p9/monitor.ts:106`, `:108-128`, `:342-346`). Changed in §3.3 (d), the
    rules table, §6.1, Appendix B's claim-monitor row (it carried the same window) and the header.
  - Found, not changed: the keeper branch head is now `c10cc6c6`; `48ca3524` (run B5) changes `monitor.ts` (a rollback
    recomputes the burst alert), leaving the burst rule as it is but moving run C4's cited lines `:347-352` and
    `:364-380` down by 17 there. The spec cites `849dc8d1`, where they hold; recorded in §8.
  - The §8 link check: 172 tokens, 12 of them branch names; 160 paths, 142 found as written, 13 by their full path,
    1 not a path (`vault.lock`), 4 expected misses (not repo files). The same script gives the same counts at
    `020b0a25`, so the one more path than run C4 recorded (159, 141) predates this change.
  - Logged here; the root `SESSION_LOG.md` is untouched (`make session-log` passes). No forge, no anvil. Not pushed.
- **(s12) 2026-10-19, audit round 3, run C5** (branch `portal9/audit-final-1-site`, from `6750c798`). Andrew's heavy
  pass round 3 (`R3`); M confirmed on 2026-10-19: take every R3 recommendation. Spec and appendices only; behaviour
  only, while the contracts change in parallel (run A5, `portal9/audit-final-1`); A5's selectors, errors and
  addresses are synced in run C6. One commit per row:
  - AF-117 (`12806445`): the spec source bound to v2.32 (run A5, `portal9/audit-final-1`; run C6 checks the file
    name); J3 restated with refresh off (`P9_AUDIT_FINAL_CHANGES.md` AF-73): any swap latches while the shared price
    is fresh, otherwise only a read-capable swap of about 542,500 gas or more; 11.4% read-capable; median gap 35 s,
    266 s in the worst tenth; the badge latches on the next read-capable swap, every Argus-site trade included. The
    withdrawn "under 542,500 gas skips the read" removed (§0, §1.7, §6.2 O3).
  - AF-118 (`9898cdc3`): dRPC retired (M, 2026-10-16); the allowlist is `rpc.mainnet.arc.io` plus the pinned
    paid-node host; the DR-S-02 second endpoint is the paid node (§5, §6.1, §6.2 O13).
  - AF-119 (a) (`c53c4de6`): J10, the opening buy may cross the bond; no cap or warning at the bond; such a launch may
    show as bonded from its first block (§1.2, §1.7, §2.1).
  - AF-119 (b) (`5c3ca55b`): J11, a contract sending `launch` names the mandatory creator-fee recipient, the creator
    of record; the form requires it; the predictions use it; EOAs and `launchWithPermit` unchanged (§2.1, §3.1, §6.1).
  - AF-119 (c) (`541ad089`): the takeover fee kept on a rejection, refunded on expiry or cancellation; the deposit
    always returned on a rejection; the applicant told before paying (§2.5, §6.1).
  - The §8 link check: 303 tokens, 12 branch names; 291 paths, 250 found; the 41 not found are the same 41 as at
    `6750c798` (none added by this run).
  - Logged here; the root `SESSION_LOG.md` is untouched (`make session-log` passes). No forge, no anvil. Not pushed.
- **(s13) 2026-10-19, run C6: the final contract build** (branch `portal9/audit-final-1-site`, from `22c02650`). The P9
  audit final changes, phase 2: the site spec synced to `portal9/audit-final-1` at **`45f3f996`** (runs A5, A5b, A5c),
  its finished build `contracts-portal9/out` (each `src/` file's keccak in the Portal artifact's metadata equals that
  commit's; nothing built), the deploy-scripts report §12, spec v2.32 (§0.24, §5 step 13, R-POR-9, R-CR-1b, Appendix A),
  register DR-C-101…DR-C-106 and `P9_AUDIT_FINAL_CHANGES.md` §4.10. Spec and appendices only; no PR #144 code,
  contracts or keeper files edited. No RPC, no network call, no forge build. One commit per item:
  - Item 1 (`7b4b7ff3`): 60 values recomputed with `cast sig` / `cast sig-event` (`recompute-selectors-c6.py`).
    Changed: `Launched` topic0 `0xbeab4017325c44f2a1b045bfaae7f7b9beb9852acc7ebbe0a1620cb79dc24a4c` →
    `0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73`. New: `ContractLauncherWithoutWallet()`
    `0x2be2bdbd` (message: "A contract launching in WALLET mode must set a payout wallet; SPLIT is not allowed from a
    contract."). Removed: `BundleCrossedTheBond`. Every other value unchanged.
  - Item 2 (`d512b766`) J10's latch; item 3 (`6bd0be01`) predictions on the address key; item 4 (`63a98a72`) §1.9
    "Launched by"; item 5 (`14ad86d0`) the same entry point simulated; item 6 (`79df35c1`) the takeover fee on a
    rejection; item 7 (`a1889bbc`) the spec file name; item 8 (`91634b36`) §5 against report §12; item 9
    (`9bc748db`) the grep, every hit fixed or justified (§8).
  - Run C5's (s12) lines above ("such a launch may show as bonded from its first block"; "the predictions use it")
    are its record and stay; both are withdrawn in the spec (items 2, 3).
  - Found, not fixed: the vendored keeper ABIs at `e8faa2af` predate AF-121 (the site must take the Portal ABI from
    the build until the keeper re-vendors); this branch's copies of the contracts and the eventscan predate run A5
    (§8); PR #144's hook-salt miner names the address key `creator` (§7 X19).
  - Logged here; the root `SESSION_LOG.md` is untouched (`make session-log` passes). No forge, no anvil. Not pushed.
- **(s14) 2026-10-21, run C7: the stale lines before the Potato hand-off** (branch `portal9/audit-final-1-site`, from
  `8d47e8f3`). Against `portal9/audit-final-1` at **`3fe7f7b7`** (its `contracts-portal9/src/` identical to
  `45f3f996`'s; tag `portal9-audit-2026-10-19`), its build `contracts-portal9/out`, keeper run B7 (`d0c40dff`), the
  register, spec v2.32 (unchanged since `45f3f996`) and `[SITE]` `b3fdee41`, read with `git show` and `cast`. Spec,
  appendices and the C6 script only; no PR #144 code, contracts or keeper files edited. No RPC, no forge build. One
  commit per item:
  - Item 1 (`feaa3a96`): every ABI from the build of the deployed commit, never `e8faa2af`; the keeper's re-vendoring
    at `45f3f996` (B7, `d0c40dff`) a copy of the same build. Item 2 (`2d0d2841`): §3.5 DR-S-06 decided, as O10, cited
    to the register (DR-S-06's 2026-10-16 / 17 updates, DR-S-37).
  - Item 3 (`7eb1232b`): values made full: `OpeningBuy` topic0, the vault salt, USDC (§3.2, Appendix B.1, B.6), Arc's
    18-decimal USDC log address, the rehearsal Safe, LaunchMath's A5 / A5b / A5c predictions, `Launched`'s current and
    pre-AF-121 topic0s where shortened (§5 table, §6.1, §6.7, §7 X6, §8), the vault's `Locked` topic0 (§7 X17).
  - Item 4 (`4cc89d26`): chain ID 5042 and the Universal Router `0x4fcA4a51Ab4F23A7447b3284fBd7D73289A89Fb1` in §5,
    the router in Appendix B.7.
  - Item 5 (`60d05ad3`): named (proposed, Potato may rename) `NEXT_PUBLIC_PORTAL9_VESTING_VAULT_ADDRESS`,
    `PORTAL9_RPC_PAID_NODE_HOSTS`, `PORTAL9_ALERT_WEBHOOK_FILE`, `PORTAL9_CTO_OPERATOR_TOKEN`; the second endpoint is
    #144's own `PORTAL9_INDEX_CONFIRM_RPC_URL`; #144's ten `NEXT_PUBLIC_PORTAL9_*` address variables in full.
  - Item 6 (`a55e0c02`): the DR-S-02 second endpoint corrected to `rpc.mainnet.arc.io` while the paid node is the
    primary (register DR-S-02 (am); run C5's (s12) "the DR-S-02 second endpoint is the paid node" above is its record
    and stays, withdrawn in the spec); §3.5's `Launched` with `launcher`; the `.anvil` set regenerated in `3135b845`;
    run C6's grep redone: 73 hits in 40 files, each fixed or justified (§8).
  - `recompute-selectors-c6.py` (`OUT=~/argus/p9-af-contracts/contracts-portal9/out`): **79 checked, 0 not matching**
    (run C6's 60, and 19 added: the values made full, the chain ID, the router, and no shortened hex value in the
    three spec files).
  - Found, not fixed: none of this run's own. Open elsewhere, with owners: AF-132…AF-135 (§6.8); the mainnet manifest
    and the Portal's code hash (deploy inputs, §6.2 O4, O18).
  - Logged here; the root `SESSION_LOG.md` is untouched (`make session-log` passes). No forge, no anvil. Not pushed.
- **(s15) 2026-10-31, run C8: Andrew's rounds 6 and 7** (branch `portal9/audit-final-1-site`, from `f7618e8d` =
  `origin/portal9/audit-final-1-site`). Andrew's round-6 site findings (run 2026-10-24…26 at `8d47e8f3`, frozen site
  code `b3fdee41`; run C7 did not take them in) and his round-7 site items (2026-10-28, at `f7618e8d`), given to this
  run as he wrote them (his reports are not in the repo). Each read at `[SITE]` `b3fdee41` and every contract claim at
  `portal9/audit-final-1` `3fe7f7b7` with `git show` (`src/` unchanged at the tag `portal9-audit-2026-10-30` =
  `8cabeeb5`). Spec only; no PR #144 code, contracts or keeper files edited. No RPC, no network call, no build. One
  commit per group:
  - R6-1 (`7c6371bf`): §7 X20, the transport drops a revert's `data` (`lib/rpc.ts:148-150`; `code` is already kept)
    and the quote is read from `V4TooLittleReceived`; keep `data`, test through the real transport.
  - R6-2 (`f83d04fe`): folded into §7 X11: `alloc()` read as `uint16[5]` (the escrow returns `uint16[4]`), the old
    `Launched`, the Portal 9 branch uncaught in the one `fetch`.
  - R6-3 (`07682241`): §2.1 item 3's quote re-specified, on the server through the paid node, the pool math as the
    fallback, `debug_traceCall` withdrawn (§3.1, §6.2 O6); §7 X21, the relay (calls not requests, an address in
    `eth_getLogs`, no overrides).
  - R6-4 (`d0ad91c8`): §7 X22 (`rpc.arc-scan.org`, the six `arc-scan.org` links), X23 (`arguspad.io`, no `Origin`
    check), X24 (the takeover page), X25 and §1.7 (the latch's gas), X26 (a finite seed bound); X5 takes the
    lock-lane leftovers.
  - R6-5 (`4f6aaec9`): §6.1, an input to the claim signing service (split above Arc's 16,777,216 cap; simulate).
  - R7-1 (`e996e5d6`): §2.5, an approval sends the rest of the deposit (`ArgusV6TakeoverDesk.sol:215-216`); only
    `_refund`'s outcomes are credited; what the takeover page shows; §6.1.
  - R7-2, the header and §6 (this commit): R6-1, R6-3 and R6-2 each have their row; the hand-off tag
    `portal9-audit-2026-10-30` (`8cabeeb5`, `src/` identical to `3fe7f7b7`'s: no ABI, address or selector change; ABIs
    not regenerated); §6.9; §8.
  - `recompute-selectors-c6.py`: 79 checked, 0 not matching.
  - Found wrong: none of Andrew's findings. Not verified here (live measurements, no network): the official RPC's
    "not supported" for `eth_simulateV1` / `debug_traceCall`, the 64 MB response, the ~100,000 latch gas, the claim
    gas figures, a buy filling exactly at its quote. Found, not fixed: the spec's old approval citation `:205-212`
    (corrected to `:194-218`); whether the paid node serves `eth_simulateV1` (OPEN: Potato, §6.2 O6).
  - Logged here; the root `SESSION_LOG.md` is untouched (`make session-log` passes). No tag made or moved. Not pushed.
- **(s16) 2026-11-02, run C9: the v4 quote add-on** (branch `portal9/audit-final-1-site`, from `baa158d0` =
  `origin/portal9/audit-final-1-site`). M's decision of 2026-11-01/02: v4 tokens as quote assets through an add-on the Safe enables
  after deploy day, with no change to the line (`git diff 3fe7f7b7 da459cd1 -- contracts-portal9/src` is empty). Read with `git show`
  at the add-on's `da459cd1` (`portal9/v4-quote-addon`; not audited, nothing deployed), the line's `3fe7f7b7`, `[SITE]` `b3fdee41` and
  the keeper's `ca2af9d2` (Run B18), and from the two finished builds, read only (the add-on's `out/` in `~/argus/p9-v4-addon`, the
  line's in `~/argus/p9-af-contracts`, each checked by source keccak). Docs only, under `docs/portal9/site/`. No RPC, no network
  call, no build; no other worktree edited. One commit per item (§6.10):
  - Item 1 (`133f61e8`): §2.6, §2.6.1, the list from the index and the registry's views, each entry's source by `kind`, every call's
    selector. Item 2 (`e8e8b6af`): §2.6.2, the reason from each entry's own reader, copy. Item 3 (`3b329a4c`): §2.6.3, W1…W4, draft for M.
    Item 4 (`b3f6d0b0`): §2.6.4, the price used and the hash, `TermsChanged`. Item 5 (`49ec7b1c`): §2.6.5, the two-hop route, its quote
    through the real transport, what is refused. Item 6 (`8f2a5133`): §2.6.6, mint and redeem only. Item 7 (`e88dd66f`): §2.6.7, §5,
    `recompute-selectors-c9.py`. Item 8 (`db5d1888`): §2.6.8, the add-on's events, DefiLlama. Item 9 (`58418875`): §2.6.9, proposed.
  - This commit: §7 X27…X33, §6.1, §6.2 O20…O27, §6.10, §0, the header, §8, Appendix A's pointer, Appendix B.7's row.
  - `recompute-selectors-c9.py`: **83 values, 105 checks, 0 not matching** (a planted wrong selector and address each failed it).
    `recompute-selectors-c6.py`: 79 checked, 0 not matching.
  - Found where the brief and the source differ (§6.10): `PartialFill` binds all four orientations; `sell` with `outToken = 0` needs
    no Zap leg (kept off the panel under M's rule, O23); the reason is not in `priceUsd`; the registry has no list view; the manifest
    check is §5's; a new launch's seed and start tick are fixed by the price at launch (W4). Corrected in this run before it was
    final: a Portal line citation that was still `e1fac943`'s.
  - Not verified (no network; O22, O26): the two-hop revert quote on Arc; the reserve's margin with a hooked second hop; Portal 7's
    hook source; what DefiLlama prices.
  - Logged here; the root `SESSION_LOG.md` is untouched and `docs/portal9/SESSION_LOG.md` is not created on this branch. No tag made or
    moved. Not pushed.
