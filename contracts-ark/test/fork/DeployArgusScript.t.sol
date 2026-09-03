// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {DeployArgus} from "../../script/DeployArgus.s.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {TaxConfig} from "../../src/types/ArgusTypes.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";
import {RawPoolSwapper} from "../utils/Fixtures.sol";
import {IUniswapV3Pool} from "../../src/interfaces/IUniswapV3.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";

/// @dev Exposes the script's internals so a test can drive the real launch
///      sequence rather than a copy of it.
contract DeployArgusHarness is DeployArgus {
    function launch(Params memory p) external returns (Deployed memory) {
        return _launch(p);
    }

    function preflight(Params memory p) external view {
        _preflight(p);
    }

    /// @dev The seed mint on its own, so a test can drive it AFTER the window
    ///      that audit finding H-1 is about. `launch()` does initialize and mint
    ///      back to back, which is the one arrangement in which the defect
    ///      cannot show.
    function mintFullRange(address token, uint256 tokenDesired18, uint256 usdcDesired6, address provider)
        external
        returns (uint256, uint128)
    {
        return _mintFullRange(token, tokenDesired18, usdcDesired6, provider);
    }

    function label(uint256 salt, uint256 len) external view returns (string memory) {
        return _randomLabel(salt, len);
    }

    function readParams() external view returns (Params memory) {
        return _readParams();
    }

    function priceFor(address token, uint256 tokenAmount18, uint256 usdcAmount6)
        external
        pure
        returns (uint160)
    {
        return _sqrtPriceX96For(token, tokenAmount18, usdcAmount6);
    }
}

