/**
 * Warm skeleton placeholders for the terminal's loading / refreshing states.
 * Uses a gentle pulse (reduced-motion users get a static warm tint).
 */

export function Sk({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded bg-[#241d16] motion-reduce:animate-none ${className}`} aria-hidden />;
}

/** Full screener-table skeleton shown while the pool list loads. */
export function ScreenerSkeleton() {
  return (
    <div className="overflow-hidden rounded-xl border border-[#2a2119]">
      {Array.from({ length: 12 }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 border-b border-[#221b14] px-4 py-3 last:border-b-0 sm:gap-4">
          <Sk className="h-5 w-5 shrink-0 rounded-full" />
          <Sk className="h-4 w-32" />
          <Sk className="ml-auto hidden h-4 w-14 sm:block" />
          <Sk className="hidden h-4 w-16 md:block" />
          <Sk className="h-4 w-16" />
          <Sk className="hidden h-4 w-12 lg:block" />
          <Sk className="h-6 w-11 shrink-0 rounded-md" />
        </div>
      ))}
    </div>
  );
}

/** Pool-page header skeleton (avatars + name + price) while the pool loads. */
export function PairHeaderSkeleton() {
  return (
    <div className="flex items-center gap-3">
      <div className="flex -space-x-2">
        <Sk className="h-6 w-6 rounded-full" />
        <Sk className="h-6 w-6 rounded-full" />
      </div>
      <Sk className="h-5 w-28" />
      <Sk className="h-5 w-10" />
      <Sk className="h-5 w-20" />
    </div>
  );
}
