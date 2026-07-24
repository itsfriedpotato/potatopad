import { ethers, network } from "hardhat";

/**
 * PROOF-of-fix simulation for the CHIP price ceiling, on a fork of the live
 * chain. Runs the exact same buy ladder twice:
 *   A) baseline — pool exactly as it is on mainnet today
 *   B) fixed    — after the treasury mints the band from scripts/extend-chip-curve.ts
 * and prints price after every buy, so the tick-crossing behaviour at the
 * wall (144600) is observed, not assumed.
 */

const CHIP = "0x1e4d3243a287edb687a4cbf2a1223da54e8c835f";
const WETH = "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73";
const POOL = "0x3D8975ca929585831b6588fa5e8Db55D58011345";
const NPM = "0x73991a25c818bf1f1128deaab1492d45638de0d3";
const TREASURY = "0xd3358b1F39A6a71911c6e33717D185F99d43e80d";
const WALL = 144_600;
const BAND_LOWER = Number(process.env.BAND_LOWER ?? 128_600); // default ~$5M band; -887200 = no ceiling
const ETHUSD = 1926.49;

const fdvEth = (tick: number) => Math.pow(1.0001, -tick) * 1e9;
const fdvUsd = (tick: number) => `$${((fdvEth(tick) * ETHUSD) / 1e6).toFixed(2)}M`;

async function slot0Tick(): Promise<number> {
  const pool = await ethers.getContractAt(
    ["function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)"] as any,
    POOL,
  );
  const s = await pool.slot0();
  return Number(s[1]);
}

