import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import type { Store } from "../store/index.ts";
import { health, status } from "./status.ts";

export function apiServer(store: Store, token: string, required?: string[]) {
  if (token.length < 24) throw new Error("API bearer must contain at least 24 characters");
  const expected = Buffer.from(`Bearer ${token}`);
  return createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    const supplied = Buffer.from(req.headers.authorization ?? "");
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      res.writeHead(401); res.end(JSON.stringify({ error: "unauthorized" })); return;
    }
    if (req.method !== "GET" || !["/healthz", "/status"].includes(req.url ?? "")) {
      res.writeHead(404); res.end(JSON.stringify({ error: "not found" })); return;
    }
    try {
      // Run B13 item 7: /healthz reads heartbeats and runtime markers only (health); /status adds the bounded journal figures.
      if (req.url === "/healthz") {
        const result = health(store, required);
        res.writeHead(result.healthy ? 200 : 503);
        res.end(JSON.stringify({ healthy: result.healthy, unhealthy: result.unhealthy, heartbeat: result.heartbeat }));
        return;
      }
      res.writeHead(200);
      res.end(JSON.stringify(status(store, required)));
    } catch {
      res.writeHead(503); res.end(JSON.stringify({ error: "state unavailable" }));
    }
  });
}
