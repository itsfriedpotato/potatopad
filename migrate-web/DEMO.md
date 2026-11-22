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

Each URL opens on the start screen: one row for that migration, with its phase, the share deposited and the countdown. Pick an account in the banner's **Act as** list (the page reloads as that account), click **Connect wallet**, then click the row to open the migration's page. There is no amount field anywhere: the card states the amount and has one button.

**Open**
1. Before connecting: type any holder's address into **Or check any address** and click **Check**. That address's figure shows, with **Connect wallet to deposit**. Nothing is asked of a wallet.
2. As **holder 1**: the card says **You can deposit** and the figure is everything this wallet can deposit (the smaller of its balance and its unused snapshot balance). Click **Deposit all**. The line under the button names the step; the page approves exactly that amount (never unlimited), then deposits. The card becomes **Deposited**, with **View transaction**.
3. As **holder 2**: it has deposited before; if it holds more, the rest of its snapshot balance is offered the same way.
4. As **the stranger**: **Not in the snapshot**, and no button.
5. Under the card: the share deposited so far, **Details** (closed) and the **Questions**, one answer open at a time.

**Withdrawn**
- As holder 4: the badge says **Migrating**, there is no countdown, and the card says the claim opens here once available. Nothing to click.

**Claiming**
1. As **holder 1 or 2**: **You can claim**, the figure in the new token, the new contract's full address with a copy button, and **Claim**. The card becomes **Claimed**, with **Trade on Argus**.
2. As **holder 3** (in the snapshot, never deposited): the same screen and the same **Claim** button. The figure is fixed: the share of the depositors' rate for the old tokens it kept until the pool migrated. No amount to type, no quote to read.
3. There is no **Burn what's left** section while claims are open.
4. In the last 14 days the countdown turns red and one red line gives the burn date. This demo's Claiming migration has 90 days, so it doesn't show here.

**Past burnAt**
- The badge says **Ended**. As **anyone**, the stranger included: open the closed **Burn what's left** section, tick the box, and **Burn** sends `burnAll()`. Everything left in the migration goes to the burn address, and the section says everything left was burned. Nobody receives anything.

**Every screen without a fork**: `npx vite --mode demo`, then open `/gallery`. It draws each state of the design from fixtures (README, "The state gallery").

**Team view**: add `/team` to any URL. It shows every immutable, the phase, the owner Safe (threshold, owners, the two modules), the source pool and the runbook as a checklist, with the next CLI command. It has no wallet and builds nothing.

## For the KAIRO team

Potato runs `npm run demo` and shares his screen, or you run it yourself with the steps above (an Arc endpoint is needed). Try the Open and Claiming pages as a holder, and the claim as holder 3, who did not deposit: that is what your holders will see. The numbers are not launch-day numbers.

## What the demo is not

- **Not the real chain.** The fork starts as a copy of Arc at one block, then runs on its own. Prices, balances and dates are the fork's.
- **Not a real wallet.** The demo wallet signs nothing; the fork accepts sends from any address (`arc-anvil --auto-impersonate`). On the real page, the holder's own wallet signs.
- **Never in production.** The demo wallet and the banner live in `src/demo/`. A production build (`npm run build`) refuses any module from there, any output carrying the demo marker, and any `--mode demo` build (`vite.config.ts`, `demoGuard`); `src/demo.prod.test.ts` proves all three. The demo wallet also refuses any RPC that isn't a loopback address answered by anvil.
- **Not the operator flow.** The Safe's steps here are scripted. On launch day Potato runs them with the tools, as PRD v1.9 section 5 and the hand-off describe.
