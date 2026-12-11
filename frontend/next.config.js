/** @type {import('next').NextConfig} */
// The repo root has its own package.json (Playwright tests). Pin Turbopack to
// this folder so CSS and packages resolve from frontend/node_modules.
const nextConfig = {
  turbopack: {
    root: __dirname,
  },
};

module.exports = nextConfig;
