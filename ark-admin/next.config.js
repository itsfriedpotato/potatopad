/** @type {import('next').NextConfig} */
const nextConfig = {
  // 🔴 NOTHING HERE MAY BE NEXT_PUBLIC. This service reads ARC_RPC_URL (which
  // carries an API key), ADMIN_PASSWORD and a Cloudflare token. All three are
  // read at request time on the server and none is inlined into a browser
  // bundle. The site next door has a comment saying the same thing because the
  // distinction was got wrong once there.
  reactStrictMode: true,
};
module.exports = nextConfig;
