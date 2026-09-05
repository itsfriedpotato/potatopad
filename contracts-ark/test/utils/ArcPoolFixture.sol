// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {
    INonfungiblePositionManager,
    IUniswapV3Factory,
    IUniswapV3Pool
} from "../../src/interfaces/IUniswapV3.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {Arc} from "./Arc.sol";
import {ArcBlocklistShim, ArcNativeUsdcShim, ArcPrecompiles, MockToken, RawPoolSwapper} from "./Fixtures.sol";

/// @dev SwapRouter02, confirmed against the deployed bytecode rather than
///      assumed. `exactInputSingle` here hashes to `0x04e45aaf`, which is
///      present in the code at {Arc.SWAP_ROUTER_02}; SwapRouter01's
///      `0x414bf389` (the same struct plus a `deadline`) is absent. So: no
///      deadline field, and deadlines are only available through
///      `multicall(uint256,bytes[])` at `0x5ae401dc`, which is also present.
///      {ArcPoolTest} asserts the selector so a swapped router cannot slip by.
interface ISwapRouter02 {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }

    function exactInputSingle(ExactInputSingleParams calldata params)
        external
        payable
        returns (uint256 amountOut);
}

/// @dev The deployment at {Arc.UNIVERSAL_ROUTER} is the v2 build: its bytecode
///      carries `unlockCallback`, `msgSender()` and an embedded Permit2
///      address, alongside the same v3 factory and pool init-code hash that
///      {Arc} pins. Both `execute` overloads exist; the deadline-bearing one
///      (`0x3593564c`) is the one used here.
interface IUniversalRouter {
    function execute(bytes calldata commands, bytes[] calldata inputs, uint256 deadline) external payable;
}

