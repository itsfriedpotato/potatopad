import { ethers, network } from "hardhat";

/**
 * Single-question simulation: price is just ABOVE the $1M wall — what does one
 * 2 WETH buy do?  Run with SCENARIO=A (today's pool) and SCENARIO=B (after the
 * treasury band from extend-chip-curve.ts). Fork of the live chain.
 */

const CHIP = "0x1e4d3243a287edb687a4cbf2a1223da54e8c835f";
const WETH = "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73";
const POOL = "0x3D8975ca929585831b6588fa5e8Db55D58011345";
const NPM = "0x73991a25c818bf1f1128deaab1492d45638de0d3";
const TREASURY = "0xd3358b1F39A6a71911c6e33717D185F99d43e80d";
const WALL = 144_600;
const BAND_LOWER = -887_200;
const ETHUSD = 1926.49;

const fdvUsd = (t: number) => `$${((Math.pow(1.0001, -t) * 1e9 * ETHUSD) / 1e6).toFixed(2)}M`;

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
    await npm.mint([WETH, CHIP, 10_000, BAND_LOWER, WALL, 0n, bal, 0n, (bal * 995n) / 1000n, TREASURY, Math.floor(Date.now() / 1000) + 3600]);
    console.log(`SCENARIO B: band minted (${ethers.formatEther(bal)} CHIP, no ceiling)`);
  } else {
    console.log("SCENARIO A: pool exactly as it is on mainnet today");
  }

  const Trader = await ethers.getContractFactory("BandProofTrader");
  const trader = await Trader.deploy();
  const [runner] = await ethers.getSigners();
  await network.provider.send("hardhat_setBalance", [await runner.getAddress(), "0x21E19E0C9BAB2400000"]);
  await (weth as any).deposit({ value: ethers.parseEther("100") });
  await (weth as any).transfer(await trader.getAddress(), ethers.parseEther("100"));

  // Walk price to JUST above the wall with 4-WETH buys (fresh wallet each).
  const MIN_SQRT = 4295128740n;
  while ((await tick()) >= WALL) {
    await (trader as any).buy(POOL, ethers.Wallet.createRandom().address, ethers.parseEther("4"), MIN_SQRT);
  }
  const before = await tick();
  console.log(`price walked just past the wall: tick ${before}  FDV ${fdvUsd(before)}`);

  // THE question: one 2 WETH buy, right here.
  const buyer = ethers.Wallet.createRandom().address;
  await (trader as any).buy(POOL, buyer, ethers.parseEther("2"), MIN_SQRT);
  const after = await tick();
  const got: bigint = await chip.balanceOf(buyer);
  const spotBefore = Math.pow(1.0001, -before); // WETH per CHIP at start
  const avg = 2 / (Number(got) / 1e18); // WETH per CHIP actually paid
  console.log(`\n>>> single 2 WETH buy above the wall:`);
  console.log(`    price:  ${fdvUsd(before)}  ->  ${fdvUsd(after)}`);
  console.log(`    buyer received: ${ethers.formatEther(got)} CHIP`);
  console.log(`    avg fill vs spot-before: ${((avg / spotBefore - 1) * 100).toFixed(1)}% above spot (price impact incl. 1% fee)`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
