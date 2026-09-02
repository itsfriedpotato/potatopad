// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice Live Arc mainnet addresses, verified on-chain 2026-08-29.
///
/// @dev Arc MAINNET (5042) is the only chain with a Uniswap v3 deployment. The
///      same factory address is EMPTY BYTECODE on Arc testnet (5042002), so fork
///      tests cannot run there - which is why every fork test here pins 5042.
///
///      This is genuine Uniswap v3, not a reimplementation: recomputing
///      REF_POOL via CREATE2 from Uniswap's official POOL_INIT_CODE_HASH
///      reproduces the deployed address exactly, and the position manager
///      self-reports "Uniswap V3 Positions NFT-V1". {ArcFork_Sanity} asserts
///      both so a swapped-out deployment cannot go unnoticed.
library Arc {
    uint256 internal constant CHAIN_ID = 5042;

    address internal constant V3_FACTORY = 0xf0db7b58379503491d857dB50AC9ece64c653918;
    address internal constant NPM = 0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377;
    address internal constant SWAP_ROUTER_02 = 0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77;
    address internal constant UNIVERSAL_ROUTER = 0x49423aaE94f2daECA4fFc10F68b249160382e596;

    /// @dev The quote token: an ERC-20 view onto the native USDC balance, at 6
    ///      decimals. See {ArgusUnits}.
    address internal constant USDC = 0x3600000000000000000000000000000000000000;

    /// @dev SwapRouter02.WETH9() points here, and it is a 53-byte stub that
    ///      REVERTS on every call. Nothing on Arc needs wrapping. Never route
    ///      through refundETH / unwrapWETH9 / any msg.value path on the router.
    address internal constant BRICKED_WETH9 = 0x8bcEaA40B9AcdfAedF85AdF4FF01F5Ad6517937f;

    /// @dev Live 1% pool, STEVE/USDC. Used as a real-liquidity reference.
    address internal constant REF_POOL = 0x0AE60c489C8Fc238027A695897Ff209d1a402Eea;
    address internal constant REF_TOKEN = 0xA23632D6a32174fF4EE8E76aAcf9f244E10cFd73;

    /// @dev Uniswap's official pool init code hash, unchanged since v3 launch.
    bytes32 internal constant POOL_INIT_CODE_HASH =
        0xe34f199b19b2b4f47f68442619d555527d244f78a3297ea89325f843f87b8b54;

    uint24 internal constant FEE_1PCT = 10_000;
    int24 internal constant SPACING_1PCT = 200;
}
