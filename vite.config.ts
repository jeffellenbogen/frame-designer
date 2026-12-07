import { defineConfig } from 'vitest/config';

// Built for GitHub Pages, which serves the app at /frame-designer/; dev stays at /.
export default defineConfig(({ command, isPreview }) => ({
  base: command === 'build' || isPreview ? '/frame-designer/' : '/',
  test: { environment: 'jsdom' },
}));
