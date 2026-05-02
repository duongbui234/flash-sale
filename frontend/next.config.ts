import path from 'node:path';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
    reactStrictMode: false,
    transpilePackages: ['@flash-sale/shared-types'],
    // Workspace cần root = monorepo (để Next resolve node_modules hoisted ở root).
    // Đặt frontend/ thì Turbopack không tìm được next/package.json (đã symlink lên root).
    turbopack: {
        root: path.join(__dirname, '..'),
    },
};

export default nextConfig;
