# Portal 9 R18/GK15 local integration rehearsal — 2026-10-06

Scope: a fresh loopback Anvil fork of Arc chain 5042, pinned at block 23,926,200. The complete `tools/portal9-rehearsal all` command exited 0. This is local integration evidence, not a live deployment or PRD acceptance.

The measured population was **7 canary launches**: five single-quote launches and two baskets. The rehearsal's on-chain canary status reported `PORTAL9_CANARY_CONVERGED 7/7` after 100 mined blocks. The production keeper driver discovered all 7, ran 30 bounded passes, and recorded one included, proved receipt per launch for each of `crankBuy`, `crankLiquidity`, `pushTreasury`, `claimDividendsFor`, and `claimCreatorLeg`. The machine-readable report is [portal9-keeper-rehearsal.anvil.json](portal9-keeper-rehearsal.anvil.json); its `completed` field is true and its `liveDeploymentAcceptance` field is false.

The canonical Safe 1.4.1 proxy executed configuration as one MultiSend transaction (nonce 1), baskets as one (nonce 2), and signer setup at nonce 3. Seven launch batches consumed nonces 4–10; trader funding, creator claims, and final unpause used nonces 11–13. The read-only configuration checker passed. Each launch batch left the Safe's relevant token allowance at zero. The rehearsal performed CTO and recovery `eth_call` dry-runs for all seven launches and observed that the Safe remained creator of record.

Limitations: this run used `MockLockVault`, a local Arc USDC runtime stand-in, impersonated test owners and holders, and local Anvil balance funding. It did not exercise the actual lock/vault interface, hosted signer or monitor infrastructure, a seven-day keeper run, production RPC, external audit, or a live deployment. Identity recovery/CTO lifecycle and hosted restart remain explicitly unproved in the keeper report.

The raw run files, including generated configuration, Safe bundles, the local journal, and stdout, are archived in the local `outputs/argus/R18_LOCAL_EVIDENCE_2026-10-06_FINAL/` directory. Generated local addresses and transaction bundles are deliberately excluded from this PR because a fresh rehearsal regenerates them.
