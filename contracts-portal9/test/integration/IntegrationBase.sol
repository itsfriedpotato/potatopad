// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {LPFeeLibrary} from "v4-core/libraries/LPFeeLibrary.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {ArgusV6Portal} from "../../src/ArgusV6Portal.sol";
import {ArgusV6TokenFactory} from "../../src/factories/ArgusV6TokenFactory.sol";
import {ArgusV6PartsFactory} from "../../src/factories/ArgusV6PartsFactory.sol";
import {ArgusV6HookFactory} from "../../src/factories/ArgusV6HookFactory.sol";
import {ArgusV6QuoteRegistry} from "../../src/ArgusV6QuoteRegistry.sol";
import {ArgusV6LineControl} from "../../src/ArgusV6LineControl.sol";
import {ArgusV6FeeRouter} from "../../src/ArgusV6FeeRouter.sol";
import {ArgusV6CreatorRegistry} from "../../src/ArgusV6CreatorRegistry.sol";
import {ArgusV6TakeoverDesk} from "../../src/ArgusV6TakeoverDesk.sol";
import {ArgusV6IdentityClaims} from "../../src/ArgusV6IdentityClaims.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {ArgusV6LaunchMath} from "../../src/libraries/ArgusV6LaunchMath.sol";
import {IArgusV6Portal, PortalWiring} from "../../src/interfaces/IArgusV6Portal.sol";
import {IArgusV6QuoteRegistry} from "../../src/interfaces/IArgusV6QuoteRegistry.sol";
import {
    Claim,
    LaunchParams,
    LaunchRecord,
    PayoutConfig,
    PayoutMode,
    PermitData,
    SplitLeg
} from "../../src/types/ArgusV6Types.sol";
import {HookSaltMiner} from "../../script/HookSaltMiner.sol";
import {MockLockVault} from "../mocks/MockLockVault.sol";
import {MockCreate2Deployer} from "../mocks/MockCreate2Deployer.sol";
import {MockP1dLaneExecutor, MockP1dBasketFactory} from "../p1d/mocks/P1dMocks.sol";
import {P1dTrader} from "../p1d/P1dBase.sol";
import {PermitSigning} from "../p1d/PermitSigning.sol";
import {Vm} from "forge-std/Vm.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {PositionManager} from "v4-periphery/src/PositionManager.sol";
import {IPositionDescriptor} from "v4-periphery/src/interfaces/IPositionDescriptor.sol";
import {IWETH9} from "v4-periphery/src/interfaces/external/IWETH9.sol";
import {IAllowanceTransfer} from "permit2/src/interfaces/IAllowanceTransfer.sol";
import {DeployPermit2} from "permit2/test/utils/DeployPermit2.sol";
import {ArgusV6LaneExecutor} from "../../src/ArgusV6LaneExecutor.sol";
import {ArgusV6Locker} from "../../src/ArgusV6Locker.sol";
import {IArgusV6LaneExecutor} from "../../src/interfaces/IArgusV6LaneExecutor.sol";
import {IArgusV6Escrow} from "../../src/interfaces/IArgusV6Escrow.sol";
import {IArgusV6TaxHook} from "../../src/interfaces/IArgusV6TaxHook.sol";
import {PortalWiring} from "../../src/interfaces/IArgusV6Portal.sol";
import {LaunchParams, LaunchRecord, Lane, CrankGroup, SkipReason, QuoteKind} from "../../src/types/ArgusV6Types.sol";
import {MockKindReader} from "../p1a/mocks/PriceVenueMocks.sol";
import {P1dBase, P1dTrader} from "../p1d/P1dBase.sol";
import {
    MockP1dCreatorRegistry,
    MockP1dTakeoverDesk,
    MockP1dIdentityClaims,
    MockP1dBasketFactory
} from "../p1d/mocks/P1dMocks.sol";

