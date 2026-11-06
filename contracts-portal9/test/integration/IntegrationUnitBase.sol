// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PoolManager} from "v4-core/PoolManager.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {PositionManager} from "v4-periphery/src/PositionManager.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {IPositionDescriptor} from "v4-periphery/src/interfaces/IPositionDescriptor.sol";
import {IWETH9} from "v4-periphery/src/interfaces/external/IWETH9.sol";
import {IAllowanceTransfer} from "permit2/src/interfaces/IAllowanceTransfer.sol";
import {DeployPermit2} from "permit2/test/utils/DeployPermit2.sol";
import {QuoteKind, PricePoolSpec} from "../../src/types/ArgusV6Types.sol";
import {MockERC20D} from "../p1a/mocks/MockTokens.sol";
import {MockKindReader, MockUniV3Pool} from "../p1a/mocks/PriceVenueMocks.sol";
import {P1dTrader} from "../p1d/P1dBase.sol";
import {IntegrationBase} from "./IntegrationBase.sol";

/// @notice Unit bring-up for the R11c suite (§10 step 0, "the test plan names the v4 stack it deploys"): a fresh v4-core
///         PoolManager and v4-periphery PositionManager, Uniswap's Permit2 at its canonical address, USDC as P1d-2's
///         `MockUsdc3009` (FiatToken's EIP-3009 surface) at `0x3600…0000`, the CREATE2 deployer stand-in at `0x4e59…`,
///         then the real line (`IntegrationBase._bringUp`). Quotes: USDC (USD, R-LC-5's fee asset) and an 18-decimal
///         quote `Q18` priced by P1a's mock TWAP reader at $2.
abstract contract IntegrationUnitBase is IntegrationBase {
    // forge-lint: disable-next-line(unsafe-typecast)
    bytes32 constant MOCK_TWAP = bytes32("MOCK_TWAP");
    address constant READER_FACTORY = address(0xFAC7);
    /// @dev Below any token address, so it is currency0 (P1d's "low" placement).
    address constant Q18 = address(uint160(0x1000_0002));

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        pm = IPoolManager(address(new PoolManager(address(this))));
        posm = IPositionManager(
            address(
                new PositionManager(
                    pm, IAllowanceTransfer(PERMIT2), 300_000, IPositionDescriptor(address(0)), IWETH9(address(0))
                )
            )
        );
        deployCodeTo("P1dMocks.sol:MockUsdc3009", USDC);
        new DeployPermit2().deployPermit2();
        _installCreate2Deployer();
        trader = new P1dTrader(pm);
        _bringUp();
    }

    /// @dev §10 step 4 / step 10 for the unit quotes: the mock TWAP reader and venue, USDC (USD) and Q18 at $2.
    function _configureQuotes() internal virtual override {
        MockKindReader reader = new MockKindReader(MOCK_TWAP, false);
        deployCodeTo("MockTokens.sol:MockERC20D", abi.encode("Quote", "QT", uint8(18)), Q18);
        MockUniV3Pool pool = new MockUniV3Pool(USDC, Q18, 500);
        reader.setConfirmed(READER_FACTORY, address(pool), true);
        reader.setPrice(address(pool), 2e18);
        PricePoolSpec[] memory specs = new PricePoolSpec[](1);
        specs[0].factory = READER_FACTORY;
        specs[0].pool = address(pool);
        specs[0].twapWindow = 600;
        specs[0].minLiquidity = 1;
        vm.startPrank(SAFE);
        reg.setPriceReader(MOCK_TWAP, address(reader));
        reg.setPriceVenue(READER_FACTORY, MOCK_TWAP, true);
        reg.admitQuote(USDC, QuoteKind.TOKEN, true, 1e6, 0);
        reg.admitQuote(Q18, QuoteKind.TOKEN, false, 1, 0);
        reg.setPricePools(Q18, specs, 0);
        vm.stopPrank();
    }

    function _give(address asset, address who, uint256 amount) internal virtual override {
        MockERC20D(asset).mint(who, amount);
    }
}
