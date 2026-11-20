# Argus Migrate demo

`npm run demo` runs the holder and team page against a **local copy of Arc** on your own Mac, with migrations in every interesting state, so you can click through the whole thing before launch day. **No real funds, no wallet and no key are involved.** Every screen carries a large yellow DEMO banner.

Ruling EE2 (M, 2026-11-17): Potato runs the tools and the Safe on launch day, and the KAIRO team tries the demo after him. A try before launch happens on a local fork like this one, never with real funds.

## What it does

One command:

1. Forks Arc at a recent block (the head less 5) with Circle's `arc-anvil`, behind the tools' read-only relay. Your Arc endpoint is only ever read from, never sent to.
2. Deploys ArgusMigration **through the real deploy script's chain-5042 path** (`contracts-migrate/script/DeployArgusMigration.s.sol`, via `tools/migrate-checks/scripts/deploy-script.ts`), with the pinned Portal 9 Portal and the pinned owner Safe. The broadcast goes to the local fork only.
3. Builds four migrations, each with real KAIRO, its real pool, the live Portal 9 line and the real owner Safe. The Safe's steps run through its real `execTransaction`, its owners approving by impersonation:
   - **Open**: deposits open for 14 days; holder 2 has deposited a quarter of its balance.
   - **Withdrawn**: the Safe has taken the deposits; no new token yet.
   - **Claiming**: the Safe sold, uploaded the balance checkpoint at the sale's block (HH3), launched the new token on Portal 9 with all of the sale's USDC (the demo's migration fee is 0, the baseline, `VITE_FEE_BPS` unset; HH2 lets a migration set 0 to 5%) and deposited it. Holders 1 and 2 deposited on time; holder 3 didn't, held through the sale, and can late-claim up to its snapshot balance.
   - **Past burnAt**: the 90-day claim window (the Arc pin; every scenario uses the pinned windows, M1.10 R9-08) is over, and nobody has burned yet.
4. Serves the page once per migration, with a demo wallet that lets you act as one of four real KAIRO snapshot holders, the owner Safe, or a stranger who isn't in the snapshot. Sends go to the local fork by impersonation.

It reuses the e2e suite's own code (`e2e/fork-kit.ts`, `e2e/fixture.ts`, `e2e/servers.ts`), so the demo and the tests can't drift apart.

## Run it

Machine: your Mac. It needs Node 24 or later, Foundry's `forge`, Circle's `arc-anvil` (`~/.arc-foundry/v0.8.0-2/bin/arc-anvil`, or set `ARC_ANVIL`), an Arc RPC endpoint that serves historical transactions and receipts, and the contract built once (`cd contracts-migrate && forge build`).

```
cd ~/path/to/ArgusPad/migrate-web
npm ci
export ARC_RPC_URL='<your Arc RPC endpoint>'   # read-only; never written to any file
npm run demo
```

It takes a few minutes: it scans recent KAIRO transfers for real holders, deploys four migrations and runs four sales and four Portal 9 launches on the fork. When it prints

```
DEMO READY. A local copy of Arc, no real funds. Open:
  Past burnAt  http://127.0.0.1:…
  Claiming     http://127.0.0.1:…
  Withdrawn    http://127.0.0.1:…
  Open         http://127.0.0.1:…
```

open any of the URLs. The banner links to the others. **Ctrl-C stops the fork and every page.** Nothing persists: the next run starts fresh.

## What to click through

Pick an account in the banner's **Act as** list. The page reloads as that account; click **Connect wallet**.

**Open**
1. As **holder 1**: your snapshot balance shows. Type an amount and click **Approve exactly and deposit**. The page approves exactly that amount (never unlimited), then deposits. Your deposit appears under Deposited.
2. Try more than your snapshot balance: the button stays off.
3. As **holder 2**: the deposit already made shows; you can top it up to your snapshot balance.
4. As **the stranger**: "Not eligible", and no deposit is offered.
5. Read **What to know**: every warning the PRD says a holder must see.

**Withdrawn**
- As holder 4: the page says the Safe has the deposits and claims open when it deposits the new token. Nothing to click.

**Claiming**
1. As **holder 1 or 2**: **Claim my new tokens**. The new-token balance appears.
2. As **holder 3** (in the snapshot, never deposited): **Late deposit and claim**. Type an amount, **Get a quote**, read it (the sale, the buy tax, the 25% penalty, the minimums, the share of the on-time rate), then **Approve exactly, re-quote, and send**.
3. As anyone: **Burn what's left** says nothing can be burned yet, and no burn is offered.
4. The burn warning shows when 14 days or fewer are left. This demo's Claiming migration has 90 days, so it doesn't show here.

**Past burnAt**
- As **anyone**, the stranger included: **Burn what's left** sends `burnAll()`. Everything left in the migration goes to the burn address, and the phase becomes Burned. Nobody receives anything.

**Team view**: add `/team` to any URL. It shows every immutable, the phase, the owner Safe (threshold, owners, the two modules), the source pool and the runbook as a checklist, with the next CLI command. It has no wallet and builds nothing.

## For the KAIRO team

Potato runs `npm run demo` and shares his screen, or you run it yourself with the steps above (an Arc endpoint is needed). Try the Open and Claiming pages as a holder, and the late claim as holder 3: that is what your holders will see. The numbers are not launch-day numbers. The late-claim range and the carry-over say "DEMO TEXT" because on launch day they come from `npm run rehearse:live`.

## What the demo is not

- **Not the real chain.** The fork starts as a copy of Arc at one block, then runs on its own. Prices, balances and dates are the fork's.
- **Not a real wallet.** The demo wallet signs nothing; the fork accepts sends from any address (`arc-anvil --auto-impersonate`). On the real page, the holder's own wallet signs.
- **Never in production.** The demo wallet and the banner live in `src/demo/`. A production build (`npm run build`) refuses any module from there, any output carrying the demo marker, and any `--mode demo` build (`vite.config.ts`, `demoGuard`); `src/demo.prod.test.ts` proves all three. The demo wallet also refuses any RPC that isn't a loopback address answered by anvil.
- **Not the operator flow.** The Safe's steps here are scripted. On launch day Potato runs them with the tools, as PRD v1.9 section 5 and the hand-off describe.
