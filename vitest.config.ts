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
      exclude: ['**/*.d.ts', 'src/main.tsx', 'src/vite-env.ts', 'src/fonts.css'],
      thresholds: {
        lines: 47,
        statements: 46,
        functions: 40,
        branches: 44,
      },
    },
  },
});
