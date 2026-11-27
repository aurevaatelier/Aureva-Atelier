module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  plugins: ['@typescript-eslint'],
  extends: ['eslint:recommended', 'plugin:@typescript-eslint/recommended', 'prettier'],
  env: { node: true, es2022: true },
  ignorePatterns: ['dist', 'dist-test', '.next-test', '.next', 'node_modules', 'next-env.d.ts', '*.cjs', '*.mjs'],
  rules: {
    '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    '@typescript-eslint/consistent-type-imports': 'error',
  },
  settings: { next: { rootDir: 'apps/web' } },
  overrides: [
    {
      // NestJS DI relies on emitDecoratorMetadata, which needs runtime (value) imports.
      files: ['apps/api/**/*.ts'],
      rules: { '@typescript-eslint/consistent-type-imports': 'off' },
    },
    {
      files: ['apps/web/**/*.{ts,tsx}'],
      env: { browser: true },
      extends: ['next/core-web-vitals'],
    },
  ],
};
