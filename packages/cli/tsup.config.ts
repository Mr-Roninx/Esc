import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  dts: true,
  splitting: false,
  minify: false,
  clean: true,
  external: [
    '@esc/dictionary',
    /^@modelcontextprotocol\//,
    'better-sqlite3',
    'typescript',
    'pino',
    'zod',
    'jose',
    'fs',
    'path',
    'crypto',
    'http',
    'https',
    'net',
    'stream',
    'url',
    'os',
  ],
})
