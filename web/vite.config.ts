/// <reference types="vitest/config" />
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    // before react(), as the router's docs say
    tanstackRouter({
      target: 'react',
      autoCodeSplitting: true,
      routesDirectory: './src/app/routes',
      generatedRouteTree: './src/app/routeTree.gen.ts',
    }),
    react(),
  ],
  resolve: { tsconfigPaths: true },
  // the hub on its default port; its Better Auth trusts this origin only
  // when TRUSTED_ORIGINS lists it (README, Web)
  server: { proxy: { '/api': 'http://localhost:3000' } },
  test: {
    environment: 'jsdom',
    environmentOptions: { jsdom: { url: 'http://localhost:3000' } },
    setupFiles: ['./test/setup.ts'],
    // a test of several findBy, each up to 3 s (test/setup.ts)
    testTimeout: 10_000,
    // tus' browser build, over XMLHttpRequest, as the app has it; its node
    // build would take no browser File
    alias: {
      'tus-js-client': 'tus-js-client/lib.esm/browser/index.js',
    },
    server: { deps: { inline: ['@uppy/tus'] } },
    include: ['src/**/*.test.{ts,tsx}', 'test/**/*.test.{ts,tsx}'],
  },
});
