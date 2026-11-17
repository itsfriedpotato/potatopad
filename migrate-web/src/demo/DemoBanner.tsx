/**
 * The demo's banner (M1.9, EE2), on every screen: DEMO, a local copy of Arc, no real funds. It also holds the account picker and the
 * links to the other demo scenarios. Never part of a production build (vite.config.ts, demoGuard).
 */
import { DEMO_MARKER } from "./marker";
import { chooseAccount, demoAccounts, demoScenarios, type DemoStatus } from "./wallet";

export function DemoBanner({ status, env }: { status: DemoStatus; env: Record<string, string | undefined> }) {
  const accounts = demoAccounts(env);
  const scenarios = demoScenarios(env);
  const here = env.VITE_DEMO_SCENARIO ?? "";
  return (
    <div className="demo-banner" role="alert" data-testid="demo-banner" data-demo={DEMO_MARKER}>
      <p className="demo-banner-title">DEMO · a local copy of Arc · no real funds</p>
      <p className="demo-banner-text">
        Everything here runs on a private fork of Arc on this computer. Nothing is sent to the real chain, no wallet or key is used, and no
        token here is worth anything. Transactions are sent from the account you pick, by impersonation on the fork.
      </p>
      {status.ok ? (
        <div className="demo-controls">
          <label>
            Act as
            <select value={status.account.address} onChange={(e) => chooseAccount(e.target.value)} data-testid="demo-account">
              {accounts.map((a) => (
                <option key={a.address} value={a.address}>
                  {a.label} ({a.address.slice(0, 6)}…{a.address.slice(-4)})
                </option>
              ))}
            </select>
          </label>
          <nav className="demo-scenarios" aria-label="Demo scenarios">
            {scenarios.map((s) => (
              <a key={s.name} href={s.url} className={s.name === here ? "current" : undefined} title={s.note}>
                {s.phase}
              </a>
            ))}
          </nav>
        </div>
      ) : (
        <p className="demo-banner-text" data-testid="demo-refused">
          {status.reason}
        </p>
      )}
    </div>
  );
}