/// @notice R11c (Portal 9 P2/P3 integration) fixture: the REAL line, deployed in §10 step 3's dependency order and wired
///         by every one-shot setter, then the Portal's R-POR-11 cross-check against the REAL CreatorRegistry (P2a),
///         TakeoverDesk (P2b) and IdentityClaims (P3). Only the lane executor and the lock vault are mocks (they live
///         on W3's branch), plus the BasketFactory / Zap stand-ins the Portal requires since v2.13 (Q-D2; P2b-baskets).
///         - Every contract with a one-shot setter takes the deploy key `DEPLOYER` as its explicit constructor argument
///           (v2.13 Q-D1). IdentityClaims, the CreatorRegistry, the TakeoverDesk, `ArgusV6LaunchMath` and the Portal
///           are deployed THROUGH the CREATE2 deployer at `0x4e59…956c` (§10 step 2): the real one on the Arc fork,
///           the repo's `MockCreate2Deployer` (same calling convention) etched there in unit tests.
///         - The Portal is linked to the `ArgusV6LaunchMath` deployed at step 11 (its init code is re-linked to that
///           address before the CREATE2 deploy), not to the copy forge auto-deploys for the test contract.
///         - §10 step 4 (configure) runs after the cross-check, with launches paused; the Safe sets the identity signer
///           set 2-of-3 (empty at deploy, v2.14 Q-P3-6) and then unpauses.
abstract contract IntegrationBase is Test, PermitSigning {
    address constant SAFE = address(0x5AFE);
    address constant DEPLOYER = address(0xDE91);
    address constant BUYBACK = address(0xB0B0);
    address constant TEAM = address(0x7EA0);
    address constant DEAD = 0x000000000000000000000000000000000000dEaD;
    address constant USDC = 0x3600000000000000000000000000000000000000;
    address constant UNIVERSAL_ROUTER = 0x4fcA4a51Ab4F23A7447b3284fBd7D73289A89Fb1;
    address constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    /// @dev §10 step 2: the canonical CREATE2 deployer (present on Arc).
    address constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    address constant ZAP = address(0x2A9);
    address constant CREATOR = address(0xC4EA70);
    address constant RELAYER = address(0x4E1A7E4);
    address constant RECIPIENT = address(0xB1B1);
    // forge-lint: disable-next-line(unsafe-typecast)
    bytes32 constant X = bytes32("x");
    // forge-lint: disable-next-line(unsafe-typecast)
    bytes32 constant GITHUB = bytes32("github");

    /// @notice What can be mis-wired for the R-POR-11 negative tests (one per real counterpart).
    enum Miswire {
        NONE,
        REGISTRY, // the registry names another TakeoverDesk
        DESK, // the desk was built against another registry
        IDENTITY // IdentityClaims names another Portal
    }

    /// @notice One deployed line (§10 step 3).
    struct Line {
        ArgusV6LineControl lineControl;
        ArgusV6QuoteRegistry reg;
        ArgusV6FeeRouter router;
        MockLockVault vault;
        address executor; // R11c: MockP1dLaneExecutor; the full line (P5a): the real ArgusV6LaneExecutor
        ArgusV6IdentityClaims ic;
        ArgusV6CreatorRegistry registry;
        ArgusV6TakeoverDesk desk;
        ArgusV6TokenFactory tokenFactory;
        ArgusV6PartsFactory partsFactory;
        ArgusV6HookFactory hookFactory;
        address basketFactory; // R11c: MockP1dBasketFactory; P5a: the real ArgusV6BasketFactory
        address zap; // R11c: the ZAP stand-in address; P5a: the real ArgusV6Zap
        address launchMath;
        ArgusV6Portal portal;
    }

    IPoolManager pm;
    IPositionManager posm;
    P1dTrader trader;

    // The line under test (set by `_useLine`).
    ArgusV6LineControl lineControl;
    ArgusV6QuoteRegistry reg;
    ArgusV6FeeRouter router;
    MockLockVault vault;
    address executor;
    ArgusV6IdentityClaims ic;
    ArgusV6CreatorRegistry registry;
    ArgusV6TakeoverDesk desk;
    ArgusV6TokenFactory tokenFactory;
    ArgusV6PartsFactory partsFactory;
    ArgusV6HookFactory hookFactory;
    address basketFactory;
    address zap;
    address launchMath;
    ArgusV6Portal portal;

    uint256[] signerKeys; // sorted so that their addresses ascend (R-ID-3)
    address[] signerAddrs;
    uint256 nonce;

    // ================================================================ deployment (§10 steps 2-3)
    /// @dev `CREATE2_DEPLOYER(salt ‖ initcode)`: the 0x4e59 convention (raw 20-byte return).
    function _c2(bytes32 salt, bytes memory initcode) internal returns (address a) {
        (bool ok, bytes memory ret) = CREATE2_DEPLOYER.call(abi.encodePacked(salt, initcode));
        assertTrue(ok && ret.length == 20, "CREATE2 deployer");
        // forge-lint: disable-next-line(unsafe-typecast) -- exactly 20 bytes, checked above
        a = address(bytes20(ret));
        assertEq(a, _c2Address(salt, initcode), "CREATE2 address");
    }

    function _c2Address(bytes32 salt, bytes memory initcode) internal pure returns (address) {
        return address(
            uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), CREATE2_DEPLOYER, salt, keccak256(initcode)))))
        );
    }

    function _salt(string memory what, bytes32 ns) internal pure returns (bytes32) {
        return keccak256(abi.encode("argus.p9.r11c", what, ns));
    }

    /// @dev Unit tests: the repo's CREATE2 deployer stand-in, etched at the canonical address.
    function _installCreate2Deployer() internal {
        if (CREATE2_DEPLOYER.code.length == 0) {
            vm.etch(CREATE2_DEPLOYER, address(new MockCreate2Deployer()).code);
        }
    }

    /// @dev The Portal's init code linked to `lib` (forge links the test's copy to its own auto-deployed library).
    function _portalInitCode(address lib) internal pure returns (bytes memory code) {
        code = type(ArgusV6Portal).creationCode;
        address auto_ = address(ArgusV6LaunchMath);
        uint256 hits;
        for (uint256 i; i + 20 <= code.length; ++i) {
            bool same = true;
            for (uint256 j; j < 20; ++j) {
                if (code[i + j] != bytes20(auto_)[j]) {
                    same = false;
                    break;
                }
            }
            if (!same) continue;
            for (uint256 j; j < 20; ++j) {
                code[i + j] = bytes20(lib)[j];
            }
            ++hits;
            i += 19;
        }
        assertGt(hits, 0, "the Portal links ArgusV6LaunchMath");
    }

    /// @notice §10 step 3 (1-11), then the one-shot setters and the Portal's cross-check. `m` mis-wires one real
    ///         counterpart; `ns` namespaces the CREATE2 salts so a test can deploy a second line.
    function _deployLine(Miswire m, bytes32 ns) internal returns (Line memory l) {
        // 1-3.
        l.lineControl = ArgusV6LineControl(
            _mk(
                "LineControl", ns, abi.encodePacked(type(ArgusV6LineControl).creationCode, abi.encode(SAFE, address(0)))
            )
        );
        vm.prank(SAFE);
        l.lineControl.pause(); // §10: launches stay paused until configured and the canary passes
        l.reg = ArgusV6QuoteRegistry(
            _mk(
                "QuoteRegistry",
                ns,
                abi.encodePacked(type(ArgusV6QuoteRegistry).creationCode, abi.encode(SAFE, _argus()))
            )
        );
        l.router = ArgusV6FeeRouter(
            payable(_mk(
                    "FeeRouter",
                    ns,
                    abi.encodePacked(type(ArgusV6FeeRouter).creationCode, abi.encode(SAFE, pm, BUYBACK, TEAM))
                ))
        );
        // 4-5: the lock vault (always a mock: R-LV-1 is Redbullish's) and the lane executor (`_deployExecutor`).
        l.vault = new MockLockVault();
        l.executor = _deployExecutor(l, ns);
        // 6-8, through the CREATE2 deployer, the deploy key as an explicit argument (Q-D1).
        l.ic = ArgusV6IdentityClaims(
            _c2(
                _salt("IdentityClaims", ns),
                abi.encodePacked(type(ArgusV6IdentityClaims).creationCode, abi.encode(SAFE, DEPLOYER, pm))
            )
        );
        l.registry = ArgusV6CreatorRegistry(
            _c2(
                _salt("CreatorRegistry", ns),
                abi.encodePacked(type(ArgusV6CreatorRegistry).creationCode, abi.encode(SAFE, DEPLOYER))
            )
        );
        address deskRegistry = m == Miswire.DESK ? address(0xBAD0) : address(l.registry);
        l.desk = ArgusV6TakeoverDesk(
            _c2(
                _salt("TakeoverDesk", ns),
                abi.encodePacked(
                    type(ArgusV6TakeoverDesk).creationCode,
                    abi.encode(SAFE, DEPLOYER, USDC, deskRegistry, address(l.router))
                )
            )
        );
        // 9.
        l.tokenFactory = ArgusV6TokenFactory(
            _mk("TokenFactory", ns, abi.encodePacked(type(ArgusV6TokenFactory).creationCode, abi.encode(DEPLOYER)))
        );
        l.partsFactory = ArgusV6PartsFactory(
            _mk(
                "PartsFactory",
                ns,
                abi.encodePacked(
                    type(ArgusV6PartsFactory).creationCode, abi.encode(DEPLOYER, address(pm), address(posm), l.executor)
                )
            )
        );
        l.hookFactory = ArgusV6HookFactory(
            _mk("HookFactory", ns, abi.encodePacked(type(ArgusV6HookFactory).creationCode, abi.encode(DEPLOYER)))
        );
        // 10: the price readers (`_deployReaders`; R11c: the configuring test's own), then the BasketFactory and Zap
        // (`_deployBaskets`; R11c: stand-ins).
        _deployReaders(l, ns);
        _deployBaskets(l, ns);
        // 11: ArgusV6LaunchMath, then the Portal linked to it.
        l.launchMath = _c2(_salt("ArgusV6LaunchMath", ns), type(ArgusV6LaunchMath).creationCode);
        l.portal = ArgusV6Portal(
            _c2(
                _salt("Portal", ns),
                abi.encodePacked(
                    _portalInitCode(l.launchMath),
                    abi.encode(
                        DEPLOYER,
                        pm,
                        posm,
                        UNIVERSAL_ROUTER,
                        l.lineControl,
                        IArgusV6QuoteRegistry(address(l.reg)),
                        address(l.router)
                    )
                )
            )
        );

        // The one-shot setters (§10 step 2), all by the deploy key.
        vm.startPrank(DEPLOYER);
        l.ic.wire(address(l.registry), m == Miswire.IDENTITY ? address(0xBAD1) : address(l.portal));
        l.registry.wire(address(l.portal), m == Miswire.REGISTRY ? address(0xBAD2) : address(l.desk), address(l.ic));
        l.desk.wire(address(l.portal));
        l.tokenFactory.setPortal(address(l.portal));
        l.partsFactory.setPortal(address(l.portal));
        l.hookFactory.setPortal(address(l.portal));
        vm.stopPrank();
        _wireExecutor(l);
    }

    // ================================================================ deployment hooks (P5a: the full line overrides them)
    /// @dev When true (the P5a full line), every contract of the line goes through the CREATE2 deployer (§10 step 2);
    ///      when false (R11c), the ones R11c deployed with `new` still are, from this contract's nonce, so R11c's
    ///      addresses are unchanged.
    function _create2All() internal view virtual returns (bool) {
        return false;
    }

    /// @dev Deploys `init` through the CREATE2 deployer (`_create2All`) or with CREATE from this contract (R11c).
    function _mk(string memory what, bytes32 ns, bytes memory init) internal returns (address a) {
        if (_create2All()) return _c2(_salt(what, ns), init);
        assembly ("memory-safe") {
            a := create(0, add(init, 0x20), mload(init))
        }
        assertTrue(a != address(0), what);
    }

    /// @dev The QuoteRegistry's ARGUS address (R-QR-6 by-name exception). R11c: none.
    function _argus() internal view virtual returns (address) {
        return address(0);
    }

    /// @dev §10 step 3 item 5. R11c: P1d's `MockP1dLaneExecutor` (the real one lived on W3's branch).
    function _deployExecutor(Line memory, bytes32) internal virtual returns (address) {
        return address(new MockP1dLaneExecutor());
    }

    /// @dev The executor's side of §10 step 2, after the Portal exists. R11c: the mock's setters.
    function _wireExecutor(Line memory l) internal virtual {
        MockP1dLaneExecutor(l.executor).setPortal(address(l.portal));
        MockP1dLaneExecutor(l.executor).setLockVault(address(l.vault));
    }

    /// @dev §10 step 3 item 10, the price-pool readers. R11c: none here (`_configureQuotes` deploys its own).
    function _deployReaders(Line memory, bytes32) internal virtual {}

    /// @dev §10 step 3 item 10, BasketFactory and Zap. R11c: P1d's `MockP1dBasketFactory` and the ZAP address.
    function _deployBaskets(Line memory l, bytes32) internal virtual {
        l.basketFactory = address(new MockP1dBasketFactory());
        l.zap = ZAP;
    }

    function _wiringOf(Line memory l) internal pure returns (PortalWiring memory w) {
        w.tokenFactory = address(l.tokenFactory);
        w.partsFactory = address(l.partsFactory);
        w.hookFactory = address(l.hookFactory);
        w.laneExecutor = address(l.executor);
        w.creatorRegistry = address(l.registry);
        w.takeoverDesk = address(l.desk);
        w.identityClaims = address(l.ic);
        w.lockVault = address(l.vault);
        w.basketFactory = address(l.basketFactory);
        w.zap = l.zap;
    }

    function _useLine(Line memory l) internal {
        lineControl = l.lineControl;
        reg = l.reg;
        router = l.router;
        vault = l.vault;
        executor = l.executor;
        ic = l.ic;
        registry = l.registry;
        desk = l.desk;
        tokenFactory = l.tokenFactory;
        partsFactory = l.partsFactory;
        hookFactory = l.hookFactory;
        basketFactory = l.basketFactory;
        zap = l.zap;
        launchMath = l.launchMath;
        portal = l.portal;
    }

    /// @notice The whole bring-up: deploy, cross-check (`portal.wire`), configure (§10 step 4), unpause.
    function _bringUp() internal {
        Line memory l = _deployLine(Miswire.NONE, bytes32(0));
        vm.prank(DEPLOYER);
        l.portal.wire(_wiringOf(l));
        _useLine(l);
        _configureQuotes(); // the test's venues, readers and quotes
        // Identity: providers x and github are seeded by the constructor (DEC-5); the signer set 2-of-3 (Q-P3-6).
        _makeSigners(3);
        vm.startPrank(SAFE);
        ic.setSignerSet(signerAddrs, 2);
        lineControl.unpause();
        vm.stopPrank();
    }

    /// @dev §10 step 4 for the quotes this test launches on.
    function _configureQuotes() internal virtual;

    /// @dev Credits `amount` of `asset` to `who` (a mint in unit tests, `deal` / the Arc precompile mock on the fork).
    function _give(address asset, address who, uint256 amount) internal virtual;

    function _makeSigners(uint256 n) internal {
        delete signerKeys;
        delete signerAddrs;
        for (uint256 i; i < n; ++i) {
            uint256 k = uint256(keccak256(abi.encode("argus.r11c.signer", i))) % (type(uint128).max) + 1;
            signerKeys.push(k);
            signerAddrs.push(vm.addr(k));
        }
        for (uint256 i = 1; i < n; ++i) {
            for (uint256 j = i; j > 0 && signerAddrs[j] < signerAddrs[j - 1]; --j) {
                (signerAddrs[j], signerAddrs[j - 1]) = (signerAddrs[j - 1], signerAddrs[j]);
                (signerKeys[j], signerKeys[j - 1]) = (signerKeys[j - 1], signerKeys[j]);
            }
        }
    }

    // ================================================================ launch params
    function _wallet(address w) internal pure returns (PayoutConfig memory c) {
        c.mode = PayoutMode.WALLET;
        c.wallet = w;
    }

    /// @dev `n` legs at 0xA000 + base + i, equal bps, the remainder on the last leg.
    function _split(uint256 n, uint160 base) internal pure returns (PayoutConfig memory c) {
        c.mode = PayoutMode.SPLIT;
        c.split = new SplitLeg[](n);
        uint256 left = 10_000;
        for (uint256 i; i < n; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast)
            uint16 bps = i + 1 == n ? uint16(left) : uint16(10_000 / n);
            left -= bps;
            // forge-lint: disable-next-line(unsafe-typecast)
            c.split[i] = SplitLeg(address(uint160(0xA000) + base + uint160(i)), bps);
        }
    }

    function _identity(bytes32 provider, uint256 subject) internal pure returns (PayoutConfig memory c) {
        c.mode = PayoutMode.IDENTITY;
        c.provider = provider;
        c.subject = subject;
    }

    /// @dev A valid launch at 1%/1%, 20% per lane, no snipe list, a 100-unit opening buy, finalized for `creator`.
    function _params(address creator, address quote, PayoutConfig memory payout)
        internal
        returns (LaunchParams memory p)
    {
        ++nonce;
        p.name = "Launch";
        p.symbol = "LCH";
        p.tokenSalt = keccak256(abi.encode("token", nonce));
        p.partsSalt = keccak256(abi.encode("parts", nonce));
        p.buyTaxBps = 100;
        p.sellTaxBps = 100;
        p.alloc = [uint16(2_000), 2_000, 2_000, 2_000, 2_000];
        p.quote = quote;
        p.payout = payout;
        p.openingBuyQuote = 100 * 10 ** IERC20Decimals(quote).decimals();
        p.openingBuyRecipient = RECIPIENT;
        p.maxSeedQuote = type(uint256).max;
        p.maxLaunchFee = type(uint256).max;
        p.deadline = vm.getBlockTimestamp() + 1 hours;
        _finalize(p, creator);
    }

    /// @dev Refresh the terms hash and mine the hook salt (the front end's `tools/mine-hook-salt` algorithm).
    function _finalize(LaunchParams memory p, address creator) internal view {
        (p.expectedTermsHash,,,,) = portal.previewTerms(p.quote, p.buyTaxBps, p.sellTaxBps, p.alloc);
        bytes32 h = portal.hookInitCodeHash(creator, p.partsSalt, p.quote, p.buyTaxBps, p.sellTaxBps);
        (p.hookSalt,) = HookSaltMiner.mine(address(hookFactory), h, 0);
    }

    // ================================================================ launching
    /// @notice Plain `launch` by `creator` (who approves the Portal). Returns the token and the call's gas.
    function _launch(LaunchParams memory p, address creator) internal returns (address token, uint256 gasUsed) {
        // The opening buy plus ample for the 1-cent seed (and USDC for a launch fee).
        _give(p.quote, creator, p.openingBuyQuote + 1_000 * 10 ** IERC20Decimals(p.quote).decimals());
        if (p.quote != USDC) _give(USDC, creator, 1_000e6);
        vm.startPrank(creator, creator);
        IERC20(p.quote).approve(address(portal), type(uint256).max);
        if (p.quote != USDC) IERC20(USDC).approve(address(portal), type(uint256).max);
        uint256 g = gasleft();
        token = portal.launch(p);
        gasUsed = g - gasleft();
        vm.stopPrank();
    }

    /// @notice `launchWithPermit` on USDC (EIP-3009, R-POR-13): `signerPk` signs, RELAYER submits. No approval.
    function _launchWithPermit3009(LaunchParams memory p, uint256 signerPk)
        internal
        returns (address token, uint256 gasUsed)
    {
        address signer = vm.addr(signerPk);
        (, uint256 seed,, uint256 fee,) = portal.previewTerms(p.quote, p.buyTaxBps, p.sellTaxBps, p.alloc);
        (bytes32 dg, uint256 total) = ArgusV6LaunchMath.launchDigest(p, address(portal), signer, seed, fee);
        assertEq(dg, _digestOf(p, address(portal), signer, total), "the R-POR-13 formula");
        _give(USDC, signer, total);
        PermitData memory d;
        d.signer = signer;
        d.signature = _sign3009(signerPk, USDC, address(portal), total, p.deadline, dg);
        vm.startPrank(RELAYER, RELAYER);
        uint256 g = gasleft();
        token = portal.launchWithPermit(p, d);
        gasUsed = g - gasleft();
        vm.stopPrank();
    }

    // ================================================================ trading
    function _key(address token) internal view returns (PoolKey memory k, bool q0) {
        LaunchRecord memory r = portal.launches(token);
        q0 = !r.tokenIsToken0;
        k = PoolKey(
            Currency.wrap(q0 ? r.quote : token),
            Currency.wrap(q0 ? token : r.quote),
            LPFeeLibrary.DYNAMIC_FEE_FLAG,
            200,
            IHooks(r.hook)
        );
    }

    /// @notice A public exact-input swap by `who` through the stateless router (tx.origin = msg.sender = who).
    function _swap(address who, address token, bool isBuy, uint256 amountIn) internal returns (BalanceDelta d) {
        (PoolKey memory key, bool q0) = _key(token);
        address q = Currency.unwrap(q0 ? key.currency0 : key.currency1);
        if (isBuy) _give(q, who, amountIn);
        vm.startPrank(who, who);
        IERC20(q).approve(address(trader), type(uint256).max);
        IERC20(token).approve(address(trader), type(uint256).max);
        SwapParams memory sp;
        sp.zeroForOne = isBuy == q0;
        // forge-lint: disable-next-line(unsafe-typecast)
        sp.amountSpecified = -int256(amountIn);
        sp.sqrtPriceLimitX96 = sp.zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        d = trader.swap(key, sp);
        vm.stopPrank();
    }

    /// @notice A round of public trading after the snipe window: buys and a sell, so every lane books fees.
    function _trade(address token, address who, uint256 quoteIn) internal {
        _swap(who, token, true, quoteIn);
        _swap(who, token, true, quoteIn / 2);
        _swap(who, token, false, IERC20(token).balanceOf(who) / 3);
    }

    function _escrow(address token) internal view returns (ArgusV6Escrow) {
        return ArgusV6Escrow(portal.launches(token).escrow);
    }

    // ================================================================ identity claims (R-ID-3)
    function _claimStruct(bytes32 provider, uint256 subject, address recipient, address[] memory tokens)
        internal
        view
        returns (Claim memory c)
    {
        c.provider = provider;
        c.subject = subject;
        c.recipient = recipient;
        c.tokens = tokens;
        c.nonce = ic.nonceOf(ic.identityKey(provider, subject));
        c.expiry = vm.getBlockTimestamp() + 1 hours;
    }

    /// @dev Signatures by signer indexes `idx` (ascending by address), over `c`.
    function _sigs(Claim memory c, uint256[] memory idx) internal view returns (bytes[] memory sigs) {
        bytes32 dg = ic.claimDigest(c);
        sigs = new bytes[](idx.length);
        for (uint256 i; i < idx.length; ++i) {
            sigs[i] = _sig(signerKeys[idx[i]], dg);
        }
    }

    /// @dev Signers 0 and 2 of 3 (2-of-3).
    function _sigs2(Claim memory c) internal view returns (bytes[] memory) {
        uint256[] memory idx = new uint256[](2);
        idx[0] = 0;
        idx[1] = 2;
        return _sigs(c, idx);
    }

    function _one(address t) internal pure returns (address[] memory a) {
        a = new address[](1);
        a[0] = t;
    }

    function _two(address t, address u) internal pure returns (address[] memory a) {
        a = new address[](2);
        a[0] = t;
        a[1] = u;
    }

    /// @notice A signed 2-of-3 claim relayed by RELAYER.
    function _claim(bytes32 provider, uint256 subject, address recipient, address[] memory tokens) internal {
        Claim memory c = _claimStruct(provider, subject, recipient, tokens);
        bytes[] memory s = _sigs2(c);
        vm.prank(RELAYER);
        ic.claim(c, s);
    }
}

