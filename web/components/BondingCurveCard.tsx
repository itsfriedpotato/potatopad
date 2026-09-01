import { Sprout } from "lucide-react";
import { bpsToPercent } from "@/lib/format";
import { ProgressBar } from "@/components/ProgressBar";
import { SITE_VENUE_LABEL } from "@/lib/siteBrand";

/**
 * Standalone bonding-curve status card for curve tokens. Sits in the trade
 * sidebar under the widget: pre-bond the bar climbs toward 100%, and once bonded
 * it reads full / locked. A bonded curve is 100% by definition (bps 10000),
 * regardless of the live pool tick.
 */
export function BondingCurveCard({
  bonded,
  progressBps,
}: {
  /** True once the curve bonded (LP permanently locked). */
  bonded: boolean;
  /** Curve progress toward bond, 0–10000 bps (100% once bonded). */
  progressBps: bigint;
}) {
  const barBps = bonded ? 10_000n : progressBps;

  return (
    <div className="card p-4">
      <div className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#1B3158]">
          <Sprout className="h-3.5 w-3.5" />
          Bonding curve
        </span>
        <span className="text-[11px] font-medium text-[#41464C]">
          {bonded ? "🎓 Bonded · LP locked" : "🌱 Bonding"}
        </span>
      </div>
      <ProgressBar bps={barBps} label={bpsToPercent(barBps)} />
      <p className="mt-2 text-[11px] text-[#41464C]">
        {bonded
          ? `The curve filled and bonded. 100% of supply is a permanently locked ${SITE_VENUE_LABEL} position. Swap fees split 50/50 creator / treasury.`
          : `It trades on ${SITE_VENUE_LABEL} now; every buy walks the price up the curve. At 100% it bonds and the position stays locked forever.`}
      </p>
    </div>
  );
}
