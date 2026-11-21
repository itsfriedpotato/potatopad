#!/usr/bin/env python3
"""Mutation pass over contracts-migrate, on a scratch copy. Nothing in the working tree is touched.

    python3 -I tools/migrate-checks/scripts/mutants.py <empty scratch dir> [--check] [--only substring]

M1 and M1.1 kept their mutant lists in session scratch space, so nobody could re-run them. They live here now. Each mutant
breaks one requirement and is tried in layers, stopping at the first that kills it: unit, fuzz and parity; then the 18/18
invariants; then the fork lane. --check only confirms every pattern still matches exactly once, and runs no forge at all.
Run it alone: it is a forge campaign. It deletes ARC_RPC_URL from the environment below the fork layer, and never prints it.
"""
import os, re, shutil, subprocess, sys, time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3] / "contracts-migrate"
S, D = "src/ArgusMigration.sol", "script/DeployArgusMigration.s.sol"

M1 = [
    (S, "R-1 skip depositEnd duration", "depositEnd = block.timestamp + depositDuration;", "depositEnd = block.timestamp + depositDuration + 1;"),
    (S, "R-2 window off-by-one", "if (block.timestamp >= depositEnd) revert DepositWindowClosed(depositEnd);", "if (block.timestamp > depositEnd) revert DepositWindowClosed(depositEnd);"),
    (S, "R-2 no proof check", "        if (block.timestamp >= depositEnd) revert DepositWindowClosed(depositEnd);\n        _verify(msg.sender, snapshotBalance, proof);\n", "        if (block.timestamp >= depositEnd) revert DepositWindowClosed(depositEnd);\n"),
    (S, "R-2 cap off-by-one", "if (cumulative > snapshotBalance) revert ExceedsSnapshotBalance(cumulative, snapshotBalance);\n\n        deposited", "if (cumulative > snapshotBalance + 1) revert ExceedsSnapshotBalance(cumulative, snapshotBalance);\n\n        deposited"),
    (S, "R-2 credits amount not delta", "credited = token.balanceOf(address(this)) - before;", "credited = amount;"),
    (S, "R-2 single hash leaf", "keccak256(bytes.concat(keccak256(abi.encode(holder, snapshotBalance))))", "keccak256(abi.encode(holder, snapshotBalance))"),
    (S, "R-3 window off-by-one", "if (block.timestamp < depositEnd) revert DepositWindowStillOpen(depositEnd);", "if (block.timestamp + 1 < depositEnd) revert DepositWindowStillOpen(depositEnd);"),
    (S, "R-3 withdraws totalDeposited only", "uint256 amount = oldToken.balanceOf(address(this));\n        withdrawnAmount", "uint256 amount = totalDeposited;\n        withdrawnAmount"),
    (S, "R-4 cancel after withdraw", "if (phase != Phase.Created && phase != Phase.Open) revert WrongPhase(phase);", "if (phase != Phase.Created && phase != Phase.Open && phase != Phase.Withdrawn) revert WrongPhase(phase);"),
    (S, "R-4 stale no grace", "uint256 cancelableAt = depositEnd + cancelGrace;", "uint256 cancelableAt = depositEnd;"),
    (S, "R-4 refund repeat", "        refunded[msg.sender] = true;\n", "        \n"),
    (S, "R-5 old as new allowed", "newToken_ == address(0) || newToken_ == address(oldToken) || newToken_", "newToken_ == address(0) || newToken_"),
    (S, "R-5 burnAt off", "burnAt = block.timestamp + claimDuration;", "burnAt = block.timestamp + claimDuration + 1;"),
    (S, "R-6 double claim", "        claimed[msg.sender] = true;\n", ""),
    (S, "R-6 claim after burnAt", "if (block.timestamp >= burnAt) revert ClaimWindowClosed(burnAt);\n        if (claimed", "if (block.timestamp > burnAt) revert ClaimWindowClosed(burnAt);\n        if (claimed"),
    (S, "R-6 ceil payout", "uint256 entitlement = Math.mulDiv(deposited[msg.sender], rateWad, WAD, Math.Rounding.Floor);", "uint256 entitlement = Math.mulDiv(deposited[msg.sender], rateWad, WAD, Math.Rounding.Ceil);"),
    (S, "R-6 no outstanding decrement", "        outstanding -= entitlement;\n", ""),
    (S, "R-8 early burn", "if (block.timestamp < burnAt) revert ClaimWindowStillOpen(burnAt);", "if (block.timestamp + 1 < burnAt) revert ClaimWindowStillOpen(burnAt);"),
    (S, "R-8 burns only new", "if (oldAmount != 0) oldToken.safeTransfer(BURN_ADDRESS, oldAmount);", ""),
    (S, "R-8 burn to owner", "newToken_.safeTransfer(BURN_ADDRESS, newAmount);", "newToken_.safeTransfer(owner(), newAmount);"),
    (S, "R-11 renounce allowed", "        revert RenounceDisabled();\n", ""),
    (S, "guard off claim", "function claim() external nonReentrant inPhase", "function claim() external inPhase"),
    (S, "guard off refund", "function refund() external nonReentrant inPhase", "function refund() external inPhase"),
    (S, "constructor penalty bound", "if (latePenaltyBps_ > MAX_LATE_PENALTY_BPS) revert PenaltyTooHigh(latePenaltyBps_);", ""),
]
# M1's other three (reserve ignores outstanding, no reserve check, reserve view past burnAt) broke code v1.4 removed.

