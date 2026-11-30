# migrate-web: the Argus Migrate holder app, and the read-only team page

PRD v1.9 §9 (ruling DD5, M, 2026-11-15). A **reference implementation** for Potato to port into `arguspad`. This repo does not deploy it.

**M1.9 (rulings EE1 to EE4, M, 2026-11-17):** the page is an Argus-branded add-on that lives outside the Argus site and links back to it. Potato owns the subdomain, hosting, RPC, Safe, fee wallet and branding. The look is copied from the live Argus site for now (`src/theme/SOURCE.md`). `npm run demo` runs it on a local fork with no real funds (`DEMO.md`).

**The holder app (design of 2026-11-19, change register U1 to U25).** The look and the structure are the approved design's; the checks and the sends are v1's, unchanged (see "What the page checks" below). Three routes, no router library (`src/lib/route.ts`):

- **Start screen** (`/`): the title, the Live / Claim / Ended tabs with counts, and one row per configured migration: the token, its phase, what the connected wallet can do, the share deposited, the countdown and one button that opens the migration's page. Nothing on this screen sends. A migration the page can't verify is listed with the "Can't verify" badge, the ticker the build pins for it (`VITE_OLD_TOKEN_TICKER`) when there is one, and its own address in full (the build's setting, never shortened; it wraps on a phone), and nothing else. Under 1024 px a row keeps its countdown and button on a line of their own.
- **Migration page** (`/m/<migration address>`, matched without regard to letter case against the configured list; anything else falls back to `/`): one centred column. The old token's title, the phase badge and a countdown that ticks to the second from the chain's clock; three steps (Deposit, Migrate, Claim); the wallet's card with its one figure and one button; the share deposited so far (while deposits are open and while the pool migrates); Details (closed); Burn what's left (closed, only after claims close); and Questions. There is no amount field and no choice between kinds of claim: the page states the amount (`src/lib/view.ts`, one pure resolver over v1's gates) and offers one button. With no wallet connected, any address can be checked: it shows that address's figure and offers only Connect.
- **Team view** (`/team`), read-only, unchanged and not linked from the holder app: every immutable, phase and totals, the owner Safe (threshold, every owner's address, modules), the source pool, and the runbook (PRD §5) as a checklist read on chain, with the next CLI command. It has no wallet, builds no transaction and signs nothing. It reads the first configured migration.

**A static host must serve `index.html` for `/m/*` and `/team`** (a single-page fallback), or a reload on those paths is a 404.

## Run it

Machine: any machine with Node 24 or later. From the repo root:

```
cd migrate-web
npm run check:ages           # first (M1.10, R9-15): exits 1 if any package in package-lock.json is under 7 days old
npm ci
cp .env.example .env.local    # then fill it in; .env.local is never committed
npm run dev                   # http://127.0.0.1:5173 (Vite picks another port if that one is taken)
npm run check:ages           # again, right before every build
npm run build                 # typecheck, then a static build in dist/
shasum -a 256 dist/index.html dist/assets/*   # R10-12: publish these hashes, with the date and the commit, after every build
```

**Publish the build's hash after every build (R10-12).** Each build that is published gets one line in the hand-off's build log (handoff §9 item 14): the date (UTC), the commit (`git rev-parse HEAD`), and the `shasum -a 256` of `dist/index.html` and every file in `dist/assets/`. Anyone can then check that the page they load is that build. A rebuild during the windows (R9-18) is a new line, never an edit of the old one.

**Build tools at least 7 days old (M1.10, R9-15).** `npm run check:ages` (`scripts/check-ages.mjs`) reads each lockfile package's publish time from the npm registry's public metadata (what `npm view <pkg> time` prints) and exits 1 if any version was published less than 7 days ago, or has no publish time. It installs and runs nothing. Run it before `npm ci` and before every `npm run build`; if it refuses, pin the named package to the newest version at least 7 days old in `package.json` `"overrides"`, `npm install`, and run it again. M1.10 pinned `postcss` 8.5.32, `@rolldown/pluginutils` 1.1.0, `@jridgewell/resolve-uri` 3.1.2 and `rolldown` 1.2.19 that way.

Configuration is **build time only** (`.env.example` lists it): `VITE_ARC_RPC_URL`, `VITE_MIGRATION_ADDRESS`, `VITE_SNAPSHOT_URL` (where `proofs.json` is published, Q11), `VITE_MIGRATION_DEPLOY_TX` (runbook step 3's hash: required, because the runtime code alone can't prove the contract's storage), `VITE_LATE_RATE_TEXT` and `VITE_CARRY_OVER_TEXT` (HH5: the fixed late-claim rate, 75% of the on-time rate, and the carry-over, re-measured from `npm run rehearse:live` on launch day: required, with no default) with `VITE_LATE_RATE_MEASURED_AT` and `VITE_CARRY_OVER_MEASURED_AT` (M1.10, R9-18: when each was measured, in UTC, like `2026-12-01T14:00Z`; required, and shown next to the figure as "(measured 2026-12-01 14:00 UTC)"), `VITE_FEE_BPS` (M1.11, HH2: the migration fee in basis points, exactly the plan's `feeBps`, a whole number from 0 to 500; unset means 0, the baseline, as KAIRO launches; read by the tools' own `src/fee.ts` parser; after every build, `npm run check:fee -- --plan ../tools/migrate-checks/plan.json --fee-bps <the announced bps>` (in `migrate-web`) refuses a `dist/` whose fee isn't the plan's or the announcement's), and optionally `VITE_ALLOWED_MODULES` (the plan file's `allowedModules`, for the team view) and `VITE_ARGUS_SITE_URL` (the header's and footer's links to Argus, and "Trade on Argus": an https URL; the default is the live site, `https://argus.world`, which `arguspad.io` redirects to). No RPC or snapshot URL is written in any file. A missing or malformed value stops the page with the reason.

**Settings added with the holder app, all optional and all named keys (`PAGE_ENV_KEYS`):**

| Key | What it is | Unset |
|---|---|---|
| `VITE_MIGRATIONS_EXTRA` | Further migrations to list beside the one the three required keys name: a JSON list on one line of `{ "address", "deployTx", "snapshotUrl", "usdcMigrated"?, "ticker"? }`. Each entry is validated like the single keys (checksummed address, 32-byte hash, a snapshot location) and verified on chain on its own before anything of it is shown. A bad entry or a repeated address stops the page with the reason (`src/config.ts` `readMigrations`). | One migration, configured exactly as in v1. |
| `VITE_USDC_MIGRATED` | **Fallback only.** The USDC that migrated for the first migration, a plain decimal such as `22976.28`. The page reads this figure from the chain (see "The USDC migrated" below) and shows the chain's whenever it finds it, also where the two differ. The setting is shown while that read is on its way and when the chain does not show exactly one sale. It can stay unset. | The chain's figure. Without one, the Migrate step says "Migrated" and Details has no Migrated row. |
| `VITE_OLD_TOKEN_TICKER` | The old token's ticker for the first migration, without the "$", such as `KAIRO`: letters and digits only, at most 16, or the page stops (`src/lib/migrations.ts` `tickerFrom`). It is what the page calls a migration it has **not verified**: the title of the "Can't verify" screen (design state B13), that migration's row on the start screen, and the title while the first read is on its way, each with the logo of the old token the tools pin for Arc (`ARC_PINS.oldToken`: a bundled file or the monogram, never the token's on-chain `logo()`). Nothing of it is read from the migration contract or from the chain (`src/lib/pinned.ts`), so a forged contract can't choose its own name. A verified page still shows the symbol the pinned old token returns. | The page's title shows the migration's short address, as before. The start row shows the address in full either way. |
| `VITE_EXPLORER_URL` | The block explorer behind View transaction and the contract links. https only (loopback http for tests). Links a visitor clicks, never fetched. | The Argus site's own explorer. |
| `VITE_IMAGE_GATEWAY_URL` | One image gateway (https, a real host name) through which a token's own on-chain `logo()` is drawn when it is an `ipfs://` address. Used in `<img>` tags only, with no referrer. **A third network destination: see Network below.** | No remote image is ever drawn: an inline logo, a bundled file (`src/lib/logo.ts` `BUNDLED_LOGOS`) or the site's two-letter monogram. |

Only a KAIRO migration passes the tools' pins today (`ARC_PINS`: the old token, its pool and the quote token), so a second token needs a tools change first; the list code does not assume one token.

The eligible total and the holder count on the progress card are not in the contract: they are the sum and the number of the leaves of the verified snapshot file, the one rebuilt to the on-chain root.

**The USDC migrated ("Migrated 22,976.28 USDC"; owner ruling of 2026-11-22: read on chain).** ArgusMigration never holds or counts USDC: `withdrawDeposits` stores `withdrawnAmount` and logs `DepositsWithdrawn(to, amount)`, and `depositNewToken` stores the new tokens and the rate. The USDC is recorded only by the source pool's own `Swap` log of the Argus Safe's sale (runbook step 6), the log the tools hold the launch to (`tools/migrate-checks/src/own-launch.ts` `checkSale`, the `SALE_TX` check). The page reads that log with that same function (`src/lib/sale.ts`), once claims have opened, on the migration's own page:

- the verified migration's `DepositsWithdrawn` log, which must name the pinned Safe and exactly the stored `withdrawnAmount`;
- then exactly one `Swap` of the pinned `sourcePool`, after that log and before claims opened, that pays the Safe, takes in exactly `withdrawnAmount` of the old token and is paid for by the Safe itself (the old token's Transfer from the Safe to the pool right before it). The figure is that swap's USDC, in 6 decimals.

USDC sent to the Safe, a stranger's swap that names the Safe as receiver, or a copy of the exact amount paid for by someone else changes nothing: none of them is the pinned pool's log of a swap the Safe paid for. No sale, or more than one, and no chain figure is shown (the fallback above applies). Both shapes are read: the runbook's one Safe transaction (`bundle-sell`) and a withdrawal followed later by the sale.

Cost: one search per page load and migration, kept, never per tick (`src/hooks/useMigration.ts` `useMigrationExtras`, `{ sale: true }`; the start screen does not ask). A few block headers to find a block just after `claimStart` (the contract stores times, not block numbers), one `token0()`, one log query per 9,000 blocks walking back from there to the withdrawal (Arc's endpoints refuse wider ranges), one receipt per candidate (at most 4). At most 40 log queries: a withdrawal more than about two days of blocks before claims opened is not searched for, and the fallback applies. A read that fails is tried again a minute later, four times at most. **The configured RPC must answer `eth_getLogs` for a 9,000-block range with two addresses**, or the page falls back.

**Every `VITE_*` value is public (M1.10, R9-12).** Vite compiles them into the page's JavaScript, so anyone who loads the page can read them. **That includes the RPC endpoint and any key in its URL: `VITE_ARC_RPC_URL` must be a key made for this page, read-only, origin-restricted to the page's domain and rate-limited, never the operator's `ARC_RPC_URL` or a key that can do anything else.** The page reads only the keys it names (`src/config.ts` `PAGE_ENV_KEYS` and `buildEnv`), never `import.meta.env` whole, so no other `VITE_*` variable in the build's environment reaches `dist/`: `src/env.build.test.ts` builds with a dummy `VITE_UNUSED_SECRET` set and fails if it appears in any output file.

**The two re-measured texts are fixed at build time (R9-18).** The page can't re-measure them. Rebuild and republish it whenever either figure is re-measured, and at least once during the deposit window and again when claims open, with the new `*_MEASURED_AT`.

**Network:** the page talks to exactly two places, the RPC and the snapshot URL, unless `VITE_IMAGE_GATEWAY_URL` is set, which adds that one gateway for token logos (images only, drawn by the browser, never read by script). The explorer links, the footer's links and "Trade on Argus" are links a visitor clicks, never requests. HH3: the balance-check files are fetched from beside the snapshot's `proofs.json` (`checkpoint-0.json`, `checkpoint-1.json`, ...: one per root the migration has on chain, `src/lib/eligibility.ts`), so they are the same place. The link back to Argus is a link a visitor clicks, never a request. No analytics, no CDN (the Inter font and the Argus mark are bundled, `src/theme/`), no WalletConnect relay (wagmi's injected connector only), and viem's CCIP-read is off so a revert can't make it fetch a URL a contract names.

**Token logos (checked 2026-11-22):** each token's logo is looked up for that token's own address (`src/lib/logo.ts`). The new token: every token launched on Argus answers `logo()` with the `ipfs://` address of its launch image, and the Argus site's own token record (`GET <site>/api/tokens/<address>`, field `imageUrl`) is that same address on the site's gateway, so with `VITE_IMAGE_GATEWAY_URL` set the page draws the new token's own image with no extra request. The site's record itself is not read: that route sends no `Access-Control-Allow-Origin`, so a browser on another origin cannot read it, and reading it would add a network destination. If the new token's image is kept only in the site's record (no `logo()` on the token), it needs a bundled file like the old one. The old token: KAIRO (`0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA`) has no `logo()` or any other image getter on chain and no record on the site (the route answers 404 `TOKEN_NOT_FOUND`), so its logo can only be a bundled file: a square PNG or WebP (256 x 256 is plenty) saved as `src/theme/tokens/kairo.png`, imported in `src/lib/logo.ts` and added to `BUNDLED_LOGOS` under the lower-cased address `0x3ead4e80e9e5bc0e01682d7ee74c4881b040d3ea`. Until then the two-letter monogram is drawn.

## Tests

```
npm test            # unit tests (vitest): proof verification, the safety checks, every error's sentence, config, the runbook,
                    # the burnAll gate, and a real production build proving no demo code reaches it
npm run e2e         # Playwright against a local arc-anvil fork of Arc; needs ARC_RPC_URL in the shell and Google Chrome
npm run demo        # the demo (DEMO.md): a local fork, four migrations, the page with a demo wallet. Needs ARC_RPC_URL, forge, arc-anvil
MIGRATE_WEB_SHOTS_DIR=<folder> npm run gallery:shots   # the state gallery's pictures and its sideways-scroll check; needs only Google Chrome
```

**The state gallery (dev only).** `src/demo/gallery/` draws every screen of the design, and the states it does not draw, from fixtures: each fixture is the real input of the resolver (`src/lib/view.ts`) with the design's sample data, passed through the real page data (`src/lib/page-data.ts`) and the real views. It reads no chain and has no wallet. `/gallery` lists the states and `/gallery/<id>` shows one (B4, D1, ...), on the dev server in demo mode only: `npx vite --mode demo`, then open `/gallery`. `npm run gallery:shots` (`demo/shoot-gallery.ts`) opens each state in the installed Chrome at 1180 and at 390 px wide (real viewport overrides), writes `<state>-1180.png` and `<state>-390.png`, and fails if a tab is hidden, a card is not the state its fixture claims, the page is not dark, anything is wider than the viewport, or the console has an error. `src/demo/gallery/fixtures.test.ts` holds every state to a fixture and every fixture to its state. The gallery is guarded like the demo (below): `src/gallery.prod.test.ts` proves a build that reaches it fails and that the production build holds nothing of it.

The e2e suite starts `e2e/fixture.ts` (the fork and its helpers are `e2e/fork-kit.ts`, shared with the demo): arc-anvil (`~/.arc-foundry/v0.8.0-2/bin/arc-anvil`, or `ARC_ANVIL`) forked at block 31,489,000, reaching `ARC_RPC_URL` only through the tools' read-only relay (`tools/migrate-checks/scripts/arc-fork-node.ts`). On it, one ArgusMigration per state, each the build's own bytecode owned by the **pinned admin Safe** on the **live Portal 9 line**, with real KAIRO and its real pool. The Safe's calls go through its real `execTransaction` (`tools/migrate-checks/src/fork-sim.ts`: owners impersonated, `approveHash`, no key); the holders are real KAIRO holders found in recent Transfer logs, impersonated by the fork. The browser wallet is an injected EIP-1193 provider that sends to the fork (`e2e/helpers.ts`). No private key exists anywhere. One Vite dev server per state, on free ports, each built with loopback placeholders for the Argus site and the explorer so `shot()` can refuse any address off the machine (its one allowance is the footer's two social links). Every spec opens `/m/<address>` or `/` and reads the card's state id (`data-state`) and the figure's raw value (`data-raw`); the parity cases hold that figure to `late-quote`'s own function in raw units. Screenshots go to `docs/migrate/ui/`, or to `MIGRATE_WEB_SHOTS_DIR`.

On Windows the suite runs inside WSL: `scripts/e2e-wsl.sh` copies `migrate-web`, `contracts-migrate` and the three tools folders the suite imports to a Linux folder, installs there, installs Google Chrome once through Playwright, and runs `playwright test` with the arguments it is given. Its header has the one command and its settings. The holder spec's tests share one fork and run in file order; with no amount field a claim spends every old token its wallet holds, so the test that needs those tokens (the spent set-aside) sits before the claims.

## What the page checks before it offers anything (PRD §9.2)

| Check | Where | Shared module (imported, not copied) |
|---|---|---|
| The RPC is chain 5042, and so is the wallet | `src/lib/safety.ts` `chainProblem`; again before each send in `src/lib/send.ts`, and viem's `writeContract` asserts the chain | |
| The migration's runtime is the audited build | `src/lib/safety.ts` `verifyMigration` / `migrationPinProblem` | `tools/migrate-checks/src/migration-code.ts` `isPinnedMigration` |
| Its `portal()` is the pinned Portal, its `owner()` the pinned Safe, no pending owner | same | `tools/migrate-checks/src/migration-checks.ts` `ARC_PORTAL`, `ARC_OWNER_SAFE`, `portalPinProblem`, `safePinProblem` |
| Always (page audit round 1, M-1): the deployment's provenance from `VITE_MIGRATION_DEPLOY_TX`, every immutable against R-13's Arc pins, V3's bounds, and the live line's Safe | same | `migration-checks.ts` `migrationProblem` |
| The snapshot file's root, block, token and chain are the contract's; **the root rebuilt from every leaf in the file equals the on-chain `merkleRoot()`**, so a deleted or zeroed entry can't tell a holder "not in the snapshot" (page audit round 1, M-2); the wallet's leaf and proof verify against the on-chain root | `src/lib/safety.ts` `checkEligibility` | `tools/migrate-checks/src/open-check-lib.ts` `parseSnapshot`, `standardRoot`, `standardLeaf`, `proofVerifies` |
| Names and symbols are plain text: React text nodes only, controls and bidi overrides stripped | `src/lib/text.ts` `plainText` | |
| The migration is re-checked before every send | `src/hooks/useActions.ts` `useSend` (v1's, moved out of the view line for line) | |
| What a wallet is offered is decided by v1's gates, in one place: a hard verdict shows only the Stop card; Claim and Refund are decided first and need no file; a Deposit or a claim with proofs exists only where v1's `holderPanel` says `full` | `src/lib/view.ts` `resolveWalletView`, over `src/lib/gating.ts`, `src/views/panel.ts`, `src/lib/eligibility.ts`, `src/lib/late.ts` | |

Every send is simulated first against the configured RPC (`src/lib/send.ts`), so a revert is a sentence before the wallet is asked. A receipt that doesn't arrive in 3 minutes is reported as possibly still landing, with its hash, and every action locks until the page is reloaded, so nothing is sent twice.

**The configured RPC must serve historical transactions and receipts** (the page reads the migration's deployment transaction on every check; an endpoint that prunes them refuses every action). **The configured RPC is trusted.** A malicious endpoint could answer the pin checks, the pools and the root falsely. Use an endpoint the team controls.

**Approvals are exact.** Deposit and late claim each approve the old token for exactly the amount being sent, never unlimited (`approveExact`).

**The claim that needs proofs (HH5, HH6; on screen it is just "Claim").** A wallet with nothing left to claim from a deposit, old tokens in hand and a limit above what it has used is shown one fixed figure: the payout for `min(held, limit - (deposited + lateDeposited))` at the share of the depositors' rate read from `latePenaltyBps`, by the tools' own `latePayout`. No amount field, no swap, no price. The send (`src/hooks/useActions.ts` `runLateClaim`, v1's handler) checks the 60 second rule, the window and the allowance, asks for the exact approval, checks freshness again, takes `quoteLateClaim` at the head (`tools/migrate-checks/src/late-quote-lib.ts`, what the `late-quote` CLI runs) and sends only if that equals the figure shown. While the balance-check files load or the chain data is over 60 seconds old the card shows "Preparing your claim" with no figure and no button; a set-aside too small for the wallet's amount shows "Nothing to claim" with no button.

## Burn what's left (M1.9)

`burnAll()` (PRD R-8) is open to anyone once the claim window is over, takes no proof and pays nobody: every old and new token left in the migration goes to `0x…dEaD`. The page offers it to **any connected wallet**, whatever the snapshot says, in Claiming once the chain's clock reaches `burnAt` (`src/lib/gating.ts` `burnAllGate`). It is a closed section under Details, never the main action, and it does not exist on the page before `burnAt` (U20). Inside it the button waits for a tick, and the click handler checks the head's time again before sending. Like every send it is re-checked (`verifyMigration`) and simulated first. Under an owner-only warning it stays available, as claim and refund do, because it gives the owner nothing.

## The demo, and why it can't reach production

`npm run demo` (`DEMO.md`) serves the page through Vite's dev server in `demo` mode, which swaps the entry to `src/demo/main.tsx`: the production page, unchanged, under a DEMO banner, with a demo wallet that sends by impersonation to the local fork. The same entry serves the state gallery at `/gallery`, before any demo wallet exists. Everything demo lives in `src/demo/` and `demo/`.

`vite.config.ts` `demoGuard` fails any build that loads a module from `src/demo/`, `demo/` or `e2e/` (M1.10, R9-27), compared by real path and always lower-cased, on every file system (R9-31: a case-insensitive Linux mount would otherwise let `src/Demo/` through), any build whose output contains the demo marker (`src/demo/marker.ts`), and any `--mode demo` build. `src/demo.prod.test.ts` runs a real production build and checks it holds no demo code, then proves each refusal. (M1.10: 12 tests, none skipped on any platform; the case test serves the miscased path itself where the file system doesn't.) The production entry, `src/main.tsx`, never imports `src/demo/`. The demo wallet also refuses an RPC that isn't a loopback address answered by anvil.

## The sample-data preview

`npm run build:preview` (`vite build --mode preview`) writes `dist-preview/`: the state gallery as a site of its own, for showing every screen of the design before any migration exists. It is not the page and not a build of it. `/` is the walk-through: the app itself on sample data, with buttons that work (connect, deposit, migrate, claim, burn; `src/demo/preview/Flow.tsx`). A press changes the sample state the next screen is resolved from, and the strip moves the sample migration between its stages. Nothing is read from a chain and no wallet is asked. Its two screens have the app's addresses (`/` and `/m/<migration>`), so Back, a reload and the row's link in a new tab behave as in the app, and "Or check any address" answers for the sample holder. `/gallery` lists every state under the design's sections (Start screen, Deposits open, Migrating, Claims open, Cancelled, Ended, Phone, and the states the design does not draw), `/gallery/<id>` is one state as the full page, `/phone/<id>` is the same state in a 390 px frame, and Previous, Next and the arrow keys walk all of them. Every page carries the strip "Preview: sample data. Nothing here is live." and a robots noindex tag.

What keeps it harmless:
- Its entry is `src/demo/preview/main.tsx`: the gallery under the strip. Not the App, not the engine, no wallet connector, no demo wallet. Buttons draw and do nothing.
- No `VITE_*` value is compiled in (the preview build reads a prefix nothing sets), so no endpoint or setting can leak into it.
- `demoGuard` lets a preview build hold only `src/demo/gallery/`, `src/demo/preview/` and the marker, still refuses the demo wallet, the banner, `demo/` and `e2e/`, and fails a preview build whose output lacks the marker. Every other build refuses all of `src/demo/` as before, and `--mode demo` is still never built.
- `preview/server.mjs` (`npm run serve:preview`) serves the folder with `index.html` for every client route on `PORT`. It sends `X-Robots-Tag: noindex` and a policy that forbids the page any request (`connect-src 'none'`), and refuses a folder that is not the preview build.
- `Dockerfile.preview` builds and serves it. The context is the repo root (the page imports the tools' modules): `docker build -f migrate-web/Dockerfile.preview .`. It takes no build argument, no variable but `PORT`, and no secret.

`src/preview.build.test.ts` builds it and proves the above, and that the production build holds none of it. `src/demo/preview/routes.test.ts` holds the index to the gallery: every state once.

## Errors

Every revert the holder's calls can meet is decoded to a sentence (`src/lib/errors.ts`). Sources: all 51 custom errors in ArgusMigration's build ABI (a unit test fails if one lacks a sentence or a sentence is stale); Portal 9 at `da459cd1`, the code a late claim's buy runs through (`src/interfaces/IArgusV6TaxHook.sol`, `src/libraries/ArgusV6SwapCases.sol`, `ArgusV6SwapHandshake.sol`, `ArgusV6FeeMath.sol`, `src/ArgusV6Token.sol`); the Uniswap v4-core PoolManager errors a swap can raise, at the commit Portal 9 pins (`59d3ecf5`), with `WrappedError` unwrapped (round 8 T16: Arc USDC's `Error("Blocked address")` arrives inside it, `0x90bfb865`); OpenZeppelin v5's ERC-20 errors; and the string reverts of Uniswap V3 and Arc USDC. The hand-off pack's own error list is outside git, so this list is built from those sources; check it against the pack when porting.

## What the holder reads (design pages 49 to 51)

Every word on the holder app is in `src/lib/copy.ts`, and `src/lib/copy.test.ts` holds it to the design's copy table as literals. The ten always-open bullets of v1 are replaced by a Questions list per stage, one answer open at a time, with the migration's own dates, share and rate filled in (U18). Step 2 is "Migrate", the owner is "the Argus Safe", and no fee is shown anywhere on the holder app (U21, U22); `VITE_FEE_BPS`, the `argus-migrate-fee-bps` meta tag, `check:fee` and `/team`'s fee rows are unchanged. "What if the pool never migrates?" is listed only while the contract's phase is still Open, because nobody can cancel once the Argus Safe has taken the deposits. Within 14 days of `burnAt` the countdown is red and every Claim button has one red line with the burn date.

v1's panel, for reference (its sentences stay exported and tested in `src/lib/wording.ts`, and `/team` still shows the fee): it showed every item of §5 step 4: deposits are final but the Safe can cancel before withdrawing; no minimum; the carry-over; "you can deposit up to your snapshot balance" (W9's wording, and never the false "tokens bought after the snapshot can't be deposited"); non-depositors keep far less and a late claim pays market value minus the penalty; the migration fee, from `VITE_FEE_BPS` (HH2: exactly "No migration fee is taken from the USDC the sale recovers." at 0, never "Argus takes no fee", because the Portal's treasury share of the new token's 1% buy tax still goes to the treasury; the percentage above 0), with R9-29's other costs at every fee (the dev buy's 1% buy tax, with no dollar figure: R10-02 dropped the stale range, the seed, the launch fee); `/team` shows the fee and, at 0, no step-7 row and no step-7 command; HH3's "Keep your KAIRO in your snapshot wallet until the migration sale. Moving or selling it before then lowers what you can late-claim." (also on the deposit form); the 90-day burn; the custody window (AR-1); and the date `cancelStale` opens. AA4's range is in the same panel and beside every late quote. Within 14 days of `burnAt` a burn warning shows.

## Porting into arguspad: what must not change

1. **The verifications** in the table above, before any action and again before each send: the chain, the pinned code, the pinned Portal and Safe, no pending owner, **the deployment's provenance and immutables (`migrationProblem`, with the required deploy hash)**, **the whole file rebuilt to the on-chain root**, and the wallet's proof checked against the **on-chain** root (never the file's).
2. **The shared modules.** Import them from `tools/migrate-checks/src` (or vendor them byte for byte with a test that holds them equal); never re-implement the code pin, the Merkle leaf, or the late-claim math. `late-quote-lib.ts` is what `late-quote` runs, which is what the fork proofs hold to real swaps.
3. **Exact approvals.** Never `MaxUint256`, never an amount above what is being sent.
4. **`minOut` on every late claim**, from `quoteLateClaim` at the head, re-quoted right before sending, with a short deadline. Never send zero minimums.
5. **Reads through the configured RPC**, never through the wallet's provider, and no network destination beyond the RPC and the snapshot URL.
6. **Plain-text rendering** of anything a token contract returns.
7. **The fee from one setting (HH2).** The fee holders are shown comes only from `VITE_FEE_BPS`, parsed by `tools/migrate-checks/src/fee.ts`'s `feeBpsFromSetting` (unset is `DEFAULT_FEE_BPS`, 0), and no other file may hold a fee rate (`tools/migrate-checks/src/fee-consumers.test.ts` greps the page, the e2e kit and the tools). The build stamps it into `index.html` (`argus-migrate-fee-bps`), and `npm run check:fee -- --plan ../tools/migrate-checks/plan.json --fee-bps <the announced bps>` (in `migrate-web`) must pass after every build: it refuses a page whose fee isn't the plan's `feeBps` (`PAGE_FEE_NOT_PLAN`) or a plan whose fee isn't the announced one (`FEE_BPS_MISMATCH`). A port with another HTML pipeline must keep the `argus-migrate-fee-bps` meta tag, or the check refuses (`PAGE_FEE_NOT_STATED`).
8. **The 60 s freshness check, before the quote and again before the send (R10-14, R10-04).** `src/lib/late.ts` `staleDataSentence`: the RPC's head must be within 60 s of the device's clock, either way, before a late quote is shown, before the exact approval is asked for, and again on the head the deadline is taken from. A refusal names both causes (a slow RPC or a wrong device clock) and, once an approval has been mined, says it still stands. The deadline is never past `burnAt` (R10-32).
9. **The account re-read before every send (R10-14).** `src/lib/send.ts` (`send`, after the simulation) reads the wallet's account and chain again immediately before the wallet is asked, and sends nothing if either changed.
10. **The late claim's limit (HH3).** The page offers a late claim only up to `min(snapshot balance, every checkpoint amount) - (deposited + lateDeposited)`, from the checkpoint files held to the migration's on-chain eligibility roots by `tools/migrate-checks/src/eligibility.ts` (root rebuilt from every leaf, the wallet's proof verified against the on-chain root, never the file's), and sends one proof per root, in root order. With no root on chain yet, or while the files load, it offers nothing: the card shows "Preparing your claim" (U25; v1's sentence stays exported and pinned by its test).

Free to change: layout, styling, routing, the wallet connectors (if a connector adds network calls, list them), and copy, as long as every warning above is still shown. Do not port `src/demo/`: it is a local-fork tool, not part of the page.

## Layout

```
src/main.tsx          the production entry: the page inside the Argus frame
src/ui/Shell.tsx      the Argus frame: the "Argus Migrate" lockup, the wallet button, the site's footer; markup only
src/ui/               the wallet button, the small shared parts (badge, logo, countdown, steps, closed section), icons, links
src/styles/app.css    the holder app's styles, dark only; src/styles.css keeps v1's rules for /team
src/lib/view.ts       what one wallet sees: the design's state table as one pure function over v1's gates
src/lib/copy.ts       every word a holder reads; page-data.ts: badge, countdown, steps, progress, Details, Questions
src/lib/route.ts      the three routes; migrations.ts: the configured list
src/hooks/            the tick, the per-migration engine (v1's reads and checks), the wallet, the sends (v1's handlers)
src/views/            Start.tsx and Holder.tsx (containers), StartView, MigrationPage, WalletCard, Sections (props only)
src/theme/            the theme module (theme.css: colours, font, spacing), the bundled Inter font and Argus mark, SOURCE.md
src/demo/             demo only, never in a production build: the demo wallet, the DEMO banner, the demo entry, the state gallery
src/demo/preview/     the sample-data preview's entry, strip and index (npm run build:preview only)
preview/server.mjs    the preview's static server; Dockerfile.preview builds and serves it
demo/                 npm run demo: the demo's scenarios and launcher; shoot-gallery.ts: the gallery's pictures
src/config.ts         build-time config, validated
src/lib/arc.ts        chain 5042, the read client (CCIP-read off)
src/lib/safety.ts     the checks above
src/lib/reads.ts      one consistent read of the migration and the wallet
src/lib/send.ts       simulate, chain check, send, receipt
src/lib/errors.ts     revert decoding
src/views/Holder.tsx  one migration's page: the engine, the resolver and v1's send handlers
src/views/Team.tsx    the read-only team view and the runbook
e2e/                  the fork (fork-kit.ts), the fixture, the servers, the test wallet, the specs
```

## What the page keeps in the browser

Only the hashes of the transactions it sent, per migration and account (`localStorage`, `src/lib/sent.ts`), so "View transaction" is still there after a reload. A kept hash is a link to the explorer and nothing else: whether a deposit, claim or refund is shown as done is read from the chain every time. Clearing site data only removes the links.
