export function ProgressBar({
  bps,
  label,
  className = "",
}: {
  /** curve progress in basis points (0–10000) */
  bps: bigint;
  /** optional percentage label rendered at the end of the track */
  label?: string;
  className?: string;
}) {
  const pct = Math.min(100, Number(bps) / 100);
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <div
        className="h-2 w-full overflow-hidden rounded-full bg-[#F4F6F8] ring-1 ring-inset ring-[#D5E0E7]"
        role="progressbar"
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        {/* Gold is a fill, never text. The percentage beside it is ink. */}
        <div
          className="h-full rounded-full bg-[#E9A13F] transition-[width] duration-500"
          style={{ width: `${pct}%` }}
        />
      </div>
      {label && (
        <span className="shrink-0 text-[11px] font-medium tabular-nums text-[#1B3158]">{label}</span>
      )}
    </div>
  );
}
