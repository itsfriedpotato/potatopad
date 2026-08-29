"use client";

import {useEffect, useState} from "react";

/// How long ago the index was generated, in words.
///
/// Client-side on purpose. The page is served from a cached render, so a
/// server-computed "2 hours ago" would itself be as stale as the cache and could
/// sit there reading "2 hours ago" all day. Computing it in the browser against
/// the reader's own clock is the only version that stays true.
///
/// Renders nothing until mounted, so the server and first client render agree
/// and React does not report a hydration mismatch.
export function IndexAge({iso}: {iso: string}) {
  const [text, setText] = useState<string | null>(null);

  useEffect(() => {
    const tick = () => {
      const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
      if (!Number.isFinite(mins) || mins < 0) return setText(null);
      if (mins < 1) return setText("just now");
      if (mins < 60) return setText(`${mins}m ago`);
      const hours = Math.floor(mins / 60);
      if (hours < 24) return setText(`${hours}h ago`);
      return setText(`${Math.floor(hours / 24)}d ago`);
    };
    tick();
    const t = setInterval(tick, 60_000);
    return () => clearInterval(t);
  }, [iso]);

  if (!text) return null;
  // Stale enough to be worth flagging rather than just stating. The index only
  // changes when it is regenerated, so age is the reader's only signal that a
  // number might have moved since.
  const old = Date.now() - new Date(iso).getTime() > 24 * 3_600_000;
  return (
    <span className={old ? "text-loss" : undefined} title={new Date(iso).toLocaleString()}>
      indexed {text}
      {old ? " - stale" : ""}
    </span>
  );
}
