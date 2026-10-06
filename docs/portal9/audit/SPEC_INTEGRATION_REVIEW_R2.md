# Portal 9 spec/workflow integration — independent review round 2

2026-10-06. Reviewer: keeper_p9 worker, not author of this integration. Read-only review; no Forge or source modifications.

**Verdict: no Critical/High/Medium finding. One Low wording cleanup below.** This is a documentation/configuration delta verdict, not G-IA or deployment approval.

## Count and provenance

At review, `git --no-optional-locks diff 3dab81ac --name-only` in `argus-portal9-w3` identified 5 tracked changed files: workflow, spec README, audit changelog, audit index and review guide. Also read 2 untracked deliverables: the new v2.25 spec and CODEX_INTEGRATION_REPORT. Compared all 19 spec diff hunks against v2.24; inspected the entire tracked delta. One workflow / 3 job bodies, with only the PR base filter expanded and its header updated. Contract source diff population is 0, so no claim of contract execution review is made here.

Spec is 234,903 bytes, SHA-256 `5addaa77357c505b75b450542e262d7890d45e6d7f888e80262c502e32c05f18`; master in outputs and repository copy are byte-identical. README/report agree.

Cross-checks read: IA_R1_REPORT (including Q4 and IA-R1b credit clarification), IA_R2_REPORT (IA-F2 and measured V-A-03 table), IA_V_A V-A-03/05/06/08, IA_V_B N6/N7, deployment report nonce/eventscan sequence, handoff §§2/4, and current Escrow `_claimLeg` source. Prior GK12 provenance work independently matched first-party compiled input hashes to 3dab81ac contract sources.

## Finding

**SPEC-R2-01 — Low: R-ESC-4's opening WALLET bullet still describes closed-epoch self-claims as activity.** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.25_2026-10-06.md:885-886` says the claim may address a closed epoch and that the wallet's own call records activity without limiting it to the current epoch. New lines 889-890 and R-CR-7 correctly restrict selfActive to the current epoch. The nearby clarification makes this Low, but this is current requirement body rather than historical answer text, so the precedence rule at line 32 does not fully remove the conflicting statement. Qualify the WALLET bullet: current-epoch payee self-claims or creator-of-record claims record activity; closed-epoch payee claims alone do not. Source: `contracts-portal9/src/ArgusV6Escrow.sol:349-354`.

## Verified conclusions and limits

- Round-1 precision fixes hold: dedupe is per transaction but checkpointing per accrual; quote credit above drawn becomes general escrow income; 1.2M is total later-swap gas and ~1.116M is incremental against 86,685.
- Recorded risk text retains the distinction between token vault-hop closure and IA3-008 real-vault review. No invented closure of G-IA or external audit. V-A-08 and N7 are tied to recorded handoff decisions; eligible-lender and uncapped-list limitations match the source reports.
- Runtime bits 0x28EC, constant-zero decrease, creator event flags, Safe nonce/creation proof, hot-key exclusions and configured/final dual-RPC scan text agree with the opened sources. No contract scope change.
- Workflow adds arc-chain targeting without changing job commands, permissions or fork-secret handling. No GitHub execution claimed; missing paid RPC and fork-origin green-with-no-tests remain disclosed.
- Integration report is still explicitly in progress and must refresh review status before handoff. Existing audit test rows are not falsely promoted by the new documentation evidence entry.
- No live chain measurement, contract tests, external audit or deployment was performed in this review.
