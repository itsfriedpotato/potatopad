import { readFile } from "node:fs/promises";
import { Rpc } from "../lib/rpc.mjs";
import { discover } from "../lib/discover.mjs";
import { launchId, redact } from "./planner.mjs";
/** Independent polling/event discovery plus registry reconciliation. Event data
 * is a hint only: existing version-aware on-chain readers authenticate launches.
 * Unknown ABIs and read failures remain run problems, never absent launches. */
export class Discovery {
  constructor(store, c, { rpc, discoverFn = discover, seed, rpcFactory } = {}) {
    this.store = store;
    this.c = c;
    this.rpc = rpc ?? new Rpc(process.env.ARC_RPC_URL);
    this.discoverFn = discoverFn;
    this.seed = seed;
    this.rpcFactory =
      rpcFactory ??
      ((at) => new Rpc(process.env.ARC_RPC_URL, { blockTag: at }));
  }
  async pass() {
    if (Number(await this.rpc.send("eth_chainId", [])) !== this.c.chainId)
      throw new Error("Chain mismatch");
    const at =
      (await this.rpc.headBlockNumber()) - BigInt(this.c.confirmations) + 1n;
    const block = await this.rpc.send("eth_getBlockByNumber", [
      "0x" + at.toString(16),
      false,
    ]);
    if (!block?.hash) throw new Error("Confirmed block unavailable");
    const name = `events:${this.c.chainId}`,
      prior = (
        await this.store.pool.query("SELECT * FROM fee_cursors WHERE name=$1", [
          name,
        ])
      ).rows[0];
    let state = prior?.state ?? {},
      from = prior ? BigInt(prior.block_number) + 1n : at;
    if (prior && at < BigInt(prior.block_number))
      throw new Error("Chain head behind discovery cursor");
    if (prior) {
      const old = await this.rpc.send("eth_getBlockByNumber", [
        "0x" + BigInt(prior.block_number).toString(16),
        false,
      ]);
      if (!old?.hash) throw new Error("Cursor unavailable");
      if (old.hash !== prior.block_hash) {
        state = {};
        from = at;
      }
    }
    const seed =
      this.seed ??
      JSON.parse(
        await readFile(new URL("../pads.json", import.meta.url), "utf8"),
      );
    const known = [
      ...new Set(
        [...seed.pads, ...Object.keys(state.discoveredPads ?? {})].map((x) =>
          x.toLowerCase(),
        ),
      ),
    ];
    let events = 0;
    // Bounded catch-up; do not claim the cursor reached the head if it did not.
    const through = at < from + 4999n ? at : from + 4999n;
    for (const address of known)
      if (from <= through) {
        const logs = await this.rpc.getLogsPaged({ address }, from, through);
        events += logs.length;
      }
    const result = await this.discoverFn(this.rpcFactory(at), seed, state);
    const run = await this.store.run(this.c, at);
    for (const p of result.padLaunches)
      for (const l of p.launches ?? [])
        if (l.ok)
          await this.store.launch({
            ...redact(l),
            id: launchId(this.c.chainId, p.pad, l.token),
            pad: p.pad,
            chainId: this.c.chainId,
            discoveredBlock: at,
          });
    // Persist cache and high-water marks together, just as the original keeper.
    state.discoveredPads = result.discoveredPads;
    state.deployerHighWater ??= {};
    for (const w of result.walks)
      state.deployerHighWater[w.deployer.toLowerCase()] = w.nonce;
    const cursorBlock = await this.rpc.send("eth_getBlockByNumber", [
      "0x" + through.toString(16),
      false,
    ]);
    if (!cursorBlock?.hash) throw new Error("Event cursor block unavailable");
    await this.store.tx(async (db) => {
      await db.query(
        "INSERT INTO fee_cursors(name,block_number,block_hash,state) VALUES($1,$2,$3,$4) ON CONFLICT(name) DO UPDATE SET block_number=EXCLUDED.block_number,block_hash=EXCLUDED.block_hash,state=EXCLUDED.state,updated_at=now()",
        [name, String(through), cursorBlock.hash, redact(state)],
      );
      await db.query(
        "UPDATE fee_runs SET ended_at=now(),state=$2,report=$3 WHERE id=$1",
        [
          run,
          result.problems.length ? "incomplete" : "complete",
          redact({
            role: "discovery",
            events,
            eventThrough: String(through),
            head: String(at),
            problems: result.problems,
          }),
        ],
      );
    });
    return result.problems.length ? "incomplete" : "complete";
  }
}
