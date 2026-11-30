/**
 * The Argus frame around every screen (design U1 to U3): the header with the "Argus Migrate" lockup, which links to the Argus site, and
 * the site's wallet button, and nothing else; and the site's footer, whose links are absolute because this page is on a subdomain.
 * Markup only: it renders whatever page it wraps and reads nothing from the chain.
 */
import type { ReactNode } from "react";
import argusLockup from "../theme/brand/argus-lockup.svg";
import migrateLockup from "../theme/brand/argus-migrate-lockup.svg";
import { buildEnv } from "../config";
import { FOOTER, NAMES } from "../lib/copy";
import { TelegramIcon, XIcon } from "./icons";
import { argusSiteUrl, footerLinks, SOCIAL } from "./site";

interface Props {
  children: ReactNode;
  /** The header's wallet button. Left out on /team, which has no button at all. */
  wallet?: ReactNode;
  /** The year in the footer, for still pictures. */
  year?: number;
}

export function Shell({ children, wallet, year = new Date().getFullYear() }: Props) {
  const site = argusSiteUrl(buildEnv());
  return (
    <div className="shell">
      {/* The first stop for a keyboard: past the header, to the page itself. Drawn only while it has focus. */}
      <a className="skip-link" href="#content" data-testid="skip">
        {NAMES.skip}
      </a>
      <header className="site-header">
        <div className="site-header-inner">
          <a className="lockup" href={site} rel="noopener noreferrer" aria-label={NAMES.home} data-testid="argus-home">
            <img className="lockup-migrate" src={migrateLockup} alt="" />
          </a>
          {wallet && <div className="site-header-actions">{wallet}</div>}
        </div>
      </header>
      <div className="site-body" id="content" tabIndex={-1}>
        {children}
      </div>
      <footer className="site-footer">
        <div className="site-footer-inner">
          <div className="site-footer-brand">
            <a className="lockup" href={site} rel="noopener noreferrer" aria-label={NAMES.home}>
              <img className="lockup-argus" src={argusLockup} alt="" />
            </a>
            <p className="site-footer-tagline">{FOOTER.tagline}</p>
          </div>
          <div className="site-footer-links">
            <nav aria-label={NAMES.footerLinks}>
              <ul>
                {footerLinks(site).map((l) => (
                  <li key={l.label}>
                    <a href={l.href} rel="noopener noreferrer">
                      {l.label}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
            <span className="site-footer-divider" aria-hidden="true" />
            <nav aria-label={NAMES.social}>
              <ul className="site-footer-social">
                <li>
                  <a href={SOCIAL.x} target="_blank" rel="noopener noreferrer" aria-label={NAMES.x} title={NAMES.x}>
                    <XIcon />
                  </a>
                </li>
                <li>
                  <a href={SOCIAL.telegram} target="_blank" rel="noopener noreferrer" aria-label={NAMES.telegram} title={NAMES.telegram}>
                    <TelegramIcon />
                  </a>
                </li>
              </ul>
            </nav>
          </div>
        </div>
        <div className="site-footer-strip">
          <div className="site-footer-inner">
            <p>{FOOTER.rights(year)}</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
