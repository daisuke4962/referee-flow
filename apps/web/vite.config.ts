import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

// The chair's pages are /host/; the monitor and the phones /view/; the court chiefs' devices /chief/. In dev, API and WebSocket calls are proxied to the Node server on 8792.
export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      input: {
        root: resolve(__dirname, 'index.html'),
        host: resolve(__dirname, 'host/index.html'),
        view: resolve(__dirname, 'view/index.html'),
        chief: resolve(__dirname, 'chief/index.html'),
      },
    },
  },
  server: {
    port: 5178,
    strictPort: true,
    proxy: {
      '/api': 'http://localhost:8792',
      '/ws': { target: 'ws://localhost:8792', ws: true },
    },
  },
});
