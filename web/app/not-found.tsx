import Link from "next/link";

/**
 * 404. The old page carried potato art (/404-potato.png) on a dark card with a
 * heavy shadow. On white the shadow reads as grime and the art is off-brand, so
 * the page is textual now: a figure, a sentence, and the way back.
 */
export default function NotFound() {
  return (
    <div className="flex h-full min-h-[60vh] flex-col items-center justify-center px-6 text-center">
      <p className="font-display text-6xl font-light tracking-tight text-[color:var(--argus)]">
        404
      </p>
      <h1 className="mt-4 font-display text-lg font-medium text-neutral-100">
        Nothing at this address
      </h1>
      <p className="mt-2 max-w-md text-sm text-neutral-400">
        The page you are looking for is not here. It may have moved, or the link
        may be wrong.
      </p>
      <Link href="/" className="btn-primary mt-6">
        Back to Discover
      </Link>
    </div>
  );
}
