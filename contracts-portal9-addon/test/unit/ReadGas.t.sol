// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

// Test code: casts of bounded test values throughout.
// forge-lint: disable-start(unsafe-typecast)

import {QuoteKind, PricePool, PriceRead} from "argus-v6/types/ArgusV6Types.sol";
import {IArgusV6PriceReader} from "argus-v6/interfaces/IArgusV6PriceReader.sol";
import {IArgusV6QuoteRegistry} from "argus-v6/interfaces/IArgusV6QuoteRegistry.sol";
import {ArgusV6BasketFactory} from "argus-v6/factories/ArgusV6BasketFactory.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {ArgusV6SafePriceFeed} from "../../src/ArgusV6SafePriceFeed.sol";
import {ArgusV6SafePriceReader} from "../../src/ArgusV6SafePriceReader.sol";
import {AddonUnitBase} from "../helpers/AddonUnitBase.sol";
import {MockToken} from "../helpers/AddonMocks.sol";

/// @notice The reader's gas against `priceReadGasCap` (150,000) on the real registry, on both paths, COLD, with every
///         ring full (a binary search's worst case) and a window that ends at the oldest slots. The TaxHook's bond budget
///         is 600,000 with 204,000 held back (`ArgusV6TaxHook.sol:421-441`), so a whole bond path must stay under 396,000.
contract ReadGasTest is AddonUnitBase {
    uint256 constant CAP = 150_000;
    uint256 constant HOOK_BOND_BUDGET = 396_000;
    uint32 constant LONG_WINDOW = 7_500; // near the full ring's 7,650-s span at 30 s: the deepest bracket search

    ArgusV6BasketFactory factory;
    ArgusV6SafePriceFeed feed;
    ArgusV6SafePriceReader r1;
    MockToken a2;
    MockToken m1a;

    function setUp() public override {
        super.setUp();
        factory = new ArgusV6BasketFactory(SAFE, IArgusV6QuoteRegistry(address(reg)));
        feed = new ArgusV6SafePriceFeed(SAFE, address(usdc), 7 days);
        r1 = new ArgusV6SafePriceReader();
        a2 = new MockToken("A2", 18);
        m1a = new MockToken("M1", 18);
        vm.startPrank(SAFE);
        reg.setBasketFactory(address(factory));
        reg.setPriceReader("SAFE_SET_PRICE", address(r1));
        reg.setPriceVenue(address(feed), "SAFE_SET_PRICE", true);
        reg.admitQuote(address(asset), QuoteKind.TOKEN, false, 1, 0);
        reg.admitQuote(address(a2), QuoteKind.TOKEN, false, 1, 0);
        reg.admitQuote(address(m1a), QuoteKind.TOKEN, false, 1, 0);
        vm.stopPrank();
    }

    function _tickOf(address a) internal view returns (int24) {
        return a < address(usdc) ? TICK_ONE_USD : -TICK_ONE_USD;
    }

    /// @dev Full rings on all of `as_`, fed together, then their routes at LONG_WINDOW. Worst-case storage: every ring
    ///      has wrapped.
    function _fullRoutes(address[] memory as_) internal {
        bytes32[] memory ids = new bytes32[](as_.length);
        for (uint256 k; k < as_.length; ++k) {
            PoolKey memory pk = _keyFor(as_[k], address(usdc), address(0));
            ids[k] = PoolId.unwrap(pk.toId());
            _setPool(ids[k], _tickOf(as_[k]), 1e6);
            vm.prank(SAFE);
            rec.addFeed(pk, as_[k], SPACING, MAX_AGE, 200, FLOOR);
        }
        for (uint256 i; i < 300; ++i) {
            vm.warp(vm.getBlockTimestamp() + SPACING);
            for (uint256 k; k < as_.length; ++k) {
                _poke(as_[k], ids[k], _tickOf(as_[k]), 1e6);
            }
        }
        vm.startPrank(SAFE);
        for (uint256 k; k < as_.length; ++k) {
            rec.setBand(as_[k], 1, type(uint128).max);
            reg.setPricePools(as_[k], _spec(address(rec), as_[k], LONG_WINDOW, 1), 0);
        }
        vm.stopPrank();
    }

    function _fullRoute(address a) internal {
        address[] memory one = new address[](1);
        one[0] = a;
        _fullRoutes(one);
    }

    function _m1Route(address a) internal {
        vm.startPrank(SAFE);
        feed.setPrice(a, 1e18, uint64(vm.getBlockTimestamp() + 1 days), false);
        reg.setPricePools(a, _spec(address(feed), a, 0, 1), 0);
        vm.stopPrank();
    }

    function _cool(address q) internal {
        vm.cool(address(reg));
        vm.cool(address(rec));
        vm.cool(address(reader));
        vm.cool(address(feed));
        vm.cool(address(r1));
        vm.cool(q);
        (PricePool[] memory p,) = reg.pricePools(q);
        if (p.length != 0) vm.cool(p[0].pool);
    }

    function _readGas(address q) internal returns (uint256 g) {
        (PricePool[] memory p,) = reg.pricePools(q);
        PriceRead memory r = PriceRead(
            p[0].pool,
            p[0].poolId,
            p[0].quoteIsToken0,
            reg.decimals(q),
            p[0].usdDecimals,
            p[0].twapWindow,
            p[0].minLiquidity
        );
        _cool(q);
        g = gasleft();
        IArgusV6PriceReader(p[0].reader).read(r);
        g -= gasleft();
    }

    /// @return gPortal priceUsd, cold. @return gBond refreshBondPrice, cold.
    function _paths(address q) internal returns (uint256 gPortal, uint256 gBond) {
        _cool(q);
        gPortal = gasleft();
        (,, bool ok) = reg.priceUsd(q);
        gPortal -= gasleft();
        assertTrue(ok, "Portal path prices");
        _cool(q);
        gBond = gasleft();
        (, bool bok) = reg.refreshBondPrice(q);
        gBond -= gasleft();
        assertTrue(bok, "bond path prices");
    }

    function test_gas_recorded_fullRing_coldRead() public {
        _fullRoute(address(asset));
        uint256 g = _readGas(address(asset));
        (uint256 gp, uint256 gb) = _paths(address(asset));
        emit log_named_uint("M3 full ring: reader.read", g);
        emit log_named_uint("M3 full ring: priceUsd", gp);
        emit log_named_uint("M3 full ring: refreshBondPrice", gb);
        assertLt(g, CAP);
        assertLt(gb, HOOK_BOND_BUDGET);
    }

    function test_gas_safePrice_coldRead() public {
        _m1Route(address(m1a));
        uint256 g = _readGas(address(m1a));
        (uint256 gp, uint256 gb) = _paths(address(m1a));
        emit log_named_uint("M1: reader.read", g);
        emit log_named_uint("M1: priceUsd", gp);
        emit log_named_uint("M1: refreshBondPrice", gb);
        assertLt(g, CAP);
        assertLt(gb, HOOK_BOND_BUDGET);
    }

    function _basket(address c0, address c1, address c2) internal returns (address b) {
        address[] memory cs = new address[](3);
        uint256[] memory us = new uint256[](3);
        (cs[0], cs[1], cs[2]) = (c0, c1, c2);
        (us[0], us[1], us[2]) = (1e18, 1e18, 1e18);
        vm.startPrank(SAFE);
        for (uint256 i; i < 3; ++i) {
            MockToken(cs[i]).mint(SAFE, us[i]);
            MockToken(cs[i]).approve(address(factory), us[i]);
        }
        b = factory.create(cs, us, "B", "B");
        vm.stopPrank();
    }

    /// @dev The brief's case: a three-token basket holding one recorded quote.
    function test_gas_basket_oneRecordedConstituent() public {
        _fullRoute(address(asset));
        _m1Route(address(m1a));
        MockToken other = new MockToken("O", 18);
        vm.startPrank(SAFE);
        reg.admitQuote(address(other), QuoteKind.TOKEN, false, 1, 0);
        feed.setPrice(address(other), 1e18, uint64(vm.getBlockTimestamp() + 1 days), false);
        reg.setPricePools(address(other), _spec(address(feed), address(other), 0, 1), 0);
        vm.stopPrank();
        address b = _basket(address(asset), address(m1a), address(other));
        _coolAll(b, address(asset), address(m1a), address(other));
        uint256 gp = gasleft();
        (,, bool ok) = reg.priceUsd(b);
        gp -= gasleft();
        assertTrue(ok);
        _coolAll(b, address(asset), address(m1a), address(other));
        uint256 gb = gasleft();
        (, bool bok) = reg.refreshBondPrice(b);
        gb -= gasleft();
        assertTrue(bok);
        emit log_named_uint("basket [M3, M1, M1]: priceUsd", gp);
        emit log_named_uint("basket [M3, M1, M1]: refreshBondPrice", gb);
        assertLt(gb, HOOK_BOND_BUDGET);
    }

    /// @dev The worst the add-on can do: three recorded constituents, each on a full ring.
    function test_gas_basket_threeRecordedConstituents() public {
        MockToken a3 = new MockToken("A3", 18);
        vm.prank(SAFE);
        reg.admitQuote(address(a3), QuoteKind.TOKEN, false, 1, 0);
        address[] memory three = new address[](3);
        (three[0], three[1], three[2]) = (address(asset), address(a2), address(a3));
        _fullRoutes(three);
        address b = _basket(address(asset), address(a2), address(a3));
        _coolAll(b, address(asset), address(a2), address(a3));
        uint256 gp = gasleft();
        (,, bool ok) = reg.priceUsd(b);
        gp -= gasleft();
        assertTrue(ok);
        _coolAll(b, address(asset), address(a2), address(a3));
        uint256 gb = gasleft();
        (, bool bok) = reg.refreshBondPrice(b);
        gb -= gasleft();
        assertTrue(bok);
        emit log_named_uint("basket [M3, M3, M3]: priceUsd", gp);
        emit log_named_uint("basket [M3, M3, M3]: refreshBondPrice", gb);
        assertLt(_readGas(address(a3)), CAP);
        assertLt(gb, HOOK_BOND_BUDGET);
    }

    function _coolAll(address b, address x, address y, address z) internal {
        _cool(b);
        _cool(x);
        _cool(y);
        _cool(z);
    }

    /// @dev A storing poke: two fresh slots while the ring fills, two overwritten once it has wrapped.
    function test_gas_storingPoke_freshAndWrapped() public {
        int24 t = _tickOf(address(asset));
        _setPool(poolId, t, 1e6);
        vm.prank(SAFE);
        rec.addFeed(key, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        emit log_named_uint("poke, fresh slots", _pokeGas(t));
        for (uint256 i; i < 256; ++i) {
            vm.warp(vm.getBlockTimestamp() + SPACING);
            _poke(address(asset), poolId, t, 1e6);
        }
        emit log_named_uint("poke, overwriting (ring wrapped)", _pokeGas(t));
    }

    function _pokeGas(int24 t) internal returns (uint256 g) {
        vm.warp(vm.getBlockTimestamp() + SPACING);
        vm.cool(address(rec));
        vm.cool(address(pm));
        vm.prank(KEEPER);
        g = gasleft();
        assertTrue(rec.pokeChecked(address(asset), t, 0));
        g -= gasleft();
    }

    /// @dev The cap is real here: the read succeeds with the registry's 150,000 and the cap is at its default.
    function test_gas_capIsTheDefault() public view {
        assertEq(reg.priceReadGasCap(), CAP);
    }
}
