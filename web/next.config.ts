import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // The phone only reaches port 3000 (through the tunnel), so browser calls to the Python backend go
  // to /py/... here and Next.js forwards them to main.py on the laptop. Set NEXT_PUBLIC_API_URL=/py to use it.
  async rewrites() {
    const backend = (process.env.BACKEND_URL ?? "http://localhost:8000").replace(/\/$/, "");
    return [{ source: "/py/:path*", destination: `${backend}/:path*` }];
  },
  partialPrefetching: true,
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
