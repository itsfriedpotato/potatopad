"""Derive every event a deployed Portal 9 contract can emit from the Solidity sources, without compiling.

Reads `contracts-portal9/src/**/*.sol`: units (contract / abstract contract / interface / library) with their `is`
bases, `event` declarations, `struct` and `enum` definitions, and the `emit` statements in each unit's body. A deployed
contract's events are the `emit`s in its unit and its src ancestors, each resolved to the declaration visible in that
ancestry. Types are canonicalised for topic0: an enum is `uint8`, a struct is a tuple, a contract or interface type is
`address`. Anything it cannot resolve raises (fail closed): a wrong topic would make the scan silently miss events.
"""
import os
import re
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "deploy-config"))
from rpc import keccak256  # noqa: E402  (pure-Python keccak-256, standard library only)

ELEMENTARY = re.compile(r"^(address|bool|string|bytes|bytes([1-9]|[12][0-9]|3[0-2])|u?int(8|16|24|32|40|48|56|64|72|80|88|"
                        r"96|104|112|120|128|136|144|152|160|168|176|184|192|200|208|216|224|232|240|248|256)?)$")


class SolParseError(Exception):
    pass


def strip_comments(src):
    """Remove // and /* */ comments, keeping string literals (and their `//`) intact."""
    out, i, n = [], 0, len(src)
    while i < n:
        c = src[i]
        if c in "\"'":
            j = i + 1
            while j < n and src[j] != c:
                j += 2 if src[j] == "\\" else 1
            out.append(src[i:j + 1])
            i = j + 1
        elif src.startswith("//", i):
            j = src.find("\n", i)
            i = n if j < 0 else j
        elif src.startswith("/*", i):
            j = src.find("*/", i + 2)
            if j < 0:
                raise SolParseError("unterminated block comment")
            out.append(" ")
            i = j + 2
        else:
            out.append(c)
            i += 1
    return "".join(out)


def _match_brace(s, open_idx):
    depth = 0
    for k in range(open_idx, len(s)):
        if s[k] == "{":
            depth += 1
        elif s[k] == "}":
            depth -= 1
            if depth == 0:
                return k
    raise SolParseError("unbalanced braces")


def split_top(s, sep=","):
    """Split on `sep` at bracket depth 0."""
    parts, depth, cur = [], 0, []
    for ch in s:
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth -= 1
        if ch == sep and depth == 0:
            parts.append("".join(cur))
            cur = []
        else:
            cur.append(ch)
    if "".join(cur).strip():
        parts.append("".join(cur))
    return [p.strip() for p in parts]


UNIT_RE = re.compile(r"\b(abstract\s+contract|contract|interface|library)\s+(\w+)\s*(?:is\s+([^{]+?))?\s*\{")
EVENT_RE = re.compile(r"\bevent\s+(\w+)\s*\((.*?)\)\s*(anonymous\s*)?;", re.S)
STRUCT_RE = re.compile(r"\bstruct\s+(\w+)\s*\{(.*?)\}", re.S)
ENUM_RE = re.compile(r"\benum\s+(\w+)\s*\{")
EMIT_RE = re.compile(r"\bemit\s+(\w+)\s*\(")
SELECTOR_RE = re.compile(r"\b(\w+)\.selector\b")
QUALIFIED_SELECTOR_RE = re.compile(r"\b(\w+)\.(\w+)\.selector\b")  # `Unit.Event.selector` (Vesting vault V0)
ASM_LOG_RE = re.compile(r"\blog[0-4]\s*\(")
UDVT_RE = re.compile(r"\btype\s+(\w+)\s+is\s+(\w+)\s*;")


