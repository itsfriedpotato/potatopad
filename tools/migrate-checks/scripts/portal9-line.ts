/**
 * The real Portal 9 line, deployed from the pinned bytecode in contracts-migrate/test/fixtures/portal9 onto Arc's real PoolManager,
 * on a local fork. Shared by prove:late-quote and prove:own-launch. Everything goes to the local fork, by impersonation.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { concatHex, encodeAbiParameters, encodeFunctionData, getAddress, parseAbi, parseAbiParameters, type Abi, type Address, type Hex, type TransactionReceipt } from "viem";

const FIX = join(resolve(dirname(fileURLToPath(import.meta.url)), "../../../contracts-migrate"), "test/fixtures/portal9");
export const USDC = getAddress("0x3600000000000000000000000000000000000000");
export const PM = getAddress("0x8366a39CC670B4001A1121B8F6A443A643e40951");
export const POSM = getAddress("0x6049c9a0e26405C0985f9E3685C87d0aE917f82B");
export const UNIVERSAL_ROUTER = getAddress("0x4fcA4a51Ab4F23A7447b3284fBd7D73289A89Fb1");
export const BUYBACK = getAddress("0x000000000000000000000000000000000000b0b0");
export const TEAM = getAddress("0x0000000000000000000000000000000000007ea0");
export const ZERO = "0x0000000000000000000000000000000000000000" as Address;

export const LAUNCH_TYPES = "(string name,string symbol,bytes32 tokenSalt,bytes32 hookSalt,bytes32 partsSalt,uint16 buyTaxBps,uint16 sellTaxBps,uint16[4] alloc,address quote,(uint8 mode,address wallet,(address wallet,uint16 bps)[] split,bytes32 provider,uint256 subject) payout,address[] snipeList,uint256 openingBuyQuote,address openingBuyRecipient,uint256 minTokensOut,(uint16 lockBps,uint32 firstUnlockAfter,uint32 interval,uint16 count) devLock,uint256 maxSeedQuote,bytes32 expectedTermsHash,uint256 deadline,uint256 maxLaunchFee) p";
export const PORTAL = parseAbi([
  `function launch(${LAUNCH_TYPES}) returns (address)`,
  "function wire((address,address,address,address,address,address,address,address,address,address) w)",
  "function previewTerms(address,uint16,uint16,uint16[4]) view returns (bytes32,uint256,uint16,uint256,uint256)",
  "function predictToken(address,bytes32,string,string) view returns (address)",
  "function hookInitCodeHash(address,bytes32,address,uint16,uint16) view returns (bytes32)",
]);
const WIRE = parseAbi(["function wire(address,address)", "function wire(address,address,address)", "function wire(address)", "function setPortal(address)"]);
const CONFIG = parseAbi(["function setBasketFactory(address)", "function setLaunchFee(uint256)", "function setTreasuryBps(uint16)", "function admitQuote(address,uint8,bool,uint256,uint8)", "function unpause()"]);

const hexOf = (name: string) => readFileSync(join(FIX, `${name}.hex`), "utf8").trim() as Hex;

export type SendTx = (from: Address, to: Address | null, data: Hex, what: string) => Promise<TransactionReceipt>;

/**
 * PRD v1.9 DD2: the LIVE Portal 9 line on Arc, at its real addresses, for a fork at or after LIVE_BLOCK. Its runtime is contracts-portal9
 * at da459cd1 outside solc's metadata (contracts-migrate/test/fork/LivePortal9.fork.t.sol). Nothing is deployed: the tools pin
 * ARC_PORTAL and ARC_OWNER_SAFE, so a copy at another address, or another Safe, is refused. Its config at LIVE_BLOCK, read on chain
 * 2026-11-15: launches unpaused, treasuryBps 3,000, launchFee 0, USDC admitted with a 10,000 raw seed.
 */
export const LIVE_BLOCK = 31_489_000n;
export const LIVE_PORTAL = getAddress("0x4B3E00D773BF865804acDb956aFB5993285d50EB");
export const LIVE_SAFE = getAddress("0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB");
/** The hookFactory in the Portal's one `Wired` event (block 30,794,328); the Portal keeps its wiring internal. */
export const LIVE_HOOK_FACTORY = getAddress("0x8033Bba586BE79603cF20AF094ae4b7F21A14aBF");
const LIVE_READS = parseAbi(["function lineControl() view returns (address)", "function quoteRegistry() view returns (address)", "function safe() view returns (address)"]);

