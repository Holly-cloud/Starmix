import { defineConfig, mergeConfig } from 'vite';
import base from '../vite.config';

export default mergeConfig(
  base,
  defineConfig({
    base: './',
    build: {
      outDir: '../../resources/canvas',
      emptyOutDir: true,
    },
  }),
);
