export default {
  testEnvironment: 'node',
  testMatch: ['**/tests/**/*.test.js'],
  moduleFileExtensions: ['js', 'ts', 'json'],
  // .ts files are loaded as CommonJS and compiled by esbuild (see
  // tests/helpers/ts-transformer.cjs). The API shares modules with the browser
  // (lib/low-stock.ts, lib/pricing.ts), and without a TypeScript transform a
  // test that touches one of those handlers could not even load.
  transform: {
    '^.+\\.tsx?$': '<rootDir>/tests/helpers/ts-transformer.cjs',
    '^.+\\.jsx?$': 'babel-jest',
  },
  testTimeout: 10000,
}