M1_1 = [
    (D, "lenient parse via envOr", "return vm.parseUint(text);", "text; return vm.envOr(name, defaultValue);"),
    (D, "default deposit 61d", '"MIGRATE_DEPOSIT_DURATION", 14 days', '"MIGRATE_DEPOSIT_DURATION", 61 days'),
    (D, "default claim 366d", '"MIGRATE_CLAIM_DURATION", 90 days', '"MIGRATE_CLAIM_DURATION", 366 days'),
    (D, "default penalty 2501", '"MIGRATE_LATE_PENALTY_BPS", 2_500', '"MIGRATE_LATE_PENALTY_BPS", 2_501'),
    (D, "default grace 91d", '"MIGRATE_CANCEL_GRACE", 30 days', '"MIGRATE_CANCEL_GRACE", 91 days'),
    (D, "deployer default not the sender", "bytes(deployerText).length == 0 ? msg.sender : vm.parseAddress(deployerText)", "bytes(deployerText).length == 0 ? address(1) : vm.parseAddress(deployerText)"),
    (D, "penalty truncates", 'if (c.latePenaltyBps > type(uint16).max) revert ValueTooLarge("MIGRATE_LATE_PENALTY_BPS", c.latePenaltyBps);', ""),
]
for n, v in [("MIN_DEPOSIT_DURATION", "1 days"), ("MAX_DEPOSIT_DURATION", "60 days"), ("MIN_CLAIM_DURATION", "30 days"), ("MAX_CLAIM_DURATION", "365 days"), ("MIN_CANCEL_GRACE", "7 days"), ("MAX_CANCEL_GRACE", "90 days")]:
    for d in ("- 1", "+ 1"):
        M1_1.append((D, f"{n} {d}", f"{n} = {v};", f"{n} = {v} {d};"))
for n, lo, hi in [("DEPOSIT", "MIN_DEPOSIT_DURATION", "MAX_DEPOSIT_DURATION"), ("CLAIM", "MIN_CLAIM_DURATION", "MAX_CLAIM_DURATION"), ("CANCEL", "MIN_CANCEL_GRACE", "MAX_CANCEL_GRACE")]:
    field = {"DEPOSIT": "depositDuration", "CLAIM": "claimDuration", "CANCEL": "cancelGrace"}[n]
    env = {"DEPOSIT": "MIGRATE_DEPOSIT_DURATION", "CLAIM": "MIGRATE_CLAIM_DURATION", "CANCEL": "MIGRATE_CANCEL_GRACE"}[n]
    M1_1.append((D, f"drop check {env}", f'_requireWithin("{env}", c.{field}, {lo}, {hi});', ""))
