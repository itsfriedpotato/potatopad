/**
 * SUBJECT RESOLUTION - which real contract is this double standing in for.
 *
 * The only judgement in the census, so it is made from evidence in the tree and
 * every row records WHICH signal decided it. In strength order:
 *
 *   INHERIT   the double declares `is IArgusDividendTracker`, directly or
 *             through a base. The double's own statement about which slot it
 *             fills, checked by the compiler. Strongest.
 *   SLOT      the double answers a production interface's selectors. Solidity
 *             reaches a double only through a declared slot, so the interface
 *             it best covers is the slot it fills.
 *   NAME      `MockDividendTracker` -> `ArgusDividendTracker`. Weakest, and
 *             disclosed as such: a name is a claim, and this census exists
 *             because a claim was believed.
 *
 * 🔴 THE ORDER WAS FOUND BY BEING WRONG. A first cut put NAME above INHERIT and
 * paired every `*Tracker` with `ArgusV4RewardTracker`. `InertTracker` and its
 * two subclasses in `test/utils/Fixtures.sol` declare `is IArgusDividendTracker`
 * - the v3 interface - so the run reported six ACCIDENTAL divergences that were
 * the v3 dividend surface being measured against the v4 reward contract. With
 * the subject right, all six are CLEAN. A census with a sloppy subject map
 * manufactures exactly the findings it was told not to manufacture.
 *
 * A double no signal resolves is reported UNRESOLVED, never quietly dropped.
 */

/** Production slots mapped to the real thing behind them. */
export const SLOT_REAL = {
    // First-party: the real contract compiles here, so it is artifact-to-artifact.
    IArgusDividendTracker: {kind: "src", names: ["ArgusDividendTracker"]},
    IArgusDividendTrackerSync: {kind: "src", names: ["ArgusDividendTracker"]},
    IArgusTaxProcessor: {kind: "src", names: ["ArgusTaxProcessor"]},
    IArgusTaxToken: {kind: "src", names: ["ArgusTaxToken"]},
    IArgusV4LaunchToken: {kind: "src", names: ["ArgusV4LaunchToken"]},

    // Third-party: nothing local compiles these, so the real surface is read off
    // the deployment. Labels index tools/census/onchain-cache.json.
    IUniswapV3Factory: {kind: "chain", label: "V3_FACTORY"},
    IUniswapV3Pool: {kind: "chain", label: "REF_POOL"},
    INonfungiblePositionManager: {kind: "chain", label: "NPM"},
    IV4PositionManager: {kind: "chain", label: "V4_POSITION_MANAGER"},
    IV4PositionManagerPad: {kind: "chain", label: "V4_POSITION_MANAGER"},
    IV4PoolManager: {kind: "chain", label: "V4_POOL_MANAGER"},
    IV4StateView: {kind: "chain", label: "V4_STATE_VIEW"},
    IPermit2: {kind: "chain", label: "PERMIT2"},

    // ---- the HOOKED line (origin/remediate/v4-portal-treasury-ceiling) ----
    // Seven further hand-rolled minimal interfaces onto contracts nothing here
    // compiles. This is the shape most exposed to the defect class - a
    // hand-written declaration of somebody else's contract, believed by the
    // compiler - so they are mapped and checked rather than skipped because
    // they live on the other branch.
    IArgusV4RewardTrackerMin: {kind: "src", names: ["ArgusV4RewardTracker"]},
    IArgusV4HookedTokenMin: {kind: "src", names: ["ArgusV4LaunchToken"]},
    IArgusV4HookedLockerMin: {kind: "src", names: ["ArgusV4HookedLocker"]},
    IArgusV4LaunchTokenView: {kind: "src", names: ["ArgusV4LaunchToken"]},
    IPermit2Approve: {kind: "chain", label: "PERMIT2"},
    IV4PoolManagerSwap: {kind: "chain", label: "V4_POOL_MANAGER"},
    IV4StateViewMin: {kind: "chain", label: "V4_STATE_VIEW"},
    IV4PoolManagerTake: {kind: "chain", label: "V4_POOL_MANAGER"},

    // A generic counterparty, not one deployment: "some ERC-20 a launch meets".
    // There is no single real contract to diff against, so these are surfaced
    // as a class and judged on intent rather than on a selector set.
    IERC20: {kind: "class", class: "erc20"},
    IERC20Metadata: {kind: "class", class: "erc20"},
    IERC20Decimals: {kind: "class", class: "erc20"},
    IWETH9: {kind: "class", class: "erc20"},
};

