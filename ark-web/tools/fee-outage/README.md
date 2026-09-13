# Local claim outage regression

This harness bundles the actual `FeeClaimCard` and `FeeProcessingStatus`. It injects registry/position discovery and a connected disposable Anvil wallet. Splitter balances, simulation and the claim execute against the repository's real Splitter6 bytecode. Payout history is absent; the processing API returns HTTP503. It does not validate a browser-extension connection flow, hosted RPC, or a real deployment.

Run from the repository root after the existing Foundry test artifacts and web dependencies are built:

```sh
node contracts-ark/tools/keeper/service/browser-fixture.mjs
```

In a second terminal, from the same root:

```sh
node ark-web/tools/fee-outage/build.mjs
```

Open `http://127.0.0.1:3109`. Confirm “Processing status unavailable”, disabled “Request processing”, and an enabled “Claim what is waiting”. Click that claim once. The balance/claim control should disappear and a transaction link should appear. Do not open the explorer link: this is a local-chain transaction.

```sh
node contracts-ark/tools/keeper/service/verify-browser.mjs
```

The verifier requires exactly one `claim(address)` transaction to the fixture splitter and intended beneficiary, with zero remaining credit. Stop the fixture with Ctrl-C, which also stops its owned Anvil child. Ports3109/18568 and `/private/tmp/argus-fee-browser*` are dedicated test resources. No private user wallet is used. The fixture contains Anvil's public test key, which must never be funded on a public chain.

Regression reproduced before the fix: $90 credited was visible, but no usable withdrawal control existed without the historical payout prop; a legacy locker read instead produced “Claim balance unavailable”.

For the RPC-refusal case, restart the fixture with `--refuse-claim-simulation`, rebuild, reload and click Claim. An error must appear while the credit remains visible. Run the verifier with `--simulation-outage`; it requires no submitted transaction and the original90USDC credit. Both modern and legacy claim simulations are unavailable in this variant.