M1_1 += [
    (D, "min < to <=", "value < min", "value <= min"),
    (D, "max > to >=", "value > max", "value >= max"),
    (D, "exempt 31337", "if (value < min || value > max) revert", "if (block.chainid != LOCAL_CHAIN_ID && (value < min || value > max)) revert"),
    (D, "exempt Arc", "if (value < min || value > max) revert", "if (block.chainid == LOCAL_CHAIN_ID && (value < min || value > max)) revert"),
]

M1_3 = [
    # The deadline and the bounds.
    (S, "R-7 no zero payout check", "if (payout == 0) revert ZeroPayout();", ""),
    # The callbacks.
    # Equivalent by construction, and expected to survive: the line above it has just required owed == credited.
    # Direction and pinning.
    # Accounting.
    (S, "R-7 total not written", "        totalLateDeposited += credited;\n", ""),
    (S, "R-7 penalty not counted", "        totalPenaltyHeld += penalty;\n", ""),
    (S, "R-7 total paid not counted", "        totalLatePaid += payout;\n", ""),
    (S, "R-8 penalty counter not cleared", "        totalPenaltyHeld = 0;\n", ""),
    # R-5 and the constructor.
    (S, "R-5 no launch check", "if (r.poolId == bytes32(0)) revert NotAPortal9Launch(token);", ""),
    (S, "R-5 no quote check", "if (r.quote != quote) revert WrongLaunchQuote(r.quote);", ""),
    (S, "R-5 no pool id check", "if (derived != r.poolId) revert LaunchPoolMismatch(r.poolId, derived);", ""),
    (S, "R-5 quote as new allowed", "newToken_ == address(oldToken) || newToken_ == address(quoteToken)", "newToken_ == address(oldToken)"),
    (S, "R-5 order inverted", "bool quoteIs0 = quote < token;", "bool quoteIs0 = quote > token;"),
    (S, "ctor pool tokens unchecked", "if (old == quote || (!oldIs0 && !(token0 == quote && token1 == old))) revert InvalidSourcePool(token0, token1);", ""),
    (S, "ctor pool order ignored", "oldIs0 = token0 == old && token1 == quote;", "oldIs0 = true;"),
    (S, "ctor quote zero allowed", "oldToken_ == address(0) || quoteToken_ == address(0) || sourcePool_", "oldToken_ == address(0) || sourcePool_"),
    # R-13.
    (D, "R-13 owner need not be the Safe", "if (c.owner != c.safe) revert OwnerIsNotTheSafe(c.owner, c.safe);", ""),
    (D, "R-13 Safe needs no code", "if (c.owner.code.length == 0) revert OwnerHasNoCode(c.owner, block.chainid);", ""),
    (D, "R-13 local exemption back", "if (c.owner.code.length == 0) revert", "if (c.owner.code.length == 0 && block.chainid != LOCAL_CHAIN_ID) revert"),
    (D, "R-13 quote unchecked", 'if (quoteToken != wantQuote) revert UnexpectedAddress("MIGRATE_QUOTE_TOKEN", quoteToken, wantQuote);', ""),
    (D, "R-13 pool unchecked", 'if (sourcePool != wantPool) revert UnexpectedAddress("MIGRATE_SOURCE_POOL", sourcePool, wantPool);', ""),
    (D, "R-13 portal unchecked", 'if (portal != wantPortal) revert UnexpectedAddress("MIGRATE_PORTAL", portal, wantPortal);', ""),
    (D, "R-13 manager unchecked", "if (manager != ARC_POOL_MANAGER) revert WrongPoolManager(manager, ARC_POOL_MANAGER);", ""),
    (D, "R-13 other chains allowed", "if (block.chainid != ARC_CHAIN_ID) revert UnsupportedChain(block.chainid);", ""),
    (D, "R-13 other old tokens allowed", "if (oldToken != KAIRO) revert NoSourcePoolForOldToken(oldToken, block.chainid);", ""),
    (D, "R-13 unpinned portal allowed", 'if (portal == address(0)) revert ExpectedAddressNotPinned("portal", block.chainid);', ""),
]

