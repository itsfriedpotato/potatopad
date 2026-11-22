/** Constants the setup and the specs share. No imports, so the setup can load it without loading Playwright's test module. */

/** The old token on Arc, the one the tools pin (tools/migrate-checks/src/migration-checks.ts ARC_PINS). */
export const KAIRO = "0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA";

/**
 * The ticker the "wrong-owner" build pins for its old token (VITE_OLD_TOKEN_TICKER). On purpose not the token's real one (KAIRO): the
 * page that can't verify its migration must show this one, which proves the title comes from the build and not from the chain.
 */
export const E2E_PINNED_TICKER = "KPIN";
