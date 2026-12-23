import tseslint from '@typescript-eslint/eslint-plugin'
import tseslintParser from '@typescript-eslint/parser'

export default [
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      'packages/cli/ui-dist/**',
      'fixtures/**',
      'esc-audit-20261123/**',
      'shots/**',
      '.agents/skills/**',
      '**/prettier.config.*',
      '**/vitest.config.*',
      '**/tsup.config.*',
      '**/package.json',
    ],
  },
  {
    files: ['**/*.{ts,tsx,mjs}'],
    languageOptions: {
      sourceType: 'module',
      ecmaVersion: 2022,
      parser: tseslintParser,
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
    plugins: {
      '@typescript-eslint': tseslint,
    },
    rules: {
      ...tseslint.configs.recommended.rules,
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
    },
  },
]
