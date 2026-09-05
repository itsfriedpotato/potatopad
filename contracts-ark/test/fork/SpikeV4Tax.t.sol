// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {TickMath} from "../../src/libraries/TickMath.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";
import {ArcPrecompiles} from "../utils/Fixtures.sol";
import {
    ArcV4,
    DeltaLib,
    IPoolManagerMin,
    IStateViewMin,
    ModifyLiquidityParams,
    PoolKey,
    SwapParams
} from "../utils/ArcV4.sol";
import {DirectCustody, V4Swapper} from "./SpikeV4Custody.t.sol";

/*//////////////////////////////////////////////////////////////////////////
                        THE TAXED TOKEN UNDER TEST

    NOT a port of ArgusTaxToken. This is the smallest fixture that carries
    the SHAPE of its `_update` (src/ArgusTaxToken.sol:328-399), because the
    question is whether that shape survives v4 settlement, not whether that
    particular 787-line file compiles.

    What is faithfully reproduced, and why each matters:
      - the tax decision is made by comparing against ONE address, `mainPool`
      - BUY  = `from == mainPool`, skimmed out of the OUTBOUND transfer
      - SELL = `to == mainPool`, full value delivered, then a SURCHARGE taken
        from the payer's remaining balance and CLAMPED to it
      - an exemption list, so the LP provider is not taxed on its own open
//////////////////////////////////////////////////////////////////////////*/
contract MinimalTaxToken is ERC20 {
    /// @dev 0 = the Argus shape. 1 = skim the INBOUND leg too - the shape
    ///      `ArgusTaxToken.sol:358-362` says v3 forbids because the pool
    ///      re-reads its own balance. Whether v4 forbids it is Q2's second half.
    uint8 public mode;

    address public mainPool;
    uint16 public buyTaxBps;
    uint16 public sellTaxBps;
    mapping(address => bool) public isExempt;

    /// @notice Set by the LAST taxed transfer. Lets a test assert on what the
    ///         token itself decided, not only on balances that moved.
    string public lastBranch;

    constructor(uint256 supply) ERC20("TaxTok", "TAX") {
        // ORDER MATTERS, AND THE FIRST VERSION OF THIS FIXTURE GOT IT WRONG.
        // A mint has `from == address(0)`, and `mainPool` is still `address(0)`
        // at construction, so `from == mainPool` is TRUE and the mint takes the
        // BUY branch. It banked no tax only because `buyTaxBps` was still 0.
        // `ArgusTaxToken.sol:219` sets `isExempt[address(0)] = true` for exactly
        // this reason, immediately before its own `_mint` at `:224` - that line
        // is load-bearing, not decoration. Mirrored here.
        isExempt[address(0)] = true;
        isExempt[msg.sender] = true;
        _mint(msg.sender, supply);
    }

    function configure(address mainPool_, uint16 buyBps, uint16 sellBps, uint8 mode_) external {
        mainPool = mainPool_;
        buyTaxBps = buyBps;
        sellTaxBps = sellBps;
        mode = mode_;
    }

    function setExempt(address who, bool v) external {
        isExempt[who] = v;
    }

    function taxAccrued() external view returns (uint256) {
        return balanceOf(address(this));
    }

    /// @dev Mirrors `ArgusTaxToken._update`'s branch structure exactly.
    function _update(address from, address to, uint256 value) internal override {
        if (isExempt[from] || isExempt[to]) {
            super._update(from, to, value);
            return;
        }

        if (from == mainPool) {
            // BUY. ArgusTaxToken.sol:343-353.
            lastBranch = "BUY";
            uint256 taxTokens = (value * buyTaxBps) / 10_000;
            if (taxTokens != 0) {
                super._update(from, address(this), taxTokens);
                super._update(from, to, value - taxTokens);
            } else {
                super._update(from, to, value);
            }
        } else if (to == mainPool) {
            lastBranch = "SELL";
            if (mode == 0) {
                // ArgusTaxToken.sol:377-382. Pool gets the FULL value; the tax
                // is a surcharge on what the seller has left, clamped.
                super._update(from, to, value);
                uint256 surcharge = (value * sellTaxBps) / 10_000;
                uint256 remaining = balanceOf(from);
                if (surcharge > remaining) surcharge = remaining;
                if (surcharge != 0) super._update(from, address(this), surcharge);
            } else {
                // The forbidden shape: skim the INBOUND leg.
                uint256 taxTokens = (value * sellTaxBps) / 10_000;
                if (taxTokens != 0) {
                    super._update(from, address(this), taxTokens);
                    super._update(from, to, value - taxTokens);
                } else {
                    super._update(from, to, value);
                }
            }
        } else {
            lastBranch = "PLAIN";
            super._update(from, to, value);
        }
    }
}

