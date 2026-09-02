// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {ArgusDividendTracker} from "../../src/ArgusDividendTracker.sol";
import {ArgusFeeLocker} from "../../src/ArgusFeeLocker.sol";
import {ArgusPortal, LaunchParams, TokenMeta} from "../../src/ArgusPortal.sol";
import {ArgusTaxProcessor} from "../../src/ArgusTaxProcessor.sol";
import {ArgusTaxToken} from "../../src/ArgusTaxToken.sol";
import {
    INonfungiblePositionManager,
    IUniswapV3Factory,
    IUniswapV3Pool
} from "../../src/interfaces/IUniswapV3.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {ArgusConstants, TaxConfig} from "../../src/types/ArgusTypes.sol";

import {MockFactory, MockNPM, MockNativeUsdc, MockPool} from "./ArgusPortal.t.sol";

/// @title Second-opinion probes on the launch/curve lens.
///
/// @dev Written to CHECK another agent's report in
///      `test/unit/ArgusPortalLaunchAttack.t.sol`, not to re-run it. Two of the
///      three tests here exist to bound a claim that file makes more strongly
///      than the code supports; the third is the control that makes its headline
///      finding precise rather than merely loud.
///
///      Read-only with respect to `src/`.
contract ArgusPortalLaunchVerifyTest is Test {
    uint256 private constant SUPPLY = 1_000_000_000e18;
    uint256 private constant START_FDV = 2_500e6;
    uint256 private constant BOND_FDV = 69_000e6;
    uint16 private constant DEV_BUY_MAX_BPS = 200;

    address private constant TREASURY = address(0x7EA5);

    ArgusPortal private portal;
    MockFactory private factory;
    MockNPM private npm;

    address private tokenImpl;
    address private processorImpl;
    address private trackerImpl;
    address private lockerImpl;

    function setUp() public {
        vm.etch(ArgusUnits.USDC, address(new MockNativeUsdc()).code);
        vm.allowCheatcodes(ArgusUnits.USDC);
        vm.label(ArgusUnits.USDC, "ArcUSDC");

        tokenImpl = address(new ArgusTaxToken());
        processorImpl = address(new ArgusTaxProcessor());
        trackerImpl = address(new ArgusDividendTracker());
        lockerImpl = address(new ArgusFeeLocker());

        factory = new MockFactory();
        npm = new MockNPM(factory);

        portal = new ArgusPortal(
            IUniswapV3Factory(address(factory)),
            INonfungiblePositionManager(address(npm)),
            tokenImpl,
            processorImpl,
            trackerImpl,
            lockerImpl,
            TREASURY,
            100,
            5_000,
            DEV_BUY_MAX_BPS
        );
    }

    // ------------------------------------------------------------- helpers --

    function _cfg(uint16 buyTaxBps, uint16 sellTaxBps, address creatorWallet)
        private
        pure
        returns (TaxConfig memory)
    {
        return TaxConfig({
            buyTaxBps: buyTaxBps,
            sellTaxBps: sellTaxBps,
            creatorBps: 6_000,
            burnBps: 4_000,
            dividendBps: 0,
            creatorWallet: creatorWallet,
            taxDuration: 0,
            minimumShareBalance: 0
        });
    }

    function _params(uint256 supply, uint256 startFdv, uint256 bondFdv, TaxConfig memory cfg)
        private
        pure
        returns (LaunchParams memory)
    {
        return LaunchParams({
            name: "Argus Verify",
            symbol: "ARKV",
            totalSupply: supply,
            startFdvUsdc6: startFdv,
            bondFdvUsdc6: bondFdv,
            tax: cfg
        });
    }

    function _meta() private pure returns (TokenMeta memory) {
        return TokenMeta({imageURI: "", website: "", twitter: "", telegram: ""});
    }

    function _saltFor(address creator, bool wantTokenIsToken0) private view returns (bytes32) {
        for (uint256 i; i < 4_000; ++i) {
            bytes32 s = bytes32(i);
            address predicted = portal.predictToken(creator, s);
            if ((uint160(predicted) < uint160(ArgusUnits.USDC)) == wantTokenIsToken0) return s;
        }
        revert("no salt found for that ordering");
    }

    /*//////////////////////////////////////////////////////////////
        CONTROL for the "devBuyMaxBps is void" finding
    //////////////////////////////////////////////////////////////*/

    /// @dev The other agent's headline is "`devBuyMaxBps` ... is not even on the
    ///      path". That is true only of the `msg.value == 0` variant. This is the
    ///      control it does not include: an EOA launcher, who cannot make a
    ///      second call inside one transaction, IS stopped by the cap. So the
    ///      accurate statement is narrower than the one they wrote - the cap
    ///      binds every launcher who does not deploy a contract, and binds no
    ///      launcher who does.
    function test_Verify_TheCapDoesBindAnEoaLauncher() public {
        address eoa = address(0xE0A1);
        bytes32 salt = _saltFor(eoa, true);
        LaunchParams memory p = _params(SUPPLY, START_FDV, BOND_FDV, _cfg(0, 1_000, eoa));

        // $80 of quote. From the same maths the attack file relies on, this buys
        // about 3.1% of supply at a $2,500 opening FDV, so the Portal's own swap
        // trips the cap and the whole launch reverts. Note the cap does not
        // clamp: it kills the launch.
        vm.deal(eoa, ArgusUnits.toNative18(80e6));
        vm.prank(eoa);
        vm.expectRevert(ArgusPortal.DevBuyExceedsCap.selector);
        portal.launch{value: ArgusUnits.toNative18(80e6)}(p, _meta(), salt);
    }

    /// @dev And the second half of the control: the same $80, spent one
    ///      transaction later, is not capped by anything. This is what
    ///      makes the finding a claim about ATOMICITY rather than about supply
    ///      concentration - AUDIT-MAINNET checklist item 11 already records that
    ///      30% of supply costs about $970 to whoever lands first.
    function test_Verify_TheSameSpendIsUncappedOneTransactionLater() public {
        address eoa = address(0xE0A2);
        bytes32 salt = _saltFor(eoa, true);
        LaunchParams memory p = _params(SUPPLY, START_FDV, BOND_FDV, _cfg(0, 1_000, eoa));

        vm.prank(eoa);
        address token = portal.launch(p, _meta(), salt);
        (,,,,, address pool,,,,) = portal.launches(token);

        Buyer buyer = new Buyer();
        vm.deal(address(buyer), ArgusUnits.toNative18(80e6));
        buyer.buy(pool, false, 80e6);

        uint256 bps = (IERC20(token).balanceOf(address(buyer)) * ArgusConstants.BPS) / SUPPLY;
        emit log_named_uint("third party, $80, next tx, supply bps", bps);
        assertGt(bps, DEV_BUY_MAX_BPS, "a plain buyer did not clear the cap");
    }

    /*//////////////////////////////////////////////////////////////
        BOUNDING the SeedFailed "no parameter set burns 0.1%" claim
    //////////////////////////////////////////////////////////////*/

    /// @dev The other agent asserts, for every launch, `residue * 10000 <
    ///      supply / 1000` - "not within four orders of magnitude of the
    ///      tolerance" - and concludes "there is no parameter set that burns
    ///      0.1%".
    ///
    ///      Their derivation is right: the residue is one liquidity unit of the
    ///      seeded side, about `sqrt(supply18 / fdvUsdc6)` wei, so
    ///      `residue / tolerance ~= 1000 / sqrt(supply18 * fdvUsdc6)`. Their
    ///      generalization is not: they probed the corner where the SUPPLY is
    ///      tiny and the FDV is large (`supply = 4`, `fdv = 1e6`), which fails
    ///      the guard for an unrelated reason. The corner that matters is small
    ///      supply AND small FDV, where `supply18 * fdvUsdc6` falls toward 1e6
    ///      from a point at which the launch still succeeds.
    ///
    ///      This sweeps that corner and reports the worst ratio found.
    function test_Verify_SeedResidueGetsFarCloserToTheToleranceThanClaimed() public {
        uint256[8] memory supplies = [uint256(1e8), 1e8, 1e7, 1e7, 1e6, 1e6, 1e9, 1e10];
        uint256[8] memory fdvs = [uint256(1), 2, 1, 10, 1, 3, 1, 1];

        uint256 worstPpm; // residue as parts-per-million OF THE TOLERANCE
        for (uint256 i; i < supplies.length; ++i) {
            (bool ok, uint256 residue, uint256 tol) = _tryLaunch(supplies[i], fdvs[i], i);
            if (!ok) {
                emit log_named_uint("SeedFailed at supply", supplies[i]);
                continue;
            }
            uint256 ppm = tol == 0 ? 0 : (residue * 1_000_000) / tol;
            emit log_named_uint("supply                ", supplies[i]);
            emit log_named_uint("  fdvUsdc6            ", fdvs[i]);
            emit log_named_uint("  residue burned      ", residue);
            emit log_named_uint("  tolerance (supply/1e3)", tol);
            emit log_named_uint("  residue as ppm of tolerance", ppm);
            if (ppm > worstPpm) worstPpm = ppm;
        }

        emit log_named_uint("WORST residue as ppm of the tolerance", worstPpm);
        // Their bound is residue*10000 < tolerance, i.e. 100 ppm of it. One
        // launch inside this sweep breaks that bound.
        assertGt(worstPpm, 100, "no launch in the sweep beat the claimed 1/10000-of-tolerance bound");
    }

    /// @dev And the arithmetic limit, stated as a test rather than as prose: at
    ///      the point where `sqrt(supply/fdv)` IS `supply/1000`, a launch either
    ///      succeeds having burned the full tolerance or reverts `SeedFailed`.
    ///      There is no third outcome, so 0.1% is the burn ceiling and it is
    ///      approached rather than merely bounded away from.
    function test_Verify_TheGuardAdmitsExactlyUpToTheTolerance() public {
        // supply * fdv == 1e6: the boundary. Whether it lands under or over is
        // pure flooring luck in `_liquidityForAmount0`, so accept either
        // outcome and assert only the invariant.
        (bool ok, uint256 residue, uint256 tol) = _tryLaunch(1e6, 1, 900);
        emit log_named_uint("boundary launch succeeded (1=yes)", ok ? 1 : 0);
        emit log_named_uint("  residue ", residue);
        emit log_named_uint("  tolerance", tol);
        if (ok) {
            assertLe(residue, tol, "a successful launch burned more than the guard admits");
        }
    }

    function _tryLaunch(uint256 supply, uint256 fdv, uint256 nonce)
        private
        returns (bool ok, uint256 residue, uint256 tolerance)
    {
        address creator = address(uint160(0xC0DE0000 + nonce));
        bytes32 salt = _saltFor(creator, true);
        LaunchParams memory p = _params(supply, fdv, fdv * 50, _cfg(500, 500, creator));

        uint256 deadBefore = 0;
        vm.prank(creator);
        try portal.launch(p, _meta(), salt) returns (address token) {
            residue = IERC20(token).balanceOf(ArgusConstants.DEAD) - deadBefore;
            return (true, residue, supply / 1000);
        } catch {
            return (false, 0, supply / 1000);
        }
    }
}

/// @dev A plain buyer. Pays the pool the Arc way: an ERC-20 `transfer` on the
///      6-decimal view of its own native balance, which is what the Portal's own
///      callback does at `src/ArgusPortal.sol:700`.
contract Buyer {
    address private _pool;

    receive() external payable {}

    function buy(address pool, bool zeroForOne, uint256 amountUsdc6) external {
        _pool = pool;
        uint160 limit = zeroForOne ? TickMath.MIN_SQRT_RATIO + 1 : TickMath.MAX_SQRT_RATIO - 1;
        // forge-lint: disable-next-line(unsafe-typecast)
        IUniswapV3Pool(pool).swap(address(this), zeroForOne, int256(amountUsdc6), limit, "");
    }

    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata) external {
        require(msg.sender == _pool, "not our pool");
        int256 owed = amount0Delta > 0 ? amount0Delta : amount1Delta;
        require(owed > 0, "nothing owed");
        // forge-lint: disable-next-line(unsafe-typecast)
        IERC20(ArgusUnits.USDC).transfer(msg.sender, uint256(owed));
    }
}
