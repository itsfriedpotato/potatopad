#!/usr/bin/env python3
"""A loopback pacer between a forking anvil and the official Arc host (run D2b).

anvil's --compute-units-per-second is a budget in compute units, not a spacing guarantee, and run D2 slipped to 0.5 s
through it. This forwards one request at a time, at least GAP seconds apart (start to start), so "every request that
reaches the host keeps >= 1 s", including through anvil, holds by construction and the log proves it. The upstream comes
from ARC_RPC_URL only, so anvil's argv holds a loopback URL.

Never changes a refusal into anything else: a status other than 200 is passed back as received, logged, and followed by
a longer wait (Retry-After, or 30 s). The client's User-Agent is forwarded as sent; none is invented.

Run D3: the host answers about one account read in a few hundred at an old block with `-32014 internal error`, and anvil
passes that up as a failed step. An internal error is no refusal and rpc.py already backs off on it, so here it is resent
after a doubling wait (2 s, up to INTERNAL_RETRIES times), each resend paced and logged (`internal-retry`); the last answer
goes back as received.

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

GAP = max(1.05, float(os.environ.get("RPC_PACER_GAP_S", "1.05")))  # run A23: wider when the host answers 429s; never under 1 s
REFUSED_WAIT = 30.0
INTERNAL_RETRIES = 6
INTERNAL_CODES = (-32603, -32014)

upstream = urllib.parse.urlsplit(os.environ["ARC_RPC_URL"])
lock = threading.Lock()
next_at = 0.0
log_file = None


def internal_error(status, data):
    if status != 200:
        return False
    try:
        err = json.loads(data).get("error")
    except ValueError:
        return False
    return isinstance(err, dict) and err.get("code") in INTERNAL_CODES and "internal error" in str(err.get("message"))


def forward(body, user_agent):
    """One request, resent with a doubling wait while the host answers an internal error."""
    wait = 2.0
    for attempt in range(INTERNAL_RETRIES + 1):
        status, data = forward_once(body, user_agent, "internal-retry" if attempt else None)
        if attempt == INTERNAL_RETRIES or not internal_error(status, data):
            return status, data
        time.sleep(wait)
        wait *= 2


def forward_once(body, user_agent, note=None):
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
            shown = f"\t{body[:80]!r}" if status not in (200, 429) else ""  # run A23: a refusal the method cannot name
            log_file.write(f"{started:.3f}\t{status}\t{method}" + (f"\t{note}" if note else "") + shown + "\n")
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
