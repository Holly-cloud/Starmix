import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig } from 'vite';
import base from '../vite.config';

// 宿主壳在 src/features/creation-canvas/renderer，仍由上游构建链打包。
// 依赖解析固定在 vendor/node_modules，避免与 Starmix 主工程的 React Flow 版本混用。
const here = path.dirname(fileURLToPath(import.meta.url));
const vendor = path.resolve(here, '..');
const renderer = path.resolve(vendor, '../../src/features/creation-canvas/renderer');

export default mergeConfig(
  base,
  defineConfig({
    base: './',
    resolve: {
      alias: {
        '@canvas': path.join(vendor, 'src'),
        '@starmix-host': renderer,
        react: path.join(vendor, 'node_modules/react'),
        'react-dom': path.join(vendor, 'node_modules/react-dom'),
        '@xyflow/react': path.join(vendor, 'node_modules/@xyflow/react'),
      },
      dedupe: ['react', 'react-dom', '@xyflow/react'],
    },
    build: {
      outDir: '../../resources/canvas',
      emptyOutDir: true,
    },
  }),
);
