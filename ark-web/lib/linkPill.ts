/// The small outbound-link pill the token page uses for the creator's socials
/// and for third-party chart sites. One class string in a plain module, so a
/// server component can import it as a value: importing a constant from a
/// "use client" file hands a server component a client reference, not the
/// string, and the pill would render unstyled without an error.
export const linkPill =
  "inline-flex items-center gap-1.5 rounded-[6px] border border-line bg-nav px-2.5 py-1 " +
  "text-[12px] text-muted transition-colors hover:bg-card hover:text-bone " +
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold";