interface IERC20Decimals {
    function decimals() external view returns (uint8);
}

/// @notice The canonical CREATE2 deployer `0x4e59…956c` (§10 step 2): calldata = salt (32 bytes) ‖ init code; returns
///         the 20-byte address. Its runtime is etched only where the address is empty (a fresh test EVM); the Arc fork
///         has the real one.
library Create2Deployer {
    address internal constant ADDR = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    bytes internal constant RUNTIME =
        hex"7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3";

    function ensure(Vm vm) internal {
        if (ADDR.code.length == 0) vm.etch(ADDR, RUNTIME);
    }

    function deploy(bytes32 salt, bytes memory initCode) internal returns (address a) {
        (bool ok, bytes memory ret) = ADDR.call(abi.encodePacked(salt, initCode));
        require(ok && ret.length == 20, "CREATE2 deployer failed");
        // casting is safe: the deployer returns exactly the 20 address bytes (length checked above).
        // forge-lint: disable-next-line(unsafe-typecast)
        a = address(bytes20(ret));
    }

    function predict(bytes32 salt, bytes memory initCode) internal pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), ADDR, salt, keccak256(initCode))))));
    }
}

/// @notice R10c integration fixture: the line deployed in §10 step 3's order with the REAL Portal, factories, per-launch
///         contracts (token, hook, escrow, locker), `ArgusV6LaunchMath` (linked by forge) and the REAL
///         `ArgusV6LaneExecutor`, on a fresh v4-core PoolManager and v4-periphery PositionManager.
///         - The executor goes through the CREATE2 deployer with an explicit `deployer` (v2.13 Q-D1): `msg.sender` at
///           construction is the CREATE2 deployer, which could never call `setPortal`.
///         - Then the one-shot setters (§10 step 2) and the Portal's R-POR-11 cross-check, which reads the real
///           executor's `portal()` and `lockVault()` and the PartsFactory's `laneExecutor()`.
///         - Mocks (they live on other windows' branches): CreatorRegistry, TakeoverDesk, IdentityClaims, BasketFactory
///           (P2/P3, as in P1d); the lock vault (`MockLockVault`, R-LV-1 is Redbullish's). Quotes and pricing are P1d's.
///         Everything else (params, salt mining, swaps, `_key`) is P1d's fixture unchanged.
abstract contract LaneIntegrationBase is P1dBase {
    using StateLibrary for IPoolManager;

    bytes32 constant EXECUTOR_SALT = keccak256("argus.v6.laneExecutor");
    address constant KEEPER = address(0x4EE9E7);
    address constant TRADER = address(0x7AADE);

    ArgusV6LaneExecutor ex;

    /// @dev §10 step 3, items 1-11 (the P1d `setUp` with the real executor in place of `MockP1dLaneExecutor`).
    function setUp() public virtual override {
        pm = new PoolManager(address(this));
        posm = new PositionManager(
            IPoolManager(address(pm)),
            IAllowanceTransfer(PERMIT2),
            300_000,
            IPositionDescriptor(address(0)),
            IWETH9(address(0))
        );
        deployCodeTo("P1dMocks.sol:MockUsdc3009", USDC);
        new DeployPermit2().deployPermit2();
        trader = new P1dTrader(IPoolManager(address(pm)));
        Create2Deployer.ensure(vm);

        lineControl = new ArgusV6LineControl(SAFE, address(0)); // 1
        reg = new ArgusV6QuoteRegistry(SAFE, address(0)); // 2
        router = new ArgusV6FeeRouter(SAFE, IPoolManager(address(pm)), BUYBACK, TEAM); // 3
        vault = new MockLockVault(); // 4
        ex = _deployExecutor(EXECUTOR_SALT, address(vault)); // 5
        identity = new MockP1dIdentityClaims(); // 6
        // forge-lint: disable-next-line(unsafe-typecast)
        identity.addProvider(bytes32("x"));
        creatorRegistry = new MockP1dCreatorRegistry(); // 7
        desk = new MockP1dTakeoverDesk(); // 8
        tokenFactory = new ArgusV6TokenFactory(DEPLOYER); // 9
        partsFactory = new ArgusV6PartsFactory(DEPLOYER, address(pm), address(posm), address(ex));
        hookFactory = new ArgusV6HookFactory(DEPLOYER);
        reader = new MockKindReader(MOCK_TWAP, false); // 10
        basketFactory = new MockP1dBasketFactory();
        portal = new ArgusV6Portal( // 11 (ArgusV6LaunchMath is linked and deployed by forge)
            DEPLOYER,
            IPoolManager(address(pm)),
            IPositionManager(address(posm)),
            UNIVERSAL_ROUTER,
            lineControl,
            IArgusV6QuoteRegistry(address(reg)),
            address(router)
        );

        // §10 step 4 (configure): USDC and the six P1d quotes.
        vm.startPrank(SAFE);
        reg.setPriceReader(MOCK_TWAP, address(reader));
        reg.setPriceVenue(readerFactory, MOCK_TWAP, true);
        reg.admitQuote(USDC, QuoteKind.TOKEN, true, 1e6, 0);
        vm.stopPrank();
        uint8[3] memory decs = [uint8(6), 8, 18];
        for (uint256 i; i < 3; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast)
            address lo = address(uint160(0x1000_0000 + i));
            // forge-lint: disable-next-line(unsafe-typecast)
            address hi = address(uint160(type(uint160).max - i * 0x100000));
            _admitPriced(lo, decs[i], 2e18);
            _admitPriced(hi, decs[i], 2e18);
            quotes[2 * i] = lo;
            quotes[2 * i + 1] = hi;
            // `minCrankRaw` ~$1 (R-EX-2 DUST; P1d admits these at 1 raw unit, which never binds): half a $2 quote.
            vm.startPrank(SAFE);
            reg.setMinCrankRaw(lo, 10 ** decs[i] / 2);
            reg.setMinCrankRaw(hi, 10 ** decs[i] / 2);
            vm.stopPrank();
        }

        // §10 step 2: the one-shot setters, then the cross-check (R-POR-11) on the last one.
        vm.startPrank(DEPLOYER);
        ex.setPortal(address(portal));
        tokenFactory.setPortal(address(portal));
        partsFactory.setPortal(address(portal));
        hookFactory.setPortal(address(portal));
        vm.stopPrank();
        _pointMocks(address(portal), creatorRegistry, desk, identity);
        vm.prank(DEPLOYER);
        portal.wire(_realWiring(address(ex), address(vault)));
        _next(1);
    }

    function _deployExecutor(bytes32 salt, address vault_) internal returns (ArgusV6LaneExecutor) {
        bytes memory init = abi.encodePacked(
            type(ArgusV6LaneExecutor).creationCode,
            abi.encode(IPoolManager(address(pm)), IPositionManager(address(posm)), vault_, DEPLOYER)
        );
        address a = Create2Deployer.deploy(salt, init);
        assertEq(a, Create2Deployer.predict(salt, init), "the executor sits at its CREATE2 address");
        return ArgusV6LaneExecutor(a);
    }

    /// @dev The counterparts' side of R-POR-11 for the P2/P3 mocks (the executor's side is its own `setPortal`).
    function _pointMocks(address portal_, MockP1dCreatorRegistry cr, MockP1dTakeoverDesk dk, MockP1dIdentityClaims ic)
        internal
    {
        cr.setPortal(portal_);
        cr.setWiring(address(dk), address(ic));
        dk.setPortal(portal_);
        dk.setRegistry(address(cr));
        ic.setPortal(portal_);
    }

    function _realWiring(address executor_, address vault_) internal view returns (PortalWiring memory w) {
        w.tokenFactory = address(tokenFactory);
        w.partsFactory = address(partsFactory);
        w.hookFactory = address(hookFactory);
        w.laneExecutor = executor_;
        w.creatorRegistry = address(creatorRegistry);
        w.takeoverDesk = address(desk);
        w.identityClaims = address(identity);
        w.lockVault = vault_;
        w.basketFactory = address(basketFactory);
        w.zap = ZAP;
    }

    // ================================================================ launches
    /// @dev A plain `launch` at buy/sell tax `b`/`s` (bps), the token on the requested side of `quote`.
    function _launchOrdered(address quote, bool quoteLow, uint16 b, uint16 s) internal returns (address) {
        return _launch(_paramsOrdered(CREATOR, quote, quoteLow, b, s), CREATOR);
    }

    /// @dev P1d's valid launch for `creator`, at buy/sell tax `b`/`s`, the token on the requested side of `quote`.
    function _paramsOrdered(address creator, address quote, bool quoteLow, uint16 b, uint16 s)
        internal
        returns (LaunchParams memory p)
    {
        p = _params(creator, quote);
        p.buyTaxBps = b;
        p.sellTaxBps = s;
        _orderTokenSalt(p, creator, quoteLow);
        _finalize(p, creator);
    }

    // ================================================================ trading and cranking
    /// @dev `rounds` public buy + sell pairs of `amount` quote each (the sell is half of what was bought), one block
    ///      apart, then quiet blocks until the hook's reference has accepted the price (as P4a's fork test does).
    function _trade(address token, uint256 rounds, uint256 amount) internal {
        (PoolKey memory k, bool q0) = _key(token);
        for (uint256 i; i < rounds; ++i) {
            // casting is safe: test amounts are far below 2^255.
            // forge-lint: disable-next-line(unsafe-typecast)
            _swap(TRADER, k, q0, true, -int256(amount));
            uint256 half = IERC20(token).balanceOf(TRADER) / 2;
            // forge-lint: disable-next-line(unsafe-typecast)
            _swap(TRADER, k, q0, false, -int256(half));
            _next(1);
        }
        _settleRef(token);
    }

    /// @dev Quiet blocks until the reference equals spot (it moves MAX_STEP ticks per block, R-HOOK-8).
    function _settleRef(address token) internal {
        IArgusV6TaxHook h = IArgusV6TaxHook(portal.launches(token).hook);
        for (uint256 i; i < 200 && h.effectiveRefTick() != _tick(token); ++i) {
            _next(250);
        }
        assertEq(h.effectiveRefTick(), _tick(token), "reference converged");
    }

    function _next(uint256 blocks) internal {
        vm.roll(vm.getBlockNumber() + blocks);
        vm.warp(vm.getBlockTimestamp() + (blocks + 1) / 2);
    }

    /// @dev Quote that moves the pool `ticks` up in the buy direction over its whole liquidity (the own position).
    function _quoteForTicks(address token, int24 ticks) internal view returns (uint256) {
        (PoolKey memory k, bool q0) = _key(token);
        (uint160 s,,,) = IPoolManager(address(pm)).getSlot0(k.toId());
        uint128 liq = IPoolManager(address(pm)).getLiquidity(k.toId());
        uint256 u = q0 ? (uint256(1) << 192) / s : uint256(s);
        uint256 u2 = FullMath.mulDiv(u, TickMath.getSqrtPriceAtTick(ticks), 1 << 96);
        return FullMath.mulDiv(liq, u2 - u, 1 << 96);
    }

    /// @dev A public buy that lifts the pool about `ticks` (the buy tax shaves a little off).
    function _pumpTicks(address token, int24 ticks) internal {
        (PoolKey memory k, bool q0) = _key(token);
        // casting is safe: test amounts are far below 2^255.
        // forge-lint: disable-next-line(unsafe-typecast)
        _swap(TRADER, k, q0, true, -int256(_quoteForTicks(token, ticks)));
    }

    function _escrow(address token) internal view returns (IArgusV6Escrow) {
        return IArgusV6Escrow(portal.launches(token).escrow);
    }

    function _budgetBuy(address token) internal view returns (uint256) {
        IArgusV6Escrow e = _escrow(token);
        return e.laneBudget(Lane.BURN) + e.laneBudget(Lane.LOCK);
    }

    function _budgetLiq(address token) internal view returns (uint256) {
        return _escrow(token).laneBudget(Lane.LIQUIDITY);
    }

    struct Out {
        bool buyRan;
        bool liqRan;
        bool buySkipped;
        bool liqSkipped;
        SkipReason buyWhy;
        SkipReason liqWhy;
        uint256 burnQuote;
        uint256 burnTokens;
        uint256 lockQuote;
        uint256 lockTokens;
        bool lockDeferred;
        uint256 lockPendingAfter;
        uint256 liqQuoteSwapped;
        uint256 liqQuoteAdded;
        uint128 liqAdded;
        uint256 gas;
    }

    /// @dev `which`: 0 = `crank`, 1 = `crankBuy`, 2 = `crankLiquidity`; by the keeper; events parsed.
    function _crank(address token, uint8 which) internal returns (Out memory o) {
        vm.recordLogs();
        vm.prank(KEEPER, KEEPER);
        uint256 g = gasleft();
        if (which == 0) ex.crank(token);
        else if (which == 1) ex.crankBuy(token);
        else ex.crankLiquidity(token);
        o.gas = g - gasleft();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(ex)) continue;
            bytes32 t0 = logs[i].topics[0];
            if (t0 == IArgusV6LaneExecutor.Cranked.selector) {
                if (uint256(logs[i].topics[2]) == uint256(CrankGroup.BUY)) o.buyRan = true;
                else o.liqRan = true;
            } else if (t0 == IArgusV6LaneExecutor.CrankSkipped.selector) {
                SkipReason why = abi.decode(logs[i].data, (SkipReason));
                if (uint256(logs[i].topics[2]) == uint256(CrankGroup.BUY)) (o.buySkipped, o.buyWhy) = (true, why);
                else (o.liqSkipped, o.liqWhy) = (true, why);
            } else if (t0 == IArgusV6LaneExecutor.Burned.selector) {
                (o.burnQuote, o.burnTokens) = abi.decode(logs[i].data, (uint256, uint256));
            } else if (t0 == IArgusV6LaneExecutor.Locked.selector) {
                (o.lockQuote, o.lockTokens,) = abi.decode(logs[i].data, (uint256, uint256, address));
            } else if (t0 == IArgusV6LaneExecutor.LockDeferred.selector) {
                o.lockDeferred = true;
                (,, o.lockPendingAfter) = abi.decode(logs[i].data, (uint256, uint256, uint256));
            } else if (t0 == IArgusV6LaneExecutor.LiquidityAdded.selector) {
                (o.liqQuoteSwapped,, o.liqQuoteAdded,, o.liqAdded) =
                    abi.decode(logs[i].data, (uint256, uint256, uint256, uint256, uint128));
            }
        }
    }

    /// @dev R-EX-1 as the executor sees it: the Portal's record, the locker's position, the PositionManager's owner.
    function _assertOwnPosition(address token) internal view {
        LaunchRecord memory r = portal.launches(token);
        assertGt(r.positionId, 0, "the Portal recorded the position");
        assertEq(ArgusV6Locker(r.locker).positionId(), r.positionId, "the locker holds the recorded position");
        assertEq(IERC20(address(posm)).balanceOf(r.locker), 1, "the locker owns exactly one position");
        assertEq(IArgusV6Escrow(r.escrow).laneExecutor(), address(ex), "the escrow names the real executor");
        assertEq(address(IArgusV6Escrow(r.escrow).token()), token);
    }

    function _stateOf(address token) internal view returns (bytes32 a, bytes32 b) {
        (uint160 s, uint32 ab, uint32 lb, uint32 ll) = ex.launchState(token);
        (uint32 lvB, uint32 lvL, uint32 bb, uint64 cap, uint96 pend) = ex.bucketState(token);
        a = keccak256(abi.encode(s, ab, lb, ll));
        b = keccak256(abi.encode(lvB, lvL, bb, cap, pend));
    }
}
