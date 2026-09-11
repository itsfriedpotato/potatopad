import {AddressPill} from "./CopyAddress";

/// What /token/<address> shows for a launch this site does not list: one paired
/// against something other than Arc USDC. See lib/quoteListing.ts.
///
/// 🔴 NOTHING HERE PRICES OR TRADES THE TOKEN, and that is the whole content.
/// No trade panel, chart, trades table or fee card: each reads the quote leg as
/// 6dp USDC, and the trade panel would send a buy to a pool that does not
/// exist. Partners link every Portal #6 launch here, so this is what their
/// users land on.
///
/// Its own module rather than a function in page.tsx, because Next refuses a
/// page with extra exports and lib/quoteListing.test.ts renders this. The frame
/// is page.tsx's `Shell`, class for class.
export function NotListed({address}: {address: string}) {
  return (
    <main className="mx-auto max-w-[1180px] px-4 sm:px-10 py-12">
      <h1 className="font-display text-[34px] leading-tight text-bone">Not listed</h1>
      <p className="mt-5 max-w-[68ch] text-[14px] leading-relaxed text-muted">
        This token is not listed on arguspad.io.
      </p>
      <div className="mt-6">
        <AddressPill label="Contract" address={address} href={`https://arc-scan.org/token/${address}`} />
      </div>
    </main>
  );
}
