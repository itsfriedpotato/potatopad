/// Manual live probe, not part of `npm test`.
///   ARC_RPC_URL=... npx tsx lib/checks/listings.live.mjs
///
/// Two things it proves that a unit test cannot: the scan decodes real pools off
/// the real chain, and a token that IS on the watchlist survives the whole
/// pipeline (symbol read, sanitise, match) into a loud row.
import {parseAbi} from "viem";

import {newListings, shouldAnnounce} from "./listings.ts";
import {read} from "../rpc.ts";
import {decodeSymbol, matchSymbol} from "../watchlist.ts";

const rows = await newListings(Date.now());
for (const r of rows) {
  console.log(`\n[${r.level}] ${r.label}  ${r.value ?? ""}`);
  console.log(`  ${r.detail}`);
}

console.log(`\n--- second pass, to prove it does not re-announce ---`);
const again = await newListings(Date.now());
for (const r of again) console.log(`[${r.level}] ${r.label}`);

/// Three tokens found on Arc on 2026-09-15 whose symbols match the watchlist.
/// If the matcher ever stops firing on these, the check has gone silently blind
/// and would be indistinguishable from a quiet chain.
const KNOWN = [
  ["CRCL", "0x2ba0f44bdfc17fba30eda9cdbecb908ca45b043b"],
  ["NVDA", "0x6505506540dc99f7366316b10e9cf1a584cbd42a"],
  ["SPY", "0x0c3282e55885bb1e8341f8c36da7b16e4f559993"],
];
const erc20 = parseAbi(["function symbol() view returns (string)"]);

console.log(`\n--- the matcher against real watchlist tokens on Arc ---`);
const now = Date.now();
for (const [expect, address] of KNOWN) {
  const got = await read((c) =>
    c.readContract({address, abi: erc20, functionName: "symbol"})
  );
  const symbol = got.ok ? decodeSymbol(got.value) : null;
  const tickers = matchSymbol(symbol);
  const listing = {
    id: `live:${address}`,
    venue: "v3",
    pair: address,
    token: address,
    symbol,
    tickers,
    blockNumber: 0n,
    ageMinutes: 1,
  };
  const loud = shouldAnnounce(listing, now, now);
  console.log(
    `${address}  symbol=${JSON.stringify(symbol)}  tickers=[${tickers}]  ` +
      `wouldAlert=${loud}  ${tickers.includes(expect) && loud ? "OK" : "MISMATCH"}`
  );
}