/// @notice Buys by MINTING ERC-6909 claim tokens instead of `take`-ing the
///         ERC-20. Tests whether v4's claim-token path walks around a
///         fee-on-transfer token's `_update` entirely.
///
/// @dev `mint(address,uint256,uint256)` = `0x156e29f6` and
///      `burn(address,uint256,uint256)` = `0xf5298aca` are both present in the
///      deployed PoolManager runtime code - but per ground rule 3 that is not
///      proof of a function, so this contract exists to CALL them.
contract V4ClaimSwapper {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    function swapTakingClaims(PoolKey calldata key, bool zeroForOne, int256 amountSpecified, uint160 limit)
        external
        returns (int256)
    {
        bytes memory ret = PM.unlock(abi.encode(key, zeroForOne, amountSpecified, limit));
        return abi.decode(ret, (int256));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(PM), "not pm");
        (PoolKey memory key, bool zeroForOne, int256 amountSpecified, uint160 limit) =
            abi.decode(data, (PoolKey, bool, int256, uint160));

        int256 delta = PM.swap(
            key,
            SwapParams({zeroForOne: zeroForOne, amountSpecified: amountSpecified, sqrtPriceLimitX96: limit}),
            ""
        );

        _resolveOwed(key.currency0, DeltaLib.amount0(delta));
        _resolveOwed(key.currency1, DeltaLib.amount1(delta));
        _resolveCredit(key.currency0, DeltaLib.amount0(delta));
        _resolveCredit(key.currency1, DeltaLib.amount1(delta));
        return abi.encode(delta);
    }

    function _resolveOwed(address currency, int128 delta) private {
        if (delta < 0) {
            PM.sync(currency);
            IERC20(currency).transfer(address(PM), uint256(uint128(-delta)));
            PM.settle();
        }
    }

    /// @dev THE POINT. A credit is redeemed as an ERC-6909 CLAIM, not as a
    ///      token transfer, so no ERC-20 `_update` ever runs.
    function _resolveCredit(address currency, int128 delta) private {
        if (delta > 0) {
            (bool ok,) = ArcV4.POOL_MANAGER
                .call(
                    abi.encodeWithSignature(
                        "mint(address,uint256,uint256)",
                        address(this),
                        uint256(uint160(currency)),
                        uint256(uint128(delta))
                    )
                );
            require(ok, "6909 mint failed");
        }
    }

    receive() external payable {}
}

