"use client";

import {useEffect} from "react";
import {useRouter} from "next/navigation";

/// Keeps a server-rendered page fresh, without turning it into a client page.
///
/// EXTRACTED FROM components/BoardControls.tsx, where this loop first appeared
/// inline. The token page needs the same behaviour and two copies of a polling
/// loop drift: one gets the visibility guard and the other does not, and the
/// difference only shows up as a bill.
///
/// `router.refresh()` rather than a fetch, and that is forced rather than
/// chosen. Both pages render their data on the SERVER - the board hands
/// already-rendered cards across as props, and the chart is an SVG built from
/// logs the browser never sees - so there is no client-side state to re-fetch
/// and patch. A refresh re-runs the server component and streams the new markup
/// in, which is the only mechanism that reaches either page's numbers.
///
/// CLIENT STATE SURVIVES IT. A refresh does not unmount, so a reader's filter,
/// sort, page, hover and scroll position are all where they were. That is what
/// makes a background refresh tolerable rather than infuriating, and it is also
/// why the chart's draw-on animation does not replay: React patches attributes
/// on the same elements, and a CSS animation does not restart when an attribute
/// changes.
///
/// PAUSED WHILE HIDDEN, and resumed with an IMMEDIATE refresh rather than
/// waiting out the interval. A background tab polling a metered `eth_call`
/// endpoint forever is a cost with no reader, and the tab someone has just
/// returned to is the one showing the stalest numbers - making them wait another
/// full interval is the wrong moment to be patient.
///
/// Renders nothing. It is mounted for its effect, which is why it is a component
/// rather than a hook: the pages that need it are server components and cannot
/// call hooks at all.
export function LiveRefresh({seconds = 20}: {seconds?: number}) {
  const router = useRouter();

  useEffect(() => {
    const ms = Math.max(5, seconds) * 1000;
    let timer: ReturnType<typeof setInterval> | undefined;

    const start = () => {
      if (timer === undefined) timer = setInterval(() => router.refresh(), ms);
    };
    const stop = () => {
      if (timer !== undefined) clearInterval(timer);
      timer = undefined;
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        router.refresh();
        start();
      } else {
        stop();
      }
    };

    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [router, seconds]);

  return null;
}
