import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env };
  return {
    root: 'web',
    plugins: [react()],
    build: { outDir: '../dist', emptyOutDir: true },
    server: { port: 5173, proxy: { '/api': `http://127.0.0.1:${env.PORT || 5174}` } },
  };
});
