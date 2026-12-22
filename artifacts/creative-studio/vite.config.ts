import path from 'path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

import runtimeErrorOverlay from '@replit/vite-plugin-runtime-error-modal';

const rawPort = process.env.PORT;

if (!rawPort) {
  throw new Error(
    'PORT environment variable is required but was not provided.',
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const basePath = process.env.BASE_PATH;

if (!basePath) {
  throw new Error(
    'BASE_PATH environment variable is required but was not provided.',
  );
}

// Local preview login (PC development only, never in `vite build` or on Replit):
// swap Clerk for a fixed local creator. See src/dev/localClerk.tsx.
const useLocalPreviewLogin =
  process.env.LOCAL_DEV_AUTH === '1' &&
  process.env.REPL_ID === undefined &&
  !process.argv.includes('build');
const localClerk = path.resolve(import.meta.dirname, 'src/dev/localClerk.tsx');
const localPreviewLoginAliases = useLocalPreviewLogin
  ? [
      { find: /^@clerk\/react\/internal$/, replacement: localClerk },
      { find: /^@clerk\/react$/, replacement: localClerk },
      { find: /^@clerk\/themes$/, replacement: localClerk },
    ]
  : [];

export default defineConfig({
  base: basePath,
  plugins: [
    react(),
    tailwindcss({ optimize: false }),
    runtimeErrorOverlay(),
    ...(process.env.NODE_ENV !== 'production' &&
    process.env.REPL_ID !== undefined
      ? [
          await import('@replit/vite-plugin-cartographer').then((m) =>
            m.cartographer({
              root: path.resolve(import.meta.dirname, '..'),
            }),
          ),
          await import('@replit/vite-plugin-dev-banner').then((m) =>
            m.devBanner(),
          ),
        ]
      : []),
  ],
  resolve: {
    alias: [
      ...localPreviewLoginAliases,
      { find: '@', replacement: path.resolve(import.meta.dirname, 'src') },
      {
        find: '@assets',
        replacement: path.resolve(import.meta.dirname, '..', '..', 'attached_assets'),
      },
    ],
    // @workspace/api-client-react resolves its own @tanstack/react-query copy
    // (pnpm peer variant for a different React version). Without deduping,
    // the studio's QueryClientProvider and the generated hooks use different
    // contexts and every signed-in page fails with "No QueryClient set".
    dedupe: ['react', 'react-dom', '@tanstack/react-query'],
  },
  root: path.resolve(import.meta.dirname),
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist/public'),
    emptyOutDir: true,
  },
  server: {
    port,
    strictPort: true,
    host: '0.0.0.0',
    allowedHosts: true,
    fs: {
      strict: true,
    },
    // Local (non-Replit) dev: forward /api to the API server.
    ...(process.env.LOCAL_API_URL
      ? { proxy: { '/api': { target: process.env.LOCAL_API_URL, changeOrigin: true } } }
      : {}),
  },
  preview: {
    port,
    host: '0.0.0.0',
    allowedHosts: true,
  },
});
