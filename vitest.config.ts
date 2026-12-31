import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
    exclude: ['e2e/**', 'node_modules/**', 'dist/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary', 'lcov'],
      reportsDirectory: 'coverage',
      include: ['src/**/*.{ts,tsx}', 'shared/**/*.ts', 'worker/**/*.ts'],
      exclude: [
        '**/*.d.ts',
        'src/main.tsx',
        'src/vite-env.ts',
        'src/fonts.css',
        // Pure browser WebGL2 / Web Worker runtime glue — verified via Playwright E2E / real browser
        'src/components/AmbientLightCanvas.tsx',
        'src/engine/katagoWorker.ts',
        'src/tts/kokoroTtsWorker.ts',
      ],
      thresholds: {
        lines: 80,
        statements: 80,
        functions: 71,
        branches: 68,
      },
    },
  },
});
