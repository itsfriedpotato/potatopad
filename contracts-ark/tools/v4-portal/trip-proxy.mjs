#!/usr/bin/env node
// F1 REPRODUCTION INSTRUMENT.
//
// A JSON-RPC proxy that forwards faithfully to the real Arc endpoint for
// TRIP_AFTER_MS after its FIRST request, and returns HTTP 429 for everything
// after that. This is the environment fault the audit used to defeat the
// mutation harness's baseline gate: the gate is a single point in time, so a
// fault that arrives after it turns every fork suite's setUp() into a failure,
// which the harness scores as a KILL.
//
// Usage: node trip-proxy.mjs [port] [tripAfterMs]
import http from 'node:http';

const PORT = Number(process.argv[2] || 8599);
const TRIP_AFTER_MS = Number(process.argv[3] || 6000);
const UPSTREAM = process.env.TRIP_UPSTREAM || 'https://rpc.arc-scan.org';

let firstAt = null;
let forwarded = 0, tripped = 0;

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', async () => {
    if (firstAt === null) firstAt = Date.now();
    const age = Date.now() - firstAt;
    if (age > TRIP_AFTER_MS) {
      tripped++;
      res.writeHead(429, {'content-type': 'application/json'});
      res.end(JSON.stringify({error: 'rate limited (trip-proxy)'}));
      return;
    }
    const body = Buffer.concat(chunks);
    try {
      const up = await fetch(UPSTREAM, {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body,
      });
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

process.on('SIGTERM', () => {
  console.error(`trip-proxy: forwarded=${forwarded} tripped=${tripped}`);
  process.exit(0);
});
process.on('SIGINT', () => {
  console.error(`trip-proxy: forwarded=${forwarded} tripped=${tripped}`);
  process.exit(0);
});

server.listen(PORT, '127.0.0.1', () => {
  console.error(`trip-proxy on 127.0.0.1:${PORT} -> ${UPSTREAM}, trips ${TRIP_AFTER_MS}ms after first request`);
});
