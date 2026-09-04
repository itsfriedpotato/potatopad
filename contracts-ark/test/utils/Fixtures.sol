// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Vm} from "forge-std/Vm.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IArgusDividendTracker} from "../../src/interfaces/IArgusDividendTracker.sol";
import {IArgusTaxToken} from "../../src/interfaces/IArgusTaxToken.sol";
import {IUniswapV3Pool} from "../../src/interfaces/IUniswapV3.sol";

/*//////////////////////////////////////////////////////////////////////////
                        PART 1 - ARC CHAIN EMULATION

    These two are not test doubles for OUR contracts. They stand in for
    pieces of Arc itself that Foundry physically cannot run, and without
    them NOTHING works: no swap, no LP mint, no ERC-20 transfer of USDC.
//////////////////////////////////////////////////////////////////////////*/

/// @notice Emulates Arc's native-balance precompile at {ArcPrecompiles.NATIVE}.
///
/// @dev THE reason this file exists. Arc's USDC ERC-20 view at `0x3600...0000`
///      is a proxy onto `0xC6AD664a...`, and that implementation does not keep
///      balances in storage - it forwards every mutation to a node-level
///      precompile at `0x1800...0000`. On-chain that precompile's code is the
///      single byte `0xef`, a marker the Arc client recognises and revm does
///      not. Under `forge test` the call dies with `OpcodeNotFound`, burning
///      the whole gas limit, and since Uniswap moves USDC with plain ERC-20
///      calls, EVERY swap and EVERY position mint fails until this is etched
///      over the top.
///
///      The emulation is exact rather than approximate: Arc's ERC-20 view and
///      the native balance are ONE balance, so "transfer" here really is
///      "move native wei", which is what `vm.deal` does. `balanceOf` needs no
///      help - it already reads the native balance and already agrees with
///      `vm.deal` to the 1e12 scale.
///
///      Selectors were read off a live trace, not guessed:
///        - `transfer(address,address,uint256)` `0xbeabacc8` - note THREE args
///          (the payer is passed explicitly, since the precompile is called by
///          the proxy, not by the payer) and note the amount arrives already
///          scaled to 18dp. A 100e6 ERC-20 transfer reaches here as 100e18.
///        - `totalSupply()` `0x18160ddd`.
///
///      Anything else reverts loudly with the selector rather than returning a
///      plausible zero: an unmodelled precompile call is a fact about Arc we
///      have not learnt yet, and it should stop a test rather than skew one.
///
///      THE ONE PLACE THE EMULATION IS NOT FAITHFUL: Foundry does not journal
///      `vm.deal`, so unlike a real value transfer these moves SURVIVE a
///      reverting frame. After a swap that reverts, the pool's USDC balance has
///      moved and its token balance has not. Wrap anything expected to fail in
///      `ArcPoolFixture.callAndRollBack`, which snapshots around it.
contract ArcNativeUsdcShim {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    error UnmodelledPrecompileCall(bytes4 selector);
    error InsufficientNativeBalance(address from, uint256 have, uint256 want);

    /// @dev Arc's real total supply is not observable through the precompile
    ///      under fork, so tests that need a number set one here explicitly.
    uint256 public totalSupplyNative18;

    function setTotalSupply(uint256 value) external {
        totalSupplyNative18 = value;
    }

    fallback(bytes calldata data) external returns (bytes memory) {
        bytes4 selector = bytes4(data);

        if (selector == 0xbeabacc8) {
            (address from, address to, uint256 amountNative18) =
                abi.decode(data[4:], (address, address, uint256));
            uint256 have = from.balance;
            if (have < amountNative18) revert InsufficientNativeBalance(from, have, amountNative18);
            // Order matters when from == to: debit first, then re-read, or a
            // self-transfer would mint the amount out of nothing.
            VM.deal(from, have - amountNative18);
            VM.deal(to, to.balance + amountNative18);
            return abi.encode(true);
        }

        if (selector == 0x18160ddd) return abi.encode(totalSupplyNative18);

        revert UnmodelledPrecompileCall(selector);
    }
}

