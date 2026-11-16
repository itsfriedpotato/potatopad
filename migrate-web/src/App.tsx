import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useMemo } from "react";
import { createClient, http } from "viem";
import { createConfig, WagmiProvider } from "wagmi";
import { injected } from "wagmi/connectors";
import { readConfig, type PageConfig } from "./config";
import { arcChain, readClient } from "./lib/arc";
import { Holder } from "./views/Holder";
import { Team } from "./views/Team";

const queryClient = new QueryClient();

function load(): { config: PageConfig } | { error: string } {
  try {
    return { config: readConfig(import.meta.env as unknown as Record<string, string | undefined>) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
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
  if ("error" in loaded || !setup) return <main><p className="refused">This page was built without a valid configuration: {"error" in loaded ? loaded.error : ""}</p></main>;
  const team = window.location.pathname.replace(/\/+$/, "") === "/team";
  return (
    <WagmiProvider config={setup.wagmi}>
      <QueryClientProvider client={queryClient}>
        {team ? <Team config={loaded.config} read={setup.read} /> : <Holder config={loaded.config} read={setup.read} chain={setup.chain} />}
      </QueryClientProvider>
    </WagmiProvider>
  );
}
