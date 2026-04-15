import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: false,
  transpilePackages: ['@flash-sale/shared-types'],
};

export default nextConfig;
