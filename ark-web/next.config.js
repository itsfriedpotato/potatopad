const path = require("path");

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Pinned because a package-lock.json above the repo made Turbopack infer the
  // wrong workspace root and warn on every build.
  turbopack: {root: path.join(__dirname)},

  images: {
    // Token logos come out of the token contract, so the URL is whatever the
    // deployer typed. next/image fetches that URL FROM OUR SERVER, decodes it,
    // and re-encodes it, which is a lot of trust to extend to a string a
    // stranger put on chain. remotePatterns is what bounds that: an unlisted
    // host is never fetched by us at all.
    //
    // The obvious objection to an allowlist is drift. This list is a
    // measurement of 543 tokens taken on 2026-08-29, and the next launchpad to
    // appear on Arc will host its images somewhere else. Under a plain
    // allowlist those tokens silently lose their logo.
    //
    // They do not here, because TokenAvatar does not treat this list as
    // "renderable", only as "optimizable". An off-list host is still rendered,
    // with `unoptimized`, which skips the loader entirely and lets the VIEWER's
    // browser fetch it directly. Our server stays out of it, the logo still
    // appears, and the only thing lost is the resize. So the tradeoff is not
    // "allowlist versus unoptimized", it is optimized for the hosts we have
    // measured and unoptimized for the ones we have not.
    //
    // Optimizing at all is worth the config because the saving is real and
    // measured: logos on the dominant host run 3KB to 51KB, median around 33KB,
    // and in the index table every one of them is painted into a 28px disc,
    // which next/image serves at roughly 1-2KB.
    //
    // /tokens is paginated at 50 rows (PAGE_SIZE in components/TokenIndex.tsx),
    // not 543 in one go, so the figure to weigh is per page: about 1.6MB of
    // logos fetched raw against a few tens of KB through the loader, paid again
    // on each page somebody steps through. The token detail page asks for a
    // 64px disc and saves proportionally less. The table is what this is for.
    //
    // Anything unlisted, unreachable, or unparseable ends at the monogram
    // rather than at a broken image or a crash. Note the throw in the default
    // loader for an unconfigured host is development-only (production answers
    // 400), which is why the component keeps its own mirror of this list and
    // never hands an off-list URL to the loader in the first place.
    remotePatterns: [
      // 309 of 357 measured images. A dedicated Railway app, so pinned exactly.
      // Widening this to `**.up.railway.app` would allowlist every application
      // anyone has ever deployed on Railway.
      {protocol: "https", hostname: "arc-api-production-ef9c.up.railway.app", pathname: "/**"},
      // IPFS gateways. `search` is left open on purpose: these take ?filename=
      // and friends, and the pathname is already open, so restricting the query
      // string would cost logos without narrowing anything that matters.
      {protocol: "https", hostname: "gateway.pinata.cloud", pathname: "/**"},
      {protocol: "https", hostname: "ipfs.io", pathname: "/**"},
      {protocol: "https", hostname: "coffee-hilarious-scorpion-576.mypinata.cloud", pathname: "/**"},
      // One token today. Kept because it costs a line.
      {protocol: "https", hostname: "thearch.fun", pathname: "/**"},
    ],

    // 5MB against a measured maximum of 51KB. The default ceiling is 50MB, and
    // buffering that in memory is the cheapest way for a deployer to hurt a
    // small container: the URL is theirs, so the file behind it is whatever
    // they want it to be, at whatever moment they choose.
    maximumResponseBody: 5_000_000,

    // Left at the default 3 rather than 0, with eyes open. Redirects are
    // followed WITHOUT re-validating remotePatterns, so an allowlisted gateway
    // that 302s elsewhere is an allowlist bypass by design. Zero would close it
    // and would also break the IPFS gateways above, which redirect as a matter
    // of course. What actually bounds a proxied fetch is therefore
    // maximumResponseBody, plus dangerouslyAllowLocalIP defaulting to false, and
    // not this list.
  },
};

module.exports = nextConfig;
