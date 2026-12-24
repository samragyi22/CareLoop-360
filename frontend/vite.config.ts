import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    // For sharing the running app through a temporary tunnel (ngrok, Cloudflare). A visitor's
    // browser cannot reach this machine's port 4000, so API and voice traffic is forwarded from
    // here, and arrives at the API looking like it came from the local page.
    allowedHosts: ['.ngrok-free.app', '.ngrok-free.dev', '.ngrok.app', '.ngrok.dev', '.ngrok.io', '.trycloudflare.com'],
    proxy: {
      '/api': {
        target: 'http://localhost:4000',
        ws: true,
        headers: { origin: 'http://localhost:5173' },
      },
    },
  },
  build: {
    rollupOptions: {
      output: {
        // Libraries change far less often than the app, so they are cached separately.
        manualChunks: {
          vendor: ['react', 'react-dom', 'react-router-dom', 'axios'],
        },
      },
    },
  },
});
