/**
 * The sample-data preview's frame (preview only, never a production build): the strip that says so on every page, the index of the
 * gallery's states, and the phone frame. The states themselves are the gallery's (../gallery/Gallery.tsx), unchanged: fixtures through
 * the real resolver and the real views, no chain and no wallet, so every button draws and does nothing.
 */
import { useEffect } from "react";
import { Gallery } from "../gallery/Gallery";
import { Flow } from "./Flow";
import { GALLERY_MARKER } from "../gallery/fixtures";
import type { GalleryId } from "../gallery/fixtures";
import { Shell } from "../../ui/Shell";
import { embedHref, GROUPS, neighbours, ORDER, pageOf, PHONE_WIDTH, PREVIEW_NOTICE, stateHref, titleOf, type Route } from "./routes";

const YEAR = 2026;

/** On every page: what this is, and the way to the other states. `id` null on the index; `bare` inside the phone frame. */
function PreviewBar({ id, phone, bare }: { id: GalleryId | null; phone: boolean; bare: boolean }) {
  const n = id ? neighbours(id) : null;
  useEffect(() => {
    if (!n || bare) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      if (e.key === "ArrowRight") location.assign(stateHref(n.next, phone));
      if (e.key === "ArrowLeft") location.assign(stateHref(n.previous, phone));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [n?.next, n?.previous, phone, bare]);
  return (
    <div className="preview-bar" role="note" data-testid="preview-bar" data-preview={GALLERY_MARKER} data-bare={bare ? "true" : "false"}>
      <p className="preview-notice" data-testid="preview-notice">
        {PREVIEW_NOTICE}
      </p>
      {!bare && id && n && (
        <nav className="preview-nav" aria-label="Preview states">
          <a href="/gallery" data-testid="preview-all">
            All states
          </a>
          <a href={stateHref(n.previous, phone)} data-testid="preview-previous" rel="prev">
            Previous
          </a>
          <span className="preview-where" data-testid="preview-where">
            {id} · {n.position} of {n.total}
          </span>
          <a href={stateHref(n.next, phone)} data-testid="preview-next" rel="next">
            Next
          </a>
          <a href={stateHref(id, !phone)} data-testid="preview-width">
            {phone ? "Full width" : "Phone width"}
          </a>
        </nav>
      )}
    </div>
  );
}

function Index({ unknown }: { unknown: boolean }) {
  return (
    <Shell year={YEAR}>
      <main className="page column" data-testid="preview-index">
        <h1 className="start-title">Every screen, one by one</h1>
        <p className="start-subtitle">
          Each screen of the design as a still, drawn by the real page from sample data. Open one, then step through with Next or the arrow keys.{" "}
          <a href="/" data-testid="preview-flow">
            Walk through the app instead
          </a>
          .
        </p>
        {unknown && (
          <p className="preview-unknown" data-testid="preview-unknown">
            That address is not one of the preview's screens. They are all listed here.
          </p>
        )}
        {GROUPS.map((g) => (
          <section key={g.name} className="preview-group" data-testid="preview-group" data-group={g.name}>
            <h2 className="questions-title">
              {g.name} <span className="preview-count">{g.ids.length}</span>
            </h2>
            {g.note && <p className="preview-note">{g.note}</p>}
            <ul className="preview-list">
              {g.ids.map((id) => (
                <li key={id}>
                  <a href={stateHref(id, g.phone)} data-testid="preview-link" data-id={id} data-phone={g.phone ? "true" : "false"}>
                    <strong>{id}</strong>
                    <span className="preview-title">{titleOf(id)}</span>
                    {pageOf(id) !== null && <span className="preview-page">design page {pageOf(id)}</span>}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <p className="preview-note" data-testid="preview-total">
          {ORDER.length} screens in all.
        </p>
      </main>
    </Shell>
  );
}

/** A state inside a frame as wide as a phone: the frame is its own viewport, so the page's phone layout is what a desktop shows. */
function Phone({ id }: { id: GalleryId }) {
  return (
    <div className="preview-phone" data-testid="preview-phone">
      <iframe title={`${id} at phone width`} src={embedHref(id)} width={PHONE_WIDTH} data-testid="preview-phone-frame" />
    </div>
  );
}

export function Preview({ at }: { at: Route }) {
  if (at.kind === "flow") return <Flow />;
  if (at.kind === "state") {
    return (
      <>
        <PreviewBar id={at.id} phone={false} bare={at.embed} />
        <Gallery path={`/gallery/${at.id}`} />
      </>
    );
  }
  if (at.kind === "phone") {
    return (
      <>
        <PreviewBar id={at.id} phone bare={false} />
        <Phone id={at.id} />
      </>
    );
  }
  return (
    <>
      <PreviewBar id={null} phone={false} bare={false} />
      <Index unknown={at.kind === "unknown"} />
    </>
  );
}
