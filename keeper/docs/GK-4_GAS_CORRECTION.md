# Gas refund and access-list correction

Measured populations: GK3 recorded 3,323 of 179,386 deployed P6/P7 launches at block 24,482,332. One real collect entry point on a local fork failed at the old 120% gas limit and succeeded at 150%; the old failure was not saved as a receipt fixture. `GK-4_FORK_EVIDENCE.json` preserves the successful real collect fork receipt. The refund mechanism proof uses 20 synthetic storage slots and zero deployed contracts; it proves the mechanism, not deployed coverage.

`eth_createAccessList.gasUsed` is insufficient as a legacy transaction limit: refunds reduce reported gas and the generated access list changes cold-access costs. The new bound is:

`ceil(netGas * 5 / 4) + 200 * (accessListAddressCount + storageKeyCount)`

The configured execution margin is applied to this bound, rounding up. Access list addresses and keys must be valid 20-/32-byte hex values. Duplicate and unused entries are counted: they can make this bound larger, never reduce it. No list or malformed data refuses the plan.

Primary sources: [EIP-3529](https://eips.ethereum.org/EIPS/eip-3529) limits refunds to gross gas / 5. [EIP-2930](https://eips.ethereum.org/EIPS/eip-2930) charges 2,400 per address and 1,900 per storage key, including duplicates. [EIP-2929](https://eips.ethereum.org/EIPS/eip-2929) specifies cold account/storage costs of 2,600/2,100. The 200 correction per entry bounds the increased charge after removing each warm entry from the otherwise same execution, including cold SSTORE storage access. Already-warm or unaccessed entries need less and are deliberately overcounted.

This arithmetic assumes the same execution path; gasleft-dependent branches can change it. The planner therefore performs another legacy `eth_call` with the final gas and value before signing. Replacements also recheck their actual selected gas. Portal 9 reserves its configured ceiling before this call and retains its separate exact-gas semantic log simulation. An outer call's success cannot prove every failure-tolerant inner operation; receipt event proofs remain mandatory and unproved targets requeue. Mainnet chain-specific semantic/fork acceptance remains separate from the synthetic proof.

Local unforked Anvil proof, chain 31337 (`scripts/gk4-refund.ts`): 20 SSTORE clears have gross legacy cost 121,120 gas and receipt net 96,896. The access-list simulation reports 95,616. Old 120% limit 114,740 fails; old 150% limit 143,424 succeeds; corrected bound with the original 120% margin yields 148,464 and succeeds. No default margin was raised.

`test/gas-refund.test.ts` covers refund rounding, all address/key counts, duplicate and nonexistent entries, malformed lists, exact-limit refusal, corrected ceiling, native value and reserved balance floor, and Portal 9's explicit gas floor. `test/journal.test.ts`, `test/p9.test.ts`, `test/p9-actions.test.ts` and sender regressions preserve replacement, funding and semantic behavior. Full keeper suite: 187/187; typecheck passes. No dependencies added.
