// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {ArgusV6Portal} from "../../src/ArgusV6Portal.sol";
import {ArgusV6TokenFactory} from "../../src/factories/ArgusV6TokenFactory.sol";
import {ArgusV6PartsFactory} from "../../src/factories/ArgusV6PartsFactory.sol";
import {ArgusV6HookFactory} from "../../src/factories/ArgusV6HookFactory.sol";
import {ArgusV6Token} from "../../src/ArgusV6Token.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {ArgusV6Locker} from "../../src/ArgusV6Locker.sol";
import {ArgusV6TaxHook} from "../../src/ArgusV6TaxHook.sol";
import {ArgusV6LaunchMath} from "../../src/libraries/ArgusV6LaunchMath.sol";
import {IArgusV6Portal, PortalWiring} from "../../src/interfaces/IArgusV6Portal.sol";
import {IArgusV6FactoryWiring} from "../../src/interfaces/IArgusV6Factories.sol";
import {IArgusV6QuoteRegistry} from "../../src/interfaces/IArgusV6QuoteRegistry.sol";
import {LaunchParams, TaxHookConfig} from "../../src/types/ArgusV6Types.sol";
import {P1dBase} from "./P1dBase.sol";
import {HookSaltMiner, HookLine} from "../../script/HookSaltMiner.sol";
import {MineHookSalt} from "../../script/MineHookSalt.s.sol";
import {
    MockP1dCreatorRegistry, MockP1dTakeoverDesk, MockP1dLaneExecutor, MockP1dIdentityClaims
} from "./mocks/P1dMocks.sol";

