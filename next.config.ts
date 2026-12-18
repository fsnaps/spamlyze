import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // Public API: https://spamlyze.com/v1/... is served by the route handlers in src/app/api/v1.
  redirects() {
    // The free checker's page moved to a URL that says what it is.
    return [{ source: "/check", destination: "/spam-update-risk-checker", permanent: true }];
  },
  rewrites() {
    return [
      { source: "/v1/:path*", destination: "/api/v1/:path*" },
      // Hosted MCP server, served by src/app/api/mcp.
      { source: "/mcp", destination: "/api/mcp" },
    ];
  },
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
