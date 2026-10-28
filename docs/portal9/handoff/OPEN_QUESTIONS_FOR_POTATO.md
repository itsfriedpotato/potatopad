# Portal 9: open technical questions for Potato

## What this file is

This file lists the questions that are still open in the Portal 9 repository **and** need a code or technical-design
answer from Potato's team. It covers the site port into `arguspad`, Potato's indexer, the integration points with
off-chain services, the configuration values the code reads where a technical choice is involved, and the keeper.

**Since 2026-10-28 (run A18, session (am-14)):** the hand-off tag is **`portal9-audit-2026-10-28`** on `portal9/audit-final-1`
(keeper `1a29cae1`, site spec `f7618e8d`, spec v2.32; `contracts-portal9/src` and every deploy artefact unchanged since run
A17; `tools/deploy-config` and `script/` changed by run A18: the post-deploy venue path for Aero's `0x7F83`, the official
host's limits; its commit: `git rev-parse portal9-audit-2026-10-28^{}`). Before it: **since 2026-10-27 (run A17, session (am-13)):** the hand-off tag is **`portal9-audit-2026-10-27`** on
`portal9/audit-final-1` (keeper `portal9/audit-final-1-keeper` `1a29cae1` (run B14), site spec `portal9/audit-final-1-site`
`f7618e8d`, spec v2.32; `contracts-portal9/src` identical to `portal9-audit-2026-10-19`'s; `script/`, `tools/deploy-config`
and `tools/portal9-broadcast` changed by run A17: GBPA out at deploy, EURC on its v3 pool alone; its commit: `git rev-parse
portal9-audit-2026-10-27^{}`). Before it: **since 2026-10-26 (run A14, session (am-11)):** the hand-off tag is **`portal9-audit-2026-10-26`** on
`portal9/audit-final-1` (keeper `portal9/audit-final-1-keeper` `14a9c77d` (run B12), site spec `portal9/audit-final-1-site`
`f7618e8d`, spec v2.32; `contracts-portal9/src` identical to `portal9-audit-2026-10-19`'s, `tools/deploy-config` changed again
by run A14, the preflight's `--safe-nonce`, AF-202; its commit: `git rev-parse portal9-audit-2026-10-26^{}`); the heads are
listed in `PORTAL9_SCOPE_AND_HANDOFF.md` at the top. Before it: **since 2026-10-25 (run A13, session (am-10)):** the hand-off tag is **`portal9-audit-2026-10-25`** on
`portal9/audit-final-1` (keeper `portal9/audit-final-1-keeper` `14a9c77d` (run B12), site spec `portal9/audit-final-1-site`
`f7618e8d`, spec v2.32; `contracts-portal9/src` identical to `portal9-audit-2026-10-19`'s, `script/` and `tools/deploy-config`
changed by runs A12 and A13); the heads are listed in `PORTAL9_SCOPE_AND_HANDOFF.md` at the top. Before it: **since 2026-10-21 (run A8, session (am-6); re-made by run A9, session (am-7)):** the hand-off tag is **`portal9-audit-2026-10-21`** on
`portal9/audit-final-1` (keeper `portal9/audit-final-1-keeper` `379218e2` (run B9), site spec `portal9/audit-final-1-site`
`f7618e8d`, spec v2.32); the heads are listed in `PORTAL9_SCOPE_AND_HANDOFF.md` at the top. Before it, the audited code was the tag `portal9-audit-2026-10-14` = `e1fac943` (branch `portal9/vesting-vault`, PR #151;
pushed). This file was written at `2e350dd8`, cleaned at `e1fac943`, and corrected after the tag in a docs-only commit
(session log (aj-3)); `src/`, `script/`, `tools/` and the tests are unchanged by it. **Refreshed 2026-10-16 (session (al),
`portal9/audit-final-1`) for the P9 audit final changes (`docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md`; spec v2.31
§0.23):** Q-14 and Q-19 are answered by M's rulings, and Q-03, Q-09, Q-11 and Q-17 by rows M confirmed; each says so in
place. ~~`src/` is still the tag's.~~ **Refreshed 2026-10-19 (session (am), run A5) for audit round 3 (`R3`;
`P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32 §0.24):** `src/` now differs from the tag (AF-100…AF-103). What the site
port must follow: the opening buy may cross the bond, so no cap or warning at the bond (J10); a **contract wallet**
sending `launch` must name a non-zero **`payout.wallet`** (WALLET mode), which becomes the creator of record ~~and keys
the token, escrow, locker and hook predictions~~ (**AF-120, run A5b:** the predictions stay keyed on the contract that
sends `launch`: pass the sender to `predictToken`, `predictEscrow`, `hookInitCodeHash` and `tools/mine-hook-salt
--launcher`, never the wallet; **AF-121, run A5c:** `Launched` now ends with `address launcher`, topic0
`0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73`: the site's sync decodes it and shows **`launcher`**
as "launched by", since `creator` can name anyone a contract chooses); a contract's SPLIT launch is refused
(`ContractLauncherWithoutWallet()`) and its IDENTITY launch keeps the wallet as creator (J11); a rejected takeover
applicant's 250 USDC fee is not refunded (AF-102). dRPC is retired (AF-107): the deploy's second RPC is the paid node,
so the config's `rpc.paidNodeHosts` (an input) is now required for the event scans as well. It also reads two pinned
refs through git, both pushed:
- the keeper at `f2c99fbc` (branch `portal9/keeper-followup`, PR #152);
- the site spec at `7c226ee8` (branch `portal9/site-spec`, PR #153's head; one commit on top of `d5ea6a6d`).

**Refreshed 2026-10-17 (session (al-2), run A2)** for M's rulings of 2026-10-17 and the keeper and site runs, read at
keeper `6941a652` (`portal9/audit-final-1-keeper`, runs B, B2, B3) and site spec `38f03c10`
(`portal9/audit-final-1-site`, runs C, C2), both local, not pushed. Every value Potato (or M) adds last now has one list,
with its file and key and what refuses until it is filled: `audit/P9_AUDIT_FINAL_CHANGES.md` §4.8 (register DR-OPS-40).
For Potato: the three signer addresses (the preflight now also refuses one that is a Safe owner or a role address,
AF-04), the treasury key holders, the Safe's address and owners, the keeper holder's `KEEPER_HOLDER_KEYSTORES` and
password file, the Portal code hash the site pins (after deploy) and the five site bearer tokens. Q-14 and Q-17 note
the changes in place.

What is **not** here:
- open items the repository already answers (a later decision, or work already done);
- operational items: who audits, CI billing, Safe owners and threshold, RPC vendors, hosting, scheduling, key custody,
  and who sends what to whom. Those are tracked in `docs/portal9/POTATO_HANDOFF.md` (0.5) and
  `docs/portal9/DECISIONS_TREE.md` §6.

**How to answer.** Either edit this file and fill each "Answer:" line, or send a reply that lists the Q-IDs with an
answer for each. A question left unanswered means the default stated under it applies. Where the repository states no
default, the question says so, and the work it blocks waits.

Sources: `docs/portal9/POTATO_HANDOFF.md` (0.4), (0.5); `docs/portal9/DECISIONS_TREE.md` §6; site spec
`7c226ee8:docs/portal9/site/SITE_SPEC_FOR_POTATO.md` header and §6.2.

## Terms

- **Argus (M)**: the Argus owner. "M" in the repository's records means Argus (M).
- **Potato**: the team that receives the hand-off. Potato runs the deploy, owns the site in `arguspad`, and runs the
  keeper.
- **`arguspad`**: Potato's own site. The Portal 9 site logic is ported into it from a written spec (Argus (M)'s ruling
  G5, 2026-10-12; register DR-S-31).
- **PR #144 / `[SITE]`**: the earlier Portal 9 site on branch `codex/argus-portal9-site` (at `b3fdee41`), under
  `ark-web/`. Its UI is frozen. The site spec cites its files as `[SITE] ark-web/<path>`.
- **Site spec**: `docs/portal9/site/SITE_SPEC_FOR_POTATO.md` with Appendix A (errors) and Appendix B (PR #144 file
  locations), at `7c226ee8`.
- **Register**: `docs/portal9/DECISIONS_REGISTER.md`. Entries are named DR-C-nn (contracts), DR-D-nn (deploy tooling),
  DR-K-nn (keeper), DR-S-nn (site) and DR-OPS-nn (operations).
- **Spec**: `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.30_2026-10-12.md`, the current product spec.
- **Keeper**: the Global Keeper service under `keeper/` (read at `f2c99fbc`). It sends the permissionless Portal 9
  transactions (cranks, claims, pushes).
- **Vesting vault**: `ArgusV6VestingVault`, one immutable contract that holds ERC-20 tokens under a release schedule.
- **Dev lock**: an optional lock of part of a launch's opening buy in the vesting vault, set in `LaunchParams.devLock`
  (`lockBps`, `firstUnlockAfter`, `interval`, `count`).
- **Beneficiary**: the wallet a vault lock pays. It is fixed forever when the lock is made.
- **E19**: Argus (M)'s ruling on what the site shows for the vault (spec §0.22 A; register DR-S-30).
- **D-1**: the final disclosure text for the Uniswap v4 protocol fee on Arc (`docs/portal9/DISCLOSURES.md`, quoted in
  site spec §4).
- **bps**: basis points; 10,000 bps = 100%.
- **Manifest**: the mainnet deployment manifest (`portal9-predicted-addresses.json`, `.line.<Name>`). It exists only
  after the deploy.

Sources: site spec header, §0, §1.2, §1.3; register DR-S-30, DR-S-31; `docs/portal9/POTATO_HANDOFF.md` (a).

## Summary

| ID | Area | Question in one line | Default if unanswered |
|---|---|---|---|
| Q-01 | Site port | Default position of the dev-lock share slider | None in the repository |
| Q-02 | Site port | Date or duration input for a one-unlock schedule | None in the repository |
| Q-03 | Site port | Require a real `minTokensOut` when a dev lock is on? | **Answered (AF-36, CONFIRMED 2026-10-16): always the quote less the site's slippage, lock or no lock** |
| Q-04 | Site port | Does the dev-lock badge also show `lockedTotal(token)`? | None in the repository |
| Q-05 | Site port | What the badge shows once the lock is fully released | None in the repository |
| Q-06 | Site port | Offer Release on the token page to any visitor? | None; E19 places Release with the beneficiary |
| Q-07 | Site port | Filter spam locks beyond pagination? | None; pagination is required |
| Q-08 | Site port | Approve or reword every draft UI message | The site spec's draft wording |
| Q-09 | Site port | Where the D-1 protocol-fee disclosure appears | The site spec's three proposed places (its last sentence only under AF-38's gate, `c9.feeRead.pending == 0` included) |
| Q-10 | Site port | Read the live protocol fee on the site? | None in the repository |
| Q-11 | Site port | Which of PR #144's logged Lows apply in `arguspad` | **Answered in part (AF-95, CONFIRMED 2026-10-16): fix the four (min out, CSP, HSTS, `ws`)**; L3 and API-L3 as before |
| Q-12 | Indexer | Keep the in-process index runner design? | PR #144's design (DR-OPS-26, DR-OPS-27) |
| Q-13 | Indexer | Set the index confirmation endpoint? | Off in code; the site spec recommends setting it |
| Q-14 | Integrations | How the identity signing services work and what they log | ~~Option A as written~~ **Independent services, one key each (M, 2026-10-15; AF-01, AF-70)**; reconciliation off until the logs exist; the three addresses are a deploy input (§4.8 of the changes file), none a Safe owner or role address (AF-04) |
| Q-15 | Config values | The treasury add-on's full address and type | None; no check reads it |
| Q-16 | Config values | `KEEPER_MAX_GAS` and `KEEPER_MAX_GAS_PRICE_WEI` | No default in code; guidance only |
| Q-17 | Config values | The keeper's `floorRaw` values and Portal 9 monitor policy | None in the repository; the monitor policy now also needs `twapGuard`'s band, from the deploy measurements (AF-29); the `twapGuard` venues and band are listed with the other deploy inputs (§4.8 of the changes file). **Run A18 (2026-10-27, AF-269):** since keeper run B14 the keeper picks the venues itself; the deploy-day input is the band (a venue is an optional manual pin). **Run A19 (2026-10-27, AF-299):** since keeper run B15 (`ec677d77`) `deploy/p9-monitor.json.example` carries Aero's `0x7F83` as a second `cl` `priceFactories` entry (no new reader); the production monitor file takes it from the deploy (its pools only warn `p9:deeper-pool-unapproved` until the Safe approves the venue, runbook §6.7). No new config key |
| Q-18 | Keeper | Add a vault release job to the keeper? | Not built |
| Q-19 | Keeper | Turn on the keeper's bond-refresh duty? | **Answered: off (M, 2026-10-16; AF-03, D-1)** |
| Q-20 | Keeper | Prune or archive old keeper journal rows? | No change |
| Q-21 | Keeper | Which Portal 7 conversion call is live? | The converter the keeper implements |
| Q-22 | Site port (round 6, S1 High) | The RPC transport drops a revert's error data, so every browser quote fails | None in the repository: fix in the port (§6) |
| Q-23 | Site port (round 6, S2) | The DefiLlama adapter: five lanes and the old launch event | None: read four lanes, decode the 20-word `Launched`, isolate the Portal 9 branch |
| Q-24 | Site port (round 6, S3) | `eth_simulateV1` / `debug_traceCall` unsupported on the official host; the relay limits requests, not calls | None: quote server-side through the paid node, pool maths as the fallback; count calls, scope log queries, refuse state overrides |
| Q-25 | Site port (round 6, S4) | Six smaller items (the explorer fallback, the sign-in domain and origin, the takeover page's fee and controls, the lanes panel, the badge copy, a finite seed bound) | None: each as listed in §6 |
| Q-26 | Claim signing service (round 6, C1) | A claim of more than about 36 tokens with five keys owed exceeds one Arc transaction | None: split into two transactions and simulate before signing |
| Q-27 | Site copy (round 6, R2, R3) | Creator guidance: a migrator sells from second 3 or is snipe-listed; the snipe list holds only the creator's own wallets | The texts in §6 |
| Q-28 | Site copy (round 6, R4; run A15) | The badge copy: the latch ticks and the gas a swap needs above its estimate to latch | The texts in §6 |
| Q-29 | Site copy (round 6, O4) | Where the D-2 blocklist disclosure appears | `DISCLOSURES.md` D-2's three places (§6) |

## 1. Site port (`arguspad`)

### Q-01 · The dev-lock share slider's default position

- **Context.** The launch form lets the creator lock a share of the opening buy, from 1 to 10,000 bps.
- **Question.** Where should the share slider sit when the creator turns the lock on?
- **Why the code needs it.** Site spec §2.1 "Controls", row "Share slider" (encodes `lockBps`). PR #144 has no dev-lock
  UI at all (site spec §7 X12, `[SITE] ark-web/app/create/portal9/Portal9LaunchForm.tsx`), so the port builds this
  control new.
- **Options.** Any value from 1 to 10,000 bps. The toggle itself starts off, which encodes `devLock = (0, 0, 0, 0)`;
  that part is decided.
- **Our default.** None. The site spec marks it "OPEN (Potato): no ruling".
- **Answer:**

Sources: site spec §2.1, §6.2 O6, §7 X12.

### Q-02 · Date or duration input for a one-unlock schedule

- **Context.** A one-unlock lock (type (a), `count = 1`) encodes `firstUnlockAfter`, counted in seconds from the block
  that includes the launch, so the real unlock time is known only at inclusion.
- **Question.** Should the form take a calendar date or a duration?
- **Why the code needs it.** Site spec §2.1 "Controls", row "Type (a): the unlock". The encoder fills
  `LaunchParams.devLock.firstUnlockAfter` (`src/types/ArgusV6Types.sol:88-93`). E19 says "date".
- **Options.** (a) A date: encode `date − now`, show the result as "≈" and label it as counted from inclusion (the site
  spec's rule if a date is used). (b) A duration in days. Either way the value must stay within 7 to 1,825 days
  (`MIN_END`, `MAX_END`).
- **Our default.** None. The site spec marks it "OPEN (Potato)".
- **Answer:**

Sources: site spec §1.3 "The limits", §2.1, §6.2 O6.

### Q-03 · Require a real `minTokensOut` when a dev lock is on

- **Context.** PR #144 defaults the opening buy's `minTokensOut` to 0 (register DR-S-27, Funds L2). The form's lower
  bound for the locked amount is `floor(minTokensOut × lockBps / 10,000)`, which is 0 when `minTokensOut` is 0.
- **Question.** Must the form refuse to sign a launch with a dev lock until the creator sets a non-zero
  `minTokensOut`?
- **Why the code needs it.** Site spec §2.1 "Live preview", item 3. In PR #144 the default is
  `[SITE] ark-web/app/create/portal9/Portal9LaunchForm.tsx:80` (`minTokens` "0"; Appendix B.5).
- **Options.** (a) Require it whenever the lock is on. (b) Keep 0 as allowed, with a warning.
- **Our default.** Require it. The site spec says "the form should require a real `minTokensOut`", while marking the
  point "OPEN (Potato): no ruling".
- **Answer:** **Decided (AF-36, CONFIRMED by M 2026-10-16; register DR-S-36):** the opening buy's `minTokensOut` is its
  quote less the site's slippage, with or without a dev lock; never 0. Reason: a zero minimum on a creator's own
  opening buy is a free sandwich. Written into the site spec on `portal9/audit-final-1-site`.

Sources: site spec §2.1 item 3, §3.6, Appendix B.5; register DR-S-27.

### Q-04 · Does the dev-lock badge also show `lockedTotal(token)`?

- **Context.** The token page shows a "Dev supply locked" badge for the launch's own dev lock only (E19). The vault's
  `lockedTotal(token)` sums every lock of that token by every depositor, vested-but-unreleased amounts included.
- **Question.** Should the badge also show `lockedTotal(token)`?
- **Why the code needs it.** Site spec §2.2 "OPEN (M)", first bullet. The vault design suggests it for "X% of supply
  locked" (design §C.10); E19 names the dev lock only.
- **Options.** (a) Do not show it. (b) Show it, labelled "held by the vault for this token (vested or not, every
  depositor)" and never "locked" (the site spec's required label if it is ever shown; R2-S-1, R2-C-4).
- **Our default.** None in the repository. The owner is Potato together with Argus (M) (site spec §6.2 O6).
- **Answer:**

Sources: site spec §1.3 (`lockedTotal`), §2.2, §6.2 O6.

### Q-05 · What the badge shows once the dev lock is fully released

- **Context.** A lock can be fully vested and fully released; `locksOf` still lists it.
- **Question.** What should the token page's badge show (or stop showing) after full release?
- **Why the code needs it.** Site spec §2.2 "OPEN (M)", second bullet. The badge reads `getLock(id)`, `releasable(id)`
  and `vestedAt(id, now)`.
- **Options.** Not listed in the repository.
- **Our default.** None in the repository. The owner is Potato together with Argus (M) (site spec §6.2 O6).
- **Answer:**

Sources: site spec §2.2, §6.2 O6.

### Q-06 · Offer Release on the token page to any visitor?

- **Context.** Anyone may call `release(id)`; it always pays the lock's beneficiary, never the caller (E7, R-VV-5).
- **Question.** Should the token page offer a Release button to any visitor, or only the beneficiary's locks view?
- **Why the code needs it.** Site spec §2.2 "OPEN (M)", third bullet, and §2.3 "Release". The site releases lock by
  lock (`release(id)`), never `releaseMany` (R2-C-1).
- **Options.** (a) Release only in the beneficiary's locks view (§2.3). (b) Also on the token page, for any visitor.
- **Our default.** None stated for the token page. E19 places the button with the beneficiary (§2.3).
- **Answer:**

Sources: site spec §1.3 (`release`), §2.2, §2.3, §6.2 O6.

### Q-07 · Filter spam locks beyond pagination?

- **Context.** Anyone can create a lock naming any beneficiary, with any token, so a beneficiary's list can hold spam.
- **Question.** Should the locks view filter anything (for example unknown tokens) beyond paginating `locksOf`?
- **Why the code needs it.** Site spec §2.3 "Spam". The view reads `lockCountOf(wallet)` and
  `locksOf(wallet, offset, limit)`. Every lock that is not the launch's Portal-deposited dev lock is labelled
  "third-party lock" (R2-C-4); that part is decided.
- **Options.** Not listed in the repository beyond "hide unknown tokens, and so on".
- **Our default.** None. Pagination is required (R-VV-9); anything more is "OPEN (Potato)".
- **Answer:**

Sources: site spec §2.3, §6.2 O6.

### Q-08 · Approve or reword every draft UI message

- **Context.** The site spec writes draft wording for every new message. No ruling covers the wording. What a message
  must and must not say is fixed where a ruling covers it: never call a dev lock a burn (E19); the beneficiary is
  "fixed forever" (E4; spec §15).
- **Question.** Approve or reword each draft:
  - the "fixed forever" warning next to the beneficiary (site spec §2.1);
  - the "third-party lock" label (§2.2 step 5);
  - the line that an unlock is not a payment (§2.2, "Next unlock");
  - the three `exclusionStatus` warnings in "Lock tokens" (§2.4);
  - every message in Appendix A (A.1, A.2, A.3), including the fallback for a token that refuses to pay the
    beneficiary.
- **Why the code needs it.** The launch decoder maps each error selector to a message (Appendix A; PR #144 decodes none
  of the new errors, site spec §7 X13). The UI copy goes into the new launch form, badge, locks view and "Lock tokens"
  page (site spec §2.1–§2.4).
- **Options.** Keep the draft, or supply new text. Argus (M) also decides where a text counts as a disclosure (E4).
- **Our default.** The site spec's draft wording, as written.
- **Answer:**

Sources: site spec §2.1–§2.4, §6.2 O7, §7 X13; `APPENDIX_A_ERRORS.md` "How to read it", A.1–A.3.

### Q-09 · Where the D-1 protocol-fee disclosure appears

- **Context.** The D-1 text is final and must not be rewritten (it may be shortened but must keep its facts). The
  disclosures file names no page for it.
- **Question.** On which pages does the site show D-1?
- **Why the code needs it.** Site spec §4 "Where the site shows it". PR #144 shows a protocol-fee line only when the
  pool's live fee is non-zero, with pre-ruling text (`[SITE] ark-web/lib/portal9TradeCopy.ts:31-39`,
  `ark-web/app/portal9/token/[address]/TradeControls.tsx:244`; site spec §7 X9), and always shows "No base or pool
  fee" (`ark-web/lib/portal9TradeCopy.ts:11-12`; X16).
- **Options.** The site spec proposes three places: the trade panel (buy and sell), the launch form at the tax
  settings, and the token page's fee details.
- **Our default.** The three places the site spec proposes. The owners are Argus (M) and Potato (site spec §6.2 O5).
  The last sentence of D-1 ("Argus monitors …") is published only while the keeper's `/status` `c9` shows
  `watching: true`, a Portal 8 source and a complete census (decided: RA-S-2).
- **Answer:**

Sources: site spec §4, §6.2 O5, §7 X9, X16.

### Q-10 · Read the live protocol fee on the site?

- **Context.** The keeper monitors protocol-fee changes. The site could also read a pool's current fee.
- **Question.** Should `arguspad` read and show the live protocol fee for a Portal 9 pool?
- **Why the code needs it.** Site spec §4 "Optional live read". PR #144 already reads `StateView.getSlot0`
  (`[SITE] ark-web/lib/v4.ts:52`, `ark-web/lib/portal9Trade.ts:135`, `:362`).
- **Options.** (a) No live read. (b) Read it with `StateView.getSlot0(poolId)` (Arc
  `0xF3334192D15450CdD385c8B70e03f9A6bD9E673b`). (c) Read it with
  `PoolManager.extsload(keccak256(abi.encode(poolId, 6)))`, bits 184..207. Never `PoolManager.getSlot0`, which does not
  exist (R2-S-6). In every case the disclosure must not depend on the read.
- **Our default.** None in the repository. The owners are Potato and Argus (M) (site spec §6.2 O5).
- **Answer:**

Sources: site spec §4, §5 (ABI table rows `StateView`, `PoolManager`), §6.1, §6.2 O5.

### Q-11 · Which of PR #144's logged Lows apply in `arguspad`

- **Context.** PR #144's own audit logged Lows that were not fixed and were not shown to Argus (M) one by one (register
  DR-S-27, a builder default).
- **Question.** For each Low, does it apply in `arguspad`, and will you fix it?
  - the opening buy's `minTokensOut` defaults to 0 (Funds L2; see Q-03);
  - USDC trades reserve no gas (L3);
  - public index routes have no rate limit (API-L3);
  - CSP `script-src 'unsafe-inline'`, and no HSTS;
  - `npm audit` reports 1 High (`ws` under the unwired WalletConnect).
- **Why the code needs it.** Site spec §3.6; Appendix B.5 row DR-S-27
  (`[SITE] ark-web/app/create/portal9/Portal9LaunchForm.tsx:80`, `ark-web/next.config.js:5`, `:18`,
  `ark-web/PORTAL9_SITE_PRE_HANDOFF_AUDIT_2026-10-06.md` §4).
- **Options.** Fix, accept, or not applicable, per item.
- **Our default.** Carry the list as known Lows (Appendix B.5). The site spec leaves the triage to `arguspad`'s own
  audit ("OPEN: Potato").
- **Answer:** **In part (AF-95, CONFIRMED by M 2026-10-16; register DR-S-38): fix four** — the opening buy's minimum out
  (Q-03), CSP without `unsafe-inline` (nonces), HSTS on, and remove the unwired WalletConnect dependency that carries
  `ws`. Still Potato's: USDC trades' gas reserve (L3) and the index routes' rate limit (API-L3).

Sources: site spec §3.6, §6.2 O14, Appendix B.5; register DR-S-27.

## 2. Indexer

### Q-12 · Keep PR #144's in-process index runner design?

- **Context.** In PR #144 four index runners (launch, executor, companion, event) run under a supervisor beside
  `next start` in the web service, on one volume (register DR-OPS-26, Argus (M), 2026-10-06). The supervisor's
  defaults are builder defaults (DR-OPS-27). They apply only if `arguspad` keeps this design.
- **Question.** Will `arguspad` run its indexers the same way? If not, how do they run, and how is their health
  checked?
- **Why the code needs it.** Site spec §3.7; Appendix B.5 row DR-OPS-27:
  `[SITE] ark-web/tools/portal9-service/config.ts:72-87` (pass interval 60 s, range 5–3,600 s; backoff 5 s to 300 s;
  run timeout 600 s; shutdown grace 10 s; 100 pages per pass), `tools/portal9-service/supervisor.ts:110`,
  `app/api/portal9/service-health/route.ts:10-16` (bearer token, 200 only when every index is healthy).
- **Options.** (a) Keep the design and its defaults. (b) Keep it with other values. (c) A different indexer
  architecture.
- **Our default.** PR #144's design (DR-OPS-26) with the DR-OPS-27 defaults, plus an alert on the health route, which
  the site spec requires ("otherwise the indexes can stop silently").
- **Answer:**

Sources: site spec §3.7, Appendix B.5; register DR-OPS-26, DR-OPS-27.

### Q-13 · Set the index confirmation endpoint?

- **Context.** Before an index halts on a changed anchor, PR #144 can ask a second endpoint
  (`PORTAL9_INDEX_CONFIRM_RPC_URL`), which must differ from the primary. It withholds a halt only if it still has the
  stored hash and its head is within 32 blocks; otherwise the index halts (register DR-S-02, Argus (M), 2026-10-06).
- **Question.** Will `arguspad`'s indexer keep this check, and will it set the second endpoint in production?
- **Why the code needs it.** Site spec §3.2 "The halt rules" (DR-S-01…DR-S-05); `[SITE]`
  `ark-web/tools/portal9-indexer/endpoints.ts` (register DR-S-02). Without it, a non-canonical chain-5042 endpoint can
  halt an index (DR-S-02 "Reason").
- **Options.** (a) Keep the check and set the endpoint. (b) Keep the check, unset (off). (c) Drop the check.
- **Our default.** Off in code (DR-S-02, "off by default"). The site spec says Potato "should set" it and lists it as
  "recommended in production".
- **Answer:**

Sources: site spec §3.2, §6.2 O13; register DR-S-02.

## 3. Integrations

### Q-14 · How the identity signing service works, and what it logs

- **Context.** **Ruled (M, 2026-10-15, confirmed 2026-10-16; AF-01, AF-70; register DR-OPS-37, DR-OPS-01 rewritten;
  spec v2.31): the three signer keys are held by three independent signing services, one key each, 2-of-3; option A
  (one service holding two keys) is withdrawn.** ~~The repository records option A: one signing service holds 2 of the 3
  identity signer keys and the third is held cold (register DR-OPS-01; deploy runbook §1 row 9). Argus (M)'s summary of
  a 2026-10-08 ruling says "signers held separately, independent 2-of-3"; that ruling is not in the repository.~~ (It is
  now: `P9_AUDIT_FINAL_CHANGES.md` §3.1.) Potato said on 2026-10-09 that
  the identity add-on "auto-verifies (signs the 2 of 3)" (`POTATO_HANDOFF.md` (0.5) row 6, item G4). PR #144's
  signer-log reconciliation is built but off (`PORTAL9_SIGNER_LOG_SOURCE = null`; register DR-S-08).
- **Question.** ~~(1) Do the two hot signer keys run in one process or host, or two?~~ (moot: one key per service)
  (1b) **Which three services, and their addresses** (inputs, added last). (2) Does the X / GitHub add-on in front of
  each service sign whatever it receives, or does it check each claim first? (3) Will the signing services produce
  per-signature logs the claim monitor can reconcile, and in what format? (Whoever runs the services owns the cold-key
  flag and the reconciliation, AF-34 (c).) **2026-10-17 (run A2):** the three addresses go in
  `line.identitySigners.signers` and `addresses.identityColdSigner` (one of them, the backup key that does not sign in
  normal operation: register DR-S-29, restated for three services, AF-84); the preflight refuses one that is a Safe
  owner, the deployer, the pauser or another role address (AF-04, `5e61ffe3`); `audit/P9_AUDIT_FINAL_CHANGES.md` §4.8.
- **Why the code needs it.**
  - Signer-log reconciliation: `[SITE] ark-web/lib/portal9SignerLogs.ts:15-25` (entry format
    `{service, signer, claim {provider, subject, recipient, tokens, nonce, expiry}, digest, signedAt}`), `:35` (off),
    `:60-95` (`reconcilePortal9SignerLogs`). Before it is turned on, two limits the code states must be closed: the
    digest is a public hash, not a signature; `Claimed` has no nonce (site spec §3.4).
  - The cold-key rule: a claim signed with the cold key is an anomaly the claim monitor must flag (register DR-S-29;
    spec R-ID-11); not built, deferred to the follow-up with the CTO monitor (site spec §3.3;
    `[SITE] ark-web/lib/portal9ClaimMonitor.ts`).
  - The deploy input `addresses.identityColdSigner` and the signer list `line.identitySigners.signers` in
    `docs/portal9/deploy/portal9-deploy-config.json` (preflight checks, runbook §1 row 9).
- **Options.** ~~(a) Option A as written: one service, two keys, one cold key.~~ (b) Independent services, one key each
  (ruled).
- **Our default.** ~~Option A as written in the repository~~ **Independent services (the ruling)**, with signer-log
  reconciliation off until the services' logs exist and the two stated limits are closed (site spec §6.1). Who holds
  each key is a custody matter and is not asked here.
- **Answer:** The arrangement: **independent services (M, 2026-10-15)**. Still open for Potato: (1b), (2), (3).

Sources: register DR-OPS-01 (G4 paragraph), DR-S-08, DR-S-29; `docs/portal9/POTATO_HANDOFF.md` (0.5) row 6; site spec
§3.3, §3.4, §6.2 O8, Appendix B.4; deploy runbook §1 row 9.

## 4. Config values

### Q-15 · The treasury add-on's full address and type

- **Context.** The deploy tooling refuses the Portal 8 treasury Safe `0x1D79DF4e2e8BF1847e9a07bBAa9aEd67EA09767f` as
  Portal 9's team or buyback wallet (DEPLOY-5..8; register DR-D-26). The rule also covers "a wallet with the treasury
  add-on enabled", but the add-on is known only by a partial address, `0x2b02…500D`.
- **Question.** What is the add-on's full address, and is it a Safe module or a Safe guard?
- **Why the code needs it.** The config field `addresses.treasuryAddOn` in
  `docs/portal9/deploy/portal9-deploy-config.json` is `null`, and no check reads it yet (`docs/portal9/TOOLING_D1.md`
  "Open items"; runbook §7 item 5). The check is to be added to the same tools that refuse `0x1D79…767f` today: the
  preflight (`tools/deploy-config/preflight.py`) and the forge gate (`_requireNonNull` in
  `contracts-portal9/script/Portal9DeployBase.sol`; runbook §7 item 1). The tooling record asks for both the address
  and the type before the check is written ("the code check follows", `POTATO_HANDOFF.md` (0.5) row 3).
- **Options.** Module or guard, with the full address.
- **Our default.** None. Until it is supplied, the field stays `null` and the add-on part of DEPLOY-5..8 is not
  enforced (DR-D-26: "no check reads it until Potato supplies the full address and type").
- **Answer:**

Sources: register DR-D-26; `docs/portal9/TOOLING_D1.md` "Open items"; deploy runbook §7 items 1 and 5;
`docs/portal9/deploy/portal9-deploy-config.json` (`addresses.treasuryAddOn`).

### Q-16 · `KEEPER_MAX_GAS` and `KEEPER_MAX_GAS_PRICE_WEI`

- **Context.** The keeper signs every Portal 9 send at exactly `KEEPER_MAX_GAS` (register DR-K-01, O-15, Argus (M),
  2026-10-06), so each keeper wallet must hold `KEEPER_MAX_GAS` × the signed price for every send. Both values are
  required; the code has no defaults (keeper `HANDOFF.md` §1 row H6).
- **Question.** Which values will you run with?
- **Why the code needs it.** The keeper refuses gas above `KEEPER_MAX_GAS` and a market price above the price ceiling;
  both ceilings are mandatory with keystores (keeper `docs/audit-step2/round1/h-keys.md`, "Fee drain through gas limit
  or unbounded price"; the sender is `keeper/src/core/sender/index.ts`, register DR-K-01, DR-K-07). `KEEPER_MAX_GAS` must
  cover the largest Portal 9 action plus the bond-refresh headroom (keeper `HANDOFF.md` §A item 1; row P9-H4).
- **Options.** The keeper hand-off gives guidance only:
  - `KEEPER_MAX_GAS`: its example is `3000000` (keeper `HANDOFF.md` env table). At 3,000,000 the keeper's cranks
    completed and `refreshBond` passed its full 600,000 stipend in the re-audit measurement (register DR-C-95).
  - `KEEPER_MAX_GAS_PRICE_WEI`: 3–5× the measured market price; Arc measured 25 gwei, so 75–125 gwei
    (`75000000000`–`125000000000`). The example's 200 gwei is 8× (keeper `HANDOFF.md` env table; register DR-K-07, a
    builder default).
- **Our default.** No default in the code. If you do not answer, the repository's guidance above is all there is; row
  P9-H4 says the gas value is to be measured on the real deployment.
- **Answer:**

Sources: keeper `f2c99fbc:keeper/HANDOFF.md` env table (lines 256-257), §A item 1 (lines 523-531), §1 row H6, §D rows
H6 and P9-H4; keeper `docs/audit-step2/round1/h-keys.md`; register DR-K-01, DR-K-07, DR-C-95.

### Q-17 · The keeper's `floorRaw` values and Portal 9 monitor policy

- **2026-10-27 (run A18, item 7; runbook §6.7 step 5):** once the Safe approves Aero's full-launch CL factory
  `0x7F83235643181E440433400a027618Cd50879751` as a price venue (runbook §6.7), the monitor file's `priceFactories` gains
  a second `cl` entry, `{ "factory": "0x7F83235643181E440433400a027618Cd50879751", "kind": "cl", "tiers": [1, 10, 50,
  100, 150, 200, 250] }`, with no new reader binding (the kind's reader is unchanged); the keeper at `1a29cae1` accepts
  it (it refuses only a repeated address) and skips its pools while the venue is not approved.
- **2026-10-27 (run A18, AF-269, AF-264):** since keeper run B14 (`f880b531`, M 2026-10-26) the keeper picks each one-pool quote's second venue itself (at least `twapGuard.autoMinUsd`, default $30,000, agreeing with the primary, v3/CL before v4), so the monitor policy's deploy-day `twapGuard` input is **the band** (`warnBps`, `criticalBps`, from the deploy measurements; `handoff-check --post-deploy` refuses without it); a `twapGuard.venues` entry is an optional manual pin. At A16b's head the rule picks a v4 pool for EURC and ARGUS (`v4Only`) and nothing for XAUM (`audit/P9_AUDIT_FINAL_CHANGES.md` AF-264). The notes below are kept for history.
- **2026-10-16 (AF-29, CONFIRMED; register DR-K-20):** the Portal 9 monitor file also takes `twapGuard` (~~EURC's and
  ARGUS's second venues~~ and the `band.warnBps` / `band.criticalBps` thresholds). **Corrected 2026-10-26 (run A14,
  AF-204):** EURC prices from two TWAP pools since run A12 (band 25), so it needs no guard venue; the committed config's
  one-pool quotes, each with `maxDeviationBps` 0, are **XAUM, ARGUS and GBPA** (and **WETH** once admitted, runbook §6.4).
  **Run A17 (2026-10-27, DR-C-109): the one-pool quotes at deploy are XAUM, ARGUS and EURC** (EURC on its Uniswap v3
  fee-500 pool alone, band 0; GBPA and WETH once admitted, runbook §6.4); the keeper's guard picks its own second venue
  for each since keeper run B14. The run-A14 text continues, for history:
  and no repo file names a `twapGuard` venue for XAUM, GBPA or WETH. What the committed files hold as second venues:
  no second TWAP pool for any of the three (the config lists one route pool each; run A12's enumeration found every
  non-route candidate not eligible at the pin: cardinality ≤ 1, dust, or a v4 cross-check); hookless Uniswap v4
  QUOTE/USDC pools in `docs/portal9/deploy/portal9-v4-pools.json` (candidates only, no committed depth): XAUM 16, GBPA 3,
  WETH 20 (ARGUS 132). **Which venue, if any, guards each of the three is M's decision**; none is added here. The band has no default and is refused
  at startup once a venue is watched: set it from the deploy measurements (keeper `HANDOFF.md`, "P9 audit final: keeper
  rows", on `portal9/audit-final-1-keeper`).
- **2026-10-17 (run A2):** the keys are `twapGuard.venues` (`{ "<quote>": { kind: "v3", pool } | { kind: "v4", manager,
  key } }`) and `twapGuard.band.warnBps`, `band.criticalBps` (0 < warn ≤ critical ≤ 10,000 bps of the spot), done at
  keeper `e83704c1`; with no venue the keeper starts and warns `p9:twap-guard-missing:<quote>`. Listed with the other
  deploy inputs in `audit/P9_AUDIT_FINAL_CHANGES.md` §4.8. The keeper's `operations.json` also takes `rpc.paidNodeHosts`
  (AF-26b, keeper `f989f13d`): the QuickNode host goes there before the new keeper's first start, or it refuses to start.

- **Context.** The keeper's Portal 9 module needs, per quote and per basket constituent, a raw-unit floor
  (`floorRaw`). Below it the keeper does not push or claim. The Portal 9 monitor also needs a policy file
  (`p9MonitorFile`) with router thresholds per asset; a missing threshold raises `p9:router-threshold-missing:<asset>`.
- **Question.** What `floorRaw` value do you want for each quote and basket constituent, and what router thresholds
  in the monitor policy? Row P9-H1 also names a "confirmation policy": what should it be?
- **Why the code needs it.** `KEEPER_MODULES_DIR/p9.yaml` `params.floorRaw` (keeper `HANDOFF.md` §D row P9-H1). The
  planner refuses a floor below 1 and refuses a quote with no floor (`keeper/src/modules/p9/planner.ts`, `floor()`); a
  launch's owed amounts are compared with it before a claim or push. "supplied by configured pricing/floor policy"
  (keeper `docs/GK-13_REPORT.md`, "Strict params").
- **Options.** A positive decimal string per asset. The local rehearsal used `"1"` for every quote
  (`keeper/scripts/rehearse-p9.ts:203`); that is a rehearsal value, not a recommendation.
- **Our default.** None in the repository. The addresses and the deployment block in the same file come from the
  manifest after the deploy; they are facts, not choices.
- **Answer:**

Sources: keeper `f2c99fbc:keeper/HANDOFF.md` §D row P9-H1 (line 764), row P9-H1 class (line 961), alert table
(`p9:router-threshold-missing`); `keeper/src/modules/p9/planner.ts`; `keeper/docs/GK-13_REPORT.md` "Strict params";
`keeper/scripts/rehearse-p9.ts:203`.

## 5. Keeper integration

### Q-18 · Add a vault release job to the keeper?

- **Context.** Vault tranches do not pay themselves: someone must send `release(id)`, and anyone may (E7). The vault
  design says the keeper "may" release vested dev-lock tranches, "recommended later, as an opt-in job; it is not needed
  for correctness".
- **Question.** Do you want the keeper to release vested dev-lock tranches?
- **Why the code needs it.** The keeper sends no vault call today and the job is not built (keeper
  `docs/FOLLOWUP_2026-10-12.md` Part B: "The optional permissionless vault release job is **not built**"). The vault
  ABI is vendored in `keeper/abi/p9/` (12 ABIs, `VestingVault` included). Related fact: `releaseMany` is
  all-or-nothing against a token that reverts on transfer out, and anyone can plant such a lock naming any beneficiary
  (R2-C-1); for the site this led to lock-by-lock release (site spec §1.3, §2.3). The repository states no rule for a
  keeper job.
- **Options.** (a) No release job. (b) An opt-in job, for dev locks (the Portal-deposited lock of each launch) only.
- **Our default.** Not built (vault design §F.3; spec §0.22 D, C6 "an optional release job").
- **Answer:**

Sources: `docs/portal9/VAULT_AND_LANE_REMOVAL_DESIGN.md` §F.3 (line 804); keeper `f2c99fbc:keeper/docs/FOLLOWUP_2026-10-12.md`
Part B; spec v2.30 §0.22 D (C6); site spec §1.3 (`releaseMany`).

### Q-19 · Turn on the keeper's bond-refresh duty?

- **Context.** The keeper can call `QuoteRegistry.refreshBondPrice(quote)` for a non-USD quote whose launch is unbonded
  and near its bond level, as insurance (keeper Day-one D1 item 1).
- **Question.** Should this duty be on in production, and at what cadence?
- **Why the code needs it.** p9 module YAML `params.bondRefresh.enabled` and `params.bondRefresh.cadenceBlocks`
  (1–119) (keeper `HANDOFF.md`, Day-one D1 table, item 1, and the "New config keys" line). Register DR-K-10 records it
  as "off by default; the team decides" (a builder default).
- **Options.** (a) Off. (b) On, with a cadence from 1 to 119 blocks.
- **Our default.** Off; `cadenceBlocks` 100 when enabled (keeper `HANDOFF.md` Day-one D1 item 1).
- **Answer:** **Off (M, 2026-10-16).** M's ruling (`P9_AUDIT_FINAL_CHANGES.md` §2 D-1, per `R2 J3`): the duty stays off
  at deploy and the longer badge lag is accepted (11.4% of swaps can read; a 35 s median gap on an active pool, 266 s in
  the worst tenth; spec v2.31 I-15, §15). The deploy's p9 module YAML leaves `params.bondRefresh` absent or
  `enabled: false`; it can be switched on later with no redeploy. Register DR-K-10 now records the ruling, not a
  builder default. The basket refresh's proof is fixed regardless (AF-20, keeper `2ea22531`).

Sources: keeper `f2c99fbc:keeper/HANDOFF.md` Day-one D1 item 1 (line 17), "New config keys" (line 30); register
DR-K-10. Note: register DR-K-10's "Lives in" names `p8.yaml` and `send.json`; the keeper hand-off at `f2c99fbc` names
the p9 module YAML's `params.bondRefresh`. The keeper file is the later and more specific source.

### Q-20 · Prune or archive old keeper journal rows?

- **Context.** The overnight keeper soak measured disk growth of +3.48 MB/day after the retention window, against a
  target of at most 1 MiB/day. Argus (M) ruled on 2026-10-07: missed, accepted for the hand-off. Tightening retention
  is "Potato's call".
- **Question.** Do you want the keeper to archive or prune `included` journal rows older than N days, and if so, what
  N?
- **Why the code needs it.** It is a keeper code change plus a re-audit (`POTATO_HANDOFF.md` (f), row "Overnight keeper
  soak"). The soak report's item 10 describes it: "Archive or prune `included` journal rows older than N days", which
  "bounds disk at a constant".
- **Options.** (a) No change. (b) Prune or archive after N days.
- **Our default.** No change (accepted as is, Argus (M), 2026-10-07).
- **Answer:**

Sources: keeper `f2c99fbc:keeper/HANDOFF.md` §A item 2 (lines 538-541); keeper `soak/REPORT_2026-10-06.md` item 10;
`docs/portal9/POTATO_HANDOFF.md` (f).

### Q-21 · Which Portal 7 conversion call is live?

- **Context.** This matters at the keeper cutover for Portals 6 and 7, not at the Portal 9 launch: at launch the Global
  Keeper runs Portal 9 only, and the old keepers keep Portals 6–8 (keeper `HANDOFF.md`, Day-one D1).
- **Question.** Which Portal 7 conversion call is live on chain?
- **Why the code needs it.** The p6p7 module takes no parameters (`keeper/src/processes/crank.ts:71-72` refuses any).
  "A converter other than the implemented one is a code change" (keeper `HANDOFF.md` §D row H11; §2 row H11).
- **Options.** The converter the keeper implements, or another one (a code change).
- **Our default.** The converter the keeper implements today. The repository does not name the alternatives.
- **Answer:**

Sources: keeper `f2c99fbc:keeper/HANDOFF.md` Day-one D1 intro, §D row H11 (line 755), §2 row H11 (line 989).

## 6. Round 6 (Andrew's test pass, 2026-10-24 to 26; recorded in run A15, 2026-10-26)

What Andrew's round 6 found in the frozen site code (`b3fdee41`, driven headless through every Portal 9 flow on an Arc
fork, 27 test groups), in the claim signing service, and in the copy. None is a contract change (the freeze holds).
Each is Potato's: the port, the service, or the texts. Recorded with owners and status in
`audit/P9_AUDIT_FINAL_CHANGES.md` §4.19 (AF-217…AF-225). The site branch (`portal9/audit-final-1-site`, `f7618e8d`) was
not edited by run A15.

### Q-22 · S1 (High): the RPC transport drops a revert's error data, so every browser quote fails

- **Context.** The frozen site code's transport (`lib/rpc.ts:148-150`) rethrows a failed `eth_call` without the error's
  `data` and `code`. The trade quote is read from a deliberate revert (the exact fill arrives as `V4TooLittleReceived`,
  runbook §6.1 B; AF-37 / the site spec §4), so with the data dropped every quote fails, on every node.
- **Question.** In the port, does the transport keep `error.data` and `error.code` on the thrown error, and is the quote
  tested through the real transport?
- **Why the code needs it.** Without it no trade panel quotes; a stub transport in tests hides it.
- **Our default.** Keep both fields on the error (and the raw body), and test the quote through the real transport
  against the fork (round 6's harness did).
- **Answer:**

### Q-23 · S2 (Medium): the DefiLlama adapter reads five lanes and keys on the old launch event

- **Context.** The adapter reads five lanes where the tag has four (the lane removal, spec v2.30) and keys on the old
  `Launched` event (AF-121: it now has 20 words and ends with `launcher`, topic0 `0x9ad211c1…0c73`). Filling in Portal 9
  as frozen would blank the whole Argus fees page, Portals 3 to 8 included.
- **Question.** Read four lanes, decode the 20-word `Launched`, and isolate the Portal 9 branch so an error there never
  blanks the earlier portals?
- **Our default.** Yes to all three; the Portal 9 branch behind its own try / catch, the other portals' numbers never
  waiting on it.
- **Answer:**

### Q-24 · S3 (Medium): `eth_simulateV1` and `debug_traceCall` are unsupported on the official host; the relay's limits

- **Context.** Both return "not supported" on `https://rpc.mainnet.arc.io`, and the site's relay refuses them. The relay
  limits requests, not calls: one request with 50 unscoped log queries returned 64 MB.
- **Question.** Quote the opening buy server-side through the paid node (`rpc.paidNodeHosts`, the deploy's second RPC;
  AF-107) with pool maths as the fallback? Count calls (not requests), require an address in every log query, and refuse
  state overrides in the relay?
- **Our default.** Yes to each.
- **Answer:**

### Q-25 · S4 (smaller): six items

1. `rpc.arc-scan.org` is still a fallback, with six explorer links per token page: it is retired (AF-118 / DR-S-02); use
   the official host and the paid node, one explorer.
2. The sign-in message names the old domain and accepts a foreign origin: use `https://argus.world`, refuse any other.
3. The takeover page shows the current fee instead of the kept one (the fee is snapshotted at application, AF-102) and
   has no expire or withdraw controls: show the application's own fee; add both controls.
4. Lock-lane leftovers hide the lanes panel (the lane removal, spec v2.30): remove them.
5. The badge copy should say a swap needs gas above its estimate to latch: round 6 says about 100,000 for a plain quote;
   run A15 measured about 341,000 to 348,000 above the lowest passing limit for the two-pool EURC basket at the committed
   cap (Q-28; `audit/P9_AUDIT_FINAL_CHANGES.md` AF-247).
6. The launch form must sign a finite seed bound (`maxSeedQuote`, R-POR-6; the fork tests' permit path signs the live
   seed × 2), never `type(uint256).max`.

- **Answer:**

### Q-26 · C1: a claim of more than about 36 tokens with five keys owed exceeds one Arc transaction

- **Context.** Measured by round 6: 40 tokens 18.0 M gas, 50 tokens 22.5 M, against Arc's 16,777,216 per-transaction
  cap; 50 tokens on one key needs 10.0 M and is fine.
- **Question.** Does the claim signing service split such a claim into two transactions and simulate before signing?
- **Our default.** Yes: split by token count so each transaction simulates under the cap with margin (`eth_estimateGas`
  on the paid node; `eth_simulateV1` where supported, Q-24), and sign only what simulated.
- **Answer:**

### Q-27 · Creator guidance in the launch form and docs (R2, R3)

- **Texts.** (R2) "If you plan to sell some of your opening buy, wait until **3 seconds** after the launch, or put the
  selling wallet on your snipe list before launching. Inside the first 3 seconds the anti-snipe surcharge applies to
  every public sale: selling 10% of a $39,164 opening buy at second 0 pays about 24,524 USDC of surcharge." (R3) "Your
  snipe list is for wallets **you** control. Never list a shared relayer, bundler or exchange wallet: a listed address
  exempts **every** buy it submits, for anyone." (The list keys on `tx.origin`: spec §15, v2.29 §0.21 item 7.)
- **Default.** Both texts, on the launch form beside the snipe-list field and in the launch docs; the spec's §5 step 3
  note at the next bump.
- **Answer:**

### Q-28 · The badge copy (R4; run A15)

- **Texts.** "The bond badge latches on the first public swap after the price has held past the bond level: one tick
  past the raw bond tick for quotes up to $100 a unit, two ticks up to $1,000,000 a unit." And: "A swap latches the badge
  only if it carries enough gas for the price read." **The figure (run A15, measured on the fork for a sparsely traded
  bUSDC-EURC launch, `test/fullline/fork/BasketEurcTwoPoolGas.t.sol`):** at the committed cap 150,000 the swap must carry
  about **455,000 gas, about 341,000 (a buy) to 348,000 (a sell) above the lowest limit at which it passes** (what a
  wallet's estimate gives; the read is skipped there, the badge not latched); at a 350,000 cap 670,000 (about 556,000 to
  565,000 above), at 500,000 832,500 (about 718,000 to 728,000 above). Round 6's "about 100,000 above its estimate" is
  the single-quote figure; the copy should name the live cap's figure, and the site may read `priceReadGasCap()`.
  `audit/P9_AUDIT_FINAL_CHANGES.md` AF-247.
- **Default.** Both, on the token page's badge tooltip.
- **Answer:**

### Q-29 · Where the D-2 blocklist disclosure appears (O4)

- **Context.** `DISCLOSURES.md` D-2 (run A15): a wallet on Circle's USDC blocklist cannot be paid until it is unblocked;
  nothing is lost.
- **Question.** Where does the site show it?
- **Our default.** On the claim, dividend and takeover pages (near the action), and in the launch docs; the site may test
  the connected wallet with `isBlacklisted(address)` on `0x3600…0000` before a claim and show the line when it is true.
- **Answer:**

Sources: Andrew's round-6 report (2026-10-24 to 26), as recorded in `audit/P9_AUDIT_FINAL_CHANGES.md` §4.19; `DISCLOSURES.md`
D-1 (the R5 note) and D-2; runbook §3.1 (O2), §3 (the cap), §6.6 (the fee and the treasury share).
