import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import * as dotenv from "dotenv";

dotenv.config();

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: { enabled: true, runs: 200 },
      viaIR: true,
      // PIN THIS. Hardhat forces "paris" as the implicit default for solc >= 0.8.20,
      // which is why the existing bytecode contains no PUSH0/TSTORE/MCOPY and runs
      // anywhere. That default is version-dependent (hardhat maps 0.8.25 -> cancun),
      // so a hardhat or solc bump would silently raise the opcode floor under us and
      // could brick a deploy on a chain that hasn't shipped the newer opcodes.
      evmVersion: "paris",
    },
  },
  networks: {
    hardhat: {
      // Uniswap V3 pool creation is gas-heavy; keep generous limits for the demo.
      allowUnlimitedContractSize: false,
      blockGasLimit: 30_000_000,
      // Lets `npx hardhat node` impersonate another chain's id, so a deploy can be
      // rehearsed locally against the exact chain the frontend expects. See the
      // arcLocal network below.
      ...(process.env.HARDHAT_CHAIN_ID ? { chainId: Number(process.env.HARDHAT_CHAIN_ID) } : {}),
      // Opt-in mainnet forking for simulation scripts (e.g. prove-band-fix.ts):
      //   FORK_URL=<rpc> npx hardhat run scripts/... --network hardhat
      // Absent FORK_URL, tests run on a clean local chain exactly as before.
      ...(process.env.FORK_URL ? { forking: { url: process.env.FORK_URL } } : {}),
      // Robinhood Chain and Arc aren't in hardhat's registry; without an explicit
      // hardfork history, evm_revert on a fork errors with "No known hardfork".
      chains: {
        4663: { hardforkHistory: { cancun: 0 } },
        5042002: { hardforkHistory: { cancun: 0 } },
      },
    },
    baseSepolia: {
      url: process.env.BASE_SEPOLIA_RPC_URL || "https://sepolia.base.org",
      accounts: process.env.DEPLOYER_PRIVATE_KEY ? [process.env.DEPLOYER_PRIVATE_KEY] : [],
    },
    // Robinhood Chain mainnet (Arbitrum Orbit L2, chainId 4663). Uniswap V3 is
    // live here at non-canonical addresses; see scripts/deploy.ts CANONICAL map.
    // Put your funded deployer key + Alchemy RPC in contracts/.env (gitignored).
    robinhoodMainnet: {
      url: process.env.ROBINHOOD_RPC_URL || "https://rpc.mainnet.chain.robinhood.com",
      chainId: 4663,
      accounts: process.env.DEPLOYER_PRIVATE_KEY ? [process.env.DEPLOYER_PRIVATE_KEY] : [],
    },
    // HyperEVM mainnet (chainId 999) — stock.fun's venue, against HyperSwap V3.
    //
    // HyperSwap V3 is a straight Uniswap V3 fork: the factory is fee-keyed
    // (`feeAmountTickSpacing`, and `tickSpacingToFee` reverts), the canonical
    // tiers are present with the 1% tier at spacing 200, and `slot0()` returns
    // the Uniswap 7 fields. All verified on-chain, not read from docs — see
    // scripts/preflight-stockfun.ts, which re-proves every one of those before a
    // deploy is allowed to spend gas.
    //
    // NOTE HyperEVM runs a dual small/big-block system, and this provider's
    // `/evm` and `/nanoreth` endpoints return DIFFERENT state for the same block
    // number. Pick one and stay on it; forking against a mixture is incoherent.
    hyperEvm: {
      url: process.env.HYPEREVM_RPC_URL || "https://rpc.hyperliquid.xyz/evm",
      chainId: 999,
      // Falls back to the shared DEPLOYER_PRIVATE_KEY so a funded wallet works
      // without a second env var; set HYPER_DEPLOYER_PRIVATE_KEY only to use a
      // DIFFERENT key here than on Robinhood.
      accounts: process.env.HYPER_DEPLOYER_PRIVATE_KEY
        ? [process.env.HYPER_DEPLOYER_PRIVATE_KEY]
        : process.env.DEPLOYER_PRIVATE_KEY
          ? [process.env.DEPLOYER_PRIVATE_KEY]
          : [],
    },
    // Robinhood Chain TESTNET (chainId 46630). NOTE: there is no canonical Uniswap
    // V3 deployment here, and no script in scripts/ currently provisions one, so a
    // Uniswap stack (WETH + factory + NPM + router) must be deployed to this network
    // before any launch will work.
    robinhoodTestnet: {
      url: process.env.ROBINHOOD_TESTNET_RPC_URL || "https://rpc.testnet.chain.robinhood.com",
      chainId: 46630,
      accounts: process.env.DEPLOYER_PRIVATE_KEY ? [process.env.DEPLOYER_PRIVATE_KEY] : [],
    },
    // Arc TESTNET (Circle's stablechain, chainId 5042002). Gas is native USDC at
    // 18 decimals, so msg.value arithmetic is identical to an ETH chain.
    //
    // There is NO Uniswap V3 here (canonical factory/NPM/router/quoter all have
    // zero code, and the canonical v4 PoolManager does too), so the stack must be
    // provisioned first with `scripts/deploy-univ3.ts` before any launch will work.
    //
    // Arc MAINNET does not exist yet (Circle targets summer 2026). When it ships,
    // add an `arcMainnet` entry here plus a CANONICAL entry pointing at whatever
    // official Uniswap V3 deployment lands (see scripts/lib/canonical.ts).
    arcTestnet: {
      url: process.env.ARC_TESTNET_RPC_URL || "https://rpc.testnet.arc.io",
      chainId: 5042002,
      accounts: process.env.DEPLOYER_PRIVATE_KEY ? [process.env.DEPLOYER_PRIVATE_KEY] : [],
    },
    // A LOCAL chain wearing Arc's chain id, for rehearsing the Arc deploy without
    // a funded key. Start the node with Arc's id, then run the same scripts:
    //   HARDHAT_CHAIN_ID=5042002 npx hardhat node
    //   npx hardhat run scripts/deploy-univ3.ts  --network arcLocal
    //   npx hardhat run scripts/deploy-curve.ts  --network arcLocal
    // Because it is NOT named "localhost", deploy-curve takes the real
    // CANONICAL path rather than its self-provisioning local shortcut, so this
    // exercises the actual Arc code path end to end.
    arcLocal: {
      url: "http://127.0.0.1:8545",
      chainId: 5042002,
    },
    // Arc MAINNET — pre-wired, appears only once its chain id is known (Circle
    // targets summer 2026). Set ARC_MAINNET_CHAIN_ID + ARC_MAINNET_RPC_URL and
    // the network exists; fill the ARC_MAINNET_V3_* vars in scripts/lib/
    // canonical.ts and deploy-curve.ts runs against it unchanged.
    //
    // Spread conditionally rather than defined with a placeholder id, so an
    // unset chain id can never resolve to NaN and silently target the wrong
    // network.
    ...(process.env.ARC_MAINNET_CHAIN_ID
      ? {
          arcMainnet: {
            url: process.env.ARC_MAINNET_RPC_URL || "",
            chainId: Number(process.env.ARC_MAINNET_CHAIN_ID),
            accounts: process.env.DEPLOYER_PRIVATE_KEY ? [process.env.DEPLOYER_PRIVATE_KEY] : [],
          },
        }
      : {}),
  },
  etherscan: {
    // Blockscout accepts any non-empty key. Both Robinhood's and Arc's explorers
    // are Blockscout. Each network needs BOTH an apiKey entry and a customChains
    // entry or `hardhat verify` fails outright.
    apiKey: {
      robinhoodMainnet: process.env.ETHERSCAN_API_KEY || "blockscout",
      // Etherscan V2 uses ONE key across every chain it serves, so this is the
      // same key as mainnet's. There is no free-tier-less path: unlike
      // Blockscout, V2 rejects a placeholder outright.
      hyperEvm: process.env.ETHERSCAN_API_KEY || "",
      arcTestnet: process.env.ETHERSCAN_API_KEY || "blockscout",
      arcMainnet: process.env.ETHERSCAN_API_KEY || "blockscout",
    },
    customChains: [
      {
        network: "hyperEvm",
        chainId: 999,
        urls: {
          // Etherscan V2, NOT hyperevmscan's own host. hyperevmscan is served by
          // Etherscan's unified V2 API and its V1 endpoint now answers every
          // request with "deprecated endpoint" — including verification, which
          // fails as a confusing NOTOK rather than as anything about the source.
          // Chain 999 is listed in the V2 chainlist with status 1.
          apiURL: "https://api.etherscan.io/v2/api?chainid=999",
          browserURL: "https://hyperevmscan.io",
        },
      },
      {
        network: "robinhoodMainnet",
        chainId: 4663,
        urls: {
          apiURL: "https://robinhoodchain.blockscout.com/api",
          browserURL: "https://robinhoodchain.blockscout.com",
        },
      },
      {
        network: "arcTestnet",
        chainId: 5042002,
        urls: {
          apiURL: "https://testnet.arcscan.app/api",
          browserURL: "https://testnet.arcscan.app",
        },
      },
      // Arc mainnet verification, active once its chain id is known. Arcscan is
      // Blockscout, so the same any-non-empty-key rule applies.
      ...(process.env.ARC_MAINNET_CHAIN_ID
        ? [
            {
              network: "arcMainnet",
              chainId: Number(process.env.ARC_MAINNET_CHAIN_ID),
              urls: {
                apiURL: `${process.env.ARC_MAINNET_EXPLORER || "https://arcscan.app"}/api`,
                browserURL: process.env.ARC_MAINNET_EXPLORER || "https://arcscan.app",
              },
            },
          ]
        : []),
    ],
  },
};

export default config;
