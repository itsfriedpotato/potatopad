/// Turning swap machinery into sentences and figures a person can act on.
///
/// Pure, and deliberately not in a component: both trade panels need every
/// function here, and a copy in each is a copy that drifts. Kept out of
/// lib/swap.ts because that file is the money path and this one is presentation
/// - nothing here decides an amount, a floor or a recipient.

import {formatUnits} from "viem";

/// Precision that follows the magnitude, because a fixed one is wrong at both
/// ends.
///
/// Arc pools price tokens across nine orders of magnitude - a buy can return
/// 35,651.5317 of one and 0.0000042 of another. The panels used a flat six
/// decimals, which is four digits of noise on the first and, on a token priced
/// near 1e-9, prints a fill of "0" for a trade that filled fine. So: enough
/// digits to tell two amounts apart, and never more.
export function showAdaptive(value: bigint, decimals: number): string {
  const n = Number(formatUnits(value, decimals));
  const max = n >= 1000 ? 0 : n >= 1 ? 2 : n >= 0.001 ? 4 : 8;
  return n.toLocaleString("en-US", {maximumFractionDigits: max});
}

/// The same precision, but TRUNCATED, for any line that states what somebody
/// holds.
///
/// `showAdaptive` goes through `toLocaleString`, which rounds half-up, and its
/// top tier keeps no decimals at all. So a balance of 1234.56 USDC renders as
/// "1,235" - more money than the account has. A reader who then types 1235 gets
/// "Not enough balance" from the exact bigint path, which is a visible
/// self-contradiction on the one line that states someone's money.
///
/// The truncation is done on the BIGINT, before any float is involved, so it is
/// exact rather than nearly exact. A displayed balance can then only ever
/// understate, which is the only direction that is safe here.
export function showHeld(value: bigint, decimals: number): string {
  const n = Number(formatUnits(value, decimals));
  const max = n >= 1000 ? 0 : n >= 1 ? 2 : n >= 0.001 ? 4 : 8;
  const scale = 10n ** BigInt(Math.max(0, decimals - max));
  const truncated = (value / scale) * scale;
  return Number(formatUnits(truncated, decimals)).toLocaleString("en-US", {
    maximumFractionDigits: max,
  });
}

