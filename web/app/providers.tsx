"use client";

import "@rainbow-me/rainbowkit/styles.css";

import { RainbowKitProvider, lightTheme } from "@rainbow-me/rainbowkit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { WagmiProvider } from "wagmi";
import { wagmiConfig } from "@/lib/wagmi";

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { refetchOnWindowFocus: false, staleTime: 5_000 },
        },
      }),
  );

  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider
          // The wallet modal is RainbowKit's own chrome, so it does not pick up
          // the Tailwind theme. It was darkTheme with a near-black page behind
          // it; on a white page that renders a black slab over the site. The
          // accent is the Argus violet, and its foreground is white because the
          // accent is a FILL here, and body grey on plum is unreadable.
          theme={lightTheme({
            accentColor: "#664C88",
            accentColorForeground: "#FFFFFF",
            borderRadius: "small",
          })}
        >
          {children}
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
