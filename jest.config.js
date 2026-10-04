export default {
  testEnvironment: 'node',
  testMatch: ['**/tests/**/*.test.js'],
  moduleFileExtensions: ['js', 'ts', 'json'],
  // src/pricing.ts is loaded by both the browser (via vite) and tests. Jest has
  // no TS transform, but babel-jest passes type-annotation-free TS through
  // untouched, so all that is needed is to stop treating .ts as CommonJS.
  extensionsToTreatAsEsm: ['.ts'],
  testTimeout: 10000,
}
