# Release B: proposed new-revision contract specification

Status: design for Potato review. No legacy contract edits, deployed permissions changed, or economics approved by this document. Suggested family name `FeeProcessingVNext` until revision registration is agreed. The user has authorized development; the PRD separately asks for review of accounting and availability choices before implementing the new contract family.

## Reachability at the baseline

| Root | Downstream operations | New boundary |
|---|---|---|
| Locker `collect()` | Position fee collection, token forwarding | Keep permissionless, test absence of swap callbacks |
| Splitter7 `distribute()` | `_readPool` → `_net` → `_swap` → PoolManager.unlock → unlockCallback → PoolManager.swap; then `_allocate`, `_deliverPrincipal` | New `allocateWithoutConversion` must revert `ConversionRequired` before a required netting swap; authorized `process` performs bounded netting/allocation |
| Splitter7 `convert(amount,minOut)` | converter route and queue accounting | Existing keeper check is necessary but insufficient; retain shared-route budget and add independent price/freshness guard |
| Splitter7 `unlockCallback` | PoolManager.swap and settlement | Only PoolManager, only the active internal processing context; no user-selected pool/callback data |
| `_fundTracker` → tracker.syncDeposit | External tracker behavior is version/reward-mode dependent | Admit only reviewed no-swap sync adapters to no-swap allocation; conversion-capable modes defer to authorized processing |
| `_deliverPrincipal` | Liquidity add via fixed locker/position paths | Prove no indirect market swap; preserve pending principal on failed add |
| `claim(account)` | Credited quote/token/USDC payout | Keep permissionless claim-for, fixed beneficiary, checks-effects-interactions, independent of processing pause |
| `releaseStale()` | Reclassifies queued payout assets/holder destination | Explicit product decision below; not an outage bypass for swaps |

The old forwarder only exposes conversion. A new forwarder must support bounded `process(splitter)` and enforce Safe-managed operator keys, pause, verified splitter registration, and exclusion of the launch creator as its processing operator. Old forwarder and old splitters remain unchanged. Registry/factory must instantiate the new splitter and the matching forwarder as an inseparable revision.

## Accounting requirements

Carry forward the reviewed splitter7 calculations rather than implement a second percentage model. Keep every asset's on-contract balance partitioned into credited liabilities, pending LP principal, conversion queue and free fees. Netting may spend only free fees admitted to that processing call. Credited funds and carried LP principal do not enter its swap budget. Allocations divide realized post-netting value using the existing weights and rounding order; do not distribute a lone quote leg at the desired total-value percentage when the token leg requires netting.

No-swap allocation executes the same accounting calculation only when all downstream actions are demonstrably no-swap. Otherwise the entire operation reverts with `ConversionRequired` before allocating funds. Do not catch that refusal and continue with a different allocation ratio. Empty/dust operation semantics and rounding residue must be pinned against the existing suite.

Claim failures revert only that beneficiary's withdrawal; unrelated claims remain callable. Operators cannot pass beneficiaries, arbitrary calldata, approvals, allocation weights, or payout assets. Reserve transfers and rescue powers are excluded.

## Price and execution safety

Keep existing per-call depth/price-impact caps and cumulative per-launch windows. Enforce shared conversion route ceilings in the new forwarder, keyed by the actual pool. An immutable reviewed price guard must independently bound both netting directions and external quote conversion, with explicit freshness/depth limits and minimum output calculated from that guard. The operator may tighten but never loosen that minimum. Missing/stale/disagreeing prices produce visible deferral. A source/parameter specification is required before production constructor values are chosen; an arbitrary operator `minOut` is insufficient.

## Proposed outage policy for review

Keep queued funds in their intended payout mode when processing is paused/unavailable. Use independent operator keys and Safe rotation to recover. Already credited claims remain available. Remove automatic in-kind stale release from the new revision, because it can change payout assets and route holder shares into liquidity. This is a proposed change requiring acceptance, not a claim about old launches. Prolonged unavailable conversion can therefore postpone uncredited payouts; the UI must state this.

## Required implementation proof before Release B sign-off

- Unauthorized access through each root, callback, batch and external helper cannot swap.
- No-swap operation with a required conversion reverts without changing balances/credits.
- Legacy/new allocation comparison over creator/burn/dividend/liquidity mixes and both asset orientations.
- Conservation across fees, swaps, claims, failed transfers, LP additions, pending principal and rounding.
- Thin/manipulated/stale pools, shared-route exhaustion, emergency pause and key rotation.
- Real fork routes and malicious callback/recipient tests; deployed runtime size and factory revision/ABI checks.
- Independent review of the completed contract family before production launch routing.
