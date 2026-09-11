import {dexviewUrl} from "@/lib/chartLinks";
import {linkPill} from "@/lib/linkPill";

/// Where else this token's chart lives, one pill per site, under the contract
/// and creator pills because it is another view of the same address.
///
/// The logo is served from /public, not hotlinked, so a slow or changed
/// third-party asset can never shift this row or load a stranger's file.
export function ChartLinks({address}: {address: string}) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <a className={linkPill} href={dexviewUrl(address)} target="_blank" rel="noopener noreferrer">
        <img
          src="/partners/dexview.png"
          alt=""
          width={14}
          height={14}
          className="dexview-mark h-3.5 w-3.5 shrink-0 rounded-full"
        />
        <span>DexView</span>
      </a>
    </div>
  );
}
