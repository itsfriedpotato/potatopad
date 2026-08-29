// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {DeployArk} from "../../script/DeployArk.s.sol";
import {ArkUnits} from "../../src/libraries/ArkUnits.sol";
import {TaxConfig} from "../../src/types/ArkTypes.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";

/// @dev Exposes the script's internals so a test can drive the real launch
///      sequence rather than a copy of it.
contract DeployArkHarness is DeployArk {
    function launch(Params memory p) external returns (Deployed memory) {
        return _launch(p);
    }

    function preflight(Params memory p) external view {
        _preflight(p);
    }

    function priceFor(address token, uint256 tokenAmount18, uint256 usdcAmount6)
        external
        pure
        returns (uint160)
    {
        return _sqrtPriceX96For(token, tokenAmount18, usdcAmount6);
    }
}

/// @notice Rehearsal for `script/DeployArk.s.sol` against real Arc mainnet state.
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
contract DeployArkScriptTest is ArcPoolFixture {
    DeployArkHarness internal harness;
    address internal treasuryAddr;
    address internal creatorAddr;

    function setUp() public {
        setUpArcFork();
        harness = new DeployArkHarness();
        vm.label(address(harness), "DeployArkHarness");
        treasuryAddr = makeAddr("treasury");
        creatorAddr = makeAddr("creator");
    }

    function _params() internal view returns (DeployArk.Params memory p) {
        p.deployer = address(harness);
        p.name = "Ark Rehearsal";
        p.symbol = "ARKR";
        p.supply = 1_000_000_000e18;
        p.arkFeeBps = 500;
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
        DeployArk.Params memory p = _params();
        fundUsdc6(address(harness), p.seedUsdc6 + 10e6); // seed + gas headroom

        DeployArk.Deployed memory d = harness.launch(p);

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
        DeployArk.Params memory p = _params();
        fundUsdc6(address(harness), p.seedUsdc6 + 10e6);

        DeployArk.Deployed memory d = harness.launch(p);

        // 100 USDC against 200M tokens is 5e-7 USDC per token. usdc6PerToken18X18
        // reports 6dp USDC per whole 18dp token, scaled by 1e18, so that is
        // 0.5 in 6dp units => 0.5e18 after scaling.
        uint256 priceX18 = usdc6PerToken18X18(d.pool);
        assertApproxEqRel(priceX18, 0.5e18, 0.01e18, "pool priced wrong by more than 1%");
    }

    /// @dev Preflight is the only thing standing between a typo and a permanent
    ///      public token seeded with real money, so its refusals are load-bearing.
    function test_preflightRefusesAnUnfundedDeployer() public {
        DeployArk.Params memory p = _params();
        vm.deal(address(harness), 0);
        vm.expectRevert(bytes("deployer underfunded for seed + gas"));
        harness.preflight(p);
    }

    function test_preflightRefusesABrokenAllocation() public {
        DeployArk.Params memory p = _params();
        fundUsdc6(address(harness), p.seedUsdc6 + 10e6);
        p.cfg.creatorBps = 4_000; // now sums to 11000
        vm.expectRevert(bytes("allocation must sum to 10000"));
        harness.preflight(p);
    }

    function test_preflightRefusesSeedingMoreThanTheSupply() public {
        DeployArk.Params memory p = _params();
        fundUsdc6(address(harness), p.seedUsdc6 + 10e6);
        p.seedTokens18 = p.supply + 1;
        vm.expectRevert(bytes("seed tokens exceed supply"));
        harness.preflight(p);
    }

    /// @dev The chain guard is hardcoded rather than env-driven precisely so a
    ///      typo cannot reach it. Prove it actually fires.
    function test_preflightRefusesTheWrongChain() public {
        DeployArk.Params memory p = _params();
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
}
