// Instant route skeleton. Next renders this the moment a token link is clicked
// (a Suspense boundary), so navigation shows an immediate placeholder instead of
// a frozen click while the route and its data load. Mirrors the token page's own
// two-column layout so the swap to real content is seamless.
export default function TokenLoading() {
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      {/* LEFT: header, chart, stats, activity */}
      <div className="min-w-0 space-y-6 lg:col-span-2">
        <div className="card p-6">
          <div className="flex items-center gap-4">
            <div className="skeleton h-14 w-14 rounded-full" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="skeleton h-6 w-48 rounded" />
              <div className="skeleton h-4 w-64 rounded" />
            </div>
          </div>
        </div>
        <div className="card h-[360px] p-6 sm:h-[440px]">
          <div className="skeleton h-5 w-28 rounded" />
        </div>
        <div className="card grid grid-cols-3 divide-x divide-white/[0.08] p-0">
          {[0, 1, 2].map((i) => (
            <div key={i} className="space-y-2 px-4 py-3">
              <div className="skeleton h-3 w-16 rounded" />
              <div className="skeleton h-5 w-20 rounded" />
            </div>
          ))}
        </div>
        <div className="card h-72 p-6">
          <div className="skeleton h-5 w-24 rounded" />
        </div>
      </div>

      {/* RIGHT: trade + side cards */}
      <div className="space-y-6">
        <div className="card h-80 p-6">
          <div className="skeleton h-5 w-24 rounded" />
        </div>
        <div className="card h-40 p-6">
          <div className="skeleton h-5 w-24 rounded" />
        </div>
      </div>
    </div>
  );
}
