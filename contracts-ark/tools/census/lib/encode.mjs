/**
 * ZERO-ARGUMENT CALLDATA.
 *
 * 🔴 WHY THIS FILE EXISTS. The first cut of the on-chain probe sent the bare
 * 4-byte selector and read a revert as "the contract does not have this
 * function". Against the real `0x3600` USDC that reported `balanceOf(address)`,
 * `transfer(address,uint256)` and `allowance(address,address)` as ABSENT - on
 * an ERC-20 view whose entire purpose is to answer them. The call was reverting
 * in the ABI decoder before it ever reached a dispatcher.
 *
 * A malformed probe returning a negative is the failure this whole engagement
 * keeps re-finding, and it was caught here only because the wrong answer
 * happened to be about a function everybody knows exists. So: every probe is
 * now a well-formed call with zeroed arguments, and the shape is derived from
 * the signature rather than assumed.
 *
 * A zero argument can still make a real function revert - `ownerOf(0)` on an
 * unminted id, for one - which is why an answer is treated as proof of presence
 * and a revert is never treated as proof of absence on its own.
 */

/** Split a signature's argument list, respecting nested tuples. */
function splitArgs(argStr) {
    const out = [];
    let depth = 0;
    let cur = "";
    for (const ch of argStr) {
        if (ch === "(") depth++;
        if (ch === ")") depth--;
        if (ch === "," && depth === 0) {
            out.push(cur.trim());
            cur = "";
        } else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
}

const ZERO_WORD = "0".repeat(64);

/** Head/tail encoding for one zeroed argument. Returns {head, tail}. */
function encodeZero(type) {
    // dynamic array or bytes/string -> pointer in head, length 0 in tail
    if (type.endsWith("[]") || type === "bytes" || type === "string") {
        return {dynamic: true, tail: ZERO_WORD};
    }
    // fixed-size array T[k]
    const fixed = /^(.*)\[(\d+)\]$/.exec(type);
    if (fixed) {
        const inner = encodeZero(fixed[1]);
        if (inner.dynamic) return {dynamic: true, tail: ZERO_WORD};
        return {dynamic: false, head: inner.head.repeat(Number(fixed[2]))};
    }
    // tuple
    if (type.startsWith("(")) {
        const members = splitArgs(type.slice(1, -1));
        const encoded = members.map(encodeZero);
        if (encoded.some((e) => e.dynamic)) return {dynamic: true, tail: ZERO_WORD};
        return {dynamic: false, head: encoded.map((e) => e.head).join("")};
    }
    // every value type zeroes to one word
    return {dynamic: false, head: ZERO_WORD};
}

/**
 * Calldata for `sig` with every argument zeroed.
 * @param {string} selector  "0x1234abcd"
 * @param {string} sig       "transfer(address,uint256)"
 */
export function zeroCalldata(selector, sig) {
    const open = sig.indexOf("(");
    const argStr = sig.slice(open + 1, sig.lastIndexOf(")"));
    if (!argStr.trim()) return selector;

    const types = splitArgs(argStr);
    const parts = types.map(encodeZero);

    let headLen = 0;
    for (const p of parts) headLen += p.dynamic ? 32 : p.head.length / 2;

    let head = "";
    let tail = "";
    for (const p of parts) {
        if (p.dynamic) {
            head += (headLen + tail.length / 2).toString(16).padStart(64, "0");
            tail += p.tail;
        } else {
            head += p.head;
        }
    }
    return selector + head + tail;
}
