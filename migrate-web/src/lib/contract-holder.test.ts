import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { decodeAbiParameters, getAddress, encodeAbiParameters, keccak256, parseAbiParameters, toFunctionSelector, type Address, type Hex } from "viem";
import { hashPair, proofVerifies, standardRoot } from "@tools/open-check-lib.js";
import * as ch from "./contract-holder";

const MIGRATION = "0x1111111111111111111111111111111111111111" as Address;
const KAIRO = "0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA" as Address;
const SAFE_HOLDER = "0x0dbd33291b0bc85e75465d0d7f261b4cf758bcf0" as Address;
const OTHER = "0x2222222222222222222222222222222222222222" as Address;

test("R9-16: an address with code that isn't an EIP-7702 delegation is a contract holder", () => {
  expect(ch.holderKind(undefined)).toBe("key-held");
  expect(ch.holderKind("0x")).toBe("key-held");
  // EIP-7702: 0xef0100 || 20-byte delegate, 23 bytes. Still key-held.
  expect(ch.holderKind(`0xef0100${"ab".repeat(20)}`)).toBe("eip-7702");
  expect(ch.holderKind(`0xEF0100${"AB".repeat(20)}`)).toBe("eip-7702");
  // The same prefix at another length is ordinary code.
  expect(ch.holderKind(`0xef0100${"ab".repeat(21)}`)).toBe("contract");
  // A Safe proxy's runtime starts 0x6080...
  expect(ch.holderKind("0x608060405273ffffffffffffffffffffffffffffffffffffffff600054167fa619486e")).toBe("contract");
  expect(ch.isContractHolder("0x6080")).toBe(true);
  expect(ch.isContractHolder(`0xef0100${"00".repeat(20)}`)).toBe(false);
  expect(ch.isContractHolder("0x")).toBe(false);
});

test("R9-16: the panel's leaf, proof and the exact approve and deposit calls (to, value 0, data)", () => {
  const entries = [
    { address: SAFE_HOLDER, balance: 290_940_000_000_000_000_000n },
    { address: OTHER, balance: 5n * 10n ** 18n },
  ];
  const root = standardRoot(entries);
  // Independent anchors: OpenZeppelin's standard leaf is keccak256(keccak256(abi.encode(address, uint256))), and a two-leaf proof is
  // the other leaf.
  const leafOf = (a: Address, b: bigint) => keccak256(keccak256(encodeAbiParameters(parseAbiParameters("address,uint256"), [a, b])));
  const proof = [leafOf(OTHER, entries[1].balance)];
  expect(hashPair(leafOf(SAFE_HOLDER, entries[0].balance), proof[0])).toBe(root);

  const amount = 100n * 10n ** 18n;
  const c = ch.contractHolderCalls({ migration: MIGRATION, oldToken: KAIRO, holder: SAFE_HOLDER, snapshotBalance: entries[0].balance, proof, amount });
  expect(c.holder).toBe(getAddress(SAFE_HOLDER));
  expect(c.leaf).toBe(leafOf(SAFE_HOLDER, entries[0].balance));
  expect(proofVerifies(root, c.leaf, c.proof)).toBe(true);

  // approve(address,uint256) is 0x095ea7b3, to the old token, value 0, for exactly the amount.
  expect(c.approve.to).toBe(KAIRO);
  expect(c.approve.value).toBe(0n);
  expect(c.approve.data.slice(0, 10)).toBe("0x095ea7b3");
  expect(decodeAbiParameters(parseAbiParameters("address,uint256"), `0x${c.approve.data.slice(10)}` as Hex)).toEqual([MIGRATION, amount]);

  // deposit(uint256,uint256,bytes32[]) to the migration, value 0, with the snapshot balance and proof.
  expect(c.deposit.to).toBe(MIGRATION);
  expect(c.deposit.value).toBe(0n);
  expect(c.deposit.data.slice(0, 10)).toBe(toFunctionSelector("deposit(uint256,uint256,bytes32[])"));
  expect(decodeAbiParameters(parseAbiParameters("uint256,uint256,bytes32[]"), `0x${c.deposit.data.slice(10)}` as Hex)).toEqual([amount, entries[0].balance, proof]);
});

test("R9-16: an amount the contract would refuse is refused", () => {
  const base = { migration: MIGRATION, oldToken: KAIRO, holder: SAFE_HOLDER, snapshotBalance: 10n, proof: [] as Hex[] };
  expect(() => ch.contractHolderCalls({ ...base, amount: 0n })).toThrow(/positive/);
  expect(() => ch.contractHolderCalls({ ...base, amount: 11n })).toThrow(/more than/);
  expect(() => ch.contractHolderCalls({ ...base, amount: 4n, alreadyDeposited: 7n })).toThrow(/more than/);
  expect(ch.contractHolderCalls({ ...base, amount: 3n, alreadyDeposited: 7n }).amount).toBe(3n);
});

test("R9-16: the contract-holder warning says to move KAIRO to a key-held address before the snapshot", () => {
  expect(ch.CONTRACT_HOLDER_WARNING).toMatch(/move it to a key-held address/);
  expect(ch.CONTRACT_HOLDER_WARNING).toMatch(/before the snapshot/);
  expect(ch.CONTRACT_HOLDER_WARNING).toMatch(/Safe.*ERC-4337/);
});

test("M1.10 audit round 2 (M-1): once the snapshot block is set, the page says not to move the tokens, and never to move them before a snapshot already taken", () => {
  const after = ch.contractHolderWarning(31_926_000n, "KAIRO");
  expect(after).toMatch(/snapshot was taken at block 31926000/);
  expect(after).toMatch(/Do not move KAIRO/);
  expect(after).not.toMatch(/move it to a key-held address/);
  expect(after).not.toMatch(/before the snapshot/);
  // Round 3 M-1: Created (snapshotBlock still 0 on chain) is after the snapshot too.
  const created = ch.contractHolderWarning(0n, "KAIRO");
  expect(created).toMatch(/already been taken/);
  expect(created).toMatch(/Do not move KAIRO/);
  expect(created).not.toMatch(/move it to a key-held address|before the snapshot/);
});

test("M1.10b audit round 4 (M-1): the PRD's step 4 announcement, made after the snapshot, never says to move KAIRO before the snapshot", () => {
  // R10-28: the newest PRD, whatever its version, not v2.0 by name.
  const dir = join(dirname(fileURLToPath(import.meta.url)), "../../../docs/migrate");
  const versions = readdirSync(dir).filter((f) => /^ARGUS_MIGRATE_PRD_FINAL_v\d+\.\d+_\d{4}-\d{2}-\d{2}\.md$/.test(f)).map((f) => ({ f, v: f.match(/_v(\d+)\.(\d+)_/)!.slice(1).map(Number) }));
  versions.sort((x, y) => x.v[0] - y.v[0] || x.v[1] - y.v[1]);
  expect(versions.length).toBeGreaterThan(1);
  const prd = readFileSync(join(dir, versions[versions.length - 1].f), "utf8");
  const start = prd.indexOf("\n4. **Announce:**");
  const end = prd.indexOf("\n5-6. ", start);
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  const step4 = prd.slice(start, end);
  const r916 = step4.split("\n").filter((l) => l.includes("R9-16"));
  expect(r916.length).toBe(1);
  expect(r916[0]).not.toMatch(/before the snapshot|move its KAIRO to a key-held/);
  expect(r916[0]).toMatch(/must not move its KAIRO away from the address that held it at the snapshot block/);
});
