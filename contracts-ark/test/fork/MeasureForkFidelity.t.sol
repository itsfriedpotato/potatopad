// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {Arc} from "../utils/Arc.sol";

interface IUsdcView {
    function balanceOf(address) external view returns (uint256);
    function decimals() external view returns (uint8);
    function totalSupply() external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
}

/// @notice Is Arc's USDC ERC-20 view honest under `vm.createSelectFork`?
///
/// @dev THE QUESTION. Arc's quote asset is not an ordinary ERC-20. It is a
///      proxy at `0x3600...0000` onto `0xC6AD664a...`, and DEPLOYED.md calls it
///      a "node precompile revm cannot execute". A previous round forked Arc
///      with anvil, read `balanceOf` off that address, got a plausible-looking
///      number that disagreed with the live chain, and concluded that anything
///      measured about a USDC leg on a fork is unmeasured. Every fork test in
///      this repository measures USDC, so that conclusion - if true - puts
///      every number this program has published in doubt.
///
///      It is not true, and this file is the measurement that settles it.
///
///      WHY IT CANNOT BE FALSE, mechanically. `balanceOf` on the implementation
///      is not a precompile call and does not read storage. Traced on a live
///      anvil fork of Arc at the pin below, the whole call is 267 steps
///      containing exactly ONE `BALANCE` opcode, at depth 2, whose stack top is
///      the queried address - then a divide by 1e12. `BALANCE` is an ordinary
///      opcode; revm implements it, and on a fork it resolves through
///      `eth_getBalance` against the remote at the pinned block. So the forked
///      read is faithful BY CONSTRUCTION, not by luck.
///
///      The precompile at `0x1800...0000` is real and revm genuinely cannot run
///      it - but only the MUTATING paths reach it. `totalSupply()` and
///      `transfer()` die; `balanceOf()` never goes near it. That split is
///      asserted below rather than described, because a suite that only checks
///      the half that works cannot tell you which half you are in.
///
///      EVERY EXPECTED VALUE HERE WAS READ OFF THE LIVE CHAIN IN THE SAME RUN
///      THAT WROTE THIS FILE, at PIN, via `eth_call` to `0x3600` and
///      `eth_getBalance`. They are not copied from a document.
contract MeasureForkFidelityTest is Test {
    /// @dev The pin the previous round forked at, so this is a reproduction and
    ///      not a differently-shaped experiment.
    uint256 internal constant PIN = 19_481_324;

    IUsdcView internal usdc = IUsdcView(Arc.USDC);

    struct Expect {
        address who;
        uint256 usdc6;
        uint256 native18;
        string label;
    }

    Expect[] internal cases;

    function setUp() public {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), PIN);

        cases.push(Expect(0x467F3ACD346A3Aa56F612820367023B94dC73d3f, 525_687_000, 525_687_000_308_306_112_410, "EOA A"));
        cases.push(Expect(0x2403099Bbe0D2D340e1F461d63614568711BB537, 1_030_970_266, 1_030_970_266_712_357_790_465, "EOA B"));
        cases.push(Expect(0xBD06241e272d05449A034abc0cfd558905c4aE3e, 39_200_000, 39_200_000_000_000_000_000, "EOA C"));
        cases.push(Expect(0x9A007C9E89415900992cd69bB65A308976f0C9f7, 531_450_846, 531_450_846_697_579_919_387, "EOA D"));
        cases.push(Expect(0x47C22Ae232B8917C9dB5cea36f0667FF69508f64, 453_945, 453_945_125_000_000_000, "EOA E"));
        cases.push(Expect(0x8E3B02a3e335B0ef8F67cb1F0D7580a9EfBAfE77, 690_831_473, 690_831_473_202_028_056_504, "EOA F"));
        cases.push(Expect(Arc.REF_POOL, 51_958_132_103, 51_958_132_103_000_000_000_000, "v3 REF_POOL"));
        cases.push(
            Expect(
                0x8366a39CC670B4001A1121B8F6A443A643e40951,
                23_025_940_350,
                23_025_940_350_294_690_150_785,
                "v4 PoolManager"
            )
        );
        cases.push(Expect(0xc1DB5B459BBaF9aEDB52E71937566856FeE67C4A, 0, 0, "contract, zero"));
        cases.push(Expect(0x000000000000000000000000000000000000dEaD, 35_543_419, 35_543_419_767_194_657_748, "0x..dEaD"));
        cases.push(Expect(0x000000000000000000000000000000000000bEEF, 0, 0, "never-used"));
    }

    /*//////////////////////////////////////////////////////////////////////
                        THE LOAD-BEARING MEASUREMENT
    //////////////////////////////////////////////////////////////////////*/

    /// @notice Forked `balanceOf` against the live chain at the same block.
    function test_forkedBalanceOfMatchesLiveChain() public view {
        assertEq(block.number, PIN, "not the pin the live values were read at");
        assertEq(block.chainid, Arc.CHAIN_ID, "not Arc mainnet");

        for (uint256 i = 0; i < cases.length; i++) {
            Expect memory e = cases[i];
            assertEq(usdc.balanceOf(e.who), e.usdc6, string.concat("forked balanceOf disagrees: ", e.label));
            assertEq(e.who.balance, e.native18, string.concat("forked native disagrees: ", e.label));
        }
    }

    /// @notice The two views are ONE balance, on the fork, at 1e12 - and the
    ///         library is the thing that says so.
    /// @dev Both directions. `toUsdc6` alone would pass if `balanceOf` were
    ///      wired to the native balance by some other constant.
    function test_forkedViewsAgreeThroughArgusUnits() public view {
        for (uint256 i = 0; i < cases.length; i++) {
            Expect memory e = cases[i];
            uint256 native18 = e.who.balance;
            uint256 usdc6 = usdc.balanceOf(e.who);
            assertEq(ArgusUnits.toUsdc6(native18), usdc6, string.concat("toUsdc6 disagrees: ", e.label));
            assertLe(ArgusUnits.toNative18(usdc6), native18, string.concat("toNative18 overshoots: ", e.label));
        }
    }

    function test_forkedDecimalsIsSix() public view {
        assertEq(usdc.decimals(), 6, "decimals changed");
    }

    /*//////////////////////////////////////////////////////////////////////
                    CONTROLS - THE COMPARISON MUST BE ABLE TO FAIL
    //////////////////////////////////////////////////////////////////////*/

    /// @notice POSITIVE CONTROL. Move a balance the fork can move, and the
    ///         reads above must follow it.
    /// @dev Without this, `test_forkedBalanceOfMatchesLiveChain` is compatible
    ///      with a `balanceOf` that returns a frozen snapshot, or with a stale
    ///      RPC cache serving the same bytes to both instruments. Here the
    ///      expected value is one this test WRITES, so agreement is proof the
    ///      read is live.
    ///
    ///      1e18 wei is chosen deliberately: it makes `balanceOf` return
    ///      exactly 1000000, which is the number the previous round reported as
    ///      evidence that a forked `balanceOf` lies. It is instead the correct
    ///      answer for a balance that had been set to one whole unit.
    function test_control_positive_movedBalanceIsSeen() public {
        address who = cases[0].who;
        uint256 before = usdc.balanceOf(who);
        assertEq(before, cases[0].usdc6, "control precondition");

        vm.deal(who, 1e18);
        assertEq(who.balance, 1e18, "deal did not take");
        assertEq(usdc.balanceOf(who), 1_000_000, "balanceOf did not follow the native balance");
        assertTrue(usdc.balanceOf(who) != before, "control did not move the value it is meant to move");

        vm.deal(who, cases[0].native18);
        assertEq(usdc.balanceOf(who), cases[0].usdc6, "restore failed");
    }

    /// @notice POSITIVE CONTROL. The equality asserted above is not vacuous:
    ///         a one-wei-per-unit shift must break it.
    /// @dev Guards against an assertion that passes because both sides are read
    ///      from the same expression.
    function test_control_positive_offByOneUnitIsDetected() public {
        address who = cases[3].who;
        vm.deal(who, cases[3].native18 + ArgusUnits.SCALE);
        assertEq(
            usdc.balanceOf(who), cases[3].usdc6 + 1, "a one-unit change was invisible to the instrument"
        );
    }

    /// @notice NEGATIVE CONTROL. A never-funded address reads zero on the fork.
    /// @dev If the instrument returned a plausible number for everything, this
    ///      is where it would show.
    function test_control_negative_unfundedAddressIsZero() public view {
        assertEq(usdc.balanceOf(0x000000000000000000000000000000000000bEEF), 0, "unfunded address is not zero");
    }

    /*//////////////////////////////////////////////////////////////////////
              WHAT IS GENUINELY UNFAITHFUL - ASSERTED, NOT DESCRIBED
    //////////////////////////////////////////////////////////////////////*/

    /// @notice `totalSupply()` DOES die on a fork. Live it is a real number.
    /// @dev Read live at PIN in this run: 4,359,305,239,578. On the fork it
    ///      reverts, because that path reaches the `0x1800...0000` precompile
    ///      whose on-chain code is the single byte `0xef`. This is the half of
    ///      the split that IS broken, and asserting it is what stops this file
    ///      from being a suite that only checks the working half.
    function test_forkedTotalSupplyReverts() public {
        vm.expectRevert();
        usdc.totalSupply();
    }

    /// @notice `transfer()` DOES die on a fork, for the same reason.
    /// @dev This is what {ArcNativeUsdcShim} exists to stand in for. Note the
    ///      shims are NOT installed in this file - the question here is what
    ///      the bare fork backend does.
    function test_forkedTransferReverts() public {
        address who = cases[0].who;
        vm.prank(who);
        vm.expectRevert();
        usdc.transfer(address(0xdead), 1);
    }

    /*//////////////////////////////////////////////////////////////////////
                    EVERY PIN THIS REPOSITORY ACTUALLY FORKS AT
    //////////////////////////////////////////////////////////////////////*/

    /// @notice The verdict must hold at the blocks the repository's own fork
    ///         suites pin, not only at the block the previous round used.
    ///
    /// @dev The six pins are every distinct fork block in `test/fork` besides
    ///      this file's: 18,050,000 ({ArcPoolFixture-FORK_BLOCK}), 18,818,000,
    ///      18,985,000, 19,100,000, 19,120,000 and 19,370,000. Each expected
    ///      pair was read off the live chain in this run at that exact block.
    ///
    ///      The values MOVE across pins - REF_POOL runs 31.6bn to 53.0bn - so a
    ///      `balanceOf` frozen at any one snapshot fails here. That is what makes
    ///      this a measurement rather than a restatement of the case above.
    ///
    ///      18,050,000 also reproduces the exact pair quoted in {ArgusUnits}'s
    ///      own doc comment (31622011506000000000000 native, 31622011506 view),
    ///      which had been a claim in a comment and is now a passing assertion.
    function test_forkedBalanceOfMatchesLiveAtEveryRepoPin() public {
        uint256[6] memory pins =
            [uint256(18_050_000), 18_818_000, 18_985_000, 19_100_000, 19_120_000, 19_370_000];

        uint256[6] memory poolUsdc6 = [
            uint256(31_622_011_506),
            44_662_109_640,
            47_192_258_636,
            45_469_360_955,
            45_755_712_935,
            52_986_800_072
        ];
        uint256[6] memory poolNative18 = [
            uint256(31_622_011_506_000_000_000_000),
            44_662_109_640_000_000_000_000,
            47_192_258_636_000_000_000_000,
            45_469_360_955_000_000_000_000,
            45_755_712_935_000_000_000_000,
            52_986_800_072_000_000_000_000
        ];
        uint256[6] memory mgrUsdc6 = [
            uint256(15_680_209_070),
            22_505_280_938,
            21_812_083_342,
            22_228_494_479,
            22_144_454_810,
            23_222_231_224
        ];
        uint256[6] memory mgrNative18 = [
            uint256(15_680_209_070_530_633_091_587),
            22_505_280_938_490_442_215_150,
            21_812_083_342_523_861_542_128,
            22_228_494_479_316_103_275_207,
            22_144_454_810_932_683_037_865,
            23_222_231_224_227_402_885_611
        ];

        address mgr = 0x8366a39CC670B4001A1121B8F6A443A643e40951;

        for (uint256 i = 0; i < pins.length; i++) {
            vm.createSelectFork(vm.envString("ARC_RPC_URL"), pins[i]);
            assertEq(block.number, pins[i], "wrong pin selected");

            assertEq(usdc.balanceOf(Arc.REF_POOL), poolUsdc6[i], "REF_POOL view disagrees with live");
            assertEq(Arc.REF_POOL.balance, poolNative18[i], "REF_POOL native disagrees with live");
            assertEq(usdc.balanceOf(mgr), mgrUsdc6[i], "PoolManager view disagrees with live");
            assertEq(mgr.balance, mgrNative18[i], "PoolManager native disagrees with live");

            assertEq(ArgusUnits.toUsdc6(Arc.REF_POOL.balance), usdc.balanceOf(Arc.REF_POOL), "relation broke");
            assertEq(ArgusUnits.toUsdc6(mgr.balance), usdc.balanceOf(mgr), "relation broke");
        }
    }

    /*//////////////////////////////////////////////////////////////////////
                              THE TRAP THAT DID THE DAMAGE
    //////////////////////////////////////////////////////////////////////*/

    /// @notice On Arc, funding an impersonated account "for gas" DESTROYS the
    ///         USDC balance you were about to spend.
    ///
    /// @dev This is the finding, and it is the whole explanation of the number
    ///      the previous round reported. On every other chain, topping an
    ///      impersonated sender up with 1 ether before replaying its
    ///      transaction is free - native and ERC-20 are different assets, so the
    ///      top-up cannot touch the token leg. On Arc they are ONE balance, so
    ///      `setBalance(sender, 1 ether)` is `setUsdcBalance(sender, 1.000000)`.
    ///      A sender holding 29.328720 USDC becomes a sender holding 1.000000,
    ///      the replay then fails on `transferFrom`, and `balanceOf` reads
    ///      1000000 - which looks exactly like a fork inventing a plausible
    ///      wrong number and is instead the fork faithfully reporting what the
    ///      setup wrote.
    ///
    ///      Reproduced against live anvil in the same run: `anvil_setBalance`
    ///      of `0xde0b6b3a7640000` on an address reading 525,687,000 moved it to
    ///      exactly 1,000,000, and restoring the native balance restored it.
    ///
    ///      The rule: on Arc there is no such thing as funding an account for
    ///      gas without changing what it holds. Add to the balance, never set
    ///      it - and never top up an address whose holdings the test then reads.
    function test_fundingForGasOverwritesTheUsdcHolding() public {
        address victim = cases[0].who;
        assertEq(usdc.balanceOf(victim), 525_687_000, "precondition: the live holding");

        // The reflex that is safe everywhere else.
        vm.deal(victim, 1 ether);

        assertEq(usdc.balanceOf(victim), 1_000_000, "the top-up did not overwrite the holding");
        assertTrue(usdc.balanceOf(victim) < 525_687_000, "525.687 USDC survived a 1 ether top-up");

        // What the reflex should have been.
        vm.deal(victim, cases[0].native18);
        vm.deal(victim, victim.balance + 1 ether);
        assertEq(usdc.balanceOf(victim), 525_687_000 + 1_000_000, "adding to the balance preserves the holding");
    }
}