/// @notice Emulates Arc's account-blocklist precompile at {ArcPrecompiles.BLOCKLIST}.
///
/// @dev Arc enforces a sanctions blocklist inside the EVM. `transferFrom` on the
///      USDC view consults it (on the SPENDER) before moving anything;
///      `transfer` observably does not. Same `0xef` problem as the native shim,
///      so the same fix.
///
///      This one has to stay a pure reader. The live trace shows
///      `isBlocklisted(address)` arriving as a STATICCALL, so a shim that wrote
///      storage or reached for a state-changing cheatcode would revert inside
///      whatever swap triggered it. Flip flags through {setBlocked} from the
///      test beforehand instead.
///
///      SCOPE - DO NOT OVER-TRUST THIS. Arc runs TWO blocklists by two different
///      mechanisms, and this is only the first:
///
///        1. CONTRACT-LEVEL. `0x3600`'s implementation asks this precompile
///           about the SPENDER - the `msg.sender` of `transferFrom` - and about
///           nobody else. One call, one argument; neither `from` nor `to` is
///           consulted, and `transfer` does not ask at all. That is what is
///           emulated here.
///
///        2. NODE-LEVEL, on native value transfers, BELOW the EVM. NOT emulated,
///           not emulable - revm has no hook for it. The dividend payout path is
///           a native `.call{value:}`, so it is governed by THIS one, which
///           means flipping the switch below proves nothing whatsoever about a
///           payout.
///
///      Test a failed native payout with {NativeRejector}, which really does
///      refuse. The blocklist is the production reason {IArgusDividendTracker}
///      calls "a failed payout must park, never revert" mandatory rather than
///      defensive - it is motivation, not coverage.
contract ArcBlocklistShim {
    mapping(address => bool) private _blocked;

    function setBlocked(address account, bool value) external {
        _blocked[account] = value;
    }

    function isBlocklisted(address account) external view returns (bool) {
        return _blocked[account];
    }
}

/// @notice Where Arc's system precompiles live, and how to install the shims.
library ArcPrecompiles {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    /// @dev Native USDC operations. Reached by `0x3600...0000`'s implementation.
    address internal constant NATIVE = 0x1800000000000000000000000000000000000000;

    /// @dev Sanctions blocklist. Consulted by `transferFrom`.
    address internal constant BLOCKLIST = 0x1800000000000000000000000000000000000001;

    /// @dev `0x1800...0002` through at least `0x1800...0005` are also `0xef`
    ///      markers. Nothing on the Uniswap path has reached them yet; if a
    ///      test ever dies with `OpcodeNotFound` at one of those addresses, that
    ///      is a new Arc behaviour to model, not a bug in the caller.
    address internal constant FIRST_UNMODELLED = 0x1800000000000000000000000000000000000002;

    /// @notice Etch both shims. Must run after `createSelectFork`, and before
    ///         any code touches USDC as an ERC-20.
    function install() internal returns (ArcNativeUsdcShim native, ArcBlocklistShim blocklist) {
        native = new ArcNativeUsdcShim();
        blocklist = new ArcBlocklistShim();

        VM.etch(NATIVE, address(native).code);
        // `vm.deal` from inside etched code is refused by default - Foundry only
        // trusts the test contract and its own deployments. Without this the
        // shim reverts with "cheatcodes are not enabled".
        VM.allowCheatcodes(NATIVE);
        VM.etch(BLOCKLIST, address(blocklist).code);

        // `etch` copies runtime code, NOT storage, so the handles returned here
        // are the freshly deployed originals and are useless for configuration.
        // Re-point them at the etched addresses so callers configure the copy
        // that Arc's contracts will actually reach.
        native = ArcNativeUsdcShim(payable(NATIVE));
        blocklist = ArcBlocklistShim(BLOCKLIST);

        VM.label(NATIVE, "ArcNativePrecompile");
        VM.label(BLOCKLIST, "ArcBlocklistPrecompile");
    }
}

/*//////////////////////////////////////////////////////////////////////////
                        PART 2 - BENIGN FIXTURES
//////////////////////////////////////////////////////////////////////////*/