/// @notice The factories (R-FAC-1, R-FAC-2, R-FAC-3, PORTAL-11) and the Portal's one-shot wiring with its cross-check
///         (R-POR-1, R-POR-11, §10 step 2), plus the hook-salt miner (B2) and the size gate on the deployed contracts
///         (R-POR-12).
contract ArgusV6PortalWiringTest is P1dBase {
    address constant STRANGER = address(0x5757);

    /// @dev A fresh, UNWIRED Portal with fresh factories and counterparts already pointing at it (and at each other).
    struct Fresh {
        ArgusV6Portal portal;
        ArgusV6TokenFactory tf;
        ArgusV6PartsFactory pf;
        ArgusV6HookFactory hf;
        MockP1dLaneExecutor ex;
        MockP1dCreatorRegistry cr;
        MockP1dTakeoverDesk dk;
        MockP1dIdentityClaims ic;
    }

    function _fresh() internal returns (Fresh memory f) {
        f.ex = new MockP1dLaneExecutor();
        f.cr = new MockP1dCreatorRegistry();
        f.dk = new MockP1dTakeoverDesk();
        f.ic = new MockP1dIdentityClaims();
        f.tf = new ArgusV6TokenFactory(DEPLOYER);
        f.pf = new ArgusV6PartsFactory(DEPLOYER, address(pm), address(posm), address(f.ex));
        f.hf = new ArgusV6HookFactory(DEPLOYER);
        f.portal = new ArgusV6Portal(
            DEPLOYER,
            IPoolManager(address(pm)),
            IPositionManager(address(posm)),
            UNIVERSAL_ROUTER,
            lineControl,
            IArgusV6QuoteRegistry(address(reg)),
            address(router)
        );
        vm.startPrank(DEPLOYER);
        f.tf.setPortal(address(f.portal));
        f.pf.setPortal(address(f.portal));
        f.hf.setPortal(address(f.portal));
        vm.stopPrank();
        _pointAt(address(f.portal), f.cr, f.dk, f.ex, f.ic);
    }

    function _w(Fresh memory f) internal view returns (PortalWiring memory w) {
        w = _wiring();
        w.tokenFactory = address(f.tf);
        w.partsFactory = address(f.pf);
        w.hookFactory = address(f.hf);
        w.laneExecutor = address(f.ex);
        w.creatorRegistry = address(f.cr);
        w.takeoverDesk = address(f.dk);
        w.identityClaims = address(f.ic);
    }

    function _wireExpect(Fresh memory f, PortalWiring memory w, bytes memory err) internal {
        vm.prank(DEPLOYER);
        vm.expectRevert(err);
        f.portal.wire(w);
    }

    function _mismatch(address who) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(IArgusV6Portal.WiringMismatch.selector, who);
    }

    // ================================================================ R-POR-11 / R-POR-1 / §10 step 2
    /// @notice R-POR-11 (v2.13 Q-D3, the full cross-check): the deployer-only one-shot `wire` refuses a zero in any of
    ///         its ten slots (v2.13 Q-D2: the BasketFactory and the Zap too) and cross-checks, each with its own
    ///         negative case naming the counterpart:
    ///         - `portal()` on the three factories, the lane executor, CreatorRegistry, TakeoverDesk and IdentityClaims;
    ///         - the PartsFactory's lane executor, PoolManager and PositionManager;
    ///         - `creatorRegistry.takeoverDesk()` and `.identityClaims()`; `takeoverDesk.registry()`;
    ///         - (builder addition) the BasketFactory answers `isBasket`, and `isBasket(0)` is false.
    ///         Launches stay paused until it passes; R-POR-1: after it, nothing on the Portal can be set again.
    ///         Lane removal (2026-10-10): the former `laneExecutor.lockVault()` cross-check is gone with the executor's
    ///         vault; slot 7 (`vestingVault`) is still checked non-zero here and distinct in I8a.
    function test_R_POR_11_wireCrossChecksAndLaunchesPausedUntilWired() public {
        Fresh memory f = _fresh();
        assertFalse(f.portal.wired());
        // Unwired: launch refuses as paused (step 0), whatever the params.
        LaunchParams memory p = _params(CREATOR, USDC);
        vm.prank(CREATOR, CREATOR); // an EOA launcher (AF-101)
        vm.expectRevert(IArgusV6Portal.LaunchesPaused.selector);
        f.portal.launch(p);

        PortalWiring memory w = _w(f);
        vm.prank(STRANGER);
        vm.expectRevert(IArgusV6Portal.NotDeployer.selector);
        f.portal.wire(w);

        // A zero in any of the ten slots.
        for (uint256 i; i < 10; ++i) {
            PortalWiring memory z = _w(f);
            if (i == 0) z.tokenFactory = address(0);
            if (i == 1) z.partsFactory = address(0);
            if (i == 2) z.hookFactory = address(0);
            if (i == 3) z.laneExecutor = address(0);
            if (i == 4) z.creatorRegistry = address(0);
            if (i == 5) z.takeoverDesk = address(0);
            if (i == 6) z.identityClaims = address(0);
            if (i == 7) z.vestingVault = address(0);
            if (i == 8) z.basketFactory = address(0);
            if (i == 9) z.zap = address(0);
            _wireExpect(f, z, abi.encodeWithSelector(IArgusV6Portal.ZeroAddress.selector));
        }

        // `portal()`: each of the seven counterparts in turn is the fixture's, which points at ANOTHER Portal.
        address[7] memory other = [
            address(tokenFactory),
            address(partsFactory),
            address(hookFactory),
            address(executor),
            address(creatorRegistry),
            address(desk),
            address(identity)
        ];
        for (uint256 i; i < 7; ++i) {
            PortalWiring memory m = _w(f);
            if (i == 0) m.tokenFactory = other[i];
            if (i == 1) m.partsFactory = other[i];
            if (i == 2) m.hookFactory = other[i];
            if (i == 3) m.laneExecutor = other[i];
            if (i == 4) m.creatorRegistry = other[i];
            if (i == 5) m.takeoverDesk = other[i];
            if (i == 6) m.identityClaims = other[i];
            _wireExpect(f, m, _mismatch(other[i]));
        }
        _checkPartsFactory(f);
        _checkTriangle(f);
        _checkBasketFactory(f);

        // The cross-check passes: Wired(w), and then it is locked.
        vm.expectEmit(address(f.portal));
        emit IArgusV6Portal.Wired(w);
        vm.prank(DEPLOYER);
        f.portal.wire(w);
        assertTrue(f.portal.wired());
        vm.prank(DEPLOYER);
        vm.expectRevert(IArgusV6Portal.AlreadyWired.selector);
        f.portal.wire(w);
    }

    /// @dev The R-POR-11 example: partsFactory.laneExecutor() == laneExecutor; and its PoolManager / PositionManager.
    function _checkPartsFactory(Fresh memory f) internal {
        PortalWiring memory m = _w(f);
        MockP1dLaneExecutor ex2 = new MockP1dLaneExecutor();
        ex2.setPortal(address(f.portal));
        m.laneExecutor = address(ex2);
        _wireExpect(f, m, _mismatch(address(f.pf)));
        ArgusV6PartsFactory pfBadPm = new ArgusV6PartsFactory(DEPLOYER, address(0xBAD), address(posm), address(f.ex));
        vm.prank(DEPLOYER);
        pfBadPm.setPortal(address(f.portal));
        m = _w(f);
        m.partsFactory = address(pfBadPm);
        _wireExpect(f, m, _mismatch(address(pfBadPm)));
        ArgusV6PartsFactory pfBadPosm = new ArgusV6PartsFactory(DEPLOYER, address(pm), address(0xBAD), address(f.ex));
        vm.prank(DEPLOYER);
        pfBadPosm.setPortal(address(f.portal));
        m.partsFactory = address(pfBadPosm);
        _wireExpect(f, m, _mismatch(address(pfBadPosm)));
    }

    /// @dev v2.13 Q-D3: the CreatorRegistry <-> TakeoverDesk <-> IdentityClaims triangle, one broken link at a time
    ///      (everything else, `portal()` included, is right).
    function _checkTriangle(Fresh memory f) internal {
        PortalWiring memory w = _w(f);
        // creatorRegistry.takeoverDesk() names another desk.
        f.cr.setWiring(address(0xD35C), address(f.ic));
        _wireExpect(f, w, _mismatch(address(f.cr)));
        // creatorRegistry.identityClaims() names another IdentityClaims.
        f.cr.setWiring(address(f.dk), address(0x1D));
        _wireExpect(f, w, _mismatch(address(f.cr)));
        f.cr.setWiring(address(f.dk), address(f.ic));
        // takeoverDesk.registry() names another registry.
        f.dk.setRegistry(address(0x4E6));
        _wireExpect(f, w, _mismatch(address(f.dk)));
        f.dk.setRegistry(address(f.cr));
        // A counterpart without the getter at all (no code) is a mismatch too, never a bubbled revert.
        PortalWiring memory n = _w(f);
        n.identityClaims = address(0xC0DE1E55);
        _wireExpect(f, n, _mismatch(address(0xC0DE1E55)));
    }

    /// @notice Delta D1 (I8a, owner ruling 2026-10-08): `wire` requires its ten addresses to be pairwise distinct and
    ///         names the repeated one (`DuplicateWiredAddress`), before any cross-check. The ruling's case (the lock
    ///         vault is the TakeoverDesk) and every one of the 45 pairs revert; a correct wiring still wires and launches.
    ///         Cites R-POR-11 as amended in spec v2.30 (the `vestingVault` slot: non-zero and distinct only, no
    ///         identity probe).
    function test_DeltaD1_I8a_wireRefusesDuplicateAddresses() public {
        Fresh memory f = _fresh();
        PortalWiring memory w = _w(f);
        w.vestingVault = w.takeoverDesk;
        _wireExpect(f, w, abi.encodeWithSelector(IArgusV6Portal.DuplicateWiredAddress.selector, address(f.dk)));

        for (uint256 i; i < 10; ++i) {
            for (uint256 j = i + 1; j < 10; ++j) {
                PortalWiring memory d = _w(f);
                address a = _slot(d, i);
                _setSlot(d, j, a);
                _wireExpect(f, d, abi.encodeWithSelector(IArgusV6Portal.DuplicateWiredAddress.selector, a));
            }
        }
        assertFalse(f.portal.wired(), "nothing wired by a refused call");

        // The correct wiring (all ten distinct) wires; the base line (wired the same way in setUp) launches.
        vm.prank(DEPLOYER);
        f.portal.wire(_w(f));
        assertTrue(f.portal.wired());
        address token = _launch(_params(CREATOR, USDC), CREATOR);
        assertTrue(portal.isPortal9Launch(token), "a correct wiring still launches");
    }

    function _slot(PortalWiring memory w, uint256 k) internal pure returns (address) {
        if (k == 0) return w.tokenFactory;
        if (k == 1) return w.partsFactory;
        if (k == 2) return w.hookFactory;
        if (k == 3) return w.laneExecutor;
        if (k == 4) return w.creatorRegistry;
        if (k == 5) return w.takeoverDesk;
        if (k == 6) return w.identityClaims;
        if (k == 7) return w.vestingVault;
        if (k == 8) return w.basketFactory;
        return w.zap;
    }

    function _setSlot(PortalWiring memory w, uint256 k, address a) internal pure {
        if (k == 0) w.tokenFactory = a;
        if (k == 1) w.partsFactory = a;
        if (k == 2) w.hookFactory = a;
        if (k == 3) w.laneExecutor = a;
        if (k == 4) w.creatorRegistry = a;
        if (k == 5) w.takeoverDesk = a;
        if (k == 6) w.identityClaims = a;
        if (k == 7) w.vestingVault = a;
        if (k == 8) w.basketFactory = a;
        if (k == 9) w.zap = a;
    }

    /// @dev Builder addition (v2.13 Q-D2): the BasketFactory must answer `isBasket` - every `isReserved` calls it - and
    ///      `isBasket(0)` must be false.
    function _checkBasketFactory(Fresh memory f) internal {
        PortalWiring memory w = _w(f);
        w.basketFactory = address(0xBA5CE7); // no code
        _wireExpect(f, w, _mismatch(address(0xBA5CE7)));
        w.basketFactory = address(new MockP1dTakeoverDesk()); // code, but no `isBasket`
        _wireExpect(f, w, _mismatch(w.basketFactory));
        basketFactory.setBasket(address(0), true);
        w.basketFactory = address(basketFactory);
        _wireExpect(f, w, _mismatch(address(basketFactory)));
        basketFactory.setBasket(address(0), false);
    }

    /// @notice R-POR-1: no owner and no admin function. The Portal's only state-changing entry points are `launch`,
    ///         the PoolManager's `unlockCallback` (inside `launch` only) and the deployer's one-shot `wire`; it holds
    ///         nothing after a launch, and a later LineControl change never reaches an existing launch (snapshots).
    function test_R_POR_1_noAdminNothingHeldSnapshotsOnly() public {
        // No owner-style surface.
        (bool ok,) = address(portal).staticcall(abi.encodeWithSignature("owner()"));
        assertFalse(ok, "no owner()");
        (ok,) = address(portal).call(abi.encodeWithSignature("transferOwnership(address)", STRANGER));
        assertFalse(ok);
        vm.expectRevert(IArgusV6Portal.NotPoolManager.selector);
        portal.unlockCallback("");

        LaunchParams memory p = _params(CREATOR, quotes[0]);
        p.openingBuyQuote = 100 * 10 ** 6;
        p.openingBuyRecipient = address(0xB1B1);
        _finalize(p, CREATOR);
        address token = _launch(p, CREATOR);
        assertEq(ArgusV6Token(token).balanceOf(address(portal)), 0, "no token held");
        assertEq(ArgusV6Token(quotes[0]).balanceOf(address(portal)), 0, "no quote held");
        assertEq(ArgusV6Token(USDC).balanceOf(address(portal)), 0, "no USDC held");

        ArgusV6Escrow e = ArgusV6Escrow(portal.launches(token).escrow);
        vm.startPrank(SAFE);
        lineControl.setTreasuryBps(5_000);
        lineControl.setLaunchFee(7e6);
        reg.setMinCrankRaw(quotes[0], 99);
        vm.stopPrank();
        assertEq(e.treasuryBps(), 3_000, "snapshotted");
        assertEq(e.minCrankRaw(), 1, "snapshotted");
    }

    // ================================================================ R-FAC-1
    /// @notice R-FAC-1 (PORTAL-05, GOV-08): each factory's Portal is set once by the deployer, then locked; every
    ///         `deploy*` is Portal-only.
    function test_R_FAC_1_factoriesPortalOnlyOneShot() public {
        IArgusV6FactoryWiring[3] memory fs = [
            IArgusV6FactoryWiring(address(new ArgusV6TokenFactory(DEPLOYER))),
            IArgusV6FactoryWiring(address(new ArgusV6PartsFactory(DEPLOYER, address(pm), address(posm), address(executor)))),
            IArgusV6FactoryWiring(address(new ArgusV6HookFactory(DEPLOYER)))
        ];
        for (uint256 i; i < 3; ++i) {
            assertEq(fs[i].deployer(), DEPLOYER);
            vm.prank(STRANGER);
            vm.expectRevert(IArgusV6FactoryWiring.NotDeployer.selector);
            fs[i].setPortal(address(portal));
            vm.prank(DEPLOYER);
            vm.expectRevert(IArgusV6FactoryWiring.ZeroAddress.selector);
            fs[i].setPortal(address(0));
            vm.expectEmit(address(fs[i]));
            emit IArgusV6FactoryWiring.PortalSet(address(portal));
            vm.prank(DEPLOYER);
            fs[i].setPortal(address(portal));
            assertEq(fs[i].portal(), address(portal));
            vm.prank(DEPLOYER);
            vm.expectRevert(IArgusV6FactoryWiring.PortalAlreadySet.selector);
            fs[i].setPortal(STRANGER);
        }
        // Portal-only deploys, on the wired factories.
        TaxHookConfig memory hc;
        vm.startPrank(STRANGER);
        vm.expectRevert(IArgusV6FactoryWiring.NotPortal.selector);
        tokenFactory.deployToken(STRANGER, bytes32(0), "A", "B");
        vm.expectRevert(IArgusV6FactoryWiring.NotPortal.selector);
        partsFactory.deployEscrow(STRANGER, bytes32(0));
        vm.expectRevert(IArgusV6FactoryWiring.NotPortal.selector);
        partsFactory.deployLocker(STRANGER, bytes32(0));
        vm.expectRevert(IArgusV6FactoryWiring.NotPortal.selector);
        hookFactory.deployHook(bytes32(0), hc);
        vm.stopPrank();
        // A factory whose Portal is unset refuses everyone (msg.sender == 0 is impossible, but the guard is explicit).
        ArgusV6TokenFactory unset = new ArgusV6TokenFactory(DEPLOYER);
        vm.expectRevert(IArgusV6FactoryWiring.NotPortal.selector);
        unset.deployToken(STRANGER, bytes32(0), "A", "B");
        vm.expectRevert(IArgusV6FactoryWiring.ZeroAddress.selector);
        new ArgusV6TokenFactory(address(0));
    }

    // ================================================================ R-FAC-2, R-FAC-3, B2
    /// @notice R-FAC-2 / I-9: every CREATE2 target folds in the Portal and the creator.
    ///         - token at salt keccak(portal, creator, tokenSalt); escrow at keccak(portal, creator, partsSalt); locker
    ///           at keccak(portal, creator, partsSalt, "locker"); the hook at the mined `hookSalt` over init code that
    ///           embeds the Portal, the predicted escrow and locker, and the PositionManager.
    ///         - `partsSalt` is separate from `hookSalt`: the hook's init code (and so its hash) does not depend on the
    ///           hook salt, so it is fixed before mining.
    ///         - The same salts from another creator give different addresses; the predictions are exact.
    ///         R-FAC-3: the init-code hashes match CREATE2 of the real creation code.
    function test_R_FAC_2_R_FAC_3_targetsFoldPortalAndCreator() public {
        LaunchParams memory p = _params(CREATOR, quotes[2]);
        Pred memory d = _pred(CREATOR, p);
        _checkFormulas(p, d);

        // Another creator, same salts: every target moves.
        Pred memory o = _pred(address(0x07E7), p);
        assertTrue(o.token != d.token && o.escrow != d.escrow && o.locker != d.locker && o.hookHash != d.hookHash);

        // The launch lands exactly on the predictions; the hook's immutables are its init code.
        address token = _launch(p, CREATOR);
        assertEq(token, d.token);
        assertEq(portal.launches(token).escrow, d.escrow);
        assertEq(portal.launches(token).locker, d.locker);
        assertEq(portal.launches(token).hook, d.hook);
        ArgusV6TaxHook h = ArgusV6TaxHook(d.hook);
        assertEq(h.portal(), address(portal));
        assertEq(h.escrow(), d.escrow);
        assertEq(h.locker(), d.locker);
        assertEq(h.positionManager(), address(posm));
        assertEq(ArgusV6Token(token).portal(), address(portal), "R-TOK-1: the token reads its Portal from the factory");
        assertEq(ArgusV6Escrow(d.escrow).portal(), address(portal));
        assertEq(ArgusV6Locker(d.locker).portal(), address(portal));
        assertEq(ArgusV6Locker(d.locker).laneExecutor(), address(executor));
    }

    struct Pred {
        address token;
        address escrow;
        address locker;
        bytes32 hookHash;
        address hook;
    }

    function _pred(address creator, LaunchParams memory p) internal view returns (Pred memory d) {
        d.token = portal.predictToken(creator, p.tokenSalt, p.name, p.symbol);
        d.escrow = portal.predictEscrow(creator, p.partsSalt);
        d.locker = partsFactory.predictLocker(creator, p.partsSalt);
        d.hookHash = portal.hookInitCodeHash(creator, p.partsSalt, p.quote, p.buyTaxBps, p.sellTaxBps);
        d.hook = _create2(address(hookFactory), p.hookSalt, d.hookHash);
    }

    /// @dev The R-FAC-2 / R-FAC-3 formulas, from first principles (the creator is CREATOR).
    function _checkFormulas(LaunchParams memory p, Pred memory d) internal view {
        bytes32 tih = keccak256(abi.encodePacked(type(ArgusV6Token).creationCode, abi.encode(p.name, p.symbol)));
        assertEq(tokenFactory.tokenInitCodeHash(p.name, p.symbol), tih, "R-FAC-3 token");
        assertEq(d.token, _create2(address(tokenFactory), keccak256(abi.encode(address(portal), CREATOR, p.tokenSalt)), tih));
        bytes32 eih =
            keccak256(abi.encodePacked(type(ArgusV6Escrow).creationCode, abi.encode(address(portal), address(pm))));
        assertEq(partsFactory.escrowInitCodeHash(), eih, "R-FAC-3 escrow");
        assertEq(
            d.escrow, _create2(address(partsFactory), keccak256(abi.encode(address(portal), CREATOR, p.partsSalt)), eih)
        );
        bytes32 lih = keccak256(
            abi.encodePacked(
                type(ArgusV6Locker).creationCode, abi.encode(address(portal), address(posm), address(executor))
            )
        );
        assertEq(partsFactory.lockerInitCodeHash(), lih, "R-FAC-3 locker");
        assertEq(
            d.locker,
            _create2(address(partsFactory), keccak256(abi.encode(address(portal), CREATOR, p.partsSalt, "locker")), lih)
        );
        TaxHookConfig memory hc = TaxHookConfig({
            poolManager: address(pm),
            portal: address(portal),
            escrow: d.escrow,
            locker: d.locker,
            positionManager: address(posm),
            router: address(router),
            laneExecutor: address(executor),
            quoteRegistry: address(reg),
            quote: p.quote,
            buyTaxBps: p.buyTaxBps,
            sellTaxBps: p.sellTaxBps
        });
        bytes32 hih = keccak256(abi.encodePacked(type(ArgusV6TaxHook).creationCode, abi.encode(hc)));
        assertEq(hookFactory.hookInitCodeHash(hc), hih, "R-FAC-3 hook");
        assertEq(d.hookHash, hih, "the Portal's hookInitCodeHash: independent of hookSalt (partsSalt, v2.5)");
        assertEq(hookFactory.predictHook(p.hookSalt, hc), d.hook);
    }

    /// @notice B2 / R-HOOK-1 / §5 step 5: the test-side miner finds a `hookSalt` whose CREATE2 address carries exactly
    ///         0x28EC in its low 14 bits, and the launch deploys the hook there. Any other salt is refused with
    ///         `HookMismatch` before anything is deployed.
    function test_B2_minedHookSaltCarries0x28EC() public {
        LaunchParams memory p = _params(CREATOR, quotes[4]);
        address token = _launch(p, CREATOR);
        address hook = portal.launches(token).hook;
        assertEq(uint160(hook) & 0x3FFF, 0x28EC, "exactly 0x28EC");
        assertEq(ArgusV6TaxHook(hook).HOOK_FLAGS(), 0x28EC);

        LaunchParams memory q = _params(CREATOR, quotes[4]);
        q.hookSalt = bytes32(uint256(q.hookSalt) + 1); // the next salt: wrong bits (1 in 16,384 chance otherwise)
        address next = _create2(
            address(hookFactory),
            q.hookSalt,
            portal.hookInitCodeHash(CREATOR, q.partsSalt, q.quote, q.buyTaxBps, q.sellTaxBps)
        );
        assertTrue(uint160(next) & 0x3FFF != 0x28EC);
        _fund(q.quote, CREATOR, 1e40);
        vm.prank(CREATOR, CREATOR); // an EOA launcher (AF-101)
        vm.expectRevert(IArgusV6Portal.HookMismatch.selector);
        portal.launch(q);
    }

    /// @notice B2 / R-FAC-3 (P1d-2): the front end's offline miner (`tools/mine-hook-salt` -> `script/MineHookSalt.s.sol`
    ///         -> `HookSaltMiner`) computes, from this build's creation codes and the line's addresses alone, the same
    ///         escrow, locker and hook init-code hash as the Portal's views, for several creators / salts / quotes /
    ///         taxes; its salt is the tests' `_mineHookSalt` salt; the next valid salt (start = salt + 1) also launches,
    ///         and a salt with the wrong bits is `HookMismatch`.
    function test_B2_offlineMinerMatchesPortalAndLaunches() public {
        HookLine memory line = HookLine({
            portal: address(portal),
            hookFactory: address(hookFactory),
            partsFactory: address(partsFactory),
            poolManager: address(pm),
            positionManager: address(posm),
            feeRouter: address(router),
            laneExecutor: address(executor),
            quoteRegistry: address(reg)
        });
        MineHookSalt script = new MineHookSalt();
        for (uint256 i; i < 4; ++i) {
            // casting is safe: test constants.
            // forge-lint: disable-next-line(unsafe-typecast)
            address creator = i % 2 == 0 ? CREATOR : address(uint160(0xC0DE + i));
            LaunchParams memory p = _params(creator, quotes[i]);
            // forge-lint: disable-next-line(unsafe-typecast)
            p.buyTaxBps = uint16(100 + 300 * i);
            // forge-lint: disable-next-line(unsafe-typecast)
            p.sellTaxBps = uint16(1_000 - 200 * i);
            _finalize(p, creator);
            assertEq(HookSaltMiner.escrowOf(line, creator, p.partsSalt), portal.predictEscrow(creator, p.partsSalt));
            assertEq(HookSaltMiner.lockerOf(line, creator, p.partsSalt), partsFactory.predictLocker(creator, p.partsSalt));
            bytes32 h = portal.hookInitCodeHash(creator, p.partsSalt, p.quote, p.buyTaxBps, p.sellTaxBps);
            (bytes32 salt, address hook, bytes32 ih) =
                script.run(line, creator, p.partsSalt, p.quote, p.buyTaxBps, p.sellTaxBps, 0);
            assertEq(ih, h, "offline init-code hash == the Portal's view");
            assertEq(salt, p.hookSalt, "the script's salt == the tests' _mineHookSalt");
            assertEq(hook, _create2(address(hookFactory), salt, h));
            assertTrue(HookSaltMiner.hasFlags(hook));
            (bytes32 next, address nextHook) = script.runWithHash(address(hookFactory), h, uint256(salt) + 1);
            assertGt(uint256(next), uint256(salt));
            assertTrue(HookSaltMiner.hasFlags(nextHook));
            if (i == 3) {
                // The next valid salt launches too, at the mined address.
                p.hookSalt = next;
                assertEq(portal.launches(_launch(p, creator)).hook, nextHook);
            } else if (i == 2) {
                // A salt with the wrong bits.
                p.hookSalt = bytes32(uint256(salt) + 1);
                assertFalse(HookSaltMiner.hasFlags(_create2(address(hookFactory), p.hookSalt, h)));
                _fund(p.quote, creator, 1e40);
                vm.prank(creator, creator); // an EOA launcher (AF-101)
                vm.expectRevert(IArgusV6Portal.HookMismatch.selector);
                portal.launch(p);
            } else {
                assertEq(portal.launches(_launch(p, creator)).hook, hook);
            }
        }
    }

    // ================================================================ PORTAL-11
    /// @notice R-FAC-2 / PORTAL-11 / §5 steps 3-5: an already-deployed (or squatted) CREATE2 target is refused.
    ///         - The Portal refuses first, before any deploy: `TokenSaltUsed` (token), `PartsSaltUsed` (escrow or
    ///           locker), `HookMismatch` (hook).
    ///         - Each factory refuses on its own too: `TargetHasCode(target)`.
    function test_R_FAC_2_alreadyDeployedTargetRefused() public {
        LaunchParams memory p = _params(CREATOR, quotes[0]);
        _launch(p, CREATOR);
        // The same creator re-using its token salt.
        vm.prank(CREATOR, CREATOR); // an EOA launcher (AF-101)
        vm.expectRevert(IArgusV6Portal.TokenSaltUsed.selector);
        portal.launch(p);
        // A new token salt but the same parts salt (escrow and locker exist).
        p.tokenSalt = keccak256("fresh token salt");
        vm.prank(CREATOR, CREATOR); // an EOA launcher (AF-101)
        vm.expectRevert(IArgusV6Portal.PartsSaltUsed.selector);
        portal.launch(p);

        // Squatted targets (code placed at each predicted address).
        for (uint256 i; i < 4; ++i) {
            LaunchParams memory q = _params(CREATOR, quotes[0]);
            address target;
            bytes4 err;
            if (i == 0) (target, err) = (portal.predictToken(CREATOR, q.tokenSalt, q.name, q.symbol), IArgusV6Portal.TokenSaltUsed.selector);
            if (i == 1) (target, err) = (portal.predictEscrow(CREATOR, q.partsSalt), IArgusV6Portal.PartsSaltUsed.selector);
            if (i == 2) (target, err) = (partsFactory.predictLocker(CREATOR, q.partsSalt), IArgusV6Portal.PartsSaltUsed.selector);
            if (i == 3) {
                target = _create2(
                    address(hookFactory),
                    q.hookSalt,
                    portal.hookInitCodeHash(CREATOR, q.partsSalt, q.quote, q.buyTaxBps, q.sellTaxBps)
                );
                err = IArgusV6Portal.HookMismatch.selector;
            }
            vm.etch(target, hex"00");
            vm.prank(CREATOR, CREATOR); // an EOA launcher (AF-101)
            vm.expectRevert(err);
            portal.launch(q);
        }

        // The factories' own refusal (called as the Portal).
        LaunchParams memory r = _params(CREATOR, quotes[0]);
        address t = portal.predictToken(CREATOR, r.tokenSalt, r.name, r.symbol);
        address e = portal.predictEscrow(CREATOR, r.partsSalt);
        address l = partsFactory.predictLocker(CREATOR, r.partsSalt);
        vm.etch(t, hex"00");
        vm.etch(e, hex"00");
        vm.etch(l, hex"00");
        vm.startPrank(address(portal));
        vm.expectRevert(abi.encodeWithSelector(IArgusV6FactoryWiring.TargetHasCode.selector, t));
        tokenFactory.deployToken(CREATOR, r.tokenSalt, r.name, r.symbol);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6FactoryWiring.TargetHasCode.selector, e));
        partsFactory.deployEscrow(CREATOR, r.partsSalt);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6FactoryWiring.TargetHasCode.selector, l));
        partsFactory.deployLocker(CREATOR, r.partsSalt);
        vm.stopPrank();
    }

    // ================================================================ R-POR-12
    /// @notice R-POR-12 / §9.2: every deployed Portal 9 contract of this phase has runtime < 24,000 bytes (the CI gate
    ///         `make sizes` checks the build; this checks the deployed instances, the linked library included).
    ///         Cites R-POR-12 as amended in spec v2.30 (the Portal, the dev lock in its linked library, still under
    ///         24,000).
    function test_R_POR_12_deployedSizesUnderGate() public {
        LaunchParams memory p = _params(CREATOR, quotes[0]);
        address token = _launch(p, CREATOR);
        address[8] memory cs = [
            address(portal),
            address(tokenFactory),
            address(partsFactory),
            address(hookFactory),
            token,
            portal.launches(token).hook,
            portal.launches(token).escrow,
            portal.launches(token).locker
        ];
        for (uint256 i; i < cs.length; ++i) {
            assertLt(cs[i].code.length, 24_000, "R-POR-12");
            assertGt(cs[i].code.length, 0);
        }
        // The library the Portal is linked to.
        assertLt(type(ArgusV6LaunchMath).runtimeCode.length, 24_000);
        emit log_named_uint("Portal runtime bytes", address(portal).code.length);
    }
}
