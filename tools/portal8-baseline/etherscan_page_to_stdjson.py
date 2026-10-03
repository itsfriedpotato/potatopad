#!/usr/bin/env python3
"""Rebuild a solc standard-JSON input from an arc.etherscan.io verified-contract page, for contracts
Sourcify does not hold (Portal 8: ArgusKeeperForwarder). The page embeds every source file as
a JS object (editor_contractJsonData) that includes the verifier's settings.json.
Read-only (one HTTPS GET).

Usage: etherscan_page_to_stdjson.py <address> <ContractName> <out.std.json> [page.html]
"""
import html, json, re, sys, urllib.request

addr, name, out = sys.argv[1:4]
if len(sys.argv) > 4:
    page = open(sys.argv[4], encoding="utf-8", errors="replace").read()
else:
    req = urllib.request.Request(f"https://arc.etherscan.io/address/{addr}#code", headers={"User-Agent": "Mozilla/5.0"})
    page = urllib.request.urlopen(req, timeout=60).read().decode("utf-8", "replace")

text = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", page)))
ver = re.search(r"Compiler Version v?(\d+\.\d+\.\d+\+commit\.[0-9a-f]+)", text).group(1)
match_kind = "Exact Match" if "Exact Match" in text else ("Similar Match" if "Similar Match" in text else "unknown")
# The page carries the verifier's own input as a JS string:
# {"language", "sources": {"<path>": {"content"}, ..., "settings.json": {"content": "<settings JSON>"}}}.
# That is the authoritative source and settings; nothing below is inferred from page prose.
m = re.search(r"var editor_contractJsonData = '(.*?)'\s*\n\s*var editor_activeFile", page, re.S)
if not m:
    sys.exit("editor_contractJsonData not found on page")
# JS-only escapes (\` and \') are not valid JSON; drop their backslash, pairwise so "\\" survives intact.
js = re.sub(r"\\(.)", lambda e: e.group(1) if e.group(1) in "`'" else e.group(0), m.group(1), flags=re.S)
blob = json.loads(json.loads('"' + js + '"', strict=False), strict=False)
srcs = blob["sources"]
settings = json.loads(srcs.pop("settings.json")["content"])
settings.setdefault("libraries", {})
std = {"language": blob.get("language", "Solidity"), "sources": {k: {"content": v["content"]} for k, v in srcs.items()},
       "settings": settings}
files = list(std["sources"])
json.dump(std, open(out, "w"), indent=1, sort_keys=True)
target = next(c for c in files if c.endswith(f"/{name}.sol") or c == f"{name}.sol")
print(json.dumps({"compiler": ver, "fullyQualifiedName": f"{target}:{name}", "files": len(files),
                  "etherscanMatch": match_kind, "settings": {k: v for k, v in std["settings"].items() if k != "outputSelection"}}, sort_keys=True))
