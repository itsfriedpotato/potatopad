// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {ArgusV6Token} from "../../src/ArgusV6Token.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {ArgusV6LineControl} from "../../src/ArgusV6LineControl.sol";
import {IArgusV6Escrow} from "../../src/interfaces/IArgusV6Escrow.sol";
import {IArgusV6Token} from "../../src/interfaces/IArgusV6Token.sol";
import {EscrowBinding, Lane} from "../../src/types/ArgusV6Types.sol";
import {MockERC20D} from "../p1a/mocks/MockTokens.sol";
import {MockLockVault} from "../mocks/MockLockVault.sol";
import {
    MockTokenFactory,
    MockTaxHook,
    MockCreatorRegistry,
    MockTakeoverDesk,
    MockIdentityClaims,
    MockLaneExecutor
} from "./mocks/P1bMocks.sol";

/// @notice Unit-test fixture for P1b: a fresh v4-core PoolManager (real ERC-6909, real unlock), a 6-decimal quote, and
///         one launch wired the way §5 steps 6-7 wire it. The test contract plays the Portal (P1c). Later-phase
///         contracts are mocks (v2.9 §12).
abstract contract P1bBase is Test {
    address constant SAFE = address(0x5AFE);
    address constant ROUTER = address(0x7007E7);
    address constant CREATOR = address(0xC0FFEE);
    address constant LOCKER = address(0x10C4E7); // the locker's address, for exclusion only (locker tests are fork tests)
    address constant DEAD = 0x000000000000000000000000000000000000dEaD;

    PoolManager pm;
    MockERC20D quote;
    MockTokenFactory factory;
    ArgusV6Token token;
    ArgusV6Escrow escrow;
    MockTaxHook hook;
    MockCreatorRegistry registry;
    MockTakeoverDesk desk;
    MockIdentityClaims identity;
    MockLaneExecutor executor;
    MockLockVault vault;
    ArgusV6LineControl lineControl;

    uint16 treasuryBps = 3_000;
    uint16[5] alloc = [uint16(2_000), 2_000, 2_000, 2_000, 2_000]; // creator, burn, dividends, liquidity, lock

    function setUp() public virtual {
        pm = new PoolManager(address(this));
        quote = _newQuote();
        factory = new MockTokenFactory(address(this));
        token = factory.deploy("Launch", "LCH");
        escrow = new ArgusV6Escrow(address(this), IPoolManager(address(pm)));
        hook = new MockTaxHook(IPoolManager(address(pm)));
        registry = new MockCreatorRegistry();
        desk = new MockTakeoverDesk(registry);
        registry.setDesk(address(desk));
        identity = new MockIdentityClaims(IPoolManager(address(pm)));
        executor = new MockLaneExecutor();
        vault = new MockLockVault();
        lineControl = new ArgusV6LineControl(SAFE, address(0));
        _wire();
    }

    function _newQuote() internal virtual returns (MockERC20D) {
        return new MockERC20D("Quote", "QT", 6);
    }

    function _wire() internal {
        // §5 step 6: exclusions, all before any trade.
        address[9] memory ex = [
            address(pm),
            address(escrow),
            LOCKER,
            address(hook),
            address(executor),
            address(vault),
            address(desk),
            address(identity),
            ROUTER
        ];
        for (uint256 i; i < ex.length; ++i) {
            token.exclude(ex[i]);
        }
        // §5 step 7.
        token.bindHook(address(hook), address(escrow), LOCKER, address(vault), address(lineControl));
        escrow.bind(_binding());
        hook.wire(IArgusV6Token(address(token)), IArgusV6Escrow(address(escrow)), ROUTER, address(quote));
        // §5 step 9 (P2 mock): WALLET creator, creator of record = the launcher.
        registry.setWallet(address(token), CREATOR);
        registry.setCreatorOfRecord(address(token), CREATOR);
    }

    function _binding() internal view returns (EscrowBinding memory b) {
        b.token = address(token);
        b.quote = address(quote);
        b.router = ROUTER;
        b.laneExecutor = address(executor);
        b.creatorRegistry = address(registry);
        b.identityClaims = address(identity);
        b.treasuryBps = treasuryBps;
        b.alloc = alloc;
        b.minCrankRaw = 1e6;
    }

    // ---------------------------------------------------------------- helpers
    /// @notice One taxed swap's booking (P1c hook stand-in): `fee` to the escrow side, `surcharge` to the router.
    function _book(uint256 fee, uint256 surcharge) internal returns (uint256 reclassified) {
        address payer = address(0xBA1E);
        quote.mint(payer, fee + surcharge);
        vm.prank(payer);
        quote.approve(address(hook), fee + surcharge);
        return hook.book(payer, fee, surcharge);
    }

    /// @notice Give `holder` launch tokens out of the Portal (as a buy would).
    function _give(address holder, uint256 amount) internal {
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        token.transfer(holder, amount);
    }

    function _claims(address who) internal view returns (uint256) {
        return pm.balanceOf(who, uint256(uint160(address(quote))));
    }

    /// @notice The R-ESC-1 identity: left side minus right side (the `surplus`, donations). Reverts on a shortfall.
    function _surplus() internal view returns (uint256) {
        uint256 left = quote.balanceOf(address(escrow)) + _claims(address(escrow)) + escrow.treasuryPaid()
            + escrow.creatorDrawn() + escrow.drawn(Lane.BURN) + escrow.drawn(Lane.LIQUIDITY) + escrow.drawn(Lane.LOCK)
            + escrow.dividendsPaid() + token.totalReclassifiedRaw() + escrow.poolForfeitPaid() + escrow.dividendSurplusPaid();
        uint256 right = hook.bookedToEscrowPlusReclassified();
        require(left >= right, "R-ESC-1 shortfall");
        return left - right;
    }
}
