import type { WalletSnapshot } from "../api/status.ts";

const UNIT = 10n ** 18n;
export interface Topup { to: string; value: bigint }
export interface GasInventory { hub: string; balances: WalletSnapshot[]; hubReserveWei: bigint; maxFeeWei: bigint }

/** Arc native gas is 18-decimal USDC. This policy is not a generic native-token USD oracle. */
export function topups(inventory: GasInventory): Topup[] {
  if (inventory.hubReserveWei < 0n || inventory.maxFeeWei < 0n) throw new Error("negative gas reserve");
  const addresses = inventory.balances.map(w => w.address.toLowerCase());
  if (new Set(addresses).size !== addresses.length) throw new Error("duplicate gas wallet");
  const hub = inventory.balances.find(w => w.address.toLowerCase() === inventory.hub.toLowerCase());
  if (!hub || hub.role !== "hub" || hub.balanceWei === null) return [];
  let available = BigInt(hub.balanceWei) - inventory.hubReserveWei;
  const out: Topup[] = [];
  // Lowest balances first. Missing RPC balances are unknown, never interpreted as zero.
  const eligible = inventory.balances.filter(w => w.role !== "hub" && w.balanceWei !== null)
    .sort((a, b) => BigInt(a.balanceWei!) < BigInt(b.balanceWei!) ? -1 : 1);
  for (const wallet of eligible) {
    const balance = BigInt(wallet.balanceWei!);
    const threshold = (wallet.role === "holder" ? 20n : 8n) * UNIT;
    const target = (wallet.role === "holder" ? 35n : 20n) * UNIT;
    if (balance < 0n) throw new Error("negative wallet balance");
    if (balance >= threshold) continue;
    const value = target - balance;
    if (available < value + inventory.maxFeeWei) continue;
    out.push({ to: wallet.address, value });
    available -= value + inventory.maxFeeWei;
  }
  return out;
}

/** Queued work belongs to targets, never to an underfunded lane. */
export function fundedWallets(wallets: WalletSnapshot[], role: "crank" | "holder") {
  return wallets.filter(w => w.role === role && w.balanceWei !== null && BigInt(w.balanceWei) >= BigInt(w.gasFloorWei)).map(w => w.address);
}