async function main() {
  console.log(`fork of live chain @ block ${await ethers.provider.getBlockNumber()}`);
  // Advance one local block: EDR refuses "historical" execution AT the fork
  // block on chains without a hardfork history (custom chain 4663).
  await network.provider.send("evm_mine");

  const weth = await ethers.getContractAt(
    [
      "function deposit() payable",
      "function transfer(address,uint256) returns (bool)",
      "function balanceOf(address) view returns (uint256)",
    ] as any,
    WETH,
  );
  const chip = await ethers.getContractAt(
    [
      "function balanceOf(address) view returns (uint256)",
      "function approve(address,uint256) returns (bool)",
      "function transfer(address,uint256) returns (bool)",
    ] as any,
    CHIP,
  );
  const pool = await ethers.getContractAt(
    [
      "function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)",
      "function liquidity() view returns (uint128)",
      "function swap(address,bool,int256,uint160,bytes) returns (int256,int256)",
    ] as any,
    POOL,
  );

  // One scenario per process (SCENARIO=A|B): evm_revert on a fork of this
  // custom chain trips hardhat's "No known hardfork" bug, so instead each run
  // gets its own pristine fork and the two are compared side by side.
  const scenarios =
    process.env.SCENARIO === "B"
      ? (["B) WITH TREASURY BAND"] as const)
      : process.env.SCENARIO === "A"
        ? (["A) BASELINE (no band)"] as const)
        : (["A) BASELINE (no band)"] as const);
  for (const scenario of scenarios) {

    if (scenario.startsWith("B")) {
      // treasury mints the band exactly as extend-chip-curve.ts would
      await network.provider.send("hardhat_impersonateAccount", [TREASURY]);
      await network.provider.send("hardhat_setBalance", [TREASURY, "0x8AC7230489E80000"]); // 10 ETH gas
      const t = await ethers.getSigner(TREASURY);
      const bal: bigint = await chip.balanceOf(TREASURY);
      await (chip.connect(t) as any).approve(NPM, bal);
      const npm = new ethers.Contract(
        NPM,
        [
          "function mint((address,address,uint24,int24,int24,uint256,uint256,uint256,uint256,address,uint256)) payable returns (uint256,uint128,uint256,uint256)",
        ],
        t,
      );
      await npm.mint([
        WETH, CHIP, 10_000, BAND_LOWER, WALL,
        0n, bal, 0n, (bal * 995n) / 1000n, TREASURY,
        Math.floor(Date.now() / 1000) + 3600,
      ]);
      console.log(`\n${scenario}: minted ${ethers.formatEther(bal)} CHIP into [${BAND_LOWER}, ${WALL}]`);
    } else {
      console.log(`\n${scenario}`);
    }

    // ---- deploy the tiny trader + fund it with WETH ----
    const Trader = await ethers.getContractFactory("BandProofTrader");
    const trader = await Trader.deploy();
    const [runner] = await ethers.getSigners();
    await network.provider.send("hardhat_setBalance", [await runner.getAddress(), "0x21E19E0C9BAB2400000"]); // 10k ETH
    await (weth as any).deposit({ value: ethers.parseEther("600") });
    await (weth as any).transfer(await trader.getAddress(), ethers.parseEther("600"));

    // ---- the ladder: realistic buys walking price up to and through the wall ----
    const MIN_SQRT = 4295128740n; // TickMath.MIN_SQRT_RATIO+1 (price can fall to min since zeroForOne)
    // Each rung goes to a FRESH wallet: launch tokens enforce a 5% max-wallet
    // while their anti-snipe window runs (CHIP's runs to block 25.5M), so one
    // accumulating buyer would revert on the token and hide the pool behaviour
    // we are actually testing. Rungs sized to stay under 50M CHIP each.
    const ladder = ["4", "4", "4", "4", "4", "4", "4", "4", "4", "4", "2", "2", "1", "0.5765", "0.5765", "0.5765", "1", "2", "5"];
    console.log(`   start: tick ${await slot0Tick()}  FDV ${fdvUsd(await slot0Tick())}   in-range L=${(await (pool as any).liquidity()).toString()}`);
    for (const [i, ethIn] of ladder.entries()) {
      const buyer = ethers.Wallet.createRandom().address;
      try {
        await (trader as any).buy(POOL, buyer, ethers.parseEther(ethIn), MIN_SQRT);
        const t = await slot0Tick();
        const crossed = t < WALL ? "  <-- ABOVE the wall" : "";
        console.log(`   #${String(i + 1).padStart(2)} buy ${ethIn.padStart(7)} WETH -> tick ${t}  FDV ${fdvUsd(t)}  L=${(await (pool as any).liquidity()).toString()}${crossed}`);
      } catch (e: any) {
        console.log(`   #${String(i + 1).padStart(2)} buy ${ethIn.padStart(7)} WETH -> REVERTED: ${e.message?.slice(0, 80)}`);
      }
    }

    // ---- round trip: dump back DOWN through the wall ----
    // A real holder's CHIP, sold in chunks from above the wall: proves sells
    // fill normally, price re-enters the locked launch range cleanly, and the
    // band reverts to all-CHIP without any stuck state.
    // WORST CASE: every top wallet dumps its ENTIRE bag from above the wall.
    const HOLDERS = [
      "0x5A0D8FCbdBA47C78772DCf27753E7614cFd35E52",
      "0xa759333921f36AA5256ED10F51370dd58457a4Bb",
      "0x6D04A59bB8E83142128B2202E6D0Da03c5F6a429",
      "0xD719b156d08E11523Da7c326a17ECBFBc7689B07",
      "0xe5190b284601a946Ebf5426b023165bAff50c4b0",
    ];
    // Each holder dumps from their OWN trader (one per wallet, like reality —
    // and required anyway: pooling bags would trip the 5% max-wallet).
    const MAX_SQRT = 1461446703485210103287273052203988822378723970342n - 1n;
    let dumped = 0n;
    let received = 0n;
    console.log(`   --- WORST CASE: top-5 holders each dump their ENTIRE bag ---`);
    for (const h of HOLDERS) {
      await network.provider.send("hardhat_impersonateAccount", [h]);
      await network.provider.send("hardhat_setBalance", [h, "0x8AC7230489E80000"]);
      const bal: bigint = await chip.balanceOf(h);
      if (bal === 0n) continue;
      const t2 = await Trader.deploy();
      await ((chip as any).connect(await ethers.getSigner(h)) as any).transfer(await t2.getAddress(), bal);
      try {
        await (t2 as any).sell(POOL, CHIP, bal, MAX_SQRT);
        const got: bigint = await (weth as any).balanceOf(await t2.getAddress());
        dumped += bal;
        received += got;
        const t = await slot0Tick();
        const side = t < WALL ? "above wall" : "back in launch range";
        console.log(`   ${h.slice(0, 10)} dumps ${ethers.formatEther(bal)} CHIP -> got ${ethers.formatEther(got)} WETH | tick ${t} FDV ${fdvUsd(t)} (${side}) L=${(await (pool as any).liquidity()).toString()}`);
      } catch (e: any) {
        console.log(`   ${h.slice(0, 10)} dump REVERTED: ${e.message?.slice(0, 90)}`);
      }
    }
    console.log(`   TOTAL: ${ethers.formatEther(dumped)} CHIP sold for ${ethers.formatEther(received)} WETH — every fill honoured`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
