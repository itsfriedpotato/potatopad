# GK15 rehearsal preparation

The previous R18 runner no longer matched the audited deployment gates: its stand-in Safe lacked the required proxy bytecode/creation proof, its config omitted safeChecks/hotKeys and the new desk settings, and its canary bundle invocation omitted the required expected Safe nonce.

The runner now creates a canonical Safe1.4.1 proxy through the configured canonical factory, with two local impersonated owners and threshold2. The existing safe_creation.py verifier checks the actual creation transaction. All privileged calls run through real Safe.execTransaction with two explicit approveHash calls and ordered v1 approved-hash signatures. Matching indexed ExecutionSuccess and exactly-one nonce advance are required. Expected nonce is saved in a rehearsal sidecar and a mismatch refuses; it is not inferred from arbitrary current state. Mainnet configuration remains untouched. Safe and vault addresses in the local template are zero until their actual local creation is recorded.

The helper accepts only explicit HTTP127.0.0.1:port URLs, refuses redirects, and checks Anvil client identity plus chain5042 before every transaction. No private keys are read. The keeper config names public Anvil account0 for the future production-keeper driver. Local MockLockVault and Arc-native-USDC stand-in limitations remain explicit.

Two runtime fixtures were read at Arc block23,925,960: Safe1.4.1 factory3,054bytes and singleton23,579bytes. Both keccak256 hashes match the committed canonical safeChecks values. They are injected into a disposable local EVM for helper tests; this is not a claim that a complete fork rehearsal ran. The test creates a real proxy, verifies its creation with the existing audit verifier, performs two approvals and one real Safe transaction, and rejects stale nonce and non-loopback URLs. Two tests pass; shell syntax and Python compilation pass. No Forge campaign was started while IA-V-C2 owns that lane.

Remaining: two independent reviews, the complete fork rehearsal, production-keeper canary driver, and all seven launches/required duties. No public-chain transaction or deployment occurred. The historical mainnet measurements and local rehearsal configuration must be remeasured/reviewed before any production use.

Primary Safe interface reference: https://github.com/safe-global/safe-smart-account/blob/v1.4.1/contracts/Safe.sol . ExecutionSuccess and ExecutionFailure index the Safe transaction hash.
