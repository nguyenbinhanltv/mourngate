/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: { port: 5188 },
  // Several checks may run at the same time on one desktop. The limit is there to end a test that hangs, not to judge a busy machine.
  test: { maxWorkers: 3, testTimeout: 20_000 },
  build: {
    target: 'es2023',
    chunkSizeWarningLimit: 1600,
    rollupOptions: { output: { manualChunks: (id) => (id.includes('/three/') ? 'three' : id.includes('/react') ? 'react' : undefined) } },
  },
});
