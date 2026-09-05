import type { Metadata } from "next";
import { DocsScrollspy } from "./DocsScrollspy";
import { DOCS_BODY, DOCS_CSS, DOCS_NAV } from "./docsData";
import { SITE_NAME } from "@/lib/siteBrand";

export const metadata: Metadata = {
  title: `Docs · ${SITE_NAME}`,
  description:
    `How ${SITE_NAME} works: launching, trading, graduation, fees, Give-to-the-Poor, and developer integration.`,
};

/**
 * Docs page. Renders inside the app's root layout, so it gets the real site
 * header and footer (a way back to the app) for free. Content lives in
 * docsData.ts, whose `.pp-docs` styling is fully scoped so it never touches the
 * rest of the app. That file was generated once and is now hand-maintained; see
 * its header before regenerating anything.
 */
export default function DocsPage() {
  return (
    <div className="pp-docs">
      <style dangerouslySetInnerHTML={{ __html: DOCS_CSS }} />
      <div className="pp-shell">
        <nav className="pp-nav" aria-label="Documentation sections">
          <p className="eyebrow">On this page</p>
          {DOCS_NAV.map((n) => (
            <a key={n.id} href={`#${n.id}`} data-id={n.id}>
              {n.title}
            </a>
          ))}
        </nav>
        <div className="pp-content" dangerouslySetInnerHTML={{ __html: DOCS_BODY }} />
      </div>
      <DocsScrollspy />
    </div>
  );
}
