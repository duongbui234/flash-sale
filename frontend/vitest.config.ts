import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig({
    plugins: [react()],
    test: {
        environment: 'jsdom',
        globals: true,
        setupFiles: ['./vitest.setup.ts'],
        coverage: {
            provider: 'v8',
            reporter: ['text', 'html'],
            exclude: ['e2e/**', 'node_modules/**', '.next/**'],
        },
        exclude: ['e2e/**', 'node_modules/**', '.next/**'],
    },
    resolve: {
        alias: { '@': resolve(__dirname, 'src') },
    },
});