/// @title ArcPoolFixture
/// @notice Base for every Argus fork test: a real Uniswap v3 pool against real
///         Arc USDC, plus buy/sell helpers over all three routing paths §10
///         requires.
///
/// @dev WHAT IS REAL AND WHAT IS EMULATED - read this before debugging anything.
///      Someone will eventually chase a shim bug through a contract; this table
///      is what stops them.
///
///      | Piece                                    | Real | Emulated |
///      |------------------------------------------|------|----------|
///      | v3 pool bytecode, factory, NPM           |  x   |          |
///      | SwapRouter02, UniversalRouter, Permit2   |  x   |          |
///      | `0x3600` USDC proxy + implementation     |  x   |          |
///      | native balances, `msg.value`, `.balance` |  x   |          |
///      | USDC `balanceOf` / `approve`/`allowance` |  x   |          |
///      | USDC `transfer` (moves the balance)      |      |    x     |
///      | USDC `totalSupply`                       |      |    x     |
///      | `isBlocklisted` (contract-level check)   |      |    x     |
///      | node-level blocklist on NATIVE sends     |   -  |    -     |
///
///      REAL means fetched live from Arc mainnet at {FORK_BLOCK}. Pools are
///      byte-identical to upstream Uniswap - see the CREATE2 proof in
///      {ArcFork_SanityTest}.
///
///      EMULATED is about fifteen lines across {ArcNativeUsdcShim} and
///      {ArcBlocklistShim}, standing in for Arc's node-level precompiles. Their
///      on-chain code is the single byte `0xef`, a marker the Arc client
///      understands and revm does not, so under `forge test` they abort with
///      `OpcodeNotFound` and consume the entire gas limit. USDC's implementation
///      routes every balance mutation through them, and Uniswap moves USDC with
///      ordinary ERC-20 calls, so WITHOUT THE SHIMS NOTHING WORKS - not a swap,
///      not a mint, not a transfer. With them, both routers and a raw
///      `pool.swap()` execute against live liquidity and return identical
///      output.
///
///      THE LAST ROW IS NEITHER, AND IT IS THE ONE TO BE CAREFUL WITH. Arc runs
///      TWO blocklists by two different mechanisms. {ArcBlocklistShim} emulates
///      only the CONTRACT-level one: the check `0x3600`'s implementation makes
///      on the spender inside `transferFrom`. Arc separately blocks NATIVE value
///      transfers at the node level, BELOW the EVM, and neither revm nor this
///      harness reproduces that at all.
///
///      So: the dividend payout path is a native `.call{value:}` and is governed
///      by the node-level list, which means flipping this shim proves NOTHING
///      about it. Test a failed native payout with {NativeRejector}, which
///      really does refuse; treat the blocklist as the production motivation for
///      why a failed payout must park rather than revert, not as coverage of it.
///
///      The consequence to keep in mind: a fork test here is not a pure fork.
///      If a transfer behaves oddly, suspect the shim before suspecting the
///      contract under test.
///
///      Two Arc facts the harness leans on that are worth restating:
///      the gas token IS USDC, reachable natively at 18dp and through the
///      `0x3600` ERC-20 view at 6dp as ONE balance exactly 1e12 apart; and
///      there is no wrapped native, because {Arc.BRICKED_WETH9} is a stub that
///      reverts on every call. Nothing here may touch `refundETH`,
///      `unwrapWETH9`, or send `msg.value` to a router.
///
///      HAZARD - A REVERTED FRAME DOES NOT UNDO A USDC MOVE.
///
///      `vm.deal` writes straight to the backend and Foundry does not journal
///      it, so the shim's balance moves SURVIVE a revert. Proven, not feared:
///      see {ArcPoolTest-test_shimBalanceMovesSurviveARevert}. The trap this
///      sets is specific and nasty - after a swap that reverts, the pool's
///      USDC balance has moved but its token balance (ordinary storage) has
///      rolled back, so the pool is left internally inconsistent and every
///      later assertion in that test function is measuring nonsense.
///
///      Any test that expects a swap to fail - a slippage guard, a honeypot
///      probe, {SwapCallbackReentrant} - must go through {callAndRollBack},
///      which snapshots first and restores after. Snapshots DO capture
///      balances, so that is a complete fix; there is no partial one.
abstract contract ArcPoolFixture is Test {
    /// @dev Pinned so results cache locally and a test that passed yesterday
    ///      still passes today. Chosen a few thousand blocks behind the head at
    ///      the time of writing (~18,056,885 on 2026-08-29) so it is settled and
    ///      every RPC in the list can serve it.
    uint256 internal constant FORK_BLOCK = 18_050_000;

    /// @dev Full range, snapped to the 1% tier's spacing of 200. Solidity's
    ///      integer division truncates TOWARD ZERO, so the negative bound lands
    ///      at -887200, safely inside MIN_TICK (-887272). Rounding away from
    ///      zero would put it out of range and `mint` would revert with "T".
    ///      {ArcPoolTest} asserts both bounds rather than trusting the eye.
    int24 internal constant MIN_FULL_TICK = (TickMath.MIN_TICK / Arc.SPACING_1PCT) * Arc.SPACING_1PCT;
    int24 internal constant MAX_FULL_TICK = (TickMath.MAX_TICK / Arc.SPACING_1PCT) * Arc.SPACING_1PCT;

    /// @dev UniversalRouter's `V3_SWAP_EXACT_IN`. Command byte 0x00 in every
    ///      published version of the command set, v1 and v2 alike.
    uint8 internal constant V3_SWAP_EXACT_IN = 0x00;

    /// @dev Runtime probe: `TSTORE` a value and `TLOAD` it back.
    ///      `602a 5f 5d  5f 5c  5f 52  6020 5f f3`
    ///      Hand-written because solc under `evm_version = "shanghai"` refuses
    ///      to compile a `tstore`, and this has to be a property of the EVM the
    ///      test is RUNNING on, not of the one it was compiled for.
    bytes internal constant TSTORE_PROBE = hex"602a5f5d5f5c5f5260205ff3";

    ArcNativeUsdcShim internal nativeShim;
    ArcBlocklistShim internal blocklistShim;

    /*//////////////////////////////////////////////////////////////
                                 SET-UP
    //////////////////////////////////////////////////////////////*/

    /// @notice Fork Arc mainnet and make USDC movable. Call from `setUp()`.
    function setUpArcFork() internal {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), FORK_BLOCK);
        require(block.chainid == Arc.CHAIN_ID, "ArcPoolFixture: not Arc mainnet");

        (nativeShim, blocklistShim) = ArcPrecompiles.install();

        vm.label(Arc.USDC, "USDC(0x3600)");
        vm.label(Arc.V3_FACTORY, "V3Factory");
        vm.label(Arc.NPM, "NPM");
        vm.label(Arc.SWAP_ROUTER_02, "SwapRouter02");
        vm.label(Arc.UNIVERSAL_ROUTER, "UniversalRouter");
    }

    /// @notice Whether the EVM this test BODY executes on has transient storage.
    ///
    /// @dev Gates the UniversalRouter path, which is unreachable without it -
    ///      the v2 build locks itself with `TSTORE`, so under a Shanghai spec
    ///      `execute` dies at its first opcode with revm's `NotActivated`, 627
    ///      gas consumed. That reads like a broken call rather than a missing
    ///      feature, which is why it is worth naming.
    ///
    ///      MUST BE CALLED FROM THE TEST BODY, NEVER CACHED FROM `setUp`. This
    ///      cost an hour: `setUp` runs at the FORKED CHAIN's spec, and the test
    ///      body runs at `foundry.toml`'s `evm_version`. Probe in `setUp` and
    ///      you get Arc's answer (transient storage: yes); probe in the test and
    ///      you get Foundry's (under shanghai: no). The two disagree, the setUp
    ///      one is the wrong question, and a cached `true` sends every caller
    ///      into a bare `NotActivated`. Anything else that sniffs EVM
    ///      capabilities has the same trap waiting for it.
    ///
    ///      This is a property of `foundry.toml`, NOT of Arc. Arc's live node
    ///      answers `TSTORE`/`TLOAD` and `MCOPY` correctly - probed directly
    ///      against `rpc.arc-scan.org` - and Uniswap shipped a
    ///      transient-storage router there. The project pins
    ///      `evm_version = "shanghai"` on the stated grounds that TSTORE was
    ///      unconfirmed on Arc; that premise no longer holds, and moving to
    ///      `cancun` restores this path. It would not put a transient
    ///      reentrancy guard into our own contracts by accident - that comes
    ///      from importing OZ's `ReentrancyGuardTransient`, not from the flag.
    ///
    ///      Not a `staticcall`: `TSTORE` is a state modification and would be
    ///      rejected on that ground rather than on the one being tested.
    function hasTransientStorage() internal returns (bool) {
        address probe = address(uint160(uint256(keccak256("ArcPoolFixture.tstore"))));
        vm.etch(probe, TSTORE_PROBE);
        (bool ok, bytes memory ret) = probe.call{gas: 100_000}("");
        return ok && ret.length == 32 && abi.decode(ret, (uint256)) == 0x2a;
    }

    /*//////////////////////////////////////////////////////////////
                          REVERT-SAFE EXECUTION
    //////////////////////////////////////////////////////////////*/

    /// @notice Make a call that is expected to fail, then put the world back.
    ///
    /// @dev The only safe way to test a failing swap here. See the HAZARD note
    ///      at the top: the shim moves USDC with `vm.deal`, Foundry does not
    ///      journal that, and so a reverted swap leaves the pool's USDC balance
    ///      moved while its token balance rolls back.
    ///
    ///      Assert on the returned values AFTER this returns, never inside -
    ///      `revertToState` would roll back the failure bookkeeping along with
    ///      everything else, and the test would go green on a broken assertion.
    function callAndRollBack(address target, bytes memory data) internal returns (bool ok, bytes memory ret) {
        uint256 snap = vm.snapshotState();
        (ok, ret) = target.call(data);
        vm.revertToState(snap);
    }

    /*//////////////////////////////////////////////////////////////
                            NATIVE / USDC FUNDING
    //////////////////////////////////////////////////////////////*/

    /// @notice Give `who` USDC, denominated the 6dp way people think in.
    function fundUsdc6(address who, uint256 amountUsdc6) internal {
        vm.deal(who, ArgusUnits.toNative18(amountUsdc6));
    }

    /// @notice Give `who` USDC, denominated in native wei.
    /// @dev Refuses anything that is not a 1e12 multiple. Funding an actor with
    ///      an unrepresentable amount would break `balance == balanceOf * 1e12`
    ///      by construction, and then every later assertion of that invariant is
    ///      testing the fixture's sloppiness rather than the contract.
    function fundNative18(address who, uint256 amountNative18) internal {
        require(ArgusUnits.isRepresentable(amountNative18), "ArcPoolFixture: not a 1e12 multiple");
        vm.deal(who, amountNative18);
    }

    /// @notice The two views onto one balance still agree.
    /// @dev Holds strictly - not approximately - for any account funded through
    ///      the helpers above and for any pool created here, because a pool's
    ///      balance only ever moves by ERC-20 transfers, which are whole 6dp
    ///      units by definition.
    function assertDecimalViewsAgree(address who) internal view {
        uint256 native18 = who.balance;
        uint256 usdc6 = IERC20(Arc.USDC).balanceOf(who);
        assertEq(native18, usdc6 * ArgusUnits.SCALE, "native/erc20 views disagree");
        assertEq(ArgusUnits.toUsdc6(native18), usdc6, "toUsdc6 disagrees");
    }

    /*//////////////////////////////////////////////////////////////
                               PRICE MATH
    //////////////////////////////////////////////////////////////*/

    /// @notice True when `token` sorts above USDC, i.e. USDC is token0.
    /// @dev Never assume. {Arc.USDC} is `0x3600...`, and a Foundry CREATE
    ///      address can land either side of it depending on nonce and on which
    ///      contracts a test deployed first. Every helper here branches on this
    ///      rather than hard-coding the common case.
    function usdcIsToken0(address token) internal pure returns (bool) {
        return uint160(Arc.USDC) < uint160(token);
    }

    /// @notice The `sqrtPriceX96` at which `tokenAmount18` token wei are worth
    ///         `usdcAmount6` USDC units.
    ///
    /// @dev The decimal asymmetry lives here and nowhere else. Uniswap's price
    ///      is a ratio of RAW amounts - it knows nothing about decimals - so an
    ///      18dp token quoted against a 6dp USDC sits a factor of 1e12 away
    ///      from where a human would put it. Expressing the target as a pair of
    ///      raw amounts, rather than as "price", makes that impossible to get
    ///      backwards.
    ///
    ///      `sqrtPriceX96 = sqrt(amount1 * 2**192 / amount0)`, computed with
    ///      `mulDiv` so the intermediate `amount1 * 2**192` is allowed to
    ///      exceed 256 bits.
    function sqrtPriceX96For(address token, uint256 tokenAmount18, uint256 usdcAmount6)
        internal
        pure
        returns (uint160)
    {
        require(tokenAmount18 > 0 && usdcAmount6 > 0, "ArcPoolFixture: zero price");
        (uint256 amount0, uint256 amount1) =
            usdcIsToken0(token) ? (usdcAmount6, tokenAmount18) : (tokenAmount18, usdcAmount6);

        uint256 ratioX192 = Math.mulDiv(amount1, 1 << 192, amount0);
        uint256 sqrtPriceX96 = Math.sqrt(ratioX192);

        require(
            sqrtPriceX96 >= TickMath.MIN_SQRT_RATIO && sqrtPriceX96 < TickMath.MAX_SQRT_RATIO,
            "ArcPoolFixture: price out of v3 range"
        );
        return uint160(sqrtPriceX96);
    }

    /// @notice Read the price back OUT of a live pool: USDC units per 1e18 token wei.
    ///
    /// @dev The inverse of {sqrtPriceX96For}, and the only honest way to check
    ///      an initialisation. Asserting `slot0().sqrtPriceX96` equals the value
    ///      just passed to `initialize` proves nothing - `initialize` stores it
    ///      verbatim, so an inverted price passes and every downstream test is
    ///      then wrong in the same direction.
    ///
    ///      ROUNDED TO NEAREST, and that is not a nicety. A launch price of 100
    ///      USDC units per token means one unit IS one percent, so a truncating
    ///      read-back reported 99 for a pool that was correct to twenty decimal
    ///      places, and only on the inverted token ordering. Flooring the answer
    ///      would have made the harness look 1% wrong on one branch and exact on
    ///      the other, which is a far more confusing bug than being wrong on
    ///      both. The residue comes from `sqrtPriceX96` itself: it is an integer
    ///      square root, so it always sits a hair BELOW the true value, and
    ///      squaring it back keeps the answer just under the round number.
    function usdc6PerToken18(address pool) internal view returns (uint256) {
        uint256 scaled = usdc6PerToken18X18(pool);
        return (scaled + 0.5e18) / 1e18;
    }

    /// @notice {usdc6PerToken18} at 1e18 extra precision. The primitive; use it
    ///         wherever a rounded integer would throw away a percent.
    ///
    /// @dev Squaring is two `mulDiv`s rather than one because `sqrtPriceX96 ** 2`
    ///      reaches 320 bits at the top of the v3 range. The extra 1e18 rides
    ///      through the first multiply, so the intermediate keeps eighteen more
    ///      digits than the naive form.
    function usdc6PerToken18X18(address pool) internal view returns (uint256) {
        (uint160 sqrtPriceX96,,,,,,) = IUniswapV3Pool(pool).slot0();
        uint256 q96 = 1 << 96;

        if (IUniswapV3Pool(pool).token0() == Arc.USDC) {
            // price = token wei per USDC unit; invert it.
            return Math.mulDiv(Math.mulDiv(1e36, q96, sqrtPriceX96), q96, sqrtPriceX96);
        }
        // price = USDC units per token wei; scale it up to a whole token.
        return Math.mulDiv(Math.mulDiv(1e36, sqrtPriceX96, q96), sqrtPriceX96, q96);
    }

    /// @notice What `usdcIn6` would buy at the pool's exact current price, with
    ///         no fee and no price impact.
    /// @dev An upper bound, never reachable: a real swap always returns less.
    ///      Use it to bound an assertion from above and from ~2% below, which is
    ///      tight enough that an inverted price or a 1e12 slip cannot hide.
    ///      Goes through the X18 form so the bound is not itself a percent out.
    function spotTokensOutFor(address pool, uint256 usdcIn6) internal view returns (uint256) {
        return Math.mulDiv(usdcIn6, 1e36, usdc6PerToken18X18(pool));
    }

    /// @notice The mirror of {spotTokensOutFor} for the sell direction.
    function spotUsdcOutFor(address pool, uint256 tokensIn18) internal view returns (uint256) {
        return Math.mulDiv(tokensIn18, usdc6PerToken18X18(pool), 1e36);
    }

    /*//////////////////////////////////////////////////////////////
                             POOL LIFECYCLE
    //////////////////////////////////////////////////////////////*/

    /// @notice Create the 1% `token`/USDC pool on the real factory and set its
    ///         starting price.
    function createAndInitPool(address token, uint256 tokenAmount18, uint256 usdcAmount6)
        internal
        returns (address pool)
    {
        IUniswapV3Factory factory = IUniswapV3Factory(Arc.V3_FACTORY);
        pool = factory.getPool(token, Arc.USDC, Arc.FEE_1PCT);
        if (pool == address(0)) pool = factory.createPool(token, Arc.USDC, Arc.FEE_1PCT);

        IUniswapV3Pool(pool).initialize(sqrtPriceX96For(token, tokenAmount18, usdcAmount6));
        vm.label(pool, "Pool(token/USDC 1%)");
    }

    /// @notice Mint a full-range position through the real position manager.
    ///
    /// @dev `provider` must already hold both sides; this only approves and
    ///      mints. Called directly rather than through NPM's `multicall`, and
    ///      with zero `msg.value`: `refundETH` would touch the bricked WETH9,
    ///      and on Arc a stray value send moves the recipient's `balanceOf`
    ///      too, which would quietly corrupt the very invariant these tests
    ///      assert.
    ///
    ///      Slippage bounds are zero. The pool is fresh and nobody else can be
    ///      in it, so there is nothing to be sandwiched by; a non-zero bound
    ///      would only make the fixture fail for reasons unrelated to the
    ///      contract under test.
    function mintFullRange(address token, uint256 tokenDesired18, uint256 usdcDesired6, address provider)
        internal
        returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)
    {
        bool usdc0 = usdcIsToken0(token);
        (address token0, address token1) = usdc0 ? (Arc.USDC, token) : (token, Arc.USDC);
        (uint256 desired0, uint256 desired1) =
            usdc0 ? (usdcDesired6, tokenDesired18) : (tokenDesired18, usdcDesired6);

        vm.startPrank(provider);
        IERC20(token0).approve(Arc.NPM, desired0);
        IERC20(token1).approve(Arc.NPM, desired1);
        (tokenId, liquidity, amount0, amount1) = INonfungiblePositionManager(Arc.NPM)
            .mint(
                INonfungiblePositionManager.MintParams({
                    token0: token0,
                    token1: token1,
                    fee: Arc.FEE_1PCT,
                    tickLower: MIN_FULL_TICK,
                    tickUpper: MAX_FULL_TICK,
                    amount0Desired: desired0,
                    amount1Desired: desired1,
                    amount0Min: 0,
                    amount1Min: 0,
                    recipient: provider,
                    deadline: block.timestamp
                })
            );
        vm.stopPrank();
    }

    /// @notice Deploy a {MockToken} that sorts BELOW USDC, so the token0/token1
    ///         branch the common case never takes gets exercised.
    ///
    /// @dev `Arc.USDC` is `0x3600...`, about 21% of the way up the address
    ///      space, so roughly one deployment in five lands under it by chance.
    ///      Which means the inverted branch of {sqrtPriceX96For},
    ///      {usdc6PerToken18} and the raw-swap helpers is not exotic - it is a
    ///      coin flip away on any given nonce, and if it were wrong the symptom
    ///      would be a pool quietly priced upside down, not an error.
    ///
    ///      Walks the nonce with `setNonce` and predicts each address rather
    ///      than deploying and discarding, so a miss costs nothing.
    function deployMockTokenBelowUsdc(string memory name, string memory symbol, uint256 supply)
        internal
        returns (MockToken token)
    {
        for (uint256 i = 0; i < 64; i++) {
            uint64 nonce = uint64(vm.getNonce(address(this)));
            if (uint160(vm.computeCreateAddress(address(this), nonce)) < uint160(Arc.USDC)) {
                token = new MockToken(name, symbol, supply);
                require(!usdcIsToken0(address(token)), "ArcPoolFixture: prediction missed");
                return token;
            }
            vm.setNonce(address(this), nonce + 1);
        }
        revert("ArcPoolFixture: no address below USDC within 64 nonces");
    }

    /*//////////////////////////////////////////////////////////////
                       PATH 1 - SWAPROUTER02
    //////////////////////////////////////////////////////////////*/

    function buyViaRouter02(address token, address actor, uint256 usdcIn6, uint256 minTokensOut18)
        internal
        returns (uint256 tokensOut18)
    {
        return _exactInputSingle(Arc.USDC, token, actor, usdcIn6, minTokensOut18);
    }

    function sellViaRouter02(address token, address actor, uint256 tokensIn18, uint256 minUsdcOut6)
        internal
        returns (uint256 usdcOut6)
    {
        return _exactInputSingle(token, Arc.USDC, actor, tokensIn18, minUsdcOut6);
    }

    function _exactInputSingle(
        address tokenIn,
        address tokenOut,
        address actor,
        uint256 amountIn,
        uint256 amountOutMinimum
    ) private returns (uint256 amountOut) {
        vm.startPrank(actor);
        IERC20(tokenIn).approve(Arc.SWAP_ROUTER_02, amountIn);
        amountOut = ISwapRouter02(Arc.SWAP_ROUTER_02)
            .exactInputSingle(
                ISwapRouter02.ExactInputSingleParams({
                    tokenIn: tokenIn,
                    tokenOut: tokenOut,
                    fee: Arc.FEE_1PCT,
                    recipient: actor,
                    amountIn: amountIn,
                    amountOutMinimum: amountOutMinimum,
                    // 0 means "no limit" to the router, which substitutes the
                    // tick bound for us. Passing an explicit bound here is the
                    // usual way to accidentally make a swap a no-op.
                    sqrtPriceLimitX96: 0
                })
            );
        vm.stopPrank();
    }

    /*//////////////////////////////////////////////////////////////
                       PATH 2 - UNIVERSALROUTER
    //////////////////////////////////////////////////////////////*/

    function buyViaUniversalRouter(address token, address actor, uint256 usdcIn6, uint256 minTokensOut18)
        internal
        returns (uint256 tokensOut18)
    {
        return _universalExactIn(Arc.USDC, token, actor, usdcIn6, minTokensOut18);
    }

    function sellViaUniversalRouter(address token, address actor, uint256 tokensIn18, uint256 minUsdcOut6)
        internal
        returns (uint256 usdcOut6)
    {
        return _universalExactIn(token, Arc.USDC, actor, tokensIn18, minUsdcOut6);
    }

    /// @dev Pre-funds the router and passes `payerIsUser = false`, which makes
    ///      UniversalRouter settle the swap out of its own balance. That is
    ///      deliberate: the alternative (`payerIsUser = true`) pulls through
    ///      Permit2, which would drag a signature scheme and a second approval
    ///      target into every test for no coverage of anything we own.
    ///
    ///      The command byte and this input tuple were confirmed by execution,
    ///      not by memory - see {ArcPoolTest}.
    function _universalExactIn(
        address tokenIn,
        address tokenOut,
        address actor,
        uint256 amountIn,
        uint256 amountOutMinimum
    ) private returns (uint256 amountOut) {
        // Fail with the actual reason. Without this the caller gets revm's
        // bare `NotActivated` from a `TSTORE` and no clue what to change.
        require(
            hasTransientStorage(),
            "ArcPoolFixture: UniversalRouter needs transient storage - run with evm_version=cancun"
        );

        vm.prank(actor);
        IERC20(tokenIn).transfer(Arc.UNIVERSAL_ROUTER, amountIn);

        bytes memory commands = abi.encodePacked(V3_SWAP_EXACT_IN);
        bytes[] memory inputs = new bytes[](1);
        inputs[0] = abi.encode(
            actor,
            amountIn,
            amountOutMinimum,
            abi.encodePacked(tokenIn, Arc.FEE_1PCT, tokenOut),
            false // payerIsUser
        );

        uint256 before = IERC20(tokenOut).balanceOf(actor);
        vm.prank(actor);
        IUniversalRouter(Arc.UNIVERSAL_ROUTER).execute(commands, inputs, block.timestamp);
        amountOut = IERC20(tokenOut).balanceOf(actor) - before;
    }

    /*//////////////////////////////////////////////////////////////
                        PATH 3 - RAW POOL.SWAP
    //////////////////////////////////////////////////////////////*/

    /// @notice Buy straight off the pool, no router in the path.
    /// @dev `swapper` must already hold `usdcIn6`. This is the shape
    ///      `ArgusTaxToken.swapBack()` takes, so it is the path that matters most
    ///      even though it is the one no user will ever take.
    function buyViaRawPool(
        address pool,
        address token,
        RawPoolSwapper swapper,
        uint256 usdcIn6,
        address recipient
    ) internal returns (uint256 tokensOut18) {
        bool zeroForOne = usdcIsToken0(token);
        (int256 amount0, int256 amount1) =
            swapper.swap(pool, zeroForOne, int256(usdcIn6), _limitFor(zeroForOne), recipient);
        tokensOut18 = uint256(-(zeroForOne ? amount1 : amount0));
    }

    function sellViaRawPool(
        address pool,
        address token,
        RawPoolSwapper swapper,
        uint256 tokensIn18,
        address recipient
    ) internal returns (uint256 usdcOut6) {
        bool zeroForOne = !usdcIsToken0(token);
        (int256 amount0, int256 amount1) =
            swapper.swap(pool, zeroForOne, int256(tokensIn18), _limitFor(zeroForOne), recipient);
        usdcOut6 = uint256(-(zeroForOne ? amount1 : amount0));
    }

    /// @dev The widest legal bound in the direction of travel. `pool.swap`
    ///      requires it strictly inside [MIN, MAX], hence the +1/-1; passing
    ///      the bound itself reverts with "SPL".
    function _limitFor(bool zeroForOne) internal pure returns (uint160) {
        return zeroForOne ? TickMath.MIN_SQRT_RATIO + 1 : TickMath.MAX_SQRT_RATIO - 1;
    }
}
