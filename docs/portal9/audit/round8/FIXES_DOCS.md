# Round 8: the docs and text fixes (`fix/r8-docs`)

Branch `fix/r8-docs`, off `arc-chain` `e4a57239` (where `contracts-portal9/src` is tree `1d6915f4`). Text only: no
contract, keeper, tool or runbook file is touched. The findings are [`ROUND8_FINDINGS.md`](ROUND8_FINDINGS.md), a
verbatim copy of the round-8 page (the record). The rows are `../P9_AUDIT_FINAL_CHANGES.md` §4.27 (AF-403…AF-427).

## What changed in the repo

| Item | File | Change |
|---|---|---|
| W1 (AF-397, C2) | `site/SITE_SPEC_FOR_POTATO.md` §2.6.3 | New W1: "...The Safe can change or withdraw it at any time. A single change of more than 50% from the last price set, even after the price was withdrawn, needs an explicit override flag; several smaller changes can add up to more without it. Every change is recorded on chain." The Facts cell names the C2 fix and round 8's fallback text |
| W2, W2a | the same | "The Safe can move this range at any time." added to both (the band, the feed's settings and the M1 price are outside `priceSourceHash`) |
| W3 | the same | The pause causes gain the Safe's settings or range and the liquidity floor ("this can last about one window after liquidity returns"); the last sentence is round 8's: about 1 minute for the bonded mark (TaxHook `:399`), about 10 minutes for the bond level (`:90-91`, `:411`) |
| W3's source | the same, §2.6.2 | "A stored bond price can outlive the pause" said a launch can latch for about 10 minutes; corrected to 119 / 1,199 blocks, with C3's procedure (runbook §6.8 H) |
| O20, O24, O25 | the same, §6.2 | O20 notes the round-8 wording; O24: no external audit, AF-350 answered, M3 for an Argus token is M's per-token call; O25 no longer says the add-on "is not audited" |
| T16 | the same, §1.5; `site/APPENDIX_A_ERRORS.md` §A.3; `DISCLOSURES.md` D-2 | `Error("Blocked address")` from Arc's USDC, raw from a direct payout or inside v4's `WrappedError` (`0x90bfb865`, `cast sig "WrappedError(address,bytes4,bytes,bytes)"`) in a hook call; FiatToken's "Blacklistable" text struck. A decoder unwraps and matches both |
| T3 | `audit/P9_AUDIT_FINAL_CHANGES.md` AF-334, AF-335 (notes added, rows not rewritten, as §7 rule 4 asks); `POTATO_HANDOFF.md` | Without the keeper's `dexFactories` list the keeper still marks a pool on a factory LineControl lists once its pending reaches the floor (keeper `keeper/src/modules/p9/planner.ts:235`, `:256-271`, read at `e4a57239`: `dividends()` gates every payable holder through `poolGate`, whose `eth_call` of `markPool` plans the mark instead of the payment); the list only adds earlier marking (the factory watcher). A v2 pair's pushed dividends are taken by anyone with `skim`; a v3 or CL pool still returns them to nobody |
| T1 | `audit/P9_AUDIT_FINAL_CHANGES.md` (AF-48 CLOSED, §6 note, §4.27); `PORTAL9_DEPLOY_SCRIPTS_REPORT.md` §5.3 step 1; `POTATO_HANDOFF.md` "Start here" | No external audit (the owner's ruling of 2026-11-05); `$AUDIT` = `cd2da081a2493f3f76e290d8a9a8801221f89572`; "after the external audit" reads "after the next review round" |
| Round 8 recorded | `audit/P9_AUDIT_FINAL_CHANGES.md` §4.27, §8 | Rows AF-403…AF-427 with owners and statuses; AF-48 CLOSED; AF-123, AF-130 DONE; AF-350 DONE with round 8's answer; AF-349 gains the design limit (a v4-primary asset cannot be a quote; the add-on is the route); the not-final list (82) and the counts (406 rows) |
| T19 | the hand-off pack (not in git) | See below |

## Decisions taken without the owner (nobody to ask)

1. **W1 is written for C2's fix** (branch `fix/r8-addon`: `clearPrice` no longer deletes the 50% baseline). **If C2 is
   not merged, round 8's W1 applies instead:** "A single change of more than 50% from the last price set needs an
   explicit override flag. Clearing the price first, or making several smaller changes, avoids the flag. Every change is
   recorded on chain." The site spec's W1 row names this fallback. The text assumes the fix checks each `setPrice`
   against a baseline that survives `clearPrice`, with no cumulative cap; r8-addon was asked to say if its fix differs.
2. **W2a gets W2's new sentence too.** Round 8 names W2 only, but W2a describes the same Safe-set band, which is equally
   outside `priceSourceHash`.
3. **W3's added causes are merged into its first sentence** ("the Safe withdraws it or changes the feed's settings or
   range, or its pool's liquidity falls below the floor (...)") rather than appended after "the Safe withdraws it", so
   the sentence stays one list. The words are round 8's.
4. **AF-350 is DONE, not CLOSED:** round 8 gave the reviewer's answer; whether any Argus token opts into M3 stays M's
   per-token rule (AF-390).
5. **Two new status values** in §4.27's counts, "Fix on branch" (15 rows) and "Procedure" (1, C3), because those rows are
   neither DONE on the merged line nor OPEN. They follow the lead's wording.
6. **Branch per item** (the lead's mapping, read against the round-8 page): add-on C1, C2, C4 and T18's D4 and mutation
   summary; keeper T4…T8; tools T2, T9…T12, T17 and T18's `test_remeasure.py`. If an agent's `FIXES_<AREA>.md` places an
   item elsewhere, that file wins.
7. **History is not rewritten.** `SESSION_LOG.md`, `AUDIT_CHANGELOG.md`, the versioned PRDs, the register and the earlier
   §4.x tables keep their old wording; only live instruction text and the rows' status cells gain dated round-8 notes.

## Left for the owners of other files

- **`deploy/DEPLOY_RUNBOOK.md`** (not edited here, by the brief): row 16's external-audit gate and `8cabeeb5` (T1); the
  §6 line (about line 785) that says the keeper marks pools "only on the factories in its `p9.yaml`
  `params.dexFactories` (omitted, the watcher is off)" and that a CL pool "cannot return" pushed dividends (T3: the
  keeper also marks at the floor; a v2 pair's are skimmable); §6.8 H for C3; any W text it quotes.
- **`addon/ADDON_CONTRACTS.md`** (r8-addon's C2 file): §2.3 line 172 (`clearPrice`) and line 184 ("by up to about 10
  minutes"): the latch is 119 blocks (about 1 minute), the stored bond level 1,199 blocks (about 10 minutes).
- **keeper/** (r8-keeper): `keeper/HANDOFF.md` and the cutover runbook may carry the old AF-334 wording.

## The hand-off pack (local, not in git)

`C:\Users\foxs3\Desktop\Crypto\potatopad\ARGUS_HANDOFF_PACK_2026-11-04\`: listed in the next commit of this file.