/** Concrete first-party types `src/` casts to directly, with no interface between. */
export const CONCRETE_REAL = {
    ArgusV4RewardTracker: {kind: "src", names: ["ArgusV4RewardTracker"]},
    ArgusV4FeeLocker: {kind: "src", names: ["ArgusV4FeeLocker"]},
    ArgusFeeLocker: {kind: "src", names: ["ArgusFeeLocker"]},
    ArgusV4LaunchToken: {kind: "src", names: ["ArgusV4LaunchToken"]},
    ArgusTaxToken: {kind: "src", names: ["ArgusTaxToken"]},
    ArgusTaxProcessor: {kind: "src", names: ["ArgusTaxProcessor"]},
    ArgusDividendTracker: {kind: "src", names: ["ArgusDividendTracker"]},
    ArgusV4HookedLocker: {kind: "src", names: ["ArgusV4HookedLocker"]},
    ArgusV4HookedSplitter: {kind: "src", names: ["ArgusV4HookedSplitter"]},
    ArgusV4TaxHook: {kind: "src", names: ["ArgusV4TaxHook"]},
};

/** Name fallback, applied ONLY when INHERIT and SLOT both fail. */
const NAME_RULES = [
    [/^Mock(V3)?Pool$|Pool$/, "IUniswapV3Pool"],
    [/Npm$|NPM$/, "INonfungiblePositionManager"],
    [/Posm$/, "IV4PositionManager"],
    [/StateView$/, "IV4StateView"],
];

/** Every base of `name`, transitively, within the declaration set. */
export function allBases(name, declByName, seen = new Set()) {
    const d = declByName.get(name);
    if (!d) return seen;
    for (const b of d.bases) {
        if (seen.has(b)) continue;
        seen.add(b);
        allBases(b, declByName, seen);
    }
    return seen;
}

/**
 * @param d          the double's artifact
 * @param prodIfaces production interfaces (compiled, from src/)
 * @param declByName source declarations, for inheritance
 */