# R9-08 (M1.10): the four timing values are pinned on Arc. Killed by test/DeployScript.t.sol's DeployScriptArcPinsTest.
M1_10 = []
for n, v in [("ARC_DEPOSIT_DURATION", "1_209_600"), ("ARC_CLAIM_DURATION", "7_776_000"), ("ARC_CANCEL_GRACE", "2_592_000"), ("ARC_LATE_PENALTY_BPS", "2_500")]:
    for d in ("- 1", "+ 1"):
        M1_10.append((D, f"R9-08 {n} {d}", f"{n} = {v};", f"{n} = {v} {d};"))
for env, field, pin in [("MIGRATE_DEPOSIT_DURATION", "depositDuration", "ARC_DEPOSIT_DURATION"), ("MIGRATE_CLAIM_DURATION", "claimDuration", "ARC_CLAIM_DURATION"), ("MIGRATE_CANCEL_GRACE", "cancelGrace", "ARC_CANCEL_GRACE"), ("MIGRATE_LATE_PENALTY_BPS", "latePenaltyBps", "ARC_LATE_PENALTY_BPS")]:
    M1_10.append((D, f"R9-08 drop pin {env}", f'_requirePinned("{env}", c.{field}, {pin});', ""))
M1_10 += [
    (D, "R9-08 pins off Arc", "if (block.chainid == ARC_CHAIN_ID) {\n            _requirePinned", "if (block.chainid != ARC_CHAIN_ID) {\n            _requirePinned"),
    (D, "R9-08 pin != to <", "if (value != pinned)", "if (value < pinned)"),
    (D, "R9-08 pin != to >", "if (value != pinned)", "if (value > pinned)"),
]

