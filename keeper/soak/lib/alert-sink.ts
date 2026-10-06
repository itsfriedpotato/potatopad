/**
 * SOAK HARNESS ONLY: a loopback HTTPS stand-in for the Telegram Bot API.
 *
 * Audit G-8 (step 3a): a sending crank refuses to start without an alert channel, and G-7 makes a
 * channel that keeps failing turn /healthz red. So the soak needs a channel that works, on loopback,
 * over HTTPS (the keeper refuses any other webhook scheme). The certificate is self-signed for
 * 127.0.0.1 and generated per run; the keeper trusts it through NODE_EXTRA_CA_CERTS only. Every
 * delivered message is counted by alert key and severity, so the report can check "messages per hour
 * <= events + conditions" (G-1).
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

export interface AlertSinkStats { messages: number; byKey: Record<string, number>; bySeverity: Record<string, number>; byHour: Record<string, number>; first: number | null; last: number | null }

export async function startAlertSink(dir: string): Promise<{ url: string; caFile: string; stats(): AlertSinkStats; close(): Promise<void> }> {
  const key = join(dir, "alert-sink-key.pem"), cert = join(dir, "alert-sink-cert.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", key, "-out", cert,
    "-days", "3", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1"], { stdio: "ignore" });
  const s: AlertSinkStats = { messages: 0, byKey: {}, bySeverity: {}, byHour: {}, first: null, last: null };
  const server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { text?: string };
        const msg = JSON.parse(body.text ?? "{}") as { alert?: string; severity?: string };
        const at = Date.now(), hour = new Date(at).toISOString().slice(0, 13);
        s.messages++;
        s.byKey[msg.alert ?? "?"] = (s.byKey[msg.alert ?? "?"] ?? 0) + 1;
        s.bySeverity[msg.severity ?? "?"] = (s.bySeverity[msg.severity ?? "?"] ?? 0) + 1;
        s.byHour[hour] = (s.byHour[hour] ?? 0) + 1;
        s.first ??= at;
        s.last = at;
        res.writeHead(200, { "content-type": "application/json" });
        res.end('{"ok":true,"result":{}}');
      } catch {
        res.writeHead(400, { "content-type": "application/json" });
        res.end('{"ok":false,"error_code":400}');
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `https://127.0.0.1:${port}/botSOAK/sendMessage`,
    caFile: cert,
    stats: () => JSON.parse(JSON.stringify(s)) as AlertSinkStats,
    close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}
