import type {Metadata} from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy | Argus",
  description:
    "What Argus stores, what it never sees, and which third parties your browser reaches when you use it.",
};

/// Static prose, so this stays a server component. Like /terms, this route is
/// never covered by the risk gate (see components/RiskGate.tsx), so it can be
/// read before anything is accepted.

/// A local copy of the Docs page section head on purpose, not a shared import:
/// these pages are owned separately and neither should be able to restyle the
/// other by accident.
function Section({id, kicker, title, children}: {
  id: string;
  kicker: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-8 mt-14 first:mt-0">
      <p className="font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">
        {kicker}
      </p>
      <div className="mt-2 flex items-center gap-4">
        <h2 className="font-display text-[27px] font-medium leading-[1.15] text-bone">{title}</h2>
        <span aria-hidden className="h-px flex-1 bg-gold-lo/30" />
      </div>
      <div className="mt-4 space-y-4 text-[16px] leading-[1.7]">{children}</div>
    </section>
  );
}

const LINK =
  "text-gold hover:text-gold-hi hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi";

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-[1180px] px-4 sm:px-10 pt-12">
      <div className="max-w-[760px]">
        <header>
          <p className="font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">
            Privacy
          </p>
          <h1 className="mt-3 font-display text-[44px] font-medium leading-[1.08] text-bone">
            What we know about you
          </h1>
          <p className="mt-4 font-display text-[20px] leading-[1.45] text-muted">
            Almost nothing, and that is structural rather than generous. There is no account here to
            attach anything to. The parts that are public are public because they are on a
            blockchain, and no policy can take that back.
          </p>
        </header>

        <div className="mt-14 pb-4">
          <Section id="none" kicker="One" title="No account, no profile">
            <p>
              Argus has no sign-up, no login, and no password. We do not ask for your name, your
              email address, or your phone number, and there is no user record with your activity
              hanging off it. We set no cookies of our own, run no analytics script, and embed no
              advertising pixel.
            </p>
          </Section>

          <Section id="browser" kicker="Two" title="What your browser stores">
            <p>
              One thing: the acknowledgment from the notice you accept on your first visit, kept in your
              browser under a key beginning
              with ark:risk. Its value is the timestamp of the moment you pressed Continue, and it
              exists so the notice does not reappear on every page. It stays on your device and is
              never sent to us. Clearing your site data deletes it, and the notice comes back.
            </p>
          </Section>

          <Section id="server" kicker="Three" title="What our server sees">
            <p>
              The ordinary residue of serving a web page. Our hosting provider logs requests,
              including the IP address they came from, the page asked for, the time, and the browser
              user agent. We use that to keep the site up, not to build a profile, and it is not
              joined to any wallet address.
            </p>
            <p>
              Token logos are the one place this gets interesting. A logo URL is whatever the token
              deployer wrote on-chain, so a handful of image hosts are allowlisted and fetched and
              resized by our server, which means those hosts see us rather than you. Every other host
              is loaded directly by your browser instead, unoptimised, which means that host sees
              your IP address and we never touch the file. The alternative was our server fetching
              arbitrary URLs typed by strangers, which is worse.
            </p>
          </Section>

          <Section id="chain" kicker="Four" title="The chain, which is not private at all">
            <p>
              Arc is a public ledger. Your address, your balances, every trade you make, and every
              token you launch are permanent public records, readable by anyone, forever. We do not
              publish them and we cannot unpublish them. Neither can you.
            </p>
            <p>
              Anything you type into a launch, including the creator funds wallet, the social links,
              and the image URL, is written on-chain along with the token. Treat that field as a
              billboard, not a form.
            </p>
            <p className="text-muted">
              An address is pseudonymous, not anonymous. Anyone who learns which address is yours can
              read everything it has ever done, on this site and on every other.
            </p>
          </Section>

          <Section id="thirdparty" kicker="Five" title="Who else your browser talks to">
            <p>
              Most chain data on this site is read by our server, so the RPC endpoint behind it sees
              us rather than you. The trade panel on a token page is the exception: it reads chain
              state from your own browser, including balances and approvals tied to the address you
              connected, straight to the Arc RPC endpoint this site is configured with. That
              endpoint sees your IP address next to whatever it is being asked about.
            </p>
            <p>
              Signing and broadcasting a transaction goes somewhere else again. It leaves through
              your wallet, over whatever provider your wallet uses, which is a separate product with
              its own policy and usually its own default RPC.
            </p>
            <p>
              Following a link to the block explorer, or loading a logo from an off-list host, is a
              request to that service under its terms, not ours.
            </p>
          </Section>

          <Section id="sale" kicker="Six" title="We do not sell anything about you">
            <p>
              We do not sell, rent, or trade personal data, because we do not hold any worth selling.
              For the same reason there is very little to request or erase: the honest answer to
              &ldquo;what do you have on me&rdquo; is a server log line and nothing else. What is on
              the chain is beyond anyone&rsquo;s reach, ours included.
            </p>
          </Section>

          <Section id="changes" kicker="Seven" title="Changes">
            <p>
              If this changes, in particular if analytics or any error reporting is ever added, it
              gets written here first, and a material change re-prompts that notice. The{" "}
              <Link href="/terms" className={LINK}>
                terms
              </Link>{" "}
              cover the rest of what using the site means.
            </p>
          </Section>
        </div>
      </div>
    </main>
  );
}