export async function livePortal9Line({ read }: { read: (address: Address, abi: Abi, functionName: string) => Promise<unknown> }) {
  const portal = LIVE_PORTAL;
  const lineControl = getAddress((await read(portal, LIVE_READS, "lineControl")) as Address);
  const reg = getAddress((await read(portal, LIVE_READS, "quoteRegistry")) as Address);
  const lineSafe = getAddress((await read(lineControl, LIVE_READS, "safe")) as Address);
  if (lineSafe !== LIVE_SAFE) throw new Error(`the live line's Safe is ${lineSafe}, not the pinned ${LIVE_SAFE}`);
  return { portal, hookFactory: LIVE_HOOK_FACTORY, reg, lineControl };
}

export async function deployPortal9Line({ tx, deployer, lineSafe }: { tx: SendTx; deployer: Address; lineSafe: Address }) {
  const make = async (name: string, types: string, args: readonly unknown[], code?: Hex) => {
    const data = concatHex([code ?? hexOf(name), types ? encodeAbiParameters(parseAbiParameters(types), args as never) : "0x"]);
    return getAddress((await tx(deployer, null, data, name)).contractAddress!);
  };
  const reg_ = "address,address";
  const lineControl = await make("ArgusV6LineControl", reg_, [lineSafe, ZERO]);
  const reg = await make("ArgusV6QuoteRegistry", reg_, [lineSafe, ZERO]);
  const router = await make("ArgusV6FeeRouter", "address,address,address,address", [lineSafe, PM, BUYBACK, TEAM]);
  const vault = await make("ArgusV6VestingVault", "address", [lineSafe]);
  const executor = await make("ArgusV6LaneExecutor", "address,address,address", [PM, POSM, deployer]);
  const ic = await make("ArgusV6IdentityClaims", "address,address,address", [lineSafe, deployer, PM]);
  const registry = await make("ArgusV6CreatorRegistry", reg_, [lineSafe, deployer]);
  const desk = await make("ArgusV6TakeoverDesk", "address,address,address,address,address", [lineSafe, deployer, USDC, registry, router]);
  const tokenFactory = await make("ArgusV6TokenFactory", "address", [deployer]);
  const partsFactory = await make("ArgusV6PartsFactory", "address,address,address,address", [deployer, PM, POSM, executor]);
  const hookFactory = await make("ArgusV6HookFactory", "address", [deployer]);
  const basketFactory = await make("ArgusV6BasketFactory", reg_, [lineSafe, reg]);
  const zap = await make("ArgusV6Zap", "address,address,address", [lineSafe, PM, basketFactory]);
  const launchMath = await make("ArgusV6LaunchMath", "", []);
  const manifest = JSON.parse(readFileSync(join(FIX, "manifest.json"), "utf8"));
  const portalCode = hexOf("ArgusV6Portal").split(manifest.contracts.ArgusV6Portal.linkPlaceholder).join(launchMath.slice(2).toLowerCase()) as Hex;
  const portal = await make("ArgusV6Portal", "address,address,address,address,address,address,address", [deployer, PM, POSM, UNIVERSAL_ROUTER, lineControl, reg, router], portalCode);
  const w = (to: Address, abi: Abi, name: string, args: unknown[], from: Address = deployer) => tx(from, to, encodeFunctionData({ abi, functionName: name, args } as never), `${name} on ${to}`);
  await w(ic, WIRE, "wire", [registry, portal]);
  await w(registry, WIRE, "wire", [portal, desk, ic]);
  await w(desk, WIRE, "wire", [portal]);
  for (const f of [tokenFactory, partsFactory, hookFactory, executor]) await w(f, WIRE, "setPortal", [portal]);
  await w(portal, PORTAL, "wire", [[tokenFactory, partsFactory, hookFactory, executor, registry, desk, ic, vault, basketFactory, zap]]);
  await w(reg, CONFIG, "setBasketFactory", [basketFactory], lineSafe);
  await w(router, CONFIG, "setBasketFactory", [basketFactory], lineSafe);
  await w(lineControl, CONFIG, "setLaunchFee", [0n], lineSafe);
  await w(lineControl, CONFIG, "setTreasuryBps", [3_000], lineSafe);
  await w(reg, CONFIG, "admitQuote", [USDC, 0, true, 1_000_000n, 0], lineSafe);
  await w(lineControl, CONFIG, "unpause", [], lineSafe);
  const admitQuote = (quote: Address) => w(reg, CONFIG, "admitQuote", [quote, 0, true, 1_000_000n, 0], lineSafe);
  return { portal, hookFactory, reg, lineControl, admitQuote };
}
