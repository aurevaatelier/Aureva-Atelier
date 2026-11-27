/** Integration + unit tests. Run with: npm test -w @aureva/api  (needs the Postgres container up). */
module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  roots: ['<rootDir>/test'],
  testMatch: ['**/*.spec.ts'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/test/tsconfig.json', diagnostics: false }] },
  setupFiles: ['<rootDir>/test/setup-env.ts'],
  testTimeout: 40000,
  // Every spec file shares one test database, so run them one after another.
  maxWorkers: 1,
};
