import path from 'node:path';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
    reactStrictMode: false,
    output: 'standalone',
    transpilePackages: ['@flash-sale/shared-types'],
    // Workspace cần root = monorepo (để Next resolve node_modules hoisted ở root).
    // Đặt frontend/ thì Turbopack không tìm được next/package.json (đã symlink lên root).
    turbopack: {
        root: path.join(__dirname, '..'),
    },
    // Phase 11.5 — ProductImage seed dùng Lorem Picsum CDN. Whitelist domain để
    // <Image> hoạt động (search components hiện dùng <img> để tránh blocker; có
    // thể migrate dần). fastly.picsum.photos là CDN downstream sau khi picsum
    // redirect — cần riêng host.
    images: {
        remotePatterns: [
            { protocol: 'https', hostname: 'picsum.photos' },
            { protocol: 'https', hostname: 'fastly.picsum.photos' },
        ],
    },
};

export default nextConfig;
