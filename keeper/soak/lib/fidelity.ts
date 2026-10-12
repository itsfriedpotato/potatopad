/**
 * SOAK HARNESS ONLY. Every function and event of the Portal 9 ABI the keeper speaks (the committed keeper/abi/p9
 * plus the hand-written deltas of src/modules/p9/abi-delta.ts, until the regeneration window re-vendors abi/p9)
 * that a soak mock implements must have the same selector, inputs and outputs. A mock that drifted from the ABI
 * would make the soak measure a keeper talking to a contract that does not exist.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { toFunctionSelector, toEventSelector } from "viem";
import type { Abi, AbiFunction, AbiEvent, AbiParameter } from "viem";
import { abis } from "../../src/modules/p9/abi.ts";
import type { Contract } from "../../src/modules/p9/abi.ts";

const here = dirname(fileURLToPath(import.meta.url));
export const ARTIFACT = JSON.parse(readFileSync(join(here, "../artifacts/SoakMocks.json"), "utf8")) as { contracts: Record<string, { abi: Abi; bytecode: `0x${string}` }> };
const p9 = (name: string) => abis[name as Contract];

/** mock contract -> the ArgusV6 contracts whose surface it stands in for. */
export const STANDS_IN_FOR: Record<string, string[]> = {
  SoakPortal: ["Portal"], SoakExecutor: ["LaneExecutor"], SoakEscrow: ["Escrow"], SoakToken: ["Token"],
  SoakRouter: ["FeeRouter"], SoakDesk: ["TakeoverDesk"], SoakRegistry: ["CreatorRegistry", "QuoteRegistry", "LineControl"], SoakHook: ["TaxHook"],
};

const shape = (p: readonly AbiParameter[]): string => p.map(x => "components" in x && x.components ? `(${shape(x.components)})${x.type.slice(5)}` : x.type).join(",");
const indexed = (p: readonly AbiParameter[]) => p.map(x => (x as { indexed?: boolean }).indexed ? "i" : "-").join("");

export function fidelity(): { checked: number; mismatches: string[]; implemented: Record<string, string[]> } {
  const mismatches: string[] = [], implemented: Record<string, string[]> = {};
  let checked = 0;
  for (const [mock, targets] of Object.entries(STANDS_IN_FOR)) {
    const mockAbi = ARTIFACT.contracts[mock]!.abi;
    for (const target of targets) {
      const real = p9(target);
      for (const item of mockAbi) {
        if (item.type !== "function" && item.type !== "event") continue;
        const same = real.filter(r => r.type === item.type && r.name === item.name);
        if (!same.length) continue;
        checked++;
        (implemented[target] ??= []).push(item.name);
        if (item.type === "function") {
          const f = item as AbiFunction;
          const match = (same as AbiFunction[]).find(r => toFunctionSelector(r) === toFunctionSelector(f));
          if (!match) mismatches.push(`${mock}.${f.name}: selector differs from ArgusV6${target}`);
          else if (shape(match.outputs) !== shape(f.outputs)) mismatches.push(`${mock}.${f.name}: outputs (${shape(f.outputs)}) != ArgusV6${target} (${shape(match.outputs)})`);
        } else {
          const e = item as AbiEvent, r = (same as AbiEvent[])[0]!;
          if (toEventSelector(e) !== toEventSelector(r) || indexed(e.inputs) !== indexed(r.inputs)) mismatches.push(`${mock}.${e.name}: event differs from ArgusV6${target}`);
        }
      }
    }
  }
  return { checked, mismatches, implemented };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const r = fidelity();
  console.log(JSON.stringify(r, null, 1));
  if (r.mismatches.length) process.exit(1);
}