/*//////////////////////////////////////////////////////////////////////////
                                 Q2 - THE SPIKE

    Does the Argus tax mechanism survive v4 settlement?

    The pool shape is the one the custody spike measured as dominant on Arc:
    (token, 0x3600 USDC, fee 10000, tickSpacing 200) - six of the eleven live
    pools. Hooks are address(0) here on purpose: this asks whether the
    TOKEN-LEVEL mechanism survives, before any hook exists to rescue it.

    `mainPool` is set to the POOLMANAGER, because under v4 that is the only
    address a token can compare against - there is no per-pool contract. That
    substitution is not a modelling shortcut; it is the entire problem, and
    §2.5 is about what it costs.
//////////////////////////////////////////////////////////////////////////*/
abstract contract SpikeV4TaxBase is ArcPoolFixture {
    IPoolManagerMin internal constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);
    IStateViewMin internal constant SV = IStateViewMin(ArcV4.STATE_VIEW);

    uint24 internal constant FEE = ArcV4.FEE_1PCT;
    int24 internal constant SPACING = ArcV4.SPACING_1PCT;
    int256 internal constant LIQUIDITY = 5e15;

    uint256 internal constant PRICE_TOKENS18 = 1e18;
    uint256 internal constant PRICE_USDC6 = 100;
    uint256 internal constant SWAP_USDC6 = 5_000_000; // 5 USDC

    uint16 internal constant BUY_BPS = 500; // 5%
    uint16 internal constant SELL_BPS = 500; // 5%

    MinimalTaxToken internal token;
    PoolKey internal key;
    bytes32 internal poolId;
    int24 internal tickLower;
    int24 internal tickUpper;
    int24 internal startTick;
    DirectCustody internal lp;
    V4Swapper internal swapper;

    function setUp() public virtual {
        setUpArcFork();

        token = _deployTaxTokenBelowUsdc(1e27);
        require(!usdcIsToken0(address(token)), "token must be currency0");

        // THE SUBSTITUTION UNDER TEST: under v4 there is no pool contract, so
        // the only thing `mainPool` can be is the singleton.
        token.configure(ArcV4.POOL_MANAGER, BUY_BPS, SELL_BPS, 0);

        key = PoolKey({
            currency0: address(token), currency1: Arc.USDC, fee: FEE, tickSpacing: SPACING, hooks: address(0)
        });
        poolId = keccak256(abi.encode(key));

        startTick = PM.initialize(key, sqrtPriceX96For(address(token), PRICE_TOKENS18, PRICE_USDC6));
        tickLower = ((startTick / SPACING) + 1) * SPACING;
        tickUpper = tickLower + SPACING * 20;
        require(tickLower > startTick, "range must start above spot");

        // The LP is exempt, exactly as the Portal exempts the locker today.
        // Without this the open itself takes the SELL branch, which is a
        // finding in its own right and is recorded in section 2.5.
        lp = new DirectCustody();
        lp.configure(key, tickLower, tickUpper);
        token.setExempt(address(lp), true);
        token.transfer(address(lp), 1e26);
        lp.open(LIQUIDITY);

        swapper = new V4Swapper();
        vm.label(ArcV4.POOL_MANAGER, "v4PoolManager");
        vm.label(address(token), "MinimalTaxToken");
    }

    /// @dev Same nonce-walking trick as `ArcPoolFixture.deployMockTokenBelowUsdc`,
    ///      for our own token type. Below `0x3600…` means the taxed token is
    ///      `currency0`, so a range above spot is single-sided in IT.
    function _deployTaxTokenBelowUsdc(uint256 supply) internal returns (MinimalTaxToken t) {
        for (uint256 i = 0; i < 64; i++) {
            uint64 nonce = uint64(vm.getNonce(address(this)));
            if (uint160(vm.computeCreateAddress(address(this), nonce)) < uint160(Arc.USDC)) {
                t = new MinimalTaxToken(supply);
                require(!usdcIsToken0(address(t)), "prediction missed");
                return t;
            }
            vm.setNonce(address(this), nonce + 1);
        }
        revert("no address below USDC within 64 nonces");
    }

    /// @notice Move the price UP into the range with an EXEMPT buyer, so the
    ///         range has liquidity on both sides before a sell is attempted.
    ///
    /// @dev THIS EXISTS BECAUSE ITS ABSENCE PRODUCED TWO FALSE RESULTS. The
    ///      position is single-sided ENTIRELY ABOVE spot, so at t=0 there is no
    ///      liquidity below the current tick and a sell is a NO-OP: v4 emits a
    ///      Swap event, returns a ~zero delta, moves nothing, and REPORTS
    ///      SUCCESS. The first version of `test_Q2_inboundSkimStillBreaks…`
    ///      therefore "passed the swap" while testing nothing at all, and would
    ///      have been reported as "v4 tolerates an inbound skim" - the exact
    ///      opposite of the truth. Only the `lastBranch` assertion caught it.
    ///
    ///      The buyer is exempt so the priming buy banks no tax and every
    ///      measurement afterwards starts from a clean jar.
    function _primeIntoRange(uint256 usdc6) internal {
        V4Swapper primer = new V4Swapper();
        token.setExempt(address(primer), true);
        fundUsdc6(address(primer), usdc6 * 2);
        primer.swap(key, false, -int256(usdc6), TickMath.MAX_SQRT_RATIO - 1);
        require(_currentTick() >= tickLower, "priming did not reach the range");
        require(token.taxAccrued() == 0, "priming banked tax; the buyer was not exempt");
    }

    function _currentTick() internal view returns (int24 tick) {
        (, tick,,) = SV.getSlot0(poolId);
    }
}

