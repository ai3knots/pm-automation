import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // cacheComponents (static shells) is left off: every page is behind sign-in and
  // shows live data, and TanStack Query handles caching in the browser.
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
