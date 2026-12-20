import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    watch: {
      ignored: ['**/data/**'],
    },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4173',
        changeOrigin: true,
      },
      '/artifacts': {
        target: 'http://127.0.0.1:4173',
        changeOrigin: true,
      },
      '/socket.io': {
        target: 'http://127.0.0.1:4173',
        ws: true,
      },
    },
  },
});