contract SpikeV4TaxTest is SpikeV4TaxBase {
    /// @notice Q2 PART 1 - THE BUY SIDE. Does `take` tolerate a token that
    ///         delivers less than the delta says?
    function test_Q2_buySkimSurvivesV4Take() public {
        fundUsdc6(address(swapper), SWAP_USDC6 * 2);

        assertEq(token.taxAccrued(), 0, "control: no tax banked before the swap");
        assertLt(_currentTick(), tickLower, "price should start below the range");

        uint256 before = token.balanceOf(address(swapper));

        // zeroForOne = false: USDC in, taxed token out. Negative = exact input.
        int256 delta = swapper.swap(key, false, -int256(SWAP_USDC6), TickMath.MAX_SQRT_RATIO - 1);

        // WHAT V4 SAYS THE TAKER IS OWED.
        int128 owed0 = DeltaLib.amount0(delta);
        assertGt(owed0, 0, "the swap credited no token");

        // WHAT THE TAKER ACTUALLY RECEIVED.
        uint256 received = token.balanceOf(address(swapper)) - before;
        uint256 banked = token.taxAccrued();

        assertEq(keccak256(bytes(token.lastBranch())), keccak256("BUY"), "the BUY branch did not run");
        assertGt(banked, 0, "NO TAX WAS SKIMMED");
        assertEq(received + banked, uint256(uint128(owed0)), "skim + receipt must reconcile to the delta");
        assertEq(banked, uint256(uint128(owed0)) * BUY_BPS / 10_000, "skim is not the configured rate");
        assertLt(received, uint256(uint128(owed0)), "the taker was not short-changed at all");

        emit log_named_int("Q2 buy: delta owed to taker (amount0)", owed0);
        emit log_named_uint("Q2 buy: token actually received      ", received);
        emit log_named_uint("Q2 buy: token skimmed to the tax jar ", banked);
        emit log_string("Q2 buy: THE SWAP DID NOT REVERT");
    }

    /// @notice Q2 PART 2 - THE SELL SIDE, Argus shape. The payer delivers the
    ///         FULL amount and pays a surcharge afterwards.
    function test_Q2_sellSurchargeSurvivesV4Settle() public {
        _primeIntoRange(20_000_000); // 20 USDC of buying first - see _primeIntoRange

        // Fund the swapper with MORE than it will sell, so the surcharge is not
        // clamped. ArgusTaxToken.sol:374-376 names this exact condition.
        token.transfer(address(swapper), 200_000e18);
        assertEq(token.taxAccrued(), 0, "control: no tax banked before the sell");

        uint256 sellAmount = 50_000e18;
        uint256 before = token.balanceOf(address(swapper));

        int256 delta = swapper.swap(key, true, -int256(sellAmount), TickMath.MIN_SQRT_RATIO + 1);
        int128 paid0 = DeltaLib.amount0(delta);
        int128 got1 = DeltaLib.amount1(delta);

        uint256 spent = before - token.balanceOf(address(swapper));
        uint256 banked = token.taxAccrued();

        // NO-OP GUARD. Without these two, an unfilled swap reads as a pass.
        assertLt(paid0, 0, "the sell moved no token - the swap was a no-op");
        assertGt(got1, 0, "the sell received no quote - the swap was a no-op");

        assertEq(keccak256(bytes(token.lastBranch())), keccak256("SELL"), "the SELL branch did not run");
        assertEq(uint256(uint128(-paid0)), sellAmount, "the pool was not paid the full amount");
        assertGt(banked, 0, "NO SURCHARGE WAS TAKEN");
        assertEq(spent, sellAmount + banked, "the seller's debit is not amount + surcharge");
        assertEq(banked, sellAmount * SELL_BPS / 10_000, "surcharge is not the configured rate");

        emit log_named_int("Q2 sell: token the pool charged (amount0) ", paid0);
        emit log_named_int("Q2 sell: quote the seller received (amt1) ", got1);
        emit log_named_uint("Q2 sell: total debited from the seller    ", spent);
        emit log_named_uint("Q2 sell: surcharge banked                 ", banked);
        emit log_string("Q2 sell: THE SWAP DID NOT REVERT");
    }

    /// @notice THE CONTROL FOR THE DEFECT ABOVE, kept as a test because the
    ///         behaviour itself is worth knowing: a v4 swap with no liquidity
    ///         in its direction SUCCEEDS, returns a ~zero delta and moves
    ///         nothing. It does not revert. Anything asserting only "the swap
    ///         did not revert" is therefore not measuring a swap.
    function test_Q2_control_unprimedSellIsASilentNoOp() public {
        token.transfer(address(swapper), 200_000e18);
        uint256 before = token.balanceOf(address(swapper));

        int256 delta = swapper.swap(key, true, -int256(50_000e18), TickMath.MIN_SQRT_RATIO + 1);

        emit log_named_int("Q2 no-op: amount0", DeltaLib.amount0(delta));
        emit log_named_int("Q2 no-op: amount1", DeltaLib.amount1(delta));
        assertEq(token.balanceOf(address(swapper)), before, "an unprimed sell moved token after all");
        assertEq(token.taxAccrued(), 0, "an unprimed sell banked tax");
        assertLt(_currentTick(), tickLower, "control assumes price starts below the range");
    }

    /// @notice Q2 PART 3 - THE FORBIDDEN SHAPE. `ArgusTaxToken.sol:358-362`
    ///         says v3 rejects an inbound skim because the pool re-reads its own
    ///         balance. v4 does not re-read a pool balance - it diffs a synced
    ///         reserve. Does that change the answer?
    function test_Q2_inboundSkimStillBreaksTheSellUnderV4() public {
        _primeIntoRange(20_000_000);
        token.configure(ArcV4.POOL_MANAGER, BUY_BPS, SELL_BPS, 1); // skim inbound
        token.transfer(address(swapper), 200_000e18);

        // Expected to fail, so it goes through the fixture's snapshot path: the
        // shim moves USDC with `vm.deal`, which Foundry does not journal.
        (bool ok, bytes memory ret) = callAndRollBack(
            address(swapper),
            abi.encodeWithSignature(
                "swap((address,address,uint24,int24,address),bool,int256,uint160)",
                key,
                true,
                -int256(50_000e18),
                TickMath.MIN_SQRT_RATIO + 1
            )
        );

        assertFalse(ok, "an INBOUND skim settled cleanly under v4 - v3's constraint does not carry");
        emit log_named_bytes("Q2 inbound-skim revert data", ret);

        // POSITIVE CONTROL, same run: mode 0 through the identical call path
        // SUCCEEDS. Without it, "it reverted" could be a bad encoding.
        token.configure(ArcV4.POOL_MANAGER, BUY_BPS, SELL_BPS, 0);
        (bool ok2,) = address(swapper)
            .call(
                abi.encodeWithSignature(
                    "swap((address,address,uint24,int24,address),bool,int256,uint160)",
                    key,
                    true,
                    -int256(50_000e18),
                    TickMath.MIN_SQRT_RATIO + 1
                )
            );
        assertTrue(ok2, "positive control failed: the Argus shape should settle");
        assertEq(keccak256(bytes(token.lastBranch())), keccak256("SELL"), "control did not reach SELL");
    }
}