/// A wallet error, said in words a person can act on.
///
/// What both panels did before this was `msg.split("\n")[0].slice(0, 160)`,
/// which for the most ordinary action in the whole flow - deciding not to trade
/// - printed "User rejected the request. Details: User rejected the request.
/// Version: viem@2.x" in red under the button. That tells a user something has
/// gone wrong when nothing has.
///
/// So the cases with a known cause get a plain sentence, and everything else
/// falls through to the library's first line, truncated. The fallback is
/// deliberate: an unrecognised failure must still say SOMETHING specific,
/// because "Transaction failed" with no detail is the error that wastes the
/// most time.
///
/// Returns null for a cancellation, which is not an error and must leave no red
/// text behind at all.
export function readableError(e: unknown): string | null {
  /*
   * Wallets reject with PLAIN OBJECTS, not Errors.
   *
   * EIP-1193 providers throw `{code, message, data}`, which is not an Error and
   * does not stringify usefully: `String({code: 4001, ...})` is
   * "[object Object]", and `e instanceof Error ? e.message : ...` - which is
   * what both panels ran - produced exactly that under the swap button. Every
   * field that might carry a sentence is gathered before anything is matched.
   */
  const obj = (e ?? {}) as {
    message?: unknown;
    shortMessage?: unknown;
    details?: unknown;
    reason?: unknown;
    data?: {message?: unknown};
    code?: unknown;
  };
  const pieces = [obj.shortMessage, obj.message, obj.details, obj.reason, obj.data?.message].filter(
    (v): v is string => typeof v === "string" && v.length > 0
  );
  const raw = pieces.join(" ") || (typeof e === "string" ? e : "");
  const code = obj.code;

  // EIP-1193 4001, plus every phrasing wallets actually use for it.
  if (code === 4001 || /user rejected|user denied|rejected the request|action_rejected/i.test(raw)) {
    return null;
  }
  if (/insufficient funds|exceeds balance/i.test(raw)) {
    return "Not enough USDC to cover the swap and its gas. On Arc, gas is paid in USDC.";
  }
  if (/chain|network/i.test(raw) && /mismatch|switch|unsupported|does not match/i.test(raw)) {
    return "Your wallet is on a different network. Switch it to Arc and try again.";
  }
  if (/Too little received|slippage|amountOutMinimum|STF|IIA/i.test(raw)) {
    return "The price moved while this was being sent, so the swap reverted rather than filling worse than the floor. Try again.";
  }
  if (/PreGraduationPoolTransfer/i.test(raw)) {
    // Ours, not the sibling site's: an Argus token reverts every transfer touching
    // its pool until the Portal graduates it. Naming it beats "the chain
    // rejected that: reverted", which reads as a broken token.
    return "This token has not graduated yet, so its pool rejects every transfer. Trading opens when the Portal graduates it.";
  }
  if (/nonce/i.test(raw)) {
    return "Your wallet sent a transaction out of order. Reset its account history, or wait for the pending one to confirm.";
  }
  if (/timeout|timed out/i.test(raw)) {
    return "The transaction was sent but we stopped waiting for it. Check your wallet before sending another.";
  }
  /*
   * The wallet's OWN RPC failing, which viem and MetaMask both dress up as a
   * revert. Seen in the wild on the sibling chain: a wallet configured for Arc
   * against an endpoint that answered "We are not able to process your request"
   * to eth_getBlockByNumber, surfacing as `The contract function "approve"
   * reverted` - actively misleading, since the call never reached the chain.
   * Matched BEFORE the generic revert branch so it cannot be swallowed by it.
   */
  if (code === -32602 || /EIP-1559|Invalid transaction params/i.test(raw)) {
    return "Your wallet rejected the transaction's fee settings. Reload the page and try again; if it persists, re-add the Arc network in your wallet.";
  }
  if (
    code === -32603 ||
    code === -32002 ||
    /not able to process your request|internal json-rpc|eth_getBlockByNumber|eth_estimateGas/i.test(
      raw
    ) ||
    /*
     * 🔴 THE WALLET'S TRANSPORT FAILING, WHICH ARRIVES WEARING THE WORD
     * "reverted" AND SO MUST BE CAUGHT ABOVE THAT BRANCH.
     *
     * Reported from MetaMask on iOS, verbatim:
     *   The contract function "approve" reverted with the following reason:
     *   RPC 0x13b2 Custom eth_gasPrice: Error Domain=NSURLErrorDomain Code=-1003
     *
     * Nothing reverted. `NSURLErrorDomain` is Apple's networking domain and
     * -1003 is kCFURLErrorCannotFindHost: the wallet could not RESOLVE its own
     * Arc endpoint to ask for a gas price, so the call never reached a chain.
     * `0x13b2` is 5042, which is Arc, so even the chain id in the message is
     * ours and reads as though we rejected them.
     *
     * `eth_gasPrice` is added to the method list for the same reason
     * `eth_getBlockByNumber` already is: a wallet builds a transaction from
     * several reads and ANY of them failing surfaces this way. Matching the
     * method rather than the carrier error is what makes this robust, because
     * the carrier differs per platform - NSURLErrorDomain on iOS, a bare
     * "Failed to fetch" on desktop, "Requested resource not available" from
     * some gateways - while the method name is always there.
     */
    /eth_gasPrice|NSURLErrorDomain|Requested resource not available|cannot find host|Failed to fetch|NetworkError|ERR_NAME_NOT_RESOLVED/i.test(
      raw
    )
  ) {
    // The code is checked NUMERICALLY. Testing "-32603" against the message text
    // never matches - wallets put it in `code` - so every one of these would
    // fall through to the revert branch and be reported as a contract fault.
    return "Your wallet's own Arc network connection is failing, so it could not build the transaction. Nothing was sent. In your wallet's network settings, change the RPC URL for Arc to a working one and try again.";
  }
  if (/reverted/i.test(raw)) {
    /*
     * Surface the CONTRACT'S reason, not a guess about it. viem puts the decoded
     * revert reason in `shortMessage` and the surrounding detail in
     * `metaMessages`; whichever exists is the truth about this failure. An error
     * message that confidently names the wrong cause is worse than one that
     * admits it does not know, because it sends someone off to fix something
     * that was never broken.
     */
    const reason =
      (e as {shortMessage?: string})?.shortMessage ??
      (e as {metaMessages?: string[]})?.metaMessages?.[0] ??
      "";
    const cleaned = reason.replace(/\s+/g, " ").trim();
    return cleaned
      ? `The chain rejected that: ${cleaned.slice(0, 140)}`
      : "The chain rejected that transaction and nothing moved.";
  }
  if (/returned no data|0x"\)/i.test(raw)) {
    // Almost always a read aimed at the wrong chain: an eth_call to an address
    // holding no code returns "0x". Naming the likely cause beats repeating
    // viem's phrasing, which reads as a contract fault when it is a network
    // selection.
    return "That read came back empty, which usually means your wallet is not on Arc. Switch it to Arc and try again.";
  }
  if (/endpoint returned HTML|rate limited|out of capacity|quota/i.test(raw)) {
    // lib/rpc.ts throws the first of these by name when an upstream under load
    // answers with an error page instead of JSON.
    return "We could not reach Arc just now, so nothing was sent. Try again in a moment.";
  }
  const first = (e instanceof Error ? e.message : String(e)).split(/\r?\n/)[0].trim();
  return first.slice(0, 160) || "The swap did not go through.";
}
