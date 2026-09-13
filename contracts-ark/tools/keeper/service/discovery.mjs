import { readFile } from "node:fs/promises";
import { Rpc } from "../lib/rpc.mjs";
import { discover } from "../lib/discover.mjs";
import { launchId, redact, verifySnapshot } from "./planner.mjs";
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
      ((at) =>
        new Rpc(process.env.ARC_RPC_URL, { blockTag: at, cacheReads: true }));
  }
  async pass() {
    return this.store.withSender(this.c.chainId, "discovery", () =>
      this.runPass(),
    );
  }
  async runPass() {
    if (Number(await this.rpc.send("eth_chainId", [])) !== this.c.chainId)
      throw new Error("Chain mismatch");
    const at =
      (await this.rpc.headBlockNumber()) - BigInt(this.c.confirmations) + 1n;
    const block = await this.rpc.send("eth_getBlockByNumber", [
      "0x" + at.toString(16),
      false,
    ]);
    if (!block?.hash) throw new Error("Confirmed block unavailable");
    const run = await this.store.run(this.c, at);
    try {
      const name = `events:${this.c.chainId}`,
        prior = (
          await this.store.pool.query(
            "SELECT * FROM fee_cursors WHERE name=$1",
            [name],
          )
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
      // Registry state was read at the confirmed head, which may be newer than
      // the bounded event cursor. Validate both anchors before reusing nonces.
      if (state.registryAnchor) {
        const anchor = state.registryAnchor;
        if (at < BigInt(anchor.block))
          throw new Error("Chain head behind registry cache");
        const cached = await this.rpc.send("eth_getBlockByNumber", [
          "0x" + BigInt(anchor.block).toString(16),
          false,
        ]);
        if (!cached?.hash) throw new Error("Registry anchor unavailable");
        if (cached.hash !== anchor.hash) state = {};
      } else if (prior) state = {}; // pre-anchor caches cannot prove their head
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
      const persisted = new Set();
      const persistPage = async (p) => {
        const pending = (p.launches ?? []).filter(
          (l) =>
            l.ok && !persisted.has(launchId(this.c.chainId, p.pad, l.token)),
        );
        if (!pending.length) return;
        await verifySnapshot(this.rpc, at, block.hash);
        for (const l of pending) {
          const id = launchId(this.c.chainId, p.pad, l.token);
          await this.store.launch({
            ...redact(l),
            id,
            pad: p.pad,
            chainId: this.c.chainId,
            discoveredBlock: at,
          });
          persisted.add(id);
        }
      };
      const result = await this.discoverFn(this.rpcFactory(at), seed, state, {
        onPad: persistPage,
        incremental: true,
      });
      await verifySnapshot(this.rpc, at, block.hash);
      for (const p of result.padLaunches) {
        await persistPage(p);
        // Defensive boundary for injected/older discovery adapters as well.
        if (p.ok === false)
          result.problems.push(`pad ${p.pad}: launch reads unavailable`);
        for (const l of p.launches ?? [])
          if (l.ok === false)
            result.problems.push(`pad ${p.pad}: launch read unavailable`);
      }
      // Persist cache and high-water marks together, just as the original keeper.
      state.registryAnchor = { block: String(at), hash: block.hash };
      state.discoveredPads = result.discoveredPads;
      state.launchHighWater = result.launchHighWater ?? {};
      state.deployerHighWater ??= {};
      for (const w of result.walks)
        state.deployerHighWater[w.deployer.toLowerCase()] =
          w.nextNonce ?? w.nonce;
      const cursorBlock = await this.rpc.send("eth_getBlockByNumber", [
        "0x" + through.toString(16),
        false,
      ]);
      if (!cursorBlock?.hash) throw new Error("Event cursor block unavailable");
      await verifySnapshot(this.rpc, at, block.hash);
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
    } catch (e) {
      await this.store.pool.query(
        "UPDATE fee_runs SET ended_at=now(),state='failed' WHERE id=$1",
        [run],
      );
      throw e;
    }
  }
}
