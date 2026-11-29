import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: 'export',
  images: {
    unoptimized: true,
  },
  turbopack: {
    root: __dirname,
  },
  experimental: {
    // Set by the Next.js security upgrade (16.4.3 -> 16.4.6, 2026-11-29):
    // the installed version was affected by a published advisory. Next reads
    // this to know the agent applied the upgrade rather than skipping it.
    agentUpgrade: 'security',
    optimizePackageImports: [
      'lucide-react',
      'date-fns',
      'recharts'
    ]
  },
};

export default nextConfig;