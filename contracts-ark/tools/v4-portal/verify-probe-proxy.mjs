#!/usr/bin/env node
// VERIFICATION INSTRUMENT (verify/v4-portal). A JSON-RPC proxy that COUNTS and
// can trip on a REQUEST COUNT rather than on a wall clock, so a fault can be
// aimed at a specific phase of a forge run deterministically instead of by
// racing a timer.
//
//   node verify-probe-proxy.mjs <port> [tripAfterRequests] [logfile]
//
// tripAfterRequests = 0 (default) never trips - pure counter.
// Every request is appended to <logfile> as `<n>\t<ms since first>\t<method>\t<params0>`.
import http from 'node:http';
import {appendFileSync, writeFileSync} from 'node:fs';

const PORT = Number(process.argv[2] || 8701);
const TRIP_AFTER_N = Number(process.argv[3] || 0);
const LOG = process.argv[4] || null;
const UPSTREAM = process.env.TRIP_UPSTREAM || 'https://rpc.arc-scan.org';

if (LOG) writeFileSync(LOG, '');
let n = 0, firstAt = null, tripped = 0;

const server = http.createServer((req, res) => {
  if (req.method === 'GET') {           // control plane: /count, /reset
    if (req.url === '/reset') { n = 0; firstAt = null; tripped = 0; }
    res.writeHead(200, {'content-type': 'application/json'});
    res.end(JSON.stringify({n, tripped}));
    return;
  }
  const chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', async () => {
    if (firstAt === null) firstAt = Date.now();
    n++;
    const body = Buffer.concat(chunks);
    let method = '?', p0 = '';
    try {
      const j = JSON.parse(body.toString());
      const one = Array.isArray(j) ? j[0] : j;
      method = (Array.isArray(j) ? `batch[${j.length}]:` : '') + one.method;
      p0 = JSON.stringify(one.params?.[0] ?? '').slice(0, 60);
    } catch {}
    if (LOG) appendFileSync(LOG, `${n}\t${Date.now() - firstAt}\t${method}\t${p0}\n`);
    if (TRIP_AFTER_N > 0 && n > TRIP_AFTER_N) {
      tripped++;
      res.writeHead(429, {'content-type': 'application/json'});
      res.end(JSON.stringify({error: 'rate limited (verify-probe-proxy)'}));
      return;
    }
    try {
      const up = await fetch(UPSTREAM, {method: 'POST', headers: {'content-type': 'application/json'}, body});
      const text = await up.text();
      res.writeHead(up.status, {'content-type': 'application/json'});
      res.end(text);
    } catch (e) {
      res.writeHead(502, {'content-type': 'application/json'});
      res.end(JSON.stringify({error: String(e)}));
    }
  });
});
const bye = () => { console.error(`verify-probe-proxy: requests=${n} tripped=${tripped}`); process.exit(0); };
process.on('SIGTERM', bye); process.on('SIGINT', bye);
server.listen(PORT, '127.0.0.1', () =>
  console.error(`verify-probe-proxy on 127.0.0.1:${PORT} -> ${UPSTREAM}; trip after ${TRIP_AFTER_N || 'never'} requests`));
