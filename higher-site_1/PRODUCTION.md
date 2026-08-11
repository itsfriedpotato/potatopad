# higher.fm — what stands between here and production

Verified 2026-08-11 against the repo and Robinhood Chain mainnet, not from memory.

---

## 1. Blockers — shipping without these is broken, not just unpolished

### 1.1 The deployed pad is the OLD contract

Confirmed by calling the live pad at
`0x8665c5d0Dd48D2891Ed417c6B89EC044C08A5C5C`, not inferred from the deployment
file:

| call | returns | means |
|---|---|---|
| `poorTokenFactory()` | `0x999c3088…` | poor mode is in the deployed bytecode |
| `poorRegistry()` | `0x0f2E34b9…` | so is the reward/tier infrastructure |
| `maxWallet()` on `PTITEST` | `20000000e18` | a finite 2% cap, not the `type(uint256).max` the current factory writes |

So the deployed pad and token factory both predate the reward-mode, poor-mode
and max-wallet removals. The source is correct; the chain is not.

**Do:** redeploy with `deploy-higher.ts`. With no trade page there is no caller
for the buy-fee router, so `SKIP_FEE_ROUTER=1` is the honest invocation and
`feeRouter: ""` stays accurate (see 2.2). Then update **two** places:

| file | key |
|---|---|
| `contracts/deployments.higher.robinhoodMainnet.json` | `curvePad`, `locker`, `tokenFactory` |
| `higher-site_1/app/index.html` line ~722 | `CONFIG.C.higherPad` |

The site resolves `locker` from the pad at runtime, so `higherPad` is the only
address the frontend needs. It does still pin `CONFIG.C.WETH`
(`0x0Bd7D308…`) — unchanged by a redeploy, but not address-agnostic either.

**Then verify the empty states, which have never executed.** Every frontend
check so far ran against a pad with one launch. After redeploy `tokenCount()`
is 0 and these branches render for the first time:

- `/app#stats` → `coins launched: 0` and a `no launches yet` row, not an error
- `/app#rewards` (connected) → `you have not launched a coin yet`, not a hang

Launch one token, then re-run the creator-fee probe to close the loop.

### 1.2 Nothing ever calls `bond()`

`web/scripts/bond-keeper.mjs` line 21 hardcodes
`PAD = "0x00623884A6F2F2D07F805264D39b1c19e0F3194a"` — that is **potato.fm's**
pad, not this one. No process anywhere polls the higher.fm pad, and the site
never calls `bond()` either.

Consequence: a coin that trades through the ceiling stays flagged unbonded
forever. This is the same failure that shipped on potato.fm and had to be
retro-fixed; do not repeat it.

**Do:** parameterise the keeper's `PAD` (env var) and run one instance per pad,
or add the self-heal sweep the potato.fm fix used.

### 1.3 The site is a single static HTML file with no host

`higher-site_1/` is two hand-written HTML files served by a local python
server on port 8099. There is no build, no host, no domain, no CI.

**Do:** either point a host at the static files (fastest — it genuinely works
as-is) or do the Next.js port into `web/` you asked about. The static path can
ship today; the Next.js path is the right end state and is not started.

### 1.4 Token image upload is cross-origin and will fail

`CONFIG.UPLOAD` points at `https://potato.fm/api/upload`. From a higher.fm
origin that is a CORS request potato.fm does not currently allow. Launching
with a pasted image URL works; drag-and-drop does not.

**Do:** add the higher.fm origin to potato.fm's CORS allowlist (touches the
live site — your call), or stand up an upload route on higher.fm's own host.

---

## 2. Real gaps, not blockers

### 2.1 The 40-test behavioural suite does not run by default

`FORK_URL` is absent from `.env`, so every fork test **skips**:

```
curvepad.up.test.ts                6 pending
curvepad.up.adversarial.test.ts   14 pending
higherfeerouter.test.ts           13 pending
higherfeerouter.adversarial.test.ts 7 pending
```

A bare `npx hardhat test` runs 8 pure-unit tests and reports green. That is a
vacuous pass and it will hide a regression.

All 40 **do** pass against a live fork — verified, 32s:

```
FORK_URL=https://rpc.mainnet.chain.robinhood.com npx hardhat test
```

**Do:** put `FORK_URL` in `.env` so the default invocation is honest.

### 2.2 The 1% buy fee does not exist on chain

`"feeRouter": ""` — `HigherFeeRouter` was written, audited, and tested (20
tests) but never deployed.

This is currently harmless because higher.fm has **no trade page**: there is no
buy path for a router to sit in front of. Revenue today is the treasury's 50%
of LP swap fees through the locker, which works and is verified against the
live position.

**Decide:** if higher.fm stays launch-and-explore only, the router is dead code
and should be deleted rather than left half-wired. If a trade page is coming,
deploy the router and route buys through it.

### 2.3 Blockscout verification never exercised here

`verify-higher.ts` exists and the Blockscout standard-input path works on
potato.fm, but no higher.fm contract has been verified. An unverified pad is a
trust problem for a launchpad specifically.

**Do:** run `verify-higher.ts` after the redeploy.

### 2.4 Stale build artifacts for deleted contracts

`artifacts/contracts/` still holds `HigherPoorToken.sol`,
`HigherPoorTokenFactory.sol`, `HigherRewardToken.sol` — contracts whose source
was deleted. Harmless to runtime, but a verify or deploy script that globs
artifacts could pick up something that no longer exists.

**Do:** `npx hardhat clean && npx hardhat compile`.

---

## 3. Watch items

- **Fee tier is not guaranteed.** up.'s `swapFeeManager` can override any pool's
  fee up to 3% after launch. The pad proves 1% at construction; it cannot hold
  it. Nothing monitors `SetCustomFee`.
- **Gauge `unstakedFee`.** 33 of up.'s gauged pools carry a non-zero unstaked
  fee (default 10%). If a higher.fm pool gets gauged, LP fee accrual changes
  underneath the locker.
- **Contracts are unaudited** by anyone external. The launch form says so.

---

## 4. What is actually done

- Slipstream port, ABI-verified byte-for-byte against real production txs
- Curve pad, token, factory, locker — all four deployed once and traded
  successfully (buy + sell confirmed on `PTITEST`)
- Frontend: explore, launch, rewards (creator fees), stats (launchpad
  analytics) — all reading live chain + GeckoTerminal data, verified
- Creator fee accounting verified end to end against the live locker position
