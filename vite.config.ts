import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fillIndexHtml } from './src/shared/html-locale';

const server = 'http://127.0.0.1:8787';

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'public-url-dev',
      transformIndexHtml(html, ctx) {
        if (!ctx.server) return html;
        return fillIndexHtml(html, 'en', '');
      },
    },
  ],
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      '/socket.io': { target: server, ws: true },
      '/health': server,
      '/config.json': server,
      '/debug': server,
    },
  },
});
