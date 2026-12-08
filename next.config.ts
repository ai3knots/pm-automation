import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // cacheComponents (static shells) is left off: every page is behind sign-in and
  // shows live data, and TanStack Query handles caching in the browser.
  // Client work used to have pages of its own. Old links still arrive.
  redirects: async () => [
    { source: "/deliverables", destination: "/client-work", permanent: false },
    {
      source: "/projects/:id/deliverables/:taskId",
      destination: "/projects/:id/tasks/:taskId",
      permanent: false,
    },
  ],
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
