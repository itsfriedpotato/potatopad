# Portal 9: decisions change log

Every decision taken while Portal 9 was built, in one place, grouped by area and in date order. It is written for
Potato's dev team and their external auditor. It restates `docs/portal9/DECISIONS_REGISTER.md` (all 255 entries and
the 22 confirmation-ledger rows) in plain words, and adds the audit dispositions that were owner decisions but have no
register entry. The register stays the record: where this file and the register (or a file the register cites)
differ, the register and its cited file win.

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
`f7618e8d`, spec v2.32); the heads are listed in `PORTAL9_SCOPE_AND_HANDOFF.md` at the top. Before it, the repository state: the audited code was the tag `portal9-audit-2026-10-14` = `e1fac943` (branch `portal9/vesting-vault`, PR #151;
pushed). This file was written at `2e350dd8`, cleaned at `e1fac943`, and corrected after the tag in a docs-only commit
(session log (aj-3)); `src/`, `script/`, `tools/` and the tests are unchanged by it. **Refreshed 2026-10-16 (session (al),
`portal9/audit-final-1`; AF-81) for the P9 audit final changes:** 22 new decisions (DR-C-96…100, DR-D-42…46, DR-S-34…38,
DR-K-17…20, DR-OPS-37…39, each area's last subsection), DR-OPS-01 rewritten (identity signers: independent services),
and the top ten's item 3. Keeper facts are read at keeper ref `f2c99fbc` (`origin/portal9/keeper-followup`,
PR #152; pushed); site-spec facts at `7c226ee8` (`origin/portal9/site-spec`, PR #153's head; pushed). **Refreshed
again 2026-10-17 (session (al-2), run A2; AF-81 for M's rulings of 2026-10-17):** 5 new decisions (DR-D-47, DR-K-21…23,
DR-OPS-40) and 15 updated (DR-D-08, DR-D-43, DR-K-10, DR-K-17…20, DR-S-06, DR-S-27, DR-S-29, DR-S-34, DR-OPS-27,
DR-OPS-28, DR-OPS-37, DR-OPS-39). Keeper facts from here on are read at `6941a652` (`portal9/audit-final-1-keeper`,
runs B, B2, B3; local, not pushed) and site-spec facts at `38f03c10` (`portal9/audit-final-1-site`, runs C, C2; local).
**Refreshed again 2026-10-19 (session (am), run A5) for audit round 3 (`R3`; spec v2.32 §0.24):** 7 new decisions
(DR-C-101…105, DR-D-48, DR-OPS-41: J10, J11, the takeover fee, the dust, the Zap, the extension after bundle 1, dRPC)
in each area's last subsection; the contract changes are in `src/` (the audit tag no longer matches the line).
**Updated 2026-10-19 (session (am-1), run A5b):** DR-C-102 (AF-120: the address key is the launcher; the payout wallet
is the creator of record only).
**Updated 2026-10-19 (session (am-2), run A5c):** DR-C-106 is new (AF-121: `Launched` names the launcher, M's ruling
of 2026-10-19); DR-C-102 notes it.

Sources: `docs/portal9/DECISIONS_REGISTER.md` (header, "How to read an entry", "Counts", "Top 10", the full register
and its index); `docs/portal9/audit/AUDIT_CHANGELOG.md` (master findings table and dated entries);
`docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md`; `docs/portal9/audit/round2/REAUDIT_CONTRACTS_TOOLING.md`;
at keeper ref `f2c99fbc`: `docs/portal9/audit/round2/KEEPER_SITE_FINDINGS.md` and
`docs/portal9/audit/round2/REAUDIT_KEEPER_SITE.md`; `docs/portal9/SESSION_LOG.md` (to date the work records the register names by letter).

## Contents

1. [The ten decisions that most shape the system](#top-ten)
2. [How to read this](#how-to-read)
3. [Contracts](#contracts) (DR-C-01 to DR-C-106, then the confirmation ledger L-C-01 to L-C-22)
4. [Deploy tooling](#deploy-tooling) (DR-D-01 to DR-D-48)
5. [Site](#site) (DR-S-01 to DR-S-38)
6. [Keeper](#keeper) (DR-K-01 to DR-K-23)
7. [Ops](#ops) (DR-OPS-01 to DR-OPS-41)
8. [Audit dispositions not in the register](#audit-dispositions)
9. [Counts](#counts)

<a id="top-ten"></a>
## 1. The ten decisions that most shape the system

How they were chosen: we started from the register's own "Top 10 for Potato to review" list, which ranks what is most
consequential or cheapest to change, and swapped in the decisions that most change what the deployed system is or how
it is deployed (the lane removal and the vesting vault, the bond-read reserve, the site-as-spec ruling).

1. [DR-C-64](#dr-c-64): the buyback-and-lock lane is removed; the lock vault becomes an optional dev-supply lock at launch (built as [DR-C-65](#dr-c-65), `ArgusV6VestingVault`).
2. [DR-C-95](#dr-c-95): the hook's bond-read reserve stays 204,000 gas ([DR-C-94](#dr-c-94)); one- and two-hop Universal Router routes are guaranteed, Zap sells and 3+ hop routes are accepted limits, and the site sends every Zap call with at least 2,300,000 gas ([DR-S-33](#dr-s-33)).
3. [DR-OPS-37](#dr-ops-37) with [DR-OPS-01](#dr-ops-01): identity signers are three independent signing services, one key each, 2-of-3 (Argus (M), 2026-10-15; option A, one service holding two keys, is withdrawn); one breach cannot sign a claim.
4. [DR-C-01](#dr-c-01) and [DR-C-02](#dr-c-02): the FeeRouter splits revenue 80/20 (Safe-adjustable 0–100%), and the 80% leg goes to a hot wallet.
5. [DR-C-03](#dr-c-03): the platform (treasury) share is 30% of each launch, Safe-adjustable up to 70%, for new launches only.
6. [DR-C-81](#dr-c-81) with [DR-C-66](#dr-c-66): a launcher can lock part of the opening buy in the vault; each lock's beneficiary is fixed forever.
7. [DR-D-01](#dr-d-01): the deploy tooling is the only supported deploy path (the tool-first rule), a procedural control.
8. [DR-K-01](#dr-k-01) with [DR-K-02](#dr-k-02) and [DR-K-13](#dr-k-13): the keeper signs every Portal 9 send at its maximum gas and must preflight with `eth_simulateV1`; an `eth_call` fallback is a degraded mode only.
9. [DR-OPS-10](#dr-ops-10) with [DR-OPS-09](#dr-ops-09): all seven quote tokens are admitted at deploy, each priced pool with a liquidity floor of 25% of its 7-day median.
10. [DR-S-31](#dr-s-31): the Argus site is delivered as a specification that Potato ports into his own site, not as a finished site.

Sources: register "Top 10 for Potato to review" and the entries linked above.

<a id="how-to-read"></a>
## 2. How to read this

**Entry layout.** Each entry gives: the register ID and title; the date of the decision; who decided; the change class
(how it would be changed); what was decided; the other options; later changes (only when there were any); and a
`Source:` pointer (the register ID plus the file the register's "Recorded." line cites).

**Order.** Areas follow the register. Contracts keep the register's sub-headings. Inside each group, entries whose
register text states no date come first, under "date not stated", in register order; then dated entries, oldest first.
A spec version (for example "v2.10") is not a date, so such entries count as "date not stated"; the version is given.
Where the register entry gives no date but the audit change log's row for the same ruling does, that date is used and
the entry says so. Where the register names only a work record by its short letter label, the date was taken from the headings of
`docs/portal9/SESSION_LOG.md`.

**Options.** "(recorded)" means the option appears in the register entry or the file it cites. "(not recorded at the
time)" means the option is a realistic alternative this file states; it is added only where the register gives none.

**Terms.**
- **Argus (M):** the Argus owner. M's rulings are the owner's decisions ("M" in the register).
- **The builder:** the engineering side that wrote the code, tools and documents in this repository and proposed
  defaults where the spec was silent.
- **Potato:** the receiving team's lead. He commissions the external audit, runs the deploy and owns the site; a few
  decisions are his (recorded by Argus (M)).
- **The Safe:** the multisig wallet that owns the deployed Portal 9 line and holds its admin powers.
- **Who decided** (the register's tags): **M** → "Argus (M)"; **M✓B** → "the builder, confirmed by Argus (M)"; **B** →
  "the builder (not reviewed by Argus)"; **P** → "Potato"; **M / B** → "Argus (M) with the builder" (the entry says
  which part is whose); **OPEN** → "open: not decided". Exactly one entry is still OPEN: [DR-OPS-31](#dr-ops-31).
- **Change classes** (the register's "How to change it"):
  - **SAFE**: a Safe transaction on the deployed line; no redeploy.
  - **CFG**: a config or environment value. Before the deploy: `docs/portal9/deploy/portal9-deploy-config.json`, then a
    re-measure, Argus (M)'s approval of the diff and the preflight. Site and keeper: a Railway variable and a service
    redeploy.
  - **CODE**: off-chain code (tools, site, keeper) plus a re-review.
  - **REDEPLOY**: contract source (`contracts-portal9/src/`). Before the deploy: a code change, a re-audit, regenerated
    address predictions and a rehearsal. After the deploy: a new Portal 9 line, because the deployed one is immutable.
  - **SCRIPT**: `contracts-portal9/script/` plus a re-audit of the deploy tooling.
  - **DOC**: a runbook or procedure edit. **SPEC**: a spec wording edit only.
- **Short names in `Source:` lines** (the register's own):
  - `SPEC:N` = line N of `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.28_2026-10-07.md`. The register's line numbers point
    into v2.28, which stays in the repository; the current spec is v2.30
    (`docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.30_2026-10-12.md`), cited by section.
  - `RB:N` = `docs/portal9/deploy/DEPLOY_RUNBOOK.md`; `ACL:N` = `docs/portal9/audit/AUDIT_CHANGELOG.md` (line numbers as
    the register gives them, at the head it names).
  - `DELTA_D1` = `docs/portal9/DELTA_D1.md`; `TOOLING_D1` = `docs/portal9/TOOLING_D1.md`; `V5.md` = `docs/portal9/V5.md`.
  - `[KFIX]` = branch `codex/argus-gk5-handoff-fixes` at `b821d65c`; `HO` = `[KFIX]` `keeper/HANDOFF.md` and `AS2` =
    `[KFIX]` `keeper/AUDIT_STEP2_2026-10-06.md`. `GKPRD` = the Global Keeper PRD (on Argus (M)'s machine, not in the
    repository).
  - `[SITE]` = branch `codex/argus-portal9-site` at `306a0c6b` (PR #144); `PR144k:N` = line N of the site PR body as of
    2026-10-07 (on Argus (M)'s machine); `SL` = `[SITE]` `ark-web/SESSION_LOG.md`; `CLM` = `[SITE]`
    `ark-web/tools/portal9-claims/README.md`. Files that live only on Argus (M)'s machine are not in this repository.

Sources: register lines 19–63 ("How to read an entry", "Citations"); register "Counts" (who-decided totals).

<a id="contracts"></a>
## 3. Contracts

Contract source is `contracts-portal9/src/` (PR #143). Almost every contract decision is REDEPLOY to change.

Sources: register "Contracts (PR #143, `contracts-portal9/src/`)", DR-C-01 to DR-C-95 and the confirmations ledger.

### 3.1 Fees, revenue and Safe economics

**Date not stated**

<a id="dr-c-01"></a>
#### DR-C-01 · 80/20 FeeRouter split, Safe-adjustable 0–100%
- **Date:** not stated (spec v2.10). **Who:** Argus (M). **Change:** SAFE.
- **Decided:** the FeeRouter sends 80% of each distribution to buybacks and 20% to the team (`buybackBps` 8,000). The
  Safe can set any value from 0 to 10,000 at once with `setBuybackBps`; `distribute` and `withdraw` are permissionless.
- **Other options:** narrow the 0–100% bound, which the spec allowed engineering to do (recorded).
- Source: DR-C-01; `SPEC:649`, `SPEC:1620-1628`, `SPEC:58`; `RB:72`.

<a id="dr-c-02"></a>
#### DR-C-02 · buybackWallet is the existing ARGUS dev wallet, a hot EOA
- **Date:** not stated. **Who:** Argus (M). **Change:** SAFE (`setWallets`).
- **Decided:** the 80% buyback leg goes to the existing ARGUS dev wallet, a hot externally owned account, because
  buybacks are done by hand from it. It must not be the deployer or a Safe owner (pre-handoff finding PH-6).
- **Other options:** none recorded. A Safe or a contract as the buyback recipient (not recorded at the time).
- Source: DR-C-02; `SPEC:1629`; `RB:64`; `ACL:141` (PH-6).

<a id="dr-c-03"></a>
#### DR-C-03 · Platform (treasury) share 30%, Safe-adjustable 0–70%, new launches only
- **Date:** not stated (a scope ruling before the build). **Who:** Argus (M). **Change:** SAFE (the 70% ceiling is REDEPLOY).
- **Decided:** each launch pays a 30% platform share (`treasuryBps` 3,000). The Safe can change it at once within
  0–7,000; the Portal copies the value into each launch, so a change applies to new launches only.
- **Other options:** none recorded. Keep Portal 8's higher per-launch platform revenue (not recorded at the time; the
  register notes the share is lower than Portal 8's).
- Source: DR-C-03; `SPEC:645`, `SPEC:1189`; `RB:72`.

<a id="dr-c-04"></a>
#### DR-C-04 · Launch fee 0 at deploy
- **Date:** not stated. **Who:** Argus (M). **Change:** SAFE (after deploy).
- **Decided:** the launch fee is 0. The preflight refuses any other value; a fee needs a spec ruling by Argus (M) first.
- **Other options:** a non-zero launch fee at deploy (not recorded at the time).
- Source: DR-C-04; `RB:72`; spec §10 step 4.

<a id="dr-c-05"></a>
#### DR-C-05 · V6 surcharge cap omits Portal 8's base fee
- **Date:** not stated (spec §0.11 Q9(a)). **Who:** the builder, confirmed by Argus (M). **Change:** REDEPLOY.
- **Decided:** the anti-snipe surcharge cap leaves out Portal 8's base fee, because V6 has no base fee. In second 0 a
  sniper can pay up to 1% more than on Portal 8.
- **Other options:** keep Portal 8's cap formula including the base fee (not recorded at the time).
- Source: DR-C-05; `SPEC:258`.

### 3.2 Pricing and quotes

**Date not stated**

<a id="dr-c-06"></a>
#### DR-C-06 · Price venue kinds are open; the Safe registers a kind with its reader
- **Date:** not stated (spec v2.10). **Who:** Argus (M). **Change:** SAFE.
- **Decided:** venue kinds are not a fixed list. The Safe registers a venue kind together with the audited reader
  contract that confirms pools and reads prices, so new venues (for example where tokenized stocks trade) can be added.
- **Other options:** a fixed enum of venue kinds, as in v2.9 (recorded).
- Source: DR-C-06; `SPEC:1228-1234`.

<a id="dr-c-07"></a>
#### DR-C-07 · Quote symbol check is exact bytes; lookalikes allowed
- **Date:** not stated (spec v2.10). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** a launch token may not use a quote token's symbol, compared byte for byte and case-sensitively.
  Lookalikes such as `usdc`, `USDC.e` or Unicode variants are allowed.
- **Other options:** a normalised (case- and lookalike-folding) match (recorded).
- Source: DR-C-07; `SPEC:788`.

<a id="dr-c-08"></a>
#### DR-C-08 · Price-read gas cap 150,000 per pool, Safe-settable 150,000–500,000
- **Date:** not stated for the original (spec v2.11); floor changed 2026-10-08. **Who:** Argus (M). **Change:** SAFE
  inside the range; REDEPLOY for the floor.
- **Decided:** each pool price read gets 150,000 gas plus 10,000 overhead, guarded by a `gasleft()` check, because a
  griefer can enlarge a pool's history cheaply (worst measured 92,116 after that). The Safe can set the cap within a range.
- **Other options:** a fixed 120,000 (v2.10); 80,000; about 85,000 (all recorded).
- **Later changes:** the Safe range was [120,000, 500,000] until Argus (M) ruled on 2026-10-08 (ruling I5) that the floor
  is 150,000, enforced on chain; this closed F1 ([DR-C-53](#dr-c-53)). The deploy tooling pins it too ([DR-D-29](#dr-d-29)).
- Source: DR-C-08; `SPEC:1262-1271`; `DELTA_D1` row 1 (`b35efce1`); spec v2.29 §0.21 item 1a.

<a id="dr-c-09"></a>
#### DR-C-09 · Two-pool pricing rule; USDC-paired pools only; v4 per-read liquidity check
- **Date:** not stated (spec v2.9–v2.10). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** two TWAP pools return their mean; a TWAP plus a Uniswap v4 cross-check returns the TWAP. Every price
  pool must pair with USDC; v4 pools are checked for in-range liquidity on every read and must have no hooks. The
  two-pool band is a sanity check, not a manipulation defence.
- **Other options:** none recorded. A single pool per quote, or pools paired with other assets (not recorded at the time).
- Source: DR-C-09; `SPEC:1246-1252`, `SPEC:1241`, `SPEC:1196-1197`, `SPEC:381`.

<a id="dr-c-10"></a>
#### DR-C-10 · A route holds at most one current-price pool
- **Date:** not stated (finding IA1-002). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** `setPricePools` refuses a route with more than one current-price-only pool, so two v4 spot prices cannot
  outvote the TWAP.
- **Other options:** none recorded. Allow several spot pools and rely on the band check (not recorded at the time).
- **Later changes:** since PRICE-1 (2026-10-08, [DR-C-60](#dr-c-60)) no day-one route has a v4 pool at all.
- Source: DR-C-10; `SPEC:364` (IA1-002).

<a id="dr-c-11"></a>
#### DR-C-11 · Withdrawn venue stops new registrations only; revocation is reversible
- **Date:** not stated (spec v2.10). **Who:** Argus (M). **Change:** SAFE.
- **Decided:** withdrawing a venue stops new pool registrations; existing pools keep pricing until the Safe re-points
  them. `setRevoked(quote, bool)` can be undone and never touches existing launches.
- **Other options:** cascade removal of existing pools; a one-way revoke (both recorded).
- Source: DR-C-11; `SPEC:1220-1222`, `SPEC:1145-1147`.

<a id="dr-c-12"></a>
#### DR-C-12 · Instant price-pool changes and one shared bond price per quote (DEC-7, DEC-8)
- **Date:** not stated (decided in spec v2.6, before the build). **Who:** Argus (M). **Change:** SAFE.
- **Decided:** each quote has one shared bond price from its primary pool. Price-pool changes and admissions take
  effect at once and clear the shared bond price. Accepted risk: an instant change can move every launch on that quote
  toward its bond.
- **Other options:** none recorded. A time-locked price-source change (not recorded at the time).
- Source: DR-C-12; `SPEC:2269-2270`.

### 3.3 Launch, Portal and build

**Date not stated**

<a id="dr-c-14"></a>
#### DR-C-14 · Deployer is an explicit constructor argument
- **Date:** not stated (Q-D1). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** every contract with a one-shot setter takes the deployer as a constructor argument, because deploys go
  through the CREATE2 deployer `0x4e59…956c`, so `msg.sender` would be that contract.
- **Other options:** none recorded. Rely on `tx.origin` or a separate initializer (not recorded at the time).
- Source: DR-C-14; `SPEC:88`.

<a id="dr-c-15"></a>
#### DR-C-15 · Compiler and build settings frozen line-wide
- **Date:** not stated. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** one build setting for the whole line, frozen: solc 0.8.26, EVM cancun, via-IR on, optimizer 200 runs,
  CBOR metadata kept; any change needs Argus (M)'s sign-off. After finding IA3-003 every remapping is declared
  (`auto_detect_remappings = false`), which Argus (M) signed off.
- **Other options:** the legacy (non-via-IR) pipeline, which cannot fit `launchWithPermit` (recorded).
- Source: DR-C-15; `SPEC:89`, `SPEC:2157-2158`, `SPEC:365`.

<a id="dr-c-16"></a>
#### DR-C-16 · Launch gas: target ≤ 12M typical, hard limits 12.5M typical and 15M worst
- **Date:** not stated in the register (the audit change log dates the hard limits to Argus (M), 2026-10-05). **Who:**
  Argus (M). **Change:** REDEPLOY.
- **Decided:** a typical launch targets at most 12,000,000 gas, with a hard limit of 12,500,000; the worst case must
  stay at or under 15,000,000 and 50% of Arc's block gas limit. If over, the snipe-list cap drops from 25 to 15 first.
  The measured typical launch (12,016,053) is above the target but inside the hard limit.
- **Other options:** a hard 12M limit for typical launches (the earlier assert; recorded in the change log's launch-gas ruling).
- Source: DR-C-16; `SPEC:90`, `SPEC:215`, `SPEC:412`; `ACL` entry IA-M (2026-10-05).

<a id="dr-c-17"></a>
#### DR-C-17 · ArgusV6LaunchMath stays a deployed, linked library; PartsFactory not split
- **Date:** not stated (Q-D8). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** the launch-math library stays a separately deployed, linked library (keeping at least 1,500 bytes of
  Portal margin for audit fixes). PartsFactory is split only if its margin falls below 1,000 bytes; the lane executor
  stays one contract.
- **Other options:** none recorded. Inline the library into the Portal (not recorded at the time).
- Source: DR-C-17; `SPEC:91-92`, `SPEC:53`.

<a id="dr-c-18"></a>
#### DR-C-18 · Launch parts are reserved line-wide; wiring cross-check widened
- **Date:** not stated (Q-D10, Q-D2, Q-D3, Q-R8-7). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** every launch's token, hook, escrow and locker are reserved across all launches, so one launch's escrow
  can never be another's payee, snipe entry, opening-buy recipient or takeover applicant. `wire` cross-checks the
  wired contracts, including every basket the BasketFactory has created.
- **Other options:** none recorded. Reserve parts only within their own launch (not recorded at the time).
- **Later changes:** since the lane removal (2026-10-10) `wire` no longer reads the executor's lock vault; slot 7 is
  the vesting vault, checked non-zero and distinct (noted 2026-10-13; [DR-D-33](#dr-d-33)).
- Source: DR-C-18; `SPEC:99`, `SPEC:93`, `SPEC:94`, `SPEC:143`.

<a id="dr-c-19"></a>
#### DR-C-19 · Builder-named functions, events and errors become spec once merged
- **Date:** not stated (spec v2.9). **Who:** Argus (M). **Change:** SPEC.
- **Decided:** where the spec names nothing, the builder names it and lists every new name in the phase PR; once
  merged, those names are part of the spec. About 1,000 names were added this way, reviewed only in each phase PR.
- **Other options:** names fixed by the spec up front, as the P0 report offered (recorded).
- Source: DR-C-19; `SPEC:19-21`; the phase reports listed in the register (e.g. `docs/portal9/PORTAL9_P0_REPORT.md` §5).

<a id="dr-c-20"></a>
#### DR-C-20 · Off-chain MUSTs are excluded from the contract requirement check
- **Date:** not stated (spec v2.9). **Who:** Argus (M). **Change:** CODE.
- **Decided:** five requirements (R-QR-4b, R-ID-11, R-CTO-7, R-CTO-8, R-BSK-8) are tagged off-chain and left out of the
  contract repository's requirement check; the site and keeper owners must meet them. R-ID-11 and R-CTO-7 are not built.
- **Other options:** none recorded. Track off-chain MUSTs in the same CI check (not recorded at the time).
- Source: DR-C-20; `SPEC:2215-2217`.

**Dated (oldest first)**

<a id="dr-c-13"></a>
#### DR-C-13 · One-signature launch: EIP-3009 for USDC, Permit2 witness for others; Permit2 ships in v1
- **Date:** 2026-10-06 (the Permit2-in-v1 ruling; the signature design is spec v2.11). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** a launch needs one signature that commits to the launch details. USDC signs only EIP-3009
  `receiveWithAuthorization` with the launch digest as nonce; other quotes sign one Permit2 witness transfer. The
  Permit2 path ships in v1; plain `launch()` stays.
- **Other options:** `permit` or a standing-allowance fallback; shipping without Permit2 (both recorded).
- Source: DR-C-13; `SPEC:56`, `SPEC:886-904`, `SPEC:429` (§0.18 item 3), `SPEC:137-143`.

### 3.4 Tokens, escrow and dividends

**Date not stated**

<a id="dr-c-21"></a>
#### DR-C-21 · ESCROW-03 fixed: the token excludes its own address from dividends
- **Date:** not stated (§0.11 Q2). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** `ArgusV6Token`'s constructor also excludes the token's own address, so tokens sent to the token earn
  nothing (Portal 8 finding ESCROW-03). The init code stays constants-only, so vanity-address grinding still works.
- **Other options:** none recorded. Leave such tokens earning unclaimable dividends, as on Portal 8 (not recorded at the time).
- Source: DR-C-21; `SPEC:251`.

<a id="dr-c-22"></a>
#### DR-C-22 · Flash-loan dividend fix: inflow from excluded addresses is deny-by-default
- **Date:** not stated (finding IA2-003, High). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** tokens moved out of any dividend-excluded address earn no dividend accrual for the rest of that
  transaction (tracked in transient storage). The per-transaction list is deduplicated with no cap. This stops a
  trader keeping up to 66% of its own trade's dividend slice by flash-borrowing.
- **Other options:** cover pools only (the first fix); treat exclusion flags 2 and 3 as different policies (both recorded).
- Source: DR-C-22; `SPEC:359` (IA2-003), `SPEC:413`, `SPEC:2405-2408`.

<a id="dr-c-23"></a>
#### DR-C-23 · Storage change on `ArgusV6Token.isExcluded` (bool → uint8), flagged for Potato
- **Date:** not stated. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** the storage behind `isExcluded` changed from `bool` to `uint8` (same slot, same ABI). A direct storage
  read returns 1 or 2, not `true`. Argus (M) accepted it and flagged it for Potato's off-chain tools.
- **Other options:** none recorded. Keep a separate `bool` mapping beside the new one (not recorded at the time).
- Source: DR-C-23; `docs/portal9/audit/IA_R2_REPORT.md` §10 Q6 (`:292-296`).

<a id="dr-c-24"></a>
#### DR-C-24 · Identity carry per identity; donation share to the router; zero claims succeed
- **Date:** not stated (spec v2.11–v2.12). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** identity carry is kept per identity; a donation's dividend share and rounding dust go to the FeeRouter;
  the hook never accrues on a zero or dust fee; a claim of zero returns 0 and emits an event, as does an empty
  `pushTreasury`, so the keeper can verify actions by event.
- **Other options:** none recorded. Revert on zero claims (not recorded at the time).
- Source: DR-C-24; `SPEC:1129-1131`, `SPEC:1059-1063`, `SPEC:876-877`, `SPEC:1051-1052`, `SPEC:1009-1010`.

<a id="dr-c-25"></a>
#### DR-C-25 · Closed-epoch payee is Safe-recoverable
- **Date:** not stated (spec v2.11). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** the Safe can recover a closed payout epoch's balance (`recoverClosedLeg`); a claim on a closed epoch
  does not count as takeover-relevant activity. This is a new Safe power over an old leg's balance.
- **Other options:** leave the old balance stranded (recorded).
- Source: DR-C-25; `SPEC:1132-1136`, `SPEC:1294-1295`.

<a id="dr-c-26"></a>
#### DR-C-26 · HOOK-11 clamp edge accepted
- **Date:** not stated (R15b Q4). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** when a reclassified amount exceeds the fee, the clamped excess stays in the escrow and is also counted,
  so `receipts()` can over-count by that excess. Reaching it needs about 1e11 carry retirements; a test pins the bound.
- **Other options:** none recorded. Track the clamped excess separately (not recorded at the time).
- Source: DR-C-26; `SPEC:277`; spec §15.

### 3.5 Hook, lanes, crank and lock

**Date not stated**

<a id="dr-c-27"></a>
#### DR-C-27 · Donations refused by the hook; the locker settles both signs
- **Date:** not stated (finding IA1-001 = IA3-001, Critical). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** the hook now refuses pool donations (`HOOK_FLAGS` 0x28CC → 0x28EC), because a donation could freeze a
  launch's liquidity lane and its crank. The locker settles both debts and credits; `LiquidityAdded` reports the
  principal actually added.
- **Other options:** none recorded. Accept donations and absorb them in the locker only (not recorded at the time).
- Source: DR-C-27; `SPEC:358`, `SPEC:414`.

<a id="dr-c-28"></a>
#### DR-C-28 · Crank numbers final
- **Date:** not stated (§0 item 12, DEC-1). **Who:** Argus (M). **Change:** REDEPLOY (`minCrankRaw` per quote is CFG / SAFE).
- **Decided:** the crank constants are final: `MAX_STEP` 10, `MAX_MOVE` 100, `K` 10, `MIN_FILL_BPS` 5,000, `minCrankRaw`
  about $1, bucket `CAP` θ/2 per 1,200 blocks, one level per group. Any change is Argus (M)'s.
- **Other options:** `MAX_MOVE` 50 (rejected in DR-C-31 because it starves the liquidity lane; recorded there).
- Source: DR-C-28; `SPEC:61`, `SPEC:177`, `SPEC:194`, `SPEC:2263`.

<a id="dr-c-29"></a>
#### DR-C-29 · One bucket level per group; the griefer property stated as measured
- **Date:** not stated. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** each crank group (BUY, LIQUIDITY) has its own rate-limit bucket level, sized by its share. Argus (M)
  accepted, as measured, that a griefer can delay a crank by one tick; the griefer test stays as an expected-fail tracker.
- **Other options:** one shared level with fair-share measurement (Q-1); D2, freezing a sub-floor group's level (both recorded).
- **Later changes:** spec v2.29 (2026-10-10) removed leftover "one bucket per launch" wording and restated invariant I-12.
- Source: DR-C-29; `SPEC:173`, `SPEC:186`, `SPEC:120`; spec v2.29 §0.21 item 7.

<a id="dr-c-30"></a>
#### DR-C-30 · Attack acceptance thresholds
- **Date:** not stated. **Who:** Argus (M). **Change:** SPEC.
- **Decided:** the attack tests pass if skips are at most 12% of replayed cranks, DUST + RATE + BUCKET skips at most
  1%, and at most 5% of launches with lane income are ever slowed by more than 10 minutes; there is no ceiling on one
  bucket wait (the keeper alert covers it).
- **Other options:** none recorded. A ceiling on a single bucket wait (not recorded at the time; the register says none was set).
- Source: DR-C-30; `SPEC:174`, `SPEC:187-188`, `SPEC:175`, `SPEC:190`.

<a id="dr-c-31"></a>
#### DR-C-31 · The liquidity gate is the only JIT defence
- **Date:** not stated (Q-B6). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** the hook's liquidity gate (R-HOOK-12) stays the only defence against just-in-time liquidity; the bucket
  cap is not resized from the buy tax.
- **Other options:** `MAX_MOVE` 50, rejected because it starves the liquidity lane (recorded).
- Source: DR-C-31; `SPEC:176`.

<a id="dr-c-32"></a>
#### DR-C-32 · Liquidity swap share computed at the planned post-swap price
- **Date:** not stated (Q-4). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** the liquidity lane's swap share uses the price the swap is planned to reach; the residue carry stays as
  a backstop and unpaired quote is refunded.
- **Other options:** none recorded. Compute the share at the pre-swap price (not recorded at the time).
- Source: DR-C-32; `SPEC:123`.

<a id="dr-c-33"></a>
#### DR-C-33 · Blocklisted escrow: cranks revert, no executor change
- **Date:** not stated (R14 Q1, R18 Q2). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** if a quote's issuer blocklists a launch's escrow, that launch's cranks revert (its lanes freeze); the
  executor is not changed and the keeper simulates and never sends them. Arc's WETH also checks Circle's USDC
  blocklist, so WETH launches are covered too. This is accepted risk AR-5.
- **Other options:** none recorded. Skip such cranks inside the executor (not recorded at the time).
- Source: DR-C-33; `SPEC:268`, `SPEC:304`; spec §15 (AR-5).

<a id="dr-c-34"></a>
#### DR-C-34 · Opening-buy recipient is inflow for the rest of the launch transaction
- **Date:** not stated (IA-R2 report §10 Q7). **Who:** Argus (M). **Change:** SPEC.
- **Decided:** the opening-buy recipient counts as dividend inflow for the rest of the launch transaction (no code
  change). Today nothing pays dividends after the opening swap; a future same-transaction swap would not pay that recipient.
- **Other options:** none recorded. Exempt the recipient from the inflow rule (not recorded at the time).
- **Later changes:** written into spec v2.27 §15 (2026-10-07). Noted 2026-10-13: since the vault, the dev lock runs
  after the opening swap but only moves tokens from the excluded Portal to the vault, so the risk is unchanged.
- Source: DR-C-34; `docs/portal9/audit/IA_R2_REPORT.md` §10 Q7 (`:295`); `SPEC:2412-2414`.

<a id="dr-c-35"></a>
#### DR-C-35 · Permissionless `retryLock`; one lock vault for Portal 9's life (superseded)
- **Date:** not stated (Q-5, Q-7). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided (history):** a permissionless `retryLock(token)` retried a pending lock; the lock vault was an executor
  constructor value, so replacing it meant a new executor and a new Portal.
- **Other options:** none recorded. A Safe-replaceable vault address (not recorded at the time).
- **Later changes:** put on hold 2026-10-10 (vault redesign), then superseded by [DR-C-64](#dr-c-64): the lock lane
  and `retryLock` were deleted (commit `077f682`). The vesting vault is a separate contract wired once into the Portal
  ([DR-D-31](#dr-d-31)), so "one vault for the line's life" still holds in effect.
- Source: DR-C-35; `SPEC:124`, `SPEC:126`; spec v2.29 §0.21.

<a id="dr-c-36"></a>
#### DR-C-36 · Audit proceeds on the placeholder vault interface; the vault is a scoped delta review (superseded)
- **Date:** not stated (§0 item 1, DEC-4, §0.11 Q6). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided (history):** Portal 9 was coded against a placeholder lock-vault interface (an outside team, Redbullish,
  was to build the vault); the vault and the executor's lock leg were to get a scoped review later.
- **Other options:** none recorded. Wait for the real vault before auditing (not recorded at the time).
- **Later changes:** superseded 2026-10-09/10 by [DR-C-67](#dr-c-67) (this line builds the vault) and
  [DR-C-64](#dr-c-64) (lane removed). No external interface remains; the vault is in the line's audit scope, and
  finding IA3-008 was closed by removal.
- Source: DR-C-36; `SPEC:44`, `SPEC:2266`, `SPEC:255`, `SPEC:373`.

### 3.6 Takeover desk (CTO) and creator registry

"CTO" is a community takeover: holders apply to take over an inactive launch's payouts.

**Date not stated**

<a id="dr-c-37"></a>
#### DR-C-37 · Desk bounds: 10 pending applications per token; setter bounds
- **Date:** not stated. **Who:** Argus (M). **Change:** SAFE inside the bounds; REDEPLOY for the bounds.
- **Decided:** at most 10 unresolved takeover applications per token. Safe settings are bounded: inactivity window 3–30
  days (the default is the floor), minimum age 0–7 days, lapse up to 60 days, hold 1–20%, burn at most the hold, fee
  at most 5,000 USDC.
- **Other options:** none recorded. No per-token cap on applications (not recorded at the time).
- Source: DR-C-37; `SPEC:109`, `SPEC:111`, `SPEC:161`.

<a id="dr-c-38"></a>
#### DR-C-38 · A 10% holder can block a CTO by re-applying
- **Date:** not stated (IA2 Q4). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** intended behaviour ("nobody wins"): a large holder can stall a takeover by re-applying, paying a fresh
  10% deposit each round; the Safe resolves by rejecting and approving in one batch.
- **Other options:** none recorded. A cooldown on re-applications (not recorded at the time).
- **Later changes:** the spec §15 entry was found missing and added in v2.29 (2026-10-10).
- Source: DR-C-38; `SPEC:378`; spec v2.29 §0.21 item 7.

<a id="dr-c-39"></a>
#### DR-C-39 · A callable creator-of-record contract keeps its launch safe from takeover
- **Date:** not stated (IA2 U-2, Q5). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** a creator of record that is a contract anyone can call makes its launch takeover-proof; accepted because
  the creator chose that contract.
- **Other options:** none recorded. Exclude contract creators from counting as active (not recorded at the time).
- Source: DR-C-39; `SPEC:377`.

<a id="dr-c-40"></a>
#### DR-C-40 · DEC-2 sub-defaults built as written
- **Date:** not stated (§0 item 15, DEC-2). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** the creator of record's buys do not count as activity; it follows a recovery of its own address; a
  takeover hands it to the winner; on identity launches only identity claims count; there is no Safe setter. These
  defaults were never reviewed one by one.
- **Other options:** none recorded. A Safe setter for the creator of record (not recorded at the time).
- **Later changes:** spec v2.29 (2026-10-10) notes that "no Safe setter" leaves the dead end accepted in [DR-C-61](#dr-c-61).
- Source: DR-C-40; `SPEC:69`, `SPEC:2264`.

<a id="dr-c-41"></a>
#### DR-C-41 · Payout request binds the expected wallet
- **Date:** not stated (finding IA2-001, Medium). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** `approvePayoutRequest(token, leg, expectedWallet)` reverts unless the pending request names that wallet,
  so a leg's key cannot swap the request under the Safe's signed transaction. A request is valid for 7 days.
- **Other options:** none recorded. Approve by request id only (not recorded at the time).
- Source: DR-C-41; `SPEC:361`, `SPEC:1351`.

### 3.7 Identity claims

**Date not stated**

<a id="dr-c-42"></a>
#### DR-C-42 · Signer set empty at deploy; 2 ≤ threshold ≤ n ≤ 7; required before the final unpause
- **Date:** not stated. **Who:** Argus (M). **Change:** SAFE.
- **Decided:** IdentityClaims starts with no signers; the Safe's `setSignerSet` (3 signers, threshold 2) enables claims,
  and the deploy checker requires the set before the final unpause. Exactly `threshold` signatures are accepted; never 1-of-n.
- **Other options:** none recorded. Set the signers in the constructor (not recorded at the time).
- Source: DR-C-42; `SPEC:158`, `SPEC:157`, `SPEC:372`, `SPEC:1476`.

<a id="dr-c-43"></a>
#### DR-C-43 · Carry moves by claim right; `migrateTokens` Safe-only; `bind` refuses a migrated key
- **Date:** not stated (Q-P3-1…3). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** when an identity key migrates, the new key can claim everything the old key could and the old key never
  claims again; no escrow entry is made. `migrateTokens` stays Safe-only; binding a launch to a migrated-away key is
  refused. At most 4 carried-from keys.
- **Other options:** the v2.12 design with an escrow entry for the carry (recorded; superseded).
- Source: DR-C-43; `SPEC:153-155`, `SPEC:163`, `SPEC:1522-1526`.

<a id="dr-c-44"></a>
#### DR-C-44 · No Portal pre-check for a migrated-away identity key
- **Date:** not stated (R11c Q1). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** the Portal does not check for a migrated-away key (to save Portal bytes); the site reads `migratedTo(key)`
  and simulates every launch. A key migrated between simulation and inclusion wastes the sender's ~10.3M gas.
- **Other options:** none recorded. A Portal pre-check (not recorded at the time; rejected for bytes per the entry).
- Source: DR-C-44; `SPEC:214`; spec §15.

<a id="dr-c-45"></a>
#### DR-C-45 · `MAX_TOKENS_PER_CLAIM` 50
- **Date:** not stated (Q-P3-10, R11c Q4). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** one identity claim covers at most 50 tokens (8.73M gas measured on the legacy build; within 15M under via-IR).
- **Other options:** none recorded. A larger or smaller batch size (not recorded at the time).
- Source: DR-C-45; `SPEC:162`, `SPEC:217`.

### 3.8 Baskets and the Zap

A basket is a token backed by fixed amounts of up to three constituent tokens; the Zap is the contract that buys or
sells a basket launch in one call.

**Date not stated**

<a id="dr-c-46"></a>
#### DR-C-46 · Baskets are fixed-quantity; at most 3 constituents
- **Date:** not stated (§0 item 14, spec v2.14). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** baskets hold fixed quantities (no oracle, no rebalancing; the value split drifts), with at most 3 constituents.
- **Other options:** none recorded beyond the cap sizes measured in [DR-C-51](#dr-c-51) (4 and 5).
- **Later changes:** the reason was re-measured in spec v2.28 (2026-10-07): a griefed one-call basket bond refresh needs
  480,000 gas at 3 constituents, 622,500 at 4 and 767,500 at 5, against the hook's 600,000 stipend.
- Source: DR-C-46; `SPEC:68`, `SPEC:208`, `SPEC:540`.

<a id="dr-c-47"></a>
#### DR-C-47 · `setBasketFactory` is Safe-only and one-shot; only the FeeRouter's is validated
- **Date:** not stated (R12 Q1, IA2-002). **Who:** the builder, confirmed by Argus (M) (one-shot setter, accepted as
  built); Argus (M) (the validation fix). **Change:** REDEPLOY.
- **Decided:** the QuoteRegistry and the FeeRouter learn the BasketFactory once, from the Safe. Only the FeeRouter's
  setter also probes the address (finding IA2-002); a wrong QuoteRegistry value is caught only by the deploy checker.
- **Other options:** none recorded. Validate both setters on chain (not recorded at the time).
- Source: DR-C-47; `SPEC:200`, `SPEC:362`.

<a id="dr-c-48"></a>
#### DR-C-48 · No v4 constituent legs in v1; USDC/ARGUS Zap sells deliver constituents; Zap buys not limited
- **Date:** not stated (R12 Q6, IA2 U-1, §0.18 item 4). **Who:** Argus (M). **Change:** REDEPLOY (a new Zap; the Zap is replaceable).
- **Decided:** the v1 Zap has no Uniswap v4 constituent legs, so selling a USDC/ARGUS basket launch delivers the
  constituents instead of USDC, and the site says so. There is no separate limit on Zap buys (question Q-26-1 closed).
- **Other options:** none recorded beyond "v4 legs are a later Zap". Build v4 legs now (not recorded at the time).
- **Later changes:** spec v2.29 (2026-10-10) states the cause (ARGUS taxes transfers through its own v3 pool, which is
  on the Zap whitelist). The site's Zap gas floor of 2,300,000 later applies to every Zap call, buys included
  ([DR-C-95](#dr-c-95), [DR-S-33](#dr-s-33)).
- Source: DR-C-48; `SPEC:205`, `SPEC:376`, `SPEC:430`, `SPEC:452`.

<a id="dr-c-49"></a>
#### DR-C-49 · Zap trust and stray tokens; no fallback for a blocklisted router
- **Date:** not stated (R12 Q5, Q7, R16a Q6, IA2-004). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** the Zap trusts the caller's pool key; a launch token sent to the Zap outside a zap is the sender's loss
  (the next zap returns it to its caller); a router blocklisted by a constituent keeps the basket tokens and retries,
  with no fallback. In a Zap sell the seller's tokens settle from the seller (fix for IA2-004).
- **Other options:** none recorded. A fallback that splits the basket on a blocklisted router (not recorded at the time).
- Source: DR-C-49; `SPEC:206`, `SPEC:320`, `SPEC:204`, `SPEC:360`.

**Dated (oldest first)**

<a id="dr-c-50"></a>
#### DR-C-50 · Built but not in the spec: escrow binds IdentityClaims; transient callback flag
- **Date:** 2026-10-07 (confirmed, question Q-27-3). **Who:** the builder, confirmed by Argus (M). **Change:** SPEC.
- **Decided:** two behaviours built without spec text were confirmed as built: the escrow binds IdentityClaims as well
  as the CreatorRegistry, and the callback flag is kept in transient storage. Spec v2.27 records both.
- **Other options:** none recorded. Remove them to match the earlier spec (not recorded at the time).
- Source: DR-C-50; `docs/portal9/PORTAL9_P1B_REPORT.md:279-297`; spec v2.27 §0.19 item 16.

<a id="dr-c-51"></a>
#### DR-C-51 · The basket cap stays 3 (measured griefed); the path to 4 is written down
- **Date:** 2026-10-07. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** `MAX_CONSTITUENTS` stays 3, the largest cap whose griefed basket bond refresh completes in one call
  inside the hook's 600,000-gas stipend (480,000 needed at 3). The changes needed to reach 4 are listed for a future portal.
- **Other options:** a cap of 4 or 5, with the code, tooling and gas changes listed in the entry (recorded).
- Source: DR-C-51; `SPEC:540`, `SPEC:208`; `docs/portal9/reports/BASKET_CAP_MEASUREMENT_2026-10-07.md`.

<a id="dr-c-52"></a>
#### DR-C-52 · A griefed price route counts as a worst-case launch, live routes as typical
- **Date:** 2026-10-07. **Who:** Argus (M). **Change:** SPEC.
- **Decided:** a launch on a quote whose price route is griefed is held to the worst-case gas limit (≤ 15M); a launch on
  live routes to the typical limit (≤ 12.5M). Measured griefed worst case at 3 constituents: 14,071,594.
- **Other options:** hold griefed routes to 12.5M, which the line fails even at 2 constituents (recorded).
- Source: DR-C-52; `SPEC:562`, `SPEC:598`, `SPEC:2083`.

<a id="dr-c-53"></a>
#### DR-C-53 · F1: the price-read guard reserves no gas for the bond write (closed by the on-chain 150,000 floor)
- **Date:** 2026-10-08 (found 2026-10-07; was open for Potato). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** at a price-read cap of 120,000, a griefed read could leave too little gas for the bond write, so the call
  reverted and lost its progress. Argus (M) closed it by raising the on-chain floor to 150,000 (ruling I5,
  [DR-C-08](#dr-c-08)), where no revert was measured.
- **Other options:** (a) fix the guard to reserve gas for the write, a QuoteRegistry change; (b) deploy as audited under
  an interim Safe rule "keep the cap ≥ 150,000" (both recorded; neither taken).
- Source: DR-C-53; `SPEC:563`, `SPEC:603`, `SPEC:623`, `SPEC:1321`, `SPEC:2296`; `DELTA_D1` row 1.

### 3.9 Delta D1 and owner rulings through 2026-10-10

"Delta D1" is the set of seven owner-ruled contract changes made on 2026-10-09 (`docs/portal9/DELTA_D1.md`).

**Date not stated**

<a id="dr-c-61"></a>
#### DR-C-61 · The non-payee creator-of-record dead end is accepted (I3)
- **Date:** not stated (spec v2.29 §0.21 item 3). **Who:** Argus (M). **Change:** SPEC.
- **Decided:** a creator of record that is not a payee can keep its launch takeover-proof; the follow rules do not cover
  it. Accepted; on request, the Safe moves the payee with `recoverLeg`.
- **Other options:** none recorded. A Safe setter for the creator of record (not recorded at the time).
- Source: DR-C-61; spec v2.29 §0.21 item 3, R-CR-1b, §15.

**Dated (oldest first)**

<a id="dr-c-62"></a>
#### DR-C-62 · FEES-7 and FEES-4 accepted as Low / Info and skipped
- **Date:** 2026-10-07. **Who:** Argus (M). **Change:** none.
- **Decided:** no change for review items FEES-7 and FEES-4.
- **Other options:** fix them (not recorded at the time).
- Source: DR-C-62; spec v2.29 §0.21 item 5, §15.

<a id="dr-c-54"></a>
#### DR-C-54 · Hook bond-read reserve 186,000 (I14)
- **Date:** 2026-10-08. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** the hook's `BOND_READ_RESERVE` rose from 60,000 to 186,000 (the measured worst gas after a real bond
  read, 154,884, plus 20%), so a registry that uses its whole stipend never reverts the swap. Swaps sent with less gas
  than the read threshold skip the bond read.
- **Other options:** none recorded. Keep 60,000 and accept swap reverts (not recorded at the time).
- **Later changes:** 187,000 on 2026-10-12 ([DR-C-90](#dr-c-90)); 204,000 on 2026-10-13 ([DR-C-94](#dr-c-94)), kept by [DR-C-95](#dr-c-95).
- Source: DR-C-54; `DELTA_D1` row 2 and "I14" (`7c1b5a3c`); spec v2.29 §0.21 item 1b.

<a id="dr-c-55"></a>
#### DR-C-55 · `wire` requires its ten addresses to be distinct (I8a)
- **Date:** 2026-10-08 (from the audit change log's Delta D1 row I8a; the register entry gives no date). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** `Portal.wire` reverts `DuplicateWiredAddress(addr)` unless the ten wired addresses are all different.
- **Other options:** none recorded. Leave distinctness to the off-chain checker (not recorded at the time).
- Source: DR-C-55; `DELTA_D1` row 3 (`a4348c84`); spec v2.29 §0.21 items 1c, 7.

<a id="dr-c-58"></a>
#### DR-C-58 · LineControl paused at construction (I9)
- **Date:** 2026-10-08 (from the audit change log's Delta D1 row I9; the register entry gives no date). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** LineControl starts with launches paused; the Safe bundle's `pause()` stays as a harmless no-op.
- **Other options:** none recorded. Rely only on the bundle's `pause()` (the earlier design; not recorded at the time).
- Source: DR-C-58; `DELTA_D1` row 6 (`2903b1d8`); `TOOLING_D1` item 6.

<a id="dr-c-59"></a>
#### DR-C-59 · IDENTITY launches cannot be taken over, by the current payout mode (I11)
- **Date:** 2026-10-08/09. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** `applyForTakeover` reverts while a launch is paid to an identity (IDENTITY payout mode). Once any
  identity claim exists the launch can never leave that mode, so it can never be taken over. Replaces v2.28's "identity
  launches are eligible".
- **Other options:** keep identity launches eligible, as in v2.28 (recorded).
- Source: DR-C-59; `DELTA_D1` row 7 (`f5a8913a`); spec v2.29 §3, R-CTO-3.

<a id="dr-c-60"></a>
#### DR-C-60 · EURC and ARGUS TWAP-only; never a v4 route next to two TWAPs (PRICE-1)
- **Date:** 2026-10-08. **Who:** Argus (M). **Change:** CFG before deploy; SAFE (`setPricePools`) after.
- **Decided:** EURC and ARGUS price from one TWAP pool each; their v4 spot pools were removed (price pools 9 → 7). Rule:
  never add a v4 route next to two TWAPs. This removes the exposure, rather than accepting it.
- **Other options:** keep the v4 cross-check and accept the risk (recorded as not accepted).
- Source: DR-C-60; `TOOLING_D1` item 8 (`adcd894`); `RB` §1 "Price sources".

<a id="dr-c-56"></a>
#### DR-C-56 · Checked cast on the seed and opening buy (I8b)
- **Date:** 2026-10-09. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** the opening buy's amount is converted with a checked cast (`SafeCast.toInt256`), so an oversized amount
  can no longer turn into an exact-output buy with a false `OpeningBuy.quoteIn`. An earlier rejection on the permit
  paths is acceptable.
- **Other options:** none recorded. An explicit range check instead of the cast (not recorded at the time).
- Source: DR-C-56; `DELTA_D1` row 4 (`c47c17b7`); spec v2.29 R-POR-5.

<a id="dr-c-57"></a>
#### DR-C-57 · One Safe correction of a DEX factory's venue kind (I8d, option E)
- **Date:** 2026-10-09. **Who:** Argus (M). **Change:** SAFE (the correction); REDEPLOY (the rule).
- **Decided:** the Safe may correct an added DEX factory's venue kind once (`correctDexFactoryKind`), to a different
  kind, with no usage flag, because a wrong kind makes every pool marking through it revert, so it was never used.
- **Other options:** a usage flag set on the first `markPool`, which needs new wiring (recorded).
- **Later changes:** audit round 2 (2026-10-13) found the premise holds only for single-shape factories; accepted ([DR-C-93](#dr-c-93)).
- Source: DR-C-57; `DELTA_D1` row 5 (`e0bfeecb`); spec v2.29 R-LC-3.

<a id="dr-c-63"></a>
#### DR-C-63 · I7: bond-latch timing accepted as a risk; no `confirmBond()`
- **Date:** 2026-10-10 (was open). **Who:** Argus (M). **Change:** SPEC.
- **Decided:** accepted risk, no `confirmBond()` function. The bond read now runs only on swaps sent with about
  542,500 gas or more (about 525,000 before 2026-10-13), so on launches traded mostly outside the Argus site the
  "bonded" badge can lag. The bond is a flag and an event only; no funds move.
- **Other options:** add `confirmBond()`, a REDEPLOY (recorded).
- **Later changes:** on 2026-10-12 Argus (M) confirmed that "option B" in the vault rulings is this ruling.
- Source: DR-C-63; spec v2.29 §0.21 item 8, R-MCAP-7, I-15, §13 I7, §15.

<a id="dr-c-64"></a>
#### DR-C-64 · The lock lane is removed; the vault becomes an optional dev-supply lock
- **Date:** 2026-10-10. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** the buyback-and-lock lane is removed from Portal 9 (burn, liquidity and holder / creator distributions
  stay). The lock vault is re-scoped to an optional lock of the developer's own supply at launch, with a per-launch
  schedule within limits and a beneficiary fixed forever.
- **Other options:** keep the lock lane with an in-house vesting vault (the earlier plan in DR-C-35 / DR-C-36; recorded).
- **Later changes:** done: the lane removal landed in spec v2.29 (commit `077f682`) and the vault in spec v2.30
  ([DR-C-65](#dr-c-65) to [DR-C-89](#dr-c-89), [DR-D-31](#dr-d-31)).
- Source: DR-C-64; spec v2.29 §0.21 items 9–10; `docs/portal9/LANE_REMOVAL.md`; spec v2.30 §0.22.

### 3.10 Vesting vault and the dev lock

`ArgusV6VestingVault` is the line's own vesting vault. Anyone can lock any ERC-20 in it on a schedule; at launch, the
launcher may lock part of the opening buy (the "dev lock"). Rulings: Argus (M)'s design decisions of 2026-10-10, the
G-items (G1–G3c), and the E-items (E1–E20) recorded on 2026-10-11. The texts and dates of G1, G2, G3, G3b and G3c come
from Argus (M)'s hand-off note of 2026-10-11, supplied in chat on 2026-10-12. This group also holds the bond-read
reserve rulings of 2026-10-12 to 2026-10-14 and the audit round 2 contract dispositions, as in the register.

**Dated (oldest first)**

<a id="dr-c-67"></a>
#### DR-C-67 · G1: this line builds the vault; Redbullish out
- **Date:** 2026-10-09. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** "build the vesting vault ourselves (Redbullish out)". Unlock is a vesting schedule: all at once, or in
  intervals. There is no external vault or interface; the vault is built, tested and audited with the line.
- **Other options:** an outside team (Redbullish) builds the vault to a placeholder interface (recorded, superseded).
- Source: DR-C-67; spec v2.30 §0.22 A (G1), §6.13, §13 DEC-4.

<a id="dr-c-68"></a>
#### DR-C-68 · G2: the beneficiary is named at lock time; default the wallet that locked
- **Date:** 2026-10-09. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** the beneficiary is named when the lock is made; if none is named, it is the wallet that locked. For the
  dev lock the default is the opening-buy recipient ([DR-C-74](#dr-c-74)).
- **Other options:** none recorded. Beneficiary always the locker (not recorded at the time).
- Source: DR-C-68; spec v2.30 §0.22 A (G2).

<a id="dr-c-69"></a>
#### DR-C-69 · G3: locks are tied to the wallet that locked them, never re-resolved to the creator
- **Date:** 2026-10-09. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** a lock records its depositor and beneficiary when made; the vault never looks up or redirects to a
  token's creator.
- **Other options:** none recorded. Pay the token's current creator of record (not recorded at the time).
- Source: DR-C-69; spec v2.30 §0.22 A (G3).

<a id="dr-c-65"></a>
#### DR-C-65 · Vault scope: an optional dev-supply lock at launch, and a general-purpose vesting vault
- **Date:** 2026-10-10 (design decisions 2 and 4). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** the launcher may lock dev supply inside the one-signature launch, choosing within limits either one
  unlock (type a) or equal tranches, optionally after a cliff (type b). Anyone can lock any ERC-20 later under the same
  rules.
- **Other options:** a launch-only lock with no general use (not recorded at the time).
- Source: DR-C-65; spec v2.30 §0.22 A2, §6.13 (R-VV-1…R-VV-13); `docs/portal9/VAULT_AND_LANE_REMOVAL_DESIGN.md`.

<a id="dr-c-66"></a>
#### DR-C-66 · A lock's beneficiary is fixed forever at lock time
- **Date:** 2026-10-10 (design decision 3). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** after a lock is made its beneficiary never changes: no transfer, no redirect, no admin override. A later,
  separate lock may name anyone. A lost or blocklisted beneficiary strands the lock ([DR-C-75](#dr-c-75)).
- **Other options:** none recorded. A beneficiary-initiated transfer or a Safe override (not recorded at the time).
- Source: DR-C-66; spec v2.30 §0.22 A3, R-VV-2, §15 "Fixed beneficiary".

<a id="dr-c-70"></a>
#### DR-C-70 · G3b: the schedule is chosen per launch, within limits
- **Date:** 2026-10-10. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** each launch carries its own dev-lock schedule, which the vault alone checks against fixed limits
  ([DR-C-79](#dr-c-79)).
- **Other options:** none recorded. One line-wide schedule set by the Safe (not recorded at the time).
- Source: DR-C-70; spec v2.30 §0.22 A (G3b).

<a id="dr-c-71"></a>
#### DR-C-71 · G3c: each lock's beneficiary is fixed forever; a later lock can name a different wallet
- **Date:** 2026-10-10. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** the same rule as [DR-C-66](#dr-c-66) and E5 ([DR-C-76](#dr-c-76)): every lock is a new id with its own
  fixed beneficiary.
- **Other options:** none recorded. Allow topping up an existing lock (rejected in E5).
- Source: DR-C-71; spec v2.30 §0.22 A (G3c).

<a id="dr-c-72"></a>
#### DR-C-72 · E1: a Portal size pass first, measured (R-POR-12's margin)
- **Date:** 2026-10-11. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** win Portal bytes back before adding the dev lock, rather than accept a smaller audit-fix margin. Three
  functions moved into `ArgusV6LaunchMath` with no behaviour change: the Portal went from 22,646 to 20,592 bytes, and
  after the dev lock is 21,234, 2,766 under the 24,000 gate. Launch gas rose by 6,104 (typical).
- **Other options:** accept a margin below 1,500 bytes (recorded as the alternative rejected).
- Source: DR-C-72; spec v2.30 §0.22 A (E1), R-POR-12; commit `4181b9f`.

<a id="dr-c-73"></a>
#### DR-C-73 · E2: no dividends while locked; the vault is in every launch's exclusion set
- **Date:** 2026-10-11. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** the vault takes the tenth wiring slot, so it is excluded from dividends at launch; locked tokens earn
  nothing and leave the eligible supply, raising every other holder's share. No code change was needed.
- **Other options:** none recorded. Let locked tokens earn dividends for the beneficiary (not recorded at the time).
- Source: DR-C-73; spec v2.30 §0.22 A (E2), R-VV-12, R-TOK-4.

<a id="dr-c-74"></a>
#### DR-C-74 · E3: the dev lock's beneficiary is `openingBuyRecipient`; in the vault's own `lock`, zero = `msg.sender`
- **Date:** 2026-10-11. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** the dev lock's beneficiary is the opening-buy recipient, already validated and signed; the site pre-fills
  the launcher's wallet, editable before signing.
- **Other options:** none recorded. A separate beneficiary field in the launch (not recorded at the time).
- Source: DR-C-74; spec v2.30 §0.22 A (E3), R-VV-2, R-VV-13.

<a id="dr-c-75"></a>
#### DR-C-75 · E4: a fixed beneficiary that becomes unusable is accepted, and disclosed
- **Date:** 2026-10-11. **Who:** Argus (M). **Change:** SPEC.
- **Decided:** if the beneficiary loses its keys or the token blocklists it, the tokens can never be released to anyone.
  No redirect; the site discloses this before signing.
- **Other options:** none recorded. A recovery path through the Safe (not recorded at the time; excluded by [DR-C-66](#dr-c-66)).
- Source: DR-C-75; spec v2.30 §0.22 A (E4), §15 "Fixed beneficiary".

<a id="dr-c-76"></a>
#### DR-C-76 · E5: no top-up; every lock is a new id
- **Date:** 2026-10-11. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** each `lock` creates a new id with its own amount and schedule, which keeps each lock's rounding exact.
- **Other options:** none recorded. Allow adding to an existing lock (not recorded at the time).
- Source: DR-C-76; spec v2.30 §0.22 A (E5), R-VV-2.

<a id="dr-c-77"></a>
#### DR-C-77 · E6: no extend
- **Date:** 2026-10-11. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** a schedule never moves. An extend-only option could be added later only by a new vault.
- **Other options:** extend-only (recorded, deferred to a future vault).
- Source: DR-C-77; spec v2.30 §0.22 A (E6), R-VV-2.

<a id="dr-c-78"></a>
#### DR-C-78 · E7: anyone may release; it always pays the fixed beneficiary
- **Date:** 2026-10-11. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** `release` and `releaseMany` are permissionless; the caller chooses only when, and the tokens always go to
  the beneficiary, who may receive a tranche at a time it did not choose.
- **Other options:** none recorded. Beneficiary-only release (not recorded at the time).
- Source: DR-C-78; spec v2.30 §0.22 A (E7), R-VV-5, R-VV-6, §15.

<a id="dr-c-79"></a>
#### DR-C-79 · E8: the schedule limits
- **Date:** 2026-10-11. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** first tranche at least 1 day out; last tranche 7 to 1,825 days out; type (b) interval 1–365 days; count
  1–260; a single tranche has interval 0; amount at least the count. These are constants of the immutable vault, and
  the deploy checker pins them.
- **Other options:** none recorded. Safe-settable limits (not recorded at the time).
- Source: DR-C-79; spec v2.30 §0.22 A (E8), R-VV-3; `V5.md` §2.4.

<a id="dr-c-80"></a>
#### DR-C-80 · E9: no schedule pre-check in the Portal (variant 1c)
- **Date:** 2026-10-11. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** the vault alone checks the schedule, inside the launch; the site pre-checks with `checkSchedule`. This
  saves Portal bytes; a malformed schedule reverts the launch late (costing gas, never funds).
- **Other options:** a Portal pre-check (recorded in the design as the variant not chosen).
- Source: DR-C-80; spec v2.30 §0.22 A (E9), §5 step 3, §15 "Late schedule refusal".

<a id="dr-c-81"></a>
#### DR-C-81 · E10 OVERRIDDEN: a partial dev lock
- **Date:** 2026-10-11. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** the launcher chooses what share of the opening buy to lock (`DevLock {lockBps, firstUnlockAfter,
  interval, count}`): that share goes into the vault for the opening-buy recipient and the rest is paid to the recipient
  liquid. `count == 0` means no lock.
- **Other options:** lock all of the opening-buy output (the builder's recommendation, overridden; recorded).
- Source: DR-C-81; spec v2.30 §0.22 A (E10), §5 step 12, R-POR-2, R-VV-13; commit `81ff841`.

<a id="dr-c-82"></a>
#### DR-C-82 · E11: the schedule is relative to inclusion, recorded as absolute
- **Date:** 2026-10-11. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** the first unlock counts from the block the launch is mined in, so a late launch keeps its full lock; the
  `Locked` event records the absolute time.
- **Other options:** none recorded. An absolute time fixed at signing (not recorded at the time).
- Source: DR-C-82; spec v2.30 §0.22 A (E11), R-VV-2.

<a id="dr-c-83"></a>
#### DR-C-83 · E12 AMENDED: `OpeningBuy` unchanged by a dev lock
- **Date:** 2026-10-11. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** the Portal's `OpeningBuy` event still names the opening-buy recipient and the full output; the vault's
  `Locked` event (depositor = the Portal) carries the locked part. Indexers read both.
- **Other options:** make the vault the `OpeningBuy` recipient (the recommendation, amended; recorded).
- Source: DR-C-83; spec v2.30 §0.22 A (E12), R-POR-9, R-VV-10, R-VV-13.

<a id="dr-c-84"></a>
#### DR-C-84 · E13: no on-chain per-token lock index; a paginated per-beneficiary index
- **Date:** 2026-10-11. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** a launch's dev lock is found from its transaction's `Locked` event; `lockedTotal(token)` gives the total;
  `locksOf(beneficiary)` is paginated so spam cannot break it.
- **Other options:** none recorded. An on-chain per-token index (not recorded at the time).
- Source: DR-C-84; spec v2.30 §0.22 A (E13), R-VV-9.

<a id="dr-c-85"></a>
#### DR-C-85 · E14: no on-chain identity check of the vault in `wire`; the checker pins it
- **Date:** 2026-10-11. **Who:** Argus (M). **Change:** SCRIPT.
- **Decided:** `wire` only checks the vault slot is non-zero and distinct. The deploy checker (`CheckPortal9._checkVault`,
  DEPLOY-16) pins the vault's runtime code hash, its sweeper (the Safe), its six limits and the Portal's slot 7.
- **Other options:** none recorded. An on-chain code-hash check in `wire` (not recorded at the time).
- Source: DR-C-85; spec v2.30 §0.22 A (E14), R-POR-11; `V5.md` §2.4; commit `b10654b`.

<a id="dr-c-86"></a>
#### DR-C-86 · E16: `bucketState` returns a 4-tuple
- **Date:** 2026-10-11. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** `bucketState` returns `(levelBuy, levelLiq, bucketBlock, cap)`; the lock-pending field was dropped with
  the lane removal, and the keeper's Portal 9 ABI is regenerated.
- **Other options:** keep the old tuple shape with a zero field (not recorded at the time).
- Source: DR-C-86; spec v2.30 §0.22 A (E16); `docs/portal9/LANE_REMOVAL.md` §1; commit `077f682`.

<a id="dr-c-88"></a>
#### DR-C-88 · E18: `PortalWiring.lockVault` renamed `vestingVault`, same position (slot 7)
- **Date:** 2026-10-11. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** the wiring field is renamed; the ten-address wiring, the duplicate check, the exclusion list and the
  reserved-address check keep their shape.
- **Other options:** none recorded. Add an eleventh slot (not recorded at the time).
- Source: DR-C-88; spec v2.30 §0.22 A (E18), R-POR-11; commit `81ff841`.

<a id="dr-c-89"></a>
#### DR-C-89 · E20: the vault's name is `ArgusV6VestingVault`
- **Date:** 2026-10-11. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** the contract is named `ArgusV6VestingVault`; its event signatures differ from Portal 8's lock sink by design.
- **Other options:** reuse Portal 8's names and events (not recorded at the time).
- Source: DR-C-89; spec v2.30 §0.22 A (E20).

<a id="dr-c-87"></a>
#### DR-C-87 · E17: DELTA_D1's I1 is moot; I8c is moot
- **Date:** 2026-10-12 (both confirmed final by Argus (M)). **Who:** Argus (M). **Change:** none.
- **Decided:** two items held back from Delta D1 need no work. I1 ("vault guards") was the lane executor's lock-path
  guards, all deleted with the lane (`077f682`). I8c, never written down by name, is read by elimination as the
  vault-rewrite guards of the 2026-10-08 implementation review, moot for the same reason. Nothing built; no test changed.
- **Other options:** build vault guards in the new vault (not recorded at the time; the vault has no external input).
- **Later changes:** I8c stayed open until Argus (M) confirmed the reading on 2026-10-12.
- Source: DR-C-87; spec v2.30 §0.22 A (E17); `docs/portal9/DELTA_D1.md` "NOT in this delta"; `docs/portal9/audit/RECONCILE_1008.md` §4.

<a id="dr-c-90"></a>
#### DR-C-90 · C10: the hook's bond-read reserve 187,000 (re-measured over address layouts)
- **Date:** 2026-10-12. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** "re-measure and bump": the gas used after a bond read moves with the deployed addresses (worst 155,214
  over 24 address layouts and both token orders), so the reserve rose from 186,000 to 187,000 (155,214 × 1.2, rounded
  up to the thousand; commit `3339d39f`). The site's gas headroom became 787,000.
- **Other options:** none recorded. Keep 186,000 at 19.83% margin (not recorded at the time).
- **Later changes:** superseded 2026-10-13 by 204,000 ([DR-C-94](#dr-c-94)); the layout measurement re-run at 204,000
  was unchanged and stays the single-hop regression.
- Source: DR-C-90; spec v2.30 §0.22 A (C10) and D (C10); `DELTA_D1.md` I14.

<a id="dr-c-91"></a>
#### DR-C-91 · R2-C-1: `releaseMany` is all-or-nothing against planted locks (accepted in the contract)
- **Date:** 2026-10-13 (audit round 2 triage). **Who:** Argus (M). **Change:** REDEPLOY to change.
- **Decided:** no contract change. A stranger can lock a token that reverts on transfer for any beneficiary, which makes
  `releaseMany` over all that beneficiary's locks revert; `release(id)` per lock still pays and no locked funds are at
  risk. The site and keeper release lock by lock and show only Portal-deposited locks as dev locks.
- **Other options:** a per-id `try` inside `releaseMany` (more bytes; a redeploy) (recorded).
- Source: DR-C-91; `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-C-1; spec v2.30 R-VV-6 note.

<a id="dr-c-92"></a>
#### DR-C-92 · R2-C-4: a lock naming a launch's creator can be forged; the per-beneficiary index can be spammed (Info)
- **Date:** 2026-10-13. **Who:** Argus (M). **Change:** REDEPLOY to change.
- **Decided:** no change. Only the `Locked` event's depositor (the Portal) marks a real dev lock, and pagination keeps
  spam harmless on chain. The site, keeper and deploy tooling key the dev-lock badge on the launch transaction's
  `Locked` event with depositor = the Portal, never on `locksOf(creator)`.
- **Other options:** store the depositor in each lock on chain (not recorded at the time).
- Source: DR-C-92; `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-C-4.

<a id="dr-c-93"></a>
#### DR-C-93 · R2-C-5: `correctDexFactoryKind`'s premise holds for single-shape factories only (Info)
- **Date:** 2026-10-13. **Who:** Argus (M). **Change:** REDEPLOY (the comment).
- **Decided:** no change; the source comment is frozen for the audited line. A factory answering two lookup shapes
  could have marked pools under the wrong kind; the Safe can already add any factory, so this grants no new power.
- **Other options:** correct the NatSpec now (not recorded at the time; it is `src/`, frozen).
- Source: DR-C-93; `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-C-5.

<a id="dr-c-94"></a>
#### DR-C-94 · R2-C-2: the bond-read reserve 204,000; I-16 covers single-hop and two-hop routes; 3+ hops accepted
- **Date:** 2026-10-13 (option A; was open). **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** two-hop Universal Router routes measured a worst of 169,752 gas after the bond read, which 187,000
  covered by only 10.2%. The reserve rose to 204,000 (169,752 × 1.2 = 203,703, rounded up; commit `b41aa913`). The
  guarantee (invariant I-16: the reserve covers that gas by at least 20%) covers one- and two-hop routes; three or more
  hops are an accepted limit (a swap may revert; no loss of funds). Read threshold about 542,500; site headroom 804,000.
- **Other options:** keep 187,000 and narrow I-16 to single-hop and Portal-9-last routes (option B, recorded).
- **Later changes:** the 2026-10-13 re-audit found Zap sells not covered at 204,000; [DR-C-95](#dr-c-95) (option D)
  keeps 204,000 and accepts every Zap sell as a limit.
- Source: DR-C-94; `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-C-2; spec v2.30 §0.22 A / D (C10), I-16, R-MCAP-7, §15.

<a id="dr-c-95"></a>
#### DR-C-95 · RA-C-1: the reserve stays 204,000 (option D): UR one and two hops guaranteed; 3+ hops and every Zap sell accepted; every Zap call ≥ 2,300,000 gas
- **Date:** 2026-10-13 (option D); Zap buys and RA-T-4 2026-10-14. **Who:** Argus (M). **Change:** REDEPLOY to change; nothing changed.
- **Decided:** the reserve stays 204,000 (no contract change). One- and two-hop Universal Router routes are guaranteed
  by at least 20%; routes of three or more hops and every Zap sell are accepted limits (never a loss of funds). The site
  sends every Zap call with at least 2,300,000 gas and uses at most two hops ([DR-S-33](#dr-s-33)). Zap buys (198,995)
  are covered without the 20% margin, a "thin-margin case". RA-T-4 is closed: two hops need 160,038, a 27% margin.
- **Other options:** (a) a reserve of 1,010,000, above Argus (M)'s own 350,000 stop; (b) cover routes up to three hops
  and the Zap's constituent paths (284,000) and accept Zap sells with legs; (c) a design change beyond the constant
  (all recorded). The first ruling (option A: cover every first-party path) computed 1,010,000 and stopped.
- Source: DR-C-95; `docs/portal9/audit/round2/REAUDIT_CONTRACTS_TOOLING.md` RA-C-1, RA-T-4;
  `docs/portal9/audit/round2/RA-C-1_first_party_tail_measurement.md`; spec v2.30 §0.22 D (C10), I-16, §15.

### 3.11 Contracts: confirmations ledger

Rows where Argus (M) confirmed the builder's as-built behaviour ("Confirmed", "Accepted as built"). For every row:
**who** = the builder, confirmed by Argus (M); **date** = not stated (the cited spec answer tables); **change** =
REDEPLOY; **other options** = none recorded (the register marks "alternatives not recorded"; the realistic alternative
in each case is the opposite behaviour, not recorded at the time). Each row's source is the register ledger row plus the
`SPEC:` lines given.

| ID | What was confirmed, in plain words | Source |
|---|---|---|
| <a id="l-c-01"></a>L-C-01 | The bond tick rounds toward the start, so an opening buy may be refused up to one tick spacing (~2%) early (Q-D4). | `SPEC:95` |
| <a id="l-c-02"></a>L-C-02 | Launch steps 0–3 run in order, then `HookMismatch` / `SeedTooExpensive`; seed dust goes to `0x…dEaD` (Q-D5, Q-D6). | `SPEC:96-97` |
| <a id="l-c-03"></a>L-C-03 | The bond latch's confirming read uses the refresh's `interval − 1` maximum age (119 blocks near the bond) (Q-D9). | `SPEC:98` |
| <a id="l-c-04"></a>L-C-04 | No separate "executor wired" check; a registered price reader stays reserved forever (Q-D11, Q-D12). | `SPEC:100-101` |
| <a id="l-c-05"></a>L-C-05 | The escrow interface declares `token`, `quote`, `laneExecutor`, `laneBudget`; `launches(token)` carries `positionId`. | `SPEC:102-103` |
| <a id="l-c-06"></a>L-C-06 | Takeover refund events widened to `RefundCredited` / `RefundWithdrawn(applicant, asset, amount)` (Q-P2B-2). | `SPEC:110` |
| <a id="l-c-07"></a>L-C-07 | Router fees owed are credited on `approve` and withdrawn permissionlessly; the returned half is pushed in `approve`; `approve` resolves only the approved application (Q-P2B-4…6). | `SPEC:112-114`; `src/ArgusV6TakeoverDesk.sol:269` |
| <a id="l-c-08"></a>L-C-08 | BUY crank pacing recorded; `Cranked.refTick` is in pool orientation (Q-3, Q-6). | `SPEC:122`, `:123` |
| <a id="l-c-09"></a>L-C-09 | Permit details: deadline rules, Permit2 signs a maximum, the witness struct, a `bytes` EIP-3009 signature (so contract wallets can launch), no digest view, `collect` re-decodes calldata, no opening-buy residue check (Q-R8-1…7, 11). | `SPEC:137-143` |
| <a id="l-c-10"></a>L-C-10 | Identity claims details: `claimedFrom` set only by the current identity; provider id format; `emergencySweepIdentity`; one bad token reverts a claim; a zero claim emits and counts; one unlock per claim (Q-P3-4…14, not 6, 9, 10). | `SPEC:156-166` |
| <a id="l-c-11"></a>L-C-11 | The bucket level and both budgets are read at the call's start; about one BUY crank per ~545 blocks is the designed pacing (Q-B1, Q-B4). | `SPEC:172`, `:173` |
| <a id="l-c-12"></a>L-C-12 | A zero bucket quantity skips; each group cap rounds down; cuts are stored only on execution; views `bucketLevelsNow` / `bucketState` (Q-C4…C8). | `SPEC:189-193` |
| <a id="l-c-13"></a>L-C-13 | The migrated-key check is in `bind` only; both error names kept (R11b Q1, Q2). | `SPEC:183-184` |
| <a id="l-c-14"></a>L-C-14 | A revoked constituent stops new launches on its basket; a basket's `minCrankRaw` is $1 at admission; a partial basket bond read writes no basket price (R12 Q2…Q4). | `SPEC:201-203` |
| <a id="l-c-15"></a>L-C-15 | Test fixtures: `minCrankRaw` 1 raw unit in the P1d fixture, about $1 in integration fixtures (R10c Q5). | `SPEC:224` |
| <a id="l-c-16"></a>L-C-16 | No share multiplier; add-only setters emit only the new value (v2.10). | `SPEC:1336-1337`, `:1133-1134` |
| <a id="l-c-17"></a>L-C-17 | The token learns its Portal from `TokenFactory.portal()`; `bindHook` takes LineControl; the locker grants no approvals (v2.11 Q-B1, Q-B2, Q-B11). | `SPEC:1038-1039`, `:983-985`, `:1074-1076` |
| <a id="l-c-18"></a>L-C-18 | A snipe-listed origin trades as public after 3 s; dust-floor over-count accepted; bond refresh at `interval − 1`; "within 4×" = 13,863 ticks; `refreshBond()` never latches; the initial reference tick is keyed on `sender == portal` (v2.12 Q-C1…C6). | `SPEC:955-969`, `:2381-2386` |
| <a id="l-c-19"></a>L-C-19 | Creator-registry details: closed-epoch self-claims are not activity; a migration restarts the takeover window; recovery moves neither `lastActive` nor the creator of record; and five more rules listed in the register (v2.12 FQ-B3, Q-P2A-1…11). | `SPEC:1346-1351`, `:1320-1322`, `:1366-1367` |
| <a id="l-c-20"></a>L-C-20 | The internal-audit Info items handled as documented or fixed: `isReserved(token, 0)` false for a non-launch; TWAP rounding documented; the IA2 event flag, missing events and `migrateIdentity` check fixed; the dust bound and the shared heartbeat nonce documented (§0.16 Infos). | `SPEC:366-370` |
| <a id="l-c-21"></a>L-C-21 | `VenueKind.ALGEBRA` may be added by the Safe later (IA3 Q7). | `SPEC:380` |
| <a id="l-c-22"></a>L-C-22 | The reference tick costs 430 gas under via-IR; burn-then-take passes on Arc's PoolManager; `heartbeatBySig` (contract-wallet signatures) ships (§0.2 items 6, 9, 11). | `SPEC:54`, `:55`, `:58` |

Sources: register "Contracts: confirmations ledger" (L-C-01…L-C-22).

<a id="deploy-tooling"></a>
### 3.12 P9 audit final changes (2026-10-16)

The dev team's decisions M confirmed as written, and M's rulings, of the P9 audit final changes (`audit/P9_AUDIT_FINAL_CHANGES.md`; spec v2.31 §0.23).

<a id="dr-c-96"></a>
#### DR-C-96 · I8: `correctDexFactoryKind` is option E; "unused" is not checked on chain (accepted)
- **Date:** 2026-10-16 (P9 audit final changes). **Who:** Argus (M) (2026-10-08, I8; recorded 2026-10-16, AF-74). **Change:** CODE (none: as built).
- **Decided:** `LineControl.correctDexFactoryKind(factory, newKind)` (Safe-only, an added factory only, a different kind only, once per factory) is the I8 hardening of record, option E. The ruling's "only while unused" is **not** checked on chain: a factory whose stored kind is wrong makes every `markPool` through it revert, so it cannot have been used. Accepted.
- **Why:** The stored kind fixes the factory lookup; a usage flag would add state and a Token / TokenFactory change for a case that cannot arise.
- Source: DR-C-96; M's I8 ruling of 2026-10-08 (`R2 J1`, `audit/P9_AUDIT_FINAL_CHANGES.md` §3.1); spec v2.29 §0.21 item 1e, v2.31 §0.23 AF-74; `DELTA_D1.md` row 5; tests `test_DeltaD1_I8d_*` (now citing R-LC-3, AF-44). `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.

<a id="dr-c-97"></a>
#### DR-C-97 · RA-C-1 restated: a Zap sell can revert in a gas band, even with a working registry (accepted)
- **Date:** 2026-10-16 (P9 audit final changes). **Who:** the dev team, confirmed by Argus (M) (CONFIRMED 2026-10-16, AF-60). **Change:** DOC.
- **Decided:** Accept, as ruled in DR-C-95; spec v2.31 §15 and I-16 state the real condition: a Zap sell on a refresh-due launch can revert when its gas limit lies within about one bond read's cost below its full cost, even with a working registry, not only when the registry uses its whole stipend.
- **Why:** The site's 2,300,000-gas floor covers every first-party Zap call; `R2`'s `Review2ZapSellBand` did not reproduce the band with a working registry over 241 limits. The text, not the risk, was wrong. No funds are ever lost.
- Source: DR-C-97; `R2 J8`; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.6; spec v2.31 I-16, §15; audit package §11. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.

<a id="dr-c-98"></a>
#### DR-C-98 · `wire`'s vault slot is not checked against the PoolManager, PositionManager, FeeRouter or Portal: enforced off chain
- **Date:** 2026-10-16 (P9 audit final changes). **Who:** the dev team, confirmed by Argus (M) (CONFIRMED 2026-10-16, AF-61). **Change:** SCRIPT.
- **Decided:** Accept on chain (no `src/` change); stage B (`DeployPortal9Portal._beforeBroadcast`, `_requireVaultDistinct`) and the pre-wire check (`CheckPortal9PreWire._runPreWire`) refuse a vault at any of the four (`test/deploy/StageBPreWireGates.t.sol::test_AF_61_*`).
- **Why:** A match makes every launch fail and needs a redeploy. The vault is a stage-A CREATE2 contract at a predicted address, so a collision can only come from a wrong config, which the gates refuse before `wire`.
- Source: DR-C-98; `R2 J8` (`src/libraries/ArgusV6LaunchMath.sol:325-343`); `eab9113d`. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.

<a id="dr-c-99"></a>
#### DR-C-99 · A double-entry-point token's locked balance is sweepable through its second address (accepted as Info)
- **Date:** 2026-10-16 (P9 audit final changes). **Who:** the dev team, confirmed by Argus (M) (CONFIRMED 2026-10-16, AF-62). **Change:** DOC.
- **Decided:** Accept as Info (Safe-gated, by the owner's rule); documented in the vault doc §5.2, spec v2.31 §15 and the site's "Lock tokens for any token" copy.
- **Why:** Only the Safe can sweep. Launch tokens are Portal 9 ERC-20s with one entry point; the case is third-party tokens locked through "Lock tokens".
- Source: DR-C-99; `R2 J8` (`src/ArgusV6VestingVault.sol:84`, `:183-189`); `16906f6b`. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.

<a id="dr-c-100"></a>
#### DR-C-100 · Rebase and reflection yield on a locked token becomes sweepable surplus (accepted)
- **Date:** 2026-10-16 (P9 audit final changes). **Who:** the dev team, confirmed by Argus (M) (CONFIRMED 2026-10-16, AF-63). **Change:** DOC.
- **Decided:** Accept; documented in the vault doc's surplus list and §6, spec v2.31 §15 and the "Lock tokens" copy.
- **Why:** The same reach as DR-C-99: third-party tokens only, and only the Safe can move it.
- Source: DR-C-100; `R2 J8`; `16906f6b`. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.

### 3.13 Audit round 3 (2026-10-19)

M's rulings on `R3` (Andrew's heavy pass, round 3), every recommendation taken (M, 2026-10-19).

<a id="dr-c-101"></a>
#### DR-C-101 · J10 (DL25): the opening buy may cross the bond
- **Date:** 2026-10-19 (audit round 3, run A5). **Who:** Argus (M) (RULED 2026-10-17). **Change:** REDEPLOY.
- **Decided:** The Portal no longer refuses an opening buy that leaves the pool at or past the bond (`BundleCrossedTheBond` removed); `minTokensOut` still binds. The bond latches on the first public-class swap of the next block, never within the launch.
- **Why:** The check refused a creator's own large opening buy and protected nobody: the bond is a badge, and the buyer has `minTokensOut`.
- Source: DR-C-101; `R3` J10; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32 §0.24; session (am), 2026-10-19, `portal9/audit-final-1`.

<a id="dr-c-102"></a>
#### DR-C-102 · J11 (DL26): a contract launcher names its creator of record
- **Date:** 2026-10-19 (audit round 3, run A5). **Who:** Argus (M) (RULED 2026-10-17; SPLIT and IDENTITY 2026-10-19). **Change:** REDEPLOY.
- **Decided:** On `launch`, a contract (or a constructor) launching a WALLET launch makes `payout.wallet` the creator of record ~~and the key of the launch's addresses~~; a zero wallet or a SPLIT is refused (`ContractLauncherWithoutWallet`); an IDENTITY launch keeps the launcher; EOAs and `launchWithPermit` are unchanged. **Updated 2026-10-19 (session (am-1), run A5b; AF-120, the dev team):** the launch's addresses are keyed on the launcher (the caller, or the permit signer), never on the wallet, so nobody can take a wallet's announced addresses.
- **Why:** A contract launcher became the creator of record, which could keep a launch takeover-proof while the person behind it had no claim.
- Source: DR-C-102; `R3` J11; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32 §0.24; session (am), 2026-10-19, `portal9/audit-final-1`.

<a id="dr-c-103"></a>
#### DR-C-103 · A rejected takeover application's fee goes to the router
- **Date:** 2026-10-19 (audit round 3, run A5). **Who:** Argus (M) (RULED 2026-10-18). **Change:** REDEPLOY.
- **Decided:** `reject` and `rejectAll` refund the deposit and credit the 250 USDC fee to the router; expiry and cancellation refund both; approval is unchanged.
- **Why:** Contest griefing cost only a locked deposit; it now costs 250 USDC per round.
- Source: DR-C-103; `R3`; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32 §0.24; session (am), 2026-10-19, `portal9/audit-final-1`.

<a id="dr-c-104"></a>
#### DR-C-104 · Dust sells in second 0 (accepted)
- **Date:** 2026-10-19 (audit round 3, run A5). **Who:** Argus (M) (RULED 2026-10-18). **Change:** DOC.
- **Decided:** No change: a sell of under 100 base units of the quote in the surcharge window can pay up to its whole gross, because the tax rounds up and the surcharge down.
- **Why:** Dust only.
- Source: DR-C-104; `R3`; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32 §0.24; session (am), 2026-10-19, `portal9/audit-final-1`.

<a id="dr-c-105"></a>
#### DR-C-105 · The Zap: its amount error, and the pool whitelist policy
- **Date:** 2026-10-19 (audit round 3, run A5). **Who:** Argus (M) (RULED 2026-10-18). **Change:** REDEPLOY / SAFE.
- **Decided:** A launch-leg amount above int256's maximum reverts with the checked cast's error; the Safe whitelists standard Uniswap v3 and Aero Lite pools only, since a whitelisted pool can take up to a call's slack.
- **Why:** A correct error, and a rule that matches what a whitelisted pool can do.
- Source: DR-C-105; `R3`; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32 §0.24; session (am), 2026-10-19, `portal9/audit-final-1`.

<a id="dr-c-106"></a>
#### DR-C-106 · `Launched` names the launcher
- **Date:** 2026-10-19 (run A5c). **Who:** Argus (M) (RULED 2026-10-19, run A5b's finding 1). **Change:** REDEPLOY.
- **Decided:** `Launched` ends with `address launcher` (unindexed; the three indexed slots stay `token`, `creator`, `quote`): the caller of `launch`, or the permit signer. `creator` stays the creator of record. New topic0 `0x9ad211c1…210c73`. The types' comments name the launcher too (AF-122).
- **Why:** A contract can name anyone as its creator of record, so `Launched.creator` alone could make a launch look like someone else's; now the log says who launched.
- Source: DR-C-106; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10 (AF-121, AF-122); spec v2.32 §0.24, R-POR-9; session (am-2), 2026-10-19, `portal9/audit-final-1`.

## 4. Deploy tooling

The deploy tooling is `contracts-portal9/script/` (forge scripts), `tools/portal9-deploy`, `tools/portal9-broadcast`
and `tools/deploy-config/` (PR #143). "Stage A" and "stage B" are the two deploy broadcasts (contracts, then the
Portal and its wiring); "the canary" is the set of test launches the Safe makes before opening the line; "bundles" are
the Safe transaction batches the tools generate. DEPLOY-n are the owner-ruled tooling items in `docs/portal9/TOOLING_D1.md`.

Sources: register "Deploy tooling (PR #143, …)", DR-D-01 to DR-D-41; `docs/portal9/audit/AUDIT_CHANGELOG.md` (dates of
the Tooling D1 rows and of the IA-R3b / IA-R3c rounds).

**Date not stated**

<a id="dr-d-05"></a>
#### DR-D-05 · Measured values are not pinned; M's diff review is the control
- **Date:** not stated. **Who:** the builder (not reviewed by Argus), within Argus (M)'s 2026-10-06 ruling on the forge gate's pins. **Change:** CFG.
- **Decided:** TWAP windows, liquidity floors, `minCrankRaw`, basket unit amounts and the price-read gas cap change with
  each re-measure and are not pinned in code; Argus (M) approves them in the re-measure diff.
- **Other options:** none recorded. Pin bounds for every measured value (not recorded at the time).
- **Later changes:** since 2026-10-10 (DEPLOY-17, [DR-D-29](#dr-d-29)) the TWAP window minimum (600 s) and the
  price-read cap floor (150,000) are pinned.
- Source: DR-D-05; `RB:95-97`.

<a id="dr-d-10"></a>
#### DR-D-10 · Audit binding: the tool runs only at the audited commit
- **Date:** not stated. **Who:** the builder (not reviewed by Argus). **Change:** CODE.
- **Decided:** with the production config, the tool refuses to run unless `AUDIT` is a full commit hash and the
  contracts, scripts, libraries and tools in the checkout equal that commit. It guards against accidents only.
- **Other options:** none recorded. A signed release artifact instead of a checkout comparison (not recorded at the time).
- Source: DR-D-10; `RB:74`; `docs/portal9/audit/PRE_HANDOFF_DELTA_2026-10-06.md` (PH-2).

<a id="dr-d-11"></a>
#### DR-D-11 · RPC rules for the deploy
- **Date:** not stated (original); changed 2026-10-08. **Who:** Argus (M) with the builder (Argus (M): two independent
  RPCs for the event scans; the builder: the rest). **Change:** CODE.
- **Decided:** a paid RPC plus a second independent one for the two event scans; neither may be loopback or a local dev
  node; both must answer chain 5042; RPC URLs are never stored in the config.
- **Other options:** none recorded. A single RPC (not recorded at the time).
- **Later changes:** on 2026-10-08 (ruling I9a) Argus (M) ruled official RPCs only (`ARC_RPC_URL`,
  `rpc.mainnet.arc.io`, `rpc.drpc.mainnet.arc.io`; no rotation on HTTP 429). The register notes this later rule
  overrides the original "a LAN node is allowed" clause.
- Source: DR-D-11; `RB:66`; `SPEC:416`; `TOOLING_D1` item 3.

<a id="dr-d-12"></a>
#### DR-D-12 · Safe checks fail closed; IA3-005 accepted without a measured pre-fix red
- **Date:** not stated. **Who:** Argus (M). **Change:** SCRIPT.
- **Decided:** the deploy gate and checker require that `getOwners` succeeds, threshold ≥ 2, the deploy key is not an
  owner, no module, no guard, a canonical Safe singleton (v1.4.1 or v1.5.0) and a zero or canonical fallback handler.
  Argus (M) accepted finding IA3-005 as verified although its flipped proofs have no measured pre-fix failure.
- **Other options:** none recorded. Require a measured failing test before the fix (not recorded at the time).
- Source: DR-D-12; `SPEC:363`, `SPEC:432`, `SPEC:416`; `docs/portal9/audit/IA_R3_REPORT.md:283`, `:292-293`.

<a id="dr-d-13"></a>
#### DR-D-13 · Null addresses refuse; canary roles refuse only at the canary
- **Date:** not stated (R12b Q6, R17d Q3). **Who:** Argus (M). **Change:** CFG.
- **Decided:** the Safe, pauser, deployer and wallets stay null in the config until supplied, and the scripts refuse
  while any required address is null or lacks code; a null canary trader or keeper refuses only at the canary.
- **Other options:** none recorded. Placeholder addresses in the config (not recorded at the time).
- Source: DR-D-13; `SPEC:238`, `SPEC:342`.

<a id="dr-d-15"></a>
#### DR-D-15 · Bundle structure
- **Date:** not stated (R17 Q1–Q4, Q6, Q8). **Who:** Argus (M). **Change:** SCRIPT.
- **Decided:** `LineControl.pause()` is bundle 1's first transaction; the bundles follow the Safe Transaction Builder
  format with a sidecar `.md`; the Safe funds bundle 2's basket test transfers from the treasury and gets them back in
  the same transaction; no vanity salts for singletons.
- **Other options:** none recorded. Hand-built Safe batches (not recorded at the time).
- Source: DR-D-15; `SPEC:284-288`.

<a id="dr-d-16"></a>
#### DR-D-16 · Linked Portal build; Etherscan inputs generated, not committed
- **Date:** not stated (Q-R8-10, R17 Q5, Q12). **Who:** Argus (M). **Change:** SCRIPT.
- **Decided:** the Portal is built with the library's CREATE2 address linked, so Etherscan's recompile matches byte for
  byte. Etherscan inputs are generated by `tools/portal9-deploy etherscan --verify`, never committed; no verification service.
- **Other options:** none recorded. Commit the generated inputs (not recorded at the time).
- Source: DR-D-16; `SPEC:144`, `SPEC:287`, `SPEC:292`.

<a id="dr-d-17"></a>
#### DR-D-17 · Canary order: one Safe transaction per canary launch
- **Date:** not stated (R18 Q1). **Who:** Argus (M). **Change:** SCRIPT.
- **Decided:** each canary launch is one Safe transaction (unpause, launch, pause), so the line is never publicly open
  before the canary passes; after the canary the Safe unpauses for good.
- **Other options:** all launches in one transaction, which does not fit (about 10.7M gas each against a 30M block) (recorded as the reason).
- Source: DR-D-17; `SPEC:303`.

<a id="dr-d-18"></a>
#### DR-D-18 · Canary seed tolerance 5% and allowance reset
- **Date:** not stated (R17c Q1–Q3). **Who:** Argus (M). **Change:** CFG (environment).
- **Decided:** the canary seed may move 5% (`CANARY_SEED_TOLERANCE_BPS` 500) between generation and signing; each canary
  batch ends by resetting the Portal allowance to 0; batches expire 7 days after generation.
- **Other options:** none recorded. A tighter tolerance (not recorded at the time; signing takes hours).
- Source: DR-D-18; `SPEC:323-325`.

<a id="dr-d-19"></a>
#### DR-D-19 · Canary roles and funding
- **Date:** not stated. **Who:** Argus (M). **Change:** CFG.
- **Decided:** at the final deploy the keeper is the production keeper wallet and the canary trader is a team wallet
  Argus (M) names; the Safe funds the trader in its own transaction; each canary buy is $50 at the live price (about
  $2,800 in all, mostly recovered by selling back).
- **Other options:** none recorded. The Safe trades itself (not recorded at the time).
- Source: DR-D-19; `SPEC:305`, `SPEC:327`, `SPEC:340-341`.

<a id="dr-d-20"></a>
#### DR-D-20 · Canary buys use `amountOutMinimum` 0 (superseded: quote less 1%)
- **Date:** not stated (logged Low); superseded 2026-10-08. **Who:** the builder (not reviewed by Argus); superseded
  by Argus (M) (DEPLOY-11). **Change:** SCRIPT.
- **Decided (history):** the canary buys had no minimum output, risking a sandwich loss bounded by the canary buys.
- **Other options:** a quoted minimum (recorded: it is what replaced it).
- **Later changes:** since 2026-10-08 the canary buy's minimum is the quote less 1% ([DR-D-27](#dr-d-27)).
- Source: DR-D-20; `docs/portal9/audit/PRE_HANDOFF_DELTA_2026-10-06.md` §3 (Low 10); `TOOLING_D1` item 12.

<a id="dr-d-22"></a>
#### DR-D-22 · Change control during the deploy
- **Date:** not stated. **Who:** Argus (M). **Change:** DOC.
- **Decided:** from runbook step 3 on, the same checkout, config and predicted-address file are used throughout. A change
  before stage A restarts from step 1; a change after a stage A or B broadcast is a stop (tell Argus (M)).
- **Other options:** none recorded. Allow patching mid-deploy (not recorded at the time).
- Source: DR-D-22; `RB:148-158`; `ACL:251-252`.

<a id="dr-d-23"></a>
#### DR-D-23 · Rehearsal on a local Arc fork, re-run before mainnet, with the real keeper
- **Date:** not stated. **Who:** Argus (M) with the builder (Argus (M): the rehearsal rulings; the builder: the keeper
  commit is not pinned). **Change:** CODE.
- **Decided:** the deploy is rehearsed on a local anvil fork of Arc with a real Safe proxy; the rehearsal must be re-run
  against the final re-measured config; it drives the real keeper at the crank step. The keeper commit is whatever is
  checked out.
- **Other options:** a public testnet, only if it had Uniswap v4 and price pools (recorded).
- **Later changes:** noted 2026-10-13: there is no mock lock vault any more; the rehearsal deploys the real vault and
  step 12.7 runs the keeper's own driver.
- Source: DR-D-23; `SPEC:289`, `:306`, `:326-327`; `RB:702-725`; `ACL:293-296`.

<a id="dr-d-24"></a>
#### DR-D-24 · Logged deploy-tooling Lows
- **Date:** not stated. **Who:** the builder (not reviewed by Argus). **Change:** SCRIPT / CODE.
- **Decided:** a set of Low findings from the pre-handoff and follow-up reviews is logged, not fixed (for example, bundle
  files not hash-bound to the predicted file; the checker accepts zero baskets), because each needs a `script/` change
  after the audit gate and each fails closed or is bounded.
- **Other options:** fix them in `script/` with a re-audit (not recorded at the time).
- Source: DR-D-24; `docs/portal9/audit/PRE_HANDOFF_DELTA_2026-10-06.md` §3; `ACL:282-285`, `:313-317`.

**Dated (oldest first)**

<a id="dr-d-09"></a>
#### DR-D-09 · Role separation for keeper, canary trader and deployer
- **Date:** 2026-10-04/05 for Argus (M)'s part (answers in the IA-R3b and IA-R3c rounds, dated by the audit change
  log's headings); the builder's part 2026-10-06. **Who:** Argus (M) with the builder (Argus (M): owner exclusions; the
  builder: "not the deployer"). **Change:** CODE.
- **Decided:** the keeper and canary trader must not be the deployer (checked by the preflight only); the deploy key
  signs stages A and B only; the pauser, hot keys, canary trader and keeper are never Safe owners.
- **Other options:** none recorded. Check role separation in the forge gate as well (not recorded at the time).
- Source: DR-D-09; `RB:60`, `RB:69-70`; `ACL:310`; `docs/portal9/audit/IA_R3_REPORT.md:294`, `:468`, `:668`.

<a id="dr-d-04"></a>
#### DR-D-04 · The forge gate pins Arc's known values from one source
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** SCRIPT.
- **Decided:** Arc's fixed addresses (chain 5042, PoolManager, PositionManager, Universal Router, USDC, the CREATE2
  deployer, Permit2 and others) are generated into `script/Portal9ArcConstants.sol` from
  `tools/deploy-config/arc_constants.py` and checked at every forge entry point; measured values are pinned after review.
- **Other options:** Python-only pins, as before the ruling (recorded).
- Source: DR-D-04; `ACL:169`, `:173`, `:175`, `:270-275`; `RB:87-106`.

<a id="dr-d-06"></a>
#### DR-D-06 · Config freshness: `measuredAtBlock` at most 170,000 blocks old
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CFG (lower only); CODE (raise).
- **Decided:** the measured config may be at most 170,000 blocks old (about 24 hours on Arc) when used live; the
  re-measure, approval and preflight must fall within one day, and the preflight is re-run just before stage A.
- **Other options:** no bound (recorded: the question was asked in the review).
- **Later changes:** freshness was checked only at the preflight until 2026-10-08, when Argus (M) ruled (I9b) that the
  forge gate refuses an older config too.
- Source: DR-D-06; `RB:73`; `ACL:170`, `:276-277`; `TOOLING_D1` item 4.

<a id="dr-d-07"></a>
#### DR-D-07 · teamWallet may equal the Safe
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CFG before stage A; SAFE (`setWallets`) after.
- **Decided:** the 20% team wallet may be the Safe itself; anyone can then call `FeeRouter.withdraw(TEAM, token)` to pay
  the Safe. It may not equal the buyback wallet. The native-dust stipend (100,000 gas) was not measured against a Safe proxy.
- **Other options:** forbid the Safe as team wallet (recorded as the question: "no written rule forbids it; M's call").
- Source: DR-D-07; `RB:65`; `ACL:170`, `:276`.

<a id="dr-d-08"></a>
#### DR-D-08 · The cold identity key is checked; the two hot keys are not compared to the Safe owners
- **Date:** 2026-10-06. **Who:** Argus (M) with the builder (Argus (M): the cold key; the builder: the hot keys). **Change:** CODE.
- **Decided:** the cold identity signer is required, is one of the three signers, and is never a role key, hot key,
  wallet or Safe owner. The two hot signer keys are not compared with the Safe owners, so a Safe owner could hold one.
- **Other options:** none recorded. Compare the hot keys with the Safe owners too (not recorded at the time).
- Source: DR-D-08; `RB:67`; `ACL:170`, `:278`.
- **Update (2026-10-17, session (al-2), run A2):** built (AF-04, M's ruling of 2026-10-17; `5e61ffe3`): the preflight refuses any of the three signer keys that is a Safe owner (offline from `addresses.safeOwners`, live from the Safe), the deployer, the pauser or another role address. "The two hot signer keys are not compared" no longer holds.

<a id="dr-d-14"></a>
#### DR-D-14 · Every off-chain consumer takes addresses from the predicted file
- **Date:** 2026-10-06 (the Zap rule). **Who:** Argus (M) with the builder (Argus (M): the Zap; the builder: every
  address). **Change:** DOC.
- **Decided:** the Zap address (and, by the runbook, every line address) comes from
  `docs/portal9/deploy/portal9-predicted-addresses.json`, never hard-coded, for the site, keeper, indexers and tools.
  The anvil copy is never used for Arc.
- **Other options:** none recorded. Hard-coded addresses per consumer (not recorded at the time).
- Source: DR-D-14; `SPEC:433` (§0.18 item 7); `RB:222-223`.

<a id="dr-d-01"></a>
#### DR-D-01 · The deploy tooling is the only supported path (tool-first rule)
- **Date:** 2026-10-07. **Who:** Argus (M). **Change:** DOC.
- **Decided:** never run the forge deploy, bundle or canary scripts directly; always use `tools/portal9-deploy`, which
  runs its gates first. Direct forge runs are allowed only where the tool has no subcommand (stages A and B and three
  canary scripts, in the runbook's order). It is a procedural control: nothing in code stops a direct run.
- **Other options:** fix finding J-R2-SC and the canary Low in `script/` instead (recorded).
- **Later changes:** on 2026-10-07 Argus (M) confirmed which runs stay direct, and that the runbook §6.3 rebuild of a
  reverted canary batch ([DR-D-21](#dr-d-21)) is an exception.
- Source: DR-D-01; `RB:14-29`, `RB:133-163`; `ACL:246-254`; commit `9cf4d29d`.

<a id="dr-d-02"></a>
#### DR-D-02 · J-R2-SC accepted: forge never verifies `safeCreationTx` (superseded: the forge gate verifies it)
- **Date:** 2026-10-07; superseded 2026-10-08/10. **Who:** Argus (M). **Change:** SCRIPT.
- **Decided (history):** finding J-R2-SC (Medium) was logged, not fixed: forge only checked that the Safe-creation
  transaction field was non-zero, and only `safe_creation.py` verified it; the tool-first rule covered it.
- **Other options:** forge reads the creation transaction and re-checks it; or forge requires an attestation hash
  printed by `safe_creation.py` (both recorded).
- **Later changes:** Argus (M) ruled I6 (2026-10-08/10): the forge gate now verifies the Safe's creation (receipt,
  logs, canonical factory and setup target), commit `d418484`.
- Source: DR-D-02; `ACL:176`, `ACL:246-248`; `RB:23-25`; `TOOLING_D1` item 2.

<a id="dr-d-03"></a>
#### DR-D-03 · Canary path trusts the predicted line on a direct forge run
- **Date:** 2026-10-07. **Who:** Argus (M). **Change:** SCRIPT.
- **Decided:** logged, not fixed: the canary scripts' prediction check covers chain, deployer and Safe but not the
  Portal. On the Safe path the exposure is bounded by what the Safe holds; `bundle` re-predicts first.
- **Other options:** none recorded. Re-derive the Portal in the canary scripts (not recorded at the time).
- **Later changes:** noted 2026-10-13: since R2-T-3 ([DR-D-33](#dr-d-33)) the predictions are recomputed and the line
  and vault checked on chain before stage B, and every canary step through `portal9-broadcast` recomputes them.
- Source: DR-D-03; `ACL:256-259`; `RB:26-29`.

<a id="dr-d-21"></a>
#### DR-D-21 · A reverted canary batch: 12.2 while `nonce()` is 3; after a launch, the runbook §6.3 procedure
- **Date:** 2026-10-07. **Who:** Argus (M). **Change:** DOC.
- **Decided:** before any canary launch, a reverted canary batch is regenerated with runbook step 12.2. After a launch,
  runbook §6.3 applies: check the state and cause, then re-execute the signed batch or rebuild that one batch with only
  the price words changed and re-sign it at the same nonce. Any other state, cause or a second revert is a stop.
- **Other options:** none recorded beyond the earlier rule (12.2 only). A `script/` change, out of scope after the audit gate.
- **Later changes:** on 2026-10-07 Argus (M) confirmed the rebuild is an exception to the tool-first rule and needs no
  go from Argus (M) first.
- Source: DR-D-21; `RB` §6.3, §6, §8; `ACL:253-254`.

<a id="dr-d-25"></a>
#### DR-D-25 · Verify-batch tool and anchor sheet; owners and threshold from the config (DEPLOY-1..4)
- **Date:** 2026-10-08/10. **Who:** Argus (M). **Change:** CODE.
- **Decided:** `tools/deploy-config/verify_batch.py` decodes every argument of a Safe batch, refuses calls to the Safe
  and non-zero gas fields, and checks an anchor sheet; expected Safe owners and threshold come from the config (null
  refuses, pending Potato); signers compare out of band.
- **Other options:** none recorded. Rely on the Safe UI's decoding (not recorded at the time).
- Source: DR-D-25; `TOOLING_D1` item 9 (`029fcd6`); spec v2.29 §10 step 4.

<a id="dr-d-26"></a>
#### DR-D-26 · The Portal 8 treasury Safe is never team or buyback (DEPLOY-5..8); the add-on check is open
- **Date:** 2026-10-08/10 (from the audit change log's Tooling D1 row; the register entry gives no date). **Who:**
  Argus (M); the add-on check is open, pending Potato. **Change:** CODE.
- **Decided:** the Portal 8 treasury Safe `0x1D79DF4e…767f` is refused as team or buyback wallet. The treasury add-on
  field stays null and nothing checks it until Potato supplies its address and type (module or guard).
- **Other options:** none recorded. Allow the Portal 8 treasury as a wallet (not recorded at the time).
- Source: DR-D-26; `TOOLING_D1` item 10 (`f489e1a`), "Open items"; spec v2.29 R-FR-3.

<a id="dr-d-27"></a>
#### DR-D-27 · Broadcasting through `tools/portal9-broadcast` (DEPLOY-10..15)
- **Date:** 2026-10-08. **Who:** Argus (M). **Change:** CODE.
- **Decided:** every send goes through `tools/portal9-broadcast`: hardware wallet or keystore only; an approved config
  hash file (null until Argus (M) approves); explicit gas limits; canary minimum-out = quote less 1%; no canary or
  stand-in settings in production; the keeper is stopped during step 12.7.
- **Other options:** none recorded. Hand-typed `forge script --private-key` runs, which the runbook forbids (recorded as the risk).
- Source: DR-D-27; `TOOLING_D1` item 12 (`fb2f551`); spec v2.29 §10 steps 5–6.

<a id="dr-d-28"></a>
#### DR-D-28 · Stage B is re-runnable (I9c)
- **Date:** 2026-10-08 (from the audit change log's Tooling D1 row I9c). **Who:** Argus (M). **Change:** SCRIPT.
- **Decided:** each one-shot step of stage B is skipped when it already holds this config's value and refused when it
  holds another, so stage B can be re-run safely.
- **Other options:** none recorded. A one-time stage B with manual recovery (not recorded at the time).
- Source: DR-D-28; `TOOLING_D1` item 5 (`a029de8`); spec v2.29 §10 step 2.

<a id="dr-d-29"></a>
#### DR-D-29 · The price-read cap and TWAP windows are pinned (DEPLOY-17)
- **Date:** 2026-10-08 (from the audit change log's Tooling D1 row). **Who:** Argus (M). **Change:** SCRIPT / CODE.
- **Decided:** the preflight and the forge gate refuse a price-read gas cap below 150,000 and any price pool that is not
  a TWAP with a window of at least 600 s.
- **Other options:** leave these values unpinned under Argus (M)'s diff review ([DR-D-05](#dr-d-05); recorded).
- Source: DR-D-29; `TOOLING_D1` item 7 (`0304971`); spec v2.29 R-QR-3.

<a id="dr-d-30"></a>
#### DR-D-30 · No paid RPC key in committed reports or config (DEPLOY-9)
- **Date:** 2026-10-08 (from the audit change log's Tooling D1 row). **Who:** Argus (M). **Change:** CODE.
- **Decided:** logs and committed reports print RPC hosts only, never keyed URLs; a guard test checks it.
- **Other options:** none recorded. Redact by hand (not recorded at the time).
- Source: DR-D-30; `TOOLING_D1` item 11 (`af82179`).

<a id="dr-d-31"></a>
#### DR-D-31 · E15: the vault is deployed in stage A by CREATE2 with the Safe; `N_LINE` 17; the `lockVault` input removed
- **Date:** 2026-10-12 (recorded; ruling final). **Who:** Argus (M). **Change:** SCRIPT.
- **Decided:** stage A deploys `ArgusV6VestingVault` fourth, with the Safe as constructor argument and a fixed salt; the
  line grows from 16 to 17 contracts; the Portal's slot 7 is that vault. The external lock-vault input is removed from
  config, tools and predicted file; a stale key is refused.
- **Other options:** keep an externally deployed vault as a config input (the earlier design; recorded as removed).
- **Later changes:** the committed rehearsal predicted file lost its `lockVault` key at commit `91e262cc` (noted 2026-10-13).
- Source: DR-D-31; spec v2.30 §0.22 A (E15), §10 step 3; `V5.md` §2.1–§2.3; commit `b10654b`.

<a id="dr-d-32"></a>
#### DR-D-32 · R2-T-1 / R2-T-2: only a Portal-deposited lock is the canary's dev lock (eventscan, CanaryPortal9Status)
- **Date:** 2026-10-13 (audit round 2 triage). **Who:** Argus (M). **Change:** CODE / SCRIPT.
- **Decided:** because anyone can lock anything in the vault, the go-live event scan and the canary status script
  consider only a `Locked` event whose depositor is the Portal (exactly the EURC canary's); every other lock is listed
  as third-party activity, never a difference.
- **Other options:** none recorded. Match locks by token and beneficiary (the earlier code, which anyone could break with a 1-wei lock).
- Source: DR-D-32; `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-T-1, R2-T-2; commits `d1722963`, `3bd6362a`.

<a id="dr-d-33"></a>
#### DR-D-33 · R2-T-3: the line and the vault are checked before stage B's irreversible wire
- **Date:** 2026-10-13. **Who:** Argus (M). **Change:** SCRIPT / CODE.
- **Decided:** before stage B, `tools/portal9-deploy prewire` recomputes the predictions and a read-only script checks
  that all 17 line addresses match this build and carry code, and that the vault is this build's vault with the Safe as
  sweeper. Stage B itself also checks the vault slot.
- **Other options:** none recorded. Trust the predicted file at stage B (the earlier behaviour).
- Source: DR-D-33; `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-T-3; commit `45b8eae6`.

<a id="dr-d-34"></a>
#### DR-D-34 · R2-T-6: the DEPLOY-15 approval stays a hash file approved by M's commit; the broadcaster is audit-bound
- **Date:** 2026-10-13 (audit round 2 triage). **Who:** Argus (M). **Change:** CODE (the binding); procedural (the approval).
- **Decided:** the config approval stays an unsigned hash file; it counts as Argus (M)'s approval because its hash lands
  only in a commit Argus (M) makes or approves and the operator deploys that exact commit. `tools/portal9-broadcast`
  joins the audit-bound paths.
- **Other options:** none recorded. A cryptographically signed approval (not recorded at the time).
- Source: DR-D-34; `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-T-6; commit `45b8eae6`.

<a id="dr-d-35"></a>
#### DR-D-35 · R2-T-7: `verify_batch` binds every call's target and value and the MultiSend; `verify` needs the chain
- **Date:** 2026-10-13. **Who:** Argus (M) with the builder (the builder: the offline choice). **Change:** CODE.
- **Decided:** every batch call's target must be a known line, quote, basket or infrastructure address (some read on
  chain), every value is 0, and the MultiSend contract is the canonical one with a pinned code hash; `verify` refuses
  without an RPC URL.
- **Other options:** none recorded. Allow offline verification for every batch (not recorded at the time).
- **Later changes:** arguments were not bound until 2026-10-13 (RA-T-2, [DR-D-39](#dr-d-39)).
- Source: DR-D-35; `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-T-7; commit `15297222`.

<a id="dr-d-36"></a>
#### DR-D-36 · R2-T-8: `_standIns` skips DEPLOY-15 only on a verified local anvil tied to the run
- **Date:** 2026-10-13. **Who:** Argus (M) with the builder (the builder: the block-hash tie). **Change:** SCRIPT.
- **Decided:** a rehearsal config may skip the production approval rules only on a loopback anvil node whose latest
  block hash matches the chain forge runs against.
- **Other options:** none recorded. Trust the node's `anvil/` answer alone (the earlier, broken check).
- **Later changes:** the re-audit (2026-10-13, RA-T-1) showed the tie proves "same chain", not "local fork"; accepted
  in [DR-D-38](#dr-d-38).
- Source: DR-D-36; `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-T-8; commit `45b8eae6`.

<a id="dr-d-37"></a>
#### DR-D-37 · R2-T-4, R2-T-5, R2-T-9, R2-T-10: endpoint, redaction and event-scan hardening; the Info notes
- **Date:** 2026-10-13. **Who:** Argus (M). **Change:** CODE.
- **Decided:** loopback means only a real 127.0.0.0/8 or ::1 address; every RPC URL in error output is reduced to its
  host; the event scan cross-checks endpoints and the canary lock's unlock time. The remaining Info notes in R2-T-10
  are accepted as they are.
- **Other options:** none recorded. Fix every Info note (not recorded at the time).
- Source: DR-D-37; `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-T-4, R2-T-5, R2-T-9, R2-T-10.

<a id="dr-d-38"></a>
#### DR-D-38 · RA-T-1: the rehearsal guard's block-hash tie proves the same chain, not a local fork (accepted)
- **Date:** 2026-10-13 (re-audit ruling). **Who:** Argus (M). **Change:** SCRIPT.
- **Decided:** accepted: a local proxy that answers `anvil/` and relays to Arc passes the guard, but the attacker must
  already be on the deploying machine; the broadcaster refuses stand-in configs and Arc's addresses are still pinned.
  The comments, error text and docs now say what the tie proves.
- **Other options:** none recorded. A stronger local-fork proof (not recorded at the time).
- Source: DR-D-38; `docs/portal9/audit/round2/REAUDIT_CONTRACTS_TOOLING.md` RA-T-1; commit `618640bb`.

<a id="dr-d-39"></a>
#### DR-D-39 · RA-T-2: `verify_batch` binds every call's arguments
- **Date:** 2026-10-13 (re-audit ruling). **Who:** Argus (M) with the builder (the builder: the allowed sets).
  **Change:** CODE.
- **Decided:** every batch argument is either re-derived from the config and predicted file, read on chain, or, for
  timing-dependent fields (seed maximum, opening buy, deadline, funding amounts), bounded within stated ranges.
- **Other options:** none recorded. Bind targets and values only (the earlier behaviour).
- Source: DR-D-39; `docs/portal9/audit/round2/REAUDIT_CONTRACTS_TOOLING.md` RA-T-2; commit `618640bb`.

<a id="dr-d-40"></a>
#### DR-D-40 · RA-T-3, RA-T-5, RA-T-6, RA-T-9, RA-T-10, RA-T-11: loopback, guard tests, redaction, audit binding, the pre-wire nonce
- **Date:** 2026-10-13 (re-audit ruling). **Who:** Argus (M). **Change:** CODE.
- **Decided:** fixed: loopback RPCs only for rehearsal configs; a test and a mutant for each untested guard part; IPv6
  URLs redacted; the event scan is audit-bound; forge output decoded safely; the pre-wire check takes the Safe nonce.
- **Other options:** none recorded. Accept them as Info (not recorded at the time).
- Source: DR-D-40; `docs/portal9/audit/round2/REAUDIT_CONTRACTS_TOOLING.md`; commit `618640bb`.

<a id="dr-d-41"></a>
#### DR-D-41 · RA-T-7, RA-T-8: the status line's lock walk and the scan's cross-check coverage (accepted Info)
- **Date:** 2026-10-13 (re-audit ruling). **Who:** Argus (M). **Change:** DOC.
- **Decided:** accepted: spam locks make the canary status script slower, never wrong; under RPC rate limits the event
  scan's cross-check can cover fewer chunks, never refusing a correct scan. The runbook asks the operator to read the
  scan's `crossChecked` / `chunks` figures.
- **Other options:** none recorded. Cap the lock walk; require full cross-check coverage (not recorded at the time).
- Source: DR-D-41; `docs/portal9/audit/round2/REAUDIT_CONTRACTS_TOOLING.md` RA-T-7, RA-T-8.

<a id="site"></a>
### 4.1 P9 audit final changes (2026-10-16)

The dev team's decisions M confirmed as written, and M's rulings, of the P9 audit final changes (`audit/P9_AUDIT_FINAL_CHANGES.md`; spec v2.31 §0.23).

<a id="dr-d-42"></a>
#### DR-D-42 · check-reqs: an amended requirement needs a test dated at or after its amendment
- **Date:** 2026-10-16 (P9 audit final changes). **Who:** the dev team, confirmed by Argus (M) (CONFIRMED 2026-10-16, AF-44). **Change:** CODE (tooling).
- **Decided:** A requirement whose text changed in spec v2.29 or later must be cited by at least one test dated at or after its last amendment; a citation is dated by the highest spec version its citing text names (offline, right on a shallow clone). `make ci`'s `reqs-strict` enforces it; 28 / 28 at v2.31. The `correctDexFactoryKind` tests cite R-LC-3.
- **Why:** Closes "an amended row passes on an old test" without re-citing every test.
- Source: DR-D-42; `R2 J7`; `tools/check-reqs`, `tools/check-reqs-tests` (5 new tests); `963890e6`, `c54676f7`. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.

<a id="dr-d-43"></a>
#### DR-D-43 · The USDC canary buys (12.5) and the canary cranks (12.7) run from the keeper's driver, not forge
- **Date:** 2026-10-16 (P9 audit final changes). **Who:** Argus (M) (RULED 2026-10-15, `R2 J4`: fix all; AF-10). **Change:** SCRIPT / DOC.
- **Decided:** On Arc, `CanaryPortal9Trade` buys only the canaries whose buy moves no Arc USDC and lists the others (`PORTAL9_CANARY_KEEPER_BUY`: USDC, bUSDC-EURC, bUSDC-ARGUS) for the keeper's driver; `CanaryPortal9Crank` and `tools/portal9-broadcast canary-crank` refuse a production config: 12.7 is the production keeper's own cranking (the keeper is not stopped; DEPLOY-14 retired).
- **Why:** Arc's USDC is a view over the 0x1800 precompile, which revm does not execute: forge's gas dry run (DEPLOY-10) cannot simulate any step that moves it, so those steps could not broadcast on mainnet. **Run A15 (2026-10-26; round-6 R6):** plain Foundry's revm; Arc Foundry's runs it (runbook §9 (A15)); the deploy tools pin plain Foundry, so the decision stands.
- ~~**Open:** The keeper's canary-buy command for the three USDC-moving canaries is not built (the keeper rows did not include it); until it is, the runbook's by-hand `cast` fallback (§6.1 B in the buy direction) applies.~~ **Closed by AF-18 (M, 2026-10-17): the three are bought by `tools/portal9-broadcast canary-trade-usdc` (DR-D-47); the by-hand fallback is gone.**
- Source: DR-D-43; `R2 J4`; runbook 12.5, 12.7, §3.0; deploy-scripts report §5.3; `eab9113d`. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.

<a id="dr-d-44"></a>
#### DR-D-44 · Freshness extension: a deploy past 170,000 blocks re-measures, M approves again, the preflight re-runs
- **Date:** 2026-10-16 (P9 audit final changes). **Who:** Argus (M) (RULED 2026-10-15, AF-11). **Change:** DOC / CODE (tooling).
- **Decided:** Runbook §3.2: `remeasure.py freshness` shows the margin; past it (or before a long step), re-measure at the head, `remeasure.py diff` for M, `remeasure.py approve` (the new sha256 and values, AF-91's bands), the preflight; where the deploy stands (before stage A, between stages, mid-stage, after a canary) decides what is re-run.
- **Why:** Beyond the window every gate refuses and the approval hash breaks; nothing covered it.
- Source: DR-D-44; `R2 J4`; `tools/deploy-config/remeasure.py`, `test_remeasure.py` (refused at 170,001, passes after an extension, AF-15); `eab9113d`. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.

<a id="dr-d-45"></a>
#### DR-D-45 · No RPC URL on a command line; `ARC_RPC_URL` only on an official or pinned host
- **Date:** 2026-10-16 (P9 audit final changes). **Who:** Argus (M) (RULED 2026-10-15, AF-13; the official-endpoints rule). **Change:** CODE (tooling) / DOC.
- **Decided:** Every tool takes `--rpc-url arc` / `arc2` (from `ARC_RPC_URL` / `ARC_RPC_URL_2`), never a URL; forge's command line gets the alias (`foundry.toml` `arc`); every runbook command uses it (shell setup with `FOUNDRY_CONFIG`). `ARC_RPC_URL` is refused unless its host is an official Arc host or in the config's `rpc.paidNodeHosts` (a deploy input, empty today). The thirdweb / drpc comment left `foundry.toml`.
- **Why:** argv is readable by every process and lands in shell history; and a trusted-whatever-host `ARC_RPC_URL` broke the official-endpoints rule.
- Source: DR-D-45; `R2 J4`; `tools/deploy-config/rpc.py` and every tool; `test_rpc.py`, `test_runbook.py`; `eab9113d`. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.

<a id="dr-d-46"></a>
#### DR-D-46 · Slither's reentrancy detectors run on `src/` (27 results, no defect)
- **Date:** 2026-10-16 (P9 audit final changes). **Who:** the dev team, confirmed by Argus (M) (CONFIRMED 2026-10-16, AF-49). **Change:** DOC.
- **Decided:** Run the six reentrancy detectors on `src/` alone (a scratch project with the line's compiler settings): they complete at Python's default recursion limit (the recursion failure was in the test tree); 5 Medium and 22 Low results, each classified as no defect (guarded entry points, single-caller paths, line-contract callees). The command and the table are in the audit package §10 for the external auditor.
- **Why:** Reentrancy was the one class the static pass had skipped.
- Source: DR-D-46; `R2 runs`; `AUDIT_PACKAGE_DRAFT.md` §10; `f1d6f3e6`. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.

<a id="dr-d-47"></a>
#### DR-D-47 · The USDC canary buys (12.5) from `tools/portal9-broadcast canary-trade-usdc`, cast against the node
- **Date:** 2026-10-17 (run A2). **Who:** Argus (M) (RULED 2026-10-17, AF-18). **Change:** CODE (tooling) / DOC.
- **Decided:** The three canaries whose buy moves Arc USDC (the USDC launch, bUSDC-EURC, bUSDC-ARGUS) are bought by `canary-trade-usdc` with `cast` against the node, under the forge path's rules: 8 rounds one block apart, $50 at the live price, the minimum out the router's exact fill less 1% (never zero), a hardware wallet or keystore only, the approved-config hash and every gate of `canary-trade`, `--rpc-url arc` on every cast command line, each gas limit `cast estimate` × 130% + 25,000. The forge path keeps the other six.
- **Why:** Forge cannot broadcast a buy that moves Arc USDC (DR-D-43), and a by-hand recipe repeated 24 times on deploy day loses those guarantees. **Run A15 (2026-10-26; round-6 R6):** plain Foundry's; Arc Foundry's runs it; the deploy tools pin plain Foundry.
- **Not run against Arc yet:** its first real use is the deploy, after the rehearsal at the deploy head. **Run A15 (2026-10-26):** its code ran end to end (the dry run, then 24 buys, all status 1) on Circle's Arc Foundry anvil forked at the rehearsal block, where the precompile is real (runbook §9 (A15)); the production entry point's gates stay deploy day's.
- Source: DR-D-47; `tools/portal9-broadcast`, `test_portal9_broadcast.py` (13 tests); runbook 12.5 (b); `70f53284`. `audit/P9_AUDIT_FINAL_CHANGES.md` AF-18; session (al-2), 2026-10-17, `portal9/audit-final-1`.


### 4.2 Audit round 3 (2026-10-19)

<a id="dr-d-48"></a>
#### DR-D-48 · The freshness extension after bundle 1 moves `measuredAtBlock` only
- **Date:** 2026-10-19 (audit round 3, run A5). **Who:** Argus (M) (R3 recommendation, confirmed 2026-10-19). **Change:** CODE (tooling) / DOC.
- **Decided:** After bundle 1 (the Safe's nonce at least 1), the extension changes only `measuredAtBlock` and M approves the new hash with every value exact; also in round 3: the canary dry run (AF-109), the recovery script's bounds (AF-111), the stdjson job's `AUDIT` (AF-108).
- **Why:** After bundle 1 the values are on chain and the checker compares them one by one.
- Source: DR-D-48; `R3`; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32 §0.24; session (am), 2026-10-19, `portal9/audit-final-1`.

## 5. Site

The site decisions were taken for PR #144 (`ark-web/`, branch `codex/argus-portal9-site`). Since 2026-10-12 the site
is delivered as a specification for Potato ([DR-S-31](#dr-s-31)); the earlier entries describe PR #144's behaviour,
which the spec carries over where it applies. The "claim monitor" is the site's rule engine that flags suspicious
identity claims; "the index" is the site's database of Portal 9 events.

Sources: register "Site (PR #144, `ark-web/`)", DR-S-01 to DR-S-33.

**Date not stated**

<a id="dr-s-04"></a>
#### DR-S-04 · Readers refuse a stale index
- **Date:** not stated. **Who:** the builder (not reviewed by Argus). **Change:** CFG.
- **Decided:** pages backed by the index answer HTTP 503 when the index is older than `PORTAL9_INDEX_MAX_AGE_SECONDS`
  (default 900 s, range 60–86,400), so pages are unavailable during a long catch-up.
- **Other options:** serve stale data with a warning (not recorded at the time).
- Source: DR-S-04; `[SITE]` `ark-web/lib/portal9IndexHalt.ts:51-53`.

<a id="dr-s-05"></a>
#### DR-S-05 · A reorg behind the checkpoint halts the index; no rewind
- **Date:** not stated. **Who:** the builder (not reviewed by Argus). **Change:** CODE.
- **Decided:** a chain reorganisation behind the index's checkpoint halts the index durably; a lagging endpoint, wrong
  chain or stale commit never halts it and never moves a cursor back. Recovery is the halt-clear tool or a rebuild.
- **Other options:** rewind automatically (not recorded at the time).
- Source: DR-S-05; a 2026-10-06 version of the site PR body (`outputs/argus/PR144_BODY_2026-10-06c.md:45-46`, on Argus (M)'s machine).

<a id="dr-s-06"></a>
#### DR-S-06 · "Every Portal 9 event" = the 106 events the Portal 9 contracts emit
- **Date:** not stated. **Who:** the builder (not reviewed by Argus). **Change:** CODE.
- **Decided:** the spec's "index every Portal 9 event" is read as the contracts' own 106 events; ERC-20 Transfer /
  Approval and PoolManager Swap / Initialize are not indexed (the takeover monitor would read them itself).
- **Other options:** also index token transfers and pool swaps (not recorded at the time).
- Source: DR-S-06; a 2026-10-06 version of the site PR body (`outputs/argus/PR144_BODY_2026-10-06c.md:19`, `:40-42`, `:95`).
- **Update (2026-10-17, session (al-2), run A2):** done on the site branch, `f16dec3f`.

<a id="dr-s-16"></a>
#### DR-S-16 · Gas figures are estimates; estimate after the typed-data signature
- **Date:** not stated (§0.18 item 1). **Who:** Argus (M). **Change:** CODE.
- **Decided:** every gas or fee figure shown before inclusion is labelled an estimate; the launch gas estimate runs after
  the gas-free typed-data signature, because an estimate before it cannot reach the binding step.
- **Other options:** none recorded. Estimate before signing with a placeholder signature (not recorded at the time).
- Source: DR-S-16; `SPEC:427`; a 2026-10-06 version of the site PR body (`outputs/argus/PR144_BODY_2026-10-06b.md:50`).

<a id="dr-s-19"></a>
#### DR-S-19 · Trading builder defaults
- **Date:** not stated. **Who:** the builder (not reviewed by Argus). **Change:** CODE.
- **Decided:** no exact-output trades; exact approvals only (Permit2 allowances expire after 30 minutes); deadline from
  chain time; 660,000 gas headroom on unbonded non-USD launches; Zap pools decoded by their registered venue kind.
- **Other options:** unlimited approvals; exact-output trades (not recorded at the time).
- Source: DR-S-19; 2026-10-06 versions of the site PR body (`outputs/argus/PR144_BODY_2026-10-06b.md:16`, `:30-31`; `PR144k:441-455`); `[SITE]` `ark-web/lib/portal9Trade.ts:388`.

<a id="dr-s-20"></a>
#### DR-S-20 · Feature flags default off
- **Date:** not stated. **Who:** the builder (not reviewed by Argus). **Change:** CFG.
- **Decided:** the launch, trading, claims and claim-monitor-page switches default to off and are read per request on
  the server; none is a security boundary.
- **Other options:** build-time flags (not recorded at the time).
- Source: DR-S-20; `PR144k:675-686`; `[SITE]` `ark-web/DEPLOYING.md:160-180`.

<a id="dr-s-21"></a>
#### DR-S-21 · The site shows the decoded launch details before a permit signature
- **Date:** not stated (IA1 Q4). **Who:** Argus (M) (the requirement). **Change:** CODE.
- **Decided:** before asking for a `launchWithPermit` signature, the site shows the decoded launch details, because the
  wallet shows only an opaque nonce or witness.
- **Other options:** none recorded. Rely on the wallet's display (not recorded at the time).
- **Later changes:** the site audit found the preview did not show payout, identity or recipient; resolved on the site
  branch (commit `0ccfbe40` records it): the decoded preview now gates every permit signature.
- Source: DR-S-21; `SPEC:382`; `[SITE]` `ark-web/PORTAL9_SITE_PRE_HANDOFF_AUDIT_2026-10-06.md` §4.

<a id="dr-s-26"></a>
#### DR-S-26 · Integrations: basket valuation; local only; GeckoTerminal unverified
- **Date:** not stated. **Who:** Argus (M) with the builder (Argus (M): submission and GeckoTerminal; the builder: the
  valuation). **Change:** CODE.
- **Decided:** basket launches are valued in constituents, rounded down like `redeem`. Nothing is submitted to outside
  data sites; submission is Argus (M)'s call after deploy. GeckoTerminal coverage of Arc is unverified.
- **Other options:** none recorded. Value baskets in USD (not recorded at the time).
- Source: DR-S-26; `[SITE]` `ark-web/integrations/README.md:5`, `:27`, `:58-60`.

<a id="dr-s-27"></a>
#### DR-S-27 · Residual site Lows logged, not fixed
- **Date:** not stated. **Who:** the builder (not reviewed by Argus). **Change:** CODE.
- **Decided:** logged: the opening-buy minimum defaults to 0; USDC trades reserve no gas; public index routes have no
  rate limit; the content security policy allows inline scripts and has no HSTS; `npm audit` shows one High in an
  unused dependency. Not shown to Argus (M) one by one, as far as the record shows.
- **Other options:** fix each before hand-off (not recorded at the time).
- Source: DR-S-27; `[SITE]` `ark-web/PORTAL9_SITE_PRE_HANDOFF_AUDIT_2026-10-06.md` §4.

**Dated (oldest first)**
- **Update (2026-10-17, session (al-2), run A2):** done on the site branch, `44f4a2dc`.

<a id="dr-s-01"></a>
#### DR-S-01 · Q1: a halted index is cleared only by the halt-clear tool
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CODE.
- **Decided:** a halted index is cleared only by `npm run index:portal9-halt-clear`, which re-reads the anchor block on
  each endpoint, refuses unless it is at least 32 blocks deep on chain 5042, writes an audit row and never moves a
  cursor; otherwise the fix is a rebuild.
- **Other options:** rebuild only (recorded).
- Source: DR-S-01; `PR144k:613-628`; `SL:439-443`.

<a id="dr-s-02"></a>
#### DR-S-02 · Q2: optional second endpoint before an index halts
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CFG.
- **Decided:** an optional second RPC (`PORTAL9_INDEX_CONFIRM_RPC_URL`, off by default) is consulted only when the anchor
  changed; it can stop a false halt caused by a non-canonical endpoint. Potato should set it in production.
- **Other options:** none recorded. Require two endpoints always (not recorded at the time).
- Source: DR-S-02; `PR144k:630-637`; `[SITE]` `ark-web/tools/portal9-indexer/endpoints.ts`.

<a id="dr-s-03"></a>
#### DR-S-03 · Q3: the events API stays public, with caps
- **Date:** 2026-10-06. **Who:** Argus (M) (who set the default numbers is not recorded). **Change:** CFG.
- **Decided:** `/api/portal9/events` stays public, because the data is public on chain; one filter is required and the
  block span (default 50,000) and page size (default 100) are capped.
- **Other options:** none recorded. Put the API behind a token (not recorded at the time).
- Source: DR-S-03; `PR144k:639-662`; `CLM:77-83`.

<a id="dr-s-07"></a>
#### DR-S-07 · Claim states; Claimable is the live `owedTo`
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CODE.
- **Decided:** identity claim states are Claimable, Claimed, Dust claim and Never claimed (no "pending"). Claimable is
  the live `owedTo` amount, batched 50 tokens per multicall and cached for at most 15 s.
- **Other options:** pending as unsubmitted signatures; an estimate derived from events (both recorded).
- Source: DR-S-07; `SL:499-500`; `PR144k:534-549`.

<a id="dr-s-08"></a>
#### DR-S-08 · Signer services are out of scope for #144; signer-log reconciliation disabled
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CODE.
- **Decided:** the site builds only the read model, the monitor, the API and the UI. The slot for comparing claims with
  the signers' logs exists but is off, so requirement R-ID-11 is unmet until the signers exist.
- **Other options:** build the signers here (recorded).
- Source: DR-S-08; `SL:498`; `PR144k:532`.

<a id="dr-s-09"></a>
#### DR-S-09 · The claim monitor is event-only and sends no alerts
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CODE.
- **Decided:** the claim monitor is a rule set over the event index; the site sends no alerts. An external poller reads
  the anomalies endpoint. Nobody is alerted until Potato sets up that poller; who runs the monitor is still open.
- **Other options:** wait for the signers; a webhook / Slack / Telegram target (both recorded).
- Source: DR-S-09; `SL:501-504`; `PR144k:561-580`.

<a id="dr-s-10"></a>
#### DR-S-10 · Large-claim threshold keyed by quote token, off unless set
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CFG.
- **Decided:** the large-claim rule uses a threshold per quote token in raw units, with no USD figure (claims are in
  quote units and price reads were removed); it is silent until Potato sets thresholds.
- **Other options:** none recorded. A USD threshold (not recorded at the time).
- Source: DR-S-10; `CLM:34`; `PR144k:471-474`.

<a id="dr-s-11"></a>
#### DR-S-11 · Change-near-claim window 600,000 blocks
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CFG.
- **Decided:** the "change near claim" rule looks back 600,000 blocks by default (about 3.5 days), to cover the 3-day
  reassign notice.
- **Other options:** 7,200 blocks (about 1 hour); 520,000 blocks (both recorded).
- Source: DR-S-11; `CLM:35`; `PR144k:476-481`.

<a id="dr-s-12"></a>
#### DR-S-12 · Monitor access: bearer token; JSON is bearer-only
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CFG / CODE.
- **Decided:** the anomalies JSON needs a bearer token (`PORTAL9_CLAIM_MONITOR_TOKEN`, at least 32 characters); a session
  cookie never authorises the JSON. The same token also gates the operator page and the service health route.
- **Other options:** public; a page flag only; the cookie on the JSON (all recorded).
- Source: DR-S-12; `CLM:33`, `:61-63`; `PR144k:482-489`.

<a id="dr-s-13"></a>
#### DR-S-13 · Operator login: httpOnly cookie; limiter never locks out; page off by default
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CFG / CODE.
- **Decided:** the operator page logs in by exchanging the token for a secure 8-hour cookie; failed logins are counted
  after the token comparison so nobody can be locked out; the page is a 404 unless enabled. The token must be random.
- **Other options:** HTTP Basic; proxy-only access; rate-limiting before the comparison (all recorded).
- Source: DR-S-13; `CLM:40-75`; `PR144k:303-317`.

<a id="dr-s-14"></a>
#### DR-S-14 · "Claimed" = the contract's `claimedFrom`
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CODE.
- **Decided:** "Claimed" means `IdentityClaims.claimedFrom(token)` read live; a paid claim without that bit shows "Dust
  claim (reassign still possible)", because "paid > 0" showed Claimed while the Safe could still reassign.
- **Other options:** "paid > 0" means Claimed (the earlier ruling, superseded; recorded).
- Source: DR-S-14; `CLM:85-114`; `PR144k:330-345`.

<a id="dr-s-15"></a>
#### DR-S-15 · No relayer in v1
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CODE.
- **Decided:** Argus runs no relayer, gas sponsor or submission service; users' wallets send every transaction.
  `launchWithPermit` stays callable by anyone (a contract property).
- **Other options:** a relayer later ("on Potato's list"; recorded).
- Source: DR-S-15; `SPEC:428`, `SPEC:435-446`.

<a id="dr-s-17"></a>
#### DR-S-17 · Trading UI: slippage 0.1–10% (default 1%), 60 s quote life
- **Date:** 2026-10-06 (kept by Argus (M) in the site PR's 2026-10-06 update). **Who:** the builder,
  confirmed by Argus (M). **Change:** CODE.
- **Decided:** single-asset launches trade through the router and basket launches through the Zap; every trade is
  simulated before signing; slippage 0.1–10% (default 1%); quotes live 60 s. These are constants in code.
- **Other options:** configurable slippage and quote life (not recorded at the time).
- Source: DR-S-17; `SPEC:431`; `outputs/argus/PR144_BODY_2026-10-06c.md:58`; `[SITE]` `ark-web/lib/portal9Trade.ts:50-53`.

<a id="dr-s-18"></a>
#### DR-S-18 · Zap address from configuration pinned to the manifest
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CFG.
- **Decided:** the site's Zap address is a copy of the predicted file's Zap; the site checks the wiring on chain. A
  wrong-but-wired address (the FeeRouter) would also pass, then fail in simulation with no loss.
- **Other options:** a Portal getter for the Zap in a later line (recorded).
- Source: DR-S-18; `PR144k:666-669`; `[SITE]` `ark-web/DEPLOYING.md:176`.

<a id="dr-s-22"></a>
#### DR-S-22 · CTO monitor deferred to a follow-up PR
- **Date:** 2026-10-06 (deferred); 2026-10-07 (follow-up PR). **Who:** Argus (M). **Change:** CODE.
- **Decided:** the takeover (CTO) monitor is not built in PR #144; it ships in a follow-up PR once three spec questions
  are answered. Until then the payee-buy check (R-CTO-7) does not exist.
- **Other options:** none recorded. Build it in #144 (not recorded at the time).
- Source: DR-S-22; `[SITE]` `ark-web/tools/portal9-cto-monitor/README.md:3`; `ACL:255`.

<a id="dr-s-23"></a>
#### DR-S-23 · CTO monitor design decided; "buy monitor" dropped
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CODE.
- **Decided:** the takeover monitor reads ERC-20 Transfer and PoolManager Swap logs with two filters and serves a page
  plus bearer-only JSON. A separate "buy monitor" is dropped; the payee-buy rule lives inside the takeover monitor.
- **Other options:** a Transfer filter plus a receipt per hit; per-launch filters; a large-buy feed (all recorded).
- Source: DR-S-23; `[SITE]` `ark-web/tools/portal9-cto-monitor/README.md:5-11`.

<a id="dr-s-24"></a>
#### DR-S-24 · DefiLlama: forfeits stay under holder dividends
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CODE.
- **Decided:** in the DefiLlama adapter, pool forfeits stay counted under holder dividends; retired carry dust is not
  re-booked.
- **Other options:** a negative-adjusted line (recorded).
- Source: DR-S-24; `[SITE]` `ark-web/integrations/README.md:23`.

<a id="dr-s-25"></a>
#### DR-S-25 · DefiLlama: the 80% buyback leg is ProtocolRevenue
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CODE.
- **Decided:** the buyback leg is reported as protocol revenue, not holder revenue, until buybacks are an on-chain
  mechanism (they are manual, from a plain wallet).
- **Other options:** report it as holder revenue (not recorded at the time).
- Source: DR-S-25; `[SITE]` `ark-web/integrations/README.md:24`.

<a id="dr-s-28"></a>
#### DR-S-28 · No server log line or error response carries a secret
- **Date:** 2026-10-07 (Argus (M)'s answer to the site PR update of that day). **Who:** Argus (M). **Change:** CODE.
- **Decided:** fix now: one helper prints a fixed message plus the error class; every route uses it; a test pins it.
  Two follow-ups (no public RPC fallback on the server, refuse credentialed RPC URLs, ignore `.env` files) were
  resolved on the site branch (commit `0ccfbe40` records them).
- **Other options:** none recorded. Log full errors behind a debug flag (not recorded at the time).
- Source: DR-S-28; `PR144k:12-58`, `PR144k:101-103`.

<a id="dr-s-29"></a>
#### DR-S-29 · A claim signed with the cold identity key is an anomaly; the claim monitor must flag it
- **Date:** 2026-10-07 (question Q-27-5). **Who:** Argus (M). **Change:** CODE.
- **Decided:** under option A (withdrawn 2026-10-15; with independent services one of the three keys is still the
  backup that does not sign in normal operation, and the owner of the flag is whoever runs the services, [DR-S-34](#dr-s-34))
  the cold third key never signs in normal operation, so any claim signed with it is an
  anomaly the monitor must flag. Building it needs the signers recovered from each claim's calldata; deferred to the
  follow-up PR with the takeover monitor.
- **Other options:** none recorded. Treat cold-key claims as normal (not recorded at the time).
- Source: DR-S-29; spec v2.27 §0.19 answer 9, R-ID-11; `src/ArgusV6IdentityClaims.sol:180`, `:345`.
- **Update (2026-10-17, session (al-2), run A2):** restated for three independent services (AF-84): one service holds the backup key (`identityColdSigner`), which does not sign in normal operation; a claim it signs is flagged; the owner is whoever runs the three services (DR-S-34).

<a id="dr-s-30"></a>
#### DR-S-30 · E19: what the site shows for the vault
- **Date:** 2026-10-12 (recorded; ruling final). **Who:** Argus (M). **Change:** CODE.
- **Decided:** the launch form gets a "Lock my opening buy" option with the schedule, the beneficiary (with a "fixed
  forever" warning) and a live preview; the token page shows a "Dev supply locked" badge, never called a burn; a
  beneficiary sees its locks and a Release button; anyone can lock any token, with a warning for non-Portal-9 tokens.
- **Other options:** none recorded. Show no vault UI in v1 (not recorded at the time).
- **Later changes:** delivered as part of the site spec for Potato ([DR-S-31](#dr-s-31), 2026-10-12).
- Source: DR-S-30; spec v2.30 §0.22 A (E19).

<a id="dr-s-31"></a>
#### DR-S-31 · G5: the site is a spec for Potato
- **Date:** 2026-10-12. **Who:** Argus (M). **Change:** DOC.
- **Decided:** the site is delivered as a specification: the `ark-web` UI is frozen, and the portable logic plus the
  dev-lock and lane-removal changes go into a spec that Potato ports into his own `arguspad` site (Potato owns the site
  there, his answer of 2026-10-09). The spec lives on branch `portal9/site-spec`.
- **Other options:** finish and ship PR #144's `ark-web` site (not recorded at the time).
- Source: DR-S-31; spec v2.30 §0.22 A (G5); `docs/portal9/POTATO_HANDOFF.md` (0.5) row 13.

<a id="dr-s-32"></a>
#### DR-S-32 · RA-S-1…RA-S-5: the site spec's re-audit corrections
- **Date:** 2026-10-13 (keeper / site re-audit ruling). **Who:** Argus (M). **Change:** DOC.
- **Decided:** all five re-audit findings fixed in the site spec: the launch companion indexer must read the vault's
  `Locked` log; the protocol-fee disclosure's last sentence is shown only while the keeper reports it is watching; the
  `NothingToRelease` message branches on the lock state; the selector count is corrected; the gas threshold is labelled
  single-hop.
- **Other options:** none recorded. Accept the Info items unchanged (not recorded at the time).
- Source: DR-S-32; keeper ref `f2c99fbc`: `docs/portal9/audit/round2/REAUDIT_KEEPER_SITE.md` RA-S-1…RA-S-5; site spec
  `d5ea6a6d` / `7c226ee8`: `docs/portal9/site/SITE_SPEC_FOR_POTATO.md` §1.7, §4, §5, §6.1, §6.4, §7 X17; `APPENDIX_A_ERRORS.md` A.2.

<a id="dr-s-33"></a>
#### DR-S-33 · DR-C-95 on the site: every Zap call ≥ 2,300,000 gas (buys included); Universal Router routes ≤ 2 hops
- **Date:** 2026-10-13 (option D); Zap buys 2026-10-14. **Who:** Argus (M). **Change:** CODE (the port); CFG (the value).
- **Decided:** the site sends every Zap call with gas = the larger of (estimate × 1.2 + headroom) and
  `PORTAL9_ZAP_MIN_GAS` = 2,300,000, and refuses rather than send lower; Universal Router routes through a Portal 9 pool
  use at most two hops. At 204,000 the worst Zap sell reverts at 40 of 71 tested gas limits; 2,300,000 is where it completes.
- **Other options:** floor Zap sells only (not recorded at the time; it was the site spec's wording until `7c226ee8`).
- Source: DR-S-33; site spec `d5ea6a6d` / `7c226ee8`: `SITE_SPEC_FOR_POTATO.md` §0, §1.7, §5, §6.1, §6.2 O3, §6.4, §7 X8;
  `APPENDIX_B_PR144_LOGIC.md` B.1, B.6; register DR-C-95.

<a id="keeper"></a>
### 5.1 P9 audit final changes (2026-10-16)

The dev team's decisions M confirmed as written, and M's rulings, of the P9 audit final changes (`audit/P9_AUDIT_FINAL_CHANGES.md`; spec v2.31 §0.23).

<a id="dr-s-34"></a>
#### DR-S-34 · The three off-chain monitors: the keeper's alerts are the alerting path; claim alerts through the webhook; owners named
- **Date:** 2026-10-16 (P9 audit final changes). **Who:** the dev team, confirmed by Argus (M) (CONFIRMED 2026-10-16, AF-34). **Change:** DOC / CODE (keeper).
- **Decided:** (a) The site spec lists the keeper's alerts (low pool liquidity, CTO inactivity, every claim) as the alerting path; (b) the claim monitor alerts through the keeper's webhook; (c) whoever runs the three independent signing services owns the cold-key flag and the signer-log reconciliation; (d) a first claim to a fresh recipient is a warning, three identities claiming to fresh recipients within an hour is critical.
- **Why:** An identity drain looks exactly like a burst of first claims to fresh recipients (RV1 D3).
- Source: DR-S-34; `R2 J6`, S1; site branch; keeper `8cf5f409`. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Update (2026-10-17, session (al-2), run A2):** the burst count is 3 (M, 2026-10-17; site `aef29082`; keeper `8cf5f409`). Done: site `d4c6622e`, `aef29082`; keeper `8cf5f409`. Accepted as is (the dev team, 2026-10-17): the keeper counts a recipient as fresh unless a claim the keeper recorded paid it, while the site spec also counts earlier `Claimed` and `IdentityPaid`, so the keeper raises at least every alert the port does.

<a id="dr-s-35"></a>
#### DR-S-35 · The port's defaults: `maxSeedQuote` = live seed × 1.02; `maxLaunchFee` = the on-chain fee at signing
- **Date:** 2026-10-16 (P9 audit final changes). **Who:** the dev team, confirmed by Argus (M) (CONFIRMED 2026-10-16, AF-35). **Change:** CODE (site).
- **Decided:** The site spec writes in the Permit2 approval step, the "zap first" step for basket seeds and the trade path (Appendix B), with these defaults.
- **Why:** 2% headroom covers price movement between signing and sending; the launch fee is exact.
- Source: DR-S-35; `R2 J6`, S4; site branch. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.

<a id="dr-s-36"></a>
#### DR-S-36 · The opening buy's `minTokensOut` is its quote less the site's slippage, with or without a dev lock
- **Date:** 2026-10-16 (P9 audit final changes). **Who:** the dev team, confirmed by Argus (M) (CONFIRMED 2026-10-16, AF-36). **Change:** CODE (site).
- **Decided:** Never 0 (was 0 even with a dev lock, DR-S-27 Funds L2).
- **Why:** A zero minimum on a creator's own opening buy is a free sandwich.
- Source: DR-S-36; `R2 J6`, `R2 J1` I11; site branch. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.

<a id="dr-s-37"></a>
#### DR-S-37 · The site's head is latest − 32; ERC-20 Transfer and PoolManager Swap are indexed
- **Date:** 2026-10-16 (P9 audit final changes). **Who:** the dev team, confirmed by Argus (M) (CONFIRMED 2026-10-16, AF-39, AF-94). **Change:** CODE (site).
- **Decided:** The spec states latest − 32 (not "finalized"); the indexer adds Transfer and Swap for launch tokens and pools.
- **Why:** The CTO monitor needs them (R-CTO-7; DR-S-23 reads them itself today).
- Source: DR-S-37; `R2 J6`, `J9`; DR-S-06; site branch. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.

<a id="dr-s-38"></a>
#### DR-S-38 · The site's four logged Lows are fixed
- **Date:** 2026-10-16 (P9 audit final changes). **Who:** the dev team, confirmed by Argus (M) (CONFIRMED 2026-10-16, AF-95). **Change:** CODE (site).
- **Decided:** Minimum out per DR-S-36; CSP without `unsafe-inline` (nonces); HSTS on; the unwired WalletConnect dependency that carries `ws` removed.
- **Why:** Each fix is small, and the port starts clean rather than inheriting known Lows.
- Source: DR-S-38; DR-S-27; site branch. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.

## 6. Keeper

The Global Keeper (PR #142, `keeper/`) is the off-chain service that sends Portal 9's crank and maintenance
transactions. Spec §8.4 describes an interim keeper; the Global Keeper PRD governs where they differ
([DR-K-12](#dr-k-12)). A "lane" is one keeper signing wallet with its own nonce sequence.

Sources: register "Keeper (PR #142, `keeper/`)", DR-K-01 to DR-K-16; at keeper ref `f2c99fbc`: `keeper/HANDOFF.md`
"Re-audit fixes", `docs/portal9/audit/round2/REAUDIT_KEEPER_SITE.md`.

**Date not stated**

<a id="dr-k-02"></a>
#### DR-K-02 · `eth_simulateV1` at the exact signed gas is the mandatory P9 preflight
- **Date:** not stated. **Who:** the builder (not reviewed by Argus; no ruling by Argus (M) found). **Change:** CODE.
- **Decided:** before every Portal 9 send the keeper simulates with `eth_simulateV1` at the exact signed gas; with no
  endpoint serving it, Portal 9 sending stops with a critical alert. This departs from spec §8.4's "simulate with `eth_call`".
- **Other options:** enable the method on QuickNode, or add a second endpoint that serves it (both recorded).
- **Later changes:** on 2026-10-12 Argus (M) allowed an `eth_call` fallback as a degraded mode only ([DR-K-13](#dr-k-13)).
- Source: DR-K-02; `HO:176-189`; `[KFIX]` `keeper/src/core/rpc/pool.ts:1126-1132`; `AS2` (fix D-3).

<a id="dr-k-07"></a>
#### DR-K-07 · Gas price ceiling and fee bump
- **Date:** not stated. **Who:** the builder (not reviewed by Argus). **Change:** CFG / CODE.
- **Decided:** a gas-price ceiling of 3–5× the measured market (75–125 gwei), legacy type-0 transactions, and a +15% fee
  bump; these are code defaults awaiting measurement. A ceiling below market sends nothing, by design.
- **Other options:** EIP-1559 transactions; an uncapped price (not recorded at the time).
- Source: DR-K-07; `HO:120`; `HO:639-641` (audit K-1).

<a id="dr-k-09"></a>
#### DR-K-09 · Keeper behaviour the spec relies on
- **Date:** not stated (R14 Q1, Q-B4, R10c Q3). **Who:** Argus (M). **Change:** CODE.
- **Decided:** the keeper simulates every crank and never sends one that would revert (for example a blocklisted
  escrow); it alerts when a bucket backlog exceeds the θ/2-equivalent of depth; it does not alert when the liquidity
  crank skips after a room-bound buy in the same block.
- **Other options:** none recorded. Send and let reverts happen (not recorded at the time).
- Source: DR-K-09; `SPEC:268`, `SPEC:175`, `SPEC:222`.

<a id="dr-k-10"></a>
#### DR-K-10 · Portal 8 failover crank off; optional P9 bond refresh off
- **Date:** not stated. **Who:** the builder (not reviewed by Argus), following the keeper PRD's recommendation O5. **Change:** CFG.
- **Decided:** both the Portal 8 failover crank and the optional Portal 9 bond refresh are off by default; the team
  decides (open item H12).
- **Other options:** on by default (not recorded at the time).
- Source: DR-K-10; `HO:534`, `:864`; `GKPRD:478`.
- **Update (2026-10-17, session (al-2), run A2):** the failover at cutover is configured per runbook §B step 0 (`p8.yaml` `mode: CRANK`, `send: true`, `params.failover.enabled: true` with `teamDecision` and `floors`; `send.json` `p8: true`; `KEEPER_SEND=1`; DR-K-18); the bond refresh stays off (`p9.yaml` `params.bondRefresh` absent or `enabled: false`); the basket proof fix is `2ea22531`.

<a id="dr-k-11"></a>
#### DR-K-11 · Logged keeper Lows
- **Date:** not stated. **Who:** the builder (not reviewed by Argus). **Change:** CODE.
- **Decided:** a set of keeper Low findings is logged, not fixed (for example, no retry on "header not found" within
  the same call; receipts hidden for 60 s, so acceptance criterion A-4 is not met).
- **Other options:** fix them before hand-off (not recorded at the time).
- Source: DR-K-11; `AS2` §9 (`:629-638`); `HO` §B.1; `AS2:547`, `:671`.

**Dated (oldest first)**

<a id="dr-k-01"></a>
#### DR-K-01 · O-15: sign every Portal 9 send at `KEEPER_MAX_GAS`
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CODE (behaviour); CFG (value).
- **Decided:** the keeper signs every Portal 9 send at exactly `KEEPER_MAX_GAS`, not at estimate × margin, because Arc
  charges gas used and the bond refresh needs headroom. Each lane must hold `KEEPER_MAX_GAS` × gas price per send;
  "charged on gas used" was not measured on an Arc receipt. Departs from spec §8.4.
- **Other options:** estimate × margin (about 1.3 × 100k per send instead of 3M) (recorded).
- Source: DR-K-01; `HO:371-379`; `AS2:398`, `AS2:696`.

<a id="dr-k-03"></a>
#### DR-K-03 · The 4th reorg recovery of one subject within 60 min is refused
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CODE.
- **Decided:** "accepted by design": a fourth reorg recovery of one subject within an hour raises a critical alert, and
  for discovery it stops Portal 9 discovery, planning and sending; one flapping endpoint can halt Portal 9 for up to
  about an hour.
- **Other options:** none recorded. A higher limit or an operator knob (not recorded at the time).
- **Later changes:** the builder added an alert-clear script on 2026-10-07 (not ruled on by Argus (M)).
- Source: DR-K-03; `HO:387-389`, `HO:278`; `AS2:700`.

<a id="dr-k-04"></a>
#### DR-K-04 · Reorg quarantine (H22a, H22c) and how it is cleared
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CODE.
- **Decided:** a reorg that replaces or removes a launch quarantines that one launch; nothing is deleted; a critical
  alert names the old and new records' hashes; the operator clears it per launch with a keyless tool (a Portal 9
  record changed in place needs an explicit acknowledgement).
- **Other options:** delete the launch's state; block-hash pairs, impossible for Portals 6/7 (both recorded).
- Source: DR-K-04; `HO:575-578`, `:587-597`, `:602-612`, `HO:838`.

<a id="dr-k-05"></a>
#### DR-K-05 · H14: the mempool-conflict check is best-effort
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CODE.
- **Decided:** when the endpoint does not serve the `pending` tag, the foreign-pending check is skipped; a capability
  flag and deferral wait until it is measured on Potato's endpoint. A transient failure can silently skip the guard.
- **Other options:** none recorded. Refuse to send without the pending tag (not recorded at the time).
- Source: DR-K-05; `HO:579-581`.

<a id="dr-k-06"></a>
#### DR-K-06 · Finalized-block pin deferred until the paid endpoint is measured
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CODE.
- **Decided:** the finalized block tag is measured and shown, not used; pinning to it is built only after Potato's
  endpoint is measured.
- **Other options:** none recorded. Pin to finalized now (not recorded at the time).
- Source: DR-K-06; `HO:594`; `AS2:637`.

<a id="dr-k-08"></a>
#### DR-K-08 · Step-3b results accepted as they are
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CODE.
- **Decided:** accepted: a 300-item burst drains in 79.1 s (target ≤ 60 s); memory above 300 MiB in chaos runs (peak 379
  MiB); average gas per action +22–51% at 50 launches. Memory growth was measured only up to 150 launches.
- **Other options:** none recorded. Optimise to meet the 60 s target first (not recorded at the time).
- Source: DR-K-08; `HO:380-386`; `AS2:697-699`.

<a id="dr-k-12"></a>
#### DR-K-12 · Which document governs the keeper
- **Date:** 2026-10-07 (question Q-27-1). **Who:** Argus (M). **Change:** SPEC.
- **Decided:** the Global Keeper PRD governs the Portal 9 keeper; spec §8.4 is the interim coverage it supersedes where
  they differ. So [DR-K-01](#dr-k-01), [DR-K-02](#dr-k-02) and [DR-OPS-23](#dr-ops-23) stand over §8.4's text.
- **Other options:** none recorded. Spec §8.4 governs (not recorded at the time).
- Source: DR-K-12; `GKPRD` line 384; spec v2.27 §0.19 answer 5.

<a id="dr-k-13"></a>
#### DR-K-13 · The keeper's `eth_call` fallback versus spec §8.4: degraded mode only
- **Date:** 2026-10-12 (was open). **Who:** Argus (M). **Change:** CODE.
- **Decided:** an `eth_call` fallback to the mandatory `eth_simulateV1` preflight is allowed only as a degraded mode with
  a critical alert, never as normal operation, as built in PR #145 (commits `1000dcd2`, `b0e5c962`).
- **Other options:** no fallback at all, the earlier behaviour in [DR-K-02](#dr-k-02) (not recorded at the time).
- **Later changes:** audit round 2 (2026-10-13, R2-K-6) set the alert cadence: a page at first use, then hourly while
  in use (see [the audit dispositions](#r2-k-6)).
- Source: DR-K-13; spec v2.30 §0.22 A (K13), §0.21, §8.4, §8.4b, §13 K-FB.

<a id="dr-k-14"></a>
#### DR-K-14 · RA-K-1: a nonce waiting behind a closed module gate raises `module-gated` per nonce; only an explicit `false` cancels
- **Date:** 2026-10-13 (keeper re-audit ruling). **Who:** Argus (M). **Change:** CODE.
- **Decided:** only `"<module>": false` in `send.json` cancels a module's pending transaction (kept from R2-K-5). Any
  other closed gate leaves the nonce waiting and raises `module-gated:<chain>:<wallet>:<nonce>`: a warning at once,
  critical after the lane's stale window (2 minutes at defaults). This replaces a silent, lane-wide wedge.
- **Other options:** cancel on every closed gate (not recorded at the time; rejected by R2-K-5's "explicit off only").
- Source: DR-K-14; keeper ref `f2c99fbc`: `REAUDIT_KEEPER_SITE.md` RA-K-1; `keeper/HANDOFF.md` "Re-audit fixes"; commit `9b63da7a`.

<a id="dr-k-16"></a>
#### DR-K-16 · RA-K-2…RA-K-5: C9 watch off is critical; wrong Portal 8 params are critical; unknown-pool updates pruned; the head refresh throttled
- **Date:** 2026-10-13 (keeper re-audit ruling). **Who:** Argus (M). **Change:** CODE.
- **Decided:** fixed: with the Portal 9 module off, the protocol-fee watch ("C9") being off is a critical condition;
  a Portal 8 config pointing at no code or no launches is critical; kept updates on unknown pools are pruned (by age
  1,209,600 blocks and a cap of 10,000); the head refresh is throttled to once per second per endpoint.
- **Other options:** none recorded. Accept them as Low / Info (not recorded at the time).
- Source: DR-K-16; keeper ref `f2c99fbc`: `REAUDIT_KEEPER_SITE.md` RA-K-2…RA-K-5; commits `0aa8924c`, `4d9bb5af`.

<a id="dr-k-15"></a>
#### DR-K-15 · `module-gated` also goes critical when ALL sending is stopped (`"send": false` or `KEEPER_SEND=0`): accepted as built
- **Date:** 2026-10-14. **Who:** Argus (M). **Change:** CODE.
- **Decided:** accepted as built and documented: if an operator stops all sending while nonces are pending, each
  pending nonce raises a critical `module-gated` alert after about 2 minutes. It is expected, not a fault, and resolves
  when sending resumes.
- **Other options:** exempt the global switch from `module-gated`, staying silent while stopped (not recorded at the time).
- Source: DR-K-15; keeper ref `f2c99fbc`: `keeper/HANDOFF.md` "Re-audit fixes" (the `"send": false` / `KEEPER_SEND=0`
  row). The register also cites Argus (M)'s ruling of 2026-10-14, recorded in `docs/portal9/SESSION_LOG.md` entry
  (aj), "M's rulings (2026-10-14, final)", ruling 3.

<a id="ops"></a>
### 6.1 P9 audit final changes (2026-10-16)

The dev team's decisions M confirmed as written, and M's rulings, of the P9 audit final changes (`audit/P9_AUDIT_FINAL_CHANGES.md`; spec v2.31 §0.23).

<a id="dr-k-17"></a>
#### DR-K-17 · A keeper crank of any mode needs a valid alert webhook; the hand-off check requires disclosure D-1's five conditions
- **Date:** 2026-10-16 (P9 audit final changes). **Who:** the dev team, confirmed by Argus (M) (CONFIRMED 2026-10-16, AF-24). **Change:** CODE (keeper).
- **Decided:** Every crank mode refuses to start without a valid webhook (G-8 widened from SEND=1); `scripts/handoff-check.ts` fails, naming each, unless D-1's five operating conditions hold (webhook, P9 module on, the P9 deployment bound, a valid monitor policy, a Portal 8 source). `DISCLOSURES.md` D-1 states them.
- **Why:** The disclosure promises monitoring, so the code guarantees its preconditions rather than the text hedging them.
- Source: DR-K-17; `R2 J5`; keeper branch `portal9/audit-final-1-keeper` `441e3814`; `DISCLOSURES.md` D-1 (`16906f6b`). `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Update (2026-10-17, session (al-2), run A2):** D-1's five conditions by the names the check prints: `webhook`, `p9-module-on`, `p9-deployment`, `p9-monitor`, `p8-source`. The check now has three modes (DR-K-21): `--pre-deploy` (`webhook` and `p8-source`; `c7d2804e`), full (all five; refuses a sending config), `--post-deploy` (all five; a sending config allowed; `738fc15a`).

<a id="dr-k-18"></a>
#### DR-K-18 · Portal 8 failover crank on at cutover; the old keeper stoppable only after the cutover preflight
- **Date:** 2026-10-16 (P9 audit final changes). **Who:** the dev team, confirmed by Argus (M) (CONFIRMED 2026-10-16, AF-25). **Change:** CODE (keeper) / DOC.
- **Decided:** At cutover the new keeper's P8 failover crank is on, and `cutover-compare.ts preflight` says `oldKeeperStoppable: true` only after the P8 module was live (not `module-gated`) for a full pass. Runbook §10 gives the order.
- **Why:** Stopping the old keeper with the failover off leaves Portal 8 launches uncranked with no alert (RV1 §4, I10 cutover).
- Source: DR-K-18; `R2 J5`, K2; keeper `34f0fa6a`; runbook §10 (`eab9113d`). `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Update (2026-10-17, session (al-2), run A2):** `cutover-compare.ts preflight` exits 0 with `oldKeeperStoppable: true` only when the crank's P8 record (`keeper_runtime` `p8:cutover-pass`) is under 120 s old, the P8 send gate has been open with the registry complete while every known Portal 8 launch was planned once in a row, and no `module-gated` alert is firing for a P8 nonce.

<a id="dr-k-19"></a>
#### DR-K-19 · One launch per pass on day 1, with its bound
- **Date:** 2026-10-16 (P9 audit final changes). **Who:** the dev team, confirmed by Argus (M) (CONFIRMED 2026-10-16, AF-27). **Change:** CFG (none: as built).
- **Decided:** Accepted for day 1 as a builder default: every launch is planned within 4·N planning passes, worst-case catch-up B(N) = 4·N·(1 s + t_pass); day 1's nine canaries: about 73 s at t_pass 1.03 s, about 372 s at 9.32 s. Revisit when B(N) passes the bucket window (1,200 blocks ≈ 610 s): N ≈ 75 at 1.03 s, ≈ 14 at 9.32 s.
- **Why:** A throughput limit, not a correctness one; changing it is a keeper change late in the cycle.
- Source: DR-K-19; `R2 J5`, K3; keeper `keeper/HANDOFF.md` "P9 audit final: keeper rows" (the bound from the pass interval). `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Update (2026-10-17, session (al-2), run A2):** the bound's terms: one launch planned per pass, 1 s between passes (`runCrank` `p9` 1,000 ms), every 4th planning pass round-robin (C-2), so every launch within 4·N planning passes: B(N) = 4·N·(1 s + t_pass); passes skipped because every lane is busy (O-6) do not count; read the live t_pass from the `p9-plan` log line spacing after deploy.

<a id="dr-k-20"></a>
#### DR-K-20 · PRICE-1's off-chain guard: the keeper alerts on an EURC or ARGUS TWAP that differs from a second venue's spot
- **Date:** 2026-10-16 (P9 audit final changes). **Who:** the dev team, confirmed by Argus (M) (CONFIRMED 2026-10-16, AF-29). **Change:** CODE (keeper) / CFG.
- **Decided:** `p9:twap-deviation:<quote>`: warning above `twapGuard.band.warnBps`, critical above `criticalBps`; the band has no default and is set from the deploy measurements; an unguarded single-source quote raises `p9:twap-guard-missing`. Off chain only; the pauser can `pause()` new launches.
- **Why:** PRICE-1 removed the on-chain cross-check; this catches a manipulated TWAP before more launches price from it.
- Source: DR-K-20; From AF-02 (DR-C-60); keeper `e83704c1`. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Update (2026-10-17, session (al-2), run A2):** the keys: `twapGuard: { band: { warnBps, criticalBps }, venues: { "<quote>": { kind: "v3", pool } | { kind: "v4", manager, key } } }` in the P9 monitor file; the band is required once a venue is named (0 < warn ≤ critical ≤ 10,000 bps), the venue's other side a registry USD quote; the venues and band are deploy inputs (DR-OPS-40).
- **Update (2026-10-27, run A18, AF-269; keeper run B14 `f880b531`, M 2026-10-26):** the keeper picks each one-pool quote's second venue itself, admitted at deploy or later, from the route monitor's verified candidates on venues the registry approves (`priceVenues`): at least `twapGuard.autoMinUsd` (default $30,000), agreeing with the route's primary within `warnBps` (100 bps with no band), v3/CL with a usable oracle before spot-priced v3/CL before v4 (flagged `v4Only`), the deepest within the class, with hysteresis; `twapGuard.venues` is an optional manual pin that wins. The band stays a deploy-day measurement with no default; `handoff-check --post-deploy` refuses without it (`TwapGuardBandError`). So the deploy input is the band (DR-OPS-40); the choices at A16b's head are in `audit/P9_AUDIT_FINAL_CHANGES.md` AF-264.

<a id="dr-k-21"></a>
#### DR-K-21 · The hand-off check's three modes: `--pre-deploy`, full, `--post-deploy`
- **Date:** 2026-10-17 (keeper runs B2 and B3). **Who:** Argus (M) for `--pre-deploy` (AF-24b); the dev team, M informed, for `--post-deploy` and the refusal (AF-24c). **Change:** CODE (keeper).
- **Decided:** `--pre-deploy` checks D-1's `webhook` and `p8-source` and defers the three P9 conditions until deploy, and refuses once `p9.yaml` is `MONITOR` or `CRANK`; the full mode checks all five and refuses a sending config; `--post-deploy` checks all five and accepts a sending config (the hand-off's step 3.6). The CI `image` job runs the full mode and `--pre-deploy`.
- **Why:** The full check could pass only after Portal 9 deploys, and it refuses a sending host, which the keeper is by then.
- **Open (queued):** between step 3.5 (sending on) and Portal 9's deploy no mode accepts the live config (DR-K-23).
- Source: DR-K-21; keeper `c7d2804e`, `738fc15a`, `12da2158`; `keeper/HANDOFF.md` "Run B2", "Run B3". `audit/P9_AUDIT_FINAL_CHANGES.md` AF-24b, AF-24c; session (al-2), 2026-10-17.

<a id="dr-k-22"></a>
#### DR-K-22 · The keeper's official-host allowlist; official hosts printed by name
- **Date:** 2026-10-17 (keeper runs B2 and B3). **Who:** Argus (M) for the allowlist (AF-26b); the dev team, M informed, for the probes and the printing (AF-26c). **Change:** CODE (keeper) / CFG.
- **Decided:** Every `KEEPER_RPC_URLS` host is an official Arc host, a host in `operations.json` `rpc.paidNodeHosts` (new; absent = empty) or a loopback IP literal; the crank, holder and ledger refuse before any request (critical `config-invalid:rpcHosts`), and `handoff-check`, the three evidence scripts and the probes apply the same list. A bare official endpoint prints by name; every other URL stays scrubbed.
- **Deploy input:** the QuickNode host in `rpc.paidNodeHosts` before the new keeper's first start on Railway, or it refuses to start (DR-OPS-40).
- Source: DR-K-22; keeper `f989f13d`, `b11d498b`, `e5955943`. `audit/P9_AUDIT_FINAL_CHANGES.md` AF-26b, AF-26c; session (al-2), 2026-10-17.

<a id="dr-k-23"></a>
#### DR-K-23 · Keeper residuals from run B3: three accepted, three queued
- **Date:** 2026-10-17. **Who:** the dev team, M informed. **Change:** CODE (keeper) / DOC.
- **Decided:** Accepted: a paid URL with a path prints its host (a host name is not a secret; keys in paths stay scrubbed); `cutover-compare.ts` output not passed through `scrub()` (Low: no URL reaches it); the operations-file error prints its path (Low: not a secret). Queued for the next keeper pass, after the heavy test run: no `handoff-check` mode for a sending host before Portal 9 deploys; step 3.5 does not name the holder keystores (`KEEPER_HOLDER_KEYSTORES`, `KEEPER_HOLDER_PASSWORD_FILE`); the stale alert-catalogue restore step and `keeper/README.md` line 8.
- Source: DR-K-23; `keeper/HANDOFF.md` "Run B3". `audit/P9_AUDIT_FINAL_CHANGES.md` AF-28b; session (al-2), 2026-10-17.

## 7. Ops

Deploy operations, infrastructure and process. "Step 12.x" refers to the canary steps of the deploy runbook
(`docs/portal9/deploy/DEPLOY_RUNBOOK.md`).

Sources: register "Ops (deploy operations, infrastructure, process)", DR-OPS-01 to DR-OPS-36.

**Date not stated**

<a id="dr-ops-04"></a>
#### DR-OPS-04 · No deploy without the lock vault (superseded)
- **Date:** not stated. **Who:** Argus (M). **Change:** none.
- **Decided (history):** the external lock vault (to be built by Redbullish) had to be deployed and verified before
  Portal 9, with its interface checked by hand.
- **Other options:** none recorded. Deploy without the vault and add it later (not recorded at the time).
- **Later changes:** put on hold 2026-10-10 (vault redesign, [DR-C-64](#dr-c-64)); superseded 2026-10-12: the vault is
  deployed in stage A with the line ([DR-D-31](#dr-d-31)) and the vault-dependent checks are built.
- Source: DR-OPS-04; `SPEC:44`; `RB:68`.

<a id="dr-ops-05"></a>
#### DR-OPS-05 · Treasury key holders are Potato inputs
- **Date:** not stated. **Who:** the builder (not reviewed by Argus). **Change:** none.
- **Decided:** who holds the Portal 1–7 treasury key, and who holds each of the Portal 8 treasury Safe's 4 owner keys
  (3-of-4), are deploy inputs Potato supplies; neither is recorded.
- **Other options:** record them in the config now (not recorded at the time).
- Source: DR-OPS-05; `RB:76`.

<a id="dr-ops-07"></a>
#### DR-OPS-07 · Sell-back parameters
- **Date:** not stated. **Who:** the builder (not reviewed by Argus). **Change:** DOC.
- **Decided:** when the canary trader sells back with `cast`: a minimum output 1% below the simulated fill and a 1,800 s
  deadline; 5 USDC is left on the trader for gas and returned last by hand.
- **Other options:** use the site preview's minimum (the other sell-back way in the runbook; recorded).
- Source: DR-OPS-07; `RB:325-388`.

<a id="dr-ops-09"></a>
#### DR-OPS-09 · Liquidity floors: 25% of the 7-day median L for every pool
- **Date:** not stated (R12b Q1). **Who:** Argus (M). **Change:** CFG before deploy; SAFE after.
- **Decided:** each price pool's minimum liquidity is 25% of its 7-day time-weighted median liquidity, never above the
  window's harmonic mean (v4: never above current liquidity). A drained pool pauses new launches on its quote.
- **Other options:** 25% of the minimum, which missed the EURC and GBPA drains (recorded).
- Source: DR-OPS-09; `SPEC:233`.

<a id="dr-ops-10"></a>
#### DR-OPS-10 · Seven quotes at deploy (was: five quotes; XAUM and GBPA not admitted)
- **Date:** not stated for the original; replaced 2026-10-07. **Who:** Argus (M). **Change:** CFG before deploy; SAFE after.
- **Decided:** all seven quote tokens (USDC, EURC, cirBTC, WETH, ARGUS, XAUM, GBPA) are admitted at deploy; the only
  admission test is price-pool liquidity of $30k–$50k.
- **Other options:** admit five and add XAUM and GBPA later after a $10k window test (the original decision; recorded).
- **Later changes:** the original "five quotes" decision was replaced by Argus (M)'s ruling I2 of 2026-10-07, which
  also removed the $10k window and trade-count tests.
- Source: DR-OPS-10; `SPEC:234-235`, `SPEC:242`; `TOOLING_D1` item 1 (`434e12d`); spec v2.29 §0.21 item 2a.

<a id="dr-ops-11"></a>
#### DR-OPS-11 · TWAP windows, `minCrankRaw` and the window test
- **Date:** not stated. **Who:** Argus (M). **Change:** CFG before deploy; SAFE after.
- **Decided:** TWAP windows WETH, EURC and cirBTC 600 s, ARGUS 1,200 s; `minCrankRaw` $1 per quote, rounded up; all
  re-measured at the final deploy with the same rules.
- **Other options:** none recorded. Longer windows for every quote (not recorded at the time).
- **Later changes:** since 2026-10-07 / 2026-10-08 the window test no longer gates admission (I2), EURC and ARGUS have
  no v4 pool (PRICE-1), XAUM (960 s) and GBPA (840 s) keep their measured windows, and every window ≥ 600 s is pinned.
- Source: DR-OPS-11; `SPEC:237`, `SPEC:239`, `SPEC:59`.

<a id="dr-ops-12"></a>
#### DR-OPS-12 · Standard baskets USDC/EURC and USDC/ARGUS, $1 unit
- **Date:** not stated (R12b Q4). **Who:** Argus (M). **Change:** SAFE.
- **Decided:** the v1 standard baskets are USDC/EURC and USDC/ARGUS only, each unit worth $1 at creation (half of each).
- **Other options:** none recorded. More standard baskets at launch (not recorded at the time).
- Source: DR-OPS-12; `SPEC:236`.

<a id="dr-ops-13"></a>
#### DR-OPS-13 · No verification service; Etherscan by hand (DEC-6)
- **Date:** not stated (spec v2.12); method settled 2026-10-10. **Who:** Argus (M). **Change:** none.
- **Decided:** the team submits the Portal 9 contracts to Etherscan; Etherscan's similarity matching covers each launch;
  the reproducible build stays a requirement.
- **Other options:** a keeper module for verification, kept as a future option (recorded); Sourcify (dropped).
- **Later changes:** spec v2.29 (2026-10-10): the Etherscan team handles verification after a one-time manual handover
  of the inputs; Sourcify is dropped from spec §10.
- Source: DR-OPS-13; `SPEC:67`, `SPEC:2268`; spec v2.29 §0.21 item 4.

<a id="dr-ops-14"></a>
#### DR-OPS-14 · X and GitHub at launch; other providers later (DEC-5)
- **Date:** not stated. **Who:** Argus (M). **Change:** SAFE.
- **Decided:** identity providers at launch are X and GitHub; Instagram, Facebook and TikTok are added by the Safe after
  their app reviews, with no contract change.
- **Other options:** none recorded. All providers at launch (not recorded at the time).
- Source: DR-OPS-14; `SPEC:70`, `SPEC:2267`.

<a id="dr-ops-15"></a>
#### DR-OPS-15 · Portal 8's attest module must be disabled now
- **Date:** not stated (§0 item 17). **Who:** Argus (M). **Change:** SAFE (the Portal 8 Safe).
- **Decided:** the Portal 8 admin Safe disables module `0xb4f1…204b` and removes the hot owner. The register marks this
  as still open (not yet done).
- **Other options:** none recorded. Leave it until Portal 8 is retired (not recorded at the time).
- Source: DR-OPS-15; `SPEC:76`.

<a id="dr-ops-17"></a>
#### DR-OPS-17 · CI shape
- **Date:** not stated. **Who:** Argus (M). **Change:** CODE.
- **Decided:** `make ci` runs without the Arc fork suites; `make ci-fork` needs `ARC_RPC_URL` and fails without it; the
  gate job and the full-line invariant job run in parallel and become required checks; the runner needs at least 16 GB.
  GitHub CI is not part of the internal audit verdict.
- **Other options:** none recorded. Skip the fork job when the secret is missing (the behaviour finding IA3-004 fixed).
- Source: DR-OPS-17; `SPEC:278`, `SPEC:281`, `SPEC:336`, `SPEC:344`, `SPEC:371`; `.github/workflows/portal9.yml:20`, `:68`.

<a id="dr-ops-22"></a>
#### DR-OPS-22 · Keeper volume bootstrap mode
- **Date:** not stated. **Who:** the builder (not reviewed by Argus). **Change:** CODE.
- **Decided:** while `KEEPER_BOOTSTRAP` is set, nothing runs and sending is forced off; only deleting the variable leaves
  the mode (a fresh Railway volume has no shell).
- **Other options:** a `sleep infinity` workaround (recorded, withdrawn).
- Source: DR-OPS-22; `HO:20-62`.

<a id="dr-ops-23"></a>
#### DR-OPS-23 · Keeper signing lanes: 16 keys, not one
- **Date:** not stated (row H2). **Who:** Argus (M). **Change:** CFG.
- **Decided:** the keeper uses 16 signing keys (12 crank, 2 holder, 2 spare) created on Potato's side; no raw key in any
  variable. Departs from spec §8.4's "one signing key per service".
- **Other options:** one key, per spec §8.4 (recorded as the departure).
- Source: DR-OPS-23; `HO:744`.

<a id="dr-ops-24"></a>
#### DR-OPS-24 · Keeper alerting: webhook required, kill switch, dead-man monitor
- **Date:** not stated. **Who:** the builder (not reviewed by Argus). **Change:** CFG.
- **Decided:** sending needs an alert webhook; `send.json` is read on every signature as a kill switch; an external
  dead-man monitor on a separate channel notifies after 60 s and pages after 5 minutes.
- **Other options:** none recorded. Log-only alerting (not recorded at the time).
- Source: DR-OPS-24; `HO:240-264`, `:750`.
- **Update (2026-10-27, run A18, AF-238 / AF-271; Argus (M), 2026-10-26):** the external dead-man monitor (H23) is **required before `KEEPER_SEND=1`**, beside the api process's alert watchdog (keeper run B13), which cannot page when the whole service, its host or the webhook channel is down (keeper `11475196`; `handoff-check` prints a reminder on stderr). The monitor itself stays Potato's input to prove (AF-280).

<a id="dr-ops-27"></a>
#### DR-OPS-27 · Supervisor and Railway defaults for the site
- **Date:** not stated. **Who:** the builder (not reviewed by Argus). **Change:** CFG.
- **Decided:** the site's index supervisor runs a pass every 60 s with backoff to 300 s; a bad indexer setting starts the
  site alone and reports it; Railway's health check stays `/`; a bearer-gated service-health route returns 200 only when
  every index is healthy; the image runs as root.
- **Other options:** none recorded. Exit on a bad indexer setting (not recorded at the time).
- Source: DR-OPS-27; `[SITE]` `ark-web/tools/portal9-service/config.ts`; `ark-web/DEPLOYING.md:208-276`.
- **Update (2026-10-17, session (al-2), run A2):** five tokens, one per surface (DR-OPS-39).

<a id="dr-ops-28"></a>
#### DR-OPS-28 · Site sizing and the index RPC
- **Date:** not stated (sizes measured 2026-10-07). **Who:** the builder (not reviewed by Argus). **Change:** CFG.
- **Decided:** plan 1 GB for the site service; the index RPC must be a paid or keyed endpoint; never delete the index
  database in place (point to a new file first).
- **Other options:** none recorded. A free public endpoint (not recorded at the time; it refuses or rate-limits).
- Source: DR-OPS-28; `[SITE]` `ark-web/DEPLOYING.md:284-319`.
- **Update (2026-10-17, session (al-2), run A2):** done on the site branch, `db5c4cb0`; the explorer is `arc.etherscan.io` (M, 2026-10-17; `441743c1`).

<a id="dr-ops-30"></a>
#### DR-OPS-30 · R3-M4 accepted: several IPv4 addresses can fill the global page cap
- **Date:** not stated. **Who:** the builder (not reviewed by Argus; marked "Accepted", no ruling text found). **Change:** CODE.
- **Decided:** page limits are 300 global and 60 per IP per window (IPv6 keyed by /64), to cap the RPC bill; a
  determined client can make pages "busy" for everyone.
- **Other options:** none recorded. Per-IP limits only (not recorded at the time).
- Source: DR-OPS-30; `[SITE]` `ark-web/PORTAL9_SITE_PRE_HANDOFF_AUDIT_2026-10-06.md:77`.

<a id="dr-ops-33"></a>
#### DR-OPS-33 · ID-2: rotate the identity signer set before any unpause after an incident
- **Date:** not stated (spec v2.29 §0.21 item 6). **Who:** Argus (M). **Change:** DOC.
- **Decided:** after an incident the Safe rotates the identity signer set (`setSignerSet`) before any unpause. The
  runbook text was to follow in a later runbook edit.
- **Other options:** none recorded. Unpause with the same keys after review (not recorded at the time).
- Source: DR-OPS-33; spec v2.29 §0.21 item 6, R-ID-3, §8.2.

**Dated (oldest first)**

<a id="dr-ops-01"></a>
#### DR-OPS-01 · ~~Identity signers, option A: one service holds 2 of 3 keys; the third is cold~~ Identity signers: three independent signing services, 2-of-3 (option A withdrawn; AF-01, AF-70)
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** SAFE (`setSignerSet`, no redeploy).
- **Decided:** IdentityClaims stays as audited (threshold 2 of 3 signers). Potato's one signing service holds 2 of the
  3 keys; the third is held cold and is never a Safe owner key. Until the keys are split, one compromised service can
  sign any identity claim, paid at once with no limit; the external auditor must be told (GOV-02 was accepted on an
  independent 2-of-3 set).
- **Other options:** remove the 2-of-3 (below the contract's minimum, a redeploy); the spec's three independent signers
  (both recorded). Potato had asked to remove the 2-of-3; Argus (M) kept the contract.
- **Later changes:** on 2026-10-07 Argus (M) ruled that Potato commissions the external audit and the audit package's
  GOV-02 text notes option A. Since spec v2.29 (2026-10-10) the arrangement is under review (open), and a further
  conflict is recorded (open for Potato, 2026-10-12): Argus (M)'s hand-off note says a 2026-10-08 ruling chose
  independent keys, which is not in the repository, while Potato answered on 2026-10-09 that the identity add-on signs
  2 of 3. The entry still records option A.
- **2026-10-16 (P9 audit final changes, AF-01, AF-70): rewritten.** Argus (M) ruled on 2026-10-15 (confirmed
  2026-10-16), as `R2 J1` restates the 2026-10-08 I4 ruling: the three keys are held by three independent signing
  services, one each; option A is withdrawn, GOV-02 stays reduced and accepted on the independent set, and the
  audit package carries no option-A note. The addresses are inputs added last ([DR-OPS-37](#dr-ops-37)).
- Source: DR-OPS-01; `RB:67`; `docs/portal9/POTATO_HANDOFF.md` (d); spec v2.27 §0.19 items 11, 14; spec v2.29 §0.21; spec v2.31 §0.23.

<a id="dr-ops-02"></a>
#### DR-OPS-02 · The X / GitHub verification in front of the signing service is Potato's
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** none.
- **Decided:** the X / GitHub account verification that sits in front of the signing service is Potato's, off chain,
  with details pending; nothing in this repository checks it. Identity correctness rests on that add-on.
- **Other options:** none recorded. Argus builds the verification (not recorded at the time).
- Source: DR-OPS-02; `RB:78-80`.

<a id="dr-ops-06"></a>
#### DR-OPS-06 · Canary sell-back by hand, to the 12.1 funder
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** DOC.
- **Decided:** after the canary the trader sells its canary tokens by hand and returns every remaining balance to the
  wallet that funded step 12.1; the return stops unless exactly one funder appears and it is the treasury.
- **Other options:** none recorded. A scripted sell-back (not recorded at the time).
- Source: DR-OPS-06; `SPEC:343`; `RB:300-302`, `:341-378`.

<a id="dr-ops-08"></a>
#### DR-OPS-08 · The trade panel's sell path is driven once by hand after deploy
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** DOC.
- **Decided:** the site's end-to-end tests count as evidence for the sell path; Potato drives it once live (step 12.13).
  It does not gate the unpause.
- **Other options:** none recorded. Make it an unpause gate (not recorded at the time).
- Source: DR-OPS-08; `RB:401-405`.

<a id="dr-ops-16"></a>
#### DR-OPS-16 · The root `SESSION_LOG.md` is frozen
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CODE.
- **Decided:** the root `SESSION_LOG.md` is never modified again (every change to it made PR #144 conflict, and GitHub
  then ran no CI); work is logged in `docs/portal9/SESSION_LOG.md`. `make ci` fails unless the root file equals
  blob `90ece721`.
- **Other options:** none recorded. Resolve conflicts by hand each time (not recorded at the time).
- Source: DR-OPS-16; `CLAUDE.md`, `AGENTS.md`.

<a id="dr-ops-18"></a>
#### DR-OPS-18 · QuickNode Enterprise is the production RPC
- **Date:** 2026-10-06. **Who:** Potato (recorded by Argus (M)). **Change:** CFG.
- **Decided:** QuickNode (Enterprise plan) is the production RPC, first in the keeper's endpoint list. Unmeasured:
  whether it serves `eth_simulateV1` decides whether Portal 9 cranking runs ([DR-K-02](#dr-k-02)).
- **Other options:** none recorded. Another provider or several (not recorded at the time).
- Source: DR-OPS-18; `HO:14-15`.

<a id="dr-ops-19"></a>
#### DR-OPS-19 · Railway with 24 GB as the keeper host
- **Date:** 2026-10-06. **Who:** Potato (recorded by Argus (M)). **Change:** CFG.
- **Decided:** the keeper runs on Railway with ample memory (24 GB). Nothing had run on Railway yet.
- **Other options:** any VPS with 2 GB, per the keeper PRD (recorded).
- Source: DR-OPS-19; `HO:14-15`.

<a id="dr-ops-25"></a>
#### DR-OPS-25 · Keeper operator scripts in the image; the Docker check in CI
- **Date:** 2026-10-06 (the first five scripts); 2026-10-07 (the builder's additions). **Who:** Argus (M) with the
  builder (Argus (M): the first five, approved as built; the builder: the later four). **Change:** CODE.
- **Decided:** five operator scripts ship in the keeper image (`handoff-check`, `lane-resume`, `registry-quarantine`,
  `probe`, `finality-probe`); the builder added four more; the Docker check moved to a CI job meant to be required.
- **Other options:** none recorded. Run operator scripts from a separate tools image (not recorded at the time).
- Source: DR-OPS-25; `HO:598-599`, `:613-615`, `:445-447`, `:138-139`.

<a id="dr-ops-26"></a>
#### DR-OPS-26 · OPS-M2: the four index runners run inside `argus-web`
- **Date:** 2026-10-06. **Who:** Argus (M). **Change:** CFG.
- **Decided:** the four index runners run under a supervisor beside the web server in the `argus-web` service, on one
  volume and one SQLite file, because a Railway volume attaches to one service; seconds of downtime per redeploy, no replicas.
- **Other options:** a shared store instead of SQLite (recorded).
- Source: DR-OPS-26; `[SITE]` `ark-web/DEPLOYING.md:188-217`; `ark-web/railway.json:5`.

<a id="dr-ops-29"></a>
#### DR-OPS-29 · Proxy hops for the per-caller limiter
- **Date:** 2026-10-06. **Who:** Argus (M) with the builder (Argus (M): listed among his answers; the builder: the
  default 1). **Change:** CFG.
- **Decided:** the per-caller rate limiter keys on the `X-Forwarded-For` entry `PORTAL9_TRUSTED_PROXY_HOPS` from the
  right (1–5, default 1, so a client can never pick its own key); raised only on a staging probe's evidence, which has not run.
- **Other options:** none recorded. Key on the socket address (not recorded at the time).
- Source: DR-OPS-29; `[SITE]` `ark-web/lib/apiGuard.ts:77-91`; `ark-web/DEPLOYING.md:324-385`; `PR144k:142-145`.

<a id="dr-ops-03"></a>
#### DR-OPS-03 · Portal 1–8 treasury forwarding is post-deploy
- **Date:** 2026-10-07 (confirmed, question Q-27-2). **Who:** the builder, confirmed by Argus (M). **Change:** DOC.
- **Decided:** forwarding the Portal 1–8 treasuries into the FeeRouter is a step after the final unpause, not a deploy
  step and not an unpause gate; fees from old portals accrue unforwarded until someone acts.
- **Other options:** none recorded. Make it a deploy step (not recorded at the time).
- Source: DR-OPS-03; `RB:567-573`, `RB:620-646`; `ACL:366-367`; spec v2.27 §0.19 item 5.

<a id="dr-ops-20"></a>
#### DR-OPS-20 · Keeper cutover: shadow first, then Global-only
- **Date:** 2026-10-07. **Who:** Argus (M). **Change:** DOC (the runbook); CFG (Portal 8 enablement).
- **Decided:** the Global Keeper first runs in shadow (not sending) beside the old keeper, then takes over alone. The
  shadow lasts 72 h as three 24 h comparison windows with at least one restart; Portal 8 must be enabled in the Global
  Keeper's crank and holder paths before the old keeper stops, or Portal 8's cranks and dividend claims stop. **Run A15
  (2026-10-26; M, following Andrew's round-6 O1; keeper run B13):** narrowed to the crank path: the old keeper's cranks
  stop after the set-based cutover preflight; its Portal 8 dividend pushes keep running until the Global Keeper's holder
  census is proved (register DR-OPS-20's run-A15 note; the keeper's `CUTOVER_RUNBOOK.md` §0 item 5).
- **Other options:** none recorded. A direct switch with no shadow (not recorded at the time).
- **Later changes:** decoupled from the Portal 9 launch in spec v2.29 (2026-10-10): at launch the Global Keeper runs
  Portal 9 only and the old keepers keep Portals 6–8 and the treasury `split()`; the cutover is a later, separate step.
- Source: DR-OPS-20; `[KFIX]` `keeper/docs/CUTOVER_RUNBOOK.md` at `c683d1e3`; spec v2.27 §0.19 answer 10; spec v2.29 §0.21 item 6.

<a id="dr-ops-21"></a>
#### DR-OPS-21 · 72 h `KEEPER_SEND=0` run before `KEEPER_SEND=1`
- **Date:** 2026-10-07. **Who:** Argus (M). **Change:** CFG.
- **Decided:** before sending, the keeper runs 72 h without sending, compared with the old keeper, as the cutover
  runbook's three 24 h windows, all passing, with at least one restart inside them.
- **Other options:** none recorded. A shorter dry run (not recorded at the time).
- Source: DR-OPS-21; `HO:234`, `:722`; `[KFIX]` `keeper/docs/CUTOVER_RUNBOOK.md` §A.1–§A.2.

<a id="dr-ops-31"></a>
#### DR-OPS-31 · The existing `argus-keeper` Railway service's start command
- **Date:** 2026-10-07 (named a Potato input). **Who:** open: not decided (a Potato input). **Change:** CFG.
- **Status:** Potato confirms the start command the existing `argus-keeper` service runs. That service is the site's
  fills indexer, not the Global Keeper; routing it to the keeper entry point would turn on production keeper writes,
  which is Argus (M)'s decision.
- **Other options:** keep `next start` (today's override); route to the keeper entry point (both described in the entry).
- Source: DR-OPS-31; `PR144k:173`; `[SITE]` `ark-web/tools/portal9-service/start.sh:10-18`; `docs/portal9/POTATO_HANDOFF.md` (b) item 5.

<a id="dr-ops-32"></a>
#### DR-OPS-32 · PR #143 is merged with a merge commit, not a squash
- **Date:** 2026-10-07. **Who:** Argus (M) (a recommendation; Potato merges). **Change:** DOC.
- **Decided:** recommend merging PR #143 into `arc-chain` with a merge commit, because PR #144 carries merge commits of
  #143's branch and a squash would likely make it conflict.
- **Other options:** squash merge (recorded as the risk).
- Source: DR-OPS-32; `docs/portal9/POTATO_HANDOFF.md` (a) "Merge method"; spec v2.27 §0.19 answer 1.

<a id="dr-ops-34"></a>
#### DR-OPS-34 · The Safe holds its EURC canary dev-lock tokens (no sell-back, no code)
- **Date:** 2026-10-12 (replaces Argus (M)'s earlier same-day ruling). **Who:** Argus (M). **Change:** DOC.
- **Decided:** the Safe keeps its EURC canary dev-lock tokens (the liquid half and each tranche as released); no
  sell-back and no code. The canary trader's own sell-back ([DR-OPS-06](#dr-ops-06)) is unchanged.
- **Other options:** sell them under the canary sell-back rule (Argus (M)'s earlier ruling the same day, which needed a
  Safe-batch builder and more; recorded, struck through).
- Source: DR-OPS-34; spec v2.30 §0.22 A (N1), D (C3), §10 step 6; `RB` §6.1, 12.12.

<a id="dr-ops-35"></a>
#### DR-OPS-35 · The EURC canary carries the dev lock; 12.1 funds its opening buy before 12.2
- **Date:** 2026-10-12. **Who:** the builder, confirmed by Argus (M). **Change:** DOC.
- **Decided:** one canary (EURC) makes a $50 opening buy with a dev lock of 50% in 7 daily tranches; EURC because forge
  cannot simulate an Arc USDC transfer. The Safe must hold the EURC seed and opening buy when the bundles are generated;
  the final event scan expects exactly one `Locked` event.
- **Other options:** none recorded. A USDC canary for the dev lock (not recorded at the time; forge cannot simulate it:
  **plain Foundry's forge; Arc Foundry's can, run A15, 2026-10-26, round-6 R6; the EURC choice stands**).
- Source: DR-OPS-35; spec v2.30 §0.22 B (V5), §10 step 6; `V5.md` §2.6; `RB` 12.1, 12.2, 12.6, 12.11.

<a id="dr-ops-36"></a>
#### DR-OPS-36 · C9: the live Uniswap v4 protocol fee is disclosed and monitored
- **Date:** 2026-10-12. **Who:** Argus (M). **Change:** DOC.
- **Decided:** disclose and monitor: spec §15 states that the Uniswap v4 protocol fee is enabled on Arc (controller
  `0x2f2bd3F43880b9644211f16d861b0672aaB23782` since block 24,430,314; up to 1,000 pips per direction); the public text
  is `docs/portal9/DISCLOSURES.md` D-1; the keeper alerts on any fee update for a Portal 9 or Portal 8 pool.
- **Other options:** none recorded. Disclose without monitoring (not recorded at the time).
- **Later changes:** a rescan from block 24,730,314 to head was refused by the free RPC (2026-10-12); that range stays unverified.
- Source: DR-OPS-36; spec v2.30 §0.22 A (C9) and D (C9), §8.4b, §15; `RB` §6.2 row 2.

<a id="audit-dispositions"></a>
### 7.1 P9 audit final changes (2026-10-16)

The dev team's decisions M confirmed as written, and M's rulings, of the P9 audit final changes (`audit/P9_AUDIT_FINAL_CHANGES.md`; spec v2.31 §0.23).

<a id="dr-ops-37"></a>
#### DR-OPS-37 · Identity signers: three independent signing services, 2-of-3 (option A withdrawn)
- **Date:** 2026-10-16 (P9 audit final changes). **Who:** Argus (M) (RULED 2026-10-15, confirmed 2026-10-16; AF-01). **Change:** SAFE (`setSignerSet`, no redeploy).
- **Decided:** The three signer keys are held by three separate signing services, one key each (M's I4 ruling of 2026-10-08, restated in `R2 J1`). GOV-02 stays "reduced and accepted" on an independent 2-of-3 set; the audit package's option-A note is withdrawn. The addresses are inputs added last (Potato).
- **Why:** Under option A one compromised service holds two keys and can sign a claim for every identity to any recipient, claims are immediate and unlimited, and no monitor ships at launch (RV1 D3). Independent services make 2-of-3 mean two breaches.
- **Cost:** Three services instead of one, and a slower claim path. **Open:** the three services and their addresses (Potato; DR-OPS-40). ~~the Safe-owner check over all three keys (DR-D-08, not built)~~ **Built: AF-04, `5e61ffe3`.**
- Source: DR-OPS-37; `R2 J1` I4; `audit/P9_AUDIT_FINAL_CHANGES.md` §2 D-2, §3.1; DR-OPS-01 (rewritten), DR-D-08; spec v2.31; runbook §1 row 9. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.

<a id="dr-ops-38"></a>
#### DR-OPS-38 · CI: one green hosted run per job at the deploy head; the workflow ready for a large or self-hosted runner; standard JSON published
- **Date:** 2026-10-16 (P9 audit final changes). **Who:** Argus (M) (RULED, I12; AF-46) · runner OPEN (M). **Change:** CFG (workflow) / spend.
- **Decided:** The workflow takes its runner from `vars.PORTAL9_RUNNER`, its timeouts from `vars.PORTAL9_TIMEOUT_MINUTES` (default 240), skips swap on ≥ 60 GB or without passwordless sudo, and publishes the standard JSON of a dispatched commit (`make stdjson-bundle`, the `stdjson` job). **The runner is M's decision** (a spend): a self-hosted runner or a hosted one of at least 64 GB.
- **Why:** `R2`'s cold build needed 31.5 GB resident plus about 19 GB of swap and 1 h 45 min: no 16 GB hosted runner builds it.
- Source: DR-OPS-38; `R2 J7`, RV1 I12; `.github/workflows/portal9.yml`, `.github/scripts/portal9-ci.sh`, `contracts-portal9/Makefile`; `963890e6`. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.

<a id="dr-ops-39"></a>
#### DR-OPS-39 · One bearer token per surface: three (claim anomalies JSON, operator page, service health), extended to five
- **Date:** 2026-10-16 (P9 audit final changes). **Who:** the dev team, confirmed by Argus (M) (CONFIRMED 2026-10-16, AF-97). **Change:** CFG (site).
- **Decided:** One token per surface; service health may be public with no detail.
- **Why:** One leaked token exposed all three.
- Source: DR-OPS-39; DR-OPS-27; site branch. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Update (2026-10-17, session (al-2), run A2):** extended by M (2026-10-17; site `8fced06c`) to all five surfaces that shared `PORTAL9_CLAIM_MONITOR_TOKEN`: `PORTAL9_CLAIM_ANOMALIES_TOKEN`, `PORTAL9_CLAIM_OPERATOR_TOKEN`, `PORTAL9_SERVICE_HEALTH_TOKEN`, `PORTAL9_CALLER_KEY_DEBUG_TOKEN`, `PORTAL9_CTO_MONITOR_TOKEN` (each ≥ 32 characters; a surface without its token answers 503). PR #144's planned CTO operator page has no token yet: it gets its own when the CTO monitor (site spec O11) is built.

<a id="dr-ops-40"></a>
#### DR-OPS-40 · The deploy inputs added last, each with its file and what refuses until it is filled
- **Date:** 2026-10-17 (run A2). **Who:** Argus (M) (RULED 2026-10-16, "plug and play"; listed 2026-10-17, AF-85). **Change:** CFG.
- **Decided:** Nine values come last: the three identity signer addresses (`identityColdSigner` one of them; Potato); the treasury key holders (Potato); the Safe's address and owners (Potato); the deploy config's `rpc.paidNodeHosts` (M); the keeper's `operations.json` `rpc.paidNodeHosts`, the QuickNode host, before the new keeper's first start (M); the keeper holder's keystores and password file; the Portal code hash the site pins (after deploy); the `twapGuard` ~~venues and~~ bands (from the deploy measurements; **run A18, 2026-10-27, AF-269: since keeper run B14 the keeper picks the venues itself, so the input is the band; a venue is an optional manual pin**); the five site bearer tokens (Potato).
- **Why:** One list for deploy prep, so no input is found missing by a refusal on deploy day.
- Source: DR-OPS-40; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.8 (each input's file, key and refusal); session (al-2), 2026-10-17.


### 7.2 Audit round 3 (2026-10-19)

<a id="dr-ops-41"></a>
#### DR-OPS-41 · dRPC retired: `rpc.mainnet.arc.io` plus the pinned paid node
- **Date:** 2026-10-19 (audit round 3, run A5). **Who:** Argus (M) (RULED 2026-10-16). **Change:** CODE (tooling) / CFG.
- **Decided:** `rpc.drpc.mainnet.arc.io` leaves every allowlist and config; the second RPC is the paid node.
- **Why:** M retired it; its free plan also refused 1,000-block log ranges.
- Source: DR-OPS-41; M, 2026-10-16; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32 §0.24; session (am), 2026-10-19, `portal9/audit-final-1`.

## 8. Audit dispositions not in the register

This section covers audit findings whose disposition was an owner decision: accepted, or fixed in a way Argus (M)
chose. Most of them are already register entries; those are listed in the cross-reference table and not repeated. The
16 that have no register entry follow, in the same format.

How the list was built: every row of the audit change log's master table whose status is "Accepted…" or "Not fixed in
code (accepted behaviour)", or whose row records an owner choice ("M:", "M's ruling", "M's grade", "per M"); every
"Accepted" or owner-attributed row in the keeper / site findings and re-audit files at keeper ref `f2c99fbc`. Findings
fixed as the reviewer recommended, with no owner choice recorded (for example PH-1 to PH-7, R2-C-3, R2-K-1 to R2-K-4,
R2-S-1 to R2-S-13), are not decisions and are not listed.

Sources: `docs/portal9/audit/AUDIT_CHANGELOG.md` ("Status values", master findings table, the IA-M entry of 2026-10-05
and the entries of 2026-10-13 and 2026-10-14); `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md`;
`docs/portal9/audit/round2/REAUDIT_CONTRACTS_TOOLING.md`; at keeper ref `f2c99fbc`:
`docs/portal9/audit/round2/KEEPER_SITE_FINDINGS.md` and `docs/portal9/audit/round2/REAUDIT_KEEPER_SITE.md`; spec v2.30
§14 and §15 (AR-2 to AR-5, V-A-05, V-A-08, N7).

### 8.1 Audit findings already recorded as register entries

| Finding(s) | Where it lives | Register entry |
|---|---|---|
| IA1-001 = IA3-001, IA3-002 | internal audit | [DR-C-27](#dr-c-27) |
| IA1-002 | internal audit | [DR-C-10](#dr-c-10) |
| IA1-003, IA1-004, IA2-005, IA2-006, IA2-007, IA2-008, IA2-009 (Info items documented or fixed "as §0.16 decided") | internal audit | [L-C-20](#l-c-20) |
| IA2-001 | internal audit | [DR-C-41](#dr-c-41) |
| IA2-002 | internal audit | [DR-C-47](#dr-c-47) |
| IA2-003, V-A-01, V-A-03 ("not capped, per M") | internal audit, verification | [DR-C-22](#dr-c-22) |
| IA2-004 | internal audit | [DR-C-49](#dr-c-49) |
| IA3-003 (Argus (M) signed off the `foundry.toml` change) | internal audit | [DR-C-15](#dr-c-15) |
| IA3-004 | internal audit | [DR-OPS-17](#dr-ops-17) |
| IA3-005, V-A-02 | internal audit, verification | [DR-D-12](#dr-d-12) |
| IA3-006 | internal audit | [DR-C-42](#dr-c-42) |
| IA3-008 (closed by removal) | internal audit | [DR-C-36](#dr-c-36), [DR-C-64](#dr-c-64) |
| N4 (launch gas; Argus (M)'s 12M target, 12.5M / 15M hard limits) | verification | [DR-C-16](#dr-c-16) |
| PH-2, PH-6 | pre-handoff review | [DR-D-10](#dr-d-10), [DR-C-02](#dr-c-02) |
| J-R1; J-R2 / R3 / R4; J-R2-SC | Argus (M)'s rulings of 2026-10-06 and their review | [DR-D-04](#dr-d-04); [DR-D-07](#dr-d-07), [DR-D-06](#dr-d-06), [DR-D-08](#dr-d-08); [DR-D-02](#dr-d-02) |
| F1, I5 | basket-cap measurement, Delta D1 | [DR-C-53](#dr-c-53), [DR-C-08](#dr-c-08) |
| I14, C10 | Delta D1 | [DR-C-54](#dr-c-54), [DR-C-90](#dr-c-90) |
| I8a, I8b, I8d, I9, I11 | Delta D1 | [DR-C-55](#dr-c-55), [DR-C-56](#dr-c-56), [DR-C-57](#dr-c-57), [DR-C-58](#dr-c-58), [DR-C-59](#dr-c-59) |
| PRICE-1, I9 (tooling), I2 | Tooling D1 | [DR-C-60](#dr-c-60), [DR-C-58](#dr-c-58), [DR-OPS-10](#dr-ops-10) |
| I5 / DEPLOY-17, I9a, I9b, I9c, I6 | Tooling D1 | [DR-D-29](#dr-d-29), [DR-D-11](#dr-d-11), [DR-D-06](#dr-d-06), [DR-D-28](#dr-d-28), [DR-D-02](#dr-d-02) |
| DEPLOY-1..4, DEPLOY-5..8, DEPLOY-9, DEPLOY-10..15 | Tooling D1 | [DR-D-25](#dr-d-25), [DR-D-26](#dr-d-26), [DR-D-30](#dr-d-30), [DR-D-27](#dr-d-27) |
| LR-1 | lane removal | [DR-C-64](#dr-c-64) |
| VV-0, VV-1, VV-2, VV-5 | vesting vault | [DR-C-72](#dr-c-72); [DR-C-65](#dr-c-65)…[DR-C-89](#dr-c-89); [DR-C-81](#dr-c-81), [DR-C-83](#dr-c-83), [DR-C-88](#dr-c-88); [DR-D-31](#dr-d-31), [DR-C-85](#dr-c-85) |
| R2-T-1, R2-T-2; R2-T-3; R2-T-6; R2-T-7; R2-T-8; R2-T-4, R2-T-5, R2-T-9, R2-T-10 | audit round 2 | [DR-D-32](#dr-d-32); [DR-D-33](#dr-d-33); [DR-D-34](#dr-d-34); [DR-D-35](#dr-d-35); [DR-D-36](#dr-d-36); [DR-D-37](#dr-d-37) |
| R2-C-1, R2-C-2, R2-C-4, R2-C-5 | audit round 2 | [DR-C-91](#dr-c-91), [DR-C-94](#dr-c-94), [DR-C-92](#dr-c-92), [DR-C-93](#dr-c-93) |
| RA-C-1, RA-T-4 | re-audit | [DR-C-95](#dr-c-95) |
| RA-T-1; RA-T-2; RA-T-3, 5, 6, 9, 10, 11; RA-T-7, RA-T-8 | re-audit | [DR-D-38](#dr-d-38); [DR-D-39](#dr-d-39); [DR-D-40](#dr-d-40); [DR-D-41](#dr-d-41) |
| R2-K-5, RA-K-1; RA-K-2…RA-K-5 | keeper round 2 and re-audit | [DR-K-14](#dr-k-14); [DR-K-16](#dr-k-16) |
| RA-S-1…RA-S-5 | site-spec re-audit | [DR-S-32](#dr-s-32) |
| HOOK-03 (payout-side blocklist accepted, AR-5) | Portal 8 audit | [DR-C-33](#dr-c-33) |
| HOOK-11 (clamp edge accepted, §15.22) | Portal 8 audit | [DR-C-26](#dr-c-26) |
| ESCROW-03 | Portal 8 audit | [DR-C-21](#dr-c-21) |

### 8.2 Dispositions added here

**Date not stated**

<a id="gov-02"></a>
#### GOV-02 · Portal 8 audit (High): one hot key attests identities
- **Date:** not stated (spec v2.4 / v2.5). **Who:** Argus (M) ("Accepted (§15 ref)" means accepted in writing by
  Argus (M)). **Change:** SAFE (the signer set).
- **Decided:** reduced and accepted (§15.6): Portal 8's single attesting key is replaced by a 2-of-3 signer set that
  authorises identity payouts with no limits; the Safe can change and pause the set. Portal 8's own attest module is
  still enabled.
- **Other options:** the approved Portal 8 fix, where the Safe approves each claim (recorded in spec §0.11 Q1 as replaced).
- **Later changes:** ~~at deploy one service holds two of the three keys (option A, 2026-10-06; [DR-OPS-01](#dr-ops-01)),
  so the auditor is to be told;~~ **independent at deploy since 2026-10-15 (AF-01, AF-70; [DR-OPS-37](#dr-ops-37)): reduced
  and accepted on the independent set, no note to the auditor;** disabling Portal 8's attest module is [DR-OPS-15](#dr-ops-15).
- Source: `AUDIT_CHANGELOG.md` master table, row GOV-02; spec v2.30 §14 (GOV-02 row), §15.

<a id="creator-01"></a>
#### CREATOR-01 · Portal 8 audit (Medium): takeover not as designed; Safe authority accepted in part (AR-4)
- **Date:** not stated. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** the takeover flow was redesigned for V6, and the part that makes the Safe the final authority on
  takeovers is accepted as risk AR-4.
- **Other options:** a takeover flow with no Safe authority (not recorded at the time).
- Source: `AUDIT_CHANGELOG.md` master table, row CREATOR-01; spec v2.30 §14, §15 (AR-4).

<a id="portal-13"></a>
#### PORTAL-13 · Portal 8 audit (Medium): opening buy size uncapped (AR-3)
- **Date:** not stated. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** accepted as risk AR-3: the opening buy is uncapped below the bond (up to about 76% of supply); the bond
  is the only bound. A test pins the accepted behaviour.
- **Other options:** cap the opening buy (not recorded at the time).
- Source: `AUDIT_CHANGELOG.md` master table, row PORTAL-13; spec v2.30 §14, §15 (AR-3).

<a id="hook-04"></a>
#### HOOK-04 · Portal 8 audit (Low): snipe-listed origin buys surcharge-free (AR-2)
- **Date:** not stated. **Who:** Argus (M). **Change:** REDEPLOY.
- **Decided:** accepted as risk AR-2: snipe-listed wallets may buy from launch block + 1 (often second 0 on Arc),
  narrowed to the live surcharge window.
- **Other options:** charge the surcharge to snipe-listed origins too (not recorded at the time).
- Source: `AUDIT_CHANGELOG.md` master table, row HOOK-04; spec v2.30 §14, §15 (AR-2); `docs/portal9/audit/IA1_FINDINGS.md:243`.

**Dated (oldest first)**

<a id="n3"></a>
#### N3 · Verification finding (Info): crank gas measured warm in one transaction
- **Date:** 2026-10-05 (the IA-F1 fix round). **Who:** Argus (M). **Change:** none (a measurement rule).
- **Decided:** the gas suites were isolated, and Argus (M) ruled that the isolated column is the recorded figure (for
  example `crank` 1,000,871 gas per transaction in the IA-M2 run).
- **Other options:** keep the warm one-transaction figure as the record (not recorded at the time).
- Source: `AUDIT_CHANGELOG.md` master table, row N3; entry IA-M2 (2026-10-05).

<a id="ia-f3-q1"></a>
#### IA-F3-Q1 · Fix-round question (Medium): a real Safe can hide a module or owner through `setup`'s delegatecall
- **Date:** 2026-10-05. **Who:** Argus (M) (the grade); the fix as recorded. **Change:** SCRIPT / CODE.
- **Decided:** Argus (M) graded it Medium (the same cell as V-A-02). It was fixed off chain: `safe_creation.py` verifies
  the Safe's creation transaction, the gate checks the nonce, and the gate refuses an empty creation-transaction field.
- **Other options:** none recorded. An on-chain view of the setup call (not available, per the finding).
- **Later changes:** the forge gate itself verifies the creation since ruling I6 (2026-10-08/10; [DR-D-02](#dr-d-02)).
- Source: `AUDIT_CHANGELOG.md` master table, row IA-F3-Q1; `docs/portal9/audit/IA_R3_REPORT.md` (IA-F3 Q1, IA-F3b).

<a id="gov-04"></a>
#### GOV-04 · Portal 8 audit (Low): admission module reach / Safe modules
- **Date:** 2026-10-05 (Argus (M)'s answer to question AL-1 Q7, recorded at the IA-M merge). **Who:** Argus (M). **Change:** SCRIPT.
- **Decided:** the finding, filed as off-chain for Portal 8, is handled by IA3-005's Safe checks in the deploy gate
  (no module, no guard, canonical Safe), and its status follows IA3-005's.
- **Other options:** leave it off-chain, as the regression map recommended a deploy check only (recorded as the previous status).
- Source: `AUDIT_CHANGELOG.md` master table, row GOV-04; entry IA-M (2026-10-05).

<a id="v-a-05"></a>
#### V-A-05 · Verification finding (Info): unmarked pools and non-markable lenders lend without inflow
- **Date:** 2026-10-06 (the §15 line written in spec v2.25, commit `44069382`). **Who:** not recorded (the change log
  states that Argus (M)'s sign-off of the v2.25 §15 lines is not recorded). **Change:** REDEPLOY to change.
- **Decided:** not fixed in code; accepted behaviour: unmarked v2/v3 pools and non-markable lenders remain eligible
  holders, so a borrower earns the lender's displaced share; protection depends on the Safe marking pools.
- **Other options:** treat every lender as an inflow source (not recorded at the time).
- Source: `AUDIT_CHANGELOG.md` master table, row V-A-05; spec v2.30 §15 "V-A-05".

<a id="v-a-08"></a>
#### V-A-08 · Verification finding (Info): IA3-004's fork-PR path is a green check with nothing run
- **Date:** 2026-10-06 (spec v2.25, commit `44069382`). **Who:** not recorded (Argus (M)'s sign-off of the v2.25 §15
  lines is not recorded). **Change:** CODE.
- **Decided:** not fixed in code; accepted workflow behaviour: a pull request from a fork can show a green fork job with
  no tests run, because the secret is unavailable; it is never evidence of fork execution. The workflow header says so.
- **Other options:** fail the fork job on fork PRs (not recorded at the time).
- Source: `AUDIT_CHANGELOG.md` master table, row V-A-08; spec v2.30 §15 "V-A-08".

<a id="n7"></a>
#### N7 · Verification finding (Info): `address(0)` is accepted on a snipe list
- **Date:** 2026-10-06 (spec v2.25, commit `44069382`). **Who:** not recorded (Argus (M)'s sign-off of the v2.25 §15
  lines is not recorded). **Change:** REDEPLOY to change.
- **Decided:** not fixed in code; accepted: `address(0)` on a snipe list can never match `tx.origin`, so it adds no exclusion.
- **Other options:** refuse `address(0)` in the snipe list (not recorded at the time).
- Source: `AUDIT_CHANGELOG.md` master table, row N7; spec v2.30 §15 "N7".

<a id="b1008-9-sweep"></a>
#### B1008-9 sweep · Implementation review of 2026-10-08, item 9: the reserved-address sweep
- **Date:** 2026-10-12. **Who:** Argus (M). **Change:** none (tests only).
- **Decided:** "build it, tests only": a test sweep of all 29 reserved-address classes against every entry point that
  takes a user-supplied address, each refused with its exact error. Closed with commit `5643d847`.
- **Other options:** leave the item undefined and open (its status before the ruling; recorded).
- Source: `AUDIT_CHANGELOG.md` master table, row "B1008-9 sweep".

<a id="b1008-cr"></a>
#### B1008-CR · Implementation review of 2026-10-08: `check-reqs` counts any text mention
- **Date:** 2026-10-12. **Who:** Argus (M). **Change:** CODE (tooling).
- **Decided:** "tighten": a requirement counts as tested only when cited in a test function's name or the comment
  directly above it; 61 stray mentions stopped counting, none a requirement's only citation. Closed with commit `5643d847`.
- **Other options:** keep counting any mention (the earlier behaviour; not recorded at the time as an option).
- Source: `AUDIT_CHANGELOG.md` master table, row B1008-CR.

<a id="r2-k-6"></a>
#### R2-K-6 · Keeper audit round 2 (Low): the DR-K-13 "alert at every use" is a store refresh, not a page
- **Date:** 2026-10-13 (audit round 2 triage). **Who:** Argus (M). **Change:** CODE / DOC.
- **Decided:** the `eth_call` fallback alert pages at first use and then hourly while the fallback is in use, and
  recovery is announced in every setup (including holder-only). Fixed in keeper commit `32030582`.
- **Other options:** state the existing cadence in the docs only (the finding's DOC recommendation; recorded).
- Source: keeper ref `f2c99fbc`: `docs/portal9/audit/round2/KEEPER_SITE_FINDINGS.md` R2-K-6.

<a id="r2-k-10"></a>
#### R2-K-10 · Keeper audit round 2 (Info): the rehearsal guard is loopback-anvil only; its signed transactions are valid on Arc
- **Date:** 2026-10-13. **Who:** Argus (M). **Change:** DOC.
- **Decided:** accepted, with a HANDOFF note: the keeper rehearsal signs with anvil's public account 0 under chain id
  5042, so its raw transactions could be replayed on Arc if that public address ever held gas there.
- **Other options:** keep rehearsal databases out of shared places, or use a non-5042 fork chain id (both recorded as
  the finding's advice).
- Source: keeper ref `f2c99fbc`: `KEEPER_SITE_FINDINGS.md` R2-K-10.

<a id="r2-k-11"></a>
#### R2-K-11 · Keeper audit round 2 (Info): secrets
- **Date:** 2026-10-13. **Who:** Argus (M). **Change:** none.
- **Decided:** accepted as reported: no new keeper code logs, stores or sends a key or a keyed URL.
- **Other options:** none recorded. Add a secret-scanning test (not recorded at the time).
- Source: keeper ref `f2c99fbc`: `KEEPER_SITE_FINDINGS.md` R2-K-11.

<a id="r2-k-12"></a>
#### R2-K-12 · Keeper audit round 2 (Info): the simulation runs up to 1 s ahead on Arc
- **Date:** 2026-10-13. **Who:** Argus (M). **Change:** DOC.
- **Decided:** accepted residual, with a HANDOFF line: the keeper simulates at parent timestamp + 1 s (the minimum the
  method allows), so time-based logic can pass in simulation 1 s early and skip on chain.
- **Other options:** none recorded. Simulate at the parent's own timestamp (not allowed by the method, per the finding).
- Source: keeper ref `f2c99fbc`: `KEEPER_SITE_FINDINGS.md` R2-K-12.

<a id="counts"></a>
## 9. Counts

Counted on 2026-10-19 (session (am); was 2026-10-17) from the register (`grep -c '^#### DR-'` per area, `grep -c '^| L-C-'`) and from this file
(entry anchors per area).

| Area | Register | This file |
|---|---|---|
| Contracts (DR-C) | 105 | 105 |
| Deploy tooling (DR-D) | 48 | 48 |
| Site (DR-S) | 38 | 38 |
| Keeper (DR-K) | 23 | 23 |
| Ops (DR-OPS) | 41 | 41 |
| **Total register entries** | **255** | **255** |
| Confirmation ledger (L-C) | 22 | 22 |
| Audit dispositions added (not in the register) | — | 16 |

Who decided, over the 255 entries (the register's index): Argus (M) 195 (7 of them audit round 3's, 2026-10-19); the builder (not reviewed) 22 (DR-K-23: the dev
team's dispositions, M informed); Argus (M) with the builder 13 (DR-K-21, DR-K-22 among them); the builder, confirmed by Argus (M) 21 (16 of them the P9 audit final changes, 2026-10-16); Potato 2; split (the builder confirmed by Argus (M) for one part,
Argus (M) for the other: DR-C-47) 1; open 1 (DR-OPS-31). Several decided entries still carry an open sub-item: the
treasury add-on check (DR-D-26), the Safe owners and threshold (DR-D-25), and ~~the signer arrangement under review (DR-OPS-01)~~ the three signer addresses (DR-OPS-37, an input) and the CI
runner (DR-OPS-38, M's decision).

Sources: register "Counts (measured)" and "Index"; this file's anchors.
