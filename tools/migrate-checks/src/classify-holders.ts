/**
 * Sorts the snapshot tool's holder-contracts.csv into what can be measured, so a human can review it: an EIP-7702
 * delegated wallet is 23 bytes of code and is a person, a Safe answers getOwners(), a pool answers token0()/token1().
 * Read-only, at one block.
 *
 *   ARC_RPC_URL=... npx tsx src/classify-holders.ts --block N --holders holder-contracts.csv --token 0x.. --out out.csv
 */
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { formatUnits, getAddress, parseAbi, type Address, type Hex } from "viem";
import { clientOrSkip, fail, waitOutRateLimit, withRetry } from "./lib.js";

const ABI = parseAbi([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function factory() view returns (address)",
  "function getOwners() view returns (address[])",
  "function name() view returns (string)",
  "function symbol() view returns (string)",
]);

async function main() {
  const client = clientOrSkip("classify-holders");
  if (!client) return;
  const { values } = parseArgs({ options: { block: { type: "string" }, holders: { type: "string" }, token: { type: "string" }, out: { type: "string" } } });
  const blockNumber = BigInt(values.block!);
  const token = getAddress(values.token!);
  const rows = readFileSync(values.holders!, "utf8").trim().split("\n").slice(1).map((l) => l.split(","));

  const opt = async <T>(address: Address, functionName: string): Promise<T | undefined> => {
    try {
      return (await waitOutRateLimit(() => client.readContract({ address, abi: ABI, functionName: functionName as never, blockNumber }))) as T;
    } catch {
      return undefined;
    }
  };

  const out: string[] = ["address,balance,kind,codeBytes,detail"];
  const totals = new Map<string, { n: number; sum: bigint }>();
  for (const [raw, balance] of rows) {
    const address = getAddress(raw);
    const code: Hex = (await withRetry(() => client.getCode({ address, blockNumber }))) ?? "0x";
    const bytes = (code.length - 2) / 2;
    let kind = "unclassified contract";
    let detail = "";
    if (bytes === 23 && code.startsWith("0xef0100")) {
      kind = "EIP-7702 wallet";
      detail = `delegate 0x${code.slice(8)}`;
    } else {
      const [t0, t1] = [await opt<Address>(address, "token0"), await opt<Address>(address, "token1")];
      if (t0 && t1) {
        const holdsToken = getAddress(t0) === token || getAddress(t1) === token;
        const factory = await opt<Address>(address, "factory");
        kind = holdsToken ? "POOL OF THIS TOKEN" : "pool of other tokens";
        detail = `${t0} ${t1} factory ${factory ?? "none"}`;
      } else {
        const owners = await opt<readonly Address[]>(address, "getOwners");
        if (owners) {
          kind = "Safe";
          detail = `${owners.length} owners`;
        } else {
          const [name, symbol] = [await opt<string>(address, "name"), await opt<string>(address, "symbol")];
          if (name || symbol) detail = `${name ?? ""} ${symbol ?? ""}`.replaceAll(",", " ").trim();
        }
      }
    }
    out.push(`${address},${balance},${kind},${bytes},${detail}`);
    const t = totals.get(kind) ?? { n: 0, sum: 0n };
    t.n++;
    t.sum += BigInt(balance);
    totals.set(kind, t);
  }
  writeFileSync(values.out!, `${out.join("\n")}\n`);
  for (const [kind, t] of [...totals.entries()].sort((a, b) => (a[1].sum > b[1].sum ? -1 : 1))) {
    console.log(`${kind.padEnd(24)} ${String(t.n).padStart(4)} holders, ${formatUnits(t.sum, 18)} KAIRO`);
  }
}

main().catch(fail);
