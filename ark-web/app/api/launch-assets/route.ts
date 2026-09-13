import {ARGUS_LAUNCH_PORTAL} from "@/lib/arc";
import {discoverAssets, initialDiscovery, quoteApprovedEvent} from "@/lib/launchAssetDiscovery";
import {publicClient} from "@/lib/swap";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
let state = initialDiscovery();
let updated = 0;
let complete = false;
let running: Promise<void> | null = null;
export async function GET() {
  if (Date.now() - updated > (complete ? 30_000 : 2_000)) {
    running ??= (async () => {
      const pc = publicClient(), head = await pc.getBlockNumber();
      const next = await discoverAssets({...state, next: complete ? (state.next > 32n ? state.next - 32n : state.next) : state.next}, head,
        async (fromBlock, toBlock) => (await pc.getLogs({address: ARGUS_LAUNCH_PORTAL, event: quoteApprovedEvent, fromBlock, toBlock})).flatMap(log => log.args.quote ? [log.args.quote] : []));
      state = {next: next.next, addresses: next.addresses}; complete = next.complete; updated = Date.now();
    })().finally(() => {running = null;});
    try {await running;} catch {
      updated = Date.now();
      return Response.json({addresses: state.addresses, complete: false, unavailable: true}, {headers: {"Cache-Control": "no-store"}});
    }
  }
  return Response.json({addresses: state.addresses, complete}, {headers: {"Cache-Control": "no-store"}});
}
