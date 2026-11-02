#!/usr/bin/env python3
"""A loopback pacer between a forking anvil and the official Arc host (run D2b).

anvil's --compute-units-per-second is a budget in compute units, not a spacing guarantee, and run D2 slipped to 0.5 s
through it. This forwards one request at a time, at least GAP seconds apart (start to start), so "every request that
reaches the host keeps >= 1 s", including through anvil, holds by construction and the log proves it. The upstream comes
from ARC_RPC_URL only, so anvil's argv holds a loopback URL.

Never changes a refusal into anything else: a status other than 200 is passed back as received, logged, and followed by
a longer wait (Retry-After, or 30 s). The client's User-Agent is forwarded as sent; none is invented.

    ARC_RPC_URL=... python3 rpc_pacer.py <port> <log file>
"""

import http.client
import http.server
import json
import os
import socketserver
import sys
import threading
import time
import urllib.parse

GAP = 1.05
REFUSED_WAIT = 30.0

upstream = urllib.parse.urlsplit(os.environ["ARC_RPC_URL"])
lock = threading.Lock()
next_at = 0.0
log_file = None


def forward(body, user_agent):
    """One request to the host, serialised and paced. Returns (status, body)."""
    global next_at
    with lock:
        wait = next_at - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        started = time.time()
        next_at = time.monotonic() + GAP
        cls = http.client.HTTPSConnection if upstream.scheme == "https" else http.client.HTTPConnection
        conn = cls(upstream.netloc, timeout=120)
        headers = {"Content-Type": "application/json"}
        if user_agent:
            headers["User-Agent"] = user_agent
        path = upstream.path or "/"
        status, data, retry_after = 599, b"", None
        try:
            conn.request("POST", path, body, headers)
            resp = conn.getresponse()
            status, data = resp.status, resp.read()
            retry_after = resp.getheader("Retry-After")
        finally:
            conn.close()
            method = "?"
            try:
                method = json.loads(body).get("method", "?")
            except ValueError:
                pass
            log_file.write(f"{started:.3f}\t{status}\t{method}\n")
            log_file.flush()
        if status != 200:
            next_at = time.monotonic() + max(REFUSED_WAIT, float(retry_after or 0))
        return status, data


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        ua = self.headers.get("User-Agent")
        try:
            parsed = json.loads(body)
            if isinstance(parsed, list):  # a JSON-RPC batch is that many requests: send them one by one
                parts = [json.loads(forward(json.dumps(p).encode(), ua)[1]) for p in parsed]
                status, data = 200, json.dumps(parts).encode()
            else:
                status, data = forward(body, ua)
        except Exception as e:  # the client's retry layer decides; never a silent success
            status, data = 502, json.dumps({"error": type(e).__name__}).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *_):
        pass


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    request_queue_size = 256


if __name__ == "__main__":
    log_file = open(sys.argv[2], "a", encoding="utf-8")
    Server(("127.0.0.1", int(sys.argv[1])), Handler).serve_forever()
