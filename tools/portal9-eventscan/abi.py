"""Minimal ABI codec for event logs (standard library only).

Type trees come from `solevents.Sources.type_tree`: ('elem', canon) | ('array', sub, length|None) | ('tuple', fields).
Values: address -> lowercase 0x hex; bool; int; bytesN -> 0x hex; bytes -> 0x hex; string -> str; array -> list;
tuple -> dict by field name. `encode` exists for the test fixtures; the tests pin it to `cast abi-encode` vectors so a
shared bug in encode and decode cannot pass unnoticed.
"""


def is_dynamic(tree):
    if tree[0] == "elem":
        return tree[1] in ("bytes", "string")
    if tree[0] == "array":
        return tree[2] is None or is_dynamic(tree[1])
    return any(is_dynamic(t) for _, t in tree[1])


def head_size(tree):
    if is_dynamic(tree):
        return 32
    if tree[0] == "array":
        return tree[2] * head_size(tree[1])
    if tree[0] == "tuple":
        return sum(head_size(t) for _, t in tree[1])
    return 32


def _word(data, off):
    if off + 32 > len(data):
        raise ValueError("ABI data too short")
    return int.from_bytes(data[off:off + 32], "big")


def _elem(canon, data, off):
    w = data[off:off + 32]
    if len(w) < 32:
        raise ValueError("ABI data too short")
    v = int.from_bytes(w, "big")
    if canon == "address":
        return "0x" + w[12:].hex()
    if canon == "bool":
        return v != 0
    if canon.startswith("uint"):
        return v
    if canon.startswith("int"):
        return v - (1 << 256) if v >> 255 else v  # ABI sign-extends every intN to 256 bits
    if canon.startswith("bytes"):
        return "0x" + w[:int(canon[5:])].hex()
    raise ValueError(f"unsupported type {canon}")


def _decode(tree, data, base, off):
    """Decode the value whose head is at `base + off`; offsets of dynamic parts are relative to `base`."""
    if is_dynamic(tree):
        start = base + _word(data, base + off)
        return _decode_at(tree, data, start)
    return _decode_at(tree, data, base + off)


def _decode_at(tree, data, start):
    kind = tree[0]
    if kind == "elem":
        if tree[1] in ("bytes", "string"):
            n = _word(data, start)
            raw = data[start + 32:start + 32 + n]
            if len(raw) < n:
                raise ValueError("ABI data too short")
            return raw.decode() if tree[1] == "string" else "0x" + raw.hex()
        return _elem(tree[1], data, start)
    if kind == "array":
        sub, n = tree[1], tree[2]
        if n is None:
            n = _word(data, start)
            start += 32
        return [_decode(sub, data, start, i * head_size(sub)) for i in range(n)]
    out, off = {}, 0
    for name, sub in tree[1]:
        out[name] = _decode(sub, data, start, off)
        off += head_size(sub)
    return out


def decode(trees, data: bytes):
    """Decode a tuple of top-level values (a log's data section)."""
    vals, off = [], 0
    for t in trees:
        vals.append(_decode(t, data, 0, off))
        off += head_size(t)
    return vals


def decode_topic(tree, topic_hex):
    """An indexed parameter: value types decode from the word; dynamic or composite ones are a hash."""
    if tree[0] == "elem" and tree[1] not in ("bytes", "string"):
        return _elem(tree[1], bytes.fromhex(topic_hex[2:]), 0)
    return topic_hex


# ---------------------------------------------------------------- encode (fixtures)
def _enc_elem(canon, v):
    if canon == "address":
        return bytes(12) + bytes.fromhex(v[2:].rjust(40, "0"))
    if canon == "bool":
        return (1 if v else 0).to_bytes(32, "big")
    if canon.startswith("uint"):
        return int(v).to_bytes(32, "big")
    if canon.startswith("int"):
        return (int(v) % (1 << 256)).to_bytes(32, "big")
    if canon.startswith("bytes"):
        b = bytes.fromhex(v[2:]) if isinstance(v, str) else v
        return b.ljust(32, b"\0")
    raise ValueError(canon)


def _enc(tree, v):
    kind = tree[0]
    if kind == "elem":
        if tree[1] in ("bytes", "string"):
            b = v.encode() if tree[1] == "string" else bytes.fromhex(v[2:])
            return len(b).to_bytes(32, "big") + b.ljust((len(b) + 31) // 32 * 32, b"\0")
        return _enc_elem(tree[1], v)
    if kind == "array":
        body = _enc_seq([tree[1]] * len(v), v)
        return (len(v).to_bytes(32, "big") if tree[2] is None else b"") + body
    return _enc_seq([t for _, t in tree[1]], [v[n] for n, _ in tree[1]])


def _enc_seq(trees, vals):
    heads, tails = [], []
    hs = sum(head_size(t) for t in trees)
    for t, v in zip(trees, vals):
        if is_dynamic(t):
            heads.append((hs + sum(len(x) for x in tails)).to_bytes(32, "big"))
            tails.append(_enc(t, v))
        else:
            heads.append(_enc(t, v))
    return b"".join(heads) + b"".join(tails)


def encode(trees, vals):
    return _enc_seq(trees, vals)


def encode_topic(tree, v):
    return "0x" + _enc_elem(tree[1], v).hex()
