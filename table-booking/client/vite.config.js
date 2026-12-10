import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: { '/api': `http://127.0.0.1:${process.env.BOOKING_PORT || 8300}` }
  },
  build: { outDir: process.env.BOOKING_CLIENT_OUT || 'dist', emptyOutDir: true }
});
