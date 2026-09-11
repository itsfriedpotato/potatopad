import {getAddress} from "viem";

/// Third-party chart pages for an Arc token, one URL builder per site, so a
/// format change is one edit and a test pins each against a known page.
///
/// DexView: https://www.dexview.com/arc/<checksummed token address>, the format
/// the owner gave, and it answers 200 for ARGUS. getAddress both checksums and
/// refuses anything that is not an address, so a malformed route param can
/// never become a link.
export function dexviewUrl(token: string): string {
  return `https://www.dexview.com/arc/${getAddress(token)}`;
}
