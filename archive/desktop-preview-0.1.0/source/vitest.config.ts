import {defineConfig} from 'vitest/config';

export default defineConfig({
  test: {include: ['tests/{unit,integration}/**/*.spec.ts'], testTimeout: 20000, hookTimeout: 30000},
});
