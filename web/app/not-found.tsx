import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex h-full min-h-[60vh] flex-col items-center justify-center px-6 text-center">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/404-potato.png"
        alt="A lost, teary potato wandering an empty dirt field with a crumpled map"
        width={280}
        height={280}
        className="h-auto w-56 max-w-full rounded-2xl border border-white/[0.08] shadow-2xl sm:w-72"
      />
      <p className="mt-8 font-mono text-5xl font-bold text-amber-500">404</p>
      <h1 className="mt-4 text-lg font-bold text-neutral-100">This patch is empty</h1>
      <p className="mt-2 max-w-md text-sm text-neutral-400">
        This little spud wandered off the map. The page you&apos;re looking for isn&apos;t
        here, so let&apos;s head back to the field.
      </p>
      <Link href="/" className="btn-primary mt-6">
        Back to Discover
      </Link>
    </div>
  );
}
