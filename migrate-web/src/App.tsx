import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { createClient, http } from "viem";
import { createConfig, WagmiProvider } from "wagmi";
import { injected } from "wagmi/connectors";
import { buildEnv, readConfig, readMigrations, type PageConfig } from "./config";
import { useWallet, WalletProvider } from "./hooks/useWallet";
import type { MigrationEntry } from "./lib/migrations";
import { arcChain, readClient } from "./lib/arc";
import { onRouteChange, parseRoute } from "./lib/route";
import { Shell } from "./ui/Shell";
import { addressUrl, explorerUrl } from "./ui/site";
import { WalletButton } from "./ui/WalletButton";
import { Holder } from "./views/Holder";
import { Start } from "./views/Start";
import { Team } from "./views/Team";

const queryClient = new QueryClient();

function load(): { config: PageConfig; migrations: MigrationEntry[] } | { error: string } {
  try {
    const env = buildEnv();
    const config = readConfig(env);
    // The list of migrations is checked with the rest of the settings: a bad entry stops the page with a reason, like any bad setting.
    return { config, migrations: readMigrations(env, config) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/** The header's wallet button, wired to v1's single injected wallet (hooks/useWallet.tsx). */
function HeaderWallet() {
  const w = useWallet();
  const explorer = useMemo(() => explorerUrl(buildEnv()), []);
  return (
    <WalletButton
      state={w.address ? { kind: "connected", address: w.address, wrongNetwork: w.wrongNetwork } : { kind: "disconnected", connecting: w.connecting, wrongNetwork: w.wrongNetwork }}
      onConnect={w.connect}
      onDisconnect={w.disconnect}
      explorerHref={w.address ? addressUrl(explorer, w.address) : null}
    />
  );
}

export function App() {
  const loaded = useMemo(load, []);
  const setup = useMemo(() => {
    if ("error" in loaded) return null;
    const chain = arcChain(loaded.config.rpcUrl);
    // The injected wallet only: no WalletConnect relay, no SDK that calls home (PRD v1.9 §9.1).
    const wagmi = createConfig({ chains: [chain], connectors: [injected({ shimDisconnect: false })], client: ({ chain: c }) => createClient({ chain: c, transport: http(loaded.config.rpcUrl), ccipRead: false }), multiInjectedProviderDiscovery: false });
    return { chain, wagmi, read: readClient(loaded.config.rpcUrl) };
  }, [loaded]);
  // The path picks the screen: the start screen, one configured migration, or the team view (lib/route.ts).
  const [path, setPath] = useState(() => window.location.pathname);
  useEffect(() => onRouteChange(() => setPath(window.location.pathname)), []);

  if ("error" in loaded || !setup) {
    return (
      <Shell>
        <main className="page column">
          <p className="refused">This page was built without a valid configuration: {"error" in loaded ? loaded.error : ""}</p>
        </main>
      </Shell>
    );
  }
  const route = parseRoute(path, loaded.migrations);
  return (
    <WagmiProvider config={setup.wagmi}>
      <QueryClientProvider client={queryClient}>
        {route.kind === "team" ? (
          // The team view keeps v1's layout and has no button at all: the frame is drawn without the wallet button, and nothing links here.
          <Shell>
            <div className="v1">
              <Team config={loaded.config} read={setup.read} />
            </div>
          </Shell>
        ) : (
          <WalletProvider>
            <Shell wallet={<HeaderWallet />}>
              {route.kind === "migration" ? <Holder key={route.entry.address} config={loaded.config} read={setup.read} chain={setup.chain} entry={route.entry} /> : <Start read={setup.read} migrations={loaded.migrations} />}
            </Shell>
          </WalletProvider>
        )}
      </QueryClientProvider>
    </WagmiProvider>
  );
}
