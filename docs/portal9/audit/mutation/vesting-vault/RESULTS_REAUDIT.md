# Re-audit window (session (ai), 2026-10-13): mutation results

Sources at `618640bb` (Part 3, the re-audit's tooling fixes); the tests strengthened after the first `pymutate` run
are in the commit that adds this file. **No `src/` change in this window** (RA-C-1 STOPPED), so the hook's and the
Zap's lists were not re-run (nothing they cover changed), and there is no "reserve back to 204,000" mutant: 204,000 is
the reserve.

## forge lists (`tools/mutate/mutate.py`, each mutant alone, `--jobs 1`)

- **New:** `ra-t5-stageb` (SB1), `ra-t5-portalstage` (WM1), `ra-t5-prewire-run` (PR1–PR4), `ra-t5-rehearsal-fetch`
  (RF1–RF4), `ra-t5-canary` (DL1–DL3, OL1), `ra-t5-vault` (RM1), `ra-t5-vault-handler` (FZ1): **16 / 16 KILLED**.
- **Re-run (their files' functions changed in Part 3):** `canary-devlock` 12 / 12, `deploygates-r2-rehearsal` 10 / 10,
  `deploygates-r2-standins` 2 / 2, `prewire-check` 5 / 5, `deploygates-predictportal` E2 1 / 1, `deploygates` G14, G20,
  G37 (the three in `_requireReady`) 3 / 3.
- **49 mutants, 49 KILLED**, no survivor, no equivalent. Max RSS 7.21 GB (the IA3DeployChecks lists).

| Target | Contract | Generated | Killed | Survived | Equivalent | Stillborn | Score |
|---|---|---|---|---|---|---|---|
| canary-devlock | Audit round 2 R2-T-2 (2026-10-13): CanaryPortal9Status's dev-lock rule (script/CanaryPortal9.s.sol `_devLockIn`): the EURC canary's lock is the one the Portal deposited in the launch block, with the canary's schedule. One mutant per guard. | 12 | 12 | 0 | 0 | 0 | 12/12 |
| deploygates-r2-rehearsal | Audit round 2 R2-T-8 (2026-10-13): the rehearsal rule in script/Portal9DeployBase.sol (`_rehearsalNodeProblem`, `_isLoopbackRpc`, `_blockhashProbe`, `_requireLocalRehearsal`). One mutant per guard; killed by the no-fork RehearsalGuard suite. | 10 | 10 | 0 | 0 | 0 | 10/10 |
| ra-t5-canary | Re-audit RA-T-5 (2026-10-13): `_devLockOf`'s RPC half (the hook's launch block and time, the vault's logs) and `_otherLocksOf`'s token filter. Killed by CanaryDevLock. | 4 | 4 | 0 | 0 | 0 | 4/4 |
| ra-t5-portalstage | Re-audit RA-T-5 (2026-10-13): `_withoutMetadata`'s malformed-tail refusal. Killed by StageBPreWireGates. | 1 | 1 | 0 | 0 | 0 | 1/1 |
| ra-t5-prewire-run | Re-audit RA-T-5 / RA-T-11 (2026-10-13): `CheckPortal9PreWire.run()`'s checks (`_runPreWire`) and its expected Safe nonce. Killed by StageBPreWireGates. | 4 | 4 | 0 | 0 | 0 | 4/4 |
| ra-t5-rehearsal-fetch | Re-audit RA-T-5 (2026-10-13): `_localRehearsalProblem`'s fetch path (the version decode, the probe's eth_call, the node hash). Killed by RehearsalGuard's fetch harness. | 4 | 4 | 0 | 0 | 0 | 4/4 |
| ra-t5-stageb | Re-audit RA-T-5 (2026-10-13): stage B's own call of the vault check (`DeployPortal9Portal._beforeBroadcast`). Killed by the no-fork StageBPreWireGates suite. | 1 | 1 | 0 | 0 | 0 | 1/1 |
| ra-t5-vault-handler | Re-audit RA-T-5 (2026-10-13): the adversarial campaign's freezable class is exercised and asserted (`frozenRefusals`). FZ1 never freezes the token: the campaign alone still passes; the fixed run (`test_RA_T_5_theAdversarialPathsRun`) does not. | 1 | 1 | 0 | 0 | 0 | 1/1 |
| ra-t5-vault | Re-audit RA-T-5 (2026-10-13): V-4 for `releaseMany` from measured balances. RM1 leaks one unit per batch to the caller: the old handler credited `releasable`, so only the measured per-token debit catches it. Killed by the vault invariant suite. | 1 | 1 | 0 | 0 | 0 | 1/1 |

## canary-devlock: Audit round 2 R2-T-2 (2026-10-13): CanaryPortal9Status's dev-lock rule (script/CanaryPortal9.s.sol `_devLockIn`): the EURC canary's lock is the one the Portal deposited in the launch block, with the canary's schedule. One mutant per guard.

Test set: `test/deploy/CanaryDevLock.t.sol`

| ID | Mutant | Verdict | Killed by (first failing tests) |
|---|---|---|---|
| CD1 | R2-T-2: the depositor is not read (a stranger's lock of the canary token for the Safe counts) (`CanaryPortal9.s.sol`) | KILLED | `test_R2_T_2_aPerfectForgeryInTheSameBlockChangesNothing`, `test_R2_T_2_manyPlantedLocksChangeNothing`, `test_R2_T_2_noPortalDepositedLockIsRefused`, `test_R2_T_2_strangerLockAfterTheDevLockChangesNothing`, `test_RA_T_5_devLockOfReadsTheHooksLaunchBlockAndTime` |
| CD2 | R2-T-2: two Portal-deposited locks admitted (the last one is taken) (`CanaryPortal9.s.sol`) | KILLED | `test_R2_T_2_twoPortalDepositedLocksAreRefused` |
| CD3 | R2-T-2: a Locked log from another emitter than the vault counts (`CanaryPortal9.s.sol`) | KILLED | `test_R2_T_2_onlyTheVaultsLiveLogsCount` |
| CD4 | R2-T-2: a removed (reorged-out) log counts (`CanaryPortal9.s.sol`) | KILLED | `test_R2_T_2_onlyTheVaultsLiveLogsCount` |
| CD5 | R2-T-2: a log with too few topics is not skipped (`CanaryPortal9.s.sol`) | KILLED | `test_R2_T_2_onlyTheVaultsLiveLogsCount` |
| CD6 | R2-T-2: another vault event (not Locked) counts (`CanaryPortal9.s.sol`) | KILLED | `test_R2_T_2_onlyTheVaultsLiveLogsCount` |
| CD7 | R2-T-2: a Portal-deposited lock of another token counts (`CanaryPortal9.s.sol`) | KILLED | `test_R2_T_2_tokenAndBeneficiaryAreMatched` |
| CD8 | R2-T-2: a Portal-deposited lock for another beneficiary counts (`CanaryPortal9.s.sol`) | KILLED | `test_R2_T_2_tokenAndBeneficiaryAreMatched` |
| CD9 | R2-T-2: the lock's lockedAt is not the launch's time (`CanaryPortal9.s.sol`) | KILLED | `test_R2_T_2_thePortalLockMustCarryTheCanarySchedule` |
| CD10 | R2-T-2: the first tranche (firstUnlock = lockedAt + 1 day) is not checked (`CanaryPortal9.s.sol`) | KILLED | `test_R2_T_2_thePortalLockMustCarryTheCanarySchedule` |
| CD11 | R2-T-2: the interval is not checked (`CanaryPortal9.s.sol`) | KILLED | `test_R2_T_2_thePortalLockMustCarryTheCanarySchedule` |
| CD12 | R2-T-2: the tranche count is not checked (`CanaryPortal9.s.sol`) | KILLED | `test_R2_T_2_thePortalLockMustCarryTheCanarySchedule` |

## deploygates-r2-rehearsal: Audit round 2 R2-T-8 (2026-10-13): the rehearsal rule in script/Portal9DeployBase.sol (`_rehearsalNodeProblem`, `_isLoopbackRpc`, `_blockhashProbe`, `_requireLocalRehearsal`). One mutant per guard; killed by the no-fork RehearsalGuard suite.

Test set: `test/deploy/RehearsalGuard.t.sol`

| ID | Mutant | Verdict | Killed by (first failing tests) |
|---|---|---|---|
| RG1 | R2-T-8: a non-loopback REHEARSAL_RPC is not refused (`Portal9DeployBase.sol`) | KILLED | `test_R2_T_8_noRehearsalRpcIsRefused`, `test_R2_T_8_theRuleAcceptsOnlyAVerifiedLocalAnvil`, `test_RA_T_5_theFetchPathReadsTheNodeAndTiesItsHash` |
| RG2 | R2-T-8: a node that is not anvil is not refused (`Portal9DeployBase.sol`) | KILLED | `test_R2_T_8_theRuleAcceptsOnlyAVerifiedLocalAnvil`, `test_RA_T_5_theFetchPathReadsTheNodeAndTiesItsHash` |
| RG3 | R2-T-8: the block-hash tie (both endpoints see the same chain) is not checked (`Portal9DeployBase.sol`) | KILLED | `test_R2_T_8_theRuleAcceptsOnlyAVerifiedLocalAnvil`, `test_RA_T_5_theFetchPathReadsTheNodeAndTiesItsHash` |
| RG4 | R2-T-8: an unread fork hash (zero) ties to an unread node hash (`Portal9DeployBase.sol`) | KILLED | `test_R2_T_8_theRuleAcceptsOnlyAVerifiedLocalAnvil` |
| RG5 | R2-T-8: the http://127.0.0.1: prefix is not compared (`Portal9DeployBase.sol`) | KILLED | `test_R2_T_8_loopbackIsTheRehearsalsPattern` |
| RG6 | R2-T-8: a non-digit port is accepted (`Portal9DeployBase.sol`) | KILLED | `test_R2_T_8_loopbackIsTheRehearsalsPattern` |
| RG7 | R2-T-8: an empty port is accepted (`Portal9DeployBase.sol`) | KILLED | `test_R2_T_8_loopbackIsTheRehearsalsPattern` |
| RG8 | R2-T-8: the rehearsal pattern's trailing slash is refused (`Portal9DeployBase.sol`) | KILLED | `test_R2_T_8_loopbackIsTheRehearsalsPattern`, `test_R2_T_8_theRuleAcceptsOnlyAVerifiedLocalAnvil` |
| RG9 | R2-T-8: the probe returns the block number, not its hash (`Portal9DeployBase.sol`) | KILLED | `test_R2_T_8_theProbeReturnsTheBlockHash` |
| RG10 | R2-T-8: the rule's problem is not enforced (`Portal9DeployBase.sol`) | KILLED | `test_R2_T_8_noRehearsalRpcIsRefused` |

## ra-t5-canary: Re-audit RA-T-5 (2026-10-13): `_devLockOf`'s RPC half (the hook's launch block and time, the vault's logs) and `_otherLocksOf`'s token filter. Killed by CanaryDevLock.

Test set: `test/deploy/CanaryDevLock.t.sol`

| ID | Mutant | Verdict | Killed by (first failing tests) |
|---|---|---|---|
| DL1 | RA-T-5: the logs are read from the block after the launch (`CanaryPortal9.s.sol`) | KILLED | `test_RA_T_5_devLockOfReadsTheHooksLaunchBlockAndTime` |
| DL2 | RA-T-5: the logs are read from the Portal, not the vault (`CanaryPortal9.s.sol`) | KILLED | `test_RA_T_5_devLockOfReadsTheHooksLaunchBlockAndTime` |
| DL3 | RA-T-5: the schedule is checked against now, not the launch's time (`CanaryPortal9.s.sol`) | KILLED | `test_RA_T_5_devLockOfReadsTheHooksLaunchBlockAndTime` |
| OL1 | RA-T-5: _otherLocksOf counts the Safe's locks of every token (`CanaryPortal9.s.sol`) | KILLED | `test_RA_T_5_otherLocksOfCountsOnlyTheCanaryToken` |

## ra-t5-portalstage: Re-audit RA-T-5 (2026-10-13): `_withoutMetadata`'s malformed-tail refusal. Killed by StageBPreWireGates.

Test set: `test/deploy/StageBPreWireGates.t.sol`

| ID | Mutant | Verdict | Killed by (first failing tests) |
|---|---|---|---|
| WM1 | RA-T-5: a CBOR length word longer than the code is not refused (`Portal9PortalStage.sol`) | KILLED | `test_RA_T_5_withoutMetadataRefusesAMalformedTail` |

## ra-t5-prewire-run: Re-audit RA-T-5 / RA-T-11 (2026-10-13): `CheckPortal9PreWire.run()`'s checks (`_runPreWire`) and its expected Safe nonce. Killed by StageBPreWireGates.

Test set: `test/deploy/StageBPreWireGates.t.sol`

| ID | Mutant | Verdict | Killed by (first failing tests) |
|---|---|---|---|
| PR1 | RA-T-5: the pre-wire run does not check the config's readiness (`CheckPortal9.s.sol`) | KILLED | `test_RA_T_5_preWireRunChecksReadinessThenThePredictedFile` |
| PR2 | RA-T-5: the pre-wire run does not check the predicted file is this config's (`CheckPortal9.s.sol`) | KILLED | `test_RA_T_5_preWireRunChecksReadinessThenThePredictedFile` |
| PR3 | RA-T-5: the pre-wire run reports no mismatch whatever the check found (`CheckPortal9.s.sol`) | KILLED | `test_RA_T_5_preWireRunChecksReadinessThenThePredictedFile` |
| PR4 | RA-T-11: the pre-wire check ignores PORTAL9_SAFE_NONCE (pinned to 0) (`CheckPortal9.s.sol`) | KILLED | `test_RA_T_11_preWireTakesTheExpectedSafeNonce` |

## ra-t5-rehearsal-fetch: Re-audit RA-T-5 (2026-10-13): `_localRehearsalProblem`'s fetch path (the version decode, the probe's eth_call, the node hash). Killed by RehearsalGuard's fetch harness.

Test set: `test/deploy/RehearsalGuard.t.sol`

| ID | Mutant | Verdict | Killed by (first failing tests) |
|---|---|---|---|
| RF1 | RA-T-5: the node's hash is taken to be the fork's (the tie never fails) (`Portal9DeployBase.sol`) | KILLED | `test_RA_T_5_theFetchPathReadsTheNodeAndTiesItsHash` |
| RF2 | RA-T-5: any 32-plus-byte answer ties (a long answer's first word is read) (`Portal9DeployBase.sol`) | KILLED | `test_RA_T_5_theFetchPathReadsTheNodeAndTiesItsHash` |
| RF3 | RA-T-5: the node's version is not decoded (always anvil) (`Portal9DeployBase.sol`) | KILLED | `test_RA_T_5_theFetchPathReadsTheNodeAndTiesItsHash` |
| RF4 | RA-T-5: the probe is run at the pending block, not the latest (`Portal9DeployBase.sol`) | KILLED | `test_RA_T_5_theFetchPathReadsTheNodeAndTiesItsHash` |

## ra-t5-stageb: Re-audit RA-T-5 (2026-10-13): stage B's own call of the vault check (`DeployPortal9Portal._beforeBroadcast`). Killed by the no-fork StageBPreWireGates suite.

Test set: `test/deploy/StageBPreWireGates.t.sol`

| ID | Mutant | Verdict | Killed by (first failing tests) |
|---|---|---|---|
| SB1 | RA-T-5: stage B broadcasts without its vault check (the call site removed) (`DeployPortal9Portal.s.sol`) | KILLED | `test_RA_T_5_stageBRefusesAnotherVaultBeforeBroadcasting` |

## ra-t5-vault-handler: Re-audit RA-T-5 (2026-10-13): the adversarial campaign's freezable class is exercised and asserted (`frozenRefusals`). FZ1 never freezes the token: the campaign alone still passes; the fixed run (`test_RA_T_5_theAdversarialPathsRun`) does not.

Test set: `test/vault/ArgusV6VestingVaultInvariant.t.sol`

| ID | Mutant | Verdict | Killed by (first failing tests) |
|---|---|---|---|
| FZ1 | RA-T-5: the freezable token is never frozen (its refusals never happen) (`ArgusV6VestingVaultInvariant.t.sol`) | KILLED | `test_RA_T_5_theAdversarialPathsRun` |

## ra-t5-vault: Re-audit RA-T-5 (2026-10-13): V-4 for `releaseMany` from measured balances. RM1 leaks one unit per batch to the caller: the old handler credited `releasable`, so only the measured per-token debit catches it. Killed by the vault invariant suite.

Test set: `test/vault/ArgusV6VestingVaultInvariant.t.sol`

| ID | Mutant | Verdict | Killed by (first failing tests) |
|---|---|---|---|
| RM1 | RA-T-5: releaseMany leaks one unit of the first lock's token to the caller (`ArgusV6VestingVault.sol`) | KILLED | `invariant_R2_C_3_adversarialTokensKeepV1toV4`, `invariant_V1_V3_V4_locksAndTotalsAgree`, `invariant_V2_lockedNeverExceedsBalance`, `test_RA_T_5_theAdversarialPathsRun` |

| Target | Contract | Generated | Killed | Survived | Equivalent | Stillborn | Score |
|---|---|---|---|---|---|---|---|
| deploygates-predictportal | (j) review round 1 M1: the Arc pins at an offline entry point (script/DeployPortal9Portal.s.sol) | 1 | 1 | 0 | 0 | 0 | 1/1 |

## deploygates-predictportal: (j) review round 1 M1: the Arc pins at an offline entry point (script/DeployPortal9Portal.s.sol)

Test set: `test/ia/IA3DeployChecks.t.sol`

| ID | Mutant | Verdict | Killed by (first failing tests) |
|---|---|---|---|
| E2 | (j) the offline entry point skips _requireArcPins (`DeployPortal9Portal.s.sol`) | KILLED | `test_IAM2_refusesANullSafeCreationTxWhereverTheSafeIsSet` |

| Target | Contract | Generated | Killed | Survived | Equivalent | Stillborn | Score |
|---|---|---|---|---|---|---|---|
| deploygates-r2-standins | Audit round 2 R2-T-8 (2026-10-13): `_standIns` no longer skips DEPLOY-15 / DEPLOY-12 by itself (script/Portal9DeployBase.sol `_requireApprovedConfig`, `_requireProductionRun`). Killed by the Arc-fork gate suite. | 2 | 2 | 0 | 0 | 0 | 2/2 |

## deploygates-r2-standins: Audit round 2 R2-T-8 (2026-10-13): `_standIns` no longer skips DEPLOY-15 / DEPLOY-12 by itself (script/Portal9DeployBase.sol `_requireApprovedConfig`, `_requireProductionRun`). Killed by the Arc-fork gate suite.

Test set: `test/deploy/fork/ToolingD1GateFork.t.sol`

| ID | Mutant | Verdict | Killed by (first failing tests) |
|---|---|---|---|
| SI1 | R2-T-8: `_standIns` alone skips the DEPLOY-15 approval again (`Portal9DeployBase.sol`) | KILLED | `test_DEPLOY12_productionRunRefusesOverridesAndStandIns` |
| SI2 | R2-T-8: `_standIns` alone skips DEPLOY-12's production rules (`Portal9DeployBase.sol`) | KILLED | `test_DEPLOY12_productionRunRefusesOverridesAndStandIns` |

| Target | Contract | Generated | Killed | Survived | Equivalent | Stillborn | Score |
|---|---|---|---|---|---|---|---|
| prewire-check | Audit round 2 R2-T-3 (2026-10-13): the plain build's pre-wire check (script/CheckPortal9.s.sol `_preWire`, `_checkVaultCode`). Killed by the heavy deploy-scripts fork file. | 5 | 5 | 0 | 0 | 0 | 5/5 |

## prewire-check: Audit round 2 R2-T-3 (2026-10-13): the plain build's pre-wire check (script/CheckPortal9.s.sol `_preWire`, `_checkVaultCode`). Killed by the heavy deploy-scripts fork file.

Test set: `test/deploy/fork/ArgusV6DeployScripts.t.sol`

| ID | Mutant | Verdict | Killed by (first failing tests) |
|---|---|---|---|
| PW1 | R2-T-3: the predicted file's line is not compared with this build's prediction (`CheckPortal9.s.sol`) | KILLED | `test_deployScripts_preWireRefusesATamperedPredictedLine` |
| PW2 | R2-T-3: a predicted line address without code passes (`CheckPortal9.s.sol`) | KILLED | `test_deployScripts_preWireRefusesATamperedPredictedLine` |
| PW3 | R2-T-3: the vault's DEPLOY-16 pins are not checked before the wire (`CheckPortal9.s.sol`) | KILLED | `test_deployScripts_preWireRefusesATamperedPredictedLine` |
| PW4 | DEPLOY-16 / R2-T-3: the vault's runtime code hash is not compared (`CheckPortal9.s.sol`) | KILLED | `test_deployScripts_checkerPinsTheVestingVault`, `test_deployScripts_preWireRefusesATamperedPredictedLine` |
| PW5 | DEPLOY-16 / R2-T-3: the vault's sweeper is not compared (`CheckPortal9.s.sol`) | KILLED | `test_deployScripts_checkerPinsTheVestingVault`, `test_deployScripts_preWireRefusesATamperedPredictedLine` |

| Target | Contract | Generated | Killed | Survived | Equivalent | Stillborn | Score |
|---|---|---|---|---|---|---|---|
| deploygates | Deploy gates (script/Portal9DeployBase.sol): _requireReady / _requireNonNull / _safeChecks / _addr. Pre-handoff review 2026-10-06 (h). (j) M's ruling 1: G21-G39, the Arc pins (_requireArcPins); G40-G62, the measured pins (_requireMeasuredPins, review round 2); G63, the bundle's predicted-line check. | 3 | 3 | 0 | 0 | 0 | 3/3 |

## deploygates: Deploy gates (script/Portal9DeployBase.sol): _requireReady / _requireNonNull / _safeChecks / _addr. Pre-handoff review 2026-10-06 (h). (j) M's ruling 1: G21-G39, the Arc pins (_requireArcPins); G40-G62, the measured pins (_requireMeasuredPins, review round 2); G63, the bundle's predicted-line check.

Test set: `test/ia/IA3DeployChecks.t.sol`

| ID | Mutant | Verdict | Killed by (first failing tests) |
|---|---|---|---|
| G14 | _requireReady: chain id unchecked (`Portal9DeployBase.sol`) | KILLED | `test_PH_gateRefusesWrongChainSafeRolesAndCodelessSafe` |
| G20 | _requireReady: a Safe with no code admitted (`Portal9DeployBase.sol`) | KILLED | `test_PH_gateRefusesWrongChainSafeRolesAndCodelessSafe` |
| G37 | (j) _requireReady never calls the Arc pins (`Portal9DeployBase.sol`) | KILLED | `test_J_gateRefusesANonCanonicalHandlerRow`, `test_J_gateRefusesANonCanonicalProxyRow`, `test_J_gateRefusesANonCanonicalSingletonRow`, `test_J_gateRefusesAnotherArgusFeeOnTransferException`, `test_J_gateRefusesAnotherChainId`, `test_J_gateRefusesAnotherCreate2Deployer` |

## Python lists (`tools/mutate/pymutate.py`, the full run)

New lists: `deploytools-ra` (54: every RA-T-2 argument rule, RA-T-3, RA-T-6, RA-T-9, RA-T-10, RA-T-11, RA-T-5's
Python gaps) and `eventscan-ra` (2). The full run, every list: **218 generated, 206 KILLED, 6 SURVIVED, 4 TIMEOUT, 2
EQUIVALENT** (D13, F21, as listed).
- **Survivors (6), each closed with a test (tests only):**
  - R2D1–R2D3 (R2-T-4's `is_loopback`): RA-T-3 made `endpoint_allowed` refuse every loopback by default, so
    R2-T-4's negative cases passed trivially. They are now checked with `rehearsal=True` and on `is_loopback` itself.
  - RC4, RC19, RC20: a canary whose launch names another quote, one sent through `launchWithPermit`, and one with a
    second Portal call.
- **Timeouts (4: RL1, RL2, RL4, RL6):** under each mutant a test reached a real loopback request and the RPC client's
  backoff. Those tests now refuse every request at once, so a mutant fails them in seconds.
- **Re-run alone:** **10 / 10 KILLED**. Final: **216 KILLED, 2 EQUIVALENT, 0 survivors, 0 timeouts.**

| ID | Verdict | Time | Mutant | Killed by |
|---|---|---|---|---|
| I1 | KILLED | 47.6 s | L11: a FIXED infrastructure address (router, PoolManager, USDC...) is not compared | test_L11_another_router_pool_manager_or_usdc_is_refused (test_portal9_deploy.KnownArc.test_L11_another_router_pool_manager_or_usdc_is_refused) |
| I2 | KILLED | 48.2 s | L11: the canary script's PERMIT2 is not compared | test_a_different_permit2_in_the_script_or_no_script_is_refused (test_arc_constants.Configs.test_a_different_permit2_in_the_script_or_no_script_is_refused) |
| I3 | KILLED | 47.3 s | L11: a quote token address is not compared | test_L11_another_router_pool_manager_or_usdc_is_refused (test_portal9_deploy.KnownArc.test_L11_another_router_pool_manager_or_usdc_is_refused) |
| I4 | KILLED | 47.2 s | L11: a TWAP price pool address is not compared | test_L11_each_infrastructure_address_is_pinned (test_preflight.PreHandoffI.test_L11_each_infrastructure_address_is_pinned) |
| I5 | KILLED | 47.0 s | L11: a v4 pool id is not compared | test_a_v4_route_pins_its_pool_id (test_arc_constants.Configs.test_a_v4_route_pins_its_pool_id) |
| I6 | KILLED | 47.4 s | L11: a price pool's factory is not compared | test_L11_each_infrastructure_address_is_pinned (test_preflight.PreHandoffI.test_L11_each_infrastructure_address_is_pinned) |
| I7 | KILLED | 47.0 s | L11: a priceVenues factory is not compared | test_L11_each_infrastructure_address_is_pinned (test_preflight.PreHandoffI.test_L11_each_infrastructure_address_is_pinned) |
| I8 | KILLED | 47.3 s | L11: a line.dexFactories factory is not compared | test_L11_each_infrastructure_address_is_pinned (test_preflight.PreHandoffI.test_L11_each_infrastructure_address_is_pinned) |
| I9 | KILLED | 47.5 s | L11: an unknown quote symbol is admitted | test_an_unknown_quote_a_missing_pool_or_venue_is_refused (test_arc_constants.Configs.test_an_unknown_quote_a_missing_pool_or_venue_is_refused) |
| I10 | KILLED | 47.0 s | L11: the known-value compare becomes case-sensitive (a lowercase spelling of the right address is refused) | test_L11_a_case_change_of_a_known_value_is_not_a_mismatch (test_preflight.PreHandoffI.test_L11_a_case_change_of_a_known_value_is_not_a_mismatch) |
| I11 | KILLED | 45.4 s | L13: a mixed-case address with a bad checksum is admitted | test_L13_a_bad_checksum_is_refused (test_portal9_deploy.KnownArc.test_L13_a_bad_checksum_is_refused) |
| I12 | KILLED | 48.3 s | L13: the EIP-55 nibble threshold is off by one | test_L11_a_case_change_of_a_known_value_is_not_a_mismatch (test_preflight.PreHandoffI.test_L11_a_case_change_of_a_known_value_is_not_a_mismatch) |
| I13 | KILLED | 47.1 s | L13: an all-uppercase address is treated as a bad checksum, not a note | test_L11_committed_and_rehearsal_configs_pass (test_portal9_deploy.KnownArc.test_L11_committed_and_rehearsal_configs_pass) |
| I14 | KILLED | 47.1 s | L11: the preflight does not run the known-value checks | test_L11_each_infrastructure_address_is_pinned (test_preflight.PreHandoffI.test_L11_each_infrastructure_address_is_pinned) |
| I15 | KILLED | 46.8 s | L13: the preflight does not run the EIP-55 check | test_L13_a_mistyped_mixed_case_address_is_refused (test_preflight.PreHandoffI.test_L13_a_mistyped_mixed_case_address_is_refused) |
| I16 | KILLED | 47.2 s | L14: keeper / canaryTrader = deployer admitted | test_L14_keeper_or_canary_trader_as_the_deploy_key_is_refused (test_preflight.PreHandoffI.test_L14_keeper_or_canary_trader_as_the_deploy_key_is_refused) |
| I17 | KILLED | 47.4 s | L15: a headCheck that does not hold is admitted | test_L15_head_check_that_does_not_hold_is_refused (test_preflight.PreHandoffI.test_L15_head_check_that_does_not_hold_is_refused) |
| I18 | KILLED | 47.3 s | L15: a truthy non-true proposedValuesHold ("true", 1) is admitted | test_L15_head_check_that_does_not_hold_is_refused (test_preflight.PreHandoffI.test_L15_head_check_that_does_not_hold_is_refused) |
| I19 | KILLED | 47.3 s | L15: a pin AT the head is refused (off by one) | test_L15_measured_at_block_above_the_head_is_refused (test_preflight.PreHandoffI.test_L15_measured_at_block_above_the_head_is_refused) |
| I20 | KILLED | 47.4 s | L15: no head answer is a silent skip | test_L15_measured_at_block_above_the_head_is_refused (test_preflight.PreHandoffI.test_L15_measured_at_block_above_the_head_is_refused) |
| I21 | KILLED | 47.1 s | L20: short / octal loopback forms (127.1) admitted | test_L12_production_rpc_must_be_remote_arc (test_portal9_deploy.KnownArc.test_L12_production_rpc_must_be_remote_arc) |
| I22 | KILLED | 47.6 s | L11/L13: the tool's known-value refusal does not exit | test_L11_another_router_pool_manager_or_usdc_is_refused (test_portal9_deploy.KnownArc.test_L11_another_router_pool_manager_or_usdc_is_refused) |
| I23 | KILLED | 47.2 s | L11/L13: main() does not run the known-value gate | test_N4_main_runs_both_gates_before_the_subcommand (test_portal9_deploy.Wiring.test_N4_main_runs_both_gates_before_the_subcommand) |
| I24 | KILLED | 47.5 s | L12: main() does not run the RPC gate | test_N4_main_runs_both_gates_before_the_subcommand (test_portal9_deploy.Wiring.test_N4_main_runs_both_gates_before_the_subcommand) |
| I25 | KILLED | 47.3 s | L12: the production config is exempted too | test_L12_messages_never_show_the_endpoints_path_or_key (test_portal9_deploy.KnownArc.test_L12_messages_never_show_the_endpoints_path_or_key) |
| I26 | KILLED | 47.3 s | L12: a loopback RPC admitted by the tool | test_L12_production_rpc_must_be_remote_arc (test_portal9_deploy.KnownArc.test_L12_production_rpc_must_be_remote_arc) |
| I27 | KILLED | 47.6 s | L12: an anvil / hardhat / ganache client admitted by the tool | test_L12_production_rpc_must_be_remote_arc (test_portal9_deploy.KnownArc.test_L12_production_rpc_must_be_remote_arc) |
| I28 | KILLED | 47.2 s | L12: another chain admitted by the tool | test_L12_messages_never_show_the_endpoints_path_or_key (test_portal9_deploy.KnownArc.test_L12_messages_never_show_the_endpoints_path_or_key) |
| I29 | KILLED | 47.2 s | L12: an RPC that does not answer is admitted by the tool | test_L12_production_rpc_must_be_remote_arc (test_portal9_deploy.KnownArc.test_L12_production_rpc_must_be_remote_arc) |
| I30 | KILLED | 47.7 s | L8: the cache key drops the chain id | test_L8_one_cache_never_answers_another_chain (test_rpc.Cache.test_L8_one_cache_never_answers_another_chain) |
| I31 | KILLED | 47.5 s | L17: an assert gates measure.py again (vanishes under python3 -O) | test_L17_no_deploy_config_module_gates_on_an_assert (test_portal9_deploy.NoAsserts.test_L17_no_deploy_config_module_gates_on_an_assert) |
| I32 | KILLED | 47.4 s | R1-M1: a v4Key field is not compared | test_M1_each_v4_key_field_is_pinned (test_arc_constants.RoundOne.test_M1_each_v4_key_field_is_pinned) |
| I33 | KILLED | 46.2 s | R1-M1: a v4Key integer given as another type (True for 1) is admitted | test_M1_each_v4_key_field_is_pinned (test_arc_constants.RoundOne.test_M1_each_v4_key_field_is_pinned) |
| I34 | KILLED | 45.9 s | R1-M2: a dexFactories kindId is not compared | test_M2_dex_kind_ids_baskets_and_zap_whitelist_are_pinned (test_arc_constants.RoundOne.test_M2_dex_kind_ids_baskets_and_zap_whitelist_are_pinned) |
| I35 | KILLED | 46.0 s | R1-M2: a basket constituent address is not compared | test_M2_dex_kind_ids_baskets_and_zap_whitelist_are_pinned (test_arc_constants.RoundOne.test_M2_dex_kind_ids_baskets_and_zap_whitelist_are_pinned) |
| I36 | KILLED | 45.6 s | R1-M2: an extra Zap whitelist entry is admitted (length not compared) | test_M2_dex_kind_ids_baskets_and_zap_whitelist_are_pinned (test_arc_constants.RoundOne.test_M2_dex_kind_ids_baskets_and_zap_whitelist_are_pinned) |
| I37 | KILLED | 45.7 s | R1-L2: a 0X-prefixed address is admitted | test_L2_an_uppercase_0X_prefix_is_refused (test_arc_constants.RoundOne.test_L2_an_uppercase_0X_prefix_is_refused) |
| I38 | KILLED | 45.7 s | R1-I1: a commented-out PERMIT2 declaration is read | test_I1_a_commented_out_or_second_permit2_declaration_is_not_read (test_arc_constants.RoundOne.test_I1_a_commented_out_or_second_permit2_declaration_is_not_read) |
| I39 | KILLED | 45.5 s | R1-I1: a second PERMIT2 declaration is ignored | test_I1_a_commented_out_or_second_permit2_declaration_is_not_read (test_arc_constants.RoundOne.test_I1_a_commented_out_or_second_permit2_declaration_is_not_read) |
| I40 | KILLED | 46.0 s | R1-I2: a duplicated JSON key is admitted | test_I2_a_duplicated_json_key_is_refused (test_arc_constants.RoundOne.test_I2_a_duplicated_json_key_is_refused) |
| I41 | KILLED | 47.0 s | R1-L1: a malformed shape raises a traceback | test_L1_malformed_shapes_are_problems_not_tracebacks (test_arc_constants.RoundOne.test_L1_malformed_shapes_are_problems_not_tracebacks) |
| I42 | KILLED | 47.2 s | R1-L3: the cache key drops the endpoints (a 5042 fork shares mainnet's cache) | test_L8_a_local_fork_of_the_same_chain_is_not_served_mainnets_answer (test_rpc.Cache.test_L8_a_local_fork_of_the_same_chain_is_not_served_mainnets_answer) |
| I44 | KILLED | 47.8 s | R1-L6: a null eth_blockNumber result is a traceback | test_L15_measured_at_block_above_the_head_is_refused (test_preflight.PreHandoffI.test_L15_measured_at_block_above_the_head_is_refused) |
| I45 | KILLED | 47.9 s | R2-M: an edited predicted line is admitted by bundle | test_R2_T_3_prewire_recomputes_the_predictions_then_runs_the_plain_build_check (test_portal9_deploy.PredictionsCurrent.test_R2_T_3_prewire_recomputes_the_predictions_then_runs_the_plain_build_check) |
| I46 | KILLED | 48.1 s | R2-M: an edited predicted Portal is admitted by bundle | test_R2_an_edited_portal_or_a_missing_file_is_refused (test_portal9_deploy.PredictionsCurrent.test_R2_an_edited_portal_or_a_missing_file_is_refused) |
| I47 | KILLED | 48.0 s | R2-M: bundle does not run the prediction check | test_R2_bundle_runs_the_check_before_any_forge_script (test_portal9_deploy.PredictionsCurrent.test_R2_bundle_runs_the_check_before_any_forge_script) |
| I48 | KILLED | 48.6 s | R2-L: a quote's admission field (isUsd, admitAtDeploy, flags...) is not compared | test_R2_admission_fields_and_quote_order_are_pinned (test_arc_constants.RoundTwo.test_R2_admission_fields_and_quote_order_are_pinned) |
| I49 | KILLED | 47.6 s | R2-L: quoteOrder is not compared | test_R2_admission_fields_and_quote_order_are_pinned (test_arc_constants.RoundTwo.test_R2_admission_fields_and_quote_order_are_pinned) |
| I50 | KILLED | 47.9 s | R2-I: a duplicated priceVenues entry is admitted | test_R2_a_duplicated_venue_or_dex_entry_is_refused (test_arc_constants.RoundTwo.test_R2_a_duplicated_venue_or_dex_entry_is_refused) |
| I51 | KILLED | 48.3 s | R2-L: a preflight shape error is a traceback | test_R2_odd_shapes_are_refusals_not_tracebacks (test_preflight.PreHandoffI.test_R2_odd_shapes_are_refusals_not_tracebacks) |
| I52 | KILLED | 48.1 s | R2-L: redact prints the URL | test_L12_messages_never_show_the_endpoints_path_or_key (test_portal9_deploy.KnownArc.test_L12_messages_never_show_the_endpoints_path_or_key) |
| I53 | KILLED | 48.2 s | R2-I: an absurdly deep config is not refused at load | test_R2_a_file_that_does_not_load_is_a_refusal (test_arc_constants.RoundTwo.test_R2_a_file_that_does_not_load_is_a_refusal) |
| J1 | KILLED | 47.4 s | ruling 3: a config measuredAtBlockMaxAge is never checked offline | test_ruling3_the_config_may_only_lower_the_limit (test_preflight.RulingsJ.test_ruling3_the_config_may_only_lower_the_limit) |
| J2 | KILLED | 46.7 s | ruling 3: offline admits a zero or negative limit | test_ruling3_the_config_may_only_lower_the_limit (test_preflight.RulingsJ.test_ruling3_the_config_may_only_lower_the_limit) |
| J3 | KILLED | 47.0 s | ruling 3: offline admits a limit above 170,000 (raising it) | test_ruling3_the_config_may_only_lower_the_limit (test_preflight.RulingsJ.test_ruling3_the_config_may_only_lower_the_limit) |
| J4 | KILLED | 47.4 s | ruling 3: offline admits a JSON bool (isinstance) | test_ruling3_the_config_may_only_lower_the_limit (test_preflight.RulingsJ.test_ruling3_the_config_may_only_lower_the_limit) |
| J5 | KILLED | 47.6 s | ruling 3: live refuses a pin exactly at the limit (off by one) | test_ruling3_live_refuses_a_pin_older_than_the_limit (test_preflight.RulingsJ.test_ruling3_live_refuses_a_pin_older_than_the_limit) |
| J6 | KILLED | 47.7 s | ruling 3: live freshness never checked | test_ruling3_live_refuses_a_pin_older_than_the_limit (test_preflight.RulingsJ.test_ruling3_live_refuses_a_pin_older_than_the_limit) |
| J7 | KILLED | 47.4 s | ruling 3: the live limit takes any integer the config gives (a config can raise it) | test_ruling3_the_config_may_only_lower_the_limit (test_preflight.RulingsJ.test_ruling3_the_config_may_only_lower_the_limit) |
| J8 | KILLED | 47.0 s | ruling 3: the ruled limit is 170,001 (re-anchored 2026-10-12, 10-08 backlog item 11: the constant moved to arc_constants.py in Tooling D1 I9b, d6027722; preflight.py imports it) | test_ruling3_live_refuses_a_pin_older_than_the_limit (test_preflight.RulingsJ.test_ruling3_live_refuses_a_pin_older_than_the_limit) |
| J9 | KILLED | 47.4 s | ruling 4: the cold signer need not be one of the three signers | test_ruling4_the_cold_signer_is_required_and_one_of_the_signers (test_preflight.RulingsJ.test_ruling4_the_cold_signer_is_required_and_one_of_the_signers) |
| J10 | KILLED | 47.9 s | ruling 4: the cold signer may be a role key | test_ruling4_the_cold_signer_is_no_role_key_or_hot_key (test_preflight.RulingsJ.test_ruling4_the_cold_signer_is_no_role_key_or_hot_key) |
| J11 | KILLED | 47.9 s | ruling 4: the cold signer may be a hot key | test_ruling4_the_cold_signer_is_no_role_key_or_hot_key (test_preflight.RulingsJ.test_ruling4_the_cold_signer_is_no_role_key_or_hot_key) |
| J12 | KILLED | 47.6 s | ruling 4: live: the cold signer may own the Safe | test_ruling4_live_refuses_a_cold_signer_that_owns_the_safe (test_preflight.RulingsJ.test_ruling4_live_refuses_a_cold_signer_that_owns_the_safe) |
| J13 | KILLED | 47.4 s | ruling 4: an absent cold-signer key is not refused | test_ruling4_the_cold_signer_is_required_and_one_of_the_signers (test_preflight.RulingsJ.test_ruling4_the_cold_signer_is_required_and_one_of_the_signers) |
| J14 | KILLED | 47.6 s | ruling 4: the offline cold-signer checks never run | test_ruling4_the_cold_signer_is_no_role_key_or_hot_key (test_preflight.RulingsJ.test_ruling4_the_cold_signer_is_no_role_key_or_hot_key) |
| J15 | KILLED | 47.4 s | ruling 4: a stand-in cold signer is admitted | test_ruling4_the_cold_signer_is_required_and_one_of_the_signers (test_preflight.RulingsJ.test_ruling4_the_cold_signer_is_required_and_one_of_the_signers) |
| J16 | KILLED | 48.4 s | ruling 4: a malformed cold signer is admitted | test_ruling4_the_cold_signer_is_required_and_one_of_the_signers (test_preflight.RulingsJ.test_ruling4_the_cold_signer_is_required_and_one_of_the_signers) |
| J17 | KILLED | 47.1 s | ruling 1: the canary's Portal9ArcConstants.PERMIT2 is not resolved through the generated file | test_L11_a_case_change_of_a_known_value_is_not_a_mismatch (test_preflight.PreHandoffI.test_L11_a_case_change_of_a_known_value_is_not_a_mismatch) |
| J18 | KILLED | 47.7 s | ruling 1: --check-sol passes on drift | test_check_sol_fails_on_drift (test_arc_constants.GeneratedSolidity.test_check_sol_fails_on_drift) |
| J19 | KILLED | 48.1 s | round 1 L2: the cold signer is compared to the owners in its config case | test_ruling4_live_refuses_a_cold_signer_that_owns_the_safe (test_preflight.RulingsJ.test_ruling4_live_refuses_a_cold_signer_that_owns_the_safe) |
| J20 | KILLED | 48.0 s | round 1 L3: --write drops the cold identity signer (re-anchored 2026-10-12, 10-08 backlog item 11: Tooling D1 extended the kept list with SAFE_OWNERS, SAFE_THRESHOLD and TREASURY_ADD_ON) | test_measure_write_keeps_the_cold_signer_and_a_lowered_limit (test_preflight.RulingsJ.test_measure_write_keeps_the_cold_signer_and_a_lowered_limit) |
| J21 | KILLED | 48.3 s | round 1 L3: --write drops a lowered freshness limit | test_measure_write_keeps_the_cold_signer_and_a_lowered_limit (test_preflight.RulingsJ.test_measure_write_keeps_the_cold_signer_and_a_lowered_limit) |
| J22 | KILLED | 47.1 s | round-2 verification: basket names not compared | test_a_renamed_basket_is_refused (test_arc_constants.GeneratedSolidity.test_a_renamed_basket_is_refused) |
| R2D1 | KILLED | 45.6 s | R2-T-4: any IPv4 literal is loopback | test_R2_T_4_loopback_is_a_real_ip_literal_only (test_rpc.OfficialOnly.test_R2_T_4_loopback_is_a_real_ip_literal_only)  (re-run after the test fix) |
| R2D2 | KILLED | 45.7 s | R2-T-4: any IPv6 literal is loopback | test_R2_T_4_loopback_is_a_real_ip_literal_only (test_rpc.OfficialOnly.test_R2_T_4_loopback_is_a_real_ip_literal_only)  (re-run after the test fix) |
| R2D3 | KILLED | 45.8 s | R2-T-4: a host name starting with 127. is loopback again | test_R2_T_4_loopback_is_a_real_ip_literal_only (test_rpc.OfficialOnly.test_R2_T_4_loopback_is_a_real_ip_literal_only)  (re-run after the test fix) |
| R2D4 | KILLED | 47.3 s | R2-T-5: scrub redacts nothing | test_R2_T_5_a_failed_forge_step_never_prints_the_rpc_path_or_query (test_portal9_deploy.PredictionsCurrent.test_R2_T_5_a_failed_forge_step_never_prints_the_rpc_path_or_query) |
| R2D5 | KILLED | 47.5 s | R2-T-5: forge's echoed output keeps the keyed URL | test_R2_T_5_a_failed_forge_step_never_prints_the_rpc_path_or_query (test_portal9_deploy.PredictionsCurrent.test_R2_T_5_a_failed_forge_step_never_prints_the_rpc_path_or_query) |
| R2D6 | KILLED | 48.1 s | R2-T-5: the failed command line keeps the keyed URL | test_R2_T_5_a_failed_forge_step_never_prints_the_rpc_path_or_query (test_portal9_deploy.PredictionsCurrent.test_R2_T_5_a_failed_forge_step_never_prints_the_rpc_path_or_query) |
| R2D7 | KILLED | 47.5 s | R2-T-5: an exit message keeps a keyed URL | test_R2_T_5_every_exit_and_error_is_scrubbed (test_portal9_deploy.PredictionsCurrent.test_R2_T_5_every_exit_and_error_is_scrubbed) |
| R2D8 | KILLED | 46.2 s | R2-T-5: the broadcaster streams forge's output unredacted | test_R2_T_5_forge_output_is_scrubbed (test_portal9_broadcast.R2Gates.test_R2_T_5_forge_output_is_scrubbed) |
| R2D9 | KILLED | 45.9 s | R2-T-6: the broadcaster is not an audited path | test_R2_T_6_an_edited_broadcaster_is_refused (test_portal9_deploy.AuditedBroadcaster.test_R2_T_6_an_edited_broadcaster_is_refused) |
| R2D10 | KILLED | 45.8 s | R2-T-3: prewire does not recompute the predictions | test_R2_T_3_prewire_recomputes_the_predictions_then_runs_the_plain_build_check (test_portal9_deploy.PredictionsCurrent.test_R2_T_3_prewire_recomputes_the_predictions_then_runs_the_plain_build_check) |
| R2D11 | KILLED | 45.5 s | R2-T-3: prewire passes without the forge check's pass line | test_R2_T_3_prewire_recomputes_the_predictions_then_runs_the_plain_build_check (test_portal9_deploy.PredictionsCurrent.test_R2_T_3_prewire_recomputes_the_predictions_then_runs_the_plain_build_check) |
| R2D12 | KILLED | 45.5 s | R2-T-3: stage-b broadcasts without the pre-wire check | test_R2_T_3_stage_b_runs_the_prewire_check_before_forge (test_portal9_broadcast.R2Gates.test_R2_T_3_stage_b_runs_the_prewire_check_before_forge) |
| R2D13 | KILLED | 45.5 s | R2-T-3: a canary step runs on an unchecked predicted file | test_R2_T_3_every_canary_step_recomputes_the_predictions (test_portal9_broadcast.R2Gates.test_R2_T_3_every_canary_step_recomputes_the_predictions) |
| R2D14 | KILLED | 45.7 s | R2-T-7: a call with value passes | test_R2_T_7_value_must_be_zero_and_targets_need_code (test_verify_batch.Checks.test_R2_T_7_value_must_be_zero_and_targets_need_code) |
| R2D15 | KILLED | 46.3 s | R2-T-7: an unknown target passes | test_R2_T_7_basket_and_escrow_targets_are_read_on_chain (test_verify_batch.Checks.test_R2_T_7_basket_and_escrow_targets_are_read_on_chain) |
| R2D16 | KILLED | 47.2 s | R2-T-7: an unknown target passes on chain | test_R2_T_7_basket_and_escrow_targets_are_read_on_chain (test_verify_batch.Checks.test_R2_T_7_basket_and_escrow_targets_are_read_on_chain) |
| R2D17 | KILLED | 47.3 s | R2-T-7: isBasket false is read as a basket | test_R2_T_7_basket_and_escrow_targets_are_read_on_chain (test_verify_batch.Checks.test_R2_T_7_basket_and_escrow_targets_are_read_on_chain) |
| R2D18 | KILLED | 47.7 s | R2-T-7: an escrow is accepted without the Portal's record naming it | test_R2_T_7_basket_and_escrow_targets_are_read_on_chain (test_verify_batch.Checks.test_R2_T_7_basket_and_escrow_targets_are_read_on_chain) |
| R2D19 | KILLED | 48.4 s | R2-T-7: a target without code passes | test_R2_T_7_value_must_be_zero_and_targets_need_code (test_verify_batch.Checks.test_R2_T_7_value_must_be_zero_and_targets_need_code) |
| R2D20 | KILLED | 48.1 s | R2-T-7: another MultiSend is accepted | test_R2_T_7_the_multisend_is_pinned (test_verify_batch.Checks.test_R2_T_7_the_multisend_is_pinned) |
| R2D21 | KILLED | 48.1 s | R2-T-7: the MultiSend's code hash is not checked | test_R2_T_7_the_multisend_is_pinned (test_verify_batch.Checks.test_R2_T_7_the_multisend_is_pinned) |
| R2D22 | KILLED | 47.8 s | R2-T-7: verify runs (and could pass) offline | test_R2_T_7_verify_refuses_without_rpc_url (test_verify_batch.Checks.test_R2_T_7_verify_refuses_without_rpc_url) |
| RA1 | KILLED | 47.8 s | RA-T-2: an unknown bundle name is not refused | test_unknown_bundle_name_and_offline_reads_refused (test_verify_batch.ArgumentsBound.test_unknown_bundle_name_and_offline_reads_refused) |
| RA2 | KILLED | 44.3 s | RA-T-2: an extra or missing call is not refused | test_anchors_and_verify_refuse_the_attack_end_to_end (test_verify_batch.ArgumentsBound.test_anchors_and_verify_refuse_the_attack_end_to_end) |
| RA3 | KILLED | 47.7 s | RA-T-2: a call's arguments are not compared | test_canary_launch_arguments_each_bound (test_verify_batch.ArgumentsBound.test_canary_launch_arguments_each_bound) |
| RA4 | KILLED | 47.6 s | RA-T-2: a call's target is not compared | test_claims_and_fund (test_verify_batch.ArgumentsBound.test_claims_and_fund) |
| RA5 | KILLED | 49.5 s | RA-T-2: the configure bundle is not re-derived | test_configure_and_baskets_are_re_derived_byte_for_byte (test_verify_batch.ArgumentsBound.test_configure_and_baskets_are_re_derived_byte_for_byte) |
| RA6 | KILLED | 47.2 s | RA-T-2: the baskets bundle is not re-derived | test_configure_and_baskets_are_re_derived_byte_for_byte (test_verify_batch.ArgumentsBound.test_configure_and_baskets_are_re_derived_byte_for_byte) |
| RA7 | KILLED | 47.2 s | RA-T-2: the claims bundle is not re-derived | test_claims_and_fund (test_verify_batch.ArgumentsBound.test_claims_and_fund) |
| RA8 | KILLED | 47.6 s | RA-T-2: the fund bundle is not checked | test_claims_and_fund (test_verify_batch.ArgumentsBound.test_claims_and_fund) |
| RA9 | KILLED | 42.8 s | RA-T-2: a canary bundle is not checked | test_anchors_and_verify_refuse_the_attack_end_to_end (test_verify_batch.ArgumentsBound.test_anchors_and_verify_refuse_the_attack_end_to_end) |
| RA10 | KILLED | 47.8 s | RA-T-2: an on-chain bundle is accepted offline | test_unknown_bundle_name_and_offline_reads_refused (test_verify_batch.ArgumentsBound.test_unknown_bundle_name_and_offline_reads_refused) |
| RA11 | KILLED | 44.3 s | RA-T-2: anchors does not bind arguments | test_anchors_and_verify_refuse_the_attack_end_to_end (test_verify_batch.ArgumentsBound.test_anchors_and_verify_refuse_the_attack_end_to_end) |
| RA12 | KILLED | 45.9 s | RA-T-2: verify does not bind arguments | test_anchors_and_verify_refuse_the_attack_end_to_end (test_verify_batch.ArgumentsBound.test_anchors_and_verify_refuse_the_attack_end_to_end) |
| RC1 | KILLED | 46.6 s | RA-T-2: canary name / symbol not bound | test_canary_launch_arguments_each_bound (test_verify_batch.ArgumentsBound.test_canary_launch_arguments_each_bound) |
| RC2 | KILLED | 47.7 s | RA-T-2: canary the salts not bound | test_canary_launch_arguments_each_bound (test_verify_batch.ArgumentsBound.test_canary_launch_arguments_each_bound) |
| RC3 | KILLED | 47.5 s | RA-T-2: canary taxes and alloc not bound | test_canary_launch_arguments_each_bound (test_verify_batch.ArgumentsBound.test_canary_launch_arguments_each_bound) |
| RC4 | KILLED | 45.6 s | RA-T-2: canary the quote not bound | test_canary_launch_arguments_each_bound (test_verify_batch.ArgumentsBound.test_canary_launch_arguments_each_bound)  (re-run after the test fix) |
| RC5 | KILLED | 47.6 s | RA-T-2: canary the payout not bound | test_canary_launch_arguments_each_bound (test_verify_batch.ArgumentsBound.test_canary_launch_arguments_each_bound) |
| RC6 | KILLED | 49.3 s | RA-T-2: canary the snipe list not bound | test_canary_launch_arguments_each_bound (test_verify_batch.ArgumentsBound.test_canary_launch_arguments_each_bound) |
| RC7 | KILLED | 55.6 s | RA-T-2: canary maxLaunchFee not bound | test_canary_launch_arguments_each_bound (test_verify_batch.ArgumentsBound.test_canary_launch_arguments_each_bound) |
| RC8 | KILLED | 55.7 s | RA-T-2: canary the terms hash not bound | test_canary_launch_arguments_each_bound (test_verify_batch.ArgumentsBound.test_canary_launch_arguments_each_bound) |
| RC9 | KILLED | 51.6 s | RA-T-2: canary the seed bound not bound | test_canary_launch_arguments_each_bound (test_verify_batch.ArgumentsBound.test_canary_launch_arguments_each_bound) |
| RC10 | KILLED | 47.9 s | RA-T-2: canary the opening-buy bound not bound | test_the_dev_lock_canary_and_a_basket_canary (test_verify_batch.ArgumentsBound.test_the_dev_lock_canary_and_a_basket_canary) |
| RC11 | KILLED | 50.9 s | RA-T-2: canary the opening-buy recipient not bound | test_the_dev_lock_canary_and_a_basket_canary (test_verify_batch.ArgumentsBound.test_the_dev_lock_canary_and_a_basket_canary) |
| RC12 | KILLED | 56.3 s | RA-T-2: canary minTokensOut > 0 not bound | test_the_dev_lock_canary_and_a_basket_canary (test_verify_batch.ArgumentsBound.test_the_dev_lock_canary_and_a_basket_canary) |
| RC13 | KILLED | 47.3 s | RA-T-2: canary the dev-lock terms not bound | test_the_dev_lock_canary_and_a_basket_canary (test_verify_batch.ArgumentsBound.test_the_dev_lock_canary_and_a_basket_canary) |
| RC14 | KILLED | 46.9 s | RA-T-2: canary no opening buy off the dev-lock canary not bound | test_canary_launch_arguments_each_bound (test_verify_batch.ArgumentsBound.test_canary_launch_arguments_each_bound) |
| RC15 | KILLED | 47.2 s | RA-T-2: canary no dev lock off the dev-lock canary not bound | test_canary_launch_arguments_each_bound (test_verify_batch.ArgumentsBound.test_canary_launch_arguments_each_bound) |
| RC16 | KILLED | 47.3 s | RA-T-2: canary the deadline not bound | test_canary_launch_arguments_each_bound (test_verify_batch.ArgumentsBound.test_canary_launch_arguments_each_bound) |
| RC17 | KILLED | 46.8 s | RA-T-2: canary the hook salt not bound | test_canary_launch_arguments_each_bound (test_verify_batch.ArgumentsBound.test_canary_launch_arguments_each_bound) |
| RC18 | KILLED | 43.8 s | RA-T-2: the canary call sequence is not rebuilt | test_anchors_and_verify_refuse_the_attack_end_to_end (test_verify_batch.ArgumentsBound.test_anchors_and_verify_refuse_the_attack_end_to_end) |
| RC19 | KILLED | 45.7 s | RA-T-2: the Portal call need not be launch | test_canary_launch_arguments_each_bound (test_verify_batch.ArgumentsBound.test_canary_launch_arguments_each_bound)  (re-run after the test fix) |
| RC20 | KILLED | 45.5 s | RA-T-2: two Portal calls in a canary | test_canary_launch_arguments_each_bound (test_verify_batch.ArgumentsBound.test_canary_launch_arguments_each_bound)  (re-run after the test fix) |
| RF1 | KILLED | 45.5 s | RA-T-2: the fund's tokens and order are not bound | test_claims_and_fund (test_verify_batch.ArgumentsBound.test_claims_and_fund) |
| RF2 | KILLED | 45.3 s | RA-T-2: a fund transfer to anyone | test_claims_and_fund (test_verify_batch.ArgumentsBound.test_claims_and_fund) |
| RF3 | KILLED | 45.7 s | RA-T-2: a fund amount without a cap | test_claims_and_fund (test_verify_batch.ArgumentsBound.test_claims_and_fund) |
| RF4 | KILLED | 45.3 s | RA-T-2: a fund call need not be a transfer | test_claims_and_fund (test_verify_batch.ArgumentsBound.test_claims_and_fund) |
| RL1 | KILLED | 45.6 s | RA-T-3: a loopback node allowed for any config | test_RA_T_3_a_loopback_rpc_is_refused_before_forge (test_portal9_broadcast.R2Gates.test_RA_T_3_a_loopback_rpc_is_refused_before_forge)  (re-run after the test fix) |
| RL2 | KILLED | 45.5 s | RA-T-3: verify takes a loopback node for any config | test_RA_T_3_loopback_only_with_standins (test_verify_batch.Loopback.test_RA_T_3_loopback_only_with_standins)  (re-run after the test fix) |
| RL3 | KILLED | 45.1 s | RA-T-3: every config counts as a rehearsal in verify_batch | test_RA_T_3_loopback_only_with_standins (test_verify_batch.Loopback.test_RA_T_3_loopback_only_with_standins) |
| RL4 | KILLED | 45.7 s | RA-T-3: safe-creation takes a loopback node for any config | test_RA_T_3_main_refuses_a_loopback_rpc_for_the_production_config (test_safe_creation.ConfigInputs.test_RA_T_3_main_refuses_a_loopback_rpc_for_the_production_config)  (re-run after the test fix) |
| RL5 | KILLED | 44.4 s | RA-T-3: portal9-deploy safe-creation takes a loopback node | test_RA_T_3_production_refuses_loopback_even_as_arc_rpc_url (test_portal9_deploy.KnownArc.test_RA_T_3_production_refuses_loopback_even_as_arc_rpc_url) |
| RL6 | KILLED | 45.9 s | RA-T-3: etherscan-launch takes a loopback node | test_RA_T_3_production_refuses_loopback_even_as_arc_rpc_url (test_portal9_deploy.KnownArc.test_RA_T_3_production_refuses_loopback_even_as_arc_rpc_url)  (re-run after the test fix) |
| RU1 | KILLED | 44.2 s | RA-T-6: bracketed IPv6 URLs not redacted | test_RA_T_6_bracketed_ipv6_urls_are_redacted (test_portal9_deploy.PredictionsCurrent.test_RA_T_6_bracketed_ipv6_urls_are_redacted) |
| RP1 | KILLED | 44.3 s | RA-T-9: the eventscan is not audit-bound | test_RA_T_9_an_edited_eventscan_is_refused (test_portal9_deploy.AuditedEventscan.test_RA_T_9_an_edited_eventscan_is_refused) |
| RD1 | KILLED | 45.0 s | RA-T-10: forge's output decoded strictly | test_RA_T_10_undecodable_output_never_closes_the_pipe (test_portal9_broadcast.R2Gates.test_RA_T_10_undecodable_output_never_closes_the_pipe) |
| RN1 | KILLED | 45.3 s | RA-T-11: prewire ignores --safe-nonce | test_RA_T_11_prewire_takes_the_expected_safe_nonce (test_portal9_deploy.PredictionsCurrent.test_RA_T_11_prewire_takes_the_expected_safe_nonce) |
| RN2 | KILLED | 45.5 s | RA-T-11: prewire's CLI drops --safe-nonce | test_RA_T_11_prewire_takes_the_expected_safe_nonce (test_portal9_deploy.PredictionsCurrent.test_RA_T_11_prewire_takes_the_expected_safe_nonce) |
| RN3 | KILLED | 47.5 s | RA-T-11: stage-b drops --safe-nonce | test_RA_T_11_stage_b_passes_the_safe_nonce_to_the_prewire_check (test_portal9_broadcast.R2Gates.test_RA_T_11_stage_b_passes_the_safe_nonce_to_the_prewire_check) |
| RN4 | KILLED | 47.3 s | RA-T-11: the global nonce is not restored after prewire | test_RA_T_11_prewire_takes_the_expected_safe_nonce (test_portal9_deploy.PredictionsCurrent.test_RA_T_11_prewire_takes_the_expected_safe_nonce) |
| RT1 | KILLED | 48.2 s | RA-T-5: an escrow named by another launch's record counts | test_R2_T_7_basket_and_escrow_targets_are_read_on_chain (test_verify_batch.Checks.test_R2_T_7_basket_and_escrow_targets_are_read_on_chain) |
| RT2 | KILLED | 48.4 s | RA-T-5: dirty upper bits in the record's escrow word | test_RA_T_5_escrow_identity_is_exact (test_verify_batch.Checks.test_RA_T_5_escrow_identity_is_exact) |
| RT3 | KILLED | 47.9 s | RA-T-5: dirty upper bits in token() | test_RA_T_5_escrow_identity_is_exact (test_verify_batch.Checks.test_RA_T_5_escrow_identity_is_exact) |
| RG1 | KILLED | 48.4 s | RA-T-5: the broadcaster runs without guarded (an uncaught error unscrubbed) | test_RA_T_5_uncaught_errors_and_the_command_echo_are_scrubbed (test_portal9_broadcast.R2Gates.test_RA_T_5_uncaught_errors_and_the_command_echo_are_scrubbed) |
| RG2 | KILLED | 48.4 s | RA-T-5: the forge command echoed unscrubbed | test_RA_T_5_uncaught_errors_and_the_command_echo_are_scrubbed (test_portal9_broadcast.R2Gates.test_RA_T_5_uncaught_errors_and_the_command_echo_are_scrubbed) |
| F1 | KILLED | 47.5 s | PH-4: a deleted address key is not reported (re-anchored 2026-10-12, 10-08 backlog item 11: Tooling D1's signer_set_problems added a second `if k not in a:` / `addresses.{k} is absent`; the anchor now includes the message) | test_PH4_deleted_key_is_refused_offline_and_live (test_preflight.PreHandoff.test_PH4_deleted_key_is_refused_offline_and_live) |
| F2 | KILLED | 47.8 s | PH-4: a non-address Safe silently skips the live checks | test_PH4_deleted_key_is_refused_offline_and_live (test_preflight.PreHandoff.test_PH4_deleted_key_is_refused_offline_and_live) |
| F3 | KILLED | 47.8 s | PH-4: measuredAtBlock type/range unchecked | test_PH4_measured_at_block_must_be_a_later_int (test_preflight.PreHandoff.test_PH4_measured_at_block_must_be_a_later_int) |
| F4 | KILLED | 46.1 s | PH-5: a null headCheck is reported (re-measured config refused) | test_PH5_a_remeasured_config_with_null_headCheck_passes_offline (test_preflight.PreHandoff.test_PH5_a_remeasured_config_with_null_headCheck_passes_offline) |
| F5 | KILLED | 46.2 s | PH-6: buybackWallet as a Safe owner admitted | test_PH6_buyback_wallet_owner_is_refused (test_preflight.PreHandoff.test_PH6_buyback_wallet_owner_is_refused) |
| F6 | KILLED | 46.6 s | PH-6: buybackWallet equal to the Safe admitted (V5: the lockVault input is gone) | test_PH6_buyback_wallet_as_the_safe_is_refused (test_preflight.PreHandoff.test_PH6_buyback_wallet_as_the_safe_is_refused) |
| F7 | KILLED | 45.3 s | PH-7: non-canonical safeChecks admitted offline | test_PH7_non_canonical_safe_checks_are_refused (test_preflight.PreHandoff.test_PH7_non_canonical_safe_checks_are_refused) |
| F8 | KILLED | 45.7 s | PH-L1: endpoint spelling normalisation dropped | test_PHL1_rpc2_chain_spelling_and_loopback (test_preflight.PreHandoff.test_PHL1_rpc2_chain_spelling_and_loopback) |
| F9 | KILLED | 45.8 s | PH-L1: the second RPC's chain id unchecked | test_N6_every_loopback_spelling_is_refused (test_preflight.PreHandoff.test_N6_every_loopback_spelling_is_refused) |
| F10 | KILLED | 45.7 s | PH-L1: loopback hosts admitted | test_PHL1_rpc2_chain_spelling_and_loopback (test_preflight.PreHandoff.test_PHL1_rpc2_chain_spelling_and_loopback) |
| F11 | KILLED | 45.5 s | PH-L10: PORTAL9_CONFIG / PORTAL9_PREDICTED set admitted | test_PHL10_main_refuses_while_portal9_config_is_set (test_preflight.PreHandoff.test_PHL10_main_refuses_while_portal9_config_is_set) |
| F12 | KILLED | 45.6 s | a rehearsal (_standIns) config admitted | test_anvil_config_refuses (test_preflight.Offline.test_anvil_config_refuses) |
| F13 | KILLED | 45.8 s | anvil default accounts admitted | test_anvil_config_refuses (test_preflight.Offline.test_anvil_config_refuses) |
| F14 | KILLED | 45.3 s | identity signers order unchecked | test_signers (test_preflight.Offline.test_signers) |
| F15 | KILLED | 45.5 s | pec line values (fee, bps) unchecked | test_wrong_chain_and_line_values (test_preflight.Offline.test_wrong_chain_and_line_values) |
| F16 | KILLED | 45.5 s | Safe threshold 1 admitted | test_safe_shape (test_preflight.Live.test_safe_shape) |
| F17 | KILLED | 45.2 s | a used Safe (nonce > 0) admitted | test_safe_shape (test_preflight.Live.test_safe_shape) |
| F18 | KILLED | 45.6 s | a non-SafeProxy Safe admitted | test_I9a_official_endpoints_only (test_preflight.PreHandoff.test_I9a_official_endpoints_only) |
| F19 | KILLED | 45.4 s | anvil/hardhat client admitted | test_local_node_and_same_rpc (test_preflight.Live.test_local_node_and_same_rpc) |
| F20 | KILLED | 45.2 s | teamWallet == buybackWallet admitted (80/20 to one wallet) | test_address_roles (test_preflight.Offline.test_address_roles) |
| S1 | KILLED | 45.2 s | PH-7: canonical pin admits anything | test_PH7_non_canonical_safe_checks_are_refused (test_preflight.PreHandoff.test_PH7_non_canonical_safe_checks_are_refused) |
| S2 | KILLED | 45.5 s | PH-7: verify_config skips the canonical pin | test_PH7_verifyConfigRefusesNonCanonicalSafeChecksBeforeAnyRead (test_safe_creation.RefusedCases.test_PH7_verifyConfigRefusesNonCanonicalSafeChecksBeforeAnyRead) |
| S3 | KILLED | 45.5 s | a creation that sends value admitted | test_PH_S3_creationSendsValue (test_safe_creation.RefusedCases.test_PH_S3_creationSendsValue) |
| L1 | KILLED | 45.8 s | two Launched logs admitted | test_refuses_two_launched_logs (test_launch_verify.Collect.test_refuses_two_launched_logs) |
| L2 | KILLED | 45.4 s | a factory of another Portal admitted | test_refuses_foreign_factory (test_launch_verify.Collect.test_refuses_foreign_factory) |
| L3 | KILLED | 45.4 s | a token of another Portal admitted | test_PH_L3_refuses_a_token_of_another_portal (test_launch_verify.Collect.test_PH_L3_refuses_a_token_of_another_portal) |
| L4 | KILLED | 45.2 s | a part getter that disagrees with the rebuilt args admitted | test_refuses_lane_executor_mismatch_and_lists_every_failure (test_launch_verify.Collect.test_refuses_lane_executor_mismatch_and_lists_every_failure) |
| L5 | KILLED | 45.5 s | runtime equality reduced to length | test_a_changed_code_byte_fails_the_runtime_proof (test_launch_verify.Proofs.test_a_changed_code_byte_fails_the_runtime_proof) |
| L6 | KILLED | 45.3 s | initCodeHashEqual always true | test_wrong_args_fail_the_init_code_proof (test_launch_verify.Proofs.test_wrong_args_fail_the_init_code_proof) |
| L7 | KILLED | 45.4 s | immutable mask zeroes the whole runtime | test_a_changed_code_byte_fails_the_runtime_proof (test_launch_verify.Proofs.test_a_changed_code_byte_fails_the_runtime_proof) |
| D1 | KILLED | 45.5 s | PH-1: frozen compiler settings unchecked | test_PH1_an_absent_key_is_refused (test_portal9_deploy.BuildSettings.test_PH1_an_absent_key_is_refused) |
| D2 | KILLED | 45.5 s | PH-1: foundry.toml remappings unpinned | test_PH1_foundry_toml_remappings_are_pinned (test_portal9_deploy.BuildSettings.test_PH1_foundry_toml_remappings_are_pinned) |
| D3 | KILLED | 45.3 s | PH-1: artifact metadata unchecked | test_N4_artifact_refuses_a_non_frozen_artifact (test_portal9_deploy.Wiring.test_N4_artifact_refuses_a_non_frozen_artifact) |
| D4 | KILLED | 45.5 s | PH-1: require_build_settings ignores the problems | test_PH1_require_build_settings_exits_on_a_resolved_override (test_portal9_deploy.BuildSettings.test_PH1_require_build_settings_exits_on_a_resolved_override) |
| D5 | KILLED | 45.8 s | IA-F3: auto-detected remappings admitted | test_IAF3_auto_detect_and_extra_remappings_are_refused (test_portal9_deploy.BuildSettings.test_IAF3_auto_detect_and_extra_remappings_are_refused) |
| D6 | KILLED | 45.5 s | IA-F3: extra resolved remappings admitted | test_IAF3_auto_detect_and_extra_remappings_are_refused (test_portal9_deploy.BuildSettings.test_IAF3_auto_detect_and_extra_remappings_are_refused) |
| D7 | KILLED | 45.4 s | PH-2: a checkout that differs from AUDIT admitted | test_PH2_a_commit_that_differs_in_the_audited_paths_is_refused (test_portal9_deploy.AuditBinding.test_PH2_a_commit_that_differs_in_the_audited_paths_is_refused) |
| D8 | KILLED | 45.3 s | PH-2: a non-rehearsal config without AUDIT only warns | test_N2_a_renamed_copy_of_the_real_config_is_not_a_rehearsal (test_portal9_deploy.AuditBinding.test_N2_a_renamed_copy_of_the_real_config_is_not_a_rehearsal) |
| D9 | KILLED | 45.8 s | PH-I1: a broadcast/wallet flag passed to forge | test_PHI1_run_refuses_a_broadcast_flag_without_assert (test_portal9_deploy.NoAsserts.test_PHI1_run_refuses_a_broadcast_flag_without_assert) |
| D10 | KILLED | 45.6 s | PH-I1: bundle notes count unchecked | test_PHI1_write_bundle_refuses_a_note_count_mismatch (test_portal9_deploy.NoAsserts.test_PHI1_write_bundle_refuses_a_note_count_mismatch) |
| D11 | KILLED | 45.1 s | PH-2: an unknown AUDIT commit admitted | test_N1_GIT_DIR_cannot_repoint_the_check (test_portal9_deploy.SubmoduleBinding.test_N1_GIT_DIR_cannot_repoint_the_check) |
| D12 | KILLED | 45.5 s | N1: git() honours GIT_* and diff.ignoreSubmodules | test_N1_GIT_DIR_cannot_repoint_the_check (test_portal9_deploy.SubmoduleBinding.test_N1_GIT_DIR_cannot_repoint_the_check) |
| D13 | EQUIVALENT | 45.1 s | N1: diff honours submodule.<p>.ignore |  |
| D14 | KILLED | 45.1 s | N1: the per-submodule status check dropped | test_R3_a_nested_submodule_edit_is_refused_even_when_its_parent_ignores_it (test_portal9_deploy.SubmoduleBinding.test_R3_a_nested_submodule_edit_is_refused_even_when_its_parent_ignores_it) |
| D15 | KILLED | 47.6 s | N3: a moving ref (HEAD, a branch) admitted as AUDIT | test_N3_a_moving_ref_is_refused (test_portal9_deploy.AuditBinding.test_N3_a_moving_ref_is_refused) |
| D16 | KILLED | 45.5 s | N2: rehearsal decided by file name again | test_DEPLOY12_rehearsal_config_and_overrides_refused (test_portal9_broadcast.Broadcast.test_DEPLOY12_rehearsal_config_and_overrides_refused) |
| D17 | KILLED | 45.6 s | N4: main() skips the audit binding | test_N4_main_runs_both_gates_before_the_subcommand (test_portal9_deploy.Wiring.test_N4_main_runs_both_gates_before_the_subcommand) |
| D18 | KILLED | 45.3 s | N4: main() skips the build-settings gate | test_N4_main_runs_both_gates_before_the_subcommand (test_portal9_deploy.Wiring.test_N4_main_runs_both_gates_before_the_subcommand) |
| D19 | KILLED | 45.4 s | N4: artifact() skips the metadata pin | test_N4_artifact_refuses_a_non_frozen_artifact (test_portal9_deploy.Wiring.test_N4_artifact_refuses_a_non_frozen_artifact) |
| D20 | KILLED | 45.6 s | PH-2: untracked files under the audited paths admitted | test_N1_an_untracked_file_under_src_is_refused (test_portal9_deploy.SubmoduleBinding.test_N1_an_untracked_file_under_src_is_refused) |
| F21 | EQUIVALENT | 45.0 s | N6: IPv4-mapped loopback admitted |  |
| F22 | KILLED | 45.3 s | N6: integer / hex host spellings admitted (both numeric parsers dropped; (i) added inet_aton, which also reads them) | test_L12_production_rpc_must_be_remote_arc (test_portal9_deploy.KnownArc.test_L12_production_rpc_must_be_remote_arc) |
| D21 | KILLED | 44.4 s | round 3: assume-unchanged / skip-worktree bits admitted | test_R3_assume_unchanged_and_skip_worktree_bits_are_refused (test_portal9_deploy.SubmoduleBinding.test_R3_assume_unchanged_and_skip_worktree_bits_are_refused) |
| ST1 | KILLED | 43.8 s | 10-08 backlog item 10: standard_json no longer checks each source against the build metadata's keccak-256 (a stale or edited checkout would publish sources that do not reproduce the build) | test_item10_a_source_that_differs_from_the_build_is_refused (test_stdjson.StandardJson.test_item10_a_source_that_differs_from_the_build_is_refused) |
| ST2 | KILLED | 46.5 s | 10-08 backlog item 10: etherscan accepts a predicted file from another LaunchMath (the Portal's input and its constructor args would name different libraries) | test_item10_a_predicted_file_from_another_launchmath_is_refused (test_stdjson.EtherscanCommand.test_item10_a_predicted_file_from_another_launchmath_is_refused) |
| R2E1 | KILLED | 6.8 s | R2-T-1: every vault Locked is compared, whoever deposited it (a stranger's lock fails the scan) | test_R2_T_1_stranger_lock_of_an_unrelated_token_is_activity (test_eventscan.TestR2ThirdPartyLocks.test_R2_T_1_stranger_lock_of_an_unrelated_token_is_activity) |
| R2E2 | KILLED | 6.7 s | R2-T-9: the canary lock's firstUnlock is not checked against its block timestamp | test_R2_T_9_first_unlock_is_checked (test_eventscan.TestR2EndpointsAndSchedule.test_R2_T_9_first_unlock_is_checked) |
| R2E3 | KILLED | 6.9 s | R2-T-9: an endpoint whose head is below --to-block is not refused | test_R2_T_9_lagging_endpoint_refused (test_eventscan.TestR2EndpointsAndSchedule.test_R2_T_9_lagging_endpoint_refused) |
| R2E4 | KILLED | 7.0 s | R2-T-9: two endpoints' answers that are not subsets of each other are not an error | test_R2_T_9_short_answer_refused_against_the_second_endpoint (test_eventscan.TestR2EndpointsAndSchedule.test_R2_T_9_short_answer_refused_against_the_second_endpoint) |
| R2E5 | KILLED | 6.9 s | R2-T-9: the first endpoint's answer is kept, not the fuller one (a short answer is not refused) | test_R2_T_9_short_answer_refused_against_the_second_endpoint (test_eventscan.TestR2EndpointsAndSchedule.test_R2_T_9_short_answer_refused_against_the_second_endpoint) |
| R2E6 | KILLED | 7.0 s | R2-T-9: an empty chunk contradicted by its re-read is accepted | test_R2_T_9_one_endpoint_rereads_an_empty_chunk (test_eventscan.TestR2EndpointsAndSchedule.test_R2_T_9_one_endpoint_rereads_an_empty_chunk) |
| R2E7 | KILLED | 7.0 s | R2-T-9: the endpoint's head is not re-checked before an empty chunk is trusted | test_R2_T_9_a_head_that_falls_back_on_the_reread_is_refused (test_eventscan.TestR2EndpointsAndSchedule.test_R2_T_9_a_head_that_falls_back_on_the_reread_is_refused) |
| R2E8 | KILLED | 7.0 s | R2-T-9: the dev lock's block timestamp is taken from a block whose hash is not the log's | test_R2_T_9_block_hash_must_match (test_eventscan.TestR2EndpointsAndSchedule.test_R2_T_9_block_hash_must_match) |
| R2E9 | KILLED | 7.1 s | R2-T-10: a null / non-list eth_getLogs answer is not an RPC failure | test_R2_T_10_a_non_list_answer_is_an_rpc_failure (test_eventscan.TestR2EndpointsAndSchedule.test_R2_T_10_a_non_list_answer_is_an_rpc_failure) |
| R2E10 | KILLED | 7.0 s | R2-T-9: an endpoint that refused even one block is asked for every chunk again | test_R2_T_9_an_endpoint_that_serves_no_logs_is_reported_not_trusted (test_eventscan.TestR2EndpointsAndSchedule.test_R2_T_9_an_endpoint_that_serves_no_logs_is_reported_not_trusted) |
| RE1 | KILLED | 6.9 s | RA-T-3: the scan takes a loopback node for any config | test_RA_T_3_loopback_only_with_a_rehearsal_config (test_eventscan.TestChunking.test_RA_T_3_loopback_only_with_a_rehearsal_config) |
| RE2 | KILLED | 7.0 s | RA-T-5: a block answer for another number is accepted | test_RA_T_5_block_timestamp_must_be_the_asked_block (test_eventscan.TestChunking.test_RA_T_5_block_timestamp_must_be_the_asked_block) |
| RX1 | KILLED | 0.0 s | 10-08 backlog item 6: a FAILed skip ceiling exits 0 again (CI and scripts would read a FAIL as a pass) | test_item6_all_skips_over_12_percent_exits_one (test_replay_exit.ExitStatus.test_item6_all_skips_over_12_percent_exits_one) |
