const path = require("path");

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Pinned because a package-lock.json above the repo made Turbopack infer the
  // wrong workspace root and warn on every build.
  turbopack: {root: path.join(__dirname)},
};

module.exports = nextConfig;