/// @notice Rehearsal for `script/DeployArgus.s.sol` against real Arc mainnet state.
///
/// @dev Why this exists instead of an anvil dry run, which is the obvious move
///      and does not work: anvil is revm, so it cannot execute Arc's `0xef`
///      precompiles any more than a `forge test` fork can. A broadcast against
///      `anvil --fork-url` dies on the LP mint's USDC `transferFrom` for reasons
///      that have nothing to do with the script. The shims that make USDC move
///      are Foundry cheatcodes, so the only place the full sequence can run
///      before mainnet is here.
///
///      What this therefore does and does not prove. It DOES prove the script's
///      ordering, its arithmetic, its preflight, and that every call it makes
///      lands on the real factory, the real position manager and a real pool at
///      real prices. It does NOT prove the raw USDC transfer path, because that
///      is shimmed - but that path is already known good, since it is what the
///      live launchpad on Arc does on every buy.
contract DeployArgusScriptTest is ArcPoolFixture {
    DeployArgusHarness internal harness;
    address internal treasuryAddr;
    address internal creatorAddr;

    function setUp() public {
        setUpArcFork();
        harness = new DeployArgusHarness();
        vm.label(address(harness), "DeployArgusHarness");
        treasuryAddr = makeAddr("treasury");
        creatorAddr = makeAddr("creator");
    }

    function _params() internal view returns (DeployArgus.Params memory p) {
        p.deployer = address(harness);
        p.name = "Argus Rehearsal";
        p.symbol = "ARKR";
        p.supply = 1_000_000_000e18;
        p.argusFeeBps = 500;
        p.treasury = treasuryAddr;
        p.seedTokens18 = 200_000_000e18;
        p.seedUsdc6 = 100e6;
        p.cfg = TaxConfig({
            buyTaxBps: 500,
            sellTaxBps: 500,
            creatorBps: 3_000,
            burnBps: 2_000,
            dividendBps: 5_000,
            creatorWallet: creatorAddr,
            taxDuration: 0,
            minimumShareBalance: 0
        });
    }

    /// @dev The whole point: run the script's real sequence, then trade the
    ///      thing it produced. A launch that deploys cleanly but cannot be
    ///      bought is not a successful launch.
    function test_scriptLaunchesAWorkingMarket() public {
        DeployArgus.Params memory p = _params();
        fundUsdc6(address(harness), p.seedUsdc6 + 10e6); // seed + gas headroom

        DeployArgus.Deployed memory d = harness.launch(p);

        assertTrue(address(d.token) != address(0), "no token");
        assertTrue(d.pool != address(0), "no pool");
        assertGt(d.liquidity, 0, "position has no liquidity");
        assertEq(d.token.mainPool(), d.pool, "pool not registered on the token");

        // Graduated, so tax is live and the pre-graduation block is off.
        (uint16 buy, uint16 sell) = d.token.currentTaxes();
        assertEq(buy, 500);
        assertEq(sell, 500);

        // The market actually works.
        address trader = makeAddr("trader");
        fundUsdc6(trader, 50e6);
        uint256 got = buyViaRouter02(address(d.token), trader, 50e6, 0);
        assertGt(got, 0, "cannot buy the launched token");
        assertGt(d.token.accumulatedTax(), 0, "buy tax did not accrue");

        // And it can be sold, which is the property scanners actually probe.
        sellViaRouter02(address(d.token), trader, d.token.balanceOf(trader) / 2, 0);
    }

    /// @dev The price is the one input with no second chance: a pool initialized
    ///      at the wrong sqrtPrice is a permanent mispricing that arbitrage, not
    ///      a redeploy, corrects. Assert an actual number rather than trusting
    ///      the helper agrees with itself.
    function test_scriptPricesThePoolAsIntended() public {
        DeployArgus.Params memory p = _params();
        fundUsdc6(address(harness), p.seedUsdc6 + 10e6);

        DeployArgus.Deployed memory d = harness.launch(p);

        // 100 USDC against 200M tokens is 5e-7 USDC per token. usdc6PerToken18X18
        // reports 6dp USDC per whole 18dp token, scaled by 1e18, so that is
        // 0.5 in 6dp units => 0.5e18 after scaling.
        uint256 priceX18 = usdc6PerToken18X18(d.pool);
        assertApproxEqRel(priceX18, 0.5e18, 0.01e18, "pool priced wrong by more than 1%");
    }

    /// @dev Preflight is the only thing standing between a typo and a permanent
    ///      public token seeded with real money, so its refusals are load-bearing.
    function test_preflightRefusesAnUnfundedDeployer() public {
        DeployArgus.Params memory p = _params();
        vm.deal(address(harness), 0);
        vm.expectRevert(bytes("deployer underfunded for seed + gas"));
        harness.preflight(p);
    }

    function test_preflightRefusesABrokenAllocation() public {
        DeployArgus.Params memory p = _params();
        fundUsdc6(address(harness), p.seedUsdc6 + 10e6);
        p.cfg.creatorBps = 4_000; // now sums to 11000
        vm.expectRevert(bytes("allocation must sum to 10000"));
        harness.preflight(p);
    }

    function test_preflightRefusesSeedingMoreThanTheSupply() public {
        DeployArgus.Params memory p = _params();
        fundUsdc6(address(harness), p.seedUsdc6 + 10e6);
        p.seedTokens18 = p.supply + 1;
        vm.expectRevert(bytes("seed tokens exceed supply"));
        harness.preflight(p);
    }

    /// @dev The chain guard is hardcoded rather than env-driven precisely so a
    ///      typo cannot reach it. Prove it actually fires.
    function test_preflightRefusesTheWrongChain() public {
        DeployArgus.Params memory p = _params();
        fundUsdc6(address(harness), p.seedUsdc6 + 10e6);
        vm.chainId(1);
        vm.expectRevert(bytes("wrong chain: expected Arc 5042"));
        harness.preflight(p);
    }

    /// @dev A seed that is not a 1e12 multiple would silently seed less than
    ///      asked for, because the ERC-20 view cannot represent the remainder.
    function test_priceHelperHandlesBothTokenOrderings() public view {
        // Above USDC (the common case) and below it (roughly one address in five).
        uint160 a = harness.priceFor(address(uint160(type(uint160).max)), 200_000_000e18, 100e6);
        uint160 b = harness.priceFor(address(uint160(1)), 200_000_000e18, 100e6);
        assertGt(a, 0, "no price for a token above USDC");
        assertGt(b, 0, "no price for a token below USDC");
        assertTrue(a != b, "orderings must not produce the same sqrtPrice");
    }

    /*//////////////////////////////////////////////////////////////
                          RANDOM TEST-TOKEN LABELS
    //////////////////////////////////////////////////////////////*/

    /// @dev A throwaway launch must not squat a real ticker or read as a product
    ///      token. The trap this guards is specific to Arc: PREVRANDAO is always
    ///      0 here, so the reflexive `block.prevrandao` seed would have produced
    ///      the SAME label on every run, forever, and looked random while doing it.
    function test_labelsAreUppercaseLettersOfTheRightLength() public view {
        string memory sym = harness.label(2, 5);
        bytes memory b = bytes(sym);
        assertEq(b.length, 5, "wrong ticker length");
        for (uint256 i = 0; i < b.length; i++) {
            assertTrue(uint8(b[i]) >= 65 && uint8(b[i]) <= 90, "not an uppercase letter");
        }
    }

    /// @dev Same block, same deployer: only the salt separates them. Without it
    ///      the name and the ticker come out identical, which looks fine in a log
    ///      line and is obviously wrong on a block explorer.
    function test_nameAndTickerDoNotCollide() public view {
        assertTrue(
            keccak256(bytes(harness.label(1, 8))) != keccak256(bytes(harness.label(2, 5))),
            "name and ticker derived identically"
        );
    }

    /// @dev Randomness must not be sticky across launches, or the second test
    ///      token collides with the first.
    function test_labelsChangeBetweenBlocks() public {
        string memory before = harness.label(1, 8);
        vm.warp(block.timestamp + 12);
        vm.roll(block.number + 1);
        assertTrue(
            keccak256(bytes(before)) != keccak256(bytes(harness.label(1, 8))), "label is frozen across blocks"
        );
    }

    /// @dev Random is the DEFAULT, not the only option: a real launch still needs
    ///      to name itself.
    function test_envStillOverridesTheRandomLabels() public {
        vm.setEnv("ARK_TOKEN_NAME", "The Argus");
        vm.setEnv("ARK_TOKEN_SYMBOL", "ARK");
        DeployArgus.Params memory p = harness.readParams();
        assertEq(p.name, "The Argus");
        assertEq(p.symbol, "ARK");
    }

    /* ------------------------- audit finding H-1 -------------------------- */

    /// @dev The window: `initialize` prices the pool, the mint fills it, and in
    ///      between the pool is initialized and EMPTY. `SwapMath.computeSwapStep`
    ///      with `liquidity == 0` returns zero for every amount while still
    ///      walking `sqrtPriceX96` to the limit, so the input is never consumed
    ///      and anyone can set the price to any tick for the cost of gas.
    ///
    ///      The seed then goes in at THEIR price. Before this guard,
    ///      `amount0Min`/`amount1Min` were both zero and the mint accepted it
    ///      silently: an honest $100 / 200,000,000-token seed became $0 and
    ///      199,999,982 tokens, and the attacker took 99.99% of it for $0.0001.
    ///
    ///      This is the test the happy path cannot be: `test_scriptLaunchesA`
    ///      `WorkingMarket` mints immediately after initializing, which is the
    ///      one arrangement where the defect never shows. It passed before the
    ///      fix and passes after it, and so proves nothing about H-1.
    function test_h1_seedMintAbortsIfTheEmptyPoolWasRepriced() public {
        DeployArgus.Params memory p = _params();
        p.skipLpMint = true; // leave the pool initialized and empty, as Arc forces
        fundUsdc6(address(harness), p.seedUsdc6 + 10e6);

        DeployArgus.Deployed memory d = harness.launch(p);
        assertEq(IUniswapV3Pool(d.pool).liquidity(), 0, "premise: the pool must be empty here");

        // The attack, and note the swapper is funded with NOTHING. If this call
        // needed input the finding would not exist.
        (uint160 beforePrice,,,,,,) = IUniswapV3Pool(d.pool).slot0();
        RawPoolSwapper attacker = new RawPoolSwapper();
        bool tokenIsToken0 = IUniswapV3Pool(d.pool).token0() == address(d.token);
        attacker.swap(
            d.pool,
            tokenIsToken0,
            1,
            tokenIsToken0 ? TickMath.MIN_SQRT_RATIO + 1 : TickMath.MAX_SQRT_RATIO - 1,
            address(attacker)
        );
        (uint160 afterPrice,,,,,,) = IUniswapV3Pool(d.pool).slot0();
        assertTrue(afterPrice != beforePrice, "premise: the empty pool did not move, so this proves nothing");

        vm.expectRevert(bytes("H-1: pool price moved between initialize and mint - someone repriced the empty pool; abort and investigate"));
        harness.mintFullRange(address(d.token), p.seedTokens18, p.seedUsdc6, p.deployer);
    }

    /// @dev The control. Without it, the test above passes for a mint that
    ///      refuses every price, including the right one.
    function test_h1_control_seedMintStillWorksOnAnUntouchedPool() public {
        DeployArgus.Params memory p = _params();
        p.skipLpMint = true;
        fundUsdc6(address(harness), p.seedUsdc6 + 10e6);

        DeployArgus.Deployed memory d = harness.launch(p);
        (, uint128 liquidity) =
            harness.mintFullRange(address(d.token), p.seedTokens18, p.seedUsdc6, p.deployer);
        assertGt(liquidity, 0, "the guard rejects an untouched pool");
    }

}