# HH5 and HH6 (M1.12): the late reserve. The 52 M1..M1.3 mutants of code HH5 removed (the swaps, the min-outs, the deadline, the surplus
# bound, the stored pool key, quoteToken's protection) are retired with it; the limit and rescue ones are restated here on the new lines.
HH5 = [
    (S, "HH5 rate over D + L/2", "uint256 rate = Math.mulDiv(credited, WAD, d + late, Math.Rounding.Floor);", "uint256 rate = Math.mulDiv(credited, WAD, d + late / 2, Math.Rounding.Floor);"),
    (S, "HH5 rate rounds up", "uint256 rate = Math.mulDiv(credited, WAD, d + late, Math.Rounding.Floor);", "uint256 rate = Math.mulDiv(credited, WAD, d + late, Math.Rounding.Ceil);"),
    (S, "HH5 stated rate unchecked", "        if (rate != rateWad_) revert RateMismatch(rateWad_, rate);\n", ""),
    (S, "HH5 nothing-to-migrate unchecked", "        if (d + late == 0) revert NothingToMigrate();\n", ""),
    (S, "HH5 no root required", "        if (n == 0) revert NoEligibilityRoot();\n        uint256 late = eligibilityRoots[n - 1].lateTotal;", "        uint256 late = n == 0 ? 0 : eligibilityRoots[n - 1].lateTotal;"),
    (S, "HH5 first root's L, not the latest", "uint256 late = eligibilityRoots[n - 1].lateTotal;", "uint256 late = eligibilityRoots[0].lateTotal;"),
    (S, "HH5 outstanding zero", "        outstanding = Math.mulDiv(d, rate, WAD, Math.Rounding.Floor);\n        lateTotal = late;", "        outstanding = 0;\n        lateTotal = late;"),
    (S, "HH5 reserve rounds up", "uint256 reserve = Math.mulDiv(late, rate, WAD, Math.Rounding.Floor);", "uint256 reserve = Math.mulDiv(late, rate, WAD, Math.Rounding.Ceil);"),
    (S, "HH5 reserve not set", "        lateReserve = reserve;\n", ""),
    (S, "HH5 late gross rounds up", "uint256 gross = Math.mulDiv(credited, rateWad, WAD, Math.Rounding.Floor);", "uint256 gross = Math.mulDiv(credited, rateWad, WAD, Math.Rounding.Ceil);"),
    (S, "HH5 pays the gross", "        uint256 payout = Math.mulDiv(gross, BPS - latePenaltyBps, BPS, Math.Rounding.Floor);\n        if (payout == 0) revert ZeroPayout();", "        uint256 payout = gross;\n        if (payout == 0) revert ZeroPayout();"),
    (S, "HH5 penalty inverted", "        uint256 payout = Math.mulDiv(gross, BPS - latePenaltyBps, BPS, Math.Rounding.Floor);\n        if (payout == 0) revert ZeroPayout();", "        uint256 payout = Math.mulDiv(gross, latePenaltyBps, BPS, Math.Rounding.Floor);\n        if (payout == 0) revert ZeroPayout();"),
    (S, "HH5 no zero-payout check", "        if (payout == 0) revert ZeroPayout();\n        uint256 remaining", "        uint256 remaining"),
    (S, "HH5 no reserve check", "        if (gross > remaining) revert LateReserveExhausted(remaining, gross);\n", ""),
    (S, "HH5 reserve draws only the payout", "lateReserve = remaining - gross;", "lateReserve = remaining - payout;"),
    (S, "HH5 late draws on-time", "        lateReserve = remaining - gross;\n", "        outstanding -= gross;\n"),
    (S, "HH5 old not burned", "        oldToken.safeTransfer(BURN_ADDRESS, credited);\n", ""),
    (S, "HH5 penalty not held", "        totalPenaltyHeld += penalty;\n        oldToken.safeTransfer", "        oldToken.safeTransfer"),
    (S, "HH5 late not recorded", "        lateDeposited[msg.sender] += credited;\n", ""),
    (S, "HH5 late limit skipped", "        if (already > limit || credited > limit - already) revert ExceedsEligibleBalance(limit, already, credited);\n\n        uint256 gross", "\n        uint256 gross"),
    (S, "HH5 late limit ignores the on-time deposit", "uint256 already = deposited[msg.sender] + lateDeposited[msg.sender];\n        if (already > limit || credited", "uint256 already = lateDeposited[msg.sender];\n        if (already > limit || credited"),
    (S, "HH5 late no burnAt check", "        if (block.timestamp >= burnAt) revert ClaimWindowClosed(burnAt);\n        uint256 limit = _lateLimit(msg.sender, snapshotBalance, proof, eligibility);", "        uint256 limit = _lateLimit(msg.sender, snapshotBalance, proof, eligibility);"),
    (S, "HH5 guard off late claim", "        external\n        nonReentrant\n        inPhase(Phase.Claiming)\n    {\n        if (block.timestamp >= burnAt) revert ClaimWindowClosed(burnAt);\n        uint256 limit", "        external\n        inPhase(Phase.Claiming)\n    {\n        if (block.timestamp >= burnAt) revert ClaimWindowClosed(burnAt);\n        uint256 limit"),
    (S, "HH5 burnAll leaves the reserve counter", "        lateReserve = 0;\n", ""),
    (S, "HH5 LateTotalRises removed", "            if (lateTotal_ > previous) revert LateTotalRises(previous, lateTotal_);\n", ""),
    (S, "HH5 LateTotalRises > to >=", "if (lateTotal_ > previous) revert LateTotalRises(previous, lateTotal_);", "if (lateTotal_ >= previous) revert LateTotalRises(previous, lateTotal_);"),
    (S, "HH5 root's lateTotal not stored", "EligibilityRoot({root: root, checkpointBlock: checkpointBlock, lateTotal: lateTotal_})", "EligibilityRoot({root: root, checkpointBlock: checkpointBlock, lateTotal: 0})"),
    (S, "HH5 rescue old allowed", "if (token == address(oldToken) || token == newToken) revert ProtectedToken();", "if (token == newToken) revert ProtectedToken();"),
    (S, "HH5 rescue new allowed", "if (token == address(oldToken) || token == newToken) revert ProtectedToken();", "if (token == address(oldToken)) revert ProtectedToken();"),
    (S, "HH5 latePayoutOf diverges", "        gross = Math.mulDiv(oldIn, rateWad, WAD, Math.Rounding.Floor);", "        gross = Math.mulDiv(oldIn, rateWad, WAD, Math.Rounding.Ceil);"),
    (S, "ctor portal manager unchecked (HH5 line)", "        if (IArgusPortal9(portal_).poolManager().code.length == 0) revert InvalidPortal();\n", ""),
]

