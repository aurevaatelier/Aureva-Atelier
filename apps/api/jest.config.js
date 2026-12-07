/** Integration + unit tests. Run with: npm test -w @aureva/api  (needs the Postgres container up). */
const BS = String.fromCharCode(92); // backslash
const SEP = `[${BS}${BS}/]`; // path separator on Windows and POSIX
module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  roots: ['<rootDir>/test'],
  testMatch: ['**/*.spec.ts'],
  transform: {
    '^.+\.ts$': ['ts-jest', { tsconfig: '<rootDir>/test/tsconfig.json', diagnostics: false }],
    // otplib depends on ESM-only packages (@scure/base, @noble/*); compile them for Jest.
    [`^.+${SEP}node_modules${SEP}(@scure|@noble)${SEP}.+\.js$`]: [
      'ts-jest',
      { tsconfig: { allowJs: true, module: 'commonjs', target: 'es2020' }, diagnostics: false },
    ],
  },
  // Ignore node_modules except the ESM-only packages above (also when nested, e.g. under @otplib).
  transformIgnorePatterns: [`^(?!.*node_modules${SEP}(@scure|@noble)${SEP}).*node_modules`],
  setupFiles: ['<rootDir>/test/setup-env.ts'],
  testTimeout: 40000,
  // Every spec file shares one test database, so run them one after another.
  maxWorkers: 1,
};
