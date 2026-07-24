import { ethers, network } from "hardhat";

/**
 * Empirical impact table for CHIP around the $1M wall, on a fork of the live
 * chain. For each buy size: execute the buy, read the pool's price move, then
 * sell the exact tokens back so the next measurement starts from the same
 * state (fee-sized drift only).
 *
 *   SCENARIO=A  pool as it is live right now (bands #329583 + #329689)
 *   SCENARIO=B  after the treasury additionally deposits its CHIP ($1M-$10M)
 */

const CHIP = "0x1e4d3243a287edb687a4cbf2a1223da54e8c835f";
const WETH = "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73";
const POOL = "0x3D8975ca929585831b6588fa5e8Db55D58011345";
const NPM = "0x73991a25c818bf1f1128deaab1492d45638de0d3";
const TREASURY = "0xd3358b1F39A6a71911c6e33717D185F99d43e80d";
const WALL = 144_600;

const MIN_SQRT = 4295128740n;
const MAX_SQRT = 1461446703485210103287273052203988822378723970341n;

async function tick(): Promise<number> {
  const pool = await ethers.getContractAt(
    ["function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)"] as any,
    POOL,
  );
  return Number((await pool.slot0())[1]);
}

async function main() {
  await network.provider.send("evm_mine");
  const scenario = process.env.SCENARIO === "B" ? "B" : "A";
  const chip = await ethers.getContractAt(
    ["function balanceOf(address) view returns (uint256)", "function approve(address,uint256) returns (bool)"] as any,
    CHIP,
  );
  const weth = await ethers.getContractAt(
    ["function deposit() payable", "function transfer(address,uint256) returns (bool)"] as any,
    WETH,
  );

  if (scenario === "B") {
    await network.provider.send("hardhat_impersonateAccount", [TREASURY]);
    await network.provider.send("hardhat_setBalance", [TREASURY, "0x8AC7230489E80000"]);
    const t = await ethers.getSigner(TREASURY);
    const bal: bigint = await chip.balanceOf(TREASURY);
    await ((chip as any).connect(t) as any).approve(NPM, bal);
    const npm = new ethers.Contract(
      NPM,
      ["function mint((address,address,uint24,int24,int24,uint256,uint256,uint256,uint256,address,uint256)) payable returns (uint256,uint128,uint256,uint256)"],
      t,
    );
    await npm.mint([WETH, CHIP, 10_000, 121_600, WALL, 0n, bal, 0n, (bal * 995n) / 1000n, TREASURY, Math.floor(Date.now() / 1000) + 3600]);
    console.log(`SCENARIO B: treasury deposited ${ethers.formatEther(bal)} CHIP into [$1M-$10M]`);
  } else {
    console.log("SCENARIO A: pool exactly as it is live right now");
  }

  const Trader = await ethers.getContractFactory("BandProofTrader");
  const trader = await Trader.deploy();
  const [runner] = await ethers.getSigners();
  await network.provider.send("hardhat_setBalance", [await runner.getAddress(), "0x21E19E0C9BAB2400000"]);
  await (weth as any).deposit({ value: ethers.parseEther("300") });
  await (weth as any).transfer(await trader.getAddress(), ethers.parseEther("300"));

  const SIZES = ["0.25", "0.5", "1", "2"];

  // Measured buy: execute, read price move, sell the tokens straight back.
  async function measure(ethIn: string): Promise<number> {
    const t0 = await tick();
    const balBefore: bigint = await chip.balanceOf(await trader.getAddress());
    await (trader as any).buy(POOL, await trader.getAddress(), ethers.parseEther(ethIn), MIN_SQRT);
    const t1 = await tick();
    const got: bigint = (await chip.balanceOf(await trader.getAddress())) - balBefore;
    await (trader as any).sell(POOL, CHIP, got, MAX_SQRT); // restore state
    return (Math.pow(1.0001, t0 - t1) - 1) * 100; // spot price move %, token1
  }

  // ---- position 1: just BELOW the wall (walk up to ~tick 147500, ~$0.75M) ----
  while ((await tick()) > 147_800) {
    await (trader as any).buy(POOL, ethers.Wallet.createRandom().address, ethers.parseEther("2"), MIN_SQRT);
  }
  console.log(`\nmeasuring just BELOW the wall (tick ${await tick()}):`);
  const below: Record<string, number> = {};
  for (const s of SIZES) below[s] = await measure(s);

  // ---- position 2: just ABOVE the wall (~tick 144000, ~$1.06M) ----
  while ((await tick()) >= 144_000) {
    await (trader as any).buy(POOL, ethers.Wallet.createRandom().address, ethers.parseEther("1"), MIN_SQRT);
  }
  console.log(`measuring just ABOVE the wall (tick ${await tick()}):`);
  const above: Record<string, number> = {};
  for (const s of SIZES) above[s] = await measure(s);

  console.log(`\n| Buy size | Impact just below $1M | Impact just above $1M |`);
  console.log(`|---|---|---|`);
  for (const s of SIZES) {
    console.log(`| ${s} ETH | ${below[s].toFixed(1)}% | ${above[s].toFixed(1)}% |`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