/// @notice A boring 18-decimal ERC-20 with no tax and no hooks.
///
/// @dev {ArcPool} proves the HARNESS on this, deliberately, so a red test there
///      can only mean the harness or Arc is broken. Proving it on ArgusTaxToken
///      would conflate three things under construction at once.
contract MockToken is ERC20 {
    constructor(string memory name_, string memory symbol_, uint256 supply) ERC20(name_, symbol_) {
        _mint(msg.sender, supply);
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @notice Swaps straight against a pool, paying the callback from its own
///         balance. THE production shape, and one of the three paths §10
///         requires.
///
/// @dev Not the odd one out of the three - the one the protocol actually uses.
///      `ArgusTaxToken.swapBack()` and the processor's buyback both call
///      `pool.swap()` directly and settle from their own balance, so this is
///      the path under test rather than an extra for completeness. The two
///      router helpers cover what USERS do; this covers what WE do.
///
///      The callback pays with `transfer`, and that is load-bearing rather than
///      incidental. On Arc, `0x3600.transferFrom` consults the contract-level
///      blocklist and `transfer` does not - so paying the pool directly means
///      our contracts never sit on that code path at all. Be precise about what
///      that is worth: the check is made on the SPENDER, the `msg.sender` of
///      `transferFrom`, and on nobody else (not `from`, not `to` - verified on a
///      trace, one call, one argument). In an approve+router flow the spender is
///      the ROUTER, so the router would be the one checked, not us. The benefit
///      is therefore narrow and real rather than dramatic: this design keeps our
///      contracts off the checked path entirely, instead of relying on a third
///      party's standing. Do not "tidy" it into an approval.
///
///      A contract rather than a helper on the test, because a helper on the
///      test would settle from the TEST's balance and would not model a
///      contract paying out of its own.
contract RawPoolSwapper {
    error UnexpectedCallback(address caller);

    address private _pendingPool;

    /// @param amountSpecified positive for exact-input, negative for exact-output.
    function swap(
        address pool,
        bool zeroForOne,
        int256 amountSpecified,
        uint160 sqrtPriceLimitX96,
        address recipient
    ) external returns (int256 amount0, int256 amount1) {
        _pendingPool = pool;
        (amount0, amount1) =
            IUniswapV3Pool(pool).swap(recipient, zeroForOne, amountSpecified, sqrtPriceLimitX96, "");
        _pendingPool = address(0);
    }

    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata) external {
        if (msg.sender != _pendingPool) revert UnexpectedCallback(msg.sender);
        IUniswapV3Pool pool = IUniswapV3Pool(msg.sender);
        if (amount0Delta > 0) IERC20(pool.token0()).transfer(msg.sender, uint256(amount0Delta));
        if (amount1Delta > 0) IERC20(pool.token1()).transfer(msg.sender, uint256(amount1Delta));
    }

    /// @dev Receiving native IS receiving USDC on Arc. No wrapping anywhere.
    receive() external payable {}
}

/*//////////////////////////////////////////////////////////////////////////
                        PART 3 - ADVERSARIAL FIXTURES
//////////////////////////////////////////////////////////////////////////*/

/// @dev Shared no-op body for the tracker doubles below, so each one only has
///      to state the single thing it does differently.
abstract contract InertTracker is IArgusDividendTracker {
    function deposit() external payable virtual {}

    function withdrawableDividendOf(address) external view virtual returns (uint256) {
        return 0;
    }

    function withdrawDividends() external virtual returns (uint256) {
        return 0;
    }

    function withdrawDividendsFor(address) external virtual returns (uint256) {
        return 0;
    }

    function distributeDividend(address[] calldata) external virtual returns (uint256, uint256) {
        return (0, 0);
    }

    function totalShares() external view virtual returns (uint256) {
        return 0;
    }

    function shareOf(address) external view virtual returns (uint256) {
        return 0;
    }

    function isExcluded(address) external view virtual returns (bool) {
        return false;
    }

    function claim(address) external virtual returns (uint256) {
        return 0;
    }

    function claimTo(address) external virtual returns (uint256) {
        return 0;
    }

    function flushBank() external virtual returns (uint256) {
        return 0;
    }

    function reclaimStranded(address) external virtual returns (uint256, uint256) {
        return (0, 0);
    }
}

/// @notice A tracker whose `setShare` always reverts.
///
/// @dev Proves the try/catch on the token side is real. `setShare` runs on BOTH
///      sides of every transfer, and a transfer runs inside `pool.swap()`, so a
///      tracker that can revert and is not caught turns the token into a
///      honeypot: every buy and every sell fails, permanently, with no owner
///      function able to fix it. This is a mistake that ships.
contract RevertingTracker is InertTracker {
    error TrackerRefuses();

    function setShare(address, uint256) external pure {
        revert TrackerRefuses();
    }
}

/// @notice A tracker whose `setShare` burns far more gas than any sane cap.
///
/// @dev Catching a revert is not enough on its own. A tracker that consumes
///      unbounded gas instead of reverting makes every trade cost a fortune,
///      or fail outright once the burn exceeds what wallets will sign - the
///      honeypot again, just slower. The token has to cap the gas it forwards,
///      and only a fixture like this can show that the cap is doing anything.
///
///      Burns with `SSTORE` to a fresh slot each round: 20k gas apiece, the
///      priciest operation available and one the optimiser cannot elide.
contract GasBurningTracker is InertTracker {
    uint256 public gasToBurn = 5_000_000;
    uint256 public calls;

    function setGasToBurn(uint256 value) external {
        gasToBurn = value;
    }

    function setShare(address, uint256) external {
        uint256 start = gasleft();
        uint256 target = gasToBurn;
        // Slot 2 onwards; 0 and 1 hold gasToBurn / calls.
        uint256 slot = 2 + (calls * 1_000_000);
        while (start - gasleft() < target) {
            assembly {
                sstore(slot, 1)
            }
            unchecked {
                ++slot;
            }
        }
        unchecked {
            ++calls;
        }
    }
}

/// @notice A recipient whose `receive()` reverts. The one that matters on Arc.
///
/// @dev `RejectingRecipient` in the Hardhat project covers a destination that
///      cannot take an ERC-20. This covers a destination that cannot take
///      NATIVE, which on Arc is the same thing as cannot take USDC - dividends,
///      the creator payout, the swap-back bounty, all of it.
///
///      Not a hypothetical: Arc enforces a blocklist inside the EVM (see
///      {ArcBlocklistShim}), so a holder can become un-payable between the
///      moment they earn and the moment anyone claims for them. Multisigs with
///      a guard and contracts with no payable fallback get here the boring way.
///      A payout to one of these MUST park and carry on, never revert a batch.
contract NativeRejector {
    error NoThanks();

    uint256 public attempts;

    receive() external payable {
        // Counting before reverting is pointless for state, but the revert data
        // makes it obvious in a trace which fixture refused.
        revert NoThanks();
    }
}

/// @notice A recipient whose `receive()` burns every drop of gas forwarded to it.
///
/// @dev The griefing cousin of {NativeRejector}. A revert costs the sender
///      nothing; an out-of-gas costs them everything they forwarded. Against an
///      uncapped `.call{value:}` inside a loop this drains the batch's gas and
///      nobody after this holder gets paid - so the fixture is really a test of
///      `ArgusConstants.PAYOUT_GAS_STIPEND`, not of this contract.
///
///      Deliberately unbounded: it burns whatever it is given and then reverts
///      out of gas. Call it with a stipend, or it will eat the test's own gas
///      limit before failing.
contract GasGriefingReceiver {
    receive() external payable {
        uint256 slot;
        while (true) {
            assembly {
                sstore(slot, 1)
            }
            unchecked {
                ++slot;
            }
        }
    }
}

/// @notice Calls `swapBack()` from inside a live `uniswapV3SwapCallback`.
///
/// @dev The §10 requirement that is easiest to get wrong, because the correct
///      behaviour is a revert and a revert is what a broken build produces too.
///
///      At the moment the callback runs, the pool's own reentrancy lock is
///      held. `swapBack()` swaps through that same pool, so it CANNOT succeed
///      - which is the whole reason §2.2 forbids swapping back from `_transfer`.
///      What the test has to establish is that it fails cleanly: the tax
///      accumulator, the swap-back threshold and the EMA reference must be
///      exactly as they were, with no half-applied adjustment left behind.
///
///      Two modes, and both are worth running:
///        - `swallow = false`: the inner revert propagates and the whole swap
///          reverts. Assert state is untouched.
///        - `swallow = true`: the attacker catches it and the swap COMPLETES.
///          This is the dangerous one. A trade really did happen, and if
///          `swapBack()` had written anything before failing, that write
///          survives. Assert the same state is untouched here too.
///
///      Modelled on `BandProofTrader.sol` from the Hardhat project: pay the
///      callback from your own balance, and pin the expected pool so a
///      different pool cannot call you back.
contract SwapCallbackReentrant {
    error UnexpectedCallback(address caller);

    address private _pendingPool;

    address public taxToken;
    bool public swallow;

    /// @notice Set once the inner `swapBack()` has actually been attempted, so
    ///         a test cannot pass because the reentrancy never fired.
    bool public reentryAttempted;
    bool public reentryReverted;
    bytes public reentryError;

    function configure(address taxToken_, bool swallow_) external {
        taxToken = taxToken_;
        swallow = swallow_;
    }

    function attack(
        address pool,
        bool zeroForOne,
        int256 amountSpecified,
        uint160 sqrtPriceLimitX96,
        address recipient
    ) external returns (int256 amount0, int256 amount1) {
        _pendingPool = pool;
        (amount0, amount1) =
            IUniswapV3Pool(pool).swap(recipient, zeroForOne, amountSpecified, sqrtPriceLimitX96, "");
        _pendingPool = address(0);
    }

    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata) external {
        if (msg.sender != _pendingPool) revert UnexpectedCallback(msg.sender);

        reentryAttempted = true;
        if (swallow) {
            try IArgusTaxToken(taxToken).swapBack() returns (uint256) {
                reentryReverted = false;
            } catch (bytes memory err) {
                reentryReverted = true;
                reentryError = err;
            }
        } else {
            IArgusTaxToken(taxToken).swapBack();
        }

        IUniswapV3Pool pool = IUniswapV3Pool(msg.sender);
        if (amount0Delta > 0) IERC20(pool.token0()).transfer(msg.sender, uint256(amount0Delta));
        if (amount1Delta > 0) IERC20(pool.token1()).transfer(msg.sender, uint256(amount1Delta));
    }

    receive() external payable {}
}

