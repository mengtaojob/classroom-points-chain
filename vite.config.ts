import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';

const proxy = {
  '/rpc': {
    target: 'http://127.0.0.1:26657',
    rewrite: (path: string) => path.replace(/^\/rpc/, '') || '/',
  },
  '/lcd': {
    target: 'http://127.0.0.1:1317',
    rewrite: (path: string) => path.replace(/^\/lcd/, ''),
  },
};

export default defineConfig({
  root: fileURLToPath(new URL('./web', import.meta.url)),
  build: { outDir: '../dist', emptyOutDir: true },
  server: { port: 5173, proxy },
  preview: { port: 5173, proxy },
});
