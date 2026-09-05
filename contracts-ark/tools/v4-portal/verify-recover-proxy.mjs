#!/usr/bin/env node
// VERIFICATION INSTRUMENT (verify/v4-portal). THE INVERSE OF trip-proxy.mjs.
//
// `trip-proxy.mjs` is healthy first and breaks later. That fault shape is
// caught by the canary, because the canary runs LAST in every forge invocation
// the harness makes (measured: forge orders suites by file path, and
// `test/fork/V4PortalMutationCanary.t.sol` sorts after every subject suite).
//
// This proxy is broken FIRST and recovers: it returns HTTP 429 for the first
// REJECT_N requests and forwards faithfully after that. A fault of that shape
// lands on the SUBJECT suite and is gone by the time the canary runs, so the
// canary is GREEN beside a RED subject - which the harness scores as KILLED.
//
// AMENDED BY THE CLOSING PASS. `mutate.mjs` now samples the canary on BOTH
// sides of the subject, so the window has to be aimed at the subject's own
// bracket rather than at everything before the control. Warm, the harness's
// request sequence per mutant is: 1-2 baseline subject, 3-4 baseline canary,
// 5-6 PRE-control, 7-8 subject, 9-10 POST-control. `5-22` therefore lands on
// the pre-control and the harness reports it; `7-24` lands strictly inside the
// bracket and the false kill returns behind two green controls. Both measured.
//
//   node verify-recover-proxy.mjs <port> [rejectFirstN] [logfile]
import http from 'node:http';
import {appendFileSync, writeFileSync} from 'node:fs';

const PORT = Number(process.argv[2] || 8702);
// `rejectFirstN`, or a window `from-to` (1-based, inclusive) so the fault can be
// aimed at ONE forge invocation inside a harness run that makes several.
const SPEC = String(process.argv[3] || '8');
const [FROM, TO] = SPEC.includes('-')
  ? SPEC.split('-').map(Number)
  : [1, Number(SPEC)];
const LOG = process.argv[4] || null;
const UPSTREAM = process.env.TRIP_UPSTREAM || 'https://rpc.arc-scan.org';

if (LOG) writeFileSync(LOG, '');
let n = 0, rejected = 0, forwarded = 0, firstAt = null;

const server = http.createServer((req, res) => {
  if (req.method === 'GET') {
    res.writeHead(200, {'content-type': 'application/json'});
    res.end(JSON.stringify({n, rejected, forwarded}));
    return;
  }
  const chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', async () => {
    if (firstAt === null) firstAt = Date.now();
    n++;
    const body = Buffer.concat(chunks);
    let method = '?';
    try { const j = JSON.parse(body.toString()); method = (Array.isArray(j) ? j[0] : j).method; } catch {}
    const reject = n >= FROM && n <= TO;
    if (LOG) appendFileSync(LOG, `${n}\t${Date.now() - firstAt}\t${reject ? '429' : 'fwd'}\t${method}\n`);
    if (reject) {
      rejected++;
      res.writeHead(429, {'content-type': 'application/json'});
      res.end(JSON.stringify({error: 'rate limited (verify-recover-proxy)'}));
      return;
    }
    try {
      const up = await fetch(UPSTREAM, {method: 'POST', headers: {'content-type': 'application/json'}, body});
      const text = await up.text();
      forwarded++;
      res.writeHead(up.status, {'content-type': 'application/json'});
      res.end(text);
    } catch (e) {
      res.writeHead(502, {'content-type': 'application/json'});
      res.end(JSON.stringify({error: String(e)}));
    }
  });
});
const bye = () => { console.error(`verify-recover-proxy: n=${n} rejected=${rejected} forwarded=${forwarded}`); process.exit(0); };
process.on('SIGTERM', bye); process.on('SIGINT', bye);
server.listen(PORT, '127.0.0.1', () =>
  console.error(`verify-recover-proxy on 127.0.0.1:${PORT} -> ${UPSTREAM}; 429 for requests ${FROM}..${TO}, healthy otherwise`));
