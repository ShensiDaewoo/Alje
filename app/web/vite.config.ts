import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const here = fileURLToPath(new URL('.', import.meta.url));
// 실행 기록 재생 화면(저장소의 web/index.html)을 /replay/ 로 낸다. 파일은 고치지 않고 그대로 복사한다
const replayFile = resolve(here, '../../web/index.html');

function replay(): Plugin {
  return {
    name: 'hangjeok-replay',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url || '').split('?')[0];
        if (url === '/replay' || url === '/replay/' || url === '/replay/index.html') {
          if (!existsSync(replayFile)) { res.statusCode = 404; res.end('web/index.html 이 없습니다'); return; }
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(readFileSync(replayFile));
          return;
        }
        next();
      });
    },
    generateBundle() {
      if (existsSync(replayFile)) {
        this.emitFile({ type: 'asset', fileName: 'replay/index.html', source: readFileSync(replayFile) });
      }
    },
  };
}

// 글꼴: 요즘 브라우저는 모두 woff2 를 읽으므로 woff 대체 파일을 빼서 CSS 와 산출물을 줄인다
function woff2Only(): Plugin {
  return {
    name: 'hangjeok-woff2-only',
    enforce: 'pre',
    transform(code, id) {
      if (!/@fontsource[\\/].*\.css$/.test(id.split('?')[0])) return null;
      return { code: code.replace(/,\s*url\([^)]*\.woff\)\s*format\(['"]woff['"]\)/g, ''), map: null };
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [woff2Only(), react(), replay()],
  resolve: { alias: { '@shared': resolve(here, '../shared') } },
  server: {
    port: 5173,
    fs: { allow: [resolve(here, '..'), resolve(here, '../..')] },
    proxy: { '/api': { target: 'http://127.0.0.1:8787', changeOrigin: false } },
  },
  preview: { port: 4173, proxy: { '/api': { target: 'http://127.0.0.1:8787' } } },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
});