/// @notice Re-enters the tracker from the `receive()` that a payout triggers.
///
/// @dev The classic. `withdrawDividends` sends native, `receive()` claims
///      again, and if the tracker settles AFTER sending, the second claim sees
///      a balance that has already been paid out.
///
///      Expect this one to fail to re-enter at all, and expect that to be the
///      finding: at `ArgusConstants.PAYOUT_GAS_STIPEND` (30k) there is not enough
///      gas here for an external call, so the stipend is itself the defence and
///      the fixture proves it. Set `maxDepth` and drive it through a path that
///      forwards more gas to test the ordering directly.
contract ReentrantClaimer {
    IArgusDividendTracker public tracker;
    uint256 public maxDepth = 1;
    uint256 public depth;

    /// @notice How many re-entrant claims actually got off the ground, and
    ///         whether any of them succeeded. A test asserting "reentrancy is
    ///         blocked" has to distinguish blocked-by-guard from never-tried.
    uint256 public reentryAttempts;
    uint256 public reentrySucceeded;

    function configure(address tracker_, uint256 maxDepth_) external {
        tracker = IArgusDividendTracker(tracker_);
        maxDepth = maxDepth_;
    }

    function claim() external returns (uint256) {
        return tracker.withdrawDividends();
    }

    receive() external payable {
        if (depth >= maxDepth) return;
        unchecked {
            ++depth;
            ++reentryAttempts;
        }
        try tracker.withdrawDividends() returns (uint256 amount) {
            if (amount > 0) {
                unchecked {
                    ++reentrySucceeded;
                }
            }
        } catch {}
    }
}
