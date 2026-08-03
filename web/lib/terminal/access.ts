/**
 * Terminal access rule, shared by the client gate and the server route so the
 * number in the copy can never drift from the number that is enforced.
 *
 * Constants only, no imports: this module is pulled into the CLIENT bundle by
 * TerminalGate. The actual holdings check lives server-side in
 * /api/terminal/access, which reuses the /feedback eligibility engine.
 */

/** Hold at least this much (USD) of qualifying PotatoPad coins to use the terminal. */
export const TERMINAL_MIN_USD = 20;

/** What /api/terminal/access answers with. */
export interface TerminalAccess {
  eligible: boolean;
  /** Current USD value of the wallet's qualifying PotatoPad holdings. */
  usd: number;
  /** The threshold that was applied, so the client never hardcodes it twice. */
  minUsd: number;
}
