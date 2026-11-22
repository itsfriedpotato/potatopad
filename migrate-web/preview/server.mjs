// The sample-data preview's server: static files from one folder, index.html for every client route, on the PORT the host gives.
// No dependency, no setting but PORT, no secret. It serves the preview build only (dist-preview/, from `npm run build:preview`):
// it refuses to start on a folder whose index.html is not the preview's.
//
//   node preview/server.mjs [folder]      default folder: dist-preview beside this file's parent
//
// Every answer tells search engines to stay away and forbids the page any request at all (connect-src 'none'): the preview draws
// sample data and must never reach a chain or a wallet service.
import { createServer } from "node:http";
import { readFileSync, statSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const root = resolve(process.argv[2] ?? join(here, "..", "dist-preview"));
const port = Number(process.env.PORT ?? 8080);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT is not a port number");

const index = readFileSync(join(root, "index.html"));
if (!/<meta name="robots" content="noindex/.test(index.toString("utf8")) || !/PREVIEW/.test(index.toString("utf8"))) {
  throw new Error("this folder does not hold the preview build: its index.html has no noindex tag or no PREVIEW title");
}

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'none'",
  "frame-src 'self'",
  "frame-ancestors 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const COMMON = {
  "x-robots-tag": "noindex, nofollow, noarchive",
  "content-security-policy": CSP,
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

function send(res, head, status, type, body, cache) {
  res.writeHead(status, { ...COMMON, "content-type": type, "content-length": body.length, "cache-control": cache });
  res.end(head ? undefined : body);
}

/** The file a path names inside the folder, or null: nothing outside it, no folder, no dot file. */
function fileFor(path) {
  const full = normalize(join(root, path));
  if (full !== root && !full.startsWith(root + sep)) return null;
  if (path.split("/").some((part) => part.startsWith("."))) return null;
  try {
    return statSync(full).isFile() ? full : null;
  } catch {
    return null;
  }
}

const server = createServer((req, res) => {
  const head = req.method === "HEAD";
  if (req.method !== "GET" && !head) return send(res, false, 405, TYPES[".txt"], Buffer.from("method not allowed\n"), "no-store");
  let path;
  try {
    path = decodeURIComponent(new URL(req.url ?? "/", "http://preview.invalid").pathname);
  } catch {
    return send(res, head, 400, TYPES[".txt"], Buffer.from("bad request\n"), "no-store");
  }
  if (path.includes("\0") || path.includes("\\")) return send(res, head, 400, TYPES[".txt"], Buffer.from("bad request\n"), "no-store");
  if (path === "/robots.txt") return send(res, head, 200, TYPES[".txt"], Buffer.from("User-agent: *\nDisallow: /\n"), "no-store");
  if (path === "/healthz") return send(res, head, 200, TYPES[".txt"], Buffer.from("ok\n"), "no-store");
  const file = path === "/" || path === "/index.html" ? null : fileFor(path);
  if (file) {
    const hashed = path.startsWith("/assets/");
    return send(res, head, 200, TYPES[extname(file).toLowerCase()] ?? "application/octet-stream", readFileSync(file), hashed ? "public, max-age=31536000, immutable" : "no-cache");
  }
  // A missing file with an extension is a missing file. Anything else is a client route: the page itself decides what it shows.
  if (extname(path) !== "") return send(res, head, 404, TYPES[".txt"], Buffer.from("not found\n"), "no-store");
  return send(res, head, 200, TYPES[".html"], index, "no-cache");
});

server.listen(port, "0.0.0.0", () => console.log(`argus-migrate preview: serving ${root} on port ${port}`));
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => server.close(() => process.exit(0)));
