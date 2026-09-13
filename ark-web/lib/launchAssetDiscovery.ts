import {parseAbiItem, type Address} from "viem";
import {INITIAL_LAUNCH_ASSETS, savedAssetAddresses} from "./launchAssets";
// Display rollout boundary: begin with USDC/ARGUS, discover later approvals.
// Older approved assets remain importable by address. This is not an admission rule.
export const ASSET_DISCOVERY_START = 20_537_336n;
export const quoteApprovedEvent = parseAbiItem("event QuoteApproved(address indexed quote)");
export type DiscoveryState = {next: bigint; addresses: Address[]};
export function initialDiscovery(): DiscoveryState {
  return {next: ASSET_DISCOVERY_START, addresses: INITIAL_LAUNCH_ASSETS.map(a => a.address)};
}
export async function discoverAssets(state: DiscoveryState, head: bigint, logs: (from: bigint, to: bigint) => Promise<readonly Address[]>) {
  let next = state.next, addresses = [...state.addresses];
  // Bounded work per request; the client resumes partial scans. Advance only
  // after a successful read. Approval is checked independently before selection.
  for (let i = 0; i < 8 && next <= head; i++) {
    const end = next + 9_999n < head ? next + 9_999n : head;
    addresses = [...new Set([...addresses, ...savedAssetAddresses(await logs(next, end), 512)].map(a => a.toLowerCase() as Address))];
    next = end + 1n;
  }
  return {next, addresses, complete: next > head};
}
