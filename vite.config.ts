import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';

// 开发与预览共用代理，地址分别对应课堂节点的 CometBFT RPC 和 Cosmos SDK REST。
const proxy = {
  '/rpc': {
    target: 'http://127.0.0.1:26657',
    // path 是浏览器请求路径，去掉 /rpc 后把广播请求转发到 RPC 根路径。
    rewrite: (path: string) => path.replace(/^\/rpc/, '') || '/',
  },
  '/lcd': {
    target: 'http://127.0.0.1:1317',
    // path 去掉网页侧的 /lcd 前缀后，对应 auth 或 bank 的原生 REST 路径。
    rewrite: (path: string) => path.replace(/^\/lcd/, ''),
  },
};

export default defineConfig({
  root: fileURLToPath(new URL('./web', import.meta.url)),
  build: { outDir: '../dist', emptyOutDir: true },
  server: { port: 5173, proxy },
  preview: { port: 5173, proxy },
});
