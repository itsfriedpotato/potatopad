# Fee activity classification package

Baseline contracts: inspect the registered Portal revision and splitter implementation for each launch. Do not reuse one ABI for all revisions. No new deployment addresses exist for Release B yet.

Classify individual swaps by the token source, internal call trace and versioned events:

| Example | Expected classification |
|---|---|
| INDEX10 transaction `0x7a9912abae5d7f8154cdffa3c418caa31137019a34b7bb999e469fbd44cf2f89`, splitter `0x2d5059d60b146c792d14e7e599045f4ffea64edf` | PRD reports splitter-funded fee netting despite creator outer sender. Revalidate trace before adopting as production fixture. |
| `claim(account)` pays already credited quote/token/USDC to account | Fee withdrawal; no sale attributable merely to receipt of payout |
| Creator transfers personal tokens to a router which sells them | Personal developer sale, even if the wallet is also an authorized operator |
| One transaction contains a splitter-funded netting swap and a personal token sale | Two classifications; fee context must not exempt the personal sale |

Existing keeper `receiptOutcome` interprets `Distributed`, netting/conversion outcomes, payout and parked-delivery events. Preserve each emitter address and log index. Receipt status1 is not proof of payout. Publish exact ABI/signature hashes from the released artifacts and the verified deployment inventory at rollout; do not invent event topics from human labels.

Required negative tests: an arbitrary sender emits lookalike events, an unrelated contract uses the same selector, a creator uses a splitter address as a transfer recipient before a separate sale, and a transaction mixes fee/personal sources. Do not blanket-whitelist a creator, operator or splitter's entire transaction.

BasedBot/indexer outreach and adoption remain operator tasks; this build sends no messages externally and cannot guarantee chart labels.

## Executed receipt witness and conservative reference

See RELEASE_A_AUDIT.md and fixtures/index10-{receipt,transaction,context}.json. The historical Portal binding and actual receipt establish the splitter-funded token sale despite the creator being the outer sender. The read-only reference in tools/keeper/service/attribution.mjs classifies individual evidenced V4 token-selling netting swaps; four regressions cover the real incident, lookalike/missing evidence, mixed/personal-funded swaps left unclassified, and claim-only withdrawal. It is not integrated into the public trade feed and cannot replace trace attribution for unsupported/ambiguous flows. Neither an operator address nor a whole transaction receives a blanket exemption. Public trace calls were unavailable during this audit; external integration remains a handoff item.
