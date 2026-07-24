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
  },
  etherscan: {
    // Blockscout accepts any non-empty key. Both Robinhood's and Arc's explorers
    // are Blockscout. Each network needs BOTH an apiKey entry and a customChains
    // entry or `hardhat verify` fails outright.
    apiKey: {
      robinhoodMainnet: process.env.ETHERSCAN_API_KEY || "blockscout",
      arcTestnet: process.env.ETHERSCAN_API_KEY || "blockscout",
    },
    customChains: [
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
    ],
  },
};

export default config;
