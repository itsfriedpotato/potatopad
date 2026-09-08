import type {TokenSocials} from "@/lib/tokenSocials";

/// 🔴 EVERY VALUE HERE WAS TYPED BY A STRANGER AND IS ABOUT TO BECOME AN `href`.
///
/// The socials ride the launch event exactly as the creator entered them, and
/// anyone can launch a token. `javascript:` and `data:` URIs are the obvious
/// attack and they are not hypothetical - an `href` is the one place unfiltered
/// user text becomes executable. So the website link is parsed with `new URL`
/// and admitted ONLY for http and https; anything else renders nothing at all,
/// which is the right failure for decoration.
///
/// The two handles are not URLs and are never treated as any: they are
/// interpolated into a host this file owns, and any character that could escape
/// that path disqualifies the handle. `normaliseHandle`/`normaliseTelegram` on
/// the create screen already reduce a pasted profile link to a bare handle, but
/// this file cannot assume that ran - the event is written by whoever called
/// `launch()`, which need not have been our front end.
function safeWebsite(raw: string | null): string | null {
  if (!raw) return null;
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const u = new URL(withScheme);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/// X allows [A-Za-z0-9_] up to 15; Telegram the same set up to 64. A value that
/// is already a full link is reduced here rather than rejected, because tokens
/// launched directly against the Portal carry whatever their creator sent.
function safeHandle(raw: string | null, max: number): string | null {
  if (!raw) return null;
  const stripped = raw
    .trim()
    .replace(/^@/, "")
    .replace(/^(?:https?:\/\/)?(?:www\.)?(?:x\.com|twitter\.com|t\.me|telegram\.me)\//i, "")
    .replace(/^@/, "")
    .split(/[/?#]/)[0];
  return new RegExp(`^[A-Za-z0-9_]{1,${max}}$`).test(stripped) ? stripped : null;
}

const pill =
  "inline-flex items-center gap-1.5 rounded-[6px] border border-line bg-nav px-2.5 py-1 " +
  "text-[12px] text-muted transition-colors hover:bg-card hover:text-bone " +
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold";

function Icon({d, label}: {d: string; label: string}) {
  return (
    <svg
      aria-hidden
      role="presentation"
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="currentColor"
      data-name={label}
    >
      <path d={d} />
    </svg>
  );
}

/// 🔴 EXPORTED SO THERE IS ONE COPY OF EACH MARK. The footer draws the
/// same X and Telegram glyphs, and an SVG path duplicated across two files is a
/// logo that can drift on one of them - the kind of difference nobody notices
/// until the two are seen side by side. If a third place needs these, import
/// them; do not paste them.
export const GLOBE =
  "M12 2a10 10 0 100 20 10 10 0 000-20zm6.93 6h-2.95a15.6 15.6 0 00-1.38-3.56A8.03 8.03 0 0118.93 8zM12 4.04c.83 1.2 1.48 2.53 1.91 3.96h-3.82c.43-1.43 1.08-2.76 1.91-3.96zM4.26 14a7.9 7.9 0 010-4h3.38a16.6 16.6 0 000 4H4.26zm.81 2h2.95c.3 1.26.76 2.46 1.38 3.56A8.03 8.03 0 015.07 16zm2.95-8H5.07a8.03 8.03 0 014.33-3.56A15.6 15.6 0 008.02 8zM12 19.96c-.83-1.2-1.48-2.53-1.91-3.96h3.82c-.43 1.43-1.08 2.76-1.91 3.96zM14.34 14H9.66a14.9 14.9 0 010-4h4.68a14.9 14.9 0 010 4zm.26 5.56c.62-1.1 1.08-2.3 1.38-3.56h2.95a8.03 8.03 0 01-4.33 3.56zM16.36 14a16.6 16.6 0 000-4h3.38a7.9 7.9 0 010 4h-3.38z";
export const X_MARK =
  "M18.24 2.25h3.31l-7.23 8.26 8.5 11.24h-6.66l-5.21-6.82-5.97 6.82H1.66l7.73-8.84L1.24 2.25h6.83l4.71 6.23 5.46-6.23zm-1.16 17.52h1.83L7.08 4.13H5.11l11.97 15.64z";
export const TELEGRAM =
  "M21.94 4.6l-3.02 14.25c-.23 1.01-.83 1.26-1.68.78l-4.64-3.42-2.24 2.15c-.25.25-.46.46-.94.46l.33-4.73L18.36 5.7c.37-.33-.08-.52-.58-.19L6.15 12.86l-4.6-1.44c-1-.31-1.02-1 .21-1.48l17.97-6.93c.83-.31 1.56.19 1.29 1.59z";

/// The launch's own links, when the creator gave any.
///
/// Renders NOTHING when there are none, which is the common case: the fields
/// are optional on the create screen and the first token launched on this
/// Portal left all three blank. An empty row of grey placeholders would be
/// worse than silence - it would read as "this token has no socials" when the
/// truthful statement is that none were provided, and on an older token it can
/// also mean the log search did not reach back far enough.
export function SocialLinks({socials}: {socials: TokenSocials}) {
  const site = safeWebsite(socials.website);
  const x = safeHandle(socials.twitter, 15);
  const tg = safeHandle(socials.telegram, 64);
  if (!site && !x && !tg) return null;

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {site && (
        <a className={pill} href={site} target="_blank" rel="noopener noreferrer nofollow ugc">
          <Icon d={GLOBE} label="website" />
          <span>Website</span>
        </a>
      )}
      {x && (
        <a
          className={pill}
          href={`https://x.com/${x}`}
          target="_blank"
          rel="noopener noreferrer nofollow ugc"
        >
          <Icon d={X_MARK} label="x" />
          <span>@{x}</span>
        </a>
      )}
      {tg && (
        <a
          className={pill}
          href={`https://t.me/${tg}`}
          target="_blank"
          rel="noopener noreferrer nofollow ugc"
        >
          <Icon d={TELEGRAM} label="telegram" />
          <span>Telegram</span>
        </a>
      )}
    </div>
  );
}
