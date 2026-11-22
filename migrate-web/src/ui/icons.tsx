/**
 * The page's icons, inline: the Argus site's own set (lucide's shapes, 24 unit box, stroke 2, round caps and joins) and its two social
 * marks. Inline SVG in HTML needs no namespace attribute, and none is written here: the page's HTML carries no address of any kind
 * outside its links (src/markup.test.ts).
 */
import type { ReactNode } from "react";

function Icon({ size = 16, children, className }: { size?: number; children: ReactNode; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

type P = { size?: number; className?: string };

export const WalletIcon = (p: P) => (
  <Icon {...p}>
    <path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1" />
    <path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4" />
  </Icon>
);
export const CopyIcon = (p: P) => (
  <Icon {...p}>
    <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
    <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
  </Icon>
);
export const CheckIcon = (p: P) => (
  <Icon {...p}>
    <path d="M20 6 9 17l-5-5" />
  </Icon>
);
/** The done label's tick in a ring. */
export const CheckCircleIcon = (p: P) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="10" />
    <path d="m9 12 2 2 4-4" />
  </Icon>
);
export const ExternalLinkIcon = (p: P) => (
  <Icon {...p}>
    <path d="M15 3h6v6" />
    <path d="M10 14 21 3" />
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
  </Icon>
);
/** The small arrow after "Trade on Argus" and "View transaction". */
export const ArrowUpRightIcon = (p: P) => (
  <Icon {...p}>
    <path d="M7 7h10v10" />
    <path d="M7 17 17 7" />
  </Icon>
);
export const ArrowLeftIcon = (p: P) => (
  <Icon {...p}>
    <path d="m12 19-7-7 7-7" />
    <path d="M19 12H5" />
  </Icon>
);
export const InfoIcon = (p: P) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="10" />
    <path d="M12 16v-4" />
    <path d="M12 8h.01" />
  </Icon>
);
export const SpinnerIcon = (p: P) => (
  <Icon {...p} className={`spin ${p.className ?? ""}`}>
    <path d="M21 12a9 9 0 1 1-6.219-8.56" />
  </Icon>
);
export const ChevronDownIcon = (p: P) => (
  <Icon {...p}>
    <path d="m6 9 6 6 6-6" />
  </Icon>
);
export const LogOutIcon = (p: P) => (
  <Icon {...p}>
    <path d="m16 17 5-5-5-5" />
    <path d="M21 12H9" />
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
  </Icon>
);
/** The token card's holders icon. */
export const UsersIcon = (p: P) => (
  <Icon {...p}>
    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
    <path d="M16 3.128a4 4 0 0 1 0 7.744" />
    <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
    <circle cx="9" cy="7" r="4" />
  </Icon>
);

export const XIcon = ({ size = 18 }: P) => (
  <svg width={size} height={size} viewBox="6 6 24 24" fill="currentColor" aria-hidden="true" focusable="false">
    <path d="M20.2856 16.1635L29.2216 6H27.1048L19.3424 14.823L13.1472 6H6L15.3704 19.3432L6 29.9999H8.1168L16.3088 20.6805L22.8528 29.9999H30M8.8808 7.56189H12.1328L27.1032 28.5148H23.8504" />
  </svg>
);
export const TelegramIcon = ({ size = 18 }: P) => (
  <svg width={size} height={size} viewBox="12 12 24 24" fill="currentColor" aria-hidden="true" focusable="false">
    <path d="M21.4174 27.1815L21.0204 32.7656C21.5884 32.7656 21.8344 32.5216 22.1294 32.2286L24.7925 29.6835L30.3106 33.7246C31.3226 34.2887 32.0357 33.9916 32.3087 32.7936L35.9308 15.8212L35.9318 15.8202C36.2528 14.3242 35.3907 13.7392 34.4047 14.1062L13.1142 22.2574C11.6612 22.8214 11.6832 23.6314 12.8672 23.9984L18.3103 25.6914L30.9536 17.7803C31.5486 17.3862 32.0897 17.6042 31.6446 17.9983L21.4174 27.1815Z" />
  </svg>
);
