Contents

1. [Contract issues](#contract-issues)
2. [Tooling and operations issues](#tooling-and-operations-issues)

# Portal 9 · round 8

Hand-off pack of 2026-11-04. Heads: contracts `21f6c2ba` (tag `portal9-audit-2026-11-03` = `cd2da081`), keeper `ca2af9d2`, site spec `5f82d00a`, Argus Migrate `13027200`. Run 2026-11-04.

**The Portal 9 line has no defect. The v4 quote add-on and `ArgusMigration` have no exploitable defect; they have five contract-level weaknesses (C1–C5).** Everything else is tooling, keeper, runbook or text (T1–T19).

| What ran | Result |
| --- | --- |
| New tests: 28 forge, 24 keeper, 22 Migrate-tool and about 120 Python, all run on a box; every round-7 item re-checked | all as predicted |
| Round-7 fixes | every item on the round-7 page acted on; three fixes narrower than the defect (T5, T7, T10) |
| AF-123 (round 7, 31 / 31 killed; inputs unchanged since) and AF-130 (re-run at `ca2af9d2`: both images, compose, the api watchdog on) | both done: close the rows |
| Deploy rehearsal at the tag with keeper `ca2af9d2`, plain and native USDC, then 12.11a and 12.11b as Safe transactions | every figure as the runbook records it; generated files byte-identical; both SafeTx hashes equal the tool's (`0x94d557bee896155c8037f948860b1203db23faf9945fa023353cd86f2857694f`, `0x2c657100e46ff65c3d4e736eb10b6679f9e92583083eb9707ef128a6db433599`) |
| Add-on rehearsal: deploy, enable, an M1 Safe price and an M3 WETH route, a launch on each | every step and gas figure as A23; M3 now also proven at the pin |
| Add-on mutation, all five lists | 226 / 228 killed, 2 marked equivalent, 0 survived; one of the two (D4) is killable (T18) |
| The team's suites: add-on unit and fork, Migrate unit, fork and tools, keeper, deploy-config | all green (173, 15, 194, 19, 127 + 12, 881, 569 + 81 + 6 + 18 + 14) |
| Slither 0.11.6 on the add-on and `ArgusMigration` | all 102 detectors ran; nothing real |
| Earlier rounds' tests at the new heads; a 2-hour keeper chaos soak | contract figures identical to rounds 5–7; round-6 keeper fixes hold; soak 3,005 sends on chain = 3,005 proved, 0 duplicates |
| The pack's facts: 847 + 69 + 66 selectors and topics, 29 addresses, nonces, gas, counts, alert keys, config keys | correct, except the items below |

## Contract issues

**Portal 9 line (frozen):** no defect. One design limit to record: **an asset whose main pool is on Uniswap v4 cannot be a quote**; the registry refuses a v4 primary (`ArgusV6QuoteRegistry.sol:356`) and any hooked pool (`:563`), which covers every Argus launch pool. The add-on is the route around it.

**v4 quote add-on**

- **C1. One held sample can weigh 55% of the recorded window (Medium).** After a gap in pokes, one old sample dominates while `consult` passes (`ArgusV6V4PriceRecorder.sol:395-414`; `maxAge` checks only the latest sample). After a 20-minute outage through a 30% fall, the first allowed read is 21.7% high, and that becomes a launch's fixed start price. Fix: raise `minSamples` (15 gives 30%; config only), or record a gap end in the feed and refuse reads inside it (caps it at 25%; moves the add-on's addresses).
- **C2. The Safe feed's 50% limit can be bypassed (Medium, disclosure).** `clearPrice` deletes the baseline, so clear then set moves the price any amount with `overrideUsed = false` (`ArgusV6SafePriceFeed.sol:148-150`, `:158-162`), and 50% steps compound. Fix: either keep a baseline `clearPrice` does not delete, or correct W1 (below).
- **C3. A wrong Safe price keeps serving the bond path.** After `clearPrice`, the stored bond price still serves the latch for 119 blocks and the level for 1,199, and the Safe cannot purge it. Fix by procedure (runbook §6.8 H): to correct, `setPrice(corrected)` plus `refreshBondPrice(Q)` in one batch; to stop, `setPricePools(Q, same spec)` then `clearPrice` in one batch.
- **C4. Named hooks are trusted once and not pinned (Low, Safe-gated).** `setNamedHook` screens only swap return deltas and is checked once at `addFeed` (`:219-224`, `:241-243`); an upgradeable hook keeps its feed, and a hook on a dynamic-fee key can freeze arbitrage at its owner's price. Fix: pin `extcodehash` at naming and re-check in `pokeChecked`; refuse dynamic-fee keys and swap-gating flags.

**ArgusMigration**

- **C5. The launch's dividend share is not checked on chain (Low).** R-5 checks quote and pool id only (`ArgusMigration.sol:541-556`); with about 95% of supply in the contract, any non-zero share strands USDC there. Only a tool check prevents it today. Fix: refuse `dividendShareBps() != 0` in `_launchPoolKey` (Migrate-only change). KAIRO itself has none of the hostile-token behaviours (refund order, rebase, blocklist, lying transfers) that the contract does not handle.

**AF-350 (the question asked of the reviewer)**

- The hook allowlist sidesteps `V4PoolHasHook` safely: the registry never sees a hooked key, and a Portal 9 token's own pool is bound to its TaxHook alone. A launch on Q can never itself get a feed, so circularity is one level deep.
- Circular pricing is real but bounded by the band: under M3, pushing Q's own pool to the band's edge costs only the two taxes on the push (at a $1M Q with 1% / 1% taxes, about $188 for a √2 move, $412 for 2×). The hooked ceiling of 2 is a tooling rule only. Under M1 there is none.
- Portal 7 and 8 hook families could be M3 sources only through a recorder exception keyed by `hook.portal()` with a pinned runtime code hash.

**Warning texts (AF-397) that misdescribe the contracts**

- **W1:** "A single change of more than 50% from the last price set needs an explicit override flag. Clearing the price first, or making several smaller changes, avoids the flag. Every change is recorded on chain." (C2)
- **W3:** the bonded mark uses a price at most 119 blocks old, not 10 minutes (`ArgusV6TaxHook.sol:399`). Write: "For up to about 1 minute after the last successful price read, a launch can still be marked bonded at that price; its bond level can keep using it for up to about 10 minutes." Add: "or its pool's liquidity falls below the floor (this can last about one window after liquidity returns), or the Safe changes the feed's settings or range."
- **W2:** add "The Safe can move this range at any time": the band, the feed's settings and the M1 price are outside `priceSourceHash`.

## Tooling and operations issues

**Before deploy**

- **T1. Name `$AUDIT`.** The deploy tools refuse to run unless the checkout equals the commit in `$AUDIT`. Report §5.3 and runbook row 16 give `8cabeeb58ea7f83f965c696b1e3e92e670c5ac6a`, so every tool refuses current code. There is no external audit (owner ruling, 2026-11-05): these reviews are the audit, and `$AUDIT` is the commit they signed off, `cd2da081a2493f3f76e290d8a9a8801221f89572`. Close AF-48, drop the external-audit gate from row 16, and read "after the external audit" as "after the next review round". Any code change from this page gets a re-test round before mainnet use.
- **T2. Create the Safe as v1.4.1.** `verify_batch.py:324-332` accepts only v1.4.1's MultiSendCallOnly [`0x9641d764fc13c8B624c04430C7356C1C7C8102e2`](https://explorer.arc.io/address/0x9641d764fc13c8B624c04430C7356C1C7C8102e2); a v1.5.0 Safe, which runbook row 1 allows, proposes through [`0xA83c336B20401Af773B6219BA5027174338D1836`](https://explorer.arc.io/address/0xA83c336B20401Af773B6219BA5027174338D1836) and stops the deploy at bundle 1, after the line is bound to that Safe.
- **T3. Correct the AF-334 text before the sign-off.** Since AF-354 the keeper marks a pool without `dexFactories` once its pending reaches the floor (`planner.ts:235`, `:256-271`); the list only adds marking before that. A Uniswap v2 pair's pushed dividends are taken by anyone with `skim`, not lost. Correct 00, 01 and 03.

**Before the keeper cutover**

- **T4. The cutover cannot run as written once Portal 9 is live.** Acceptance C.4 fails on any Portal 9 alert (`p9:twap-guard-missing:XAUM` fires from deploy day, `p9:cto-inactive` routinely; `store.ts:81`, `:141-142`), and rollback step 1 (`send: false`) also stops Portal 9 cranks and the add-on feed (`send-control.ts:43-44`). Exempt `p9:*`, `c9:*` and add-on keys from C.4; roll back with `modules.p6p7` and `modules.p8` off, `send` on.
- **T5. The Portal 8 "stoppable" signal can be wrong.** When every due Portal 8 duty fails simulation, `plan.errors` is never read (`p8/operations.ts:69-73`, `crank.ts:295-310`), so the preflight can say stop the old keeper while nothing was sent. Treat non-empty `plan.errors` as a stall. Run the Portal 8 cutover tests on real Portal 8 state before the cutover (not run this round).

**Keeper**

- **T6. Sample-time pushes own the recorded price (Medium).** The keeper's next sample time is public, so a push one block before its read is held for a whole spacing; 20 pushes own a 600 s window, and a 5% move on a WETH-sized pool costs about $312 against the design's $1,691. Fix in the keeper: sample a reference a short push cannot move (the median tick over the last several blocks).
- **T7. The holder rescan never recovers a lost holder on a live chain.** It runs only with `holders.json` `p9: true` (`holder.ts:70`, `:127`; the example has `false`), and then stalls: it moves on only when `next > cursor` (`holders/rescan.ts:40`) while the cursor advances every tick. On a fork at one block a second, a deleted holder was not restored in 360 s; with the chain stopped, after 30 s. Bound each launch's walk by the cursor seen when it began; run the rescan in the crank when it owns Portal 9 dividends.
- **T8. Smaller:** `p9:unmarkable-pool` never resolves once someone else marks the pool or its pending drops below the floor, and it blocks non-pool smart wallets that answer `factory()`; `ar5.ts` misses the blocked-address revert inside v4's `WrappedError`; nothing simulates `refreshBondPrice`; a revoked quote's critical never resolves (`monitor-runner.ts:88-96`); `skip-run` clears only on a proved send; 03 §4.2 misses three startup refusals (deadline ≥ timeout, lease ≥ 2 × deadline, keystores need send URLs).

**Deploy and add-on tools**

- **T9. "Never on deploy day" is not enforced for the add-on.** The gate reads only `nonce() >= 15` and launches unpaused; `priceVenues(0x7F83235643181E440433400a027618Cd50879751)` is never read and `addon-deploy` gates only on stage B. Confirmed on both rehearsal forks: with a Safe Reject at nonce 14 in place of 12.11b, all seven add-on steps passed `verify --rpc-url` and executed. Read the venue on chain and require a recorded 12.13 sign-off.
- **T10. The post-deploy config pin covers address and decimals only** (`arc_constants.py:308-328`): a temp config with `minCrankRaw` × 1,000 and a 1,000,000 s window passes every tool check.
- **T11. The add-on scan and verify bind too little.** The scan never compares the Safe's price or expiry with the config (`eventscan.py:570-575`); `verify` does not recompute the add-on's predicted addresses (`verify_batch.py:1182-1195`) or check the canary manifest's chain, Safe and hash (`:488-496`); four §6.8 commands cannot run as written.
- **T12. Smaller:** the official host is matched by URL, not host (`rpc.py:156`); the 12.11a/b hash tool trusts the manifest's factory (`portal9-deploy:1261-1293`); rule (c) still under-reads a rebalanced position (`measure.py:640-660`); `check --after addon` does not check routes.

**Migrate tools (before the KAIRO run)**

- **T13. The proof tools leave a relay to the paid node running.** `scripts/relay-process.ts:16`, `:21` stop the relay with `child.kill()` on `npx` only; the relay stays alive, unowned, listening on loopback with `ARC_RPC_URL` in its environment, and `prove:own-launch` did not exit in two runs. Start node with the tsx loader directly, or kill the process group.
- **T14. `openDeposits` is irreversible and unchecked.** It fixes the root, snapshot block and URI for good; no tool builds or checks it, and PRD §5 step 3 names Potato, though only the Safe can call it. Add an `open-check` tool; until then make Q11 a gate.
- **T15. M1.7 as ruled, plus:** the snapshot's supply check misses dropped or repeated logs; `sell-floor` signs a sale with no deadline; about 17.3M KAIRO in other LP ranges of [`0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db`](https://explorer.arc.io/address/0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db) is outside the snapshot; both tool folders pin viem 2.57.14, committed a day after its release (pin a version at least 7 days old).

**Site, tests and documents**

- **T16. Arc USDC refuses a blocklisted recipient with `Error("Blocked address")`**, wrapped by v4 as `WrappedError` (`0x90bfb865`), not FiatToken's text (01 §6.4, the site decoder).
- **T17. The deploy key also signs the add-on deploy** (4 transactions, 3,674,598 gas): keep it funded after deploy day.
- **T18. Tests and records:** the add-on mutant D4 is marked equivalent but a test kills it; the mutation summary predates mutants D12–D23 (228, not 216); `test_remeasure.py:519-521` puts the RPC URL on anvil's command line; Migrate: `ARC_PORTAL` breaks `DeployScript.t.sol:74`, `:189-192`, durations are in seconds, `cancelStale` opens to anyone on day 44.
- **T19. Full addresses** where the pack shortens them: [`0x7F83235643181E440433400a027618Cd50879751`](https://explorer.arc.io/address/0x7F83235643181E440433400a027618Cd50879751), [`0x6f57b4c22155cef09f17184c954f227ff0493742`](https://explorer.arc.io/address/0x6f57b4c22155cef09f17184c954f227ff0493742), [`0x000000000000000000000000000000000000dEaD`](https://explorer.arc.io/address/0x000000000000000000000000000000000000dEaD), [`0x3600000000000000000000000000000000000000`](https://explorer.arc.io/address/0x3600000000000000000000000000000000000000), [`0xfffffffffffffffffffffffffffffffffffffffe`](https://explorer.arc.io/address/0xfffffffffffffffffffffffffffffffffffffffe), [`0x50B1E69522704f0cec1b0Bf3f41D0e9a9DF1E916`](https://explorer.arc.io/address/0x50B1E69522704f0cec1b0Bf3f41D0e9a9DF1E916).