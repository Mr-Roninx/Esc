import { copyFileSync } from 'fs'
import { defineConfig } from 'tsup'

// A release build names the account server it checks plans with. Without it, plans are not checked.
const accountUrl = process.env.ESC_ACCOUNT_URL?.trim() || ''
if (accountUrl && new URL(accountUrl).protocol !== 'https:') {
  throw new Error('ESC_ACCOUNT_URL must start with https:// when building')
}
console.log(accountUrl ? `Account server: ${accountUrl}` : 'Account server: none (plans are not checked)')

export default defineConfig({
  define: { 'process.env.ESC_BUILD_ACCOUNT_URL': JSON.stringify(accountUrl) },
  entry: ['src/index.ts'],
  format: ['esm'],
  // Use the built package's types, as an installed copy does, instead of its source folder
  dts: { compilerOptions: { paths: {} } },
  // Commands load their own files when they run
  splitting: true,
  minify: false,
  clean: true,
  // One file loads much faster than the many zod is made of. The dictionary is not on npm, so it ships inside.
  noExternal: ['zod', '@esc/dictionary'],
  onSuccess: async () => copyFileSync('../../node_modules/zod/LICENSE', 'dist/zod-LICENSE.txt'),
  external: [
    /^@modelcontextprotocol\//,
    'better-sqlite3',
    'typescript',
    'pino',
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
