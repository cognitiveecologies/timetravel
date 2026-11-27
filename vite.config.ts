import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

try { process.loadEnvFile(); } catch { /* no .env file */ }

const API_PORT = Number(process.env.API_PORT ?? 6378);

export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(process.env.PORT ?? 6373),
    proxy: { '/api': `http://localhost:${API_PORT}` },
  },
  build: { outDir: 'dist', emptyOutDir: true },
  test: { include: ['tests/**/*.test.ts'], globals: true },
});
