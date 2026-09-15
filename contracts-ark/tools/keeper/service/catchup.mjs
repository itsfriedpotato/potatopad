/** Read-only, bounded history preparation; candidates never authorize payments. */
import { readTokenParts } from "../lib/discover.mjs";
import { holderHistory, collectionHistory } from "../lib/history.mjs";

export function registryPopulation(report) {
  const result = report?.passes?.[0]?.result;
  if (!/^0x[0-9a-f]{64}$/i.test(report?.hash ?? "") || !/^\d+$/.test(String(report.block)) || !result ||
      !Array.isArray(result.padLaunches) || !result.padLaunches.length ||
      !Array.isArray(result.problems) || result.problems.length)
    throw Error("Complete cold discovery evidence required");
  const launches = [];
  const tokens = new Set();
  for (const pad of result.padLaunches) {
    if (!pad.ok || !Number.isSafeInteger(pad.tokenCount) || pad.tokenCount < 0 ||
        !Array.isArray(pad.launches) || pad.launches.length !== pad.tokenCount)
      throw Error("Incomplete registry population");
    const indices = new Set();
    for (const l of pad.launches) {
      if (!l.ok || !/^0x[0-9a-f]{40}$/i.test(l.token) ||
          !/^0x[0-9a-f]{40}$/i.test(l.locker) ||
          /^0x0{40}$/i.test(l.token) || /^0x0{40}$/i.test(l.locker) ||
          !["v3", "v4", "v4hooked"].includes(l.kind) ||
          !Number.isSafeInteger(l.index) || l.index < 0 || l.index >= pad.tokenCount ||
          indices.has(l.index) || tokens.has(l.token.toLowerCase()))
        throw Error("Invalid or duplicate launch identity");
      indices.add(l.index);
      tokens.add(l.token.toLowerCase());
      launches.push(l);
    }
  }
  if (!launches.length) throw Error("Empty population cannot qualify a workload");
  return launches;
}

export async function catchupRound(rpc, launches, at, state, {
  checkpoint, shouldStop = () => false, offset = 0, onProgress,
  metadata = readTokenParts, holders = holderHistory, collection = collectionHistory,
} = {}) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= launches.length)
    throw Error("Invalid catch-up offset");
  const out = { population: launches.length, examined: 0, complete: 0, incomplete: 0, unavailable: 0, nextOffset: offset };
  for (let n = 0; n < launches.length; n++) {
    if (shouldStop()) break;
    const i = (offset + n) % launches.length, l = launches[i];
    try {
      // Refreshed on each round; a cached registry label never proves no tracker.
      const parts = await metadata(rpc, l.kind, l.token, { feePlanning: true });
      if (parts.readProblems?.length) throw Error("Tracker metadata unavailable");
      const key = l.kind === "v3" ? "tokenTracker" : "tracker";
      if (!(key in parts)) throw Error("Missing tracker observation");
      const tracker = parts[key];
      if (tracker !== null && !/^0x[0-9a-f]{40}$/i.test(tracker))
        throw Error("Malformed tracker observation");
      let done = true;
      if (tracker && !/^0x0{40}$/i.test(tracker)) {
        const h = await holders(rpc, l.token, at, state, { bounded: true, checkpoint });
        if (!h.ok && h.scannedTo === undefined) throw Error("History unavailable");
        done = h.ok;
      }
      await collection(rpc, l.locker, at, state, { checkpoint });
      if (done) out.complete++; else out.incomplete++;
    } catch {
      out.unavailable++;
    }
    out.examined++;
    out.nextOffset = (i + 1) % launches.length;
    if (onProgress) await onProgress(out.nextOffset);
  }
  out.completePopulation = out.examined === launches.length &&
    out.complete === launches.length && out.unavailable === 0;
  return out;
}
