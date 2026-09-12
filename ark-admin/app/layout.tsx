import type {Metadata} from "next";
import type {ReactNode} from "react";

import "./globals.css";

export const metadata: Metadata = {
  title: "Argus admin",
  /// 🔴 KEPT OUT OF SEARCH RESULTS AND OUT OF LINK PREVIEWS. The panel is
  /// password gated, but an indexed login page invites traffic that has no
  /// business here and turns a private tool into a target. There is nothing on
  /// this service anyone should arrive at from a search.
  robots: {index: false, follow: false, nocache: true},
};

export default function RootLayout({children}: {children: ReactNode}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