/*//////////////////////////////////////////////////////////////////////////
        Q2 PART 4 - THE ERC-6909 CLAIM PATH, WHICH WALKS AROUND _update

    v4's PoolManager is also an ERC-6909 multi-token. A credit can be
    redeemed as a CLAIM instead of as an ERC-20 `take`, and a claim can be
    transferred between accounts by `transfer(address,uint256,uint256)` on
    the PoolManager itself.

    None of that touches the taxed token's `_update`. Whether that is a
    bypass or merely a deferral is the question, and both halves are tested.
//////////////////////////////////////////////////////////////////////////*/
contract SpikeV4TaxClaimTest is SpikeV4TaxBase {
    V4ClaimSwapper internal claimer;

    function setUp() public override {
        super.setUp();
        claimer = new V4ClaimSwapper();
    }

    /// @notice Buying and taking the proceeds as an ERC-6909 claim pays NO tax,
    ///         because no ERC-20 transfer ever happens.
    function test_Q2_erc6909ClaimTakeBypassesTheTaxEntirely() public {
        fundUsdc6(address(claimer), SWAP_USDC6 * 2);

        uint256 pmBefore = token.balanceOf(ArcV4.POOL_MANAGER);
        assertEq(token.taxAccrued(), 0, "control: no tax banked before");

        int256 delta = claimer.swapTakingClaims(key, false, -int256(SWAP_USDC6), TickMath.MAX_SQRT_RATIO - 1);
        int128 owed0 = DeltaLib.amount0(delta);

        // The swap really happened and really credited token...
        assertGt(owed0, 0, "the swap credited no token - nothing was bypassed");
        assertGe(_currentTick(), tickLower, "the swap never entered the range");

        // ...and NONE of it moved as an ERC-20.
        assertEq(token.balanceOf(address(claimer)), 0, "the claimer received ERC-20 after all");
        assertEq(token.balanceOf(ArcV4.POOL_MANAGER), pmBefore, "the PoolManager's ERC-20 balance moved");
        assertEq(token.taxAccrued(), 0, "TAX WAS CHARGED - the claim path does not bypass");

        emit log_named_int("Q2 6909: token credited by the swap", owed0);
        emit log_string("Q2 6909: ZERO tax charged, ZERO ERC-20 moved");
    }

    /// @notice A SELECTOR MISSING FROM BYTECODE IS NOT PROOF OF A MISSING
    ///         FUNCTION EITHER. This is the converse of the custody spike's
    ///         finding, measured here.
    ///
    /// @dev `balanceOf(address,uint256)` = `0x00fdd58e` appears **ZERO** times
    ///      in the PoolManager's 24,009 bytes of runtime code, byte-aligned or
    ///      otherwise. On a grep it reads as ABSENT. **It dispatches and returns
    ///      a value.**
    ///
    ///      The cause, verified by searching for the encodings rather than
    ///      guessed: `0x00fdd58e` has a LEADING ZERO BYTE, so solc emits the
    ///      dispatcher comparison as `PUSH3 fdd58e` (`0x62 fdd58e`, found once
    ///      at offset 26) instead of `PUSH4 00fdd58e` (`0x63 00fdd58e`, found
    ///      zero times). The literal four bytes are never in the code. The
    ///      control is `mint(address,uint256,uint256)` = `0x156e29f6`, which has
    ///      no leading zero and IS emitted as `PUSH4 156e29f6` at offset 81.
    ///
    ///      So a selector grep has a systematic false-NEGATIVE mode for roughly
    ///      one function in 256 - any whose selector starts with `0x00`.
    function test_Q2_selectorAbsentFromBytecodeButFunctionDispatches() public {
        // NEGATIVE CONTROL FIRST: the PoolManager has no catch-all fallback, so
        // "the call succeeded" cannot be explained by one. Without this the
        // whole test would be vacuous.
        (bool bogus,) =
            ArcV4.POOL_MANAGER.call(abi.encodeWithSignature("thisFunctionCannotExist(uint256)", uint256(0)));
        assertFalse(bogus, "the PoolManager answers unknown selectors - it has a fallback");

        (bool ok, bytes memory ret) = ArcV4.POOL_MANAGER
            .call(
                abi.encodeWithSignature(
                    "balanceOf(address,uint256)", address(this), uint256(uint160(address(token)))
                )
            );
        assertTrue(ok, "balanceOf(address,uint256) did not dispatch");
        assertEq(ret.length, 32, "it dispatched but returned nothing decodable");
        emit log_string("Q2: 0x00fdd58e is ABSENT from the bytecode and the function EXISTS");
    }

    /// @notice And the claim is not a dead end - it is real ERC-6909 balance the
    ///         holder can move to somebody else WITHOUT ever touching the taxed
    ///         ERC-20. This is what makes the bypass a bypass rather than a
    ///         deferral.
    function test_Q2_claimsAreTransferableWithoutTouchingTheErc20() public {
        fundUsdc6(address(claimer), SWAP_USDC6 * 2);
        claimer.swapTakingClaims(key, false, -int256(SWAP_USDC6), TickMath.MAX_SQRT_RATIO - 1);

        uint256 id = uint256(uint160(address(token)));
        (, bytes memory raw) = ArcV4.POOL_MANAGER
            .call(abi.encodeWithSignature("balanceOf(address,uint256)", address(claimer), id));
        uint256 claimBal = abi.decode(raw, (uint256));
        assertGt(claimBal, 0, "the claimer holds no claim - nothing to transfer");

        uint256 jarBefore = token.taxAccrued();
        uint256 pmBefore = token.balanceOf(ArcV4.POOL_MANAGER);

        address bob = address(0xB0B);
        vm.prank(address(claimer));
        (bool ok,) = ArcV4.POOL_MANAGER
            .call(abi.encodeWithSignature("transfer(address,uint256,uint256)", bob, id, claimBal));
        assertTrue(ok, "the ERC-6909 transfer failed");

        (, bytes memory rawBob) =
            ArcV4.POOL_MANAGER.call(abi.encodeWithSignature("balanceOf(address,uint256)", bob, id));
        assertEq(abi.decode(rawBob, (uint256)), claimBal, "bob did not receive the claim");

        assertEq(token.taxAccrued(), jarBefore, "TAX WAS CHARGED on a claim transfer");
        assertEq(token.balanceOf(ArcV4.POOL_MANAGER), pmBefore, "ERC-20 moved on a claim transfer");
        assertEq(token.balanceOf(bob), 0, "bob received ERC-20");

        emit log_named_uint("Q2 6909: claim transferred, untaxed", claimBal);
    }
}