GROUPS = [("M1", M1), ("M1.1", M1_1), ("M1.3", M1_3), ("M1.10", M1_10), ("HH5", HH5)]


def run(workdir, env, args):
    out = subprocess.run(["forge", "test", *args], cwd=workdir, env=env, capture_output=True, text=True)
    text = out.stdout + out.stderr
    if "Compiler run failed" in text:
        return "COMPILE", None
    m = re.search(r"(\d+) tests passed, (\d+) failed", text)
    if not m:
        return "NORESULT", None
    return int(m.group(2)), text


def main():
    args = sys.argv[1:]
    if not args:
        sys.exit(__doc__)
    work = Path(args[0]).resolve() / "cm"
    check = "--check" in args
    only = args[args.index("--only") + 1] if "--only" in args else None
    total = sum(len(g) for _, g in GROUPS)
    missing = []
    for group, muts in GROUPS:
        for f, name, a, _ in muts:
            count = (ROOT / f).read_text().count(a)
            if count != 1:
                missing.append((group, name, count))
    print(f"{total} mutants, {len(missing)} patterns not matching exactly once: {missing}", flush=True)
    if check or missing:
        sys.exit(1 if missing else 0)

    shutil.rmtree(work, ignore_errors=True)
    work.mkdir(parents=True)
    for item in ("src", "script", "test", "foundry.toml", "remappings.txt"):
        src = ROOT / item
        (shutil.copytree if src.is_dir() else shutil.copy)(src, work / item)
    (work / "lib").symlink_to(ROOT / "lib")
    offline = {k: v for k, v in os.environ.items() if k != "ARC_RPC_URL"}
    offline["FOUNDRY_FUZZ_RUNS"] = "256"
    offline["FOUNDRY_INVARIANT_RUNS"] = "64"
    offline["FOUNDRY_INVARIANT_DEPTH"] = "100"
    online = {**os.environ, "FOUNDRY_FUZZ_RUNS": "32", "FOUNDRY_INVARIANT_RUNS": "1", "FOUNDRY_INVARIANT_DEPTH": "1"}
    layers = [
        ("unit/fuzz/parity", offline, ["--no-match-path", "test/fork/*", "--no-match-contract", "Invariant"]),
        ("invariants 18/18", offline, ["--match-contract", "Invariant18to18"]),
        ("fork lane", online, ["--match-path", "test/fork/*"]),
    ]
    tally = {}
    survivors = []
    started = time.time()
    for group, muts in GROUPS:
        killed = 0
        for f, name, a, b in muts:
            if only and only not in name:
                continue
            target = work / f
            base = target.read_text()
            text = base.replace(a, b, 1)
            if "block.chainid" in b and "private pure {" in text:
                text = text.replace("private pure {", "private view {")
            target.write_text(text)
            verdict = None
            for label, env, flags in layers:
                failed, _ = run(work, env, flags)
                if failed == "COMPILE":
                    verdict = "DID NOT COMPILE"
                    break
                if failed == "NORESULT":
                    verdict = "NO RESULT"
                    break
                if failed:
                    verdict = f"killed by {label} ({failed} failed)"
                    killed += 1
                    break
            target.write_text(base)
            if verdict is None:
                verdict = "SURVIVED"
                survivors.append(f"{group}: {name}")
            elif verdict in ("DID NOT COMPILE", "NO RESULT"):
                survivors.append(f"{group}: {name} [{verdict}]")
            print(f"{group} | {name} | {verdict}", flush=True)
        tally[group] = (killed, len(muts))
    print(f"RESULT {tally} in {int(time.time() - started)}s", flush=True)
    print(f"NOT KILLED {survivors}", flush=True)


main()
