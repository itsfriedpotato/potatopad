/// WHAT A USER IS TOLD WHEN AN AUTHORISATION DOES NOT PASS.
///
/// Lifted out of app/api/profile/route.ts when the session route became a second
/// caller of `authorizeAction`. It is in lib rather than exported from that
/// route because two routes now share it, and because the copy below is
/// user-facing text, which this codebase keeps in one place for the same reason
/// ./message.ts keeps the signed string in one place: two spellings of one
/// sentence is the whole bug class.
///
/// Next's generated validator only requires a route module to STRUCTURALLY carry
/// its handlers, so an extra export would in fact have compiled. That is not the
/// argument for moving it; the argument is that a route file is where a request
/// is handled and not where shared vocabulary lives.
///
/// ONE LINE EACH, NONE OF THEM FOLDED TOGETHER, because each sends the reader
/// somewhere different. `not-eoa-signature` is the one that has to be phrased
/// carefully: it is a HINT that this may be a smart-contract wallet and never a
/// verdict on the user's wallet. See the header of ./verify.ts.
import type {Authorization} from "./verify";

export function refusal(auth: Extract<Authorization, {ok: false}>): {
  message: string;
  status: number;
} {
  if (auth.stage === "burn") {
    return {message: "That signature was already used. Try again.", status: 401};
  }
  if (auth.stage === "nonce") {
    switch (auth.reason) {
      case "expired":
        return {message: "That signature expired. Try again.", status: 401};
      case "already-used":
        return {message: "That signature was already used. Try again.", status: 401};
      case "wrong-address":
        return {message: "That signature was issued to another wallet.", status: 401};
      case "not-found":
        return {message: "That signature is no longer valid. Try again.", status: 401};
      default:
        return {message: "Could not check that signature. Try again.", status: 401};
    }
  }
  switch (auth.reason) {
    case "not-eoa-signature":
      return {
        message: "Smart contract wallets cannot sign here yet. Use a key based wallet.",
        status: 401,
      };
    case "no-match":
      return {message: "That signature does not match this wallet.", status: 401};
    case "malformed-signature":
    case "unreadable":
      return {message: "That signature could not be read. Try again.", status: 401};
    default:
      return {message: "That request could not be verified.", status: 400};
  }
}
