/**
 * The Argus frame around the page (M1.9, EE1): a header with the Argus mark and a link back to the Argus site, and a footer. Markup only:
 * it renders whatever page it wraps and reads nothing from the chain.
 */
import type { ReactNode } from "react";
import mark from "../theme/brand/argus-mark.svg";
import { argusSiteUrl } from "./site";

export function Shell({ children }: { children: ReactNode }) {
  const site = argusSiteUrl(import.meta.env as unknown as Record<string, string | undefined>);
  return (
    <div className="shell">
      <header className="site-header">
        <div className="site-header-inner">
          <a className="brand" href={site} rel="noopener noreferrer" data-testid="argus-home">
            <img src={mark} alt="" width={32} height={32} />
            <span className="brand-name">Argus</span>
          </a>
          <span className="brand-product">Migrate</span>
          <a className="back-link" href={site} rel="noopener noreferrer">
            Back to Argus
          </a>
        </div>
      </header>
      <div className="site-body">{children}</div>
      <footer className="site-footer">
        <div className="site-footer-inner">
          <p>
            <strong>Argus Migrate</strong> is an add-on to Argus, on Arc (chain 5042). This page reads the chain through its own configured
            endpoint and asks your wallet to sign only what you click.
          </p>
          <p className="muted">
            <a href={site} rel="noopener noreferrer">
              Argus
            </a>{" "}
            · <a href="/">Holder</a> · <a href="/team">Team (read-only)</a>
          </p>
        </div>
      </footer>
    </div>
  );
}
