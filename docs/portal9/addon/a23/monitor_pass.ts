// Run A23 rehearsal (B), LOCAL ANVIL ONLY. One real pass of the keeper's monitor (keeper ca2af9d2, its own code, read from
// KEEPER_ROOT and not edited) over the line's real QuoteRegistry and real routes: the admitted-quote stream, addonPass, and the
// route check for each admitted non-USD quote. Keeper run B18 could not do this: it had no line on its fork.
//   KEEPER_ROOT=... node monitor_pass.ts RPC LINE_PREDICTED ADDON_PREDICTED DATABASE DEPLOY_BLOCK FEEDS LABEL
// Prints one JSON line: head, timestamp, the firing `p9:addon*` and `p9:quote-unpriced*` alerts, /status's add-on reads.
import { readFileSync } from 'node:fs';
const K = process.env.KEEPER_ROOT;
if (!K) throw Error('KEEPER_ROOT required');
const { LocalAnvil, rehearsalPool, REHEARSAL_KEEPER } = await import(`${K}/scripts/rehearse-p9.ts`);
const { createP9Runtime } = await import(`${K}/src/modules/p9/runtime.ts`);
const { createP9MonitorRuntime } = await import(`${K}/src/modules/p9/monitor-runtime.ts`);
const { Store } = await import(`${K}/src/core/store/index.ts`);
const [rpc, linePath, addonPath, database, deployBlock, feeds, label] = process.argv.slice(2);
if (!rpc || !linePath || !addonPath || !database || !deployBlock || !feeds || !label) throw Error('usage: RPC LINE ADDON DB DEPLOY_BLOCK FEEDS LABEL');
const pred = JSON.parse(readFileSync(linePath, 'utf8')), add = JSON.parse(readFileSync(addonPath, 'utf8')), line = pred.line;
const recorder = add.contracts.ArgusV6V4PriceRecorder.address, feed = add.contracts.ArgusV6SafePriceFeed.address;
const local = new LocalAnvil(rpc, undefined, 900_000);
await local.guard();
const store = Store.open(database), pool = rehearsalPool(local, { timeoutMs: 600_000, deadlineMs: 1_200_000 });
await pool.start();
const lc = (s: string) => s.toLowerCase();
const params = { portal: pred.portal.address, executor: line.LaneExecutor, router: line.FeeRouter, creatorRegistry: line.CreatorRegistry, desk: line.TakeoverDesk, lineControl: line.LineControl, quoteRegistry: line.QuoteRegistry, deploymentBlock: deployBlock, floorRaw: { '0x3600000000000000000000000000000000000000': '1' },
    addon: { recorder, keeper: REHEARSAL_KEEPER, feeds: feeds.split(',') } };
const runtime = createP9Runtime({ rpc: pool, store, params, wallets: [REHEARSAL_KEEPER], maxGas: 3_000_000n });
const readers = { [lc(add.contracts.ArgusV6V4RecordedTwapReader.address)]: { mode: 'recorded', recorder }, [lc(add.contracts.ArgusV6SafePriceReader.address)]: { mode: 'safe', feed } };
const monitor = createP9MonitorRuntime(runtime.module, { identityClaims: line.IdentityClaims, deploymentBlock: deployBlock, identityLargeRaw: {}, routerPendingRaw: {}, maxTxAgeMs: 1000, maxPassAgeMs: 1000, identityPollMs: 10000, identityHeadLookbackBlocks: '10', readers, priceFactories: [] }).monitor;
const block = BigInt(await pool.blockNumber()), header = await runtime.module.header(block);
const now = Date.now(), errors: string[] = [];
await monitor.quotes(block, now);
await monitor.addon(block, now);
for (const q of monitor.admittedQuotes()) {
    if (q.isUsd || q.kind !== 0) continue;
    try { await monitor.prices(q.quote, block, now); await monitor.twapGuard(q.quote, block, now); }
    catch (e) { errors.push(`${q.quote}: ${String(e).slice(0, 200)}`); }
}
const firing = store.db.all("SELECT key,severity,state,payload FROM alerts WHERE state='firing' AND (key LIKE 'p9:addon%' OR key LIKE 'p9:quote-unpriced%' OR key LIKE 'p9:twap%' OR key LIKE 'p9:monitor-error%') ORDER BY key") as { key: string; severity: string; payload: string }[];
const pick = (o: any) => ({ ageS: o.ageS, routed: o.routed, priceUsd: o.priceUsd, bandLo: o.bandLo, bandHi: o.bandHi, reason: o.reason, secondsLeft: o.secondsLeft, cleared: o.cleared });
console.log(JSON.stringify({ label, block: block.toString(), timestamp: Number(BigInt(header.timestamp)), admitted: monitor.admittedQuotes().map((q: { quote: string }) => q.quote), firing: firing.map(a => ({ key: a.key, severity: a.severity, ...pick(JSON.parse(a.payload ?? '{}')) })), errors }));
store.close();
process.exit(0);