class Unit:
    def __init__(self, name, kind, bases, body, path):
        self.name, self.kind, self.bases, self.body, self.path = name, kind, bases, body, path
        self.events = {}  # name -> list of (raw param string)
        for m in EVENT_RE.finditer(body):
            if m.group(3):
                raise SolParseError(f"{name}: anonymous event {m.group(1)} has no topic0")
            self.events.setdefault(m.group(1), []).append(m.group(2))
        self.structs = {}  # contract-local structs
        self.emits = sorted(set(EMIT_RE.findall(body)))
        # An assembly `logN` emits whatever topic0 it is given; the only idiom in src is `bytes32 sig = Event.selector`.
        self.selectors = sorted(set(SELECTOR_RE.findall(body)))
        # ... or `Unit.Event.selector`: since the V0 size pass ArgusV6LaunchMath logs the Portal's `Launched` with
        # topic0 `IArgusV6Portal.Launched.selector`, an event declared outside the library's own ancestry.
        self.qualified = sorted(set(QUALIFIED_SELECTOR_RE.findall(body)))
        self.asm_logs = len(ASM_LOG_RE.findall(body))


class Sources:
    def __init__(self, src_dir):
        self.src_dir = src_dir
        self.units, self.structs, self.enums, self.udvts = {}, {}, set(), {}
        files = []
        for root, _, names in os.walk(src_dir):
            files += [os.path.join(root, f) for f in names if f.endswith(".sol")]
        if not files:
            raise SolParseError(f"no .sol files under {src_dir}")
        self.files = sorted(files)
        for path in self.files:
            with open(path) as f:
                s = strip_comments(f.read())
            spans = []
            for m in UNIT_RE.finditer(s):
                open_idx = m.end() - 1
                close = _match_brace(s, open_idx)
                spans.append((open_idx, close, m.group(2)))
                bases = [re.sub(r"\(.*", "", b).strip() for b in split_top(m.group(3) or "")]
                if m.group(2) in self.units:
                    raise SolParseError(f"unit {m.group(2)} declared twice")
                self.units[m.group(2)] = Unit(m.group(2), m.group(1), [b for b in bases if b], s[open_idx + 1:close],
                                              os.path.relpath(path, os.path.dirname(src_dir)))
            for m in STRUCT_RE.finditer(s):
                fields = [tuple(x.split()[:2]) for x in (y.strip() for y in m.group(2).split(";")) if x]
                owner = [name for a, b, name in spans if a < m.start() < b]
                if owner:  # contract-local: visible only in that unit and the units inheriting it
                    self.units[owner[0]].structs[m.group(1)] = fields
                    continue
                if m.group(1) in self.structs and self.structs[m.group(1)] != fields:
                    raise SolParseError(f"file-level struct {m.group(1)} defined twice with different fields")
                self.structs[m.group(1)] = fields
            self.enums.update(ENUM_RE.findall(s))
            self.udvts.update(dict(UDVT_RE.findall(s)))

    # ------------------------------------------------------------------ types
    def _struct(self, t, scope):
        for u in scope:
            if t in self.units[u].structs:
                return self.units[u].structs[t]
        return self.structs.get(t)

    def canon(self, t, scope=()):
        """Canonical ABI type string for topic0. `scope`: the units whose contract-local structs are visible."""
        t = t.strip()
        m = re.match(r"^(.*?)((\[\d*\])+)$", t)
        if m:
            return self.canon(m.group(1), scope) + m.group(2)
        t = t.split(".")[-1]  # `Lib.Type` qualified names
        if t == "uint":
            return "uint256"
        if t == "int":
            return "int256"
        if ELEMENTARY.match(t):
            return t
        if t in self.enums:
            return "uint8"
        if t in self.udvts:
            return self.canon(self.udvts[t], scope)
        fields = self._struct(t, scope)
        if fields is not None:
            return "(" + ",".join(self.canon(ft, scope) for ft, _ in fields) + ")"
        if t in self.units and self.units[t].kind != "library":
            return "address"
        raise SolParseError(f"cannot resolve type {t!r}")

    def type_tree(self, t, scope=()):
        """Decoder type: ('elem', canon) | ('array', sub, length|None) | ('tuple', [(name, sub), ...])."""
        t = t.strip()
        m = re.match(r"^(.*)\[(\d*)\]$", t)
        if m:
            return ("array", self.type_tree(m.group(1), scope), int(m.group(2)) if m.group(2) else None)
        base = t.split(".")[-1]
        fields = self._struct(base, scope)
        if fields is not None:
            return ("tuple", [(fn, self.type_tree(ft, scope)) for ft, fn in fields])
        return ("elem", self.canon(base, scope))

    def parse_params(self, raw, scope=()):
        params = []
        for p in split_top(raw):
            if not p:
                continue
            words = p.split()
            indexed = "indexed" in words
            words = [w for w in words if w != "indexed"]
            name = words[1] if len(words) > 1 else f"arg{len(params)}"
            params.append({"name": name, "type": words[0], "indexed": indexed,
                           "canon": self.canon(words[0], scope), "tree": self.type_tree(words[0], scope)})
        return params

    # ------------------------------------------------------------------ contracts
    def ancestry(self, name):
        seen, order = set(), []

        def walk(n):
            if n in seen or n not in self.units:
                return
            seen.add(n)
            order.append(n)
            for b in self.units[n].bases:
                walk(b)
        if name not in self.units:
            raise SolParseError(f"no unit {name} in {self.src_dir}")
        walk(name)
        return order

    def _declaring(self, unit, event):
        """The units of `unit`'s src ancestry that declare `event` (empty when none)."""
        return [u for u in self.ancestry(unit) if event in self.units[u].events]

    def contract_events(self, name, delegates=()):
        """Every event `name` can emit: {event name: {signature, topic0, params, declaredIn}}.

        `delegates`: libraries `name` runs by DELEGATECALL (a linked library's public functions): their logs carry
        `name`'s address, so their events are `name`'s. An assembly `logN` names its topic0 as `Event.selector` (an
        event of the unit's ancestry) or `Unit.Event.selector` (an event declared in another unit's ancestry, resolved
        there)."""
        anc = self.ancestry(name)
        for lib in delegates:
            if lib not in self.units or self.units[lib].kind != "library":
                raise SolParseError(f"{name}: delegate {lib} is not a library in {self.src_dir}")
        units = anc + [u for lib in delegates for u in self.ancestry(lib) if u not in anc]
        declared = {e for u in units for e in self.units[u].events}
        emitted = {e for u in units for e in self.units[u].emits}
        via_asm = {e for u in units for e in self.units[u].selectors if e in declared}
        scope = {}  # event -> the units whose ancestry declares it (the qualified form names one)
        for u in units:
            if not self.units[u].asm_logs:
                continue
            for owner, ev in self.units[u].qualified:
                if owner in self.units and self._declaring(owner, ev):
                    via_asm.add(ev)
                    scope.setdefault(ev, set()).update(self._declaring(owner, ev))
        for u in units:
            if self.units[u].asm_logs and not ({e for e in self.units[u].selectors if e in declared}
                                               | {e for o, e in self.units[u].qualified if e in scope}):
                raise SolParseError(f"{name}: assembly logN with no `Event.selector` to name its topic0 (in {u})")
        emitted = sorted(emitted | via_asm)
        out = {}
        for ev in emitted:
            decls = {(u, raw) for u in units + sorted(scope.get(ev, ())) for raw in self.units[u].events.get(ev, [])}
            sigs = {}
            for u, raw in decls:
                params = self.parse_params(raw, self.ancestry(u))
                sig = f"{ev}(" + ",".join(p["canon"] for p in params) + ")"
                sigs.setdefault(sig, (u, params))
            if not sigs:
                raise SolParseError(f"{name}: emits {ev} but no declaration in its src ancestry {units}")
            if len(sigs) > 1:
                raise SolParseError(f"{name}: {ev} resolves to several signatures {sorted(sigs)}")
            sig, (u, params) = next(iter(sigs.items()))
            out[ev] = {"signature": sig, "topic0": "0x" + keccak256(sig.encode()).hex(), "params": params,
                       "declaredIn": self.units[u].path}
        return out
