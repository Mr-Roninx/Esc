import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  dts: true,
  splitting: false,
  minify: false,
  clean: true,
  external: [
    'better-sqlite3',
    'typescript',
    'zod',
    'fs',
    'path',
    'crypto',
  ],
})