/*//////////////////////////////////////////////////////////////////////////
        SECTION 3 - WHICH CURRENCY LEG EACH RESULT DEPENDS ON

    The custody spike measured that opens are shim-free and swaps/collects
    are not. That is too coarse for THIS spike: the taxed token is on the
    currency0 leg and is an ordinary ERC-20 with ordinary storage, so its
    fee-on-transfer arithmetic is REAL even inside a swap whose QUOTE leg is
    emulated. This establishes that for these specific tests rather than
    assuming it, by exercising the exact `_update` paths a swap uses with
    the precompile un-shimmed.
//////////////////////////////////////////////////////////////////////////*/
contract SpikeV4TaxLegDependenceTest is SpikeV4TaxBase {
    address internal constant NATIVE_PRECOMPILE = 0x1800000000000000000000000000000000000000;

    function _unshim() private {
        vm.etch(NATIVE_PRECOMPILE, hex"ef");
    }

    /// @notice THE BUY-SIDE SKIM IS REAL, NOT EMULATED. The transfer a v4 `take`
    ///         performs is `PoolManager -> taker` on the taxed token, and it is
    ///         run here with the USDC precompile un-shimmed.
    function test_leg_buySkimArithmeticIsShimFree() public {
        _unshim();

        address buyer = address(0xB0B);
        vm.prank(ArcV4.POOL_MANAGER);
        token.transfer(buyer, 10_000e18);

        assertEq(keccak256(bytes(token.lastBranch())), keccak256("BUY"), "not the BUY branch");
        assertEq(token.balanceOf(buyer), 9_500e18, "skim is not 5%");
        assertEq(token.taxAccrued(), 500e18, "tax jar is not 5%");
    }

    /// @notice THE SELL-SIDE SURCHARGE IS REAL TOO. `taker -> PoolManager` is
    ///         exactly the transfer v4's `settle()` measures.
    function test_leg_sellSurchargeArithmeticIsShimFree() public {
        _unshim();

        address seller = address(0x5E11E4);
        vm.prank(address(this));
        token.setExempt(address(this), true);
        token.transfer(seller, 100_000e18);

        vm.prank(seller);
        token.transfer(ArcV4.POOL_MANAGER, 50_000e18);

        assertEq(keccak256(bytes(token.lastBranch())), keccak256("SELL"), "not the SELL branch");
        assertEq(token.balanceOf(seller), 47_500e18, "seller was not debited amount + 5%");
        assertEq(token.taxAccrued(), 2_500e18, "surcharge is not 5%");
    }

    /// @notice NEGATIVE CONTROL for both of the above: the un-shim really is
    ///         live, so "it worked un-shimmed" is a measurement and not an
    ///         artefact of an inert cheatcode.
    function test_leg_negativeControl_quoteLegFailsUnshimmed() public {
        fundUsdc6(address(this), 1_000_000);
        _unshim();

        (bool ok,) = callAndRollBack(
            Arc.USDC, abi.encodeWithSignature("transfer(address,uint256)", address(0xBEEF), uint256(1))
        );
        assertFalse(ok, "a USDC transfer SUCCEEDED un-shimmed - the un-shim is inert");

        ArcPrecompiles.install();
        (bool ok2,) =
            Arc.USDC.call(abi.encodeWithSignature("transfer(address,uint256)", address(0xBEEF), uint256(1)));
        assertTrue(ok2, "the shim did not restore USDC movement");
    }

    /// @notice And the WHOLE SWAP does depend on the shim, because its quote leg
    ///         is USDC. So: tax arithmetic real, quote movement emulated.
    function test_leg_wholeSwapFailsUnshimmed() public {
        fundUsdc6(address(swapper), SWAP_USDC6 * 2);
        _unshim();

        (bool ok,) = callAndRollBack(
            address(swapper),
            abi.encodeWithSignature(
                "swap((address,address,uint24,int24,address),bool,int256,uint160)",
                key,
                false,
                -int256(SWAP_USDC6),
                TickMath.MAX_SQRT_RATIO - 1
            )
        );
        assertFalse(ok, "the swap succeeded un-shimmed - then the quote leg is not USDC");
    }
}
