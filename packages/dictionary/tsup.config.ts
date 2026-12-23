import { copyFileSync } from 'fs'
import { defineConfig } from 'tsup'

/**
 * TypeScript is large, and only commands that read code need it. This loads it the first time it
 * is used, and lets Node keep the compiled copy for the next run.
 */
const loadTypescriptWhenUsed = {
  name: 'typescript-when-used',
  setup(build: import('esbuild').PluginBuild) {
    build.onResolve({ filter: /^typescript$/ }, () => ({ path: 'typescript', namespace: 'when-used' }))
    build.onLoad({ filter: /.*/, namespace: 'when-used' }, () => ({
      contents: `
        import nodeModule from 'module'
        let loaded
        const load = () => {
          if (!loaded) {
            nodeModule.enableCompileCache?.()
            loaded = nodeModule.createRequire(import.meta.url)('typescript')
          }
          return loaded
        }
        export default new Proxy({}, { get: (_, name) => load()[name] })
      `,
    }))
  },
}

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  dts: true,
  splitting: false,
  minify: false,
  clean: true,
  // One file loads much faster than the many zod is made of
  noExternal: ['typescript', 'zod'],
  onSuccess: async () => copyFileSync('../../node_modules/zod/LICENSE', 'dist/zod-LICENSE.txt'),
  esbuildPlugins: [loadTypescriptWhenUsed],
  external: [
    'better-sqlite3',
    'fs',
    'path',
    'crypto',
  ],
})