export function resolve(d, prodIfaces, declByName, srcConcrete = new Set(), concreteSrc = []) {
    const answered = new Set(d.selectors.keys());
    const bases = allBases(d.name, declByName);

    // HARNESS FIRST, AND IT IS NOT A DOUBLE. A contract that inherits a real
    // production contract IS that contract plus some test accessors - it does
    // not stand in for anything, so it cannot answer a selector "the real one
    // does not have" in any sense that could mislead a test.
    //
    // 🔴 Without this, `ArgusV4HookedPortalHarness` on the hooked line resolved
    // by SLOT to `IArgusV4LaunchTokenView` and the census printed SIXTEEN name
    // collisions - `launch(...)`, `positionManager()`, `POOL_FEE()` - every one
    // of them the harness correctly inheriting the Portal it extends. Noise
    // from a wrong subject reads exactly like a finding, which is how a census
    // starts costing more than it saves.
    for (const b of bases) {
        if (srcConcrete.has(b)) return {signal: "INHERIT", slot: b, role: "harness", detail: `is ${b}, the real contract`};
    }

    // INHERIT a production slot - the double's own statement, compiler-checked.
    for (const b of bases) {
        if (SLOT_REAL[b]) return {signal: "INHERIT", slot: b, detail: `is ${b}`};
        if (CONCRETE_REAL[b]) return {signal: "INHERIT", slot: b, detail: `is ${b}`};
    }

    // SLOT - scored by PRECISION FIRST: what fraction of THIS DOUBLE'S surface
    // the candidate explains. Coverage alone answers "how much of the interface
    // is filled", which is the wrong question - a three-function stub fills
    // little of anything - and it picked `IArgusDividendTracker` for
    // `TrackerImpostor`, a double whose six selectors are ALL
    // `ArgusV4RewardTracker`'s. Precision picks the contract the double is
    // actually shaped like; coverage breaks ties.
    //
    // Candidates include CONCRETE production contracts, not only interfaces,
    // because `src/` reaches the v4 reward tracker through the concrete type
    // (`ArgusV4RewardTracker(payable(tracker))`) with no interface in between,
    // so a doubles-for-the-tracker has no interface to be matched against.
    const candidates = [...prodIfaces, ...concreteSrc];
    const scored = candidates
        .map((i) => {
            const hit = [...i.selectors.keys()].filter((s) => answered.has(s)).length;
            return {
                iface: i.name,
                hit,
                of: i.selectors.size,
                cover: i.selectors.size ? hit / i.selectors.size : 0,
                precision: answered.size ? hit / answered.size : 0,
            };
        })
        .filter((s) => s.hit > 0)
        .sort((a, b) => b.precision - a.precision || b.cover - a.cover || b.hit - a.hit);

    const best = scored[0];
    if (best && (best.precision >= 0.6 || best.cover >= 0.5 || best.hit >= 4)) {
        return {
            signal: best.precision >= 0.6 ? "SLOT" : "SLOT-WEAK",
            slot: best.iface,
            detail: `${best.hit}/${best.of} of ${best.iface}; ${Math.round(best.precision * 100)}% of the double's own surface`,
        };
    }

    // SLOT-WEAK. A minimal stub covers too little of anything to name its slot
    // confidently, and 31 of them were being reported UNRESOLVED and therefore
    // MEASURED AGAINST NOTHING. An unexamined population is the census's blind
    // spot, not its scope, so they resolve to their best candidate and the
    // signal says how thin the evidence is. The two checks that then run on them
    // - reachability-scoped cross-contract conflation, and return-type
    // divergence on a shared selector - both require the real contract to be
    // involved, so a wrong subject produces a disclosed note, not a finding.
    if (best) {
        return {signal: "SLOT-WEAK", slot: best.iface, detail: `only ${best.hit}/${best.of} of ${best.iface}`};
    }

    // NAME - disclosed as the weak one.
    for (const [re, slot] of NAME_RULES) {
        if (re.test(d.name)) return {signal: "NAME", slot, detail: `name matches ${slot}`};
    }

    return {signal: "UNRESOLVED", slot: null, detail: best ? `best overlap only ${best.hit}/${best.of} of ${best.iface}` : "answers nothing production sends"};
}

/**
 * DELIBERATE INTENT. A double whose whole purpose is to misbehave is not a
 * defect, and the census must not report it as one - but it must say it looked.
 *
 * Intent is read from the double's NAME, which in this tree is consistently
 * descriptive (`LyingTotalSupplyToken`, `RevertingTracker`, `TrackerImpostor`).
 * That is a weak signal used for a weak purpose: it never clears a divergence
 * on its own, it only records which axis the author declared. A deliberate
 * double diverging on an axis its name does not name is the hard case, and it
 * stays flagged.
 */
const INTENT = [
    [/^Lying|LyingTotalSupply/, "lies about a value"],
    [/Impostor$/, "impersonates without being"],
    [/^Reverting|^Revert|Refusing|Rejector$|Rejecting|Refuser$/, "reverts where the real one answers"],
    [/GasBurning|GasHungry|GasGriefing|GasCliff|StipendBurner|StipendEater|Burner$/, "burns gas"],
    [/Reenter|Reentrant|Reentering/, "re-enters"],
    [/^Fee(OnTransfer)?|Rebase|SixDecimal|NoDecimals|FalseReturning|NoReturnData|ShortPaying|WrongCurrency/, "non-standard ERC-20 behaviour"],
    [/Mintable|Preminting|HiddenPremint|Inflates|PostLaunchMintable/, "mints when it should not"],
    [/MaxWallet|Blocks|Blocklisted|Blocklist|Deaf|Mute|Quiet/, "blocks or ignores a transfer"],
    [/Attacker$|Attack|Sniper|Predatory|Decoy|Bomb|Diluter|Donate|Griefing/, "adversarial by construction"],
    [/Defective|Broken|Breakable|Down|Inert|Noop|Stub/, "degraded on purpose"],
    [/Toggling|Togglor|Toggler|Configurable|Drivable|Movable|Markable|Marked/, "test-driven state"],
];

export function declaredIntent(name) {
    for (const [re, why] of INTENT) if (re.test(name)) return why;
    return null;
}
