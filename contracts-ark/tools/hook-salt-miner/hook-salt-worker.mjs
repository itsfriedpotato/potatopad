/**
 * The miner as a Web Worker. Browser only - `node:` is not imported anywhere in
 * this file's dependency graph.
 *
 *   const w = new Worker("/hook-salt-worker.mjs", {type: "module"});
 *   w.postMessage({portal, creator, initCodeHash});
 *   w.onmessage = (e) => {
 *     if (e.data.type === "progress") setTries(e.data.tries);
 *     if (e.data.type === "done")     setSalt(e.data.hookSalt);
 *     if (e.data.type === "error")    show(e.data.message);
 *   };
 *
 * 🔴 A WORKER IS NOT OPTIONAL. Measured over 500 mines on an M-series Mac:
 * median 72 ms, p99 515 ms, worst 829 ms, and the tail is geometric and
 * therefore unbounded - about one launch in a hundred takes more than five
 * times the mean. On a phone every one of those numbers is several times
 * larger. Run on the main thread this freezes the tab, and it freezes it for a
 * length of time that cannot be bounded in advance. See §6 of
 * `contracts-ark/HOOK_SALT_MINING.md`.
 *
 * `progressEvery` is set so a progress message arrives roughly every 25 ms at
 * the measured 163k tries/s, which is often enough for a spinner and rare
 * enough that postMessage is not the bottleneck.
 */
import {mineHookSalt} from "./hook-salt-miner.mjs";

self.onmessage = (event) => {
  const {portal, creator, initCodeHash, start, maxTries} = event.data ?? {};
  try {
    const result = mineHookSalt(
      {portal, creator, initCodeHash},
      {
        start,
        maxTries,
        progressEvery: 4096,
        onProgress: ({tries, ms}) => self.postMessage({type: "progress", tries, ms}),
      },
    );
    // 🔴 The caller MUST still put this to `predictHook` on chain before it goes
    // anywhere near `launch()`. This worker computed it; only the Portal can
    // confirm it.
    self.postMessage({type: "done", ...result, confirmedOnChain: false});
  } catch (e) {
    self.postMessage({type: "error", message: e.message});
  }
};
