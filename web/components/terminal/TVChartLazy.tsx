"use client";

import dynamic from "next/dynamic";
import type { TVChartProps } from "./TVChart";

/**
 * SSR-safe wrapper for TVChart. The TradingView widget touches `window` on
 * import, so it must load client-side only. The pool page imports THIS.
 */
const TVChart = dynamic(() => import("./TVChart"), {
  ssr: false,
  loading: () => (
    <div className="flex h-[414px] w-full items-center justify-center rounded-xl border border-[#2a2119] bg-[#0C0A09] text-[11px] text-[#57534E] sm:h-[561px]">
      loading chart…
    </div>
  ),
});

export default function TVChartLazy(props: TVChartProps) {
  return <TVChart {...props} />;
}
