/** @type {import('next').NextConfig} */
// The repo root has its own package.json (Playwright tests). Pin Turbopack to
// this folder so CSS and packages resolve from frontend/node_modules.
const packageInfo = require('./package.json');

const nextConfig = {
  turbopack: {
    root: __dirname,
  },
  env: {
    NEXT_PUBLIC_APP_VERSION: packageInfo.version,
    NEXT_PUBLIC_BUILD_TIME: new Date().toISOString(),
  },
};

module.exports = nextConfig;
